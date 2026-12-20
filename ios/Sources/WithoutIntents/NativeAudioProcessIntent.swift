import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

/// Typed shortcut support for the deliberately narrow native audio contract.
/// `endSeconds == 0` means "through the end" so callers can omit a duration
/// without needing an untyped string parameter.
@available(iOS 18.0, macOS 15.0, *)
public struct TrimAudioToM4AIntent: AppIntent {
    public static let title: LocalizedStringResource = "Trim audio to M4A"
    public static let description = IntentDescription(
        "Trim the first Apple-readable audio track locally and return AAC in an M4A file without source metadata. Technical AAC playback information may remain. An end time of zero keeps the source end. MP3, WAV, and loudness normalization are not performed."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Audio", supportedContentTypes: [.audio]) public var audio: IntentFile
    @Parameter(title: "Start in seconds", default: 0, inclusiveRange: (lowerBound: 0, upperBound: 7_200)) public var startSeconds: Double
    @Parameter(title: "End in seconds (zero keeps source end)", default: 0, inclusiveRange: (lowerBound: 0, upperBound: 7_200)) public var endSeconds: Double

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let output = try await NativeAudioProcessIntentSupport.process(
            audio,
            startSeconds: startSeconds,
            endSeconds: endSeconds == 0 ? nil : endSeconds
        )
        return .result(value: output, dialog: "The trimmed AAC M4A is ready.")
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum NativeAudioProcessIntentSupport {
    static func process(
        _ input: IntentFile,
        startSeconds: Double,
        endSeconds: Double?
    ) async throws -> IntentFile {
        var result: NativeAudioProcessResult?
        var handedOff = false
        defer { if !handedOff { result?.remove() } }
        do {
            try Task.checkCancellation()
            result = try await input.withFile(
                contentType: input.type ?? .audio,
                allowOpenInPlace: true
            ) { url, _ in
                try await NativeAudioProcessProcessor.process(
                    sourceURL: url,
                    startSeconds: startSeconds,
                    endSeconds: endSeconds
                )
            }
            try Task.checkCancellation()
            guard let result else { throw NativeAudioProcessIntentError.processingFailed }
            var output = IntentFile(
                fileURL: result.url,
                filename: result.url.lastPathComponent,
                type: result.contentType
            )
            output.removedOnCompletion = true
            handedOff = true
            return output
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeAudioProcessIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeAudioProcessIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case unsupportedMedia
    case processingFailed

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput: "Check the selected time range and the local audio limits."
        case .unsupportedMedia: "Apple media frameworks cannot read or export this audio on this device."
        case .processingFailed: "The local audio operation failed."
        }
    }

    static func map(_ error: Error) -> NativeAudioProcessIntentError {
        guard let native = error as? NativeAudioProcessError else { return .processingFailed }
        return switch native {
        case .inputTooLarge, .invalidDuration, .invalidRange, .outputDurationLimit, .unsupportedAudioFormat:
            .invalidInput
        case .unsupportedMedia, .missingAudioTrack, .exportUnavailable:
            .unsupportedMedia
        case .stagingFailed, .exportFailed, .outputTooLarge:
            .processingFailed
        }
    }
}

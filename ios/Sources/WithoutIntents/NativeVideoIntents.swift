import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum SocialVideoPresetIntentValue: String, AppEnum {
    case vertical
    case square
    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Social video format")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .vertical: "9:16 — 1080 × 1920",
        .square: "1:1 — 1080 × 1080",
    ]
    fileprivate var coreValue: NativeSocialVideoPreset { NativeSocialVideoPreset(rawValue: rawValue) ?? .vertical }
}

@available(iOS 18.0, macOS 15.0, *)
public enum SocialVideoFitIntentValue: String, AppEnum {
    case fill
    case fit
    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Video framing")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .fill: "Fill and centre-crop",
        .fit: "Fit with black borders",
    ]
    fileprivate var coreValue: NativeSocialVideoFit { NativeSocialVideoFit(rawValue: rawValue) ?? .fill }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeVideoContainerIntentValue: String, AppEnum {
    case mp4
    case mov

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Video container")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .mp4: "MP4 — H.264/AAC",
        .mov: "MOV — H.264/AAC",
    ]

    fileprivate var coreValue: NativeVideoContainer { self == .mp4 ? .mp4 : .mov }
}

@available(iOS 18.0, macOS 15.0, *)
public struct TrimVideoIntent: AppIntent {
    public static let title: LocalizedStringResource = "Trim video"
    public static let description = IntentDescription(
        "Trim the first Apple-readable video and optional first audio track locally. Returns an H.264 MP4 without metadata, chapters or subtitles."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Video", supportedContentTypes: [.movie]) public var video: IntentFile
    @Parameter(title: "Start in seconds", default: 0, inclusiveRange: (lowerBound: 0, upperBound: 14_400)) public var startSeconds: Double
    @Parameter(title: "End in seconds", default: 30, inclusiveRange: (lowerBound: 0.001, upperBound: 14_400)) public var endSeconds: Double

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let output = try await NativeVideoIntentSupport.process(video, operation: .trim(startSeconds: startSeconds, endSeconds: endSeconds))
        return .result(value: output, dialog: "The trimmed H.264 MP4 is ready.")
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CreateVideoGIFIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create GIF from video"
    public static let description = IntentDescription(
        "Create a bounded animated GIF locally from the first Apple-readable video track. GIF has no audio."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Video", supportedContentTypes: [.movie]) public var video: IntentFile
    @Parameter(title: "Start in seconds", default: 0, inclusiveRange: (lowerBound: 0, upperBound: 14_400)) public var startSeconds: Double
    @Parameter(title: "Duration in seconds", default: 3, inclusiveRange: (lowerBound: 0.1, upperBound: 12)) public var durationSeconds: Double
    @Parameter(title: "Frames per second", default: 12, inclusiveRange: (lowerBound: 1, upperBound: 15)) public var framesPerSecond: Int
    @Parameter(title: "Width", default: 480, inclusiveRange: (lowerBound: 1, upperBound: 720)) public var width: Int

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let output = try await NativeVideoIntentSupport.process(
            video,
            operation: .gif(
                startSeconds: startSeconds,
                durationSeconds: durationSeconds,
                framesPerSecond: framesPerSecond,
                width: width
            )
        )
        return .result(value: output, dialog: "The bounded GIF is ready.")
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct MuteVideoIntent: AppIntent {
    public static let title: LocalizedStringResource = "Mute video"
    public static let description = IntentDescription(
        "Keep the first Apple-readable video track and remove every audio track, subtitle, chapter and metadata item locally."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
    @Parameter(title: "Video", supportedContentTypes: [.movie]) public var video: IntentFile
    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let output = try await NativeVideoIntentSupport.process(video, operation: .mute)
        return .result(value: output, dialog: "The silent video is ready.")
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct FormatVideoForSocialIntent: AppIntent {
    public static let title: LocalizedStringResource = "Format video for social"
    public static let description = IntentDescription(
        "Format the first Apple-readable video and optional first audio track locally as an exact 9:16 or 1:1 H.264 MP4."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Video", supportedContentTypes: [.movie]) public var video: IntentFile
    @Parameter(title: "Format", default: .vertical) public var preset: SocialVideoPresetIntentValue
    @Parameter(title: "Framing", default: .fill) public var fit: SocialVideoFitIntentValue
    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let output = try await NativeVideoIntentSupport.process(
            video,
            operation: .social(preset: preset.coreValue, fit: fit.coreValue)
        )
        return .result(value: output, dialog: "The exact-size social H.264 MP4 is ready.")
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CompressVideoIntent: AppIntent {
    public static let title: LocalizedStringResource = "Compress video"
    public static let description = IntentDescription(
        "Export the first Apple-readable video and optional first audio track locally as an H.264/AAC MP4. HDR, Dolby Vision, alpha, 10-bit depth and original variable frame timing are not preserved. If the requested size cannot be reached, returns the smallest bounded local fallback."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Video", supportedContentTypes: [.movie]) public var video: IntentFile
    @Parameter(title: "Target size in MiB", default: 25, inclusiveRange: (lowerBound: 1, upperBound: 1_024)) public var targetMiB: Int

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let byteCount = UInt64(targetMiB) * 1_024 * 1_024
        let output = try await NativeVideoIntentSupport.processWithTargetState(
            video,
            operation: .compress(targetBytes: byteCount)
        )
        let dialog: IntentDialog = output.metRequestedTarget == false
            ? "The requested size was not reachable. The smallest bounded local MP4 is ready."
            : "The local compressed MP4 is ready."
        return .result(value: output.file, dialog: dialog)
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ConvertVideoIntent: AppIntent {
    public static let title: LocalizedStringResource = "Convert video"
    public static let description = IntentDescription(
        "Convert the first Apple-readable video and optional first audio track locally to an H.264/AAC MP4 or MOV. HDR, Dolby Vision, alpha, 10-bit depth and original variable frame timing are not preserved. This AVFoundation export path does not offer WebM."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Video", supportedContentTypes: [.movie]) public var video: IntentFile
    @Parameter(title: "Container", default: .mp4) public var container: NativeVideoContainerIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let output = try await NativeVideoIntentSupport.process(video, operation: .convert(container: container.coreValue))
        return .result(value: output, dialog: "The locally converted video is ready.")
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ExtractVideoAudioIntent: AppIntent {
    public static let title: LocalizedStringResource = "Extract audio from video"
    public static let description = IntentDescription(
        "Extract the first Apple-readable audio track locally as AAC in an M4A file without source metadata. Technical AAC priming/padding playback information may remain. This AVFoundation extraction path does not offer MP3."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Video", supportedContentTypes: [.movie]) public var video: IntentFile

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        let output = try await NativeVideoIntentSupport.process(video, operation: .extractAudio)
        return .result(value: output, dialog: "The local AAC M4A audio file is ready.")
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum NativeVideoIntentSupport {
    static func process(_ input: IntentFile, operation: NativeVideoOperation) async throws -> IntentFile {
        try await processWithTargetState(input, operation: operation).file
    }

    static func processWithTargetState(
        _ input: IntentFile,
        operation: NativeVideoOperation
    ) async throws -> (file: IntentFile, metRequestedTarget: Bool?) {
        var result: NativeVideoResult?
        var handedOff = false
        defer { if !handedOff { result?.remove() } }
        do {
            try Task.checkCancellation()
            result = try await input.withFile(
                contentType: input.type ?? .movie,
                allowOpenInPlace: true
            ) { url, _ in
                try await NativeVideoProcessor.process(sourceURL: url, operation: operation)
            }
            try Task.checkCancellation()
            guard let result else { throw NativeVideoIntentError.processingFailed }
            var output = IntentFile(
                fileURL: result.url,
                filename: result.url.lastPathComponent,
                type: result.contentType
            )
            output.removedOnCompletion = true
            handedOff = true
            return (output, result.metRequestedTarget)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeVideoIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeVideoIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case unsupportedMedia
    case processingFailed

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput: "Check the requested time, duration, frame-rate, dimensions and target size."
        case .unsupportedMedia: "Apple media frameworks cannot read or export this video on this device."
        case .processingFailed: "The local video operation failed."
        }
    }

    static func map(_ error: Error) -> NativeVideoIntentError {
        guard let native = error as? NativeVideoError else { return .processingFailed }
        return switch native {
        case .invalidRange, .invalidDuration, .unsupportedDimensions, .outputDurationLimit, .gifLimit, .inputTooLarge,
             .invalidTargetSize:
            .invalidInput
        case .missingVideoTrack, .missingAudioTrack, .unsupportedMedia, .exportUnavailable:
            .unsupportedMedia
        case .stagingFailed, .exportFailed, .outputTooLarge, .frameGenerationFailed:
            .processingFailed
        }
    }
}

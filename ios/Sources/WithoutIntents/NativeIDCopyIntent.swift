import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

/// Creates the deliberately narrow native A4 ID-copy layout from typed local
/// image files. This action does not inspect identity documents or certify a
/// copy; it only redraws supplied pixels without copying source-image metadata.
@available(iOS 18.0, macOS 15.0, *)
public struct CreateIDCopyPDFIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create ID copy PDF"
    public static let description = IntentDescription(
        "Create a local one-page A4 PDF from a front image and optional back image at nominal ID-1 card dimensions. This does not validate identity, authenticity, print scaling, or legal acceptance."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Front image", supportedContentTypes: [.image]) public var front: IntentFile
    @Parameter(title: "Back image", supportedContentTypes: [.image]) public var back: IntentFile?

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var artifact: NativePDFArtifact?
        var handedOff = false
        defer { if !handedOff, let artifact { NativeIDCopyService.removeOutput(containing: artifact.url) } }
        do {
            try Task.checkCancellation()
            artifact = try await front.withFile(
                contentType: front.type ?? .image,
                allowOpenInPlace: true
            ) { frontURL, _ in
                if let back {
                    return try await back.withFile(
                        contentType: back.type ?? .image,
                        allowOpenInPlace: true
                    ) { backURL, _ in
                        try await NativeIDCopyService.createPDF(frontURL: frontURL, backURL: backURL)
                    }
                }
                return try await NativeIDCopyService.createPDF(frontURL: frontURL)
            }
            try Task.checkCancellation()
            guard let artifact else { throw NativeIDCopyIntentError.processingFailed }
            var output = IntentFile(fileURL: artifact.url, filename: artifact.filename, type: .pdf)
            output.removedOnCompletion = true
            handedOff = true
            return .result(value: output, dialog: "The local A4 ID-copy PDF is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeIDCopyIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeIDCopyIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case unsupportedImage
    case processingFailed

    static func map(_ error: Error) -> NativeIDCopyIntentError {
        guard let native = error as? NativeIDCopyError else { return .processingFailed }
        return switch native {
        case .missingFront, .inputTooLarge, .totalInputTooLarge, .sourcePixelLimitExceeded:
            .invalidInput
        case .unreadableInput, .unsupportedImage:
            .unsupportedImage
        case .outputTooLarge, .outputFailed:
            .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput: "Choose a front image and, optionally, one back image within the local safety limits."
        case .unsupportedImage: "Use images that Apple image frameworks can read on this device."
        case .processingFailed: "The local A4 ID-copy PDF could not be created."
        }
    }
}

import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

/// Returns the complete ZIP plus all five individual PNG files. It is intentionally discoverable
/// in Shortcuts without consuming an App Shortcut phrase slot.
@available(iOS 18.0, macOS 15.0, *)
public struct CreateFaviconSetIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create PNG favicon set"
    public static let description = IntentDescription(
        "Create 16, 32, 180, 192 and 512 pixel PNG favicons from one local square image crop. Returns a ZIP and the five individual PNG files."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(
        title: "Crop size percent",
        default: 100,
        inclusiveRange: (lowerBound: 10, upperBound: 100)
    )
    public var cropSizePercent: Int

    @Parameter(
        title: "Horizontal position percent",
        default: 50,
        inclusiveRange: (lowerBound: 0, upperBound: 100)
    )
    public var horizontalPositionPercent: Int

    @Parameter(
        title: "Vertical position percent",
        default: 50,
        inclusiveRange: (lowerBound: 0, upperBound: 100)
    )
    public var verticalPositionPercent: Int

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<[IntentFile]> & ProvidesDialog {
        var artifacts: [FaviconTemporaryArtifact] = []
        var handedOff = false
        defer {
            if !handedOff { FaviconService.removeTemporaryOutputs(artifacts) }
        }
        do {
            try Task.checkCancellation()
            guard (10...100).contains(cropSizePercent),
                  (0...100).contains(horizontalPositionPercent),
                  (0...100).contains(verticalPositionPercent) else {
                throw FaviconProcessingError.invalidCrop
            }
            let crop = FaviconCropSelection(
                scale: Double(cropSizePercent) / 100,
                horizontalPosition: Double(horizontalPositionPercent) / 100,
                verticalPosition: Double(verticalPositionPercent) / 100
            )
            let result = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await FaviconService.createFile(at: fileURL, crop: crop)
            }
            try Task.checkCancellation()
            artifacts = try FaviconService.stageTemporaryResult(result)
            try Task.checkCancellation()
            let files = artifacts.map { artifact -> IntentFile in
                let contentType: UTType = artifact.kind == .archive ? .zip : .png
                var file = IntentFile(
                    fileURL: artifact.url,
                    filename: artifact.filename,
                    type: contentType
                )
                file.removedOnCompletion = true
                return file
            }
            handedOff = true
            return .result(
                value: files,
                dialog: "The favicon ZIP and five individual PNG files are ready."
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw FaviconIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
enum FaviconIntentError: Error, Equatable, LocalizedError {
    case invalidInput
    case invalidCrop
    case inputTooLarge
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> FaviconIntentError {
        switch error {
        case FaviconProcessingError.emptyInput,
             FaviconProcessingError.unreadableInput,
             FaviconProcessingError.unsupportedImage,
             FaviconProcessingError.signatureMismatch,
             BoundedFileError.unreadable:
            .invalidInput
        case FaviconProcessingError.invalidCrop:
            .invalidCrop
        case FaviconProcessingError.inputTooLarge,
             BoundedFileError.inputTooLarge:
            .inputTooLarge
        case FaviconProcessingError.sourcePixelLimitExceeded,
             FaviconProcessingError.decodeLimitExceeded,
             FaviconProcessingError.outputTooLarge:
            .resourceLimit
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput:
            String(localized: "Choose a supported local image file for the favicon set.")
        case .invalidCrop:
            String(localized: "Check the square crop size and position.")
        case .inputTooLarge:
            String(localized: "The selected image exceeds the favicon tool's local safety limit.")
        case .resourceLimit:
            String(localized: "The image exceeds the favicon tool's local memory or dimension limit.")
        case .processingFailed:
            String(localized: "The complete local PNG favicon set could not be created.")
        }
    }
}

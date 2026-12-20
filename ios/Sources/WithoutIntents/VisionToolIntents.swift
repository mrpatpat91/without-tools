import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum OCRIntentLanguages: String, AppEnum {
    case german
    case english
    case germanAndEnglish

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Recognition languages")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .german: "German",
        .english: "English",
        .germanAndEnglish: "German and English",
    ]

    fileprivate var values: [NativeOCRLanguage] {
        switch self {
        case .german: [.german]
        case .english: [.english]
        case .germanAndEnglish: [.german, .english]
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct RecognizeTextIntent: AppIntent {
    public static let title: LocalizedStringResource = "Recognize text"
    public static let description = IntentDescription("Recognize German or English text in an image or PDF locally with Apple Vision.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image or PDF", supportedContentTypes: [.image, .pdf])
    public var file: IntentFile

    @Parameter(title: "Recognition languages", default: .germanAndEnglish)
    public var languages: OCRIntentLanguages

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            let value = try await file.withFile(
                contentType: file.type ?? .data,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativeOCRProcessor.recognizeFile(
                    at: fileURL,
                    languages: languages.values
                )
            }
            try Task.checkCancellation()
            let url = try TemporaryFiles.write(Data(value.text.utf8), filename: "without-ocr.txt")
            var removeOnFailure = true
            defer {
                if removeOnFailure { TemporaryFiles.remove(url) }
            }
            try Task.checkCancellation()
            var output = IntentFile(fileURL: url, filename: "without-ocr.txt", type: .plainText)
            output.removedOnCompletion = true
            let dialog: IntentDialog = value.text.isEmpty
                ? "No text was recognized."
                : "The recognized text file is ready."
            removeOnFailure = false
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw VisionIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct RemoveImageBackgroundIntent: AppIntent {
    public static let title: LocalizedStringResource = "Remove image background"
    public static let description = IntentDescription("Separate foreground objects with Apple Vision and return a transparent PNG locally.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            let value = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativeBackgroundRemovalProcessor.removeBackground(from: fileURL)
            }
            try Task.checkCancellation()
            let url = try TemporaryFiles.write(value.pngData, filename: "without-background.png")
            var removeOnFailure = true
            defer {
                if removeOnFailure { TemporaryFiles.remove(url) }
            }
            try Task.checkCancellation()
            var output = IntentFile(fileURL: url, filename: "without-background.png", type: .png)
            output.removedOnCompletion = true
            removeOnFailure = false
            let dialog: IntentDialog = value.sourceWasDownscaled
                ? "The transparent PNG is ready. The large source was reduced to a safe working resolution on-device."
                : "The transparent PNG is ready."
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw VisionIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum VisionIntentError: Error, LocalizedError {
    case invalidInput
    case inputTooLarge
    case resourceLimit
    case unsupportedOnDevice
    case processingFailed

    static func map(_ error: Error) -> VisionIntentError {
        switch error {
        case NativeOCRError.inputTooLarge, NativeBackgroundRemovalError.inputTooLarge:
            .inputTooLarge
        case NativeOCRError.sourcePixelLimitExceeded, NativeOCRError.tooManyPages,
             NativeOCRError.outputTooLarge, NativeBackgroundRemovalError.pixelLimitExceeded,
             NativeBackgroundRemovalError.outputTooLarge:
            .resourceLimit
        case NativeOCRError.unsupportedLanguages:
            .unsupportedOnDevice
        case NativeOCRError.unsupportedImage, NativeOCRError.invalidPDF,
             NativeOCRError.passwordProtectedPDF, NativeOCRError.emptyPDF,
             NativeBackgroundRemovalError.unsupportedImage,
             NativeBackgroundRemovalError.noForegroundFound:
            .invalidInput
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput: String(localized: "Choose a supported local input file.")
        case .inputTooLarge: String(localized: "The input exceeds this tool's local safety limit.")
        case .resourceLimit: String(localized: "The requested operation exceeds this tool's local safety limit.")
        case .unsupportedOnDevice: String(localized: "This device does not support the requested local recognition languages.")
        case .processingFailed: String(localized: "The local operation could not be completed.")
        }
    }
}

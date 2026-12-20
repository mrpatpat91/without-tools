import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public struct ShrinkImageIntent: AppIntent {
    public static let title: LocalizedStringResource = "Resize image"
    public static let description = IntentDescription("Reduce an image to a local target size and return a JPG file.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(
        title: "Target size in KB",
        default: 500,
        inclusiveRange: (lowerBound: 0.001, upperBound: 51_200)
    )
    public var targetKilobytes: Double

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            let result = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await ImageShrinkService.shrinkFile(at: fileURL, targetKilobytes: targetKilobytes)
            }
            try Task.checkCancellation()
            let url = try TemporaryFiles.write(result.data, filename: "without-image.jpg")
            var removeOnFailure = true
            defer {
                if removeOnFailure { TemporaryFiles.remove(url) }
            }
            try Task.checkCancellation()
            var file = IntentFile(fileURL: url, filename: "without-image.jpg", type: .jpeg)
            file.removedOnCompletion = true
            let dialog: IntentDialog
            if !result.metTarget {
                dialog = "The smallest safe JPG is ready, but the requested target was too small."
            } else if result.sourceWasDownscaled {
                dialog = "The JPG is ready. The large source was reduced to a safe working resolution on-device."
            } else {
                dialog = "The JPG is ready."
            }
            try Task.checkCancellation()
            removeOnFailure = false
            return .result(value: file, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CheckSHA256Intent: AppIntent {
    public static let title: LocalizedStringResource = "Check SHA-256"
    public static let description = IntentDescription("Calculate a file's SHA-256 value locally and optionally compare it.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "File", supportedContentTypes: [.item])
    public var file: IntentFile

    @Parameter(title: "Expected SHA-256")
    public var expectedHash: String?

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        do {
            let result = try await file.withFile(
                contentType: file.type ?? .data,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await SHA256Service.hashFile(at: fileURL, expectedHash: expectedHash)
            }
            let dialog: IntentDialog
            switch result.matchesExpected {
            case true: dialog = "The SHA-256 value matches."
            case false: dialog = "The SHA-256 value does not match."
            case nil: dialog = "The SHA-256 value is ready."
            }
            return .result(value: result.hexadecimal, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct GeneratePasswordIntent: AppIntent {
    public static let title: LocalizedStringResource = "Generate password"
    public static let description = IntentDescription("Generate a secure password locally. The password is returned but never spoken.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(
        title: "Length",
        default: 20,
        inclusiveRange: (lowerBound: 1, upperBound: 4_096)
    )
    public var length: Int

    @Parameter(title: "Lowercase", default: true)
    public var includeLowercase: Bool

    @Parameter(title: "Uppercase", default: true)
    public var includeUppercase: Bool

    @Parameter(title: "Numbers", default: true)
    public var includeNumbers: Bool

    @Parameter(title: "Symbols", default: true)
    public var includeSymbols: Bool

    @Parameter(title: "Exclude ambiguous characters", default: true)
    public var excludeAmbiguous: Bool

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        do {
            let password = try PasswordGenerator.generate(
                options: PasswordOptions(
                    length: length,
                    includeLowercase: includeLowercase,
                    includeUppercase: includeUppercase,
                    includeNumbers: includeNumbers,
                    includeSymbols: includeSymbols,
                    excludeAmbiguous: excludeAmbiguous
                )
            )
            return .result(value: password, dialog: "The password is ready and won't be read aloud.")
        } catch {
            throw NativeIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum NativeIntentError: Error, LocalizedError {
    case invalidImageTarget
    case inputTooLarge
    case unsupportedImage
    case invalidExpectedHash
    case invalidPasswordOptions
    case processingFailed

    static func map(_ error: Error) -> NativeIntentError {
        switch error {
        case ImageShrinkError.invalidTarget, ImageShrinkError.targetTooLarge:
            .invalidImageTarget
        case ImageShrinkError.inputTooLarge, ImageShrinkError.sourceDimensionsExceeded,
             SHA256ServiceError.fileTooLarge:
            .inputTooLarge
        case ImageShrinkError.unsupportedImage, ImageShrinkError.encodingFailed, ImageShrinkError.allocationFailed:
            .unsupportedImage
        case SHA256ServiceError.invalidExpectedHash:
            .invalidExpectedHash
        case is PasswordGeneratorError:
            .invalidPasswordOptions
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidImageTarget:
            String(localized: "Enter a valid local image target size.")
        case .inputTooLarge:
            String(localized: "The input exceeds this tool's local safety limit.")
        case .unsupportedImage:
            String(localized: "The image could not be processed locally.")
        case .invalidExpectedHash:
            String(localized: "Enter exactly 64 hexadecimal characters for the expected SHA-256.")
        case .invalidPasswordOptions:
            String(localized: "Choose a valid password length and at least one character group.")
        case .processingFailed:
            String(localized: "The local operation could not be completed.")
        }
    }
}

import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum SocialImagePresetIntentValue: String, AppEnum {
    case instagramPost = "instagram_post"
    case instagramPortrait = "instagram_portrait"
    case instagramStory = "instagram_story"
    case tiktok
    case youtubeThumbnail = "youtube_thumbnail"
    case linkedinBanner = "linkedin_banner"
    case xHeader = "x_header"

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Social image format")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .instagramPost: "Instagram Post 1:1 — 1080 × 1080",
        .instagramPortrait: "Instagram Portrait 4:5 — 1080 × 1350",
        .instagramStory: "Story/Reel 9:16 — 1080 × 1920",
        .tiktok: "TikTok 9:16 — 1080 × 1920",
        .youtubeThumbnail: "YouTube Thumbnail 16:9 — 1280 × 720",
        .linkedinBanner: "LinkedIn Banner 4:1 — 1584 × 396",
        .xHeader: "X Header 3:1 — 1500 × 500",
    ]

    fileprivate var coreValue: SocialImagePreset {
        SocialImagePreset(rawValue: rawValue) ?? .instagramPost
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CropImageForSocialIntent: AppIntent {
    public static let title: LocalizedStringResource = "Crop image for social format"
    public static let description = IntentDescription(
        "Crop one image locally from its orientation-normalized original pixels and return one JPG at the exact selected social resolution."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(title: "Social format", default: .instagramPost)
    public var preset: SocialImagePresetIntentValue

    @Parameter(
        title: "Zoom percent",
        default: 100,
        inclusiveRange: (lowerBound: 100, upperBound: 800)
    )
    public var zoomPercent: Int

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

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var outputURL: URL?
        var handedOff = false
        defer {
            if !handedOff, let outputURL { TemporaryFiles.remove(outputURL) }
        }
        do {
            try Task.checkCancellation()
            guard (100...800).contains(zoomPercent),
                  (0...100).contains(horizontalPositionPercent),
                  (0...100).contains(verticalPositionPercent) else {
                throw NativeCropExportError.invalidSelection
            }
            let selection = NormalizedCropSelection(
                horizontal: Double(horizontalPositionPercent) / 100,
                vertical: Double(verticalPositionPercent) / 100,
                zoom: Double(zoomPercent) / 100
            )
            let requestedPreset = preset.coreValue
            let result = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativeCropExportService.socialFile(
                    at: fileURL,
                    preset: requestedPreset,
                    selection: selection
                )
            }
            try Task.checkCancellation()
            let filename = "without-social-\(requestedPreset.rawValue)-\(requestedPreset.width)x\(requestedPreset.height).jpg"
            let url = try TemporaryFiles.write(result.output.data, filename: filename)
            outputURL = url
            try Task.checkCancellation()
            var output = IntentFile(fileURL: url, filename: filename, type: .jpeg)
            output.removedOnCompletion = true
            handedOff = true
            return .result(value: output, dialog: "The exact-size social JPG is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw CropExportIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CreatePassportPhotoIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create passport photo and print sheet"
    public static let description = IntentDescription(
        "Create one 413 × 531 JPG and one six-photo 1181 × 1772 print-sheet JPG locally. For German passport and identity-card applications in Germany, photos must be supplied digitally since 1 May 2025: captured at the authority or by a registered domestic photo provider. German missions abroad may apply exceptions and may require a paper photo. This output is not an official digital transfer route and verifies neither biometrics nor acceptance; check with the responsible authority."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Portrait", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(
        title: "Zoom percent",
        default: 100,
        inclusiveRange: (lowerBound: 100, upperBound: 800)
    )
    public var zoomPercent: Int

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
        var outputURLs: [URL] = []
        var handedOff = false
        defer {
            if !handedOff { outputURLs.forEach { TemporaryFiles.remove($0) } }
        }
        do {
            try Task.checkCancellation()
            guard (100...800).contains(zoomPercent),
                  (0...100).contains(horizontalPositionPercent),
                  (0...100).contains(verticalPositionPercent) else {
                throw NativeCropExportError.invalidSelection
            }
            let selection = NormalizedCropSelection(
                horizontal: Double(horizontalPositionPercent) / 100,
                vertical: Double(verticalPositionPercent) / 100,
                zoom: Double(zoomPercent) / 100
            )
            let result = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativeCropExportService.passportFile(
                    at: fileURL,
                    selection: selection
                )
            }
            try Task.checkCancellation()

            let photoFilename = "without-passport-photo-35x45mm.jpg"
            let photoURL = try TemporaryFiles.write(result.photo.data, filename: photoFilename)
            outputURLs.append(photoURL)
            let sheetFilename = "without-passport-sheet-10x15cm.jpg"
            let sheetURL = try TemporaryFiles.write(result.sheet.data, filename: sheetFilename)
            outputURLs.append(sheetURL)
            try Task.checkCancellation()

            let outputs = [
                CropExportIntentSupport.outputFile(url: photoURL, filename: photoFilename),
                CropExportIntentSupport.outputFile(url: sheetURL, filename: sheetFilename),
            ]
            handedOff = true
            return .result(
                value: outputs,
                dialog: "The single photo and six-photo print sheet are ready. Check current official requirements before use."
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw CropExportIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum CropExportIntentSupport {
    static func outputFile(url: URL, filename: String) -> IntentFile {
        var output = IntentFile(fileURL: url, filename: filename, type: .jpeg)
        output.removedOnCompletion = true
        return output
    }
}

@available(iOS 18.0, macOS 15.0, *)
enum CropExportIntentError: Error, Equatable, LocalizedError {
    case invalidInput
    case invalidSelection
    case inputTooLarge
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> CropExportIntentError {
        switch error {
        case NativeImageProcessingError.unreadableInput,
             NativeImageProcessingError.unsupportedImage,
             NativeImageProcessingError.invalidDimensions,
             NativeCropExportError.sourceTooSmall,
             BoundedFileError.unreadable:
            .invalidInput
        case NativeImageProcessingError.invalidOptions,
             NativeCropExportError.invalidSelection:
            .invalidSelection
        case NativeImageProcessingError.inputTooLarge,
             BoundedFileError.inputTooLarge:
            .inputTooLarge
        case NativeImageProcessingError.sourcePixelLimitExceeded,
             NativeImageProcessingError.outputPixelLimitExceeded,
             NativeImageProcessingError.allocationFailed,
             NativeCropExportError.sourceEdgeLimitExceeded,
             NativeCropExportError.decodedLimitExceeded:
            .resourceLimit
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput:
            String(localized: "Choose a supported local image with enough pixels for this crop.")
        case .invalidSelection:
            String(localized: "Check the crop zoom and position values.")
        case .inputTooLarge:
            String(localized: "The selected image exceeds this tool's 50 MB local safety limit.")
        case .resourceLimit:
            String(localized: "The image or requested output exceeds this tool's local memory or dimension limit.")
        case .processingFailed:
            String(localized: "The local crop export could not be completed.")
        }
    }
}

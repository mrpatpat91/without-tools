import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum WatermarkPositionIntentValue: String, AppEnum {
    case repeated
    case bottomRight
    case centred

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Watermark position")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .repeated: "Repeated",
        .bottomRight: "Bottom right",
        .centred: "Centred",
    ]

    fileprivate var coreValue: ImageWatermarkPosition {
        switch self {
        case .repeated: .tiled
        case .bottomRight: .bottomRight
        case .centred: .centered
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum CollageLayoutIntentValue: String, AppEnum {
    case sideBySide
    case vertically
    case contactSheet

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Collage layout")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .sideBySide: "Side by side",
        .vertically: "Vertically",
        .contactSheet: "Contact sheet",
    ]

    fileprivate var coreValue: ImageCollageLayoutMode {
        switch self {
        case .sideBySide: .sideBySide
        case .vertically: .stacked
        case .contactSheet: .contactSheet
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageOutputFormatIntentValue: String, AppEnum {
    case jpg
    case png

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Image format")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .jpg: "JPG",
        .png: "PNG",
    ]

    fileprivate var coreValue: NativeImageOutputFormat {
        switch self {
        case .jpg: .jpeg
        case .png: .png
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageColorSchemeIntentValue: String, AppEnum {
    case complementary
    case analogous
    case triad
    case splitComplementary
    case tetradic
    case square
    case monochromatic

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Colour scheme")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .complementary: "Complementary",
        .analogous: "Analogous",
        .triad: "Triadic",
        .splitComplementary: "Split complementary",
        .tetradic: "Tetradic",
        .square: "Square",
        .monochromatic: "Monochromatic",
    ]

    fileprivate var coreValue: ImageColorScheme {
        switch self {
        case .complementary: .complementary
        case .analogous: .analogous
        case .triad: .triad
        case .splitComplementary: .splitComplementary
        case .tetradic: .tetradic
        case .square: .square
        case .monochromatic: .monochromatic
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct AddImageWatermarkIntent: AppIntent {
    public static let title: LocalizedStringResource = "Add image watermark"
    public static let description = IntentDescription(
        "Add a text watermark to one image locally and return a new JPG. Use the app for bounded batches."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(title: "Watermark text")
    public var text: String

    @Parameter(title: "Position", default: .repeated)
    public var position: WatermarkPositionIntentValue

    @Parameter(
        title: "Opacity percent",
        default: 25,
        inclusiveRange: (lowerBound: 0, upperBound: 100)
    )
    public var opacityPercent: Int

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let output = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await ImageWatermarkService.watermarkFile(
                    at: fileURL,
                    options: ImageWatermarkOptions(
                        text: text,
                        position: position.coreValue,
                        opacity: Double(opacityPercent) / 100
                    )
                )
            }
            try Task.checkCancellation()
            let file = try ImageUtilityIntentSupport.outputFile(
                data: output.data,
                filename: "without-watermark.jpg",
                type: .jpeg
            )
            return .result(value: file, dialog: "The watermarked JPG is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw ImageUtilityIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CombineImagesIntent: AppIntent {
    public static let title: LocalizedStringResource = "Combine images"
    public static let description = IntentDescription(
        "Combine 2 to 20 images in selection order locally and return one JPG or PNG."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Images", supportedContentTypes: [.image])
    public var images: [IntentFile]

    @Parameter(title: "Layout", default: .sideBySide)
    public var layout: CollageLayoutIntentValue

    @Parameter(title: "Output format", default: .jpg)
    public var outputFormat: ImageOutputFormatIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var stagedURLs: [URL] = []
        defer { stagedURLs.forEach { TemporaryFiles.remove($0) } }
        do {
            try Task.checkCancellation()
            stagedURLs = try await ImageUtilityIntentSupport.stageImageFiles(
                images,
                minimumCount: 2,
                maximumCount: NativeImageSafetyLimits.maximumBatchFiles
            )
            let result = try await ImageCollageService.combineFiles(
                at: stagedURLs,
                options: ImageCollageOptions(
                    layout: layout.coreValue,
                    format: outputFormat.coreValue
                )
            )
            try Task.checkCancellation()
            let type: UTType = result.output.format == .jpeg ? .jpeg : .png
            let file = try ImageUtilityIntentSupport.outputFile(
                data: result.output.data,
                filename: "without-collage.\(result.output.format.filenameExtension)",
                type: type
            )
            return .result(value: file, dialog: "The combined image is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw ImageUtilityIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct AnalyzeImageColorsIntent: AppIntent {
    public static let title: LocalizedStringResource = "Analyse image colours"
    public static let description = IntentDescription(
        "Sample an image colour and calculate a palette and HSL colour scheme locally."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(title: "Colour scheme", default: .complementary)
    public var scheme: ImageColorSchemeIntentValue

    @Parameter(
        title: "Horizontal position percent",
        default: 50,
        inclusiveRange: (lowerBound: 0, upperBound: 100)
    )
    public var horizontalPercent: Int

    @Parameter(
        title: "Vertical position percent",
        default: 50,
        inclusiveRange: (lowerBound: 0, upperBound: 100)
    )
    public var verticalPercent: Int

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let point = NormalizedImagePoint(
                x: Double(horizontalPercent) / 100,
                y: Double(verticalPercent) / 100
            )
            let result = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await ImageColorService.analyzeFile(
                    at: fileURL,
                    selectedPoint: point,
                    scheme: scheme.coreValue
                )
            }
            try Task.checkCancellation()
            let payload = ImageColorIntentPayload(result: result, point: point)
            let file = try ImageUtilityIntentSupport.outputFile(
                data: try ImageUtilityIntentSupport.encodeJSON(payload),
                filename: "without-image-colours.json",
                type: .json
            )
            return .result(value: file, dialog: "The local colour analysis JSON is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw ImageUtilityIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct RemoveImageMetadataIntent: AppIntent {
    public static let title: LocalizedStringResource = "Remove common image metadata"
    public static let description = IntentDescription(
        "Re-encode one image locally as a JPG without copying common source metadata. This is not a forensic erasure guarantee."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let output = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await ImageMetadataRemovalService.removeMetadataFromFile(at: fileURL)
            }
            try Task.checkCancellation()
            let file = try ImageUtilityIntentSupport.outputFile(
                data: output.data,
                filename: "without-metadata.jpg",
                type: .jpeg
            )
            return .result(value: file, dialog: "The re-encoded JPG is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw ImageUtilityIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ReadImageMetadataIntent: AppIntent {
    public static let title: LocalizedStringResource = "Read image metadata"
    public static let description = IntentDescription(
        "Read common capture, camera, dimension, and location fields from one image locally and return JSON."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let summary = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await ImageMetadataService.readFile(at: fileURL)
            }
            try Task.checkCancellation()
            let file = try ImageUtilityIntentSupport.outputFile(
                data: try ImageUtilityIntentSupport.encodeJSON(ImageMetadataIntentPayload(summary: summary)),
                filename: "without-image-metadata.json",
                type: .json
            )
            let dialog: IntentDialog = summary.hasMetadata
                ? "The local metadata JSON is ready."
                : "No common embedded metadata was found; the dimension JSON is ready."
            return .result(value: file, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw ImageUtilityIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum ImageUtilityIntentSupport {
    static func stageImageFiles(
        _ files: [IntentFile],
        minimumCount: Int,
        maximumCount: Int
    ) async throws -> [URL] {
        guard files.count >= minimumCount else {
            throw NativeImageProcessingError.tooFewImages(minimum: minimumCount)
        }
        guard files.count <= maximumCount else {
            throw NativeImageProcessingError.tooManyImages(maximum: maximumCount)
        }

        var staged: [URL] = []
        var totalBytes: UInt64 = 0
        do {
            for (index, file) in files.enumerated() {
                try Task.checkCancellation()
                let data = try await file.withFile(
                    contentType: file.type ?? .image,
                    allowOpenInPlace: true
                ) { fileURL, _ in
                    try BoundedFileReader.read(
                        from: fileURL,
                        maximumBytes: NativeImageSafetyLimits.maximumInputBytes
                    )
                }
                let byteCount = UInt64(data.count)
                guard byteCount <= NativeImageSafetyLimits.maximumBatchInputBytes - totalBytes else {
                    throw NativeImageProcessingError.totalInputTooLarge(
                        maximumBytes: NativeImageSafetyLimits.maximumBatchInputBytes
                    )
                }
                totalBytes += byteCount
                staged.append(try TemporaryFiles.write(
                    data,
                    filename: "without-staged-image-\(index + 1).img"
                ))
            }
            return staged
        } catch {
            staged.forEach { TemporaryFiles.remove($0) }
            throw error
        }
    }

    static func outputFile(data: Data, filename: String, type: UTType) throws -> IntentFile {
        let url = try TemporaryFiles.write(data, filename: filename)
        do {
            try Task.checkCancellation()
            var file = IntentFile(fileURL: url, filename: filename, type: type)
            file.removedOnCompletion = true
            return file
        } catch {
            TemporaryFiles.remove(url)
            throw error
        }
    }

    static func encodeJSON<T: Encodable>(_ value: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return try encoder.encode(value)
    }
}

private struct ImageColorIntentPayload: Encodable {
    struct RGB: Encodable {
        let hex: String
        let red: UInt8
        let green: UInt8
        let blue: UInt8

        init(_ value: ImageRGBColor) {
            hex = value.hex
            red = value.red
            green = value.green
            blue = value.blue
        }
    }

    struct HSL: Encodable {
        let hue: Double
        let saturation: Double
        let lightness: Double
    }

    struct Point: Encodable {
        let x: Double
        let y: Double
    }

    let width: Int
    let height: Int
    let selected: RGB
    let selectedHSL: HSL
    let point: Point
    let palette: [RGB]
    let scheme: String
    let schemeColors: [RGB]

    init(result: ImageColorAnalysis, point: NormalizedImagePoint) {
        width = result.width
        height = result.height
        selected = RGB(result.selectedColor)
        selectedHSL = HSL(
            hue: result.selectedHSL.hue,
            saturation: result.selectedHSL.saturation,
            lightness: result.selectedHSL.lightness
        )
        self.point = Point(x: point.x, y: point.y)
        palette = result.palette.map(RGB.init)
        scheme = result.scheme.rawValue
        schemeColors = result.schemeColors.map(RGB.init)
    }
}

private struct ImageMetadataIntentPayload: Encodable {
    struct GPS: Encodable {
        let latitude: Double
        let longitude: Double
        let altitudeMeters: Double?
    }

    let hasMetadata: Bool
    let width: Int
    let height: Int
    let typeIdentifier: String?
    let captured: String?
    let modified: String?
    let camera: String?
    let lens: String?
    let aperture: String?
    let exposure: String?
    let iso: String?
    let focalLength: String?
    let software: String?
    let author: String?
    let copyright: String?
    let location: GPS?

    init(summary: ImageMetadataSummary) {
        hasMetadata = summary.hasMetadata
        width = summary.width
        height = summary.height
        typeIdentifier = summary.typeIdentifier
        captured = summary.captured
        modified = summary.modified
        camera = summary.camera
        lens = summary.lens
        aperture = summary.aperture
        exposure = summary.exposure
        iso = summary.iso
        focalLength = summary.focalLength
        software = summary.software
        author = summary.author
        copyright = summary.copyright
        location = summary.location.map {
            GPS(
                latitude: $0.latitude,
                longitude: $0.longitude,
                altitudeMeters: $0.altitudeMeters
            )
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum ImageUtilityIntentError: Error, LocalizedError {
    case invalidInput
    case invalidOptions
    case inputTooLarge
    case batchLimit
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> ImageUtilityIntentError {
        switch error {
        case NativeImageProcessingError.inputTooLarge,
             NativeImageProcessingError.totalInputTooLarge,
             BoundedFileError.inputTooLarge:
            .inputTooLarge
        case NativeImageProcessingError.tooFewImages,
             NativeImageProcessingError.tooManyImages:
            .batchLimit
        case NativeImageProcessingError.sourcePixelLimitExceeded,
             NativeImageProcessingError.outputPixelLimitExceeded,
             NativeImageProcessingError.totalOutputTooLarge,
             NativeImageProcessingError.allocationFailed:
            .resourceLimit
        case NativeImageProcessingError.invalidOptions,
             NativeImageProcessingError.emptyText,
             NativeImageProcessingError.textTooLong:
            .invalidOptions
        case NativeImageProcessingError.unreadableInput,
             NativeImageProcessingError.unsupportedImage,
             NativeImageProcessingError.invalidDimensions,
             BoundedFileError.unreadable:
            .invalidInput
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput:
            String(localized: "Choose a supported local image file.")
        case .invalidOptions:
            String(localized: "Check the requested image options and try again.")
        case .inputTooLarge:
            String(localized: "The selected image data exceeds this tool's local safety limit.")
        case .batchLimit:
            String(localized: "Choose a supported number of images for this local operation.")
        case .resourceLimit:
            String(localized: "The requested image operation exceeds this tool's local memory or dimension limit.")
        case .processingFailed:
            String(localized: "The local image operation could not be completed.")
        }
    }
}

import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum ImageConversionFormatIntentValue: String, AppEnum {
    case jpg
    case png
    case webp
    case avif

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Image output format")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .jpg: "JPG",
        .png: "PNG",
        .webp: "WebP — when available",
        .avif: "AVIF — when available",
    ]

    fileprivate var coreValue: NativeRasterOutputFormat {
        NativeRasterOutputFormat(rawValue: rawValue) ?? .jpg
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageTransformFormatIntentValue: String, AppEnum {
    case jpg
    case png
    case webp

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Image output format")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .jpg: "JPG",
        .png: "PNG",
        .webp: "WebP — when available",
    ]

    fileprivate var coreValue: NativeRasterOutputFormat {
        NativeRasterOutputFormat(rawValue: rawValue) ?? .jpg
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageEditCropIntentValue: String, AppEnum {
    case free
    case original
    case square = "1:1"
    case fourThree = "4:3"
    case threeTwo = "3:2"
    case sixteenNine = "16:9"

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Crop ratio")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .free: "Free",
        .original: "Original ratio",
        .square: "1:1",
        .fourThree: "4:3",
        .threeTwo: "3:2",
        .sixteenNine: "16:9",
    ]

    fileprivate var coreValue: NativeImageEditCropMode {
        NativeImageEditCropMode(rawValue: rawValue) ?? .original
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageCropOrientationIntentValue: String, AppEnum {
    case landscape
    case portrait

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Crop orientation")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .landscape: "Landscape",
        .portrait: "Portrait",
    ]

    fileprivate var coreValue: NativeCropRatioOrientation {
        NativeCropRatioOrientation(rawValue: rawValue) ?? .landscape
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageRotationIntentValue: String, AppEnum {
    case none
    case left
    case right
    case half

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Rotation")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .none: "No rotation",
        .left: "90° left",
        .right: "90° right",
        .half: "180°",
    ]

    fileprivate var coreValue: NativeImageQuarterTurn {
        NativeImageQuarterTurn(rawValue: rawValue) ?? .none
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageResizeModeIntentValue: String, AppEnum {
    case pixels
    case percent

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Resize mode")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .pixels: "Pixels",
        .percent: "Percent",
    ]

    fileprivate var coreValue: ImageResizeMode {
        ImageResizeMode(rawValue: rawValue) ?? .pixels
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum ImageResizeAxisIntentValue: String, AppEnum {
    case width
    case height

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Dimension to keep")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .width: "Width",
        .height: "Height",
    ]

    fileprivate var coreValue: ImageResizeEditedAxis {
        ImageResizeEditedAxis(rawValue: rawValue) ?? .width
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ConvertImagesLocallyIntent: AppIntent {
    public static let title: LocalizedStringResource = "Convert images locally"
    public static let description = IntentDescription(
        "Convert 1 to 20 byte-validated images locally. Animated images use their first frame. WebP and AVIF output require an Apple encoder on this device."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Images", supportedContentTypes: [.image])
    public var images: [IntentFile]

    @Parameter(title: "Output format", default: .jpg)
    public var outputFormat: ImageConversionFormatIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<[IntentFile]> & ProvidesDialog {
        var outputURLs: [URL] = []
        var handedOff = false
        defer {
            if !handedOff { outputURLs.forEach { TemporaryFiles.remove($0) } }
        }
        do {
            try Task.checkCancellation()
            let limits = NativeImageTransformSafetyLimits.production
            guard !images.isEmpty else {
                throw NativeImageTransformIntentError.invalidInput
            }
            guard images.count <= limits.maximumBatchFiles else {
                throw NativeImageTransformIntentError.tooManyFiles
            }
            let format = outputFormat.coreValue
            guard NativeImageTransformService.isOutputFormatAvailable(format) else {
                throw NativeImageTransformError.unsupportedOutputFormat(format)
            }

            var inputBytes: UInt64 = 0
            var outputBytes: UInt64 = 0
            var outputs: [IntentFile] = []
            for (index, image) in images.enumerated() {
                try Task.checkCancellation()
                let data = try await image.withFile(
                    contentType: image.type ?? .image,
                    allowOpenInPlace: true
                ) { fileURL, _ in
                    try BoundedFileReader.read(
                        from: fileURL,
                        maximumBytes: limits.maximumInputBytes
                    )
                }
                let selectedBytes = UInt64(data.count)
                guard selectedBytes <= limits.maximumBatchInputBytes - inputBytes else {
                    throw NativeImageTransformError.batchInputTooLarge(
                        maximumBytes: limits.maximumBatchInputBytes
                    )
                }
                inputBytes += selectedBytes
                let value = try NativeImageTransformService.convert(
                    data: data,
                    to: format,
                    limits: limits
                )
                let encodedBytes = UInt64(value.data.count)
                guard encodedBytes <= limits.maximumBatchOutputBytes - outputBytes else {
                    throw NativeImageTransformError.batchOutputTooLarge(
                        maximumBytes: limits.maximumBatchOutputBytes
                    )
                }
                outputBytes += encodedBytes
                let filename = NativeImageTransformIntentSupport.outputFilename(
                    sourceName: image.filename,
                    fallbackIndex: index + 1,
                    suffix: "converted",
                    format: format
                )
                let output = try NativeImageTransformIntentSupport.outputFile(
                    data: value.data,
                    filename: filename,
                    format: format
                )
                outputURLs.append(output.url)
                outputs.append(output.file)
            }
            try Task.checkCancellation()
            let dialog: IntentDialog = outputs.count == 1
                ? "The locally converted image is ready."
                : "The locally converted images are ready."
            handedOff = true
            return .result(
                value: outputs,
                dialog: dialog
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeImageTransformIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CropRotateImageIntent: AppIntent {
    public static let title: LocalizedStringResource = "Crop and rotate image"
    public static let description = IntentDescription(
        "Crop, rotate, and flip one byte-validated image locally. The export is rendered from the orientation-normalized original pixels without copying source metadata."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(title: "Crop ratio", default: .original)
    public var cropMode: ImageEditCropIntentValue

    @Parameter(title: "Crop orientation", default: .landscape)
    public var cropOrientation: ImageCropOrientationIntentValue

    @Parameter(title: "Rotation", default: ImageRotationIntentValue.none)
    public var rotation: ImageRotationIntentValue

    @Parameter(title: "Flip horizontally", default: false)
    public var flipHorizontal: Bool

    @Parameter(title: "Flip vertically", default: false)
    public var flipVertical: Bool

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

    @Parameter(
        title: "Zoom percent",
        default: 100,
        inclusiveRange: (lowerBound: 100, upperBound: 800)
    )
    public var zoomPercent: Int

    @Parameter(
        title: "Free crop width percent",
        default: 100,
        inclusiveRange: (lowerBound: 1, upperBound: 100)
    )
    public var freeWidthPercent: Int

    @Parameter(
        title: "Free crop height percent",
        default: 100,
        inclusiveRange: (lowerBound: 1, upperBound: 100)
    )
    public var freeHeightPercent: Int

    @Parameter(title: "Output format", default: .jpg)
    public var outputFormat: ImageTransformFormatIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            guard (0...100).contains(horizontalPositionPercent),
                  (0...100).contains(verticalPositionPercent),
                  (100...800).contains(zoomPercent),
                  (1...100).contains(freeWidthPercent),
                  (1...100).contains(freeHeightPercent) else {
                throw NativeImageTransformError.invalidCrop
            }
            let format = outputFormat.coreValue
            guard NativeImageTransformService.isOutputFormatAvailable(format) else {
                throw NativeImageTransformError.unsupportedOutputFormat(format)
            }
            let request = NativeImageEditRequest(
                cropMode: cropMode.coreValue,
                cropOrientation: cropOrientation.coreValue,
                rotation: rotation.coreValue,
                flipHorizontal: flipHorizontal,
                flipVertical: flipVertical,
                horizontalPosition: Double(horizontalPositionPercent) / 100,
                verticalPosition: Double(verticalPositionPercent) / 100,
                zoom: Double(zoomPercent) / 100,
                freeWidthPercent: Double(freeWidthPercent),
                freeHeightPercent: Double(freeHeightPercent),
                format: format
            )
            let result = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativeImageTransformService.editFile(at: fileURL, request: request)
            }
            try Task.checkCancellation()
            let filename = NativeImageTransformIntentSupport.outputFilename(
                sourceName: image.filename,
                fallbackIndex: 1,
                suffix: "edited",
                format: format
            )
            let output = try NativeImageTransformIntentSupport.outputFile(
                data: result.data,
                filename: filename,
                format: format
            )
            return .result(value: output.file, dialog: "The locally edited image is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeImageTransformIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ResizeImageDimensionsIntent: AppIntent {
    public static let title: LocalizedStringResource = "Resize image dimensions"
    public static let description = IntentDescription(
        "Resize one byte-validated image locally in pixels or percent and return a metadata-free JPG, PNG, or device-supported WebP."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Image", supportedContentTypes: [.image])
    public var image: IntentFile

    @Parameter(title: "Mode", default: .pixels)
    public var mode: ImageResizeModeIntentValue

    @Parameter(
        title: "Width",
        default: 1_920,
        inclusiveRange: (lowerBound: 0.01, upperBound: 8_192)
    )
    public var width: Double

    @Parameter(
        title: "Height",
        default: 1_080,
        inclusiveRange: (lowerBound: 0.01, upperBound: 8_192)
    )
    public var height: Double

    @Parameter(title: "Keep aspect ratio", default: true)
    public var lockAspectRatio: Bool

    @Parameter(title: "Dimension to keep", default: .width)
    public var editedAxis: ImageResizeAxisIntentValue

    @Parameter(title: "Output format", default: .jpg)
    public var outputFormat: ImageTransformFormatIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            guard width.isFinite, height.isFinite,
                  (0.01...8_192).contains(width),
                  (0.01...8_192).contains(height) else {
                throw NativeImageTransformError.invalidOptions
            }
            let format = outputFormat.coreValue
            guard NativeImageTransformService.isOutputFormatAvailable(format) else {
                throw NativeImageTransformError.unsupportedOutputFormat(format)
            }
            let request = NativeImageDimensionRequest(
                mode: mode.coreValue,
                width: width,
                height: height,
                lockAspectRatio: lockAspectRatio,
                editedAxis: editedAxis.coreValue,
                format: format
            )
            let result = try await image.withFile(
                contentType: image.type ?? .image,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativeImageTransformService.resizeFile(at: fileURL, request: request)
            }
            try Task.checkCancellation()
            let filename = NativeImageTransformIntentSupport.outputFilename(
                sourceName: image.filename,
                fallbackIndex: 1,
                suffix: "resized",
                format: format
            )
            let output = try NativeImageTransformIntentSupport.outputFile(
                data: result.data,
                filename: filename,
                format: format
            )
            return .result(
                value: output.file,
                dialog: "The resized image is ready."
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeImageTransformIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum NativeImageTransformIntentSupport {
    static func outputFile(
        data: Data,
        filename: String,
        format: NativeRasterOutputFormat
    ) throws -> (file: IntentFile, url: URL) {
        let url = try TemporaryFiles.write(data, filename: filename)
        do {
            try Task.checkCancellation()
            var output = IntentFile(
                fileURL: url,
                filename: filename,
                type: format.contentType
            )
            output.removedOnCompletion = true
            return (output, url)
        } catch {
            TemporaryFiles.remove(url)
            throw error
        }
    }

    static func outputFilename(
        sourceName: String?,
        fallbackIndex: Int,
        suffix: String,
        format: NativeRasterOutputFormat
    ) -> String {
        let source = sourceName.flatMap { value -> String? in
            let stem = URL(fileURLWithPath: value).deletingPathExtension().lastPathComponent
            return stem.isEmpty ? nil : stem
        } ?? "image-\(fallbackIndex)"
        return TemporaryFiles.safeFilename(
            "\(source)-\(suffix).\(format.filenameExtension)"
        )
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeImageTransformIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case unsupportedOutput
    case inputTooLarge
    case batchTooLarge
    case tooManyFiles
    case invalidOptions
    case resourceLimit
    case processingFailed

    public static func map(_ error: Error) -> NativeImageTransformIntentError {
        switch error {
        case NativeImageTransformError.unsupportedInputFormat,
             NativeImageTransformError.invalidDimensions,
             BoundedFileError.unreadable:
            .invalidInput
        case NativeImageTransformError.unsupportedOutputFormat:
            .unsupportedOutput
        case NativeImageTransformError.inputTooLarge,
             BoundedFileError.inputTooLarge:
            .inputTooLarge
        case NativeImageTransformError.batchInputTooLarge,
             NativeImageTransformError.batchOutputTooLarge:
            .batchTooLarge
        case NativeImageTransformError.tooManyFiles:
            .tooManyFiles
        case NativeImageTransformError.invalidCrop,
             NativeImageTransformError.invalidOptions,
             NativeImageTransformError.invalidLimits:
            .invalidOptions
        case NativeImageTransformError.sourceLimitExceeded,
             NativeImageTransformError.decodedLimitExceeded,
             NativeImageTransformError.outputLimitExceeded,
             NativeImageTransformError.allocationFailed,
             NativeImageTransformError.outputTooLarge:
            .resourceLimit
        default:
            .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput:
            "Choose a supported local raster image."
        case .unsupportedOutput:
            "This device does not provide the requested local image encoder."
        case .inputTooLarge:
            "An image exceeds the 50 MB local input limit."
        case .batchTooLarge:
            "The image batch exceeds the 300 MB local input or output limit."
        case .tooManyFiles:
            "Choose no more than 20 images."
        case .invalidOptions:
            "Check the crop, dimension, and format values."
        case .resourceLimit:
            "The image or result exceeds this tool's local dimension or memory limits."
        case .processingFailed:
            "The local image operation could not be completed."
        }
    }
}

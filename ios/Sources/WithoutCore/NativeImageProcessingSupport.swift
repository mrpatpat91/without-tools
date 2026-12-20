import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public enum NativeImageOutputFormat: String, CaseIterable, Codable, Sendable {
    case jpeg
    case png

    public var filenameExtension: String {
        switch self {
        case .jpeg: "jpg"
        case .png: "png"
        }
    }

    public var contentTypeIdentifier: String {
        switch self {
        case .jpeg: UTType.jpeg.identifier
        case .png: UTType.png.identifier
        }
    }
}

public struct NativeImageOutput: Sendable, Equatable {
    public let data: Data
    public let width: Int
    public let height: Int
    public let format: NativeImageOutputFormat

    public init(data: Data, width: Int, height: Int, format: NativeImageOutputFormat) {
        self.data = data
        self.width = width
        self.height = height
        self.format = format
    }
}

public enum NativeImageProcessingError: Error, LocalizedError, Equatable {
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case totalOutputTooLarge(maximumBytes: UInt64)
    case unreadableInput
    case unsupportedImage
    case invalidDimensions
    case sourcePixelLimitExceeded(maximumPixels: Int)
    case outputPixelLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case tooFewImages(minimum: Int)
    case tooManyImages(maximum: Int)
    case invalidOptions
    case emptyText
    case textTooLong(maximumCharacters: Int)
    case encodingFailed
    case allocationFailed

    public var errorDescription: String? {
        switch self {
        case let .inputTooLarge(maximumBytes):
            "The image exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .totalInputTooLarge(maximumBytes):
            "The selected images exceed the local \(maximumBytes / 1_048_576) MB batch limit."
        case let .totalOutputTooLarge(maximumBytes):
            "The image results exceed the local \(maximumBytes / 1_048_576) MB batch limit."
        case .unreadableInput:
            "The selected image could not be read."
        case .unsupportedImage:
            "The selected file is not a supported image on this device."
        case .invalidDimensions:
            "The image has invalid dimensions."
        case let .sourcePixelLimitExceeded(maximumPixels):
            "The source image exceeds the local \(maximumPixels / 1_000_000) megapixel decode limit."
        case let .outputPixelLimitExceeded(maximumPixels, maximumEdge):
            "The result must not exceed \(maximumEdge) px per edge or \(maximumPixels / 1_000_000) megapixels."
        case let .tooFewImages(minimum):
            "Select at least \(minimum) images."
        case let .tooManyImages(maximum):
            "Select no more than \(maximum) images."
        case .invalidOptions:
            "The image options are invalid."
        case .emptyText:
            "Enter watermark text."
        case let .textTooLong(maximumCharacters):
            "Watermark text must not exceed \(maximumCharacters) characters."
        case .encodingFailed:
            "The image result could not be encoded."
        case .allocationFailed:
            "The image is too large for the available device memory."
        }
    }
}

public enum NativeImageSafetyLimits {
    public static let maximumInputBytes: UInt64 = 50 * 1_048_576
    public static let maximumBatchInputBytes: UInt64 = 300 * 1_048_576
    public static let maximumBatchOutputBytes: UInt64 = 300 * 1_048_576
    public static let maximumBatchFiles = 20
    public static let maximumSourcePixelCount = 100_000_000
    public static let maximumSourceEdge = 32_768
    public static let maximumDecodedPixelCount = 24_000_000
    public static let maximumOutputPixelCount = 24_000_000
    public static let maximumOutputEdge = 8_192
    public static let maximumEncodedBytes = 128 * 1_048_576
}

struct NativeImageSourceInfo: Equatable, Sendable {
    let rawWidth: Int
    let rawHeight: Int
    let width: Int
    let height: Int
    let orientation: Int
    let typeIdentifier: String?
}

enum NativeImageProcessingSupport {
    static func readBoundedData(at url: URL) throws -> Data {
        do {
            return try BoundedFileReader.read(
                from: url,
                maximumBytes: NativeImageSafetyLimits.maximumInputBytes
            )
        } catch let error as BoundedFileError {
            switch error {
            case let .inputTooLarge(maximumBytes):
                throw NativeImageProcessingError.inputTooLarge(maximumBytes: maximumBytes)
            case .unreadable:
                throw NativeImageProcessingError.unreadableInput
            }
        }
    }

    static func validateInputData(_ data: Data) throws {
        guard UInt64(data.count) <= NativeImageSafetyLimits.maximumInputBytes else {
            throw NativeImageProcessingError.inputTooLarge(
                maximumBytes: NativeImageSafetyLimits.maximumInputBytes
            )
        }
        try Task.checkCancellation()
    }

    static func makeSource(from data: Data) throws -> CGImageSource {
        try validateInputData(data)
        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ) else {
            throw NativeImageProcessingError.unsupportedImage
        }
        return source
    }

    static func sourceInfo(for source: CGImageSource) throws -> NativeImageSourceInfo {
        guard CGImageSourceGetCount(source) > 0,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let widthNumber = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let heightNumber = properties[kCGImagePropertyPixelHeight] as? NSNumber else {
            throw NativeImageProcessingError.unsupportedImage
        }

        let rawWidth = widthNumber.intValue
        let rawHeight = heightNumber.intValue
        guard rawWidth > 0, rawHeight > 0 else {
            throw NativeImageProcessingError.invalidDimensions
        }
        guard rawWidth <= NativeImageSafetyLimits.maximumSourceEdge,
              rawHeight <= NativeImageSafetyLimits.maximumSourceEdge,
              pixelCount(width: rawWidth, height: rawHeight) <= NativeImageSafetyLimits.maximumSourcePixelCount else {
            throw NativeImageProcessingError.sourcePixelLimitExceeded(
                maximumPixels: NativeImageSafetyLimits.maximumSourcePixelCount
            )
        }

        let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        let swapsAxes = (5...8).contains(orientation)
        let typeIdentifier = CGImageSourceGetType(source).map { String($0) }
        return NativeImageSourceInfo(
            rawWidth: rawWidth,
            rawHeight: rawHeight,
            width: swapsAxes ? rawHeight : rawWidth,
            height: swapsAxes ? rawWidth : rawHeight,
            orientation: orientation,
            typeIdentifier: typeIdentifier
        )
    }

    static func decodeOrientedImage(
        from data: Data,
        maximumPixelSize: Int? = nil,
        requireFullResolution: Bool = false
    ) throws -> (image: CGImage, sourceInfo: NativeImageSourceInfo) {
        let source = try makeSource(from: data)
        let info = try sourceInfo(for: source)
        if requireFullResolution {
            try validateDecodedDimensions(width: info.width, height: info.height)
        }

        let sourceEdge = max(info.rawWidth, info.rawHeight)
        let requestedEdge = maximumPixelSize.map { min(sourceEdge, max(1, $0)) } ?? sourceEdge
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: requestedEdge,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw NativeImageProcessingError.unsupportedImage
        }
        try validateDecodedDimensions(width: image.width, height: image.height)
        try Task.checkCancellation()
        return (image, info)
    }

    static func validateDecodedDimensions(width: Int, height: Int) throws {
        guard width > 0, height > 0 else {
            throw NativeImageProcessingError.invalidDimensions
        }
        guard pixelCount(width: width, height: height) <= NativeImageSafetyLimits.maximumDecodedPixelCount else {
            throw NativeImageProcessingError.sourcePixelLimitExceeded(
                maximumPixels: NativeImageSafetyLimits.maximumDecodedPixelCount
            )
        }
    }

    static func validateOutputDimensions(width: Int, height: Int) throws {
        guard width > 0, height > 0 else {
            throw NativeImageProcessingError.invalidDimensions
        }
        guard width <= NativeImageSafetyLimits.maximumOutputEdge,
              height <= NativeImageSafetyLimits.maximumOutputEdge,
              pixelCount(width: width, height: height) <= NativeImageSafetyLimits.maximumOutputPixelCount else {
            throw NativeImageProcessingError.outputPixelLimitExceeded(
                maximumPixels: NativeImageSafetyLimits.maximumOutputPixelCount,
                maximumEdge: NativeImageSafetyLimits.maximumOutputEdge
            )
        }
    }

    static func pixelCount(width: Int, height: Int) -> Int {
        guard width > 0, height > 0, width <= Int.max / height else { return Int.max }
        return width * height
    }

    static func makeCanvas(width: Int, height: Int, opaque: Bool) throws -> CGContext {
        try validateOutputDimensions(width: width, height: height)
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw NativeImageProcessingError.allocationFailed
        }
        if opaque {
            context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        } else {
            context.clear(CGRect(x: 0, y: 0, width: width, height: height))
        }
        context.interpolationQuality = .high
        return context
    }

    static func draw(
        _ image: CGImage,
        in context: CGContext,
        destination: CGRect
    ) {
        context.interpolationQuality = .high
        context.draw(image, in: destination)
    }

    static func encode(
        _ image: CGImage,
        format: NativeImageOutputFormat,
        jpegQuality: Double = 0.92
    ) throws -> NativeImageOutput {
        guard jpegQuality.isFinite, (0...1).contains(jpegQuality) else {
            throw NativeImageProcessingError.invalidOptions
        }
        try validateOutputDimensions(width: image.width, height: image.height)
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            format.contentTypeIdentifier as CFString,
            1,
            nil
        ) else {
            throw NativeImageProcessingError.encodingFailed
        }

        let properties: [CFString: Any]
        switch format {
        case .jpeg:
            properties = [kCGImageDestinationLossyCompressionQuality: jpegQuality]
        case .png:
            properties = [:]
        }
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw NativeImageProcessingError.encodingFailed
        }
        guard UInt64(output.length) <= UInt64(NativeImageSafetyLimits.maximumEncodedBytes) else {
            throw NativeImageProcessingError.allocationFailed
        }
        try Task.checkCancellation()
        return NativeImageOutput(
            data: output as Data,
            width: image.width,
            height: image.height,
            format: format
        )
    }

    static func renderedImage(
        source: CGImage,
        width: Int,
        height: Int,
        opaque: Bool
    ) throws -> CGImage {
        let context = try makeCanvas(width: width, height: height, opaque: opaque)
        draw(source, in: context, destination: CGRect(x: 0, y: 0, width: width, height: height))
        guard let image = context.makeImage() else {
            throw NativeImageProcessingError.allocationFailed
        }
        return image
    }
}

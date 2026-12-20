import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public enum NativeRasterOutputFormat: String, CaseIterable, Codable, Sendable {
    case jpg
    case png
    case webp
    case avif

    public var filenameExtension: String { rawValue }

    public var contentTypeIdentifier: String {
        switch self {
        case .jpg: UTType.jpeg.identifier
        case .png: UTType.png.identifier
        case .webp: "org.webmproject.webp"
        case .avif: "public.avif"
        }
    }

    public var contentType: UTType {
        UTType(contentTypeIdentifier) ?? .image
    }

    public var displayName: String {
        switch self {
        case .jpg: "JPG"
        case .png: "PNG"
        case .webp: "WebP"
        case .avif: "AVIF"
        }
    }
}

public struct NativeRasterResult: Sendable, Equatable {
    public let data: Data
    public let width: Int
    public let height: Int
    public let format: NativeRasterOutputFormat

    public init(data: Data, width: Int, height: Int, format: NativeRasterOutputFormat) {
        self.data = data
        self.width = width
        self.height = height
        self.format = format
    }
}

public struct NativeImageTransformPreview: Sendable, Equatable {
    public let pngData: Data
    public let sourceWidth: Int
    public let sourceHeight: Int

    public init(pngData: Data, sourceWidth: Int, sourceHeight: Int) {
        self.pngData = pngData
        self.sourceWidth = sourceWidth
        self.sourceHeight = sourceHeight
    }
}

public struct NativeImageTransformSafetyLimits: Equatable, Sendable {
    public let maximumInputBytes: UInt64
    public let maximumBatchInputBytes: UInt64
    public let maximumBatchOutputBytes: UInt64
    public let maximumBatchFiles: Int
    public let maximumSourcePixelCount: Int
    public let maximumSourceEdge: Int
    public let maximumDecodedPixelCount: Int
    public let maximumOutputPixelCount: Int
    public let maximumOutputEdge: Int
    public let maximumEncodedBytes: UInt64

    public init(
        maximumInputBytes: UInt64 = 50 * 1_048_576,
        maximumBatchInputBytes: UInt64 = 300 * 1_048_576,
        maximumBatchOutputBytes: UInt64 = 300 * 1_048_576,
        maximumBatchFiles: Int = 20,
        maximumSourcePixelCount: Int = 100_000_000,
        maximumSourceEdge: Int = 32_768,
        maximumDecodedPixelCount: Int = 16_000_000,
        maximumOutputPixelCount: Int = 16_000_000,
        maximumOutputEdge: Int = 8_192,
        maximumEncodedBytes: UInt64 = 128 * 1_048_576
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumBatchInputBytes = maximumBatchInputBytes
        self.maximumBatchOutputBytes = maximumBatchOutputBytes
        self.maximumBatchFiles = maximumBatchFiles
        self.maximumSourcePixelCount = maximumSourcePixelCount
        self.maximumSourceEdge = maximumSourceEdge
        self.maximumDecodedPixelCount = maximumDecodedPixelCount
        self.maximumOutputPixelCount = maximumOutputPixelCount
        self.maximumOutputEdge = maximumOutputEdge
        self.maximumEncodedBytes = maximumEncodedBytes
    }

    public static let production = NativeImageTransformSafetyLimits()
}

public enum NativeImageTransformError: Error, LocalizedError, Equatable {
    case invalidLimits
    case unsupportedInputFormat
    case unsupportedOutputFormat(NativeRasterOutputFormat)
    case inputTooLarge(maximumBytes: UInt64)
    case batchInputTooLarge(maximumBytes: UInt64)
    case batchOutputTooLarge(maximumBytes: UInt64)
    case tooManyFiles(maximum: Int)
    case invalidDimensions
    case sourceLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case decodedLimitExceeded(maximumPixels: Int)
    case outputLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case invalidCrop
    case invalidOptions
    case allocationFailed
    case encodingFailed
    case outputTooLarge(maximumBytes: UInt64)

    public var errorDescription: String? {
        switch self {
        case .invalidLimits:
            "The local image-transform safety limits are invalid."
        case .unsupportedInputFormat:
            "The selected file is not a supported JPG, PNG, WebP, AVIF, GIF, BMP, HEIC, or HEIF image on this device."
        case let .unsupportedOutputFormat(format):
            "This device does not provide a local \(format.displayName) encoder."
        case let .inputTooLarge(maximumBytes):
            "The image exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .batchInputTooLarge(maximumBytes):
            "The selected images exceed the local \(maximumBytes / 1_048_576) MB batch limit."
        case let .batchOutputTooLarge(maximumBytes):
            "The image results exceed the local \(maximumBytes / 1_048_576) MB batch limit."
        case let .tooManyFiles(maximum):
            "Select no more than \(maximum) images."
        case .invalidDimensions:
            "The image has invalid dimensions."
        case let .sourceLimitExceeded(maximumPixels, maximumEdge):
            "The source exceeds \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) pixels per edge."
        case let .decodedLimitExceeded(maximumPixels):
            "The full-resolution image exceeds the local \(maximumPixels / 1_000_000) megapixel decode limit."
        case let .outputLimitExceeded(maximumPixels, maximumEdge):
            "The result must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) pixels per edge."
        case .invalidCrop:
            "The crop size or position is invalid."
        case .invalidOptions:
            "The image options are invalid."
        case .allocationFailed:
            "The image is too large for the available device memory."
        case .encodingFailed:
            "The image result could not be encoded."
        case let .outputTooLarge(maximumBytes):
            "The image result exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        }
    }
}

public enum NativeCropRatioOrientation: String, CaseIterable, Codable, Sendable {
    case landscape
    case portrait

    public func displayName(languageCode: String?) -> String {
        let german = languageCode?.lowercased().hasPrefix("de") == true
        return switch self {
        case .landscape: german ? "Querformat" : "Landscape"
        case .portrait: german ? "Hochformat" : "Portrait"
        }
    }
}

public enum NativeImageEditCropMode: String, CaseIterable, Codable, Sendable {
    case free
    case original
    case square = "1:1"
    case fourThree = "4:3"
    case threeTwo = "3:2"
    case sixteenNine = "16:9"

    public func displayName(
        languageCode: String?,
        orientation: NativeCropRatioOrientation = .landscape
    ) -> String {
        let german = languageCode?.lowercased().hasPrefix("de") == true
        return switch self {
        case .free: german ? "Frei" : "Free"
        case .original: german ? "Originalformat" : "Original ratio"
        case .square: "1:1"
        case .fourThree: orientation == .portrait ? "3:4" : "4:3"
        case .threeTwo: orientation == .portrait ? "2:3" : "3:2"
        case .sixteenNine: orientation == .portrait ? "9:16" : "16:9"
        }
    }

    public var supportsOrientation: Bool {
        switch self {
        case .fourThree, .threeTwo, .sixteenNine: true
        case .free, .original, .square: false
        }
    }

    fileprivate func ratioComponents(
        orientation: NativeCropRatioOrientation
    ) -> (width: Int, height: Int)? {
        switch self {
        case .free: nil
        case .original: nil
        case .square: (1, 1)
        case .fourThree: orientation == .portrait ? (3, 4) : (4, 3)
        case .threeTwo: orientation == .portrait ? (2, 3) : (3, 2)
        case .sixteenNine: orientation == .portrait ? (9, 16) : (16, 9)
        }
    }
}

public enum NativeImageQuarterTurn: String, CaseIterable, Codable, Sendable {
    case none
    case left
    case right
    case half

    fileprivate var clockwiseTurns: Int {
        switch self {
        case .none: 0
        case .left: 3
        case .right: 1
        case .half: 2
        }
    }
}

public struct NativeImageEditRequest: Sendable, Equatable {
    public let cropMode: NativeImageEditCropMode
    /// Fixed non-square crops exchange their width and height in portrait orientation.
    public let cropOrientation: NativeCropRatioOrientation
    public let rotation: NativeImageQuarterTurn
    public let flipHorizontal: Bool
    public let flipVertical: Bool
    /// 0 is left and 1 is right within the remaining horizontal crop travel.
    public let horizontalPosition: Double
    /// 0 is top and 1 is bottom within the remaining vertical crop travel.
    public let verticalPosition: Double
    /// Fixed-ratio crops use 1 for the largest fitting crop and up to 8 for a tighter crop.
    public let zoom: Double
    /// Free crops use an independent percentage of the transformed source width.
    public let freeWidthPercent: Double
    /// Free crops use an independent percentage of the transformed source height.
    public let freeHeightPercent: Double
    public let format: NativeRasterOutputFormat
    public let jpegQuality: Double

    public init(
        cropMode: NativeImageEditCropMode = .original,
        cropOrientation: NativeCropRatioOrientation = .landscape,
        rotation: NativeImageQuarterTurn = .none,
        flipHorizontal: Bool = false,
        flipVertical: Bool = false,
        horizontalPosition: Double = 0.5,
        verticalPosition: Double = 0.5,
        zoom: Double = 1,
        freeWidthPercent: Double = 100,
        freeHeightPercent: Double = 100,
        format: NativeRasterOutputFormat = .jpg,
        jpegQuality: Double = 0.92
    ) {
        self.cropMode = cropMode
        self.cropOrientation = cropOrientation
        self.rotation = rotation
        self.flipHorizontal = flipHorizontal
        self.flipVertical = flipVertical
        self.horizontalPosition = horizontalPosition
        self.verticalPosition = verticalPosition
        self.zoom = zoom
        self.freeWidthPercent = freeWidthPercent
        self.freeHeightPercent = freeHeightPercent
        self.format = format
        self.jpegQuality = jpegQuality
    }
}

public struct NativeImageDimensionRequest: Sendable, Equatable {
    public let mode: ImageResizeMode
    public let width: Double
    public let height: Double
    public let lockAspectRatio: Bool
    public let editedAxis: ImageResizeEditedAxis
    public let format: NativeRasterOutputFormat
    public let jpegQuality: Double

    public init(
        mode: ImageResizeMode = .pixels,
        width: Double,
        height: Double,
        lockAspectRatio: Bool = true,
        editedAxis: ImageResizeEditedAxis = .width,
        format: NativeRasterOutputFormat = .jpg,
        jpegQuality: Double = 0.92
    ) {
        self.mode = mode
        self.width = width
        self.height = height
        self.lockAspectRatio = lockAspectRatio
        self.editedAxis = editedAxis
        self.format = format
        self.jpegQuality = jpegQuality
    }
}

public enum NativeImageTransformService {
    public static let supportedInputTypeIdentifiers: Set<String> = [
        UTType.jpeg.identifier,
        UTType.png.identifier,
        "org.webmproject.webp",
        "public.avif",
        "public.avis",
        "com.compuserve.gif",
        "com.microsoft.bmp",
        "public.heic",
        "public.heics",
        "public.heif",
    ]

    public static var availableOutputFormats: [NativeRasterOutputFormat] {
        NativeRasterOutputFormat.allCases.filter(isOutputFormatAvailable)
    }

    public static func isOutputFormatAvailable(_ format: NativeRasterOutputFormat) -> Bool {
        let identifiers = CGImageDestinationCopyTypeIdentifiers() as? [String] ?? []
        return identifiers.contains(format.contentTypeIdentifier)
    }

    public static func validateBatchFileURLs(
        _ urls: [URL],
        limits: NativeImageTransformSafetyLimits = .production
    ) throws {
        try validate(limits: limits)
        guard !urls.isEmpty else { throw NativeImageTransformError.invalidOptions }
        guard urls.count <= limits.maximumBatchFiles else {
            throw NativeImageTransformError.tooManyFiles(maximum: limits.maximumBatchFiles)
        }
        var total: UInt64 = 0
        for url in urls {
            try Task.checkCancellation()
            let size = try SecurityScopedFileAccess.fileSize(at: url)
            guard size <= limits.maximumInputBytes else {
                throw NativeImageTransformError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
            }
            guard size <= limits.maximumBatchInputBytes - total else {
                throw NativeImageTransformError.batchInputTooLarge(maximumBytes: limits.maximumBatchInputBytes)
            }
            total += size
        }
    }

    public static func previewFile(
        at url: URL,
        maximumEdge: Int = 1_024,
        limits: NativeImageTransformSafetyLimits = .production
    ) async throws -> NativeImageTransformPreview {
        try await detachedFileOperation(url: url, limits: limits) { data in
            try preview(data: data, maximumEdge: maximumEdge, limits: limits)
        }
    }

    public static func preview(
        data: Data,
        maximumEdge: Int = 1_024,
        limits: NativeImageTransformSafetyLimits = .production
    ) throws -> NativeImageTransformPreview {
        guard (64...2_048).contains(maximumEdge) else {
            throw NativeImageTransformError.invalidOptions
        }
        let source = try sourceAndInfo(data: data, limits: limits)
        let image = try decode(
            source: source.source,
            info: source.info,
            maximumPixelSize: maximumEdge,
            fullResolution: false,
            limits: limits
        )
        let rendered = try renderStandardImage(
            image,
            width: image.width,
            height: image.height,
            opaque: false,
            limits: limits
        )
        let output = try encode(rendered, format: .png, quality: 1, limits: limits)
        return NativeImageTransformPreview(
            pngData: output.data,
            sourceWidth: source.info.width,
            sourceHeight: source.info.height
        )
    }

    public static func convertFile(
        at url: URL,
        to format: NativeRasterOutputFormat,
        limits: NativeImageTransformSafetyLimits = .production
    ) async throws -> NativeRasterResult {
        try await detachedFileOperation(url: url, limits: limits) { data in
            try convert(data: data, to: format, limits: limits)
        }
    }

    public static func convert(
        data: Data,
        to format: NativeRasterOutputFormat,
        limits: NativeImageTransformSafetyLimits = .production
    ) throws -> NativeRasterResult {
        let decoded = try decode(data: data, fullResolution: true, limits: limits)
        try validateOutput(width: decoded.image.width, height: decoded.image.height, limits: limits)
        let rendered = try renderStandardImage(
            decoded.image,
            width: decoded.image.width,
            height: decoded.image.height,
            opaque: format == .jpg,
            limits: limits
        )
        return try encode(rendered, format: format, quality: 0.92, limits: limits)
    }

    public static func resizeFile(
        at url: URL,
        request: NativeImageDimensionRequest,
        limits: NativeImageTransformSafetyLimits = .production
    ) async throws -> NativeRasterResult {
        try await detachedFileOperation(url: url, limits: limits) { data in
            try resize(data: data, request: request, limits: limits)
        }
    }

    public static func resize(
        data: Data,
        request: NativeImageDimensionRequest,
        limits: NativeImageTransformSafetyLimits = .production
    ) throws -> NativeRasterResult {
        let source = try sourceAndInfo(data: data, limits: limits)
        let calculation = try ImageResizeService.calculate(
            sourceWidth: source.info.width,
            sourceHeight: source.info.height,
            request: ImageResizeRequest(
                mode: request.mode,
                width: request.width,
                height: request.height,
                lockAspectRatio: request.lockAspectRatio,
                editedAxis: request.editedAxis,
                format: .jpeg,
                jpegQuality: request.jpegQuality
            )
        )
        try validateQuality(request.jpegQuality)
        try validateOutput(width: calculation.width, height: calculation.height, limits: limits)
        let decoded = try decode(
            source: source.source,
            info: source.info,
            maximumPixelSize: max(calculation.width, calculation.height),
            fullResolution: false,
            limits: limits
        )
        let rendered = try renderStandardImage(
            decoded,
            width: calculation.width,
            height: calculation.height,
            opaque: request.format == .jpg,
            limits: limits
        )
        return try encode(
            rendered,
            format: request.format,
            quality: request.jpegQuality,
            limits: limits
        )
    }

    public static func editFile(
        at url: URL,
        request: NativeImageEditRequest,
        limits: NativeImageTransformSafetyLimits = .production
    ) async throws -> NativeRasterResult {
        try await detachedFileOperation(url: url, limits: limits) { data in
            try edit(data: data, request: request, limits: limits)
        }
    }

    public static func edit(
        data: Data,
        request: NativeImageEditRequest,
        limits: NativeImageTransformSafetyLimits = .production
    ) throws -> NativeRasterResult {
        try validateEditRequest(request)
        let decoded = try decode(data: data, fullResolution: true, limits: limits)
        let transformed = try transform(
            decoded.image,
            rotation: request.rotation,
            flipHorizontal: request.flipHorizontal,
            flipVertical: request.flipVertical,
            limits: limits
        )
        let crop = try cropRect(
            width: transformed.width,
            height: transformed.height,
            request: request
        )
        try validateOutput(width: Int(crop.width), height: Int(crop.height), limits: limits)
        guard let cropped = transformed.cropping(to: crop) else {
            throw NativeImageTransformError.invalidCrop
        }
        let rendered = try renderStandardImage(
            cropped,
            width: cropped.width,
            height: cropped.height,
            opaque: request.format == .jpg,
            limits: limits
        )
        return try encode(
            rendered,
            format: request.format,
            quality: request.jpegQuality,
            limits: limits
        )
    }

    public static func cropRect(
        width: Int,
        height: Int,
        request: NativeImageEditRequest
    ) throws -> CGRect {
        try validateEditRequest(request)
        guard width > 0, height > 0 else { throw NativeImageTransformError.invalidDimensions }

        let cropWidth: Double
        let cropHeight: Double
        switch request.cropMode {
        case .free:
            cropWidth = Double(width) * request.freeWidthPercent / 100
            cropHeight = Double(height) * request.freeHeightPercent / 100
        case .original:
            cropWidth = Double(width) / request.zoom
            cropHeight = Double(height) / request.zoom
        case .square, .fourThree, .threeTwo, .sixteenNine:
            guard let ratio = request.cropMode.ratioComponents(orientation: request.cropOrientation) else {
                throw NativeImageTransformError.invalidCrop
            }
            let largestUnits = min(width / ratio.width, height / ratio.height)
            guard largestUnits >= 1 else {
                throw NativeImageTransformError.invalidCrop
            }
            let units = max(1, Int((Double(largestUnits) / request.zoom).rounded(.down)))
            cropWidth = Double(units * ratio.width)
            cropHeight = Double(units * ratio.height)
        }

        let integralWidth = max(1, min(width, Int(cropWidth.rounded(.down))))
        let integralHeight = max(1, min(height, Int(cropHeight.rounded(.down))))
        let horizontalTravel = width - integralWidth
        let verticalTravel = height - integralHeight
        let x = Int((Double(horizontalTravel) * request.horizontalPosition).rounded())
        let y = Int((Double(verticalTravel) * request.verticalPosition).rounded())
        return CGRect(x: x, y: y, width: integralWidth, height: integralHeight)
    }

    private struct SourceInfo {
        let rawWidth: Int
        let rawHeight: Int
        let width: Int
        let height: Int
        let orientation: Int
    }

    private static func detachedFileOperation<T: Sendable>(
        url: URL,
        limits: NativeImageTransformSafetyLimits,
        operation: @escaping @Sendable (Data) throws -> T
    ) async throws -> T {
        // Reject injected configurations before they can weaken the production read bound.
        try validate(limits: limits)
        let worker = Task.detached(priority: .userInitiated) {
            let data: Data
            do {
                data = try BoundedFileReader.read(from: url, maximumBytes: limits.maximumInputBytes)
            } catch let error as BoundedFileError {
                switch error {
                case let .inputTooLarge(maximumBytes):
                    throw NativeImageTransformError.inputTooLarge(maximumBytes: maximumBytes)
                case .unreadable:
                    throw NativeImageTransformError.unsupportedInputFormat
                }
            }
            return try operation(data)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    private static func sourceAndInfo(
        data: Data,
        limits: NativeImageTransformSafetyLimits
    ) throws -> (source: CGImageSource, info: SourceInfo) {
        try validate(limits: limits)
        guard UInt64(data.count) <= limits.maximumInputBytes else {
            throw NativeImageTransformError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        }
        try Task.checkCancellation()
        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ), let identifier = CGImageSourceGetType(source).map({ String($0) }),
              supportedInputTypeIdentifiers.contains(identifier),
              CGImageSourceGetCount(source) > 0,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let widthValue = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let heightValue = properties[kCGImagePropertyPixelHeight] as? NSNumber else {
            throw NativeImageTransformError.unsupportedInputFormat
        }
        let rawWidth = widthValue.intValue
        let rawHeight = heightValue.intValue
        guard rawWidth > 0, rawHeight > 0 else {
            throw NativeImageTransformError.invalidDimensions
        }
        guard rawWidth <= limits.maximumSourceEdge,
              rawHeight <= limits.maximumSourceEdge,
              pixelCount(rawWidth, rawHeight) <= limits.maximumSourcePixelCount else {
            throw NativeImageTransformError.sourceLimitExceeded(
                maximumPixels: limits.maximumSourcePixelCount,
                maximumEdge: limits.maximumSourceEdge
            )
        }
        let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        let swapsAxes = (5...8).contains(orientation)
        return (
            source,
            SourceInfo(
                rawWidth: rawWidth,
                rawHeight: rawHeight,
                width: swapsAxes ? rawHeight : rawWidth,
                height: swapsAxes ? rawWidth : rawHeight,
                orientation: orientation
            )
        )
    }

    private static func decode(
        data: Data,
        fullResolution: Bool,
        limits: NativeImageTransformSafetyLimits
    ) throws -> (image: CGImage, info: SourceInfo) {
        let value = try sourceAndInfo(data: data, limits: limits)
        return (
            try decode(
                source: value.source,
                info: value.info,
                maximumPixelSize: max(value.info.rawWidth, value.info.rawHeight),
                fullResolution: fullResolution,
                limits: limits
            ),
            value.info
        )
    }

    private static func decode(
        source: CGImageSource,
        info: SourceInfo,
        maximumPixelSize: Int,
        fullResolution: Bool,
        limits: NativeImageTransformSafetyLimits
    ) throws -> CGImage {
        if fullResolution, pixelCount(info.width, info.height) > limits.maximumDecodedPixelCount {
            throw NativeImageTransformError.decodedLimitExceeded(
                maximumPixels: limits.maximumDecodedPixelCount
            )
        }
        let requestedEdge = min(
            max(info.rawWidth, info.rawHeight),
            max(1, maximumPixelSize)
        )
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: requestedEdge,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw NativeImageTransformError.unsupportedInputFormat
        }
        guard image.width > 0, image.height > 0 else {
            throw NativeImageTransformError.invalidDimensions
        }
        guard pixelCount(image.width, image.height) <= limits.maximumDecodedPixelCount else {
            throw NativeImageTransformError.decodedLimitExceeded(
                maximumPixels: limits.maximumDecodedPixelCount
            )
        }
        try Task.checkCancellation()
        return image
    }

    private static func validateEditRequest(_ request: NativeImageEditRequest) throws {
        guard request.horizontalPosition.isFinite,
              request.verticalPosition.isFinite,
              request.zoom.isFinite,
              request.freeWidthPercent.isFinite,
              request.freeHeightPercent.isFinite,
              (0...1).contains(request.horizontalPosition),
              (0...1).contains(request.verticalPosition),
              (1...8).contains(request.zoom),
              (1...100).contains(request.freeWidthPercent),
              (1...100).contains(request.freeHeightPercent) else {
            throw NativeImageTransformError.invalidCrop
        }
        try validateQuality(request.jpegQuality)
    }

    private static func validate(limits: NativeImageTransformSafetyLimits) throws {
        let production = NativeImageTransformSafetyLimits.production
        guard limits.maximumInputBytes > 0,
              limits.maximumInputBytes <= production.maximumInputBytes,
              limits.maximumBatchInputBytes > 0,
              limits.maximumBatchInputBytes <= production.maximumBatchInputBytes,
              limits.maximumBatchOutputBytes > 0,
              limits.maximumBatchOutputBytes <= production.maximumBatchOutputBytes,
              (1...production.maximumBatchFiles).contains(limits.maximumBatchFiles),
              limits.maximumSourcePixelCount > 0,
              limits.maximumSourcePixelCount <= production.maximumSourcePixelCount,
              limits.maximumSourceEdge > 0,
              limits.maximumSourceEdge <= production.maximumSourceEdge,
              limits.maximumDecodedPixelCount > 0,
              limits.maximumDecodedPixelCount <= production.maximumDecodedPixelCount,
              limits.maximumOutputPixelCount > 0,
              limits.maximumOutputPixelCount <= production.maximumOutputPixelCount,
              limits.maximumOutputEdge > 0,
              limits.maximumOutputEdge <= production.maximumOutputEdge,
              limits.maximumEncodedBytes > 0,
              limits.maximumEncodedBytes <= production.maximumEncodedBytes else {
            throw NativeImageTransformError.invalidLimits
        }
    }

    private static func validateQuality(_ value: Double) throws {
        guard value.isFinite, (0...1).contains(value) else {
            throw NativeImageTransformError.invalidOptions
        }
    }

    private static func validateOutput(
        width: Int,
        height: Int,
        limits: NativeImageTransformSafetyLimits
    ) throws {
        guard width > 0, height > 0 else {
            throw NativeImageTransformError.invalidDimensions
        }
        guard width <= limits.maximumOutputEdge,
              height <= limits.maximumOutputEdge,
              pixelCount(width, height) <= limits.maximumOutputPixelCount else {
            throw NativeImageTransformError.outputLimitExceeded(
                maximumPixels: limits.maximumOutputPixelCount,
                maximumEdge: limits.maximumOutputEdge
            )
        }
    }

    private static func makeCanvas(
        width: Int,
        height: Int,
        opaque: Bool,
        limits: NativeImageTransformSafetyLimits
    ) throws -> CGContext {
        try validateOutput(width: width, height: height, limits: limits)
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
            throw NativeImageTransformError.allocationFailed
        }
        if opaque {
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        } else {
            context.clear(CGRect(x: 0, y: 0, width: width, height: height))
        }
        context.interpolationQuality = .high
        return context
    }

    private static func renderStandardImage(
        _ image: CGImage,
        width: Int,
        height: Int,
        opaque: Bool,
        limits: NativeImageTransformSafetyLimits
    ) throws -> CGImage {
        let context = try makeCanvas(width: width, height: height, opaque: opaque, limits: limits)
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let result = context.makeImage() else {
            throw NativeImageTransformError.allocationFailed
        }
        return result
    }

    private static func transform(
        _ image: CGImage,
        rotation: NativeImageQuarterTurn,
        flipHorizontal: Bool,
        flipVertical: Bool,
        limits: NativeImageTransformSafetyLimits
    ) throws -> CGImage {
        let turns = rotation.clockwiseTurns
        let swapsAxes = turns % 2 == 1
        let width = swapsAxes ? image.height : image.width
        let height = swapsAxes ? image.width : image.height
        let context = try makeCanvas(width: width, height: height, opaque: false, limits: limits)

        // Work around the centre so rotation and both destination-axis flips share one
        // bounded affine transform. Chaining edge translations after a negative scale can
        // move the drawing outside the bitmap on Quartz.
        context.translateBy(x: CGFloat(width) / 2, y: CGFloat(height) / 2)
        context.scaleBy(
            x: flipHorizontal ? -1 : 1,
            y: flipVertical ? -1 : 1
        )
        switch turns {
        case 1:
            context.rotate(by: -.pi / 2)
        case 2:
            context.rotate(by: .pi)
        case 3:
            context.rotate(by: .pi / 2)
        default:
            break
        }
        context.draw(
            image,
            in: CGRect(
                x: -CGFloat(image.width) / 2,
                y: -CGFloat(image.height) / 2,
                width: CGFloat(image.width),
                height: CGFloat(image.height)
            )
        )
        guard let result = context.makeImage() else {
            throw NativeImageTransformError.allocationFailed
        }
        return result
    }

    private static func encode(
        _ image: CGImage,
        format: NativeRasterOutputFormat,
        quality: Double,
        limits: NativeImageTransformSafetyLimits
    ) throws -> NativeRasterResult {
        try validateQuality(quality)
        guard isOutputFormatAvailable(format) else {
            throw NativeImageTransformError.unsupportedOutputFormat(format)
        }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            format.contentTypeIdentifier as CFString,
            1,
            nil
        ) else {
            throw NativeImageTransformError.unsupportedOutputFormat(format)
        }
        let properties: [CFString: Any] = format == .png
            ? [:]
            : [kCGImageDestinationLossyCompressionQuality: quality]
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination), output.length > 0 else {
            throw NativeImageTransformError.encodingFailed
        }
        guard UInt64(output.length) <= limits.maximumEncodedBytes else {
            throw NativeImageTransformError.outputTooLarge(maximumBytes: limits.maximumEncodedBytes)
        }
        let data = output as Data
        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ), CGImageSourceGetCount(source) == 1,
           CGImageSourceGetType(source).map({ String($0) }) == format.contentTypeIdentifier,
           let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
           (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == image.width,
           (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == image.height else {
            throw NativeImageTransformError.encodingFailed
        }
        try Task.checkCancellation()
        return NativeRasterResult(
            data: data,
            width: image.width,
            height: image.height,
            format: format
        )
    }

    private static func pixelCount(_ width: Int, _ height: Int) -> Int {
        guard width > 0, height > 0, width <= Int.max / height else { return Int.max }
        return width * height
    }
}

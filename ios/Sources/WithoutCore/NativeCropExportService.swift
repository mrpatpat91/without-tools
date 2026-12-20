import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public enum SocialImagePreset: String, CaseIterable, Codable, Sendable {
    case instagramPost = "instagram_post"
    case instagramPortrait = "instagram_portrait"
    case instagramStory = "instagram_story"
    case tiktok
    case youtubeThumbnail = "youtube_thumbnail"
    case linkedinBanner = "linkedin_banner"
    case xHeader = "x_header"

    public var width: Int {
        switch self {
        case .instagramPost: 1_080
        case .instagramPortrait, .instagramStory, .tiktok: 1_080
        case .youtubeThumbnail: 1_280
        case .linkedinBanner: 1_584
        case .xHeader: 1_500
        }
    }

    public var height: Int {
        switch self {
        case .instagramPost: 1_080
        case .instagramPortrait: 1_350
        case .instagramStory, .tiktok: 1_920
        case .youtubeThumbnail: 720
        case .linkedinBanner: 396
        case .xHeader: 500
        }
    }

    public func displayName(languageCode: String?) -> String {
        let german = languageCode?.lowercased().hasPrefix("de") == true
        return switch self {
        case .instagramPost: "Instagram Post 1:1"
        case .instagramPortrait: "Instagram Portrait 4:5"
        case .instagramStory: "Story/Reel 9:16"
        case .tiktok: "TikTok 9:16"
        case .youtubeThumbnail: "YouTube Thumbnail 16:9"
        case .linkedinBanner: german ? "LinkedIn-Banner 4:1" : "LinkedIn Banner 4:1"
        case .xHeader: german ? "X-Header 3:1" : "X Header 3:1"
        }
    }
}

public struct NormalizedCropSelection: Codable, Equatable, Sendable {
    /// A normalized position within the available horizontal crop travel: 0 is left and 1 is right.
    public let horizontal: Double
    /// A normalized position within the available vertical crop travel: 0 is top and 1 is bottom.
    public let vertical: Double
    /// A crop magnification. 1 uses the largest crop for the target ratio; 8 is the production maximum.
    public let zoom: Double

    public init(horizontal: Double = 0.5, vertical: Double = 0.5, zoom: Double = 1) {
        self.horizontal = horizontal
        self.vertical = vertical
        self.zoom = zoom
    }

    public static let centered = NormalizedCropSelection()
}

public struct NativeCropRect: Codable, Equatable, Sendable {
    /// Top-left-origin source coordinates, always inside the orientation-normalized source image.
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    var cgRect: CGRect {
        CGRect(x: x, y: y, width: width, height: height)
    }
}

public enum NativeCropExportError: Error, LocalizedError, Equatable {
    case invalidSelection
    case sourceTooSmall(minimumWidth: Int, minimumHeight: Int)
    case sourceEdgeLimitExceeded(maximumEdge: Int)
    case decodedLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case encodingFailed

    public var errorDescription: String? {
        switch self {
        case .invalidSelection:
            "The crop position or zoom is invalid."
        case let .sourceTooSmall(minimumWidth, minimumHeight):
            "The source image must be at least \(minimumWidth) × \(minimumHeight) pixels."
        case let .sourceEdgeLimitExceeded(maximumEdge):
            "The source image exceeds the local \(maximumEdge)-pixel edge limit."
        case let .decodedLimitExceeded(maximumPixels, maximumEdge):
            "The decoded image must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) pixels per edge."
        case .encodingFailed:
            "The JPEG result could not be encoded."
        }
    }
}

public enum NativeCropExportLimits {
    public static let maximumZoom = 8.0
    public static let socialJPEGQuality = 0.93
    public static let passportJPEGQuality = 0.95
    public static let socialDPI = 72
    public static let passportDPI = 300
}

public struct NativeCropExportSafetyLimits: Equatable, Sendable {
    public let maximumInputBytes: UInt64
    public let maximumSourcePixelCount: Int
    public let maximumSourceEdge: Int
    public let maximumDecodedPixelCount: Int
    public let maximumDecodedEdge: Int
    public let maximumOutputPixelCount: Int
    public let maximumOutputEdge: Int
    public let maximumEncodedBytes: UInt64

    public init(
        maximumInputBytes: UInt64 = NativeImageSafetyLimits.maximumInputBytes,
        maximumSourcePixelCount: Int = NativeImageSafetyLimits.maximumSourcePixelCount,
        maximumSourceEdge: Int = NativeImageSafetyLimits.maximumSourceEdge,
        maximumDecodedPixelCount: Int = NativeImageSafetyLimits.maximumDecodedPixelCount,
        maximumDecodedEdge: Int = NativeImageSafetyLimits.maximumOutputEdge,
        maximumOutputPixelCount: Int = NativeImageSafetyLimits.maximumOutputPixelCount,
        maximumOutputEdge: Int = NativeImageSafetyLimits.maximumOutputEdge,
        maximumEncodedBytes: UInt64 = UInt64(NativeImageSafetyLimits.maximumEncodedBytes)
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumSourcePixelCount = maximumSourcePixelCount
        self.maximumSourceEdge = maximumSourceEdge
        self.maximumDecodedPixelCount = maximumDecodedPixelCount
        self.maximumDecodedEdge = maximumDecodedEdge
        self.maximumOutputPixelCount = maximumOutputPixelCount
        self.maximumOutputEdge = maximumOutputEdge
        self.maximumEncodedBytes = maximumEncodedBytes
    }

    public static let production = NativeCropExportSafetyLimits()
}

public enum PassportPhotoContract {
    public static let photoWidth = 413
    public static let photoHeight = 531
    public static let sheetWidth = 1_181
    public static let sheetHeight = 1_772
    public static let sheetColumns = 2
    public static let sheetRows = 3
    public static let photoCount = sheetColumns * sheetRows
    public static let dpi = 300

    /// Bottom-left-origin print-sheet placements matching the browser's deterministic 2 × 3 layout.
    public static var sheetPhotoRects: [NativeCropRect] {
        let marginX = Int(
            (Double(sheetWidth - photoWidth * sheetColumns) / 2).rounded()
        )
        let marginY = Int(
            (Double(sheetHeight - photoHeight * sheetRows) / 2).rounded()
        )
        return (0..<sheetRows).flatMap { row in
            (0..<sheetColumns).map { column in
                NativeCropRect(
                    x: Double(marginX + column * photoWidth),
                    y: Double(marginY + row * photoHeight),
                    width: Double(photoWidth),
                    height: Double(photoHeight)
                )
            }
        }
    }
}

public struct NativeSocialCropResult: Sendable, Equatable {
    public let output: NativeImageOutput
    public let preset: SocialImagePreset
    public let sourceWidth: Int
    public let sourceHeight: Int
    public let crop: NativeCropRect
    public let selection: NormalizedCropSelection

    public init(
        output: NativeImageOutput,
        preset: SocialImagePreset,
        sourceWidth: Int,
        sourceHeight: Int,
        crop: NativeCropRect,
        selection: NormalizedCropSelection
    ) {
        self.output = output
        self.preset = preset
        self.sourceWidth = sourceWidth
        self.sourceHeight = sourceHeight
        self.crop = crop
        self.selection = selection
    }
}

public struct NativePassportPhotoResult: Sendable, Equatable {
    public let photo: NativeImageOutput
    public let sheet: NativeImageOutput
    public let sourceWidth: Int
    public let sourceHeight: Int
    public let crop: NativeCropRect
    public let selection: NormalizedCropSelection

    public init(
        photo: NativeImageOutput,
        sheet: NativeImageOutput,
        sourceWidth: Int,
        sourceHeight: Int,
        crop: NativeCropRect,
        selection: NormalizedCropSelection
    ) {
        self.photo = photo
        self.sheet = sheet
        self.sourceWidth = sourceWidth
        self.sourceHeight = sourceHeight
        self.crop = crop
        self.selection = selection
    }
}

public enum CropExportGeometry {
    public static func clampedSelection(_ selection: NormalizedCropSelection) throws -> NormalizedCropSelection {
        guard selection.horizontal.isFinite,
              selection.vertical.isFinite,
              selection.zoom.isFinite else {
            throw NativeCropExportError.invalidSelection
        }
        return NormalizedCropSelection(
            horizontal: min(1, max(0, selection.horizontal)),
            vertical: min(1, max(0, selection.vertical)),
            zoom: min(NativeCropExportLimits.maximumZoom, max(1, selection.zoom))
        )
    }

    public static func cropRect(
        sourceWidth: Int,
        sourceHeight: Int,
        targetWidth: Int,
        targetHeight: Int,
        selection: NormalizedCropSelection
    ) throws -> NativeCropRect {
        guard sourceWidth > 0,
              sourceHeight > 0,
              targetWidth > 0,
              targetHeight > 0 else {
            throw NativeImageProcessingError.invalidDimensions
        }
        let resolved = try clampedSelection(selection)
        let sourceWidthValue = Double(sourceWidth)
        let sourceHeightValue = Double(sourceHeight)
        let targetRatio = Double(targetWidth) / Double(targetHeight)
        let sourceRatio = sourceWidthValue / sourceHeightValue

        let baseWidth: Double
        let baseHeight: Double
        if sourceRatio > targetRatio {
            baseHeight = sourceHeightValue
            baseWidth = baseHeight * targetRatio
        } else {
            baseWidth = sourceWidthValue
            baseHeight = baseWidth / targetRatio
        }

        let cropWidth = baseWidth / resolved.zoom
        let cropHeight = baseHeight / resolved.zoom
        guard cropWidth.isFinite,
              cropHeight.isFinite,
              cropWidth > 0,
              cropHeight > 0 else {
            throw NativeCropExportError.invalidSelection
        }
        let availableX = max(0, sourceWidthValue - cropWidth)
        let availableY = max(0, sourceHeightValue - cropHeight)
        return NativeCropRect(
            x: availableX * resolved.horizontal,
            y: availableY * resolved.vertical,
            width: cropWidth,
            height: cropHeight
        )
    }
}

public enum NativeCropExportService {
    public static func socialFile(
        at url: URL,
        preset: SocialImagePreset,
        selection: NormalizedCropSelection = .centered,
        limits: NativeCropExportSafetyLimits = .production
    ) async throws -> NativeSocialCropResult {
        let worker = Task.detached(priority: .userInitiated) {
            let data = try CropExportSupport.readBoundedData(at: url, limits: limits)
            return try social(data: data, preset: preset, selection: selection, limits: limits)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func social(
        data: Data,
        preset: SocialImagePreset,
        selection: NormalizedCropSelection = .centered,
        limits: NativeCropExportSafetyLimits = .production
    ) throws -> NativeSocialCropResult {
        try Task.checkCancellation()
        let decoded = try CropExportSupport.decodeValidatedImage(data, limits: limits)
        let resolvedSelection = try CropExportGeometry.clampedSelection(selection)
        let crop = try CropExportGeometry.cropRect(
            sourceWidth: decoded.image.width,
            sourceHeight: decoded.image.height,
            targetWidth: preset.width,
            targetHeight: preset.height,
            selection: resolvedSelection
        )
        let image = try CropExportSupport.renderCrop(
            source: decoded.image,
            crop: crop,
            targetWidth: preset.width,
            targetHeight: preset.height,
            limits: limits
        )
        let output = try CropExportSupport.encodeJPEG(
            image,
            quality: NativeCropExportLimits.socialJPEGQuality,
            dpi: NativeCropExportLimits.socialDPI,
            limits: limits
        )
        return NativeSocialCropResult(
            output: output,
            preset: preset,
            sourceWidth: decoded.image.width,
            sourceHeight: decoded.image.height,
            crop: crop,
            selection: resolvedSelection
        )
    }

    public static func passportFile(
        at url: URL,
        selection: NormalizedCropSelection = .centered,
        limits: NativeCropExportSafetyLimits = .production
    ) async throws -> NativePassportPhotoResult {
        let worker = Task.detached(priority: .userInitiated) {
            let data = try CropExportSupport.readBoundedData(at: url, limits: limits)
            return try passport(data: data, selection: selection, limits: limits)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func passport(
        data: Data,
        selection: NormalizedCropSelection = .centered,
        limits: NativeCropExportSafetyLimits = .production
    ) throws -> NativePassportPhotoResult {
        try Task.checkCancellation()
        let decoded = try CropExportSupport.decodeValidatedImage(data, limits: limits)
        guard decoded.image.width >= 7, decoded.image.height >= 9 else {
            throw NativeCropExportError.sourceTooSmall(minimumWidth: 7, minimumHeight: 9)
        }
        let resolvedSelection = try CropExportGeometry.clampedSelection(selection)
        let crop = try CropExportGeometry.cropRect(
            sourceWidth: decoded.image.width,
            sourceHeight: decoded.image.height,
            targetWidth: PassportPhotoContract.photoWidth,
            targetHeight: PassportPhotoContract.photoHeight,
            selection: resolvedSelection
        )
        let photoImage = try CropExportSupport.renderCrop(
            source: decoded.image,
            crop: crop,
            targetWidth: PassportPhotoContract.photoWidth,
            targetHeight: PassportPhotoContract.photoHeight,
            limits: limits
        )
        let photo = try CropExportSupport.encodeJPEG(
            photoImage,
            quality: NativeCropExportLimits.passportJPEGQuality,
            dpi: PassportPhotoContract.dpi,
            limits: limits
        )
        let sheetImage = try CropExportSupport.makePassportSheet(photo: photoImage, limits: limits)
        let sheet = try CropExportSupport.encodeJPEG(
            sheetImage,
            quality: NativeCropExportLimits.passportJPEGQuality,
            dpi: PassportPhotoContract.dpi,
            limits: limits
        )
        return NativePassportPhotoResult(
            photo: photo,
            sheet: sheet,
            sourceWidth: decoded.image.width,
            sourceHeight: decoded.image.height,
            crop: crop,
            selection: resolvedSelection
        )
    }
}

private enum CropExportSupport {
    static func readBoundedData(
        at url: URL,
        limits: NativeCropExportSafetyLimits
    ) throws -> Data {
        try validateLimits(limits)
        do {
            return try BoundedFileReader.read(from: url, maximumBytes: limits.maximumInputBytes)
        } catch let error as BoundedFileError {
            switch error {
            case let .inputTooLarge(maximumBytes):
                throw NativeImageProcessingError.inputTooLarge(maximumBytes: maximumBytes)
            case .unreadable:
                throw NativeImageProcessingError.unreadableInput
            }
        }
    }

    static func decodeValidatedImage(
        _ data: Data,
        limits: NativeCropExportSafetyLimits
    ) throws -> (image: CGImage, sourceInfo: NativeImageSourceInfo) {
        try Task.checkCancellation()
        try validateLimits(limits)
        guard UInt64(data.count) <= limits.maximumInputBytes else {
            throw NativeImageProcessingError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        }
        let source = try NativeImageProcessingSupport.makeSource(from: data)
        guard let sourceType = CGImageSourceGetType(source),
              let contentType = UTType(sourceType as String),
              contentType.conforms(to: UTType.image) else {
            throw NativeImageProcessingError.unsupportedImage
        }
        let sourceInfo = try NativeImageProcessingSupport.sourceInfo(for: source)
        guard sourceInfo.rawWidth <= limits.maximumSourceEdge,
              sourceInfo.rawHeight <= limits.maximumSourceEdge else {
            throw NativeCropExportError.sourceEdgeLimitExceeded(
                maximumEdge: limits.maximumSourceEdge
            )
        }
        guard NativeImageProcessingSupport.pixelCount(
                width: sourceInfo.rawWidth,
                height: sourceInfo.rawHeight
              ) <= limits.maximumSourcePixelCount else {
            throw NativeImageProcessingError.sourcePixelLimitExceeded(
                maximumPixels: limits.maximumSourcePixelCount
            )
        }
        guard sourceInfo.width <= limits.maximumDecodedEdge,
              sourceInfo.height <= limits.maximumDecodedEdge,
              NativeImageProcessingSupport.pixelCount(
                width: sourceInfo.width,
                height: sourceInfo.height
              ) <= limits.maximumDecodedPixelCount else {
            throw NativeCropExportError.decodedLimitExceeded(
                maximumPixels: limits.maximumDecodedPixelCount,
                maximumEdge: limits.maximumDecodedEdge
            )
        }
        let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
            from: data,
            requireFullResolution: true
        )
        guard decoded.image.width == sourceInfo.width,
              decoded.image.height == sourceInfo.height else {
            throw NativeImageProcessingError.invalidDimensions
        }
        try NativeImageProcessingSupport.validateDecodedDimensions(
            width: decoded.image.width,
            height: decoded.image.height
        )
        try Task.checkCancellation()
        return (decoded.image, sourceInfo)
    }

    static func renderCrop(
        source: CGImage,
        crop: NativeCropRect,
        targetWidth: Int,
        targetHeight: Int,
        limits: NativeCropExportSafetyLimits
    ) throws -> CGImage {
        try Task.checkCancellation()
        try validateLimits(limits)
        guard targetWidth <= limits.maximumOutputEdge,
              targetHeight <= limits.maximumOutputEdge,
              NativeImageProcessingSupport.pixelCount(width: targetWidth, height: targetHeight)
                <= limits.maximumOutputPixelCount else {
            throw NativeImageProcessingError.outputPixelLimitExceeded(
                maximumPixels: limits.maximumOutputPixelCount,
                maximumEdge: limits.maximumOutputEdge
            )
        }
        try NativeImageProcessingSupport.validateOutputDimensions(
            width: targetWidth,
            height: targetHeight
        )
        guard crop.x.isFinite,
              crop.y.isFinite,
              crop.width.isFinite,
              crop.height.isFinite,
              crop.x >= 0,
              crop.y >= 0,
              crop.width > 0,
              crop.height > 0,
              crop.x + crop.width <= Double(source.width) + 0.000_001,
              crop.y + crop.height <= Double(source.height) + 0.000_001 else {
            throw NativeCropExportError.invalidSelection
        }

        let context = try NativeImageProcessingSupport.makeCanvas(
            width: targetWidth,
            height: targetHeight,
            opaque: true
        )
        let scaleX = Double(targetWidth) / crop.width
        let scaleY = Double(targetHeight) / crop.height
        // NativeCropRect uses a top-left origin. CGContext drawing uses a bottom-left origin.
        let lowerCropY = Double(source.height) - crop.y - crop.height
        let destination = CGRect(
            x: -crop.x * scaleX,
            y: -lowerCropY * scaleY,
            width: Double(source.width) * scaleX,
            height: Double(source.height) * scaleY
        )
        context.saveGState()
        context.clip(to: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
        NativeImageProcessingSupport.draw(source, in: context, destination: destination)
        context.restoreGState()
        try Task.checkCancellation()
        guard let image = context.makeImage() else {
            throw NativeImageProcessingError.allocationFailed
        }
        return image
    }

    static func makePassportSheet(
        photo: CGImage,
        limits: NativeCropExportSafetyLimits
    ) throws -> CGImage {
        guard photo.width == PassportPhotoContract.photoWidth,
              photo.height == PassportPhotoContract.photoHeight else {
            throw NativeImageProcessingError.invalidDimensions
        }
        guard PassportPhotoContract.sheetWidth <= limits.maximumOutputEdge,
              PassportPhotoContract.sheetHeight <= limits.maximumOutputEdge,
              NativeImageProcessingSupport.pixelCount(
                width: PassportPhotoContract.sheetWidth,
                height: PassportPhotoContract.sheetHeight
              ) <= limits.maximumOutputPixelCount else {
            throw NativeImageProcessingError.outputPixelLimitExceeded(
                maximumPixels: limits.maximumOutputPixelCount,
                maximumEdge: limits.maximumOutputEdge
            )
        }
        let context = try NativeImageProcessingSupport.makeCanvas(
            width: PassportPhotoContract.sheetWidth,
            height: PassportPhotoContract.sheetHeight,
            opaque: true
        )
        context.setStrokeColor(CGColor(gray: 0, alpha: 1))
        context.setLineWidth(1)
        for placement in PassportPhotoContract.sheetPhotoRects {
            try Task.checkCancellation()
            NativeImageProcessingSupport.draw(photo, in: context, destination: placement.cgRect)
            context.stroke(placement.cgRect)
        }
        guard let result = context.makeImage() else {
            throw NativeImageProcessingError.allocationFailed
        }
        return result
    }

    static func encodeJPEG(
        _ image: CGImage,
        quality: Double,
        dpi: Int,
        limits: NativeCropExportSafetyLimits
    ) throws -> NativeImageOutput {
        guard quality.isFinite,
              (0...1).contains(quality),
              dpi > 0,
              dpi <= 2_400 else {
            throw NativeCropExportError.encodingFailed
        }
        try Task.checkCancellation()
        try NativeImageProcessingSupport.validateOutputDimensions(width: image.width, height: image.height)
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else {
            throw NativeCropExportError.encodingFailed
        }
        let jfif: [CFString: Any] = [
            kCGImagePropertyJFIFVersion: [1, 1],
            kCGImagePropertyJFIFDensityUnit: 1,
            kCGImagePropertyJFIFXDensity: dpi,
            kCGImagePropertyJFIFYDensity: dpi,
        ]
        let properties: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: quality,
            kCGImagePropertyOrientation: 1,
            kCGImagePropertyDPIWidth: dpi,
            kCGImagePropertyDPIHeight: dpi,
            kCGImagePropertyJFIFDictionary: jfif,
        ]
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw NativeCropExportError.encodingFailed
        }
        guard UInt64(output.length) <= limits.maximumEncodedBytes else {
            throw NativeImageProcessingError.allocationFailed
        }
        try Task.checkCancellation()
        return NativeImageOutput(
            data: output as Data,
            width: image.width,
            height: image.height,
            format: .jpeg
        )
    }

    static func validateLimits(_ limits: NativeCropExportSafetyLimits) throws {
        guard limits.maximumInputBytes > 0,
              limits.maximumSourcePixelCount > 0,
              limits.maximumSourceEdge > 0,
              limits.maximumDecodedPixelCount > 0,
              limits.maximumDecodedEdge > 0,
              limits.maximumOutputPixelCount > 0,
              limits.maximumOutputEdge > 0,
              limits.maximumEncodedBytes > 0 else {
            throw NativeImageProcessingError.invalidOptions
        }
    }
}

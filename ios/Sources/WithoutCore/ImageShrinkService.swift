import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public struct ImageShrinkResult: Sendable {
    public let data: Data
    public let width: Int
    public let height: Int
    public let sourceWidth: Int
    public let sourceHeight: Int
    public let workingWidth: Int
    public let workingHeight: Int
    public let sourceWasDownscaled: Bool
    public let targetBytes: Int
    public let metTarget: Bool

    public init(
        data: Data,
        width: Int,
        height: Int,
        sourceWidth: Int,
        sourceHeight: Int,
        workingWidth: Int,
        workingHeight: Int,
        sourceWasDownscaled: Bool,
        targetBytes: Int,
        metTarget: Bool
    ) {
        self.data = data
        self.width = width
        self.height = height
        self.sourceWidth = sourceWidth
        self.sourceHeight = sourceHeight
        self.workingWidth = workingWidth
        self.workingHeight = workingHeight
        self.sourceWasDownscaled = sourceWasDownscaled
        self.targetBytes = targetBytes
        self.metTarget = metTarget
    }
}

public enum ImageShrinkError: Error, LocalizedError, Equatable {
    case invalidTarget
    case targetTooLarge(maximumKilobytes: Int)
    case inputTooLarge(maximumBytes: UInt64)
    case sourceDimensionsExceeded(maximumPixels: Int, maximumEdge: Int)
    case unsupportedImage
    case encodingFailed
    case allocationFailed

    public var errorDescription: String? {
        switch self {
        case .invalidTarget:
            "Enter a positive target size in KB."
        case let .targetTooLarge(maximumKilobytes):
            "The target size must not exceed \(maximumKilobytes) KB."
        case let .inputTooLarge(maximumBytes):
            "The image exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .sourceDimensionsExceeded(maximumPixels, maximumEdge):
            "The source image exceeds \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
        case .unsupportedImage:
            "The selected file could not be decoded as an image."
        case .encodingFailed:
            "The JPG result could not be created."
        case .allocationFailed:
            "The image is too large for the available device memory."
        }
    }
}

public enum ImageShrinkService {
    public static let defaultMaximumInputBytes: UInt64 = 50 * 1_048_576
    public static let maximumTargetKilobytes = 50 * 1_024
    public static let maximumSourcePixelCount = 50_000_000
    public static let maximumSourceEdge = 8_192
    public static let maximumPixelCount = 16_000_000
    public static let maximumEdge = 4_096

    public static func shrinkFile(
        at url: URL,
        targetKilobytes: Double,
        maximumInputBytes: UInt64 = defaultMaximumInputBytes
    ) async throws -> ImageShrinkResult {
        let worker = Task.detached(priority: .userInitiated) {
            try shrinkFileSynchronously(
                at: url,
                targetKilobytes: targetKilobytes,
                maximumInputBytes: maximumInputBytes
            )
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func shrink(
        data: Data,
        targetKilobytes: Double,
        maximumInputBytes: UInt64 = defaultMaximumInputBytes
    ) throws -> ImageShrinkResult {
        guard UInt64(data.count) <= maximumInputBytes else {
            throw ImageShrinkError.inputTooLarge(maximumBytes: maximumInputBytes)
        }
        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ) else {
            throw ImageShrinkError.unsupportedImage
        }
        return try shrink(source: source, targetKilobytes: targetKilobytes)
    }

    private static func shrinkFileSynchronously(
        at url: URL,
        targetKilobytes: Double,
        maximumInputBytes: UInt64
    ) throws -> ImageShrinkResult {
        try SecurityScopedFileAccess.withAccess(to: url) {
            try withStagedInput(at: url, maximumInputBytes: maximumInputBytes) { stagedURL in
                guard let source = CGImageSourceCreateWithURL(
                    stagedURL as CFURL,
                    [kCGImageSourceShouldCache: false] as CFDictionary
                ) else {
                    throw ImageShrinkError.unsupportedImage
                }
                return try shrink(source: source, targetKilobytes: targetKilobytes)
            }
        }
    }

    private static func withStagedInput<T>(
        at sourceURL: URL,
        maximumInputBytes: UInt64,
        operation: (URL) throws -> T
    ) throws -> T {
        let fileManager = FileManager.default
        let root = TemporaryFiles.inputStagingDirectory(fileManager: fileManager)
        let session = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fileManager.createDirectory(at: session, withIntermediateDirectories: true)
        defer { try? fileManager.removeItem(at: session) }

        let stagedURL = session.appendingPathComponent("input", isDirectory: false)
        var attributes = [FileAttributeKey: Any]()
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.complete
        #endif
        guard fileManager.createFile(atPath: stagedURL.path, contents: nil, attributes: attributes) else {
            throw CocoaError(.fileWriteUnknown)
        }

        let input = try FileHandle(forReadingFrom: sourceURL)
        defer { try? input.close() }
        do {
            let output = try FileHandle(forWritingTo: stagedURL)
            defer { try? output.close() }
            var copiedBytes: UInt64 = 0
            while let data = try input.read(upToCount: 1_048_576), !data.isEmpty {
                try Task.checkCancellation()
                guard UInt64(data.count) <= maximumInputBytes - copiedBytes else {
                    throw ImageShrinkError.inputTooLarge(maximumBytes: maximumInputBytes)
                }
                copiedBytes += UInt64(data.count)
                try output.write(contentsOf: data)
            }
            try output.synchronize()
        }
        return try operation(stagedURL)
    }

    private static func shrink(
        source: CGImageSource,
        targetKilobytes: Double
    ) throws -> ImageShrinkResult {
        guard targetKilobytes.isFinite, targetKilobytes > 0 else {
            throw ImageShrinkError.invalidTarget
        }
        guard targetKilobytes <= Double(maximumTargetKilobytes) else {
            throw ImageShrinkError.targetTooLarge(maximumKilobytes: maximumTargetKilobytes)
        }
        let targetBytes = max(1, Int((targetKilobytes * 1_024).rounded(.down)))
        let sourceDimensions = dimensions(of: source)
        guard sourceDimensions.width > 0, sourceDimensions.height > 0 else {
            throw ImageShrinkError.unsupportedImage
        }
        guard dimensionsAreSafe(
            width: sourceDimensions.width,
            height: sourceDimensions.height,
            maximumPixels: maximumSourcePixelCount,
            maximumEdge: maximumSourceEdge
        ) else {
            throw ImageShrinkError.sourceDimensionsExceeded(
                maximumPixels: maximumSourcePixelCount,
                maximumEdge: maximumSourceEdge
            )
        }

        guard let thumbnailEdge = boundedWorkingMaximumEdge(
            width: sourceDimensions.width,
            height: sourceDimensions.height
        ) else {
            throw ImageShrinkError.unsupportedImage
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: thumbnailEdge,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard var image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw ImageShrinkError.unsupportedImage
        }
        guard dimensionsAreSafe(
            width: image.width,
            height: image.height,
            maximumPixels: maximumPixelCount,
            maximumEdge: maximumEdge
        ) else {
            throw ImageShrinkError.allocationFailed
        }
        let workingWidth = image.width
        let workingHeight = image.height
        let sourceWasDownscaled = workingWidth != sourceDimensions.width || workingHeight != sourceDimensions.height

        var smallestResult: (data: Data, width: Int, height: Int)?
        for _ in 0..<24 {
            try Task.checkCancellation()
            let lowestQuality = try encodeJPEG(image, quality: 0.08)
            if smallestResult == nil || lowestQuality.count < smallestResult?.data.count ?? .max {
                smallestResult = (lowestQuality, image.width, image.height)
            }
            if lowestQuality.count <= targetBytes {
                var low = 0.08
                var high = 0.94
                var best = lowestQuality
                for _ in 0..<12 {
                    let quality = (low + high) / 2
                    let candidate = try encodeJPEG(image, quality: quality)
                    if candidate.count <= targetBytes {
                        best = candidate
                        low = quality
                    } else {
                        high = quality
                    }
                }
                return ImageShrinkResult(
                    data: best,
                    width: image.width,
                    height: image.height,
                    sourceWidth: sourceDimensions.width,
                    sourceHeight: sourceDimensions.height,
                    workingWidth: workingWidth,
                    workingHeight: workingHeight,
                    sourceWasDownscaled: sourceWasDownscaled,
                    targetBytes: targetBytes,
                    metTarget: true
                )
            }

            guard image.width > 1 || image.height > 1 else { break }
            let estimatedScale = sqrt(Double(targetBytes) / Double(lowestQuality.count)) * 0.92
            let scale = min(0.88, max(0.35, estimatedScale))
            let nextWidth = max(1, Int((Double(image.width) * scale).rounded(.down)))
            let nextHeight = max(1, Int((Double(image.height) * scale).rounded(.down)))
            if nextWidth == image.width, nextHeight == image.height { break }
            image = try resized(image, width: nextWidth, height: nextHeight)
        }

        guard let smallestResult else { throw ImageShrinkError.encodingFailed }
        return ImageShrinkResult(
            data: smallestResult.data,
            width: smallestResult.width,
            height: smallestResult.height,
            sourceWidth: sourceDimensions.width,
            sourceHeight: sourceDimensions.height,
            workingWidth: workingWidth,
            workingHeight: workingHeight,
            sourceWasDownscaled: sourceWasDownscaled,
            targetBytes: targetBytes,
            metTarget: false
        )
    }

    private static func dimensions(of source: CGImageSource) -> (width: Int, height: Int) {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let widthNumber = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let heightNumber = properties[kCGImagePropertyPixelHeight] as? NSNumber else {
            return (0, 0)
        }
        let width = widthNumber.intValue
        let height = heightNumber.intValue
        let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        return (5...8).contains(orientation) ? (height, width) : (width, height)
    }

    private static func dimensionsAreSafe(
        width: Int,
        height: Int,
        maximumPixels: Int,
        maximumEdge: Int
    ) -> Bool {
        guard width > 0, height > 0, width <= maximumEdge, height <= maximumEdge else { return false }
        let (pixels, overflow) = width.multipliedReportingOverflow(by: height)
        return !overflow && pixels <= maximumPixels
    }

    static func boundedWorkingMaximumEdge(width: Int, height: Int) -> Int? {
        guard width > 0, height > 0 else { return nil }
        let longestEdge = max(width, height)
        let sourcePixels = Double(width) * Double(height)
        let scale = min(
            1,
            min(
                Double(maximumEdge) / Double(longestEdge),
                sqrt(Double(maximumPixelCount) / sourcePixels)
            )
        )
        return max(1, Int((Double(longestEdge) * scale).rounded(.down)))
    }

    private static func encodeJPEG(_ image: CGImage, quality: Double) throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else {
            throw ImageShrinkError.encodingFailed
        }
        let properties: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: quality,
        ]
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw ImageShrinkError.encodingFailed
        }
        return output as Data
    }

    private static func resized(_ image: CGImage, width: Int, height: Int) throws -> CGImage {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw ImageShrinkError.allocationFailed
        }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let result = context.makeImage() else {
            throw ImageShrinkError.allocationFailed
        }
        return result
    }
}

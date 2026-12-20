import CoreGraphics
import CoreImage
import CoreVideo
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

public struct NativeBackgroundRemovalLimits: Equatable, Sendable {
    public var maximumInputBytes: UInt64
    public var maximumSourcePixelCount: Int
    public var maximumSourceEdge: Int
    public var maximumPixelCount: Int
    public var maximumEdge: Int
    public var maximumOutputBytes: Int

    public init(
        maximumInputBytes: UInt64 = 50 * 1_048_576,
        maximumSourcePixelCount: Int = 50_000_000,
        maximumSourceEdge: Int = 8_192,
        maximumPixelCount: Int = 16_000_000,
        maximumEdge: Int = 4_096,
        maximumOutputBytes: Int = 96 * 1_048_576
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumSourcePixelCount = maximumSourcePixelCount
        self.maximumSourceEdge = maximumSourceEdge
        self.maximumPixelCount = maximumPixelCount
        self.maximumEdge = maximumEdge
        self.maximumOutputBytes = maximumOutputBytes
    }
}

public struct NativeBackgroundRemovalResult: Equatable, Sendable {
    public let pngData: Data
    public let width: Int
    public let height: Int
    public let sourceWidth: Int
    public let sourceHeight: Int
    public let sourceWasDownscaled: Bool
    public let foregroundInstanceCount: Int

    public init(
        pngData: Data,
        width: Int,
        height: Int,
        sourceWidth: Int,
        sourceHeight: Int,
        sourceWasDownscaled: Bool,
        foregroundInstanceCount: Int
    ) {
        self.pngData = pngData
        self.width = width
        self.height = height
        self.sourceWidth = sourceWidth
        self.sourceHeight = sourceHeight
        self.sourceWasDownscaled = sourceWasDownscaled
        self.foregroundInstanceCount = foregroundInstanceCount
    }
}

public enum NativeBackgroundRemovalError: Error, Equatable, LocalizedError {
    case invalidLimits
    case inputTooLarge(maximumBytes: UInt64)
    case unreadableInput
    case unsupportedImage
    case pixelLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case noForegroundFound
    case processingFailed
    case encodingFailed
    case outputTooLarge(maximumBytes: Int)

    public var errorDescription: String? {
        switch self {
        case .invalidLimits:
            "The background-removal safety limits are invalid."
        case let .inputTooLarge(maximumBytes):
            "The image exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .unreadableInput:
            "The selected image could not be read."
        case .unsupportedImage:
            "The selected file could not be decoded as an image."
        case let .pixelLimitExceeded(maximumPixels, maximumEdge):
            "The source image is limited to \(maximumPixels / 1_000_000) megapixels and \(maximumEdge) px per edge."
        case .noForegroundFound:
            "No separable foreground object was found in this image."
        case .processingFailed:
            "The foreground mask could not be generated on this device."
        case .encodingFailed:
            "The transparent PNG could not be created."
        case let .outputTooLarge(maximumBytes):
            "The transparent PNG exceeds the local \(maximumBytes / 1_048_576) MB output safety limit."
        }
    }
}

/// Removes an image background with Apple's on-device foreground-instance mask.
///
/// Normal camera sources are decoded directly to an orientation-corrected, bounded working image.
/// Inputs outside the explicit source envelope are rejected. The result contains the working RGB
/// pixels selected by Vision and transparent black everywhere else; source metadata is intentionally
/// not copied into the PNG.
@available(iOS 17.0, macOS 14.0, *)
public enum NativeBackgroundRemovalProcessor {
    public static let hardMaximumInputBytes: UInt64 = 50 * 1_048_576
    public static let hardMaximumSourcePixelCount = 50_000_000
    public static let hardMaximumSourceEdge = 8_192
    public static let hardMaximumPixelCount = 16_000_000
    public static let hardMaximumEdge = 4_096
    public static let hardMaximumOutputBytes = 96 * 1_048_576
    public static let defaultLimits = NativeBackgroundRemovalLimits()

    public static func removeBackground(
        from url: URL,
        limits: NativeBackgroundRemovalLimits = defaultLimits
    ) async throws -> NativeBackgroundRemovalResult {
        let cancellation = NativeBackgroundCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            let data = try readFile(at: url, limits: limits)
            return try removeBackgroundSynchronously(
                data: data,
                limits: limits,
                cancellation: cancellation
            )
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            cancellation.cancel()
            worker.cancel()
        }
    }

    public static func removeBackground(
        from data: Data,
        limits: NativeBackgroundRemovalLimits = defaultLimits
    ) async throws -> NativeBackgroundRemovalResult {
        let cancellation = NativeBackgroundCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            try removeBackgroundSynchronously(
                data: data,
                limits: limits,
                cancellation: cancellation
            )
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            cancellation.cancel()
            worker.cancel()
        }
    }

    static func decodeBoundedOrientedImage(
        data: Data,
        limits: NativeBackgroundRemovalLimits = defaultLimits
    ) throws -> CGImage {
        try decodeInput(data: data, limits: limits).image
    }

    private static func decodeInput(
        data: Data,
        limits: NativeBackgroundRemovalLimits
    ) throws -> DecodedBackgroundInput {
        try validate(limits)
        try validateInputSize(data, limits: limits)
        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ),
              CGImageSourceGetCount(source) > 0,
              let geometry = sourceGeometry(source) else {
            throw NativeBackgroundRemovalError.unsupportedImage
        }
        guard dimensionsAreSafe(
            width: geometry.width,
            height: geometry.height,
            maximumPixels: limits.maximumSourcePixelCount,
            maximumEdge: limits.maximumSourceEdge
        ) else {
            throw NativeBackgroundRemovalError.pixelLimitExceeded(
                maximumPixels: limits.maximumSourcePixelCount,
                maximumEdge: limits.maximumSourceEdge
            )
        }
        guard let maximumPixelSize = boundedWorkingMaximumEdge(
            width: geometry.width,
            height: geometry.height,
            maximumPixels: limits.maximumPixelCount,
            maximumEdge: limits.maximumEdge
        ) else {
            throw NativeBackgroundRemovalError.invalidLimits
        }

        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maximumPixelSize,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw NativeBackgroundRemovalError.unsupportedImage
        }
        guard dimensionsAreSafe(
            width: image.width,
            height: image.height,
            maximumPixels: limits.maximumPixelCount,
            maximumEdge: limits.maximumEdge
        ) else {
            throw NativeBackgroundRemovalError.processingFailed
        }
        return DecodedBackgroundInput(
            image: image,
            sourceWidth: geometry.width,
            sourceHeight: geometry.height,
            sourceWasDownscaled: image.width != geometry.width || image.height != geometry.height
        )
    }

    private static func removeBackgroundSynchronously(
        data: Data,
        limits: NativeBackgroundRemovalLimits,
        cancellation: NativeBackgroundCancellationController
    ) throws -> NativeBackgroundRemovalResult {
        try validate(limits)
        try Task.checkCancellation()
        let decoded = try decodeInput(data: data, limits: limits)
        let image = decoded.image
        try Task.checkCancellation()

        let request = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
        cancellation.install(request)
        defer { cancellation.clear(request) }
        do {
            try handler.perform([request])
        } catch {
            if cancellation.isCancelled || Task.isCancelled {
                throw CancellationError()
            }
            throw NativeBackgroundRemovalError.processingFailed
        }
        try Task.checkCancellation()

        guard let observation = request.results?.first,
              !observation.allInstances.isEmpty else {
            throw NativeBackgroundRemovalError.noForegroundFound
        }
        let pixelBuffer: CVPixelBuffer
        do {
            pixelBuffer = try observation.generateMaskedImage(
                ofInstances: observation.allInstances,
                from: handler,
                croppedToInstancesExtent: false
            )
        } catch {
            if cancellation.isCancelled || Task.isCancelled {
                throw CancellationError()
            }
            throw NativeBackgroundRemovalError.processingFailed
        }
        try Task.checkCancellation()

        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        guard width == image.width,
              height == image.height,
              dimensionsAreSafe(
                width: width,
                height: height,
                maximumPixels: limits.maximumPixelCount,
                maximumEdge: limits.maximumEdge
              ) else {
            throw NativeBackgroundRemovalError.processingFailed
        }
        let pngData = try encodePNG(pixelBuffer: pixelBuffer, limits: limits)
        try Task.checkCancellation()
        return NativeBackgroundRemovalResult(
            pngData: pngData,
            width: width,
            height: height,
            sourceWidth: decoded.sourceWidth,
            sourceHeight: decoded.sourceHeight,
            sourceWasDownscaled: decoded.sourceWasDownscaled,
            foregroundInstanceCount: observation.allInstances.count
        )
    }

    private static func encodePNG(
        pixelBuffer: CVPixelBuffer,
        limits: NativeBackgroundRemovalLimits
    ) throws -> Data {
        try Task.checkCancellation()
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let image = CIImage(cvPixelBuffer: pixelBuffer)
        let bounds = CGRect(x: 0, y: 0, width: width, height: height)
        let context = CIContext(options: [.cacheIntermediates: false])
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let outputImage = context.createCGImage(
                image,
                from: bounds,
                format: .RGBA8,
                colorSpace: colorSpace
              ),
              outputImage.width == width,
              outputImage.height == height,
              outputImage.alphaInfo != .none,
              outputImage.alphaInfo != .noneSkipFirst,
              outputImage.alphaInfo != .noneSkipLast else {
            throw NativeBackgroundRemovalError.encodingFailed
        }

        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw NativeBackgroundRemovalError.encodingFailed
        }
        CGImageDestinationAddImage(destination, outputImage, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw NativeBackgroundRemovalError.encodingFailed
        }
        guard output.length <= limits.maximumOutputBytes else {
            throw NativeBackgroundRemovalError.outputTooLarge(maximumBytes: limits.maximumOutputBytes)
        }
        return output as Data
    }

    private static func validate(_ limits: NativeBackgroundRemovalLimits) throws {
        guard limits.maximumInputBytes > 0,
              limits.maximumInputBytes <= hardMaximumInputBytes,
              limits.maximumSourcePixelCount > 0,
              limits.maximumSourcePixelCount <= hardMaximumSourcePixelCount,
              limits.maximumSourceEdge > 0,
              limits.maximumSourceEdge <= hardMaximumSourceEdge,
              limits.maximumPixelCount > 0,
              limits.maximumPixelCount <= hardMaximumPixelCount,
              limits.maximumEdge > 0,
              limits.maximumEdge <= hardMaximumEdge,
              limits.maximumOutputBytes > 0,
              limits.maximumOutputBytes <= hardMaximumOutputBytes else {
            throw NativeBackgroundRemovalError.invalidLimits
        }
    }

    private static func validateInputSize(
        _ data: Data,
        limits: NativeBackgroundRemovalLimits
    ) throws {
        guard UInt64(data.count) <= limits.maximumInputBytes else {
            throw NativeBackgroundRemovalError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        }
    }

    private static func readFile(
        at url: URL,
        limits: NativeBackgroundRemovalLimits
    ) throws -> Data {
        try validate(limits)
        do {
            return try BoundedFileReader.read(from: url, maximumBytes: limits.maximumInputBytes)
        } catch BoundedFileError.inputTooLarge {
            throw NativeBackgroundRemovalError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeBackgroundRemovalError.unreadableInput
        }
    }

    private static func sourceGeometry(
        _ source: CGImageSource
    ) -> (rawWidth: Int, rawHeight: Int, width: Int, height: Int)? {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let widthNumber = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let heightNumber = properties[kCGImagePropertyPixelHeight] as? NSNumber else {
            return nil
        }
        let rawWidth = widthNumber.uint64Value
        let rawHeight = heightNumber.uint64Value
        guard rawWidth > 0,
              rawHeight > 0,
              rawWidth <= UInt64(Int.max),
              rawHeight <= UInt64(Int.max) else {
            return nil
        }
        let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        let swapsAxes = (5...8).contains(orientation)
        let width = Int(swapsAxes ? rawHeight : rawWidth)
        let height = Int(swapsAxes ? rawWidth : rawHeight)
        return (Int(rawWidth), Int(rawHeight), width, height)
    }

    static func boundedWorkingMaximumEdge(
        width: Int,
        height: Int,
        maximumPixels: Int,
        maximumEdge: Int
    ) -> Int? {
        guard width > 0, height > 0, maximumPixels > 0, maximumEdge > 0 else { return nil }
        let longestEdge = max(width, height)
        let sourcePixels = Double(width) * Double(height)
        let scale = min(
            1,
            min(
                Double(maximumEdge) / Double(longestEdge),
                sqrt(Double(maximumPixels) / sourcePixels)
            )
        )
        let result = Int((Double(longestEdge) * scale).rounded(.down))
        return max(1, min(result, maximumEdge))
    }

    private static func dimensionsAreSafe(
        width: Int,
        height: Int,
        maximumPixels: Int,
        maximumEdge: Int
    ) -> Bool {
        guard width > 0,
              height > 0,
              width <= maximumEdge,
              height <= maximumEdge else {
            return false
        }
        let (pixels, overflow) = width.multipliedReportingOverflow(by: height)
        return !overflow && pixels <= maximumPixels
    }
}

@available(iOS 17.0, macOS 14.0, *)
private struct DecodedBackgroundInput {
    let image: CGImage
    let sourceWidth: Int
    let sourceHeight: Int
    let sourceWasDownscaled: Bool
}

@available(iOS 17.0, macOS 14.0, *)
private final class NativeBackgroundCancellationController: @unchecked Sendable {
    private let lock = NSLock()
    private var request: VNRequest?
    private var cancelled = false

    var isCancelled: Bool {
        lock.withLock { cancelled }
    }

    func install(_ request: VNRequest) {
        let shouldCancel = lock.withLock {
            self.request = request
            return cancelled
        }
        if shouldCancel { request.cancel() }
    }

    func clear(_ request: VNRequest) {
        lock.withLock {
            if self.request === request { self.request = nil }
        }
    }

    func cancel() {
        let activeRequest = lock.withLock {
            cancelled = true
            return request
        }
        activeRequest?.cancel()
    }
}

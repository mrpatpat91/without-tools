import CoreGraphics
import Foundation
import ImageIO

/// A deliberately narrow, local ID-copy layout. It does not inspect document
/// contents, establish a person's identity, redact fields, or make a copy
/// legally acceptable. The output is an A4 PDF containing one or two supplied
/// image frames at the ISO/IEC 7810 ID-1 card aspect and nominal dimensions.
public enum NativeIDCopyLimits {
    public static let maximumInputBytes: UInt64 = 20 * 1_048_576
    public static let maximumTotalInputBytes: UInt64 = 40 * 1_048_576
    public static let maximumSourcePixels = 24_000_000
    public static let maximumDecodedEdge = 2_048
    public static let maximumOutputBytes: UInt64 = 64 * 1_048_576
    public static let a4WidthPoints: CGFloat = 595.28
    public static let a4HeightPoints: CGFloat = 841.89
    /// ISO/IEC 7810 ID-1: 85.60 mm × 53.98 mm, expressed as PDF points.
    public static let cardWidthPoints: CGFloat = 85.60 / 25.4 * 72
    public static let cardHeightPoints: CGFloat = 53.98 / 25.4 * 72
}

public enum NativeIDCopyError: Error, LocalizedError, Equatable, Sendable {
    case missingFront
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case unreadableInput
    case unsupportedImage
    case sourcePixelLimitExceeded(maximumPixels: Int)
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case .missingFront: "Choose a front image."
        case let .inputTooLarge(maximumBytes): "An image exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .totalInputTooLarge(maximumBytes): "The selected images exceed the combined \(maximumBytes / 1_048_576) MB safety limit."
        case .unreadableInput: "An image could not be read."
        case .unsupportedImage: "A selected file is not a supported image on this device."
        case let .sourcePixelLimitExceeded(maximumPixels): "An image exceeds the local \(maximumPixels / 1_000_000) megapixel source limit."
        case let .outputTooLarge(maximumBytes): "The PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .outputFailed: "The local ID-copy PDF could not be created."
        }
    }
}

public enum NativeIDCopyService {
    /// Builds a one-page A4 PDF. `frontURL` is required and `backURL` is
    /// optional. The supplied files are decoded and redrawn, so no EXIF/XMP
    /// source metadata, original image attachment, or hidden source layer is
    /// carried into the generated PDF.
    public static func createPDF(frontURL: URL, backURL: URL? = nil) async throws -> NativePDFArtifact {
        let worker = Task.detached(priority: .userInitiated) {
            try createPDFSynchronously(frontURL: frontURL, backURL: backURL)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    static func layout(forCardCount count: Int) throws -> [CGRect] {
        guard (1...2).contains(count) else { throw NativeIDCopyError.missingFront }
        let x = (NativeIDCopyLimits.a4WidthPoints - NativeIDCopyLimits.cardWidthPoints) / 2
        if count == 1 {
            return [CGRect(
                x: x,
                y: (NativeIDCopyLimits.a4HeightPoints - NativeIDCopyLimits.cardHeightPoints) / 2,
                width: NativeIDCopyLimits.cardWidthPoints,
                height: NativeIDCopyLimits.cardHeightPoints
            )]
        }
        // Fixed, symmetric positions: front in the upper half, back in the
        // lower half. The blank gap makes double-sided copies distinguishable.
        let gap: CGFloat = 96
        let totalHeight = NativeIDCopyLimits.cardHeightPoints * 2 + gap
        let bottom = (NativeIDCopyLimits.a4HeightPoints - totalHeight) / 2
        return [
            CGRect(x: x, y: bottom + NativeIDCopyLimits.cardHeightPoints + gap,
                   width: NativeIDCopyLimits.cardWidthPoints, height: NativeIDCopyLimits.cardHeightPoints),
            CGRect(x: x, y: bottom, width: NativeIDCopyLimits.cardWidthPoints,
                   height: NativeIDCopyLimits.cardHeightPoints),
        ]
    }

    static func validateSourcePixels(width: Int, height: Int) throws {
        guard width > 0, height > 0,
              width <= Int.max / height,
              width * height <= NativeIDCopyLimits.maximumSourcePixels else {
            throw NativeIDCopyError.sourcePixelLimitExceeded(maximumPixels: NativeIDCopyLimits.maximumSourcePixels)
        }
    }

    private static func createPDFSynchronously(frontURL: URL, backURL: URL?) throws -> NativePDFArtifact {
        let sourceURLs = [frontURL] + (backURL.map { [$0] } ?? [])
        var totalBytes: UInt64 = 0
        var images: [CGImage] = []
        images.reserveCapacity(sourceURLs.count)
        for url in sourceURLs {
            try Task.checkCancellation()
            let data = try readRegularBoundedImage(at: url)
            guard totalBytes <= NativeIDCopyLimits.maximumTotalInputBytes - UInt64(data.count) else {
                throw NativeIDCopyError.totalInputTooLarge(maximumBytes: NativeIDCopyLimits.maximumTotalInputBytes)
            }
            totalBytes += UInt64(data.count)
            images.append(try decodeOrientedImage(from: data))
        }
        let frames = try layout(forCardCount: images.count)

        let root = TemporaryFiles.directory()
        let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let partialURL = directory.appendingPathComponent("partial.pdf", isDirectory: false)
        let finalURL = directory.appendingPathComponent("id-copy.pdf", isDirectory: false)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            #if os(iOS)
            guard FileManager.default.createFile(
                atPath: partialURL.path,
                contents: nil,
                attributes: [.protectionKey: FileProtectionType.complete]
            ) else { throw NativeIDCopyError.outputFailed }
            #endif
            guard let consumer = CGDataConsumer(url: partialURL as CFURL),
                  let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
                throw NativeIDCopyError.outputFailed
            }
            let page = CGRect(x: 0, y: 0, width: NativeIDCopyLimits.a4WidthPoints, height: NativeIDCopyLimits.a4HeightPoints)
            var closed = false
            do {
                context.beginPDFPage([
                    kCGPDFContextMediaBox as String: rectangleData(page),
                    kCGPDFContextCropBox as String: rectangleData(page),
                ] as CFDictionary)
                context.setFillColor(CGColor(gray: 1, alpha: 1))
                context.fill(page)
                context.interpolationQuality = .high
                for (image, frame) in zip(images, frames) {
                    try Task.checkCancellation()
                    context.setStrokeColor(CGColor(gray: 0, alpha: 1))
                    context.setLineWidth(0.5)
                    context.stroke(frame)
                    context.draw(image, in: aspectFit(image: image, in: frame.insetBy(dx: 0.75, dy: 0.75)))
                }
                context.endPDFPage()
                context.closePDF()
                closed = true
            } catch {
                if !closed { context.closePDF() }
                throw error
            }
            try Task.checkCancellation()
            let values = try partialURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard values.isRegularFile == true, let byteCount = values.fileSize.map(UInt64.init), byteCount > 0 else {
                throw NativeIDCopyError.outputFailed
            }
            guard byteCount <= NativeIDCopyLimits.maximumOutputBytes else {
                throw NativeIDCopyError.outputTooLarge(maximumBytes: NativeIDCopyLimits.maximumOutputBytes)
            }
            guard let generatedDocument = CGPDFDocument(partialURL as CFURL),
                  generatedDocument.numberOfPages == 1,
                  let generatedPage = generatedDocument.page(at: 1) else {
                throw NativeIDCopyError.outputFailed
            }
            let generatedBounds = generatedPage.getBoxRect(.mediaBox)
            guard generatedBounds.width.isFinite,
                  generatedBounds.height.isFinite,
                  abs(generatedBounds.width - NativeIDCopyLimits.a4WidthPoints) < 0.1,
                  abs(generatedBounds.height - NativeIDCopyLimits.a4HeightPoints) < 0.1 else {
                throw NativeIDCopyError.outputFailed
            }
            try FileManager.default.moveItem(at: partialURL, to: finalURL)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: finalURL.path)
            #endif
            try Task.checkCancellation()
            return NativePDFArtifact(url: finalURL, filename: "id-copy.pdf", contentType: "application/pdf", byteCount: byteCount, pageCount: 1)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
    }

    private static func readRegularBoundedImage(at url: URL) throws -> Data {
        do {
            return try SecurityScopedFileAccess.withAccess(to: url) {
                guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                    throw NativeIDCopyError.unreadableInput
                }
                return try BoundedFileReader.read(from: url, maximumBytes: NativeIDCopyLimits.maximumInputBytes)
            }
        } catch let error as BoundedFileError {
            switch error {
            case let .inputTooLarge(maximumBytes): throw NativeIDCopyError.inputTooLarge(maximumBytes: maximumBytes)
            case .unreadable: throw NativeIDCopyError.unreadableInput
            }
        } catch let error as NativeIDCopyError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeIDCopyError.unreadableInput
        }
    }

    private static func decodeOrientedImage(from data: Data) throws -> CGImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) >= 1,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
              let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue else {
            throw NativeIDCopyError.unsupportedImage
        }
        try validateSourcePixels(width: width, height: height)
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: NativeIDCopyLimits.maximumDecodedEdge,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary), image.width > 0, image.height > 0 else {
            throw NativeIDCopyError.unsupportedImage
        }
        try Task.checkCancellation()
        return image
    }

    private static func aspectFit(image: CGImage, in frame: CGRect) -> CGRect {
        let scale = min(frame.width / CGFloat(image.width), frame.height / CGFloat(image.height))
        let width = CGFloat(image.width) * scale
        let height = CGFloat(image.height) * scale
        return CGRect(x: frame.midX - width / 2, y: frame.midY - height / 2, width: width, height: height)
    }

    private static func rectangleData(_ rectangle: CGRect) -> Data {
        var values = [rectangle.minX, rectangle.minY, rectangle.maxX, rectangle.maxY]
        return Data(bytes: &values, count: MemoryLayout<CGFloat>.size * values.count)
    }
}

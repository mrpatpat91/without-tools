import CoreGraphics
import Foundation
import ImageIO

/// The local contract behind the Scan catalog tool. Pages are supplied by the
/// document camera or Files; this service never uploads them, runs OCR, or
/// asserts that a page has been perspective-corrected. VisionKit may return a
/// cropped document image on iOS, while Files pages keep their supplied shape.
public enum ScanDocumentMode: String, CaseIterable, Codable, Sendable {
    case document = "doc"
    case greyscale = "gray"
    case original = "none"
}

public enum ScanDocumentLimits {
    public static let maximumPageCount = 20
    public static let maximumInputBytesPerPage: UInt64 = 20 * 1_048_576
    public static let maximumTotalInputBytes: UInt64 = 120 * 1_048_576
    public static let maximumDecodedEdge = 2_500
    public static let maximumDecodedPixels = 6_250_000
    public static let maximumOutputBytes: UInt64 = 128 * 1_048_576
    public static let minimumOutputBudget: UInt64 = 10 * 1_048_576
    public static let a4Width: CGFloat = 595.28
    public static let a4Height: CGFloat = 841.89
    public static let pageMargin: CGFloat = 24
}

public enum ScanDocumentError: Error, LocalizedError, Equatable, Sendable {
    case invalidPageCount(maximum: Int)
    case invalidIntensity
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case inputStagingFailed
    case unreadableInput
    case unsupportedImage
    case sourcePixelLimitExceeded(maximumPixels: Int)
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case let .invalidPageCount(maximum): "Choose between 1 and \(maximum) pages."
        case .invalidIntensity: "Document intensity must be between 1 and 30."
        case let .inputTooLarge(maximum): "A page exceeds the local \(maximum / 1_048_576) MB safety limit."
        case let .totalInputTooLarge(maximum): "The pages exceed the local \(maximum / 1_048_576) MB batch limit."
        case .inputStagingFailed: "The selected pages could not be prepared locally."
        case .unreadableInput: "A page could not be read."
        case .unsupportedImage: "A selected file is not a supported image."
        case let .sourcePixelLimitExceeded(maximum): "A page exceeds the local \(maximum / 1_000_000) megapixel decode limit."
        case let .outputTooLarge(maximum): "The PDF exceeds the local \(maximum / 1_048_576) MB output limit."
        case .outputFailed: "The local scan PDF could not be created."
        }
    }
}

public enum ScanDocumentService {
    /// Creates one A4 page per source URL in order. `document` is a simple,
    /// deterministic black/white threshold filter; intensity controls only its
    /// threshold. `greyscale` and `original` deliberately ignore intensity.
    public static func createPDF(
        from pageURLs: [URL],
        mode: ScanDocumentMode,
        intensity: Int = 15
    ) async throws -> NativePDFArtifact {
        let worker = Task.detached(priority: .userInitiated) {
            try createPDFSynchronously(from: pageURLs, mode: mode, intensity: intensity)
        }
        return try await withTaskCancellationHandler(operation: {
            try await worker.value
        }, onCancel: {
            worker.cancel()
        })
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    static func documentThreshold(intensity: Int) throws -> UInt8 {
        guard (1...30).contains(intensity) else { throw ScanDocumentError.invalidIntensity }
        // Higher intensity means more ink: pixels up to a higher luma become black.
        return UInt8(100 + intensity * 3)
    }

    static func outputBudget(totalInputBytes: UInt64, pageCount: Int) -> UInt64 {
        let estimated = totalInputBytes.multipliedReportingOverflow(by: 2)
        let overhead = UInt64(pageCount).multipliedReportingOverflow(by: 128 * 1_024)
        guard !estimated.overflow, !overhead.overflow else { return ScanDocumentLimits.maximumOutputBytes }
        let sum = estimated.partialValue.addingReportingOverflow(overhead.partialValue)
        guard !sum.overflow else { return ScanDocumentLimits.maximumOutputBytes }
        return min(ScanDocumentLimits.maximumOutputBytes, max(ScanDocumentLimits.minimumOutputBudget, sum.partialValue))
    }

    private static func createPDFSynchronously(
        from inputURLs: [URL],
        mode: ScanDocumentMode,
        intensity: Int
    ) throws -> NativePDFArtifact {
        guard !inputURLs.isEmpty, inputURLs.count <= ScanDocumentLimits.maximumPageCount else {
            throw ScanDocumentError.invalidPageCount(maximum: ScanDocumentLimits.maximumPageCount)
        }
        if mode == .document { _ = try documentThreshold(intensity: intensity) }

        let staging: ImageToPDFInputSession
        do {
            staging = try ImageToPDFInputSession(
                inputURLs: inputURLs,
                maximumPerFileBytes: ScanDocumentLimits.maximumInputBytesPerPage,
                maximumTotalBytes: ScanDocumentLimits.maximumTotalInputBytes
            )
        } catch {
            throw mappedInputError(error)
        }
        defer { staging.remove() }

        let directory = TemporaryFiles.directory().appendingPathComponent(UUID().uuidString, isDirectory: true)
        let partialURL = directory.appendingPathComponent("partial.pdf")
        let finalURL = directory.appendingPathComponent("scan.pdf")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            #if os(iOS)
            guard FileManager.default.createFile(
                atPath: partialURL.path,
                contents: nil,
                attributes: [.protectionKey: FileProtectionType.complete]
            ) else { throw ScanDocumentError.outputFailed }
            #endif
            guard let consumer = CGDataConsumer(url: partialURL as CFURL),
                  let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
                throw ScanDocumentError.outputFailed
            }
            let pageBounds = CGRect(x: 0, y: 0, width: ScanDocumentLimits.a4Width, height: ScanDocumentLimits.a4Height)
            var closed = false
            do {
                for url in staging.urls {
                    try Task.checkCancellation()
                    let image = try processedImage(from: url, mode: mode, intensity: intensity)
                    context.beginPDFPage([
                        kCGPDFContextMediaBox as String: rectangleData(pageBounds),
                        kCGPDFContextCropBox as String: rectangleData(pageBounds),
                    ] as CFDictionary)
                    context.setFillColor(CGColor(gray: 1, alpha: 1))
                    context.fill(pageBounds)
                    context.interpolationQuality = .high
                    context.draw(image, in: aspectFit(image, in: pageBounds.insetBy(dx: ScanDocumentLimits.pageMargin, dy: ScanDocumentLimits.pageMargin)))
                    context.endPDFPage()
                }
                context.closePDF()
                closed = true
            } catch {
                if !closed { context.closePDF() }
                throw error
            }
            try Task.checkCancellation()
            let values = try partialURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard values.isRegularFile == true, let size = values.fileSize.map(UInt64.init), size > 0 else {
                throw ScanDocumentError.outputFailed
            }
            let budget = outputBudget(totalInputBytes: staging.totalBytes, pageCount: staging.urls.count)
            guard size <= budget else { throw ScanDocumentError.outputTooLarge(maximumBytes: budget) }
            guard let verification = CGPDFDocument(partialURL as CFURL),
                  verification.numberOfPages == staging.urls.count else {
                throw ScanDocumentError.outputFailed
            }
            try FileManager.default.moveItem(at: partialURL, to: finalURL)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: finalURL.path)
            #endif
            return NativePDFArtifact(url: finalURL, filename: "scan.pdf", contentType: "application/pdf", byteCount: size, pageCount: staging.urls.count)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
    }

    private static func processedImage(from url: URL, mode: ScanDocumentMode, intensity: Int) throws -> CGImage {
        let data: Data
        do {
            data = try BoundedFileReader.read(
                from: url,
                maximumBytes: ScanDocumentLimits.maximumInputBytesPerPage
            )
        } catch let error as BoundedFileError {
            switch error {
            case let .inputTooLarge(maximumBytes):
                throw ScanDocumentError.inputTooLarge(maximumBytes: maximumBytes)
            case .unreadable:
                throw ScanDocumentError.unreadableInput
            }
        }
        let decoded: CGImage
        do {
            decoded = try NativeImageProcessingSupport.decodeOrientedImage(
                from: data,
                maximumPixelSize: ScanDocumentLimits.maximumDecodedEdge
            ).image
            guard NativeImageProcessingSupport.pixelCount(width: decoded.width, height: decoded.height) <= ScanDocumentLimits.maximumDecodedPixels else {
                throw ScanDocumentError.sourcePixelLimitExceeded(maximumPixels: ScanDocumentLimits.maximumDecodedPixels)
            }
        } catch let error as NativeImageProcessingError {
            throw mappedImageError(error)
        }
        try Task.checkCancellation()
        switch mode {
        case .original: return decoded
        case .greyscale: return try monochrome(decoded, threshold: nil)
        case .document: return try monochrome(decoded, threshold: documentThreshold(intensity: intensity))
        }
    }

    private static func monochrome(_ image: CGImage, threshold: UInt8?) throws -> CGImage {
        guard let colourSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil, width: image.width, height: image.height,
                bitsPerComponent: 8, bytesPerRow: 0, space: colourSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { throw ScanDocumentError.outputFailed }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: image.width, height: image.height))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        guard let base = context.data else { throw ScanDocumentError.outputFailed }
        let bytes = base.assumingMemoryBound(to: UInt8.self)
        let count = image.width * image.height
        for pixel in 0..<count {
            if pixel % 16_384 == 0 { try Task.checkCancellation() }
            let offset = pixel * 4
            let luma = UInt8((UInt16(bytes[offset]) * 54 + UInt16(bytes[offset + 1]) * 183 + UInt16(bytes[offset + 2]) * 19) / 256)
            let value = threshold.map { luma <= $0 ? UInt8(0) : UInt8(255) } ?? luma
            bytes[offset] = value; bytes[offset + 1] = value; bytes[offset + 2] = value; bytes[offset + 3] = 255
        }
        guard let result = context.makeImage() else { throw ScanDocumentError.outputFailed }
        return result
    }

    private static func aspectFit(_ image: CGImage, in bounds: CGRect) -> CGRect {
        let scale = min(bounds.width / CGFloat(image.width), bounds.height / CGFloat(image.height))
        let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
        return CGRect(x: bounds.midX - size.width / 2, y: bounds.midY - size.height / 2, width: size.width, height: size.height)
    }

    private static func rectangleData(_ rectangle: CGRect) -> Data {
        var values = [rectangle.minX, rectangle.minY, rectangle.maxX, rectangle.maxY]
        return Data(bytes: &values, count: MemoryLayout<CGFloat>.size * values.count)
    }

    private static func mappedInputError(_ error: Error) -> ScanDocumentError {
        guard let error = error as? ImageToPDFError else { return .unreadableInput }
        switch error {
        case .invalidInputCount: return .invalidPageCount(maximum: ScanDocumentLimits.maximumPageCount)
        case let .inputTooLarge(maximum): return .inputTooLarge(maximumBytes: maximum)
        case let .totalInputTooLarge(maximum): return .totalInputTooLarge(maximumBytes: maximum)
        case .unreadableInput: return .unreadableInput
        case .unsupportedImage: return .unsupportedImage
        case .outputFailed: return .inputStagingFailed
        case .sourcePixelLimitExceeded: return .sourcePixelLimitExceeded(maximumPixels: ScanDocumentLimits.maximumDecodedPixels)
        case .outputTooLarge: return .inputStagingFailed
        }
    }

    private static func mappedImageError(_ error: NativeImageProcessingError) -> ScanDocumentError {
        switch error {
        case let .inputTooLarge(maximum): return .inputTooLarge(maximumBytes: maximum)
        case .unreadableInput: return .unreadableInput
        case let .sourcePixelLimitExceeded(maximum): return .sourcePixelLimitExceeded(maximumPixels: maximum)
        case .unsupportedImage, .invalidDimensions: return .unsupportedImage
        default: return .unsupportedImage
        }
    }
}

import CoreGraphics
import Foundation
import ImageIO
@preconcurrency import PDFKit

/// The deliberately narrow native PDF-compression contract. Every source page is
/// rendered to an opaque sRGB bitmap and embedded as a JPEG in a new PDF. It is
/// intended for scans and visual sharing, not archival or print-preserving work.
public enum NativePDFRasterResolution: Int, CaseIterable, Sendable {
    case screen = 96
    case standard = 150
}

public enum NativePDFRasterJPEGQuality: String, CaseIterable, Sendable {
    case low = "low"
    case balanced = "balanced"
    case high = "high"

    fileprivate var value: CGFloat {
        switch self {
        case .low: 0.50
        case .balanced: 0.70
        case .high: 0.85
        }
    }
}

public struct NativePDFRasterCompressionOptions: Sendable, Hashable {
    public let resolution: NativePDFRasterResolution
    public let quality: NativePDFRasterJPEGQuality

    public init(
        resolution: NativePDFRasterResolution = .standard,
        quality: NativePDFRasterJPEGQuality = .balanced
    ) {
        self.resolution = resolution
        self.quality = quality
    }
}

public struct NativePDFRasterCompressionResult: Sendable, Hashable {
    public let artifact: NativePDFArtifact
    public let sourceByteCount: UInt64
    public let pageCount: Int
    public let requestedDPI: Int
    public let quality: NativePDFRasterJPEGQuality
    public let lowestEffectiveDPI: Double
    public let resolutionWasLimited: Bool
}

public enum NativePDFRasterCompressionError: Error, LocalizedError, Equatable, Sendable {
    case unreadableInput
    case inputTooLarge(maximumBytes: UInt64)
    case encryptedPDF
    case emptyPDF
    case pageLimitExceeded(maximum: Int)
    case invalidPageDimensions
    case pagePixelLimitExceeded(maximum: Int)
    case totalPixelLimitExceeded(maximum: Int)
    case outputTooLarge(maximumBytes: UInt64)
    case processingFailed

    public var errorDescription: String? {
        switch self {
        case .unreadableInput: "Choose a readable, unlocked PDF file."
        case let .inputTooLarge(maximumBytes): "The PDF exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .encryptedPDF: "Password-protected PDFs are not supported."
        case .emptyPDF: "The PDF contains no pages."
        case let .pageLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-page safety limit."
        case .invalidPageDimensions: "A PDF page has invalid or unsupported dimensions."
        case let .pagePixelLimitExceeded(maximum): "A PDF page exceeds the local \(maximum)-pixel render limit."
        case let .totalPixelLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-pixel render budget."
        case let .outputTooLarge(maximumBytes): "The raster PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .processingFailed: "The local raster PDF could not be created."
        }
    }
}

/// Bounded local raster-PDF export. It never attempts to claim semantic PDF
/// compression: text, links, forms, annotations, signatures, layers, metadata,
/// colour profiles, transparency, accessibility tags, and print fidelity are not
/// preserved by this operation.
public enum NativePDFRasterCompressionService {
    public static let maximumInputBytes: UInt64 = 150 * 1_048_576
    public static let maximumPageCount = 1_000
    public static let maximumRasterEdge = 4_096
    public static let maximumPagePixels = 12_000_000
    public static let maximumTotalPixels = 48_000_000
    public static let maximumOutputBytes: UInt64 = 256 * 1_048_576

    public static func compress(
        _ inputURL: URL,
        options: NativePDFRasterCompressionOptions = .init()
    ) async throws -> NativePDFRasterCompressionResult {
        let worker = Task.detached(priority: .userInitiated) {
            try compressSynchronously(inputURL, options: options)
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

    private static func compressSynchronously(
        _ inputURL: URL,
        options: NativePDFRasterCompressionOptions
    ) throws -> NativePDFRasterCompressionResult {
        try Task.checkCancellation()
        try validateRegularPDFInput(inputURL)
        let staged: NativePDFInputSession
        do {
            staged = try NativePDFInputSession(
                inputURLs: [inputURL],
                maximumPerFileBytes: maximumInputBytes,
                maximumTotalBytes: maximumInputBytes
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch NativePDFProcessingError.inputTooLarge {
            throw NativePDFRasterCompressionError.inputTooLarge(maximumBytes: maximumInputBytes)
        } catch NativePDFProcessingError.totalInputTooLarge {
            throw NativePDFRasterCompressionError.inputTooLarge(maximumBytes: maximumInputBytes)
        } catch {
            throw NativePDFRasterCompressionError.unreadableInput
        }
        defer { staged.remove() }

        guard let document = PDFDocument(url: staged.urls[0]) else {
            throw NativePDFRasterCompressionError.unreadableInput
        }
        guard !document.isEncrypted, !document.isLocked else {
            throw NativePDFRasterCompressionError.encryptedPDF
        }
        guard document.pageCount > 0 else { throw NativePDFRasterCompressionError.emptyPDF }
        guard document.pageCount <= maximumPageCount else {
            throw NativePDFRasterCompressionError.pageLimitExceeded(maximum: maximumPageCount)
        }

        let session: RasterOutputSession
        do {
            session = try RasterOutputSession()
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativePDFRasterCompressionError.processingFailed
        }
        do {
            let result = try writeRasterPDF(
                document: document,
                sourceName: inputURL.deletingPathExtension().lastPathComponent,
                sourceByteCount: staged.totalBytes,
                options: options,
                session: session
            )
            try Task.checkCancellation()
            return result
        } catch is CancellationError {
            session.remove()
            throw CancellationError()
        } catch let error as NativePDFRasterCompressionError {
            session.remove()
            throw error
        } catch {
            session.remove()
            throw NativePDFRasterCompressionError.processingFailed
        }
    }

    private static func validateRegularPDFInput(_ inputURL: URL) throws {
        do {
            try SecurityScopedFileAccess.withAccess(to: inputURL) {
                try Task.checkCancellation()
                let values = try inputURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
                guard values.isRegularFile == true, let size = values.fileSize, size > 0 else {
                    throw NativePDFRasterCompressionError.unreadableInput
                }
                guard UInt64(size) <= maximumInputBytes else {
                    throw NativePDFRasterCompressionError.inputTooLarge(maximumBytes: maximumInputBytes)
                }
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as NativePDFRasterCompressionError {
            throw error
        } catch {
            throw NativePDFRasterCompressionError.unreadableInput
        }
    }

    private static func writeRasterPDF(
        document: PDFDocument,
        sourceName: String,
        sourceByteCount: UInt64,
        options: NativePDFRasterCompressionOptions,
        session: RasterOutputSession
    ) throws -> NativePDFRasterCompressionResult {
        let partial = try session.preparePartial()
        guard let consumer = CGDataConsumer(url: partial as CFURL),
              let pdf = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw NativePDFRasterCompressionError.processingFailed
        }
        var closed = false
        var totalPixels = 0
        var lowestEffectiveDPI = Double.greatestFiniteMagnitude
        var resolutionWasLimited = false
        do {
            for pageIndex in 0..<document.pageCount {
                try Task.checkCancellation()
                let pageResult: RasterPageResult = try autoreleasepool {
                    guard let page = document.page(at: pageIndex) else {
                        throw NativePDFRasterCompressionError.unreadableInput
                    }
                    let plan = try rasterPlan(for: page, requestedDPI: options.resolution.rawValue)
                    guard totalPixels <= maximumTotalPixels,
                          plan.pixelCount <= maximumTotalPixels - totalPixels else {
                        throw NativePDFRasterCompressionError.totalPixelLimitExceeded(maximum: maximumTotalPixels)
                    }
                    totalPixels += plan.pixelCount
                    let image = try render(page: page, plan: plan)
                    let jpeg = try JPEGCodec.reencode(image, quality: options.quality.value)
                    var bounds = CGRect(x: 0, y: 0, width: plan.widthPoints, height: plan.heightPoints)
                    let info = [
                        kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
                    ]
                    pdf.beginPDFPage(info as CFDictionary)
                    pdf.interpolationQuality = .high
                    pdf.setFillColor(CGColor(gray: 1, alpha: 1))
                    pdf.fill(bounds)
                    pdf.draw(jpeg, in: bounds)
                    pdf.endPDFPage()
                    return RasterPageResult(effectiveDPI: plan.scale * 72, wasLimited: plan.wasLimited)
                }
                lowestEffectiveDPI = min(lowestEffectiveDPI, pageResult.effectiveDPI)
                resolutionWasLimited = resolutionWasLimited || pageResult.wasLimited
            }
            try Task.checkCancellation()
            pdf.closePDF()
            closed = true
            let artifact = try session.commit(
                partial,
                filename: "\(TemporaryFiles.safeFilename(sourceName))-rasterized.pdf",
                pageCount: document.pageCount
            )
            guard let output = PDFDocument(url: artifact.url),
                  !output.isEncrypted,
                  output.pageCount == document.pageCount else {
                throw NativePDFRasterCompressionError.processingFailed
            }
            try Task.checkCancellation()
            return NativePDFRasterCompressionResult(
                artifact: artifact,
                sourceByteCount: sourceByteCount,
                pageCount: document.pageCount,
                requestedDPI: options.resolution.rawValue,
                quality: options.quality,
                lowestEffectiveDPI: lowestEffectiveDPI,
                resolutionWasLimited: resolutionWasLimited
            )
        } catch {
            if !closed { pdf.closePDF() }
            try? FileManager.default.removeItem(at: partial)
            throw error
        }
    }

    private static func rasterPlan(for page: PDFPage, requestedDPI: Int) throws -> RasterPlan {
        guard let pageReference = page.pageRef else {
            throw NativePDFRasterCompressionError.unreadableInput
        }
        let crop = pageReference.getBoxRect(.cropBox).standardized
        guard crop.width.isFinite, crop.height.isFinite, crop.width > 0, crop.height > 0 else {
            throw NativePDFRasterCompressionError.invalidPageDimensions
        }
        let rotation = ((page.rotation % 360) + 360) % 360
        let widthPoints = rotation == 90 || rotation == 270 ? crop.height : crop.width
        let heightPoints = rotation == 90 || rotation == 270 ? crop.width : crop.height
        let requestedScale = CGFloat(requestedDPI) / 72
        let area = widthPoints * heightPoints
        guard area.isFinite, area > 0 else { throw NativePDFRasterCompressionError.invalidPageDimensions }
        let scale = min(
            requestedScale,
            CGFloat(maximumRasterEdge) / widthPoints,
            CGFloat(maximumRasterEdge) / heightPoints,
            sqrt(CGFloat(maximumPagePixels) / area)
        )
        guard scale.isFinite, scale > 0 else { throw NativePDFRasterCompressionError.invalidPageDimensions }
        let width = max(1, Int(floor(widthPoints * scale)))
        let height = max(1, Int(floor(heightPoints * scale)))
        guard width <= maximumRasterEdge, height <= maximumRasterEdge,
              width <= maximumPagePixels / height else {
            throw NativePDFRasterCompressionError.pagePixelLimitExceeded(maximum: maximumPagePixels)
        }
        let effectiveScale = min(CGFloat(width) / widthPoints, CGFloat(height) / heightPoints)
        return RasterPlan(
            width: width,
            height: height,
            widthPoints: widthPoints,
            heightPoints: heightPoints,
            scale: effectiveScale,
            pixelCount: width * height,
            wasLimited: effectiveScale < requestedScale * (1 - 1e-8)
        )
    }

    private static func render(page: PDFPage, plan: RasterPlan) throws -> CGImage {
        guard let pageReference = page.pageRef,
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: plan.width,
                height: plan.height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw NativePDFRasterCompressionError.pagePixelLimitExceeded(maximum: maximumPagePixels)
        }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: plan.width, height: plan.height))
        context.saveGState()
        // CGPDFPage's drawing transform intentionally does not upscale above 1×.
        // Resolve crop-origin and rotation in PDF point space, then apply the
        // independently bounded raster scale to the bitmap context.
        context.scaleBy(x: plan.scale, y: plan.scale)
        let target = CGRect(x: 0, y: 0, width: plan.widthPoints, height: plan.heightPoints)
        let transform = pageReference.getDrawingTransform(
            .cropBox,
            rect: target,
            rotate: 0,
            preserveAspectRatio: true
        )
        guard transform.a.isFinite, transform.b.isFinite, transform.c.isFinite,
              transform.d.isFinite, transform.tx.isFinite, transform.ty.isFinite else {
            context.restoreGState()
            throw NativePDFRasterCompressionError.invalidPageDimensions
        }
        context.concatenate(transform)
        context.drawPDFPage(pageReference)
        context.restoreGState()
        guard let image = context.makeImage() else {
            throw NativePDFRasterCompressionError.processingFailed
        }
        return image
    }
}

private struct RasterPlan {
    let width: Int
    let height: Int
    let widthPoints: CGFloat
    let heightPoints: CGFloat
    let scale: CGFloat
    let pixelCount: Int
    let wasLimited: Bool
}

private struct RasterPageResult {
    let effectiveDPI: Double
    let wasLimited: Bool
}

private enum JPEGCodec {
    static func reencode(_ image: CGImage, quality: CGFloat) throws -> CGImage {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil) else {
            throw NativePDFRasterCompressionError.processingFailed
        }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination),
              let source = CGImageSourceCreateWithData(data, nil),
              let jpeg = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw NativePDFRasterCompressionError.processingFailed
        }
        return jpeg
    }
}

private final class RasterOutputSession {
    private let fileManager: FileManager
    private let directory: URL

    init(fileManager: FileManager = .default) throws {
        self.fileManager = fileManager
        let root = TemporaryFiles.directory(fileManager: fileManager)
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: directory.path)
        #endif
    }

    func preparePartial() throws -> URL {
        let partial = directory.appendingPathComponent(".\(UUID().uuidString).partial", isDirectory: false)
        guard fileManager.createFile(atPath: partial.path, contents: Data()) else {
            throw NativePDFRasterCompressionError.processingFailed
        }
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partial.path)
        #endif
        return partial
    }

    func commit(_ partial: URL, filename: String, pageCount: Int) throws -> NativePDFArtifact {
        try Task.checkCancellation()
        let values = try partial.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard values.isRegularFile == true, let signedSize = values.fileSize, signedSize > 0 else {
            throw NativePDFRasterCompressionError.processingFailed
        }
        let size = UInt64(signedSize)
        guard size <= NativePDFRasterCompressionService.maximumOutputBytes else {
            throw NativePDFRasterCompressionError.outputTooLarge(
                maximumBytes: NativePDFRasterCompressionService.maximumOutputBytes
            )
        }
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partial.path)
        #endif
        let safe = TemporaryFiles.safeFilename(filename)
        let destination = directory.appendingPathComponent(safe, isDirectory: false)
        guard !fileManager.fileExists(atPath: destination.path) else {
            throw NativePDFRasterCompressionError.processingFailed
        }
        try fileManager.moveItem(at: partial, to: destination)
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        #endif
        return NativePDFArtifact(
            url: destination,
            filename: safe,
            contentType: "application/pdf",
            byteCount: size,
            pageCount: pageCount
        )
    }

    func remove() {
        try? fileManager.removeItem(at: directory)
    }
}

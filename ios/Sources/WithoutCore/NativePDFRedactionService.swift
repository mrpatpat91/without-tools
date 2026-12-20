import CoreGraphics
import Foundation
import ImageIO
@preconcurrency import PDFKit

/// A rectangle in the visible, upright crop box of one PDF page.
///
/// `x` and `y` are measured from the top-left corner; all values are fractions in
/// `0...1`. The service validates that the complete rectangle is inside the page.
/// This coordinate system deliberately avoids exposing PDF's media-box offsets or
/// rotation to the UI.
public struct NativePDFRedaction: Sendable, Hashable {
    /// One-based source page number.
    public let pageNumber: Int
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double

    public init(pageNumber: Int, x: Double, y: Double, width: Double, height: Double) {
        self.pageNumber = pageNumber
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public struct NativePDFRedactionOptions: Sendable, Hashable {
    public let redactions: [NativePDFRedaction]

    public init(redactions: [NativePDFRedaction]) {
        self.redactions = redactions
    }
}

public struct NativePDFRedactionResult: Sendable, Hashable {
    public let artifact: NativePDFArtifact
    public let sourceByteCount: UInt64
    public let pageCount: Int
    public let redactionCount: Int
    public let lowestEffectiveDPI: Double
    public let resolutionWasLimited: Bool
}

public struct NativePDFRedactionPreview: Sendable, Hashable {
    public let imageData: Data
    public let pixelWidth: Int
    public let pixelHeight: Int
    /// Exact width / height of the upright visible CropBox in PDF points.
    /// UI layout must use this instead of rounded preview pixels.
    public let uprightPageAspectRatio: Double
    public let pageNumber: Int
    public let pageCount: Int
}

public enum NativePDFRedactionError: Error, LocalizedError, Equatable, Sendable {
    case unreadableInput
    case inputTooLarge(maximumBytes: UInt64)
    case encryptedPDF
    case emptyPDF
    case pageLimitExceeded(maximum: Int)
    case noRedactions
    case redactionLimitExceeded(maximum: Int)
    case invalidRedaction(index: Int)
    case pageOutOfBounds(index: Int, pageCount: Int)
    case previewPageOutOfBounds(pageCount: Int)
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
        case .noRedactions: "Add at least one redaction rectangle."
        case let .redactionLimitExceeded(maximum): "The request exceeds the local \(maximum)-rectangle safety limit."
        case let .invalidRedaction(index): "Redaction rectangle \(index + 1) must be finite, positive, and fully inside its page."
        case let .pageOutOfBounds(index, pageCount): "Redaction rectangle \(index + 1) must use a page from 1 to \(pageCount)."
        case let .previewPageOutOfBounds(pageCount): "Choose a preview page from 1 to \(pageCount)."
        case .invalidPageDimensions: "A PDF page has invalid or unsupported dimensions."
        case let .pagePixelLimitExceeded(maximum): "A PDF page exceeds the local \(maximum)-pixel render limit."
        case let .totalPixelLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-pixel render budget."
        case let .outputTooLarge(maximumBytes): "The redacted PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .processingFailed: "The local redacted PDF could not be created."
        }
    }
}

/// True, local PDF redaction through rasterisation and rebuild.
///
/// No source PDF objects, content streams, annotations, form values, links, embedded
/// files, or source metadata are copied to the result. Every page is rendered into an
/// opaque sRGB bitmap, the requested pixels are painted black, then that bitmap alone
/// is embedded in a freshly-written PDF. This is intentionally lossy: searchable text,
/// vector quality, forms, links, annotations, tags/accessibility, transparency, colour
/// profiles, signatures, layers, attachments, and source metadata are not preserved.
public enum NativePDFRedactionService {
    public static let maximumInputBytes: UInt64 = 150 * 1_048_576
    public static let maximumPageCount = 1_000
    public static let maximumRedactions = 2_048
    public static let maximumRasterEdge = 4_096
    public static let maximumPagePixels = 12_000_000
    public static let maximumTotalPixels = 48_000_000
    public static let maximumOutputBytes: UInt64 = 256 * 1_048_576
    public static let targetDPI = 150
    public static let maximumPreviewEdge = 1_200
    public static let maximumPreviewPixels = 1_500_000

    public static func redact(
        _ inputURL: URL,
        options: NativePDFRedactionOptions
    ) async throws -> NativePDFRedactionResult {
        try await redact(
            inputURL,
            options: options,
            didFinishWorkerForTesting: nil
        )
    }

    static func redact(
        _ inputURL: URL,
        options: NativePDFRedactionOptions,
        didFinishWorkerForTesting: (@Sendable (NativePDFRedactionResult) async -> Void)?
    ) async throws -> NativePDFRedactionResult {
        let worker = Task.detached(priority: .userInitiated) {
            try redactSynchronously(inputURL, options: options)
        }
        return try await withTaskCancellationHandler {
            let result = try await worker.value
            await didFinishWorkerForTesting?(result)
            if Task.isCancelled {
                removeOutput(containing: result.artifact.url)
                throw CancellationError()
            }
            return result
        } onCancel: {
            worker.cancel()
        }
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    /// Renders one bounded, metadata-free PNG preview while the source remains
    /// security-scoped. This does not modify or persist the selected PDF.
    public static func preview(
        _ inputURL: URL,
        pageNumber: Int
    ) async throws -> NativePDFRedactionPreview {
        let worker = Task.detached(priority: .userInitiated) {
            try previewSynchronously(inputURL, pageNumber: pageNumber)
        }
        return try await withTaskCancellationHandler {
            let result = try await worker.value
            try Task.checkCancellation()
            return result
        } onCancel: {
            worker.cancel()
        }
    }

    private static func redactSynchronously(
        _ inputURL: URL,
        options: NativePDFRedactionOptions
    ) throws -> NativePDFRedactionResult {
        try Task.checkCancellation()
        try validateRegularPDFInput(inputURL)
        guard !options.redactions.isEmpty else { throw NativePDFRedactionError.noRedactions }
        guard options.redactions.count <= maximumRedactions else {
            throw NativePDFRedactionError.redactionLimitExceeded(maximum: maximumRedactions)
        }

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
            throw NativePDFRedactionError.inputTooLarge(maximumBytes: maximumInputBytes)
        } catch NativePDFProcessingError.totalInputTooLarge {
            throw NativePDFRedactionError.inputTooLarge(maximumBytes: maximumInputBytes)
        } catch {
            throw NativePDFRedactionError.unreadableInput
        }
        defer { staged.remove() }

        guard let document = PDFDocument(url: staged.urls[0]) else {
            throw NativePDFRedactionError.unreadableInput
        }
        guard !document.isEncrypted, !document.isLocked else {
            throw NativePDFRedactionError.encryptedPDF
        }
        guard document.pageCount > 0 else { throw NativePDFRedactionError.emptyPDF }
        guard document.pageCount <= maximumPageCount else {
            throw NativePDFRedactionError.pageLimitExceeded(maximum: maximumPageCount)
        }
        let redactionsByPage = try validatedRedactions(options.redactions, pageCount: document.pageCount)

        let session: PDFRedactionOutputSession
        do {
            session = try PDFRedactionOutputSession()
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativePDFRedactionError.processingFailed
        }
        do {
            let result = try writeRedactedPDF(
                document: document,
                sourceName: inputURL.deletingPathExtension().lastPathComponent,
                sourceByteCount: staged.totalBytes,
                redactionsByPage: redactionsByPage,
                session: session
            )
            try Task.checkCancellation()
            return result
        } catch is CancellationError {
            session.remove()
            throw CancellationError()
        } catch let error as NativePDFRedactionError {
            session.remove()
            throw error
        } catch {
            session.remove()
            throw NativePDFRedactionError.processingFailed
        }
    }

    private static func validateRegularPDFInput(_ inputURL: URL) throws {
        do {
            try SecurityScopedFileAccess.withAccess(to: inputURL) {
                try Task.checkCancellation()
                try validateRegularPDFInputInsideScope(inputURL)
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as NativePDFRedactionError {
            throw error
        } catch {
            throw NativePDFRedactionError.unreadableInput
        }
    }

    private static func validateRegularPDFInputInsideScope(_ inputURL: URL) throws {
        let values = try inputURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true, let size = values.fileSize, size > 0 else {
            throw NativePDFRedactionError.unreadableInput
        }
        guard UInt64(size) <= maximumInputBytes else {
            throw NativePDFRedactionError.inputTooLarge(maximumBytes: maximumInputBytes)
        }
    }

    private static func previewSynchronously(
        _ inputURL: URL,
        pageNumber: Int
    ) throws -> NativePDFRedactionPreview {
        do {
            return try SecurityScopedFileAccess.withAccess(to: inputURL) {
                try Task.checkCancellation()
                try validateRegularPDFInputInsideScope(inputURL)
                guard let document = PDFDocument(url: inputURL) else {
                    throw NativePDFRedactionError.unreadableInput
                }
                guard !document.isEncrypted, !document.isLocked else {
                    throw NativePDFRedactionError.encryptedPDF
                }
                guard document.pageCount > 0 else { throw NativePDFRedactionError.emptyPDF }
                guard document.pageCount <= maximumPageCount else {
                    throw NativePDFRedactionError.pageLimitExceeded(maximum: maximumPageCount)
                }
                guard pageNumber >= 1, pageNumber <= document.pageCount else {
                    throw NativePDFRedactionError.previewPageOutOfBounds(pageCount: document.pageCount)
                }
                guard let page = document.page(at: pageNumber - 1) else {
                    throw NativePDFRedactionError.unreadableInput
                }
                let plan = try previewRasterPlan(for: page)
                let image = try renderBasePage(page: page, plan: plan)
                try Task.checkCancellation()
                let data = NSMutableData()
                guard let destination = CGImageDestinationCreateWithData(
                    data,
                    "public.png" as CFString,
                    1,
                    nil
                ) else {
                    throw NativePDFRedactionError.processingFailed
                }
                CGImageDestinationAddImage(destination, image, nil)
                guard CGImageDestinationFinalize(destination) else {
                    throw NativePDFRedactionError.processingFailed
                }
                try Task.checkCancellation()
                return NativePDFRedactionPreview(
                    imageData: data as Data,
                    pixelWidth: plan.width,
                    pixelHeight: plan.height,
                    uprightPageAspectRatio: Double(plan.widthPoints / plan.heightPoints),
                    pageNumber: pageNumber,
                    pageCount: document.pageCount
                )
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as NativePDFRedactionError {
            throw error
        } catch {
            throw NativePDFRedactionError.unreadableInput
        }
    }

    private static func validatedRedactions(
        _ redactions: [NativePDFRedaction],
        pageCount: Int
    ) throws -> [Int: [NativePDFRedaction]] {
        var result: [Int: [NativePDFRedaction]] = [:]
        for (index, redaction) in redactions.enumerated() {
            if index.isMultiple(of: 64) { try Task.checkCancellation() }
            guard redaction.pageNumber >= 1, redaction.pageNumber <= pageCount else {
                throw NativePDFRedactionError.pageOutOfBounds(index: index, pageCount: pageCount)
            }
            guard redaction.x.isFinite, redaction.y.isFinite,
                  redaction.width.isFinite, redaction.height.isFinite,
                  redaction.x >= 0, redaction.y >= 0,
                  redaction.width > 0, redaction.height > 0,
                  redaction.x < 1, redaction.y < 1,
                  redaction.width <= 1 - redaction.x,
                  redaction.height <= 1 - redaction.y else {
                throw NativePDFRedactionError.invalidRedaction(index: index)
            }
            result[redaction.pageNumber, default: []].append(redaction)
        }
        return result
    }

    private static func writeRedactedPDF(
        document: PDFDocument,
        sourceName: String,
        sourceByteCount: UInt64,
        redactionsByPage: [Int: [NativePDFRedaction]],
        session: PDFRedactionOutputSession
    ) throws -> NativePDFRedactionResult {
        let partial = try session.preparePartial()
        guard let consumer = CGDataConsumer(url: partial as CFURL),
              let pdf = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw NativePDFRedactionError.processingFailed
        }
        var closed = false
        var totalPixels = 0
        var lowestEffectiveDPI = Double.greatestFiniteMagnitude
        var resolutionWasLimited = false
        do {
            for pageIndex in 0..<document.pageCount {
                try Task.checkCancellation()
                let rendered: PDFRedactionRasterResult = try autoreleasepool {
                    guard let page = document.page(at: pageIndex) else {
                        throw NativePDFRedactionError.unreadableInput
                    }
                    let plan = try rasterPlan(for: page)
                    guard totalPixels <= maximumTotalPixels,
                          plan.pixelCount <= maximumTotalPixels - totalPixels else {
                        throw NativePDFRedactionError.totalPixelLimitExceeded(maximum: maximumTotalPixels)
                    }
                    totalPixels += plan.pixelCount
                    let image = try render(
                        page: page,
                        plan: plan,
                        redactions: redactionsByPage[pageIndex + 1] ?? []
                    )
                    var bounds = CGRect(x: 0, y: 0, width: plan.widthPoints, height: plan.heightPoints)
                    pdf.beginPDFPage([
                        kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
                    ] as CFDictionary)
                    pdf.interpolationQuality = .high
                    pdf.setFillColor(CGColor(gray: 1, alpha: 1))
                    pdf.fill(bounds)
                    // This bitmap was produced from a fresh opaque context after the
                    // requested source pixels were overwritten. Core Graphics embeds
                    // the raw image losslessly; no hidden source image or overlay remains.
                    pdf.draw(image, in: bounds)
                    pdf.endPDFPage()
                    return PDFRedactionRasterResult(
                        effectiveDPI: plan.scale * 72,
                        wasLimited: plan.wasLimited
                    )
                }
                lowestEffectiveDPI = min(lowestEffectiveDPI, rendered.effectiveDPI)
                resolutionWasLimited = resolutionWasLimited || rendered.wasLimited
            }
            try Task.checkCancellation()
            pdf.closePDF()
            closed = true
            let artifact = try session.commit(
                partial,
                filename: "\(TemporaryFiles.safeFilename(sourceName))-redacted.pdf",
                pageCount: document.pageCount
            )
            guard let output = PDFDocument(url: artifact.url),
                  !output.isEncrypted,
                  output.pageCount == document.pageCount else {
                throw NativePDFRedactionError.processingFailed
            }
            for pageIndex in 0..<output.pageCount {
                try Task.checkCancellation()
                guard let page = output.page(at: pageIndex),
                      page.annotations.isEmpty,
                      (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    throw NativePDFRedactionError.processingFailed
                }
            }
            try Task.checkCancellation()
            return NativePDFRedactionResult(
                artifact: artifact,
                sourceByteCount: sourceByteCount,
                pageCount: document.pageCount,
                redactionCount: redactionsByPage.values.reduce(0) { $0 + $1.count },
                lowestEffectiveDPI: lowestEffectiveDPI,
                resolutionWasLimited: resolutionWasLimited
            )
        } catch {
            if !closed { pdf.closePDF() }
            try? FileManager.default.removeItem(at: partial)
            throw error
        }
    }

    private static func rasterPlan(for page: PDFPage) throws -> PDFRedactionRasterPlan {
        guard let pageReference = page.pageRef else {
            throw NativePDFRedactionError.unreadableInput
        }
        let crop = pageReference.getBoxRect(.cropBox).standardized
        guard crop.width.isFinite, crop.height.isFinite, crop.width > 0, crop.height > 0 else {
            throw NativePDFRedactionError.invalidPageDimensions
        }
        let rotation = ((page.rotation % 360) + 360) % 360
        let widthPoints = rotation == 90 || rotation == 270 ? crop.height : crop.width
        let heightPoints = rotation == 90 || rotation == 270 ? crop.width : crop.height
        guard (widthPoints / heightPoints).isFinite else {
            throw NativePDFRedactionError.invalidPageDimensions
        }
        let requestedScale = CGFloat(targetDPI) / 72
        let area = widthPoints * heightPoints
        guard area.isFinite, area > 0 else { throw NativePDFRedactionError.invalidPageDimensions }
        let scale = min(
            requestedScale,
            CGFloat(maximumRasterEdge) / widthPoints,
            CGFloat(maximumRasterEdge) / heightPoints,
            sqrt(CGFloat(maximumPagePixels) / area)
        )
        guard scale.isFinite, scale > 0 else { throw NativePDFRedactionError.invalidPageDimensions }
        let width = max(1, Int(floor(widthPoints * scale)))
        let height = max(1, Int(floor(heightPoints * scale)))
        guard width <= maximumRasterEdge, height <= maximumRasterEdge,
              width <= maximumPagePixels / height else {
            throw NativePDFRedactionError.pagePixelLimitExceeded(maximum: maximumPagePixels)
        }
        let effectiveScale = min(CGFloat(width) / widthPoints, CGFloat(height) / heightPoints)
        return PDFRedactionRasterPlan(
            width: width,
            height: height,
            widthPoints: widthPoints,
            heightPoints: heightPoints,
            scale: effectiveScale,
            pixelCount: width * height,
            wasLimited: effectiveScale < requestedScale * (1 - 1e-8)
        )
    }

    private static func previewRasterPlan(for page: PDFPage) throws -> PDFRedactionRasterPlan {
        guard let pageReference = page.pageRef else {
            throw NativePDFRedactionError.unreadableInput
        }
        let crop = pageReference.getBoxRect(.cropBox).standardized
        guard crop.width.isFinite, crop.height.isFinite, crop.width > 0, crop.height > 0 else {
            throw NativePDFRedactionError.invalidPageDimensions
        }
        let rotation = ((page.rotation % 360) + 360) % 360
        let widthPoints = rotation == 90 || rotation == 270 ? crop.height : crop.width
        let heightPoints = rotation == 90 || rotation == 270 ? crop.width : crop.height
        guard (widthPoints / heightPoints).isFinite else {
            throw NativePDFRedactionError.invalidPageDimensions
        }
        let area = widthPoints * heightPoints
        guard area.isFinite, area > 0 else { throw NativePDFRedactionError.invalidPageDimensions }
        let scale = min(
            2,
            CGFloat(maximumPreviewEdge) / widthPoints,
            CGFloat(maximumPreviewEdge) / heightPoints,
            sqrt(CGFloat(maximumPreviewPixels) / area)
        )
        guard scale.isFinite, scale > 0 else { throw NativePDFRedactionError.invalidPageDimensions }
        let width = max(1, Int(floor(widthPoints * scale)))
        let height = max(1, Int(floor(heightPoints * scale)))
        guard width <= maximumPreviewEdge, height <= maximumPreviewEdge,
              width <= maximumPreviewPixels / height else {
            throw NativePDFRedactionError.invalidPageDimensions
        }
        let effectiveScale = min(CGFloat(width) / widthPoints, CGFloat(height) / heightPoints)
        return PDFRedactionRasterPlan(
            width: width,
            height: height,
            widthPoints: widthPoints,
            heightPoints: heightPoints,
            scale: effectiveScale,
            pixelCount: width * height,
            wasLimited: false
        )
    }

    private static func render(
        page: PDFPage,
        plan: PDFRedactionRasterPlan,
        redactions: [NativePDFRedaction]
    ) throws -> CGImage {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = makeBitmapContext(plan: plan, colorSpace: colorSpace) else {
            throw NativePDFRedactionError.pagePixelLimitExceeded(maximum: maximumPagePixels)
        }
        let pixelBounds = CGRect(x: 0, y: 0, width: plan.width, height: plan.height)
        try drawBasePage(page: page, plan: plan, context: context)

        // The UI's y-origin is top-left, whereas this opaque bitmap context is y-up.
        // Painting occurs before the fresh bitmap is embedded losslessly, so no
        // covered source pixels or PDF drawing operations survive in the result.
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        for redaction in redactions {
            try Task.checkCancellation()
            let rect = CGRect(
                x: CGFloat(redaction.x) * CGFloat(plan.width),
                y: (1 - CGFloat(redaction.y) - CGFloat(redaction.height)) * CGFloat(plan.height),
                width: CGFloat(redaction.width) * CGFloat(plan.width),
                height: CGFloat(redaction.height) * CGFloat(plan.height)
            ).integral.intersection(pixelBounds)
            guard !rect.isNull, !rect.isEmpty else {
                throw NativePDFRedactionError.processingFailed
            }
            context.fill(rect)
        }
        guard let image = context.makeImage() else {
            throw NativePDFRedactionError.processingFailed
        }
        return image
    }

    private static func renderBasePage(
        page: PDFPage,
        plan: PDFRedactionRasterPlan
    ) throws -> CGImage {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = makeBitmapContext(plan: plan, colorSpace: colorSpace) else {
            throw NativePDFRedactionError.processingFailed
        }
        try drawBasePage(page: page, plan: plan, context: context)
        guard let image = context.makeImage() else {
            throw NativePDFRedactionError.processingFailed
        }
        return image
    }

    private static func makeBitmapContext(
        plan: PDFRedactionRasterPlan,
        colorSpace: CGColorSpace
    ) -> CGContext? {
        CGContext(
            data: nil,
            width: plan.width,
            height: plan.height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        )
    }

    private static func drawBasePage(
        page: PDFPage,
        plan: PDFRedactionRasterPlan,
        context: CGContext
    ) throws {
        guard let pageReference = page.pageRef else {
            throw NativePDFRedactionError.unreadableInput
        }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: plan.width, height: plan.height))
        context.saveGState()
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
            throw NativePDFRedactionError.invalidPageDimensions
        }
        context.concatenate(transform)
        context.drawPDFPage(pageReference)
        context.restoreGState()
    }
}

private struct PDFRedactionRasterPlan {
    let width: Int
    let height: Int
    let widthPoints: CGFloat
    let heightPoints: CGFloat
    let scale: CGFloat
    let pixelCount: Int
    let wasLimited: Bool
}

private struct PDFRedactionRasterResult {
    let effectiveDPI: Double
    let wasLimited: Bool
}

private final class PDFRedactionOutputSession {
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
            throw NativePDFRedactionError.processingFailed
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
            throw NativePDFRedactionError.processingFailed
        }
        let size = UInt64(signedSize)
        guard size <= NativePDFRedactionService.maximumOutputBytes else {
            throw NativePDFRedactionError.outputTooLarge(maximumBytes: NativePDFRedactionService.maximumOutputBytes)
        }
        let safe = TemporaryFiles.safeFilename(filename)
        let destination = directory.appendingPathComponent(safe, isDirectory: false)
        guard !fileManager.fileExists(atPath: destination.path) else {
            throw NativePDFRedactionError.processingFailed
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

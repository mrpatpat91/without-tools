import CoreGraphics
import Foundation
@preconcurrency import PDFKit

/// Result of a deliberately conservative PDF/A preparation pass.
///
/// Quartz is asked to emit its PDF/A-2b form and the result is structurally
/// checked by this package's tests, but this is not a substitute for a
/// validator such as veraPDF. Callers must present it as a candidate, never as
/// a compliance certificate.
public struct NativePDFAPreparationResult: Sendable, Hashable {
    public let artifact: NativePDFArtifact
    public let sourceByteCount: UInt64
    public let pageCount: Int
    public let lowestEffectiveDPI: Double
    public let resolutionWasLimited: Bool
}

public enum NativePDFAPreparationError: Error, LocalizedError, Equatable, Sendable {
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
        case let .outputTooLarge(maximumBytes): "The prepared PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .processingFailed: "The local PDF/A candidate could not be created."
        }
    }
}

/// Locally rebuilds an unprotected PDF as bounded, opaque sRGB raster pages.
///
/// This is intentionally destructive: source text, vectors, links, forms,
/// annotations, signatures, layers, attachments, tags, transparency and source
/// metadata are not copied. The resulting Quartz document includes its native
/// PDF/A-2b XMP identification and an embedded RGB output intent. Those markers
/// make it a *candidate* only; a separate PDF/A validator remains required before
/// archival acceptance.
@available(iOS 14.0, macOS 11.0, *)
public enum NativePDFAPreparationService {
    public static let maximumInputBytes: UInt64 = 150 * 1_048_576
    public static let maximumPageCount = 1_000
    public static let maximumRasterEdge = 4_096
    public static let maximumPagePixels = 12_000_000
    public static let maximumTotalPixels = 48_000_000
    public static let maximumOutputBytes: UInt64 = 256 * 1_048_576
    public static let targetDPI = 150

    public static func prepare(_ inputURL: URL) async throws -> NativePDFAPreparationResult {
        let worker = Task.detached(priority: .userInitiated) {
            try prepareSynchronously(inputURL)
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

    /// Deterministic cancellation and cleanup seam for package tests. The
    /// production path always uses the app-owned roots and no callback.
    static func prepareForTesting(
        _ inputURL: URL,
        stagingRoot: URL,
        outputRoot: URL,
        afterRenderingPage: @escaping (Int) throws -> Void
    ) throws -> NativePDFAPreparationResult {
        try prepareSynchronously(
            inputURL,
            stagingRoot: stagingRoot,
            outputRoot: outputRoot,
            afterRenderingPage: afterRenderingPage
        )
    }

    private static func prepareSynchronously(
        _ inputURL: URL,
        stagingRoot: URL? = nil,
        outputRoot: URL? = nil,
        afterRenderingPage: ((Int) throws -> Void)? = nil
    ) throws -> NativePDFAPreparationResult {
        try Task.checkCancellation()
        try validateRegularPDFInput(inputURL)
        let staged: NativePDFInputSession
        do {
            staged = try NativePDFInputSession(
                inputURLs: [inputURL],
                maximumPerFileBytes: maximumInputBytes,
                maximumTotalBytes: maximumInputBytes,
                stagingRoot: stagingRoot
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch NativePDFProcessingError.inputTooLarge, NativePDFProcessingError.totalInputTooLarge {
            throw NativePDFAPreparationError.inputTooLarge(maximumBytes: maximumInputBytes)
        } catch {
            throw NativePDFAPreparationError.unreadableInput
        }
        defer { staged.remove() }

        guard let document = PDFDocument(url: staged.urls[0]) else {
            throw NativePDFAPreparationError.unreadableInput
        }
        guard !document.isEncrypted, !document.isLocked else {
            throw NativePDFAPreparationError.encryptedPDF
        }
        guard document.pageCount > 0 else { throw NativePDFAPreparationError.emptyPDF }
        guard document.pageCount <= maximumPageCount else {
            throw NativePDFAPreparationError.pageLimitExceeded(maximum: maximumPageCount)
        }

        let session: PDFAOutputSession
        do {
            session = try PDFAOutputSession(root: outputRoot)
        } catch {
            throw NativePDFAPreparationError.processingFailed
        }
        do {
            let result = try writeCandidate(
                document: document,
                sourceName: inputURL.deletingPathExtension().lastPathComponent,
                sourceByteCount: staged.totalBytes,
                session: session,
                afterRenderingPage: afterRenderingPage
            )
            try Task.checkCancellation()
            return result
        } catch is CancellationError {
            session.remove()
            throw CancellationError()
        } catch let error as NativePDFAPreparationError {
            session.remove()
            throw error
        } catch {
            session.remove()
            throw NativePDFAPreparationError.processingFailed
        }
    }

    private static func validateRegularPDFInput(_ inputURL: URL) throws {
        do {
            try SecurityScopedFileAccess.withAccess(to: inputURL) {
                try Task.checkCancellation()
                let values = try inputURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
                guard values.isRegularFile == true, let size = values.fileSize, size > 0 else {
                    throw NativePDFAPreparationError.unreadableInput
                }
                guard UInt64(size) <= maximumInputBytes else {
                    throw NativePDFAPreparationError.inputTooLarge(maximumBytes: maximumInputBytes)
                }
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as NativePDFAPreparationError {
            throw error
        } catch {
            throw NativePDFAPreparationError.unreadableInput
        }
    }

    private static func writeCandidate(
        document: PDFDocument,
        sourceName: String,
        sourceByteCount: UInt64,
        session: PDFAOutputSession,
        afterRenderingPage: ((Int) throws -> Void)?
    ) throws -> NativePDFAPreparationResult {
        let partial = try session.preparePartial()
        guard let outputSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let consumer = CGDataConsumer(url: partial as CFURL) else {
            throw NativePDFAPreparationError.processingFailed
        }
        let documentInfo: [CFString: Any] = [
            kCGPDFContextCreatePDFA: true,
        ]
        guard let pdf = CGContext(consumer: consumer, mediaBox: nil, documentInfo as CFDictionary) else {
            throw NativePDFAPreparationError.processingFailed
        }

        var closed = false
        var totalPixels = 0
        var lowestEffectiveDPI = Double.greatestFiniteMagnitude
        var resolutionWasLimited = false
        do {
            for pageIndex in 0..<document.pageCount {
                try Task.checkCancellation()
                let rendered: PDFAPageResult = try autoreleasepool {
                    guard let page = document.page(at: pageIndex) else {
                        throw NativePDFAPreparationError.unreadableInput
                    }
                    let plan = try rasterPlan(for: page)
                    guard totalPixels <= maximumTotalPixels,
                          plan.pixelCount <= maximumTotalPixels - totalPixels else {
                        throw NativePDFAPreparationError.totalPixelLimitExceeded(maximum: maximumTotalPixels)
                    }
                    totalPixels += plan.pixelCount
                    let image = try render(page: page, plan: plan, colorSpace: outputSpace)
                    var bounds = CGRect(x: 0, y: 0, width: plan.widthPoints, height: plan.heightPoints)
                    pdf.beginPDFPage([
                        kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
                    ] as CFDictionary)
                    pdf.interpolationQuality = .high
                    pdf.setFillColor(CGColor(colorSpace: outputSpace, components: [1, 1, 1, 1])!)
                    pdf.fill(bounds)
                    pdf.draw(image, in: bounds)
                    pdf.endPDFPage()
                    return PDFAPageResult(effectiveDPI: plan.scale * 72, wasLimited: plan.wasLimited)
                }
                lowestEffectiveDPI = min(lowestEffectiveDPI, rendered.effectiveDPI)
                resolutionWasLimited = resolutionWasLimited || rendered.wasLimited
                try afterRenderingPage?(pageIndex + 1)
                try Task.checkCancellation()
            }
            try Task.checkCancellation()
            pdf.closePDF()
            closed = true
            let artifact = try session.commit(
                partial,
                filename: "\(TemporaryFiles.safeFilename(sourceName))-pdfa-candidate.pdf",
                pageCount: document.pageCount
            )
            guard let output = PDFDocument(url: artifact.url),
                  !output.isEncrypted,
                  output.pageCount == document.pageCount else {
                throw NativePDFAPreparationError.processingFailed
            }
            guard hasRequiredCandidateStructure(at: artifact.url) else {
                throw NativePDFAPreparationError.processingFailed
            }
            for pageIndex in 0..<output.pageCount {
                try Task.checkCancellation()
                guard let page = output.page(at: pageIndex),
                      page.annotations.isEmpty,
                      (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    throw NativePDFAPreparationError.processingFailed
                }
            }
            try Task.checkCancellation()
            return NativePDFAPreparationResult(
                artifact: artifact,
                sourceByteCount: sourceByteCount,
                pageCount: document.pageCount,
                lowestEffectiveDPI: lowestEffectiveDPI,
                resolutionWasLimited: resolutionWasLimited
            )
        } catch {
            if !closed { pdf.closePDF() }
            try? FileManager.default.removeItem(at: partial)
            throw error
        }
    }

    /// A narrow postcondition for our own Quartz output, not a PDF/A validator.
    /// It establishes that the requested writer mode did produce the essential
    /// container markers we rely on: PDF/A-2b XMP, a GTS_PDFA1 intent and a
    /// bounded, structurally plausible embedded sRGB output profile. It
    /// intentionally does not try to prove every ISO 19005 rule; veraPDF or an
    /// equivalent remains the release gate for archival compliance.
    static func hasRequiredCandidateStructure(at url: URL) -> Bool {
        guard let document = CGPDFDocument(url as CFURL), let catalog = document.catalog else { return false }
        var metadata: CGPDFStreamRef?
        guard CGPDFDictionaryGetStream(catalog, "Metadata", &metadata),
              let metadata else { return false }
        var metadataFormat = CGPDFDataFormat.raw
        guard let xmpData = CGPDFStreamCopyData(metadata, &metadataFormat) as Data?,
              let xmp = String(data: xmpData, encoding: .utf8),
              xmp.contains("<pdfaid:part>2</pdfaid:part>"),
              xmp.contains("<pdfaid:conformance>B</pdfaid:conformance>") else { return false }

        var intents: CGPDFArrayRef?
        guard CGPDFDictionaryGetArray(catalog, "OutputIntents", &intents), let intents else { return false }
        var intent: CGPDFDictionaryRef?
        guard CGPDFArrayGetDictionary(intents, 0, &intent), let intent else { return false }
        var subtype: UnsafePointer<CChar>?
        guard CGPDFDictionaryGetName(intent, "S", &subtype),
              let subtype,
              String(cString: subtype) == "GTS_PDFA1" else { return false }
        var profile: CGPDFStreamRef?
        guard CGPDFDictionaryGetStream(intent, "DestOutputProfile", &profile),
              let profile,
              let profileDictionary = CGPDFStreamGetDictionary(profile) else { return false }
        var components: CGPDFInteger = 0
        guard CGPDFDictionaryGetInteger(profileDictionary, "N", &components),
              components == 3 else { return false }
        var profileFormat = CGPDFDataFormat.raw
        guard let profileData = CGPDFStreamCopyData(profile, &profileFormat) as Data? else { return false }
        return isSRGBICCProfile(profileData)
    }

    /// Checks only the bounded ICC facts this writer contract depends on. This
    /// is deliberately not an ICC conformance validator; it prevents a generic
    /// three-component stream from being mislabeled as the required sRGB output
    /// profile before the external PDF/A validation gate.
    static func isSRGBICCProfile(_ data: Data) -> Bool {
        let maximumProfileBytes = 4 * 1_048_576
        guard data.count >= 128, data.count <= maximumProfileBytes else { return false }
        let header = [UInt8](data.prefix(128))
        let declaredLength = UInt32(header[0]) << 24
            | UInt32(header[1]) << 16
            | UInt32(header[2]) << 8
            | UInt32(header[3])
        guard UInt64(declaredLength) == UInt64(data.count),
              (2...4).contains(Int(header[8])),
              Array(header[16..<20]) == Array("RGB ".utf8),
              Array(header[20..<24]) == Array("XYZ ".utf8),
              Array(header[36..<40]) == Array("acsp".utf8),
              data.range(of: Data("sRGB".utf8)) != nil else {
            return false
        }
        return true
    }

    private static func rasterPlan(for page: PDFPage) throws -> PDFARasterPlan {
        guard let pageReference = page.pageRef else { throw NativePDFAPreparationError.unreadableInput }
        let crop = pageReference.getBoxRect(.cropBox).standardized
        guard crop.width.isFinite, crop.height.isFinite, crop.width > 0, crop.height > 0 else {
            throw NativePDFAPreparationError.invalidPageDimensions
        }
        let rotation = ((page.rotation % 360) + 360) % 360
        let widthPoints = rotation == 90 || rotation == 270 ? crop.height : crop.width
        let heightPoints = rotation == 90 || rotation == 270 ? crop.width : crop.height
        let requestedScale = CGFloat(targetDPI) / 72
        let area = widthPoints * heightPoints
        guard area.isFinite, area > 0 else { throw NativePDFAPreparationError.invalidPageDimensions }
        let scale = min(
            requestedScale,
            CGFloat(maximumRasterEdge) / widthPoints,
            CGFloat(maximumRasterEdge) / heightPoints,
            sqrt(CGFloat(maximumPagePixels) / area)
        )
        guard scale.isFinite, scale > 0 else { throw NativePDFAPreparationError.invalidPageDimensions }
        let width = max(1, Int(floor(widthPoints * scale)))
        let height = max(1, Int(floor(heightPoints * scale)))
        guard width <= maximumRasterEdge, height <= maximumRasterEdge,
              width <= maximumPagePixels / height else {
            throw NativePDFAPreparationError.pagePixelLimitExceeded(maximum: maximumPagePixels)
        }
        let effectiveScale = min(CGFloat(width) / widthPoints, CGFloat(height) / heightPoints)
        return PDFARasterPlan(
            width: width, height: height, widthPoints: widthPoints, heightPoints: heightPoints,
            scale: effectiveScale, pixelCount: width * height,
            wasLimited: effectiveScale < requestedScale * (1 - 1e-8)
        )
    }

    private static func render(page: PDFPage, plan: PDFARasterPlan, colorSpace: CGColorSpace) throws -> CGImage {
        guard let pageReference = page.pageRef,
              let context = CGContext(
                data: nil, width: plan.width, height: plan.height,
                bitsPerComponent: 8, bytesPerRow: 0, space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
              ) else {
            throw NativePDFAPreparationError.pagePixelLimitExceeded(maximum: maximumPagePixels)
        }
        context.setFillColor(CGColor(colorSpace: colorSpace, components: [1, 1, 1, 1])!)
        context.fill(CGRect(x: 0, y: 0, width: plan.width, height: plan.height))
        context.saveGState()
        context.scaleBy(x: plan.scale, y: plan.scale)
        let target = CGRect(x: 0, y: 0, width: plan.widthPoints, height: plan.heightPoints)
        let transform = pageReference.getDrawingTransform(.cropBox, rect: target, rotate: 0, preserveAspectRatio: true)
        guard transform.a.isFinite, transform.b.isFinite, transform.c.isFinite,
              transform.d.isFinite, transform.tx.isFinite, transform.ty.isFinite else {
            context.restoreGState()
            throw NativePDFAPreparationError.invalidPageDimensions
        }
        context.concatenate(transform)
        context.drawPDFPage(pageReference)
        context.restoreGState()
        guard let image = context.makeImage() else { throw NativePDFAPreparationError.processingFailed }
        return image
    }
}

private struct PDFARasterPlan {
    let width: Int
    let height: Int
    let widthPoints: CGFloat
    let heightPoints: CGFloat
    let scale: CGFloat
    let pixelCount: Int
    let wasLimited: Bool
}

private struct PDFAPageResult {
    let effectiveDPI: Double
    let wasLimited: Bool
}

private final class PDFAOutputSession {
    private let fileManager: FileManager
    private let directory: URL

    init(fileManager: FileManager = .default, root: URL? = nil) throws {
        self.fileManager = fileManager
        let resultRoot = root ?? TemporaryFiles.directory(fileManager: fileManager)
        try fileManager.createDirectory(at: resultRoot, withIntermediateDirectories: true)
        directory = resultRoot.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
            #if os(iOS)
            try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: directory.path)
            #endif
        } catch {
            try? fileManager.removeItem(at: directory)
            throw error
        }
    }

    func preparePartial() throws -> URL {
        let partial = directory.appendingPathComponent(".\(UUID().uuidString).partial", isDirectory: false)
        guard fileManager.createFile(atPath: partial.path, contents: Data()) else {
            throw NativePDFAPreparationError.processingFailed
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
            throw NativePDFAPreparationError.processingFailed
        }
        let size = UInt64(signedSize)
        guard size <= NativePDFAPreparationService.maximumOutputBytes else {
            throw NativePDFAPreparationError.outputTooLarge(maximumBytes: NativePDFAPreparationService.maximumOutputBytes)
        }
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partial.path)
        #endif
        let safe = TemporaryFiles.safeFilename(filename)
        let destination = directory.appendingPathComponent(safe, isDirectory: false)
        guard !fileManager.fileExists(atPath: destination.path) else {
            throw NativePDFAPreparationError.processingFailed
        }
        try fileManager.moveItem(at: partial, to: destination)
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        #endif
        return NativePDFArtifact(url: destination, filename: safe, contentType: "application/pdf", byteCount: size, pageCount: pageCount)
    }

    func remove() { try? fileManager.removeItem(at: directory) }
}

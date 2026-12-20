import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import Vision

public enum NativeOCRLanguage: String, CaseIterable, Codable, Sendable {
    case german
    case english

    public var visionIdentifier: String {
        switch self {
        case .german: "de-DE"
        case .english: "en-US"
        }
    }
}

public enum NativeOCRSourceKind: String, Codable, Sendable {
    case image
    case pdf
}

public struct NativeOCRLimits: Equatable, Sendable {
    public var maximumInputBytes: UInt64
    public var maximumPageCount: Int
    public var maximumRenderedPixelCount: Int
    public var maximumRenderedEdge: Int
    public var pdfRenderDPI: Double
    public var maximumOutputUTF8Bytes: Int

    public init(
        maximumInputBytes: UInt64 = 150 * 1_048_576,
        maximumPageCount: Int = 50,
        maximumRenderedPixelCount: Int = 12_000_000,
        maximumRenderedEdge: Int = 4_096,
        pdfRenderDPI: Double = 180,
        maximumOutputUTF8Bytes: Int = 4_000_000
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumPageCount = maximumPageCount
        self.maximumRenderedPixelCount = maximumRenderedPixelCount
        self.maximumRenderedEdge = maximumRenderedEdge
        self.pdfRenderDPI = pdfRenderDPI
        self.maximumOutputUTF8Bytes = maximumOutputUTF8Bytes
    }
}

public struct NativeOCRPageResult: Equatable, Sendable {
    public let pageNumber: Int
    public let renderedWidth: Int
    public let renderedHeight: Int
    public let text: String

    public init(pageNumber: Int, renderedWidth: Int, renderedHeight: Int, text: String) {
        self.pageNumber = pageNumber
        self.renderedWidth = renderedWidth
        self.renderedHeight = renderedHeight
        self.text = text
    }
}

public struct NativeOCRResult: Equatable, Sendable {
    public let sourceKind: NativeOCRSourceKind
    public let pages: [NativeOCRPageResult]
    public let text: String

    public init(sourceKind: NativeOCRSourceKind, pages: [NativeOCRPageResult], text: String) {
        self.sourceKind = sourceKind
        self.pages = pages
        self.text = text
    }
}

public enum NativeOCRError: Error, Equatable, LocalizedError {
    case invalidLimits
    case noLanguagesSelected
    case unsupportedLanguages([NativeOCRLanguage])
    case inputTooLarge(maximumBytes: UInt64)
    case unreadableInput
    case unsupportedImage
    case sourcePixelLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case invalidPDF
    case passwordProtectedPDF
    case emptyPDF
    case tooManyPages(maximumPages: Int)
    case unavailablePDFPage(pageNumber: Int)
    case pageRenderFailed(pageNumber: Int)
    case outputTooLarge(maximumUTF8Bytes: Int)
    case recognitionFailed

    public var errorDescription: String? {
        switch self {
        case .invalidLimits:
            "The OCR safety limits are invalid."
        case .noLanguagesSelected:
            "Choose German, English, or both."
        case let .unsupportedLanguages(languages):
            "This device does not support the requested OCR language(s): \(languages.map(\.rawValue).joined(separator: ", "))."
        case let .inputTooLarge(maximumBytes):
            "The file exceeds the local \(maximumBytes / 1_048_576) MB OCR safety limit."
        case .unreadableInput:
            "The selected file could not be read."
        case .unsupportedImage:
            "The selected file could not be decoded as an image."
        case let .sourcePixelLimitExceeded(maximumPixels, maximumEdge):
            "The source image must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
        case .invalidPDF:
            "The selected file is not a readable PDF."
        case .passwordProtectedPDF:
            "Password-protected PDFs must be unlocked before text recognition."
        case .emptyPDF:
            "The PDF does not contain any pages."
        case let .tooManyPages(maximumPages):
            "The PDF exceeds the local \(maximumPages)-page OCR safety limit."
        case let .unavailablePDFPage(pageNumber):
            "Page \(pageNumber) could not be opened."
        case let .pageRenderFailed(pageNumber):
            "Page \(pageNumber) is too large or could not be rendered safely."
        case let .outputTooLarge(maximumUTF8Bytes):
            "The recognized text exceeds the local \(maximumUTF8Bytes)-byte output safety limit."
        case .recognitionFailed:
            "Text recognition failed on this device."
        }
    }
}

/// On-device OCR for a single image or for PDF pages rendered and recognized in order.
///
/// Vision calls are synchronous, so public entry points move them off the caller's executor.
/// Cancellation actively cancels the current Vision request and is checked between every PDF
/// page, render, and text assembly step.
public enum NativeOCRProcessor {
    public static let hardMaximumInputBytes: UInt64 = 150 * 1_048_576
    public static let hardMaximumPageCount = 50
    public static let hardMaximumRenderedPixelCount = 12_000_000
    public static let hardMaximumRenderedEdge = 4_096
    public static let hardMaximumSourcePixelCount = 24_000_000
    public static let hardMaximumSourceEdge = 8_192
    public static let hardMaximumPDFRenderDPI = 300.0
    public static let hardMaximumOutputUTF8Bytes = 4_000_000
    public static let defaultLimits = NativeOCRLimits()
    public static let defaultLanguages = NativeOCRLanguage.allCases

    public static func recognizeFile(
        at url: URL,
        languages: [NativeOCRLanguage] = defaultLanguages,
        limits: NativeOCRLimits = defaultLimits
    ) async throws -> NativeOCRResult {
        let cancellation = NativeOCRCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            let data = try readFile(at: url, limits: limits)
            return try recognizeFileSynchronously(
                data: data,
                languages: languages,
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

    public static func recognizeFile(
        data: Data,
        languages: [NativeOCRLanguage] = defaultLanguages,
        limits: NativeOCRLimits = defaultLimits
    ) async throws -> NativeOCRResult {
        let cancellation = NativeOCRCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            try recognizeFileSynchronously(
                data: data,
                languages: languages,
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

    public static func recognizeImage(
        at url: URL,
        languages: [NativeOCRLanguage] = defaultLanguages,
        limits: NativeOCRLimits = defaultLimits
    ) async throws -> NativeOCRResult {
        let cancellation = NativeOCRCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            let data = try readFile(at: url, limits: limits)
            return try recognizeImageSynchronously(
                data: data,
                languages: languages,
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

    public static func recognizeImage(
        data: Data,
        languages: [NativeOCRLanguage] = defaultLanguages,
        limits: NativeOCRLimits = defaultLimits
    ) async throws -> NativeOCRResult {
        let cancellation = NativeOCRCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            try recognizeImageSynchronously(
                data: data,
                languages: languages,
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

    public static func recognizePDF(
        at url: URL,
        languages: [NativeOCRLanguage] = defaultLanguages,
        limits: NativeOCRLimits = defaultLimits
    ) async throws -> NativeOCRResult {
        let cancellation = NativeOCRCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            let data = try readFile(at: url, limits: limits)
            return try recognizePDFSynchronously(
                data: data,
                languages: languages,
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

    public static func recognizePDF(
        data: Data,
        languages: [NativeOCRLanguage] = defaultLanguages,
        limits: NativeOCRLimits = defaultLimits
    ) async throws -> NativeOCRResult {
        let cancellation = NativeOCRCancellationController()
        let worker = Task.detached(priority: .userInitiated) {
            try recognizePDFSynchronously(
                data: data,
                languages: languages,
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

    static func decodeImageForRecognition(
        data: Data,
        limits: NativeOCRLimits = defaultLimits
    ) throws -> CGImage {
        try validate(limits)
        try validateInputSize(data, limits: limits)
        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ) else {
            throw NativeOCRError.unsupportedImage
        }
        guard let dimensions = sourceDimensions(source),
              dimensionsAreSafe(
                width: dimensions.width,
                height: dimensions.height,
                maximumPixels: hardMaximumSourcePixelCount,
                maximumEdge: hardMaximumSourceEdge
              ) else {
            throw NativeOCRError.sourcePixelLimitExceeded(
                maximumPixels: hardMaximumSourcePixelCount,
                maximumEdge: hardMaximumSourceEdge
            )
        }
        guard
              let maximumPixelSize = boundedMaximumPixelSize(
                width: dimensions.width,
                height: dimensions.height,
                limits: limits
              ) else {
            throw NativeOCRError.unsupportedImage
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maximumPixelSize,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              dimensionsAreSafe(width: image.width, height: image.height, limits: limits) else {
            throw NativeOCRError.unsupportedImage
        }
        return image
    }

    private static func recognizeFileSynchronously(
        data: Data,
        languages: [NativeOCRLanguage],
        limits: NativeOCRLimits,
        cancellation: NativeOCRCancellationController
    ) throws -> NativeOCRResult {
        try validate(limits)
        try validateInputSize(data, limits: limits)
        try Task.checkCancellation()
        if data.starts(with: Data("%PDF-".utf8)) {
            return try recognizePDFSynchronously(
                data: data,
                languages: languages,
                limits: limits,
                cancellation: cancellation
            )
        }
        return try recognizeImageSynchronously(
            data: data,
            languages: languages,
            limits: limits,
            cancellation: cancellation
        )
    }

    private static func recognizeImageSynchronously(
        data: Data,
        languages: [NativeOCRLanguage],
        limits: NativeOCRLimits,
        cancellation: NativeOCRCancellationController
    ) throws -> NativeOCRResult {
        try validate(limits)
        try Task.checkCancellation()
        let image = try decodeImageForRecognition(data: data, limits: limits)
        try Task.checkCancellation()
        let text = try recognize(
            image: image,
            languages: languages,
            maximumUTF8Bytes: limits.maximumOutputUTF8Bytes,
            cancellation: cancellation
        )
        let page = NativeOCRPageResult(
            pageNumber: 1,
            renderedWidth: image.width,
            renderedHeight: image.height,
            text: text
        )
        return NativeOCRResult(sourceKind: .image, pages: [page], text: text)
    }

    private static func recognizePDFSynchronously(
        data: Data,
        languages: [NativeOCRLanguage],
        limits: NativeOCRLimits,
        cancellation: NativeOCRCancellationController
    ) throws -> NativeOCRResult {
        try validate(limits)
        try validateInputSize(data, limits: limits)
        try Task.checkCancellation()
        guard let document = PDFDocument(data: data) else { throw NativeOCRError.invalidPDF }
        try Task.checkCancellation()
        guard !document.isLocked else { throw NativeOCRError.passwordProtectedPDF }
        guard document.pageCount > 0 else { throw NativeOCRError.emptyPDF }
        guard document.pageCount <= limits.maximumPageCount else {
            throw NativeOCRError.tooManyPages(maximumPages: limits.maximumPageCount)
        }
        try Task.checkCancellation()

        var pages = [NativeOCRPageResult]()
        pages.reserveCapacity(document.pageCount)
        var combinedParts = [String]()
        combinedParts.reserveCapacity(document.pageCount)
        var usedOutputBytes = 0

        for index in 0..<document.pageCount {
            try Task.checkCancellation()
            guard let page = document.page(at: index) else {
                throw NativeOCRError.unavailablePDFPage(pageNumber: index + 1)
            }
            let image = try autoreleasepool {
                try render(page: page, pageNumber: index + 1, limits: limits)
            }
            try Task.checkCancellation()

            let pageSeparatorBytes = index == 0 ? 0 : 2
            guard usedOutputBytes <= limits.maximumOutputUTF8Bytes - pageSeparatorBytes else {
                throw NativeOCRError.outputTooLarge(maximumUTF8Bytes: limits.maximumOutputUTF8Bytes)
            }
            let remainingBytes = limits.maximumOutputUTF8Bytes - usedOutputBytes - pageSeparatorBytes
            let text: String
            do {
                text = try recognize(
                    image: image,
                    languages: languages,
                    maximumUTF8Bytes: remainingBytes,
                    cancellation: cancellation
                )
            } catch NativeOCRError.outputTooLarge {
                throw NativeOCRError.outputTooLarge(
                    maximumUTF8Bytes: limits.maximumOutputUTF8Bytes
                )
            }
            let pageBytes = text.utf8.count
            guard pageBytes <= remainingBytes else {
                throw NativeOCRError.outputTooLarge(maximumUTF8Bytes: limits.maximumOutputUTF8Bytes)
            }
            usedOutputBytes += pageSeparatorBytes + pageBytes
            combinedParts.append(text)
            pages.append(
                NativeOCRPageResult(
                    pageNumber: index + 1,
                    renderedWidth: image.width,
                    renderedHeight: image.height,
                    text: text
                )
            )
        }

        try Task.checkCancellation()
        return NativeOCRResult(
            sourceKind: .pdf,
            pages: pages,
            text: combinedParts.joined(separator: "\n\n")
        )
    }

    private static func recognize(
        image: CGImage,
        languages: [NativeOCRLanguage],
        maximumUTF8Bytes: Int,
        cancellation: NativeOCRCancellationController
    ) throws -> String {
        let selectedLanguages = unique(languages)
        guard !selectedLanguages.isEmpty else { throw NativeOCRError.noLanguagesSelected }
        try Task.checkCancellation()

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.automaticallyDetectsLanguage = selectedLanguages.count > 1
        let supported: [String]
        do {
            supported = try request.supportedRecognitionLanguages()
        } catch {
            throw NativeOCRError.recognitionFailed
        }
        let unsupported = selectedLanguages.filter { !supported.contains($0.visionIdentifier) }
        guard unsupported.isEmpty else { throw NativeOCRError.unsupportedLanguages(unsupported) }
        request.recognitionLanguages = selectedLanguages.map(\.visionIdentifier)

        let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
        cancellation.install(request)
        defer { cancellation.clear(request) }
        do {
            try handler.perform([request])
        } catch {
            if cancellation.isCancelled || Task.isCancelled {
                throw CancellationError()
            }
            throw NativeOCRError.recognitionFailed
        }
        try Task.checkCancellation()

        let ordered = (request.results ?? []).enumerated().sorted { left, right in
            let leftRow = Int((left.element.boundingBox.midY * 200).rounded(.down))
            let rightRow = Int((right.element.boundingBox.midY * 200).rounded(.down))
            if leftRow != rightRow { return leftRow > rightRow }
            if left.element.boundingBox.minX != right.element.boundingBox.minX {
                return left.element.boundingBox.minX < right.element.boundingBox.minX
            }
            return left.offset < right.offset
        }

        var lines = [String]()
        lines.reserveCapacity(ordered.count)
        var byteCount = 0
        for (_, observation) in ordered {
            try Task.checkCancellation()
            guard let candidate = observation.topCandidates(1).first else { continue }
            let line = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty else { continue }
            let separatorBytes = lines.isEmpty ? 0 : 1
            let lineBytes = line.utf8.count
            guard separatorBytes <= maximumUTF8Bytes - byteCount,
                  lineBytes <= maximumUTF8Bytes - byteCount - separatorBytes else {
                throw NativeOCRError.outputTooLarge(maximumUTF8Bytes: maximumUTF8Bytes)
            }
            byteCount += separatorBytes + lineBytes
            lines.append(line)
        }
        return lines.joined(separator: "\n")
    }

    private static func render(
        page: PDFPage,
        pageNumber: Int,
        limits: NativeOCRLimits
    ) throws -> CGImage {
        try Task.checkCancellation()
        guard let pdfPage = page.pageRef else {
            throw NativeOCRError.pageRenderFailed(pageNumber: pageNumber)
        }
        let box = pdfPage.getBoxRect(.cropBox)
        guard box.width.isFinite, box.height.isFinite, box.width > 0, box.height > 0 else {
            throw NativeOCRError.pageRenderFailed(pageNumber: pageNumber)
        }

        let rotation = ((pdfPage.rotationAngle % 360) + 360) % 360
        let widthPoints = rotation == 90 || rotation == 270 ? box.height : box.width
        let heightPoints = rotation == 90 || rotation == 270 ? box.width : box.height
        let requestedScale = limits.pdfRenderDPI / 72
        let edgeScale = Double(limits.maximumRenderedEdge) / Double(max(widthPoints, heightPoints))
        let pagePixels = Double(widthPoints) * Double(heightPoints)
        let pixelScale = sqrt(Double(limits.maximumRenderedPixelCount) / pagePixels)
        let scale = min(requestedScale, edgeScale, pixelScale)
        guard scale.isFinite, scale > 0 else {
            throw NativeOCRError.pageRenderFailed(pageNumber: pageNumber)
        }
        let width = max(1, Int((Double(widthPoints) * scale).rounded(.down)))
        let height = max(1, Int((Double(heightPoints) * scale).rounded(.down)))
        guard dimensionsAreSafe(width: width, height: height, limits: limits),
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw NativeOCRError.pageRenderFailed(pageNumber: pageNumber)
        }

        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let target = CGRect(x: 0, y: 0, width: width, height: height)
        context.concatenate(
            pdfPage.getDrawingTransform(.cropBox, rect: target, rotate: 0, preserveAspectRatio: true)
        )
        context.interpolationQuality = .high
        context.drawPDFPage(pdfPage)
        try Task.checkCancellation()
        guard let image = context.makeImage() else {
            throw NativeOCRError.pageRenderFailed(pageNumber: pageNumber)
        }
        return image
    }

    private static func validate(_ limits: NativeOCRLimits) throws {
        guard limits.maximumInputBytes > 0,
              limits.maximumInputBytes <= hardMaximumInputBytes,
              limits.maximumPageCount > 0,
              limits.maximumPageCount <= hardMaximumPageCount,
              limits.maximumRenderedPixelCount > 0,
              limits.maximumRenderedPixelCount <= hardMaximumRenderedPixelCount,
              limits.maximumRenderedEdge > 0,
              limits.maximumRenderedEdge <= hardMaximumRenderedEdge,
              limits.pdfRenderDPI.isFinite,
              limits.pdfRenderDPI > 0,
              limits.pdfRenderDPI <= hardMaximumPDFRenderDPI,
              limits.maximumOutputUTF8Bytes > 0,
              limits.maximumOutputUTF8Bytes <= hardMaximumOutputUTF8Bytes else {
            throw NativeOCRError.invalidLimits
        }
    }

    private static func validateInputSize(_ data: Data, limits: NativeOCRLimits) throws {
        guard UInt64(data.count) <= limits.maximumInputBytes else {
            throw NativeOCRError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        }
    }

    private static func readFile(at url: URL, limits: NativeOCRLimits) throws -> Data {
        try validate(limits)
        do {
            return try BoundedFileReader.read(from: url, maximumBytes: limits.maximumInputBytes)
        } catch BoundedFileError.inputTooLarge {
            throw NativeOCRError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeOCRError.unreadableInput
        }
    }

    private static func sourceDimensions(_ source: CGImageSource) -> (width: Int, height: Int)? {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let height = properties[kCGImagePropertyPixelHeight] as? NSNumber,
              width.intValue > 0,
              height.intValue > 0 else {
            return nil
        }
        return (width.intValue, height.intValue)
    }

    private static func boundedMaximumPixelSize(
        width: Int,
        height: Int,
        limits: NativeOCRLimits
    ) -> Int? {
        guard width > 0, height > 0 else { return nil }
        let maximumSourceEdge = max(width, height)
        let sourcePixels = Double(width) * Double(height)
        guard sourcePixels.isFinite, sourcePixels > 0 else { return nil }
        let edgeScale = Double(limits.maximumRenderedEdge) / Double(maximumSourceEdge)
        let pixelScale = sqrt(Double(limits.maximumRenderedPixelCount) / sourcePixels)
        let scale = min(1, edgeScale, pixelScale)
        guard scale.isFinite, scale > 0 else { return nil }
        return max(1, Int((Double(maximumSourceEdge) * scale).rounded(.down)))
    }

    private static func dimensionsAreSafe(
        width: Int,
        height: Int,
        limits: NativeOCRLimits
    ) -> Bool {
        dimensionsAreSafe(
            width: width,
            height: height,
            maximumPixels: limits.maximumRenderedPixelCount,
            maximumEdge: limits.maximumRenderedEdge
        )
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

    private static func unique(_ languages: [NativeOCRLanguage]) -> [NativeOCRLanguage] {
        var seen = Set<NativeOCRLanguage>()
        return languages.filter { seen.insert($0).inserted }
    }
}

private final class NativeOCRCancellationController: @unchecked Sendable {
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

import Darwin
import CoreGraphics
import CoreText
import Foundation
import ImageIO
@preconcurrency import PDFKit
import UniformTypeIdentifiers

public enum NativePDFLimits {
    // These values mirror the canonical PDF catalog and the web PDF worker.
    public static let maximumInputBytes: UInt64 = 150 * 1_048_576
    public static let maximumMergeFiles = 20
    public static let maximumMergeTotalBytes: UInt64 = 500 * 1_048_576
    public static let maximumComparisonFiles = 2
    public static let maximumComparisonTotalBytes: UInt64 = 150 * 1_048_576
    public static let maximumOutputBytes: UInt64 = 512 * 1_048_576
    /// PDFKit has no size-bounded writer. Before invoking it, native processing therefore
    /// applies a deliberately stricter estimate than the final 512 MB artifact cap: twice
    /// the staged source bytes plus 16 KiB per output page and already committed outputs
    /// must fit within 384 MB. The real artifact is still measured and capped after writing.
    public static let maximumPDFSerializationEstimateBytes: UInt64 = 384 * 1_048_576
    public static let estimatedPDFPageOverheadBytes: UInt64 = 16 * 1_024
    public static let estimatedPDFSourceExpansionMultiplier: UInt64 = 2
    public static let maximumPageCount = 10_000
    public static let maximumSplitOutputs = 1_000
    public static let maximumRangeLength = 256
    public static let maximumRasterEdge = 4_096
    public static let maximumRasterPixels = 16_000_000
    public static let allowedRasterDPI: Set<Int> = [96, 150, 300]
    public static let maximumTextCharacters = 8_000_000
    public static let maximumWatermarkCharacters = 500
    /// A visible signature is deliberately limited to a short typed name or initials.
    /// This is a static appearance only; it is not a certificate-backed PDF signature.
    public static let maximumSignatureCharacters = 160
    public static let maximumMetadataValueCharacters = 2_048
    public static let maximumMetadataKeywords = 100
}

public enum NativePDFProcessingError: Error, LocalizedError, Equatable, Sendable {
    case invalidInputCount(minimum: Int, maximum: Int)
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case invalidPDF
    case encryptedPDF
    case emptyPDF
    case pageLimitExceeded(maximumPages: Int)
    case invalidPageRange
    case pageRangeOutOfBounds(pageCount: Int)
    case tooManyOutputs(maximum: Int)
    case invalidPagePlan
    case unsupportedDPI(allowed: [Int])
    case invalidPageDimensions
    case rasterAllocationFailed
    case imageEncodingFailed
    case textLimitExceeded(maximumCharacters: Int)
    case invalidWatermark
    case invalidSignature
    case invalidPageNumberOptions
    case invalidMetadata
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case let .invalidInputCount(minimum, maximum):
            "Choose between \(minimum) and \(maximum) PDF files."
        case let .inputTooLarge(maximumBytes):
            "A PDF exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .totalInputTooLarge(maximumBytes):
            "The selected PDFs exceed the combined \(maximumBytes / 1_048_576) MB safety limit."
        case .invalidPDF:
            "The selected file is not a readable PDF."
        case .encryptedPDF:
            "Password-protected PDFs are not supported by this operation."
        case .emptyPDF:
            "The PDF contains no pages."
        case let .pageLimitExceeded(maximumPages):
            "The PDF exceeds the local \(maximumPages)-page safety limit."
        case .invalidPageRange:
            "Use page numbers and forward ranges such as 1-3, 5."
        case let .pageRangeOutOfBounds(pageCount):
            "Choose pages between 1 and \(pageCount)."
        case let .tooManyOutputs(maximum):
            "This operation would create more than \(maximum) files."
        case .invalidPagePlan:
            "The page order contains an invalid page or rotation."
        case let .unsupportedDPI(allowed):
            "Choose one of these resolutions: \(allowed.sorted().map(String.init).joined(separator: ", ")) dpi."
        case .invalidPageDimensions:
            "A PDF page has invalid or unsupported dimensions."
        case .rasterAllocationFailed:
            "A page image could not be allocated within the device memory limit."
        case .imageEncodingFailed:
            "A page image could not be encoded."
        case let .textLimitExceeded(maximumCharacters):
            "The searchable text exceeds the local \(maximumCharacters)-character safety limit."
        case .invalidWatermark:
            "Enter a watermark of at most \(NativePDFLimits.maximumWatermarkCharacters) characters and an opacity from 0 to 100."
        case .invalidSignature:
            "Enter a visible name or initials of at most \(NativePDFLimits.maximumSignatureCharacters) characters, choose an existing page, and use a size from 1 to 40%."
        case .invalidPageNumberOptions:
            "The page-number settings are invalid."
        case .invalidMetadata:
            "The metadata fields exceed the local safety limits."
        case let .outputTooLarge(maximumBytes):
            "The result exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .outputFailed:
            "The local result could not be created."
        }
    }
}

public struct NativePDFArtifact: Sendable, Hashable {
    public let url: URL
    public let filename: String
    public let contentType: String
    public let byteCount: UInt64
    public let pageCount: Int?

    public init(url: URL, filename: String, contentType: String, byteCount: UInt64, pageCount: Int? = nil) {
        self.url = url
        self.filename = filename
        self.contentType = contentType
        self.byteCount = byteCount
        self.pageCount = pageCount
    }
}

public struct NativePDFPageRange: Sendable, Hashable {
    public let firstPage: Int
    public let lastPage: Int

    public init(firstPage: Int, lastPage: Int) {
        self.firstPage = firstPage
        self.lastPage = lastPage
    }

    public var pageNumbers: ClosedRange<Int> { firstPage...lastPage }
}

public enum NativePDFSplitMode: Sendable, Hashable {
    case eachPage
    case ranges(String)
}

public enum NativePDFImageFormat: String, Sendable, CaseIterable {
    case jpg
    case png

    public var contentType: String {
        switch self {
        case .jpg: "image/jpeg"
        case .png: "image/png"
        }
    }
}

public struct NativePDFRenderedPage: Sendable, Hashable {
    public let pageNumber: Int
    public let artifact: NativePDFArtifact
    public let width: Int
    public let height: Int
    public let requestedDPI: Int
    public let effectiveDPI: Double
    public let resolutionWasLimited: Bool
}

public struct NativePDFPageEdit: Sendable, Hashable {
    /// The one-based source page number.
    public let sourcePageNumber: Int
    /// A relative clockwise rotation. Must be a multiple of 90 degrees.
    public let clockwiseRotationDegrees: Int

    public init(sourcePageNumber: Int, clockwiseRotationDegrees: Int = 0) {
        self.sourcePageNumber = sourcePageNumber
        self.clockwiseRotationDegrees = clockwiseRotationDegrees
    }
}

public enum NativePDFWatermarkPosition: String, Sendable, CaseIterable {
    case diagonal
    case bottomRight = "bottom-right"
}

public struct NativePDFWatermarkOptions: Sendable, Hashable {
    public let text: String
    public let position: NativePDFWatermarkPosition
    public let opacityPercent: Int

    public init(text: String, position: NativePDFWatermarkPosition, opacityPercent: Int) {
        self.text = text
        self.position = position
        self.opacityPercent = opacityPercent
    }
}

/// The three intentionally simple placements exposed by the native signing screen.
/// Coordinates are resolved inside the output page's visible crop box after its source
/// rotation and media-box offset have been normalised.
public enum NativePDFSignaturePosition: String, Sendable, CaseIterable {
    case bottomRight = "br"
    case bottomLeft = "bl"
    case bottomCenter = "bc"
}

/// Options for a static, visible typed name mark. This is *not* a PDF digital
/// signature: it contains no certificate, cryptographic integrity proof, identity
/// verification, timestamp, or legal-validity assertion.
public struct NativePDFSignatureOptions: Sendable, Hashable {
    public let text: String
    /// One-based source page number.
    public let pageNumber: Int
    public let position: NativePDFSignaturePosition
    /// Percentage of the visible page width, bounded to 1...40.
    public let sizePercent: Int

    public init(
        text: String,
        pageNumber: Int,
        position: NativePDFSignaturePosition,
        sizePercent: Int
    ) {
        self.text = text
        self.pageNumber = pageNumber
        self.position = position
        self.sizePercent = sizePercent
    }
}

public enum NativePDFPageNumberPosition: String, Sendable, CaseIterable {
    case bottomCenter = "bottom-center"
    case bottomRight = "bottom-right"
}

public enum NativePDFPageNumberStyle: String, Sendable, CaseIterable {
    case plain
    case pageOfTotal = "page-of-total"
}

public enum NativePDFTextLanguage: String, Sendable, CaseIterable {
    case de
    case en
}

public struct NativePDFPageNumberOptions: Sendable, Hashable {
    public let position: NativePDFPageNumberPosition
    public let startNumber: Int
    public let style: NativePDFPageNumberStyle
    public let language: NativePDFTextLanguage

    public init(
        position: NativePDFPageNumberPosition,
        startNumber: Int,
        style: NativePDFPageNumberStyle,
        language: NativePDFTextLanguage
    ) {
        self.position = position
        self.startNumber = startNumber
        self.style = style
        self.language = language
    }
}

public struct NativePDFMetadataFields: Sendable, Hashable {
    public let title: String
    public let author: String
    public let subject: String
    public let keywords: [String]

    public init(title: String = "", author: String = "", subject: String = "", keywords: [String] = []) {
        self.title = title
        self.author = author
        self.subject = subject
        self.keywords = keywords
    }
}

public enum NativePDFMetadataUpdate: Sendable, Hashable {
    case replace(NativePDFMetadataFields)
    case removeDocumentInformation
}

public struct NativePDFTextPage: Sendable, Hashable {
    public let pageNumber: Int
    public let text: String
}

public struct NativePDFTextExtraction: Sendable, Hashable {
    public let pages: [NativePDFTextPage]
    public let formattedText: String
    public let hasSearchableText: Bool
    public let textArtifact: NativePDFArtifact
}

enum NativePDFSerializationSafety {
    static func proportionalSourceBytes(
        totalInputBytes: UInt64,
        sourcePageCount: Int,
        outputPageCount: Int
    ) -> UInt64 {
        guard totalInputBytes > 0, sourcePageCount > 0, outputPageCount > 0 else { return 0 }
        let sourcePages = UInt64(sourcePageCount)
        let outputPages = UInt64(outputPageCount)
        let quotient = totalInputBytes / sourcePages
        let remainder = totalInputBytes % sourcePages
        let base = quotient.multipliedReportingOverflow(by: outputPages)
        let remainderProduct = remainder.multipliedReportingOverflow(by: outputPages)
        guard !base.overflow, !remainderProduct.overflow else { return UInt64.max }
        let roundedRemainder: UInt64
        if remainderProduct.partialValue == 0 {
            roundedRemainder = 0
        } else {
            let addition = remainderProduct.partialValue.addingReportingOverflow(sourcePages - 1)
            guard !addition.overflow else { return UInt64.max }
            roundedRemainder = addition.partialValue / sourcePages
        }
        let total = base.partialValue.addingReportingOverflow(roundedRemainder)
        return total.overflow ? UInt64.max : total.partialValue
    }

    static func validate(
        estimatedSourceBytes: UInt64,
        pageCount: Int,
        committedOutputBytes: UInt64,
        maximumEstimateBytes: UInt64 = NativePDFLimits.maximumPDFSerializationEstimateBytes
    ) throws {
        guard pageCount >= 0 else { throw NativePDFProcessingError.outputFailed }
        let expandedSource = estimatedSourceBytes.multipliedReportingOverflow(
            by: NativePDFLimits.estimatedPDFSourceExpansionMultiplier
        )
        let pageOverhead = UInt64(pageCount).multipliedReportingOverflow(
            by: NativePDFLimits.estimatedPDFPageOverheadBytes
        )
        guard !expandedSource.overflow, !pageOverhead.overflow else {
            throw NativePDFProcessingError.outputTooLarge(maximumBytes: maximumEstimateBytes)
        }
        let sourceAndPages = expandedSource.partialValue.addingReportingOverflow(pageOverhead.partialValue)
        guard !sourceAndPages.overflow else {
            throw NativePDFProcessingError.outputTooLarge(maximumBytes: maximumEstimateBytes)
        }
        let total = committedOutputBytes.addingReportingOverflow(sourceAndPages.partialValue)
        guard !total.overflow, total.partialValue <= maximumEstimateBytes else {
            throw NativePDFProcessingError.outputTooLarge(maximumBytes: maximumEstimateBytes)
        }
    }
}

public enum NativePDFProcessor {
    public static func merge(_ inputURLs: [URL]) async throws -> NativePDFArtifact {
        try await runDetached {
            try mergeSynchronously(inputURLs)
        }
    }

    public static func split(
        _ inputURL: URL,
        mode: NativePDFSplitMode
    ) async throws -> [NativePDFArtifact] {
        try await runDetached {
            try splitSynchronously(inputURL, mode: mode)
        }
    }

    public static func extractPages(
        _ inputURL: URL,
        ranges: String
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            try extractPagesSynchronously(inputURL, ranges: ranges)
        }
    }

    public static func renderPages(
        _ inputURL: URL,
        format: NativePDFImageFormat,
        dpi: Int
    ) async throws -> [NativePDFRenderedPage] {
        try await runDetached {
            try renderPagesSynchronously(inputURL, format: format, dpi: dpi)
        }
    }

    public static func extractSearchableText(
        _ inputURL: URL,
        language: NativePDFTextLanguage
    ) async throws -> NativePDFTextExtraction {
        try await runDetached {
            try extractSearchableTextSynchronously(inputURL, language: language)
        }
    }

    public static func editPages(
        _ inputURL: URL,
        plan: [NativePDFPageEdit]
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            try editPagesSynchronously(inputURL, plan: plan)
        }
    }

    /// Re-emits each page with a static vector-text watermark. Printable annotations and
    /// form widgets are flattened; non-printing interactive annotations are not retained.
    public static func addWatermark(
        _ inputURL: URL,
        options: NativePDFWatermarkOptions
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            try addWatermarkSynchronously(inputURL, options: options)
        }
    }

    /// Re-emits a PDF with one static, visible typed name/initials mark on the chosen
    /// page. The output is static page content, not a certificate-backed or cryptographic
    /// PDF signature. Printable annotations and form widgets are flattened; non-printing
    /// interactive annotations are omitted by the Core Graphics re-emission path.
    public static func addVisibleSignature(
        _ inputURL: URL,
        options: NativePDFSignatureOptions
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            try addVisibleSignatureSynchronously(inputURL, options: options)
        }
    }

    /// Re-emits a PDF with one prepared PNG signature on the chosen page. `placement`
    /// uses the preview's top-left, crop-box-relative coordinate system and is checked
    /// exactly before drawing. Optional date and location overlays use the same page and
    /// coordinate system but retain independent rectangles. These are still static
    /// visible appearances, not a cryptographic PDF signature.
    public static func addGraphicSignature(
        _ inputURL: URL,
        options: NativePDFGraphicSignatureOptions
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            try addGraphicSignatureSynchronously(inputURL, options: options)
        }
    }

    /// Renders one bounded upright crop-box preview after an explicit user action. The
    /// source is staged first, so security-scoped URLs are not retained by the preview.
    public static func signaturePreview(
        _ inputURL: URL,
        pageNumber: Int
    ) async throws -> NativePDFSignaturePreview {
        try await runDetached {
            try signaturePreviewSynchronously(inputURL, pageNumber: pageNumber)
        }
    }

    /// Deterministic cancellation/cleanup seam for the test target. Production
    /// callers always use `addVisibleSignature`, a private result root and no hook.
    static func addVisibleSignatureForTesting(
        _ inputURL: URL,
        options: NativePDFSignatureOptions,
        outputRoot: URL,
        afterRenderingPage: @escaping (Int) throws -> Void
    ) throws -> NativePDFArtifact {
        try addVisibleSignatureSynchronously(
            inputURL,
            options: options,
            outputRoot: outputRoot,
            afterRenderingPage: afterRenderingPage
        )
    }

    /// Deterministic cleanup seam for graphic/date/location export tests. Production
    /// callers always use a private temporary result root and no page hook.
    static func addGraphicSignatureForTesting(
        _ inputURL: URL,
        options: NativePDFGraphicSignatureOptions,
        outputRoot: URL,
        afterRenderingPage: @escaping (Int) throws -> Void
    ) throws -> NativePDFArtifact {
        try addGraphicSignatureSynchronously(
            inputURL,
            options: options,
            outputRoot: outputRoot,
            afterRenderingPage: afterRenderingPage
        )
    }

    /// Re-emits each page with static vector page numbers. Printable annotations and form
    /// widgets are flattened; non-printing interactive annotations are not retained.
    public static func addPageNumbers(
        _ inputURL: URL,
        options: NativePDFPageNumberOptions
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            try addPageNumbersSynchronously(inputURL, options: options)
        }
    }

    public static func readMetadata(
        _ inputURL: URL
    ) async throws -> NativePDFMetadataFields {
        try await runDetached {
            try readMetadataSynchronously(inputURL)
        }
    }

    public static func editMetadata(
        _ inputURL: URL,
        update: NativePDFMetadataUpdate
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            try editMetadataSynchronously(inputURL, update: update)
        }
    }

    /// Removes the complete temporary result session that contains this URL.
    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    public static func parsePageRanges(
        _ value: String,
        pageCount: Int
    ) throws -> [NativePDFPageRange] {
        guard pageCount > 0, pageCount <= NativePDFLimits.maximumPageCount else {
            if pageCount < 1 { throw NativePDFProcessingError.emptyPDF }
            throw NativePDFProcessingError.pageLimitExceeded(maximumPages: NativePDFLimits.maximumPageCount)
        }
        guard value.count <= NativePDFLimits.maximumRangeLength else {
            throw NativePDFProcessingError.invalidPageRange
        }
        let input = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { throw NativePDFProcessingError.invalidPageRange }

        return try input.split(separator: ",", omittingEmptySubsequences: false).map { rawPart in
            let token = rawPart.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !token.isEmpty else { throw NativePDFProcessingError.invalidPageRange }
            let components = token.split(separator: "-", omittingEmptySubsequences: false)
            guard components.count == 1 || components.count == 2 else {
                throw NativePDFProcessingError.invalidPageRange
            }
            let numbers = try components.map { rawNumber -> Int in
                let numberText = rawNumber.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !numberText.isEmpty,
                      numberText.unicodeScalars.allSatisfy(CharacterSet.decimalDigits.contains),
                      let number = Int(numberText), number >= 1 else {
                    throw NativePDFProcessingError.invalidPageRange
                }
                return number
            }
            let first = numbers[0]
            let last = numbers.count == 2 ? numbers[1] : first
            guard last >= first else { throw NativePDFProcessingError.invalidPageRange }
            guard last <= pageCount else {
                throw NativePDFProcessingError.pageRangeOutOfBounds(pageCount: pageCount)
            }
            return NativePDFPageRange(firstPage: first, lastPage: last)
        }
    }

    private static func runDetached<T: Sendable>(
        _ operation: @escaping @Sendable () throws -> T
    ) async throws -> T {
        let worker = Task.detached(priority: .userInitiated) {
            try operation()
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    private static func mergeSynchronously(_ inputURLs: [URL]) throws -> NativePDFArtifact {
        guard inputURLs.count >= 2, inputURLs.count <= NativePDFLimits.maximumMergeFiles else {
            throw NativePDFProcessingError.invalidInputCount(minimum: 2, maximum: NativePDFLimits.maximumMergeFiles)
        }
        let staged = try NativePDFInputSession(
            inputURLs: inputURLs,
            maximumPerFileBytes: NativePDFLimits.maximumInputBytes,
            maximumTotalBytes: NativePDFLimits.maximumMergeTotalBytes
        )
        defer { staged.remove() }
        let documents = try staged.urls.map(openDocument)
        let totalPages = try documents.reduce(0) { total, document in
            guard document.pageCount <= NativePDFLimits.maximumPageCount - total else {
                throw NativePDFProcessingError.pageLimitExceeded(maximumPages: NativePDFLimits.maximumPageCount)
            }
            return total + document.pageCount
        }
        guard totalPages > 0 else { throw NativePDFProcessingError.emptyPDF }

        let output = PDFDocument()
        for document in documents {
            for pageIndex in 0..<document.pageCount {
                try Task.checkCancellation()
                guard let page = document.page(at: pageIndex), let copied = page.copy() as? PDFPage else {
                    throw NativePDFProcessingError.invalidPDF
                }
                output.insert(copied, at: output.pageCount)
            }
        }
        let session = try NativePDFOutputSession()
        do {
            return try session.writePDF(
                output,
                filename: "merged.pdf",
                estimatedSourceBytes: staged.totalBytes
            )
        } catch {
            session.remove()
            throw error
        }
    }

    private static func splitSynchronously(
        _ inputURL: URL,
        mode: NativePDFSplitMode
    ) throws -> [NativePDFArtifact] {
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        let groups: [NativePDFPageRange]
        switch mode {
        case .eachPage:
            guard source.pageCount <= NativePDFLimits.maximumSplitOutputs else {
                throw NativePDFProcessingError.tooManyOutputs(maximum: NativePDFLimits.maximumSplitOutputs)
            }
            groups = (1...source.pageCount).map { NativePDFPageRange(firstPage: $0, lastPage: $0) }
        case let .ranges(value):
            groups = try parsePageRanges(value, pageCount: source.pageCount)
            guard groups.count <= NativePDFLimits.maximumSplitOutputs else {
                throw NativePDFProcessingError.tooManyOutputs(maximum: NativePDFLimits.maximumSplitOutputs)
            }
        }

        let session = try NativePDFOutputSession()
        do {
            let stem = safeSourceStem(inputURL)
            let digits = max(2, String(source.pageCount).count)
            var results: [NativePDFArtifact] = []
            results.reserveCapacity(groups.count)
            for (groupIndex, group) in groups.enumerated() {
                try Task.checkCancellation()
                let output = try document(from: source, pageNumbers: Array(group.pageNumbers))
                let filename: String
                switch mode {
                case .eachPage:
                    filename = "\(stem)-page-\(String(format: "%0*d", digits, group.firstPage)).pdf"
                case .ranges:
                    let span = group.firstPage == group.lastPage
                        ? "\(group.firstPage)"
                        : "\(group.firstPage)-\(group.lastPage)"
                    filename = "\(stem)-part-\(groupIndex + 1)-pages-\(span).pdf"
                }
                let estimatedSourceBytes = NativePDFSerializationSafety.proportionalSourceBytes(
                    totalInputBytes: staged.totalBytes,
                    sourcePageCount: source.pageCount,
                    outputPageCount: output.pageCount
                )
                results.append(try session.writePDF(
                    output,
                    filename: filename,
                    estimatedSourceBytes: estimatedSourceBytes
                ))
            }
            return results
        } catch {
            session.remove()
            throw error
        }
    }

    private static func extractPagesSynchronously(
        _ inputURL: URL,
        ranges: String
    ) throws -> NativePDFArtifact {
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        let parsed = try parsePageRanges(ranges, pageCount: source.pageCount)
        var selected = Set<Int>()
        for range in parsed {
            selected.formUnion(range.pageNumbers)
        }
        let pageNumbers = selected.sorted()
        guard !pageNumbers.isEmpty else { throw NativePDFProcessingError.invalidPageRange }
        let output = try document(from: source, pageNumbers: pageNumbers)
        let session = try NativePDFOutputSession()
        do {
            let estimatedSourceBytes = NativePDFSerializationSafety.proportionalSourceBytes(
                totalInputBytes: staged.totalBytes,
                sourcePageCount: source.pageCount,
                outputPageCount: output.pageCount
            )
            return try session.writePDF(
                output,
                filename: "\(safeSourceStem(inputURL))-extracted-pages.pdf",
                estimatedSourceBytes: estimatedSourceBytes
            )
        } catch {
            session.remove()
            throw error
        }
    }

    private static func renderPagesSynchronously(
        _ inputURL: URL,
        format: NativePDFImageFormat,
        dpi: Int
    ) throws -> [NativePDFRenderedPage] {
        guard NativePDFLimits.allowedRasterDPI.contains(dpi) else {
            throw NativePDFProcessingError.unsupportedDPI(allowed: NativePDFLimits.allowedRasterDPI.sorted())
        }
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        guard source.pageCount <= NativePDFLimits.maximumSplitOutputs else {
            throw NativePDFProcessingError.tooManyOutputs(maximum: NativePDFLimits.maximumSplitOutputs)
        }
        let session = try NativePDFOutputSession()
        do {
            let stem = safeSourceStem(inputURL)
            let digits = max(2, String(source.pageCount).count)
            var results: [NativePDFRenderedPage] = []
            results.reserveCapacity(source.pageCount)
            for pageIndex in 0..<source.pageCount {
                try Task.checkCancellation()
                guard let page = source.page(at: pageIndex) else { throw NativePDFProcessingError.invalidPDF }
                let bounds = page.bounds(for: .cropBox)
                let rotation = normalizedRotation(page.rotation)
                let widthPoints = rotation == 90 || rotation == 270 ? bounds.height : bounds.width
                let heightPoints = rotation == 90 || rotation == 270 ? bounds.width : bounds.height
                let plan = try rasterPlan(widthPoints: widthPoints, heightPoints: heightPoints, dpi: dpi)
                guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                      let context = CGContext(
                        data: nil,
                        width: plan.width,
                        height: plan.height,
                        bitsPerComponent: 8,
                        bytesPerRow: 0,
                        space: colorSpace,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
                      ) else {
                    throw NativePDFProcessingError.rasterAllocationFailed
                }
                context.setFillColor(CGColor(gray: 1, alpha: 1))
                context.fill(CGRect(x: 0, y: 0, width: plan.width, height: plan.height))
                context.saveGState()
                context.scaleBy(x: plan.scale, y: plan.scale)
                page.draw(with: .cropBox, to: context)
                context.restoreGState()
                guard let image = context.makeImage() else {
                    throw NativePDFProcessingError.rasterAllocationFailed
                }
                let filename = "\(stem)-page-\(String(format: "%0*d", digits, pageIndex + 1)).\(format.rawValue)"
                let artifact = try session.writeImage(image, format: format, filename: filename)
                results.append(NativePDFRenderedPage(
                    pageNumber: pageIndex + 1,
                    artifact: artifact,
                    width: plan.width,
                    height: plan.height,
                    requestedDPI: dpi,
                    effectiveDPI: plan.scale * 72,
                    resolutionWasLimited: plan.wasLimited
                ))
            }
            return results
        } catch {
            session.remove()
            throw error
        }
    }

    private static func extractSearchableTextSynchronously(
        _ inputURL: URL,
        language: NativePDFTextLanguage
    ) throws -> NativePDFTextExtraction {
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let document = try openDocument(staged.urls[0])
        let pages = try extractTextPages(from: document)
        let pageLabel = language == .de ? "Seite" : "Page"
        let formatted = pages.map { page in
            "--- \(pageLabel) \(page.pageNumber) ---\n\(page.text.trimmingCharacters(in: .whitespacesAndNewlines))"
        }.joined(separator: "\n\n")
        guard let data = formatted.data(using: .utf8) else {
            throw NativePDFProcessingError.outputFailed
        }
        let session = try NativePDFOutputSession()
        do {
            let artifact = try session.writeData(
                data,
                filename: "\(safeSourceStem(inputURL))-text.txt",
                contentType: "text/plain"
            )
            return NativePDFTextExtraction(
                pages: pages,
                formattedText: formatted,
                hasSearchableText: pages.contains { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty },
                textArtifact: artifact
            )
        } catch {
            session.remove()
            throw error
        }
    }

    private static func editPagesSynchronously(
        _ inputURL: URL,
        plan: [NativePDFPageEdit]
    ) throws -> NativePDFArtifact {
        guard !plan.isEmpty, plan.count <= NativePDFLimits.maximumPageCount else {
            throw NativePDFProcessingError.invalidPagePlan
        }
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        let output = PDFDocument()
        for edit in plan {
            try Task.checkCancellation()
            guard edit.sourcePageNumber >= 1, edit.sourcePageNumber <= source.pageCount,
                  edit.clockwiseRotationDegrees.isMultiple(of: 90),
                  let page = source.page(at: edit.sourcePageNumber - 1),
                  let copied = page.copy() as? PDFPage else {
                throw NativePDFProcessingError.invalidPagePlan
            }
            copied.rotation = normalizedRotation(copied.rotation + edit.clockwiseRotationDegrees)
            output.insert(copied, at: output.pageCount)
        }
        let session = try NativePDFOutputSession()
        do {
            let estimatedSourceBytes = NativePDFSerializationSafety.proportionalSourceBytes(
                totalInputBytes: staged.totalBytes,
                sourcePageCount: source.pageCount,
                outputPageCount: output.pageCount
            )
            return try session.writePDF(
                output,
                filename: "\(safeSourceStem(inputURL))-pages.pdf",
                estimatedSourceBytes: estimatedSourceBytes
            )
        } catch {
            session.remove()
            throw error
        }
    }

    private static func addWatermarkSynchronously(
        _ inputURL: URL,
        options: NativePDFWatermarkOptions
    ) throws -> NativePDFArtifact {
        let text = options.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty,
              text.count <= NativePDFLimits.maximumWatermarkCharacters,
              (0...100).contains(options.opacityPercent) else {
            throw NativePDFProcessingError.invalidWatermark
        }
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        let session = try NativePDFOutputSession()
        do {
            return try session.writeOverlayPDF(
                source,
                filename: "\(safeSourceStem(inputURL))-watermark.pdf",
                estimatedSourceBytes: staged.totalBytes
            ) { context, visibleBounds, _ in
                let layout = try watermarkLayout(
                    visibleBounds: visibleBounds,
                    text: text,
                    position: options.position
                )
                drawText(
                    text,
                    in: context,
                    at: layout.position,
                    fontSize: layout.fontSize,
                    rotationDegrees: layout.rotationDegrees,
                    alpha: CGFloat(options.opacityPercent) / 100,
                    bold: true
                )
            }
        } catch {
            session.remove()
            throw error
        }
    }

    private static func addVisibleSignatureSynchronously(
        _ inputURL: URL,
        options: NativePDFSignatureOptions,
        outputRoot: URL? = nil,
        afterRenderingPage: ((Int) throws -> Void)? = nil
    ) throws -> NativePDFArtifact {
        let text = options.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard validVisibleSignatureText(text),
              text.unicodeScalars.count <= NativePDFLimits.maximumSignatureCharacters,
              (1...40).contains(options.sizePercent) else {
            throw NativePDFProcessingError.invalidSignature
        }
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        guard options.pageNumber >= 1, options.pageNumber <= source.pageCount else {
            throw NativePDFProcessingError.invalidSignature
        }
        let session = try NativePDFOutputSession(root: outputRoot)
        do {
            return try session.writeOverlayPDF(
                source,
                filename: "\(safeSourceStem(inputURL))-visible-name-mark.pdf",
                estimatedSourceBytes: staged.totalBytes,
                afterRenderingPage: afterRenderingPage
            ) { context, visibleBounds, pageIndex in
                guard pageIndex + 1 == options.pageNumber else { return }
                let layout = try signatureLayout(
                    visibleBounds: visibleBounds,
                    text: text,
                    position: options.position,
                    sizePercent: options.sizePercent
                )
                drawText(
                    text,
                    in: context,
                    at: layout.position,
                    fontSize: layout.fontSize,
                    rotationDegrees: 0,
                    alpha: 1,
                    bold: false
                )
            }
        } catch {
            session.remove()
            throw error
        }
    }

    private static func addGraphicSignatureSynchronously(
        _ inputURL: URL,
        options: NativePDFGraphicSignatureOptions,
        outputRoot: URL? = nil,
        afterRenderingPage: ((Int) throws -> Void)? = nil
    ) throws -> NativePDFArtifact {
        let image = try NativePDFSignatureGraphicService.validatePrepared(options.graphic)
        let aspectRatio = options.graphic.aspectRatio
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        guard options.pageNumber >= 1, options.pageNumber <= source.pageCount else {
            throw NativePDFProcessingError.invalidSignature
        }
        let session = try NativePDFOutputSession(root: outputRoot)
        do {
            return try session.writeOverlayPDF(
                source,
                filename: "\(safeSourceStem(inputURL))-visible-signature.pdf",
                estimatedSourceBytes: staged.totalBytes,
                afterRenderingPage: afterRenderingPage
            ) { context, cropBox, pageIndex in
                guard pageIndex + 1 == options.pageNumber else { return }
                let destination = try graphicSignatureDestination(
                    placement: options.placement,
                    in: cropBox,
                    aspectRatio: aspectRatio
                )
                context.interpolationQuality = .high
                context.draw(image, in: destination)
                let uprightPageAspect = Double(cropBox.width / cropBox.height)
                let textOverlays = try NativePDFSignatureTextService.validatedOverlays(
                    options.textOverlays,
                    uprightPageAspect: uprightPageAspect
                )
                for value in textOverlays {
                    try drawSignatureTextOverlay(
                        value,
                        in: context,
                        cropBox: cropBox
                    )
                }
            }
        } catch {
            session.remove()
            throw error
        }
    }

    private static func signaturePreviewSynchronously(
        _ inputURL: URL,
        pageNumber: Int
    ) throws -> NativePDFSignaturePreview {
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let document = try openDocument(staged.urls[0])
        guard pageNumber >= 1, pageNumber <= document.pageCount,
              let page = document.page(at: pageNumber - 1),
              let reference = page.pageRef else {
            throw NativePDFProcessingError.invalidSignature
        }
        let crop = reference.getBoxRect(.cropBox).standardized
        guard crop.minX.isFinite, crop.minY.isFinite,
              crop.width.isFinite, crop.height.isFinite,
              crop.width > 0, crop.height > 0 else {
            throw NativePDFProcessingError.invalidPageDimensions
        }
        let rotation = normalizedRotation(page.rotation)
        let uprightWidth = rotation == 90 || rotation == 270 ? crop.height : crop.width
        let uprightHeight = rotation == 90 || rotation == 270 ? crop.width : crop.height
        let scale = min(
            2,
            1_200 / uprightWidth,
            1_200 / uprightHeight,
            sqrt(1_500_000 / (uprightWidth * uprightHeight))
        )
        guard scale.isFinite, scale > 0 else { throw NativePDFProcessingError.invalidPageDimensions }
        let width = max(1, Int(floor(uprightWidth * scale)))
        let height = max(1, Int(floor(uprightHeight * scale)))
        guard width <= 1_200, height <= 1_200, width <= 1_500_000 / height,
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: 0, space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { throw NativePDFProcessingError.rasterAllocationFailed }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        // Use the same CGPDFPage crop transform as the page renderer. It accounts for
        // crop/media offsets and the page's Rotate entry before the SwiftUI image ever
        // sees the page, keeping the top-left normalized preview coordinates aligned
        // with `writeOverlayPDF`'s normalized output geometry.
        context.scaleBy(x: CGFloat(width) / uprightWidth, y: CGFloat(height) / uprightHeight)
        let target = CGRect(x: 0, y: 0, width: uprightWidth, height: uprightHeight)
        let transform = reference.getDrawingTransform(.cropBox, rect: target, rotate: 0, preserveAspectRatio: true)
        guard transform.a.isFinite, transform.b.isFinite, transform.c.isFinite,
              transform.d.isFinite, transform.tx.isFinite, transform.ty.isFinite else {
            throw NativePDFProcessingError.invalidPageDimensions
        }
        context.concatenate(transform)
        context.drawPDFPage(reference)
        guard let image = context.makeImage() else { throw NativePDFProcessingError.rasterAllocationFailed }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
            throw NativePDFProcessingError.imageEncodingFailed
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw NativePDFProcessingError.imageEncodingFailed
        }
        try Task.checkCancellation()
        return NativePDFSignaturePreview(
            imageData: data as Data, pixelWidth: width, pixelHeight: height,
            pageNumber: pageNumber, pageCount: document.pageCount,
            uprightPageAspect: Double(uprightWidth / uprightHeight)
        )
    }

    /// A visible name mark must contain renderable content. Apart from preventing a blank
    /// mark, this keeps control characters, line separators, and direction/zero-width
    /// format characters out of a one-line PDF appearance. It deliberately does not
    /// restrict names to ASCII or a particular script.
    private static func validVisibleSignatureText(_ text: String) -> Bool {
        guard !text.isEmpty else { return false }
        let forbiddenFormatCharacters = CharacterSet(charactersIn:
            "\u{00AD}\u{061C}\u{180E}\u{200B}\u{200C}\u{200D}\u{200E}\u{200F}\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2060}\u{2066}\u{2067}\u{2068}\u{2069}\u{FEFF}"
        )
        let prohibited = CharacterSet.controlCharacters
            .union(.newlines)
            .union(forbiddenFormatCharacters)
        guard !text.unicodeScalars.contains(where: { prohibited.contains($0) }) else {
            return false
        }
        return text.unicodeScalars.contains { scalar in
            switch scalar.properties.generalCategory {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter,
                 .modifierLetter, .otherLetter, .decimalNumber:
                true
            default:
                false
            }
        }
    }

    private static func addPageNumbersSynchronously(
        _ inputURL: URL,
        options: NativePDFPageNumberOptions
    ) throws -> NativePDFArtifact {
        guard options.startNumber >= 1 else { throw NativePDFProcessingError.invalidPageNumberOptions }
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let source = try openDocument(staged.urls[0])
        guard options.startNumber <= Int.max - (source.pageCount - 1) else {
            throw NativePDFProcessingError.invalidPageNumberOptions
        }
        let lastNumber = options.startNumber + source.pageCount - 1
        let session = try NativePDFOutputSession()
        do {
            return try session.writeOverlayPDF(
                source,
                filename: "\(safeSourceStem(inputURL))-numbered.pdf",
                estimatedSourceBytes: staged.totalBytes
            ) { context, visibleBounds, pageIndex in
                let current = options.startNumber + pageIndex
                let label: String
                switch options.style {
                case .plain:
                    label = String(current)
                case .pageOfTotal:
                    label = options.language == .de
                        ? "Seite \(current) von \(lastNumber)"
                        : "Page \(current) of \(lastNumber)"
                }
                let placement = try pageNumberLayout(
                    visibleBounds: visibleBounds,
                    text: label,
                    position: options.position
                )
                drawText(
                    label,
                    in: context,
                    at: placement.position,
                    fontSize: placement.fontSize,
                    rotationDegrees: placement.rotationDegrees,
                    alpha: 0.72,
                    bold: false
                )
            }
        } catch {
            session.remove()
            throw error
        }
    }

    private static func editMetadataSynchronously(
        _ inputURL: URL,
        update: NativePDFMetadataUpdate
    ) throws -> NativePDFArtifact {
        let normalizedUpdate: NativePDFMetadataUpdate
        switch update {
        case .removeDocumentInformation:
            normalizedUpdate = .removeDocumentInformation
        case let .replace(fields):
            normalizedUpdate = .replace(try normalizedMetadata(fields))
        }

        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let document = try openDocument(staged.urls[0])
        var attributes: [AnyHashable: Any] = document.documentAttributes ?? [:]
        switch normalizedUpdate {
        case .removeDocumentInformation:
            attributes.removeAll()
        case let .replace(fields):
            setMetadataValue(fields.title, key: .titleAttribute, in: &attributes)
            setMetadataValue(fields.author, key: .authorAttribute, in: &attributes)
            setMetadataValue(fields.subject, key: .subjectAttribute, in: &attributes)
            if fields.keywords.isEmpty {
                attributes.removeValue(forKey: PDFDocumentAttribute.keywordsAttribute)
            } else {
                attributes[PDFDocumentAttribute.keywordsAttribute] = fields.keywords
            }
        }
        document.documentAttributes = attributes

        let session = try NativePDFOutputSession()
        do {
            return try session.writePDF(
                document,
                filename: "\(safeSourceStem(inputURL))-metadata.pdf",
                estimatedSourceBytes: staged.totalBytes
            )
        } catch {
            session.remove()
            throw error
        }
    }

    private static func readMetadataSynchronously(_ inputURL: URL) throws -> NativePDFMetadataFields {
        let staged = try singleInputSession(inputURL)
        defer { staged.remove() }
        let document = try openDocument(staged.urls[0])
        let attributes = document.documentAttributes ?? [:]
        func boundedString(_ key: PDFDocumentAttribute) -> String {
            guard let value = attributes[key] as? String else { return "" }
            return String(value.prefix(NativePDFLimits.maximumMetadataValueCharacters))
        }
        let keywords: [String]
        if let values = attributes[PDFDocumentAttribute.keywordsAttribute] as? [String] {
            keywords = Array(values.prefix(NativePDFLimits.maximumMetadataKeywords)).map {
                String($0.prefix(NativePDFLimits.maximumMetadataValueCharacters))
            }
        } else if let value = attributes[PDFDocumentAttribute.keywordsAttribute] as? String {
            keywords = value
                .split(whereSeparator: { $0 == "," || $0 == ";" || $0.isNewline })
                .prefix(NativePDFLimits.maximumMetadataKeywords)
                .map { String($0.prefix(NativePDFLimits.maximumMetadataValueCharacters)) }
        } else {
            keywords = []
        }
        return NativePDFMetadataFields(
            title: boundedString(.titleAttribute),
            author: boundedString(.authorAttribute),
            subject: boundedString(.subjectAttribute),
            keywords: keywords
        )
    }

    static func stagedTextForComparison(_ inputURLs: [URL]) throws -> (NativePDFInputSession, [String]) {
        guard inputURLs.count == NativePDFLimits.maximumComparisonFiles else {
            throw NativePDFProcessingError.invalidInputCount(
                minimum: NativePDFLimits.maximumComparisonFiles,
                maximum: NativePDFLimits.maximumComparisonFiles
            )
        }
        let staged = try NativePDFInputSession(
            inputURLs: inputURLs,
            maximumPerFileBytes: NativePDFLimits.maximumInputBytes,
            maximumTotalBytes: NativePDFLimits.maximumComparisonTotalBytes
        )
        do {
            let texts = try staged.urls.map { url in
                let document = try openDocument(url)
                return try extractTextPages(from: document).map(\.text).joined(separator: "\n\n")
            }
            return (staged, texts)
        } catch {
            staged.remove()
            throw error
        }
    }

    private static func singleInputSession(_ inputURL: URL) throws -> NativePDFInputSession {
        try NativePDFInputSession(
            inputURLs: [inputURL],
            maximumPerFileBytes: NativePDFLimits.maximumInputBytes,
            maximumTotalBytes: NativePDFLimits.maximumInputBytes
        )
    }

    private static func openDocument(_ url: URL) throws -> PDFDocument {
        try Task.checkCancellation()
        guard let document = PDFDocument(url: url) else { throw NativePDFProcessingError.invalidPDF }
        guard !document.isEncrypted, !document.isLocked else { throw NativePDFProcessingError.encryptedPDF }
        guard document.pageCount > 0 else { throw NativePDFProcessingError.emptyPDF }
        guard document.pageCount <= NativePDFLimits.maximumPageCount else {
            throw NativePDFProcessingError.pageLimitExceeded(maximumPages: NativePDFLimits.maximumPageCount)
        }
        return document
    }

    private static func document(from source: PDFDocument, pageNumbers: [Int]) throws -> PDFDocument {
        guard !pageNumbers.isEmpty, pageNumbers.count <= NativePDFLimits.maximumPageCount else {
            throw NativePDFProcessingError.invalidPagePlan
        }
        let output = PDFDocument()
        for number in pageNumbers {
            try Task.checkCancellation()
            guard number >= 1, number <= source.pageCount,
                  let page = source.page(at: number - 1),
                  let copied = page.copy() as? PDFPage else {
                throw NativePDFProcessingError.invalidPagePlan
            }
            output.insert(copied, at: output.pageCount)
        }
        return output
    }

    static func extractTextPages(from document: PDFDocument) throws -> [NativePDFTextPage] {
        var totalCharacters = 0
        var pages: [NativePDFTextPage] = []
        pages.reserveCapacity(document.pageCount)
        for pageIndex in 0..<document.pageCount {
            try Task.checkCancellation()
            guard let page = document.page(at: pageIndex) else { throw NativePDFProcessingError.invalidPDF }
            let count = page.numberOfCharacters
            guard count <= NativePDFLimits.maximumTextCharacters - totalCharacters else {
                throw NativePDFProcessingError.textLimitExceeded(
                    maximumCharacters: NativePDFLimits.maximumTextCharacters
                )
            }
            let text = normalizedExtractedText(page.string ?? "")
            guard text.count <= NativePDFLimits.maximumTextCharacters - totalCharacters else {
                throw NativePDFProcessingError.textLimitExceeded(
                    maximumCharacters: NativePDFLimits.maximumTextCharacters
                )
            }
            totalCharacters += text.count
            pages.append(NativePDFTextPage(pageNumber: pageIndex + 1, text: text))
        }
        return pages
    }

    private static func normalizedExtractedText(_ value: String) -> String {
        value
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "\u{00a0}", with: " ")
            .replacingOccurrences(of: "\u{2007}", with: " ")
            .replacingOccurrences(of: "\u{202f}", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func normalizedMetadata(_ fields: NativePDFMetadataFields) throws -> NativePDFMetadataFields {
        let rawValues = [fields.title, fields.author, fields.subject] + fields.keywords
        guard fields.keywords.count <= NativePDFLimits.maximumMetadataKeywords,
              rawValues.allSatisfy({ $0.count <= NativePDFLimits.maximumMetadataValueCharacters }) else {
            throw NativePDFProcessingError.invalidMetadata
        }
        func normalize(_ value: String) -> String {
            value.split(whereSeparator: \Character.isWhitespace).joined(separator: " ")
        }
        var keywords: [String] = []
        var seen = Set<String>()
        for rawKeyword in fields.keywords {
            let keyword = normalize(rawKeyword)
            let key = keyword.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
            if !keyword.isEmpty, seen.insert(key).inserted { keywords.append(keyword) }
        }
        return NativePDFMetadataFields(
            title: normalize(fields.title),
            author: normalize(fields.author),
            subject: normalize(fields.subject),
            keywords: keywords
        )
    }

    private static func setMetadataValue(
        _ value: String,
        key: PDFDocumentAttribute,
        in attributes: inout [AnyHashable: Any]
    ) {
        if value.isEmpty { attributes.removeValue(forKey: key) }
        else { attributes[key] = value }
    }

    private static func safeSourceStem(_ url: URL) -> String {
        let source = url.deletingPathExtension().lastPathComponent
        let safe = TemporaryFiles.safeFilename(source)
        return String(safe.prefix(60))
    }

    private static func normalizedRotation(_ value: Int) -> Int {
        ((value % 360) + 360) % 360
    }

    private struct RasterPlan {
        let scale: CGFloat
        let width: Int
        let height: Int
        let wasLimited: Bool
    }

    private static func rasterPlan(widthPoints: CGFloat, heightPoints: CGFloat, dpi: Int) throws -> RasterPlan {
        guard widthPoints.isFinite, heightPoints.isFinite, widthPoints > 0, heightPoints > 0 else {
            throw NativePDFProcessingError.invalidPageDimensions
        }
        let requestedScale = CGFloat(dpi) / 72
        let pagePixels = widthPoints * heightPoints
        guard pagePixels.isFinite, pagePixels > 0 else {
            throw NativePDFProcessingError.invalidPageDimensions
        }
        var scale = min(
            requestedScale,
            CGFloat(NativePDFLimits.maximumRasterEdge) / widthPoints,
            CGFloat(NativePDFLimits.maximumRasterEdge) / heightPoints,
            sqrt(CGFloat(NativePDFLimits.maximumRasterPixels) / pagePixels)
        )
        guard scale.isFinite, scale > 0 else { throw NativePDFProcessingError.invalidPageDimensions }
        var width = max(1, Int(ceil(widthPoints * scale)))
        var height = max(1, Int(ceil(heightPoints * scale)))
        while width > NativePDFLimits.maximumRasterEdge
            || height > NativePDFLimits.maximumRasterEdge
            || width > NativePDFLimits.maximumRasterPixels / height {
            let correction = min(
                CGFloat(NativePDFLimits.maximumRasterEdge) / CGFloat(width),
                CGFloat(NativePDFLimits.maximumRasterEdge) / CGFloat(height),
                sqrt(CGFloat(NativePDFLimits.maximumRasterPixels) / CGFloat(width * height))
            )
            scale *= correction * (1 - 1e-10)
            width = max(1, Int(ceil(widthPoints * scale)))
            height = max(1, Int(ceil(heightPoints * scale)))
        }
        return RasterPlan(
            scale: scale,
            width: width,
            height: height,
            wasLimited: scale < requestedScale * (1 - 1e-8)
        )
    }

    private struct TextLayout {
        let position: CGPoint
        let fontSize: CGFloat
        let rotationDegrees: CGFloat
    }

    private static func watermarkLayout(
        visibleBounds: CGRect,
        text: String,
        position: NativePDFWatermarkPosition
    ) throws -> TextLayout {
        guard visibleBounds.minX.isFinite, visibleBounds.minY.isFinite,
              visibleBounds.width.isFinite, visibleBounds.height.isFinite,
              visibleBounds.width > 0, visibleBounds.height > 0 else {
            throw NativePDFProcessingError.invalidPageDimensions
        }
        let visualWidth = visibleBounds.width
        let visualHeight = visibleBounds.height
        let shortEdge = min(visualWidth, visualHeight)
        let margin = max(6, shortEdge * 0.04)
        let visualRotation: CGFloat = position == .diagonal ? 45 : 0
        let maximumFontSize = position == .diagonal ? shortEdge * 0.1 : shortEdge * 0.045
        let availableWidth = position == .diagonal
            ? hypot(visualWidth, visualHeight) * 0.7
            : max(1, visualWidth - margin * 2)
        let measuredAtMaximum = textMetrics(text, fontSize: maximumFontSize, bold: true)
        let fontSize = measuredAtMaximum.width > availableWidth
            ? max(1, maximumFontSize * availableWidth / measuredAtMaximum.width)
            : max(1, maximumFontSize)
        let metrics = textMetrics(text, fontSize: fontSize, bold: true)
        let visualPoint: CGPoint
        if position == .diagonal {
            let radians = visualRotation * .pi / 180
            let centerOffsetX = cos(radians) * metrics.width / 2 - sin(radians) * metrics.height / 2
            let centerOffsetY = sin(radians) * metrics.width / 2 + cos(radians) * metrics.height / 2
            visualPoint = CGPoint(
                x: visibleBounds.midX - centerOffsetX,
                y: visibleBounds.midY - centerOffsetY
            )
        } else {
            visualPoint = CGPoint(
                x: max(visibleBounds.minX, visibleBounds.maxX - margin - metrics.width),
                y: visibleBounds.minY + margin
            )
        }
        return TextLayout(
            position: visualPoint,
            fontSize: fontSize,
            rotationDegrees: visualRotation
        )
    }

    private static func pageNumberLayout(
        visibleBounds: CGRect,
        text: String,
        position: NativePDFPageNumberPosition
    ) throws -> TextLayout {
        guard visibleBounds.minX.isFinite, visibleBounds.minY.isFinite,
              visibleBounds.width.isFinite, visibleBounds.height.isFinite,
              visibleBounds.width > 0, visibleBounds.height > 0 else {
            throw NativePDFProcessingError.invalidPageDimensions
        }
        let visualWidth = visibleBounds.width
        let visualHeight = visibleBounds.height
        let fontSize = min(14, max(8, min(visualWidth, visualHeight) * 0.018))
        let metrics = textMetrics(text, fontSize: fontSize, bold: false)
        let horizontalMargin = min(CGFloat(28), visualWidth * 0.1)
        let bottomMargin = min(CGFloat(18), visualHeight * 0.1)
        let x = position == .bottomRight
            ? max(visibleBounds.minX, visibleBounds.maxX - horizontalMargin - metrics.width)
            : max(visibleBounds.minX, visibleBounds.midX - metrics.width / 2)
        let y = min(
            visibleBounds.minY + bottomMargin,
            max(visibleBounds.minY, visibleBounds.maxY - metrics.height)
        )
        return TextLayout(
            position: CGPoint(x: x, y: y),
            fontSize: fontSize,
            rotationDegrees: 0
        )
    }

    private static func signatureLayout(
        visibleBounds: CGRect,
        text: String,
        position: NativePDFSignaturePosition,
        sizePercent: Int
    ) throws -> TextLayout {
        guard visibleBounds.minX.isFinite, visibleBounds.minY.isFinite,
              visibleBounds.width.isFinite, visibleBounds.height.isFinite,
              visibleBounds.width > 0, visibleBounds.height > 0,
              (1...40).contains(sizePercent) else {
            throw NativePDFProcessingError.invalidSignature
        }
        let shortEdge = min(visibleBounds.width, visibleBounds.height)
        let margin = max(6, shortEdge * 0.04)
        let maximumWidth = max(1, visibleBounds.width - margin * 2)
        let requestedWidth = min(
            maximumWidth,
            max(18, visibleBounds.width * CGFloat(sizePercent) / 100)
        )
        let measuredAtReference = textMetrics(text, fontSize: 100, bold: false)
        let desiredFontSize = max(1, 100 * requestedWidth / measuredAtReference.width)
        let maximumHeight = max(1, visibleBounds.height - margin * 2)
        let fontSize = min(
            desiredFontSize,
            100 * maximumHeight / measuredAtReference.height
        )
        let metrics = textMetrics(text, fontSize: fontSize, bold: false)
        let x: CGFloat
        switch position {
        case .bottomRight:
            x = max(visibleBounds.minX + margin, visibleBounds.maxX - margin - metrics.width)
        case .bottomLeft:
            x = visibleBounds.minX + margin
        case .bottomCenter:
            x = max(visibleBounds.minX + margin, visibleBounds.midX - metrics.width / 2)
        }
        let y = min(
            visibleBounds.minY + margin,
            max(visibleBounds.minY, visibleBounds.maxY - metrics.height)
        )
        return TextLayout(
            position: CGPoint(x: x, y: y),
            fontSize: fontSize,
            rotationDegrees: 0
        )
    }

    /// Maps the UI's normalized, top-left crop-box rectangle into the y-up coordinate
    /// system used by the re-emitted PDF page. `writeOverlayPDF` has already normalized
    /// media-box offsets and page rotation before passing its actual crop box here.
    private static func graphicSignatureDestination(
        placement: NativePDFSignaturePlacement,
        in cropBox: CGRect,
        aspectRatio: Double
    ) throws -> CGRect {
        guard cropBox.minX.isFinite, cropBox.minY.isFinite,
              cropBox.width.isFinite, cropBox.height.isFinite,
              cropBox.width > 0, cropBox.height > 0 else {
            throw NativePDFProcessingError.invalidSignature
        }
        let uprightPageAspect = cropBox.width / cropBox.height
        let normalizedAspectRatio = aspectRatio / uprightPageAspect
        guard normalizedAspectRatio.isFinite, normalizedAspectRatio > 0,
              placement.isValid(forNormalizedAspectRatio: normalizedAspectRatio) else {
            throw NativePDFProcessingError.invalidSignature
        }
        let rectangle = CGRect(
            x: cropBox.minX + cropBox.width * placement.x,
            y: cropBox.maxY - cropBox.height * (placement.y + placement.height),
            width: cropBox.width * placement.width,
            height: cropBox.height * placement.height
        ).standardized
        guard rectangle.minX.isFinite, rectangle.minY.isFinite,
              rectangle.width.isFinite, rectangle.height.isFinite,
              rectangle.width > 0, rectangle.height > 0,
              cropBox.contains(rectangle) else {
            throw NativePDFProcessingError.invalidSignature
        }
        return rectangle
    }

    private static func drawSignatureTextOverlay(
        _ value: (
            overlay: NativePDFSignatureTextOverlay,
            metrics: NativePDFSignatureTextMetrics
        ),
        in context: CGContext,
        cropBox: CGRect
    ) throws {
        let destination = try graphicSignatureDestination(
            placement: value.overlay.placement,
            in: cropBox,
            aspectRatio: value.metrics.aspectRatio
        )
        // Resolve system-font fallback at the same reference size used for the placement
        // contract. The shared renderer draws that exact shaped line in both the PDF and
        // SwiftUI preview, so fallback runs, RTL order, baseline and clipping cannot drift.
        context.saveGState()
        defer { context.restoreGState() }
        context.clip(to: cropBox)
        try NativePDFSignatureTextService.drawValidatedText(
            value.metrics.normalizedText,
            in: context,
            destination: destination,
            coordinateSystem: .bottomLeft,
            // Prevent hostile page dimensions from requesting pathological CoreText
            // scales. Common pages and every UI-exposed width remain inside this range.
            effectiveFontSizeRange: 4...512
        )
    }

    private static func textMetrics(_ text: String, fontSize: CGFloat, bold: Bool) -> (width: CGFloat, height: CGFloat) {
        let line = textLine(text, fontSize: fontSize, alpha: 1, bold: bold)
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        var leading: CGFloat = 0
        let width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
        return (max(1, width), max(1, ascent + descent + leading))
    }

    private static func drawText(
        _ text: String,
        in context: CGContext,
        at point: CGPoint,
        fontSize: CGFloat,
        rotationDegrees: CGFloat,
        alpha: CGFloat,
        bold: Bool
    ) {
        let line = textLine(text, fontSize: fontSize, alpha: alpha, bold: bold)
        context.saveGState()
        context.translateBy(x: point.x, y: point.y)
        context.rotate(by: rotationDegrees * .pi / 180)
        context.textPosition = .zero
        CTLineDraw(line, context)
        context.restoreGState()
    }

    private static func textLine(_ text: String, fontSize: CGFloat, alpha: CGFloat, bold: Bool) -> CTLine {
        let fontType: CTFontUIFontType = bold ? .emphasizedSystem : .system
        let font = CTFontCreateUIFontForLanguage(fontType, fontSize, nil)
            ?? CTFontCreateWithName((bold ? "Helvetica-Bold" : "Helvetica") as CFString, fontSize, nil)
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0, alpha: alpha),
        ]
        return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
    }
}

final class NativePDFInputSession {
    let urls: [URL]
    let totalBytes: UInt64
    private let directory: URL

    init(
        inputURLs: [URL],
        maximumPerFileBytes: UInt64,
        maximumTotalBytes: UInt64,
        fileManager: FileManager = .default,
        stagingRoot: URL? = nil
    ) throws {
        let root = stagingRoot ?? TemporaryFiles.inputStagingDirectory(fileManager: fileManager)
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            var directoryAttributes = [FileAttributeKey: Any]()
            #if os(iOS)
            directoryAttributes[.protectionKey] = FileProtectionType.complete
            #endif
            try fileManager.createDirectory(
                at: directory,
                withIntermediateDirectories: true,
                attributes: directoryAttributes
            )
            var stagedURLs: [URL] = []
            stagedURLs.reserveCapacity(inputURLs.count)
            var combinedBytes: UInt64 = 0
            for (index, sourceURL) in inputURLs.enumerated() {
                try Task.checkCancellation()
                guard combinedBytes <= maximumTotalBytes else {
                    throw NativePDFProcessingError.totalInputTooLarge(maximumBytes: maximumTotalBytes)
                }
                let destination = directory.appendingPathComponent("input-\(index + 1).pdf", isDirectory: false)
                let copiedBytes = try Self.copySecurely(
                    sourceURL,
                    to: destination,
                    maximumPerFileBytes: maximumPerFileBytes,
                    maximumTotalRemainingBytes: maximumTotalBytes - combinedBytes,
                    maximumTotalBytes: maximumTotalBytes,
                    fileManager: fileManager
                )
                combinedBytes += copiedBytes
                stagedURLs.append(destination)
            }
            urls = stagedURLs
            totalBytes = combinedBytes
        } catch {
            try? fileManager.removeItem(at: directory)
            throw error
        }
    }

    func remove(fileManager: FileManager = .default) {
        try? fileManager.removeItem(at: directory)
    }

    private static func copySecurely(
        _ sourceURL: URL,
        to destinationURL: URL,
        maximumPerFileBytes: UInt64,
        maximumTotalRemainingBytes: UInt64,
        maximumTotalBytes: UInt64,
        fileManager: FileManager
    ) throws -> UInt64 {
        try SecurityScopedFileAccess.withAccess(to: sourceURL) {
            let descriptor = Darwin.open(sourceURL.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
            guard descriptor >= 0 else { throw NativePDFProcessingError.invalidPDF }
            let input = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
            defer { try? input.close() }
            let before = try descriptorSnapshot(descriptor)
            guard before.byteCount > 0 else { throw NativePDFProcessingError.invalidPDF }
            guard before.byteCount <= maximumPerFileBytes else {
                throw NativePDFProcessingError.inputTooLarge(maximumBytes: maximumPerFileBytes)
            }
            guard before.byteCount <= maximumTotalRemainingBytes else {
                throw NativePDFProcessingError.totalInputTooLarge(maximumBytes: maximumTotalBytes)
            }
            var attributes = [FileAttributeKey: Any]()
            #if os(iOS)
            attributes[.protectionKey] = FileProtectionType.complete
            #endif
            guard fileManager.createFile(atPath: destinationURL.path, contents: nil, attributes: attributes) else {
                throw NativePDFProcessingError.outputFailed
            }
            let output = try FileHandle(forWritingTo: destinationURL)
            defer { try? output.close() }
            var copied: UInt64 = 0
            while true {
                let next: Data?
                do {
                    next = try input.read(upToCount: 1_048_576)
                } catch {
                    throw NativePDFProcessingError.invalidPDF
                }
                guard let chunk = next, !chunk.isEmpty else { break }
                try Task.checkCancellation()
                let chunkBytes = UInt64(chunk.count)
                guard copied <= before.byteCount,
                      chunkBytes <= before.byteCount - copied else {
                    throw NativePDFProcessingError.invalidPDF
                }
                copied += chunkBytes
                do {
                    try output.write(contentsOf: chunk)
                } catch {
                    throw NativePDFProcessingError.outputFailed
                }
            }
            do {
                try output.synchronize()
            } catch {
                throw NativePDFProcessingError.outputFailed
            }
            let after = try descriptorSnapshot(input.fileDescriptor)
            guard copied == before.byteCount, after == before else {
                throw NativePDFProcessingError.invalidPDF
            }
            return copied
        }
    }

    private struct FileSnapshot: Equatable {
        let device: UInt64
        let inode: UInt64
        let byteCount: UInt64
        let modificationSeconds: Int64
        let modificationNanoseconds: Int64
        let changeSeconds: Int64
        let changeNanoseconds: Int64
    }

    private static func descriptorSnapshot(_ descriptor: Int32) throws -> FileSnapshot {
        var information = Darwin.stat()
        guard Darwin.fstat(descriptor, &information) == 0,
              (information.st_mode & S_IFMT) == S_IFREG,
              information.st_size >= 0 else {
            throw NativePDFProcessingError.invalidPDF
        }
        return FileSnapshot(
            device: UInt64(UInt32(bitPattern: information.st_dev)),
            inode: UInt64(information.st_ino),
            byteCount: UInt64(information.st_size),
            modificationSeconds: Int64(information.st_mtimespec.tv_sec),
            modificationNanoseconds: Int64(information.st_mtimespec.tv_nsec),
            changeSeconds: Int64(information.st_ctimespec.tv_sec),
            changeNanoseconds: Int64(information.st_ctimespec.tv_nsec)
        )
    }
}

private final class NativePDFOutputSession {
    private let fileManager: FileManager
    private let directory: URL
    private var totalBytes: UInt64 = 0

    init(fileManager: FileManager = .default, root: URL? = nil) throws {
        self.fileManager = fileManager
        let outputRoot = root ?? TemporaryFiles.directory(fileManager: fileManager)
        directory = outputRoot.appendingPathComponent(UUID().uuidString, isDirectory: true)
        var attributes = [FileAttributeKey: Any]()
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.complete
        #endif
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: attributes)
    }

    func remove() {
        try? fileManager.removeItem(at: directory)
    }

    func writePDF(
        _ document: PDFDocument,
        filename: String,
        estimatedSourceBytes: UInt64
    ) throws -> NativePDFArtifact {
        try Task.checkCancellation()
        try NativePDFSerializationSafety.validate(
            estimatedSourceBytes: estimatedSourceBytes,
            pageCount: document.pageCount,
            committedOutputBytes: totalBytes
        )
        let temporary = partialURL()
        do {
            guard document.write(to: temporary) else { throw NativePDFProcessingError.outputFailed }
            return try commit(
                temporary,
                filename: filename,
                contentType: "application/pdf",
                pageCount: document.pageCount
            )
        } catch {
            try? fileManager.removeItem(at: temporary)
            throw error
        }
    }

    func writeData(_ data: Data, filename: String, contentType: String) throws -> NativePDFArtifact {
        try Task.checkCancellation()
        guard UInt64(data.count) <= NativePDFLimits.maximumOutputBytes else {
            throw NativePDFProcessingError.outputTooLarge(maximumBytes: NativePDFLimits.maximumOutputBytes)
        }
        let temporary = partialURL()
        #if os(iOS)
        try data.write(to: temporary, options: [.atomic, .completeFileProtection])
        #else
        try data.write(to: temporary, options: .atomic)
        #endif
        return try commit(temporary, filename: filename, contentType: contentType, pageCount: nil)
    }

    func writeImage(
        _ image: CGImage,
        format: NativePDFImageFormat,
        filename: String
    ) throws -> NativePDFArtifact {
        try Task.checkCancellation()
        let temporary = partialURL()
        let type = format == .png ? UTType.png.identifier : UTType.jpeg.identifier
        guard let destination = CGImageDestinationCreateWithURL(temporary as CFURL, type as CFString, 1, nil) else {
            throw NativePDFProcessingError.imageEncodingFailed
        }
        let properties: [CFString: Any] = format == .jpg
            ? [kCGImageDestinationLossyCompressionQuality: 0.92]
            : [:]
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            try? fileManager.removeItem(at: temporary)
            throw NativePDFProcessingError.imageEncodingFailed
        }
        return try commit(
            temporary,
            filename: filename,
            contentType: format.contentType,
            pageCount: nil
        )
    }

    func writeOverlayPDF(
        _ document: PDFDocument,
        filename: String,
        estimatedSourceBytes: UInt64,
        afterRenderingPage: ((Int) throws -> Void)? = nil,
        overlay: (CGContext, CGRect, Int) throws -> Void
    ) throws -> NativePDFArtifact {
        try Task.checkCancellation()
        try NativePDFSerializationSafety.validate(
            estimatedSourceBytes: estimatedSourceBytes,
            pageCount: document.pageCount,
            committedOutputBytes: totalBytes
        )
        let temporary = try protectedPartialURL()
        guard let consumer = CGDataConsumer(url: temporary as CFURL) else {
            try? fileManager.removeItem(at: temporary)
            throw NativePDFProcessingError.outputFailed
        }
        let metadata = Self.pdfContextMetadata(document.documentAttributes ?? [:])
        guard let context = CGContext(consumer: consumer, mediaBox: nil, metadata as CFDictionary) else {
            try? fileManager.removeItem(at: temporary)
            throw NativePDFProcessingError.outputFailed
        }
        var contextIsClosed = false
        do {
            for pageIndex in 0..<document.pageCount {
                try Task.checkCancellation()
                guard let page = document.page(at: pageIndex), let pageReference = page.pageRef else {
                    throw NativePDFProcessingError.invalidPDF
                }
                let geometry = try Self.overlayGeometry(for: page, pageReference: pageReference)
                context.beginPDFPage(geometry.pageInfo as CFDictionary)
                context.saveGState()
                context.concatenate(geometry.sourceTransform)
                context.drawPDFPage(pageReference)
                // The CoreGraphics route creates a static page. Printable annotations and
                // form widgets are flattened; screen-only interactive elements are omitted.
                for annotation in page.annotations where annotation.shouldPrint {
                    annotation.draw(with: .mediaBox, in: context)
                }
                context.restoreGState()
                context.saveGState()
                context.clip(to: geometry.cropBox)
                do {
                    try overlay(context, geometry.cropBox, pageIndex)
                } catch {
                    context.restoreGState()
                    throw error
                }
                context.restoreGState()
                context.endPDFPage()
                try afterRenderingPage?(pageIndex)
                try Task.checkCancellation()
            }
            context.closePDF()
            contextIsClosed = true
            return try commit(
                temporary,
                filename: filename,
                contentType: "application/pdf",
                pageCount: document.pageCount
            )
        } catch {
            if !contextIsClosed { context.closePDF() }
            try? fileManager.removeItem(at: temporary)
            throw error
        }
    }

    private struct OverlayPageGeometry {
        let mediaBox: CGRect
        let cropBox: CGRect
        let bleedBox: CGRect
        let trimBox: CGRect
        let artBox: CGRect
        let sourceTransform: CGAffineTransform

        var pageInfo: [String: Any] {
            [
                kCGPDFContextMediaBox as String: NativePDFOutputSession.rectangleData(mediaBox),
                kCGPDFContextCropBox as String: NativePDFOutputSession.rectangleData(cropBox),
                kCGPDFContextBleedBox as String: NativePDFOutputSession.rectangleData(bleedBox),
                kCGPDFContextTrimBox as String: NativePDFOutputSession.rectangleData(trimBox),
                kCGPDFContextArtBox as String: NativePDFOutputSession.rectangleData(artBox),
            ]
        }
    }

    private static func overlayGeometry(
        for page: PDFPage,
        pageReference: CGPDFPage
    ) throws -> OverlayPageGeometry {
        let sourceMediaBox = pageReference.getBoxRect(.mediaBox).standardized
        guard validRectangle(sourceMediaBox) else {
            throw NativePDFProcessingError.invalidPageDimensions
        }
        let rotation = ((page.rotation % 360) + 360) % 360
        let rotated = rotation == 90 || rotation == 270
        let outputMediaBox = CGRect(
            x: 0,
            y: 0,
            width: rotated ? sourceMediaBox.height : sourceMediaBox.width,
            height: rotated ? sourceMediaBox.width : sourceMediaBox.height
        )
        let sourceTransform = pageReference.getDrawingTransform(
            .mediaBox,
            rect: outputMediaBox,
            rotate: 0,
            preserveAspectRatio: true
        )

        func transformedBox(_ box: CGPDFBox, fallback: CGRect) -> CGRect {
            let source = pageReference.getBoxRect(box).standardized
            guard validRectangle(source) else { return fallback }
            let transformed = source.applying(sourceTransform).standardized.intersection(outputMediaBox)
            return validRectangle(transformed) ? transformed : fallback
        }

        let cropBox = transformedBox(.cropBox, fallback: outputMediaBox)
        let bleedBox = transformedBox(.bleedBox, fallback: cropBox)
        let trimBox = transformedBox(.trimBox, fallback: cropBox)
        let artBox = transformedBox(.artBox, fallback: cropBox)
        return OverlayPageGeometry(
            mediaBox: outputMediaBox,
            cropBox: cropBox,
            bleedBox: bleedBox,
            trimBox: trimBox,
            artBox: artBox,
            sourceTransform: sourceTransform
        )
    }

    private static func validRectangle(_ rectangle: CGRect) -> Bool {
        !rectangle.isNull && !rectangle.isInfinite
            && rectangle.minX.isFinite && rectangle.minY.isFinite
            && rectangle.width.isFinite && rectangle.height.isFinite
            && rectangle.width > 0 && rectangle.height > 0
    }

    private func partialURL() -> URL {
        directory.appendingPathComponent(".\(UUID().uuidString).partial", isDirectory: false)
    }

    /// Core Graphics opens the destination itself. Create the private, protected file
    /// first so page content is never written to an unprotected partial artifact.
    private func protectedPartialURL() throws -> URL {
        let url = partialURL()
        var attributes = [FileAttributeKey: Any]()
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.complete
        #endif
        guard fileManager.createFile(atPath: url.path, contents: nil, attributes: attributes) else {
            throw NativePDFProcessingError.outputFailed
        }
        return url
    }

    private func commit(
        _ temporary: URL,
        filename: String,
        contentType: String,
        pageCount: Int?
    ) throws -> NativePDFArtifact {
        try Task.checkCancellation()
        let values = try temporary.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard values.isRegularFile == true, let signedSize = values.fileSize, signedSize > 0 else {
            throw NativePDFProcessingError.outputFailed
        }
        let size = UInt64(signedSize)
        guard totalBytes <= NativePDFLimits.maximumOutputBytes,
              size <= NativePDFLimits.maximumOutputBytes - totalBytes else {
            throw NativePDFProcessingError.outputTooLarge(maximumBytes: NativePDFLimits.maximumOutputBytes)
        }
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: temporary.path)
        #endif
        let safeFilename = TemporaryFiles.safeFilename(filename)
        let destination = directory.appendingPathComponent(safeFilename, isDirectory: false)
        guard !fileManager.fileExists(atPath: destination.path) else {
            throw NativePDFProcessingError.outputFailed
        }
        try fileManager.moveItem(at: temporary, to: destination)
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        #endif
        totalBytes += size
        return NativePDFArtifact(
            url: destination,
            filename: safeFilename,
            contentType: contentType,
            byteCount: size,
            pageCount: pageCount
        )
    }

    private static func rectangleData(_ rectangle: CGRect) -> Data {
        var value = rectangle
        return Data(bytes: &value, count: MemoryLayout<CGRect>.size)
    }

    private static func pdfContextMetadata(
        _ attributes: [AnyHashable: Any]
    ) -> [String: Any] {
        let mappings: [(PDFDocumentAttribute, CFString)] = [
            (.titleAttribute, kCGPDFContextTitle),
            (.authorAttribute, kCGPDFContextAuthor),
            (.subjectAttribute, kCGPDFContextSubject),
            (.keywordsAttribute, kCGPDFContextKeywords),
            (.creatorAttribute, kCGPDFContextCreator),
        ]
        var result: [String: Any] = [:]
        for (sourceKey, destinationKey) in mappings {
            if let value = attributes[sourceKey] { result[destinationKey as String] = value }
        }
        return result
    }
}

import Foundation
@preconcurrency import PDFKit

public enum NativePDFPagePlanError: Error, LocalizedError, Equatable, Sendable {
    case empty
    case tooLong(maximumCharacters: Int)
    case tooManyPages(maximum: Int)
    case invalidToken(String)
    case duplicatePage(Int)
    case pageOutOfBounds(pageCount: Int)

    public var errorDescription: String? {
        switch self {
        case .empty:
            "Keep at least one page in the output plan."
        case let .tooLong(maximumCharacters):
            "The page plan exceeds the local \(maximumCharacters)-character safety limit."
        case let .tooManyPages(maximum):
            "The page plan contains more than \(maximum) pages."
        case let .invalidToken(token):
            "The page-plan entry ‘\(token)’ is invalid."
        case let .duplicatePage(page):
            "Page \(page) appears more than once in the page plan."
        case let .pageOutOfBounds(pageCount):
            "Choose pages between 1 and \(pageCount)."
        }
    }
}

/// Parses an intentionally compact, keyboard-accessible page plan.
///
/// Entries are comma-separated source page numbers in output order. Appending `r90`,
/// `r180`, or `r270` applies a clockwise rotation. Omitting a source page deletes it.
/// Source pages may not be duplicated, matching the semantics of a page organizer rather
/// than a page duplicator.
public enum NativePDFPagePlanParser {
    public static let maximumCharacters = 160_000

    public static func parse(_ value: String, pageCount: Int? = nil) throws -> [NativePDFPageEdit] {
        guard value.count <= maximumCharacters else {
            throw NativePDFPagePlanError.tooLong(maximumCharacters: maximumCharacters)
        }
        let rawTokens = value.split(separator: ",", omittingEmptySubsequences: false)
        guard !rawTokens.isEmpty else { throw NativePDFPagePlanError.empty }
        guard rawTokens.count <= NativePDFLimits.maximumPageCount else {
            throw NativePDFPagePlanError.tooManyPages(maximum: NativePDFLimits.maximumPageCount)
        }

        var seenPages = Set<Int>()
        var edits: [NativePDFPageEdit] = []
        edits.reserveCapacity(rawTokens.count)
        for rawToken in rawTokens {
            try Task.checkCancellation()
            let displayToken = rawToken.trimmingCharacters(in: .whitespacesAndNewlines)
            let token = displayToken
                .lowercased()
                .filter { !$0.isWhitespace }
            guard !token.isEmpty else {
                throw NativePDFPagePlanError.invalidToken(displayToken)
            }

            let components = token.split(separator: "r", omittingEmptySubsequences: false)
            guard components.count == 1 || components.count == 2,
                  let pageText = components.first,
                  isASCIIDecimal(pageText),
                  let page = Int(pageText),
                  page >= 1 else {
                throw NativePDFPagePlanError.invalidToken(displayToken)
            }

            let rotation: Int
            if components.count == 1 {
                rotation = 0
            } else {
                let rotationText = components[1]
                guard isASCIIDecimal(rotationText),
                      let requestedRotation = Int(rotationText),
                      [0, 90, 180, 270].contains(requestedRotation) else {
                    throw NativePDFPagePlanError.invalidToken(displayToken)
                }
                rotation = requestedRotation
            }

            if let pageCount, page > pageCount {
                throw NativePDFPagePlanError.pageOutOfBounds(pageCount: pageCount)
            }
            guard seenPages.insert(page).inserted else {
                throw NativePDFPagePlanError.duplicatePage(page)
            }
            edits.append(NativePDFPageEdit(
                sourcePageNumber: page,
                clockwiseRotationDegrees: rotation
            ))
        }
        guard !edits.isEmpty else { throw NativePDFPagePlanError.empty }
        return edits
    }

    public static func identityPlan(pageCount: Int) throws -> String {
        guard pageCount > 0 else { throw NativePDFPagePlanError.empty }
        guard pageCount <= NativePDFLimits.maximumPageCount else {
            throw NativePDFPagePlanError.tooManyPages(maximum: NativePDFLimits.maximumPageCount)
        }
        let value = (1...pageCount).map(String.init).joined(separator: ", ")
        guard value.count <= maximumCharacters else {
            throw NativePDFPagePlanError.tooLong(maximumCharacters: maximumCharacters)
        }
        return value
    }

    private static func isASCIIDecimal<S: StringProtocol>(_ value: S) -> Bool {
        !value.isEmpty && value.utf8.allSatisfy { (48...57).contains($0) }
    }
}

public enum NativePDFComparisonReportStyle: String, Sendable, CaseIterable {
    case inline
    case split
}

public struct NativePDFComparisonReport: Sendable, Hashable {
    public let text: String
    public let wasTruncated: Bool
    public let byteCount: Int

    public init(text: String, wasTruncated: Bool, byteCount: Int) {
        self.text = text
        self.wasTruncated = wasTruncated
        self.byteCount = byteCount
    }
}

public enum NativePDFComparisonReportBuilder {
    public static let maximumUTF8Bytes = 4 * 1_048_576

    public static func make(
        from comparison: NativePDFTextComparison,
        style: NativePDFComparisonReportStyle,
        language: NativePDFTextLanguage,
        maximumBytes: Int = maximumUTF8Bytes
    ) async throws -> NativePDFComparisonReport {
        let worker = Task.detached(priority: .userInitiated) {
            try makeSynchronously(
                from: comparison,
                style: style,
                language: language,
                maximumBytes: maximumBytes
            )
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    private static func makeSynchronously(
        from comparison: NativePDFTextComparison,
        style: NativePDFComparisonReportStyle,
        language: NativePDFTextLanguage,
        maximumBytes: Int
    ) throws -> NativePDFComparisonReport {
        guard maximumBytes > 0, maximumBytes <= maximumUTF8Bytes else {
            throw NativePDFProcessingError.outputTooLarge(maximumBytes: UInt64(max(0, maximumBytes)))
        }
        let truncationMarker = language == .de
            ? "\n\n[Bericht am lokalen 4-MB-Limit gekürzt.]\n"
            : "\n\n[Report truncated at the local 4 MB limit.]\n"
        var output = BoundedPDFReportData(
            maximumBytes: maximumBytes,
            reservedFinalBytes: truncationMarker.utf8.count
        )
        let heading = language == .de ? "PDF-Textvergleich" : "PDF text comparison"
        let added = language == .de ? "Hinzugefügte Blöcke" : "Added blocks"
        let removed = language == .de ? "Entfernte Blöcke" : "Removed blocks"
        let identical = language == .de ? "Identisch" : "Identical"
        let coarse = language == .de ? "Grobe Bereiche" : "Coarsened regions"
        let yes = language == .de ? "ja" : "yes"
        let no = language == .de ? "nein" : "no"
        output.append("\(heading)\n\(added): \(comparison.addedBlockCount)\n\(removed): \(comparison.removedBlockCount)\n\(identical): \(comparison.isIdentical ? yes : no)\n\(coarse): \(comparison.containsCoarsenedRegions ? yes : no)\n\n")

        switch style {
        case .inline:
            output.append(language == .de ? "INLINE-ANSICHT\n" : "INLINE VIEW\n")
            try append(comparison.inlineChanges, to: &output) { change in
                switch change.kind {
                case .unchanged: change.text
                case .removed: "[-\(change.text)-]"
                case .added: "[+\(change.text)+]"
                }
            }
        case .split:
            output.append(language == .de ? "VERSION A (Entferntes in [- -])\n" : "VERSION A (removed text in [- -])\n")
            try append(comparison.leftChanges, to: &output) { change in
                change.kind == .removed ? "[-\(change.text)-]" : change.text
            }
            output.append(language == .de ? "\n\nVERSION B (Hinzugefügtes in [+ +])\n" : "\n\nVERSION B (added text in [+ +])\n")
            try append(comparison.rightChanges, to: &output) { change in
                change.kind == .added ? "[+\(change.text)+]" : change.text
            }
        }

        if output.wasTruncated { output.appendReserved(truncationMarker) }
        let text = String(decoding: output.data, as: UTF8.self)
        return NativePDFComparisonReport(
            text: text,
            wasTruncated: output.wasTruncated,
            byteCount: output.data.count
        )
    }

    private static func append(
        _ changes: [NativePDFTextChange],
        to output: inout BoundedPDFReportData,
        transform: (NativePDFTextChange) -> String
    ) throws {
        for (index, change) in changes.enumerated() {
            if index.isMultiple(of: 128) { try Task.checkCancellation() }
            guard output.append(transform(change)) else { return }
        }
    }
}

private struct BoundedPDFReportData {
    let maximumBytes: Int
    let reservedFinalBytes: Int
    private(set) var data = Data()
    private(set) var wasTruncated = false

    init(maximumBytes: Int, reservedFinalBytes: Int) {
        self.maximumBytes = maximumBytes
        self.reservedFinalBytes = min(maximumBytes, max(0, reservedFinalBytes))
        data.reserveCapacity(min(maximumBytes, 64 * 1_024))
    }

    @discardableResult
    mutating func append(_ value: String) -> Bool {
        guard !wasTruncated else { return false }
        let bodyLimit = maximumBytes - reservedFinalBytes
        guard data.count < bodyLimit else {
            wasTruncated = true
            return false
        }
        let remaining = bodyLimit - data.count
        let bytes = value.utf8
        if bytes.count <= remaining {
            data.append(contentsOf: bytes)
            return true
        }

        var prefix = Data(bytes.prefix(remaining))
        while !prefix.isEmpty, String(data: prefix, encoding: .utf8) == nil {
            prefix.removeLast()
        }
        data.append(prefix)
        wasTruncated = true
        return false
    }

    mutating func appendReserved(_ value: String) {
        let available = maximumBytes - data.count
        data.append(contentsOf: value.utf8.prefix(available))
    }
}

public extension NativePDFProcessor {
    /// Reads only bounded, staged PDF structure so the page-plan UI can present an exact
    /// identity plan before a separate, explicit edit action.
    static func inspectPageCount(_ inputURL: URL) async throws -> Int {
        let worker = Task.detached(priority: .userInitiated) {
            let staged = try NativePDFInputSession(
                inputURLs: [inputURL],
                maximumPerFileBytes: NativePDFLimits.maximumInputBytes,
                maximumTotalBytes: NativePDFLimits.maximumInputBytes
            )
            defer { staged.remove() }
            try Task.checkCancellation()
            guard let document = PDFDocument(url: staged.urls[0]) else {
                throw NativePDFProcessingError.invalidPDF
            }
            guard !document.isEncrypted, !document.isLocked else {
                throw NativePDFProcessingError.encryptedPDF
            }
            guard document.pageCount > 0 else { throw NativePDFProcessingError.emptyPDF }
            guard document.pageCount <= NativePDFLimits.maximumPageCount else {
                throw NativePDFProcessingError.pageLimitExceeded(maximumPages: NativePDFLimits.maximumPageCount)
            }
            return document.pageCount
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }
}

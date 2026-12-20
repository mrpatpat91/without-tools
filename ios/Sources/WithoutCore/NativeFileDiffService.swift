import Foundation
@preconcurrency import PDFKit

/// The native file-diff contract is intentionally smaller than the browser
/// catalog entry. It compares UTF-8 text and searchable PDFs only. In
/// particular, it does not unpack DOCX (a ZIP/XML container) or claim to
/// compare binary bytes, document layout, formatting, comments, or images.
public struct NativeFileDiffLimits: Sendable, Equatable {
    public var maximumBytesPerSource: UInt64
    public var maximumCombinedBytes: UInt64
    public var maximumPlainTextBytes: UInt64
    public var maximumExtractedCharacters: Int

    public init(
        maximumBytesPerSource: UInt64,
        maximumCombinedBytes: UInt64,
        maximumPlainTextBytes: UInt64,
        maximumExtractedCharacters: Int
    ) {
        self.maximumBytesPerSource = maximumBytesPerSource
        self.maximumCombinedBytes = maximumCombinedBytes
        self.maximumPlainTextBytes = maximumPlainTextBytes
        self.maximumExtractedCharacters = maximumExtractedCharacters
    }

    /// PDFs are staged before PDFKit reads them. Plain text has a deliberately
    /// smaller cap because decoding it creates a second in-memory Unicode view.
    public static let production = NativeFileDiffLimits(
        maximumBytesPerSource: 100 * 1_048_576,
        maximumCombinedBytes: 200 * 1_048_576,
        maximumPlainTextBytes: 16 * 1_048_576,
        maximumExtractedCharacters: 8_000_000
    )
}

public enum NativeFileDiffInputFormat: String, Sendable, Hashable {
    case utf8Text
    case pdfText
}

public enum NativeFileDiffReportStyle: String, Sendable, CaseIterable, Hashable {
    case inline
    case split
}

public enum NativeFileDiffLanguage: String, Sendable, CaseIterable, Hashable {
    case de
    case en
}

public struct NativeFileDiffResult: Sendable {
    public let leftFormat: NativeFileDiffInputFormat
    public let rightFormat: NativeFileDiffInputFormat
    public let comparison: NativePDFTextComparison
    public let reportURL: URL
    public let reportWasTruncated: Bool
    public let reportByteCount: Int

    public func remove() {
        TemporaryFiles.remove(reportURL)
    }
}

public enum NativeFileDiffError: Error, LocalizedError, Equatable, Sendable {
    case invalidInputCount
    case unsupportedFormat
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case textInputTooLarge(maximumBytes: UInt64)
    case unreadable
    case inputChanged
    case unsupportedTextEncoding
    case invalidPDF
    case encryptedPDF
    case emptyPDF
    case noSearchableText
    case pageLimitExceeded(maximumPages: Int)
    case textLimitExceeded(maximumCharacters: Int)
    case comparisonTooLarge(maximumTokens: Int)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case .invalidInputCount:
            "Choose exactly two files."
        case .unsupportedFormat:
            "This native comparison supports UTF-8 text and searchable PDF files only."
        case let .inputTooLarge(maximumBytes):
            "A selected file exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .totalInputTooLarge(maximumBytes):
            "The selected files exceed the combined local \(maximumBytes / 1_048_576) MB safety limit."
        case let .textInputTooLarge(maximumBytes):
            "A plain-text file exceeds this native tool's \(maximumBytes / 1_048_576) MB decoding limit."
        case .unreadable:
            "A selected file could not be read safely."
        case .inputChanged:
            "A selected file changed while it was being read. Choose it again and retry."
        case .unsupportedTextEncoding:
            "This native comparison supports UTF-8 text only."
        case .invalidPDF:
            "A selected PDF could not be read."
        case .encryptedPDF:
            "Password-protected PDFs are not supported by this comparison."
        case .emptyPDF:
            "A selected PDF contains no pages."
        case .noSearchableText:
            "A selected PDF contains no searchable text. Run text recognition first."
        case let .pageLimitExceeded(maximumPages):
            "A selected PDF exceeds the local \(maximumPages)-page safety limit."
        case let .textLimitExceeded(maximumCharacters):
            "The readable text exceeds the local \(maximumCharacters)-character safety limit."
        case let .comparisonTooLarge(maximumTokens):
            "The readable text exceeds the local \(maximumTokens)-token comparison limit."
        case .outputFailed:
            "The local comparison report could not be created."
        }
    }
}

public enum NativeFileDiffService {
    private static let textExtensions: Set<String> = [
        "txt", "text", "md", "markdown", "csv", "tsv", "log", "json", "xml",
        "html", "htm", "css", "js", "mjs", "ts",
    ]

    public static func compare(
        _ inputURLs: [URL],
        style: NativeFileDiffReportStyle = .inline,
        language: NativeFileDiffLanguage = .en,
        limits: NativeFileDiffLimits = .production
    ) async throws -> NativeFileDiffResult {
        guard inputURLs.count == 2 else { throw NativeFileDiffError.invalidInputCount }
        let worker = Task.detached(priority: .userInitiated) {
            try compareSynchronously(inputURLs, limits: limits)
        }
        let payload = try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
        try Task.checkCancellation()
        let report = try await NativeFileDiffReportBuilder.make(
            from: payload.comparison,
            style: style,
            language: language
        )
        try Task.checkCancellation()
        let reportURL: URL
        do {
            reportURL = try TemporaryFiles.write(
                Data(report.text.utf8),
                filename: "without-file-text-comparison.txt"
            )
        } catch {
            throw NativeFileDiffError.outputFailed
        }
        do {
            try Task.checkCancellation()
        } catch {
            TemporaryFiles.remove(reportURL)
            throw error
        }
        return NativeFileDiffResult(
            leftFormat: payload.left.format,
            rightFormat: payload.right.format,
            comparison: payload.comparison,
            reportURL: reportURL,
            reportWasTruncated: report.wasTruncated,
            reportByteCount: report.byteCount
        )
    }

    private static func compareSynchronously(
        _ inputURLs: [URL],
        limits: NativeFileDiffLimits
    ) throws -> ComparisonPayload {
        guard limits.maximumBytesPerSource > 0,
              limits.maximumCombinedBytes >= limits.maximumBytesPerSource,
              limits.maximumPlainTextBytes > 0,
              limits.maximumPlainTextBytes <= limits.maximumBytesPerSource,
              limits.maximumPlainTextBytes <= UInt64(Int.max),
              limits.maximumExtractedCharacters > 0 else {
            throw NativeFileDiffError.unreadable
        }
        try Task.checkCancellation()
        let descriptors = try inputURLs.map { try descriptor(for: $0, limits: limits) }
        guard descriptors[0].byteCount <= limits.maximumCombinedBytes,
              descriptors[1].byteCount <= limits.maximumCombinedBytes - descriptors[0].byteCount else {
            throw NativeFileDiffError.totalInputTooLarge(maximumBytes: limits.maximumCombinedBytes)
        }
        let left = try read(descriptors[0], limits: limits)
        let right = try read(descriptors[1], limits: limits)
        guard left.byteCount <= limits.maximumCombinedBytes,
              right.byteCount <= limits.maximumCombinedBytes - left.byteCount else {
            throw NativeFileDiffError.totalInputTooLarge(maximumBytes: limits.maximumCombinedBytes)
        }
        let comparison: NativePDFTextComparison
        do {
            comparison = try NativePDFProcessor.compareExtractedText(left.text, right.text)
        } catch let error as NativePDFTextComparisonError {
            switch error {
            case let .tooManyTokens(maximumPerDocument):
                throw NativeFileDiffError.comparisonTooLarge(maximumTokens: maximumPerDocument)
            }
        }
        return ComparisonPayload(left: left, right: right, comparison: comparison)
    }

    private static func descriptor(for url: URL, limits: NativeFileDiffLimits) throws -> InputDescriptor {
        let extensionValue = url.pathExtension.lowercased()
        let inspected: (byteCount: UInt64, hasPDFHeader: Bool) = try SecurityScopedFileAccess.withAccess(to: url) {
            do {
                guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                    throw NativeFileDiffError.unreadable
                }
                let handle = try FileHandle(forReadingFrom: url)
                defer { try? handle.close() }
                let byteCount = try handle.seekToEnd()
                guard byteCount <= limits.maximumBytesPerSource else {
                    throw NativeFileDiffError.inputTooLarge(maximumBytes: limits.maximumBytesPerSource)
                }
                try handle.seek(toOffset: 0)
                let prefix = try handle.read(upToCount: 1_024) ?? Data()
                return (byteCount, prefix.range(of: Data("%PDF-".utf8)) != nil)
            } catch let error as NativeFileDiffError {
                throw error
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                throw NativeFileDiffError.unreadable
            }
        }

        let format: NativeFileDiffInputFormat
        if inspected.hasPDFHeader {
            format = .pdfText
        } else if extensionValue == "pdf" {
            throw NativeFileDiffError.invalidPDF
        } else if textExtensions.contains(extensionValue) {
            format = .utf8Text
        } else {
            throw NativeFileDiffError.unsupportedFormat
        }
        if format == .utf8Text, inspected.byteCount > limits.maximumPlainTextBytes {
            throw NativeFileDiffError.textInputTooLarge(maximumBytes: limits.maximumPlainTextBytes)
        }
        return InputDescriptor(url: url, format: format, byteCount: inspected.byteCount)
    }

    private static func read(
        _ descriptor: InputDescriptor,
        limits: NativeFileDiffLimits
    ) throws -> ReadableInput {
        switch descriptor.format {
        case .utf8Text:
            let value = try readUTF8Text(descriptor, limits: limits)
            return ReadableInput(
                format: .utf8Text,
                text: value.text,
                byteCount: value.byteCount
            )
        case .pdfText:
            let value = try readPDFText(descriptor, limits: limits)
            return ReadableInput(
                format: .pdfText,
                text: value.text,
                byteCount: value.byteCount
            )
        }
    }

    private static func readUTF8Text(
        _ descriptor: InputDescriptor,
        limits: NativeFileDiffLimits
    ) throws -> (text: String, byteCount: UInt64) {
        let data: Data = try SecurityScopedFileAccess.withAccess(to: descriptor.url) {
            let handle: FileHandle
            do {
                handle = try FileHandle(forReadingFrom: descriptor.url)
            } catch {
                throw NativeFileDiffError.unreadable
            }
            defer { try? handle.close() }
            var data = Data()
            data.reserveCapacity(Int(descriptor.byteCount))
            do {
                while let chunk = try handle.read(upToCount: 1_048_576), !chunk.isEmpty {
                    try Task.checkCancellation()
                    guard UInt64(chunk.count) <= limits.maximumPlainTextBytes - UInt64(data.count) else {
                        throw NativeFileDiffError.textInputTooLarge(maximumBytes: limits.maximumPlainTextBytes)
                    }
                    data.append(chunk)
                }
                let finalSize = try handle.offset()
                guard finalSize == UInt64(data.count), finalSize == descriptor.byteCount else {
                    throw NativeFileDiffError.inputChanged
                }
                return data
            } catch let error as NativeFileDiffError {
                throw error
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                throw NativeFileDiffError.unreadable
            }
        }
        guard data.count <= Int(limits.maximumPlainTextBytes),
              let decoded = String(data: data, encoding: .utf8) else {
            throw NativeFileDiffError.unsupportedTextEncoding
        }
        let text = decoded.hasPrefix("\u{FEFF}") ? String(decoded.dropFirst()) : decoded
        guard !text.unicodeScalars.contains(where: { scalar in
            scalar.value == 0 || (scalar.value < 0x20 && scalar != "\t" && scalar != "\n" && scalar != "\r")
        }) else {
            throw NativeFileDiffError.unsupportedTextEncoding
        }
        guard text.count <= limits.maximumExtractedCharacters else {
            throw NativeFileDiffError.textLimitExceeded(maximumCharacters: limits.maximumExtractedCharacters)
        }
        return (normalizedText(text), UInt64(data.count))
    }

    private static func readPDFText(
        _ descriptor: InputDescriptor,
        limits: NativeFileDiffLimits
    ) throws -> (text: String, byteCount: UInt64) {
        let staged: NativePDFInputSession
        do {
            staged = try NativePDFInputSession(
                inputURLs: [descriptor.url],
                maximumPerFileBytes: limits.maximumBytesPerSource,
                maximumTotalBytes: limits.maximumBytesPerSource
            )
        } catch let error as NativePDFProcessingError {
            switch error {
            case let .inputTooLarge(maximumBytes), let .totalInputTooLarge(maximumBytes):
                throw NativeFileDiffError.inputTooLarge(maximumBytes: maximumBytes)
            case .invalidPDF:
                throw NativeFileDiffError.invalidPDF
            default:
                throw NativeFileDiffError.unreadable
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeFileDiffError.unreadable
        }
        defer { staged.remove() }
        try Task.checkCancellation()
        guard staged.totalBytes == descriptor.byteCount else { throw NativeFileDiffError.inputChanged }
        guard let document = PDFDocument(url: staged.urls[0]) else { throw NativeFileDiffError.invalidPDF }
        guard !document.isEncrypted, !document.isLocked else { throw NativeFileDiffError.encryptedPDF }
        guard document.pageCount > 0 else { throw NativeFileDiffError.emptyPDF }
        guard document.pageCount <= NativePDFLimits.maximumPageCount else {
            throw NativeFileDiffError.pageLimitExceeded(maximumPages: NativePDFLimits.maximumPageCount)
        }
        var result = ""
        result.reserveCapacity(min(limits.maximumExtractedCharacters, 64 * 1_024))
        var resultCharacterCount = 0
        for pageIndex in 0..<document.pageCount {
            try Task.checkCancellation()
            guard let page = document.page(at: pageIndex) else { throw NativeFileDiffError.invalidPDF }
            let text = normalizedText(page.string ?? "")
            let separatorCharacters = !result.isEmpty && !text.isEmpty ? 2 : 0
            let textCharacterCount = text.count
            guard resultCharacterCount <= limits.maximumExtractedCharacters - separatorCharacters,
                  textCharacterCount <= limits.maximumExtractedCharacters - resultCharacterCount - separatorCharacters else {
                throw NativeFileDiffError.textLimitExceeded(maximumCharacters: limits.maximumExtractedCharacters)
            }
            if separatorCharacters > 0 {
                result.append("\n\n")
                resultCharacterCount += separatorCharacters
            }
            result.append(text)
            resultCharacterCount += textCharacterCount
        }
        guard !result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw NativeFileDiffError.noSearchableText
        }
        return (result, staged.totalBytes)
    }

    private static func normalizedText(_ text: String) -> String {
        text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "\u{00a0}", with: " ")
            .replacingOccurrences(of: "\u{2007}", with: " ")
            .replacingOccurrences(of: "\u{202f}", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private struct InputDescriptor: Sendable {
        let url: URL
        let format: NativeFileDiffInputFormat
        let byteCount: UInt64
    }

    private struct ReadableInput: Sendable {
        let format: NativeFileDiffInputFormat
        let text: String
        let byteCount: UInt64
    }

    private struct ComparisonPayload: Sendable {
        let left: ReadableInput
        let right: ReadableInput
        let comparison: NativePDFTextComparison
    }
}

public struct NativeFileDiffReport: Sendable, Hashable {
    public let text: String
    public let wasTruncated: Bool
    public let byteCount: Int
}

public enum NativeFileDiffReportBuilder {
    public static let maximumUTF8Bytes = 4 * 1_048_576

    public static func make(
        from comparison: NativePDFTextComparison,
        style: NativeFileDiffReportStyle,
        language: NativeFileDiffLanguage,
        maximumBytes: Int = maximumUTF8Bytes
    ) async throws -> NativeFileDiffReport {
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
        style: NativeFileDiffReportStyle,
        language: NativeFileDiffLanguage,
        maximumBytes: Int
    ) throws -> NativeFileDiffReport {
        guard maximumBytes > 0, maximumBytes <= maximumUTF8Bytes else {
            throw NativeFileDiffError.outputFailed
        }
        let truncationMarker = language == .de
            ? "\n\n[Bericht am lokalen 4-MB-Limit gekürzt.]\n"
            : "\n\n[Report truncated at the local 4 MB limit.]\n"
        var output = BoundedFileDiffReportData(
            maximumBytes: maximumBytes,
            reservedFinalBytes: truncationMarker.utf8.count
        )
        let labels = labels(for: language)
        output.append("\(labels.title)\n\(labels.added): \(comparison.addedBlockCount)\n\(labels.removed): \(comparison.removedBlockCount)\n\(labels.identical): \(comparison.isIdentical ? labels.yes : labels.no)\n\(labels.coarse): \(comparison.containsCoarsenedRegions ? labels.yes : labels.no)\n\n")
        switch style {
        case .inline:
            output.append(labels.inlineHeading + "\n")
            try append(comparison.inlineChanges, to: &output) { change in
                switch change.kind {
                case .unchanged: change.text
                case .removed: "[-\(change.text)-]"
                case .added: "[+\(change.text)+]"
                }
            }
        case .split:
            output.append(labels.leftHeading + "\n")
            try append(comparison.leftChanges, to: &output) { change in
                change.kind == .removed ? "[-\(change.text)-]" : change.text
            }
            output.append("\n\n" + labels.rightHeading + "\n")
            try append(comparison.rightChanges, to: &output) { change in
                change.kind == .added ? "[+\(change.text)+]" : change.text
            }
        }
        if output.wasTruncated { output.appendReserved(truncationMarker) }
        return NativeFileDiffReport(
            text: String(decoding: output.data, as: UTF8.self),
            wasTruncated: output.wasTruncated,
            byteCount: output.data.count
        )
    }

    private static func append(
        _ changes: [NativePDFTextChange],
        to output: inout BoundedFileDiffReportData,
        transform: (NativePDFTextChange) -> String
    ) throws {
        for (index, change) in changes.enumerated() {
            if index.isMultiple(of: 128) { try Task.checkCancellation() }
            guard output.append(transform(change)) else { return }
        }
    }

    private static func labels(for language: NativeFileDiffLanguage) -> (
        title: String, added: String, removed: String, identical: String, coarse: String,
        yes: String, no: String, inlineHeading: String, leftHeading: String, rightHeading: String
    ) {
        switch language {
        case .de:
            ("Datei-Textvergleich", "Hinzugefügte Blöcke", "Entfernte Blöcke", "Identisch", "Grobe Bereiche", "ja", "nein", "INLINE-ANSICHT", "VERSION A (Entferntes in [- -])", "VERSION B (Hinzugefügtes in [+ +])")
        case .en:
            ("File text comparison", "Added blocks", "Removed blocks", "Identical", "Coarsened regions", "yes", "no", "INLINE VIEW", "VERSION A (removed text in [- -])", "VERSION B (added text in [+ +])")
        }
    }
}

private struct BoundedFileDiffReportData {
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
        if value.utf8.count <= remaining {
            data.append(contentsOf: value.utf8)
            return true
        }
        var prefix = Data(value.utf8.prefix(remaining))
        while !prefix.isEmpty, String(data: prefix, encoding: .utf8) == nil {
            prefix.removeLast()
        }
        data.append(prefix)
        wasTruncated = true
        return false
    }

    mutating func appendReserved(_ value: String) {
        data.append(contentsOf: value.utf8.prefix(maximumBytes - data.count))
    }
}

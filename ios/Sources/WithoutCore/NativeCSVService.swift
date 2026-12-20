import Foundation

/// A deliberately narrow, streaming CSV reader. It accepts UTF-8 CSV with an
/// optional UTF-8 BOM, RFC 4180-style quoting, LF or CRLF line endings, and
/// comma, semicolon, tab, or pipe delimiters. It does not claim to open XLSX,
/// arbitrary encodings, SQL, or pivots.
public struct NativeCSVLimits: Sendable, Equatable {
    public var maximumInputBytes: UInt64
    public var maximumRows: Int
    public var maximumColumns: Int
    public var maximumCellBytes: Int
    public var maximumRecordBytes: Int
    public var maximumPreviewRows: Int
    public var maximumPreviewCellCharacters: Int
    public var maximumOutputBytes: UInt64

    public init(
        maximumInputBytes: UInt64,
        maximumRows: Int,
        maximumColumns: Int,
        maximumCellBytes: Int,
        maximumRecordBytes: Int,
        maximumPreviewRows: Int,
        maximumPreviewCellCharacters: Int,
        maximumOutputBytes: UInt64
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumRows = maximumRows
        self.maximumColumns = maximumColumns
        self.maximumCellBytes = maximumCellBytes
        self.maximumRecordBytes = maximumRecordBytes
        self.maximumPreviewRows = maximumPreviewRows
        self.maximumPreviewCellCharacters = maximumPreviewCellCharacters
        self.maximumOutputBytes = maximumOutputBytes
    }

    /// The native implementation streams the selected file and keeps only a
    /// bounded sample plus column aggregates in memory. Its limits are an
    /// independent native contract and are shown directly in the native UI.
    public static let production = NativeCSVLimits(
        maximumInputBytes: 128 * 1_048_576,
        maximumRows: 500_000,
        maximumColumns: 256,
        maximumCellBytes: 64 * 1_024,
        maximumRecordBytes: 1 * 1_048_576,
        maximumPreviewRows: 30,
        maximumPreviewCellCharacters: 160,
        maximumOutputBytes: 64 * 1_048_576
    )

    public static let maximumHeaderCharacters = 256
    public static let maximumPreviewColumns = 20
}

public enum NativeCSVDelimiter: String, Sendable, CaseIterable, Equatable, Hashable {
    case automatic
    case comma
    case semicolon
    case tab
    case pipe

    fileprivate var byte: UInt8? {
        switch self {
        case .automatic: nil
        case .comma: 0x2C
        case .semicolon: 0x3B
        case .tab: 0x09
        case .pipe: 0x7C
        }
    }

    public var displayName: String {
        switch self {
        case .automatic: "Automatic"
        case .comma: "Comma"
        case .semicolon: "Semicolon"
        case .tab: "Tab"
        case .pipe: "Pipe"
        }
    }
}

public struct NativeCSVFilter: Sendable, Equatable {
    public let columnName: String
    public let contains: String

    public init(columnName: String, contains: String) {
        self.columnName = columnName
        self.contains = contains
    }
}

public struct NativeCSVAnalysisRequest: Sendable, Equatable {
    public let delimiter: NativeCSVDelimiter
    public let filter: NativeCSVFilter?

    public init(delimiter: NativeCSVDelimiter = .automatic, filter: NativeCSVFilter? = nil) {
        self.delimiter = delimiter
        self.filter = filter
    }
}

public struct NativeCSVColumnSummary: Sendable, Equatable {
    public let name: String
    public let nonEmptyCount: Int
    public let numericCount: Int
    public let minimum: Double?
    public let maximum: Double?
}

public struct NativeCSVAnalysis: Sendable {
    public let sourceByteCount: UInt64
    public let delimiter: NativeCSVDelimiter
    /// Data rows only; the header is not counted as a data row.
    public let rowCount: Int
    public let headers: [String]
    public let columns: [NativeCSVColumnSummary]
    public let previewRows: [[String]]
    public let reportURL: URL
    public let filteredCSVURL: URL?
    public let filteredRowCount: Int?
}

public enum NativeCSVError: Error, LocalizedError, Equatable, Sendable {
    case inputTooLarge(maximumBytes: UInt64)
    case unreadable
    case unsupportedEncoding
    case malformedUTF8
    case malformedCSV(reason: String)
    case recordTooLarge(maximumBytes: Int)
    case cellTooLarge(maximumBytes: Int)
    case tooManyRows(maximum: Int)
    case tooManyColumns(maximum: Int)
    case missingHeader
    case headerTooLong(maximumCharacters: Int)
    case duplicateHeader(String)
    case inconsistentColumns(row: Int, expected: Int, actual: Int)
    case unknownFilterColumn(String)
    case invalidFilter
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case let .inputTooLarge(maximumBytes):
            "The CSV exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .unreadable:
            "The CSV file could not be read."
        case .unsupportedEncoding:
            "This native CSV analysis supports UTF-8 text only (an optional UTF-8 BOM is allowed)."
        case .malformedUTF8:
            "The CSV is not valid UTF-8 text."
        case let .malformedCSV(reason):
            "The CSV has malformed quoting or line endings: \(reason)"
        case let .recordTooLarge(maximumBytes):
            "One CSV row exceeds the local \(maximumBytes / 1_024) KB safety limit."
        case let .cellTooLarge(maximumBytes):
            "One CSV cell exceeds the local \(maximumBytes / 1_024) KB safety limit."
        case let .tooManyRows(maximum):
            "The CSV has more than \(maximum) data rows."
        case let .tooManyColumns(maximum):
            "The CSV has more than \(maximum) columns."
        case .missingHeader:
            "The first CSV row must contain a non-empty header for every column."
        case let .headerTooLong(maximumCharacters):
            "A CSV header exceeds the local \(maximumCharacters)-character limit."
        case let .duplicateHeader(value):
            "The CSV header \"\(value)\" appears more than once."
        case let .inconsistentColumns(row, expected, actual):
            "CSV row \(row) has \(actual) columns; the header has \(expected)."
        case let .unknownFilterColumn(value):
            "No header exactly matches the filter column \"\(value)\"."
        case .invalidFilter:
            "Enter both a header name and text to filter for."
        case let .outputTooLarge(maximumBytes):
            "The filtered CSV would exceed the local \(maximumBytes / 1_048_576) MB output limit."
        case .outputFailed:
            "The local CSV result could not be written."
        }
    }
}

public enum NativeCSVService {
    private static let chunkSize = 64 * 1_024
    private static let maximumFilterCharacters = 256

    public static func analyze(
        at url: URL,
        request: NativeCSVAnalysisRequest = NativeCSVAnalysisRequest(),
        limits: NativeCSVLimits = .production
    ) async throws -> NativeCSVAnalysis {
        let worker = Task.detached(priority: .userInitiated) {
            try analyzeSynchronously(at: url, request: request, limits: limits)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func removeOutput(containing analysis: NativeCSVAnalysis) {
        TemporaryFiles.remove(analysis.reportURL)
        if let filteredCSVURL = analysis.filteredCSVURL {
            TemporaryFiles.remove(filteredCSVURL)
        }
    }

    private static func analyzeSynchronously(
        at url: URL,
        request: NativeCSVAnalysisRequest,
        limits: NativeCSVLimits
    ) throws -> NativeCSVAnalysis {
        guard limits.maximumInputBytes > 0,
              limits.maximumRows > 0,
              limits.maximumColumns > 0,
              limits.maximumCellBytes > 0,
              limits.maximumRecordBytes >= limits.maximumCellBytes,
              limits.maximumOutputBytes > 0 else {
            throw NativeCSVError.unreadable
        }
        try Task.checkCancellation()
        return try SecurityScopedFileAccess.withAccess(to: url) {
            let sourceSize = try validatedFileSize(at: url, maximumBytes: limits.maximumInputBytes)
            let bomLength = try utf8BOMLength(at: url)
            let firstRecord = try readFirstRecord(at: url, skipBytes: bomLength, limits: limits)
            let delimiterByte = request.delimiter.byte ?? detectDelimiter(in: firstRecord, limits: limits)
            let selectedDelimiter = delimiter(for: delimiterByte)

            var headers: [String] = []
            var summaries: [MutableColumnSummary] = []
            var previewRows: [[String]] = []
            var dataRowCount = 0
            var filterColumnIndex: Int?
            var output: CSVFilteredOutput?

            let filter = try validateFilter(request.filter)
            let parser = CSVByteParser(delimiter: delimiterByte, limits: limits) { fields in
                try Task.checkCancellation()
                let row = try decode(fields)
                if headers.isEmpty {
                    headers = try validatedHeaders(row, maximumColumns: limits.maximumColumns)
                    summaries = headers.map { _ in MutableColumnSummary() }
                    if let filter {
                        guard let index = headers.firstIndex(of: filter.columnName) else {
                            throw NativeCSVError.unknownFilterColumn(filter.columnName)
                        }
                        filterColumnIndex = index
                        output = try CSVFilteredOutput(
                            headers: headers,
                            maximumBytes: limits.maximumOutputBytes
                        )
                    }
                    return
                }

                guard row.count == headers.count else {
                    throw NativeCSVError.inconsistentColumns(
                        row: dataRowCount + 2,
                        expected: headers.count,
                        actual: row.count
                    )
                }
                guard dataRowCount < limits.maximumRows else {
                    throw NativeCSVError.tooManyRows(maximum: limits.maximumRows)
                }
                dataRowCount += 1
                for (index, value) in row.enumerated() {
                    summaries[index].observe(value)
                }
                if previewRows.count < limits.maximumPreviewRows {
                    previewRows.append(row.prefix(NativeCSVLimits.maximumPreviewColumns).map {
                        preview($0, maximumCharacters: limits.maximumPreviewCellCharacters)
                    })
                }
                if let filter, let filterColumnIndex, row[filterColumnIndex].localizedCaseInsensitiveContains(filter.contains) {
                    try output?.append(row)
                }
            }

            var filteredURL: URL?
            var reportURL: URL?
            do {
                try parseFile(at: url, skipBytes: bomLength, parser: parser, limits: limits)
                try parser.finish()
                guard !headers.isEmpty else { throw NativeCSVError.missingHeader }
                filteredURL = try output?.finish()
                reportURL = try writeReport(
                    sourceName: url.deletingPathExtension().lastPathComponent,
                    sourceBytes: sourceSize,
                    delimiter: selectedDelimiter,
                    rowCount: dataRowCount,
                    columns: zip(headers, summaries).map { header, summary in
                        NativeCSVColumnSummary(
                            name: header,
                            nonEmptyCount: summary.nonEmptyCount,
                            numericCount: summary.numericCount,
                            minimum: summary.minimum,
                            maximum: summary.maximum
                        )
                    },
                    filteredRowCount: output?.rowCount
                )
                guard let reportURL else { throw NativeCSVError.outputFailed }
                let result = NativeCSVAnalysis(
                    sourceByteCount: sourceSize,
                    delimiter: selectedDelimiter,
                    rowCount: dataRowCount,
                    headers: headers,
                    columns: zip(headers, summaries).map { header, summary in
                        NativeCSVColumnSummary(
                            name: header,
                            nonEmptyCount: summary.nonEmptyCount,
                            numericCount: summary.numericCount,
                            minimum: summary.minimum,
                            maximum: summary.maximum
                        )
                    },
                    previewRows: previewRows,
                    reportURL: reportURL,
                    filteredCSVURL: filteredURL,
                    filteredRowCount: output?.rowCount
                )
                return result
            } catch {
                output?.cancel()
                if let reportURL { TemporaryFiles.remove(reportURL) }
                if let filteredURL { TemporaryFiles.remove(filteredURL) }
                throw error
            }
        }
    }

    private static func validatedFileSize(at url: URL, maximumBytes: UInt64) throws -> UInt64 {
        do {
            guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                throw NativeCSVError.unreadable
            }
        } catch let error as NativeCSVError {
            throw error
        } catch {
            throw NativeCSVError.unreadable
        }
        let handle: FileHandle
        do {
            handle = try FileHandle(forReadingFrom: url)
        } catch {
            throw NativeCSVError.unreadable
        }
        defer { try? handle.close() }
        do {
            let count = try handle.seekToEnd()
            guard count <= maximumBytes else { throw NativeCSVError.inputTooLarge(maximumBytes: maximumBytes) }
            return count
        } catch let error as NativeCSVError {
            throw error
        } catch {
            throw NativeCSVError.unreadable
        }
    }

    private static func utf8BOMLength(at url: URL) throws -> Int {
        let handle: FileHandle
        do {
            handle = try FileHandle(forReadingFrom: url)
        } catch {
            throw NativeCSVError.unreadable
        }
        defer { try? handle.close() }
        do {
            let prefix = try handle.read(upToCount: 4) ?? Data()
            let bytes = Array(prefix)
            if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { return 3 }
            if bytes.starts(with: [0xFF, 0xFE]) || bytes.starts(with: [0xFE, 0xFF]) ||
                bytes.starts(with: [0xFF, 0xFE, 0x00, 0x00]) || bytes.starts(with: [0x00, 0x00, 0xFE, 0xFF]) {
                throw NativeCSVError.unsupportedEncoding
            }
            return 0
        } catch let error as NativeCSVError {
            throw error
        } catch {
            throw NativeCSVError.unreadable
        }
    }

    private static func readFirstRecord(
        at url: URL,
        skipBytes: Int,
        limits: NativeCSVLimits
    ) throws -> [UInt8] {
        let handle: FileHandle
        do {
            handle = try FileHandle(forReadingFrom: url)
            try handle.seek(toOffset: UInt64(skipBytes))
        } catch {
            throw NativeCSVError.unreadable
        }
        defer { try? handle.close() }

        var record: [UInt8] = []
        var quoted = false
        var afterQuote = false
        var pendingCR = false
        do {
            while let chunk = try handle.read(upToCount: chunkSize), !chunk.isEmpty {
                for byte in chunk {
                    try Task.checkCancellation()
                    guard record.count < limits.maximumRecordBytes else {
                        throw NativeCSVError.recordTooLarge(maximumBytes: limits.maximumRecordBytes)
                    }
                    if pendingCR {
                        guard byte == 0x0A else {
                            throw NativeCSVError.malformedCSV(reason: "a carriage return is not followed by a line feed")
                        }
                        record.append(byte)
                        pendingCR = false
                        if !quoted {
                            record.removeLast(2)
                            return record
                        }
                        continue
                    }
                    if quoted {
                        record.append(byte)
                        if afterQuote {
                            if byte == 0x22 {
                                afterQuote = false
                            } else {
                                quoted = false
                                afterQuote = false
                                if byte == 0x0A {
                                    record.removeLast()
                                    return record
                                }
                                if byte == 0x0D {
                                    pendingCR = true
                                }
                            }
                        } else if byte == 0x22 {
                            afterQuote = true
                        } else if byte == 0x0D {
                            pendingCR = true
                        }
                        continue
                    }
                    if byte == 0x22 {
                        record.append(byte)
                        quoted = true
                    } else if byte == 0x0A {
                        return record
                    } else if byte == 0x0D {
                        record.append(byte)
                        pendingCR = true
                    } else {
                        record.append(byte)
                    }
                }
            }
            if pendingCR {
                throw NativeCSVError.malformedCSV(reason: "a carriage return is not followed by a line feed")
            }
            return record
        } catch let error as NativeCSVError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeCSVError.unreadable
        }
    }

    private static func detectDelimiter(in bytes: [UInt8], limits: NativeCSVLimits) -> UInt8 {
        let candidates: [UInt8] = [0x2C, 0x3B, 0x09, 0x7C]
        var best: (byte: UInt8, fields: Int)?
        for candidate in candidates {
            do {
                let fieldCount = try detectedFieldCount(in: bytes, delimiter: candidate, maximum: limits.maximumColumns)
                if best == nil || fieldCount > best!.fields {
                    best = (candidate, fieldCount)
                }
            } catch {
                continue
            }
        }
        return best?.byte ?? 0x2C
    }

    /// Counts the header fields without materialising every empty field. The
    /// result saturates one past the configured column limit, which makes an
    /// over-wide likely delimiter win detection and then fail explicitly in
    /// the real parser instead of being reinterpreted as a one-column file.
    private static func detectedFieldCount(
        in bytes: [UInt8],
        delimiter: UInt8,
        maximum: Int
    ) throws -> Int {
        enum State { case fieldStart, unquoted, quoted, afterQuote }
        var state = State.fieldStart
        var fields = 1
        let saturatedCount = maximum == .max ? Int.max : maximum + 1
        func increment(_ value: inout Int) {
            if value < saturatedCount { value += 1 }
        }
        for byte in bytes {
            switch state {
            case .fieldStart:
                if byte == delimiter {
                    increment(&fields)
                } else if byte == 0x22 {
                    state = .quoted
                } else if byte == 0x0A || byte == 0x0D {
                    throw NativeCSVError.malformedCSV(reason: "an unexpected line ending appears in the header")
                } else {
                    state = .unquoted
                }
            case .unquoted:
                if byte == delimiter {
                    increment(&fields)
                    state = .fieldStart
                } else if byte == 0x22 {
                    throw NativeCSVError.malformedCSV(reason: "a quote appears inside an unquoted header field")
                } else if byte == 0x0A || byte == 0x0D {
                    throw NativeCSVError.malformedCSV(reason: "an unexpected line ending appears in the header")
                }
            case .quoted:
                if byte == 0x22 { state = .afterQuote }
            case .afterQuote:
                if byte == 0x22 {
                    state = .quoted
                } else if byte == delimiter {
                    increment(&fields)
                    state = .fieldStart
                } else {
                    throw NativeCSVError.malformedCSV(reason: "characters follow a closing header quote")
                }
            }
        }
        guard state != .quoted else {
            throw NativeCSVError.malformedCSV(reason: "a quoted header field is not closed")
        }
        return fields
    }

    private static func delimiter(for byte: UInt8) -> NativeCSVDelimiter {
        switch byte {
        case 0x3B: .semicolon
        case 0x09: .tab
        case 0x7C: .pipe
        default: .comma
        }
    }

    private static func parseFile(
        at url: URL,
        skipBytes: Int,
        parser: CSVByteParser,
        limits: NativeCSVLimits
    ) throws {
        let handle: FileHandle
        do {
            handle = try FileHandle(forReadingFrom: url)
            try handle.seek(toOffset: UInt64(skipBytes))
        } catch {
            throw NativeCSVError.unreadable
        }
        defer { try? handle.close() }

        var total: UInt64 = UInt64(skipBytes)
        do {
            while let chunk = try handle.read(upToCount: chunkSize), !chunk.isEmpty {
                try Task.checkCancellation()
                guard UInt64(chunk.count) <= limits.maximumInputBytes - total else {
                    throw NativeCSVError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
                }
                total += UInt64(chunk.count)
                try parser.consume(chunk)
            }
        } catch let error as NativeCSVError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeCSVError.unreadable
        }
    }

    private static func decode(_ fields: [[UInt8]]) throws -> [String] {
        try fields.map { bytes in
            guard let value = String(bytes: bytes, encoding: .utf8) else {
                throw NativeCSVError.malformedUTF8
            }
            guard !value.unicodeScalars.contains(where: { $0.value == 0 }) else {
                throw NativeCSVError.malformedCSV(reason: "a cell contains a NUL character")
            }
            return value
        }
    }

    private static func validatedHeaders(_ values: [String], maximumColumns: Int) throws -> [String] {
        guard !values.isEmpty else { throw NativeCSVError.missingHeader }
        guard values.count <= maximumColumns else { throw NativeCSVError.tooManyColumns(maximum: maximumColumns) }
        var seen = Set<String>()
        for value in values {
            guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw NativeCSVError.missingHeader
            }
            guard value.count <= NativeCSVLimits.maximumHeaderCharacters else {
                throw NativeCSVError.headerTooLong(maximumCharacters: NativeCSVLimits.maximumHeaderCharacters)
            }
            guard seen.insert(value).inserted else { throw NativeCSVError.duplicateHeader(value) }
        }
        return values
    }

    private static func validateFilter(_ filter: NativeCSVFilter?) throws -> NativeCSVFilter? {
        guard let filter else { return nil }
        let header = filter.columnName.trimmingCharacters(in: .whitespacesAndNewlines)
        let contains = filter.contains.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !header.isEmpty, !contains.isEmpty,
              header.count <= maximumFilterCharacters, contains.count <= maximumFilterCharacters else {
            throw NativeCSVError.invalidFilter
        }
        return NativeCSVFilter(columnName: header, contains: contains)
    }

    private static func preview(_ value: String, maximumCharacters: Int) -> String {
        guard value.count > maximumCharacters else { return value }
        return String(value.prefix(maximumCharacters)) + "…"
    }

    private static func writeReport(
        sourceName: String,
        sourceBytes: UInt64,
        delimiter: NativeCSVDelimiter,
        rowCount: Int,
        columns: [NativeCSVColumnSummary],
        filteredRowCount: Int?
    ) throws -> URL {
        var lines = [
            "WITHOUT. local CSV analysis",
            "Source: \(TemporaryFiles.safeFilename(sourceName))",
            "Bytes: \(sourceBytes)",
            "Delimiter: \(delimiter.displayName)",
            "Data rows: \(rowCount)",
            "Columns: \(columns.count)",
        ]
        if let filteredRowCount { lines.append("Filtered rows: \(filteredRowCount)") }
        lines.append("")
        lines.append("Column\tNon-empty\tNumeric\tMinimum\tMaximum")
        for column in columns {
            let minimum = column.minimum.map { String($0) } ?? ""
            let maximum = column.maximum.map { String($0) } ?? ""
            lines.append("\(reportCell(column.name))\t\(column.nonEmptyCount)\t\(column.numericCount)\t\(minimum)\t\(maximum)")
        }
        guard let data = (lines.joined(separator: "\n") + "\n").data(using: .utf8) else {
            throw NativeCSVError.outputFailed
        }
        guard UInt64(data.count) <= 512 * 1_024 else { throw NativeCSVError.outputFailed }
        do {
            return try TemporaryFiles.write(data, filename: "without-csv-analysis.txt")
        } catch {
            throw NativeCSVError.outputFailed
        }
    }

    private static func reportCell(_ value: String) -> String {
        value.replacingOccurrences(of: "\t", with: " ").replacingOccurrences(of: "\n", with: " ")
    }
}

private struct MutableColumnSummary {
    var nonEmptyCount = 0
    var numericCount = 0
    var minimum: Double?
    var maximum: Double?

    mutating func observe(_ value: String) {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        nonEmptyCount += 1
        guard let numeric = strictFiniteCSVNumber(trimmed) else { return }
        numericCount += 1
        minimum = min(minimum ?? numeric, numeric)
        maximum = max(maximum ?? numeric, numeric)
    }

}

private func strictFiniteCSVNumber(_ value: String) -> Double? {
    var index = value.startIndex
    if index < value.endIndex, value[index] == "+" || value[index] == "-" { index = value.index(after: index) }
    var digitsBefore = 0
    while index < value.endIndex, value[index].isNumber { digitsBefore += 1; index = value.index(after: index) }
    var digitsAfter = 0
    if index < value.endIndex, value[index] == "." {
        index = value.index(after: index)
        while index < value.endIndex, value[index].isNumber { digitsAfter += 1; index = value.index(after: index) }
    }
    guard digitsBefore + digitsAfter > 0 else { return nil }
    if index < value.endIndex, value[index] == "e" || value[index] == "E" {
        index = value.index(after: index)
        if index < value.endIndex, value[index] == "+" || value[index] == "-" { index = value.index(after: index) }
        var exponentDigits = 0
        while index < value.endIndex, value[index].isNumber { exponentDigits += 1; index = value.index(after: index) }
        guard exponentDigits > 0 else { return nil }
    }
    guard index == value.endIndex, let number = Double(value), number.isFinite else { return nil }
    return number
}

private final class CSVByteParser {
    private enum State {
        case fieldStart
        case unquoted
        case quoted
        case quotedCR
        case afterQuote
        case recordCR
    }

    private let delimiter: UInt8
    private let limits: NativeCSVLimits
    private let onRecord: ([[UInt8]]) throws -> Void
    private var state: State = .fieldStart
    private var field: [UInt8] = []
    private var row: [[UInt8]] = []
    private var recordByteCount = 0
    private var completedRecords = 0

    init(delimiter: UInt8, limits: NativeCSVLimits, onRecord: @escaping ([[UInt8]]) throws -> Void) {
        self.delimiter = delimiter
        self.limits = limits
        self.onRecord = onRecord
    }

    func consume(_ data: Data) throws {
        for byte in data { try consume(byte) }
    }

    func finish() throws {
        switch state {
        case .quoted, .quotedCR:
            throw NativeCSVError.malformedCSV(reason: "a quoted field is not closed")
        case .recordCR:
            throw NativeCSVError.malformedCSV(reason: "a carriage return is not followed by a line feed")
        case .fieldStart where row.isEmpty && field.isEmpty:
            return
        default:
            try finishField()
            try finishRecord()
        }
    }

    private func consume(_ byte: UInt8) throws {
        switch state {
        case .fieldStart:
            if byte == delimiter { try finishField() }
            else if byte == 0x22 { state = .quoted; recordByteCount += 1 }
            else if byte == 0x0A { try finishField(); try finishRecord() }
            else if byte == 0x0D { try finishField(); state = .recordCR }
            else { try append(byte); state = .unquoted }
        case .unquoted:
            if byte == delimiter { try finishField(); state = .fieldStart }
            else if byte == 0x0A { try finishField(); try finishRecord() }
            else if byte == 0x0D { try finishField(); state = .recordCR }
            else if byte == 0x22 { throw NativeCSVError.malformedCSV(reason: "a quote appears inside an unquoted field") }
            else { try append(byte) }
        case .quoted:
            if byte == 0x22 { state = .afterQuote; recordByteCount += 1 }
            else if byte == 0x0D { try append(0x0A); state = .quotedCR }
            else { try append(byte) }
        case .quotedCR:
            guard byte == 0x0A else {
                throw NativeCSVError.malformedCSV(reason: "a quoted carriage return is not followed by a line feed")
            }
            state = .quoted
        case .afterQuote:
            if byte == 0x22 { try append(byte); state = .quoted }
            else if byte == delimiter { try finishField(); state = .fieldStart }
            else if byte == 0x0A { try finishField(); try finishRecord() }
            else if byte == 0x0D { try finishField(); state = .recordCR }
            else { throw NativeCSVError.malformedCSV(reason: "characters follow a closing quote") }
        case .recordCR:
            guard byte == 0x0A else {
                throw NativeCSVError.malformedCSV(reason: "a carriage return is not followed by a line feed")
            }
            try finishRecord()
        }
    }

    private func append(_ byte: UInt8) throws {
        guard field.count < limits.maximumCellBytes else {
            throw NativeCSVError.cellTooLarge(maximumBytes: limits.maximumCellBytes)
        }
        guard recordByteCount < limits.maximumRecordBytes else {
            throw NativeCSVError.recordTooLarge(maximumBytes: limits.maximumRecordBytes)
        }
        field.append(byte)
        recordByteCount += 1
    }

    private func finishField() throws {
        guard row.count < limits.maximumColumns else {
            throw NativeCSVError.tooManyColumns(maximum: limits.maximumColumns)
        }
        row.append(field)
        field.removeAll(keepingCapacity: true)
    }

    private func finishRecord() throws {
        completedRecords += 1
        try onRecord(row)
        row.removeAll(keepingCapacity: true)
        recordByteCount = 0
        state = .fieldStart
    }
}

private final class CSVFilteredOutput {
    private let directory: URL
    private let partialURL: URL
    private let finalURL: URL
    private let handle: FileHandle
    private let maximumBytes: UInt64
    private var byteCount: UInt64 = 0
    private(set) var rowCount = 0
    private var wroteHeader = false
    private var completed = false

    init(headers: [String], maximumBytes: UInt64) throws {
        self.maximumBytes = maximumBytes
        directory = TemporaryFiles.directory().appendingPathComponent(UUID().uuidString, isDirectory: true)
        partialURL = directory.appendingPathComponent("without-filtered.csv.partial")
        finalURL = directory.appendingPathComponent("without-filtered.csv")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: partialURL.path, contents: nil)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partialURL.path)
            #endif
            handle = try FileHandle(forWritingTo: partialURL)
            try append(headers)
        } catch let error as NativeCSVError {
            try? FileManager.default.removeItem(at: directory)
            throw error
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw NativeCSVError.outputFailed
        }
    }

    func append(_ values: [String]) throws {
        let bytes = Data(CSVFilteredOutput.serialize(values).utf8)
        guard UInt64(bytes.count) <= maximumBytes - byteCount else {
            throw NativeCSVError.outputTooLarge(maximumBytes: maximumBytes)
        }
        do {
            try handle.write(contentsOf: bytes)
            byteCount += UInt64(bytes.count)
            if wroteHeader {
                rowCount += 1
            } else {
                wroteHeader = true
            }
        } catch {
            throw NativeCSVError.outputFailed
        }
    }

    func finish() throws -> URL {
        do {
            try handle.close()
            try FileManager.default.moveItem(at: partialURL, to: finalURL)
            completed = true
            return finalURL
        } catch {
            cancel()
            throw NativeCSVError.outputFailed
        }
    }

    func cancel() {
        try? handle.close()
        guard !completed else { return }
        try? FileManager.default.removeItem(at: directory)
    }

    deinit { cancel() }

    private static func serialize(_ values: [String]) -> String {
        values.map { value in
            let safeValue = neutralizeSpreadsheetFormula(value)
            if safeValue.contains(",") || safeValue.contains("\"") || safeValue.contains("\n") || safeValue.contains("\r") {
                return "\"" + safeValue.replacingOccurrences(of: "\"", with: "\"\"") + "\""
            }
            return safeValue
        }.joined(separator: ",") + "\r\n"
    }

    /// Spreadsheet programs may execute cells beginning with a formula marker
    /// even when the CSV cell is quoted. Prefix a literal apostrophe to those
    /// cells. Ordinary signed numbers remain numbers in the exported CSV.
    private static func neutralizeSpreadsheetFormula(_ value: String) -> String {
        let trimmed = value.drop { $0 == " " || $0 == "\t" || $0 == "\r" || $0 == "\n" }
        guard let first = trimmed.first else { return value }
        let dangerous = first == "=" || first == "@"
            || ((first == "+" || first == "-") && strictFiniteCSVNumber(String(trimmed)) == nil)
        return dangerous ? "'" + value : value
    }
}

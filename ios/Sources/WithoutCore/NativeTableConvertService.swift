import Foundation

/// Deliberately narrow native interpretation of `tableconvert`. It converts a
/// rectangular UTF-8 CSV with one header row to/from a JSON array of flat
/// objects. XLSX, arbitrary encodings, nested JSON, spreadsheet formatting,
/// formulas and SQL are intentionally outside this processor's contract.
public enum NativeTableConvertFormat: String, Sendable, CaseIterable, Equatable {
    case csv
    case json
}

public struct NativeTableConvertLimits: Sendable, Equatable {
    public var maximumInputBytes: UInt64
    public var maximumOutputBytes: UInt64
    public var maximumRows: Int
    public var maximumColumns: Int
    public var maximumCells: Int
    public var maximumCellBytes: Int
    public var maximumRecordBytes: Int
    public var maximumHeaderCharacters: Int

    public init(maximumInputBytes: UInt64, maximumOutputBytes: UInt64, maximumRows: Int, maximumColumns: Int, maximumCells: Int, maximumCellBytes: Int, maximumRecordBytes: Int, maximumHeaderCharacters: Int) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumOutputBytes = maximumOutputBytes
        self.maximumRows = maximumRows
        self.maximumColumns = maximumColumns
        self.maximumCells = maximumCells
        self.maximumCellBytes = maximumCellBytes
        self.maximumRecordBytes = maximumRecordBytes
        self.maximumHeaderCharacters = maximumHeaderCharacters
    }

    public static let production = Self(
        maximumInputBytes: 16 * 1_048_576,
        maximumOutputBytes: 32 * 1_048_576,
        maximumRows: 100_000,
        maximumColumns: 128,
        maximumCells: 500_000,
        maximumCellBytes: 64 * 1_024,
        maximumRecordBytes: 1 * 1_048_576,
        maximumHeaderCharacters: 256
    )
}

public struct NativeTableConvertResult: Sendable {
    public let url: URL
    public let inputFormat: NativeTableConvertFormat
    public let outputFormat: NativeTableConvertFormat
    public let rowCount: Int
    public let columnCount: Int
    public let byteCount: UInt64

    public func remove() { TemporaryFiles.remove(url) }
}

public enum NativeTableConvertError: Error, LocalizedError, Equatable, Sendable {
    case unreadable
    case inputTooLarge(maximumBytes: UInt64)
    case outputTooLarge(maximumBytes: UInt64)
    case unsupportedEncoding
    case malformedCSV
    case malformedJSON
    case unsupportedJSONShape
    case missingHeader
    case duplicateHeader(String)
    case headerTooLong(maximumCharacters: Int)
    case tooManyRows(maximum: Int)
    case tooManyColumns(maximum: Int)
    case tooManyCells(maximum: Int)
    case cellTooLarge(maximumBytes: Int)
    case recordTooLarge(maximumBytes: Int)
    case inputChanged
    case sameFormat
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case .unreadable: "The selected table could not be read."
        case let .inputTooLarge(maximumBytes): "The table exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .outputTooLarge(maximumBytes): "The converted table would exceed the local \(maximumBytes / 1_048_576) MB output limit."
        case .unsupportedEncoding: "This native table converter supports UTF-8 text only."
        case .malformedCSV: "The CSV has malformed quoting, line endings, or column counts."
        case .malformedJSON: "The JSON is malformed."
        case .unsupportedJSONShape: "Use a JSON array of flat objects with the same keys in every record."
        case .missingHeader: "CSV needs one non-empty header for every column."
        case let .duplicateHeader(header): "The header \"\(header)\" appears more than once."
        case let .headerTooLong(maximumCharacters): "A header exceeds the local \(maximumCharacters)-character limit."
        case let .tooManyRows(maximum): "The table has more than \(maximum) rows."
        case let .tooManyColumns(maximum): "The table has more than \(maximum) columns."
        case let .tooManyCells(maximum): "The table has more than \(maximum) data cells."
        case let .cellTooLarge(maximumBytes): "One table cell exceeds the local \(maximumBytes / 1_024) KB limit."
        case let .recordTooLarge(maximumBytes): "One table record exceeds the local \(maximumBytes / 1_024) KB limit."
        case .inputChanged: "The selected file changed while it was being read."
        case .sameFormat: "Choose the other output format; the native converter only converts CSV to JSON or JSON to CSV."
        case .outputFailed: "The local converted table could not be written."
        }
    }
}

public enum NativeTableConvertService {
    public static func convert(
        at url: URL,
        outputFormat: NativeTableConvertFormat,
        limits: NativeTableConvertLimits = .production
    ) async throws -> NativeTableConvertResult {
        let worker = Task.detached(priority: .userInitiated) {
            try convertSynchronously(at: url, outputFormat: outputFormat, limits: limits)
        }
        return try await withTaskCancellationHandler(operation: {
            try await worker.value
        }, onCancel: { worker.cancel() })
    }

    private static func convertSynchronously(at url: URL, outputFormat: NativeTableConvertFormat, limits: NativeTableConvertLimits) throws -> NativeTableConvertResult {
        guard limits.maximumInputBytes > 0, limits.maximumOutputBytes > 0, limits.maximumRows > 0,
              limits.maximumColumns > 0, limits.maximumCells > 0, limits.maximumCellBytes > 0, limits.maximumRecordBytes >= limits.maximumCellBytes,
              limits.maximumHeaderCharacters > 0 else { throw NativeTableConvertError.unreadable }
        try Task.checkCancellation()
        let bytes = try readInput(at: url, limits: limits)
        let inputFormat = try sniffFormat(bytes)
        guard inputFormat != outputFormat else { throw NativeTableConvertError.sameFormat }
        let table: FlatTable
        switch inputFormat {
        case .csv: table = try parseCSV(bytes, limits: limits)
        case .json: table = try parseJSON(bytes, limits: limits)
        }
        try Task.checkCancellation()
        let output: Data
        switch outputFormat {
        case .csv: output = try serializeCSV(table, limits: limits)
        case .json: output = try serializeJSON(table, limits: limits)
        }
        guard UInt64(output.count) <= limits.maximumOutputBytes else {
            throw NativeTableConvertError.outputTooLarge(maximumBytes: limits.maximumOutputBytes)
        }
        do {
            let filename = outputFormat == .csv ? "without-table-convert.csv" : "without-table-convert.json"
            let resultURL = try TemporaryFiles.write(output, filename: filename)
            return NativeTableConvertResult(url: resultURL, inputFormat: inputFormat, outputFormat: outputFormat, rowCount: table.rows.count, columnCount: table.headers.count, byteCount: UInt64(output.count))
        } catch {
            throw NativeTableConvertError.outputFailed
        }
    }

    private static func readInput(at url: URL, limits: NativeTableConvertLimits) throws -> Data {
        try SecurityScopedFileAccess.withAccess(to: url) {
            do {
                guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else { throw NativeTableConvertError.unreadable }
                let before = try FileHandle(forReadingFrom: url)
                defer { try? before.close() }
                let expected = try before.seekToEnd()
                guard expected <= limits.maximumInputBytes else { throw NativeTableConvertError.inputTooLarge(maximumBytes: limits.maximumInputBytes) }
                try before.seek(toOffset: 0)
                var data = Data()
                data.reserveCapacity(Int(expected))
                while let chunk = try before.read(upToCount: 64 * 1_024), !chunk.isEmpty {
                    try Task.checkCancellation()
                    guard UInt64(chunk.count) <= limits.maximumInputBytes - UInt64(data.count) else { throw NativeTableConvertError.inputTooLarge(maximumBytes: limits.maximumInputBytes) }
                    data.append(chunk)
                }
                let after = try FileHandle(forReadingFrom: url)
                defer { try? after.close() }
                guard try after.seekToEnd() == expected, UInt64(data.count) == expected else { throw NativeTableConvertError.inputChanged }
                return data
            } catch let error as NativeTableConvertError { throw error }
            catch is CancellationError { throw CancellationError() }
            catch { throw NativeTableConvertError.unreadable }
        }
    }

    private static func sniffFormat(_ data: Data) throws -> NativeTableConvertFormat {
        var bytes = Array(data)
        if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { bytes.removeFirst(3) }
        if bytes.starts(with: [0xFF, 0xFE]) || bytes.starts(with: [0xFE, 0xFF]) || bytes.contains(0) { throw NativeTableConvertError.unsupportedEncoding }
        guard String(bytes: bytes, encoding: .utf8) != nil else { throw NativeTableConvertError.unsupportedEncoding }
        guard let first = bytes.first(where: { !$0.isJSONWhitespace }) else { throw NativeTableConvertError.malformedCSV }
        return first == 0x5B || first == 0x7B ? .json : .csv
    }

    private static func parseCSV(_ data: Data, limits: NativeTableConvertLimits) throws -> FlatTable {
        var bytes = Array(data)
        if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { bytes.removeFirst(3) }
        let delimiter = try detectCSVDelimiter(bytes, limits: limits)
        var headers: [String]?
        var rows: [[String]] = []
        let parser = TableCSVParser(delimiter: delimiter, limits: limits) { record in
            try Task.checkCancellation()
            let row = try record.map { raw -> String in
                guard let text = String(bytes: raw, encoding: .utf8), !text.unicodeScalars.contains(where: { $0.value == 0 }) else { throw NativeTableConvertError.unsupportedEncoding }
                return text
            }
            if headers == nil {
                headers = try validateHeaders(row, limits: limits)
                return
            }
            guard let headers, row.count == headers.count else { throw NativeTableConvertError.malformedCSV }
            guard rows.count < limits.maximumRows else { throw NativeTableConvertError.tooManyRows(maximum: limits.maximumRows) }
            guard headers.count <= limits.maximumCells / (rows.count + 1) else {
                throw NativeTableConvertError.tooManyCells(maximum: limits.maximumCells)
            }
            rows.append(row)
        }
        try parser.consume(bytes)
        try parser.finish()
        guard let headers else { throw NativeTableConvertError.missingHeader }
        return FlatTable(headers: headers, rows: rows)
    }

    private static func detectCSVDelimiter(_ bytes: [UInt8], limits: NativeTableConvertLimits) throws -> UInt8 {
        let candidates: [UInt8] = [0x2C, 0x3B, 0x09, 0x7C]
        var best: (UInt8, Int)?
        for candidate in candidates {
            do {
                let count = try detectedHeaderFieldCount(in: bytes, delimiter: candidate, maximum: limits.maximumColumns)
                if best == nil || count > best!.1 { best = (candidate, count) }
            } catch { continue }
        }
        guard let best else { throw NativeTableConvertError.malformedCSV }
        return best.0
    }

    private static func detectedHeaderFieldCount(in bytes: [UInt8], delimiter: UInt8, maximum: Int) throws -> Int {
        enum State { case fieldStart, unquoted, quoted, quotedCR, afterQuote, recordCR }
        var state = State.fieldStart
        var fields = 1
        let saturatedCount = maximum == .max ? Int.max : maximum + 1
        func increment(_ value: inout Int) { if value < saturatedCount { value += 1 } }
        for byte in bytes {
            switch state {
            case .fieldStart:
                if byte == delimiter { increment(&fields) }
                else if byte == 0x22 { state = .quoted }
                else if byte == 0x0A { return fields }
                else if byte == 0x0D { state = .recordCR }
                else { state = .unquoted }
            case .unquoted:
                if byte == delimiter { increment(&fields); state = .fieldStart }
                else if byte == 0x0A { return fields }
                else if byte == 0x0D { state = .recordCR }
                else if byte == 0x22 { throw NativeTableConvertError.malformedCSV }
            case .quoted:
                if byte == 0x22 { state = .afterQuote }
                else if byte == 0x0D { state = .quotedCR }
            case .quotedCR:
                guard byte == 0x0A else { throw NativeTableConvertError.malformedCSV }
                state = .quoted
            case .afterQuote:
                if byte == 0x22 { state = .quoted }
                else if byte == delimiter { increment(&fields); state = .fieldStart }
                else if byte == 0x0A { return fields }
                else if byte == 0x0D { state = .recordCR }
                else { throw NativeTableConvertError.malformedCSV }
            case .recordCR:
                guard byte == 0x0A else { throw NativeTableConvertError.malformedCSV }
                return fields
            }
        }
        guard state != .quoted, state != .quotedCR, state != .recordCR else {
            throw NativeTableConvertError.malformedCSV
        }
        return fields
    }

    private static func parseJSON(_ data: Data, limits: NativeTableConvertLimits) throws -> FlatTable {
        var bytes = Array(data)
        if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { bytes.removeFirst(3) }
        guard String(bytes: bytes, encoding: .utf8) != nil, !bytes.contains(0) else { throw NativeTableConvertError.unsupportedEncoding }
        var parser = FlatJSONParser(bytes: bytes, limits: limits)
        let (headers, rows) = try parser.parse()
        return FlatTable(headers: headers, rows: rows)
    }

    private static func validateHeaders(_ headers: [String], limits: NativeTableConvertLimits) throws -> [String] {
        guard !headers.isEmpty else { throw NativeTableConvertError.missingHeader }
        guard headers.count <= limits.maximumColumns else { throw NativeTableConvertError.tooManyColumns(maximum: limits.maximumColumns) }
        var unique = Set<String>()
        for header in headers {
            guard !header.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw NativeTableConvertError.missingHeader }
            guard header.count <= limits.maximumHeaderCharacters else { throw NativeTableConvertError.headerTooLong(maximumCharacters: limits.maximumHeaderCharacters) }
            guard unique.insert(header).inserted else { throw NativeTableConvertError.duplicateHeader(header) }
        }
        return headers
    }

    private static func serializeJSON(_ table: FlatTable, limits: NativeTableConvertLimits) throws -> Data {
        var records: [[String: String]] = []
        records.reserveCapacity(table.rows.count)
        for row in table.rows {
            try Task.checkCancellation()
            var record: [String: String] = [:]
            for (index, header) in table.headers.enumerated() { record[header] = row[index] }
            records.append(record)
        }
        do {
            let output = try JSONSerialization.data(withJSONObject: records, options: [.sortedKeys, .prettyPrinted, .withoutEscapingSlashes])
            guard UInt64(output.count) <= limits.maximumOutputBytes else { throw NativeTableConvertError.outputTooLarge(maximumBytes: limits.maximumOutputBytes) }
            return output
        } catch let error as NativeTableConvertError { throw error }
        catch { throw NativeTableConvertError.outputFailed }
    }

    private static func serializeCSV(_ table: FlatTable, limits: NativeTableConvertLimits) throws -> Data {
        var output = Data()
        func append(_ row: [String]) throws {
            try Task.checkCancellation()
            let line = row.map(csvCell).joined(separator: ",") + "\r\n"
            guard let encoded = line.data(using: .utf8), UInt64(encoded.count) <= limits.maximumOutputBytes - UInt64(output.count) else { throw NativeTableConvertError.outputTooLarge(maximumBytes: limits.maximumOutputBytes) }
            output.append(encoded)
        }
        try append(table.headers)
        for row in table.rows { try append(row) }
        return output
    }

    private static func csvCell(_ value: String) -> String {
        let safe = neutralizeFormula(value)
        guard safe.contains(",") || safe.contains("\"") || safe.contains("\n") || safe.contains("\r") else { return safe }
        return "\"" + safe.replacingOccurrences(of: "\"", with: "\"\"") + "\""
    }

    /// CSV recipients may interpret formula-looking cells despite CSV quoting.
    /// Keep conventional finite signed numbers unchanged, but quote the rest.
    private static func neutralizeFormula(_ value: String) -> String {
        let trimmed = value.drop { $0 == " " || $0 == "\t" || $0 == "\r" || $0 == "\n" }
        guard let first = trimmed.first else { return value }
        let marker = first == "=" || first == "@"
            || ((first == "+" || first == "-") && strictFiniteTableNumber(String(trimmed)) == nil)
        return marker ? "'" + value : value
    }
}

private struct FlatTable { let headers: [String]; let rows: [[String]] }

private extension UInt8 { var isJSONWhitespace: Bool { self == 0x20 || self == 0x09 || self == 0x0A || self == 0x0D } }

private final class TableCSVParser {
    private enum State { case fieldStart, unquoted, quoted, quotedCR, afterQuote, recordCR }
    private let delimiter: UInt8
    private let limits: NativeTableConvertLimits
    private let onRecord: ([[UInt8]]) throws -> Void
    private var state: State = .fieldStart
    private var field: [UInt8] = []
    private var row: [[UInt8]] = []
    private var recordBytes = 0
    private var completed = 0

    init(delimiter: UInt8, limits: NativeTableConvertLimits, onRecord: @escaping ([[UInt8]]) throws -> Void) { self.delimiter = delimiter; self.limits = limits; self.onRecord = onRecord }
    func consume(_ bytes: [UInt8]) throws { for byte in bytes { try Task.checkCancellation(); try consume(byte) } }
    func finish() throws {
        switch state {
        case .quoted, .quotedCR: throw NativeTableConvertError.malformedCSV
        case .afterQuote, .unquoted, .fieldStart:
            if !field.isEmpty || !row.isEmpty || state != .fieldStart { try finishField(); try finishRecord() }
        case .recordCR: throw NativeTableConvertError.malformedCSV
        }
    }
    private func consume(_ byte: UInt8) throws {
        switch state {
        case .fieldStart:
            if byte == delimiter { try finishField() }
            else if byte == 0x22 { state = .quoted; recordBytes += 1 }
            else if byte == 0x0A { try finishField(); try finishRecord() }
            else if byte == 0x0D { try finishField(); state = .recordCR }
            else { try append(byte); state = .unquoted }
        case .unquoted:
            if byte == delimiter { try finishField(); state = .fieldStart }
            else if byte == 0x0A { try finishField(); try finishRecord() }
            else if byte == 0x0D { try finishField(); state = .recordCR }
            else if byte == 0x22 { throw NativeTableConvertError.malformedCSV }
            else { try append(byte) }
        case .quoted:
            if byte == 0x22 { state = .afterQuote; recordBytes += 1 }
            else if byte == 0x0D { try append(0x0A); state = .quotedCR }
            else { try append(byte) }
        case .quotedCR:
            guard byte == 0x0A else { throw NativeTableConvertError.malformedCSV }; state = .quoted
        case .afterQuote:
            if byte == 0x22 { try append(byte); state = .quoted }
            else if byte == delimiter { try finishField(); state = .fieldStart }
            else if byte == 0x0A { try finishField(); try finishRecord() }
            else if byte == 0x0D { try finishField(); state = .recordCR }
            else { throw NativeTableConvertError.malformedCSV }
        case .recordCR:
            guard byte == 0x0A else { throw NativeTableConvertError.malformedCSV }; try finishRecord()
        }
    }
    private func append(_ byte: UInt8) throws {
        guard field.count < limits.maximumCellBytes else { throw NativeTableConvertError.cellTooLarge(maximumBytes: limits.maximumCellBytes) }
        guard recordBytes < limits.maximumRecordBytes else { throw NativeTableConvertError.recordTooLarge(maximumBytes: limits.maximumRecordBytes) }
        field.append(byte); recordBytes += 1
    }
    private func finishField() throws { guard row.count < limits.maximumColumns else { throw NativeTableConvertError.tooManyColumns(maximum: limits.maximumColumns) }; row.append(field); field.removeAll(keepingCapacity: true) }
    private func finishRecord() throws { completed += 1; try onRecord(row); row.removeAll(keepingCapacity: true); recordBytes = 0; state = .fieldStart }
}

private struct FlatJSONParser {
    private let bytes: [UInt8]
    private let limits: NativeTableConvertLimits
    private var index = 0
    init(bytes: [UInt8], limits: NativeTableConvertLimits) { self.bytes = bytes; self.limits = limits }
    mutating func parse() throws -> ([String], [[String]]) {
        skipWhitespace(); try expect(0x5B); skipWhitespace()
        guard peek() != 0x5D else { throw NativeTableConvertError.unsupportedJSONShape }
        var headers: [String] = []
        var rows: [[String]] = []
        while true {
            try Task.checkCancellation()
            let recordStart = index
            let object = try parseObject()
            guard index - recordStart <= limits.maximumRecordBytes else {
                throw NativeTableConvertError.recordTooLarge(maximumBytes: limits.maximumRecordBytes)
            }
            if headers.isEmpty { headers = try NativeTableConvertService._validatedJSONHeaders(object.map(\.0), limits: limits) }
            guard object.count == headers.count else { throw NativeTableConvertError.unsupportedJSONShape }
            var values: [String: String] = [:]
            for (key, value) in object {
                guard values.updateValue(value, forKey: key) == nil else { throw NativeTableConvertError.unsupportedJSONShape }
            }
            guard values.count == headers.count, headers.allSatisfy({ values[$0] != nil }) else { throw NativeTableConvertError.unsupportedJSONShape }
            guard rows.count < limits.maximumRows else { throw NativeTableConvertError.tooManyRows(maximum: limits.maximumRows) }
            guard headers.count <= limits.maximumCells / (rows.count + 1) else {
                throw NativeTableConvertError.tooManyCells(maximum: limits.maximumCells)
            }
            rows.append(headers.map { values[$0]! })
            skipWhitespace()
            if consume(0x2C) { skipWhitespace(); continue }
            try expect(0x5D); break
        }
        skipWhitespace(); guard index == bytes.count else { throw NativeTableConvertError.malformedJSON }
        return (headers, rows)
    }
    private mutating func parseObject() throws -> [(String, String)] {
        skipWhitespace(); try expect(0x7B); skipWhitespace()
        var values: [(String, String)] = []
        if consume(0x7D) { return values }
        while true {
            let key = try parseString(); skipWhitespace(); try expect(0x3A); skipWhitespace()
            let value = try parseScalar(); values.append((key, value))
            guard values.count <= limits.maximumColumns else { throw NativeTableConvertError.tooManyColumns(maximum: limits.maximumColumns) }
            skipWhitespace()
            if consume(0x2C) { skipWhitespace(); continue }
            try expect(0x7D); return values
        }
    }
    private mutating func parseScalar() throws -> String {
        guard let byte = peek() else { throw NativeTableConvertError.malformedJSON }
        if byte == 0x22 { return try parseString() }
        guard byte != 0x7B, byte != 0x5B else { throw NativeTableConvertError.unsupportedJSONShape }
        let start = index
        while let current = peek(), !current.isJSONWhitespace, current != 0x2C, current != 0x7D { index += 1 }
        guard index > start, let token = String(bytes: bytes[start..<index], encoding: .utf8) else { throw NativeTableConvertError.malformedJSON }
        guard token == "null" || token == "true" || token == "false" || isJSONNumber(token) else { throw NativeTableConvertError.malformedJSON }
        guard token.utf8.count <= limits.maximumCellBytes else { throw NativeTableConvertError.cellTooLarge(maximumBytes: limits.maximumCellBytes) }
        return token == "null" ? "" : token
    }
    private mutating func parseString() throws -> String {
        let start = index; try expect(0x22)
        var escaped = false
        while let byte = peek() {
            index += 1
            if escaped { escaped = false; continue }
            if byte == 0x5C { escaped = true; continue }
            if byte == 0x22 {
                let token = Data(bytes[start..<index])
                guard token.count <= limits.maximumCellBytes + 2,
                      let value = try? JSONSerialization.jsonObject(with: token, options: [.fragmentsAllowed]) as? String else {
                    throw NativeTableConvertError.malformedJSON
                }
                guard value.utf8.count <= limits.maximumCellBytes else { throw NativeTableConvertError.cellTooLarge(maximumBytes: limits.maximumCellBytes) }
                return value
            }
            if byte < 0x20 { throw NativeTableConvertError.malformedJSON }
        }
        throw NativeTableConvertError.malformedJSON
    }
    private mutating func skipWhitespace() { while let byte = peek(), byte.isJSONWhitespace { index += 1 } }
    private func peek() -> UInt8? { index < bytes.count ? bytes[index] : nil }
    private mutating func consume(_ expected: UInt8) -> Bool { guard peek() == expected else { return false }; index += 1; return true }
    private mutating func expect(_ expected: UInt8) throws { guard consume(expected) else { throw NativeTableConvertError.malformedJSON } }
}

private func isJSONNumber(_ value: String) -> Bool {
    guard let first = value.utf8.first else { return false }
    let pattern = "^-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?$"
    return first != 0 && value.range(of: pattern, options: .regularExpression) != nil
}

private func strictFiniteTableNumber(_ value: String) -> Double? {
    let pattern = "^[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)([eE][+-]?[0-9]+)?$"
    guard value.range(of: pattern, options: .regularExpression) != nil,
          let result = Double(value), result.isFinite else { return nil }
    return result
}

private extension NativeTableConvertService {
    static func _validatedJSONHeaders(_ headers: [String], limits: NativeTableConvertLimits) throws -> [String] {
        try validateHeaders(headers, limits: limits)
    }
}

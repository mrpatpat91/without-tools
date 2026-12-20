import Darwin
import Foundation

/// A deliberately small native table merger: it appends 2...20 UTF-8 CSV
/// files in selection order only when every ordered, unique header is exactly
/// equal. There is no XLSX reader, column union, mapping, deduplication, or
/// preservation of source delimiters/line endings.
public struct NativeTableMergeLimits: Sendable, Equatable {
    public var maximumFiles: Int
    public var maximumBytesPerFile: UInt64
    public var maximumTotalInputBytes: UInt64
    public var maximumOutputBytes: UInt64
    public var maximumRows: Int
    public var maximumColumns: Int
    public var maximumCells: Int
    public var maximumCellBytes: Int
    public var maximumRecordBytes: Int
    public var maximumHeaderCharacters: Int

    public init(maximumFiles: Int, maximumBytesPerFile: UInt64, maximumTotalInputBytes: UInt64, maximumOutputBytes: UInt64, maximumRows: Int, maximumColumns: Int, maximumCells: Int, maximumCellBytes: Int, maximumRecordBytes: Int, maximumHeaderCharacters: Int) {
        self.maximumFiles = maximumFiles; self.maximumBytesPerFile = maximumBytesPerFile
        self.maximumTotalInputBytes = maximumTotalInputBytes; self.maximumOutputBytes = maximumOutputBytes
        self.maximumRows = maximumRows; self.maximumColumns = maximumColumns; self.maximumCells = maximumCells
        self.maximumCellBytes = maximumCellBytes; self.maximumRecordBytes = maximumRecordBytes
        self.maximumHeaderCharacters = maximumHeaderCharacters
    }

    public static let production = Self(maximumFiles: 20, maximumBytesPerFile: 16 * 1_048_576, maximumTotalInputBytes: 64 * 1_048_576, maximumOutputBytes: 80 * 1_048_576, maximumRows: 250_000, maximumColumns: 128, maximumCells: 500_000, maximumCellBytes: 64 * 1_024, maximumRecordBytes: 1 * 1_048_576, maximumHeaderCharacters: 256)
}

public struct NativeTableMergeResult: Sendable, Equatable {
    public let url: URL
    public let filename: String
    public let fileCount: Int
    public let rowCount: Int
    public let columnCount: Int
    public let byteCount: UInt64
    public func remove() { TemporaryFiles.remove(url) }
}

public enum NativeTableMergeError: Error, LocalizedError, Equatable, Sendable {
    case noFiles, tooManyFiles(maximum: Int), duplicateInput, unreadableInput, symbolicLinkInput
    case inputTooLarge(maximumBytes: UInt64), totalInputTooLarge(maximumBytes: UInt64)
    case unsupportedEncoding, malformedCSV, missingHeader, duplicateHeader(String), incompatibleHeaders
    case headerTooLong(maximum: Int), tooManyRows(maximum: Int), tooManyColumns(maximum: Int), tooManyCells(maximum: Int)
    case cellTooLarge(maximumBytes: Int), recordTooLarge(maximumBytes: Int), inputChanged
    case outputTooLarge(maximumBytes: UInt64), outputFailed

    public var errorDescription: String? {
        switch self {
        case .noFiles: "Choose 2 to 20 CSV files."
        case let .tooManyFiles(maximum): "Choose at most \(maximum) CSV files."
        case .duplicateInput: "Choose each file only once."
        case .unreadableInput: "A selected item is not a readable regular file."
        case .symbolicLinkInput: "Symbolic links cannot be merged."
        case let .inputTooLarge(maximumBytes): "A CSV exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .totalInputTooLarge(maximumBytes): "The CSV files exceed the combined \(maximumBytes / 1_048_576) MB safety limit."
        case .unsupportedEncoding: "This native table merger supports UTF-8 CSV only."
        case .malformedCSV: "A CSV has malformed quoting, line endings, or uneven columns."
        case .missingHeader: "Each CSV needs one non-empty header for every column."
        case let .duplicateHeader(value): "The header \"\(value)\" appears more than once."
        case .incompatibleHeaders: "All selected CSV files must have exactly the same headers in the same order."
        case let .headerTooLong(maximum): "A header exceeds the local \(maximum)-character limit."
        case let .tooManyRows(maximum): "The merged CSV would exceed the local \(maximum)-row limit."
        case let .tooManyColumns(maximum): "A CSV exceeds the local \(maximum)-column limit."
        case let .tooManyCells(maximum): "The merged CSV would exceed the local \(maximum)-cell limit."
        case let .cellTooLarge(maximumBytes): "One CSV cell exceeds the local \(maximumBytes / 1_024) KB limit."
        case let .recordTooLarge(maximumBytes): "One CSV record exceeds the local \(maximumBytes / 1_024) KB limit."
        case .inputChanged: "A selected file changed while it was being read. Choose it again and retry."
        case let .outputTooLarge(maximumBytes): "The merged CSV would exceed the local \(maximumBytes / 1_048_576) MB output limit."
        case .outputFailed: "The local merged CSV could not be created."
        }
    }
}

public enum NativeTableMergeService {
    public static func merge(_ inputURLs: [URL], limits: NativeTableMergeLimits = .production) async throws -> NativeTableMergeResult {
        let worker = Task.detached(priority: .userInitiated) { try mergeSynchronously(inputURLs, limits: limits) }
        return try await withTaskCancellationHandler(operation: { try await worker.value }, onCancel: { worker.cancel() })
    }

    /// Test-only race seam. Production always uses the descriptor snapshots
    /// without a callback between preflight and the explicit user action.
    static func mergeForTesting(_ inputURLs: [URL], limits: NativeTableMergeLimits = .production, afterPreflight: @escaping () throws -> Void) throws -> NativeTableMergeResult {
        try mergeSynchronously(inputURLs, limits: limits, afterPreflight: afterPreflight)
    }

    private static func mergeSynchronously(_ inputURLs: [URL], limits: NativeTableMergeLimits, afterPreflight: (() throws -> Void)? = nil) throws -> NativeTableMergeResult {
        try validate(limits)
        guard inputURLs.count >= 2 else { throw NativeTableMergeError.noFiles }
        guard inputURLs.count <= limits.maximumFiles else { throw NativeTableMergeError.tooManyFiles(maximum: limits.maximumFiles) }
        try Task.checkCancellation()
        let inputs = try preflight(inputURLs, limits: limits)
        try afterPreflight?()
        try Task.checkCancellation()

        let directory = TemporaryFiles.directory().appendingPathComponent(UUID().uuidString, isDirectory: true)
        let partial = directory.appendingPathComponent("partial.csv")
        let final = directory.appendingPathComponent("without-merged.csv")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: directory.path)
            guard FileManager.default.createFile(atPath: partial.path, contents: nil, attributes: [.protectionKey: FileProtectionType.complete]) else { throw NativeTableMergeError.outputFailed }
            #else
            guard FileManager.default.createFile(atPath: partial.path, contents: nil) else { throw NativeTableMergeError.outputFailed }
            #endif
            let handle = try FileHandle(forWritingTo: partial)
            var closed = false
            defer { if !closed { try? handle.close() } }
            let output = MergeOutput(handle: handle, maximumBytes: limits.maximumOutputBytes)
            var expectedHeaders: [String]?
            var rows = 0
            var cells = 0
            for input in inputs {
                try Task.checkCancellation()
                try withOpenedRegularFile(at: input.url) { source, openingSnapshot in
                    guard openingSnapshot == input.snapshot else { throw NativeTableMergeError.inputChanged }
                    let data = try read(source, expected: openingSnapshot.byteCount, limits: limits)
                    let delimiter = try detectDelimiter(data, limits: limits)
                    var sawHeader = false
                    let parser = MergeCSVParser(delimiter: delimiter, limits: limits) { rawRow in
                        try Task.checkCancellation()
                        let row = try decode(rawRow)
                        if !sawHeader {
                            let headers = try validateHeaders(row, limits: limits)
                            if let expectedHeaders { guard headers == expectedHeaders else { throw NativeTableMergeError.incompatibleHeaders } }
                            else { expectedHeaders = headers; try output.write(headers) }
                            sawHeader = true
                            return
                        }
                        guard let expectedHeaders, row.count == expectedHeaders.count else { throw NativeTableMergeError.malformedCSV }
                        guard rows < limits.maximumRows else { throw NativeTableMergeError.tooManyRows(maximum: limits.maximumRows) }
                        guard expectedHeaders.count <= limits.maximumCells - cells else { throw NativeTableMergeError.tooManyCells(maximum: limits.maximumCells) }
                        rows += 1; cells += expectedHeaders.count
                        try output.write(row)
                    }
                    try parser.consume(data.dropBOM)
                    try parser.finish()
                    guard sawHeader else { throw NativeTableMergeError.missingHeader }
                    guard try snapshot(of: source) == openingSnapshot else { throw NativeTableMergeError.inputChanged }
                }
            }
            guard let expectedHeaders else { throw NativeTableMergeError.missingHeader }
            try handle.synchronize()
            let bytes = try handle.offset()
            guard bytes > 0, bytes <= limits.maximumOutputBytes else { throw NativeTableMergeError.outputTooLarge(maximumBytes: limits.maximumOutputBytes) }
            try Task.checkCancellation()
            try handle.close(); closed = true
            try FileManager.default.moveItem(at: partial, to: final)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: final.path)
            #endif
            try Task.checkCancellation()
            return NativeTableMergeResult(url: final, filename: "without-merged.csv", fileCount: inputs.count, rowCount: rows, columnCount: expectedHeaders.count, byteCount: bytes)
        } catch is CancellationError {
            try? FileManager.default.removeItem(at: directory); throw CancellationError()
        } catch let error as NativeTableMergeError {
            try? FileManager.default.removeItem(at: directory); throw error
        } catch {
            try? FileManager.default.removeItem(at: directory); throw NativeTableMergeError.outputFailed
        }
    }

    private static func validate(_ limits: NativeTableMergeLimits) throws {
        guard limits.maximumFiles > 0, limits.maximumBytesPerFile > 0, limits.maximumTotalInputBytes > 0, limits.maximumOutputBytes > 0, limits.maximumRows > 0, limits.maximumColumns > 0, limits.maximumCells > 0, limits.maximumCellBytes > 0, limits.maximumRecordBytes >= limits.maximumCellBytes, limits.maximumHeaderCharacters > 0 else { throw NativeTableMergeError.unreadableInput }
    }

    private static func preflight(_ urls: [URL], limits: NativeTableMergeLimits) throws -> [Input] {
        var total: UInt64 = 0; var locations = Set<URL>(); var identities = Set<FileIdentity>(); var inputs: [Input] = []
        for url in urls {
            try Task.checkCancellation()
            guard locations.insert(url.standardizedFileURL).inserted else { throw NativeTableMergeError.duplicateInput }
            let fileSnapshot = try withOpenedRegularFile(at: url) { _, snapshot in snapshot }
            guard identities.insert(fileSnapshot.identity).inserted else { throw NativeTableMergeError.duplicateInput }
            guard fileSnapshot.byteCount <= limits.maximumBytesPerFile else { throw NativeTableMergeError.inputTooLarge(maximumBytes: limits.maximumBytesPerFile) }
            guard fileSnapshot.byteCount <= limits.maximumTotalInputBytes, total <= limits.maximumTotalInputBytes - fileSnapshot.byteCount else { throw NativeTableMergeError.totalInputTooLarge(maximumBytes: limits.maximumTotalInputBytes) }
            total += fileSnapshot.byteCount
            inputs.append(Input(url: url, snapshot: fileSnapshot))
        }
        return inputs
    }

    /// O_NOFOLLOW and fstat mean a pathname is not trusted before being opened.
    private static func withOpenedRegularFile<T>(at url: URL, _ body: (FileHandle, FileSnapshot) throws -> T) throws -> T {
        try SecurityScopedFileAccess.withAccess(to: url) {
            let fd = Darwin.open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
            guard fd >= 0 else { if errno == ELOOP { throw NativeTableMergeError.symbolicLinkInput }; throw NativeTableMergeError.unreadableInput }
            let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            defer { try? handle.close() }
            return try body(handle, try snapshot(of: fd))
        }
    }

    private static func snapshot(of fd: Int32) throws -> FileSnapshot {
        var status = Darwin.stat()
        guard Darwin.fstat(fd, &status) == 0, (status.st_mode & S_IFMT) == S_IFREG, status.st_size >= 0 else { throw NativeTableMergeError.unreadableInput }
        return FileSnapshot(identity: FileIdentity(device: UInt64(UInt32(bitPattern: status.st_dev)), inode: UInt64(status.st_ino)), byteCount: UInt64(status.st_size), modificationSeconds: Int64(status.st_mtimespec.tv_sec), modificationNanoseconds: Int64(status.st_mtimespec.tv_nsec), changeSeconds: Int64(status.st_ctimespec.tv_sec), changeNanoseconds: Int64(status.st_ctimespec.tv_nsec))
    }
    private static func snapshot(of handle: FileHandle) throws -> FileSnapshot { try snapshot(of: handle.fileDescriptor) }
    private static func read(_ handle: FileHandle, expected: UInt64, limits: NativeTableMergeLimits) throws -> Data {
        guard expected <= UInt64(Int.max) else { throw NativeTableMergeError.inputTooLarge(maximumBytes: limits.maximumBytesPerFile) }
        var data = Data(); data.reserveCapacity(Int(expected))
        while true {
            let next: Data?
            do { next = try handle.read(upToCount: 64 * 1_024) }
            catch { throw NativeTableMergeError.unreadableInput }
            guard let chunk = next, !chunk.isEmpty else { break }
            try Task.checkCancellation()
            guard UInt64(chunk.count) <= limits.maximumBytesPerFile - UInt64(data.count) else { throw NativeTableMergeError.inputTooLarge(maximumBytes: limits.maximumBytesPerFile) }
            data.append(chunk)
        }
        guard UInt64(data.count) == expected else { throw NativeTableMergeError.inputChanged }
        return data
    }
    private static func detectDelimiter(_ data: Data, limits: NativeTableMergeLimits) throws -> UInt8 {
        let bytes = data.dropBOM
        guard !bytes.contains(0), String(data: bytes, encoding: .utf8) != nil else { throw NativeTableMergeError.unsupportedEncoding }
        let candidates: [UInt8] = [0x2C, 0x3B, 0x09, 0x7C]
        var winner: (byte: UInt8, count: Int)?
        for delimiter in candidates {
            if let count = try? headerCount(bytes, delimiter: delimiter, maximum: limits.maximumColumns), winner == nil || count > winner!.count { winner = (delimiter, count) }
        }
        guard let winner else { throw NativeTableMergeError.malformedCSV }
        return winner.byte
    }
    private static func headerCount(_ bytes: Data, delimiter: UInt8, maximum: Int) throws -> Int {
        let parser = HeaderScanner(delimiter: delimiter, maximum: maximum)
        return try parser.count(bytes)
    }
    private static func decode(_ raw: [[UInt8]]) throws -> [String] {
        try raw.map { guard let string = String(bytes: $0, encoding: .utf8), !string.unicodeScalars.contains(where: { $0.value == 0 }) else { throw NativeTableMergeError.unsupportedEncoding }; return string }
    }
    private static func validateHeaders(_ values: [String], limits: NativeTableMergeLimits) throws -> [String] {
        guard !values.isEmpty else { throw NativeTableMergeError.missingHeader }
        guard values.count <= limits.maximumColumns else { throw NativeTableMergeError.tooManyColumns(maximum: limits.maximumColumns) }
        var unique = Set<String>()
        for value in values {
            guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw NativeTableMergeError.missingHeader }
            guard value.count <= limits.maximumHeaderCharacters else { throw NativeTableMergeError.headerTooLong(maximum: limits.maximumHeaderCharacters) }
            guard unique.insert(value).inserted else { throw NativeTableMergeError.duplicateHeader(value) }
        }
        return values
    }
    private struct FileIdentity: Hashable { let device: UInt64; let inode: UInt64 }
    private struct FileSnapshot: Equatable { let identity: FileIdentity; let byteCount: UInt64; let modificationSeconds: Int64; let modificationNanoseconds: Int64; let changeSeconds: Int64; let changeNanoseconds: Int64 }
    private struct Input { let url: URL; let snapshot: FileSnapshot }
}

private final class MergeOutput {
    private let handle: FileHandle; private let maximumBytes: UInt64; private var bytes: UInt64 = 0
    init(handle: FileHandle, maximumBytes: UInt64) { self.handle = handle; self.maximumBytes = maximumBytes }
    func write(_ row: [String]) throws {
        try Task.checkCancellation()
        let rendered = row.map(mergeCSVCell).joined(separator: ",") + "\r\n"
        guard let data = rendered.data(using: .utf8), UInt64(data.count) <= maximumBytes, bytes <= maximumBytes - UInt64(data.count) else { throw NativeTableMergeError.outputTooLarge(maximumBytes: maximumBytes) }
        try handle.write(contentsOf: data); bytes += UInt64(data.count)
    }
}
private func mergeCSVCell(_ value: String) -> String {
    let safe = mergeNeutralizeFormula(value)
    return safe.contains(where: { $0 == "," || $0 == "\"" || $0 == "\n" || $0 == "\r" }) ? "\"" + safe.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : safe
}
private func mergeNeutralizeFormula(_ value: String) -> String {
    let scalars = value.unicodeScalars.drop { scalar in
        scalar.properties.isWhitespace || scalar.properties.generalCategory == .control || scalar.properties.generalCategory == .format
    }
    guard let first = scalars.first else { return value }
    let trimmed = String(String.UnicodeScalarView(scalars))
    let numeric = trimmed.range(of: "^[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)([eE][+-]?[0-9]+)?$", options: .regularExpression) != nil && Double(trimmed)?.isFinite == true
    return first == "=" || first == "@" || ((first == "+" || first == "-") && !numeric) ? "'" + value : value
}
private extension Data { var dropBOM: Data { starts(with: [0xEF, 0xBB, 0xBF]) ? Data(dropFirst(3)) : self } }

private final class HeaderScanner {
    private enum State { case start, plain, quoted, quotedCR, afterQuote, cr }
    private let delimiter: UInt8; private let maximum: Int
    init(delimiter: UInt8, maximum: Int) { self.delimiter = delimiter; self.maximum = maximum }
    func count(_ bytes: Data) throws -> Int {
        var state: State = .start; var fields = 1
        func add() { if fields <= maximum { fields += 1 } }
        for byte in bytes {
            switch state {
            case .start: if byte == delimiter { add() } else if byte == 0x22 { state = .quoted } else if byte == 0x0A { return fields } else if byte == 0x0D { state = .cr } else { state = .plain }
            case .plain: if byte == delimiter { add(); state = .start } else if byte == 0x0A { return fields } else if byte == 0x0D { state = .cr } else if byte == 0x22 { throw NativeTableMergeError.malformedCSV }
            case .quoted: if byte == 0x22 { state = .afterQuote } else if byte == 0x0D { state = .quotedCR }
            case .quotedCR: guard byte == 0x0A else { throw NativeTableMergeError.malformedCSV }; state = .quoted
            case .afterQuote: if byte == 0x22 { state = .quoted } else if byte == delimiter { add(); state = .start } else if byte == 0x0A { return fields } else if byte == 0x0D { state = .cr } else { throw NativeTableMergeError.malformedCSV }
            case .cr: guard byte == 0x0A else { throw NativeTableMergeError.malformedCSV }; return fields
            }
        }
        guard state != .quoted && state != .quotedCR && state != .cr else { throw NativeTableMergeError.malformedCSV }
        return fields
    }
}

private final class MergeCSVParser {
    private enum State { case start, plain, quoted, quotedCR, afterQuote, cr }
    private let delimiter: UInt8; private let limits: NativeTableMergeLimits; private let onRecord: ([[UInt8]]) throws -> Void
    private var state: State = .start; private var field: [UInt8] = []; private var row: [[UInt8]] = []; private var recordBytes = 0
    init(delimiter: UInt8, limits: NativeTableMergeLimits, onRecord: @escaping ([[UInt8]]) throws -> Void) { self.delimiter = delimiter; self.limits = limits; self.onRecord = onRecord }
    func consume(_ bytes: Data) throws { for byte in bytes { try Task.checkCancellation(); try consume(byte) } }
    func finish() throws {
        switch state {
        case .quoted, .quotedCR, .cr: throw NativeTableMergeError.malformedCSV
        case .start where field.isEmpty && row.isEmpty: return
        default: try finishField(); try finishRecord()
        }
    }
    private func consume(_ byte: UInt8) throws {
        try countRecord()
        switch state {
        case .start: if byte == delimiter { try finishField() } else if byte == 0x22 { state = .quoted } else if byte == 0x0A { try finishField(); try finishRecord() } else if byte == 0x0D { try finishField(); state = .cr } else { try append(byte); state = .plain }
        case .plain: if byte == delimiter { try finishField(); state = .start } else if byte == 0x0A { try finishField(); try finishRecord() } else if byte == 0x0D { try finishField(); state = .cr } else if byte == 0x22 { throw NativeTableMergeError.malformedCSV } else { try append(byte) }
        case .quoted: if byte == 0x22 { state = .afterQuote } else if byte == 0x0D { try append(0x0A); state = .quotedCR } else { try append(byte) }
        case .quotedCR: guard byte == 0x0A else { throw NativeTableMergeError.malformedCSV }; state = .quoted
        case .afterQuote: if byte == 0x22 { try append(byte); state = .quoted } else if byte == delimiter { try finishField(); state = .start } else if byte == 0x0A { try finishField(); try finishRecord() } else if byte == 0x0D { try finishField(); state = .cr } else { throw NativeTableMergeError.malformedCSV }
        case .cr: guard byte == 0x0A else { throw NativeTableMergeError.malformedCSV }; try finishRecord()
        }
    }
    private func countRecord() throws { guard recordBytes < limits.maximumRecordBytes else { throw NativeTableMergeError.recordTooLarge(maximumBytes: limits.maximumRecordBytes) }; recordBytes += 1 }
    private func append(_ byte: UInt8) throws { guard field.count < limits.maximumCellBytes else { throw NativeTableMergeError.cellTooLarge(maximumBytes: limits.maximumCellBytes) }; field.append(byte) }
    private func finishField() throws { guard row.count < limits.maximumColumns else { throw NativeTableMergeError.tooManyColumns(maximum: limits.maximumColumns) }; row.append(field); field.removeAll(keepingCapacity: true) }
    private func finishRecord() throws { try onRecord(row); row.removeAll(keepingCapacity: true); recordBytes = 0; state = .start }
}

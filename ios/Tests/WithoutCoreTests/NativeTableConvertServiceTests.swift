import Foundation
import Testing
@testable import WithoutCore

struct NativeTableConvertServiceTests {
    @Test
    func convertsQuotedUTF8CSVToDeterministicFlatJSON() async throws {
        let input = try fixture("\u{FEFF}name;note\r\nAda;\"said \"\"yes\"\"\"\r\nBéla;\"line one\r\nline two\"\r\n", ext: "csv")
        defer { try? FileManager.default.removeItem(at: input) }
        let result = try await NativeTableConvertService.convert(at: input, outputFormat: .json, limits: limits)
        defer { result.remove() }
        #expect(result.inputFormat == .csv)
        #expect(result.rowCount == 2)
        #expect(result.columnCount == 2)
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: result.url)) as? [[String: String]]
        #expect(object?[0]["note"] == "said \"yes\"")
        #expect(object?[1]["name"] == "Béla")
        #expect(object?[1]["note"] == "line one\nline two")
    }

    @Test
    func convertsFlatJSONToFormulaSafeCSV() async throws {
        let input = try fixture("[{\"name\":\"Ada\",\"value\":\"=2+2\"},{\"name\":\"Bea\",\"value\":\"-3.5\"},{\"name\":\"Cid\",\"value\":\"+launch\"},{\"name\":\"Dee\",\"value\":\" \\t=cmd\"}]", ext: "json")
        defer { try? FileManager.default.removeItem(at: input) }
        let result = try await NativeTableConvertService.convert(at: input, outputFormat: .csv, limits: limits)
        defer { result.remove() }
        #expect(result.inputFormat == .json)
        #expect(result.outputFormat == .csv)
        let output = try String(contentsOf: result.url, encoding: .utf8)
        #expect(output == "name,value\r\nAda,'=2+2\r\nBea,-3.5\r\nCid,'+launch\r\nDee,' \t=cmd\r\n")
    }

    @Test
    func rejectsNestedUnevenAndMalformedTablesWithoutOutput() async throws {
        let nested = try fixture("[{\"name\": {\"nested\": true}}]", ext: "json")
        let uneven = try fixture("[{\"name\":\"Ada\"},{\"other\":\"Bea\"}]", ext: "json")
        let malformed = try fixture("name,score\nAda,\"broken\n", ext: "csv")
        defer { [nested, uneven, malformed].forEach { try? FileManager.default.removeItem(at: $0) } }
        await #expect(throws: NativeTableConvertError.unsupportedJSONShape) { try await NativeTableConvertService.convert(at: nested, outputFormat: .csv, limits: limits) }
        await #expect(throws: NativeTableConvertError.unsupportedJSONShape) { try await NativeTableConvertService.convert(at: uneven, outputFormat: .csv, limits: limits) }
        await #expect(throws: NativeTableConvertError.malformedCSV) { try await NativeTableConvertService.convert(at: malformed, outputFormat: .json, limits: limits) }
    }

    @Test
    func enforcesInputRowAndCellLimits() async throws {
        let rows = try fixture("name\nA\nB\nC\n", ext: "csv")
        let cell = try fixture("name\n\(String(repeating: "x", count: 40))\n", ext: "csv")
        defer { [rows, cell].forEach { try? FileManager.default.removeItem(at: $0) } }
        var rowLimits = limits; rowLimits.maximumRows = 2
        var cellLimits = limits; cellLimits.maximumCellBytes = 16
        await #expect(throws: NativeTableConvertError.tooManyRows(maximum: 2)) { try await NativeTableConvertService.convert(at: rows, outputFormat: .json, limits: rowLimits) }
        await #expect(throws: NativeTableConvertError.cellTooLarge(maximumBytes: 16)) { try await NativeTableConvertService.convert(at: cell, outputFormat: .json, limits: cellLimits) }
    }

    @Test
    func rejectsSameFormatOverwideHeadersCellBudgetsAndLargeJSONRecords() async throws {
        let csv = try fixture("a,b,c\n1,2,3\n4,5,6\n", ext: "csv")
        let json = try fixture("[{\"first\":\"\(String(repeating: "x", count: 150))\",\"second\":\"\(String(repeating: "y", count: 150))\"}]", ext: "json")
        defer { [csv, json].forEach { try? FileManager.default.removeItem(at: $0) } }

        await #expect(throws: NativeTableConvertError.sameFormat) {
            try await NativeTableConvertService.convert(at: csv, outputFormat: .csv, limits: limits)
        }
        var columnLimits = limits
        columnLimits.maximumColumns = 2
        await #expect(throws: NativeTableConvertError.tooManyColumns(maximum: 2)) {
            try await NativeTableConvertService.convert(at: csv, outputFormat: .json, limits: columnLimits)
        }
        var cellBudget = limits
        cellBudget.maximumCells = 5
        await #expect(throws: NativeTableConvertError.tooManyCells(maximum: 5)) {
            try await NativeTableConvertService.convert(at: csv, outputFormat: .json, limits: cellBudget)
        }
        var recordLimits = limits
        recordLimits.maximumRecordBytes = 256
        await #expect(throws: NativeTableConvertError.recordTooLarge(maximumBytes: 256)) {
            try await NativeTableConvertService.convert(at: json, outputFormat: .csv, limits: recordLimits)
        }
    }

    private var limits: NativeTableConvertLimits {
        .init(maximumInputBytes: 1_048_576, maximumOutputBytes: 1_048_576, maximumRows: 100, maximumColumns: 16, maximumCells: 1_000, maximumCellBytes: 256, maximumRecordBytes: 4_096, maximumHeaderCharacters: 64)
    }

    private func fixture(_ text: String, ext: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("without-tableconvert-test-\(UUID().uuidString).\(ext)")
        try Data(text.utf8).write(to: url, options: .atomic)
        return url
    }
}

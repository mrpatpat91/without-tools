import Foundation
import Testing
@testable import WithoutCore

struct NativeCSVServiceTests {
    @Test
    func streamsQuotedSemicolonCSVAndExportsOnlyMatchingRows() async throws {
        let url = try fixture(
            "\u{FEFF}name;score;note\r\nAda;1.5;\"line one\r\nline two\"\r\nBob;2;\"said \"\"yes\"\"\"\r\n"
        )
        defer { try? FileManager.default.removeItem(at: url) }

        let result = try await NativeCSVService.analyze(
            at: url,
            request: NativeCSVAnalysisRequest(filter: NativeCSVFilter(columnName: "name", contains: "ad")),
            limits: limits
        )
        defer { NativeCSVService.removeOutput(containing: result) }

        #expect(result.delimiter == .semicolon)
        #expect(result.headers == ["name", "score", "note"])
        #expect(result.rowCount == 2)
        #expect(result.columns[1].numericCount == 2)
        #expect(result.columns[1].minimum == 1.5)
        #expect(result.previewRows[0][2] == "line one\nline two")
        #expect(result.filteredRowCount == 1)
        let filtered = try #require(result.filteredCSVURL)
        #expect(try String(contentsOf: filtered, encoding: .utf8) == "name,score,note\r\nAda,1.5,\"line one\nline two\"\r\n")
        #expect(try String(contentsOf: result.reportURL, encoding: .utf8).contains("Filtered rows: 1"))
    }

    @Test
    func detectsDelimiterWithQuotedDelimitersAndNewlines() async throws {
        let cases: [(String, NativeCSVDelimiter)] = [
            ("name;note\nAda;\"comma, inside\"\n", .semicolon),
            ("name\tnote\nAda\t\"comma, inside\"\n", .tab),
            ("name;note\nAda;\"first\nsecond\"\n", .semicolon),
        ]
        for (fixtureText, expectedDelimiter) in cases {
            let url = try fixture(fixtureText)
            defer { try? FileManager.default.removeItem(at: url) }
            let result = try await NativeCSVService.analyze(at: url, limits: limits)
            defer { NativeCSVService.removeOutput(containing: result) }
            #expect(result.delimiter == expectedDelimiter)
            #expect(result.rowCount == 1)
        }
    }

    @Test
    func rejectsAdversarialAndUnsupportedInputsBeforeMakingOutput() async throws {
        let malformed = try fixture("name,score\nAda,\"broken\n")
        let utf16 = try fixture(Data([0xFF, 0xFE, 0x6E, 0x00]))
        let invalidUTF8 = try fixture(Data("name\n".utf8) + Data([0xFF]))
        let oversizedCell = try fixture("name,note\nAda,\(String(repeating: "x", count: 80))\n")
        defer {
            [malformed, utf16, invalidUTF8, oversizedCell].forEach { try? FileManager.default.removeItem(at: $0) }
        }
        await #expect(throws: NativeCSVError.self) { try await NativeCSVService.analyze(at: malformed, limits: limits) }
        await #expect(throws: NativeCSVError.unsupportedEncoding) { try await NativeCSVService.analyze(at: utf16, limits: limits) }
        await #expect(throws: NativeCSVError.malformedUTF8) { try await NativeCSVService.analyze(at: invalidUTF8, limits: limits) }
        await #expect(throws: NativeCSVError.cellTooLarge(maximumBytes: limits.maximumCellBytes)) {
            try await NativeCSVService.analyze(at: oversizedCell, limits: limits)
        }
    }

    @Test
    func boundsRowsColumnsInputAndHeaders() async throws {
        let tooManyRows = try fixture("a\n1\n2\n3\n")
        let tooManyColumns = try fixture("a,b,c,d\n1,2,3,4\n")
        let tooLongHeader = try fixture("\(String(repeating: "h", count: NativeCSVLimits.maximumHeaderCharacters + 1))\n1\n")
        let oversizedInput = try fixture("name\n123456789\n")
        defer { [tooManyRows, tooManyColumns, tooLongHeader, oversizedInput].forEach { try? FileManager.default.removeItem(at: $0) } }
        var rowLimits = limits
        rowLimits.maximumRows = 2
        var columnLimits = limits
        columnLimits.maximumColumns = 3
        var headerLimits = limits
        headerLimits.maximumCellBytes = 512
        headerLimits.maximumRecordBytes = 1_024
        var inputLimits = limits
        inputLimits.maximumInputBytes = 8
        await #expect(throws: NativeCSVError.tooManyRows(maximum: 2)) {
            try await NativeCSVService.analyze(at: tooManyRows, limits: rowLimits)
        }
        await #expect(throws: NativeCSVError.tooManyColumns(maximum: 3)) {
            try await NativeCSVService.analyze(at: tooManyColumns, limits: columnLimits)
        }
        await #expect(throws: NativeCSVError.headerTooLong(maximumCharacters: NativeCSVLimits.maximumHeaderCharacters)) {
            try await NativeCSVService.analyze(at: tooLongHeader, limits: headerLimits)
        }
        await #expect(throws: NativeCSVError.inputTooLarge(maximumBytes: 8)) {
            try await NativeCSVService.analyze(at: oversizedInput, limits: inputLimits)
        }
    }

    @Test
    func capsPreviewColumnsAndCleansTemporaryResults() async throws {
        let headers = (0..<25).map { "h\($0)" }.joined(separator: ",")
        let values = (0..<25).map(String.init).joined(separator: ",")
        let url = try fixture("\(headers)\n\(values)\n")
        defer { try? FileManager.default.removeItem(at: url) }
        let result = try await NativeCSVService.analyze(at: url, limits: limits)
        let report = result.reportURL
        let reportDirectory = report.deletingLastPathComponent()
        #expect(result.headers.count == 25)
        #expect(result.previewRows[0].count == NativeCSVLimits.maximumPreviewColumns)
        #expect(FileManager.default.fileExists(atPath: report.path))
        NativeCSVService.removeOutput(containing: result)
        #expect(!FileManager.default.fileExists(atPath: report.path))
        #expect(!FileManager.default.fileExists(atPath: reportDirectory.path))
    }

    @Test
    func neutralizesSpreadsheetFormulaCellsInFilteredExportsButKeepsSignedNumbers() async throws {
        let url = try fixture(
            "name;value\nall;=2+2\nall;+launch\nall;-3.5\nall;@name\nall;\" \t=command\"\n"
        )
        defer { try? FileManager.default.removeItem(at: url) }
        let result = try await NativeCSVService.analyze(
            at: url,
            request: NativeCSVAnalysisRequest(filter: NativeCSVFilter(columnName: "name", contains: "all")),
            limits: limits
        )
        defer { NativeCSVService.removeOutput(containing: result) }
        let filtered = try #require(result.filteredCSVURL)
        let output = try String(contentsOf: filtered, encoding: .utf8)
        #expect(output.contains("all,'=2+2"))
        #expect(output.contains("all,'+launch"))
        #expect(output.contains("all,-3.5"))
        #expect(output.contains("all,'@name"))
        #expect(output.contains("all,' \t=command"))
    }

    @Test
    func productionStreamingServiceAdmitsARealCSVAboveTheBrowserCatalogEnvelope() async throws {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-csv-streaming-\(UUID().uuidString).csv")
        defer { try? FileManager.default.removeItem(at: url) }

        let header = Data("id,note\n".utf8)
        let line = Data("42,\(String(repeating: "x", count: 510))\n".utf8)
        var batch = Data()
        for _ in 0..<100 { batch.append(line) }
        try header.write(to: url, options: .atomic)
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.seekToEnd()
        var written = UInt64(header.count)
        while written <= 32 * 1_048_576 {
            try handle.write(contentsOf: batch)
            written += UInt64(batch.count)
        }

        let result = try await NativeCSVService.analyze(at: url)
        defer { NativeCSVService.removeOutput(containing: result) }
        #expect(result.sourceByteCount > 32 * 1_048_576)
        #expect(result.sourceByteCount <= NativeCSVLimits.production.maximumInputBytes)
        #expect(result.rowCount > 0)
        #expect(result.previewRows.count == NativeCSVLimits.production.maximumPreviewRows)
    }

    private var limits: NativeCSVLimits {
        NativeCSVLimits(
            maximumInputBytes: 1_048_576,
            maximumRows: 100,
            maximumColumns: 64,
            maximumCellBytes: 64,
            maximumRecordBytes: 2_048,
            maximumPreviewRows: 30,
            maximumPreviewCellCharacters: 24,
            maximumOutputBytes: 8_192
        )
    }

    private func fixture(_ text: String) throws -> URL {
        try fixture(Data(text.utf8))
    }

    private func fixture(_ data: Data) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-csv-test-\(UUID().uuidString).csv")
        try data.write(to: url, options: .atomic)
        return url
    }
}

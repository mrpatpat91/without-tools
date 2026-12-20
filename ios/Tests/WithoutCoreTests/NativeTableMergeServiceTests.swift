import Foundation
import Testing
@testable import WithoutCore

struct NativeTableMergeServiceTests {
    @Test
    func appendsBOMDelimitedQuotedAndMultilineCSVInOrder() async throws {
        let fixture = try Fixture(); defer { fixture.remove() }
        let first = try fixture.write("first.data", "\u{FEFF}Name,Value\r\n\"Ada\r\nLovelace\",=1+1\r\n")
        let second = try fixture.write("second.notcsv", "Name;Value\nBob;+3\nCara; @SUM(A1:A2)\n")
        let source = try Data(contentsOf: first)
        let result = try await NativeTableMergeService.merge([first, second])
        defer { result.remove() }
        #expect(result.fileCount == 2 && result.rowCount == 3 && result.columnCount == 2)
        #expect(try Data(contentsOf: first) == source)
        #expect(try String(contentsOf: result.url, encoding: .utf8) == "Name,Value\r\n\"Ada\nLovelace\",'=1+1\r\nBob,+3\r\nCara,' @SUM(A1:A2)\r\n")
    }

    @Test
    func neutralizesFormulaPrefixesAfterUnicodeSpaceControlAndFormatCharacters() async throws {
        let fixture = try Fixture(); defer { fixture.remove() }
        let first = try fixture.write("first.csv", "a,b\n1,\u{000B}=1+1\n")
        let second = try fixture.write("second.csv", "a,b\n2,\u{00A0}\u{202E}@SUM(A1)\n")
        let result = try await NativeTableMergeService.merge([first, second]); defer { result.remove() }
        let rendered = try String(contentsOf: result.url, encoding: .utf8)
        #expect(rendered.contains("'\u{000B}=1+1"))
        #expect(rendered.contains("'\u{00A0}\u{202E}@SUM(A1)"))
    }

    @Test
    func rejectsHeaderAndUnsafeFileForms() async throws {
        let fixture = try Fixture(); defer { fixture.remove() }
        let good = try fixture.write("good.csv", "a,b\n1,2\n")
        let same = try fixture.write("same.csv", "a,b\n3,4\n")
        let swapped = try fixture.write("swapped.csv", "b,a\n2,1\n")
        let duplicateHeader = try fixture.write("duplicate.csv", "a,a\n1,2\n")
        let malformed = try fixture.write("bad.csv", "a,b\n1\n")
        let folder = fixture.root.appendingPathComponent("folder", isDirectory: true); try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let link = fixture.root.appendingPathComponent("link.csv"); try FileManager.default.createSymbolicLink(at: link, withDestinationURL: good)
        let hard = fixture.root.appendingPathComponent("hard.csv"); try FileManager.default.linkItem(at: good, to: hard)
        await #expect(throws: NativeTableMergeError.noFiles) { try await NativeTableMergeService.merge([good]) }
        await #expect(throws: NativeTableMergeError.incompatibleHeaders) { try await NativeTableMergeService.merge([good, swapped]) }
        await #expect(throws: NativeTableMergeError.duplicateHeader("a")) { try await NativeTableMergeService.merge([duplicateHeader, same]) }
        await #expect(throws: NativeTableMergeError.malformedCSV) { try await NativeTableMergeService.merge([malformed, same]) }
        await #expect(throws: NativeTableMergeError.duplicateInput) { try await NativeTableMergeService.merge([good, good]) }
        await #expect(throws: NativeTableMergeError.duplicateInput) { try await NativeTableMergeService.merge([good, hard]) }
        await #expect(throws: NativeTableMergeError.unreadableInput) { try await NativeTableMergeService.merge([folder, good]) }
        await #expect(throws: NativeTableMergeError.symbolicLinkInput) { try await NativeTableMergeService.merge([link, good]) }
    }

    @Test
    func enforcesEveryByteShapeAndOutputBound() async throws {
        let fixture = try Fixture(); defer { fixture.remove() }
        let good = try fixture.write("good.csv", "a,b\n1,2\n")
        let same = try fixture.write("same.csv", "a,b\n3,4\n")
        let third = try fixture.write("third.csv", "a,b\n5,6\n")
        func limits(files: Int = 2, each: UInt64 = 64, total: UInt64 = 128, output: UInt64 = 128, rows: Int = 4, columns: Int = 2, cells: Int = 8, cell: Int = 16, record: Int = 32) -> NativeTableMergeLimits { .init(maximumFiles: files, maximumBytesPerFile: each, maximumTotalInputBytes: total, maximumOutputBytes: output, maximumRows: rows, maximumColumns: columns, maximumCells: cells, maximumCellBytes: cell, maximumRecordBytes: record, maximumHeaderCharacters: 16) }
        await #expect(throws: NativeTableMergeError.tooManyFiles(maximum: 2)) { try await NativeTableMergeService.merge([good, same, third], limits: limits(files: 2)) }
        await #expect(throws: NativeTableMergeError.inputTooLarge(maximumBytes: 4)) { try await NativeTableMergeService.merge([good, same], limits: limits(each: 4)) }
        await #expect(throws: NativeTableMergeError.totalInputTooLarge(maximumBytes: 8)) { try await NativeTableMergeService.merge([good, same], limits: limits(total: 8)) }
        await #expect(throws: NativeTableMergeError.tooManyRows(maximum: 1)) { try await NativeTableMergeService.merge([good, same], limits: limits(rows: 1)) }
        await #expect(throws: NativeTableMergeError.tooManyCells(maximum: 2)) { try await NativeTableMergeService.merge([good, same], limits: limits(cells: 2)) }
        await #expect(throws: NativeTableMergeError.outputTooLarge(maximumBytes: 8)) { try await NativeTableMergeService.merge([good, same], limits: limits(output: 8)) }
        let wide = try fixture.write("wide.csv", "a,b,c\n1,2,3\n")
        let wideTwo = try fixture.write("wide-two.csv", "a,b,c\n4,5,6\n")
        await #expect(throws: NativeTableMergeError.tooManyColumns(maximum: 2)) { try await NativeTableMergeService.merge([wide, wideTwo], limits: limits()) }
        let cell = try fixture.write("cell.csv", "a,b\n12345,2\n")
        let cellTwo = try fixture.write("cell-two.csv", "a,b\n1,2\n")
        await #expect(throws: NativeTableMergeError.cellTooLarge(maximumBytes: 4)) { try await NativeTableMergeService.merge([cell, cellTwo], limits: limits(cell: 4, record: 32)) }
        let record = try fixture.write("record.csv", "a,b\n123,456\n")
        let recordTwo = try fixture.write("record-two.csv", "a,b\n1,2\n")
        await #expect(throws: NativeTableMergeError.recordTooLarge(maximumBytes: 6)) { try await NativeTableMergeService.merge([record, recordTwo], limits: limits(cell: 6, record: 6)) }
        let longHeader = try fixture.write("header.csv", "abcdefghijklmnopq,b\n1,2\n")
        let longHeaderTwo = try fixture.write("header-two.csv", "abcdefghijklmnopq,b\n3,4\n")
        await #expect(throws: NativeTableMergeError.headerTooLong(maximum: 16)) { try await NativeTableMergeService.merge([longHeader, longHeaderTwo], limits: limits(cell: 32)) }
    }

    @Test
    func rejectsSameSizeMutationAndSymlinkRebindingAfterDescriptorPreflight() throws {
        let fixture = try Fixture(); defer { fixture.remove() }
        #expect(throws: NativeTableMergeError.inputChanged) {
            // Same inode and byte count: mtime/ctime from the opened descriptor
            // snapshot, rather than pathname metadata, must detect this race.
            _ = try NativeTableMergeService.mergeForTesting([fixture.alpha, fixture.beta]) { try Data("z,z\n3,4\n".utf8).write(to: fixture.alpha) }
        }
        try Data("alpha".utf8).write(to: fixture.alpha)
        let original = fixture.root.appendingPathComponent("original.csv")
        #expect(throws: NativeTableMergeError.symbolicLinkInput) {
            _ = try NativeTableMergeService.mergeForTesting([fixture.alpha, fixture.beta]) {
                try FileManager.default.moveItem(at: fixture.alpha, to: original)
                try FileManager.default.createSymbolicLink(at: fixture.alpha, withDestinationURL: fixture.beta)
            }
        }
    }

    @Test
    func cancellationDoesNotReturnAnArtifact() async throws {
        let fixture = try Fixture(); defer { fixture.remove() }
        let one = try fixture.write("large-one.csv", "a,b\n" + String(repeating: "1,2\n", count: 250_000))
        let two = try fixture.write("large-two.csv", "a,b\n" + String(repeating: "3,4\n", count: 250_000))
        let task = Task { try await NativeTableMergeService.merge([one, two]) }
        task.cancel()
        do { let result = try await task.value; result.remove(); Issue.record("Expected cancellation") }
        catch is CancellationError {}
    }

    private final class Fixture {
        let root: URL; let alpha: URL; let beta: URL
        init() throws { root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true); alpha = root.appendingPathComponent("alpha.csv"); beta = root.appendingPathComponent("beta.csv"); try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true); try Data("a,b\n1,2\n".utf8).write(to: alpha); try Data("a,b\n3,4\n".utf8).write(to: beta) }
        func write(_ name: String, _ contents: String) throws -> URL { let url = root.appendingPathComponent(name); try Data(contents.utf8).write(to: url); return url }
        func remove() { try? FileManager.default.removeItem(at: root) }
    }
}

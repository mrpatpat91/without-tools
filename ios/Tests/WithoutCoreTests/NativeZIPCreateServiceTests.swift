import Foundation
import Testing
@testable import WithoutCore

struct NativeZIPCreateServiceTests {
    @Test
    func productionLimitsMatchTheCatalogRawByteEnvelopeAndZIPMetadataAllowance() {
        let mebibyte: UInt64 = 1_048_576
        let limits = NativeZIPCreateLimits.production

        #expect(limits.maximumFiles == 20)
        #expect(limits.maximumBytesPerFile == 200 * mebibyte)
        #expect(limits.maximumTotalInputBytes == 500 * mebibyte)
        #expect(NativeZIPCreateLimits.productionMaximumArchiveOverheadBytesForTesting == 6_022)
        #expect(limits.maximumOutputBytes - limits.maximumTotalInputBytes == 6 * 1_024)
        #expect(NativeZIPCreateLimits.productionMaximumArchiveOverheadBytesForTesting <= limits.maximumOutputBytes - limits.maximumTotalInputBytes)
        #expect(NativeZIPCreateLimits.formattedByteLimit(limits.maximumBytesPerFile) == "200 MiB")
        #expect(NativeZIPCreateLimits.formattedByteLimit(limits.maximumTotalInputBytes) == "500 MiB")
        #expect(NativeZIPCreateLimits.formattedByteLimit(limits.maximumOutputBytes) == "500 MiB + 6 KiB")
        #expect(NativeZIPCreateService.copyChunkBytesForTesting == Int(mebibyte))
        #expect(NativeZIPCreateError.inputTooLarge(maximumBytes: limits.maximumBytesPerFile).errorDescription?.contains("200 MiB") == true)
        #expect(NativeZIPCreateError.outputTooLarge(maximumBytes: limits.maximumOutputBytes).errorDescription?.contains("500 MiB + 6 KiB") == true)
    }

    @Test
    func streamsDeterministicSafeFlatStoredEntries() async throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let first = try await NativeZIPCreateService.createArchive(from: [fixture.alpha, fixture.beta])
        defer { first.remove() }
        let second = try await NativeZIPCreateService.createArchive(from: [fixture.alpha, fixture.beta])
        defer { second.remove() }

        let firstData = try Data(contentsOf: first.url)
        let secondData = try Data(contentsOf: second.url)
        #expect(firstData == secondData)
        #expect(first.entryNames == ["file-01-alpha.txt", "file-02-beta.bin"])
        #expect(first.byteCount == UInt64(firstData.count))
        let archive = try StoredArchive(firstData)
        #expect(archive.entries.map(\.name) == first.entryNames)
        #expect(archive.entries.map(\.data) == [Data("alpha".utf8), Data([0, 1, 2, 255])])
        #expect(archive.entries.map(\.checksum) == [0xD0E0_396A, 0x3FB2_3824])
        #expect(archive.entries.allSatisfy { $0.checksum == independentCRC32($0.data) })
        #expect(archive.entries.allSatisfy { $0.method == 0 && $0.usesDataDescriptor && $0.usesUTF8Names })
        #expect(archive.entries.allSatisfy { !$0.name.contains("/") && !$0.name.contains("\\") && !$0.name.hasPrefix(".") })
    }

    @Test
    func acceptsZeroByteFilesAndRemovesTheCompleteResultFamily() async throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let empty = fixture.root.appendingPathComponent("empty.txt")
        try Data().write(to: empty)

        let result = try await NativeZIPCreateService.createArchive(
            from: [empty],
            filename: "unsafe/name"
        )
        let outputURL = result.url
        let outputDirectory = outputURL.deletingLastPathComponent()
        let archive = try StoredArchive(Data(contentsOf: outputURL))
        #expect(result.filename == "unsafe-name.zip")
        #expect(result.entryNames == ["file-01-empty.txt"])
        #expect(archive.entries.count == 1)
        #expect(archive.entries[0].data.isEmpty)
        #expect(archive.entries[0].checksum == 0)

        result.remove()
        #expect(!FileManager.default.fileExists(atPath: outputDirectory.path))
    }

    @Test
    func passesAnIndependentArchiveConsumer() async throws {
        #if os(macOS)
        let fixture = try Fixture()
        defer { fixture.remove() }
        let result = try await NativeZIPCreateService.createArchive(from: [fixture.alpha, fixture.beta])
        defer { result.remove() }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
        process.arguments = ["-t", result.url.path]
        process.standardOutput = Pipe()
        process.standardError = Pipe()
        try process.run()
        process.waitUntilExit()
        #expect(process.terminationStatus == 0)
        #endif
    }

    @Test
    func streamsASparseFileJustAboveTheRetiredPerFileCapWithoutLoadingTheArchive() async throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let mebibyte: UInt64 = 1_048_576
        let sourceBytes = 50 * mebibyte + 1
        let source = fixture.root.appendingPathComponent("over-retired-cap.bin")
        try makeSparseFile(at: source, byteCount: sourceBytes)

        let result = try await NativeZIPCreateService.createArchive(from: [source])
        defer { result.remove() }
        let archiveName = "file-01-over-retired-cap.bin"
        let expectedBytes = sourceBytes + UInt64(22 + 92 + 2 * archiveName.utf8.count)
        #expect(result.entryNames == [archiveName])
        #expect(result.byteCount == expectedBytes)

        // Inspect only the header and file length. Reading this archive into a
        // Data value would defeat the streaming-memory regression coverage.
        let handle = try FileHandle(forReadingFrom: result.url)
        defer { try? handle.close() }
        #expect(try handle.read(upToCount: 4) == Data([0x50, 0x4B, 0x03, 0x04]))
        #expect(try handle.seekToEnd() == result.byteCount)

        let outputDirectory = result.url.deletingLastPathComponent()
        result.remove()
        #expect(!FileManager.default.fileExists(atPath: outputDirectory.path))
    }

    @Test
    func admitsExactProductionInputBoundariesBeforeRejectingOutputOrOneExtraByte() async throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let production = NativeZIPCreateLimits.production
        let outputProbeLimits = NativeZIPCreateLimits(
            maximumFiles: production.maximumFiles,
            maximumBytesPerFile: production.maximumBytesPerFile,
            maximumTotalInputBytes: production.maximumTotalInputBytes,
            maximumOutputBytes: 1
        )

        let exactPerFile = fixture.root.appendingPathComponent("exact-per-file.bin")
        let overPerFile = fixture.root.appendingPathComponent("over-per-file.bin")
        try makeSparseFile(at: exactPerFile, byteCount: production.maximumBytesPerFile)
        try makeSparseFile(at: overPerFile, byteCount: production.maximumBytesPerFile + 1)

        // A one-byte output cap fails only after the exact source cap passes
        // descriptor-backed preflight; it avoids writing a 200 MiB test ZIP.
        await #expect(throws: NativeZIPCreateError.outputTooLarge(maximumBytes: 1)) {
            try await NativeZIPCreateService.createArchive(from: [exactPerFile], limits: outputProbeLimits)
        }
        await #expect(throws: NativeZIPCreateError.inputTooLarge(maximumBytes: production.maximumBytesPerFile)) {
            try await NativeZIPCreateService.createArchive(from: [overPerFile], limits: outputProbeLimits)
        }

        let first = fixture.root.appendingPathComponent("total-first.bin")
        let second = fixture.root.appendingPathComponent("total-second.bin")
        let exactLast = fixture.root.appendingPathComponent("total-exact-last.bin")
        let overLast = fixture.root.appendingPathComponent("total-over-last.bin")
        try makeSparseFile(at: first, byteCount: production.maximumBytesPerFile)
        try makeSparseFile(at: second, byteCount: production.maximumBytesPerFile)
        try makeSparseFile(at: exactLast, byteCount: production.maximumTotalInputBytes - 2 * production.maximumBytesPerFile)
        try makeSparseFile(at: overLast, byteCount: production.maximumTotalInputBytes - 2 * production.maximumBytesPerFile + 1)

        await #expect(throws: NativeZIPCreateError.outputTooLarge(maximumBytes: 1)) {
            try await NativeZIPCreateService.createArchive(from: [first, second, exactLast], limits: outputProbeLimits)
        }
        await #expect(throws: NativeZIPCreateError.totalInputTooLarge(maximumBytes: production.maximumTotalInputBytes)) {
            try await NativeZIPCreateService.createArchive(from: [first, second, overLast], limits: outputProbeLimits)
        }
    }

    @Test
    func honorsAnExactOutputBoundaryAndRejectsOneByteLess() async throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let archiveName = "file-01-alpha.txt"
        let exactOutputBytes = UInt64(5 + 22 + 92 + 2 * archiveName.utf8.count)
        let exactLimits = NativeZIPCreateLimits(
            maximumFiles: 2,
            maximumBytesPerFile: 8,
            maximumTotalInputBytes: 8,
            maximumOutputBytes: exactOutputBytes
        )

        let result = try await NativeZIPCreateService.createArchive(from: [fixture.alpha], limits: exactLimits)
        defer { result.remove() }
        #expect(result.byteCount == exactOutputBytes)
        await #expect(throws: NativeZIPCreateError.outputTooLarge(maximumBytes: exactOutputBytes - 1)) {
            try await NativeZIPCreateService.createArchive(
                from: [fixture.alpha],
                limits: .init(maximumFiles: 2, maximumBytesPerFile: 8, maximumTotalInputBytes: 8, maximumOutputBytes: exactOutputBytes - 1)
            )
        }
    }

    @Test
    func rejectsDuplicateNamesLinksDirectoriesAndBounds() async throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let sameNameDirectory = fixture.root.appendingPathComponent("other", isDirectory: true)
        try FileManager.default.createDirectory(at: sameNameDirectory, withIntermediateDirectories: true)
        let sameName = sameNameDirectory.appendingPathComponent("alpha.txt")
        try Data("other".utf8).write(to: sameName)
        let folder = fixture.root.appendingPathComponent("folder", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let link = fixture.root.appendingPathComponent("alpha-link")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: fixture.alpha)
        let accentedA = fixture.root.appendingPathComponent("é.txt")
        let accentedB = fixture.root.appendingPathComponent("è.txt")
        try Data("A".utf8).write(to: accentedA)
        try Data("B".utf8).write(to: accentedB)
        let hardLink = fixture.root.appendingPathComponent("alpha-hard-link.txt")
        try FileManager.default.linkItem(at: fixture.alpha, to: hardLink)

        await #expect(throws: NativeZIPCreateError.noFiles) {
            try await NativeZIPCreateService.createArchive(from: [])
        }
        await #expect(throws: NativeZIPCreateError.duplicateInput) {
            try await NativeZIPCreateService.createArchive(from: [fixture.alpha, fixture.alpha])
        }
        await #expect(throws: NativeZIPCreateError.duplicateInput) {
            try await NativeZIPCreateService.createArchive(from: [fixture.alpha, hardLink])
        }
        await #expect(throws: NativeZIPCreateError.duplicateNormalizedName) {
            try await NativeZIPCreateService.createArchive(from: [fixture.alpha, sameName])
        }
        await #expect(throws: NativeZIPCreateError.duplicateNormalizedName) {
            try await NativeZIPCreateService.createArchive(from: [accentedA, accentedB])
        }
        await #expect(throws: NativeZIPCreateError.unreadableInput) {
            try await NativeZIPCreateService.createArchive(from: [folder])
        }
        await #expect(throws: NativeZIPCreateError.symbolicLinkInput) {
            try await NativeZIPCreateService.createArchive(from: [link])
        }
        await #expect(throws: NativeZIPCreateError.inputTooLarge(maximumBytes: 4)) {
            try await NativeZIPCreateService.createArchive(
                from: [fixture.alpha],
                limits: .init(maximumFiles: 2, maximumBytesPerFile: 4, maximumTotalInputBytes: 8, maximumOutputBytes: 1_024)
            )
        }
        await #expect(throws: NativeZIPCreateError.totalInputTooLarge(maximumBytes: 4)) {
            try await NativeZIPCreateService.createArchive(
                from: [fixture.alpha],
                limits: .init(maximumFiles: 2, maximumBytesPerFile: 8, maximumTotalInputBytes: 4, maximumOutputBytes: 1_024)
            )
        }
        await #expect(throws: NativeZIPCreateError.tooManyFiles(maximumFiles: 1)) {
            try await NativeZIPCreateService.createArchive(
                from: [fixture.alpha, fixture.beta],
                limits: .init(maximumFiles: 1, maximumBytesPerFile: 8, maximumTotalInputBytes: 16, maximumOutputBytes: 1_024)
            )
        }
        await #expect(throws: NativeZIPCreateError.outputTooLarge(maximumBytes: 50)) {
            try await NativeZIPCreateService.createArchive(
                from: [fixture.alpha],
                limits: .init(maximumFiles: 2, maximumBytesPerFile: 8, maximumTotalInputBytes: 8, maximumOutputBytes: 50)
            )
        }
    }

    @Test
    func detectsSameSizeMutationAndSymlinkRebindingAfterPreflight() throws {
        let fixture = try Fixture()
        defer { fixture.remove() }

        #expect(throws: NativeZIPCreateError.inputChanged) {
            _ = try NativeZIPCreateService.createArchiveForTesting(from: [fixture.alpha]) {
                // Same inode and byte count; descriptor ctime/mtime still prove
                // that the content changed after the trusted preflight snapshot.
                try Data("bravo".utf8).write(to: fixture.alpha)
            }
        }

        try Data("alpha".utf8).write(to: fixture.alpha)
        let original = fixture.root.appendingPathComponent("original-alpha.txt")
        #expect(throws: NativeZIPCreateError.symbolicLinkInput) {
            _ = try NativeZIPCreateService.createArchiveForTesting(from: [fixture.alpha]) {
                try FileManager.default.moveItem(at: fixture.alpha, to: original)
                try FileManager.default.createSymbolicLink(at: fixture.alpha, withDestinationURL: fixture.beta)
            }
        }
    }

    @Test
    func cancellationPropagatesBeforeAResultCanEscape() async throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let large = fixture.root.appendingPathComponent("large.bin")
        try Data(repeating: 0xA5, count: 8 * 1_048_576).write(to: large)

        let task = Task { try await NativeZIPCreateService.createArchive(from: [large]) }
        task.cancel()
        do {
            let result = try await task.value
            result.remove()
            Issue.record("Expected ZIP creation to be cancelled")
        } catch is CancellationError {
            // Expected: cancellation is forwarded into the detached streaming worker.
        }
    }

    private final class Fixture {
        let root: URL
        let alpha: URL
        let beta: URL

        init() throws {
            root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            alpha = root.appendingPathComponent("alpha.txt")
            beta = root.appendingPathComponent("beta.bin")
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            try Data("alpha".utf8).write(to: alpha)
            try Data([0, 1, 2, 255]).write(to: beta)
        }

        func remove() { try? FileManager.default.removeItem(at: root) }
    }

    private func makeSparseFile(at url: URL, byteCount: UInt64) throws {
        try Data().write(to: url)
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.truncate(atOffset: byteCount)
    }

    private struct StoredArchive {
        struct Entry: Equatable {
            let name: String
            let data: Data
            let checksum: UInt32
            let method: UInt16
            let usesDataDescriptor: Bool
            let usesUTF8Names: Bool
        }

        let entries: [Entry]

        init(_ data: Data) throws {
            guard data.count >= 22 else { throw CocoaError(.fileReadCorruptFile) }
            let end = data.count - 22
            guard Self.uint32(data, end) == 0x0605_4B50,
                  Self.uint16(data, end + 20) == 0 else { throw CocoaError(.fileReadCorruptFile) }
            let count = Int(Self.uint16(data, end + 10))
            let centralOffset = Int(Self.uint32(data, end + 16))
            let centralSize = Int(Self.uint32(data, end + 12))
            guard centralOffset >= 0, centralOffset + centralSize == end else { throw CocoaError(.fileReadCorruptFile) }
            var records: [(name: String, size: Int, checksum: UInt32, offset: Int, method: UInt16, flags: UInt16)] = []
            var cursor = centralOffset
            for _ in 0..<count {
                guard cursor + 46 <= end, Self.uint32(data, cursor) == 0x0201_4B50 else { throw CocoaError(.fileReadCorruptFile) }
                let flags = Self.uint16(data, cursor + 8)
                let method = Self.uint16(data, cursor + 10)
                let checksum = Self.uint32(data, cursor + 16)
                let size = Int(Self.uint32(data, cursor + 24))
                let nameLength = Int(Self.uint16(data, cursor + 28))
                let extraLength = Int(Self.uint16(data, cursor + 30))
                let commentLength = Int(Self.uint16(data, cursor + 32))
                let offset = Int(Self.uint32(data, cursor + 42))
                let nameStart = cursor + 46
                let next = nameStart + nameLength + extraLength + commentLength
                guard next <= end, let name = String(data: data[nameStart..<(nameStart + nameLength)], encoding: .utf8) else { throw CocoaError(.fileReadCorruptFile) }
                records.append((name, size, checksum, offset, method, flags))
                cursor = next
            }
            guard cursor == end else { throw CocoaError(.fileReadCorruptFile) }
            entries = try records.map { record in
                guard record.offset + 30 <= centralOffset,
                      Self.uint32(data, record.offset) == 0x0403_4B50 else { throw CocoaError(.fileReadCorruptFile) }
                let localFlags = Self.uint16(data, record.offset + 6)
                let localMethod = Self.uint16(data, record.offset + 8)
                let nameLength = Int(Self.uint16(data, record.offset + 26))
                let extraLength = Int(Self.uint16(data, record.offset + 28))
                let payloadStart = record.offset + 30 + nameLength + extraLength
                let payloadEnd = payloadStart + record.size
                let descriptorEnd = payloadEnd + 16
                guard payloadEnd <= centralOffset, descriptorEnd <= centralOffset,
                      Self.uint32(data, payloadEnd) == 0x0807_4B50,
                      Self.uint32(data, payloadEnd + 4) == record.checksum,
                      Int(Self.uint32(data, payloadEnd + 8)) == record.size,
                      Int(Self.uint32(data, payloadEnd + 12)) == record.size else { throw CocoaError(.fileReadCorruptFile) }
                return Entry(
                    name: record.name,
                    data: Data(data[payloadStart..<payloadEnd]),
                    checksum: record.checksum,
                    method: localMethod,
                    usesDataDescriptor: localFlags & (1 << 3) != 0 && record.flags & (1 << 3) != 0,
                    usesUTF8Names: localFlags & (1 << 11) != 0 && record.flags & (1 << 11) != 0
                )
            }
        }

        private static func uint16(_ data: Data, _ offset: Int) -> UInt16 { UInt16(data[offset]) | UInt16(data[offset + 1]) << 8 }
        private static func uint32(_ data: Data, _ offset: Int) -> UInt32 {
            UInt32(data[offset]) | UInt32(data[offset + 1]) << 8 | UInt32(data[offset + 2]) << 16 | UInt32(data[offset + 3]) << 24
        }
    }

    private func independentCRC32(_ data: Data) -> UInt32 {
        var value: UInt32 = 0xFFFF_FFFF
        for byte in data {
            value ^= UInt32(byte)
            for _ in 0..<8 {
                value = value & 1 == 1 ? (value >> 1) ^ 0xEDB8_8320 : value >> 1
            }
        }
        return value ^ 0xFFFF_FFFF
    }
}

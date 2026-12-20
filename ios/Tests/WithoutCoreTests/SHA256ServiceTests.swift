import Foundation
import Testing
@testable import WithoutCore

struct SHA256ServiceTests {
    private let abcHash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"

    @Test
    func hashesKnownDataAndComparesNormalizedExpectedValue() throws {
        let result = try SHA256Service.hash(
            data: Data("abc".utf8),
            expectedHash: " SHA-256: BA78 16BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD "
        )
        #expect(result.hexadecimal == abcHash)
        #expect(result.inputBytes == 3)
        #expect(result.matchesExpected == true)
    }

    @Test
    func streamsAFile() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("abc".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let result = try await SHA256Service.hashFile(at: url)
        #expect(result.hexadecimal == abcHash)
    }

    @Test
    func hasNoDefaultProductByteCapAndKeepsAnInjectableFiniteSafetySeam() throws {
        #expect(SHA256Service.defaultMaximumBytes == nil)
        let accepted = try SHA256Service.hash(data: Data(repeating: 0x61, count: 4), maximumBytes: 4)
        #expect(accepted.inputBytes == 4)

        #expect(throws: SHA256ServiceError.fileTooLarge(maximumBytes: 3)) {
            try SHA256Service.hash(data: Data(repeating: 0x61, count: 4), maximumBytes: 3)
        }
    }

    @Test
    func fileStreamingHonoursTheExactInjectedByteBoundary() async throws {
        let acceptedURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let rejectedURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data(repeating: 0x62, count: 1_024).write(to: acceptedURL)
        try Data(repeating: 0x62, count: 1_025).write(to: rejectedURL)
        defer {
            try? FileManager.default.removeItem(at: acceptedURL)
            try? FileManager.default.removeItem(at: rejectedURL)
        }

        let accepted = try await SHA256Service.hashFile(at: acceptedURL, maximumBytes: 1_024)
        #expect(accepted.inputBytes == 1_024)
        await #expect(throws: SHA256ServiceError.fileTooLarge(maximumBytes: 1_024)) {
            try await SHA256Service.hashFile(at: rejectedURL, maximumBytes: 1_024)
        }
    }

    @Test
    func streamsPastTheFormerProductBoundaryFromASparseFileWithoutAFullAllocation() async throws {
        let formerCapPlusOne = UInt64(512 * 1_048_576 + 1)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        #expect(FileManager.default.createFile(atPath: url.path, contents: nil))
        defer { try? FileManager.default.removeItem(at: url) }

        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: formerCapPlusOne)
        try handle.close()

        let result = try await SHA256Service.hashFile(at: url)
        #expect(result.inputBytes == formerCapPlusOne)
    }

    @Test
    func rejectsInvalidExpectedValueAndOversizedInput() {
        #expect(throws: SHA256ServiceError.invalidExpectedHash) {
            try SHA256Service.hash(data: Data(), expectedHash: "wrong")
        }
        #expect(throws: SHA256ServiceError.fileTooLarge(maximumBytes: 1)) {
            try SHA256Service.hash(data: Data(repeating: 0, count: 2), maximumBytes: 1)
        }
    }
}

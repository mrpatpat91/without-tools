import AppIntents
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct NativeZIPCreateIntentTests {
    @Test
    func requiresAuthenticationAndMapsFailuresWithoutFileDetails() {
        #expect(CreateZIPLocallyIntent.authenticationPolicy == .requiresAuthentication)
        #expect(NativeZIPCreateIntentError.map(NativeZIPCreateError.noFiles) == .invalidInput)
        #expect(NativeZIPCreateIntentError.map(NativeZIPCreateError.symbolicLinkInput) == .invalidInput)
        #expect(NativeZIPCreateIntentError.map(NativeZIPCreateError.duplicateInput) == .invalidInput)
        #expect(NativeZIPCreateIntentError.map(NativeZIPCreateError.inputTooLarge(maximumBytes: 1)) == .resourceLimit)
        #expect(NativeZIPCreateIntentError.map(NativeZIPCreateError.outputTooLarge(maximumBytes: 1)) == .resourceLimit)
        #expect(NativeZIPCreateIntentError.map(NativeZIPCreateError.inputChanged) == .processingFailed)
    }

    @Test
    func returnsTypedCreationOnlyZIPWithOriginalBytes() async throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-zip-intent-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let alpha = root.appendingPathComponent("alpha.txt")
        let beta = root.appendingPathComponent("beta.bin")
        try Data("alpha".utf8).write(to: alpha)
        try Data([0, 1, 2, 255]).write(to: beta)

        let intent = CreateZIPLocallyIntent()
        intent.files = [
            IntentFile(fileURL: alpha, filename: "alpha.txt", type: .plainText),
            IntentFile(fileURL: beta, filename: "beta.bin", type: .data),
        ]
        let response = try await intent.perform()
        let output = try #require(response.value)
        #expect(output.type == .zip)
        #expect(output.filename == "without-files.zip")
        let data = output.data
        #expect(data.starts(with: [0x50, 0x4B, 0x03, 0x04]))
        #expect(data.range(of: Data("alpha".utf8)) != nil)
        #expect(data.range(of: Data([0, 1, 2, 255])) != nil)
        if let outputURL = output.fileURL { TemporaryFiles.remove(outputURL) }
    }

    @Test
    func directCancellationDoesNotReturnAnArchive() async throws {
        let input = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-zip-intent-cancel-\(UUID().uuidString).bin")
        try Data(repeating: 0x5A, count: 8 * 1_048_576).write(to: input)
        defer { try? FileManager.default.removeItem(at: input) }
        let intent = CreateZIPLocallyIntent()
        intent.files = [IntentFile(fileURL: input, filename: "large.bin", type: .data)]

        let task = Task { try await intent.perform() }
        task.cancel()
        do {
            let response = try await task.value
            if let url = response.value?.fileURL { TemporaryFiles.remove(url) }
            Issue.record("Expected ZIP intent cancellation")
        } catch is CancellationError {
            // Expected: intent cancellation reaches the streaming core.
        }
    }
}

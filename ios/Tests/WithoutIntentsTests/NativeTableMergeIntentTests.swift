import AppIntents
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct NativeTableMergeIntentTests {
    @Test
    func requiresAuthenticationAndMapsOnlyTypedErrors() {
        #expect(MergeCSVTablesLocallyIntent.authenticationPolicy == .requiresAuthentication)
        #expect(NativeTableMergeIntentError.map(NativeTableMergeError.noFiles) == .invalidInput)
        #expect(NativeTableMergeIntentError.map(NativeTableMergeError.incompatibleHeaders) == .unsupportedTable)
        #expect(NativeTableMergeIntentError.map(NativeTableMergeError.outputTooLarge(maximumBytes: 1)) == .resourceLimit)
        #expect(NativeTableMergeIntentError.map(NativeTableMergeError.inputChanged) == .processingFailed)
    }

    @Test
    func returnsATypeCheckedMergedCSV() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("without-tablemerge-intent-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let first = root.appendingPathComponent("first.csv"); let second = root.appendingPathComponent("second.csv")
        try Data("name,score\nAda,1\n".utf8).write(to: first); try Data("name,score\nGrace,2\n".utf8).write(to: second)
        let intent = MergeCSVTablesLocallyIntent()
        intent.files = [IntentFile(fileURL: first, filename: "first.csv", type: .commaSeparatedText), IntentFile(fileURL: second, filename: "second.csv", type: .commaSeparatedText)]
        let response = try await intent.perform()
        let output = try #require(response.value)
        #expect(output.type == .commaSeparatedText && output.filename == "without-merged.csv")
        #expect(String(data: output.data, encoding: .utf8)?.contains("Grace,2") == true)
        if let url = output.fileURL { TemporaryFiles.remove(url) }
    }

    @Test
    func cancellationPropagates() async throws {
        let intent = MergeCSVTablesLocallyIntent()
        intent.files = []
        let task = Task { try await intent.perform() }
        task.cancel()
        do { _ = try await task.value; Issue.record("Expected cancellation") }
        catch is CancellationError {}
    }
}

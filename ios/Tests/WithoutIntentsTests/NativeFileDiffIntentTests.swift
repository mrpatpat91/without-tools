import AppIntents
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct NativeFileDiffIntentTests {
    @Test
    func requiresAuthenticationAndOffersOnlyTypedReportViews() {
        #expect(CompareFileTextLocallyIntent.authenticationPolicy == .requiresAuthentication)
        #expect(FileDiffReportStyleIntentValue.allCases.map(\.rawValue) == ["inline", "split"])
    }

    @Test
    func returnsATypedLocalPlainTextReport() async throws {
        let left = try makeTextFile("Alpha beta")
        let right = try makeTextFile("Alpha gamma")
        defer {
            try? FileManager.default.removeItem(at: left)
            try? FileManager.default.removeItem(at: right)
        }
        let intent = CompareFileTextLocallyIntent()
        intent.versionA = IntentFile(fileURL: left, filename: "a.txt", type: .plainText)
        intent.versionB = IntentFile(fileURL: right, filename: "b.txt", type: .plainText)
        intent.reportStyle = .inline
        let response = try await intent.perform()
        let output = try #require(response.value)
        #expect(output.type == .plainText)
        #expect(output.filename == "without-file-text-comparison.txt")
        let report = try #require(String(data: output.data, encoding: .utf8))
        #expect(report.contains("File text comparison") || report.contains("Datei-Textvergleich"))
        if let outputURL = output.fileURL { TemporaryFiles.remove(outputURL) }
    }

    @Test
    func mapsUnsupportedAndOversizedInputsWithoutLeakingDetails() {
        #expect(NativeFileDiffIntentError.map(NativeFileDiffError.unsupportedFormat) == .unsupportedFiles)
        #expect(NativeFileDiffIntentError.map(NativeFileDiffError.encryptedPDF) == .unsupportedFiles)
        #expect(NativeFileDiffIntentError.map(NativeFileDiffError.noSearchableText) == .unsupportedFiles)
        #expect(NativeFileDiffIntentError.map(NativeFileDiffError.inputTooLarge(maximumBytes: 1)) == .processingFailed)
        #expect(NativeFileDiffIntentError.map(NativeFileDiffError.invalidInputCount) == .invalidInput)
    }

    private func makeTextFile(_ contents: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-file-diff-intent-\(UUID().uuidString)")
            .appendingPathExtension("txt")
        try Data(contents.utf8).write(to: url, options: .atomic)
        return url
    }
}

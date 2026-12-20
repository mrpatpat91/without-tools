import AppIntents
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct CSVAnalysisIntentTests {
    @Test
    func requiresAuthenticationAndExposesOnlyNativeDelimiterChoices() {
        #expect(AnalyzeCSVLocallyIntent.authenticationPolicy == .requiresAuthentication)
        #expect(CSVDelimiterIntentValue.allCases.map(\.rawValue) == ["automatic", "comma", "semicolon", "tab", "pipe"])
    }

    @Test
    func mapsParserErrorsWithoutLeakingFileOrFrameworkDetails() {
        #expect(NativeCSVIntentError.map(NativeCSVError.inputTooLarge(maximumBytes: 1)) == .inputTooLarge)
        #expect(NativeCSVIntentError.map(NativeCSVError.headerTooLong(maximumCharacters: 1)) == .unsupportedCSV)
        #expect(NativeCSVIntentError.map(NativeCSVError.malformedCSV(reason: "internal")) == .unsupportedCSV)
        #expect(NativeCSVIntentError.map(NativeCSVError.outputFailed) == .processingFailed)
    }

    @Test
    func returnsATypedLocalPlainTextReport() async throws {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-csv-intent-\(UUID().uuidString).csv")
        try Data("name,score\nAda,1\n".utf8).write(to: url, options: .atomic)
        defer { try? FileManager.default.removeItem(at: url) }

        let intent = AnalyzeCSVLocallyIntent()
        intent.file = IntentFile(fileURL: url, filename: "fixture.csv", type: .commaSeparatedText)
        intent.delimiter = .automatic
        let response = try await intent.perform()
        let output = try #require(response.value)
        #expect(output.type == .plainText)
        #expect(output.filename == "without-csv-analysis.txt")
        #expect(String(data: output.data, encoding: .utf8)?.contains("Data rows: 1") == true)
        if let outputURL = output.fileURL { TemporaryFiles.remove(outputURL) }
    }
}

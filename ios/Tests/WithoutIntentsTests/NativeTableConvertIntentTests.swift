import AppIntents
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct NativeTableConvertIntentTests {
    @Test
    func requiresAuthenticationAndOnlyOffersTheNativeFormats() {
        #expect(ConvertFlatTableLocallyIntent.authenticationPolicy == .requiresAuthentication)
        #expect(NativeTableConvertFormatIntentValue.allCases.map(\.rawValue) == ["csv", "json"])
    }

    @Test
    func mapsCoreFailuresWithoutLeakingFileDetails() {
        #expect(NativeTableConvertIntentError.map(NativeTableConvertError.malformedJSON) == .unsupportedTable)
        #expect(NativeTableConvertIntentError.map(NativeTableConvertError.unsupportedJSONShape) == .unsupportedTable)
        #expect(NativeTableConvertIntentError.map(NativeTableConvertError.inputTooLarge(maximumBytes: 1)) == .processingFailed)
        #expect(NativeTableConvertIntentError.map(NativeTableConvertError.sameFormat) == .invalidInput)
    }

    @Test
    func returnsTypedLocalJSON() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("without-tableconvert-intent-\(UUID().uuidString).csv")
        try Data("name,score\nAda,1\n".utf8).write(to: url, options: .atomic)
        defer { try? FileManager.default.removeItem(at: url) }
        let intent = ConvertFlatTableLocallyIntent()
        intent.file = IntentFile(fileURL: url, filename: "fixture.csv", type: .commaSeparatedText)
        intent.outputFormat = .json
        let response = try await intent.perform()
        let output = try #require(response.value)
        #expect(output.type == .json)
        #expect(output.filename == "without-table-convert.json")
        #expect(String(data: output.data, encoding: .utf8)?.contains("\"name\"") == true)
        if let outputURL = output.fileURL { TemporaryFiles.remove(outputURL) }
    }
}

import AppIntents
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct EverydayIntentsTests {
    @Test
    func qrIntentReturnsTypedPNGFile() async throws {
        let intent = GenerateTextQRCodeIntent()
        intent.text = "https://without.tools"
        let result = try await intent.perform()
        #expect(result.value?.type == .png)
        #expect(result.value?.data.isEmpty == false)
    }

    @Test
    func unitIntentReturnsTypedNumber() async throws {
        let intent = ConvertUnitIntent()
        intent.value = 1
        intent.sourceUnit = .kilometers
        intent.destinationUnit = .meters
        let result = try await intent.perform()
        #expect(result.value == 1_000)
    }
}

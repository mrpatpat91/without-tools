import Foundation
import Testing
@testable import WithoutCore

struct NativeVoiceTranscriptionServiceTests {
    @Test
    func planRejectsUnsafeInputAndDurationBeforeRecognition() throws {
        let aboveLegacyLimit = UInt64(32 * 1_024 * 1_024 + 1)
        let accepted = try NativeVoiceTranscriptionPlan(inputBytes: aboveLegacyLimit, durationSeconds: 12.5)
        #expect(accepted.inputBytes == aboveLegacyLimit)
        #expect(accepted.durationSeconds == 12.5)

        let exactMaximum = try NativeVoiceTranscriptionPlan(
            inputBytes: NativeVoiceTranscriptionLimits.maximumInputBytes,
            durationSeconds: NativeVoiceTranscriptionLimits.maximumDurationSeconds
        )
        #expect(exactMaximum.inputBytes == NativeVoiceTranscriptionLimits.maximumInputBytes)
        #expect(NativeVoiceTranscriptionLimits.maximumStagingChunkBytes == 1 * 1_024 * 1_024)

        #expect(throws: NativeVoiceTranscriptionError.inputTooLarge) {
            try NativeVoiceTranscriptionPlan(
                inputBytes: NativeVoiceTranscriptionLimits.maximumInputBytes + 1,
                durationSeconds: 1
            )
        }
        #expect(throws: NativeVoiceTranscriptionError.invalidDuration) {
            try NativeVoiceTranscriptionPlan(inputBytes: 1, durationSeconds: 0)
        }
        #expect(throws: NativeVoiceTranscriptionError.invalidDuration) {
            try NativeVoiceTranscriptionPlan(
                inputBytes: 1,
                durationSeconds: NativeVoiceTranscriptionLimits.maximumDurationSeconds + 0.001
            )
        }
        #expect(throws: NativeVoiceTranscriptionError.invalidDuration) {
            try NativeVoiceTranscriptionPlan(inputBytes: 1, durationSeconds: .nan)
        }
    }

    @Test
    func explicitLanguagesMapToFixedAppleLocalesAndAutoIsNotAccepted() {
        #expect(NativeVoiceLanguage(catalogValue: "de") == .de)
        #expect(NativeVoiceLanguage(catalogValue: "en") == .en)
        #expect(NativeVoiceLanguage(catalogValue: "auto") == nil)
        #expect(NativeVoiceLanguage.de.localeIdentifier == "de-DE")
        #expect(NativeVoiceLanguage.zh.localeIdentifier == "zh-CN")
        #expect(NativeVoiceLanguage.allCases.count == 15)
        #expect(NativeVoiceTranscriptionProcessor.outputFilename(for: .de) == "without-transcript-de.txt")
        #expect(NativeVoiceTranscriptionProcessor.outputFilename(for: .en) == "without-transcript-en.txt")
    }

    @Test
    func transcriptIsNormalizedWithoutSilentTruncation() throws {
        #expect(
            try NativeVoiceTranscriptionProcessor.normalizedTranscript("  Hello\u{0000}   world\n")
                == "Hello world"
        )
        #expect(throws: NativeVoiceTranscriptionError.emptyTranscript) {
            try NativeVoiceTranscriptionProcessor.normalizedTranscript("\u{0000}\t \n")
        }
        let oversized = String(repeating: "a", count: NativeVoiceTranscriptionLimits.maximumTranscriptUTF8Bytes + 1)
        #expect(throws: NativeVoiceTranscriptionError.transcriptTooLarge) {
            try NativeVoiceTranscriptionProcessor.normalizedTranscript(oversized)
        }
    }
}

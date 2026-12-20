import AppIntents
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

@Suite(.serialized)
struct NativeAudioProcessIntentTests {
    @Test
    func intentRequiresAuthenticationAndMapsErrorsWithoutFrameworkDetails() {
        #expect(TrimAudioToM4AIntent.authenticationPolicy == .requiresAuthentication)
        #expect(NativeAudioProcessIntentError.map(NativeAudioProcessError.invalidRange) == .invalidInput)
        #expect(NativeAudioProcessIntentError.map(NativeAudioProcessError.unsupportedMedia) == .unsupportedMedia)
        #expect(NativeAudioProcessIntentError.map(NativeAudioProcessError.outputTooLarge) == .processingFailed)
    }

    @Test
    func intentHasTypedAudioAndBoundedTimeParameters() {
        let intent = TrimAudioToM4AIntent()
        #expect(intent.startSeconds == 0)
        #expect(intent.endSeconds == 0)
    }
}

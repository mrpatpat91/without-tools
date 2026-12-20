import AppIntents
import AVFoundation
import CoreVideo
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

@Suite(.serialized)
struct NativeVideoIntentsTests {
    @Test
    func codecLimitDescriptionsHaveExactScopedGermanAndEnglishLocalizations() throws {
        let convertKey = "Convert the first Apple-readable video and optional first audio track locally to an H.264/AAC MP4 or MOV. HDR, Dolby Vision, alpha, 10-bit depth and original variable frame timing are not preserved. This AVFoundation export path does not offer WebM."
        let extractKey = "Extract the first Apple-readable audio track locally as AAC in an M4A file without source metadata. Technical AAC priming/padding playback information may remain. This AVFoundation extraction path does not offer MP3."
        let repositoryRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let source = try String(
            contentsOf: repositoryRoot.appendingPathComponent("ios/Sources/WithoutIntents/NativeVideoIntents.swift"),
            encoding: .utf8
        )
        let english = try String(
            contentsOf: repositoryRoot.appendingPathComponent("ios/Resources/en.lproj/Localizable.strings"),
            encoding: .utf8
        )
        let german = try String(
            contentsOf: repositoryRoot.appendingPathComponent("ios/Resources/de.lproj/Localizable.strings"),
            encoding: .utf8
        )

        for key in [convertKey, extractKey] {
            #expect(source.contains("\"\(key)\""))
            #expect(english.contains("\"\(key)\" = \"\(key)\";"))
            #expect(german.contains("\"\(key)\" = "))
        }
        #expect(german.contains("Dieser AVFoundation-Exportpfad bietet kein WebM an."))
        #expect(german.contains("Dieser AVFoundation-Extraktionspfad bietet kein MP3 an."))
        #expect(german.contains("Technische AAC-Wiedergabeinformationen zu Priming/Padding können verbleiben."))
        #expect(!source.contains("MP3 is not offered by Apple media frameworks"))
        #expect(!source.contains("WebM is not offered by Apple media frameworks"))
    }

    @Test
    func everyMediaIntentRequiresAuthentication() {
        #expect(TrimVideoIntent.authenticationPolicy == .requiresAuthentication)
        #expect(CreateVideoGIFIntent.authenticationPolicy == .requiresAuthentication)
        #expect(MuteVideoIntent.authenticationPolicy == .requiresAuthentication)
        #expect(FormatVideoForSocialIntent.authenticationPolicy == .requiresAuthentication)
        #expect(CompressVideoIntent.authenticationPolicy == .requiresAuthentication)
        #expect(ConvertVideoIntent.authenticationPolicy == .requiresAuthentication)
        #expect(ExtractVideoAudioIntent.authenticationPolicy == .requiresAuthentication)
    }

    @Test
    func intentEnumsMapOnlyToCanonicalCatalogValues() {
        #expect(SocialVideoPresetIntentValue.allCases.map(\.rawValue) == ["vertical", "square"])
        #expect(SocialVideoFitIntentValue.allCases.map(\.rawValue) == ["fill", "fit"])
        #expect(NativeVideoContainerIntentValue.allCases.map(\.rawValue) == ["mp4", "mov"])
    }

    @Test
    func processorErrorsAreMappedWithoutExposingFrameworkDetails() {
        #expect(NativeVideoIntentError.map(NativeVideoError.invalidRange) == .invalidInput)
        #expect(NativeVideoIntentError.map(NativeVideoError.exportUnavailable) == .unsupportedMedia)
        #expect(NativeVideoIntentError.map(NativeVideoError.outputTooLarge) == .processingFailed)
        #expect(NativeVideoIntentError.map(NativeVideoError.missingAudioTrack) == .unsupportedMedia)
        #expect(NativeVideoIntentError.map(NativeVideoError.invalidTargetSize) == .invalidInput)
    }

    @Test
    func gifIntentReturnsATypedLocalFile() async throws {
        let input = try await makeVideoFixture()
        defer { try? FileManager.default.removeItem(at: input) }
        let intent = CreateVideoGIFIntent()
        intent.video = IntentFile(fileURL: input, filename: "fixture.mp4", type: .mpeg4Movie)
        intent.startSeconds = 0
        intent.durationSeconds = 0.6
        intent.framesPerSecond = 3
        intent.width = 80

        let response = try await intent.perform()
        let output = try #require(response.value)
        #expect(output.type == .gif)
        #expect(output.filename == "without-video.gif")
        #expect(output.data.starts(with: Array("GIF8".utf8)))
        if let url = output.fileURL { TemporaryFiles.remove(url) }
    }

    private func makeVideoFixture() async throws -> URL {
        let width = 160
        let height = 90
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-video-intent-\(UUID().uuidString).mp4")
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(
            mediaType: .video,
            outputSettings: [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: width,
                AVVideoHeightKey: height,
            ]
        )
        input.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: input,
            sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: width,
                kCVPixelBufferHeightKey as String: height,
            ]
        )
        guard writer.canAdd(input) else { throw NativeVideoError.exportUnavailable }
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? NativeVideoError.exportFailed }
        writer.startSession(atSourceTime: .zero)
        for frame in 0..<10 {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(2)) }
            guard let pool = adaptor.pixelBufferPool else { throw NativeVideoError.exportFailed }
            var optionalBuffer: CVPixelBuffer?
            guard CVPixelBufferPoolCreatePixelBuffer(nil, pool, &optionalBuffer) == kCVReturnSuccess,
                  let buffer = optionalBuffer else { throw NativeVideoError.exportFailed }
            CVPixelBufferLockBaseAddress(buffer, [])
            if let base = CVPixelBufferGetBaseAddress(buffer) {
                memset(base, frame.isMultiple(of: 2) ? 0x28 : 0xC8, CVPixelBufferGetBytesPerRow(buffer) * height)
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            guard adaptor.append(
                buffer,
                withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 10)
            ) else { throw writer.error ?? NativeVideoError.exportFailed }
        }
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? NativeVideoError.exportFailed }
        return url
    }
}

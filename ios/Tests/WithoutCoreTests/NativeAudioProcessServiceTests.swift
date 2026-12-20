import AVFoundation
import AudioToolbox
import Foundation
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativeAudioProcessServiceTests {
    @Test
    func planBoundsInputAndMapsSelectionsToOffsetTrackTimeline() throws {
        let plan = try NativeAudioProcessPlan(sourceDurationSeconds: 10, startSeconds: 2, endSeconds: 6.5)
        #expect(plan.outputDurationSeconds == 4.5)
        let offsetTrack = CMTimeRange(
            start: CMTime(seconds: 5, preferredTimescale: 600),
            duration: CMTime(seconds: 10, preferredTimescale: 600)
        )
        let sourceRange = try plan.sourceTimeRange(in: offsetTrack)
        #expect(sourceRange.start.seconds == 7)
        #expect(sourceRange.duration.seconds == 4.5)

        let non600AlignedTrack = CMTimeRange(
            start: CMTime(value: 17, timescale: 44_100),
            duration: CMTime(value: 44_101, timescale: 44_100)
        )
        let wholeFile = try NativeAudioProcessPlan(
            sourceDurationSeconds: non600AlignedTrack.duration.seconds,
            startSeconds: 0,
            endSeconds: nil
        )
        let fullSourceRange = try wholeFile.sourceTimeRange(in: non600AlignedTrack)
        #expect(CMTimeCompare(fullSourceRange.start, non600AlignedTrack.start) == 0)
        #expect(CMTimeCompare(fullSourceRange.duration, non600AlignedTrack.duration) == 0)

        let explicitSourceEnd = try NativeAudioProcessPlan(
            sourceDurationSeconds: non600AlignedTrack.duration.seconds,
            startSeconds: 0,
            endSeconds: non600AlignedTrack.duration.seconds
        )
        let explicitFullSourceRange = try explicitSourceEnd.sourceTimeRange(in: non600AlignedTrack)
        #expect(CMTimeCompare(explicitFullSourceRange.duration, non600AlignedTrack.duration) == 0)

        #expect(throws: NativeAudioProcessError.invalidRange) {
            try NativeAudioProcessPlan(sourceDurationSeconds: 10, startSeconds: 7, endSeconds: 7)
        }
        #expect(throws: NativeAudioProcessError.invalidDuration) {
            try NativeAudioProcessPlan(
                sourceDurationSeconds: NativeAudioProcessLimits.maximumSourceDurationSeconds + 1,
                startSeconds: 0,
                endSeconds: nil
            )
        }
    }

    @Test
    func appleReadableAudioIsTrimmedWithoutSourceMetadataAsAACM4A() async throws {
        let input = try await makeAudioFixture(seconds: 1)
        defer { try? FileManager.default.removeItem(at: input) }
        let result = try await NativeAudioProcessProcessor.process(
            sourceURL: input,
            startSeconds: 0.2,
            endSeconds: 0.7
        )
        defer { result.remove() }

        #expect(result.contentType == .mpeg4Audio)
        #expect(abs(result.durationSeconds - 0.5) < 0.25)
        #expect(result.byteCount > 0)
        let asset = AVURLAsset(url: result.url)
        #expect(try await asset.loadTracks(withMediaType: .video).isEmpty)
        let track = try #require(try await asset.loadTracks(withMediaType: .audio).first)
        let descriptions = try await track.load(.formatDescriptions)
        #expect(descriptions.first.map(CMFormatDescriptionGetMediaSubType) == kAudioFormatMPEG4AAC)
        let metadata = try await asset.load(.metadata)
        #expect(metadata.allSatisfy { $0.identifier?.rawValue == "itlk/com.apple.iTunes.iTunSMPB" })
        #expect(try await track.load(.metadata).isEmpty)
    }

    @Test
    func rejectsSparseInputBeyondStagingLimitBeforeDecoding() async throws {
        let input = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-audio-oversized-\(UUID().uuidString).m4a")
        #expect(FileManager.default.createFile(atPath: input.path, contents: nil))
        defer { try? FileManager.default.removeItem(at: input) }
        let handle = try FileHandle(forWritingTo: input)
        try handle.truncate(atOffset: NativeAudioProcessLimits.maximumInputBytes + 1)
        try handle.close()
        await #expect(throws: NativeAudioProcessError.inputTooLarge) {
            _ = try await NativeAudioProcessProcessor.process(sourceURL: input)
        }
    }

    private func makeAudioFixture(seconds: Int) async throws -> URL {
        let sampleRate = 44_100
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-audio-fixture-\(UUID().uuidString).m4a")
        let writer = try AVAssetWriter(outputURL: url, fileType: .m4a)
        let input = AVAssetWriterInput(
            mediaType: .audio,
            outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: sampleRate,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 64_000,
            ]
        )
        input.expectsMediaDataInRealTime = false
        guard writer.canAdd(input) else { throw NativeAudioProcessError.exportUnavailable }
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? NativeAudioProcessError.exportFailed }
        writer.startSession(atSourceTime: .zero)

        var format = AudioStreamBasicDescription(
            mSampleRate: Double(sampleRate),
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
            mBytesPerPacket: 2,
            mFramesPerPacket: 1,
            mBytesPerFrame: 2,
            mChannelsPerFrame: 1,
            mBitsPerChannel: 16,
            mReserved: 0
        )
        var description: CMAudioFormatDescription?
        guard CMAudioFormatDescriptionCreate(
            allocator: kCFAllocatorDefault,
            asbd: &format,
            layoutSize: 0,
            layout: nil,
            magicCookieSize: 0,
            magicCookie: nil,
            extensions: nil,
            formatDescriptionOut: &description
        ) == noErr, let description else {
            throw NativeAudioProcessError.exportFailed
        }
        let samplesPerBuffer = 4_410
        for index in 0..<(seconds * sampleRate / samplesPerBuffer) {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(2)) }
            let bytes = Data(count: samplesPerBuffer * 2)
            var block: CMBlockBuffer?
            guard CMBlockBufferCreateWithMemoryBlock(
                allocator: kCFAllocatorDefault,
                memoryBlock: nil,
                blockLength: bytes.count,
                blockAllocator: kCFAllocatorDefault,
                customBlockSource: nil,
                offsetToData: 0,
                dataLength: bytes.count,
                flags: 0,
                blockBufferOut: &block
            ) == kCMBlockBufferNoErr, let block else {
                throw NativeAudioProcessError.exportFailed
            }
            try bytes.withUnsafeBytes { pointer in
                guard CMBlockBufferReplaceDataBytes(
                    with: pointer.baseAddress!,
                    blockBuffer: block,
                    offsetIntoDestination: 0,
                    dataLength: bytes.count
                ) == kCMBlockBufferNoErr else { throw NativeAudioProcessError.exportFailed }
            }
            var timing = CMSampleTimingInfo(
                duration: CMTime(value: 1, timescale: CMTimeScale(sampleRate)),
                presentationTimeStamp: CMTime(value: CMTimeValue(index * samplesPerBuffer), timescale: CMTimeScale(sampleRate)),
                decodeTimeStamp: .invalid
            )
            var sample: CMSampleBuffer?
            var sampleSize = 2
            guard CMSampleBufferCreateReady(
                allocator: kCFAllocatorDefault,
                dataBuffer: block,
                formatDescription: description,
                sampleCount: samplesPerBuffer,
                sampleTimingEntryCount: 1,
                sampleTimingArray: &timing,
                sampleSizeEntryCount: 1,
                sampleSizeArray: &sampleSize,
                sampleBufferOut: &sample
            ) == noErr, let sample, input.append(sample) else {
                throw writer.error ?? NativeAudioProcessError.exportFailed
            }
        }
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? NativeAudioProcessError.exportFailed }
        return url
    }
}

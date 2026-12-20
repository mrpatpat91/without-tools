import AVFoundation
import AudioToolbox
import CoreVideo
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativeVideoServiceTests {
    @Test
    func plansEnforceNativeSafetyCapsAndCatalogSemantics() throws {
        #expect(NativeVideoTimeParser.seconds("1:02.5") == 62.5)
        #expect(NativeVideoTimeParser.seconds("1:02:03,25") == 3_723.25)
        #expect(NativeVideoTimeParser.seconds("1:99") == nil)
        #expect(NativeVideoTimeParser.seconds("unknown") == nil)
        #expect(NativeVideoTimeParser.seconds("1.5:02") == nil)
        #expect(NativeVideoTimeParser.seconds("1:2.1234") == nil)
        #expect(NativeVideoTimeParser.seconds("١٢") == nil)

        let trim = try NativeVideoPlan(
            operation: .trim(startSeconds: 1.25, endSeconds: 5.75),
            sourceDurationSeconds: 10,
            sourceWidth: 1_920,
            sourceHeight: 1_080
        )
        #expect(trim.outputDurationSeconds == 4.5)
        #expect(trim.outputWidth == 1_920)
        #expect(trim.outputHeight == 1_080)

        let gif = try NativeVideoPlan(
            operation: .gif(startSeconds: 0, durationSeconds: 3, framesPerSecond: 12, width: 480),
            sourceDurationSeconds: 10,
            sourceWidth: 1_920,
            sourceHeight: 1_080
        )
        #expect(gif.outputWidth == 480)
        #expect(gif.outputHeight == 270)
        #expect(gif.frameCount == 36)

        let vertical = try NativeVideoPlan(
            operation: .social(preset: .vertical, fit: .fill),
            sourceDurationSeconds: 20,
            sourceWidth: 1_920,
            sourceHeight: 1_080
        )
        #expect(vertical.outputWidth == 1_080)
        #expect(vertical.outputHeight == 1_920)

        #expect(throws: NativeVideoError.invalidRange) {
            try NativeVideoPlan(
                operation: .trim(startSeconds: 5, endSeconds: 5),
                sourceDurationSeconds: 10,
                sourceWidth: 100,
                sourceHeight: 100
            )
        }
        #expect(throws: NativeVideoError.gifLimit) {
            try NativeVideoPlan(
                operation: .gif(startSeconds: 0, durationSeconds: 13, framesPerSecond: 15, width: 720),
                sourceDurationSeconds: 20,
                sourceWidth: 1_920,
                sourceHeight: 1_080
            )
        }
        #expect(NativeVideoAudioFormatValidator.isSafe(sampleRate: 8_000, channels: 1))
        #expect(NativeVideoAudioFormatValidator.isSafe(sampleRate: 192_000, channels: 8))
        #expect(!NativeVideoAudioFormatValidator.isSafe(sampleRate: 7_999, channels: 1))
        #expect(!NativeVideoAudioFormatValidator.isSafe(sampleRate: 192_001, channels: 1))
        #expect(!NativeVideoAudioFormatValidator.isSafe(sampleRate: .infinity, channels: 1))
        #expect(!NativeVideoAudioFormatValidator.isSafe(sampleRate: 44_100, channels: 0))
        #expect(!NativeVideoAudioFormatValidator.isSafe(sampleRate: 44_100, channels: 9))

        let compression = try NativeVideoPlan(
            operation: .compress(targetBytes: NativeVideoLimits.minimumCompressionTargetBytes),
            sourceDurationSeconds: 20,
            sourceWidth: 1_920,
            sourceHeight: 1_080
        )
        #expect(compression.outputDurationSeconds == 20)
        #expect(throws: NativeVideoError.invalidTargetSize) {
            try NativeVideoPlan(
                operation: .compress(targetBytes: NativeVideoLimits.minimumCompressionTargetBytes - 1),
                sourceDurationSeconds: 20,
                sourceWidth: 100,
                sourceHeight: 100
            )
        }
        let audio = try NativeVideoPlan(
            operation: .extractAudio,
            sourceDurationSeconds: 0.5,
            sourceWidth: 0,
            sourceHeight: 0
        )
        #expect(audio.outputWidth == 0 && audio.outputHeight == 0)
        #expect(throws: NativeVideoError.gifLimit) {
            try NativeVideoPlan(
                operation: .gif(startSeconds: 0, durationSeconds: 12, framesPerSecond: 16, width: 720),
                sourceDurationSeconds: 20,
                sourceWidth: 1_920,
                sourceHeight: 1_080
            )
        }
    }

    @Test
    func appleReadableFixtureProducesBoundedAnimatedGIF() async throws {
        let input = try await VideoTestFixture.makeVideo(width: 160, height: 90, seconds: 1)
        defer { try? FileManager.default.removeItem(at: input) }
        let result = try await NativeVideoProcessor.process(
            sourceURL: input,
            operation: .gif(startSeconds: 0, durationSeconds: 0.8, framesPerSecond: 5, width: 80)
        )
        defer { result.remove() }

        #expect(result.contentType == .gif)
        #expect(result.width == 80)
        #expect(result.height == 45)
        #expect(result.frameCount == 4)
        let source = try #require(CGImageSourceCreateWithURL(result.url as CFURL, nil))
        #expect(CGImageSourceGetCount(source) == 4)
        #expect(try Data(contentsOf: result.url).starts(with: Array("GIF8".utf8)))
    }

    @Test
    func appleReadableFixtureTrimsToH264MP4AndRemovesMetadata() async throws {
        let input = try await VideoTestFixture.makeVideo(width: 160, height: 90, seconds: 2)
        defer { try? FileManager.default.removeItem(at: input) }
        #expect(try await AVURLAsset(url: input).load(.metadata).isEmpty == false)
        let result = try await NativeVideoProcessor.process(
            sourceURL: input,
            operation: .trim(startSeconds: 0.4, endSeconds: 1.4)
        )
        defer { result.remove() }

        #expect(result.contentType == .mpeg4Movie)
        #expect(result.wasReencoded)
        let asset = AVURLAsset(url: result.url)
        let duration = try await asset.load(.duration).seconds
        #expect(abs(duration - 1) < 0.15)
        let tracks = try await asset.loadTracks(withMediaType: .video)
        let track = try #require(tracks.first)
        let descriptions = try await track.load(.formatDescriptions)
        let codec = descriptions.first.map(CMFormatDescriptionGetMediaSubType)
        #expect(codec == kCMVideoCodecType_H264)
        #expect(try await asset.load(.metadata).isEmpty)
        #expect(try await asset.loadTracks(withMediaType: .audio).isEmpty)
    }

    @Test
    func rejectsSparseInputBeyondTheStagingLimitBeforeMediaDecode() async throws {
        let input = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-video-oversized-\(UUID().uuidString).mp4")
        #expect(FileManager.default.createFile(atPath: input.path, contents: nil))
        defer { try? FileManager.default.removeItem(at: input) }
        let handle = try FileHandle(forWritingTo: input)
        try handle.truncate(atOffset: NativeVideoLimits.maximumInputBytes + 1)
        try handle.close()

        await #expect(throws: NativeVideoError.inputTooLarge) {
            _ = try await NativeVideoProcessor.process(sourceURL: input, operation: .mute)
        }
    }

    @Test
    func muteUsesOnlyVideoAndSocialProducesExactSquareH264() async throws {
        let input = try await VideoTestFixture.makeVideo(width: 160, height: 90, seconds: 0.6)
        defer { try? FileManager.default.removeItem(at: input) }

        let muted = try await NativeVideoProcessor.process(sourceURL: input, operation: .mute)
        defer { muted.remove() }
        #expect(try await AVURLAsset(url: muted.url).loadTracks(withMediaType: .audio).isEmpty)

        let social = try await NativeVideoProcessor.process(
            sourceURL: input,
            operation: .social(preset: .square, fit: .fit)
        )
        defer { social.remove() }
        #expect(social.width == 1_080)
        #expect(social.height == 1_080)
        let asset = AVURLAsset(url: social.url)
        let track = try #require(try await asset.loadTracks(withMediaType: .video).first)
        let size = try await track.load(.naturalSize)
        #expect(Int(size.width) == 1_080)
        #expect(Int(size.height) == 1_080)
        let descriptions = try await track.load(.formatDescriptions)
        #expect(descriptions.first.map(CMFormatDescriptionGetMediaSubType) == kCMVideoCodecType_H264)
    }

    @Test
    func compressionReportsActualApplePresetDimensionsAndTargetState() async throws {
        let input = try await VideoTestFixture.makeVideo(width: 320, height: 180, seconds: 1)
        defer { try? FileManager.default.removeItem(at: input) }
        let result = try await NativeVideoProcessor.process(
            sourceURL: input,
            operation: .compress(targetBytes: NativeVideoLimits.minimumCompressionTargetBytes)
        )
        defer { result.remove() }

        #expect(result.contentType == .mpeg4Movie)
        #expect(result.metRequestedTarget != nil)
        #expect(result.width > 0 && result.height > 0)
        #expect(result.width <= NativeVideoLimits.maximumSourceEdge)
        #expect(result.height <= NativeVideoLimits.maximumSourceEdge)
        #expect(result.width <= NativeVideoLimits.maximumSourcePixels / result.height)
        let asset = AVURLAsset(url: result.url)
        let track = try #require(try await asset.loadTracks(withMediaType: .video).first)
        let size = try await track.load(.naturalSize)
        #expect(Int(abs(size.width).rounded()) == result.width)
        #expect(Int(abs(size.height).rounded()) == result.height)
    }

    @Test
    func conversionWritesValidatedMOV() async throws {
        let input = try await VideoTestFixture.makeVideo(width: 160, height: 90, seconds: 1)
        defer { try? FileManager.default.removeItem(at: input) }

        let converted = try await NativeVideoProcessor.process(sourceURL: input, operation: .convert(container: .mov))
        defer { converted.remove() }
        #expect(converted.contentType == .quickTimeMovie)
        #expect(converted.url.pathExtension == "mov")
    }

    @Test
    func delayedShortAudioExtractsFromZero() async throws {
        let input = try await VideoTestFixture.makeVideo(
            width: 160,
            height: 90,
            seconds: 1,
            audioStartSeconds: 0.3,
            audioDurationSeconds: 0.4
        )
        defer { try? FileManager.default.removeItem(at: input) }
        let source = AVURLAsset(url: input)
        let sourceAudio = try #require(try await source.loadTracks(withMediaType: .audio).first)
        let sourceAudioRange = try await sourceAudio.load(.timeRange)

        let audio = try await NativeVideoProcessor.process(sourceURL: input, operation: .extractAudio)
        defer { audio.remove() }
        #expect(audio.contentType == .mpeg4Audio)
        #expect(audio.width == 0 && audio.height == 0)
        #expect(abs(audio.durationSeconds - sourceAudioRange.duration.seconds) < 0.08)
        let output = AVURLAsset(url: audio.url)
        #expect(try await output.loadTracks(withMediaType: .video).isEmpty)
        #expect((try await output.loadTracks(withMediaType: .audio)).count == 1)
    }

    @Test
    func videoOperationsMapUITimeRelativeToNonzeroTrackStarts() {
        let videoRange = CMTimeRange(
            start: CMTime(seconds: 0.3, preferredTimescale: 600),
            duration: CMTime(seconds: 0.9, preferredTimescale: 600)
        )
        let trimRange = NativeVideoTrackTimeMapper.sourceRange(
            operation: .trim(startSeconds: 0.1, endSeconds: 0.4),
            videoTimeRange: videoRange
        )
        #expect(abs(trimRange.start.seconds - 0.4) < 0.001)
        #expect(abs(trimRange.duration.seconds - 0.3) < 0.001)
        let fullRange = NativeVideoTrackTimeMapper.sourceRange(operation: .convert(container: .mp4), videoTimeRange: videoRange)
        #expect(abs(fullRange.start.seconds - 0.3) < 0.001)
        #expect(abs(fullRange.duration.seconds - 0.9) < 0.001)
        #expect(abs(
            NativeVideoTrackTimeMapper.absoluteTime(relativeSeconds: 0.2, videoTimeRange: videoRange).seconds - 0.5
        ) < 0.001)

        let nonAlignedRange = CMTimeRange(
            start: CMTime(value: 13_231, timescale: 44_100),
            duration: CMTime(value: 44_101, timescale: 44_100)
        )
        let wholeTrackTrim = NativeVideoTrackTimeMapper.sourceRange(
            operation: .trim(startSeconds: 0.1, endSeconds: nonAlignedRange.duration.seconds),
            videoTimeRange: nonAlignedRange
        )
        #expect(CMTimeCompare(CMTimeRangeGetEnd(wholeTrackTrim), CMTimeRangeGetEnd(nonAlignedRange)) == 0)
    }
}

private enum VideoTestFixture {
    static func makeVideo(
        width: Int,
        height: Int,
        seconds: Double,
        audioStartSeconds: Double? = nil,
        audioDurationSeconds: Double = 0
    ) async throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-video-fixture-\(UUID().uuidString).mp4")
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let title = AVMutableMetadataItem()
        title.identifier = .commonIdentifierTitle
        title.value = "Private fixture title" as NSString
        writer.metadata = [title]
        let input = AVAssetWriterInput(
            mediaType: .video,
            outputSettings: [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: width,
                AVVideoHeightKey: height,
                AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 180_000],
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
        let audioInput: AVAssetWriterInput?
        if audioStartSeconds != nil, audioDurationSeconds > 0 {
            let candidate = AVAssetWriterInput(
                mediaType: .audio,
                outputSettings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVSampleRateKey: 44_100,
                    AVNumberOfChannelsKey: 1,
                    AVEncoderBitRateKey: 64_000,
                ]
            )
            candidate.expectsMediaDataInRealTime = false
            guard writer.canAdd(candidate) else { throw NativeVideoError.exportUnavailable }
            writer.add(candidate)
            audioInput = candidate
        } else {
            audioInput = nil
        }
        guard writer.startWriting() else { throw writer.error ?? NativeVideoError.exportFailed }
        writer.startSession(atSourceTime: .zero)
        let fps = 10
        let frameCount = Int(seconds * Double(fps))
        for frame in 0..<frameCount {
            while !input.isReadyForMoreMediaData {
                try await Task.sleep(for: .milliseconds(2))
            }
            guard let pool = adaptor.pixelBufferPool else { throw NativeVideoError.exportFailed }
            var optionalBuffer: CVPixelBuffer?
            guard CVPixelBufferPoolCreatePixelBuffer(nil, pool, &optionalBuffer) == kCVReturnSuccess,
                  let buffer = optionalBuffer else { throw NativeVideoError.exportFailed }
            CVPixelBufferLockBaseAddress(buffer, [])
            if let base = CVPixelBufferGetBaseAddress(buffer) {
                let byteCount = CVPixelBufferGetBytesPerRow(buffer) * height
                memset(base, frame.isMultiple(of: 2) ? 0x28 : 0xC8, byteCount)
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            guard adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: CMTimeScale(fps))) else {
                throw writer.error ?? NativeVideoError.exportFailed
            }
        }
        input.markAsFinished()
        if let audioInput, let audioStartSeconds {
            let framesPerBuffer = 1_024
            let sampleRate: Double = 44_100
            let bufferCount = Int((audioDurationSeconds * sampleRate / Double(framesPerBuffer)).rounded(.up))
            for index in 0..<bufferCount {
                while !audioInput.isReadyForMoreMediaData {
                    try await Task.sleep(for: .milliseconds(2))
                }
                let presentation = CMTime(
                    seconds: audioStartSeconds + Double(index * framesPerBuffer) / sampleRate,
                    preferredTimescale: 44_100
                )
                let remaining = max(1, Int((audioDurationSeconds * sampleRate).rounded()) - index * framesPerBuffer)
                let sampleCount = min(framesPerBuffer, remaining)
                let buffer = try makeSilentAudioBuffer(sampleCount: sampleCount, presentationTime: presentation)
                guard audioInput.append(buffer) else { throw writer.error ?? NativeVideoError.exportFailed }
            }
            audioInput.markAsFinished()
        }
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? NativeVideoError.exportFailed }
        return url
    }

    private static func makeSilentAudioBuffer(sampleCount: Int, presentationTime: CMTime) throws -> CMSampleBuffer {
        var format = AudioStreamBasicDescription(
            mSampleRate: 44_100,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kLinearPCMFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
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
        ) == noErr, let description else { throw NativeVideoError.exportFailed }
        let byteCount = sampleCount * 2
        var block: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault,
            memoryBlock: nil,
            blockLength: byteCount,
            blockAllocator: kCFAllocatorDefault,
            customBlockSource: nil,
            offsetToData: 0,
            dataLength: byteCount,
            flags: 0,
            blockBufferOut: &block
        ) == kCMBlockBufferNoErr, let block else { throw NativeVideoError.exportFailed }
        let silence = [UInt8](repeating: 0, count: byteCount)
        guard silence.withUnsafeBytes({ pointer in
            CMBlockBufferReplaceDataBytes(
                with: pointer.baseAddress!,
                blockBuffer: block,
                offsetIntoDestination: 0,
                dataLength: byteCount
            )
        }) == kCMBlockBufferNoErr else { throw NativeVideoError.exportFailed }
        var timing = CMSampleTimingInfo(
            duration: CMTime(value: 1, timescale: 44_100),
            presentationTimeStamp: presentationTime,
            decodeTimeStamp: .invalid
        )
        var sampleSize = byteCount / sampleCount
        var buffer: CMSampleBuffer?
        guard CMSampleBufferCreateReady(
            allocator: kCFAllocatorDefault,
            dataBuffer: block,
            formatDescription: description,
            sampleCount: sampleCount,
            sampleTimingEntryCount: 1,
            sampleTimingArray: &timing,
            sampleSizeEntryCount: 1,
            sampleSizeArray: &sampleSize,
            sampleBufferOut: &buffer
        ) == noErr, let buffer else { throw NativeVideoError.exportFailed }
        return buffer
    }
}

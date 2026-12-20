import AVFoundation
import AudioToolbox
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public enum NativeVideoOperation: Equatable, Sendable {
    case trim(startSeconds: Double, endSeconds: Double)
    case gif(startSeconds: Double, durationSeconds: Double, framesPerSecond: Int, width: Int)
    case mute
    case social(preset: NativeSocialVideoPreset, fit: NativeSocialVideoFit)
    /// Writes an H.264/AAC MP4 using bounded Apple export presets. The requested
    /// size is a ceiling, not a claim that every source can reach that size.
    case compress(targetBytes: UInt64)
    /// This AVFoundation export path does not write WebM. Native conversion
    /// deliberately exposes only the two containers it can validate locally.
    case convert(container: NativeVideoContainer)
    /// Extracts the first Apple-readable audio track as AAC in an M4A container.
    case extractAudio
}

public enum NativeVideoContainer: String, CaseIterable, Codable, Sendable {
    case mp4
    case mov

    public var fileType: AVFileType { self == .mp4 ? .mp4 : .mov }
    public var contentType: UTType { self == .mp4 ? .mpeg4Movie : .quickTimeMovie }
    public var filenameExtension: String { rawValue }
}

private extension NativeVideoOperation {
    var isCompression: Bool {
        if case .compress = self { return true }
        return false
    }
}

enum NativeVideoTrackTimeMapper {
    static func sourceRange(
        operation: NativeVideoOperation,
        videoTimeRange: CMTimeRange
    ) -> CMTimeRange {
        switch operation {
        case let .trim(startSeconds, endSeconds):
            let start = CMTimeAdd(
                videoTimeRange.start,
                CMTime(seconds: startSeconds, preferredTimescale: 600)
            )
            // A track's exact duration can be on a non-600-Hz media timescale.
            // Preserve the original endpoint rather than rounding a whole-track
            // trim one tick beyond it.
            let duration = endSeconds == videoTimeRange.duration.seconds
                ? CMTimeSubtract(CMTimeRangeGetEnd(videoTimeRange), start)
                : CMTime(seconds: endSeconds - startSeconds, preferredTimescale: 600)
            return CMTimeRange(
                start: start,
                duration: duration
            )
        default:
            return videoTimeRange
        }
    }

    static func absoluteTime(relativeSeconds: Double, videoTimeRange: CMTimeRange) -> CMTime {
        CMTimeAdd(videoTimeRange.start, CMTime(seconds: relativeSeconds, preferredTimescale: 600))
    }
}

enum NativeVideoAudioFormatValidator {
    static func isSafe(sampleRate: Double, channels: UInt32) -> Bool {
        sampleRate.isFinite &&
            (8_000...192_000).contains(sampleRate) &&
            (1...8).contains(Int(channels))
    }

    static func isSafe(_ descriptions: [CMFormatDescription]) -> Bool {
        !descriptions.isEmpty && descriptions.allSatisfy { description in
            guard let stream = CMAudioFormatDescriptionGetStreamBasicDescription(description) else {
                return false
            }
            return isSafe(
                sampleRate: stream.pointee.mSampleRate,
                channels: stream.pointee.mChannelsPerFrame
            )
        }
    }
}

public enum NativeSocialVideoPreset: String, CaseIterable, Codable, Sendable {
    case vertical
    case square

    public var width: Int { 1_080 }
    public var height: Int { self == .vertical ? 1_920 : 1_080 }
}

public enum NativeSocialVideoFit: String, CaseIterable, Codable, Sendable {
    case fill
    case fit
}

public struct NativeVideoPlan: Equatable, Sendable {
    public let operation: NativeVideoOperation
    public let sourceDurationSeconds: Double
    public let outputDurationSeconds: Double
    public let outputWidth: Int
    public let outputHeight: Int
    public let frameCount: Int?

    public init(
        operation: NativeVideoOperation,
        sourceDurationSeconds: Double,
        sourceWidth: Int,
        sourceHeight: Int
    ) throws {
        guard sourceDurationSeconds.isFinite,
              sourceDurationSeconds > 0,
              sourceDurationSeconds <= NativeVideoLimits.maximumSourceDurationSeconds else {
            throw NativeVideoError.invalidDuration
        }
        if operation != .extractAudio {
            guard sourceWidth > 0,
                  sourceHeight > 0,
                  sourceWidth <= NativeVideoLimits.maximumSourceEdge,
                  sourceHeight <= NativeVideoLimits.maximumSourceEdge,
                  sourceWidth <= NativeVideoLimits.maximumSourcePixels / sourceHeight else {
                throw NativeVideoError.unsupportedDimensions
            }
        }

        self.operation = operation
        self.sourceDurationSeconds = sourceDurationSeconds
        switch operation {
        case let .trim(start, end):
            guard start.isFinite, end.isFinite, start >= 0, end > start, end <= sourceDurationSeconds else {
                throw NativeVideoError.invalidRange
            }
            let duration = end - start
            guard duration <= NativeVideoLimits.maximumExportDurationSeconds else {
                throw NativeVideoError.outputDurationLimit
            }
            outputDurationSeconds = duration
            outputWidth = sourceWidth
            outputHeight = sourceHeight
            frameCount = nil
        case let .gif(start, duration, fps, width):
            guard start.isFinite, duration.isFinite, start >= 0, duration >= 0.1,
                  start < sourceDurationSeconds, start + duration <= sourceDurationSeconds else {
                throw NativeVideoError.invalidRange
            }
            guard duration <= NativeVideoLimits.maximumGIFDurationSeconds,
                  (1...NativeVideoLimits.maximumGIFFPS).contains(fps),
                  (1...NativeVideoLimits.maximumGIFWidth).contains(width) else {
                throw NativeVideoError.gifLimit
            }
            let height = max(1, Int((Double(width) * Double(sourceHeight) / Double(sourceWidth)).rounded()))
            let count = Int(ceil(duration * Double(fps)))
            guard height <= NativeVideoLimits.maximumGIFHeight,
                  width <= NativeVideoLimits.maximumGIFPixelsPerFrame / height,
                  count > 0,
                  count <= NativeVideoLimits.maximumGIFFrames,
                  width * height <= NativeVideoLimits.maximumGIFTotalPixelSamples / count else {
                throw NativeVideoError.gifLimit
            }
            outputDurationSeconds = duration
            outputWidth = width
            outputHeight = height
            frameCount = count
        case .mute:
            guard sourceDurationSeconds <= NativeVideoLimits.maximumExportDurationSeconds else {
                throw NativeVideoError.outputDurationLimit
            }
            outputDurationSeconds = sourceDurationSeconds
            outputWidth = sourceWidth
            outputHeight = sourceHeight
            frameCount = nil
        case let .social(preset, _):
            guard sourceDurationSeconds <= NativeVideoLimits.maximumSocialDurationSeconds else {
                throw NativeVideoError.outputDurationLimit
            }
            outputDurationSeconds = sourceDurationSeconds
            outputWidth = preset.width
            outputHeight = preset.height
            frameCount = nil
        case let .compress(targetBytes):
            guard sourceDurationSeconds <= NativeVideoLimits.maximumCompressionDurationSeconds else {
                throw NativeVideoError.outputDurationLimit
            }
            guard (NativeVideoLimits.minimumCompressionTargetBytes...NativeVideoLimits.maximumOutputBytes).contains(targetBytes) else {
                throw NativeVideoError.invalidTargetSize
            }
            outputDurationSeconds = sourceDurationSeconds
            outputWidth = sourceWidth
            outputHeight = sourceHeight
            frameCount = nil
        case .convert:
            guard sourceDurationSeconds <= NativeVideoLimits.maximumExportDurationSeconds else {
                throw NativeVideoError.outputDurationLimit
            }
            outputDurationSeconds = sourceDurationSeconds
            outputWidth = sourceWidth
            outputHeight = sourceHeight
            frameCount = nil
        case .extractAudio:
            guard sourceDurationSeconds <= NativeVideoLimits.maximumAudioExportDurationSeconds else {
                throw NativeVideoError.outputDurationLimit
            }
            outputDurationSeconds = sourceDurationSeconds
            outputWidth = 0
            outputHeight = 0
            frameCount = nil
        }
    }
}

public enum NativeVideoLimits {
    public static let maximumInputBytes: UInt64 = 512 * 1_024 * 1_024
    public static let maximumSourceDurationSeconds = 4 * 60 * 60.0
    public static let maximumExportDurationSeconds = 2 * 60 * 60.0
    public static let maximumSocialDurationSeconds = 30 * 60.0
    public static let maximumSourceEdge = 8_192
    public static let maximumSourcePixels = 33_554_432
    public static let maximumOutputBytes: UInt64 = 1_024 * 1_024 * 1_024
    public static let maximumCompressionDurationSeconds = 30 * 60.0
    public static let maximumAudioExportDurationSeconds = 2 * 60 * 60.0
    public static let minimumCompressionTargetBytes: UInt64 = 1 * 1_024 * 1_024
    /// Compatible H.264 exports preserve the source's nominal rate up to this
    /// ceiling. Variable-rate input is normalized by AVFoundation.
    public static let maximumExportFrameRate = 60.0
    public static let maximumGIFDurationSeconds = 12.0
    public static let maximumGIFFPS = 15
    public static let maximumGIFWidth = 720
    public static let maximumGIFHeight = 1_280
    public static let maximumGIFFrames = 180
    public static let maximumGIFPixelsPerFrame = 921_600
    /// Bounds the in-memory frame workload and keeps worst-case indexed GIF data
    /// below the encoded output cap, including colour tables and LZW overhead.
    public static let maximumGIFTotalPixelSamples = 16_000_000
    public static let maximumGIFOutputBytes: UInt64 = 50 * 1_024 * 1_024
}

public enum NativeVideoTimeParser {
    /// Parses catalog-compatible seconds, m:ss, or h:mm:ss. Unknown and malformed
    /// values return nil so callers can silently keep their typed defaults.
    public static func seconds(_ value: String) -> Double? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 32 else { return nil }
        let components = trimmed.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard (1...3).contains(components.count) else { return nil }

        func wholeNumber(_ component: String) -> Double? {
            guard !component.isEmpty,
                  component.utf8.allSatisfy({ (48...57).contains($0) }),
                  let number = Double(component), number.isFinite else { return nil }
            return number
        }

        func secondsComponent(_ component: String, mustBeUnderMinute: Bool) -> Double? {
            let normalized = component.replacingOccurrences(of: ",", with: ".")
            let pieces = normalized.split(separator: ".", omittingEmptySubsequences: false)
            guard (1...2).contains(pieces.count),
                  wholeNumber(String(pieces[0])) != nil else { return nil }
            if pieces.count == 2 {
                let fraction = pieces[1]
                guard (1...3).contains(fraction.count),
                      fraction.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
            }
            guard let number = Double(normalized), number.isFinite,
                  !mustBeUnderMinute || number < 60 else { return nil }
            return number
        }

        let result: Double
        switch components.count {
        case 1:
            guard let seconds = secondsComponent(components[0], mustBeUnderMinute: false) else { return nil }
            result = seconds
        case 2:
            guard let minutes = wholeNumber(components[0]),
                  let seconds = secondsComponent(components[1], mustBeUnderMinute: true) else { return nil }
            result = minutes * 60 + seconds
        default:
            guard let hours = wholeNumber(components[0]),
                  let minutes = wholeNumber(components[1]), minutes < 60,
                  let seconds = secondsComponent(components[2], mustBeUnderMinute: true) else { return nil }
            result = hours * 3_600 + minutes * 60 + seconds
        }
        return result.isFinite ? result : nil
    }
}

public enum NativeVideoError: Error, LocalizedError, Equatable {
    case inputTooLarge
    case invalidDuration
    case missingVideoTrack
    case unsupportedDimensions
    case unsupportedMedia
    case invalidRange
    case outputDurationLimit
    case gifLimit
    case stagingFailed
    case exportUnavailable
    case exportFailed
    case outputTooLarge
    case frameGenerationFailed
    case missingAudioTrack
    case invalidTargetSize

    public var errorDescription: String? {
        switch self {
        case .inputTooLarge: "The input exceeds the 512 MiB limit."
        case .invalidDuration: "The local media duration is invalid or exceeds four hours."
        case .missingVideoTrack: "The file has no Apple-readable video track."
        case .unsupportedDimensions: "The video dimensions exceed the local safety limit."
        case .unsupportedMedia: "Apple media frameworks cannot read this file on this device."
        case .invalidRange: "The selected time range is outside the video."
        case .outputDurationLimit: "The requested output exceeds the local duration limit."
        case .gifLimit: "GIF output is limited to 12 seconds, 15 FPS, 720 × 1280 pixels and 180 frames."
        case .stagingFailed: "The selected file could not be copied into protected local staging."
        case .exportUnavailable: "This Apple device cannot export the selected media as the required format."
        case .exportFailed: "The local media export failed."
        case .outputTooLarge: "The result exceeds the local output size limit."
        case .frameGenerationFailed: "A GIF frame could not be decoded locally."
        case .missingAudioTrack: "The file has no Apple-readable audio track."
        case .invalidTargetSize: "The requested target size is outside the local safe range."
        }
    }
}

public struct NativeVideoResult: Sendable {
    public let url: URL
    public let contentType: UTType
    public let durationSeconds: Double
    public let width: Int
    public let height: Int
    public let frameCount: Int?
    public let wasReencoded: Bool
    /// `false` means compression returned the smallest bounded local fallback
    /// after the requested ceiling could not be met. Other operations use nil.
    public let metRequestedTarget: Bool?

    public init(
        url: URL,
        contentType: UTType,
        durationSeconds: Double,
        width: Int,
        height: Int,
        frameCount: Int?,
        wasReencoded: Bool,
        metRequestedTarget: Bool? = nil
    ) {
        self.url = url
        self.contentType = contentType
        self.durationSeconds = durationSeconds
        self.width = width
        self.height = height
        self.frameCount = frameCount
        self.wasReencoded = wasReencoded
        self.metRequestedTarget = metRequestedTarget
    }

    public func remove() { TemporaryFiles.remove(url) }
}

public enum NativeVideoProcessor {
    private final class ExportSessionBox: @unchecked Sendable {
        let value: AVAssetExportSession

        init(_ value: AVAssetExportSession) {
            self.value = value
        }
    }

    public static func process(sourceURL: URL, operation: NativeVideoOperation) async throws -> NativeVideoResult {
        try Task.checkCancellation()
        let stagedURL = try stage(sourceURL)
        defer { try? FileManager.default.removeItem(at: stagedURL.deletingLastPathComponent()) }

        let asset = AVURLAsset(url: stagedURL)
        if operation == .extractAudio {
            guard let audioTrack = try await asset.loadTracks(withMediaType: .audio).first else {
                throw NativeVideoError.missingAudioTrack
            }
            guard NativeVideoAudioFormatValidator.isSafe(try await audioTrack.load(.formatDescriptions)) else {
                throw NativeVideoError.unsupportedMedia
            }
            let audioRange = try await audioTrack.load(.timeRange)
            let plan = try NativeVideoPlan(
                operation: operation,
                sourceDurationSeconds: audioRange.duration.seconds,
                sourceWidth: 0,
                sourceHeight: 0
            )
            return try await exportAudio(audioTrack: audioTrack, plan: plan)
        }
        let videoTracks = try await asset.loadTracks(withMediaType: .video)
        guard let videoTrack = videoTracks.first else { throw NativeVideoError.missingVideoTrack }
        let naturalSize = try await videoTrack.load(.naturalSize)
        let preferredTransform = try await videoTrack.load(.preferredTransform)
        let videoTimeRange = try await videoTrack.load(.timeRange)
        let nominalFrameRate = try await videoTrack.load(.nominalFrameRate)
        let orientedRect = CGRect(origin: .zero, size: naturalSize).applying(preferredTransform)
        let sourceWidth = Int(abs(orientedRect.width).rounded())
        let sourceHeight = Int(abs(orientedRect.height).rounded())
        let plan = try NativeVideoPlan(
            operation: operation,
            sourceDurationSeconds: videoTimeRange.duration.seconds,
            sourceWidth: sourceWidth,
            sourceHeight: sourceHeight
        )

        switch operation {
        case .gif:
            return try await makeGIF(asset: asset, videoTimeRange: videoTimeRange, plan: plan)
        case .trim, .mute, .social, .compress, .convert:
            return try await exportVideo(
                asset: asset,
                videoTrack: videoTrack,
                videoTimeRange: videoTimeRange,
                nominalFrameRate: nominalFrameRate,
                preferredTransform: preferredTransform,
                naturalSize: naturalSize,
                plan: plan
            )
        case .extractAudio:
            throw NativeVideoError.exportFailed
        }
    }

    public static func removeResult(at url: URL) { TemporaryFiles.remove(url) }

    private static func stage(_ sourceURL: URL) throws -> URL {
        let didStart = sourceURL.startAccessingSecurityScopedResource()
        defer { if didStart { sourceURL.stopAccessingSecurityScopedResource() } }
        do {
            let values = try sourceURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard values.isRegularFile == true else { throw NativeVideoError.unsupportedMedia }
            guard let byteCount = values.fileSize, byteCount >= 0,
                  UInt64(byteCount) <= NativeVideoLimits.maximumInputBytes else {
                throw NativeVideoError.inputTooLarge
            }
            let root = TemporaryFiles.inputStagingDirectory()
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            let session = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: session, withIntermediateDirectories: true)
            #if os(iOS)
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: session.path
            )
            #endif
            let ext = TemporaryFiles.safeFilename(sourceURL.pathExtension.lowercased())
            let destination = session.appendingPathComponent("source.\(ext.isEmpty ? "media" : ext)")
            do {
                try copyBounded(sourceURL, to: destination)
                return destination
            } catch is CancellationError {
                try? FileManager.default.removeItem(at: session)
                throw CancellationError()
            } catch let error as NativeVideoError {
                try? FileManager.default.removeItem(at: session)
                throw error
            } catch {
                try? FileManager.default.removeItem(at: session)
                throw NativeVideoError.stagingFailed
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as NativeVideoError {
            throw error
        } catch {
            throw NativeVideoError.stagingFailed
        }
    }

    private static func copyBounded(_ source: URL, to destination: URL) throws {
        guard FileManager.default.createFile(atPath: destination.path, contents: nil) else {
            throw NativeVideoError.stagingFailed
        }
        #if os(iOS)
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.complete],
            ofItemAtPath: destination.path
        )
        #endif
        let input = try FileHandle(forReadingFrom: source)
        let output = try FileHandle(forWritingTo: destination)
        defer {
            try? input.close()
            try? output.close()
        }
        var copied: UInt64 = 0
        while let chunk = try input.read(upToCount: 1_048_576), !chunk.isEmpty {
            try Task.checkCancellation()
            let addition = copied.addingReportingOverflow(UInt64(chunk.count))
            guard !addition.overflow, addition.partialValue <= NativeVideoLimits.maximumInputBytes else {
                throw NativeVideoError.inputTooLarge
            }
            try output.write(contentsOf: chunk)
            copied = addition.partialValue
        }
        guard copied > 0 else { throw NativeVideoError.unsupportedMedia }
        try output.synchronize()
    }

    private static func exportVideo(
        asset: AVAsset,
        videoTrack: AVAssetTrack,
        videoTimeRange: CMTimeRange,
        nominalFrameRate: Float,
        preferredTransform: CGAffineTransform,
        naturalSize: CGSize,
        plan: NativeVideoPlan
    ) async throws -> NativeVideoResult {
        try Task.checkCancellation()
        let composition = AVMutableComposition()
        guard let compositionVideo = composition.addMutableTrack(
            withMediaType: .video,
            preferredTrackID: kCMPersistentTrackID_Invalid
        ) else { throw NativeVideoError.exportFailed }

        let sourceRange = NativeVideoTrackTimeMapper.sourceRange(
            operation: plan.operation,
            videoTimeRange: videoTimeRange
        )
        let sourceStart = sourceRange.start
        let sourceDuration = sourceRange.duration
        try compositionVideo.insertTimeRange(sourceRange, of: videoTrack, at: .zero)

        var includesAudio = false
        if plan.operation != .mute,
           let firstAudio = try await asset.loadTracks(withMediaType: .audio).first {
            let audioRange = try await firstAudio.load(.timeRange)
            let overlap = CMTimeRangeGetIntersection(sourceRange, otherRange: audioRange)
            if overlap.duration.isNumeric, overlap.duration > .zero {
                // A non-overlapping edit-list track is never decoded or copied.
                // Apply decode-complexity bounds only when this export uses it.
                guard NativeVideoAudioFormatValidator.isSafe(try await firstAudio.load(.formatDescriptions)) else {
                    throw NativeVideoError.unsupportedMedia
                }
                guard let compositionAudio = composition.addMutableTrack(
                    withMediaType: .audio,
                    preferredTrackID: kCMPersistentTrackID_Invalid
                ) else { throw NativeVideoError.exportFailed }
                let destinationTime = CMTimeSubtract(overlap.start, sourceStart)
                try compositionAudio.insertTimeRange(overlap, of: firstAudio, at: destinationTime)
                includesAudio = true
            }
        }

        let filename: String
        let outputType: AVFileType
        let contentType: UTType
        switch plan.operation {
        case .trim:
            filename = "without-video-trim.mp4"
            outputType = .mp4
            contentType = .mpeg4Movie
        case .mute:
            filename = "without-video-muted.mp4"
            outputType = .mp4
            contentType = .mpeg4Movie
        case .social:
            filename = "without-video-social.mp4"
            outputType = .mp4
            contentType = .mpeg4Movie
        case .compress:
            filename = "without-video-compressed.mp4"
            outputType = .mp4
            contentType = .mpeg4Movie
        case let .convert(container):
            filename = "without-video-converted.\(container.filenameExtension)"
            outputType = container.fileType
            contentType = container.contentType
        case .gif, .extractAudio:
            throw NativeVideoError.exportFailed
        }
        let partialURL = try makePartialResultURL(filename: filename)
        var committed = false
        defer {
            if !committed {
                try? FileManager.default.removeItem(at: partialURL.deletingLastPathComponent())
            }
        }
        var didUsePassthrough = false

        if plan.operation == .mute,
           let passthrough = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough),
           passthrough.supportedFileTypes.contains(.mp4) {
            do {
                try await runExport(passthrough, outputURL: partialURL, outputType: .mp4, metadata: [])
                didUsePassthrough = true
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                try? FileManager.default.removeItem(at: partialURL)
            }
        }

        if !didUsePassthrough {
            let preset: String
            let outputLimit: UInt64
            switch plan.operation {
            case let .compress(targetBytes):
                // Low quality is the smallest bounded Apple encoder setting. Its
                // output is only accepted as on-target when the final file is at
                // or below the explicit ceiling; otherwise the UI reports it as
                // the smallest local fallback rather than claiming success.
                preset = AVAssetExportPresetLowQuality
                outputLimit = targetBytes
            default:
                preset = AVAssetExportPresetHighestQuality
                outputLimit = NativeVideoLimits.maximumOutputBytes
            }
            guard let exporter = AVAssetExportSession(asset: composition, presetName: preset),
                  exporter.supportedFileTypes.contains(outputType) else {
                throw NativeVideoError.exportUnavailable
            }
            let instruction = AVMutableVideoCompositionInstruction()
            instruction.timeRange = CMTimeRange(start: .zero, duration: sourceDuration)
            let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: compositionVideo)
            let sourceRect = CGRect(origin: .zero, size: naturalSize).applying(preferredTransform)
            let normalized = preferredTransform.concatenating(
                CGAffineTransform(translationX: -sourceRect.minX, y: -sourceRect.minY)
            )
            let transform: CGAffineTransform
            let renderSize: CGSize
            switch plan.operation {
            case let .social(_, fit):
                let target = CGSize(width: plan.outputWidth, height: plan.outputHeight)
                let sx = target.width / abs(sourceRect.width)
                let sy = target.height / abs(sourceRect.height)
                let scale = fit == .fill ? max(sx, sy) : min(sx, sy)
                let scaled = CGSize(width: abs(sourceRect.width) * scale, height: abs(sourceRect.height) * scale)
                let translate = CGAffineTransform(
                    translationX: (target.width - scaled.width) / 2,
                    y: (target.height - scaled.height) / 2
                )
                transform = normalized.concatenating(CGAffineTransform(scaleX: scale, y: scale)).concatenating(translate)
                renderSize = target
            default:
                transform = normalized
                renderSize = CGSize(width: plan.outputWidth, height: plan.outputHeight)
            }
            layer.setTransform(transform, at: .zero)
            instruction.layerInstructions = [layer]
            instruction.backgroundColor = CGColor(gray: 0, alpha: 1)
            let videoComposition = AVMutableVideoComposition()
            videoComposition.instructions = [instruction]
            videoComposition.renderSize = renderSize
            videoComposition.frameDuration = normalizedExportFrameDuration(nominalFrameRate)
            exporter.videoComposition = videoComposition
            do {
                try await runExport(
                    exporter,
                    outputURL: partialURL,
                    outputType: outputType,
                    metadata: [],
                    maximumOutputBytes: outputLimit
                )
            } catch is CancellationError {
                throw CancellationError()
            } catch where plan.operation.isCompression {
                // A file-length ceiling can make AVFoundation reject the export
                // instead of yielding a valid asset. Retry once at its lowest
                // local preset, then return that result explicitly as off-target.
                try? FileManager.default.removeItem(at: partialURL)
                guard let fallback = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetLowQuality),
                      fallback.supportedFileTypes.contains(.mp4) else {
                    throw NativeVideoError.exportUnavailable
                }
                try await runExport(
                    fallback,
                    outputURL: partialURL,
                    outputType: .mp4,
                    metadata: [],
                    maximumOutputBytes: NativeVideoLimits.maximumOutputBytes
                )
            }
        }

        let finalURL: URL
        let validated: (width: Int, height: Int, durationSeconds: Double)
        do {
            validated = try await validateVideoOutput(
                at: partialURL,
                expectedWidth: plan.operation.isCompression ? nil : plan.outputWidth,
                expectedHeight: plan.operation.isCompression ? nil : plan.outputHeight,
                expectedDurationSeconds: plan.outputDurationSeconds,
                requireH264: !didUsePassthrough,
                requireAAC: !didUsePassthrough && includesAudio,
                expectedAudio: includesAudio
            )
            finalURL = try commitResult(
                partialURL,
                filename: filename,
                maximumBytes: NativeVideoLimits.maximumOutputBytes
            )
        } catch {
            try? FileManager.default.removeItem(at: partialURL.deletingLastPathComponent())
            throw error
        }
        committed = true
        return NativeVideoResult(
            url: finalURL,
            contentType: contentType,
            durationSeconds: validated.durationSeconds,
            width: validated.width,
            height: validated.height,
            frameCount: nil,
            wasReencoded: !didUsePassthrough,
            metRequestedTarget: compressionTargetMet(at: finalURL, operation: plan.operation)
        )
    }

    private static func exportAudio(audioTrack firstAudio: AVAssetTrack, plan: NativeVideoPlan) async throws -> NativeVideoResult {
        try Task.checkCancellation()
        let sourceRange = try await firstAudio.load(.timeRange)
        guard sourceRange.duration.isNumeric, sourceRange.duration > .zero else {
            throw NativeVideoError.invalidDuration
        }
        let composition = AVMutableComposition()
        guard let outputTrack = composition.addMutableTrack(
            withMediaType: .audio,
            preferredTrackID: kCMPersistentTrackID_Invalid
        ) else { throw NativeVideoError.exportFailed }
        try outputTrack.insertTimeRange(sourceRange, of: firstAudio, at: .zero)
        guard let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetAppleM4A),
              exporter.supportedFileTypes.contains(.m4a) else {
            throw NativeVideoError.exportUnavailable
        }
        let filename = "without-video-audio.m4a"
        let partialURL = try makePartialResultURL(filename: filename)
        var committed = false
        defer {
            if !committed {
                try? FileManager.default.removeItem(at: partialURL.deletingLastPathComponent())
            }
        }
        do {
            try await runExport(
                exporter,
                outputURL: partialURL,
                outputType: .m4a,
                metadata: [],
                maximumOutputBytes: NativeVideoLimits.maximumOutputBytes
            )
            let outputDuration = try await validateAudioOutput(at: partialURL, expectedDurationSeconds: plan.outputDurationSeconds)
            let finalURL = try commitResult(
                partialURL,
                filename: filename,
                maximumBytes: NativeVideoLimits.maximumOutputBytes
            )
            committed = true
            return NativeVideoResult(
                url: finalURL,
                contentType: .mpeg4Audio,
                durationSeconds: outputDuration,
                width: 0,
                height: 0,
                frameCount: nil,
                wasReencoded: true
            )
        } catch {
            try? FileManager.default.removeItem(at: partialURL.deletingLastPathComponent())
            throw error
        }
    }

    private static func compressionTargetMet(at url: URL, operation: NativeVideoOperation) -> Bool? {
        guard case let .compress(targetBytes) = operation else { return nil }
        return (try? SecurityScopedFileAccess.fileSize(at: url)).map { $0 <= targetBytes } ?? false
    }

    private static func makeGIF(asset: AVAsset, videoTimeRange: CMTimeRange, plan: NativeVideoPlan) async throws -> NativeVideoResult {
        guard case let .gif(start, duration, fps, _) = plan.operation,
              let frameCount = plan.frameCount else { throw NativeVideoError.exportFailed }
        let filename = "without-video.gif"
        let partialURL = try makePartialResultURL(filename: filename)
        var committed = false
        defer {
            if !committed {
                try? FileManager.default.removeItem(at: partialURL.deletingLastPathComponent())
            }
        }
        guard let destination = CGImageDestinationCreateWithURL(
            partialURL as CFURL,
            UTType.gif.identifier as CFString,
            frameCount,
            nil
        ) else { throw NativeVideoError.exportFailed }
        CGImageDestinationSetProperties(destination, [
            kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0],
        ] as CFDictionary)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let delay = 1.0 / Double(fps)
        do {
            for index in 0..<frameCount {
                try Task.checkCancellation()
                let relativeSeconds = min(start + Double(index) * delay, start + duration - 0.001)
                let (image, _) = try await generator.image(
                    at: NativeVideoTrackTimeMapper.absoluteTime(
                        relativeSeconds: relativeSeconds,
                        videoTimeRange: videoTimeRange
                    )
                )
                guard let resized = resize(image, width: plan.outputWidth, height: plan.outputHeight) else {
                    throw NativeVideoError.frameGenerationFailed
                }
                CGImageDestinationAddImage(destination, resized, [
                    kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: delay],
                ] as CFDictionary)
            }
            try Task.checkCancellation()
            guard CGImageDestinationFinalize(destination) else { throw NativeVideoError.exportFailed }
            try Task.checkCancellation()
            guard let source = CGImageSourceCreateWithURL(partialURL as CFURL, nil),
                  CGImageSourceGetCount(source) == frameCount,
                  let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == plan.outputWidth,
                  (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == plan.outputHeight else {
                throw NativeVideoError.exportFailed
            }
            let finalURL = try commitResult(
                partialURL,
                filename: filename,
                maximumBytes: NativeVideoLimits.maximumGIFOutputBytes
            )
            committed = true
            return NativeVideoResult(
                url: finalURL,
                contentType: .gif,
                durationSeconds: plan.outputDurationSeconds,
                width: plan.outputWidth,
                height: plan.outputHeight,
                frameCount: frameCount,
                wasReencoded: true
            )
        } catch {
            generator.cancelAllCGImageGeneration()
            throw error
        }
    }

    private static func resize(_ image: CGImage, width: Int, height: Int) -> CGImage? {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                  data: nil,
                  width: width,
                  height: height,
                  bitsPerComponent: 8,
                  bytesPerRow: 0,
                  space: colorSpace,
                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { return nil }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return context.makeImage()
    }

    private static func runExport(
        _ session: AVAssetExportSession,
        outputURL: URL,
        outputType: AVFileType,
        metadata: [AVMetadataItem],
        maximumOutputBytes: UInt64 = NativeVideoLimits.maximumOutputBytes
    ) async throws {
        // AVAssetExportSession predates Swift concurrency. The box is only used to
        // forward cancellation to this single session; AVFoundation owns its state.
        let box = ExportSessionBox(session)
        session.metadata = metadata
        session.shouldOptimizeForNetworkUse = false
        session.fileLengthLimit = Int64(clamping: maximumOutputBytes)
        try await withTaskCancellationHandler {
            if #available(iOS 18.0, macOS 15.0, *) {
                try await box.value.export(to: outputURL, as: outputType)
            } else {
                box.value.outputURL = outputURL
                box.value.outputFileType = outputType
                try await withCheckedThrowingContinuation { continuation in
                    box.value.exportAsynchronously {
                        switch box.value.status {
                        case .completed: continuation.resume()
                        case .cancelled: continuation.resume(throwing: CancellationError())
                        default: continuation.resume(throwing: NativeVideoError.exportFailed)
                        }
                    }
                }
            }
        } onCancel: {
            box.value.cancelExport()
        }
    }

    private static func normalizedExportFrameDuration(_ nominalFrameRate: Float) -> CMTime {
        let sourceRate = Double(nominalFrameRate)
        let rate = sourceRate.isFinite && sourceRate > 0
            ? min(max(sourceRate, 1), NativeVideoLimits.maximumExportFrameRate)
            : 30
        return CMTime(value: 1_000, timescale: Int32((rate * 1_000).rounded()))
    }

    private static func validateVideoOutput(
        at url: URL,
        expectedWidth: Int?,
        expectedHeight: Int?,
        expectedDurationSeconds: Double,
        requireH264: Bool,
        requireAAC: Bool,
        expectedAudio: Bool
    ) async throws -> (width: Int, height: Int, durationSeconds: Double) {
        let output = AVURLAsset(url: url)
        let videoTracks = try await output.loadTracks(withMediaType: .video)
        guard videoTracks.count == 1, let track = videoTracks.first else {
            throw NativeVideoError.exportFailed
        }
        let size = try await track.load(.naturalSize)
        let transform = try await track.load(.preferredTransform)
        let rect = CGRect(origin: .zero, size: size).applying(transform)
        let width = Int(abs(rect.width).rounded())
        let height = Int(abs(rect.height).rounded())
        guard width > 0, height > 0,
              width <= NativeVideoLimits.maximumSourceEdge,
              height <= NativeVideoLimits.maximumSourceEdge,
              width <= NativeVideoLimits.maximumSourcePixels / height,
              (expectedWidth == nil || width == expectedWidth),
              (expectedHeight == nil || height == expectedHeight) else {
            throw NativeVideoError.exportFailed
        }
        let duration = try await output.load(.duration).seconds
        guard duration.isFinite,
              abs(duration - expectedDurationSeconds) <= 0.2 else {
            throw NativeVideoError.exportFailed
        }
        if requireH264 {
            let descriptions = try await track.load(.formatDescriptions)
            guard descriptions.first.map(CMFormatDescriptionGetMediaSubType) == kCMVideoCodecType_H264 else {
                throw NativeVideoError.exportUnavailable
            }
        }
        let audioTracks = try await output.loadTracks(withMediaType: .audio)
        guard audioTracks.count == (expectedAudio ? 1 : 0) else {
            throw NativeVideoError.exportFailed
        }
        if requireAAC {
            for audioTrack in audioTracks {
                let descriptions = try await audioTrack.load(.formatDescriptions)
                guard descriptions.first.map(CMFormatDescriptionGetMediaSubType) == kAudioFormatMPEG4AAC else {
                    throw NativeVideoError.exportUnavailable
                }
            }
        }
        let metadata = try await output.load(.metadata)
        guard metadata.isEmpty else { throw NativeVideoError.exportFailed }
        for track in videoTracks + audioTracks {
            guard try await track.load(.metadata).isEmpty else { throw NativeVideoError.exportFailed }
        }
        for mediaType in [AVMediaType.text, .subtitle, .closedCaption, .metadata] {
            guard try await output.loadTracks(withMediaType: mediaType).isEmpty else {
                throw NativeVideoError.exportFailed
            }
        }
        guard try await output.load(.availableChapterLocales).isEmpty else {
            throw NativeVideoError.exportFailed
        }
        return (width, height, duration)
    }

    private static func validateAudioOutput(at url: URL, expectedDurationSeconds: Double) async throws -> Double {
        let output = AVURLAsset(url: url)
        guard try await output.loadTracks(withMediaType: .video).isEmpty else {
            throw NativeVideoError.exportFailed
        }
        let audioTracks = try await output.loadTracks(withMediaType: .audio)
        guard audioTracks.count == 1, let audioTrack = audioTracks.first else {
            throw NativeVideoError.exportFailed
        }
        let duration = try await output.load(.duration).seconds
        guard duration.isFinite, abs(duration - expectedDurationSeconds) <= 0.2 else {
            throw NativeVideoError.exportFailed
        }
        let descriptions = try await audioTrack.load(.formatDescriptions)
        guard descriptions.first.map(CMFormatDescriptionGetMediaSubType) == kAudioFormatMPEG4AAC else {
            throw NativeVideoError.exportUnavailable
        }
        let assetMetadata = try await output.load(.metadata)
        let allowedEncoderMetadata = "itlk/com.apple.iTunes.iTunSMPB"
        guard assetMetadata.allSatisfy({ $0.identifier?.rawValue == allowedEncoderMetadata }),
              try await audioTrack.load(.metadata).isEmpty,
              try await output.load(.availableChapterLocales).isEmpty else {
            throw NativeVideoError.exportFailed
        }
        for mediaType in [AVMediaType.text, .subtitle, .closedCaption, .metadata] {
            guard try await output.loadTracks(withMediaType: mediaType).isEmpty else {
                throw NativeVideoError.exportFailed
            }
        }
        return duration
    }

    private static func makePartialResultURL(filename: String) throws -> URL {
        let root = TemporaryFiles.directory()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let session = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: session, withIntermediateDirectories: true)
            #if os(iOS)
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: session.path
            )
            #endif
            let name = (filename as NSString).deletingPathExtension
            let ext = (filename as NSString).pathExtension
            return session.appendingPathComponent(".\(name).partial.\(ext)")
        } catch {
            try? FileManager.default.removeItem(at: session)
            throw NativeVideoError.exportFailed
        }
    }

    private static func commitResult(_ partial: URL, filename: String, maximumBytes: UInt64) throws -> URL {
        do {
            let size = try SecurityScopedFileAccess.fileSize(at: partial)
            guard size > 0, size <= maximumBytes else { throw NativeVideoError.outputTooLarge }
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partial.path)
            #endif
            let final = partial.deletingLastPathComponent().appendingPathComponent(filename)
            try FileManager.default.moveItem(at: partial, to: final)
            return final
        } catch {
            try? FileManager.default.removeItem(at: partial.deletingLastPathComponent())
            if let native = error as? NativeVideoError { throw native }
            throw NativeVideoError.exportFailed
        }
    }
}

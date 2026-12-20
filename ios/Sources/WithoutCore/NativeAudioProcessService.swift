import AVFoundation
import AudioToolbox
import Foundation
import UniformTypeIdentifiers

/// The native audio tool intentionally has a smaller contract than the web
/// implementation. AVFoundation can make a bounded, locally validated AAC/M4A
/// export, but it does not provide a trustworthy EBU R128 normalizer or MP3
/// encoder. Those are therefore not silently approximated here.
public struct NativeAudioProcessPlan: Equatable, Sendable {
    public let startSeconds: Double
    public let endSeconds: Double
    public let sourceDurationSeconds: Double
    private let endsAtSourceEnd: Bool

    public init(sourceDurationSeconds: Double, startSeconds: Double, endSeconds: Double?) throws {
        guard sourceDurationSeconds.isFinite,
              sourceDurationSeconds > 0,
              sourceDurationSeconds <= NativeAudioProcessLimits.maximumSourceDurationSeconds else {
            throw NativeAudioProcessError.invalidDuration
        }
        let resolvedEnd = endSeconds ?? sourceDurationSeconds
        guard startSeconds.isFinite, resolvedEnd.isFinite,
              startSeconds >= 0, resolvedEnd > startSeconds,
              resolvedEnd <= sourceDurationSeconds else {
            throw NativeAudioProcessError.invalidRange
        }
        guard resolvedEnd - startSeconds <= NativeAudioProcessLimits.maximumOutputDurationSeconds else {
            throw NativeAudioProcessError.outputDurationLimit
        }
        self.startSeconds = startSeconds
        self.endSeconds = resolvedEnd
        self.sourceDurationSeconds = sourceDurationSeconds
        // An explicitly entered end can equal the duration shown to the user.
        // Treat that just like an omitted end so a coarse 600 Hz reconstruction
        // cannot extend one tick beyond a 44.1/48 kHz track boundary.
        endsAtSourceEnd = endSeconds == nil || resolvedEnd == sourceDurationSeconds
    }

    public var outputDurationSeconds: Double { endSeconds - startSeconds }

    /// Turns the user-relative selection into the source track's timeline.
    /// Tracks with edit lists can have a non-zero `timeRange.start`.
    public func sourceTimeRange(in trackTimeRange: CMTimeRange) throws -> CMTimeRange {
        let start = CMTimeAdd(
            trackTimeRange.start,
            CMTime(seconds: startSeconds, preferredTimescale: 600)
        )
        let duration: CMTime
        if endsAtSourceEnd {
            // Keep the source end at its original timescale. Reconstructing it
            // at 600 Hz can round just beyond a 44.1 kHz track and reject an
            // otherwise valid whole-file export.
            duration = CMTimeSubtract(trackTimeRange.end, start)
        } else {
            duration = CMTime(seconds: outputDurationSeconds, preferredTimescale: 600)
        }
        let range = CMTimeRange(
            start: start,
            duration: duration
        )
        guard CMTimeRangeContainsTimeRange(trackTimeRange, otherRange: range) else {
            throw NativeAudioProcessError.invalidRange
        }
        return range
    }
}

public enum NativeAudioProcessLimits {
    /// Deliberately lower than the web catalog's generic maximum. This bounds
    /// protected staging on devices that may have limited free storage.
    public static let maximumInputBytes: UInt64 = 256 * 1_024 * 1_024
    public static let maximumOutputBytes: UInt64 = 512 * 1_024 * 1_024
    public static let maximumSourceDurationSeconds = 2 * 60 * 60.0
    public static let maximumOutputDurationSeconds = 2 * 60 * 60.0
    public static let minimumSampleRate = 8_000.0
    public static let maximumSampleRate = 192_000.0
    public static let maximumChannels: UInt32 = 8
}

public enum NativeAudioProcessError: Error, LocalizedError, Equatable {
    case inputTooLarge
    case invalidDuration
    case invalidRange
    case outputDurationLimit
    case unsupportedMedia
    case unsupportedAudioFormat
    case missingAudioTrack
    case stagingFailed
    case exportUnavailable
    case exportFailed
    case outputTooLarge

    public var errorDescription: String? {
        switch self {
        case .inputTooLarge: "The input exceeds the 256 MiB local limit."
        case .invalidDuration: "The audio duration is invalid or exceeds two hours."
        case .invalidRange: "The selected time range is outside the audio."
        case .outputDurationLimit: "The requested output exceeds the two-hour local limit."
        case .unsupportedMedia: "Apple media frameworks cannot read this audio file on this device."
        case .unsupportedAudioFormat: "The readable audio track exceeds the local channel or sample-rate safety limit."
        case .missingAudioTrack: "The file has no Apple-readable audio track."
        case .stagingFailed: "The selected file could not be copied into protected local staging."
        case .exportUnavailable: "This device cannot export the audio as AAC/M4A."
        case .exportFailed: "The local audio export failed."
        case .outputTooLarge: "The result exceeds the local output size limit."
        }
    }
}

public struct NativeAudioProcessResult: Sendable {
    public let url: URL
    public let durationSeconds: Double
    public let byteCount: UInt64
    public let contentType: UTType

    public init(url: URL, durationSeconds: Double, byteCount: UInt64, contentType: UTType = .mpeg4Audio) {
        self.url = url
        self.durationSeconds = durationSeconds
        self.byteCount = byteCount
        self.contentType = contentType
    }

    public func remove() { TemporaryFiles.remove(url) }
}

public enum NativeAudioProcessProcessor {
    private final class ExportSessionBox: @unchecked Sendable {
        let value: AVAssetExportSession
        init(_ value: AVAssetExportSession) { self.value = value }
    }

    /// Processes only after the caller explicitly invokes it. The input is
    /// security-scoped only while it is copied to an app-owned, protected file.
    public static func process(
        sourceURL: URL,
        startSeconds: Double = 0,
        endSeconds: Double? = nil
    ) async throws -> NativeAudioProcessResult {
        try Task.checkCancellation()
        let stagedURL = try stage(sourceURL)
        defer { try? FileManager.default.removeItem(at: stagedURL.deletingLastPathComponent()) }

        let asset = AVURLAsset(url: stagedURL)
        guard let sourceTrack = try await asset.loadTracks(withMediaType: .audio).first else {
            throw NativeAudioProcessError.missingAudioTrack
        }
        try await validateInputTrack(sourceTrack)
        let sourceRange = try await sourceTrack.load(.timeRange)
        let plan = try NativeAudioProcessPlan(
            sourceDurationSeconds: sourceRange.duration.seconds,
            startSeconds: startSeconds,
            endSeconds: endSeconds
        )
        // An audio track may begin after zero because of an edit list. UI and
        // intent seconds are relative to its first readable sample.
        let requestedRange = try plan.sourceTimeRange(in: sourceRange)

        let composition = AVMutableComposition()
        guard let outputTrack = composition.addMutableTrack(
            withMediaType: .audio,
            preferredTrackID: kCMPersistentTrackID_Invalid
        ) else { throw NativeAudioProcessError.exportFailed }
        try outputTrack.insertTimeRange(requestedRange, of: sourceTrack, at: .zero)

        guard let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetAppleM4A),
              exporter.supportedFileTypes.contains(.m4a) else {
            throw NativeAudioProcessError.exportUnavailable
        }
        let partialURL = try makePartialResultURL(filename: "without-audio-trim.m4a")
        var committed = false
        defer {
            if !committed { try? FileManager.default.removeItem(at: partialURL.deletingLastPathComponent()) }
        }
        try await runExport(exporter, outputURL: partialURL)
        let actualDuration = try await validateOutput(at: partialURL, expectedDurationSeconds: plan.outputDurationSeconds)
        let finalURL = try commitResult(partialURL, filename: "without-audio-trim.m4a")
        committed = true
        return NativeAudioProcessResult(
            url: finalURL,
            durationSeconds: actualDuration,
            byteCount: try SecurityScopedFileAccess.fileSize(at: finalURL)
        )
    }

    private static func validateInputTrack(_ track: AVAssetTrack) async throws {
        let descriptions = try await track.load(.formatDescriptions)
        guard !descriptions.isEmpty else { throw NativeAudioProcessError.unsupportedMedia }
        var foundUsableDescription = false
        for description in descriptions {
            guard let stream = CMAudioFormatDescriptionGetStreamBasicDescription(description) else { continue }
            foundUsableDescription = true
            let sampleRate = stream.pointee.mSampleRate
            let channels = stream.pointee.mChannelsPerFrame
            guard sampleRate.isFinite,
                  (NativeAudioProcessLimits.minimumSampleRate...NativeAudioProcessLimits.maximumSampleRate).contains(sampleRate),
                  (1...NativeAudioProcessLimits.maximumChannels).contains(channels) else {
                throw NativeAudioProcessError.unsupportedAudioFormat
            }
        }
        guard foundUsableDescription else { throw NativeAudioProcessError.unsupportedMedia }
    }

    private static func stage(_ sourceURL: URL) throws -> URL {
        let didStart = sourceURL.startAccessingSecurityScopedResource()
        defer { if didStart { sourceURL.stopAccessingSecurityScopedResource() } }
        do {
            let values = try sourceURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard values.isRegularFile == true else { throw NativeAudioProcessError.unsupportedMedia }
            guard let count = values.fileSize, count > 0,
                  UInt64(count) <= NativeAudioProcessLimits.maximumInputBytes else {
                throw NativeAudioProcessError.inputTooLarge
            }
            let root = TemporaryFiles.inputStagingDirectory()
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            let session = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: session, withIntermediateDirectories: true)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: session.path)
            #endif
            let ext = TemporaryFiles.safeFilename(sourceURL.pathExtension.lowercased())
            let destination = session.appendingPathComponent("source.\(ext.isEmpty ? "audio" : ext)")
            do {
                try copyBounded(sourceURL, to: destination)
                return destination
            } catch {
                try? FileManager.default.removeItem(at: session)
                if error is CancellationError { throw CancellationError() }
                if let error = error as? NativeAudioProcessError { throw error }
                throw NativeAudioProcessError.stagingFailed
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as NativeAudioProcessError {
            throw error
        } catch {
            throw NativeAudioProcessError.stagingFailed
        }
    }

    private static func copyBounded(_ source: URL, to destination: URL) throws {
        guard FileManager.default.createFile(atPath: destination.path, contents: nil) else {
            throw NativeAudioProcessError.stagingFailed
        }
        #if os(iOS)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        #endif
        let input = try FileHandle(forReadingFrom: source)
        let output = try FileHandle(forWritingTo: destination)
        defer { try? input.close(); try? output.close() }
        var copied: UInt64 = 0
        while let chunk = try input.read(upToCount: 1_048_576), !chunk.isEmpty {
            try Task.checkCancellation()
            let next = copied.addingReportingOverflow(UInt64(chunk.count))
            guard !next.overflow, next.partialValue <= NativeAudioProcessLimits.maximumInputBytes else {
                throw NativeAudioProcessError.inputTooLarge
            }
            try output.write(contentsOf: chunk)
            copied = next.partialValue
        }
        guard copied > 0 else { throw NativeAudioProcessError.unsupportedMedia }
        try output.synchronize()
    }

    private static func runExport(_ session: AVAssetExportSession, outputURL: URL) async throws {
        let box = ExportSessionBox(session)
        session.metadata = []
        session.shouldOptimizeForNetworkUse = false
        session.fileLengthLimit = Int64(clamping: NativeAudioProcessLimits.maximumOutputBytes)
        try await withTaskCancellationHandler {
            if #available(iOS 18.0, macOS 15.0, *) {
                try await box.value.export(to: outputURL, as: .m4a)
            } else {
                box.value.outputURL = outputURL
                box.value.outputFileType = .m4a
                try await withCheckedThrowingContinuation { continuation in
                    box.value.exportAsynchronously {
                        switch box.value.status {
                        case .completed: continuation.resume()
                        case .cancelled: continuation.resume(throwing: CancellationError())
                        default: continuation.resume(throwing: NativeAudioProcessError.exportFailed)
                        }
                    }
                }
            }
        } onCancel: {
            box.value.cancelExport()
        }
    }

    private static func validateOutput(at url: URL, expectedDurationSeconds: Double) async throws -> Double {
        let asset = AVURLAsset(url: url)
        guard try await asset.loadTracks(withMediaType: .video).isEmpty else {
            throw NativeAudioProcessError.exportFailed
        }
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)
        guard audioTracks.count == 1, let track = audioTracks.first else {
            throw NativeAudioProcessError.exportFailed
        }
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, abs(duration - expectedDurationSeconds) <= 0.25 else {
            throw NativeAudioProcessError.exportFailed
        }
        let descriptions = try await track.load(.formatDescriptions)
        guard descriptions.first.map(CMFormatDescriptionGetMediaSubType) == kAudioFormatMPEG4AAC else {
            throw NativeAudioProcessError.exportUnavailable
        }
        // Core Audio may add the iTunSMPB packet that describes AAC encoder
        // priming/padding. It is playback data, not copied source metadata.
        // Reject every other asset item and all track metadata.
        let assetMetadata = try await asset.load(.metadata)
        let allowedEncoderMetadata = "itlk/com.apple.iTunes.iTunSMPB"
        guard assetMetadata.allSatisfy({ $0.identifier?.rawValue == allowedEncoderMetadata }),
              try await track.load(.metadata).isEmpty,
              try await asset.load(.availableChapterLocales).isEmpty else {
            throw NativeAudioProcessError.exportFailed
        }
        for mediaType in [AVMediaType.text, .subtitle, .closedCaption, .metadata] {
            guard try await asset.loadTracks(withMediaType: mediaType).isEmpty else {
                throw NativeAudioProcessError.exportFailed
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
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: session.path)
            #endif
            return session.appendingPathComponent(".without-audio-trim.partial.m4a")
        } catch {
            try? FileManager.default.removeItem(at: session)
            throw NativeAudioProcessError.exportFailed
        }
    }

    private static func commitResult(_ partial: URL, filename: String) throws -> URL {
        do {
            let size = try SecurityScopedFileAccess.fileSize(at: partial)
            guard size > 0, size <= NativeAudioProcessLimits.maximumOutputBytes else {
                throw NativeAudioProcessError.outputTooLarge
            }
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partial.path)
            #endif
            let final = partial.deletingLastPathComponent().appendingPathComponent(filename)
            try FileManager.default.moveItem(at: partial, to: final)
            return final
        } catch let error as NativeAudioProcessError {
            try? FileManager.default.removeItem(at: partial.deletingLastPathComponent())
            throw error
        } catch {
            try? FileManager.default.removeItem(at: partial.deletingLastPathComponent())
            throw NativeAudioProcessError.exportFailed
        }
    }
}

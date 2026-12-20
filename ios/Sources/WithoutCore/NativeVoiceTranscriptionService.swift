@preconcurrency import AVFoundation
import Darwin
import Foundation
@preconcurrency import Speech

/// The native voice tool deliberately relies only on Apple's local Speech
/// recognizer. It never falls back to a network recognizer or bundles a model:
/// recognition proceeds only when the selected locale advertises an on-device
/// recognizer and the request has `requiresOnDeviceRecognition` set.
public enum NativeVoiceTranscriptionLimits {
    /// Bounds protected local staging and the source decoder's I/O. It is not
    /// a decoded-audio-memory allowance: recognition remains limited to five
    /// minutes. One GiB admits ordinary five-minute high-resolution PCM/WAV
    /// recordings while preventing an arbitrarily large Files-provider item
    /// from consuming device storage indefinitely.
    public static let maximumInputBytes: UInt64 = 1 * 1_024 * 1_024 * 1_024
    /// Security-scoped input is copied in this fixed-size chunk; no source
    /// file, including a >32 MiB WAV, is materialized as one Data value.
    public static let maximumStagingChunkBytes = 1 * 1_024 * 1_024
    public static let maximumDurationSeconds = 5 * 60.0
    public static let maximumTranscriptUTF8Bytes = 1 * 1_024 * 1_024
    /// A failed local recognizer must not retain the protected staged input
    /// indefinitely. This includes time for an at-most-five-minute source.
    public static let recognitionTimeoutSeconds = 10 * 60.0
}

/// These are explicit language choices, not language identification. Apple
/// determines which of them are installed for on-device recognition at runtime.
public enum NativeVoiceLanguage: String, CaseIterable, Sendable, Hashable, Identifiable {
    case de
    case en
    case fr
    case es
    case it
    case pt
    case nl
    case pl
    case tr
    case uk
    case ru
    case ar
    case zh
    case ja
    case ko

    public var id: String { rawValue }

    public init?(catalogValue: String) {
        self.init(rawValue: catalogValue)
    }

    public var localeIdentifier: String {
        switch self {
        case .de: "de-DE"
        case .en: "en-US"
        case .fr: "fr-FR"
        case .es: "es-ES"
        case .it: "it-IT"
        case .pt: "pt-BR"
        case .nl: "nl-NL"
        case .pl: "pl-PL"
        case .tr: "tr-TR"
        case .uk: "uk-UA"
        case .ru: "ru-RU"
        case .ar: "ar-SA"
        case .zh: "zh-CN"
        case .ja: "ja-JP"
        case .ko: "ko-KR"
        }
    }

    public var germanName: String {
        switch self {
        case .de: "Deutsch"
        case .en: "Englisch"
        case .fr: "Französisch"
        case .es: "Spanisch"
        case .it: "Italienisch"
        case .pt: "Portugiesisch"
        case .nl: "Niederländisch"
        case .pl: "Polnisch"
        case .tr: "Türkisch"
        case .uk: "Ukrainisch"
        case .ru: "Russisch"
        case .ar: "Arabisch"
        case .zh: "Chinesisch"
        case .ja: "Japanisch"
        case .ko: "Koreanisch"
        }
    }

    public var englishName: String {
        switch self {
        case .de: "German"
        case .en: "English"
        case .fr: "French"
        case .es: "Spanish"
        case .it: "Italian"
        case .pt: "Portuguese"
        case .nl: "Dutch"
        case .pl: "Polish"
        case .tr: "Turkish"
        case .uk: "Ukrainian"
        case .ru: "Russian"
        case .ar: "Arabic"
        case .zh: "Chinese"
        case .ja: "Japanese"
        case .ko: "Korean"
        }
    }
}

public struct NativeVoiceTranscriptionPlan: Equatable, Sendable {
    public let inputBytes: UInt64
    public let durationSeconds: Double

    public init(inputBytes: UInt64, durationSeconds: Double) throws {
        guard inputBytes > 0, inputBytes <= NativeVoiceTranscriptionLimits.maximumInputBytes else {
            throw NativeVoiceTranscriptionError.inputTooLarge
        }
        guard durationSeconds.isFinite,
              durationSeconds > 0,
              durationSeconds <= NativeVoiceTranscriptionLimits.maximumDurationSeconds else {
            throw NativeVoiceTranscriptionError.invalidDuration
        }
        self.inputBytes = inputBytes
        self.durationSeconds = durationSeconds
    }
}

public enum NativeVoiceTranscriptionError: Error, LocalizedError, Equatable, Sendable {
    case inputTooLarge
    case invalidInput
    case stagingFailed
    case noAudioTrack
    case invalidDuration
    case authorizationDenied
    case authorizationRestricted
    case speechUnavailable
    case onDeviceRecognitionUnavailable
    case emptyTranscript
    case transcriptTooLarge
    case recognitionTimedOut
    case recognitionFailed

    public var errorDescription: String? {
        switch self {
        case .inputTooLarge: "The input exceeds the 1 GiB local staging limit."
        case .invalidInput: "The selected item is not a readable local audio file."
        case .stagingFailed: "The selected audio could not be copied into protected local staging."
        case .noAudioTrack: "The selected file has no Apple-readable audio track."
        case .invalidDuration: "The audio duration is invalid or exceeds five minutes."
        case .authorizationDenied: "Speech recognition permission was denied."
        case .authorizationRestricted: "Speech recognition is restricted on this device."
        case .speechUnavailable: "Speech recognition is not currently available on this device."
        case .onDeviceRecognitionUnavailable: "The selected language has no on-device recognizer on this device."
        case .emptyTranscript: "The on-device recognizer did not return text."
        case .transcriptTooLarge: "The transcript exceeds the local one-megabyte limit."
        case .recognitionTimedOut: "The local recognizer did not finish within the safety limit."
        case .recognitionFailed: "The local speech recognition failed."
        }
    }
}

public struct NativeVoiceTranscriptionResult: Sendable {
    public let url: URL
    public let transcript: String
    public let language: NativeVoiceLanguage
    public let sourceDurationSeconds: Double

    public var filename: String { url.lastPathComponent }
    public var byteCount: Int { transcript.lengthOfBytes(using: .utf8) }

    public func remove() { TemporaryFiles.remove(url) }
}

public enum NativeVoiceTranscriptionProcessor {
    /// This is the only processing entry point. Calling it is an explicit user
    /// action; it requests Speech permission only at this point and never runs
    /// from a catalog/deep-link preset or App Intent.
    public static func transcribe(
        sourceURL: URL,
        language: NativeVoiceLanguage
    ) async throws -> NativeVoiceTranscriptionResult {
        try Task.checkCancellation()

        // Reject unreadable, oversized and overlong input before asking for a
        // privacy-sensitive Speech permission. The protected staging session
        // is removed on every path, including cancellation and permission
        // denial.
        let stagedURL = try stage(sourceURL)
        defer { try? FileManager.default.removeItem(at: stagedURL.deletingLastPathComponent()) }
        let duration = try await validatedAudioDuration(at: stagedURL)
        try Task.checkCancellation()

        try await requireAuthorizedSpeechRecognition()
        // The system permission sheet can outlive the calling view. If the
        // caller cancelled while it was visible, do not create a recognizer or
        // start processing after a later Allow response.
        try Task.checkCancellation()
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language.localeIdentifier)) else {
            throw NativeVoiceTranscriptionError.speechUnavailable
        }
        guard recognizer.supportsOnDeviceRecognition else {
            throw NativeVoiceTranscriptionError.onDeviceRecognitionUnavailable
        }
        guard recognizer.isAvailable else {
            throw NativeVoiceTranscriptionError.speechUnavailable
        }
        let transcript = try await recognizeOnDevice(
            stagedURL: stagedURL,
            recognizer: recognizer
        )
        let normalized = try normalizedTranscript(transcript)
        try Task.checkCancellation()
        let filename = outputFilename(for: language)
        let outputURL: URL
        do {
            outputURL = try TemporaryFiles.write(Data(normalized.utf8), filename: filename)
        } catch {
            throw NativeVoiceTranscriptionError.recognitionFailed
        }
        if Task.isCancelled {
            TemporaryFiles.remove(outputURL)
            throw CancellationError()
        }
        return NativeVoiceTranscriptionResult(
            url: outputURL,
            transcript: normalized,
            language: language,
            sourceDurationSeconds: duration
        )
    }

    static func outputFilename(for language: NativeVoiceLanguage) -> String {
        "without-transcript-\(language.rawValue).txt"
    }

    /// Makes a share-safe plain-text result. It does not silently truncate text
    /// or preserve arbitrary control characters returned by a framework.
    public static func normalizedTranscript(_ value: String) throws -> String {
        var output = ""
        output.reserveCapacity(min(value.count, 32_768))
        for scalar in value.unicodeScalars {
            switch scalar.value {
            case 0x0A, 0x0D, 0x09:
                output.unicodeScalars.append(scalar)
            case 0x00...0x1F, 0x7F...0x9F:
                output.append(" ")
            default:
                output.unicodeScalars.append(scalar)
            }
        }
        let collapsed = output
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !collapsed.isEmpty else { throw NativeVoiceTranscriptionError.emptyTranscript }
        guard collapsed.lengthOfBytes(using: .utf8) <= NativeVoiceTranscriptionLimits.maximumTranscriptUTF8Bytes else {
            throw NativeVoiceTranscriptionError.transcriptTooLarge
        }
        return collapsed
    }

    private static func requireAuthorizedSpeechRecognition() async throws {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized:
            return
        case .denied:
            throw NativeVoiceTranscriptionError.authorizationDenied
        case .restricted:
            throw NativeVoiceTranscriptionError.authorizationRestricted
        case .notDetermined:
            let status = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
            }
            switch status {
            case .authorized: return
            case .denied: throw NativeVoiceTranscriptionError.authorizationDenied
            case .restricted: throw NativeVoiceTranscriptionError.authorizationRestricted
            case .notDetermined: throw NativeVoiceTranscriptionError.speechUnavailable
            @unknown default: throw NativeVoiceTranscriptionError.speechUnavailable
            }
        @unknown default:
            throw NativeVoiceTranscriptionError.speechUnavailable
        }
    }

    private static func validatedAudioDuration(at url: URL) async throws -> Double {
        let asset = AVURLAsset(url: url)
        guard let audioTrack = try await asset.loadTracks(withMediaType: .audio).first else {
            throw NativeVoiceTranscriptionError.noAudioTrack
        }
        let range = try await audioTrack.load(.timeRange)
        let bytes = try SecurityScopedFileAccess.fileSize(at: url)
        return try NativeVoiceTranscriptionPlan(
            inputBytes: UInt64(bytes),
            durationSeconds: range.duration.seconds
        ).durationSeconds
    }

    private static func recognizeOnDevice(
        stagedURL: URL,
        recognizer: SFSpeechRecognizer
    ) async throws -> String {
        let request = SFSpeechURLRecognitionRequest(url: stagedURL)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        let box = VoiceRecognitionTaskBox()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                box.install(continuation: continuation)
                let task = recognizer.recognitionTask(with: request) { result, error in
                    if error != nil {
                        box.finish(throwing: NativeVoiceTranscriptionError.recognitionFailed)
                    } else if let result, result.isFinal {
                        box.finish(returning: result.bestTranscription.formattedString)
                    }
                }
                box.install(task: task)
                box.armTimeout(after: NativeVoiceTranscriptionLimits.recognitionTimeoutSeconds)
            }
        } onCancel: {
            box.cancel()
        }
    }

    private static func stage(_ sourceURL: URL) throws -> URL {
        let startedScope = sourceURL.startAccessingSecurityScopedResource()
        defer { if startedScope { sourceURL.stopAccessingSecurityScopedResource() } }
        do {
            let values = try sourceURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard values.isRegularFile == true,
                  let size = values.fileSize,
                  size > 0 else {
                throw NativeVoiceTranscriptionError.invalidInput
            }
            guard UInt64(size) <= NativeVoiceTranscriptionLimits.maximumInputBytes else {
                throw NativeVoiceTranscriptionError.inputTooLarge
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
                if let error = error as? NativeVoiceTranscriptionError { throw error }
                throw NativeVoiceTranscriptionError.stagingFailed
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as NativeVoiceTranscriptionError {
            throw error
        } catch {
            throw NativeVoiceTranscriptionError.stagingFailed
        }
    }

    private static func copyBounded(_ source: URL, to destination: URL) throws {
        // Resolve the user-selected leaf exactly once. O_NOFOLLOW rejects a
        // symlink swap, and the descriptor snapshots detect mutation during
        // the bounded copy.
        let descriptor = Darwin.open(source.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
        guard descriptor >= 0 else { throw NativeVoiceTranscriptionError.invalidInput }
        let input = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? input.close() }
        let before = try descriptorSnapshot(descriptor)
        guard before.byteCount > 0 else { throw NativeVoiceTranscriptionError.invalidInput }
        guard before.byteCount <= NativeVoiceTranscriptionLimits.maximumInputBytes else {
            throw NativeVoiceTranscriptionError.inputTooLarge
        }

        var attributes = [FileAttributeKey: Any]()
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.complete
        #endif
        guard FileManager.default.createFile(atPath: destination.path, contents: nil, attributes: attributes) else {
            throw NativeVoiceTranscriptionError.stagingFailed
        }
        let output = try FileHandle(forWritingTo: destination)
        defer { try? output.close() }
        var copied: UInt64 = 0
        while let chunk = try input.read(upToCount: NativeVoiceTranscriptionLimits.maximumStagingChunkBytes), !chunk.isEmpty {
            try Task.checkCancellation()
            let next = copied.addingReportingOverflow(UInt64(chunk.count))
            guard !next.overflow,
                  next.partialValue <= before.byteCount,
                  next.partialValue <= NativeVoiceTranscriptionLimits.maximumInputBytes else {
                throw NativeVoiceTranscriptionError.invalidInput
            }
            try output.write(contentsOf: chunk)
            copied = next.partialValue
        }
        let after = try descriptorSnapshot(descriptor)
        guard copied == before.byteCount, after == before else {
            throw NativeVoiceTranscriptionError.invalidInput
        }
        try output.synchronize()
    }

    private struct FileSnapshot: Equatable {
        let device: UInt64
        let inode: UInt64
        let byteCount: UInt64
        let modificationSeconds: Int64
        let modificationNanoseconds: Int64
        let changeSeconds: Int64
        let changeNanoseconds: Int64
    }

    private static func descriptorSnapshot(_ descriptor: Int32) throws -> FileSnapshot {
        var information = Darwin.stat()
        guard Darwin.fstat(descriptor, &information) == 0,
              (information.st_mode & S_IFMT) == S_IFREG,
              information.st_size >= 0 else {
            throw NativeVoiceTranscriptionError.invalidInput
        }
        return FileSnapshot(
            device: UInt64(UInt32(bitPattern: information.st_dev)),
            inode: UInt64(information.st_ino),
            byteCount: UInt64(information.st_size),
            modificationSeconds: Int64(information.st_mtimespec.tv_sec),
            modificationNanoseconds: Int64(information.st_mtimespec.tv_nsec),
            changeSeconds: Int64(information.st_ctimespec.tv_sec),
            changeNanoseconds: Int64(information.st_ctimespec.tv_nsec)
        )
    }
}

/// Speech callbacks are not actor-isolated. This short-lived box serializes
/// continuation, timeout and cancellation ownership without retaining input or
/// transcript bytes beyond the active recognition task.
private final class VoiceRecognitionTaskBox: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<String, Error>?
    private var task: SFSpeechRecognitionTask?
    private var timeout: DispatchWorkItem?
    private var pendingResult: Result<String, Error>?
    private var finished = false

    func install(continuation: CheckedContinuation<String, Error>) {
        lock.lock()
        if let result = pendingResult {
            pendingResult = nil
            lock.unlock()
            continuation.resume(with: result)
            return
        }
        self.continuation = continuation
        lock.unlock()
    }

    func install(task: SFSpeechRecognitionTask) {
        lock.lock()
        self.task = task
        let shouldCancel = finished
        lock.unlock()
        if shouldCancel { task.cancel() }
    }

    func armTimeout(after seconds: Double) {
        let item = DispatchWorkItem { [weak self] in self?.timeOut() }
        lock.lock()
        if finished {
            lock.unlock()
            return
        }
        timeout = item
        lock.unlock()
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + seconds, execute: item)
    }

    func finish(returning transcript: String) {
        resolve(.success(transcript), cancelTask: false)
    }

    func finish(throwing error: Error) {
        resolve(.failure(error), cancelTask: true)
    }

    func cancel() {
        resolve(.failure(CancellationError()), cancelTask: true)
    }

    private func timeOut() {
        resolve(.failure(NativeVoiceTranscriptionError.recognitionTimedOut), cancelTask: true)
    }

    private func resolve(_ result: Result<String, Error>, cancelTask: Bool) {
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        finished = true
        let continuation = self.continuation
        self.continuation = nil
        if continuation == nil {
            pendingResult = result
        }
        let task = self.task
        let timeout = self.timeout
        self.timeout = nil
        lock.unlock()
        timeout?.cancel()
        if cancelTask { task?.cancel() }
        continuation?.resume(with: result)
    }
}

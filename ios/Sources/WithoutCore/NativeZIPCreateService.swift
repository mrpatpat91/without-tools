import Darwin
import Foundation

private let nativeZIPMaximumSafeEntryComponentBytes = 96

/// A deliberately narrow local ZIP creator.  It writes uncompressed (STORE)
/// entries only, so it never needs a compression library or archive reader.
/// Extraction is intentionally not implemented: treating untrusted archive
/// paths, symlinks and decompression limits as safe is a different processor.
public struct NativeZIPCreateLimits: Sendable, Equatable {
    private static let bytesPerMiB: UInt64 = 1_048_576
    private static let productionMaximumFiles = 20
    private static let productionMaximumBytesPerFile: UInt64 = 200 * bytesPerMiB
    private static let productionMaximumTotalInputBytes: UInt64 = 500 * bytesPerMiB
    private static let productionMaximumEntryNameBytes: UInt64 = UInt64(
        "file-\(productionMaximumFiles)-".utf8.count + nativeZIPMaximumSafeEntryComponentBytes
    )
    private static let zipStoreEntryOverheadBytes: UInt64 = 30 + 16 + 46
    private static let zipEndOfCentralDirectoryBytes: UInt64 = 22
    // 20 × (30-byte local header + 16-byte descriptor + 46-byte central
    // header + two 104-byte entry names) + 22-byte EOCD = 6,022 bytes.
    // A 6 KiB allowance admits every deterministic production archive while
    // retaining a hard, ZIP32-safe disk/output bound.
    private static let productionMaximumArchiveOverheadBytes: UInt64 =
        zipEndOfCentralDirectoryBytes
        + UInt64(productionMaximumFiles) * (zipStoreEntryOverheadBytes + 2 * productionMaximumEntryNameBytes)
    private static let productionOutputOverheadAllowanceBytes: UInt64 = {
        let allowance = UInt64(6 * 1_024)
        precondition(productionMaximumArchiveOverheadBytes <= allowance)
        return allowance
    }()

    /// Internal verification seam for the deterministic 20-entry ZIP32
    /// metadata calculation that protects the production output allowance.
    static let productionMaximumArchiveOverheadBytesForTesting = productionMaximumArchiveOverheadBytes

    public var maximumFiles: Int
    public var maximumBytesPerFile: UInt64
    public var maximumTotalInputBytes: UInt64
    public var maximumOutputBytes: UInt64

    public init(
        maximumFiles: Int,
        maximumBytesPerFile: UInt64,
        maximumTotalInputBytes: UInt64,
        maximumOutputBytes: UInt64
    ) {
        self.maximumFiles = maximumFiles
        self.maximumBytesPerFile = maximumBytesPerFile
        self.maximumTotalInputBytes = maximumTotalInputBytes
        self.maximumOutputBytes = maximumOutputBytes
    }

    /// The archive is streamed, not assembled in memory.  The total cap still
    /// prevents accidental disk exhaustion and bounds the exported artifact.
    public static let production = NativeZIPCreateLimits(
        maximumFiles: productionMaximumFiles,
        maximumBytesPerFile: productionMaximumBytesPerFile,
        maximumTotalInputBytes: productionMaximumTotalInputBytes,
        maximumOutputBytes: productionMaximumTotalInputBytes + productionOutputOverheadAllowanceBytes
    )

    /// Formats a byte limit with binary units without losing a small explicit
    /// metadata allowance such as the ZIP writer's 6 KiB output headroom.
    public static func formattedByteLimit(_ bytes: UInt64) -> String {
        let mebibytes = bytes / bytesPerMiB
        let remainder = bytes % bytesPerMiB
        guard mebibytes > 0 else {
            return bytes.isMultiple(of: 1_024) ? "\(bytes / 1_024) KiB" : "\(bytes) B"
        }
        guard remainder > 0 else { return "\(mebibytes) MiB" }
        return remainder.isMultiple(of: 1_024)
            ? "\(mebibytes) MiB + \(remainder / 1_024) KiB"
            : "\(mebibytes) MiB + \(remainder) B"
    }
}

public struct NativeZIPCreateResult: Sendable, Equatable {
    public let url: URL
    public let filename: String
    public let entryNames: [String]
    public let byteCount: UInt64

    public func remove() { TemporaryFiles.remove(url) }
}

public enum NativeZIPCreateError: Error, LocalizedError, Equatable, Sendable {
    case noFiles
    case tooManyFiles(maximumFiles: Int)
    case duplicateInput
    case invalidInputName
    case duplicateNormalizedName
    case unreadableInput
    case symbolicLinkInput
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case inputChanged
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case .noFiles: "Choose one or more files."
        case let .tooManyFiles(maximumFiles): "Choose at most \(maximumFiles) files."
        case .duplicateInput: "Choose each file only once."
        case .invalidInputName: "A selected filename cannot be stored safely in this ZIP."
        case .duplicateNormalizedName: "Selected filenames collide after safe ZIP name normalization. Rename one file and retry."
        case .unreadableInput: "A selected item is not a readable regular file."
        case .symbolicLinkInput: "Symbolic links cannot be added to a ZIP."
        case let .inputTooLarge(maximumBytes): "A selected file exceeds the local \(NativeZIPCreateLimits.formattedByteLimit(maximumBytes)) safety limit."
        case let .totalInputTooLarge(maximumBytes): "The selected files exceed the combined \(NativeZIPCreateLimits.formattedByteLimit(maximumBytes)) safety limit."
        case .inputChanged: "A selected file changed while it was being archived. Choose it again and retry."
        case let .outputTooLarge(maximumBytes): "The ZIP exceeds the local \(NativeZIPCreateLimits.formattedByteLimit(maximumBytes)) output limit."
        case .outputFailed: "The local ZIP could not be created."
        }
    }
}

public enum NativeZIPCreateService {
    private static let localHeaderSignature: UInt32 = 0x0403_4B50
    private static let centralHeaderSignature: UInt32 = 0x0201_4B50
    private static let dataDescriptorSignature: UInt32 = 0x0807_4B50
    private static let endOfCentralDirectorySignature: UInt32 = 0x0605_4B50
    private static let storedMethod: UInt16 = 0
    private static let dataDescriptorFlag: UInt16 = 1 << 3
    private static let utf8Flag: UInt16 = 1 << 11
    private static let minimumVersion: UInt16 = 20
    private static let fixedDOSTime: UInt16 = 0
    private static let fixedDOSDate: UInt16 = 33 // 1980-01-01
    private static let copyChunkBytes = 1_048_576
    /// Internal test visibility for the fixed upper bound passed to each
    /// `FileHandle.read(upToCount:)` call in the streaming copy loop.
    static let copyChunkBytesForTesting = copyChunkBytes

    /// Creates a ZIP with safe, flat entry names.  Original directories are
    /// never represented, and all entries are uncompressed regular-file bytes.
    public static func createArchive(
        from inputURLs: [URL],
        filename: String = "without-files.zip",
        limits: NativeZIPCreateLimits = .production
    ) async throws -> NativeZIPCreateResult {
        let worker = Task.detached(priority: .userInitiated) {
            try createArchiveSynchronously(from: inputURLs, filename: filename, limits: limits)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    /// Internal deterministic seam for mutation/race tests. Production callers
    /// always use `createArchive`, whose pre-copy hook is nil.
    static func createArchiveForTesting(
        from inputURLs: [URL],
        filename: String = "without-files.zip",
        limits: NativeZIPCreateLimits = .production,
        afterPreflight: @escaping () throws -> Void
    ) throws -> NativeZIPCreateResult {
        try createArchiveSynchronously(
            from: inputURLs,
            filename: filename,
            limits: limits,
            afterPreflight: afterPreflight
        )
    }

    private static func createArchiveSynchronously(
        from inputURLs: [URL],
        filename: String,
        limits: NativeZIPCreateLimits,
        afterPreflight: (() throws -> Void)? = nil
    ) throws -> NativeZIPCreateResult {
        guard limits.maximumFiles > 0, limits.maximumBytesPerFile > 0,
              limits.maximumTotalInputBytes > 0, limits.maximumOutputBytes > 0,
              limits.maximumFiles <= Int(UInt16.max),
              limits.maximumBytesPerFile <= UInt64(UInt32.max),
              limits.maximumTotalInputBytes <= UInt64(UInt32.max),
              limits.maximumOutputBytes <= UInt64(UInt32.max) else {
            throw NativeZIPCreateError.outputFailed
        }
        guard !inputURLs.isEmpty else { throw NativeZIPCreateError.noFiles }
        guard inputURLs.count <= limits.maximumFiles else {
            throw NativeZIPCreateError.tooManyFiles(maximumFiles: limits.maximumFiles)
        }
        try Task.checkCancellation()
        let entries = try preflight(inputURLs, limits: limits)
        let expectedSize = try predictedArchiveSize(entries)
        guard expectedSize <= limits.maximumOutputBytes else {
            throw NativeZIPCreateError.outputTooLarge(maximumBytes: limits.maximumOutputBytes)
        }
        try afterPreflight?()
        try Task.checkCancellation()

        let safeFilename = TemporaryFiles.safeFilename(filename.hasSuffix(".zip") ? filename : "\(filename).zip")
        let root = TemporaryFiles.directory()
        let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let partialURL = directory.appendingPathComponent("partial.zip", isDirectory: false)
        let finalURL = directory.appendingPathComponent(safeFilename, isDirectory: false)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: directory.path)
            guard FileManager.default.createFile(atPath: partialURL.path, contents: nil, attributes: [.protectionKey: FileProtectionType.complete]) else {
                throw NativeZIPCreateError.outputFailed
            }
            #else
            guard FileManager.default.createFile(atPath: partialURL.path, contents: nil) else {
                throw NativeZIPCreateError.outputFailed
            }
            #endif
            let handle = try FileHandle(forWritingTo: partialURL)
            var handleClosed = false
            defer { if !handleClosed { try? handle.close() } }
            var writer = NativeZIPFileWriter(handle: handle)
            var centralRecords: [CentralRecord] = []
            centralRecords.reserveCapacity(entries.count)
            for entry in entries {
                try Task.checkCancellation()
                let offset = try writer.offset()
                let name = Data(entry.archiveName.utf8)
                guard let nameLength = UInt16(exactly: name.count), let localOffset = UInt32(exactly: offset) else {
                    throw NativeZIPCreateError.outputFailed
                }
                try writer.append(localHeaderSignature)
                try writer.append(minimumVersion)
                try writer.append(dataDescriptorFlag | utf8Flag)
                try writer.append(storedMethod)
                try writer.append(fixedDOSTime)
                try writer.append(fixedDOSDate)
                try writer.append(UInt32(0)) // CRC and sizes follow as a descriptor.
                try writer.append(UInt32(0))
                try writer.append(UInt32(0))
                try writer.append(nameLength)
                try writer.append(UInt16(0))
                try writer.append(name)
                let checksum = try copy(entry, into: &writer, limits: limits)
                try writer.append(dataDescriptorSignature)
                try writer.append(checksum)
                try writer.append(entry.byteCount)
                try writer.append(entry.byteCount)
                centralRecords.append(CentralRecord(name: name, checksum: checksum, byteCount: entry.byteCount, localOffset: localOffset))
            }
            let centralOffset = try writer.offset()
            guard let centralOffset32 = UInt32(exactly: centralOffset) else { throw NativeZIPCreateError.outputFailed }
            for record in centralRecords {
                try Task.checkCancellation()
                guard let nameLength = UInt16(exactly: record.name.count) else { throw NativeZIPCreateError.outputFailed }
                try writer.append(centralHeaderSignature)
                try writer.append(minimumVersion)
                try writer.append(minimumVersion)
                try writer.append(dataDescriptorFlag | utf8Flag)
                try writer.append(storedMethod)
                try writer.append(fixedDOSTime)
                try writer.append(fixedDOSDate)
                try writer.append(record.checksum)
                try writer.append(record.byteCount)
                try writer.append(record.byteCount)
                try writer.append(nameLength)
                try writer.append(UInt16(0))
                try writer.append(UInt16(0))
                try writer.append(UInt16(0))
                try writer.append(UInt16(0))
                try writer.append(UInt32(0))
                try writer.append(record.localOffset)
                try writer.append(record.name)
            }
            let finalSize = try writer.offset()
            guard let centralSize = UInt32(exactly: finalSize - centralOffset),
                  let entryCount = UInt16(exactly: centralRecords.count) else { throw NativeZIPCreateError.outputFailed }
            try writer.append(endOfCentralDirectorySignature)
            try writer.append(UInt16(0))
            try writer.append(UInt16(0))
            try writer.append(entryCount)
            try writer.append(entryCount)
            try writer.append(centralSize)
            try writer.append(centralOffset32)
            try writer.append(UInt16(0))
            try handle.synchronize()
            let outputBytes = try writer.offset()
            guard outputBytes == expectedSize, outputBytes <= limits.maximumOutputBytes else {
                throw NativeZIPCreateError.outputTooLarge(maximumBytes: limits.maximumOutputBytes)
            }
            try Task.checkCancellation()
            try handle.close()
            handleClosed = true
            try FileManager.default.moveItem(at: partialURL, to: finalURL)
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: finalURL.path)
            #endif
            try Task.checkCancellation()
            return NativeZIPCreateResult(url: finalURL, filename: safeFilename, entryNames: entries.map(\.archiveName), byteCount: outputBytes)
        } catch is CancellationError {
            try? FileManager.default.removeItem(at: directory)
            throw CancellationError()
        } catch let error as NativeZIPCreateError {
            try? FileManager.default.removeItem(at: directory)
            throw error
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw NativeZIPCreateError.outputFailed
        }
    }

    private static func preflight(_ inputURLs: [URL], limits: NativeZIPCreateLimits) throws -> [InputEntry] {
        var inputs: [InputEntry] = []
        var seenURLs: Set<URL> = []
        var seenFileIdentities: Set<FileIdentity> = []
        var seenNames: Set<String> = []
        var seenEntryComponents: Set<String> = []
        var total: UInt64 = 0
        for (index, url) in inputURLs.enumerated() {
            try Task.checkCancellation()
            let standardized = url.standardizedFileURL
            guard seenURLs.insert(standardized).inserted else { throw NativeZIPCreateError.duplicateInput }
            let originalName = url.lastPathComponent
            let normalizedName = originalName.precomposedStringWithCanonicalMapping.lowercased()
            guard isSafeSourceName(originalName), !normalizedName.isEmpty else { throw NativeZIPCreateError.invalidInputName }
            guard seenNames.insert(normalizedName).inserted else { throw NativeZIPCreateError.duplicateNormalizedName }
            let safeComponent = safeEntryComponent(originalName)
            guard seenEntryComponents.insert(safeComponent.lowercased()).inserted else {
                throw NativeZIPCreateError.duplicateNormalizedName
            }
            let snapshot = try snapshot(for: url)
            guard seenFileIdentities.insert(snapshot.identity).inserted else {
                throw NativeZIPCreateError.duplicateInput
            }
            guard snapshot.byteCount <= limits.maximumBytesPerFile else {
                throw NativeZIPCreateError.inputTooLarge(maximumBytes: limits.maximumBytesPerFile)
            }
            let byteCount = UInt64(snapshot.byteCount)
            guard byteCount <= limits.maximumTotalInputBytes,
                  total <= limits.maximumTotalInputBytes - byteCount else {
                throw NativeZIPCreateError.totalInputTooLarge(maximumBytes: limits.maximumTotalInputBytes)
            }
            total += byteCount
            let ordinal = index + 1
            let archiveName = "file-\(ordinal < 10 ? "0\(ordinal)" : "\(ordinal)")-\(safeComponent)"
            guard archiveName.utf8.count <= Int(UInt16.max) else { throw NativeZIPCreateError.invalidInputName }
            inputs.append(InputEntry(url: url, archiveName: archiveName, snapshot: snapshot))
        }
        return inputs
    }

    private static func snapshot(for url: URL) throws -> FileSnapshot {
        try withOpenedRegularFile(at: url) { _, snapshot in snapshot }
    }

    /// Opens the selected leaf with `O_NOFOLLOW` and derives every safety
    /// property from that descriptor. The pathname is never checked and then
    /// reopened as a separate trust decision.
    private static func withOpenedRegularFile<T>(
        at url: URL,
        _ operation: (FileHandle, FileSnapshot) throws -> T
    ) throws -> T {
        try SecurityScopedFileAccess.withAccess(to: url) {
            let descriptor = Darwin.open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
            guard descriptor >= 0 else {
                if errno == ELOOP { throw NativeZIPCreateError.symbolicLinkInput }
                throw NativeZIPCreateError.unreadableInput
            }
            let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
            defer { try? handle.close() }
            let openedSnapshot = try descriptorSnapshot(descriptor)
            return try operation(handle, openedSnapshot)
        }
    }

    private static func descriptorSnapshot(_ descriptor: Int32) throws -> FileSnapshot {
        var information = Darwin.stat()
        guard Darwin.fstat(descriptor, &information) == 0 else {
            throw NativeZIPCreateError.unreadableInput
        }
        guard (information.st_mode & S_IFMT) == S_IFREG,
              information.st_size >= 0,
              let byteCount = UInt32(exactly: information.st_size) else {
            throw NativeZIPCreateError.unreadableInput
        }
        return FileSnapshot(
            identity: FileIdentity(
                device: UInt64(UInt32(bitPattern: information.st_dev)),
                inode: UInt64(information.st_ino)
            ),
            byteCount: byteCount,
            modificationSeconds: Int64(information.st_mtimespec.tv_sec),
            modificationNanoseconds: Int64(information.st_mtimespec.tv_nsec),
            changeSeconds: Int64(information.st_ctimespec.tv_sec),
            changeNanoseconds: Int64(information.st_ctimespec.tv_nsec)
        )
    }

    private static func copy(_ entry: InputEntry, into writer: inout NativeZIPFileWriter, limits: NativeZIPCreateLimits) throws -> UInt32 {
        try withOpenedRegularFile(at: entry.url) { input, before in
            guard before == entry.snapshot else {
                throw NativeZIPCreateError.inputChanged
            }
            var copied: UInt64 = 0
            var crc = NativeZIPCRC32()
            while true {
                let next: Data?
                do {
                    next = try input.read(upToCount: copyChunkBytes)
                } catch {
                    throw NativeZIPCreateError.unreadableInput
                }
                guard let chunk = next, !chunk.isEmpty else { break }
                try Task.checkCancellation()
                guard copied <= UInt64(entry.snapshot.byteCount),
                      UInt64(chunk.count) <= UInt64(entry.snapshot.byteCount) - copied else {
                    throw NativeZIPCreateError.inputChanged
                }
                copied += UInt64(chunk.count)
                crc.update(chunk)
                do {
                    try writer.append(chunk)
                } catch {
                    throw NativeZIPCreateError.outputFailed
                }
            }
            guard copied == UInt64(entry.snapshot.byteCount), copied <= limits.maximumBytesPerFile else {
                throw NativeZIPCreateError.inputChanged
            }
            let after = try descriptorSnapshot(input.fileDescriptor)
            guard after == before else { throw NativeZIPCreateError.inputChanged }
            return crc.finalized
        }
    }

    private static func predictedArchiveSize(_ entries: [InputEntry]) throws -> UInt64 {
        var total: UInt64 = 22
        for entry in entries {
            let nameBytes = UInt64(entry.archiveName.utf8.count)
            let overhead = UInt64(30 + 16 + 46) + nameBytes * 2
            let byteCount = UInt64(entry.snapshot.byteCount)
            guard overhead <= UInt64.max - byteCount,
                  total <= UInt64.max - overhead - byteCount else {
                throw NativeZIPCreateError.outputFailed
            }
            total += overhead + byteCount
        }
        return total
    }

    private static func isSafeSourceName(_ name: String) -> Bool {
        guard !name.isEmpty, name != ".", name != "..", !name.contains("/"), !name.contains("\\"), !name.unicodeScalars.contains(where: { $0.value == 0 }) else { return false }
        return name.unicodeScalars.allSatisfy { scalar in scalar.value >= 0x20 && scalar.value != 0x7F }
    }

    private static func safeEntryComponent(_ name: String) -> String {
        let pieces = name.unicodeScalars.map { scalar -> String in
            switch scalar.value {
            case 0x30...0x39, 0x41...0x5A, 0x61...0x7A, 0x2D, 0x2E, 0x5F:
                String(scalar)
            default:
                "-"
            }
        }
        let compact = pieces.joined().replacingOccurrences(of: "--", with: "-")
        let result = compact.trimmingCharacters(in: CharacterSet(charactersIn: ".-"))
        return String((result.isEmpty ? "file" : result).prefix(nativeZIPMaximumSafeEntryComponentBytes))
    }

    private struct InputEntry {
        let url: URL
        let archiveName: String
        let snapshot: FileSnapshot

        var byteCount: UInt32 { snapshot.byteCount }
    }

    private struct FileIdentity: Hashable {
        let device: UInt64
        let inode: UInt64
    }

    private struct FileSnapshot: Equatable {
        let identity: FileIdentity
        let byteCount: UInt32
        let modificationSeconds: Int64
        let modificationNanoseconds: Int64
        let changeSeconds: Int64
        let changeNanoseconds: Int64
    }

    private struct CentralRecord {
        let name: Data
        let checksum: UInt32
        let byteCount: UInt32
        let localOffset: UInt32
    }
}

private struct NativeZIPFileWriter {
    let handle: FileHandle

    func offset() throws -> UInt64 { try handle.offset() }
    func append(_ value: UInt16) throws { try append(Data([UInt8(truncatingIfNeeded: value), UInt8(truncatingIfNeeded: value >> 8)])) }
    func append(_ value: UInt32) throws {
        try append(Data([UInt8(truncatingIfNeeded: value), UInt8(truncatingIfNeeded: value >> 8), UInt8(truncatingIfNeeded: value >> 16), UInt8(truncatingIfNeeded: value >> 24)]))
    }
    func append(_ data: Data) throws { try handle.write(contentsOf: data) }
}

private struct NativeZIPCRC32 {
    private var value: UInt32 = 0xFFFF_FFFF
    mutating func update(_ data: Data) {
        for byte in data {
            let index = Int((value ^ UInt32(byte)) & 0xFF)
            value = (value >> 8) ^ NativeZIPCRC32.table[index]
        }
    }
    var finalized: UInt32 { value ^ 0xFFFF_FFFF }
    private static let table: [UInt32] = (0..<256).map { raw in
        var value = UInt32(raw)
        for _ in 0..<8 { value = value & 1 == 1 ? (value >> 1) ^ 0xEDB8_8320 : value >> 1 }
        return value
    }
}

import CryptoKit
import Foundation

public struct SHA256Result: Sendable, Hashable {
    public let hexadecimal: String
    public let inputBytes: UInt64
    public let matchesExpected: Bool?

    public init(hexadecimal: String, inputBytes: UInt64, matchesExpected: Bool?) {
        self.hexadecimal = hexadecimal
        self.inputBytes = inputBytes
        self.matchesExpected = matchesExpected
    }
}

public enum SHA256ServiceError: Error, LocalizedError, Equatable {
    case fileTooLarge(maximumBytes: UInt64)
    case invalidExpectedHash

    public var errorDescription: String? {
        switch self {
        case let .fileTooLarge(maximumBytes):
            "The file exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .invalidExpectedHash:
            "The expected SHA-256 value must contain exactly 64 hexadecimal characters."
        }
    }
}

public enum SHA256Service {
    /// Hashing retains only one 1 MiB chunk. There is no product raw-byte cap;
    /// UInt64 remains the concrete byte-count bound exposed by FileHandle.
    public static let defaultMaximumBytes: UInt64? = nil
    private static let chunkBytes = 1_048_576

    public static func hashFile(
        at url: URL,
        expectedHash: String? = nil,
        maximumBytes: UInt64? = defaultMaximumBytes
    ) async throws -> SHA256Result {
        let worker = Task.detached(priority: .userInitiated) {
            try hashFileSynchronously(at: url, expectedHash: expectedHash, maximumBytes: maximumBytes)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func hash(
        data: Data,
        expectedHash: String? = nil,
        maximumBytes: UInt64? = defaultMaximumBytes
    ) throws -> SHA256Result {
        if let maximumBytes, UInt64(data.count) > maximumBytes {
            throw SHA256ServiceError.fileTooLarge(maximumBytes: maximumBytes)
        }
        let expected = try normalizedExpectedHash(expectedHash)
        var hasher = SHA256()
        var offset = data.startIndex
        while offset < data.endIndex {
            let end = data.index(offset, offsetBy: min(chunkBytes, data.distance(from: offset, to: data.endIndex)))
            hasher.update(data: data[offset..<end])
            offset = end
        }
        return result(from: hasher.finalize(), inputBytes: UInt64(data.count), expected: expected)
    }

    public static func normalizedExpectedHash(_ value: String?) throws -> String? {
        guard var normalized = value?.trimmingCharacters(in: .whitespacesAndNewlines), !normalized.isEmpty else {
            return nil
        }

        let lowercased = normalized.lowercased()
        if lowercased.hasPrefix("sha-256:") {
            normalized.removeFirst("sha-256:".count)
        } else if lowercased.hasPrefix("sha256:") {
            normalized.removeFirst("sha256:".count)
        }
        normalized.removeAll(where: { $0.isWhitespace })
        normalized = normalized.lowercased()
        guard normalized.count == 64, normalized.allSatisfy({ $0.isHexDigit }) else {
            throw SHA256ServiceError.invalidExpectedHash
        }
        return normalized
    }

    private static func hashFileSynchronously(
        at url: URL,
        expectedHash: String?,
        maximumBytes: UInt64?
    ) throws -> SHA256Result {
        let expected = try normalizedExpectedHash(expectedHash)
        return try SecurityScopedFileAccess.withAccess(to: url) {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }

            var hasher = SHA256()
            var readBytes: UInt64 = 0
            while true {
                try Task.checkCancellation()
                guard let data = try handle.read(upToCount: chunkBytes), !data.isEmpty else { break }
                let chunkCount = UInt64(data.count)
                if let maximumBytes,
                   chunkCount > maximumBytes || readBytes > maximumBytes - chunkCount {
                    throw SHA256ServiceError.fileTooLarge(maximumBytes: maximumBytes)
                }
                let (nextReadBytes, overflow) = readBytes.addingReportingOverflow(chunkCount)
                guard !overflow else {
                    throw SHA256ServiceError.fileTooLarge(maximumBytes: UInt64.max)
                }
                readBytes = nextReadBytes
                hasher.update(data: data)
            }
            return result(from: hasher.finalize(), inputBytes: readBytes, expected: expected)
        }
    }

    private static func result(
        from digest: SHA256.Digest,
        inputBytes: UInt64,
        expected: String?
    ) -> SHA256Result {
        let hexadecimal = digest.map { String(format: "%02x", $0) }.joined()
        return SHA256Result(
            hexadecimal: hexadecimal,
            inputBytes: inputBytes,
            matchesExpected: expected.map { constantTimeEqual(hexadecimal, $0) }
        )
    }

    private static func constantTimeEqual(_ left: String, _ right: String) -> Bool {
        let lhs = Array(left.utf8)
        let rhs = Array(right.utf8)
        var difference = lhs.count ^ rhs.count
        for index in 0..<max(lhs.count, rhs.count) {
            let a = index < lhs.count ? lhs[index] : 0
            let b = index < rhs.count ? rhs[index] : 0
            difference |= Int(a ^ b)
        }
        return difference == 0
    }
}

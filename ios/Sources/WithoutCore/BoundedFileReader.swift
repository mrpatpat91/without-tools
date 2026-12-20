import Foundation

public enum BoundedFileError: Error, LocalizedError, Equatable {
    case inputTooLarge(maximumBytes: UInt64)
    case unreadable

    public var errorDescription: String? {
        switch self {
        case let .inputTooLarge(maximumBytes):
            "The file exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .unreadable:
            "The file could not be read."
        }
    }
}

public enum BoundedFileReader {
    public static func read(
        from url: URL,
        maximumBytes: UInt64
    ) throws -> Data {
        try SecurityScopedFileAccess.withAccess(to: url) {
            let handle: FileHandle
            do {
                handle = try FileHandle(forReadingFrom: url)
            } catch {
                throw BoundedFileError.unreadable
            }
            defer { try? handle.close() }

            var output = Data()
            output.reserveCapacity(Int(min(maximumBytes, 1_048_576)))
            var total: UInt64 = 0
            do {
                while let chunk = try handle.read(upToCount: 1_048_576), !chunk.isEmpty {
                    try Task.checkCancellation()
                    guard UInt64(chunk.count) <= maximumBytes - total else {
                        throw BoundedFileError.inputTooLarge(maximumBytes: maximumBytes)
                    }
                    total += UInt64(chunk.count)
                    output.append(chunk)
                }
                return output
            } catch let error as BoundedFileError {
                throw error
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                throw BoundedFileError.unreadable
            }
        }
    }
}

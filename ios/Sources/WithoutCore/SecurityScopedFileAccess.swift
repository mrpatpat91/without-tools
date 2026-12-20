import Foundation

public enum SecurityScopedFileAccess {
    public static func withAccess<T>(to url: URL, _ operation: () throws -> T) rethrows -> T {
        let didStart = url.startAccessingSecurityScopedResource()
        defer {
            if didStart {
                url.stopAccessingSecurityScopedResource()
            }
        }
        return try operation()
    }

    public static func fileSize(at url: URL) throws -> UInt64 {
        try withAccess(to: url) {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            return try handle.seekToEnd()
        }
    }
}

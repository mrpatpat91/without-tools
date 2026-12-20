import Foundation

public enum TemporaryFiles {
    public static let directoryName = "without-results"
    public static let inputStagingDirectoryName = "without-input-staging"

    public static func directory(fileManager: FileManager = .default) -> URL {
        fileManager.temporaryDirectory
            .appendingPathComponent(directoryName, isDirectory: true)
    }

    public static func inputStagingDirectory(fileManager: FileManager = .default) -> URL {
        fileManager.temporaryDirectory
            .appendingPathComponent(inputStagingDirectoryName, isDirectory: true)
    }

    @discardableResult
    public static func reset(fileManager: FileManager = .default) throws -> URL {
        let directory = directory(fileManager: fileManager)
        if fileManager.fileExists(atPath: directory.path) {
            try fileManager.removeItem(at: directory)
        }
        let stagingDirectory = inputStagingDirectory(fileManager: fileManager)
        if fileManager.fileExists(atPath: stagingDirectory.path) {
            try fileManager.removeItem(at: stagingDirectory)
        }
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory
    }

    public static func write(
        _ data: Data,
        filename: String,
        fileManager: FileManager = .default
    ) throws -> URL {
        let root = directory(fileManager: fileManager)
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        let safeName = safeFilename(filename)
        let session = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try fileManager.createDirectory(at: session, withIntermediateDirectories: true)
            let destination = session.appendingPathComponent(safeName, isDirectory: false)
            #if os(iOS)
            try data.write(to: destination, options: [.atomic, .completeFileProtection])
            #else
            try data.write(to: destination, options: .atomic)
            #endif
            return destination
        } catch {
            try? fileManager.removeItem(at: session)
            throw error
        }
    }

    public static func remove(_ url: URL, fileManager: FileManager = .default) {
        let root = directory(fileManager: fileManager).standardizedFileURL.path
        let candidate = url.standardizedFileURL.path
        guard candidate.hasPrefix(root + "/") else { return }
        try? fileManager.removeItem(at: url.deletingLastPathComponent())
    }

    public static func safeFilename(_ value: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_."))
        let cleanedScalars = value.unicodeScalars.map { allowed.contains($0) ? Character(String($0)) : "-" }
        var result = String(cleanedScalars)
        while result.contains("--") { result = result.replacingOccurrences(of: "--", with: "-") }
        result = result.trimmingCharacters(in: CharacterSet(charactersIn: ".-"))
        if result.isEmpty { result = "without-result" }
        return String(result.prefix(96))
    }
}

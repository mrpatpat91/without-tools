import Foundation
import Testing
@testable import WithoutCore

struct TemporaryFilesTests {
    @Test
    func sanitizesNamesAndRemovesOnlyManagedResults() throws {
        #expect(TemporaryFiles.safeFilename("../../private report?.jpg") == "private-report-.jpg")
        let url = try TemporaryFiles.write(Data("result".utf8), filename: "without result.txt")
        #expect(FileManager.default.fileExists(atPath: url.path))
        #expect(url.path.contains(TemporaryFiles.directoryName))
        TemporaryFiles.remove(url)
        #expect(!FileManager.default.fileExists(atPath: url.path))
    }
}

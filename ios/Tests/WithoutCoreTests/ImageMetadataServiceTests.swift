import Foundation
import Testing
@testable import WithoutCore

struct ImageMetadataServiceTests {
    @Test
    func extractsCommonMetadataIntoBoundedTypedFields() throws {
        let data = try ImageBatchTestFixtures.makeSolidImage(
            width: 40,
            height: 20,
            format: .jpeg,
            metadata: true
        )
        let result = try ImageMetadataService.read(data: data)

        #expect(result.hasMetadata)
        #expect(result.width == 40)
        #expect(result.height == 20)
        #expect(result.captured == "2026:08:09 10:11:12")
        #expect(result.camera == "WITHOUT Camera Local One")
        #expect(result.lens == "Local Lens")
        #expect(result.aperture == "f/2.8")
        #expect(result.iso == "200")
        #expect(result.focalLength == "35 mm")
        #expect(result.author == "Test Author")
        #expect(abs((result.location?.latitude ?? 0) - 52.52) < 0.000_01)
        #expect(abs((result.location?.longitude ?? 0) - 13.405) < 0.000_01)
    }

    @Test
    func readsAFileThroughTheBoundedFilePath() async throws {
        let data = try ImageBatchTestFixtures.makeSolidImage(width: 8, height: 6)
        let url = try TemporaryFiles.write(data, filename: "metadata-source.png")
        defer { TemporaryFiles.remove(url) }

        let result = try await ImageMetadataService.readFile(at: url)
        #expect(result.width == 8)
        #expect(result.height == 6)
    }
}

import Foundation
import ImageIO
import Testing
@testable import WithoutCore

struct ImageMetadataRemovalServiceTests {
    @Test
    func removesSensitiveMetadataAndNormalizesOrientation() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 30,
            height: 20,
            format: .jpeg,
            orientation: 6,
            metadata: true
        )
        let result = try ImageMetadataRemovalService.removeMetadata(data: input)

        #expect(result.format == .jpeg)
        #expect(result.width == 20)
        #expect(result.height == 30)
        let properties = try ImageBatchTestFixtures.sourceProperties(result.data)
        let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        #expect(gps?.isEmpty ?? true)
        // ImageIO emits derived pixel dimensions and colour-space tags for JPEGs.
        // None of the source EXIF fields that can identify a device, person, place,
        // or capture time may survive the normalized re-encode.
        #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
        #expect(exif?[kCGImagePropertyExifLensModel] == nil)
        #expect(exif?[kCGImagePropertyExifExposureTime] == nil)
        #expect((properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1 == 1)
    }

    @Test
    func rejectsInvalidQuality() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 4, height: 4)
        #expect(throws: NativeImageProcessingError.invalidOptions) {
            try ImageMetadataRemovalService.removeMetadata(data: input, jpegQuality: 2)
        }
    }
}

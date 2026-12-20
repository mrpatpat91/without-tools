import Foundation
import ImageIO
import Testing
@testable import WithoutCore

struct ImageWatermarkServiceTests {
    @Test
    func drawsTextIntoASanitizedJPEG() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 320,
            height: 160,
            red: 0.1,
            green: 0.1,
            blue: 0.1,
            format: .jpeg,
            metadata: true
        )
        let watermarked = try ImageWatermarkService.watermark(
            data: input,
            options: ImageWatermarkOptions(
                text: "WITHOUT",
                position: .centered,
                opacity: 1
            )
        )
        let plain = try ImageMetadataRemovalService.removeMetadata(data: input)

        #expect(watermarked.format == .jpeg)
        #expect(watermarked.width == 320)
        #expect(watermarked.height == 160)
        #expect(watermarked.data != plain.data)
        let properties = try ImageBatchTestFixtures.sourceProperties(watermarked.data)
        let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        #expect(gps?.isEmpty ?? true)
        #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
        #expect(exif?[kCGImagePropertyExifLensModel] == nil)
    }

    @Test
    func validatesTextAndOpacity() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 8, height: 8)
        #expect(throws: NativeImageProcessingError.emptyText) {
            try ImageWatermarkService.watermark(
                data: input,
                options: ImageWatermarkOptions(text: "\n\t")
            )
        }
        #expect(throws: NativeImageProcessingError.invalidOptions) {
            try ImageWatermarkService.watermark(
                data: input,
                options: ImageWatermarkOptions(text: "x", opacity: .infinity)
            )
        }
    }
}

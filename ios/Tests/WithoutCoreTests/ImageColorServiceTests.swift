import Foundation
import Testing
@testable import WithoutCore

struct ImageColorServiceTests {
    @Test
    func samplesPixelsBuildsPaletteAndCreatesScheme() throws {
        let input = try ImageBatchTestFixtures.makeSplitImage(width: 40, height: 20)
        let left = try ImageColorService.analyze(
            data: input,
            selectedPoint: NormalizedImagePoint(x: 0.25, y: 0.5),
            scheme: .complementary
        )
        let right = try ImageColorService.analyze(
            data: input,
            selectedPoint: NormalizedImagePoint(x: 0.75, y: 0.5),
            scheme: .triad
        )

        #expect(left.selectedColor.hex == "#FF0000")
        #expect(right.selectedColor.hex == "#0000FF")
        #expect(left.palette.contains(ImageRGBColor(red: 255, green: 0, blue: 0)))
        #expect(left.palette.contains(ImageRGBColor(red: 0, green: 0, blue: 255)))
        #expect(left.schemeColors.map(\.hex) == ["#FF0000", "#00FFFF"])
        #expect(right.schemeColors.count == 3)
    }

    @Test
    func rejectsCoordinatesOutsideTheImage() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 2, height: 2)
        #expect(throws: NativeImageProcessingError.invalidOptions) {
            try ImageColorService.analyze(
                data: input,
                selectedPoint: NormalizedImagePoint(x: -0.1, y: 0.5)
            )
        }
    }
}

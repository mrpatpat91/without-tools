import Foundation
import Testing
@testable import WithoutCore

struct ImageCollageServiceTests {
    @Test
    func combinesImagesInSelectionOrder() throws {
        let red = try ImageBatchTestFixtures.makeSolidImage(
            width: 20,
            height: 10,
            red: 1,
            green: 0,
            blue: 0
        )
        let blue = try ImageBatchTestFixtures.makeSolidImage(
            width: 20,
            height: 10,
            red: 0,
            green: 0,
            blue: 1
        )
        let result = try ImageCollageService.combine(
            data: [red, blue],
            options: ImageCollageOptions(layout: .sideBySide, format: .png, gap: 1)
        )

        #expect(result.layout.width == 43)
        #expect(result.layout.height == 12)
        #expect(result.layout.placements.map(\.sourceIndex) == [0, 1])
        let left = try ImageColorService.analyze(
            data: result.output.data,
            selectedPoint: NormalizedImagePoint(x: 0.25, y: 0.5)
        )
        let right = try ImageColorService.analyze(
            data: result.output.data,
            selectedPoint: NormalizedImagePoint(x: 0.75, y: 0.5)
        )
        #expect(left.selectedColor.hex == "#FF0000")
        #expect(right.selectedColor.hex == "#0000FF")
    }

    @Test
    func calculatesAContactSheetAndValidatesBatchCount() throws {
        let layout = try ImageCollageService.calculateLayout(
            sourceDimensions: [(10, 20), (20, 10), (8, 8)],
            mode: .contactSheet,
            gap: 2
        )
        #expect(layout.columns == 2)
        #expect(layout.rows == 2)
        #expect(layout.placements.count == 3)

        #expect(throws: NativeImageProcessingError.tooFewImages(minimum: 2)) {
            try ImageCollageService.combine(
                data: [try ImageBatchTestFixtures.makeSolidImage(width: 2, height: 2)],
                options: ImageCollageOptions(layout: .stacked)
            )
        }
    }
}

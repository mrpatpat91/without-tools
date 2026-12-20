import Foundation
import Testing
@testable import WithoutCore

struct ImageResizeServiceTests {
    @Test
    func resizesPixelsWhileKeepingAspectRatio() throws {
        let input = try ImageBatchTestFixtures.makeSplitImage(width: 40, height: 20)
        let result = try ImageResizeService.resize(
            data: input,
            request: ImageResizeRequest(
                mode: .pixels,
                width: 20,
                height: 20,
                lockAspectRatio: true,
                editedAxis: .width,
                format: .png
            )
        )

        #expect(result.format == .png)
        #expect(result.width == 20)
        #expect(result.height == 10)
        #expect(try ImageBatchTestFixtures.decodedImage(result.data).width == 20)
    }

    @Test
    func supportsIndependentPercentageDimensions() throws {
        let calculation = try ImageResizeService.calculate(
            sourceWidth: 400,
            sourceHeight: 200,
            request: ImageResizeRequest(
                mode: .percent,
                width: 50,
                height: 25,
                lockAspectRatio: false,
                format: .jpeg
            )
        )
        #expect(calculation.width == 200)
        #expect(calculation.height == 50)
    }

    @Test
    func refusesUnsafeOutputDimensions() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 2, height: 2)
        #expect(throws: NativeImageProcessingError.outputPixelLimitExceeded(
            maximumPixels: NativeImageSafetyLimits.maximumOutputPixelCount,
            maximumEdge: NativeImageSafetyLimits.maximumOutputEdge
        )) {
            try ImageResizeService.resize(
                data: input,
                request: ImageResizeRequest(
                    mode: .pixels,
                    width: 9_000,
                    height: 9_000,
                    lockAspectRatio: false
                )
            )
        }
    }
}

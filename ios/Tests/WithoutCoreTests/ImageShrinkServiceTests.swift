import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct ImageShrinkServiceTests {
    @Test
    func createsABoundedJPEG() throws {
        let input = try makePNG(width: 600, height: 400)
        let result = try ImageShrinkService.shrink(data: input, targetKilobytes: 20)

        #expect(result.metTarget)
        #expect(result.data.count <= 20 * 1_024)
        #expect(result.width > 0)
        #expect(result.height > 0)
        #expect(result.sourceWidth == 600)
        #expect(result.sourceHeight == 400)
        #expect(!result.sourceWasDownscaled)
        #expect(CGImageSourceCreateWithData(result.data as CFData, nil) != nil)
    }

    @Test
    func reportsAnHonestMinimumForImpossibleTarget() throws {
        let input = try makePNG(width: 32, height: 32)
        let result = try ImageShrinkService.shrink(data: input, targetKilobytes: 0.001)
        #expect(!result.metTarget)
        #expect(result.data.count > result.targetBytes)
        let source = CGImageSourceCreateWithData(result.data as CFData, nil)!
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as! [CFString: Any]
        #expect((properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == result.width)
        #expect((properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == result.height)
    }

    @Test
    func rejectsNonFiniteAndUnboundedTargets() throws {
        let input = try makePNG(width: 2, height: 2)
        #expect(throws: ImageShrinkError.invalidTarget) {
            try ImageShrinkService.shrink(data: input, targetKilobytes: .infinity)
        }
        #expect(throws: ImageShrinkError.targetTooLarge(maximumKilobytes: 51_200)) {
            try ImageShrinkService.shrink(data: input, targetKilobytes: 51_201)
        }
    }

    @Test
    func plansAndReportsBoundedWorkingResolutionForLargeCameraGeometry() throws {
        #expect(ImageShrinkService.boundedWorkingMaximumEdge(width: 6_000, height: 4_000) == 4_096)
        #expect(ImageShrinkService.boundedWorkingMaximumEdge(width: 8_064, height: 6_048) == 4_096)

        let input = try makePNG(width: 5_000, height: 2)
        let result = try ImageShrinkService.shrink(data: input, targetKilobytes: 20)
        #expect(result.sourceWidth == 5_000)
        #expect(result.sourceHeight == 2)
        #expect(result.workingWidth <= ImageShrinkService.maximumEdge)
        #expect(result.workingHeight >= 1)
        #expect(result.sourceWasDownscaled)
    }

    @Test
    func rejectsSourceGeometryOutsideTheAntiBombBoundary() throws {
        let input = try makePNG(width: ImageShrinkService.maximumSourceEdge + 1, height: 1)
        #expect(throws: ImageShrinkError.sourceDimensionsExceeded(
            maximumPixels: ImageShrinkService.maximumSourcePixelCount,
            maximumEdge: ImageShrinkService.maximumSourceEdge
        )) {
            try ImageShrinkService.shrink(data: input, targetKilobytes: 20)
        }
    }

    private func makePNG(width: Int, height: Int) throws -> Data {
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
        let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        for row in 0..<height {
            let hue = CGFloat(row) / CGFloat(max(1, height - 1))
            context.setFillColor(red: hue, green: 1 - hue, blue: 0.5, alpha: 1)
            context.fill(CGRect(x: 0, y: row, width: width, height: 1))
        }
        let image = context.makeImage()!
        let output = NSMutableData()
        let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        )!
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }
}

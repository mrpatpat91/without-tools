import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativeCropExportServiceTests {
    @Test(arguments: SocialImagePreset.allCases)
    func everySocialPresetHasItsExactCatalogDimensions(_ preset: SocialImagePreset) throws {
        let input = try ImageBatchTestFixtures.makeSplitImage(width: 320, height: 240)
        let result = try NativeCropExportService.social(data: input, preset: preset)

        #expect(result.preset == preset)
        #expect(result.output.width == preset.width)
        #expect(result.output.height == preset.height)
        #expect(result.output.format == .jpeg)
        #expect(result.output.data.starts(with: [0xFF, 0xD8, 0xFF]))
        let properties = try ImageBatchTestFixtures.sourceProperties(result.output.data)
        #expect((properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == preset.width)
        #expect((properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == preset.height)
    }

    @Test
    func socialPresetsMatchTheCanonicalWebContract() {
        let values = Dictionary(uniqueKeysWithValues: SocialImagePreset.allCases.map {
            ($0.rawValue, [$0.width, $0.height])
        })
        #expect(values == [
            "instagram_post": [1_080, 1_080],
            "instagram_portrait": [1_080, 1_350],
            "instagram_story": [1_080, 1_920],
            "tiktok": [1_080, 1_920],
            "youtube_thumbnail": [1_280, 720],
            "linkedin_banner": [1_584, 396],
            "x_header": [1_500, 500],
        ])
    }

    @Test
    func cropGeometryCentersAndClampsEverySelectionParameter() throws {
        let centered = try CropExportGeometry.cropRect(
            sourceWidth: 400,
            sourceHeight: 300,
            targetWidth: 100,
            targetHeight: 100,
            selection: .centered
        )
        #expect(centered == NativeCropRect(x: 50, y: 0, width: 300, height: 300))

        let clamped = try CropExportGeometry.cropRect(
            sourceWidth: 400,
            sourceHeight: 300,
            targetWidth: 100,
            targetHeight: 100,
            selection: NormalizedCropSelection(horizontal: 4, vertical: -3, zoom: 99)
        )
        #expect(clamped == NativeCropRect(x: 362.5, y: 0, width: 37.5, height: 37.5))
        #expect(throws: NativeCropExportError.invalidSelection) {
            try CropExportGeometry.clampedSelection(
                NormalizedCropSelection(horizontal: .nan, vertical: 0.5, zoom: 1)
            )
        }
    }

    @Test
    func adjustedCropIsRenderedFromOriginalPixels() throws {
        let input = try ImageBatchTestFixtures.makeSplitImage(width: 400, height: 100)
        let left = try NativeCropExportService.social(
            data: input,
            preset: .linkedinBanner,
            selection: NormalizedCropSelection(horizontal: 0, vertical: 0.5, zoom: 2)
        )
        let right = try NativeCropExportService.social(
            data: input,
            preset: .linkedinBanner,
            selection: NormalizedCropSelection(horizontal: 1, vertical: 0.5, zoom: 2)
        )

        let leftPixel = try centrePixel(left.output.data)
        let rightPixel = try centrePixel(right.output.data)
        #expect(leftPixel.red > 220)
        #expect(leftPixel.blue < 35)
        #expect(rightPixel.blue > 220)
        #expect(rightPixel.red < 35)
        #expect(left.crop.x == 0)
        #expect(right.crop.x == 200)
    }

    @Test
    func verticalSelectionUsesTopToBottomNormalizedCoordinates() throws {
        let input = try makeVerticalBandsImage()
        let top = try NativeCropExportService.social(
            data: input,
            preset: .instagramPost,
            selection: NormalizedCropSelection(horizontal: 0.5, vertical: 0, zoom: 2)
        )
        let bottom = try NativeCropExportService.social(
            data: input,
            preset: .instagramPost,
            selection: NormalizedCropSelection(horizontal: 0.5, vertical: 1, zoom: 2)
        )

        let topPixel = try centrePixel(top.output.data)
        let bottomPixel = try centrePixel(bottom.output.data)
        #expect(topPixel.red > 220)
        #expect(topPixel.blue < 35)
        #expect(bottomPixel.blue > 220)
        #expect(bottomPixel.red < 35)
    }

    @Test
    func passportCreatesTheExactPhotoAndSixPhotoSheetAt300DPI() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 700,
            height: 900,
            red: 0.15,
            green: 0.7,
            blue: 0.25
        )
        let result = try NativeCropExportService.passport(data: input)

        #expect(result.photo.width == 413)
        #expect(result.photo.height == 531)
        #expect(result.sheet.width == 1_181)
        #expect(result.sheet.height == 1_772)
        #expect(PassportPhotoContract.photoWidth * 9 == PassportPhotoContract.photoHeight * 7)
        #expect(PassportPhotoContract.sheetPhotoRects == [
            NativeCropRect(x: 178, y: 90, width: 413, height: 531),
            NativeCropRect(x: 591, y: 90, width: 413, height: 531),
            NativeCropRect(x: 178, y: 621, width: 413, height: 531),
            NativeCropRect(x: 591, y: 621, width: 413, height: 531),
            NativeCropRect(x: 178, y: 1_152, width: 413, height: 531),
            NativeCropRect(x: 591, y: 1_152, width: 413, height: 531),
        ])

        for data in [result.photo.data, result.sheet.data] {
            #expect(data.starts(with: [0xFF, 0xD8, 0xFF]))
            let properties = try ImageBatchTestFixtures.sourceProperties(data)
            #expect((properties[kCGImagePropertyDPIWidth] as? NSNumber)?.intValue == 300)
            #expect((properties[kCGImagePropertyDPIHeight] as? NSNumber)?.intValue == 300)
            let jfif = properties[kCGImagePropertyJFIFDictionary] as? [CFString: Any]
            #expect((jfif?[kCGImagePropertyJFIFXDensity] as? NSNumber)?.intValue == 300)
            #expect((jfif?[kCGImagePropertyJFIFYDensity] as? NSNumber)?.intValue == 300)
        }

        let sheet = try ImageBatchTestFixtures.decodedImage(result.sheet.data)
        for placement in PassportPhotoContract.sheetPhotoRects {
            let pixel = try pixel(
                sheet,
                x: Int(placement.x + placement.width / 2),
                y: Int(placement.y + placement.height / 2)
            )
            #expect(pixel.green > pixel.red)
            #expect(pixel.green > pixel.blue)
        }
    }

    @Test
    func orientationIsNormalizedBeforeCropAndNotCopiedToOutput() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 18,
            height: 14,
            format: .jpeg,
            orientation: 6
        )
        let result = try NativeCropExportService.passport(data: input)

        #expect(result.sourceWidth == 14)
        #expect(result.sourceHeight == 18)
        let properties = try ImageBatchTestFixtures.sourceProperties(result.photo.data)
        #expect((properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1 == 1)
    }

    @Test
    func outputEncodingIsDeterministicAndDoesNotCopySourceMetadata() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 90,
            height: 120,
            format: .jpeg,
            metadata: true
        )
        let first = try NativeCropExportService.social(data: input, preset: .instagramPortrait)
        let second = try NativeCropExportService.social(data: input, preset: .instagramPortrait)
        #expect(first.output.data == second.output.data)

        let properties = try ImageBatchTestFixtures.sourceProperties(first.output.data)
        let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        #expect(gps?.isEmpty ?? true)
        #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
        #expect(tiff?[kCGImagePropertyTIFFMake] == nil)
    }

    @Test
    func contentSignatureAndEverySafetyBoundaryAreEnforced() throws {
        #expect(throws: NativeImageProcessingError.unsupportedImage) {
            try NativeCropExportService.social(
                data: Data("not an image despite its filename".utf8),
                preset: .instagramPost
            )
        }

        let input = try ImageBatchTestFixtures.makeSolidImage(width: 40, height: 30)
        #expect(throws: NativeImageProcessingError.inputTooLarge(maximumBytes: 8)) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumInputBytes: 8)
            )
        }
        #expect(throws: NativeImageProcessingError.sourcePixelLimitExceeded(maximumPixels: 1_000)) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumSourcePixelCount: 1_000)
            )
        }
        #expect(throws: NativeCropExportError.sourceEdgeLimitExceeded(maximumEdge: 35)) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumSourceEdge: 35)
            )
        }
        #expect(throws: NativeCropExportError.decodedLimitExceeded(
            maximumPixels: 1_000,
            maximumEdge: NativeImageSafetyLimits.maximumOutputEdge
        )) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumDecodedPixelCount: 1_000)
            )
        }
        #expect(throws: NativeCropExportError.decodedLimitExceeded(
            maximumPixels: NativeImageSafetyLimits.maximumDecodedPixelCount,
            maximumEdge: 35
        )) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumDecodedEdge: 35)
            )
        }
        #expect(throws: NativeImageProcessingError.outputPixelLimitExceeded(
            maximumPixels: NativeImageSafetyLimits.maximumOutputPixelCount,
            maximumEdge: 1_000
        )) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumOutputEdge: 1_000)
            )
        }
        #expect(throws: NativeImageProcessingError.outputPixelLimitExceeded(
            maximumPixels: 1_000_000,
            maximumEdge: NativeImageSafetyLimits.maximumOutputEdge
        )) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumOutputPixelCount: 1_000_000)
            )
        }
        #expect(throws: NativeImageProcessingError.allocationFailed) {
            try NativeCropExportService.social(
                data: input,
                preset: .instagramPost,
                limits: NativeCropExportSafetyLimits(maximumEncodedBytes: 1)
            )
        }
    }

    @Test
    func cancelledWorkStopsBeforeDecoding() async throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 100, height: 100)
        let task = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try NativeCropExportService.social(data: input, preset: .instagramPost)
        }
        do {
            _ = try await task.value
            Issue.record("Expected cancellation")
        } catch is CancellationError {
            // Expected.
        }
    }

    @Test
    func fileProcessingUsesBoundedReadsAndTemporaryResultsCanBeCleanedUp() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("png")
        try ImageBatchTestFixtures.makeSolidImage(width: 40, height: 40)
            .write(to: inputURL, options: .atomic)
        defer { try? FileManager.default.removeItem(at: inputURL) }

        let result = try await NativeCropExportService.socialFile(
            at: inputURL,
            preset: .instagramPost
        )
        let outputURL = try TemporaryFiles.write(
            result.output.data,
            filename: "without-social-instagram_post-1080x1080.jpg"
        )
        #expect(FileManager.default.fileExists(atPath: outputURL.path))
        let sessionDirectory = outputURL.deletingLastPathComponent()
        TemporaryFiles.remove(outputURL)
        #expect(!FileManager.default.fileExists(atPath: sessionDirectory.path))
    }

    private func centrePixel(_ data: Data) throws -> (red: UInt8, green: UInt8, blue: UInt8, alpha: UInt8) {
        let image = try ImageBatchTestFixtures.decodedImage(data)
        return try pixel(image, x: image.width / 2, y: image.height / 2)
    }

    private func makeVerticalBandsImage() throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 100,
                height: 400,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 100, height: 200))
        context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
        context.fill(CGRect(x: 0, y: 200, width: 100, height: 200))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func pixel(
        _ image: CGImage,
        x: Int,
        y: Int
    ) throws -> (red: UInt8, green: UInt8, blue: UInt8, alpha: UInt8) {
        var bytes = [UInt8](repeating: 0, count: 4)
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: &bytes,
                width: 1,
                height: 1,
                bitsPerComponent: 8,
                bytesPerRow: 4,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.interpolationQuality = .none
        context.draw(
            image,
            in: CGRect(x: -x, y: -y, width: image.width, height: image.height)
        )
        return (bytes[0], bytes[1], bytes[2], bytes[3])
    }
}

import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativeImageTransformServiceTests {
    @Test
    func convertsToEveryRuntimeEncoderAndStripsSourceMetadata() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 48,
            height: 32,
            red: 0.2,
            green: 0.4,
            blue: 0.6,
            format: .jpeg,
            metadata: true
        )

        #expect(NativeImageTransformService.availableOutputFormats.contains(.jpg))
        #expect(NativeImageTransformService.availableOutputFormats.contains(.png))
        for format in NativeImageTransformService.availableOutputFormats {
            let first = try NativeImageTransformService.convert(data: input, to: format)
            let second = try NativeImageTransformService.convert(data: input, to: format)
            #expect(first.width == 48)
            #expect(first.height == 32)
            #expect(first.format == format)
            #expect(!first.data.isEmpty)
            #expect(first.data == second.data)

            let source = try #require(CGImageSourceCreateWithData(first.data as CFData, nil))
            #expect(CGImageSourceGetType(source).map { String($0) } == format.contentTypeIdentifier)
            let properties = try #require(
                CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
            )
            let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
            let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
            let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any]
            #expect(tiff?[kCGImagePropertyTIFFMake] == nil)
            #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
            #expect(gps?.isEmpty ?? true)
        }
    }

    @Test
    func normalizesOrientationAndUsesOnlyTheFirstAnimatedFrame() throws {
        let oriented = try ImageBatchTestFixtures.makeSolidImage(
            width: 30,
            height: 20,
            format: .jpeg,
            orientation: 6
        )
        let result = try NativeImageTransformService.convert(data: oriented, to: .png)
        #expect(result.width == 20)
        #expect(result.height == 30)
        let properties = try ImageBatchTestFixtures.sourceProperties(result.data)
        #expect((properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1 == 1)

        let gif = try animatedGIF()
        let gifResult = try NativeImageTransformService.convert(data: gif, to: .png)
        let colour = try rgba(gifResult.data, x: 1, y: 1)
        #expect(colour.red > 240)
        #expect(colour.blue < 20)
    }

    @Test
    func rejectsNamesMasqueradingAsImagesAndNonCatalogRasterFormats() throws {
        #expect(throws: NativeImageTransformError.unsupportedInputFormat) {
            try NativeImageTransformService.convert(
                data: Data("not actually a photo.jpg".utf8),
                to: .jpg
            )
        }

        let tiff = try makeTIFF()
        #expect(throws: NativeImageTransformError.unsupportedInputFormat) {
            try NativeImageTransformService.convert(data: tiff, to: .png)
        }
    }

    @Test
    func resizesPixelsAndPercentWithOrWithoutAspectLock() throws {
        let input = try ImageBatchTestFixtures.makeSplitImage(width: 400, height: 200)
        let locked = try NativeImageTransformService.resize(
            data: input,
            request: NativeImageDimensionRequest(
                mode: .pixels,
                width: 100,
                height: 100,
                lockAspectRatio: true,
                editedAxis: .width,
                format: .png
            )
        )
        #expect(locked.width == 100)
        #expect(locked.height == 50)

        let independent = try NativeImageTransformService.resize(
            data: input,
            request: NativeImageDimensionRequest(
                mode: .percent,
                width: 50,
                height: 25,
                lockAspectRatio: false,
                format: .jpg
            )
        )
        #expect(independent.width == 200)
        #expect(independent.height == 50)
    }

    @Test
    func freeAndFixedCropGeometryAreRealAndBounded() throws {
        let fixed = try NativeImageTransformService.cropRect(
            width: 400,
            height: 300,
            request: NativeImageEditRequest(
                cropMode: .square,
                horizontalPosition: 1,
                verticalPosition: 0,
                zoom: 2
            )
        )
        #expect(fixed == CGRect(x: 250, y: 0, width: 150, height: 150))

        let sixteenNine = try NativeImageTransformService.cropRect(
            width: 401,
            height: 300,
            request: NativeImageEditRequest(cropMode: .sixteenNine)
        )
        #expect(Int(sixteenNine.width) * 9 == Int(sixteenNine.height) * 16)

        let portraitThreeTwo = try NativeImageTransformService.cropRect(
            width: 400,
            height: 300,
            request: NativeImageEditRequest(
                cropMode: .threeTwo,
                cropOrientation: .portrait
            )
        )
        #expect(Int(portraitThreeTwo.height) * 2 == Int(portraitThreeTwo.width) * 3)
        #expect(portraitThreeTwo.height > portraitThreeTwo.width)

        let free = try NativeImageTransformService.cropRect(
            width: 400,
            height: 300,
            request: NativeImageEditRequest(
                cropMode: .free,
                horizontalPosition: 0.25,
                verticalPosition: 0.75,
                freeWidthPercent: 40,
                freeHeightPercent: 20
            )
        )
        #expect(free == CGRect(x: 60, y: 180, width: 160, height: 60))

        #expect(throws: NativeImageTransformError.invalidCrop) {
            try NativeImageTransformService.cropRect(
                width: 400,
                height: 300,
                request: NativeImageEditRequest(horizontalPosition: .nan)
            )
        }
    }

    @Test
    func editAppliesCropRotationAndFlipsToOriginalPixels() throws {
        let input = try fourQuadrants()
        let cropped = try NativeImageTransformService.edit(
            data: input,
            request: NativeImageEditRequest(
                cropMode: .free,
                horizontalPosition: 1,
                verticalPosition: 0,
                freeWidthPercent: 50,
                freeHeightPercent: 50,
                format: .png
            )
        )
        #expect(cropped.width == 2)
        #expect(cropped.height == 1)
        let croppedPixel = try rgba(cropped.data, x: 1, y: 0)
        #expect(croppedPixel.green > 240)
        #expect(croppedPixel.red < 20)

        let rotated = try NativeImageTransformService.edit(
            data: input,
            request: NativeImageEditRequest(
                cropMode: .original,
                rotation: .right,
                format: .png
            )
        )
        #expect(rotated.width == 2)
        #expect(rotated.height == 4)
        let rotatedTopLeft = try rgba(rotated.data, x: 0, y: 0)
        let rotatedBottomRight = try rgba(rotated.data, x: 1, y: 3)
        #expect(rotatedTopLeft.blue > 240)
        #expect(rotatedBottomRight.green > 240)

        let flipped = try NativeImageTransformService.edit(
            data: input,
            request: NativeImageEditRequest(
                cropMode: .original,
                flipHorizontal: true,
                flipVertical: true,
                format: .png
            )
        )
        let flippedTopLeft = try rgba(flipped.data, x: 0, y: 0)
        let flippedBottomRight = try rgba(flipped.data, x: 3, y: 1)
        #expect(flippedTopLeft.red > 240)
        #expect(flippedTopLeft.green > 240)
        #expect(flippedTopLeft.blue < 20)
        #expect(flippedBottomRight.red > 240)
        #expect(flippedBottomRight.green < 20)
        #expect(flippedBottomRight.blue < 20)
    }

    @Test
    func everyInputOutputAndMemoryBoundaryIsEnforced() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 40, height: 30)
        #expect(throws: NativeImageTransformError.inputTooLarge(maximumBytes: 8)) {
            try NativeImageTransformService.convert(
                data: input,
                to: .png,
                limits: NativeImageTransformSafetyLimits(maximumInputBytes: 8)
            )
        }
        #expect(throws: NativeImageTransformError.sourceLimitExceeded(
            maximumPixels: 1_000,
            maximumEdge: 32_768
        )) {
            try NativeImageTransformService.convert(
                data: input,
                to: .png,
                limits: NativeImageTransformSafetyLimits(maximumSourcePixelCount: 1_000)
            )
        }
        #expect(throws: NativeImageTransformError.decodedLimitExceeded(maximumPixels: 1_000)) {
            try NativeImageTransformService.convert(
                data: input,
                to: .png,
                limits: NativeImageTransformSafetyLimits(maximumDecodedPixelCount: 1_000)
            )
        }
        #expect(throws: NativeImageTransformError.outputLimitExceeded(
            maximumPixels: 1_000,
            maximumEdge: 8_192
        )) {
            try NativeImageTransformService.resize(
                data: input,
                request: NativeImageDimensionRequest(width: 40, height: 30, lockAspectRatio: false),
                limits: NativeImageTransformSafetyLimits(maximumOutputPixelCount: 1_000)
            )
        }
        #expect(throws: NativeImageTransformError.outputTooLarge(maximumBytes: 1)) {
            try NativeImageTransformService.convert(
                data: input,
                to: .png,
                limits: NativeImageTransformSafetyLimits(maximumEncodedBytes: 1)
            )
        }
        #expect(throws: NativeImageTransformError.invalidLimits) {
            try NativeImageTransformService.convert(
                data: input,
                to: .png,
                limits: NativeImageTransformSafetyLimits(maximumOutputEdge: 8_193)
            )
        }
    }

    @Test
    func boundedFileAndBatchPathsWorkAndCleanTemporaryResults() async throws {
        let first = try temporaryInput(try ImageBatchTestFixtures.makeSolidImage(width: 20, height: 10))
        let second = try temporaryInput(try ImageBatchTestFixtures.makeSolidImage(width: 10, height: 20))
        defer {
            try? FileManager.default.removeItem(at: first)
            try? FileManager.default.removeItem(at: second)
        }
        try NativeImageTransformService.validateBatchFileURLs([first, second])
        #expect(throws: NativeImageTransformError.invalidOptions) {
            try NativeImageTransformService.validateBatchFileURLs([])
        }
        let result = try await NativeImageTransformService.convertFile(at: first, to: .jpg)
        let output = try TemporaryFiles.write(result.data, filename: "native-transform.jpg")
        #expect(FileManager.default.fileExists(atPath: output.path))
        TemporaryFiles.remove(output)
        #expect(!FileManager.default.fileExists(atPath: output.path))

        #expect(throws: NativeImageTransformError.tooManyFiles(maximum: 1)) {
            try NativeImageTransformService.validateBatchFileURLs(
                [first, second],
                limits: NativeImageTransformSafetyLimits(maximumBatchFiles: 1)
            )
        }

        let missing = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        await #expect(throws: NativeImageTransformError.invalidLimits) {
            _ = try await NativeImageTransformService.convertFile(
                at: missing,
                to: .png,
                limits: NativeImageTransformSafetyLimits(maximumInputBytes: 50 * 1_048_576 + 1)
            )
        }
    }

    private struct RGBA {
        let red: UInt8
        let green: UInt8
        let blue: UInt8
        let alpha: UInt8
    }

    private func temporaryInput(_ data: Data) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("png")
        try data.write(to: url, options: .atomic)
        return url
    }

    private func fourQuadrants() throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 4,
                height: 2,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        // CG coordinates are bottom-left. Decoded pixel row zero is the visual top row.
        context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 2, height: 1))
        context.setFillColor(red: 1, green: 1, blue: 0, alpha: 1)
        context.fill(CGRect(x: 2, y: 0, width: 2, height: 1))
        context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
        context.fill(CGRect(x: 0, y: 1, width: 2, height: 1))
        context.setFillColor(red: 0, green: 1, blue: 0, alpha: 1)
        context.fill(CGRect(x: 2, y: 1, width: 2, height: 1))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return try encode(image, type: UTType.png.identifier)
    }

    private func animatedGIF() throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            "com.compuserve.gif" as CFString,
            2,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        let red = try solidCGImage(red: 1, green: 0, blue: 0)
        let blue = try solidCGImage(red: 0, green: 0, blue: 1)
        CGImageDestinationAddImage(destination, red, nil)
        CGImageDestinationAddImage(destination, blue, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func makeTIFF() throws -> Data {
        try encode(try solidCGImage(red: 0.2, green: 0.4, blue: 0.6), type: UTType.tiff.identifier)
    }

    private func solidCGImage(red: CGFloat, green: CGFloat, blue: CGFloat) throws -> CGImage {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 4,
                height: 4,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
        return try #require(context.makeImage())
    }

    private func encode(_ image: CGImage, type: String) throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, type as CFString, 1, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func rgba(_ data: Data, x: Int, y: Int) throws -> RGBA {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let pixel = try #require(image.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)))
        var bytes = [UInt8](repeating: 0, count: 4)
        let rendered = bytes.withUnsafeMutableBytes { buffer -> Bool in
            guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(
                    data: buffer.baseAddress,
                    width: 1,
                    height: 1,
                    bitsPerComponent: 8,
                    bytesPerRow: 4,
                    space: colorSpace,
                    bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                        | CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else { return false }
            context.draw(pixel, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return true
        }
        guard rendered else { throw CocoaError(.coderInvalidValue) }
        return RGBA(red: bytes[0], green: bytes[1], blue: bytes[2], alpha: bytes[3])
    }
}

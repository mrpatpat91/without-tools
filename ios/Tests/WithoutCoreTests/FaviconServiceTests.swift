import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct FaviconServiceTests {
    @Test
    func createsTheCompleteOrderedPNGSetAtExactDimensions() throws {
        let input = try makeImage(width: 96, height: 48) { context in
            context.setFillColor(red: 0.1, green: 0.3, blue: 0.8, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 96, height: 48))
        }

        let result = try FaviconService.create(data: input)

        #expect(result.sourceWidth == 96)
        #expect(result.sourceHeight == 48)
        #expect(result.crop == FaviconPixelCrop(x: 24, y: 0, side: 48))
        #expect(result.outputs.map(\.size) == [16, 32, 180, 192, 512])
        #expect(result.outputs.map(\.filename) == [
            "favicon-16x16.png",
            "favicon-32x32.png",
            "favicon-180x180.png",
            "favicon-192x192.png",
            "favicon-512x512.png",
        ])
        #expect(result.archive.filename == "favicon-set.zip")
        #expect(result.archive.entryNames == result.outputs.map(\.filename))
        #expect(!result.archive.zipData.isEmpty)
        for output in result.outputs {
            let source = try #require(CGImageSourceCreateWithData(output.pngData as CFData, nil))
            #expect(CGImageSourceGetType(source).map({ String($0) }) == UTType.png.identifier)
            let properties = try #require(
                CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
            )
            #expect((properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == output.size)
            #expect((properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == output.size)
            #expect((properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1 == 1)
        }
    }

    @Test
    func defaultAndAdjustedCropsUseSquareTopOriginSemantics() throws {
        let input = try makeImage(width: 90, height: 30) { context in
            context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 30, height: 30))
            context.setFillColor(red: 0, green: 1, blue: 0, alpha: 1)
            context.fill(CGRect(x: 30, y: 0, width: 30, height: 30))
            context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
            context.fill(CGRect(x: 60, y: 0, width: 30, height: 30))
        }

        let centred = try FaviconService.create(data: input)
        let leading = try FaviconService.create(
            data: input,
            crop: FaviconCropSelection(scale: 1, horizontalPosition: 0, verticalPosition: 0.5)
        )
        #expect(centred.crop == FaviconPixelCrop(x: 30, y: 0, side: 30))
        #expect(try centreRGBA(of: centred.outputs[1].pngData).green > 240)
        #expect(try centreRGBA(of: leading.outputs[1].pngData).red > 240)

        let verticalInput = try makeImage(width: 40, height: 80) { context in
            context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 40, height: 40))
            context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
            context.fill(CGRect(x: 0, y: 40, width: 40, height: 40))
        }
        let top = try FaviconService.create(
            data: verticalInput,
            crop: FaviconCropSelection(scale: 1, horizontalPosition: 0.5, verticalPosition: 0)
        )
        let bottom = try FaviconService.create(
            data: verticalInput,
            crop: FaviconCropSelection(scale: 1, horizontalPosition: 0.5, verticalPosition: 1)
        )
        #expect(try centreRGBA(of: top.outputs[1].pngData).blue > 240)
        #expect(try centreRGBA(of: bottom.outputs[1].pngData).red > 240)
    }

    @Test
    func preservesAlphaAndDoesNotCopySourceMetadata() throws {
        let input = try makeImage(
            width: 32,
            height: 32,
            properties: [
                kCGImagePropertyPNGDictionary: [kCGImagePropertyPNGDescription: "private note"],
            ] as CFDictionary
        ) { context in
            context.clear(CGRect(x: 0, y: 0, width: 32, height: 32))
            context.setFillColor(red: 1, green: 0, blue: 0, alpha: 0.25)
            context.fill(CGRect(x: 0, y: 0, width: 32, height: 32))
        }

        let result = try FaviconService.create(data: input)
        let pixel = try centreRGBA(of: result.outputs[1].pngData)
        #expect((60...68).contains(Int(pixel.alpha)))
        let properties = try imageProperties(result.outputs[1].pngData)
        let png = properties[kCGImagePropertyPNGDictionary] as? [CFString: Any]
        #expect(png?[kCGImagePropertyPNGDescription] == nil)
    }

    @Test
    func normalizesOrientationBeforeCalculatingTheCrop() throws {
        let input = try makeImage(
            width: 80,
            height: 40,
            format: .jpeg,
            properties: [kCGImagePropertyOrientation: 6] as CFDictionary
        ) { context in
            context.setFillColor(red: 0.2, green: 0.5, blue: 0.8, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 80, height: 40))
        }

        let result = try FaviconService.create(data: input)

        #expect(result.sourceWidth == 40)
        #expect(result.sourceHeight == 80)
        #expect(result.crop.x == 0)
        #expect(result.crop.side == 40)
        let outputProperties = try imageProperties(result.outputs.last?.pngData ?? Data())
        #expect((outputProperties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1 == 1)
    }

    @Test
    func rejectsOversizedUnsafeAndAdversarialInputs() throws {
        var byteLimits = FaviconService.defaultLimits
        byteLimits.maximumInputBytes = 4
        #expect(throws: FaviconProcessingError.inputTooLarge(maximumBytes: 4)) {
            try FaviconService.create(data: Data(repeating: 0, count: 5), limits: byteLimits)
        }

        let valid = try makeImage(width: 64, height: 32) { context in
            context.setFillColor(gray: 0.5, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 64, height: 32))
        }
        var pixelLimits = FaviconService.defaultLimits
        pixelLimits.maximumSourcePixelCount = 1_000
        #expect(throws: FaviconProcessingError.sourcePixelLimitExceeded(
            maximumPixels: 1_000,
            maximumEdge: pixelLimits.maximumSourceEdge
        )) {
            try FaviconService.create(data: valid, limits: pixelLimits)
        }

        #expect(throws: FaviconProcessingError.unsupportedImage) {
            try FaviconService.create(
                data: Data("\u{89}PNG\r\n\u{1a}\nnot-an-image".utf8)
            )
        }
        #expect(throws: FaviconProcessingError.unsupportedImage) {
            try FaviconService.create(data: Data("%PDF-1.7\n%fake image".utf8))
        }
    }

    @Test
    func rejectsInvalidCropAndBoundedOutputPlan() throws {
        #expect(throws: FaviconProcessingError.invalidCrop) {
            try FaviconService.calculateCrop(
                width: 100,
                height: 50,
                selection: FaviconCropSelection(
                    scale: .nan,
                    horizontalPosition: 0.5,
                    verticalPosition: 0.5
                )
            )
        }

        let input = try makeImage(width: 8, height: 8) { context in
            context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }
        var limits = FaviconService.defaultLimits
        limits.maximumTotalOutputBytes = 1
        #expect(throws: FaviconProcessingError.outputTooLarge(maximumBytes: 1)) {
            try FaviconService.create(data: input, limits: limits)
        }
    }

    @Test
    func temporarySetIsCompleteAndFullyRemoved() throws {
        let input = try makeImage(width: 32, height: 32) { context in
            context.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 32, height: 32))
        }
        let result = try FaviconService.create(data: input)
        let artifacts = try FaviconService.stageTemporaryResult(result)

        #expect(artifacts.map(\.kind) == [
            .archive,
            .png(size: 16),
            .png(size: 32),
            .png(size: 180),
            .png(size: 192),
            .png(size: 512),
        ])
        #expect(artifacts.allSatisfy { FileManager.default.fileExists(atPath: $0.url.path) })
        FaviconService.removeTemporaryOutputs(artifacts)
        #expect(artifacts.allSatisfy { !FileManager.default.fileExists(atPath: $0.url.path) })
    }

    @Test
    func cancellationStopsBeforeExport() async throws {
        let input = try makeImage(width: 1_024, height: 1_024) { context in
            context.setFillColor(red: 0.2, green: 0.4, blue: 0.6, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 1_024, height: 1_024))
        }
        let task = Task {
            try FaviconService.create(data: input)
        }
        task.cancel()
        do {
            _ = try await task.value
            Issue.record("Expected cancellation")
        } catch is CancellationError {
            // Expected.
        }
    }

    private struct RGBA {
        let red: UInt8
        let green: UInt8
        let blue: UInt8
        let alpha: UInt8
    }

    private func centreRGBA(of data: Data) throws -> RGBA {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let crop = CGRect(
            x: image.width / 2,
            y: image.height / 2,
            width: 1,
            height: 1
        )
        let pixelImage = try #require(image.cropping(to: crop))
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
            context.draw(pixelImage, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return true
        }
        guard rendered else { throw CocoaError(.coderInvalidValue) }
        return RGBA(red: bytes[0], green: bytes[1], blue: bytes[2], alpha: bytes[3])
    }

    private func imageProperties(_ data: Data) throws -> [CFString: Any] {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        return try #require(
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        )
    }

    private func makeImage(
        width: Int,
        height: Int,
        format: NativeImageOutputFormat = .png,
        properties: CFDictionary? = nil,
        draw: (CGContext) -> Void
    ) throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        draw(context)
        let image = try #require(context.makeImage())
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            format.contentTypeIdentifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var destinationProperties = properties as? [CFString: Any] ?? [:]
        if format == .jpeg {
            destinationProperties[kCGImageDestinationLossyCompressionQuality] = 0.95
        }
        CGImageDestinationAddImage(destination, image, destinationProperties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }
}

import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativeBackgroundRemovalProcessorTests {
    @Test
    func createsAFullResolutionTransparentPNG() async throws {
        let input = try makeForegroundPNG(width: 512, height: 512)
        let result = try await NativeBackgroundRemovalProcessor.removeBackground(from: input)

        #expect(result.width == 512)
        #expect(result.height == 512)
        #expect(result.sourceWidth == 512)
        #expect(result.sourceHeight == 512)
        #expect(!result.sourceWasDownscaled)
        #expect(result.foregroundInstanceCount > 0)
        guard let source = CGImageSourceCreateWithData(result.pngData as CFData, nil),
              let outputImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            Issue.record("Expected a decodable PNG result")
            return
        }
        #expect(CGImageSourceGetType(source) as String? == UTType.png.identifier)
        #expect(outputImage.width == 512)
        #expect(outputImage.height == 512)

        let alphaRange = try alphaRange(of: outputImage)
        #expect(alphaRange.minimum < 32)
        #expect(alphaRange.maximum > 220)
    }

    @Test
    func normalizesEXIFOrientationAtBoundedResolution() throws {
        let input = try makeOrientedJPEG(width: 80, height: 40, orientation: 6)
        let image = try NativeBackgroundRemovalProcessor.decodeBoundedOrientedImage(data: input)

        #expect(image.width == 40)
        #expect(image.height == 80)
    }

    @Test
    func rejectsFilesAndPixelsOutsideTheSafetyEnvelope() async throws {
        var byteLimits = NativeBackgroundRemovalLimits()
        byteLimits.maximumInputBytes = 4
        do {
            _ = try await NativeBackgroundRemovalProcessor.removeBackground(
                from: Data(repeating: 0, count: 5),
                limits: byteLimits
            )
            Issue.record("Expected the input byte limit to be enforced")
        } catch let error as NativeBackgroundRemovalError {
            #expect(error == .inputTooLarge(maximumBytes: 4))
        }

        let image = try makeForegroundPNG(width: 64, height: 32)
        var sourceLimits = NativeBackgroundRemovalLimits()
        sourceLimits.maximumSourcePixelCount = 1_000
        do {
            _ = try await NativeBackgroundRemovalProcessor.removeBackground(
                from: image,
                limits: sourceLimits
            )
            Issue.record("Expected the source pixel limit to be enforced")
        } catch let error as NativeBackgroundRemovalError {
            #expect(error == .pixelLimitExceeded(maximumPixels: 1_000, maximumEdge: 8_192))
        }
    }

    @Test
    func downscalesLargeSourceGeometryIntoTheWorkingEnvelope() throws {
        #expect(NativeBackgroundRemovalProcessor.boundedWorkingMaximumEdge(
            width: 6_000,
            height: 4_000,
            maximumPixels: 16_000_000,
            maximumEdge: 4_096
        ) == 4_096)
        #expect(NativeBackgroundRemovalProcessor.boundedWorkingMaximumEdge(
            width: 8_064,
            height: 6_048,
            maximumPixels: 16_000_000,
            maximumEdge: 4_096
        ) == 4_096)

        let input = try makeForegroundPNG(width: 64, height: 32)
        var limits = NativeBackgroundRemovalLimits()
        limits.maximumPixelCount = 1_000
        let image = try NativeBackgroundRemovalProcessor.decodeBoundedOrientedImage(data: input, limits: limits)
        #expect(image.width * image.height <= 1_000)
        #expect(image.width < 64)
        #expect(image.height < 32)
    }

    @Test
    func rejectsInvalidLimits() async throws {
        let image = try makeForegroundPNG(width: 32, height: 32)
        var limits = NativeBackgroundRemovalLimits()
        limits.maximumOutputBytes = 0
        do {
            _ = try await NativeBackgroundRemovalProcessor.removeBackground(from: image, limits: limits)
            Issue.record("Expected invalid limits to be rejected")
        } catch let error as NativeBackgroundRemovalError {
            #expect(error == .invalidLimits)
        }
    }

    @Test
    func cancellationStopsForegroundProcessing() async throws {
        let image = try makeForegroundPNG(width: 512, height: 512)
        let task = Task {
            try await NativeBackgroundRemovalProcessor.removeBackground(from: image)
        }
        task.cancel()
        do {
            _ = try await task.value
            Issue.record("Expected cancellation")
        } catch is CancellationError {
            // Expected.
        }
    }

    private func makeForegroundPNG(width: Int, height: Int) throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))

        let unit = CGFloat(min(width, height)) / 512
        context.setFillColor(red: 0.08, green: 0.2, blue: 0.75, alpha: 1)
        context.fillEllipse(in: CGRect(x: 196 * unit, y: 340 * unit, width: 120 * unit, height: 120 * unit))
        context.fill(CGRect(x: 172 * unit, y: 150 * unit, width: 168 * unit, height: 210 * unit))
        context.setLineWidth(45 * unit)
        context.setLineCap(.round)
        context.move(to: CGPoint(x: 190 * unit, y: 280 * unit))
        context.addLine(to: CGPoint(x: 95 * unit, y: 210 * unit))
        context.move(to: CGPoint(x: 322 * unit, y: 280 * unit))
        context.addLine(to: CGPoint(x: 417 * unit, y: 210 * unit))
        context.move(to: CGPoint(x: 220 * unit, y: 165 * unit))
        context.addLine(to: CGPoint(x: 175 * unit, y: 55 * unit))
        context.move(to: CGPoint(x: 292 * unit, y: 165 * unit))
        context.addLine(to: CGPoint(x: 337 * unit, y: 55 * unit))
        context.strokePath()

        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return try encode(image, as: .png, properties: nil)
    }

    private func makeOrientedJPEG(width: Int, height: Int, orientation: Int) throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: 0.2, green: 0.4, blue: 0.8, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return try encode(
            image,
            as: .jpeg,
            properties: [kCGImagePropertyOrientation: orientation] as CFDictionary
        )
    }

    private func encode(
        _ image: CGImage,
        as type: UTType,
        properties: CFDictionary?
    ) throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            type.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(destination, image, properties)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func alphaRange(of image: CGImage) throws -> (minimum: UInt8, maximum: UInt8) {
        let width = image.width
        let height = image.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
            throw CocoaError(.coderInvalidValue)
        }
        let context = CIContext(options: [.cacheIntermediates: false])
        context.render(
            CIImage(cgImage: image),
            toBitmap: &pixels,
            rowBytes: width * 4,
            bounds: CGRect(x: 0, y: 0, width: width, height: height),
            format: .RGBA8,
            colorSpace: colorSpace
        )
        let alphas = stride(from: 3, to: pixels.count, by: 4).map { pixels[$0] }
        guard let minimum = alphas.min(), let maximum = alphas.max() else {
            throw CocoaError(.coderInvalidValue)
        }
        return (minimum, maximum)
    }
}

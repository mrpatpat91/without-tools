import AppIntents
import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

@Suite(.serialized)
struct NativeImageTransformIntentsTests {
    @Test
    func authenticatedConversionIntentReturnsTypedFilesInSelectionOrder() async throws {
        let red = try temporaryInput(
            data: try image(width: 24, height: 12, red: 1, green: 0, blue: 0),
            extension: "png"
        )
        let blue = try temporaryInput(
            data: try image(width: 12, height: 24, red: 0, green: 0, blue: 1),
            extension: "png"
        )
        defer {
            try? FileManager.default.removeItem(at: red)
            try? FileManager.default.removeItem(at: blue)
        }

        let intent = ConvertImagesLocallyIntent()
        intent.images = [
            IntentFile(fileURL: red, filename: "red source.png", type: .png),
            IntentFile(fileURL: blue, filename: "blue.png", type: .png),
        ]
        intent.outputFormat = .png
        let result = try await intent.perform()
        let outputs = result.value ?? []
        defer { outputs.compactMap(\.fileURL).forEach { TemporaryFiles.remove($0) } }

        #expect(ConvertImagesLocallyIntent.authenticationPolicy == .requiresAuthentication)
        #expect(outputs.count == 2)
        #expect(outputs.map(\.filename) == ["red-source-converted.png", "blue-converted.png"])
        #expect(outputs.allSatisfy { $0.type == .png })
        #expect(try dimensions(outputs[0].data) == [24, 12])
        #expect(try dimensions(outputs[1].data) == [12, 24])
    }

    @Test
    func authenticatedEditIntentPerformsARealFreeCropAndReturnsTypedPNG() async throws {
        let input = try temporaryInput(data: try horizontalBands(), extension: "png")
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = CropRotateImageIntent()
        intent.image = IntentFile(fileURL: input, filename: "bands.png", type: .png)
        intent.cropMode = .free
        intent.rotation = .none
        intent.flipHorizontal = false
        intent.flipVertical = false
        intent.horizontalPositionPercent = 100
        intent.verticalPositionPercent = 50
        intent.zoomPercent = 100
        intent.freeWidthPercent = 50
        intent.freeHeightPercent = 100
        intent.outputFormat = .png
        let result = try await intent.perform()
        let output = try #require(result.value)
        defer { if let url = output.fileURL { TemporaryFiles.remove(url) } }

        #expect(CropRotateImageIntent.authenticationPolicy == .requiresAuthentication)
        #expect(output.type == .png)
        #expect(output.filename == "bands-edited.png")
        #expect(try dimensions(output.data) == [20, 20])
        let colour = try centreRGB(output.data)
        #expect(colour.blue > 240)
        #expect(colour.red < 20)
    }

    @Test
    func authenticatedResizeIntentHonoursPercentAndAspectLock() async throws {
        let input = try temporaryInput(
            data: try image(width: 80, height: 40, red: 0.2, green: 0.7, blue: 0.3),
            extension: "png"
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = ResizeImageDimensionsIntent()
        intent.image = IntentFile(fileURL: input, filename: "source.png", type: .png)
        intent.mode = .percent
        intent.width = 25
        intent.height = 75
        intent.lockAspectRatio = true
        intent.editedAxis = .width
        intent.outputFormat = .jpg
        let result = try await intent.perform()
        let output = try #require(result.value)
        defer { if let url = output.fileURL { TemporaryFiles.remove(url) } }

        #expect(ResizeImageDimensionsIntent.authenticationPolicy == .requiresAuthentication)
        #expect(output.type == .jpeg)
        #expect(output.filename == "source-resized.jpg")
        #expect(try dimensions(output.data) == [20, 10])
    }

    @Test
    func directIntentCallsRejectOutOfRangeValuesBeforeReadingTheFile() async throws {
        let input = try temporaryInput(
            data: try image(width: 20, height: 20, red: 0.5, green: 0.5, blue: 0.5),
            extension: "png"
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let edit = CropRotateImageIntent()
        edit.image = IntentFile(fileURL: input, filename: "source.png", type: .png)
        edit.cropMode = .original
        edit.rotation = .none
        edit.flipHorizontal = false
        edit.flipVertical = false
        edit.horizontalPositionPercent = -1
        edit.verticalPositionPercent = 50
        edit.zoomPercent = 100
        edit.freeWidthPercent = 100
        edit.freeHeightPercent = 100
        edit.outputFormat = .jpg
        do {
            _ = try await edit.perform()
            Issue.record("Expected explicit crop range validation")
        } catch let error as NativeImageTransformIntentError {
            #expect(error == .invalidOptions)
        }

        let resize = ResizeImageDimensionsIntent()
        resize.image = IntentFile(fileURL: input, filename: "source.png", type: .png)
        resize.mode = .pixels
        resize.width = .nan
        resize.height = 10
        resize.lockAspectRatio = false
        resize.editedAxis = .width
        resize.outputFormat = .jpg
        do {
            _ = try await resize.perform()
            Issue.record("Expected explicit dimension range validation")
        } catch let error as NativeImageTransformIntentError {
            #expect(error == .invalidOptions)
        }
    }

    @Test
    func processorErrorsMapToStableIntentFailures() {
        #expect(
            NativeImageTransformIntentError.map(NativeImageTransformError.unsupportedInputFormat)
                == .invalidInput
        )
        #expect(
            NativeImageTransformIntentError.map(
                NativeImageTransformError.unsupportedOutputFormat(.webp)
            ) == .unsupportedOutput
        )
        #expect(
            NativeImageTransformIntentError.map(
                NativeImageTransformError.inputTooLarge(maximumBytes: 1)
            ) == .inputTooLarge
        )
        #expect(
            NativeImageTransformIntentError.map(
                NativeImageTransformError.outputLimitExceeded(maximumPixels: 1, maximumEdge: 1)
            ) == .resourceLimit
        )
    }

    private struct RGB {
        let red: UInt8
        let green: UInt8
        let blue: UInt8
    }

    private func temporaryInput(data: Data, extension pathExtension: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(pathExtension)
        try data.write(to: url, options: .atomic)
        return url
    }

    private func image(
        width: Int,
        height: Int,
        red: CGFloat,
        green: CGFloat,
        blue: CGFloat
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
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        guard let value = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return try encodePNG(value)
    }

    private func horizontalBands() throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 40,
                height: 20,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 20, height: 20))
        context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
        context.fill(CGRect(x: 20, y: 0, width: 20, height: 20))
        guard let value = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return try encodePNG(value)
    }

    private func encodePNG(_ image: CGImage) throws -> Data {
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

    private func dimensions(_ data: Data) throws -> [Int] {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let properties = try #require(
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        )
        return [
            (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0,
            (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0,
        ]
    }

    private func centreRGB(_ data: Data) throws -> RGB {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let pixel = try #require(image.cropping(to: CGRect(
            x: image.width / 2,
            y: image.height / 2,
            width: 1,
            height: 1
        )))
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
        return RGB(red: bytes[0], green: bytes[1], blue: bytes[2])
    }
}

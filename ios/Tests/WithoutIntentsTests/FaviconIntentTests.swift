import AppIntents
import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct FaviconIntentTests {
    @Test
    func authenticatedIntentReturnsTheCompleteTypedOrderedSet() async throws {
        let input = try temporaryInput(
            data: makeImage(width: 96, height: 48) { context in
                context.setFillColor(red: 0.2, green: 0.4, blue: 0.8, alpha: 1)
                context.fill(CGRect(x: 0, y: 0, width: 96, height: 48))
            }
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = CreateFaviconSetIntent()
        intent.image = IntentFile(fileURL: input, filename: "source.png", type: .png)
        intent.cropSizePercent = 100
        intent.horizontalPositionPercent = 50
        intent.verticalPositionPercent = 50
        let result = try await intent.perform()
        let files = result.value ?? []

        #expect(CreateFaviconSetIntent.authenticationPolicy == .requiresAuthentication)
        #expect(files.count == 6)
        #expect(files.map(\.filename) == [
            "favicon-set.zip",
            "favicon-16x16.png",
            "favicon-32x32.png",
            "favicon-180x180.png",
            "favicon-192x192.png",
            "favicon-512x512.png",
        ])
        #expect(files.first?.type == .zip)
        #expect(files.dropFirst().allSatisfy { $0.type == .png })
        #expect(files.first?.data.starts(with: [0x50, 0x4B, 0x03, 0x04]) == true)
        let cleanupFlags = files.map { $0.removedOnCompletion }
        #expect(cleanupFlags.allSatisfy { $0 })
        for (file, size) in zip(files.dropFirst(), FaviconService.sizes) {
            let properties = try imageProperties(file.data)
            #expect((properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == size)
            #expect((properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == size)
        }
    }

    @Test
    func intentCropControlsSelectThePromisedSquareRegion() async throws {
        let input = try temporaryInput(
            data: makeImage(width: 90, height: 30) { context in
                context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
                context.fill(CGRect(x: 0, y: 0, width: 30, height: 30))
                context.setFillColor(red: 0, green: 1, blue: 0, alpha: 1)
                context.fill(CGRect(x: 30, y: 0, width: 30, height: 30))
                context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
                context.fill(CGRect(x: 60, y: 0, width: 30, height: 30))
            }
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = CreateFaviconSetIntent()
        intent.image = IntentFile(fileURL: input, filename: "bands.png", type: .png)
        intent.cropSizePercent = 100
        intent.horizontalPositionPercent = 0
        intent.verticalPositionPercent = 50
        let result = try await intent.perform()
        let files = result.value ?? []

        let pixel = try centreRGBA(try #require(files.dropFirst().first).data)
        #expect(pixel.red > 240)
        #expect(pixel.green < 16)
        #expect(pixel.blue < 16)
    }

    @Test
    func directInvocationRejectsOutOfRangeParametersBeforeFileCoordination() async throws {
        let intent = CreateFaviconSetIntent()
        intent.image = IntentFile(data: Data(), filename: "unused.png", type: .png)
        intent.cropSizePercent = 0
        intent.horizontalPositionPercent = 50
        intent.verticalPositionPercent = 50

        do {
            _ = try await intent.perform()
            Issue.record("Expected invalid crop rejection")
        } catch let error as FaviconIntentError {
            #expect(error == .invalidCrop)
        }
    }

    private struct RGB {
        let red: UInt8
        let green: UInt8
        let blue: UInt8
    }

    private func centreRGBA(_ data: Data) throws -> RGB {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let pixelImage = try #require(image.cropping(to: CGRect(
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
            context.draw(pixelImage, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return true
        }
        guard rendered else { throw CocoaError(.coderInvalidValue) }
        return RGB(red: bytes[0], green: bytes[1], blue: bytes[2])
    }

    private func temporaryInput(data: Data) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("png")
        try data.write(to: url, options: .atomic)
        return url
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
}

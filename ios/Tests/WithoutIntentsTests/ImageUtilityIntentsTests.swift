import AppIntents
import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct ImageUtilityIntentsTests {
    @Test
    func watermarkIntentReturnsTypedMetadataFreeJPEG() async throws {
        let input = try temporaryInput(
            data: makeImage(
                width: 320,
                height: 160,
                red: 0.1,
                green: 0.1,
                blue: 0.1,
                format: .jpeg,
                metadata: true
            ),
            extension: "jpg"
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = AddImageWatermarkIntent()
        intent.image = IntentFile(fileURL: input, filename: "source.jpg", type: .jpeg)
        intent.text = "WITHOUT"
        intent.position = .centred
        intent.opacityPercent = 80
        let result = try await intent.perform()

        #expect(result.value?.type == .jpeg)
        let data = result.value?.data ?? Data()
        #expect(!data.isEmpty)
        let properties = try imageProperties(data)
        let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        #expect(gps?.isEmpty ?? true)
        #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
    }

    @Test
    func collageIntentAcceptsTypedImageArrayAndReturnsPNG() async throws {
        let red = try temporaryInput(
            data: makeImage(width: 20, height: 10, red: 1, green: 0, blue: 0),
            extension: "png"
        )
        let blue = try temporaryInput(
            data: makeImage(width: 20, height: 10, red: 0, green: 0, blue: 1),
            extension: "png"
        )
        defer {
            try? FileManager.default.removeItem(at: red)
            try? FileManager.default.removeItem(at: blue)
        }

        let intent = CombineImagesIntent()
        intent.images = [
            IntentFile(fileURL: red, filename: "red.png", type: .png),
            IntentFile(fileURL: blue, filename: "blue.png", type: .png),
        ]
        intent.layout = .sideBySide
        intent.outputFormat = .png
        let result = try await intent.perform()

        #expect(result.value?.type == .png)
        let data = result.value?.data ?? Data()
        let properties = try imageProperties(data)
        let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0
        let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0
        #expect(width > 40)
        #expect(height > 10)
    }

    @Test
    func colorIntentReturnsBoundedTypedJSON() async throws {
        let input = try temporaryInput(
            data: makeImage(width: 24, height: 12, red: 1, green: 0, blue: 0),
            extension: "png"
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = AnalyzeImageColorsIntent()
        intent.image = IntentFile(fileURL: input, filename: "red.png", type: .png)
        intent.scheme = .complementary
        intent.horizontalPercent = 50
        intent.verticalPercent = 50
        let result = try await intent.perform()

        #expect(result.value?.type == .json)
        let data = result.value?.data ?? Data()
        #expect(data.count < 16_384)
        let object = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let selected = try #require(object["selected"] as? [String: Any])
        #expect(selected["hex"] as? String == "#FF0000")
        #expect(object["scheme"] as? String == "complementary")
    }

    @Test
    func metadataRemovalIntentReturnsTypedJPEGWithoutCommonSourceMetadata() async throws {
        let input = try temporaryInput(
            data: makeImage(
                width: 40,
                height: 20,
                red: 0.2,
                green: 0.4,
                blue: 0.6,
                format: .jpeg,
                metadata: true
            ),
            extension: "jpg"
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = RemoveImageMetadataIntent()
        intent.image = IntentFile(fileURL: input, filename: "metadata.jpg", type: .jpeg)
        let result = try await intent.perform()

        #expect(result.value?.type == .jpeg)
        let properties = try imageProperties(result.value?.data ?? Data())
        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any]
        #expect(tiff?[kCGImagePropertyTIFFMake] == nil)
        #expect(tiff?[kCGImagePropertyTIFFArtist] == nil)
        #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
        #expect(gps?.isEmpty ?? true)
    }

    @Test
    func metadataReaderIntentReturnsTypedJSONWithCommonFields() async throws {
        let input = try temporaryInput(
            data: makeImage(
                width: 48,
                height: 32,
                red: 0.2,
                green: 0.4,
                blue: 0.6,
                format: .jpeg,
                metadata: true
            ),
            extension: "jpg"
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = ReadImageMetadataIntent()
        intent.image = IntentFile(fileURL: input, filename: "metadata.jpg", type: .jpeg)
        let result = try await intent.perform()

        #expect(result.value?.type == .json)
        let data = result.value?.data ?? Data()
        #expect(data.count < 32_768)
        let object = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(object["hasMetadata"] as? Bool == true)
        #expect(object["width"] as? Int == 48)
        #expect(object["height"] as? Int == 32)
        #expect(object["camera"] as? String == "WITHOUT Camera Local One")
        let location = try #require(object["location"] as? [String: Any])
        #expect(abs((location["latitude"] as? Double ?? 0) - 52.52) < 0.000_01)
    }

    private func temporaryInput(data: Data, extension pathExtension: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(pathExtension)
        try data.write(to: url, options: .atomic)
        return url
    }

    private func makeImage(
        width: Int,
        height: Int,
        red: CGFloat,
        green: CGFloat,
        blue: CGFloat,
        format: NativeImageOutputFormat = .png,
        metadata: Bool = false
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
            throw CocoaError(.fileWriteUnknown)
        }
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        guard let image = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }

        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            format.contentTypeIdentifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var properties: [CFString: Any] = [:]
        if format == .jpeg {
            properties[kCGImageDestinationLossyCompressionQuality] = 0.95
        }
        if metadata {
            properties[kCGImagePropertyTIFFDictionary] = [
                kCGImagePropertyTIFFMake: "WITHOUT Camera",
                kCGImagePropertyTIFFModel: "Local One",
                kCGImagePropertyTIFFArtist: "Test Author",
                kCGImagePropertyTIFFDateTime: "2026:08:10 12:00:00",
            ] as [CFString: Any]
            properties[kCGImagePropertyExifDictionary] = [
                kCGImagePropertyExifDateTimeOriginal: "2026:08:09 10:11:12",
                kCGImagePropertyExifLensModel: "Local Lens",
                kCGImagePropertyExifFNumber: 2.8,
                kCGImagePropertyExifExposureTime: 0.008,
                kCGImagePropertyExifISOSpeedRatings: [200],
            ] as [CFString: Any]
            properties[kCGImagePropertyGPSDictionary] = [
                kCGImagePropertyGPSLatitude: 52.52,
                kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 13.405,
                kCGImagePropertyGPSLongitudeRef: "E",
            ] as [CFString: Any]
        }
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func imageProperties(_ data: Data) throws -> [CFString: Any] {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return properties
    }
}

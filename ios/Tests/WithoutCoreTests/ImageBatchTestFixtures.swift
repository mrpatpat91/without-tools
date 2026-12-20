import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
@testable import WithoutCore

enum ImageBatchTestFixtures {
    static func makeSolidImage(
        width: Int,
        height: Int,
        red: CGFloat = 0.2,
        green: CGFloat = 0.4,
        blue: CGFloat = 0.6,
        alpha: CGFloat = 1,
        format: NativeImageOutputFormat = .png,
        orientation: Int = 1,
        metadata: Bool = false
    ) throws -> Data {
        try makeImage(
            width: width,
            height: height,
            format: format,
            orientation: orientation,
            metadata: metadata
        ) { context in
            context.setFillColor(red: red, green: green, blue: blue, alpha: alpha)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
    }

    static func makeSplitImage(
        width: Int,
        height: Int,
        format: NativeImageOutputFormat = .png
    ) throws -> Data {
        try makeImage(width: width, height: height, format: format) { context in
            context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: width / 2, height: height))
            context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
            context.fill(CGRect(x: width / 2, y: 0, width: width - width / 2, height: height))
        }
    }

    static func sourceProperties(_ data: Data) throws -> [CFString: Any] {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return properties
    }

    static func decodedImage(_ data: Data) throws -> CGImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return image
    }

    private static func makeImage(
        width: Int,
        height: Int,
        format: NativeImageOutputFormat,
        orientation: Int = 1,
        metadata: Bool = false,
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
            throw CocoaError(.fileWriteUnknown)
        }
        draw(context)
        guard let image = context.makeImage() else {
            throw CocoaError(.fileWriteUnknown)
        }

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
        if orientation != 1 {
            properties[kCGImagePropertyOrientation] = orientation
        }
        if metadata {
            properties[kCGImagePropertyTIFFDictionary] = [
                kCGImagePropertyTIFFMake: "WITHOUT Camera",
                kCGImagePropertyTIFFModel: "Local One",
                kCGImagePropertyTIFFSoftware: "Private Editor",
                kCGImagePropertyTIFFArtist: "Test Author",
                kCGImagePropertyTIFFCopyright: "Test Copyright",
                kCGImagePropertyTIFFDateTime: "2026:08:10 12:00:00",
            ] as [CFString: Any]
            properties[kCGImagePropertyExifDictionary] = [
                kCGImagePropertyExifDateTimeOriginal: "2026:08:09 10:11:12",
                kCGImagePropertyExifLensModel: "Local Lens",
                kCGImagePropertyExifFNumber: 2.8,
                kCGImagePropertyExifExposureTime: 0.008,
                kCGImagePropertyExifISOSpeedRatings: [200],
                kCGImagePropertyExifFocalLength: 35,
            ] as [CFString: Any]
            properties[kCGImagePropertyGPSDictionary] = [
                kCGImagePropertyGPSLatitude: 52.52,
                kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 13.405,
                kCGImagePropertyGPSLongitudeRef: "E",
                kCGImagePropertyGPSAltitude: 34.0,
                kCGImagePropertyGPSAltitudeRef: 0,
            ] as [CFString: Any]
        }
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }
}

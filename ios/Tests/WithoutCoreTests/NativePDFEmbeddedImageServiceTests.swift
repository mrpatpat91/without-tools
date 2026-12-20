import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativePDFEmbeddedImageServiceTests {
    @Test
    func extractsARealSerializedJPEGXObjectAsPNGWithoutRenderingThePage() async throws {
        let input = try serializedPDF(style: .directJPEG)
        defer { try? FileManager.default.removeItem(at: input) }
        let source = try Data(contentsOf: input)
        try verifyFixtureJPEGStream(input)

        let result = try await NativePDFEmbeddedImageService.extract(input)
        defer { NativePDFEmbeddedImageService.removeOutput(containing: result.images[0].artifact.url) }

        #expect(result.pageCount == 1)
        #expect(result.images.count == 1)
        #expect(result.images[0].sourcePageNumber == 1)
        #expect(result.images[0].width == 2)
        #expect(result.images[0].height == 1)
        #expect(result.images[0].artifact.contentType == "image/png")
        let png = try Data(contentsOf: result.images[0].artifact.url)
        #expect(png.starts(with: [0x89, 0x50, 0x4e, 0x47]))
        let dimensions = try #require(imageDimensions(result.images[0].artifact.url))
        #expect(dimensions.0 == 2 && dimensions.1 == 1)
        #expect(try Data(contentsOf: input) == source)
    }

    @Test
    func traversesNestedFormResourcesAndExportsAReusedImageOnlyOnce() async throws {
        let input = try serializedPDF(style: .nestedFormWithDuplicateReference)
        defer { try? FileManager.default.removeItem(at: input) }

        let result = try await NativePDFEmbeddedImageService.extract(input)
        defer { NativePDFEmbeddedImageService.removeOutput(containing: result.images[0].artifact.url) }

        #expect(result.images.count == 1)
        #expect(result.images[0].sourcePageNumber == 1)
        #expect(result.skippedMaskedImageCount == 0)
        #expect(result.skippedUnsupportedImageCount == 0)
    }

    @Test
    func resolvesInheritedPageResourcesWithoutRenderingContent() async throws {
        let input = try serializedPDF(style: .inheritedPageResources)
        defer { try? FileManager.default.removeItem(at: input) }

        let result = try await NativePDFEmbeddedImageService.extract(input)
        defer { NativePDFEmbeddedImageService.removeOutput(containing: result.images[0].artifact.url) }

        #expect(result.images.count == 1)
        #expect(result.images[0].sourcePageNumber == 1)
    }

    @Test
    func terminatesACyclicFormResourceGraphWithoutTreatingItAsAnImage() async throws {
        let input = try serializedPDF(style: .cyclicForm)
        defer { try? FileManager.default.removeItem(at: input) }

        await #expect(throws: NativePDFEmbeddedImageError.noSupportedImages) {
            try await NativePDFEmbeddedImageService.extract(input)
        }
    }

    @Test
    func explicitlySkipsMasksAndUnsupportedFiltersInsteadOfFlatteningThem() async throws {
        let input = try serializedPDF(style: .mixedSupportedMaskedAndUnsupported)
        defer { try? FileManager.default.removeItem(at: input) }

        let result = try await NativePDFEmbeddedImageService.extract(input)
        defer { NativePDFEmbeddedImageService.removeOutput(containing: result.images[0].artifact.url) }

        #expect(result.images.count == 1)
        #expect(result.skippedMaskedImageCount == 2)
        #expect(result.skippedUnsupportedImageCount == 3)
    }

    @Test
    func rejectsDeclaredImageDimensionLimitsBeforeDecodingHostileStreams() async throws {
        let input = try serializedPDF(style: .oversizedDeclaredImage)
        defer { try? FileManager.default.removeItem(at: input) }

        await #expect(throws: NativePDFEmbeddedImageError.imageDimensionsExceeded(
            maximumEdge: NativePDFEmbeddedImageLimits.maximumRasterEdge,
            maximumPixels: NativePDFEmbeddedImageLimits.maximumPixelsPerImage
        )) {
            try await NativePDFEmbeddedImageService.extract(input)
        }
    }

    @Test
    func rejectsDirectoriesAndCleansTheCompleteOutputSession() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("embedded-image-directory-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        await #expect(throws: NativePDFEmbeddedImageError.unreadableInput) {
            try await NativePDFEmbeddedImageService.extract(directory)
        }

        let input = try serializedPDF(style: .directJPEG)
        defer { try? FileManager.default.removeItem(at: input) }
        let result = try await NativePDFEmbeddedImageService.extract(input)
        let session = result.images[0].artifact.url.deletingLastPathComponent()
        #expect(FileManager.default.fileExists(atPath: session.path))
        NativePDFEmbeddedImageService.removeOutput(containing: result.images[0].artifact.url)
        #expect(!FileManager.default.fileExists(atPath: session.path))
    }

    /// These are serialized PDF object graphs, rather than mocks of the Core Graphics
    /// traversal.  They exercise actual `/Image` and nested `/Form` XObject parsing.
    private enum FixtureStyle {
        case directJPEG
        case nestedFormWithDuplicateReference
        case inheritedPageResources
        case cyclicForm
        case mixedSupportedMaskedAndUnsupported
        case oversizedDeclaredImage
    }

    private func serializedPDF(style: FixtureStyle) throws -> URL {
        let jpeg = try fixtureJPEG()
        let image = imageObject(jpeg: jpeg, extras: "")
        let document: Data
        switch style {
        case .directJPEG:
            document = buildPDF(objects: [
                ascii("<< /Type /Catalog /Pages 2 0 R >>"),
                ascii("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"),
                ascii("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"),
                image,
                streamObject(dictionary: "<< /Length 24 >>", bytes: ascii("q 100 0 0 100 0 0 cm /Im0 Do Q")),
            ])
        case .nestedFormWithDuplicateReference:
            document = buildPDF(objects: [
                ascii("<< /Type /Catalog /Pages 2 0 R >>"),
                ascii("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"),
                ascii("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Fm0 4 0 R >> >> /Contents 6 0 R >>"),
                streamObject(
                    dictionary: "<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources << /XObject << /A 5 0 R /B 5 0 R >> >> /Length 11 >>",
                    bytes: ascii("q /A Do Q")
                ),
                image,
                streamObject(dictionary: "<< /Length 11 >>", bytes: ascii("q /Fm0 Do Q")),
            ])
        case .inheritedPageResources:
            document = buildPDF(objects: [
                ascii("<< /Type /Catalog /Pages 2 0 R >>"),
                ascii("<< /Type /Pages /Count 1 /Kids [3 0 R] /Resources << /XObject << /Im0 4 0 R >> >> >>"),
                ascii("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 5 0 R >>"),
                image,
                streamObject(dictionary: "<< /Length 24 >>", bytes: ascii("q 100 0 0 100 0 0 cm /Im0 Do Q")),
            ])
        case .cyclicForm:
            let cyclicContent = ascii("q /Self Do Q")
            document = buildPDF(objects: [
                ascii("<< /Type /Catalog /Pages 2 0 R >>"),
                ascii("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"),
                ascii("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Fm0 4 0 R >> >> /Contents 5 0 R >>"),
                streamObject(
                    dictionary: "<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources << /XObject << /Self 4 0 R >> >> /Length \(cyclicContent.count) >>",
                    bytes: cyclicContent
                ),
                streamObject(dictionary: "<< /Length 11 >>", bytes: ascii("q /Fm0 Do Q")),
            ])
        case .mixedSupportedMaskedAndUnsupported:
            let masked = imageObject(jpeg: jpeg, extras: "/SMask 7 0 R")
            let unsupported = streamObject(
                dictionary: "<< /Type /XObject /Subtype /Image /Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length \(jpeg.count) >>",
                bytes: jpeg
            )
            let softMask = imageObject(jpeg: jpeg, extras: "")
            let cmyk = streamObject(
                dictionary: "<< /Type /XObject /Subtype /Image /Width 2 /Height 1 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /DCTDecode /Length \(jpeg.count) >>",
                bytes: jpeg
            )
            let decoded = imageObject(jpeg: jpeg, extras: "/Decode [1 0 1 0 1 0]")
            let imageMask = imageObject(jpeg: jpeg, extras: "/ImageMask true")
            let content = ascii("q /Good Do /Masked Do /Other Do /CMYK Do /Decoded Do /Mask Do Q")
            document = buildPDF(objects: [
                ascii("<< /Type /Catalog /Pages 2 0 R >>"),
                ascii("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"),
                ascii("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Good 4 0 R /Masked 5 0 R /Other 6 0 R /CMYK 8 0 R /Decoded 9 0 R /Mask 10 0 R >> >> /Contents 11 0 R >>"),
                image,
                masked,
                unsupported,
                softMask,
                cmyk,
                decoded,
                imageMask,
                streamObject(dictionary: "<< /Length \(content.count) >>", bytes: content),
            ])
        case .oversizedDeclaredImage:
            let oversized = streamObject(
                dictionary: "<< /Type /XObject /Subtype /Image /Width \(NativePDFEmbeddedImageLimits.maximumRasterEdge + 1) /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length \(jpeg.count) >>",
                bytes: jpeg
            )
            document = buildPDF(objects: [
                ascii("<< /Type /Catalog /Pages 2 0 R >>"),
                ascii("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"),
                ascii("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Huge 4 0 R >> >> /Contents 5 0 R >>"),
                oversized,
                streamObject(dictionary: "<< /Length 10 >>", bytes: ascii("q /Huge Do Q")),
            ])
        }
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("embedded-image-fixture-\(UUID().uuidString).pdf")
        try document.write(to: url, options: .atomic)
        return url
    }

    private func fixtureJPEG() throws -> Data {
        let colourSpace = CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(
            data: nil,
            width: 2,
            height: 1,
            bitsPerComponent: 8,
            bytesPerRow: 8,
            space: colourSpace,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { throw CocoaError(.fileWriteUnknown) }
        context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 1, height: 1))
        context.setFillColor(CGColor(red: 0, green: 0, blue: 1, alpha: 1))
        context.fill(CGRect(x: 1, y: 0, width: 1, height: 1))
        guard let image = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }
        let data = NSMutableData()
        guard let actualDestination = CGImageDestinationCreateWithData(
            data,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else { throw CocoaError(.fileWriteUnknown) }
        CGImageDestinationAddImage(actualDestination, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(actualDestination) else { throw CocoaError(.fileWriteUnknown) }
        return data as Data
    }

    private func imageObject(jpeg: Data, extras: String) -> Data {
        streamObject(
            dictionary: "<< /Type /XObject /Subtype /Image /Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode \(extras) /Length \(jpeg.count) >>",
            bytes: jpeg
        )
    }

    private func streamObject(dictionary: String, bytes: Data) -> Data {
        var result = ascii("\(dictionary)\nstream\n")
        result.append(bytes)
        result.append(ascii("\nendstream"))
        return result
    }

    private func buildPDF(objects: [Data]) -> Data {
        var output = ascii("%PDF-1.7\n%\u{00e2}\u{00e3}\u{00cf}\u{00d3}\n")
        var offsets: [Int] = [0]
        for (index, object) in objects.enumerated() {
            offsets.append(output.count)
            output.append(ascii("\(index + 1) 0 obj\n"))
            output.append(object)
            output.append(ascii("\nendobj\n"))
        }
        let xref = output.count
        output.append(ascii("xref\n0 \(objects.count + 1)\n0000000000 65535 f \n"))
        for offset in offsets.dropFirst() {
            output.append(ascii(String(format: "%010d 00000 n \n", offset)))
        }
        output.append(ascii("trailer\n<< /Size \(objects.count + 1) /Root 1 0 R >>\nstartxref\n\(xref)\n%%EOF\n"))
        return output
    }

    private func imageDimensions(_ url: URL) -> (Int, Int)? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let height = properties[kCGImagePropertyPixelHeight] as? NSNumber else {
            return nil
        }
        return (width.intValue, height.intValue)
    }

    private func verifyFixtureJPEGStream(_ url: URL) throws {
        let document = try #require(CGPDFDocument(url as CFURL))
        let page = try #require(document.page(at: 1))
        let pageDictionary = try #require(page.dictionary)
        var resources: CGPDFDictionaryRef?
        #expect(CGPDFDictionaryGetDictionary(pageDictionary, "Resources", &resources))
        let xObjects = try #require(resources)
        var xObjectDictionary: CGPDFDictionaryRef?
        #expect(CGPDFDictionaryGetDictionary(xObjects, "XObject", &xObjectDictionary))
        let objects = try #require(xObjectDictionary)
        var object: CGPDFObjectRef?
        #expect(CGPDFDictionaryGetObject(objects, "Im0", &object))
        let imageObject = try #require(object)
        var stream: CGPDFStreamRef?
        #expect(CGPDFObjectGetValue(imageObject, .stream, &stream))
        let imageStream = try #require(stream)
        var format = CGPDFDataFormat.raw
        let data = try #require(CGPDFStreamCopyData(imageStream, &format) as Data?)
        #expect(format == .jpegEncoded)
        let imageSource = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        #expect(CGImageSourceGetCount(imageSource) == 1)
        let image = try #require(CGImageSourceCreateImageAtIndex(imageSource, 0, nil))
        #expect(image.width == 2 && image.height == 1)
        #expect([.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo))
        #expect(image.colorSpace?.model == .rgb)
    }

    private func ascii(_ value: String) -> Data { Data(value.utf8) }
}

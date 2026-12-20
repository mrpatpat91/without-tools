import CoreGraphics
import Foundation
import ImageIO
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativeIDCopyServiceTests {
    @Test
    func createsOnePageA4WithFixedID1FramesAndNoSourceMetadata() async throws {
        let marker = "WITHOUT-SENSITIVE-CAMERA-MARKER-7E3C"
        let front = try temporaryImage(data: encodedPNG(red: 1, green: 0, blue: 0, metadataMarker: marker))
        let back = try temporaryImage(data: encodedPNG(red: 0, green: 0, blue: 1))
        defer { [front, back].forEach { try? FileManager.default.removeItem(at: $0) } }

        let result = try await NativeIDCopyService.createPDF(frontURL: front, backURL: back)
        defer { NativeIDCopyService.removeOutput(containing: result.url) }

        #expect(result.pageCount == 1)
        #expect(result.contentType == "application/pdf")
        #expect(try Data(contentsOf: result.url).starts(with: Array("%PDF-".utf8)))
        #expect(!String(decoding: try Data(contentsOf: result.url), as: UTF8.self).contains(marker))
        guard let page = PDFDocument(url: result.url)?.page(at: 0) else { throw CocoaError(.fileReadCorruptFile) }
        let bounds = page.bounds(for: .mediaBox)
        #expect(abs(bounds.width - NativeIDCopyLimits.a4WidthPoints) < 0.1)
        #expect(abs(bounds.height - NativeIDCopyLimits.a4HeightPoints) < 0.1)

        let frames = try NativeIDCopyService.layout(forCardCount: 2)
        #expect(abs(frames[0].width - NativeIDCopyLimits.cardWidthPoints) < 0.01)
        #expect(abs(frames[0].height - NativeIDCopyLimits.cardHeightPoints) < 0.01)
        #expect(frames[0].minY > frames[1].maxY)
        let frontColour = try pixel(of: page, at: CGPoint(x: frames[0].midX, y: frames[0].midY))
        let backColour = try pixel(of: page, at: CGPoint(x: frames[1].midX, y: frames[1].midY))
        #expect(frontColour.red > 0.7 && frontColour.blue < 0.3)
        #expect(backColour.blue > 0.7 && backColour.red < 0.3)
    }

    @Test
    func normalizesEXIFOrientationBeforeFixedPlacement() async throws {
        let source = try temporaryImage(data: orientedJPEG())
        defer { try? FileManager.default.removeItem(at: source) }
        let result = try await NativeIDCopyService.createPDF(frontURL: source)
        defer { NativeIDCopyService.removeOutput(containing: result.url) }
        guard let page = PDFDocument(url: result.url)?.page(at: 0) else { throw CocoaError(.fileReadCorruptFile) }
        let frame = try NativeIDCopyService.layout(forCardCount: 1)[0]
        // The encoded image is 120×60 with EXIF right orientation. After
        // normalization it is portrait, so its red/blue bands rotate into
        // left/right halves inside the landscape ID-1 frame.
        let left = try pixel(of: page, at: CGPoint(x: frame.midX - 20, y: frame.midY))
        let right = try pixel(of: page, at: CGPoint(x: frame.midX + 20, y: frame.midY))
        #expect((left.red > 0.55 && right.blue > 0.55) || (left.blue > 0.55 && right.red > 0.55))
    }

    @Test
    func boundsAndLayoutValidationAreDeterministic() throws {
        #expect(throws: NativeIDCopyError.missingFront) {
            _ = try NativeIDCopyService.layout(forCardCount: 0)
        }
        #expect(throws: NativeIDCopyError.missingFront) {
            _ = try NativeIDCopyService.layout(forCardCount: 3)
        }
        #expect(throws: NativeIDCopyError.sourcePixelLimitExceeded(maximumPixels: NativeIDCopyLimits.maximumSourcePixels)) {
            try NativeIDCopyService.validateSourcePixels(width: 6_000, height: 6_000)
        }
    }

    @Test
    func rejectsDirectoriesInvalidImagesAndOversizedSparseInputs() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-id-copy-directory-\(UUID().uuidString)", isDirectory: true)
        let invalid = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-id-copy-invalid-\(UUID().uuidString).png")
        let oversized = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-id-copy-oversized-\(UUID().uuidString).png")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data("not an image".utf8).write(to: invalid, options: .atomic)
        guard FileManager.default.createFile(atPath: oversized.path, contents: nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        let handle = try FileHandle(forWritingTo: oversized)
        try handle.truncate(atOffset: NativeIDCopyLimits.maximumInputBytes + 1)
        try handle.close()
        defer {
            try? FileManager.default.removeItem(at: directory)
            try? FileManager.default.removeItem(at: invalid)
            try? FileManager.default.removeItem(at: oversized)
        }

        await #expect(throws: NativeIDCopyError.unreadableInput) {
            _ = try await NativeIDCopyService.createPDF(frontURL: directory)
        }
        await #expect(throws: NativeIDCopyError.unsupportedImage) {
            _ = try await NativeIDCopyService.createPDF(frontURL: invalid)
        }
        await #expect(throws: NativeIDCopyError.inputTooLarge(maximumBytes: NativeIDCopyLimits.maximumInputBytes)) {
            _ = try await NativeIDCopyService.createPDF(frontURL: oversized)
        }
    }

    private struct RGB { let red: Double; let green: Double; let blue: Double }

    private func pixel(of page: PDFPage, at point: CGPoint) throws -> RGB {
        let scale: CGFloat = 2
        let bounds = page.bounds(for: .mediaBox)
        let width = Int((bounds.width * scale).rounded(.up))
        let height = Int((bounds.height * scale).rounded(.up))
        var bytes = Data(count: width * height * 4)
        let context = bytes.withUnsafeMutableBytes { raw -> CGContext? in
            guard let base = raw.baseAddress, let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
            return CGContext(data: base, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                             space: colorSpace, bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue)
        }
        guard let context, let pageRef = page.pageRef else { throw CocoaError(.coderInvalidValue) }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.scaleBy(x: scale, y: scale)
        context.drawPDFPage(pageRef)
        let x = min(width - 1, max(0, Int((point.x * scale).rounded())))
        // `Data` rows in this bitmap are addressed top-down while the PDF
        // media box and the layout service use bottom-left coordinates.
        let y = min(height - 1, max(0, Int(((bounds.height - point.y) * scale).rounded())))
        let offset = (y * width + x) * 4
        return RGB(red: Double(bytes[offset]) / 255, green: Double(bytes[offset + 1]) / 255, blue: Double(bytes[offset + 2]) / 255)
    }

    private func temporaryImage(data: Data) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension("png")
        try data.write(to: url, options: .atomic)
        return url
    }

    private func encodedPNG(red: CGFloat, green: CGFloat, blue: CGFloat, metadataMarker: String? = nil) throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.png.identifier as CFString, 1, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var properties: [CFString: Any] = [:]
        if let metadataMarker { properties[kCGImagePropertyPNGDescription] = metadataMarker }
        CGImageDestinationAddImage(destination, try solidImage(width: 120, height: 80, red: red, green: green, blue: blue), properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        return output as Data
    }

    private func orientedJPEG() throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: 120, height: 60, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: colorSpace, bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 120, height: 30))
        context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 30, width: 120, height: 30))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        CGImageDestinationAddImage(destination, image, [kCGImagePropertyOrientation: 6] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        return output as Data
    }

    private func solidImage(width: Int, height: Int, red: CGFloat, green: CGFloat, blue: CGFloat) throws -> CGImage {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: colorSpace, bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return image
    }
}

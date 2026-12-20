import CoreGraphics
import Foundation
import ImageIO
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct ScanDocumentServiceTests {
    @Test
    func createsTypedMultiPagePDFAndCleansItsSession() async throws {
        let red = try imageFile(red: 1, green: 0, blue: 0)
        let blue = try imageFile(red: 0, green: 0, blue: 1)
        defer { [red, blue].forEach { try? FileManager.default.removeItem(at: $0) } }

        let result = try await ScanDocumentService.createPDF(from: [red, blue], mode: .original)
        #expect(result.contentType == "application/pdf")
        #expect(result.filename == "scan.pdf")
        #expect(result.pageCount == 2)
        #expect(try Data(contentsOf: result.url).starts(with: Array("%PDF-".utf8)))
        #expect(PDFDocument(url: result.url)?.pageCount == 2)
        #expect(CGPDFDocument(result.url as CFURL)?.numberOfPages == 2)
        let session = result.url.deletingLastPathComponent()
        ScanDocumentService.removeOutput(containing: result.url)
        #expect(!FileManager.default.fileExists(atPath: session.path))
    }

    @Test
    func documentModeUsesBoundedDeterministicThreshold() async throws {
        let midGrey = try imageFile(red: 0.55, green: 0.55, blue: 0.55)
        defer { try? FileManager.default.removeItem(at: midGrey) }
        let light = try await ScanDocumentService.createPDF(from: [midGrey], mode: .document, intensity: 1)
        let dark = try await ScanDocumentService.createPDF(from: [midGrey], mode: .document, intensity: 30)
        defer { ScanDocumentService.removeOutput(containing: light.url); ScanDocumentService.removeOutput(containing: dark.url) }
        #expect(try centreLuma(of: light.url) > 0.9)
        #expect(try centreLuma(of: dark.url) < 0.1)
        #expect(throws: ScanDocumentError.invalidIntensity) {
            _ = try ScanDocumentService.documentThreshold(intensity: 31)
        }
    }

    @Test
    func rejectsPageAndByteBoundsBeforeDecoding() async throws {
        await #expect(throws: ScanDocumentError.invalidPageCount(maximum: 20)) {
            try await ScanDocumentService.createPDF(from: [], mode: .original)
        }
        let oversized = FileManager.default.temporaryDirectory.appendingPathComponent("scan-limit-\(UUID().uuidString)")
        try Data(repeating: 0, count: Int(ScanDocumentLimits.maximumInputBytesPerPage + 1)).write(to: oversized)
        defer { try? FileManager.default.removeItem(at: oversized) }
        await #expect(throws: ScanDocumentError.inputTooLarge(maximumBytes: ScanDocumentLimits.maximumInputBytesPerPage)) {
            try await ScanDocumentService.createPDF(from: [oversized], mode: .original)
        }
        #expect(ScanDocumentService.outputBudget(totalInputBytes: 1, pageCount: 1) == ScanDocumentLimits.minimumOutputBudget)
    }

    @Test
    func rejectsNonFilesAndMalformedImagesWithoutLeavingOutputs() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("scan-directory-\(UUID().uuidString)", isDirectory: true)
        let malformed = FileManager.default.temporaryDirectory
            .appendingPathComponent("scan-malformed-\(UUID().uuidString).jpg")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data("not an image".utf8).write(to: malformed, options: .atomic)
        defer {
            try? FileManager.default.removeItem(at: directory)
            try? FileManager.default.removeItem(at: malformed)
        }

        await #expect(throws: ScanDocumentError.unreadableInput) {
            try await ScanDocumentService.createPDF(from: [directory], mode: .original)
        }
        await #expect(throws: ScanDocumentError.unsupportedImage) {
            try await ScanDocumentService.createPDF(from: [malformed], mode: .original)
        }
    }

    @Test
    func rejectsMoreThanTwentyPagesBeforeStaging() async throws {
        let image = try imageFile(red: 1, green: 1, blue: 1)
        defer { try? FileManager.default.removeItem(at: image) }
        await #expect(throws: ScanDocumentError.invalidPageCount(maximum: 20)) {
            try await ScanDocumentService.createPDF(
                from: Array(repeating: image, count: ScanDocumentLimits.maximumPageCount + 1),
                mode: .original
            )
        }
    }

    private func imageFile(red: CGFloat, green: CGFloat, blue: CGFloat) throws -> URL {
        guard let colourSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil, width: 80, height: 60, bitsPerComponent: 8, bytesPerRow: 0,
                space: colourSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { throw CocoaError(.coderInvalidValue) }
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 80, height: 60))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("scan-\(UUID().uuidString).png")
        guard let destination = CGImageDestinationCreateWithURL(
            url as CFURL,
            UTType.png.identifier as CFString, 1, nil
        ) else { throw CocoaError(.fileWriteUnknown) }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        return url
    }

    private func centreLuma(of url: URL) throws -> Double {
        guard let page = PDFDocument(url: url)?.page(at: 0), let reference = page.pageRef,
              let colourSpace = CGColorSpace(name: CGColorSpace.sRGB) else { throw CocoaError(.fileReadCorruptFile) }
        var pixels = Data(count: 100 * 140 * 4)
        guard let context = pixels.withUnsafeMutableBytes({ bytes in
            bytes.baseAddress.flatMap {
                CGContext(data: $0, width: 100, height: 140, bitsPerComponent: 8, bytesPerRow: 400,
                          space: colourSpace, bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue)
            }
        }) else { throw CocoaError(.coderInvalidValue) }
        let bounds = reference.getBoxRect(.mediaBox)
        context.scaleBy(x: 100 / bounds.width, y: 140 / bounds.height)
        context.drawPDFPage(reference)
        let offset = ((140 / 2) * 100 + 100 / 2) * 4
        return Double(pixels[offset]) / 255
    }
}

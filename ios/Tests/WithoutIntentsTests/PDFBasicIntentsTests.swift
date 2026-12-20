import AppIntents
import CoreGraphics
import CoreText
import Foundation
import ImageIO
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
@testable import WithoutIntents

struct PDFBasicIntentsTests {
    @Test
    func imagesIntentReturnsTypedA4PDFInSelectionOrder() async throws {
        let red = try temporaryFile(data: solidPNG(red: 1, green: 0, blue: 0), extension: "png")
        let blue = try temporaryFile(data: solidPNG(red: 0, green: 0, blue: 1), extension: "png")
        defer { [red, blue].forEach { try? FileManager.default.removeItem(at: $0) } }

        let intent = ConvertImagesToPDFIntent()
        intent.images = [
            IntentFile(fileURL: red, filename: "red.png", type: .png),
            IntentFile(fileURL: blue, filename: "blue.png", type: .png),
        ]
        let result = try await intent.perform()

        #expect(result.value?.type == .pdf)
        guard let document = PDFDocument(data: result.value?.data ?? Data()) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        #expect(document.pageCount == 2)
        #expect(abs((document.page(at: 0)?.bounds(for: .mediaBox).width ?? 0) - 595.28) < 0.1)
    }

    @Test
    func mergeIntentReturnsTypedPDFAndPreservesDocumentOrder() async throws {
        let first = try makePDF(texts: ["First intent page"])
        let second = try makePDF(texts: ["Second intent page"])
        defer { [first, second].forEach { try? FileManager.default.removeItem(at: $0) } }

        let intent = MergePDFsIntent()
        intent.files = [
            IntentFile(fileURL: first, filename: "first.pdf", type: .pdf),
            IntentFile(fileURL: second, filename: "second.pdf", type: .pdf),
        ]
        let result = try await intent.perform()

        #expect(result.value?.type == .pdf)
        guard let document = PDFDocument(data: result.value?.data ?? Data()) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        #expect(document.pageCount == 2)
        #expect(document.page(at: 0)?.string?.contains("First intent page") == true)
        #expect(document.page(at: 1)?.string?.contains("Second intent page") == true)
    }

    @Test
    func splitIntentReturnsTypedPDFCollection() async throws {
        let input = try makePDF(texts: ["First split page", "Second split page"])
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = SplitPDFIntent()
        intent.file = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.mode = .everyPage
        intent.ranges = nil
        let result = try await intent.perform()

        let outputs = result.value ?? []
        #expect(outputs.count == 2)
        #expect(outputs.allSatisfy { $0.type == .pdf })
        #expect(outputs.allSatisfy { PDFDocument(data: $0.data)?.pageCount == 1 })
    }

    @Test
    func extractPagesIntentReturnsOneTypedPDFInSourceOrder() async throws {
        let input = try makePDF(texts: ["One", "Two", "Three"])
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = ExtractPDFPagesIntent()
        intent.file = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.pages = "3, 1-2, 2"
        let result = try await intent.perform()

        #expect(result.value?.type == .pdf)
        guard let document = PDFDocument(data: result.value?.data ?? Data()) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        #expect(document.pageCount == 3)
        #expect(document.page(at: 0)?.string?.contains("One") == true)
        #expect(document.page(at: 2)?.string?.contains("Three") == true)
    }

    @Test
    func renderPagesIntentReturnsTypedPNGCollection() async throws {
        let input = try makePDF(texts: ["Rendered intent page"])
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = RenderPDFPagesIntent()
        intent.file = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.format = .png
        intent.resolution = .dpi96
        let result = try await intent.perform()

        let outputs = result.value ?? []
        #expect(outputs.count == 1)
        #expect(outputs[0].type == .png)
        #expect(CGImageSourceCreateWithData(outputs[0].data as CFData, nil) != nil)
    }

    @Test
    func textIntentReturnsTypedUTF8Text() async throws {
        let input = try makePDF(texts: ["Searchable intent text"])
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = ExtractPDFTextIntent()
        intent.file = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.language = .english
        let result = try await intent.perform()

        #expect(result.value?.type == .plainText)
        let text = String(data: result.value?.data ?? Data(), encoding: .utf8) ?? ""
        #expect(text.contains("--- Page 1 ---"))
        #expect(text.contains("Searchable intent text"))
    }

    private func temporaryFile(data: Data, extension pathExtension: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(pathExtension)
        try data.write(to: url, options: .atomic)
        return url
    }

    private func solidPNG(red: CGFloat, green: CGFloat, blue: CGFloat) throws -> Data {
        guard let colourSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 80,
                height: 60,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colourSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 80, height: 60))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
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
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        return output as Data
    }

    private func makePDF(texts: [String]) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("pdf-basic-intent-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for text in texts {
            var bounds = CGRect(x: 0, y: 0, width: 300, height: 400)
            let pageInfo = [
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
            ]
            context.beginPDFPage(pageInfo as CFDictionary)
            let font = CTFontCreateWithName("Helvetica" as CFString, 20, nil)
            let line = CTLineCreateWithAttributedString(NSAttributedString(
                string: text,
                attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
            ))
            context.textPosition = CGPoint(x: 24, y: 200)
            CTLineDraw(line, context)
            context.endPDFPage()
        }
        context.closePDF()
        return url
    }
}

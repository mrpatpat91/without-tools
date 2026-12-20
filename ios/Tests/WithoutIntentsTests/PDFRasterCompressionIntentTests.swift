import AppIntents
import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct PDFRasterCompressionIntentTests {
    @Test
    func returnsTypedLossyRasterPDF() async throws {
        #expect(CreateLossyRasterPDFIntent.authenticationPolicy == .requiresAuthentication)
        let input = try makePDF(text: "Original searchable source")
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = CreateLossyRasterPDFIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.resolution = .screen96
        intent.quality = .balanced
        let result = try await intent.perform()

        #expect(result.value?.type == .pdf)
        let output = try #require(PDFDocument(data: result.value?.data ?? Data()))
        #expect(output.pageCount == 1)
        let pageText = (output.page(at: 0)?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        #expect(pageText.isEmpty)
    }

    @Test
    func mapsProtectionAndResourceErrorsWithoutLeakingDetails() {
        #expect(PDFRasterCompressionIntentError.map(NativePDFRasterCompressionError.encryptedPDF) == .protectedPDF)
        #expect(PDFRasterCompressionIntentError.map(
            NativePDFRasterCompressionError.totalPixelLimitExceeded(maximum: 1)
        ) == .resourceLimit)
        #expect(PDFRasterCompressionIntentError.map(NativePDFRasterCompressionError.unreadableInput) == .invalidInput)
    }

    private func makePDF(text: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("pdf-raster-intent-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var bounds = CGRect(x: 0, y: 0, width: 300, height: 400)
        context.beginPDFPage([
            kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
        ] as CFDictionary)
        let font = CTFontCreateWithName("Helvetica" as CFString, 20, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: text,
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        context.textPosition = CGPoint(x: 24, y: 200)
        CTLineDraw(line, context)
        context.endPDFPage()
        context.closePDF()
        return url
    }
}

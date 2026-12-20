import AppIntents
import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct PDFAPreparationIntentTests {
    @Test
    func returnsTypedPreparedButUnvalidatedPDFACandidate() async throws {
        #expect(PreparePDFACandidateIntent.authenticationPolicy == .requiresAuthentication)
        let input = try makePDF(text: "Original searchable source")
        defer { try? FileManager.default.removeItem(at: input) }
        let sourceBytes = try Data(contentsOf: input)

        let intent = PreparePDFACandidateIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        let response = try await intent.perform()
        let output = try #require(response.value)
        defer {
            if let outputURL = output.fileURL {
                NativePDFAPreparationService.removeOutput(containing: outputURL)
            }
        }

        #expect(output.type == .pdf)
        let document = try #require(PDFDocument(data: output.data))
        #expect(document.pageCount == 1)
        let pageText = (document.page(at: 0)?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        #expect(pageText == "")
        #expect(try Data(contentsOf: input) == sourceBytes)
    }

    @Test
    func mapsTypedProcessorFailuresWithoutFrameworkDetails() {
        #expect(PDFAPreparationIntentError.map(NativePDFAPreparationError.encryptedPDF) == .protectedPDF)
        #expect(PDFAPreparationIntentError.map(NativePDFAPreparationError.emptyPDF) == .invalidInput)
        #expect(PDFAPreparationIntentError.map(
            NativePDFAPreparationError.totalPixelLimitExceeded(maximum: 1)
        ) == .resourceLimit)
        #expect(PDFAPreparationIntentError.map(NativePDFAPreparationError.processingFailed) == .processingFailed)
    }

    @Test
    func directCancellationDoesNotReturnAFile() async throws {
        let input = try makePDF(text: "Cancelled")
        defer { try? FileManager.default.removeItem(at: input) }
        let intent = PreparePDFACandidateIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)

        let task = Task { try await intent.perform() }
        task.cancel()
        do {
            let response = try await task.value
            if let outputURL = response.value?.fileURL {
                NativePDFAPreparationService.removeOutput(containing: outputURL)
            }
            Issue.record("Expected PDF/A candidate intent cancellation")
        } catch is CancellationError {
            // Expected: intent cancellation reaches the local preparation task.
        }
    }

    private func makePDF(text: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("pdfa-intent-\(UUID().uuidString).pdf")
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

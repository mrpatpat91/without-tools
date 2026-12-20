import AppIntents
import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct PDFSignatureIntentTests {
    @Test
    func returnsATypedPDFWithTheVisibleNameOnOnlyTheRequestedPage() async throws {
        #expect(AddPDFVisibleSignatureIntent.authenticationPolicy == .requiresAuthentication)
        let input = try makePDF(["First", "Second"])
        defer { try? FileManager.default.removeItem(at: input) }
        let sourceBytes = try Data(contentsOf: input)

        let intent = AddPDFVisibleSignatureIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.text = "A. Example"
        intent.pageNumber = 2
        intent.position = .bottomLeft
        intent.sizePercent = 20
        let result = try await intent.perform()
        defer {
            if let outputURL = result.value?.fileURL {
                NativePDFProcessor.removeOutput(containing: outputURL)
            }
        }

        #expect(result.value?.type == .pdf)
        let document = try #require(PDFDocument(data: result.value?.data ?? Data()))
        #expect(document.pageCount == 2)
        #expect(!(document.page(at: 0)?.string?.contains("A. Example") ?? true))
        #expect(document.page(at: 1)?.string?.contains("A. Example") == true)
        #expect(try Data(contentsOf: input) == sourceBytes)
    }

    @Test
    func mapsTypedProcessorFailuresWithoutFrameworkDetails() {
        #expect(PDFVisibleSignatureIntentError.map(NativePDFProcessingError.invalidSignature) == .invalidInput)
        #expect(PDFVisibleSignatureIntentError.map(NativePDFProcessingError.encryptedPDF) == .protectedPDF)
        #expect(PDFVisibleSignatureIntentError.map(
            NativePDFProcessingError.outputTooLarge(maximumBytes: 1)
        ) == .resourceLimit)
        #expect(PDFVisibleSignatureIntentError.map(NativePDFProcessingError.outputFailed) == .processingFailed)
    }

    @Test
    func directCancellationDoesNotReturnAFile() async throws {
        let input = try makePDF(["One"])
        defer { try? FileManager.default.removeItem(at: input) }
        let intent = AddPDFVisibleSignatureIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.text = "Cancelled"
        intent.pageNumber = 1
        intent.position = .bottomRight
        intent.sizePercent = 20

        let task = Task { try await intent.perform() }
        task.cancel()
        do {
            let response = try await task.value
            if let outputURL = response.value?.fileURL {
                NativePDFProcessor.removeOutput(containing: outputURL)
            }
            Issue.record("Expected visible-name intent cancellation")
        } catch is CancellationError {
            // Expected: intent cancellation reaches the detached PDF processor.
        }
    }

    private func makePDF(_ pageTexts: [String]) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("pdf-visible-signature-intent-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for text in pageTexts {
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

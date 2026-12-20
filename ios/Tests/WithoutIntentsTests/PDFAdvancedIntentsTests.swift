import AppIntents
import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct PDFAdvancedIntentsTests {
    @Test
    func comparisonIntentReturnsABoundedTypedTextReport() async throws {
        let left = try makePDF(["Alpha beta"])
        let right = try makePDF(["Alpha gamma"])
        defer { removeInputs([left, right]) }

        let intent = ComparePDFTextIntent()
        intent.versionA = IntentFile(fileURL: left, filename: "a.pdf", type: .pdf)
        intent.versionB = IntentFile(fileURL: right, filename: "b.pdf", type: .pdf)
        intent.reportStyle = .inline
        intent.reportLanguage = .english
        let result = try await intent.perform()

        #expect(result.value?.type == .plainText)
        let data = result.value?.data ?? Data()
        #expect(data.count <= NativePDFComparisonReportBuilder.maximumUTF8Bytes)
        let report = String(decoding: data, as: UTF8.self)
        #expect(report.contains("Added blocks: 1"))
        #expect(report.contains("[-beta-]"))
        #expect(report.contains("[+gamma+]"))
    }

    @Test
    func organizerIntentUsesTheTypedPagePlan() async throws {
        let input = try makePDF(["First", "Second", "Third"])
        defer { removeInputs([input]) }

        let intent = OrganizePDFPagesIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "pages.pdf", type: .pdf)
        intent.pagePlan = "3r90, 1"
        let result = try await intent.perform()

        #expect(result.value?.type == .pdf)
        let document = try #require(PDFDocument(data: result.value?.data ?? Data()))
        #expect(document.pageCount == 2)
        #expect(document.page(at: 0)?.string?.contains("Third") == true)
        #expect(document.page(at: 0)?.rotation == 90)
        #expect(document.page(at: 1)?.string?.contains("First") == true)
    }

    @Test
    func watermarkIntentReturnsATypedPDF() async throws {
        let input = try makePDF(["Original"])
        defer { removeInputs([input]) }

        let intent = AddPDFWatermarkIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.text = "CONFIDENTIAL"
        intent.position = .diagonal
        intent.opacityPercent = 35
        let result = try await intent.perform()

        #expect(result.value?.type == .pdf)
        let document = try #require(PDFDocument(data: result.value?.data ?? Data()))
        #expect(document.pageCount == 1)
        #expect(document.page(at: 0)?.string?.contains("Original") == true)
        #expect(document.page(at: 0)?.string?.contains("CONFIDENTIAL") == true)
    }

    @Test
    func pageNumberIntentAppliesTypedPlacementStyleAndLanguage() async throws {
        let input = try makePDF(["First", "Second"])
        defer { removeInputs([input]) }

        let intent = AddPDFPageNumbersIntent()
        intent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        intent.position = .bottomRight
        intent.startingNumber = 5
        intent.style = .pageOfTotal
        intent.labelLanguage = .english
        let result = try await intent.perform()

        #expect(result.value?.type == .pdf)
        let document = try #require(PDFDocument(data: result.value?.data ?? Data()))
        #expect(document.page(at: 0)?.string?.contains("Page 5 of 6") == true)
        #expect(document.page(at: 1)?.string?.contains("Page 6 of 6") == true)
    }

    @Test
    func metadataIntentPreservesUnspecifiedFieldsAndCanClearDocumentInformation() async throws {
        let input = try makePDF(
            ["Metadata"],
            attributes: [
                PDFDocumentAttribute.titleAttribute: "Old title",
                PDFDocumentAttribute.authorAttribute: "Existing author",
                PDFDocumentAttribute.keywordsAttribute: ["local"],
            ]
        )
        defer { removeInputs([input]) }

        let editIntent = EditPDFDocumentInformationIntent()
        editIntent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        editIntent.removeDocumentInformation = false
        editIntent.documentTitle = "New title"
        editIntent.author = nil
        editIntent.subject = nil
        editIntent.keywords = nil
        let editedResult = try await editIntent.perform()
        let edited = try #require(PDFDocument(data: editedResult.value?.data ?? Data()))
        #expect(edited.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String == "New title")
        #expect(edited.documentAttributes?[PDFDocumentAttribute.authorAttribute] as? String == "Existing author")

        let removeIntent = EditPDFDocumentInformationIntent()
        removeIntent.pdf = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)
        removeIntent.removeDocumentInformation = true
        removeIntent.documentTitle = nil
        removeIntent.author = nil
        removeIntent.subject = nil
        removeIntent.keywords = nil
        let removedResult = try await removeIntent.perform()
        let removed = try #require(PDFDocument(data: removedResult.value?.data ?? Data()))
        #expect(removed.documentAttributes?[PDFDocumentAttribute.titleAttribute] == nil)
        #expect(removed.documentAttributes?[PDFDocumentAttribute.authorAttribute] == nil)
    }

    private func makePDF(
        _ pageTexts: [String],
        attributes: [AnyHashable: Any] = [:]
    ) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("pdf")
        var mediaBox = CGRect(x: 0, y: 0, width: 612, height: 792)
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: &mediaBox, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for text in pageTexts {
            context.beginPDFPage(nil)
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(mediaBox)
            let font = CTFontCreateWithName("Helvetica" as CFString, 24, nil)
            let attributed = NSAttributedString(
                string: text,
                attributes: [
                    NSAttributedString.Key(kCTFontAttributeName as String): font,
                    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0, alpha: 1),
                ]
            )
            let line = CTLineCreateWithAttributedString(attributed)
            context.textPosition = CGPoint(x: 72, y: 700)
            CTLineDraw(line, context)
            context.endPDFPage()
        }
        context.closePDF()

        if !attributes.isEmpty {
            guard let document = PDFDocument(url: url) else { throw CocoaError(.fileReadCorruptFile) }
            document.documentAttributes = attributes
            guard document.write(to: url) else { throw CocoaError(.fileWriteUnknown) }
        }
        return url
    }

    private func removeInputs(_ urls: [URL]) {
        urls.forEach { try? FileManager.default.removeItem(at: $0) }
    }
}

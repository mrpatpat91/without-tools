import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativeFileDiffServiceTests {
    @Test
    func comparesUTF8TextAndWritesABoundedTypedReport() async throws {
        let left = try makeTextFile("Alpha beta\nSame ending", extension: "txt")
        let right = try makeTextFile("Alpha gamma\nSame ending", extension: "md")
        defer { removeInputs([left, right]) }

        let result = try await NativeFileDiffService.compare([left, right], style: .inline, language: .en)
        defer { result.remove() }
        #expect(result.leftFormat == .utf8Text)
        #expect(result.rightFormat == .utf8Text)
        #expect(!result.comparison.isIdentical)
        #expect(result.comparison.addedBlockCount == 1)
        #expect(result.comparison.removedBlockCount == 1)
        let report = String(decoding: try Data(contentsOf: result.reportURL), as: UTF8.self)
        #expect(report.contains("File text comparison"))
        #expect(report.contains("[-beta-]"))
        #expect(report.contains("[+gamma+]"))
        #expect(result.reportByteCount <= NativeFileDiffReportBuilder.maximumUTF8Bytes)
    }

    @Test
    func comparesTextAndSearchablePDFWithoutClaimingLayoutComparison() async throws {
        let text = try makeTextFile("Alpha beta", extension: "txt")
        let pdf = try makeTextPDF("Alpha gamma")
        defer { removeInputs([text, pdf]) }

        let result = try await NativeFileDiffService.compare([text, pdf], style: .split, language: .de)
        defer { result.remove() }
        #expect(result.leftFormat == .utf8Text)
        #expect(result.rightFormat == .pdfText)
        #expect(result.comparison.inlineChanges.contains { $0.kind == .removed && $0.text.contains("beta") })
        #expect(result.comparison.inlineChanges.contains { $0.kind == .added && $0.text.contains("gamma") })
        let report = String(decoding: try Data(contentsOf: result.reportURL), as: UTF8.self)
        #expect(report.contains("Datei-Textvergleich"))
        #expect(report.contains("VERSION A"))
    }

    @Test
    func identifiesPDFContentAndRejectsFilesThatOnlyClaimToBePDFs() async throws {
        let disguisedPDF = try makeTextPDF("Searchable content", extension: "txt")
        let text = try makeTextFile("Searchable content", extension: "txt")
        let fakePDF = try makeTextFile("This is plain text.", extension: "pdf")
        defer { removeInputs([disguisedPDF, text, fakePDF]) }

        let result = try await NativeFileDiffService.compare([disguisedPDF, text])
        defer { result.remove() }
        #expect(result.leftFormat == .pdfText)
        #expect(result.comparison.isIdentical)

        await #expect(throws: NativeFileDiffError.invalidPDF) {
            _ = try await NativeFileDiffService.compare([fakePDF, text])
        }
    }

    @Test
    func rejectsImageOnlyPDFInsteadOfReportingEmptyTextAsIdentical() async throws {
        let blankPDF = try makeTextPDF("")
        let emptyText = try makeTextFile("", extension: "txt")
        defer { removeInputs([blankPDF, emptyText]) }

        await #expect(throws: NativeFileDiffError.noSearchableText) {
            _ = try await NativeFileDiffService.compare([blankPDF, emptyText])
        }
    }

    @Test
    func rejectsDOCXBinaryAndNonUTF8TextInsteadOfPretendingToParseThem() async throws {
        let docx = try makeTextFile("not a DOCX", extension: "docx")
        let binary = try makeTextFile("\u{0}abc", extension: "txt")
        let valid = try makeTextFile("valid", extension: "txt")
        defer { removeInputs([docx, binary, valid]) }

        await #expect(throws: NativeFileDiffError.unsupportedFormat) {
            _ = try await NativeFileDiffService.compare([docx, valid])
        }
        await #expect(throws: NativeFileDiffError.unsupportedTextEncoding) {
            _ = try await NativeFileDiffService.compare([binary, valid])
        }
    }

    @Test
    func enforcesNativePlainTextAndReportLimits() async throws {
        let oversized = try makeTextFile("12345", extension: "txt")
        let right = try makeTextFile("b", extension: "txt")
        defer { removeInputs([oversized, right]) }
        let smallTextLimits = NativeFileDiffLimits(
            maximumBytesPerSource: 64,
            maximumCombinedBytes: 128,
            maximumPlainTextBytes: 4,
            maximumExtractedCharacters: 64
        )
        await #expect(throws: NativeFileDiffError.textInputTooLarge(maximumBytes: 4)) {
            _ = try await NativeFileDiffService.compare([oversized, right], limits: smallTextLimits)
        }

        let comparison = try NativePDFProcessor.compareExtractedText("old", "new")
        let report = try await NativeFileDiffReportBuilder.make(
            from: comparison,
            style: .inline,
            language: .en,
            maximumBytes: 80
        )
        #expect(report.byteCount <= 80)
        #expect(report.wasTruncated)
        #expect(report.text.contains("Report truncated"))
        #expect(String(data: Data(report.text.utf8), encoding: .utf8) != nil)

        let first = try makeTextFile("12345", extension: "txt")
        let second = try makeTextFile("abcde", extension: "txt")
        defer { removeInputs([first, second]) }
        let combinedLimits = NativeFileDiffLimits(
            maximumBytesPerSource: 5,
            maximumCombinedBytes: 9,
            maximumPlainTextBytes: 5,
            maximumExtractedCharacters: 64
        )
        await #expect(throws: NativeFileDiffError.totalInputTooLarge(maximumBytes: 9)) {
            _ = try await NativeFileDiffService.compare([first, second], limits: combinedLimits)
        }
    }

    private func makeTextFile(_ contents: String, extension fileExtension: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-file-diff-\(UUID().uuidString)")
            .appendingPathExtension(fileExtension)
        try Data(contents.utf8).write(to: url, options: .atomic)
        return url
    }

    private func makeTextPDF(_ text: String, extension fileExtension: String = "pdf") throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-file-diff-\(UUID().uuidString)")
            .appendingPathExtension(fileExtension)
        var bounds = CGRect(x: 0, y: 0, width: 612, height: 792)
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: &bounds, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        context.beginPDFPage(nil)
        let font = CTFontCreateWithName("Helvetica" as CFString, 24, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: text,
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        context.textPosition = CGPoint(x: 72, y: 700)
        CTLineDraw(line, context)
        context.endPDFPage()
        context.closePDF()
        guard PDFDocument(url: url) != nil else { throw CocoaError(.fileReadCorruptFile) }
        return url
    }

    private func removeInputs(_ urls: [URL]) {
        urls.forEach { try? FileManager.default.removeItem(at: $0) }
    }
}

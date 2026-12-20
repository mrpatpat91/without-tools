import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativeOfficeExportServiceTests {
    @Test
    func createsDeterministicTextOnlyDOCXWithPageBreaksAndSafeXML() async throws {
        let input = try makePDF(pages: [
            [TextRun("First & <page>", x: 24, y: 320)],
            [TextRun("Second page", x: 24, y: 320)],
        ])
        defer { try? FileManager.default.removeItem(at: input) }

        let result = try await NativeOfficeExportService.convert(input, to: .docx, languageCode: "de")
        defer { NativeOfficeExportService.removeOutput(containing: result.url) }
        #expect(result.format == .docx)
        #expect(result.pageCount == 2)
        #expect(result.filename.hasSuffix(".docx"))
        #expect(result.previewText.contains("First"))

        let archive = try StoredZIP(data: Data(contentsOf: result.url))
        #expect(Set(archive.entries.keys) == [
            "[Content_Types].xml", "_rels/.rels", "docProps/app.xml", "docProps/core.xml",
            "word/_rels/document.xml.rels", "word/document.xml", "word/styles.xml",
        ])
        let document = try #require(archive.text("word/document.xml"))
        #expect(document.contains("First &amp; &lt;page&gt;"))
        #expect(document.contains("Second page"))
        #expect(document.components(separatedBy: "<w:br w:type=\"page\"/>").count - 1 == 1)
        #expect(archive.text("word/styles.xml")?.contains("de-DE") == true)
        #expect(FileManager.default.fileExists(atPath: result.url.path))
    }

    @Test
    func createsOneXLSXWorksheetPerPageUsingBoundedTextGeometry() async throws {
        let input = try makePDF(pages: [
            [
                TextRun("Item", x: 24, y: 330), TextRun("Price", x: 200, y: 330),
                TextRun("Pencil", x: 24, y: 300), TextRun("20.00", x: 200, y: 300),
            ],
            [TextRun("Only second sheet", x: 24, y: 330)],
        ])
        defer { try? FileManager.default.removeItem(at: input) }

        let result = try await NativeOfficeExportService.convert(input, to: .xlsx, languageCode: "en")
        defer { NativeOfficeExportService.removeOutput(containing: result.url) }
        #expect(result.pageCount == 2)
        #expect(result.rowCount != nil && result.rowCount! >= 3)
        #expect(result.cellCount != nil && result.cellCount! >= 5)
        let archive = try StoredZIP(data: Data(contentsOf: result.url))
        #expect(archive.entries["xl/worksheets/sheet1.xml"] != nil)
        #expect(archive.entries["xl/worksheets/sheet2.xml"] != nil)
        let workbook = try #require(archive.text("xl/workbook.xml"))
        #expect(workbook.contains("Page 1"))
        #expect(workbook.contains("Page 2"))
        let firstSheet = try #require(archive.text("xl/worksheets/sheet1.xml"))
        #expect(firstSheet.contains("Item"))
        #expect(firstSheet.contains("Price"))
        #expect(firstSheet.contains("Pencil"))
        #expect(firstSheet.contains("20.00"))
        #expect(!firstSheet.contains("<f>"))
    }

    @Test
    func matchesTheWebRowGapHeuristic() {
        let rows = NativeOfficeExportService.rows(from: [
            NativeOfficeTextToken(text: "20,00", x: 180, y: 680, width: 24, height: 10),
            NativeOfficeTextToken(text: "Price", x: 180, y: 700, width: 24, height: 10),
            NativeOfficeTextToken(text: "Item", x: 20, y: 700, width: 36, height: 10),
            NativeOfficeTextToken(text: "Pencil", x: 20, y: 680, width: 24, height: 10),
            NativeOfficeTextToken(text: "Long", x: 20, y: 660, width: 28, height: 10),
            NativeOfficeTextToken(text: "description", x: 52, y: 660, width: 62, height: 10),
            NativeOfficeTextToken(text: "3", x: 180, y: 660, width: 6, height: 10),
        ])
        #expect(rows == [
            ["Item", "Price"],
            ["Pencil", "20,00"],
            ["Long description", "3"],
        ])

        #expect(
            NativeOfficeExportService.rows(from: [], fallbackText: "First line\nSecond line")
                == [["First line"], ["Second line"]]
        )
    }

    @Test
    func rejectsMalformedOversizedEmptyTextAndBoundedExpandedOutput() async throws {
        let malformed = temporaryURL(extension: "pdf")
        try Data("not a pdf".utf8).write(to: malformed)
        defer { try? FileManager.default.removeItem(at: malformed) }
        await #expect(throws: NativeOfficeExportError.invalidPDF) {
            _ = try await NativeOfficeExportService.convert(malformed, to: .docx)
        }

        let input = try makePDF(pages: [[TextRun("Bounded", x: 24, y: 320)]])
        defer { try? FileManager.default.removeItem(at: input) }
        let tinyInput = NativeOfficeExportLimits(maximumInputBytes: 8)
        await #expect(throws: NativeOfficeExportError.inputTooLarge(maximumBytes: 8)) {
            _ = try await NativeOfficeExportService.convert(input, to: .docx, limits: tinyInput)
        }

        let blank = try makePDF(pages: [[]])
        defer { try? FileManager.default.removeItem(at: blank) }
        await #expect(throws: NativeOfficeExportError.noSearchableText) {
            _ = try await NativeOfficeExportService.convert(blank, to: .xlsx)
        }

        let tinyXML = NativeOfficeExportLimits(maximumExpandedXMLBytes: 100)
        await #expect(throws: NativeOfficeExportError.expandedOutputTooLarge(maximumBytes: 100)) {
            _ = try await NativeOfficeExportService.convert(input, to: .docx, limits: tinyXML)
        }
    }

    @Test
    func enforcesCellColumnAndOutputBoundsAndCleansTemporaryResults() async throws {
        let columnLimited = NativeOfficeExportLimits(maximumColumns: 1)
        let table = try makePDF(pages: [[
            TextRun("Left", x: 24, y: 320), TextRun("Right", x: 200, y: 320),
        ]])
        defer { try? FileManager.default.removeItem(at: table) }
        await #expect(throws: NativeOfficeExportError.columnLimitExceeded(maximum: 1)) {
            _ = try await NativeOfficeExportService.convert(table, to: .xlsx, limits: columnLimited)
        }

        let tinyOutput = NativeOfficeExportLimits(maximumOutputBytes: 256)
        await #expect(throws: NativeOfficeExportError.outputTooLarge(maximumBytes: 256)) {
            _ = try await NativeOfficeExportService.convert(table, to: .docx, limits: tinyOutput)
        }

        let result = try await NativeOfficeExportService.convert(table, to: .docx)
        let directory = result.url.deletingLastPathComponent()
        #expect(FileManager.default.fileExists(atPath: result.url.path))
        NativeOfficeExportService.removeOutput(containing: result.url)
        #expect(!FileManager.default.fileExists(atPath: result.url.path))
        #expect(!FileManager.default.fileExists(atPath: directory.path))
    }

    private struct TextRun {
        let text: String
        let x: CGFloat
        let y: CGFloat

        init(_ text: String, x: CGFloat, y: CGFloat) {
            self.text = text
            self.x = x
            self.y = y
        }
    }

    private func makePDF(pages: [[TextRun]]) throws -> URL {
        let url = temporaryURL(extension: "pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for runs in pages {
            var bounds = CGRect(x: 0, y: 0, width: 400, height: 400)
            let pageInfo = [
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
            ]
            context.beginPDFPage(pageInfo as CFDictionary)
            let font = CTFontCreateWithName("Helvetica" as CFString, 14, nil)
            for run in runs {
                let line = CTLineCreateWithAttributedString(NSAttributedString(
                    string: run.text,
                    attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
                ))
                context.textPosition = CGPoint(x: run.x, y: run.y)
                CTLineDraw(line, context)
            }
            context.endPDFPage()
        }
        context.closePDF()
        return url
    }

    private func temporaryURL(extension pathExtension: String) -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("office-export-test-\(UUID().uuidString)")
            .appendingPathExtension(pathExtension)
    }
}

private struct StoredZIP {
    let entries: [String: Data]

    init(data: Data) throws {
        var offset = 0
        var output: [String: Data] = [:]
        while offset + 4 <= data.count, data.u32(at: offset) == 0x04034b50 {
            guard offset + 30 <= data.count else { throw CocoaError(.fileReadCorruptFile) }
            let method = data.u16(at: offset + 8)
            let expectedCRC = data.u32(at: offset + 14)
            let size = Int(data.u32(at: offset + 18))
            let nameLength = Int(data.u16(at: offset + 26))
            let extraLength = Int(data.u16(at: offset + 28))
            let nameStart = offset + 30
            let contentStart = nameStart + nameLength + extraLength
            guard method == 0, contentStart <= data.count, size <= data.count - contentStart,
                  let name = String(data: data[nameStart..<(nameStart + nameLength)], encoding: .utf8) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let content = Data(data[contentStart..<(contentStart + size)])
            guard Self.crc32(content) == expectedCRC else { throw CocoaError(.fileReadCorruptFile) }
            output[name] = content
            offset = contentStart + size
        }
        guard !output.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
        entries = output
    }

    func text(_ name: String) -> String? {
        entries[name].flatMap { String(data: $0, encoding: .utf8) }
    }

    private static func crc32(_ data: Data) -> UInt32 {
        var crc = UInt32.max
        for byte in data {
            crc ^= UInt32(byte)
            for _ in 0..<8 { crc = (crc >> 1) ^ (crc & 1 == 1 ? 0xedb88320 : 0) }
        }
        return crc ^ UInt32.max
    }
}

private extension Data {
    func u16(at offset: Int) -> UInt16 {
        UInt16(self[offset]) | UInt16(self[offset + 1]) << 8
    }

    func u32(at offset: Int) -> UInt32 {
        UInt32(self[offset]) | UInt32(self[offset + 1]) << 8
            | UInt32(self[offset + 2]) << 16 | UInt32(self[offset + 3]) << 24
    }
}

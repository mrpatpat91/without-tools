import AppIntents
import CoreGraphics
import CoreText
import Foundation
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

@Suite(.serialized)
struct PDFOfficeExportIntentsTests {
    @Test
    func docxIntentRequiresAuthenticationAndReturnsTypedPackage() async throws {
        #expect(ConvertPDFToDOCXIntent.authenticationPolicy == .requiresAuthentication)
        let input = try makePDF(texts: ["Intent first", "Intent second"])
        defer { try? FileManager.default.removeItem(at: input) }
        let intent = ConvertPDFToDOCXIntent()
        intent.file = IntentFile(fileURL: input, filename: "source.pdf", type: .pdf)

        let result = try await intent.perform()
        let output = try #require(result.value)
        #expect(output.filename == "source.docx")
        #expect(output.type?.preferredFilenameExtension == "docx")
        let archive = try OfficeIntentStoredZIP(data: output.data)
        #expect(archive.text("word/document.xml")?.contains("Intent first") == true)
        #expect(archive.text("word/document.xml")?.contains("Intent second") == true)
    }

    @Test
    func xlsxIntentRequiresAuthenticationAndReturnsTypedWorksheets() async throws {
        #expect(ConvertPDFToXLSXIntent.authenticationPolicy == .requiresAuthentication)
        let input = try makePDF(texts: ["First table", "Second table"])
        defer { try? FileManager.default.removeItem(at: input) }
        let intent = ConvertPDFToXLSXIntent()
        intent.file = IntentFile(fileURL: input, filename: "report.pdf", type: .pdf)

        let result = try await intent.perform()
        let output = try #require(result.value)
        #expect(output.filename == "report-tables.xlsx")
        #expect(output.type?.preferredFilenameExtension == "xlsx")
        let archive = try OfficeIntentStoredZIP(data: output.data)
        let pageLabel = Locale.current.language.languageCode?.identifier.lowercased().hasPrefix("de") == true
            ? "Seite"
            : "Page"
        #expect(archive.text("xl/workbook.xml")?.contains("\(pageLabel) 1") == true)
        #expect(archive.text("xl/workbook.xml")?.contains("\(pageLabel) 2") == true)
        #expect(archive.text("xl/worksheets/sheet1.xml")?.contains("First") == true)
    }

    @Test
    func processingErrorsMapToStableIntentErrors() {
        // Core service tests exercise malformed and image-only bytes through the real bounded
        // file path. Repeat the complete failing IntentFile path under Xcode's iOS runtime;
        // the Command Line Tools AppIntents shim can stall when a withFile closure throws.
        #expect(PDFOfficeIntentError.map(NativeOfficeExportError.invalidPDF) == .invalidInput)
        #expect(PDFOfficeIntentError.map(NativeOfficeExportError.noSearchableText) == .noSearchableText)
        #expect(PDFOfficeIntentError.map(NativeOfficeExportError.encryptedPDF) == .protectedPDF)
        #expect(
            PDFOfficeIntentError.map(NativeOfficeExportError.cellLimitExceeded(maximum: 1))
                == .resourceLimit
        )
    }

    private func makePDF(texts: [String]) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("office-intent-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for text in texts {
            var bounds = CGRect(x: 0, y: 0, width: 400, height: 400)
            let pageInfo = [
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
            ]
            context.beginPDFPage(pageInfo as CFDictionary)
            if !text.isEmpty {
                let font = CTFontCreateWithName("Helvetica" as CFString, 14, nil)
                let line = CTLineCreateWithAttributedString(NSAttributedString(
                    string: text,
                    attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
                ))
                context.textPosition = CGPoint(x: 24, y: 300)
                CTLineDraw(line, context)
            }
            context.endPDFPage()
        }
        context.closePDF()
        return url
    }
}

private struct OfficeIntentStoredZIP {
    let entries: [String: Data]

    init(data: Data) throws {
        var offset = 0
        var output: [String: Data] = [:]
        while offset + 4 <= data.count, data.officeU32(at: offset) == 0x04034b50 {
            guard offset + 30 <= data.count else { throw CocoaError(.fileReadCorruptFile) }
            let size = Int(data.officeU32(at: offset + 18))
            let nameLength = Int(data.officeU16(at: offset + 26))
            let extraLength = Int(data.officeU16(at: offset + 28))
            let nameStart = offset + 30
            let contentStart = nameStart + nameLength + extraLength
            guard contentStart <= data.count, size <= data.count - contentStart,
                  let name = String(data: data[nameStart..<(nameStart + nameLength)], encoding: .utf8) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            output[name] = Data(data[contentStart..<(contentStart + size)])
            offset = contentStart + size
        }
        guard !output.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
        entries = output
    }

    func text(_ name: String) -> String? {
        entries[name].flatMap { String(data: $0, encoding: .utf8) }
    }
}

private extension Data {
    func officeU16(at offset: Int) -> UInt16 {
        UInt16(self[offset]) | UInt16(self[offset + 1]) << 8
    }

    func officeU32(at offset: Int) -> UInt32 {
        UInt32(self[offset]) | UInt32(self[offset + 1]) << 8
            | UInt32(self[offset + 2]) << 16 | UInt32(self[offset + 3]) << 24
    }
}

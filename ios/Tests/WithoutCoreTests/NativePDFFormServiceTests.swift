import Foundation
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativePDFFormServiceTests {
    @Test
    func savesOnlyFreshStaticPixelsAndDropsAllInteractivePDFObjects() async throws {
        let input = try fixture(text: "Ada", checked: false)
        defer { try? FileManager.default.removeItem(at: input) }

        let inspection = try await NativePDFFormService.inspect(input)
        #expect(inspection.pageCount == 1)
        #expect(inspection.fields.map(\.id) == ["full_name", "terms"])
        #expect(inspection.fields.map(\.kind) == [.text, .checkbox])
        #expect(inspection.fields[0].value == .text("Ada"))
        #expect(inspection.fields[1].value == .checkbox(false))

        let result = try await NativePDFFormService.save(input, updates: [
            NativePDFFormUpdate(fieldID: "full_name", value: .text("Ada Lovelace")),
            NativePDFFormUpdate(fieldID: "terms", value: .checkbox(true)),
        ])
        defer { NativePDFFormService.removeOutput(containing: result.url) }

        #expect(result.contentType == "application/pdf")
        #expect(result.pageCount == 1)
        #expect(result.byteCount > 5)
        #expect(FileManager.default.fileExists(atPath: result.url.path))
        let output = try #require(PDFDocument(url: result.url))
        let outputPage = try #require(output.page(at: 0))
        let outputText = outputPage.string ?? ""
        #expect(outputPage.annotations.isEmpty)
        #expect(outputText.isEmpty)
        try NativePDFFormService.verifyStaticOutput(result.url, pageCount: 1)
        let bytes = try Data(contentsOf: result.url)
        for marker in ["/AcroForm", "/XFA", "/JavaScript", "/JS", "/Sig", "/Annots", "/URI", "/Launch"] {
            #expect(bytes.range(of: Data(marker.utf8)) == nil)
        }

        // The input is only ever read through a staged copy.
        let original = try #require(PDFDocument(url: input))
        #expect(original.page(at: 0)?.annotations.first(where: { $0.fieldName == "full_name" })?.widgetStringValue == "Ada")
        #expect(original.page(at: 0)?.annotations.first(where: { $0.fieldName == "terms" })?.buttonWidgetState.rawValue == 0)
    }

    @Test
    func rejectsNonPDFDirectoriesAndUnsupportedOrAmbiguousWidgets() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-form-directory-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }

        await #expect(throws: NativePDFFormError.unreadableInput) {
            try await NativePDFFormService.inspect(directory)
        }

        let plain = directory.appendingPathComponent("not-a-pdf.pdf")
        try Data("not pdf".utf8).write(to: plain, options: .atomic)
        await #expect(throws: NativePDFFormError.unreadableInput) {
            try await NativePDFFormService.inspect(plain)
        }

        let choice = try fixture(text: "", checked: false, addChoice: true)
        let duplicate = try fixture(text: "", checked: false, duplicateTextName: true)
        let longName = try fixture(
            text: "",
            checked: false,
            textFieldName: String(repeating: "a", count: NativePDFFormLimits.maximumFieldNameUTF8Bytes + 1)
        )
        defer { [choice, duplicate, longName].forEach { try? FileManager.default.removeItem(at: $0) } }
        await #expect(throws: NativePDFFormError.unsupportedField) {
            try await NativePDFFormService.inspect(choice)
        }
        await #expect(throws: NativePDFFormError.duplicateOrMissingFieldName) {
            try await NativePDFFormService.inspect(duplicate)
        }
        await #expect(throws: NativePDFFormError.fieldNameTooLong(maximumBytes: NativePDFFormLimits.maximumFieldNameUTF8Bytes)) {
            try await NativePDFFormService.inspect(longName)
        }
    }

    @Test
    func validatesUpdatesAndRemovesTheWholeResultSession() async throws {
        let input = try fixture(text: "", checked: false)
        defer { try? FileManager.default.removeItem(at: input) }

        await #expect(throws: NativePDFFormError.invalidUpdate) {
            try await NativePDFFormService.save(input, updates: [
                NativePDFFormUpdate(fieldID: "unknown", value: .text("nope")),
            ])
        }
        await #expect(throws: NativePDFFormError.valueTooLong(maximumBytes: NativePDFFormLimits.maximumTextValueUTF8Bytes)) {
            try await NativePDFFormService.save(input, updates: [
                NativePDFFormUpdate(
                    fieldID: "full_name",
                    value: .text(String(repeating: "x", count: NativePDFFormLimits.maximumTextValueUTF8Bytes + 1))
                ),
            ])
        }

        let result = try await NativePDFFormService.save(input, updates: [])
        let session = result.url.deletingLastPathComponent()
        #expect(FileManager.default.fileExists(atPath: result.url.path))
        NativePDFFormService.removeOutput(containing: result.url)
        #expect(!FileManager.default.fileExists(atPath: session.path))
    }

    @Test
    func rejectsControlTextInsteadOfMakingAnAmbiguousStaticField() async throws {
        let input = try fixture(text: "", checked: false)
        defer { try? FileManager.default.removeItem(at: input) }
        await #expect(throws: NativePDFFormError.invalidTextValue) {
            try await NativePDFFormService.save(input, updates: [
                NativePDFFormUpdate(fieldID: "full_name", value: .text("first\nsecond")),
            ])
        }
    }

    /// This is a serialized PDFKit AcroForm fixture, not a mock of the service's field
    /// model. It exercises PDFKit's actual widget read/write path used in production.
    private func fixture(
        text: String,
        checked: Bool,
        addChoice: Bool = false,
        duplicateTextName: Bool = false,
        textFieldName: String = "full_name"
    ) throws -> URL {
        let page = PDFPage()
        let name = widget(
            bounds: CGRect(x: 30, y: 260, width: 220, height: 32),
            fieldName: textFieldName,
            type: .text
        )
        name.widgetStringValue = text
        page.addAnnotation(name)

        let terms = widget(
            bounds: CGRect(x: 30, y: 210, width: 22, height: 22),
            fieldName: "terms",
            type: .button
        )
        terms.widgetControlType = PDFWidgetControlType(rawValue: 2)!
        terms.buttonWidgetState = PDFWidgetCellState(rawValue: checked ? 1 : 0)!
        page.addAnnotation(terms)

        if addChoice {
            let choice = widget(
                bounds: CGRect(x: 30, y: 160, width: 160, height: 30),
                fieldName: "country",
                type: .choice
            )
            choice.choices = ["DE", "US"]
            choice.widgetStringValue = "DE"
            page.addAnnotation(choice)
        }
        if duplicateTextName {
            let second = widget(
                bounds: CGRect(x: 30, y: 110, width: 220, height: 32),
                fieldName: textFieldName,
                type: .text
            )
            page.addAnnotation(second)
        }

        let document = PDFDocument()
        document.insert(page, at: 0)
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-form-fixture-\(UUID().uuidString).pdf")
        guard document.write(to: url) else { throw CocoaError(.fileWriteUnknown) }
        return url
    }

    private func widget(
        bounds: CGRect,
        fieldName: String,
        type: PDFAnnotationWidgetSubtype
    ) -> PDFAnnotation {
        let annotation = PDFAnnotation(bounds: bounds, forType: .widget, withProperties: nil)
        annotation.widgetFieldType = type
        annotation.fieldName = fieldName
        return annotation
    }
}

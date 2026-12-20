import CoreGraphics
import Foundation
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativeCVServiceTests {
    @Test
    func validatesAndNormalizesTypedFieldsWithoutSilentlyTruncating() throws {
        let data = try NativeCVService.validate(NativeCVData(
            name: "  Erika Mustermann  ",
            professionalTitle: "Projektleitung\tDigital",
            profile: "Erste Zeile\r\nZweite Zeile",
            work: [NativeCVTimelineEntry(
                title: " Position ", place: " Organisation ", from: "2024", to: "heute",
                description: "Aufgabe\rErgebnis"
            )],
            skills: [" Recherche ", "", "Excel"],
            languages: ["Deutsch — Muttersprache"]
        ))

        #expect(data.name == "Erika Mustermann")
        #expect(data.professionalTitle == "Projektleitung Digital")
        #expect(data.profile == "Erste Zeile\nZweite Zeile")
        #expect(data.work[0].description == "Aufgabe\nErgebnis")
        #expect(data.skills == ["Recherche", "Excel"])
        #expect(data.languages == ["Deutsch — Muttersprache"])

        let withoutBlankStations = try NativeCVService.validate(NativeCVData(
            name: "Erika", work: [NativeCVTimelineEntry(title: " ", place: "", from: "", to: "", description: "")]
        ))
        #expect(withoutBlankStations.work.isEmpty)
    }

    @Test
    func rejectsMissingOversizedAndUnsupportedInputPrecisely() {
        #expect(throws: NativeCVError.missingName) {
            try NativeCVService.validate(NativeCVData(name: " \n "))
        }
        #expect(throws: NativeCVError.fieldTooLong(
            field: .name,
            maximumCharacters: NativeCVLimits.maximumNameCharacters
        )) {
            try NativeCVService.validate(NativeCVData(
                name: String(repeating: "x", count: NativeCVLimits.maximumNameCharacters + 1)
            ))
        }
        #expect(throws: NativeCVError.tooManyEntries(
            section: "work",
            maximum: NativeCVLimits.maximumEntriesPerSection
        )) {
            try NativeCVService.validate(NativeCVData(
                name: "Name",
                work: Array(repeating: cvEntry(0), count: NativeCVLimits.maximumEntriesPerSection + 1)
            ))
        }
        #expect(throws: NativeCVError.unsupportedCharacter(character: "😀", codePoint: "U+1F600")) {
            try NativeCVService.validate(NativeCVData(name: "Erika 😀"))
        }
    }

    @Test(arguments: NativeCVTemplate.allCases)
    func createsEveryCatalogTemplateAsAReopenableShareableA4PDF(template: NativeCVTemplate) async throws {
        let artifact = try await NativeCVProcessor.generate(cvUnicodeData(), template: template, locale: .de)
        defer { NativeCVProcessor.removeOutput(containing: artifact.url) }

        #expect(artifact.template == template)
        #expect(artifact.filename == "lebenslauf-lukasz-zolc.pdf")
        #expect(artifact.byteCount > 0)
        #expect(artifact.byteCount <= NativeCVLimits.maximumOutputBytes)
        #expect(artifact.pageCount >= 1)
        #expect(try Data(contentsOf: artifact.url).starts(with: Array("%PDF".utf8)))

        let quartz = CGPDFDocument(artifact.url as CFURL)
        #expect(quartz?.numberOfPages == artifact.pageCount)
        if let box = quartz?.page(at: 1)?.getBoxRect(.mediaBox) {
            #expect(abs(box.width - 595.28) < 0.1)
            #expect(abs(box.height - 841.89) < 0.1)
        } else {
            Issue.record("The generated PDF has no first page")
        }

        let document = PDFDocument(url: artifact.url)
        #expect(document?.pageCount == artifact.pageCount)
        #expect(document?.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String == "Lebenslauf — Łukasz Żółć")
        let text = document?.string ?? ""
        for expected in [
            "Łukasz Żółć", "Développeur · Αθήνα", "Київ", "Crème brûlée",
            "Ingénieur R&D", "Société Łódź", "Ελληνικά", "Українська",
        ] {
            #expect(text.contains(expected), "Missing extracted Unicode text: \(expected)")
        }
        #expect(text.contains("Seite 1 /"))

        let parent = artifact.url.deletingLastPathComponent()
        NativeCVProcessor.removeOutput(containing: artifact.url)
        #expect(!FileManager.default.fileExists(atPath: artifact.url.path))
        #expect(!FileManager.default.fileExists(atPath: parent.path))
    }

    @Test
    func paginatesManyEntriesWithinTheBoundedDocument() async throws {
        let data = NativeCVData(
            name: "Erika Mustermann",
            profile: "Kurzprofil für den mehrseitigen Lebenslauf.",
            work: (0..<28).map { cvEntry($0) },
            education: (0..<20).map { cvEntry($0) },
            skills: (1...80).map { "Kenntnis \($0)" },
            languages: (1...40).map { "Sprache \($0)" }
        )
        let artifact = try await NativeCVProcessor.generate(data, template: .compact, locale: .en)
        defer { NativeCVProcessor.removeOutput(containing: artifact.url) }
        #expect(artifact.pageCount > 1)
        #expect(artifact.pageCount <= NativeCVLimits.maximumPageCount)
        #expect(PDFDocument(url: artifact.url)?.pageCount == artifact.pageCount)
        let extractedText = PDFDocument(url: artifact.url)?.string ?? ""
        #expect(extractedText.contains("Page \(artifact.pageCount) / \(artifact.pageCount)"))
    }

    @Test
    func rejectsLayoutBeyondPageCapAndLeavesNoResult() async {
        let huge = NativeCVData(
            name: "Bounded Person",
            work: (0..<60).map { index in
                NativeCVTimelineEntry(
                    title: "Position \(index)", place: "Company", from: "2020", to: "present",
                    description: String(repeating: "Complete bounded description with results. ", count: 75)
                )
            }
        )
        await #expect(throws: NativeCVError.pageLimitExceeded(maximumPages: NativeCVLimits.maximumPageCount)) {
            try await NativeCVProcessor.generate(huge, template: .clear, locale: .en)
        }
    }

    @Test
    func honoursCancellationBeforeCreatingTemporaryOutput() async {
        let task = Task {
            try await NativeCVProcessor.generate(cvUnicodeData(), template: .line, locale: .en)
        }
        task.cancel()
        await #expect(throws: CancellationError.self) { try await task.value }
    }

    @Test
    func createsLocaleSpecificSafeFilenames() {
        #expect(NativeCVService.filename(for: "Erika Mustermann", locale: .de) == "lebenslauf-erika-mustermann.pdf")
        #expect(NativeCVService.filename(for: "Łukasz Żółć", locale: .en) == "resume-lukasz-zolc.pdf")
        #expect(NativeCVService.filename(for: "😀", locale: .en) == "resume-pdf.pdf")
    }

}

private func cvEntry(_ index: Int) -> NativeCVTimelineEntry {
    NativeCVTimelineEntry(
        title: "Position \(index + 1)",
        place: "Unternehmen \(index + 1)",
        from: String(2000 + index),
        to: String(2001 + index),
        description: "Beschreibung der Station \(index + 1) mit mehreren Angaben für den automatischen Seitenumbruch."
    )
}

private func cvUnicodeData() -> NativeCVData {
    NativeCVData(
        name: "Łukasz Żółć",
        professionalTitle: "Développeur · Αθήνα",
        email: "lukasz@example.test",
        phone: "+49 30 123456",
        location: "Київ",
        website: "example.test",
        profile: "Crème brûlée — Straße „größer“; český, Türkçe.",
        work: [NativeCVTimelineEntry(
            title: "Ingénieur R&D", place: "Société Łódź", from: "2021", to: "heute",
            description: "Résumé: naïve façade, 42 €."
        )],
        skills: ["Koordination", "Příprava"],
        languages: ["Deutsch", "Ελληνικά", "Українська"]
    )
}

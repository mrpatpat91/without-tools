import CoreGraphics
import Foundation
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativeInvoiceServiceTests {
    @Test
    func appliesCentAndQuantityRoundingBeforeAddingLines() throws {
        #expect(try NativeInvoiceService.normalizedQuantity(decimal("2.3456")) == decimal("2.346"))
        #expect(try NativeInvoiceService.normalizedUnitPrice(decimal("1.005")) == decimal("1.01"))
        #expect(try NativeInvoiceService.lineTotalCents(
            quantity: decimal("2.5"),
            unitPrice: decimal("19.99")
        ) == 4_998)

        let invoice = try NativeInvoiceService.validate(draft(lines: [
            NativeInvoiceLineDraft(description: "Consulting", quantity: decimal("2.5"), unitPrice: decimal("19.99")),
            NativeInvoiceLineDraft(description: "Postage", quantity: 1, unitPrice: decimal("0.02")),
        ]))
        #expect(invoice.lines.map(\.lineTotalCents) == [4_998, 2])
        #expect(invoice.totals == NativeInvoiceTotals(netCents: 5_000, taxCents: 0, totalCents: 5_000))
        #expect(invoice.currencyCode == "EUR")
        #expect(invoice.taxTreatment == .germanSmallBusinessSection19)
    }

    @Test
    func parsesOnlyCompleteLocaleAppropriateDecimalInput() throws {
        #expect(try NativeInvoiceService.parseLocalizedDecimal("19,95", locale: .de) == decimal("19.95"))
        #expect(try NativeInvoiceService.parseLocalizedDecimal("19.95", locale: .en) == decimal("19.95"))
        #expect(throws: NativeInvoiceError.invalidLocalizedNumber) {
            try NativeInvoiceService.parseLocalizedDecimal("1.999,00", locale: .de)
        }
        #expect(throws: NativeInvoiceError.invalidLocalizedNumber) {
            try NativeInvoiceService.parseLocalizedDecimal("19,95", locale: .en)
        }
        #expect(throws: NativeInvoiceError.invalidLocalizedNumber) {
            try NativeInvoiceService.parseLocalizedDecimal("-1", locale: .en)
        }
    }

    @Test
    func formatsMoneyAndDatesWithoutFloatingPoint() {
        #expect(NativeInvoiceService.formatEUR(cents: 123_456, locale: .de) == "1.234,56 €")
        #expect(NativeInvoiceService.formatEUR(cents: 123_456, locale: .en) == "€1,234.56")
        #expect(date(2026, 8, 10).formatted(for: .de) == "10.08.2026")
        #expect(date(2026, 8, 10).formatted(for: .en) == "10/08/2026")
        #expect(NativeInvoiceDate(year: 2025, month: 2, day: 29) == nil)
        #expect(NativeInvoiceDate(year: 2024, month: 2, day: 29) != nil)
    }

    @Test
    func rejectsMissingFieldsDatesBoundsAndOverflowingAmounts() throws {
        var value = draft()
        value.sender = "  "
        #expect(throws: NativeInvoiceError.missingSender) {
            try NativeInvoiceService.validate(value)
        }

        value = draft()
        value.dueDate = date(2026, 8, 9)
        #expect(throws: NativeInvoiceError.dueDateBeforeInvoiceDate) {
            try NativeInvoiceService.validate(value)
        }

        value = draft()
        value.lines = []
        #expect(throws: NativeInvoiceError.noLineItems) {
            try NativeInvoiceService.validate(value)
        }

        value = draft(lines: Array(
            repeating: NativeInvoiceLineDraft(description: "A", quantity: 1, unitPrice: 1),
            count: NativeInvoiceLimits.maximumLineItems + 1
        ))
        #expect(throws: NativeInvoiceError.tooManyLineItems(
            maximum: NativeInvoiceLimits.maximumLineItems
        )) {
            try NativeInvoiceService.validate(value)
        }

        value = draft(lines: [NativeInvoiceLineDraft(description: "", quantity: 1, unitPrice: 1)])
        #expect(throws: NativeInvoiceError.missingLineDescription(line: 1)) {
            try NativeInvoiceService.validate(value)
        }

        value = draft(lines: [NativeInvoiceLineDraft(description: "A", quantity: 0, unitPrice: 1)])
        #expect(throws: NativeInvoiceError.invalidQuantity(line: 1)) {
            try NativeInvoiceService.validate(value)
        }

        value = draft(lines: [NativeInvoiceLineDraft(
            description: "A",
            quantity: NativeInvoiceLimits.maximumQuantity,
            unitPrice: NativeInvoiceLimits.maximumUnitPrice
        )])
        #expect(throws: NativeInvoiceError.amountTooLarge) {
            try NativeInvoiceService.validate(value)
        }

        value = draft()
        value.invoiceNumber = String(repeating: "x", count: NativeInvoiceLimits.maximumInvoiceNumberCharacters + 1)
        #expect(throws: NativeInvoiceError.fieldTooLong(
            field: .invoiceNumber,
            maximumCharacters: NativeInvoiceLimits.maximumInvoiceNumberCharacters
        )) {
            try NativeInvoiceService.validate(value)
        }

        value = draft(lines: Array(
            repeating: NativeInvoiceLineDraft(
                description: String(repeating: "🧾", count: NativeInvoiceLimits.maximumLineDescriptionCharacters),
                quantity: 1,
                unitPrice: 1
            ),
            count: NativeInvoiceLimits.maximumLineItems
        ))
        #expect(throws: NativeInvoiceError.totalTextTooLarge(
            maximumUTF8Bytes: NativeInvoiceLimits.maximumTotalUTF8Bytes
        )) {
            try NativeInvoiceService.validate(value)
        }
    }

    @Test
    func createsAProtectedTemporaryPDFThatReopensAndCleansUp() async throws {
        let input = draft(lines: [
                NativeInvoiceLineDraft(description: "Offline design work", quantity: decimal("2.5"), unitPrice: decimal("80.00")),
                NativeInvoiceLineDraft(description: "Travel costs", quantity: 1, unitPrice: decimal("19.95")),
            ])
        let artifact = try await NativeInvoiceProcessor.generate(input, locale: .en)
        defer { NativeInvoiceProcessor.removeOutput(containing: artifact.url) }

        #expect(artifact.filename == "invoice-2026-08.pdf")
        #expect(artifact.byteCount > 0)
        #expect(artifact.byteCount <= NativeInvoiceLimits.maximumOutputBytes)
        #expect(artifact.pageCount >= 1)
        #expect(artifact.totals.totalCents == 21_995)
        #expect(try Data(contentsOf: artifact.url).starts(with: Array("%PDF".utf8)))

        let coreGraphicsDocument = CGPDFDocument(artifact.url as CFURL)
        #expect(coreGraphicsDocument?.numberOfPages == artifact.pageCount)
        let pdfKitDocument = PDFDocument(url: artifact.url)
        #expect(pdfKitDocument?.pageCount == artifact.pageCount)
        #expect(pdfKitDocument?.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String == "INVOICE 2026-08")
        let extractedText = pdfKitDocument?.string ?? ""
        #expect(extractedText.contains("INVOICE"))
        #expect(extractedText.contains("Offline design work"))
        #expect(extractedText.contains("section 19"))
        let creationDate = pdfKitDocument?.documentAttributes?[PDFDocumentAttribute.creationDateAttribute] as? Date
        #expect(creationDate == Date(timeIntervalSince1970: 946_684_800))

        let secondArtifact = try await NativeInvoiceProcessor.generate(input, locale: .en)
        defer { NativeInvoiceProcessor.removeOutput(containing: secondArtifact.url) }
        #expect(try Data(contentsOf: artifact.url) == Data(contentsOf: secondArtifact.url))

        let session = artifact.url.deletingLastPathComponent()
        NativeInvoiceProcessor.removeOutput(containing: artifact.url)
        #expect(!FileManager.default.fileExists(atPath: artifact.url.path))
        #expect(!FileManager.default.fileExists(atPath: session.path))
    }

    @Test
    func flowsBoundedContentOntoMultiplePages() async throws {
        let lines = (1...NativeInvoiceLimits.maximumLineItems).map { index in
            NativeInvoiceLineDraft(
                description: "Item \(index): " + String(repeating: "complete description ", count: 20),
                quantity: 1,
                unitPrice: decimal("1.00")
            )
        }
        let artifact = try await NativeInvoiceProcessor.generate(draft(lines: lines), locale: .de)
        defer { NativeInvoiceProcessor.removeOutput(containing: artifact.url) }
        #expect(artifact.pageCount > 2)
        #expect(artifact.pageCount <= NativeInvoiceLimits.maximumPageCount)
        #expect(PDFDocument(url: artifact.url)?.pageCount == artifact.pageCount)
    }

    @Test
    func rejectsAValidlyBoundedFieldWhenItsLayoutWouldExceedThePageCap() async {
        var value = draft()
        value.sender = String(repeating: "x\n", count: 1_999) + "x"
        value.recipient = String(repeating: "y\n", count: 1_999) + "y"
        await #expect(throws: NativeInvoiceError.pageLimitExceeded(
            maximumPages: NativeInvoiceLimits.maximumPageCount
        )) {
            try await NativeInvoiceProcessor.generate(value, locale: .de)
        }
    }

    @Test
    func honoursCancellationBeforeStartingPDFWork() async {
        let value = draft()
        let task = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            _ = try await NativeInvoiceProcessor.generate(value, locale: .en)
        }
        await #expect(throws: CancellationError.self) {
            try await task.value
        }
    }

    private func draft(lines: [NativeInvoiceLineDraft]? = nil) -> NativeInvoiceDraft {
        NativeInvoiceDraft(
            sender: "Ada Example\nMusterstraße 1\n10115 Berlin",
            recipient: "Grace Customer\nExample Road 2\n10117 Berlin",
            invoiceNumber: "2026-08",
            invoiceDate: date(2026, 8, 10),
            dueDate: date(2026, 8, 24),
            lines: lines ?? [NativeInvoiceLineDraft(
                description: "Consulting",
                quantity: 1,
                unitPrice: decimal("100.00")
            )],
            paymentDetails: "IBAN DE00 0000 0000 0000 0000 00",
            note: "Thank you."
        )
    }

    private func decimal(_ value: String) -> Decimal {
        Decimal(string: value, locale: Locale(identifier: "en_US_POSIX"))!
    }

    private func date(_ year: Int, _ month: Int, _ day: Int) -> NativeInvoiceDate {
        NativeInvoiceDate(year: year, month: month, day: day)!
    }
}

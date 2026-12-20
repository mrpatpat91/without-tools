import CoreTransferable
import Foundation
@preconcurrency import PDFKit
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct InvoicePDFResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private struct InvoiceFormLine: Identifiable, Equatable {
    let id: UUID
    var description: String
    var quantity: String
    var unitPrice: String

    init(id: UUID = UUID(), description: String = "", quantity: String = "1", unitPrice: String = "0") {
        self.id = id
        self.description = description
        self.quantity = quantity
        self.unitPrice = unitPrice
    }
}

struct InvoiceToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var sender = ""
    @State private var recipient = ""
    @State private var invoiceNumber = ""
    @State private var invoiceDate: Date
    @State private var dueDate: Date
    @State private var lines: [InvoiceFormLine]
    @State private var paymentDetails = ""
    @State private var note = ""
    @State private var result: NativeInvoiceArtifact?
    @State private var errorMessage: String?
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        let now = Date()
        _invoiceDate = State(initialValue: now)
        _dueDate = State(initialValue: Calendar.current.date(byAdding: .day, value: 14, to: now) ?? now)
        _lines = State(initialValue: [InvoiceFormLine()])
        // Invoice fields are deliberately not populated from untrusted deep-link parameters.
        // This complex document is only processed after the visible Generate action.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "Absender und Empfänger", en: "Sender and recipient")) {
                    TextField(
                        model.text(
                            de: "Name oder Firma, Anschrift und erforderliche Angaben",
                            en: "Name or business, address, and required details"
                        ),
                        text: $sender,
                        axis: .vertical
                    )
                    .lineLimit(4...8)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel(model.text(de: "Absender", en: "Sender"))
                    fieldCounter(sender, maximum: NativeInvoiceLimits.maximumPartyCharacters)

                    TextField(
                        model.text(de: "Name oder Firma und Anschrift", en: "Name or business and address"),
                        text: $recipient,
                        axis: .vertical
                    )
                    .lineLimit(4...8)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel(model.text(de: "Empfänger", en: "Recipient"))
                    fieldCounter(recipient, maximum: NativeInvoiceLimits.maximumPartyCharacters)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Rechnungsangaben", en: "Invoice details")) {
                    TextField(model.text(de: "Rechnungsnummer", en: "Invoice number"), text: $invoiceNumber)
                        .textFieldStyle(.roundedBorder)
                        .accessibilityHint(model.text(
                            de: "Wird auch für den lokalen PDF-Dateinamen verwendet.",
                            en: "Also used for the local PDF filename."
                        ))
                    fieldCounter(invoiceNumber, maximum: NativeInvoiceLimits.maximumInvoiceNumberCharacters)
                    DatePicker(
                        model.text(de: "Rechnungsdatum", en: "Invoice date"),
                        selection: $invoiceDate,
                        displayedComponents: [.date]
                    )
                    DatePicker(
                        model.text(de: "Fällig am", en: "Due date"),
                        selection: $dueDate,
                        displayedComponents: [.date]
                    )
                    LabeledContent(model.text(de: "Währung", en: "Currency"), value: "EUR")
                    LabeledContent(
                        model.text(de: "Umsatzsteuer", en: "VAT"),
                        value: model.text(de: "0 % · § 19 UStG", en: "0% · section 19 UStG")
                    )
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Positionen", en: "Items")) {
                    ForEach(Array(lines.indices), id: \.self) { index in
                        invoiceLineEditor(index: index)
                        if index < lines.count - 1 { Divider() }
                    }

                    Button {
                        guard lines.count < NativeInvoiceLimits.maximumLineItems else { return }
                        lines.append(InvoiceFormLine(unitPrice: decimalZeroText))
                    } label: {
                        Label(model.text(de: "Position hinzufügen", en: "Add item"), systemImage: "plus")
                    }
                    .buttonStyle(.bordered)
                    .disabled(isProcessing || lines.count >= NativeInvoiceLimits.maximumLineItems)
                    .accessibilityHint(model.text(
                        de: "Höchstens \(NativeInvoiceLimits.maximumLineItems) Positionen.",
                        en: "Up to \(NativeInvoiceLimits.maximumLineItems) items."
                    ))

                    invoiceSummary
                    Text(model.text(
                        de: "Mengen werden kaufmännisch auf drei Nachkommastellen gerundet. Jeder Einzelpreis wird zuerst auf Cent gerundet; danach wird jede Positionssumme kaufmännisch auf Cent gerundet und addiert.",
                        en: "Quantities are rounded half-up to three decimals. Each unit price is rounded to cents first; each resulting line amount is then rounded half-up to cents before totals are added."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Ergänzende Angaben", en: "Additional details")) {
                    TextField(
                        model.text(
                            de: "Zahlungsangaben (optional), zum Beispiel IBAN und Verwendungszweck",
                            en: "Payment details (optional), such as IBAN and reference"
                        ),
                        text: $paymentDetails,
                        axis: .vertical
                    )
                    .lineLimit(3...7)
                    .textFieldStyle(.roundedBorder)
                    fieldCounter(paymentDetails, maximum: NativeInvoiceLimits.maximumOptionalSectionCharacters)

                    TextField(
                        model.text(de: "Notiz (optional)", en: "Note (optional)"),
                        text: $note,
                        axis: .vertical
                    )
                    .lineLimit(3...7)
                    .textFieldStyle(.roundedBorder)
                    fieldCounter(note, maximum: NativeInvoiceLimits.maximumOptionalSectionCharacters)
                }
                .disabled(isProcessing)

                Text(model.text(
                    de: "Diese lokale Vorlage ist ausschließlich für deutsche Kleinunternehmer gedacht, die nach § 19 UStG keine Umsatzsteuer ausweisen. Sie prüft weder Buchhaltung noch Pflichtangaben und ersetzt keine Rechts- oder Steuerberatung. Prüfe die fertige Rechnung vor dem Versand.",
                    en: "This local template is only for German small businesses that do not charge VAT under section 19 UStG. It does not validate accounting or mandatory information and is not legal or tax advice. Review the finished invoice before sending it."
                ))
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityElement(children: .combine)

                Text(model.text(
                    de: "Alle Eingaben bleiben auf diesem Gerät. Es wird nichts gespeichert oder übertragen, bis du das Ergebnis selbst teilst oder sicherst.",
                    en: "All entries stay on this device. Nothing is stored or transferred unless you choose to share or save the result."
                ))
                .font(.footnote.weight(.medium))

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { generateInvoice() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "A4-PDF wird erstellt …", en: "Creating A4 PDF …"))
                        }
                    } else {
                        Label(
                            model.text(de: "Vorschau lokal erstellen", en: "Create local preview"),
                            systemImage: "doc.text"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(isProcessing)
                .accessibilityHint(model.text(
                    de: "Validiert die sichtbaren Eingaben und erstellt erst dann lokal ein PDF.",
                    en: "Validates the visible entries and only then creates a PDF locally."
                ))

                if let result {
                    ResultCard {
                        Text(model.text(de: "Rechnungsvorschau", en: "Invoice preview"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "Erste von \(result.pageCount) Seite(n). Das gespeicherte PDF enthält alle Seiten.",
                            en: "First of \(result.pageCount) page(s). The saved PDF contains every page."
                        ))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        InvoicePDFPreview(url: result.url)
                            .frame(minHeight: 360, idealHeight: 520, maxHeight: 620)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.primary.opacity(0.2)))
                            .accessibilityLabel(model.text(
                                de: "Vorschau der ersten Rechnungsseite",
                                en: "Preview of the first invoice page"
                            ))
                        LabeledContent(
                            model.text(de: "Gesamt", en: "Total"),
                            value: NativeInvoiceService.formatEUR(
                                cents: result.totals.totalCents,
                                locale: nativeLocale
                            )
                        )
                        LabeledContent(
                            model.text(de: "PDF", en: "PDF"),
                            value: ByteCountFormatter.string(
                                fromByteCount: Int64(clamping: result.byteCount),
                                countStyle: .file
                            )
                        )
                        ShareLink(
                            item: InvoicePDFResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.filename))
                        ) {
                            Label(
                                model.text(de: "PDF teilen oder sichern", en: "Share or save PDF"),
                                systemImage: "square.and.arrow.up"
                            )
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .onChange(of: sender) { _, _ in invalidateResult() }
        .onChange(of: recipient) { _, _ in invalidateResult() }
        .onChange(of: invoiceNumber) { _, _ in invalidateResult() }
        .onChange(of: invoiceDate) { _, _ in invalidateResult() }
        .onChange(of: dueDate) { _, _ in invalidateResult() }
        .onChange(of: lines) { _, _ in invalidateResult() }
        .onChange(of: paymentDetails) { _, _ in invalidateResult() }
        .onChange(of: note) { _, _ in invalidateResult() }
        .onChange(of: model.isGerman) { wasGerman, isGerman in
            translateDecimalSeparators(fromGerman: wasGerman, toGerman: isGerman)
        }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelProcessing()
            clearResult()
        }
    }

    @ViewBuilder
    private func invoiceLineEditor(index: Int) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(model.text(de: "Position \(index + 1)", en: "Item \(index + 1)"))
                    .font(.subheadline.bold())
                Spacer()
                Button(role: .destructive) {
                    guard lines.count > 1 else { return }
                    lines.remove(at: index)
                } label: {
                    Label(model.text(de: "Entfernen", en: "Remove"), systemImage: "trash")
                        .labelStyle(.iconOnly)
                }
                .buttonStyle(.borderless)
                .disabled(lines.count <= 1 || isProcessing)
                .accessibilityLabel(model.text(
                    de: "Position \(index + 1) entfernen",
                    en: "Remove item \(index + 1)"
                ))
            }
            TextField(
                model.text(de: "Beschreibung", en: "Description"),
                text: $lines[index].description,
                axis: .vertical
            )
            .lineLimit(2...5)
            .textFieldStyle(.roundedBorder)
            fieldCounter(
                lines[index].description,
                maximum: NativeInvoiceLimits.maximumLineDescriptionCharacters
            )

            TextField(model.text(de: "Menge", en: "Quantity"), text: $lines[index].quantity)
                .textFieldStyle(.roundedBorder)
                .withoutDecimalKeyboard()
                .accessibilityHint(model.text(
                    de: "Mindestens 0,001 und höchstens 9999,999.",
                    en: "At least 0.001 and at most 9999.999."
                ))
            TextField(
                model.text(de: "Einzelpreis in EUR", en: "Unit price in EUR"),
                text: $lines[index].unitPrice
            )
            .textFieldStyle(.roundedBorder)
            .withoutDecimalKeyboard()

            LabeledContent(
                model.text(de: "Positionssumme", en: "Line amount"),
                value: formattedLineTotal(lines[index])
            )
            .font(.subheadline.monospacedDigit())
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private func fieldCounter(_ value: String, maximum: Int) -> some View {
        Text("\(value.count) / \(maximum)")
            .font(.caption.monospacedDigit())
            .foregroundStyle(value.count > maximum ? Color.primary : Color.secondary)
            .accessibilityLabel(model.text(
                de: "\(value.count) von \(maximum) Zeichen",
                en: "\(value.count) of \(maximum) characters"
            ))
    }

    private var invoiceSummary: some View {
        VStack(spacing: 8) {
            Divider()
            LabeledContent(
                model.text(de: "Netto", en: "Net"),
                value: formattedDraftTotal
            )
            LabeledContent(
                model.text(de: "Umsatzsteuer (0 %)", en: "VAT (0%)"),
                value: NativeInvoiceService.formatEUR(cents: 0, locale: nativeLocale)
            )
            LabeledContent(
                model.text(de: "Gesamt", en: "Total"),
                value: formattedDraftTotal
            )
            .font(.headline)
        }
        .monospacedDigit()
        .accessibilityElement(children: .contain)
    }

    private var nativeLocale: NativeInvoiceLocale {
        model.isGerman ? .de : .en
    }

    private var decimalZeroText: String {
        model.isGerman ? "0,00" : "0.00"
    }

    private var formattedDraftTotal: String {
        var cents: Int64 = 0
        for line in lines {
            guard let value = lineTotal(line) else { return "—" }
            let addition = cents.addingReportingOverflow(value)
            guard !addition.overflow, addition.partialValue <= NativeInvoiceLimits.maximumTotalCents else {
                return "—"
            }
            cents = addition.partialValue
        }
        return NativeInvoiceService.formatEUR(cents: cents, locale: nativeLocale)
    }

    private func formattedLineTotal(_ line: InvoiceFormLine) -> String {
        guard let cents = lineTotal(line) else { return "—" }
        return NativeInvoiceService.formatEUR(cents: cents, locale: nativeLocale)
    }

    private func lineTotal(_ line: InvoiceFormLine) -> Int64? {
        guard let quantity = try? NativeInvoiceService.parseLocalizedDecimal(line.quantity, locale: nativeLocale),
              let unitPrice = try? NativeInvoiceService.parseLocalizedDecimal(line.unitPrice, locale: nativeLocale) else {
            return nil
        }
        return try? NativeInvoiceService.lineTotalCents(quantity: quantity, unitPrice: unitPrice)
    }

    private func generateInvoice() {
        cancelProcessing()
        clearResult()
        errorMessage = nil

        let draft: NativeInvoiceDraft
        do {
            draft = try currentDraft()
            _ = try NativeInvoiceService.validate(draft)
        } catch {
            errorMessage = invoiceErrorText(error)
            return
        }

        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let locale = nativeLocale
        processingTask = Task { @MainActor in
            var pending: NativeInvoiceArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending {
                    NativeInvoiceProcessor.removeOutput(containing: pending.url)
                }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeInvoiceProcessor.generate(draft, locale: locale)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = invoiceErrorText(error) }
            }
        }
    }

    private func currentDraft() throws -> NativeInvoiceDraft {
        let drafts = try lines.enumerated().map { index, line -> NativeInvoiceLineDraft in
            let lineNumber = index + 1
            let quantity: Decimal
            do {
                quantity = try NativeInvoiceService.parseLocalizedDecimal(line.quantity, locale: nativeLocale)
            } catch {
                throw NativeInvoiceError.invalidQuantity(line: lineNumber)
            }
            let unitPrice: Decimal
            do {
                unitPrice = try NativeInvoiceService.parseLocalizedDecimal(line.unitPrice, locale: nativeLocale)
            } catch {
                throw NativeInvoiceError.invalidUnitPrice(line: lineNumber)
            }
            return NativeInvoiceLineDraft(
                description: line.description,
                quantity: quantity,
                unitPrice: unitPrice
            )
        }
        return NativeInvoiceDraft(
            sender: sender,
            recipient: recipient,
            invoiceNumber: invoiceNumber,
            invoiceDate: NativeInvoiceDate(date: invoiceDate),
            dueDate: NativeInvoiceDate(date: dueDate),
            lines: drafts,
            paymentDetails: paymentDetails,
            note: note
        )
    }

    private func invoiceErrorText(_ error: Error) -> String {
        guard let error = error as? NativeInvoiceError else { return error.localizedDescription }
        return switch error {
        case .missingSender:
            model.text(de: "Gib Absender und Anschrift ein.", en: "Enter the sender and address.")
        case .missingRecipient:
            model.text(de: "Gib Empfänger und Anschrift ein.", en: "Enter the recipient and address.")
        case .missingInvoiceNumber:
            model.text(de: "Gib eine Rechnungsnummer ein.", en: "Enter an invoice number.")
        case .dueDateBeforeInvoiceDate:
            model.text(
                de: "Das Fälligkeitsdatum darf nicht vor dem Rechnungsdatum liegen.",
                en: "The due date cannot be earlier than the invoice date."
            )
        case .noLineItems:
            model.text(de: "Füge mindestens eine Position hinzu.", en: "Add at least one invoice item.")
        case let .tooManyLineItems(maximum):
            model.text(
                de: "Diese Version unterstützt höchstens \(maximum) Positionen.",
                en: "This version supports up to \(maximum) items."
            )
        case let .missingLineDescription(line):
            model.text(
                de: "Gib eine Beschreibung für Position \(line) ein.",
                en: "Enter a description for item \(line)."
            )
        case let .fieldTooLong(field, maximum):
            model.text(
                de: "Das Feld „\(localizedField(field))“ überschreitet das Limit von \(maximum) Zeichen.",
                en: "The \(localizedField(field)) field exceeds the \(maximum)-character limit."
            )
        case let .totalTextTooLarge(maximum):
            model.text(
                de: "Der gesamte Rechnungstext überschreitet das lokale Limit von \(maximum) Byte.",
                en: "The complete invoice text exceeds the local \(maximum)-byte limit."
            )
        case let .invalidQuantity(line):
            model.text(
                de: "Prüfe die Menge in Position \(line) (0,001 bis 9999,999).",
                en: "Check the quantity in item \(line) (0.001 through 9999.999)."
            )
        case let .invalidUnitPrice(line):
            model.text(
                de: "Prüfe den nicht negativen Einzelpreis in Position \(line).",
                en: "Check the non-negative unit price in item \(line)."
            )
        case .amountTooLarge:
            model.text(
                de: "Eine Position oder die Gesamtsumme überschreitet das lokale Betragslimit.",
                en: "An item or the invoice total exceeds the local monetary limit."
            )
        case .invalidLocalizedNumber:
            model.text(
                de: "Gib eine Zahl mit Dezimalkomma und ohne Tausendertrennzeichen ein.",
                en: "Enter a number with a decimal point and no grouping separators."
            )
        case let .pageLimitExceeded(maximum):
            model.text(
                de: "Die Rechnung würde das lokale Limit von \(maximum) Seiten überschreiten.",
                en: "The invoice would exceed the local \(maximum)-page limit."
            )
        case let .outputTooLarge(maximumBytes):
            model.text(
                de: "Das PDF überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
                en: "The PDF exceeds the local \(maximumBytes / 1_048_576) MB limit."
            )
        case .outputFailed:
            model.text(
                de: "Das lokale Rechnungs-PDF konnte nicht erstellt werden.",
                en: "The local invoice PDF could not be created."
            )
        }
    }

    private func localizedField(_ field: NativeInvoiceField) -> String {
        return switch field {
        case .sender: model.text(de: "Absender", en: "sender")
        case .recipient: model.text(de: "Empfänger", en: "recipient")
        case .invoiceNumber: model.text(de: "Rechnungsnummer", en: "invoice number")
        case .lineDescription: model.text(de: "Positionsbeschreibung", en: "item description")
        case .paymentDetails: model.text(de: "Zahlungsangaben", en: "payment details")
        case .note: model.text(de: "Notiz", en: "note")
        }
    }

    private func invalidateResult() {
        guard !isProcessing else { return }
        clearResult()
    }

    private func translateDecimalSeparators(fromGerman: Bool, toGerman: Bool) {
        guard fromGerman != toGerman else { return }
        let source = fromGerman ? "," : "."
        let destination = toGerman ? "," : "."
        for index in lines.indices {
            lines[index].quantity = lines[index].quantity.replacingOccurrences(
                of: source,
                with: destination
            )
            lines[index].unitPrice = lines[index].unitPrice.replacingOccurrences(
                of: source,
                with: destination
            )
        }
        clearResult()
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativeInvoiceProcessor.removeOutput(containing: result.url) }
        result = nil
    }
}

#if canImport(UIKit)
private struct InvoicePDFPreview: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePage
        view.displayDirection = .vertical
        view.backgroundColor = .clear
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {
        guard view.document?.documentURL != url else { return }
        let document = PDFDocument(url: url)
        view.document = document
        if let first = document?.page(at: 0) { view.go(to: first) }
    }
}
#elseif canImport(AppKit)
private struct InvoicePDFPreview: NSViewRepresentable {
    let url: URL

    func makeNSView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePage
        view.displayDirection = .vertical
        return view
    }

    func updateNSView(_ view: PDFView, context: Context) {
        guard view.document?.documentURL != url else { return }
        let document = PDFDocument(url: url)
        view.document = document
        if let first = document?.page(at: 0) { view.go(to: first) }
    }
}
#endif

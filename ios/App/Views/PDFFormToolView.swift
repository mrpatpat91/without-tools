import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct PDFFormResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// Native UI for the intentionally narrower PDFKit AcroForm contract. Routing is added
/// separately so this isolated view never changes the shared catalog or registry.
struct PDFFormToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var inspection: NativePDFFormInspection?
    @State private var values: [String: NativePDFFormFieldValue] = [:]
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isInspecting = false
    @State private var isSaving = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "PDF auswählen", en: "Choose PDF"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Erst die Prüfen- oder Speichern-Schaltfläche verarbeitet die PDF.",
                        en: "Opens the file picker. The PDF is processed only by the inspect or save button."
                    ))
                    Text(model.text(
                        de: "Eine ungeschützte PDF bis 150 MB, höchstens 1.000 Seiten und 256 interaktive Felder. Die Originaldatei bleibt unverändert und wird nicht hochgeladen.",
                        en: "One unprotected PDF up to 150 MB, 1,000 pages, and 256 interactive fields. The original stays unchanged and is never uploaded."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isBusy)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                if inspection == nil {
                    Button { inspect() } label: {
                        if isInspecting {
                            HStack {
                                ProgressView().tint(PlatformSupport.backgroundColor)
                                Text(model.text(de: "Formular wird geprüft …", en: "Inspecting form …"))
                            }
                        } else {
                            Label(model.text(de: "Formular lokal prüfen", en: "Inspect form locally"), systemImage: "checklist")
                        }
                    }
                    .buttonStyle(PrimaryActionButtonStyle())
                    .disabled(selectedURL == nil || isBusy)
                }

                if let inspection {
                    ToolFormSection(title: model.text(de: "Interaktive Felder", en: "Interactive fields")) {
                        Text(model.text(
                            de: "\(inspection.fields.count) unterstützte(s) Feld(er) auf \(inspection.pageCount) Seite(n).",
                            en: "\(inspection.fields.count) supported field(s) across \(inspection.pageCount) page(s)."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)

                        ForEach(inspection.fields) { field in
                            fieldEditor(field)
                        }
                    }
                    .disabled(isBusy)

                    ToolFormSection(title: model.text(de: "Wichtige Grenzen", en: "Important limits")) {
                        Text(model.text(
                            de: "Nur einzeilige Textfelder und einzelne Checkboxen werden übernommen. Das Ergebnis ist bewusst eine neue statische Bild-PDF: Felder, Signaturen, Links, Skripte, Anhänge und andere aktive Inhalte werden nicht mitkopiert.",
                            en: "Only single-line text fields and independent checkboxes are supported. The result is deliberately a new static image PDF: fields, signatures, links, scripts, attachments, and other active content are not copied."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        Text(model.text(
                            de: "Schrift, Layout, Suchtext, Barrierefreiheits-Tags und die exakte Darstellung eines Formularfelds bleiben nicht erhalten. Dropdowns/Listen, Radiogruppen, Schaltflächen, Signatur-, Passwort- und mehrzeilige Felder werden abgelehnt; ebenso geschützte und schreibgeschützte PDFs.",
                            en: "Fonts, layout, searchable text, accessibility tags, and exact field styling are not preserved. Dropdowns/lists, radio groups, buttons, signature, password, and multi-line fields are rejected, as are protected and read-only PDFs."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }

                    Button { save() } label: {
                        if isSaving {
                            HStack {
                                ProgressView().tint(PlatformSupport.backgroundColor)
                                Text(model.text(de: "Ausgefüllte PDF wird gesichert …", en: "Saving completed PDF …"))
                            }
                        } else {
                            Label(model.text(de: "Ausgefülltes PDF lokal sichern", en: "Save completed PDF locally"), systemImage: "square.and.arrow.down")
                        }
                    }
                    .buttonStyle(PrimaryActionButtonStyle())
                    .disabled(isBusy)
                    .accessibilityHint(model.text(
                        de: "Schreibt nach einer erneuten Sicherheitsprüfung eine neue statische PDF-Datei.",
                        en: "Writes a new static PDF after another safety check."
                    ))
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "Ausgefüllte PDF bereit", en: "Completed PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? inspection?.pageCount ?? 0) Seite(n) · \(formBytes(result.byteCount)) · statische PDF ohne Formularfelder",
                            en: "\(result.pageCount ?? inspection?.pageCount ?? 0) page(s) · \(formBytes(result.byteCount)) · static PDF without form fields"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(
                            item: PDFFormResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.filename))
                        ) {
                            Label(model.text(de: "PDF teilen oder sichern", en: "Share or save PDF"), systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.pdf]) { selection in
            switch selection {
            case let .success(url):
                cancelProcessing()
                clearResult()
                selectedURL = url
                inspection = nil
                values = [:]
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private var isBusy: Bool { isInspecting || isSaving }

    @ViewBuilder
    private func fieldEditor(_ field: NativePDFFormField) -> some View {
        switch field.kind {
        case .text:
            TextField(fieldLabel(field), text: textBinding(for: field))
                .textFieldStyle(.roundedBorder)
                .accessibilityHint(fieldHint(field))
        case .checkbox:
            Toggle(fieldLabel(field), isOn: checkboxBinding(for: field))
                .accessibilityHint(fieldHint(field))
        }
    }

    private func textBinding(for field: NativePDFFormField) -> Binding<String> {
        Binding(
            get: {
                if case let .text(value) = values[field.id] { return value }
                if case let .text(value) = field.value { return value }
                return ""
            },
            set: { values[field.id] = .text($0) }
        )
    }

    private func checkboxBinding(for field: NativePDFFormField) -> Binding<Bool> {
        Binding(
            get: {
                if case let .checkbox(value) = values[field.id] { return value }
                if case let .checkbox(value) = field.value { return value }
                return false
            },
            set: { values[field.id] = .checkbox($0) }
        )
    }

    private func fieldLabel(_ field: NativePDFFormField) -> String {
        let suffix = model.text(de: "Seite", en: "Page") + " \(field.pageNumber)"
        return "\(field.label) (\(suffix))"
    }

    private func fieldHint(_ field: NativePDFFormField) -> String {
        switch field.kind {
        case .text:
            let maximum = field.maximumTextLength.map { " \(model.text(de: "Maximal", en: "Maximum")) \($0) \(model.text(de: "Zeichen.", en: "characters."))" } ?? ""
            return model.text(de: "Textfeld in der PDF.\(maximum)", en: "Text field in the PDF.\(maximum)")
        case .checkbox:
            return model.text(de: "Checkbox in der PDF.", en: "Checkbox in the PDF.")
        }
    }

    private func inspect() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isInspecting = true
        let requestID = UUID()
        activeRequestID = requestID
        processingTask = Task { @MainActor in
            defer {
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isInspecting = false
                }
            }
            do {
                let pending = try await NativePDFFormService.inspect(selectedURL)
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                inspection = pending
                values = Dictionary(uniqueKeysWithValues: pending.fields.map { ($0.id, $0.value) })
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = errorText(error) }
            }
        }
    }

    private func save() {
        guard let selectedURL, let inspection else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isSaving = true
        let requestID = UUID()
        activeRequestID = requestID
        let updates = inspection.fields.compactMap { field -> NativePDFFormUpdate? in
            guard let value = values[field.id] else { return nil }
            return NativePDFFormUpdate(fieldID: field.id, value: value)
        }
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFFormService.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isSaving = false
                }
            }
            do {
                pending = try await NativePDFFormService.save(selectedURL, updates: updates)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = errorText(error) }
            }
        }
    }

    private func errorText(_ error: Error) -> String {
        guard let error = error as? NativePDFFormError else { return model.errorText(for: error) }
        return switch error {
        case .unreadableInput:
            model.text(de: "Wähle eine lesbare PDF-Datei aus.", en: "Choose a readable PDF file.")
        case let .inputTooLarge(maximumBytes):
            model.text(de: "Die PDF ist größer als das lokale Limit von \(maximumBytes / 1_048_576) MB.", en: "The PDF exceeds the local \(maximumBytes / 1_048_576) MB limit.")
        case .encryptedPDF:
            model.text(de: "Passwortgeschützte PDFs werden nicht unterstützt.", en: "Password-protected PDFs are not supported.")
        case .emptyPDF, .noSupportedFields:
            model.text(de: "Diese PDF enthält keine unterstützten interaktiven Formularfelder.", en: "This PDF has no supported interactive form fields.")
        case .unsupportedField, .duplicateOrMissingFieldName, .readOnlyField, .invalidTextValue:
            model.text(de: "Dieses Formular enthält Felder oder Text, die die native App nicht sicher statisch ausgeben kann.", en: "This form contains fields or text that the native app cannot safely export as static output.")
        case .pageLimitExceeded, .tooManyFields, .fieldNameTooLong, .valueTooLong, .invalidPageDimensions, .pagePixelLimitExceeded, .totalPixelLimitExceeded, .invalidFieldGeometry, .outputTooLarge:
            model.text(de: "Die PDF oder ein Feld überschreitet ein lokales Sicherheitslimit.", en: "The PDF or a field exceeds a local safety limit.")
        case .invalidUpdate, .outputVerificationFailed, .processingFailed:
            model.text(de: "Die ausgefüllte PDF konnte nicht sicher erstellt und geprüft werden.", en: "The completed PDF could not be created and verified safely.")
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isInspecting = false
        isSaving = false
    }

    private func clearResult() {
        if let result { NativePDFFormService.removeOutput(containing: result.url) }
        result = nil
    }
}

private func formBytes(_ count: UInt64) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file)
}

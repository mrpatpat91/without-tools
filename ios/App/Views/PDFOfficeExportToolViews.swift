import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private enum OfficeExportUTTypes {
    static let docx = UTType(filenameExtension: "docx")
        ?? UTType(importedAs: "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    static let xlsx = UTType(filenameExtension: "xlsx")
        ?? UTType(importedAs: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
}

private struct DOCXShareArtifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: OfficeExportUTTypes.docx) { SentTransferredFile($0.url) }
    }
}

private struct XLSXShareArtifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: OfficeExportUTTypes.xlsx) { SentTransferredFile($0.url) }
    }
}

struct PDFDOCXToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        self.launchParameters = launchParameters
    }

    var body: some View {
        PDFOfficeExportToolView(entry: entry, format: .docx)
    }
}

struct PDFXLSXToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        self.launchParameters = launchParameters
    }

    var body: some View {
        PDFOfficeExportToolView(entry: entry, format: .xlsx)
    }
}

private struct PDFOfficeExportToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry
    let format: NativeOfficeExportFormat

    @State private var selectedURL: URL?
    @State private var result: NativeOfficeExportArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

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
                        .lineLimit(2)
                    }
                    .buttonStyle(.bordered)
                    .disabled(isProcessing)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Die PDF wird erst über die Schaltfläche verarbeitet.",
                        en: "Opens the file picker. The PDF is processed only after you use the action button."
                    ))

                    Text(model.text(
                        de: "Eine ungeschützte PDF bis 150 MB. Es werden höchstens 1.000 Seiten und 8 Millionen extrahierbare Textzeichen verarbeitet.",
                        en: "One unprotected PDF up to 150 MB. At most 1,000 pages and 8 million extractable text characters are processed."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)

                    Text(disclosure)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { export() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Datei wird lokal erstellt …", en: "Creating file locally …"))
                        }
                    } else {
                        Label(actionTitle, systemImage: format == .docx ? "doc.text" : "tablecells")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Datei bereit", en: "File ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(result.filename).font(.headline).lineLimit(2)
                        Text(resultSummary(result))
                            .font(.subheadline.monospacedDigit())
                            .foregroundStyle(.secondary)

                        if !result.previewText.isEmpty {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(model.text(de: "Textvorschau", en: "Text preview"))
                                    .font(.caption.bold())
                                Text(result.previewText)
                                    .font(.caption.monospaced())
                                    .lineLimit(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(10)
                                    .background(Color.primary.opacity(0.05))
                                    .accessibilityLabel(model.text(
                                        de: "Vorschau des extrahierten Texts",
                                        en: "Preview of extracted text"
                                    ))
                            }
                        }

                        shareLink(result)
                    }
                    switch format {
                    case .docx:
                        ResultAdView()
                    case .xlsx:
                        ResultAdView()
                    }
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
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private var disclosure: String {
        switch format {
        case .docx:
            model.text(
                de: "Die DOCX übernimmt nur Text und Seitenumbrüche. Layout, Spalten, Bilder, Schriften und genaue Positionen werden nicht nachgebaut. Bildseiten brauchen zuerst OCR.",
                en: "The DOCX transfers only text and page breaks. Layout, columns, images, fonts and exact positions are not rebuilt. Image-only pages need OCR first."
            )
        case .xlsx:
            model.text(
                de: "Die XLSX erhält ein Blatt je PDF-Seite. Textpositionen erkennen einfache Zeilen und Spalten; verbundene Zellen, Bilder, Formeln, Formatierung und komplexe Layouts entfallen.",
                en: "The XLSX gets one sheet per PDF page. Text positions detect simple rows and columns; merged cells, images, formulas, formatting and complex layouts are omitted."
            )
        }
    }

    private var actionTitle: String {
        format == .docx
            ? model.text(de: "DOCX lokal erstellen", en: "Create DOCX locally")
            : model.text(de: "XLSX lokal erstellen", en: "Create XLSX locally")
    }

    @ViewBuilder
    private func shareLink(_ artifact: NativeOfficeExportArtifact) -> some View {
        if artifact.format == .docx {
            ShareLink(item: DOCXShareArtifact(url: artifact.url), preview: SharePreview(Text(artifact.filename))) {
                shareLabel
            }
        } else {
            ShareLink(item: XLSXShareArtifact(url: artifact.url), preview: SharePreview(Text(artifact.filename))) {
                shareLabel
            }
        }
    }

    private var shareLabel: some View {
        Label(model.text(de: "Datei teilen oder sichern", en: "Share or save file"), systemImage: "square.and.arrow.up")
            .frame(maxWidth: .infinity)
            .buttonStyle(.borderedProminent)
            .tint(.primary)
    }

    private func resultSummary(_ artifact: NativeOfficeExportArtifact) -> String {
        let bytes = ByteCountFormatter.string(fromByteCount: Int64(clamping: artifact.byteCount), countStyle: .file)
        if let rows = artifact.rowCount, let cells = artifact.cellCount {
            return model.text(
                de: "\(artifact.pageCount) Blatt/Blätter · \(rows) Zeile(n) · \(cells) Zelle(n) · \(bytes)",
                en: "\(artifact.pageCount) sheet(s) · \(rows) row(s) · \(cells) cell(s) · \(bytes)"
            )
        }
        return model.text(
            de: "\(artifact.pageCount) Seite(n) · \(artifact.textCharacterCount) Zeichen · \(bytes)",
            en: "\(artifact.pageCount) page(s) · \(artifact.textCharacterCount) characters · \(bytes)"
        )
    }

    private func export() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let language = model.languageCode ?? "en"
        processingTask = Task { @MainActor in
            var pending: NativeOfficeExportArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativeOfficeExportService.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeOfficeExportService.convert(
                    selectedURL,
                    to: format,
                    languageCode: language
                )
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = localizedError(error) }
            }
        }
    }

    private func localizedError(_ error: Error) -> String {
        guard let error = error as? NativeOfficeExportError else { return model.errorText(for: error) }
        switch error {
        case .inputTooLarge:
            return model.text(de: "Die PDF ist größer als das lokale Limit von 150 MB.", en: "The PDF exceeds the local 150 MB limit.")
        case .invalidPDF:
            return model.text(de: "Die Datei ist keine lesbare PDF.", en: "The file is not a readable PDF.")
        case .encryptedPDF:
            return model.text(de: "Passwortgeschützte PDFs werden nicht unterstützt.", en: "Password-protected PDFs are not supported.")
        case .emptyPDF:
            return model.text(de: "Die PDF enthält keine Seiten.", en: "The PDF contains no pages.")
        case .noSearchableText:
            return model.text(de: "Kein extrahierbarer Text gefunden. Bildseiten brauchen zuerst OCR.", en: "No extractable text was found. Image-only pages need OCR first.")
        case .pageLimitExceeded, .textLimitExceeded, .lineLimitExceeded, .rowLimitExceeded,
             .columnLimitExceeded, .cellLimitExceeded, .cellTextLimitExceeded,
             .expandedOutputTooLarge, .outputTooLarge:
            return model.text(de: "Das Dokument überschreitet ein lokales Sicherheitslimit.", en: "The document exceeds a local safety limit.")
        case .outputFailed:
            return model.text(de: "Die Office-Datei konnte lokal nicht erstellt werden.", en: "The Office file could not be created locally.")
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativeOfficeExportService.removeOutput(containing: result.url) }
        result = nil
    }
}

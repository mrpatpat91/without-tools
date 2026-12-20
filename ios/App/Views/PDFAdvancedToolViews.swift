import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct PDFAdvancedResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private func pdfAdvancedFormattedBytes(_ count: UInt64) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file)
}

@MainActor
private func pdfAdvancedErrorText(_ error: Error, model: AppModel) -> String {
    if let error = error as? NativePDFProcessingError {
        switch error {
        case let .invalidInputCount(minimum, maximum):
            return model.text(
                de: "Wähle zwischen \(minimum) und \(maximum) PDF-Dateien.",
                en: "Choose between \(minimum) and \(maximum) PDF files."
            )
        case let .inputTooLarge(maximumBytes):
            return model.text(
                de: "Eine PDF überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
                en: "A PDF exceeds the local \(maximumBytes / 1_048_576) MB limit."
            )
        case let .totalInputTooLarge(maximumBytes):
            return model.text(
                de: "Die PDF-Auswahl überschreitet zusammen das lokale Limit von \(maximumBytes / 1_048_576) MB.",
                en: "The PDF selection exceeds the combined local \(maximumBytes / 1_048_576) MB limit."
            )
        case .invalidPDF:
            return model.text(de: "Die gewählte Datei ist keine lesbare PDF.", en: "The selected file is not a readable PDF.")
        case .encryptedPDF:
            return model.text(
                de: "Passwortgeschützte PDFs werden von diesem Werkzeug nicht unterstützt.",
                en: "Password-protected PDFs are not supported by this tool."
            )
        case .emptyPDF:
            return model.text(de: "Die PDF enthält keine Seiten.", en: "The PDF contains no pages.")
        case let .pageLimitExceeded(maximumPages):
            return model.text(
                de: "Die PDF überschreitet das lokale Limit von \(maximumPages) Seiten.",
                en: "The PDF exceeds the local \(maximumPages)-page limit."
            )
        case .invalidPageRange, .pageRangeOutOfBounds, .invalidPagePlan:
            return model.text(de: "Prüfe den Seitenplan.", en: "Check the page plan.")
        case let .tooManyOutputs(maximum):
            return model.text(
                de: "Der Vorgang würde mehr als \(maximum) Dateien erzeugen.",
                en: "The operation would create more than \(maximum) files."
            )
        case let .unsupportedDPI(allowed):
            return model.text(
                de: "Wähle eine unterstützte Auflösung: \(allowed.sorted().map(String.init).joined(separator: ", ")) dpi.",
                en: "Choose a supported resolution: \(allowed.sorted().map(String.init).joined(separator: ", ")) dpi."
            )
        case .invalidPageDimensions, .rasterAllocationFailed, .imageEncodingFailed:
            return model.text(
                de: "Eine PDF-Seite konnte innerhalb der lokalen Speichergrenzen nicht verarbeitet werden.",
                en: "A PDF page could not be processed within the local memory limits."
            )
        case let .textLimitExceeded(maximumCharacters):
            return model.text(
                de: "Der auslesbare Text überschreitet das lokale Limit von \(maximumCharacters) Zeichen.",
                en: "The readable text exceeds the local \(maximumCharacters)-character limit."
            )
        case .invalidWatermark:
            return model.text(
                de: "Gib ein Wasserzeichen mit höchstens \(NativePDFLimits.maximumWatermarkCharacters) Zeichen und 0 bis 100 Prozent Deckkraft ein.",
                en: "Enter a watermark of at most \(NativePDFLimits.maximumWatermarkCharacters) characters and 0 to 100 percent opacity."
            )
        case .invalidSignature:
            return model.text(
                de: "Gib einen sichtbaren Namen oder Initialen mit höchstens \(NativePDFLimits.maximumSignatureCharacters) Zeichen, eine vorhandene Seite und 1 bis 40 Prozent Breite ein.",
                en: "Enter a visible name or initials of at most \(NativePDFLimits.maximumSignatureCharacters) characters, choose an existing page, and use a width from 1 to 40 percent."
            )
        case .invalidPageNumberOptions:
            return model.text(de: "Prüfe die Einstellungen der Seitenzahlen.", en: "Check the page-number settings.")
        case .invalidMetadata:
            return model.text(
                de: "Ein Metadatenfeld oder die Schlagwortliste überschreitet das lokale Limit.",
                en: "A metadata field or the keyword list exceeds the local limit."
            )
        case let .outputTooLarge(maximumBytes):
            return model.text(
                de: "Das Ergebnis überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
                en: "The result exceeds the local \(maximumBytes / 1_048_576) MB limit."
            )
        case .outputFailed:
            return model.text(de: "Das lokale PDF-Ergebnis konnte nicht erstellt werden.", en: "The local PDF result could not be created.")
        }
    }
    if let error = error as? NativePDFTextComparisonError {
        switch error {
        case let .tooManyTokens(maximumPerDocument):
            return model.text(
                de: "Der Text überschreitet das lokale Vergleichslimit von \(maximumPerDocument) Textelementen pro PDF.",
                en: "The text exceeds the local comparison limit of \(maximumPerDocument) tokens per PDF."
            )
        }
    }
    if let error = error as? NativePDFPagePlanError {
        switch error {
        case .empty:
            return model.text(de: "Behalte mindestens eine Seite.", en: "Keep at least one page.")
        case let .tooLong(maximumCharacters):
            return model.text(
                de: "Der Seitenplan überschreitet \(maximumCharacters) Zeichen.",
                en: "The page plan exceeds \(maximumCharacters) characters."
            )
        case let .tooManyPages(maximum):
            return model.text(
                de: "Der Seitenplan enthält mehr als \(maximum) Seiten.",
                en: "The page plan contains more than \(maximum) pages."
            )
        case let .invalidToken(token):
            return model.text(
                de: "Der Eintrag „\(token)“ im Seitenplan ist ungültig.",
                en: "The page-plan entry ‘\(token)’ is invalid."
            )
        case let .duplicatePage(page):
            return model.text(
                de: "Seite \(page) kommt im Plan mehrfach vor.",
                en: "Page \(page) appears more than once in the plan."
            )
        case let .pageOutOfBounds(pageCount):
            return model.text(
                de: "Wähle Seiten zwischen 1 und \(pageCount).",
                en: "Choose pages between 1 and \(pageCount)."
            )
        }
    }
    return error.localizedDescription
}

struct PDFCompareToolView: View {
    private struct Output {
        let comparison: NativePDFTextComparison
        let reportURL: URL
        let preview: String
        let reportWasTruncated: Bool
        let reportByteCount: Int
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
    @State private var reportStyle: NativePDFComparisonReportStyle
    @State private var result: Output?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _reportStyle = State(
            initialValue: NativePDFComparisonReportStyle(rawValue: launchParameters["view"] ?? "") ?? .inline
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF-Versionen", en: "PDF versions")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURLs.count == 2
                                ? model.text(de: "2 PDFs gewählt", en: "2 PDFs selected")
                                : model.text(de: "Genau 2 PDFs wählen", en: "Choose exactly 2 PDFs"),
                            systemImage: "doc.on.doc"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Die erste Datei ist Version A, die zweite Version B. Es wird noch nichts verarbeitet.",
                        en: "The first file is version A and the second is version B. Nothing is processed yet."
                    ))
                    if selectedURLs.count == 2 {
                        Text("A: \(selectedURLs[0].lastPathComponent)\nB: \(selectedURLs[1].lastPathComponent)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(4)
                    }
                    Text(model.text(
                        de: "Nur auslesbarer Text wird auf Wortebene verglichen. Layout, Schrift, Formatierung und Bilder sind ausgeschlossen. Bild-Scans brauchen vorher OCR. Zusammen höchstens 150 MB.",
                        en: "Only readable text is compared at word level. Layout, fonts, formatting, and images are excluded. Image-only scans need OCR first. Up to 150 MB combined."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Bericht", en: "Report")) {
                    Picker(model.text(de: "Ansicht", en: "View"), selection: $reportStyle) {
                        Text(model.text(de: "Inline", en: "Inline")).tag(NativePDFComparisonReportStyle.inline)
                        Text(model.text(de: "Geteilt", en: "Split")).tag(NativePDFComparisonReportStyle.split)
                    }
                    .pickerStyle(.segmented)
                    Text(model.text(
                        de: "Entferntes wird mit [- -], Hinzugefügtes mit [+ +] markiert. Der exportierbare Bericht ist auf 4 MB begrenzt und kennzeichnet eine Kürzung.",
                        en: "Removed text is marked with [- -], added text with [+ +]. The exportable report is capped at 4 MB and marks any truncation."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { comparePDFs() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Text wird verglichen …", en: "Comparing text …"))
                        }
                    } else {
                        Label(model.text(de: "PDF-Text lokal vergleichen", en: "Compare PDF text locally"), systemImage: "text.badge.checkmark")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURLs.count != 2 || isProcessing)

                if let result {
                    ResultCard {
                        Text(result.comparison.isIdentical
                             ? model.text(de: "Text ist identisch", en: "Text is identical")
                             : model.text(de: "Textunterschiede gefunden", en: "Text differences found"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.comparison.addedBlockCount) hinzugefügt · \(result.comparison.removedBlockCount) entfernt",
                            en: "\(result.comparison.addedBlockCount) added · \(result.comparison.removedBlockCount) removed"
                        ))
                        .font(.subheadline.monospacedDigit())
                        if result.comparison.containsCoarsenedRegions {
                            Text(model.text(
                                de: "Sehr große vollständig geänderte Bereiche wurden als zusammenhängende Blöcke dargestellt.",
                                en: "Very large wholly changed regions were represented as contiguous blocks."
                            ))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        Text(result.preview)
                            .font(.body.monospaced())
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityLabel(model.text(de: "Vorschau des Textvergleichs", en: "Text comparison preview"))
                        if result.preview.count >= 30_000 || result.reportWasTruncated {
                            Text(model.text(
                                de: result.reportWasTruncated
                                    ? "Der TXT-Bericht wurde am lokalen 4-MB-Limit gekürzt."
                                    : "Nur die Bildschirmvorschau ist gekürzt; der TXT-Bericht enthält den vollständigen Vergleich.",
                                en: result.reportWasTruncated
                                    ? "The TXT report was truncated at the local 4 MB limit."
                                    : "Only the on-screen preview is shortened; the TXT report contains the complete comparison."
                            ))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        Text(pdfAdvancedFormattedBytes(UInt64(result.reportByteCount)))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                        ShareLink(
                            item: PlainTextResultArtifact(url: result.reportURL),
                            preview: SharePreview(Text(result.reportURL.lastPathComponent))
                        ) {
                            Label(model.text(de: "TXT-Bericht teilen oder sichern", en: "Share or save TXT report"), systemImage: "square.and.arrow.up")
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.pdf], allowsMultipleSelection: true) { selection in
            switch selection {
            case let .success(urls):
                guard urls.count == 2 else {
                    errorMessage = model.text(de: "Wähle genau zwei PDFs.", en: "Choose exactly two PDFs.")
                    return
                }
                cancelProcessing()
                clearResult()
                selectedURLs = urls
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: reportStyle) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private func comparePDFs() {
        guard selectedURLs.count == 2 else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sourceURLs = selectedURLs
        let selectedStyle = reportStyle
        let reportLanguage: NativePDFTextLanguage = model.isGerman ? .de : .en
        processingTask = Task { @MainActor in
            var pendingURL: URL?
            var handedOff = false
            defer {
                if !handedOff, let pendingURL { TemporaryFiles.remove(pendingURL) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let comparison = try await NativePDFProcessor.compareSearchableText(sourceURLs[0], sourceURLs[1])
                try Task.checkCancellation()
                let report = try await NativePDFComparisonReportBuilder.make(
                    from: comparison,
                    style: selectedStyle,
                    language: reportLanguage
                )
                try Task.checkCancellation()
                pendingURL = try TemporaryFiles.write(
                    Data(report.text.utf8),
                    filename: "without-pdf-text-comparison.txt"
                )
                guard activeRequestID == requestID, let pendingURL else { return }
                result = Output(
                    comparison: comparison,
                    reportURL: pendingURL,
                    preview: String(report.text.prefix(30_000)),
                    reportWasTruncated: report.wasTruncated,
                    reportByteCount: report.byteCount
                )
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = pdfAdvancedErrorText(error, model: model) }
            }
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { TemporaryFiles.remove(result.reportURL) }
        result = nil
    }
}

struct PDFPagesToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var pageCount: Int?
    @State private var pagePlan = ""
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isInspecting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var planIsFocused: Bool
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
                            selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Text(model.text(
                        de: "Höchstens 150 MB und 10.000 Seiten. Das Original bleibt unverändert.",
                        en: "Up to 150 MB and 10,000 pages. The original remains unchanged."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isInspecting || isProcessing)

                Button { loadPagePlan() } label: {
                    if isInspecting {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Seiten werden gelesen …", en: "Reading pages …"))
                        }
                    } else {
                        Label(model.text(de: "Seitenliste lokal laden", en: "Load page list locally"), systemImage: "list.number")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isInspecting || isProcessing)

                if let pageCount {
                    ToolFormSection(title: model.text(de: "Seitenplan", en: "Page plan")) {
                        Text(model.text(
                            de: "\(pageCount) Seiten erkannt. Schreibe die Quellseiten in der gewünschten Reihenfolge, zum Beispiel: 3r90, 1, 2r270. r90/r180/r270 dreht im Uhrzeigersinn; ausgelassene Seiten werden gelöscht.",
                            en: "\(pageCount) pages found. Enter source pages in the desired order, for example: 3r90, 1, 2r270. r90/r180/r270 rotates clockwise; omitted pages are deleted."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        TextEditor(text: $pagePlan)
                            .font(.body.monospaced())
                            .frame(minHeight: 120)
                            .padding(8)
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.primary.opacity(0.25)))
                            .accessibilityLabel(model.text(de: "Seitenplan", en: "Page plan"))
                            .accessibilityHint(model.text(
                                de: "Kommagetrennte Seitenzahlen in Ausgabe-Reihenfolge; ein r und 90, 180 oder 270 dreht eine Seite.",
                                en: "Comma-separated page numbers in output order; r followed by 90, 180, or 270 rotates a page."
                            ))
                            .accessibilityFocused($planIsFocused)
                        Text("\(pagePlan.count) / \(NativePDFPagePlanParser.maximumCharacters)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                        Text(model.text(
                            de: "Diese native Version nutzt bewusst einen barrierefreien Textplan statt einer nicht vorhandenen Drag-Vorschau. Seiten können neu sortiert, gedreht und durch Auslassen gelöscht, aber nicht dupliziert werden.",
                            en: "This native version deliberately uses an accessible text plan instead of pretending to offer a drag preview. Pages can be reordered, rotated, and deleted by omission, but not duplicated."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }
                    .disabled(isInspecting || isProcessing)
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                if pageCount != nil {
                    Button { applyPagePlan() } label: {
                        if isProcessing {
                            HStack {
                                ProgressView().tint(PlatformSupport.backgroundColor)
                                Text(model.text(de: "Neue PDF wird erstellt …", en: "Creating new PDF …"))
                            }
                        } else {
                            Label(model.text(de: "Seitenplan lokal anwenden", en: "Apply page plan locally"), systemImage: "arrow.triangle.2.circlepath.doc.on.clipboard")
                        }
                    }
                    .buttonStyle(PrimaryActionButtonStyle())
                    .disabled(pagePlan.isEmpty || pagePlan.count > NativePDFPagePlanParser.maximumCharacters || isInspecting || isProcessing)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "Neu geordnete PDF bereit", en: "Organized PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? 0) Seite(n) · \(pdfAdvancedFormattedBytes(result.byteCount))",
                            en: "\(result.pageCount ?? 0) page(s) · \(pdfAdvancedFormattedBytes(result.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(item: PDFAdvancedResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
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
                cancelWork()
                clearResult()
                selectedURL = url
                pageCount = nil
                pagePlan = ""
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: pagePlan) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelWork(); clearResult() }
    }

    private func loadPagePlan() {
        guard let selectedURL else { return }
        cancelWork()
        clearResult()
        pageCount = nil
        pagePlan = ""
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
                let count = try await NativePDFProcessor.inspectPageCount(selectedURL)
                let identity = try NativePDFPagePlanParser.identityPlan(pageCount: count)
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                pageCount = count
                pagePlan = identity
                planIsFocused = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = pdfAdvancedErrorText(error, model: model) }
            }
        }
    }

    private func applyPagePlan() {
        guard let selectedURL, let pageCount else { return }
        cancelWork()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let requestedPlan = pagePlan
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFProcessor.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let edits = try NativePDFPagePlanParser.parse(requestedPlan, pageCount: pageCount)
                pending = try await NativePDFProcessor.editPages(selectedURL, plan: edits)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = pdfAdvancedErrorText(error, model: model) }
            }
        }
    }

    private func cancelWork() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isInspecting = false
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativePDFProcessor.removeOutput(containing: result.url) }
        result = nil
    }
}

struct PDFWatermarkToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var watermarkText = ""
    @State private var position: NativePDFWatermarkPosition
    @State private var opacityPercent: Double
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _position = State(
            initialValue: NativePDFWatermarkPosition(rawValue: launchParameters["position"] ?? "") ?? .diagonal
        )
        let requestedOpacity = launchParameters["opacity"].flatMap(Double.init) ?? 25
        _opacityPercent = State(initialValue: min(100, max(0, requestedOpacity)))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
                    Button { isImporting = true } label: {
                        Label(selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"), systemImage: "doc.badge.plus")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Text(model.text(
                        de: "Höchstens 150 MB und 10.000 Seiten. Passwortgeschützte PDFs werden nicht unterstützt.",
                        en: "Up to 150 MB and 10,000 pages. Password-protected PDFs are not supported."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Wasserzeichen", en: "Watermark")) {
                    TextField(model.text(de: "Text", en: "Text"), text: $watermarkText, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                    Text("\(watermarkText.count) / \(NativePDFLimits.maximumWatermarkCharacters)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Picker(model.text(de: "Position", en: "Position"), selection: $position) {
                        Text(model.text(de: "Diagonal mittig", en: "Diagonal centre")).tag(NativePDFWatermarkPosition.diagonal)
                        Text(model.text(de: "Unten rechts", en: "Bottom right")).tag(NativePDFWatermarkPosition.bottomRight)
                    }
                    Slider(value: $opacityPercent, in: 0...100, step: 1) {
                        Text(model.text(de: "Deckkraft", en: "Opacity"))
                    } minimumValueLabel: {
                        Text("0 %")
                    } maximumValueLabel: {
                        Text("100 %")
                    }
                    Text(model.text(de: "Deckkraft: \(Int(opacityPercent)) %", en: "Opacity: \(Int(opacityPercent))%"))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Text(model.text(
                        de: "Das sichtbare Vektor-Wasserzeichen wird auf jede Seite gesetzt; es ist kein Kopierschutz. Druckbare Anmerkungen und Formularfelder können statisch abgeflacht werden. Nicht druckbare interaktive Elemente werden nicht übernommen.",
                        en: "The visible vector watermark is added to every page; it is not copy protection. Printable annotations and form fields may be flattened into static content. Non-printing interactive elements are not retained."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { addWatermark() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Wasserzeichen wird gesetzt …", en: "Adding watermark …"))
                        }
                    } else {
                        Label(model.text(de: "Wasserzeichen lokal setzen", en: "Add watermark locally"), systemImage: "character.cursor.ibeam")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(
                    selectedURL == nil
                        || watermarkText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || watermarkText.count > NativePDFLimits.maximumWatermarkCharacters
                        || isProcessing
                )

                if let result {
                    ResultCard {
                        Text(model.text(de: "PDF mit Wasserzeichen bereit", en: "Watermarked PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? 0) Seite(n) · \(pdfAdvancedFormattedBytes(result.byteCount))",
                            en: "\(result.pageCount ?? 0) page(s) · \(pdfAdvancedFormattedBytes(result.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(item: PDFAdvancedResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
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
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: watermarkText) { _, _ in clearResult() }
        .onChange(of: position) { _, _ in clearResult() }
        .onChange(of: opacityPercent) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private func addWatermark() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let options = NativePDFWatermarkOptions(
            text: watermarkText,
            position: position,
            opacityPercent: Int(opacityPercent)
        )
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFProcessor.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFProcessor.addWatermark(selectedURL, options: options)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = pdfAdvancedErrorText(error, model: model) }
            }
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativePDFProcessor.removeOutput(containing: result.url) }
        result = nil
    }
}

struct PDFNumbersToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var position: NativePDFPageNumberPosition
    @State private var startNumberText: String
    @State private var style: NativePDFPageNumberStyle
    @State private var language: NativePDFTextLanguage
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _position = State(
            initialValue: NativePDFPageNumberPosition(rawValue: launchParameters["position"] ?? "") ?? .bottomCenter
        )
        let requestedStart = launchParameters["start"].flatMap(Int.init).flatMap { $0 >= 1 ? $0 : nil } ?? 1
        _startNumberText = State(initialValue: String(requestedStart))
        _style = State(
            initialValue: NativePDFPageNumberStyle(rawValue: launchParameters["format"] ?? "") ?? .plain
        )
        _language = State(
            initialValue: Locale.current.language.languageCode?.identifier.lowercased().hasPrefix("de") == true ? .de : .en
        )
    }

    private var startNumber: Int? {
        let value = startNumberText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty,
              value.count <= 19,
              value.utf8.allSatisfy({ (48...57).contains($0) }),
              let number = Int(value),
              number >= 1 else { return nil }
        return number
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
                    Button { isImporting = true } label: {
                        Label(selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"), systemImage: "doc.badge.plus")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Text(model.text(
                        de: "Höchstens 150 MB und 10.000 Seiten. Passwortgeschützte PDFs werden nicht unterstützt.",
                        en: "Up to 150 MB and 10,000 pages. Password-protected PDFs are not supported."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Nummerierung", en: "Numbering")) {
                    Picker(model.text(de: "Position", en: "Position"), selection: $position) {
                        Text(model.text(de: "Unten mittig", en: "Bottom centre")).tag(NativePDFPageNumberPosition.bottomCenter)
                        Text(model.text(de: "Unten rechts", en: "Bottom right")).tag(NativePDFPageNumberPosition.bottomRight)
                    }
                    TextField(model.text(de: "Startnummer", en: "Starting number"), text: $startNumberText)
                        .textFieldStyle(.roundedBorder)
                        .withoutNumberKeyboard()
                    Picker(model.text(de: "Darstellung", en: "Style"), selection: $style) {
                        Text(model.text(de: "Nur Zahl", en: "Number only")).tag(NativePDFPageNumberStyle.plain)
                        Text(model.text(de: "Seite X von N", en: "Page X of N")).tag(NativePDFPageNumberStyle.pageOfTotal)
                    }
                    if style == .pageOfTotal {
                        Picker(model.text(de: "Beschriftung", en: "Label language"), selection: $language) {
                            Text("Deutsch").tag(NativePDFTextLanguage.de)
                            Text("English").tag(NativePDFTextLanguage.en)
                        }
                    }
                    Text(model.text(
                        de: "Die Seitenzahlen werden als statischer Vektortext ergänzt. Druckbare Anmerkungen und Formularfelder können abgeflacht werden; nicht druckbare interaktive Elemente werden nicht übernommen.",
                        en: "Page numbers are added as static vector text. Printable annotations and form fields may be flattened; non-printing interactive elements are not retained."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { addNumbers() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Seitenzahlen werden ergänzt …", en: "Adding page numbers …"))
                        }
                    } else {
                        Label(model.text(de: "Seitenzahlen lokal ergänzen", en: "Add page numbers locally"), systemImage: "number.square")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || startNumber == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Nummerierte PDF bereit", en: "Numbered PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? 0) Seite(n) · \(pdfAdvancedFormattedBytes(result.byteCount))",
                            en: "\(result.pageCount ?? 0) page(s) · \(pdfAdvancedFormattedBytes(result.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(item: PDFAdvancedResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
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
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: position) { _, _ in clearResult() }
        .onChange(of: startNumberText) { _, _ in clearResult() }
        .onChange(of: style) { _, _ in clearResult() }
        .onChange(of: language) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private func addNumbers() {
        guard let selectedURL, let startNumber else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let options = NativePDFPageNumberOptions(
            position: position,
            startNumber: startNumber,
            style: style,
            language: language
        )
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFProcessor.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFProcessor.addPageNumbers(selectedURL, options: options)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = pdfAdvancedErrorText(error, model: model) }
            }
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativePDFProcessor.removeOutput(containing: result.url) }
        result = nil
    }
}

struct PDFMetadataToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var removeDocumentInformation: Bool
    @State private var title = ""
    @State private var author = ""
    @State private var subject = ""
    @State private var keywords = ""
    @State private var hasLoadedInformation = false
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isReading = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _removeDocumentInformation = State(
            initialValue: ["1", "true", "yes"].contains((launchParameters["remove_all"] ?? "").lowercased())
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
                    Button { isImporting = true } label: {
                        Label(selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"), systemImage: "doc.badge.plus")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Text(model.text(
                        de: "Höchstens 150 MB und 10.000 Seiten. Passwortgeschützte PDFs werden nicht unterstützt.",
                        en: "Up to 150 MB and 10,000 pages. Password-protected PDFs are not supported."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isReading || isProcessing)

                Button { readInformation() } label: {
                    if isReading {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Dokumentinfo wird gelesen …", en: "Reading document information …"))
                        }
                    } else {
                        Label(model.text(de: "Dokumentinfo lokal laden", en: "Load document information locally"), systemImage: "doc.text.magnifyingglass")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isReading || isProcessing)

                ToolFormSection(title: model.text(de: "Ändern oder entfernen", en: "Edit or remove")) {
                    Toggle(model.text(de: "Dokumentinfo entfernen", en: "Remove document information"), isOn: $removeDocumentInformation)
                    if !removeDocumentInformation {
                        TextField(model.text(de: "Titel", en: "Title"), text: $title)
                            .textFieldStyle(.roundedBorder)
                        TextField(model.text(de: "Autor:in", en: "Author"), text: $author)
                            .textFieldStyle(.roundedBorder)
                        TextField(model.text(de: "Betreff", en: "Subject"), text: $subject)
                            .textFieldStyle(.roundedBorder)
                        TextField(model.text(de: "Schlagwörter, durch Kommas getrennt", en: "Keywords, separated by commas"), text: $keywords, axis: .vertical)
                            .textFieldStyle(.roundedBorder)
                        Text(model.text(
                            de: "Je Feld höchstens \(NativePDFLimits.maximumMetadataValueCharacters) Zeichen und höchstens \(NativePDFLimits.maximumMetadataKeywords) Schlagwörter.",
                            en: "Up to \(NativePDFLimits.maximumMetadataValueCharacters) characters per field and \(NativePDFLimits.maximumMetadataKeywords) keywords."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        if !hasLoadedInformation {
                            Text(model.text(
                                de: "Lade zuerst die bestehende Dokumentinfo, damit leere Felder nicht unbeabsichtigt entfernt werden.",
                                en: "Load the existing document information first so empty fields are not removed unintentionally."
                            ))
                            .font(.caption.weight(.medium))
                        }
                    }
                    Text(model.text(
                        de: "„Entfernen“ leert nur das PDF-Dokumentinfo-Wörterbuch. XMP-Metadaten, Anhänge, Kommentare, versteckte Inhalte und forensisch wiederherstellbare Daten werden nicht geprüft oder garantiert entfernt.",
                        en: "“Remove” clears only the PDF document-information dictionary. XMP metadata, attachments, comments, hidden content, and forensically recoverable data are not inspected or guaranteed to be removed."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isReading || isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { saveInformation() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Neue PDF wird erstellt …", en: "Creating new PDF …"))
                        }
                    } else {
                        Label(
                            removeDocumentInformation
                                ? model.text(de: "Dokumentinfo lokal entfernen", en: "Remove document information locally")
                                : model.text(de: "Dokumentinfo lokal speichern", en: "Save document information locally"),
                            systemImage: removeDocumentInformation ? "eraser" : "square.and.arrow.down"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(
                    selectedURL == nil
                        || (!removeDocumentInformation && !hasLoadedInformation)
                        || isReading
                        || isProcessing
                )

                if let result {
                    ResultCard {
                        Text(removeDocumentInformation
                             ? model.text(de: "PDF-Dokumentinfo entfernt", en: "PDF document information removed")
                             : model.text(de: "PDF-Dokumentinfo aktualisiert", en: "PDF document information updated"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? 0) Seite(n) · \(pdfAdvancedFormattedBytes(result.byteCount))",
                            en: "\(result.pageCount ?? 0) page(s) · \(pdfAdvancedFormattedBytes(result.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(item: PDFAdvancedResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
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
                cancelWork()
                clearResult()
                selectedURL = url
                clearInformation()
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: removeDocumentInformation) { _, _ in clearResult() }
        .onChange(of: title) { _, _ in clearResult() }
        .onChange(of: author) { _, _ in clearResult() }
        .onChange(of: subject) { _, _ in clearResult() }
        .onChange(of: keywords) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelWork(); clearResult() }
    }

    private func readInformation() {
        guard let selectedURL else { return }
        cancelWork()
        clearResult()
        clearInformation()
        errorMessage = nil
        isReading = true
        let requestID = UUID()
        activeRequestID = requestID
        processingTask = Task { @MainActor in
            defer {
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isReading = false
                }
            }
            do {
                let fields = try await NativePDFProcessor.readMetadata(selectedURL)
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                title = fields.title
                author = fields.author
                subject = fields.subject
                keywords = fields.keywords.joined(separator: ", ")
                hasLoadedInformation = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = pdfAdvancedErrorText(error, model: model) }
            }
        }
    }

    private func saveInformation() {
        guard let selectedURL else { return }
        let update: NativePDFMetadataUpdate
        if removeDocumentInformation {
            update = .removeDocumentInformation
        } else {
            do {
                update = .replace(try metadataFields())
            } catch {
                errorMessage = pdfAdvancedErrorText(error, model: model)
                return
            }
        }

        cancelWork()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFProcessor.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFProcessor.editMetadata(selectedURL, update: update)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = pdfAdvancedErrorText(error, model: model) }
            }
        }
    }

    private func metadataFields() throws -> NativePDFMetadataFields {
        let values = [title, author, subject]
        guard values.allSatisfy({ $0.count <= NativePDFLimits.maximumMetadataValueCharacters }) else {
            throw NativePDFProcessingError.invalidMetadata
        }
        let parsedKeywords = keywords
            .split(whereSeparator: { $0 == "," || $0 == ";" || $0.isNewline })
            .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard parsedKeywords.count <= NativePDFLimits.maximumMetadataKeywords,
              parsedKeywords.allSatisfy({ $0.count <= NativePDFLimits.maximumMetadataValueCharacters }) else {
            throw NativePDFProcessingError.invalidMetadata
        }
        return NativePDFMetadataFields(
            title: title,
            author: author,
            subject: subject,
            keywords: parsedKeywords
        )
    }

    private func cancelWork() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isReading = false
        isProcessing = false
    }

    private func clearInformation() {
        title = ""
        author = ""
        subject = ""
        keywords = ""
        hasLoadedInformation = false
    }

    private func clearResult() {
        if let result { NativePDFProcessor.removeOutput(containing: result.url) }
        result = nil
    }
}

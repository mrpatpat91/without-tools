import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct FileDiffTextArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .plainText) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// A native, text-only interpretation of catalog `diff`. DOCX is deliberately
/// excluded: safely unpacking and parsing its ZIP/XML relationship graph would
/// be a separate processor, not an honest extension of plain-text comparison.
struct FileDiffToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
    @State private var reportStyle: NativeFileDiffReportStyle
    @State private var result: NativeFileDiffResult?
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
            initialValue: NativeFileDiffReportStyle(rawValue: launchParameters["view"] ?? "") ?? .inline
        )
        // Every other untrusted launch value is ignored. File importing and
        // comparison require the explicit visible actions below.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                nativeHeader
                sourceSection
                styleSection

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { compare() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Text wird lokal verglichen …", en: "Comparing text locally …"))
                        }
                    } else {
                        Label(model.text(de: "Dateitext lokal vergleichen", en: "Compare file text locally"), systemImage: "text.badge.checkmark")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURLs.count != 2 || isProcessing)
                .accessibilityHint(model.text(
                    de: "Startet erst jetzt den lokalen Vergleich der sichtbaren Dateien.",
                    en: "Starts local comparison of the visible files only now."
                ))

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark")
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    resultCard(result)
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
        .fileImporter(
            isPresented: $isImporting,
            allowedContentTypes: [.text, .pdf],
            allowsMultipleSelection: true
        ) { selection in
            switch selection {
            case let .success(urls):
                guard urls.count == 2 else {
                    errorMessage = model.text(de: "Wähle genau zwei unterstützte Dateien.", en: "Choose exactly two supported files.")
                    return
                }
                cancelProcessing()
                clearResult()
                selectedURLs = urls
                errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Die Dateien konnten nicht ausgewählt werden. Versuche es erneut.",
                    en: "The files could not be selected. Try again."
                )
            }
        }
        .onChange(of: reportStyle) { _, _ in invalidateResultForChangedOptions() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private var nativeHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
                .font(.largeTitle.bold())
                .accessibilityAddTraits(.isHeader)
            Text(model.text(
                de: "Zwei lokale UTF-8-Textdateien oder durchsuchbare PDFs Wort für Wort vergleichen.",
                en: "Compare two local UTF-8 text files or searchable PDFs word by word."
            ))
            .foregroundStyle(.secondary)
            Label(model.text(de: "Lokal auf diesem Gerät", en: "Local on this device"), systemImage: "lock.shield")
                .font(.subheadline.weight(.medium))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var sourceSection: some View {
        ToolFormSection(title: model.text(de: "1. Zwei Dateien", en: "1. Two files")) {
            Button { isImporting = true } label: {
                Label(
                    selectedURLs.count == 2
                        ? model.text(de: "2 Dateien gewählt", en: "2 files selected")
                        : model.text(de: "Zwei Dateien aus Dateien wählen", en: "Choose two files from Files"),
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
                de: "Nativ unterstützt: UTF-8-Text (z. B. TXT, Markdown, CSV, JSON, XML) und durchsuchbare PDFs. Kein DOCX, keine Binärdiff- oder Layoutansicht. Bildscans benötigen vorher OCR.",
                en: "Native support: UTF-8 text (such as TXT, Markdown, CSV, JSON, XML) and searchable PDFs. No DOCX, binary diff, or layout view. Image-only scans need OCR first."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
            Text(model.text(
                de: "Höchstens 100 MB pro Datei und 200 MB zusammen; Textdateien höchstens 16 MB. Auslesbarer Text ist zusätzlich auf 8 Millionen Zeichen und den sicheren Wortvergleich begrenzt.",
                en: "Up to 100 MB per file and 200 MB combined; plain-text files up to 16 MB. Readable text is also limited to 8 million characters and the safe word-comparison limit."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var styleSection: some View {
        ToolFormSection(title: model.text(de: "2. Bericht", en: "2. Report")) {
            Picker(model.text(de: "Ansicht", en: "View"), selection: $reportStyle) {
                Text(model.text(de: "Inline", en: "Inline")).tag(NativeFileDiffReportStyle.inline)
                Text(model.text(de: "Geteilt", en: "Split")).tag(NativeFileDiffReportStyle.split)
            }
            .pickerStyle(.segmented)
            Text(model.text(
                de: "Entferntes wird mit [- -], Hinzugefügtes mit [+ +] markiert. Der exportierbare TXT-Bericht ist auf 4 MB begrenzt und kennzeichnet eine Kürzung.",
                en: "Removed text is marked with [- -], added text with [+ +]. The exportable TXT report is capped at 4 MB and marks any truncation."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    @ViewBuilder
    private func resultCard(_ result: NativeFileDiffResult) -> some View {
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
            Text(model.text(
                de: "A: \(formatLabel(result.leftFormat)) · B: \(formatLabel(result.rightFormat)) · Wortebene, ohne Layout oder Formatierung.",
                en: "A: \(formatLabel(result.leftFormat)) · B: \(formatLabel(result.rightFormat)) · word level, without layout or formatting."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
            if result.comparison.containsCoarsenedRegions {
                Text(model.text(
                    de: "Sehr große vollständig geänderte Bereiche wurden als zusammenhängende Blöcke dargestellt.",
                    en: "Very large wholly changed regions were represented as contiguous blocks."
                ))
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            Text(reportPreview(result))
                .font(.body.monospaced())
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityLabel(model.text(de: "Vorschau des Textvergleichs", en: "Text comparison preview"))
            if result.reportByteCount > 30_000 || result.reportWasTruncated {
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
            Text(ByteCountFormatter.string(fromByteCount: Int64(result.reportByteCount), countStyle: .file))
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            ShareLink(
                item: FileDiffTextArtifact(url: result.reportURL),
                preview: SharePreview(Text(result.reportURL.lastPathComponent))
            ) {
                Label(model.text(de: "TXT-Bericht teilen oder sichern", en: "Share or save TXT report"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        }
    }

    private func compare() {
        guard selectedURLs.count == 2 else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sourceURLs = selectedURLs
        let style = reportStyle
        let language: NativeFileDiffLanguage = model.isGerman ? .de : .en
        processingTask = Task { @MainActor in
            var pending: NativeFileDiffResult?
            var handedOff = false
            defer {
                if !handedOff { pending?.remove() }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeFileDiffService.compare(sourceURLs, style: style, language: language)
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

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        result?.remove()
        result = nil
    }

    private func invalidateResultForChangedOptions() {
        cancelProcessing()
        clearResult()
        errorMessage = nil
    }

    private func reportPreview(_ result: NativeFileDiffResult) -> String {
        let data = (try? Data(contentsOf: result.reportURL)) ?? Data()
        return String(decoding: data.prefix(30_000), as: UTF8.self)
    }

    private func formatLabel(_ format: NativeFileDiffInputFormat) -> String {
        switch format {
        case .utf8Text: model.text(de: "UTF-8-Text", en: "UTF-8 text")
        case .pdfText: model.text(de: "PDF-Text", en: "PDF text")
        }
    }

    private func localizedError(_ error: Error) -> String {
        guard let error = error as? NativeFileDiffError else { return error.localizedDescription }
        switch error {
        case .invalidInputCount:
            return model.text(de: "Wähle genau zwei Dateien.", en: "Choose exactly two files.")
        case .unsupportedFormat:
            return model.text(de: "Diese native Version unterstützt nur UTF-8-Text und durchsuchbare PDFs, kein DOCX oder Binärformat.", en: "This native version supports UTF-8 text and searchable PDFs only, not DOCX or binary formats.")
        case let .inputTooLarge(maximumBytes):
            return model.text(de: "Eine Datei überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.", en: "A file exceeds the local \(maximumBytes / 1_048_576) MB limit.")
        case let .totalInputTooLarge(maximumBytes):
            return model.text(de: "Die Dateien überschreiten zusammen das lokale Limit von \(maximumBytes / 1_048_576) MB.", en: "The files exceed the combined local \(maximumBytes / 1_048_576) MB limit.")
        case let .textInputTooLarge(maximumBytes):
            return model.text(de: "Eine Textdatei überschreitet das native Dekodierlimit von \(maximumBytes / 1_048_576) MB.", en: "A text file exceeds the native \(maximumBytes / 1_048_576) MB decoding limit.")
        case .unreadable, .inputChanged:
            return model.text(de: "Eine Datei konnte nicht sicher gelesen werden oder hat sich währenddessen geändert. Wähle sie erneut.", en: "A file could not be read safely or changed while reading. Choose it again.")
        case .unsupportedTextEncoding:
            return model.text(de: "Unterstützt wird nur UTF-8-Text.", en: "Only UTF-8 text is supported.")
        case .invalidPDF, .encryptedPDF, .emptyPDF, .pageLimitExceeded:
            return model.text(de: "Eine PDF ist nicht lesbar, geschützt, leer oder überschreitet das lokale Seitenlimit.", en: "A PDF is unreadable, protected, empty, or exceeds the local page limit.")
        case .noSearchableText:
            return model.text(de: "Eine PDF enthält keinen durchsuchbaren Text. Führe zuerst die Texterkennung aus.", en: "A PDF contains no searchable text. Run text recognition first.")
        case .textLimitExceeded, .comparisonTooLarge:
            return model.text(de: "Der auslesbare Text überschreitet das sichere lokale Vergleichslimit.", en: "The readable text exceeds the safe local comparison limit.")
        case .outputFailed:
            return model.text(de: "Der lokale TXT-Bericht konnte nicht erstellt werden.", en: "The local TXT report could not be created.")
        }
    }
}

import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct PDFAPreparationArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// The UI deliberately calls this an archival candidate, never a compliant PDF/A file.
/// A separate validator remains mandatory before an archive accepts the result.
struct PDFAPreparationToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var acknowledgedLimitations = false
    @State private var result: NativePDFAPreparationResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // URL parameters are intentionally ignored: a user must choose the local file
        // and explicitly start this irreversible preparation operation.
        _ = launchParameters
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "Wichtiger Archivhinweis", en: "Important archival notice")) {
                    Label(
                        model.text(
                            de: "Dies erstellt nur einen PDF/A-2b-Kandidaten: vorbereitet, nicht validiert. Vor einer Archivannahme muss eine externe PDF/A-Prüfung erfolgen.",
                            en: "This creates a PDF/A-2b candidate only: prepared, not validated. An external PDF/A validation is required before archival acceptance."
                        ),
                        systemImage: "exclamationmark.shield"
                    )
                    .font(.headline)

                    Text(model.text(
                        de: "Die PDF wird lokal Seite für Seite als undurchsichtige sRGB-Rasterseite neu aufgebaut. Durchsuchbarer Text, Vektoren, Links, Formulare, Anmerkungen, Signaturen, Ebenen, Anhänge, Tags, Transparenz und Quellmetadaten gehen verloren. Druckbare Anmerkungen werden ausgelassen, nicht abgeflacht.",
                        en: "The PDF is rebuilt locally page by page as opaque sRGB raster pages. Searchable text, vectors, links, forms, annotations, signatures, layers, attachments, tags, transparency, and source metadata are lost. Printable annotations are omitted, not flattened."
                    ))
                    .font(.subheadline)

                    Toggle(
                        model.text(
                            de: "Ich bestätige, dass das Ergebnis nur ein nicht validierter PDF/A-2b-Kandidat ist und eine externe Prüfung braucht.",
                            en: "I confirm that the result is only an unvalidated PDF/A-2b candidate and needs external validation."
                        ),
                        isOn: $acknowledgedLimitations
                    )
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL == nil
                                ? model.text(de: "PDF auswählen", en: "Choose PDF")
                                : model.text(de: "PDF ausgewählt", en: "PDF selected"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Erst die Schaltfläche unten verarbeitet die PDF.",
                        en: "Opens the file picker. Only the button below processes the PDF."
                    ))
                    Text(model.text(
                        de: "Eine ungeschützte PDF bis 150 MB und 1.000 Seiten. Lokal gelten maximal 48 Millionen Rasterpixel und 256 MB Ausgabe.",
                        en: "One unprotected PDF up to 150 MB and 1,000 pages. Local limits are 48 million raster pixels and a 256 MB output."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { prepare() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "PDF/A-Kandidat wird lokal vorbereitet …", en: "Preparing PDF/A candidate locally …"))
                        }
                    } else {
                        Label(model.text(de: "PDF/A-2b-Kandidat lokal vorbereiten", en: "Prepare PDF/A-2b candidate locally"), systemImage: "archivebox")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || !acknowledgedLimitations || isProcessing)
                .accessibilityHint(model.text(
                    de: "Startet erst jetzt die irreversible lokale Rasterisierung und PDF/A-Vorbereitung.",
                    en: "Only now starts irreversible local rasterisation and PDF/A preparation."
                ))

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Vorbereitung abbrechen", en: "Cancel preparation"), systemImage: "xmark.circle")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "PDF/A-2b-Kandidat bereit", en: "PDF/A-2b candidate ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "Vorbereitet, nicht validiert – externe PDF/A-Prüfung erforderlich.",
                            en: "Prepared, not validated – external PDF/A validation required."
                        ))
                        .font(.subheadline.bold())
                        Text(resultSummary(result))
                        .font(.subheadline.monospacedDigit())
                        if result.resolutionWasLimited {
                            Text(model.text(
                                de: "Große Seiten wurden innerhalb der lokalen Pixelgrenze reduziert (mindestens \(Int(result.lowestEffectiveDPI.rounded())) dpi effektiv).",
                                en: "Large pages were reduced within the local pixel limit (at least \(Int(result.lowestEffectiveDPI.rounded())) dpi effective)."
                            ))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        ShareLink(
                            item: PDFAPreparationArtifact(url: result.artifact.url),
                            preview: SharePreview(Text(result.artifact.filename))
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
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.pdf]) { selection in
            switch selection {
            case let .success(url):
                cancelProcessing()
                clearResult()
                selectedURL = url
                acknowledgedLimitations = false
                errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Die PDF-Auswahl konnte nicht abgeschlossen werden.",
                    en: "The PDF selection could not be completed."
                )
            }
        }
        .onChange(of: acknowledgedLimitations) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private func prepare() {
        guard let selectedURL, acknowledgedLimitations else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        processingTask = Task { @MainActor in
            var pending: NativePDFAPreparationResult?
            var handedOff = false
            defer {
                if !handedOff, let pending {
                    NativePDFAPreparationService.removeOutput(containing: pending.artifact.url)
                }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                    processingTask = nil
                }
            }
            do {
                pending = try await NativePDFAPreparationService.prepare(selectedURL)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID {
                    errorMessage = model.text(
                        de: "Der lokale PDF/A-Kandidat konnte nicht vorbereitet werden.",
                        en: "The local PDF/A candidate could not be prepared."
                    )
                }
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
        if let result {
            NativePDFAPreparationService.removeOutput(containing: result.artifact.url)
        }
        result = nil
    }

    private func formattedBytes(_ count: UInt64) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file)
    }

    private func resultSummary(_ result: NativePDFAPreparationResult) -> String {
        let pages = model.text(
            de: result.pageCount == 1 ? "1 Seite" : "\(result.pageCount) Seiten",
            en: result.pageCount == 1 ? "1 page" : "\(result.pageCount) pages"
        )
        return "\(pages) · \(model.text(de: "Ausgabe", en: "output")) \(formattedBytes(result.artifact.byteCount)) · \(model.text(de: "Quelle", en: "source")) \(formattedBytes(result.sourceByteCount))"
    }
}

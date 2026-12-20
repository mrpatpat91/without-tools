import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct PDFRasterCompressArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

struct PDFRasterCompressToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var resolution: NativePDFRasterResolution
    @State private var quality: NativePDFRasterJPEGQuality
    @State private var result: NativePDFRasterCompressionResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // The canonical web parameters describe target-size and semantic-preservation
        // modes that this deliberately narrower native renderer does not implement.
        // All launch parameters are therefore ignored, and processing remains explicit.
        _ = launchParameters
        _resolution = State(initialValue: .standard)
        _quality = State(initialValue: .balanced)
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
                        de: "Öffnet die Dateiauswahl. Die PDF wird erst über die Schaltfläche unten verarbeitet.",
                        en: "Opens the file picker. The PDF is processed only with the action button below."
                    ))
                    Text(model.text(
                        de: "Eine ungeschützte PDF bis 150 MB, höchstens 1.000 Seiten. Jede Seite wird nacheinander gerendert; insgesamt sind 48 Millionen Pixel und eine Ausgabe bis 256 MB erlaubt.",
                        en: "One unprotected PDF up to 150 MB and 1,000 pages. Pages render one at a time; 48 million pixels in total and a 256 MB output are allowed."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Raster-Ausgabe", en: "Raster output")) {
                    Picker(model.text(de: "Auflösung", en: "Resolution"), selection: $resolution) {
                        Text("96 dpi").tag(NativePDFRasterResolution.screen)
                        Text("150 dpi").tag(NativePDFRasterResolution.standard)
                    }
                    .pickerStyle(.segmented)
                    Picker(model.text(de: "JPEG-Qualität", en: "JPEG quality"), selection: $quality) {
                        Text(model.text(de: "Niedrig", en: "Low")).tag(NativePDFRasterJPEGQuality.low)
                        Text(model.text(de: "Ausgewogen", en: "Balanced")).tag(NativePDFRasterJPEGQuality.balanced)
                        Text(model.text(de: "Hoch", en: "High")).tag(NativePDFRasterJPEGQuality.high)
                    }
                    Text(model.text(
                        de: "Die neue PDF enthält nur flache, deckende sRGB-JPEG-Seiten. Durchsuchbarer Text, Links, Formulare, Kommentare, Anmerkungen, Signaturen, Ebenen, Quellmetadaten, Farbprofile, Transparenz, Tags/Barrierefreiheit und genaue Drucktreue bleiben nicht erhalten. Es gibt keine Zielgröße; die Ausgabe kann größer als die Quelle sein. Nicht für archivierte oder unterschriebene Dokumente verwenden.",
                        en: "The new PDF contains only flat, opaque sRGB JPEG pages. Searchable text, links, forms, comments, annotations, signatures, layers, source metadata, colour profiles, transparency, tags/accessibility, and exact print fidelity are not preserved. There is no target size; the output can be larger than the source. Do not use it for archived or signed documents."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { compress() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Raster-PDF wird erstellt …", en: "Creating raster PDF …"))
                        }
                    } else {
                        Label(model.text(de: "Raster-PDF lokal erstellen", en: "Create raster PDF locally"), systemImage: "doc.richtext")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)
                .accessibilityHint(model.text(
                    de: "Startet die irreversible lokale Rasterisierung der gewählten PDF.",
                    en: "Starts irreversible local rasterisation of the selected PDF."
                ))

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark.circle")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "Raster-PDF bereit", en: "Raster PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount) Seite(n) · Ausgabe \(pdfRasterBytes(result.artifact.byteCount)) · Quelle \(pdfRasterBytes(result.sourceByteCount))",
                            en: "\(result.pageCount) page(s) · output \(pdfRasterBytes(result.artifact.byteCount)) · source \(pdfRasterBytes(result.sourceByteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        if result.artifact.byteCount >= result.sourceByteCount {
                            Text(model.text(
                                de: "Die Raster-Ausgabe ist nicht kleiner als die Quelle. Teile sie nur, wenn die flache Darstellung trotzdem benötigt wird.",
                                en: "The raster output is not smaller than the source. Share it only if the flattened representation is still useful."
                            ))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        Text(result.resolutionWasLimited
                            ? model.text(
                                de: "Mindestens \(Int(result.lowestEffectiveDPI.rounded())) dpi effektiv; große Seiten wurden innerhalb der Pixelgrenze reduziert.",
                                en: "At least \(Int(result.lowestEffectiveDPI.rounded())) dpi effective; large pages were reduced within the pixel limit."
                            )
                            : model.text(
                                de: "\(result.requestedDPI) dpi · JPEG-Qualität: \(qualityLabel(result.quality))",
                                en: "\(result.requestedDPI) dpi · JPEG quality: \(qualityLabel(result.quality))"
                            )
                        )
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        ShareLink(item: PDFRasterCompressArtifact(url: result.artifact.url), preview: SharePreview(Text(result.artifact.filename))) {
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
                errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Die PDF-Auswahl konnte nicht abgeschlossen werden.",
                    en: "The PDF selection could not be completed."
                )
            }
        }
        .onChange(of: resolution) { _, _ in clearResult() }
        .onChange(of: quality) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private func compress() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let options = NativePDFRasterCompressionOptions(resolution: resolution, quality: quality)
        processingTask = Task { @MainActor in
            var pending: NativePDFRasterCompressionResult?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFRasterCompressionService.removeOutput(containing: pending.artifact.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFRasterCompressionService.compress(selectedURL, options: options)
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

    private func qualityLabel(_ quality: NativePDFRasterJPEGQuality) -> String {
        switch quality {
        case .low: model.text(de: "niedrig", en: "low")
        case .balanced: model.text(de: "ausgewogen", en: "balanced")
        case .high: model.text(de: "hoch", en: "high")
        }
    }

    private func errorText(_ error: Error) -> String {
        guard let error = error as? NativePDFRasterCompressionError else { return model.errorText(for: error) }
        return switch error {
        case .unreadableInput:
            model.text(de: "Wähle eine lesbare PDF-Datei.", en: "Choose a readable PDF file.")
        case let .inputTooLarge(maximumBytes):
            model.text(de: "Die PDF ist größer als das lokale Limit von \(maximumBytes / 1_048_576) MB.", en: "The PDF exceeds the local \(maximumBytes / 1_048_576) MB limit.")
        case .encryptedPDF:
            model.text(de: "Passwortgeschützte PDFs werden nicht unterstützt.", en: "Password-protected PDFs are not supported.")
        case .emptyPDF:
            model.text(de: "Die PDF enthält keine Seiten.", en: "The PDF contains no pages.")
        case let .pageLimitExceeded(maximum):
            model.text(de: "Die PDF überschreitet das lokale Limit von \(maximum) Seiten.", en: "The PDF exceeds the local \(maximum)-page limit.")
        case .invalidPageDimensions, .pagePixelLimitExceeded, .totalPixelLimitExceeded:
            model.text(de: "Die PDF überschreitet die lokalen Seiten-, Pixel- oder Speichergrenzen.", en: "The PDF exceeds the local page, pixel, or memory limits.")
        case let .outputTooLarge(maximumBytes):
            model.text(de: "Die Raster-PDF überschreitet das lokale Ausgabelimit von \(maximumBytes / 1_048_576) MB.", en: "The raster PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit.")
        case .processingFailed:
            model.text(de: "Die lokale Raster-PDF konnte nicht erstellt werden.", en: "The local raster PDF could not be created.")
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativePDFRasterCompressionService.removeOutput(containing: result.artifact.url) }
        result = nil
    }
}

private func pdfRasterBytes(_ count: UInt64) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file)
}

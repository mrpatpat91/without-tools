import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct PDFEmbeddedImageArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .png) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// Native UI for the intentionally small, non-rendering embedded-image contract.
/// The file picker only grants access; extraction never begins until the visible action.
struct PDFEmbeddedImagesToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var result: NativePDFEmbeddedImageResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // This tool has no parameters. Generated catalog filtering silently discards
        // every deep-link key; importing a file still never starts extraction.
        _ = launchParameters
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
                        de: "Öffnet die Dateiauswahl. Erst die Extrahieren-Schaltfläche verarbeitet die PDF lokal.",
                        en: "Opens the file picker. Only the extract button processes the PDF locally."
                    ))
                    Text(model.text(
                        de: "Eine ungeschützte PDF bis 150 MB und 1.000 Seiten. Höchstens 100 Bilder, 4.096 Pixel Kantenlänge, 12 Millionen Pixel pro Bild, 48 Millionen Pixel insgesamt und 256 MB PNG-Ausgabe werden lokal zugelassen.",
                        en: "One unprotected PDF up to 150 MB and 1,000 pages. The local limits are 100 images, a 4,096-pixel edge, 12 million pixels per image, 48 million pixels total, and 256 MB of PNG output."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Unterstützte eingebettete Bilder", en: "Supported embedded images")) {
                    Text(model.text(
                        de: "Es werden echte, eigenständige JPEG-Bildobjekte aus der PDF als PNG gespeichert — keine gerenderten Seiten oder Screenshots. Unterstützt sind nur 8-Bit DeviceRGB- oder DeviceGray-JPEGs ohne Maske, Soft-Maske, Bildmaske, Decode-/DecodeParms-Transform oder anderes Farbprofil.",
                        en: "The app saves real standalone JPEG image objects from the PDF as PNG — never rendered pages or screenshots. Only 8-bit DeviceRGB or DeviceGray JPEGs without a mask, soft mask, image mask, Decode/DecodeParms transform, or other colour profile are supported."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    Text(model.text(
                        de: "Andere Filter (etwa Flate, JPX oder CCITT), CMYK/ICC/Indexed-Farbräume, Transparenzmasken und Bildmasken werden bewusst übersprungen. Verschachtelte Form-XObjects werden mit Tiefen- und Zyklusgrenzen durchsucht.",
                        en: "Other filters (including Flate, JPX, or CCITT), CMYK/ICC/Indexed colour spaces, transparency masks, and image masks are deliberately skipped. Nested Form XObjects are searched with depth and cycle limits."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { extract() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Bilder werden lokal geprüft …", en: "Inspecting images locally …"))
                        }
                    } else {
                        Label(model.text(de: "Kompatible Bilder lokal extrahieren", en: "Extract compatible images locally"), systemImage: "photo.on.rectangle.angled")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)
                .accessibilityHint(model.text(
                    de: "Startet die lokale Suche nach unterstützten eingebetteten Bildobjekten.",
                    en: "Starts the local search for supported embedded image objects."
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
                        Text(model.text(de: "Eingebettete Bilder bereit", en: "Embedded images ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.images.count) PNG-Bild(er) aus \(result.pageCount) PDF-Seite(n)",
                            en: "\(result.images.count) PNG image(s) from \(result.pageCount) PDF page(s)"
                        ))
                        .font(.subheadline.monospacedDigit())
                        if result.skippedMaskedImageCount > 0 || result.skippedUnsupportedImageCount > 0 {
                            Text(skipSummary(result))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        ForEach(result.images) { image in
                            VStack(alignment: .leading, spacing: 8) {
                                Text(model.text(
                                    de: "Bild \(image.id) · PDF-Seite \(image.sourcePageNumber) · \(image.width) × \(image.height) · \(byteText(image.artifact.byteCount))",
                                    en: "Image \(image.id) · PDF page \(image.sourcePageNumber) · \(image.width) × \(image.height) · \(byteText(image.artifact.byteCount))"
                                ))
                                .font(.caption.monospacedDigit())
                                ShareLink(
                                    item: PDFEmbeddedImageArtifact(url: image.artifact.url),
                                    preview: SharePreview(Text(image.artifact.filename))
                                ) {
                                    Label(model.text(de: "PNG teilen oder sichern", en: "Share or save PNG"), systemImage: "square.and.arrow.up")
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.bordered)
                            }
                            .padding(.top, 4)
                        }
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
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private func extract() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        processingTask = Task { @MainActor in
            var pending: NativePDFEmbeddedImageResult?
            var handedOff = false
            defer {
                if !handedOff, let pending { removeOutputs(pending) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFEmbeddedImageService.extract(selectedURL)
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

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { removeOutputs(result) }
        result = nil
    }

    private func removeOutputs(_ result: NativePDFEmbeddedImageResult) {
        if let first = result.images.first {
            NativePDFEmbeddedImageService.removeOutput(containing: first.artifact.url)
        }
    }

    private func skipSummary(_ result: NativePDFEmbeddedImageResult) -> String {
        let masked = result.skippedMaskedImageCount
        let unsupported = result.skippedUnsupportedImageCount
        return model.text(
            de: "Übersprungen: \(masked) Bild(er) mit Maske und \(unsupported) Bildobjekt(e) mit nicht unterstützter Kodierung oder Farbe. Es wurden keine Seiten gerendert oder verändert.",
            en: "Skipped: \(masked) masked image(s) and \(unsupported) image object(s) with unsupported encoding or colour. No pages were rendered or altered."
        )
    }

    private func byteText(_ bytes: UInt64) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(min(bytes, UInt64(Int64.max))), countStyle: .file)
    }

    private func errorText(_ error: Error) -> String {
        guard let error = error as? NativePDFEmbeddedImageError else { return model.errorText(for: error) }
        return switch error {
        case .unreadableInput:
            model.text(de: "Wähle eine reguläre, lesbare PDF-Datei.", en: "Choose a regular, readable PDF file.")
        case let .inputTooLarge(maximumBytes):
            model.text(de: "Die PDF ist größer als das lokale Limit von \(maximumBytes / 1_048_576) MB.", en: "The PDF exceeds the local \(maximumBytes / 1_048_576) MB limit.")
        case .encryptedPDF:
            model.text(de: "Passwortgeschützte PDFs werden nicht unterstützt.", en: "Password-protected PDFs are not supported.")
        case .emptyPDF:
            model.text(de: "Die PDF enthält keine Seiten.", en: "The PDF contains no pages.")
        case .pageLimitExceeded, .resourceLimitExceeded, .formDepthExceeded, .imageLimitExceeded:
            model.text(de: "Die PDF überschreitet eine lokale Seiten-, Ressourcen-, Verschachtelungs- oder Bildgrenze.", en: "The PDF exceeds a local page, resource, nesting, or image limit.")
        case .imageDimensionsExceeded, .totalPixelLimitExceeded:
            model.text(de: "Ein eingebettetes Bild überschreitet die lokalen Pixel- oder Speichergrenzen.", en: "An embedded image exceeds the local pixel or memory limits.")
        case .noSupportedImages:
            model.text(de: "Diese PDF enthält keine sicher exportierbaren eigenständigen JPEG-Bildobjekte.", en: "This PDF has no safely exportable standalone JPEG image objects.")
        case let .outputTooLarge(maximumBytes):
            model.text(de: "Die PNG-Ausgabe überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.", en: "The PNG output exceeds the local \(maximumBytes / 1_048_576) MB limit.")
        case .processingFailed:
            model.text(de: "Die lokale Bildextraktion konnte nicht abgeschlossen werden.", en: "The local image extraction could not be completed.")
        }
    }
}

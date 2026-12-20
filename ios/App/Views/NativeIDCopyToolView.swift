import CoreTransferable
import Foundation
import PDFKit
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct IDCopyPDFArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// Native-only scope: creates an A4 layout from supplied front/back images.
/// It intentionally does not offer the web tool's crop/redaction/JPG workflow
/// until those destructive editing semantics have independent native coverage.
struct NativeIDCopyToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var frontURL: URL?
    @State private var backURL: URL?
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImportingFront = false
    @State private var isImportingBack = false
    @State private var isProcessing = false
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
                ToolFormSection(title: model.text(de: "Bilder", en: "Images")) {
                    imagePicker(
                        title: model.text(de: "Vorderseite wählen", en: "Choose front"),
                        filename: frontURL?.lastPathComponent,
                        action: { isImportingFront = true }
                    )
                    imagePicker(
                        title: model.text(de: "Rückseite hinzufügen (optional)", en: "Add back (optional)"),
                        filename: backURL?.lastPathComponent,
                        action: { isImportingBack = true }
                    )
                    if backURL != nil {
                        Button(role: .destructive) { replaceBack(with: nil) } label: {
                            Label(model.text(de: "Rückseite entfernen", en: "Remove back"), systemImage: "xmark.circle")
                        }
                        .buttonStyle(.bordered)
                    }
                    Text(model.text(
                        de: "Ein Bild wird mittig, zwei Bilder werden als Vorder- und Rückseite auf einer A4-Seite angeordnet. Die Rahmen entsprechen nominell dem ID-1-Kartenformat (85,60 × 53,98 mm). Drucker und Druckdialoge können die Seite skalieren; eine physische Druckgröße wird nicht garantiert.",
                        en: "One image is centred; two images are laid out as front and back on one A4 page. Frames use the nominal ID-1 card size (85.60 × 53.98 mm). Printers and print dialogs can scale the page; physical print size is not guaranteed."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Wichtiger Hinweis", en: "Important notice")) {
                    Text(model.text(
                        de: "Diese lokale Funktion prüft weder Identität noch Echtheit, schwärzt nichts und bestätigt keine rechtliche Akzeptanz. Sie erzeugt nur eine neu gerenderte PDF-Kopie ohne Metadaten der Quellbilder. Bei animierten Bildern wird nur das erste Bild verwendet.",
                        en: "This local function does not validate identity or authenticity, redact anything, or confirm legal acceptance. It only makes a newly rendered PDF copy without source-image metadata. Animated images use their first frame."
                    ))
                    .font(.subheadline)
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { createCopy() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "PDF wird erstellt …", en: "Creating PDF …"))
                        }
                    } else {
                        Label(model.text(de: "A4-PDF lokal erstellen", en: "Create A4 PDF locally"), systemImage: "doc.richtext")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(frontURL == nil || isProcessing)

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark")
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "A4-PDF bereit", en: "A4 PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file))
                            .font(.subheadline.monospacedDigit())
                        NativeIDCopyPDFPreview(url: result.url)
                            .frame(height: 360)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .accessibilityLabel(model.text(de: "Vorschau der A4-PDF", en: "A4 PDF preview"))
                        ShareLink(
                            item: IDCopyPDFArtifact(url: result.url),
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
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImportingFront, allowedContentTypes: [.image]) { handleImport($0, isFront: true) }
        .fileImporter(isPresented: $isImportingBack, allowedContentTypes: [.image]) { handleImport($0, isFront: false) }
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    @ViewBuilder
    private func imagePicker(title: String, filename: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: "photo.on.rectangle.angled")
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.bordered)
        .accessibilityHint(model.text(
            de: "Die Datei wird erst nach „A4-PDF lokal erstellen“ verarbeitet.",
            en: "The file is not processed until Create A4 PDF locally is selected."
        ))
        if let filename {
            Text(filename).font(.caption).foregroundStyle(.secondary).lineLimit(2)
        }
    }

    private func handleImport(_ selection: Result<URL, Error>, isFront: Bool) {
        switch selection {
        case let .success(url):
            if isFront { frontURL = url } else { backURL = url }
            cancelProcessing()
            clearResult()
            errorMessage = nil
        case .failure:
            errorMessage = model.text(
                de: "Das Bild konnte nicht ausgewählt werden. Versuche es erneut.",
                en: "The image could not be selected. Try again."
            )
        }
    }

    private func replaceBack(with url: URL?) {
        cancelProcessing()
        clearResult()
        backURL = url
        errorMessage = nil
    }

    private func createCopy() {
        guard let frontURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let selectedBackURL = backURL
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativeIDCopyService.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeIDCopyService.createPDF(frontURL: frontURL, backURL: selectedBackURL)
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
        if let result { NativeIDCopyService.removeOutput(containing: result.url) }
        result = nil
    }

    private func localizedError(_ error: Error) -> String {
        guard let error = error as? NativeIDCopyError else { return model.text(de: "Die lokale A4-PDF konnte nicht erstellt werden.", en: "The local A4 PDF could not be created.") }
        switch error {
        case .missingFront: return model.text(de: "Wähle ein Bild der Vorderseite.", en: "Choose a front image.")
        case let .inputTooLarge(maximum): return model.text(de: "Ein Bild überschreitet das lokale Limit von \(maximum / 1_048_576) MB.", en: "An image exceeds the local \(maximum / 1_048_576) MB limit.")
        case let .totalInputTooLarge(maximum): return model.text(de: "Die Bilder überschreiten zusammen \(maximum / 1_048_576) MB.", en: "The images exceed the combined \(maximum / 1_048_576) MB limit.")
        case .unreadableInput, .unsupportedImage: return model.text(de: "Die gewählte Datei ist kein lesbares Bild auf diesem Gerät.", en: "The selected file is not a readable image on this device.")
        case let .sourcePixelLimitExceeded(maximum): return model.text(de: "Ein Bild überschreitet das lokale Dekodierlimit von \(maximum / 1_000_000) Megapixeln.", en: "An image exceeds the local \(maximum / 1_000_000)-megapixel decode limit.")
        case let .outputTooLarge(maximum): return model.text(de: "Die PDF überschreitet das lokale Limit von \(maximum / 1_048_576) MB.", en: "The PDF exceeds the local \(maximum / 1_048_576) MB limit.")
        case .outputFailed: return model.text(de: "Die lokale A4-PDF konnte nicht erstellt werden.", en: "The local A4 PDF could not be created.")
        }
    }
}

#if os(iOS)
private struct NativeIDCopyPDFPreview: UIViewRepresentable {
    let url: URL
    func makeUIView(context: Context) -> PDFView { configured(PDFView()) }
    func updateUIView(_ view: PDFView, context: Context) { configure(view) }
    private func configured(_ view: PDFView) -> PDFView { configure(view); return view }
    private func configure(_ view: PDFView) {
        view.document = PDFDocument(url: url)
        view.displayMode = .singlePage
        view.autoScales = true
        view.backgroundColor = .white
    }
}
#else
private struct NativeIDCopyPDFPreview: NSViewRepresentable {
    let url: URL
    func makeNSView(context: Context) -> PDFView { configured(PDFView()) }
    func updateNSView(_ view: PDFView, context: Context) { configure(view) }
    private func configured(_ view: PDFView) -> PDFView { configure(view); return view }
    private func configure(_ view: PDFView) {
        view.document = PDFDocument(url: url)
        view.displayMode = .singlePage
        view.autoScales = true
        view.backgroundColor = .white
    }
}
#endif

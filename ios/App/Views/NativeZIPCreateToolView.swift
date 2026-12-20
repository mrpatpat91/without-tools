import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct NativeZIPArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .zip) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// Native scope is intentionally creation-only.  It writes selected regular
/// files as safe, flat STORE entries; it neither reads nor extracts a ZIP.
struct NativeZIPCreateToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
    @State private var result: NativeZIPCreateResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // Launch parameters are intentionally ignored. Selecting files and
        // creating the archive both require visible, explicit user actions.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header
                filesSection
                limitationsSection

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { createArchive() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "ZIP wird lokal erstellt …", en: "Creating ZIP locally …"))
                        }
                    } else {
                        Label(model.text(de: "ZIP lokal erstellen", en: "Create ZIP locally"), systemImage: "archivebox")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURLs.isEmpty || isProcessing)
                .accessibilityHint(model.text(
                    de: "Startet erst jetzt das lokale Lesen und Packen der gewählten Dateien.",
                    en: "Starts reading and packaging the selected files locally only now."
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
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.data], allowsMultipleSelection: true) { selection in
            switch selection {
            case let .success(urls):
                cancelProcessing()
                clearResult()
                selectedURLs = urls
                errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Die Dateien konnten nicht ausgewählt werden.",
                    en: "The files could not be selected."
                )
            }
        }
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
                .font(.largeTitle.bold())
                .accessibilityAddTraits(.isHeader)
            Text(model.text(
                de: "Mehrere lokale Dateien in ein ZIP mit sicheren flachen Dateinamen bündeln.",
                en: "Bundle several local files into a ZIP with safe flat entry names."
            ))
            .foregroundStyle(.secondary)
            Label(model.text(de: "Lokal auf diesem Gerät", en: "Local on this device"), systemImage: "lock.shield")
                .font(.subheadline.weight(.medium))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var filesSection: some View {
        ToolFormSection(title: model.text(de: "1. Dateien", en: "1. Files")) {
            Button { isImporting = true } label: {
                Label(
                    selectedURLs.isEmpty
                        ? model.text(de: "Dateien aus Dateien wählen", en: "Choose files from Files")
                        : model.text(de: "\(selectedURLs.count) Dateien gewählt", en: "\(selectedURLs.count) files selected"),
                    systemImage: "doc.on.doc"
                )
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(model.text(
                de: "Wählt bis zu 20 reguläre Dateien. Sie werden noch nicht verarbeitet.",
                en: "Choose up to 20 regular files. They are not processed yet."
            ))
            if !selectedURLs.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(selectedURLs.enumerated()), id: \.offset) { _, url in
                        Text(safeDisplayName(url.lastPathComponent))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                .accessibilityLabel(model.text(de: "Gewählte Dateien", en: "Selected files"))
            }
            Text(model.text(
                de: "Bis zu 20 Dateien, höchstens 200 MiB je Datei und 500 MiB zusammen. Die ZIP-Ausgabe ist mit ihrem festen ZIP-Overhead auf 500 MiB + 6 KiB begrenzt. Ordner und symbolische Links werden abgewiesen.",
                en: "Up to 20 files, 200 MiB per file, and 500 MiB combined. ZIP output, including its fixed ZIP overhead, is capped at 500 MiB + 6 KiB. Directories and symbolic links are rejected."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var limitationsSection: some View {
        ToolFormSection(title: model.text(de: "Umfang", en: "Scope")) {
            Text(model.text(
                de: "Dieses native Werkzeug erstellt ZIP-Dateien nur mit unveränderten, unkomprimierten Datei-Bytes. Es entpackt oder prüft keine ZIP-Dateien, komprimiert keine Inhalte und erhält keine Ordnerstruktur. Jeder Eintrag erhält einen sicheren flachen Namen; bei kollidierenden Namen bitte vorher umbenennen.",
                en: "This native tool creates ZIP files with unchanged, uncompressed file bytes only. It does not extract or inspect ZIP files, compress content, or retain folder structure. Each entry gets a safe flat name; rename colliding filenames first."
            ))
            .font(.subheadline)
            Text(model.text(
                de: "Das ZIP wird in geschütztem temporärem Speicher erzeugt und beim Verlassen dieser Ansicht oder bei Abbruch entfernt.",
                en: "The ZIP is created in protected temporary storage and removed when leaving this screen or cancelling."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    @ViewBuilder
    private func resultCard(_ result: NativeZIPCreateResult) -> some View {
        ResultCard {
            Text(model.text(de: "ZIP bereit", en: "ZIP ready"))
                .font(.title2.bold())
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($resultIsFocused)
            Text(model.text(
                de: "\(result.entryNames.count) sichere, unkomprimierte Datei-Einträge",
                en: "\(result.entryNames.count) safe, uncompressed file entries"
            ))
            .font(.subheadline)
            Text(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file))
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            ShareLink(item: NativeZIPArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
                Label(model.text(de: "ZIP teilen oder sichern", en: "Share or save ZIP"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        }
    }

    private func createArchive() {
        guard !selectedURLs.isEmpty else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sources = selectedURLs
        processingTask = Task { @MainActor in
            var pending: NativeZIPCreateResult?
            var handedOff = false
            defer {
                if !handedOff { pending?.remove() }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeZIPCreateService.createArchive(from: sources)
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

    private func localizedError(_ error: Error) -> String {
        guard let error = error as? NativeZIPCreateError else {
            return model.text(de: "Das lokale ZIP konnte nicht erstellt werden.", en: "The local ZIP could not be created.")
        }
        switch error {
        case .noFiles: return model.text(de: "Wähle mindestens eine Datei.", en: "Choose at least one file.")
        case let .tooManyFiles(maximum): return model.text(de: "Wähle höchstens \(maximum) Dateien.", en: "Choose at most \(maximum) files.")
        case .duplicateInput: return model.text(de: "Wähle jede Datei nur einmal.", en: "Choose each file only once.")
        case .invalidInputName, .duplicateNormalizedName: return model.text(de: "Ein Dateiname kann nicht sicher ins ZIP übernommen werden. Benenne kollidierende Dateien um und versuche es erneut.", en: "A filename cannot be safely added to the ZIP. Rename colliding files and try again.")
        case .unreadableInput, .symbolicLinkInput: return model.text(de: "Wähle nur lesbare reguläre Dateien, keine Ordner oder symbolischen Links.", en: "Choose readable regular files only, not folders or symbolic links.")
        case let .inputTooLarge(maximum): return model.text(de: "Eine Datei überschreitet das lokale Limit von \(NativeZIPCreateLimits.formattedByteLimit(maximum)).", en: "A file exceeds the local \(NativeZIPCreateLimits.formattedByteLimit(maximum)) limit.")
        case let .totalInputTooLarge(maximum): return model.text(de: "Die Dateien überschreiten zusammen das lokale Limit von \(NativeZIPCreateLimits.formattedByteLimit(maximum)).", en: "The files exceed the combined local \(NativeZIPCreateLimits.formattedByteLimit(maximum)) limit.")
        case .inputChanged: return model.text(de: "Eine Datei hat sich beim Packen geändert. Wähle sie erneut und versuche es erneut.", en: "A file changed while it was being packaged. Choose it again and retry.")
        case let .outputTooLarge(maximum): return model.text(de: "Das ZIP überschreitet das lokale Limit von \(NativeZIPCreateLimits.formattedByteLimit(maximum)).", en: "The ZIP exceeds the local \(NativeZIPCreateLimits.formattedByteLimit(maximum)) limit.")
        case .outputFailed: return model.text(de: "Das lokale ZIP konnte nicht erstellt werden.", en: "The local ZIP could not be created.")
        }
    }

    private func safeDisplayName(_ value: String) -> String {
        let filtered = value.unicodeScalars.filter { scalar in
            scalar.value >= 0x20
                && scalar.value != 0x7F
                && !(0x80...0x9F).contains(scalar.value)
                && scalar.value != 0x061C
                && !(0x200B...0x200F).contains(scalar.value)
                && !(0x202A...0x202E).contains(scalar.value)
                && !(0x2060...0x2064).contains(scalar.value)
                && !(0x2066...0x2069).contains(scalar.value)
                && scalar.value != 0xFEFF
        }
        let result = String(String.UnicodeScalarView(filtered))
        return result.isEmpty ? model.text(de: "Datei", en: "File") : result
    }
}

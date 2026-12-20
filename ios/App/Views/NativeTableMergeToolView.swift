import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct NativeMergedCSVArtifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { SentTransferredFile($0.url) }
    }
}

/// Native scope is CSV concatenation only. Selection never begins processing;
/// each visible file is read only after the explicit merge control is used.
struct NativeTableMergeToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry
    @State private var selectedURLs: [URL] = []
    @State private var result: NativeTableMergeResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // Parameters are ignored. Choosing files and starting a merge both
        // require visible actions in this screen.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header
                filesSection
                scopeSection
                if let errorMessage { ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused) }
                Button { merge() } label: {
                    if isProcessing {
                        HStack { ProgressView().tint(PlatformSupport.backgroundColor); Text(model.text(de: "CSV-Dateien werden lokal zusammengeführt …", en: "Merging CSV files locally …")) }
                    } else {
                        Label(model.text(de: "CSV-Dateien lokal zusammenführen", en: "Merge CSV files locally"), systemImage: "tablecells.badge.ellipsis")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURLs.count < 2 || isProcessing)
                .accessibilityHint(model.text(de: "Startet jetzt das lokale Lesen und Zusammenführen der sichtbaren Dateien.", en: "Starts reading and merging the visible files locally now."))
                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: { Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark") }
                        .buttonStyle(.bordered)
                }
                if let result { resultCard(result); ResultAdView() }
            }
            .padding(24).frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.data], allowsMultipleSelection: true) { selection in
            switch selection {
            case let .success(urls):
                cancelProcessing(); clearResult()
                guard (2...NativeTableMergeLimits.production.maximumFiles).contains(urls.count) else {
                    selectedURLs = []
                    errorMessage = model.text(de: "Wähle 2 bis 20 CSV-Dateien.", en: "Choose 2 to 20 CSV files.")
                    return
                }
                selectedURLs = urls; errorMessage = nil
            case .failure:
                // File-provider descriptions can expose paths or account names.
                errorMessage = model.text(de: "Die Dateiauswahl konnte nicht abgeschlossen werden.", en: "File selection could not be completed.")
            }
        }
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(entry.name.value(languageCode: model.languageCode)).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            Text(model.text(de: "Mehrere kompatible lokale CSV-Dateien in Auswahlreihenfolge aneinanderhängen.", en: "Append several compatible local CSV files in selection order."))
                .foregroundStyle(.secondary)
            Label(model.text(de: "Lokal auf diesem Gerät", en: "Local on this device"), systemImage: "lock.shield")
                .font(.subheadline.weight(.medium))
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var filesSection: some View {
        ToolFormSection(title: model.text(de: "1. CSV-Dateien", en: "1. CSV files")) {
            Button { isImporting = true } label: {
                Label(selectedURLs.isEmpty ? model.text(de: "CSV-Dateien aus Dateien wählen", en: "Choose CSV files from Files") : model.text(de: "\(selectedURLs.count) Dateien gewählt", en: "\(selectedURLs.count) files selected"), systemImage: "doc.on.doc")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(model.text(de: "Wählt 2 bis 20 CSV-Dateien. Sie werden noch nicht gelesen.", en: "Choose 2 to 20 CSV files. They are not read yet."))
            if !selectedURLs.isEmpty {
                ForEach(Array(selectedURLs.enumerated()), id: \.offset) { _, url in
                    Text(safeDisplayName(url.lastPathComponent)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Text(model.text(de: "Jede Datei braucht dieselben eindeutigen Spaltennamen in derselben Reihenfolge. Spalten werden nicht automatisch zugeordnet oder ergänzt.", en: "Every file needs the same unique column names in the same order. Columns are not automatically matched or filled."))
                .font(.caption).foregroundStyle(.secondary)
        }.disabled(isProcessing)
    }

    private var scopeSection: some View {
        ToolFormSection(title: model.text(de: "Umfang und Grenzen", en: "Scope and limits")) {
            Text(model.text(de: "Nativ unterstützt: UTF-8-CSV mit Komma, Semikolon, Tabulator oder senkrechtem Strich; Anführungszeichen und Zeilenumbrüche in Anführungszeichen sind erlaubt. Kein XLSX, keine Tabellenblätter, keine Schema-Umwandlung und kein automatisches Spalten-Mapping.", en: "Native support: UTF-8 CSV with comma, semicolon, tab, or pipe delimiters; quoted fields and quoted line breaks are allowed. No XLSX, worksheets, schema conversion, or automatic column mapping."))
                .font(.subheadline)
            Text(model.text(de: "2 bis 20 Dateien, 16 MB je Datei, 64 MB zusammen, 250.000 Datenzeilen, 128 Spalten, 500.000 Zellen und 80 MB Ausgabe. Formeln werden im Ergebnis mit einem führenden Apostroph neutralisiert; normale endliche vorzeichenbehaftete Zahlen bleiben unverändert.", en: "2 to 20 files, 16 MB each, 64 MB combined, 250,000 data rows, 128 columns, 500,000 cells, and 80 MB output. Formula-looking result cells receive a leading apostrophe; ordinary finite signed numbers remain unchanged."))
                .font(.caption).foregroundStyle(.secondary)
        }.disabled(isProcessing)
    }

    @ViewBuilder private func resultCard(_ result: NativeTableMergeResult) -> some View {
        ResultCard {
            Text(model.text(de: "Zusammengeführte CSV bereit", en: "Merged CSV ready")).font(.title2.bold()).accessibilityAddTraits(.isHeader).accessibilityFocused($resultIsFocused)
            Text(model.text(de: "\(result.fileCount) Dateien · \(result.rowCount) Datenzeilen · \(result.columnCount) Spalten", en: "\(result.fileCount) files · \(result.rowCount) data rows · \(result.columnCount) columns"))
                .font(.subheadline.monospacedDigit())
            Text(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            ShareLink(item: NativeMergedCSVArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
                Label(model.text(de: "CSV teilen oder sichern", en: "Share or save CSV"), systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
            }.buttonStyle(.borderedProminent).tint(.primary)
        }
    }

    private func merge() {
        guard selectedURLs.count >= 2 else { return }
        cancelProcessing(); clearResult(); errorMessage = nil; isProcessing = true
        let requestID = UUID(); activeRequestID = requestID; let inputs = selectedURLs
        processingTask = Task { @MainActor in
            var pending: NativeTableMergeResult?; var handedOff = false
            defer { if !handedOff { pending?.remove() }; if activeRequestID == requestID { activeRequestID = nil; isProcessing = false; processingTask = nil } }
            do {
                pending = try await NativeTableMergeService.merge(inputs)
                try Task.checkCancellation(); guard activeRequestID == requestID, let pending else { return }
                result = pending; handedOff = true
            } catch is CancellationError { return
            } catch { if activeRequestID == requestID { errorMessage = localizedError(error) } }
        }
    }
    private func cancelProcessing() { activeRequestID = nil; processingTask?.cancel(); processingTask = nil; isProcessing = false }
    private func clearResult() { result?.remove(); result = nil }
    private func localizedError(_ error: Error) -> String {
        guard let error = error as? NativeTableMergeError else { return model.text(de: "Die lokale CSV-Zusammenführung konnte nicht abgeschlossen werden.", en: "The local CSV merge could not be completed.") }
        switch error {
        case .noFiles: return model.text(de: "Wähle 2 bis 20 CSV-Dateien.", en: "Choose 2 to 20 CSV files.")
        case let .tooManyFiles(maximum): return model.text(de: "Wähle höchstens \(maximum) CSV-Dateien.", en: "Choose at most \(maximum) CSV files.")
        case .duplicateInput: return model.text(de: "Wähle jede Datei nur einmal.", en: "Choose each file only once.")
        case .unreadableInput, .symbolicLinkInput: return model.text(de: "Wähle nur lesbare reguläre CSV-Dateien, keine Ordner oder symbolischen Links.", en: "Choose readable regular CSV files only, not folders or symbolic links.")
        case .unsupportedEncoding: return model.text(de: "Die lokale Zusammenführung unterstützt nur UTF-8-CSV.", en: "Local merging supports UTF-8 CSV only.")
        case .malformedCSV: return model.text(de: "Eine CSV ist nicht wohlgeformt oder hat uneinheitliche Spalten.", en: "A CSV is malformed or has inconsistent columns.")
        case .missingHeader, .duplicateHeader, .incompatibleHeaders, .headerTooLong: return model.text(de: "Alle CSV-Dateien brauchen identische eindeutige Spaltennamen in derselben Reihenfolge.", en: "All CSV files need identical unique column names in the same order.")
        case let .inputTooLarge(limit), let .totalInputTooLarge(limit), let .outputTooLarge(limit): return model.text(de: "Die Daten überschreiten das lokale Limit von \(limit / 1_048_576) MB.", en: "The data exceed the local \(limit / 1_048_576) MB limit.")
        case let .tooManyRows(limit): return model.text(de: "Die Zusammenführung überschreitet \(limit) Datenzeilen.", en: "The merge exceeds \(limit) data rows.")
        case let .tooManyColumns(limit): return model.text(de: "Eine CSV überschreitet \(limit) Spalten.", en: "A CSV exceeds \(limit) columns.")
        case let .tooManyCells(limit): return model.text(de: "Die Zusammenführung überschreitet \(limit) Datenzellen.", en: "The merge exceeds \(limit) data cells.")
        case let .cellTooLarge(limit), let .recordTooLarge(limit): return model.text(de: "Eine CSV-Zelle oder ein Datensatz überschreitet das lokale Limit von \(limit / 1_024) KB.", en: "A CSV cell or record exceeds the local \(limit / 1_024) KB limit.")
        case .inputChanged: return model.text(de: "Eine Datei hat sich beim Lesen geändert. Wähle sie erneut.", en: "A file changed while it was read. Choose it again.")
        case .outputFailed: return model.text(de: "Die lokale Ausgabe konnte nicht erstellt werden.", en: "The local output could not be created.")
        }
    }

    private func safeDisplayName(_ value: String) -> String {
        let scalars = value.unicodeScalars.filter { scalar in
            scalar.value >= 0x20 && scalar.value != 0x7F && scalar.properties.generalCategory != .format
        }
        return String(String.UnicodeScalarView(scalars)).isEmpty ? model.text(de: "Ausgewählte Datei", en: "Selected file") : String(String.UnicodeScalarView(scalars))
    }
}

import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct NativeTableConvertCSVArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private struct NativeTableConvertJSONArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .json) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// A bounded, native-only CSV/JSON subset for the wider web table converter.
/// Importing selects a file only; conversion requires the explicit button.
struct NativeTableConvertToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var outputFormat: NativeTableConvertFormat = .json
    @State private var result: NativeTableConvertResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // Untrusted web params (including xlsx) are intentionally ignored.
        // The selected local file and visible button are the only inputs that
        // can start processing.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                sourceSection
                destinationSection
                limitsNote

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { convert() } label: {
                    if isProcessing {
                        HStack { ProgressView().tint(PlatformSupport.backgroundColor); Text(model.text(de: "Tabelle wird lokal umgewandelt …", en: "Converting table locally …")) }
                    } else {
                        Label(model.text(de: "Tabelle lokal umwandeln", en: "Convert table locally"), systemImage: "arrow.left.arrow.right")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)
                .accessibilityHint(model.text(de: "Startet die Umwandlung der gewählten Datei erst nach dieser Bestätigung.", en: "Starts converting the selected file only after this confirmation."))

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: { Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark") }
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.commaSeparatedText, .json], allowsMultipleSelection: false) { selection in
            switch selection {
            case let .success(urls):
                guard urls.count == 1, let url = urls.first else {
                    errorMessage = model.text(de: "Wähle genau eine CSV- oder JSON-Datei.", en: "Choose exactly one CSV or JSON file.")
                    return
                }
                cancelProcessing(); clearResult(); selectedURL = url
                outputFormat = url.pathExtension.lowercased() == "json" ? .csv : .json
                errorMessage = nil
            case let .failure(error): errorMessage = error.localizedDescription
            }
        }
        .onChange(of: outputFormat) { _, _ in invalidateResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private var sourceSection: some View {
        ToolFormSection(title: model.text(de: "1. CSV oder JSON", en: "1. CSV or JSON")) {
            Button { isImporting = true } label: {
                Label(selectedURL?.lastPathComponent ?? model.text(de: "Datei aus Dateien wählen", en: "Choose file from Files"), systemImage: "tablecells")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(model.text(de: "Öffnet Dateien. Die Tabelle wird noch nicht gelesen.", en: "Opens Files. The table is not read yet."))
            Text(model.text(
                de: "Nativ unterstützt: UTF-8-CSV mit einer eindeutigen Kopfzeile sowie JSON als Array flacher Objekte mit denselben Schlüsseln. Kein XLSX, keine Tabellenblätter, keine verschachtelten JSON-Werte und keine anderen Zeichensätze.",
                en: "Native support: UTF-8 CSV with one unique header row, and JSON as an array of flat objects with the same keys. No XLSX, worksheets, nested JSON values, or other encodings."
            ))
            .font(.caption).foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var destinationSection: some View {
        ToolFormSection(title: model.text(de: "2. Zielformat", en: "2. Output format")) {
            Picker(model.text(de: "Format", en: "Format"), selection: $outputFormat) {
                Text("JSON").tag(NativeTableConvertFormat.json)
                Text("CSV").tag(NativeTableConvertFormat.csv)
            }
            .pickerStyle(.segmented)
            Text(model.text(
                de: outputFormat == .csv
                    ? "Der CSV-Export nutzt Kommas und CRLF. JSON-Zahlen und boolesche Werte werden als Text geschrieben, null wird leer. Zellen, die Tabellenprogramme als Formel ausführen könnten, erhalten ein führendes Apostroph; normale vorzeichenbehaftete Zahlen bleiben erhalten."
                    : "Der JSON-Export ist ein Array flacher Objekt-Datensätze. CSV-Zellwerte bleiben Text und werden nicht als Zahlen, Datumswerte oder Formeln interpretiert.",
                en: outputFormat == .csv
                    ? "CSV output uses commas and CRLF. JSON numbers and booleans are written as text, and null becomes empty. Cells that spreadsheet apps could execute as formulas receive a leading apostrophe; ordinary signed numbers are kept."
                    : "JSON output is an array of flat object records. CSV cell values remain text; they are not interpreted as numbers, dates, or formulas."
            ))
            .font(.caption).foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var limitsNote: some View {
        Text(model.text(
            de: "Alles bleibt auf diesem Gerät. Die Eingabe ist auf 16 MB, 100.000 Datenzeilen, 128 Spalten, 500.000 Datenzellen, 64 KB pro Zelle und 1 MB pro Datensatz begrenzt. Der Export ist auf 32 MB begrenzt.",
            en: "Everything stays on this device. Input is limited to 16 MB, 100,000 data rows, 128 columns, 500,000 data cells, 64 KB per cell, and 1 MB per record. Output is limited to 32 MB."
        ))
        .font(.footnote).foregroundStyle(.secondary)
    }

    @ViewBuilder
    private func resultCard(_ result: NativeTableConvertResult) -> some View {
        ResultCard {
            Text(model.text(de: "Lokale Umwandlung bereit", en: "Local conversion ready"))
                .font(.title2.bold()).accessibilityAddTraits(.isHeader).accessibilityFocused($resultIsFocused)
            Text(model.text(
                de: "\(result.rowCount) Datenzeilen · \(result.columnCount) Spalten · \(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file))",
                en: "\(result.rowCount) data rows · \(result.columnCount) columns · \(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file))"
            ))
            .font(.subheadline.monospacedDigit())
            Text(model.text(de: "\(formatName(result.inputFormat)) → \(formatName(result.outputFormat)) · nur die native CSV/JSON-Teilmenge.", en: "\(formatName(result.inputFormat)) → \(formatName(result.outputFormat)) · native CSV/JSON subset only."))
                .font(.caption).foregroundStyle(.secondary)
            if result.outputFormat == .csv {
                ShareLink(item: NativeTableConvertCSVArtifact(url: result.url), preview: SharePreview(Text(result.url.lastPathComponent))) {
                    Label(model.text(de: "Datei teilen oder sichern", en: "Share or save file"), systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent).tint(.primary)
            } else {
                ShareLink(item: NativeTableConvertJSONArtifact(url: result.url), preview: SharePreview(Text(result.url.lastPathComponent))) {
                    Label(model.text(de: "Datei teilen oder sichern", en: "Share or save file"), systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent).tint(.primary)
            }
        }
    }

    private func convert() {
        guard let selectedURL else { return }
        cancelProcessing(); clearResult(); errorMessage = nil; isProcessing = true
        let requestID = UUID(); activeRequestID = requestID
        let requestedOutput = outputFormat
        processingTask = Task { @MainActor in
            var pending: NativeTableConvertResult?
            var handedOff = false
            defer {
                if !handedOff { pending?.remove() }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                    processingTask = nil
                }
            }
            do {
                pending = try await NativeTableConvertService.convert(at: selectedURL, outputFormat: requestedOutput)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending; handedOff = true
            } catch is CancellationError {
                return
            } catch {
                guard activeRequestID == requestID else { return }
                errorMessage = localizedError(error)
            }
        }
    }

    private func cancelProcessing() { activeRequestID = nil; processingTask?.cancel(); processingTask = nil; isProcessing = false }
    private func clearResult() { result?.remove(); result = nil }
    private func invalidateResult() { guard !isProcessing else { return }; clearResult(); errorMessage = nil }
    private func formatName(_ format: NativeTableConvertFormat) -> String { format == .csv ? "CSV" : "JSON" }

    private func localizedError(_ error: Error) -> String {
        guard let error = error as? NativeTableConvertError else { return error.localizedDescription }
        switch error {
        case .unreadable:
            return model.text(de: "Die gewählte Tabelle konnte nicht sicher gelesen werden.", en: "The selected table could not be read safely.")
        case let .inputTooLarge(maximumBytes):
            return limitText(de: "Die Eingabe", en: "The input", bytes: maximumBytes)
        case let .outputTooLarge(maximumBytes):
            return limitText(de: "Die Ausgabe", en: "The output", bytes: maximumBytes)
        case .unsupportedEncoding:
            return model.text(de: "Die native Umwandlung unterstützt nur UTF-8-Text.", en: "Native conversion supports UTF-8 text only.")
        case .malformedCSV:
            return model.text(de: "Die CSV ist nicht wohlgeformt oder hat uneinheitliche Spalten.", en: "The CSV is malformed or has inconsistent columns.")
        case .malformedJSON:
            return model.text(de: "Die JSON-Datei ist nicht wohlgeformt.", en: "The JSON file is malformed.")
        case .unsupportedJSONShape:
            return model.text(de: "Verwende ein JSON-Array aus gleich aufgebauten flachen Objekten mit skalaren Werten.", en: "Use a JSON array of equally shaped flat objects with scalar values.")
        case .missingHeader:
            return model.text(de: "Die CSV braucht für jede Spalte einen nicht leeren Namen.", en: "The CSV needs one non-empty name for every column.")
        case let .duplicateHeader(value):
            return model.text(de: "Der Spaltenname „\(value)“ kommt mehrfach vor.", en: "The header “\(value)” occurs more than once.")
        case let .headerTooLong(maximumCharacters):
            return model.text(de: "Ein Spaltenname überschreitet \(maximumCharacters) Zeichen.", en: "A header exceeds \(maximumCharacters) characters.")
        case let .tooManyRows(maximum):
            return model.text(de: "Die Tabelle enthält mehr als \(maximum) Datenzeilen.", en: "The table contains more than \(maximum) data rows.")
        case let .tooManyColumns(maximum):
            return model.text(de: "Die Tabelle enthält mehr als \(maximum) Spalten.", en: "The table contains more than \(maximum) columns.")
        case let .tooManyCells(maximum):
            return model.text(de: "Die Tabelle enthält mehr als \(maximum) Datenzellen.", en: "The table contains more than \(maximum) data cells.")
        case let .cellTooLarge(maximumBytes):
            return model.text(de: "Eine Zelle überschreitet \(maximumBytes / 1_024) KB.", en: "A cell exceeds \(maximumBytes / 1_024) KB.")
        case let .recordTooLarge(maximumBytes):
            return model.text(de: "Ein Datensatz überschreitet \(maximumBytes / 1_024) KB.", en: "A record exceeds \(maximumBytes / 1_024) KB.")
        case .inputChanged:
            return model.text(de: "Die gewählte Datei hat sich während des Lesens geändert. Wähle sie erneut.", en: "The selected file changed while it was being read. Choose it again.")
        case .sameFormat:
            return model.text(de: "Wähle das jeweils andere Zielformat: CSV wird in JSON und JSON in CSV umgewandelt.", en: "Choose the other output format: CSV converts to JSON and JSON converts to CSV.")
        case .outputFailed:
            return model.text(de: "Die lokale Ausgabedatei konnte nicht erstellt werden.", en: "The local output file could not be created.")
        }
    }

    private func limitText(de: String, en: String, bytes: UInt64) -> String {
        let size = ByteCountFormatter.string(fromByteCount: Int64(clamping: bytes), countStyle: .file)
        return model.text(de: "\(de) überschreitet das lokale Limit von \(size).", en: "\(en) exceeds the local \(size) limit.")
    }
}

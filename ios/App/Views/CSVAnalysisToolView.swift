import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct CSVAnalysisTextArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .plainText) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private struct CSVFilteredArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

/// Native CSV analysis is intentionally narrower than the browser's deferred
/// DuckDB concept: UTF-8 CSV only, local summary statistics, a 30-row preview,
/// and an optional text filter exported as a normalised UTF-8 comma CSV.
struct CSVAnalysisToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var delimiter: NativeCSVDelimiter = .automatic
    @State private var filterEnabled = false
    @State private var filterColumn = ""
    @State private var filterContains = ""
    @State private var result: NativeCSVAnalysis?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // The canonical web-only `chart` parameter and every other untrusted
        // launch parameter are deliberately ignored. Importing never analyses
        // a file; only the visible button below starts local processing.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                nativeHeader
                sourceSection
                delimiterSection
                filterSection

                Text(model.text(
                    de: "Alles bleibt auf diesem Gerät. Die Analyse liest höchstens 128 MB, 500.000 Datenzeilen, 256 Spalten und 64 KB pro Zelle. Sie speichert nur Zusammenfassungen und höchstens 30 Vorschauzeilen im Arbeitsspeicher.",
                    en: "Everything stays on this device. Analysis reads at most 128 MB, 500,000 data rows, 256 columns, and 64 KB per cell. It keeps only summaries and at most 30 preview rows in working memory."
                ))
                .font(.footnote)
                .foregroundStyle(.secondary)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { startAnalysis() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "CSV wird lokal analysiert …", en: "Analysing CSV locally …"))
                        }
                    } else {
                        Label(model.text(de: "CSV lokal analysieren", en: "Analyse CSV locally"), systemImage: "chart.bar.doc.horizontal")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)
                .accessibilityHint(model.text(
                    de: "Startet die lokale Analyse der sichtbaren Auswahl erst nach dieser Bestätigung.",
                    en: "Starts local analysis of the visible selection only after this confirmation."
                ))

                if let result {
                    resultCard(result)
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.commaSeparatedText], allowsMultipleSelection: false) { selection in
            switch selection {
            case let .success(urls):
                guard urls.count == 1, let url = urls.first else {
                    errorMessage = model.text(de: "Wähle genau eine CSV-Datei.", en: "Choose exactly one CSV file.")
                    return
                }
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
        .onChange(of: delimiter) { _, _ in invalidateResultForChangedOptions() }
        .onChange(of: filterEnabled) { _, _ in invalidateResultForChangedOptions() }
        .onChange(of: filterColumn) { _, _ in invalidateResultForChangedOptions() }
        .onChange(of: filterContains) { _, _ in invalidateResultForChangedOptions() }
    }

    private var nativeHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(entry.name.value(languageCode: model.languageCode))
                .font(.largeTitle.bold())
                .accessibilityAddTraits(.isHeader)
            Text(model.text(
                de: "Lokale, begrenzte CSV-Übersicht und Textfilterung in Swift. Keine Uploads, keine Datenbank und kein Web-Worker.",
                en: "Local, bounded CSV summary and text filtering in Swift. No uploads, database, or web worker."
            ))
            .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }

    private var sourceSection: some View {
        ToolFormSection(title: model.text(de: "1. CSV-Datei", en: "1. CSV file")) {
            Button { isImporting = true } label: {
                Label(
                    selectedURL?.lastPathComponent ?? model.text(de: "CSV aus Dateien wählen", en: "Choose CSV from Files"),
                    systemImage: "tablecells"
                )
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(model.text(
                de: "Öffnet Dateien. Die CSV wird noch nicht analysiert.",
                en: "Opens Files. The CSV is not analysed yet."
            ))
            Text(model.text(
                de: "Unterstützt ausschließlich UTF-8-CSV mit Kopfzeile, optionalem UTF-8-BOM, Komma, Semikolon, Tabulator oder senkrechtem Strich. XLSX, andere Zeichensätze, SQL und Pivot-Tabellen sind nicht Teil der nativen Version.",
                en: "Supports UTF-8 CSV with a header row, optional UTF-8 BOM, comma, semicolon, tab, or pipe delimiters only. XLSX, other encodings, SQL, and pivot tables are not part of the native version."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var delimiterSection: some View {
        let title = model.text(de: "Trennzeichen", en: "Delimiter")
        return ToolFormSection(title: model.text(de: "2. Trennzeichen", en: "2. Delimiter")) {
            Picker(title, selection: $delimiter) {
                ForEach(NativeCSVDelimiter.allCases, id: \.self) { value in
                    Text(localizedDelimiterOption(value)).tag(value)
                }
            }
            .pickerStyle(.menu)
        }
        .disabled(isProcessing)
    }

    private var filterSection: some View {
        ToolFormSection(title: model.text(de: "3. Optionaler Textfilter", en: "3. Optional text filter")) {
            Toggle(model.text(de: "Passende Zeilen als CSV exportieren", en: "Export matching rows as CSV"), isOn: $filterEnabled)
            if filterEnabled {
                TextField(model.text(de: "Exakter Spaltenname aus der Kopfzeile", en: "Exact header name"), text: $filterColumn)
                    .textFieldStyle(.roundedBorder)
                    .csvFilterInputBehavior()
                TextField(model.text(de: "Enthält diesen Text", en: "Contains this text"), text: $filterContains)
                    .textFieldStyle(.roundedBorder)
                Text(model.text(
                    de: "Der Vergleich ignoriert Groß-/Kleinschreibung. Der Export ist eine neue UTF-8-CSV mit Komma und bewahrt keine ursprünglichen Zeilenenden oder Trennzeichen. Zellen, die in Tabellenprogrammen als Formel ausgeführt werden könnten, erhalten ein führendes Apostroph; normale vorzeichenbehaftete Zahlen bleiben unverändert.",
                    en: "Matching ignores case. The export is a new UTF-8 comma CSV and does not preserve the original delimiter or line endings. Cells that could execute as formulas in spreadsheet apps receive a leading apostrophe; ordinary signed numbers stay unchanged."
                ))
                .font(.caption)
                .foregroundStyle(.secondary)
            }
        }
        .disabled(isProcessing)
    }

    @ViewBuilder
    private func resultCard(_ result: NativeCSVAnalysis) -> some View {
        ResultCard {
            Text(model.text(de: "Lokale Analyse bereit", en: "Local analysis ready"))
                .font(.title2.bold())
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($resultIsFocused)
            Text(model.text(
                de: "\(result.rowCount) Datenzeilen · \(result.headers.count) Spalten · \(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.sourceByteCount), countStyle: .file))",
                en: "\(result.rowCount) data rows · \(result.headers.count) columns · \(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.sourceByteCount), countStyle: .file))"
            ))
            .font(.subheadline.monospacedDigit())
            Text(model.text(
                de: "Erkanntes Trennzeichen: \(localizedDelimiter(result.delimiter)).",
                en: "Detected delimiter: \(localizedDelimiter(result.delimiter))."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)

            VStack(alignment: .leading, spacing: 8) {
                Text(model.text(de: "Spaltenübersicht", en: "Column summary"))
                    .font(.headline)
                ForEach(Array(result.columns.prefix(NativeCSVLimits.maximumPreviewColumns).enumerated()), id: \.offset) { _, column in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(column.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                        Text(summaryText(column))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                    Divider()
                }
                if result.columns.count > NativeCSVLimits.maximumPreviewColumns {
                    Text(model.text(
                        de: "Für eine lesbare Ansicht zeigt die App nur die ersten \(NativeCSVLimits.maximumPreviewColumns) Spalten. Der Bericht enthält alle Spalten.",
                        en: "To keep the view readable, the app shows only the first \(NativeCSVLimits.maximumPreviewColumns) columns. The report contains every column."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
            }

            if !result.previewRows.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(model.text(de: "Vorschau (höchstens 30 Datenzeilen)", en: "Preview (up to 30 data rows)"))
                        .font(.headline)
                    ScrollView(.horizontal) {
                        Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 8) {
                            GridRow {
                                ForEach(result.headers.prefix(NativeCSVLimits.maximumPreviewColumns).indices, id: \.self) { index in
                                    Text(result.headers[index]).font(.caption.bold()).frame(minWidth: 100, alignment: .leading)
                                }
                            }
                            ForEach(result.previewRows.indices, id: \.self) { rowIndex in
                                GridRow {
                                    ForEach(result.previewRows[rowIndex].indices, id: \.self) { index in
                                        Text(result.previewRows[rowIndex][index]).font(.caption).frame(minWidth: 100, alignment: .leading)
                                    }
                                }
                            }
                        }
                    }
                    .accessibilityLabel(model.text(de: "Tabellenvorschau mit den ersten Datenzeilen", en: "Table preview of the first data rows"))
                }
            }

            ShareLink(
                item: CSVAnalysisTextArtifact(url: result.reportURL),
                preview: SharePreview(Text("without-csv-analysis.txt"))
            ) {
                Label(model.text(de: "Analysebericht teilen oder sichern", en: "Share or save analysis report"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)

            if let filteredURL = result.filteredCSVURL, let count = result.filteredRowCount {
                Text(model.text(de: "\(count) passende Datenzeilen exportiert.", en: "\(count) matching data rows exported."))
                    .font(.subheadline)
                ShareLink(
                    item: CSVFilteredArtifact(url: filteredURL),
                    preview: SharePreview(Text("without-filtered.csv"))
                ) {
                    Label(model.text(de: "Gefilterte CSV teilen oder sichern", en: "Share or save filtered CSV"), systemImage: "square.and.arrow.up")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(.primary)
            }
        }
    }

    private func startAnalysis() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let request = NativeCSVAnalysisRequest(
            delimiter: delimiter,
            filter: filterEnabled ? NativeCSVFilter(columnName: filterColumn, contains: filterContains) : nil
        )
        processingTask = Task { @MainActor in
            var pending: NativeCSVAnalysis?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativeCSVService.removeOutput(containing: pending) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeCSVService.analyze(at: selectedURL, request: request)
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
        if let result { NativeCSVService.removeOutput(containing: result) }
        result = nil
    }

    private func invalidateResultForChangedOptions() {
        cancelProcessing()
        clearResult()
        errorMessage = nil
    }

    private func localizedDelimiter(_ delimiter: NativeCSVDelimiter) -> String {
        switch delimiter {
        case .automatic: model.text(de: "automatisch", en: "automatic")
        case .comma: model.text(de: "Komma", en: "comma")
        case .semicolon: model.text(de: "Semikolon", en: "semicolon")
        case .tab: model.text(de: "Tabulator", en: "tab")
        case .pipe: model.text(de: "senkrechter Strich", en: "pipe")
        }
    }

    private func localizedDelimiterOption(_ delimiter: NativeCSVDelimiter) -> String {
        switch delimiter {
        case .automatic: model.text(de: "Automatisch erkennen", en: "Detect automatically")
        case .comma: model.text(de: "Komma", en: "Comma")
        case .semicolon: model.text(de: "Semikolon", en: "Semicolon")
        case .tab: model.text(de: "Tabulator", en: "Tab")
        case .pipe: model.text(de: "Senkrechter Strich", en: "Pipe")
        }
    }

    private func summaryText(_ column: NativeCSVColumnSummary) -> String {
        var values = [
            model.text(de: "nicht leer: \(column.nonEmptyCount)", en: "non-empty: \(column.nonEmptyCount)"),
            model.text(de: "Zahlen: \(column.numericCount)", en: "numbers: \(column.numericCount)"),
        ]
        if let minimum = column.minimum, let maximum = column.maximum {
            values.append(model.text(de: "Min./Max.: \(minimum) / \(maximum)", en: "min/max: \(minimum) / \(maximum)"))
        }
        return values.joined(separator: " · ")
    }

    private func localizedError(_ error: Error) -> String {
        guard let error = error as? NativeCSVError else { return error.localizedDescription }
        switch error {
        case let .inputTooLarge(maximumBytes):
            let size = ByteCountFormatter.string(fromByteCount: Int64(clamping: maximumBytes), countStyle: .file)
            return model.text(de: "Die CSV überschreitet das lokale Limit von \(size).", en: "The CSV exceeds the local \(size) limit.")
        case .unreadable:
            return model.text(de: "Die CSV konnte nicht sicher gelesen werden.", en: "The CSV could not be read safely.")
        case .unsupportedEncoding:
            return model.text(de: "Die native Analyse unterstützt nur UTF-8, optional mit UTF-8-BOM.", en: "Native analysis supports UTF-8 only, optionally with a UTF-8 BOM.")
        case .malformedUTF8, .malformedCSV:
            return model.text(de: "Die Datei ist keine wohlgeformte UTF-8-CSV.", en: "The file is not a well-formed UTF-8 CSV.")
        case let .recordTooLarge(maximumBytes):
            return model.text(de: "Eine CSV-Zeile überschreitet \(maximumBytes / 1_024) KB.", en: "A CSV row exceeds \(maximumBytes / 1_024) KB.")
        case let .cellTooLarge(maximumBytes):
            return model.text(de: "Eine CSV-Zelle überschreitet \(maximumBytes / 1_024) KB.", en: "A CSV cell exceeds \(maximumBytes / 1_024) KB.")
        case let .tooManyRows(maximum):
            return model.text(de: "Die CSV enthält mehr als \(maximum) Datenzeilen.", en: "The CSV contains more than \(maximum) data rows.")
        case let .tooManyColumns(maximum):
            return model.text(de: "Die CSV enthält mehr als \(maximum) Spalten.", en: "The CSV contains more than \(maximum) columns.")
        case .missingHeader:
            return model.text(de: "Die erste Zeile muss für jede Spalte einen Namen enthalten.", en: "The first row must contain a name for every column.")
        case let .headerTooLong(maximumCharacters):
            return model.text(de: "Ein Spaltenname überschreitet \(maximumCharacters) Zeichen.", en: "A column name exceeds \(maximumCharacters) characters.")
        case let .duplicateHeader(value):
            return model.text(de: "Der Spaltenname „\(value)“ kommt mehrfach vor.", en: "The column name “\(value)” occurs more than once.")
        case let .inconsistentColumns(row, expected, actual):
            return model.text(de: "Zeile \(row) hat \(actual) statt \(expected) Spalten.", en: "Row \(row) has \(actual) columns instead of \(expected).")
        case let .unknownFilterColumn(value):
            return model.text(de: "Keine Kopfspalte heißt exakt „\(value)“.", en: "No header exactly matches “\(value)”.")
        case .invalidFilter:
            return model.text(de: "Gib einen exakten Spaltennamen und einen Suchtext ein.", en: "Enter an exact header name and text to find.")
        case let .outputTooLarge(maximumBytes):
            let size = ByteCountFormatter.string(fromByteCount: Int64(clamping: maximumBytes), countStyle: .file)
            return model.text(de: "Die gefilterte CSV würde \(size) überschreiten.", en: "The filtered CSV would exceed \(size).")
        case .outputFailed:
            return model.text(de: "Das lokale CSV-Ergebnis konnte nicht erstellt werden.", en: "The local CSV result could not be created.")
        }
    }
}

private extension View {
    @ViewBuilder
    func csvFilterInputBehavior() -> some View {
        #if canImport(UIKit)
        textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        #else
        self
        #endif
    }
}

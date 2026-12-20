import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct PDFBasicResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private struct PDFRenderedImageShareLink: View {
    @Environment(AppModel.self) private var model
    let page: NativePDFRenderedPage

    @ViewBuilder
    var body: some View {
        if page.artifact.contentType == "image/png" {
            ShareLink(
                item: PNGResultArtifact(url: page.artifact.url),
                preview: SharePreview(Text(page.artifact.filename))
            ) {
                Label(model.text(de: "PNG teilen oder sichern", en: "Share or save PNG"), systemImage: "square.and.arrow.up")
            }
        } else {
            ShareLink(
                item: JPEGResultArtifact(url: page.artifact.url),
                preview: SharePreview(Text(page.artifact.filename))
            ) {
                Label(model.text(de: "JPG teilen oder sichern", en: "Share or save JPG"), systemImage: "square.and.arrow.up")
            }
        }
    }
}

@MainActor
private func pdfSelectionSummary(_ urls: [URL], model: AppModel) -> String {
    let names = urls.prefix(3).map(\.lastPathComponent).joined(separator: ", ")
    let remaining = urls.count - min(3, urls.count)
    return remaining == 0
        ? names
        : names + model.text(de: " und \(remaining) weitere", en: " and \(remaining) more")
}

private func pdfFormattedBytes(_ count: UInt64) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file)
}

private func removePDFFamily(_ artifacts: [NativePDFArtifact]) {
    guard let first = artifacts.first else { return }
    NativePDFProcessor.removeOutput(containing: first.url)
}

struct ImageToPDFToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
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
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "Bilder", en: "Images")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURLs.isEmpty
                                ? model.text(de: "1 bis 20 Bilder wählen", en: "Choose 1 to 20 images")
                                : model.text(
                                    de: "\(selectedURLs.count) Bild(er) gewählt",
                                    en: "\(selectedURLs.count) image(s) selected"
                                ),
                            systemImage: "photo.on.rectangle.angled"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Die Auswahl legt die Seitenreihenfolge fest. Es wird noch nichts verarbeitet.",
                        en: "Selection order sets the page order. Nothing is processed yet."
                    ))
                    if !selectedURLs.isEmpty {
                        Text(pdfSelectionSummary(selectedURLs, model: model))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(3)
                    }
                    Text(model.text(
                        de: "Eine A4-Seite pro Bild, passend skaliert und zentriert. Höchstens 50 MB je Bild und 150 MB insgesamt. Animierte Bilder verwenden nur das erste Bild.",
                        en: "One A4 page per image, scaled to fit and centred. Up to 50 MB per image and 150 MB total. Animated images use only their first frame."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { createPDF() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "PDF wird erstellt …", en: "Creating PDF …"))
                        }
                    } else {
                        Label(model.text(de: "PDF lokal erstellen", en: "Create PDF locally"), systemImage: "doc.richtext")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURLs.isEmpty || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "PDF bereit", en: "PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? selectedURLs.count) Seite(n) · \(pdfFormattedBytes(result.byteCount))",
                            en: "\(result.pageCount ?? selectedURLs.count) page(s) · \(pdfFormattedBytes(result.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(
                            item: PDFBasicResultArtifact(url: result.url),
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
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image], allowsMultipleSelection: true) { selection in
            switch selection {
            case let .success(urls):
                guard !urls.isEmpty, urls.count <= ImageToPDFLimits.maximumFileCount else {
                    errorMessage = model.text(de: "Wähle 1 bis 20 Bilder.", en: "Choose 1 to 20 images.")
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
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private func createPDF() {
        guard !selectedURLs.isEmpty else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sourceURLs = selectedURLs
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { ImageToPDFService.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await ImageToPDFService.createPDF(from: sourceURLs)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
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
        if let result { ImageToPDFService.removeOutput(containing: result.url) }
        result = nil
    }
}

struct PDFMergeToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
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
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF-Dateien", en: "PDF files")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURLs.isEmpty
                                ? model.text(de: "2 bis 20 PDFs wählen", en: "Choose 2 to 20 PDFs")
                                : model.text(de: "\(selectedURLs.count) PDFs gewählt", en: "\(selectedURLs.count) PDFs selected"),
                            systemImage: "doc.on.doc"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Die Auswahl legt die Dokumentreihenfolge fest. Es wird noch nichts verarbeitet.",
                        en: "Selection order sets the document order. Nothing is processed yet."
                    ))
                    if !selectedURLs.isEmpty {
                        Text(pdfSelectionSummary(selectedURLs, model: model))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(3)
                    }
                    Text(model.text(
                        de: "Höchstens 150 MB je PDF und 500 MB insgesamt. Passwortgeschützte PDFs werden nicht unterstützt.",
                        en: "Up to 150 MB per PDF and 500 MB total. Password-protected PDFs are not supported."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { mergePDFs() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "PDFs werden verbunden …", en: "Merging PDFs …"))
                        }
                    } else {
                        Label(model.text(de: "PDFs lokal verbinden", en: "Merge PDFs locally"), systemImage: "square.stack.3d.up")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURLs.count < 2 || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Zusammengefügte PDF bereit", en: "Merged PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? 0) Seite(n) · \(pdfFormattedBytes(result.byteCount))",
                            en: "\(result.pageCount ?? 0) page(s) · \(pdfFormattedBytes(result.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(item: PDFBasicResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.pdf], allowsMultipleSelection: true) { selection in
            switch selection {
            case let .success(urls):
                guard (2...NativePDFLimits.maximumMergeFiles).contains(urls.count) else {
                    errorMessage = model.text(de: "Wähle 2 bis 20 PDFs.", en: "Choose 2 to 20 PDFs.")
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
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private func mergePDFs() {
        guard selectedURLs.count >= 2 else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sourceURLs = selectedURLs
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
                pending = try await NativePDFProcessor.merge(sourceURLs)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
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

struct PDFSplitToolView: View {
    private enum Mode: String, CaseIterable {
        case each
        case ranges
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var mode: Mode
    @State private var ranges: String
    @State private var outputs: [NativePDFArtifact] = []
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _mode = State(initialValue: Mode(rawValue: launchParameters["mode"] ?? "") ?? .each)
        _ranges = State(initialValue: String((launchParameters["ranges"] ?? "").prefix(NativePDFLimits.maximumRangeLength)))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF und Aufteilung", en: "PDF and split")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Es wird noch nichts verarbeitet.",
                        en: "Opens the file picker. Nothing is processed yet."
                    ))
                    Picker(model.text(de: "Modus", en: "Mode"), selection: $mode) {
                        Text(model.text(de: "Jede Seite", en: "Every page")).tag(Mode.each)
                        Text(model.text(de: "Bereiche", en: "Ranges")).tag(Mode.ranges)
                    }
                    .pickerStyle(.segmented)
                    if mode == .ranges {
                        TextField(model.text(de: "Zum Beispiel 1-3, 5", en: "For example 1-3, 5"), text: $ranges)
                            .textFieldStyle(.roundedBorder)
                        Text("\(ranges.count) / \(NativePDFLimits.maximumRangeLength)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    Text(model.text(
                        de: "Jeder Bereich wird eine eigene PDF. Ergebnisse werden einzeln geteilt; es entsteht keine ZIP-Datei.",
                        en: "Each range becomes a separate PDF. Results are shared individually; no ZIP file is created."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { splitPDF() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "PDF wird geteilt …", en: "Splitting PDF …"))
                        }
                    } else {
                        Label(model.text(de: "PDF lokal teilen", en: "Split PDF locally"), systemImage: "rectangle.split.3x1")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(
                    selectedURL == nil
                        || isProcessing
                        || (mode == .ranges && ranges.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        || ranges.count > NativePDFLimits.maximumRangeLength
                )

                if !outputs.isEmpty {
                    ResultCard {
                        Text(model.text(
                            de: "\(outputs.count) PDF-Datei(en) bereit",
                            en: "\(outputs.count) PDF file(s) ready"
                        ))
                        .font(.title2.bold())
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($resultIsFocused)
                        LazyVStack(alignment: .leading, spacing: 12) {
                            ForEach(Array(outputs.enumerated()), id: \.element.url) { index, output in
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(output.filename).font(.headline).lineLimit(1)
                                    Text(pdfFormattedBytes(output.byteCount))
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                    ShareLink(
                                        item: PDFBasicResultArtifact(url: output.url),
                                        preview: SharePreview(Text(output.filename))
                                    ) {
                                        Label(model.text(de: "PDF teilen oder sichern", en: "Share or save PDF"), systemImage: "square.and.arrow.up")
                                    }
                                    .buttonStyle(.bordered)
                                }
                                if index < outputs.count - 1 { Divider() }
                            }
                        }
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
                clearOutputs()
                selectedURL = url
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: mode) { _, _ in clearOutputs(); errorMessage = nil }
        .onChange(of: ranges) { _, value in
            if value.count > NativePDFLimits.maximumRangeLength {
                ranges = String(value.prefix(NativePDFLimits.maximumRangeLength))
            }
            clearOutputs()
        }
        .onDisappear { cancelProcessing(); clearOutputs() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: outputs.isEmpty) { _, value in resultIsFocused = !value }
    }

    private func splitPDF() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearOutputs()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let selectedMode: NativePDFSplitMode = mode == .each ? .eachPage : .ranges(ranges)
        processingTask = Task { @MainActor in
            var pending: [NativePDFArtifact] = []
            var handedOff = false
            defer {
                if !handedOff { removePDFFamily(pending) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFProcessor.split(selectedURL, mode: selectedMode)
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                outputs = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
            }
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearOutputs() {
        removePDFFamily(outputs)
        outputs = []
    }
}

struct PDFExtractToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var pages: String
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
        _pages = State(initialValue: String((launchParameters["pages"] ?? "").prefix(NativePDFLimits.maximumRangeLength)))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF und Seiten", en: "PDF and pages")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    TextField(model.text(de: "Zum Beispiel 1-3, 5", en: "For example 1-3, 5"), text: $pages)
                        .textFieldStyle(.roundedBorder)
                    Text("\(pages.count) / \(NativePDFLimits.maximumRangeLength)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Text(model.text(
                        de: "Gewählte Seiten werden einmalig in der Reihenfolge des Quelldokuments kopiert, ohne sie zu rastern.",
                        en: "Selected pages are copied once in source-document order without rasterising them."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { extractPages() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Seiten werden extrahiert …", en: "Extracting pages …"))
                        }
                    } else {
                        Label(model.text(de: "Seiten lokal extrahieren", en: "Extract pages locally"), systemImage: "doc.badge.arrow.up")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(
                    selectedURL == nil
                        || isProcessing
                        || pages.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || pages.count > NativePDFLimits.maximumRangeLength
                )

                if let result {
                    ResultCard {
                        Text(model.text(de: "Extrahierte PDF bereit", en: "Extracted PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? 0) Seite(n) · \(pdfFormattedBytes(result.byteCount))",
                            en: "\(result.pageCount ?? 0) page(s) · \(pdfFormattedBytes(result.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(item: PDFBasicResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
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
        .onChange(of: pages) { _, value in
            if value.count > NativePDFLimits.maximumRangeLength {
                pages = String(value.prefix(NativePDFLimits.maximumRangeLength))
            }
            clearResult()
        }
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private func extractPages() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let selectedPages = pages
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
                pending = try await NativePDFProcessor.extractPages(selectedURL, ranges: selectedPages)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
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

struct PDFImagesToolView: View {
    private enum OutputFormat: String, CaseIterable {
        case jpg
        case png

        var coreValue: NativePDFImageFormat { self == .png ? .png : .jpg }
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var format: OutputFormat
    @State private var dpi: Int
    @State private var outputs: [NativePDFRenderedPage] = []
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _format = State(initialValue: OutputFormat(rawValue: launchParameters["format"] ?? "") ?? .jpg)
        let requestedDPI = launchParameters["dpi"].flatMap(Int.init) ?? 150
        _dpi = State(initialValue: NativePDFLimits.allowedRasterDPI.contains(requestedDPI) ? requestedDPI : 150)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF und Bildformat", en: "PDF and image format")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Picker(model.text(de: "Format", en: "Format"), selection: $format) {
                        Text("JPG").tag(OutputFormat.jpg)
                        Text("PNG").tag(OutputFormat.png)
                    }
                    .pickerStyle(.segmented)
                    Picker(model.text(de: "Auflösung", en: "Resolution"), selection: $dpi) {
                        ForEach(NativePDFLimits.allowedRasterDPI.sorted(), id: \.self) { value in
                            Text("\(value) dpi").tag(value)
                        }
                    }
                    Text(model.text(
                        de: "Jede Seite wird zu Pixeln und separat geteilt. Sehr große Seiten werden auf höchstens 4096 px Kantenlänge und 16 Megapixel begrenzt.",
                        en: "Every page becomes pixels and is shared separately. Very large pages are limited to a 4096 px edge and 16 megapixels."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { renderPages() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Seiten werden gerendert …", en: "Rendering pages …"))
                        }
                    } else {
                        Label(model.text(de: "Seiten lokal rendern", en: "Render pages locally"), systemImage: "photo.stack")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if !outputs.isEmpty {
                    ResultCard {
                        Text(model.text(
                            de: "\(outputs.count) Bilddatei(en) bereit",
                            en: "\(outputs.count) image file(s) ready"
                        ))
                        .font(.title2.bold())
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($resultIsFocused)
                        if outputs.contains(where: \.resolutionWasLimited) {
                            Label(
                                model.text(
                                    de: "Mindestens eine große Seite wurde auf das sichere lokale Bildlimit verkleinert.",
                                    en: "At least one large page was reduced to the safe local image limit."
                                ),
                                systemImage: "info.circle"
                            )
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        LazyVStack(alignment: .leading, spacing: 12) {
                            ForEach(Array(outputs.enumerated()), id: \.element.artifact.url) { index, output in
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(output.artifact.filename).font(.headline).lineLimit(1)
                                    Text("\(output.width) × \(output.height) px · \(pdfFormattedBytes(output.artifact.byteCount))")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                    PDFRenderedImageShareLink(page: output)
                                        .buttonStyle(.bordered)
                                }
                                if index < outputs.count - 1 { Divider() }
                            }
                        }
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
                clearOutputs()
                selectedURL = url
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: format) { _, _ in clearOutputs() }
        .onChange(of: dpi) { _, _ in clearOutputs() }
        .onDisappear { cancelProcessing(); clearOutputs() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: outputs.isEmpty) { _, value in resultIsFocused = !value }
    }

    private func renderPages() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearOutputs()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let selectedFormat = format.coreValue
        let selectedDPI = dpi
        processingTask = Task { @MainActor in
            var pending: [NativePDFRenderedPage] = []
            var handedOff = false
            defer {
                if !handedOff, let first = pending.first {
                    NativePDFProcessor.removeOutput(containing: first.artifact.url)
                }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFProcessor.renderPages(
                    selectedURL,
                    format: selectedFormat,
                    dpi: selectedDPI
                )
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                outputs = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
            }
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearOutputs() {
        if let first = outputs.first { NativePDFProcessor.removeOutput(containing: first.artifact.url) }
        outputs = []
    }
}

struct PDFTextToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var result: NativePDFTextExtraction?
    @State private var errorMessage: String?
    @State private var isImporting = false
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
                ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Es wird noch nichts verarbeitet.",
                        en: "Opens the file picker. Nothing is processed yet."
                    ))
                    Text(model.text(
                        de: "Nur eine vorhandene durchsuchbare Textebene wird gelesen. Reine Bild-Scans brauchen das separate OCR-Werkzeug; Spalten, Schriften und Layout werden nicht erhalten.",
                        en: "Only an existing searchable text layer is read. Image-only scans need the separate OCR tool; columns, fonts, and layout are not preserved."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { extractText() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Text wird gelesen …", en: "Reading text …"))
                        }
                    } else {
                        Label(model.text(de: "Text lokal extrahieren", en: "Extract text locally"), systemImage: "doc.text.magnifyingglass")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(result.hasSearchableText
                             ? model.text(de: "Text bereit", en: "Text ready")
                             : model.text(de: "Keine Textebene gefunden", en: "No text layer found"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pages.count) Seite(n) · \(pdfFormattedBytes(result.textArtifact.byteCount))",
                            en: "\(result.pages.count) page(s) · \(pdfFormattedBytes(result.textArtifact.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        if result.hasSearchableText {
                            Text(String(result.formattedText.prefix(50_000)))
                                .font(.body.monospaced())
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if result.formattedText.count > 50_000 {
                                Text(model.text(
                                    de: "Die Vorschau ist gekürzt; die TXT-Datei enthält den vollständigen Text.",
                                    en: "The preview is shortened; the TXT file contains the complete text."
                                ))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            }
                        } else {
                            Text(model.text(
                                de: "Verwende für gescannte Seiten die lokale Texterkennung (OCR).",
                                en: "Use local text recognition (OCR) for scanned pages."
                            ))
                            .foregroundStyle(.secondary)
                        }
                        HStack {
                            Button {
                                PlatformSupport.copyToPasteboard(result.formattedText)
                            } label: {
                                Label(model.text(de: "Kopieren", en: "Copy"), systemImage: "doc.on.doc")
                            }
                            ShareLink(
                                item: PlainTextResultArtifact(url: result.textArtifact.url),
                                preview: SharePreview(Text(result.textArtifact.filename))
                            ) {
                                Label(model.text(de: "TXT teilen", en: "Share TXT"), systemImage: "square.and.arrow.up")
                            }
                        }
                        .buttonStyle(.bordered)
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
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private func extractText() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let language: NativePDFTextLanguage = model.languageCode == "de" ? .de : .en
        processingTask = Task { @MainActor in
            var pending: NativePDFTextExtraction?
            var handedOff = false
            defer {
                if !handedOff, let pending {
                    NativePDFProcessor.removeOutput(containing: pending.textArtifact.url)
                }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFProcessor.extractSearchableText(selectedURL, language: language)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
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
        if let result { NativePDFProcessor.removeOutput(containing: result.textArtifact.url) }
        result = nil
    }
}

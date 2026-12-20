import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

struct ImageWatermarkToolView: View {
    private struct Output: Identifiable {
        let id = UUID()
        let sourceName: String
        let width: Int
        let height: Int
        let byteCount: Int
        let url: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
    @State private var watermarkText = ""
    @State private var position: ImageWatermarkPosition
    @State private var opacityPercent: Double
    @State private var outputs: [Output] = []
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _position = State(
            initialValue: ImageWatermarkPosition(rawValue: launchParameters["position"] ?? "") ?? .tiled
        )
        let requestedOpacity = launchParameters["opacity"].flatMap(Double.init) ?? 25
        _opacityPercent = State(initialValue: min(100, max(0, requestedOpacity)))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Bilder", en: "1. Images")) {
                    Button {
                        isImporting = true
                    } label: {
                        Label(
                            selectedURLs.isEmpty
                                ? model.text(de: "Bis zu 20 Bilder wählen", en: "Choose up to 20 images")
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
                        de: "Öffnet die Dateiauswahl. Es wird noch nichts verarbeitet.",
                        en: "Opens the file picker. Nothing is processed yet."
                    ))
                    if !selectedURLs.isEmpty {
                        Text(selectionSummary(selectedURLs))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(3)
                    }
                    Text(model.text(
                        de: "Höchstens 50 MB pro Bild und 300 MB insgesamt. Animierte Bilder verwenden nur das erste Bild.",
                        en: "Up to 50 MB per image and 300 MB in total. Animated images use their first frame."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "2. Wasserzeichen", en: "2. Watermark")) {
                    TextField(model.text(de: "Text", en: "Text"), text: $watermarkText, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                    Text("\(watermarkText.count) / \(ImageWatermarkService.maximumTextCharacters)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Picker(model.text(de: "Position", en: "Position"), selection: $position) {
                        Text(model.text(de: "Gekachelt", en: "Repeated")).tag(ImageWatermarkPosition.tiled)
                        Text(model.text(de: "Unten rechts", en: "Bottom right")).tag(ImageWatermarkPosition.bottomRight)
                        Text(model.text(de: "Mittig", en: "Centred")).tag(ImageWatermarkPosition.centered)
                    }
                    Slider(value: $opacityPercent, in: 0...100, step: 1) {
                        Text(model.text(de: "Deckkraft", en: "Opacity"))
                    } minimumValueLabel: {
                        Text("0 %")
                    } maximumValueLabel: {
                        Text("100 %")
                    }
                    Text(model.text(
                        de: "Deckkraft: \(Int(opacityPercent)) %",
                        en: "Opacity: \(Int(opacityPercent))%"
                    ))
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    processImages()
                } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Wasserzeichen werden gesetzt …", en: "Adding watermarks …"))
                        }
                    } else {
                        Label(
                            model.text(de: "Wasserzeichen lokal setzen", en: "Add watermarks locally"),
                            systemImage: "character.cursor.ibeam"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(
                    selectedURLs.isEmpty
                        || isProcessing
                        || watermarkText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || watermarkText.count > ImageWatermarkService.maximumTextCharacters
                )

                if !outputs.isEmpty {
                    ResultCard {
                        Text(model.text(
                            de: "\(outputs.count) JPG-Datei(en) bereit",
                            en: "\(outputs.count) JPG file(s) ready"
                        ))
                        .font(.title2.bold())
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($resultIsFocused)

                        ForEach(outputs) { output in
                            VStack(alignment: .leading, spacing: 7) {
                                Text(output.sourceName)
                                    .font(.headline)
                                    .lineLimit(1)
                                Text("\(output.width) × \(output.height) px · \(formattedBytes(output.byteCount))")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                                ShareLink(
                                    item: JPEGResultArtifact(url: output.url),
                                    preview: SharePreview(Text(output.url.lastPathComponent))
                                ) {
                                    Label(
                                        model.text(de: "JPG teilen oder sichern", en: "Share or save JPG"),
                                        systemImage: "square.and.arrow.up"
                                    )
                                }
                                .buttonStyle(.bordered)
                            }
                            .padding(.vertical, 4)
                            if output.id != outputs.last?.id { Divider() }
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
        .fileImporter(
            isPresented: $isImporting,
            allowedContentTypes: [.image],
            allowsMultipleSelection: true
        ) { selection in
            switch selection {
            case let .success(urls):
                guard !urls.isEmpty, urls.count <= NativeImageSafetyLimits.maximumBatchFiles else {
                    errorMessage = model.text(
                        de: "Wähle höchstens \(NativeImageSafetyLimits.maximumBatchFiles) Bilder.",
                        en: "Choose no more than \(NativeImageSafetyLimits.maximumBatchFiles) images."
                    )
                    return
                }
                cancelProcessing()
                clearOutputs()
                selectedURLs = urls
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: watermarkText) { _, _ in clearOutputs() }
        .onChange(of: position) { _, _ in clearOutputs() }
        .onChange(of: opacityPercent) { _, _ in clearOutputs() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: outputs.isEmpty) { _, value in resultIsFocused = !value }
        .onDisappear { cancelProcessing(); clearOutputs() }
    }

    private func processImages() {
        guard !selectedURLs.isEmpty else { return }
        cancelProcessing()
        clearOutputs()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sourceURLs = selectedURLs
        let options = ImageWatermarkOptions(
            text: watermarkText,
            position: position,
            opacity: opacityPercent / 100
        )

        processingTask = Task { @MainActor in
            var pending: [Output] = []
            var handedOff = false
            defer {
                if !handedOff { removeOutputs(pending) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                try validateBatchFileSizes(sourceURLs)
                var totalOutputBytes: UInt64 = 0
                for (index, sourceURL) in sourceURLs.enumerated() {
                    try Task.checkCancellation()
                    let value = try await ImageWatermarkService.watermarkFile(at: sourceURL, options: options)
                    let outputBytes = UInt64(value.data.count)
                    guard outputBytes <= NativeImageSafetyLimits.maximumBatchOutputBytes - totalOutputBytes else {
                        throw NativeImageProcessingError.totalOutputTooLarge(
                            maximumBytes: NativeImageSafetyLimits.maximumBatchOutputBytes
                        )
                    }
                    totalOutputBytes += outputBytes
                    let url = try TemporaryFiles.write(
                        value.data,
                        filename: "without-watermark-\(index + 1).jpg"
                    )
                    pending.append(Output(
                        sourceName: sourceURL.lastPathComponent,
                        width: value.width,
                        height: value.height,
                        byteCount: value.data.count,
                        url: url
                    ))
                    try Task.checkCancellation()
                }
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

    private func validateBatchFileSizes(_ urls: [URL]) throws {
        guard !urls.isEmpty else { throw NativeImageProcessingError.tooFewImages(minimum: 1) }
        guard urls.count <= NativeImageSafetyLimits.maximumBatchFiles else {
            throw NativeImageProcessingError.tooManyImages(maximum: NativeImageSafetyLimits.maximumBatchFiles)
        }
        var total: UInt64 = 0
        for url in urls {
            try Task.checkCancellation()
            let size = try SecurityScopedFileAccess.fileSize(at: url)
            guard size <= NativeImageSafetyLimits.maximumInputBytes else {
                throw NativeImageProcessingError.inputTooLarge(
                    maximumBytes: NativeImageSafetyLimits.maximumInputBytes
                )
            }
            guard size <= NativeImageSafetyLimits.maximumBatchInputBytes - total else {
                throw NativeImageProcessingError.totalInputTooLarge(
                    maximumBytes: NativeImageSafetyLimits.maximumBatchInputBytes
                )
            }
            total += size
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearOutputs() {
        removeOutputs(outputs)
        outputs = []
    }

    private func removeOutputs(_ values: [Output]) {
        values.forEach { TemporaryFiles.remove($0.url) }
    }

    private func selectionSummary(_ urls: [URL]) -> String {
        let names = urls.prefix(3).map(\.lastPathComponent).joined(separator: ", ")
        let remainder = urls.count - min(3, urls.count)
        return remainder == 0
            ? names
            : names + model.text(de: " und \(remainder) weitere", en: " and \(remainder) more")
    }

    private func formattedBytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }
}

struct ImageCollageToolView: View {
    private struct Output {
        let width: Int
        let height: Int
        let byteCount: Int
        let format: NativeImageOutputFormat
        let layout: ImageCollageLayout
        let previewData: Data?
        let url: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
    @State private var layout: ImageCollageLayoutMode
    @State private var format: NativeImageOutputFormat
    @State private var result: Output?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _layout = State(
            initialValue: ImageCollageLayoutMode(rawValue: launchParameters["layout"] ?? "") ?? .sideBySide
        )
        let requestedFormat = launchParameters["format"] == "png"
            ? NativeImageOutputFormat.png
            : NativeImageOutputFormat.jpeg
        _format = State(initialValue: requestedFormat)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Bilder", en: "1. Images")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURLs.isEmpty
                                ? model.text(de: "2 bis 20 Bilder wählen", en: "Choose 2 to 20 images")
                                : model.text(
                                    de: "\(selectedURLs.count) Bild(er) gewählt",
                                    en: "\(selectedURLs.count) image(s) selected"
                                ),
                            systemImage: "rectangle.3.group"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Die Auswahlreihenfolge bestimmt die Reihenfolge in der Collage. Es wird noch nichts verarbeitet.",
                        en: "Selection order determines collage order. Nothing is processed yet."
                    ))
                    if !selectedURLs.isEmpty {
                        Text(selectionSummary(selectedURLs))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(3)
                    }
                    Text(model.text(
                        de: "Höchstens 50 MB pro Bild und 300 MB insgesamt. Große Collagen werden auf sichere Ausgabegrenzen verkleinert.",
                        en: "Up to 50 MB per image and 300 MB in total. Large collages are reduced to safe output limits."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "2. Anordnung und Format", en: "2. Layout and format")) {
                    Picker(model.text(de: "Anordnung", en: "Layout"), selection: $layout) {
                        Text(model.text(de: "Nebeneinander", en: "Side by side")).tag(ImageCollageLayoutMode.sideBySide)
                        Text(model.text(de: "Untereinander", en: "Vertically")).tag(ImageCollageLayoutMode.stacked)
                        Text(model.text(de: "Raster", en: "Contact sheet")).tag(ImageCollageLayoutMode.contactSheet)
                    }
                    Picker(model.text(de: "Ausgabe", en: "Output"), selection: $format) {
                        Text("JPG").tag(NativeImageOutputFormat.jpeg)
                        Text("PNG").tag(NativeImageOutputFormat.png)
                    }
                    .pickerStyle(.segmented)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { combine() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Collage wird erstellt …", en: "Creating collage …"))
                        }
                    } else {
                        Label(
                            model.text(de: "Bilder lokal zusammenfügen", en: "Combine images locally"),
                            systemImage: "rectangle.3.group.fill"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURLs.count < 2 || selectedURLs.count > 20 || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(
                            de: "\(result.format == .jpeg ? "JPG" : "PNG") bereit",
                            en: "\(result.format == .jpeg ? "JPG" : "PNG") ready"
                        ))
                        .font(.title2.bold())
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($resultIsFocused)
                        if let previewData = result.previewData,
                           let image = PlatformSupport.image(data: previewData) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 420)
                                .accessibilityLabel(model.text(de: "Erstellte Collage", en: "Created collage"))
                        }
                        Text("\(result.width) × \(result.height) px · \(formattedBytes(result.byteCount))")
                            .font(.body.monospacedDigit())
                        Text(model.text(
                            de: "\(result.layout.columns) Spalte(n), \(result.layout.rows) Zeile(n)",
                            en: "\(result.layout.columns) column(s), \(result.layout.rows) row(s)"
                        ))
                        .font(.subheadline.monospacedDigit())
                        if result.layout.wasDownscaled {
                            Text(model.text(
                                de: "Die Collage wurde proportional verkleinert, damit sie innerhalb der lokalen Speichergrenzen bleibt.",
                                en: "The collage was proportionally reduced to stay within local memory limits."
                            ))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        collageShareLink(result)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .fileImporter(
            isPresented: $isImporting,
            allowedContentTypes: [.image],
            allowsMultipleSelection: true
        ) { selection in
            switch selection {
            case let .success(urls):
                guard (2...NativeImageSafetyLimits.maximumBatchFiles).contains(urls.count) else {
                    errorMessage = model.text(
                        de: "Wähle 2 bis \(NativeImageSafetyLimits.maximumBatchFiles) Bilder.",
                        en: "Choose 2 to \(NativeImageSafetyLimits.maximumBatchFiles) images."
                    )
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
        .onChange(of: layout) { _, _ in clearResult() }
        .onChange(of: format) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    @ViewBuilder
    private func collageShareLink(_ output: Output) -> some View {
        if output.format == .jpeg {
            ShareLink(
                item: JPEGResultArtifact(url: output.url),
                preview: SharePreview(Text(output.url.lastPathComponent))
            ) {
                shareLabel(output.format)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        } else {
            ShareLink(
                item: PNGResultArtifact(url: output.url),
                preview: SharePreview(Text(output.url.lastPathComponent))
            ) {
                shareLabel(output.format)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        }
    }

    private func shareLabel(_ outputFormat: NativeImageOutputFormat) -> some View {
        Label(
            model.text(
                de: "\(outputFormat == .jpeg ? "JPG" : "PNG") teilen oder sichern",
                en: "Share or save \(outputFormat == .jpeg ? "JPG" : "PNG")"
            ),
            systemImage: "square.and.arrow.up"
        )
        .frame(maxWidth: .infinity)
    }

    private func combine() {
        guard selectedURLs.count >= 2 else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sourceURLs = selectedURLs
        let options = ImageCollageOptions(layout: layout, format: format)

        processingTask = Task { @MainActor in
            var pendingURL: URL?
            var handedOff = false
            defer {
                if !handedOff, let pendingURL { TemporaryFiles.remove(pendingURL) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await ImageCollageService.combineFiles(at: sourceURLs, options: options)
                try Task.checkCancellation()
                let filename = "without-collage.\(value.output.format.filenameExtension)"
                let url = try TemporaryFiles.write(value.output.data, filename: filename)
                pendingURL = url
                try Task.checkCancellation()
                let previewData = try? await ImagePreviewService.previewFile(at: url).data
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                result = Output(
                    width: value.output.width,
                    height: value.output.height,
                    byteCount: value.output.data.count,
                    format: value.output.format,
                    layout: value.layout,
                    previewData: previewData,
                    url: url
                )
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
        if let url = result?.url { TemporaryFiles.remove(url) }
        result = nil
    }

    private func selectionSummary(_ urls: [URL]) -> String {
        let names = urls.prefix(3).map(\.lastPathComponent).joined(separator: ", ")
        let remainder = urls.count - min(3, urls.count)
        return remainder == 0
            ? names
            : names + model.text(de: " und \(remainder) weitere", en: " and \(remainder) more")
    }

    private func formattedBytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }
}

struct ImageColorsToolView: View {
    private struct Output {
        let analysis: ImageColorAnalysis
        let point: NormalizedImagePoint
        let previewData: Data
        let report: String
        let reportURL: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var scheme: ImageColorScheme
    @State private var horizontalPercent = 50.0
    @State private var verticalPercent = 50.0
    @State private var result: Output?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _scheme = State(
            initialValue: ImageColorScheme(rawValue: launchParameters["scheme"] ?? "") ?? .complementary
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Bild und Farbschema", en: "1. Image and colour scheme")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Bild aus Dateien wählen", en: "Choose image from Files"),
                            systemImage: "photo.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Es wird noch nichts analysiert.",
                        en: "Opens the file picker. Nothing is analysed yet."
                    ))
                    Picker(model.text(de: "Farbschema", en: "Colour scheme"), selection: $scheme) {
                        ForEach(ImageColorScheme.allCases, id: \.self) { value in
                            Text(schemeName(value)).tag(value)
                        }
                    }
                    Text(model.text(
                        de: "Nach der ersten Analyse kannst du direkt auf die Vorschau tippen. Für VoiceOver lässt sich der Punkt auch mit den Reglern festlegen.",
                        en: "After the first analysis, tap the preview directly. VoiceOver users can also set the point with the sliders."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "2. Auswahlpunkt", en: "2. Sample point")) {
                    VStack(alignment: .leading) {
                        Text(model.text(
                            de: "Horizontal: \(Int(horizontalPercent)) %",
                            en: "Horizontal: \(Int(horizontalPercent))%"
                        ))
                        .font(.caption.monospacedDigit())
                        Slider(value: $horizontalPercent, in: 0...100, step: 1)
                            .accessibilityLabel(model.text(de: "Horizontale Position", en: "Horizontal position"))
                    }
                    VStack(alignment: .leading) {
                        Text(model.text(
                            de: "Vertikal: \(Int(verticalPercent)) %",
                            en: "Vertical: \(Int(verticalPercent))%"
                        ))
                        .font(.caption.monospacedDigit())
                        Slider(value: $verticalPercent, in: 0...100, step: 1)
                            .accessibilityLabel(model.text(de: "Vertikale Position", en: "Vertical position"))
                    }
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    analyze(
                        at: NormalizedImagePoint(
                            x: horizontalPercent / 100,
                            y: verticalPercent / 100
                        ),
                        reusablePreview: nil
                    )
                } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Farben werden analysiert …", en: "Analysing colours …"))
                        }
                    } else {
                        Label(
                            model.text(de: "Farben lokal analysieren", en: "Analyse colours locally"),
                            systemImage: "eyedropper"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Farbe und Palette bereit", en: "Colour and palette ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)

                        if let image = PlatformSupport.image(data: result.previewData) {
                            ColorSamplingPreview(
                                image: image,
                                imageWidth: result.analysis.width,
                                imageHeight: result.analysis.height,
                                selectedPoint: result.point,
                                accessibilityLabel: model.text(
                                    de: "Bildvorschau. Tippe, um eine Farbe auszuwählen.",
                                    en: "Image preview. Tap to choose a colour."
                                )
                            ) { point in
                                let preview = result.previewData
                                horizontalPercent = point.x * 100
                                verticalPercent = point.y * 100
                                analyze(at: point, reusablePreview: preview)
                            }
                            .frame(height: 360)
                        }

                        HStack(spacing: 12) {
                            ImageColorSwatch(color: result.analysis.selectedColor)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(result.analysis.selectedColor.hex)
                                    .font(.title3.bold().monospaced())
                                Text(rgbText(result.analysis.selectedColor))
                                    .font(.caption.monospacedDigit())
                                Text(hslText(result.analysis.selectedHSL))
                                    .font(.caption.monospacedDigit())
                            }
                            Spacer()
                            Button {
                                PlatformSupport.copyToPasteboard(result.analysis.selectedColor.hex)
                            } label: {
                                Label(model.text(de: "HEX kopieren", en: "Copy HEX"), systemImage: "doc.on.doc")
                            }
                            .buttonStyle(.bordered)
                        }

                        Text(model.text(de: "Palette", en: "Palette"))
                            .font(.headline)
                        colorRow(result.analysis.palette)

                        Text(schemeName(result.analysis.scheme))
                            .font(.headline)
                        colorRow(result.analysis.schemeColors)

                        HStack {
                            Button {
                                PlatformSupport.copyToPasteboard(result.report)
                            } label: {
                                Label(model.text(de: "Bericht kopieren", en: "Copy report"), systemImage: "doc.on.doc")
                            }
                            ShareLink(
                                item: PlainTextResultArtifact(url: result.reportURL),
                                preview: SharePreview(Text(result.reportURL.lastPathComponent))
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image]) { selection in
            switch selection {
            case let .success(url):
                cancelProcessing()
                clearResult()
                selectedURL = url
                horizontalPercent = 50
                verticalPercent = 50
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: scheme) { _, _ in if !isProcessing { clearResult() } }
        .onChange(of: horizontalPercent) { _, _ in if !isProcessing { clearResult() } }
        .onChange(of: verticalPercent) { _, _ in if !isProcessing { clearResult() } }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    @ViewBuilder
    private func colorRow(_ colors: [ImageRGBColor]) -> some View {
        if colors.isEmpty {
            Text(model.text(de: "Keine Palette ermittelt", en: "No palette found"))
                .font(.caption)
                .foregroundStyle(.secondary)
        } else {
            ScrollView(.horizontal) {
                HStack(spacing: 10) {
                    ForEach(Array(colors.enumerated()), id: \.offset) { _, color in
                        Button {
                            PlatformSupport.copyToPasteboard(color.hex)
                        } label: {
                            VStack(spacing: 5) {
                                ImageColorSwatch(color: color)
                                Text(color.hex)
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(.primary)
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(model.text(
                            de: "Farbe \(color.hex), zum Kopieren doppeltippen",
                            en: "Colour \(color.hex), double-tap to copy"
                        ))
                    }
                }
            }
        }
    }

    private func analyze(at point: NormalizedImagePoint, reusablePreview: Data?) {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let selectedScheme = scheme

        processingTask = Task { @MainActor in
            var pendingURL: URL?
            var handedOff = false
            defer {
                if !handedOff, let pendingURL { TemporaryFiles.remove(pendingURL) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let analysis = try await ImageColorService.analyzeFile(
                    at: selectedURL,
                    selectedPoint: point,
                    scheme: selectedScheme
                )
                try Task.checkCancellation()
                let previewData: Data
                if let reusablePreview {
                    previewData = reusablePreview
                } else {
                    previewData = try await ImagePreviewService.previewFile(at: selectedURL).data
                }
                let report = colorReport(analysis, point: point)
                let url = try TemporaryFiles.write(
                    Data(report.utf8),
                    filename: "without-image-colours.txt"
                )
                pendingURL = url
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                result = Output(
                    analysis: analysis,
                    point: point,
                    previewData: previewData,
                    report: report,
                    reportURL: url
                )
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
            }
        }
    }

    private func colorReport(_ analysis: ImageColorAnalysis, point: NormalizedImagePoint) -> String {
        let palette = analysis.palette.map(\.hex).joined(separator: ", ")
        let schemeValues = analysis.schemeColors.map(\.hex).joined(separator: ", ")
        return [
            model.text(de: "Ausgewählte Farbe", en: "Selected colour") + ": " + analysis.selectedColor.hex,
            "RGB: " + rgbText(analysis.selectedColor),
            "HSL: " + hslText(analysis.selectedHSL),
            model.text(de: "Position", en: "Position")
                + ": \(Int((point.x * 100).rounded()))%, \(Int((point.y * 100).rounded()))%",
            model.text(de: "Palette", en: "Palette") + ": " + palette,
            schemeName(analysis.scheme) + ": " + schemeValues,
        ].joined(separator: "\n")
    }

    private func rgbText(_ color: ImageRGBColor) -> String {
        "RGB \(color.red), \(color.green), \(color.blue)"
    }

    private func hslText(_ color: ImageHSLColor) -> String {
        "HSL \(Int(color.hue.rounded()))°, \(Int((color.saturation * 100).rounded()))%, "
            + "\(Int((color.lightness * 100).rounded()))%"
    }

    private func schemeName(_ value: ImageColorScheme) -> String {
        switch value {
        case .complementary: model.text(de: "Komplementär", en: "Complementary")
        case .analogous: model.text(de: "Analog", en: "Analogous")
        case .triad: model.text(de: "Triade", en: "Triadic")
        case .splitComplementary: model.text(de: "Geteiltes Komplementär", en: "Split complementary")
        case .tetradic: model.text(de: "Tetrade", en: "Tetradic")
        case .square: model.text(de: "Quadrat", en: "Square")
        case .monochromatic: model.text(de: "Monochrom", en: "Monochromatic")
        }
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let url = result?.reportURL { TemporaryFiles.remove(url) }
        result = nil
    }
}

struct ImageMetadataRemovalToolView: View {
    private struct Output {
        let width: Int
        let height: Int
        let byteCount: Int
        let previewData: Data?
        let url: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var result: Output?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "Bild", en: "Image")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Bild aus Dateien wählen", en: "Choose image from Files"),
                            systemImage: "photo.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Es wird noch nichts verarbeitet.",
                        en: "Opens the file picker. Nothing is processed yet."
                    ))
                    Text(model.text(
                        de: "Das sichtbare Bild wird als neues JPG kodiert. Dabei werden gängige Aufnahme-, Kamera-, Personen- und Ortsmetadaten nicht aus der Quelle übernommen. Technisch notwendige JPG-Felder können neu entstehen; dies ist keine forensische Löschgarantie.",
                        en: "The visible image is encoded as a new JPG without copying common capture, camera, author, or location metadata from the source. Required technical JPG fields may be recreated; this is not a forensic erasure guarantee."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { removeMetadata() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Bild wird neu kodiert …", en: "Re-encoding image …"))
                        }
                    } else {
                        Label(
                            model.text(de: "Gängige Metadaten lokal entfernen", en: "Remove common metadata locally"),
                            systemImage: "eye.slash"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Neues JPG bereit", en: "New JPG ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        if let previewData = result.previewData,
                           let image = PlatformSupport.image(data: previewData) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 420)
                                .accessibilityLabel(model.text(
                                    de: "Neu kodiertes Bild",
                                    en: "Re-encoded image"
                                ))
                        }
                        Text("\(result.width) × \(result.height) px · \(formattedBytes(result.byteCount))")
                            .font(.body.monospacedDigit())
                        ShareLink(
                            item: JPEGResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(
                                model.text(de: "JPG teilen oder sichern", en: "Share or save JPG"),
                                systemImage: "square.and.arrow.up"
                            )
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image]) { selection in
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
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    private func removeMetadata() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID

        processingTask = Task { @MainActor in
            var pendingURL: URL?
            var handedOff = false
            defer {
                if !handedOff, let pendingURL { TemporaryFiles.remove(pendingURL) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await ImageMetadataRemovalService.removeMetadataFromFile(at: selectedURL)
                try Task.checkCancellation()
                let url = try TemporaryFiles.write(value.data, filename: "without-metadata.jpg")
                pendingURL = url
                let previewData = try? await ImagePreviewService.previewFile(at: url).data
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                result = Output(
                    width: value.width,
                    height: value.height,
                    byteCount: value.data.count,
                    previewData: previewData,
                    url: url
                )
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
        if let url = result?.url { TemporaryFiles.remove(url) }
        result = nil
    }

    private func formattedBytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }
}

struct ImageMetadataViewerToolView: View {
    private struct Output {
        let summary: ImageMetadataSummary
        let report: String
        let reportURL: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var result: Output?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "Bild", en: "Image")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Bild aus Dateien wählen", en: "Choose image from Files"),
                            systemImage: "info.square"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Metadaten werden erst nach deiner Bestätigung gelesen.",
                        en: "Opens the file picker. Metadata is read only after you confirm."
                    ))
                    Text(model.text(
                        de: "Es werden nur gängige, im Bild vorhandene Aufnahme-, Kamera-, Maß- und Ortsfelder lokal gelesen. Das Bild wird nicht verändert.",
                        en: "Only common capture, camera, dimension, and location fields present in the image are read locally. The image is not changed."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { readMetadata() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Metadaten werden gelesen …", en: "Reading metadata …"))
                        }
                    } else {
                        Label(
                            model.text(de: "Metadaten lokal anzeigen", en: "View metadata locally"),
                            systemImage: "list.bullet.rectangle"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Bildinformationen", en: "Image information"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        if !result.summary.hasMetadata {
                            Text(model.text(
                                de: "Keine gängigen eingebetteten Aufnahme- oder Ortsmetadaten gefunden.",
                                en: "No common embedded capture or location metadata was found."
                            ))
                            .foregroundStyle(.secondary)
                        }
                        metadataRows(result.summary)
                        HStack {
                            Button {
                                PlatformSupport.copyToPasteboard(result.report)
                            } label: {
                                Label(model.text(de: "Bericht kopieren", en: "Copy report"), systemImage: "doc.on.doc")
                            }
                            ShareLink(
                                item: PlainTextResultArtifact(url: result.reportURL),
                                preview: SharePreview(Text(result.reportURL.lastPathComponent))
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image]) { selection in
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
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelProcessing(); clearResult() }
    }

    @ViewBuilder
    private func metadataRows(_ value: ImageMetadataSummary) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            metadataRow(model.text(de: "Maße", en: "Dimensions"), "\(value.width) × \(value.height) px")
            metadataRow(model.text(de: "Dateityp", en: "File type"), value.typeIdentifier)
            metadataRow(model.text(de: "Aufgenommen", en: "Captured"), value.captured)
            metadataRow(model.text(de: "Geändert", en: "Modified"), value.modified)
            metadataRow(model.text(de: "Kamera", en: "Camera"), value.camera)
            metadataRow(model.text(de: "Objektiv", en: "Lens"), value.lens)
            metadataRow(model.text(de: "Blende", en: "Aperture"), value.aperture)
            metadataRow(model.text(de: "Belichtung", en: "Exposure"), value.exposure)
            metadataRow("ISO", value.iso)
            metadataRow(model.text(de: "Brennweite", en: "Focal length"), value.focalLength)
            metadataRow("Software", value.software)
            metadataRow(model.text(de: "Urheber", en: "Author"), value.author)
            metadataRow(model.text(de: "Copyright", en: "Copyright"), value.copyright)
            if let location = value.location {
                metadataRow(
                    model.text(de: "Ort", en: "Location"),
                    String(format: "%.6f, %.6f", location.latitude, location.longitude)
                )
                if let altitude = location.altitudeMeters {
                    metadataRow(
                        model.text(de: "Höhe", en: "Altitude"),
                        String(format: "%.1f m", altitude)
                    )
                }
            }
        }
    }

    @ViewBuilder
    private func metadataRow(_ label: String, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            LabeledContent(label, value: value)
                .font(.subheadline)
                .textSelection(.enabled)
        }
    }

    private func readMetadata() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID

        processingTask = Task { @MainActor in
            var pendingURL: URL?
            var handedOff = false
            defer {
                if !handedOff, let pendingURL { TemporaryFiles.remove(pendingURL) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let summary = try await ImageMetadataService.readFile(at: selectedURL)
                try Task.checkCancellation()
                let report = metadataReport(summary)
                let url = try TemporaryFiles.write(
                    Data(report.utf8),
                    filename: "without-image-metadata.txt"
                )
                pendingURL = url
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                result = Output(summary: summary, report: report, reportURL: url)
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
            }
        }
    }

    private func metadataReport(_ value: ImageMetadataSummary) -> String {
        var rows: [(String, String?)] = [
            (model.text(de: "Metadaten vorhanden", en: "Metadata present"), value.hasMetadata ? model.text(de: "Ja", en: "Yes") : model.text(de: "Nein", en: "No")),
            (model.text(de: "Maße", en: "Dimensions"), "\(value.width) × \(value.height) px"),
            (model.text(de: "Dateityp", en: "File type"), value.typeIdentifier),
            (model.text(de: "Aufgenommen", en: "Captured"), value.captured),
            (model.text(de: "Geändert", en: "Modified"), value.modified),
            (model.text(de: "Kamera", en: "Camera"), value.camera),
            (model.text(de: "Objektiv", en: "Lens"), value.lens),
            (model.text(de: "Blende", en: "Aperture"), value.aperture),
            (model.text(de: "Belichtung", en: "Exposure"), value.exposure),
            ("ISO", value.iso),
            (model.text(de: "Brennweite", en: "Focal length"), value.focalLength),
            ("Software", value.software),
            (model.text(de: "Urheber", en: "Author"), value.author),
            ("Copyright", value.copyright),
        ]
        if let location = value.location {
            rows.append((
                model.text(de: "Ort", en: "Location"),
                String(format: "%.6f, %.6f", location.latitude, location.longitude)
            ))
            if let altitude = location.altitudeMeters {
                rows.append((
                    model.text(de: "Höhe", en: "Altitude"),
                    String(format: "%.1f m", altitude)
                ))
            }
        }
        return rows.compactMap { label, value in
            guard let value, !value.isEmpty else { return nil }
            return "\(label): \(value)"
        }.joined(separator: "\n")
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let url = result?.reportURL { TemporaryFiles.remove(url) }
        result = nil
    }
}

private struct ImageColorSwatch: View {
    let color: ImageRGBColor

    var body: some View {
        RoundedRectangle(cornerRadius: 8)
            .fill(Color(
                red: Double(color.red) / 255,
                green: Double(color.green) / 255,
                blue: Double(color.blue) / 255
            ))
            .frame(width: 54, height: 54)
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.primary.opacity(0.45)))
            .accessibilityHidden(true)
    }
}

private struct ColorSamplingPreview: View {
    let image: Image
    let imageWidth: Int
    let imageHeight: Int
    let selectedPoint: NormalizedImagePoint
    let accessibilityLabel: String
    let onSelect: (NormalizedImagePoint) -> Void

    var body: some View {
        GeometryReader { proxy in
            let rect = fittedRect(in: proxy.size)
            ZStack(alignment: .topLeading) {
                image
                    .resizable()
                    .scaledToFit()
                    .frame(width: rect.width, height: rect.height)
                    .position(x: rect.midX, y: rect.midY)

                Circle()
                    .strokeBorder(.white, lineWidth: 3)
                    .background(Circle().strokeBorder(.black, lineWidth: 1))
                    .frame(width: 24, height: 24)
                    .position(
                        x: rect.minX + rect.width * selectedPoint.x,
                        y: rect.minY + rect.height * selectedPoint.y
                    )
                    .allowsHitTesting(false)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
            .contentShape(Rectangle())
            .gesture(
                SpatialTapGesture().onEnded { value in
                    guard rect.width > 0, rect.height > 0, rect.contains(value.location) else { return }
                    onSelect(NormalizedImagePoint(
                        x: min(1, max(0, (value.location.x - rect.minX) / rect.width)),
                        y: min(1, max(0, (value.location.y - rect.minY) / rect.height))
                    ))
                }
            )
            .accessibilityElement()
            .accessibilityLabel(accessibilityLabel)
        }
    }

    private func fittedRect(in container: CGSize) -> CGRect {
        guard imageWidth > 0, imageHeight > 0, container.width > 0, container.height > 0 else {
            return .zero
        }
        let scale = min(
            container.width / CGFloat(imageWidth),
            container.height / CGFloat(imageHeight)
        )
        let size = CGSize(width: CGFloat(imageWidth) * scale, height: CGFloat(imageHeight) * scale)
        return CGRect(
            x: (container.width - size.width) / 2,
            y: (container.height - size.height) / 2,
            width: size.width,
            height: size.height
        )
    }
}

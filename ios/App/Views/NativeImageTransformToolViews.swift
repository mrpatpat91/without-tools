import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct NativeTransformOutput {
    let sourceName: String
    let width: Int
    let height: Int
    let byteCount: Int
    let format: NativeRasterOutputFormat
    let url: URL

    init(sourceName: String, value: NativeRasterResult, url: URL) {
        self.sourceName = sourceName
        width = value.width
        height = value.height
        byteCount = value.data.count
        format = value.format
        self.url = url
    }
}

private struct NativeTransformOutputRow: View {
    @Environment(AppModel.self) private var model
    let output: NativeTransformOutput

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(output.url.lastPathComponent)
                .font(.headline)
                .lineLimit(2)
            Text(transformResultSummary(output))
                .font(.subheadline.monospacedDigit())
                .foregroundStyle(.secondary)
            ShareLink(
                item: GenericResultArtifact(url: output.url),
                preview: SharePreview(Text(output.url.lastPathComponent))
            ) {
                Label(
                    model.text(de: "Teilen oder sichern", en: "Share or save"),
                    systemImage: "square.and.arrow.up"
                )
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
    }
}

struct ImageConvertToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURLs: [URL] = []
    @State private var format: NativeRasterOutputFormat
    @State private var outputs: [NativeTransformOutput] = []
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var completedCount = 0
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        let requested = NativeRasterOutputFormat(rawValue: launchParameters["to"] ?? "")
        let available = NativeImageTransformService.availableOutputFormats
        _format = State(initialValue: requested.flatMap { available.contains($0) ? $0 : nil } ?? .jpg)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                conversionInputSection
                conversionFormatSection

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                conversionAction
                conversionResults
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
        ) { response in
            switch response {
            case let .success(urls):
                cancelProcessing()
                clearOutputs()
                if urls.count > NativeImageTransformSafetyLimits.production.maximumBatchFiles {
                    selectedURLs = []
                    errorMessage = transformErrorText(
                        NativeImageTransformError.tooManyFiles(
                            maximum: NativeImageTransformSafetyLimits.production.maximumBatchFiles
                        ),
                        model: model
                    )
                } else {
                    selectedURLs = urls
                    errorMessage = nil
                }
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: format) { _, _ in clearOutputs() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: !outputs.isEmpty) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelProcessing()
            clearOutputs()
        }
    }

    private var selectionSummary: String {
        model.text(
            de: selectedURLs.count == 1 ? selectedURLs[0].lastPathComponent : "\(selectedURLs.count) Bilder ausgewählt",
            en: selectedURLs.count == 1 ? selectedURLs[0].lastPathComponent : "\(selectedURLs.count) images selected"
        )
    }

    private var conversionInputSection: some View {
        ToolFormSection(title: model.text(de: "1. Bilder", en: "1. Images")) {
            Button { isImporting = true } label: {
                Label(
                    selectedURLs.isEmpty
                        ? model.text(de: "Bilder aus Dateien wählen", en: "Choose images from Files")
                        : selectionSummary,
                    systemImage: "photo.stack"
                )
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(model.text(
                de: "Öffnet die Dateiauswahl. Die Umwandlung beginnt erst nach deiner Bestätigung.",
                en: "Opens the file picker. Conversion starts only after your confirmation."
            ))
            Text(model.text(
                de: "Bis zu 20 Bilder, je 50 MiB und zusammen 300 MiB. Vollauflösung: höchstens 16 Megapixel und 8.192 px pro Kante. Format und Inhalt werden aus den Dateidaten erkannt; animierte Bilder verwenden das erste Bild.",
                en: "Up to 20 images, 50 MiB each and 300 MiB total. Full resolution is limited to 16 megapixels and 8,192 px per edge. Format and content are detected from the file bytes; animated images use their first frame."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var conversionFormatSection: some View {
        ToolFormSection(title: model.text(de: "2. Ausgabeformat", en: "2. Output format")) {
            Picker(model.text(de: "Format", en: "Format"), selection: $format) {
                ForEach(NativeImageTransformService.availableOutputFormats, id: \.self) { value in
                    Text(value.displayName).tag(value)
                }
            }
            Text(formatAvailabilityNote)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var conversionAction: some View {
        Button { startConversion() } label: {
            if isProcessing {
                HStack {
                    ProgressView().tint(PlatformSupport.backgroundColor)
                    Text(conversionProgressText)
                }
            } else {
                Label(
                    model.text(de: "Lokal umwandeln", en: "Convert locally"),
                    systemImage: "arrow.triangle.2.circlepath"
                )
            }
        }
        .buttonStyle(PrimaryActionButtonStyle())
        .disabled(selectedURLs.isEmpty || isProcessing)
    }

    @ViewBuilder
    private var conversionResults: some View {
        if !outputs.isEmpty {
            ResultCard {
                Text(conversionResultTitle)
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($resultIsFocused)
                ForEach(outputs, id: \.url) { output in
                    NativeTransformOutputRow(output: output)
                }
            }
            ResultAdView()
        }
    }

    private var conversionProgressText: String {
        let current = min(completedCount + 1, selectedURLs.count)
        return model.text(
            de: "Bild \(current) von \(selectedURLs.count) …",
            en: "Image \(current) of \(selectedURLs.count) …"
        )
    }

    private var conversionResultTitle: String {
        if outputs.count == 1 {
            return model.text(de: "Bild bereit", en: "Image ready")
        }
        return model.text(
            de: "\(outputs.count) Bilder bereit",
            en: "\(outputs.count) images ready"
        )
    }

    private var formatAvailabilityNote: String {
        let values = NativeImageTransformService.availableOutputFormats.map(\.displayName).joined(separator: " · ")
        return model.text(
            de: "Auf diesem Gerät verfügbar: \(values). WebP oder AVIF erscheinen nur mit einem lokalen Apple-Encoder. Metadaten werden nicht übernommen.",
            en: "Available on this device: \(values). WebP or AVIF appears only when a local Apple encoder exists. Metadata is not copied."
        )
    }

    private func startConversion() {
        guard !selectedURLs.isEmpty else { return }
        cancelProcessing()
        clearOutputs()
        errorMessage = nil
        completedCount = 0
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let sourceURLs = selectedURLs
        let requestedFormat = format
        processingTask = Task { @MainActor in
            var pending: [NativeTransformOutput] = []
            var handedOff = false
            defer {
                if !handedOff { removeOutputs(pending) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                try NativeImageTransformService.validateBatchFileURLs(sourceURLs)
                var totalOutputBytes: UInt64 = 0
                for (index, url) in sourceURLs.enumerated() {
                    try Task.checkCancellation()
                    let value = try await NativeImageTransformService.convertFile(
                        at: url,
                        to: requestedFormat
                    )
                    let bytes = UInt64(value.data.count)
                    let limit = NativeImageTransformSafetyLimits.production.maximumBatchOutputBytes
                    guard bytes <= limit - totalOutputBytes else {
                        throw NativeImageTransformError.batchOutputTooLarge(maximumBytes: limit)
                    }
                    totalOutputBytes += bytes
                    let outputURL = try TemporaryFiles.write(
                        value.data,
                        filename: convertedFilename(source: url, format: requestedFormat)
                    )
                    pending.append(NativeTransformOutput(
                        sourceName: url.lastPathComponent,
                        value: value,
                        url: outputURL
                    ))
                    guard activeRequestID == requestID else { return }
                    completedCount = index + 1
                }
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                outputs = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID {
                    errorMessage = transformErrorText(error, model: model)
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

    private func clearOutputs() {
        removeOutputs(outputs)
        outputs = []
    }

    private func removeOutputs(_ values: [NativeTransformOutput]) {
        values.forEach { TemporaryFiles.remove($0.url) }
    }
}

struct ImageEditToolView: View {
    private struct Preview {
        let data: Data
        let width: Int
        let height: Int
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var preview: Preview?
    @State private var cropMode: NativeImageEditCropMode
    @State private var cropOrientation = NativeCropRatioOrientation.landscape
    @State private var rotation = NativeImageQuarterTurn.none
    @State private var flipHorizontal = false
    @State private var flipVertical = false
    @State private var horizontal = 0.5
    @State private var vertical = 0.5
    @State private var zoom = 1.0
    @State private var freeWidthPercent = 100.0
    @State private var freeHeightPercent = 100.0
    @State private var format: NativeRasterOutputFormat
    @State private var result: NativeTransformOutput?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isLoadingPreview = false
    @State private var isProcessing = false
    @State private var previewTask: Task<Void, Never>?
    @State private var processingTask: Task<Void, Never>?
    @State private var activePreviewRequestID: UUID?
    @State private var activeProcessingRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _cropMode = State(
            initialValue: NativeImageEditCropMode(rawValue: launchParameters["crop"] ?? "") ?? .original
        )
        _cropOrientation = State(
            initialValue: NativeCropRatioOrientation(rawValue: launchParameters["orientation"] ?? "") ?? .landscape
        )
        let formats = Self.editorFormats
        let requested = NativeRasterOutputFormat(rawValue: launchParameters["format"] ?? "")
        _format = State(initialValue: requested.flatMap { formats.contains($0) ? $0 : nil } ?? .jpg)
    }

    private static var editorFormats: [NativeRasterOutputFormat] {
        NativeImageTransformService.availableOutputFormats.filter { $0 != .avif }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Bild", en: "1. Image")) {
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
                        de: "Öffnet die Dateiauswahl. Es wird noch nichts bearbeitet.",
                        en: "Opens the file picker. Nothing is edited yet."
                    ))
                    Text(model.text(
                        de: "Ein Bild bis 50 MiB, 16 Megapixel und 8.192 px pro Kante in voller Auflösung. Animierte Bilder verwenden nur das erste Bild.",
                        en: "One full-resolution image up to 50 MiB, 16 megapixels, and 8,192 px per edge. Animated images use only their first frame."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing || isLoadingPreview)

                if isLoadingPreview {
                    HStack {
                        ProgressView()
                        Text(model.text(de: "Sichere Vorschau wird geladen …", en: "Loading a bounded preview …"))
                    }
                    .accessibilityElement(children: .combine)
                }

                if let preview {
                    ToolFormSection(title: model.text(de: "2. Drehen und spiegeln", en: "2. Rotate and flip")) {
                        if let image = PlatformSupport.image(data: preview.data) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 320)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.primary.opacity(0.2)))
                                .accessibilityLabel(model.text(
                                    de: "Ausrichtungsnormalisierte Quellvorschau",
                                    en: "Orientation-normalized source preview"
                                ))
                        }
                        Text(model.text(
                            de: "Dies ist die Quellvorschau. Drehung, Spiegelung und der numerisch gewählte Ausschnitt werden beim Export direkt auf die Originalpixel angewendet.",
                            en: "This is the source preview. Rotation, flipping, and the numerically selected crop are applied directly to the original pixels during export."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        HStack {
                            Button { rotate(by: -1) } label: {
                                Label(model.text(de: "90° links", en: "90° left"), systemImage: "rotate.left")
                            }
                            Button { rotate(by: 1) } label: {
                                Label(model.text(de: "90° rechts", en: "90° right"), systemImage: "rotate.right")
                            }
                        }
                        .buttonStyle(.bordered)
                        Toggle(model.text(de: "Horizontal spiegeln", en: "Flip horizontally"), isOn: $flipHorizontal)
                        Toggle(model.text(de: "Vertikal spiegeln", en: "Flip vertically"), isOn: $flipVertical)
                        Text(transformSummary)
                            .font(.subheadline.monospacedDigit())
                    }
                    .disabled(isProcessing)

                    ToolFormSection(title: model.text(de: "3. Ausschnitt und Format", en: "3. Crop and format")) {
                        Picker(model.text(de: "Seitenverhältnis", en: "Crop ratio"), selection: $cropMode) {
                            ForEach(NativeImageEditCropMode.allCases, id: \.self) {
                                Text($0.displayName(languageCode: model.languageCode)).tag($0)
                            }
                        }
                        if cropMode.supportsOrientation {
                            Picker(model.text(de: "Ausrichtung", en: "Orientation"), selection: $cropOrientation) {
                                Text("\(model.text(de: "Querformat", en: "Landscape")) · \(cropMode.displayName(languageCode: model.languageCode, orientation: .landscape))")
                                    .tag(NativeCropRatioOrientation.landscape)
                                Text("\(model.text(de: "Hochformat", en: "Portrait")) · \(cropMode.displayName(languageCode: model.languageCode, orientation: .portrait))")
                                    .tag(NativeCropRatioOrientation.portrait)
                            }
                            .pickerStyle(.segmented)
                            .accessibilityLabel(model.text(de: "Ausrichtung des Ausschnitts", en: "Crop orientation"))
                            .accessibilityHint(model.text(
                                de: "Wechselt das feste Seitenverhältnis zwischen Quer- und Hochformat.",
                                en: "Switches the fixed crop ratio between landscape and portrait."
                            ))
                        }
                        if cropMode == .free {
                            percentageSlider(
                                title: model.text(de: "Breite des Ausschnitts", en: "Crop width"),
                                value: $freeWidthPercent,
                                range: 1...100
                            )
                            percentageSlider(
                                title: model.text(de: "Höhe des Ausschnitts", en: "Crop height"),
                                value: $freeHeightPercent,
                                range: 1...100
                            )
                        } else {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(model.text(de: "Zoom", en: "Zoom"))
                                    Spacer()
                                    Text(String(format: "%.1f×", zoom))
                                        .monospacedDigit()
                                        .foregroundStyle(.secondary)
                                }
                                Slider(value: $zoom, in: 1...8, step: 0.1)
                                    .accessibilityValue(String(format: "%.1f×", zoom))
                            }
                        }
                        percentageSlider(
                            title: model.text(de: "Position horizontal", en: "Horizontal position"),
                            value: $horizontal,
                            range: 0...1,
                            displayMultiplier: 100
                        )
                        percentageSlider(
                            title: model.text(de: "Position vertikal", en: "Vertical position"),
                            value: $vertical,
                            range: 0...1,
                            displayMultiplier: 100
                        )
                        if let dimensions = calculatedCropDimensions(preview: preview) {
                            Text(model.text(de: "Ergebnis", en: "Result") + ": \(dimensions.width) × \(dimensions.height) px")
                                .font(.subheadline.monospacedDigit())
                        }
                        Picker(model.text(de: "Ausgabeformat", en: "Output format"), selection: $format) {
                            ForEach(Self.editorFormats, id: \.self) {
                                Text($0.displayName).tag($0)
                            }
                        }
                        Button { resetEdits() } label: {
                            Label(model.text(de: "Bearbeitung zurücksetzen", en: "Reset edits"), systemImage: "arrow.counterclockwise")
                        }
                        .buttonStyle(.bordered)
                    }
                    .disabled(isProcessing)
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { exportEditedImage() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Bild wird lokal erstellt …", en: "Creating image locally …"))
                        }
                    } else {
                        Label(model.text(de: "Bearbeitetes Bild exportieren", en: "Export edited image"), systemImage: "crop.rotate")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || preview == nil || isLoadingPreview || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Bearbeitetes Bild bereit", en: "Edited image ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(transformResultSummary(result))
                            .font(.subheadline.monospacedDigit())
                        ShareLink(
                            item: GenericResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "Teilen oder sichern", en: "Share or save"), systemImage: "square.and.arrow.up")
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image]) { response in
            switch response {
            case let .success(url):
                cancelPreview()
                cancelProcessing()
                clearResult()
                selectedURL = url
                errorMessage = nil
                loadPreview(url)
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: editFingerprint) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelPreview()
            cancelProcessing()
            clearResult()
        }
    }

    private var editFingerprint: String {
        [
            cropMode.rawValue,
            cropOrientation.rawValue,
            rotation.rawValue,
            String(flipHorizontal),
            String(flipVertical),
            String(horizontal),
            String(vertical),
            String(zoom),
            String(freeWidthPercent),
            String(freeHeightPercent),
            format.rawValue,
        ].joined(separator: "|")
    }

    private var transformSummary: String {
        let rotationText = switch rotation {
        case .none: "0°"
        case .left: "−90°"
        case .right: "+90°"
        case .half: "180°"
        }
        return model.text(de: "Drehung", en: "Rotation") + ": \(rotationText)"
    }

    private func percentageSlider(
        title: String,
        value: Binding<Double>,
        range: ClosedRange<Double>,
        displayMultiplier: Double = 1
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(title)
                Spacer()
                Text("\(Int((value.wrappedValue * displayMultiplier).rounded())) %")
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
            Slider(value: value, in: range, step: range.upperBound <= 1 ? 0.01 : 1)
                .accessibilityValue("\(Int((value.wrappedValue * displayMultiplier).rounded())) %")
        }
    }

    private func rotate(by delta: Int) {
        let current = switch rotation {
        case .none: 0
        case .right: 1
        case .half: 2
        case .left: 3
        }
        rotation = switch (current + delta + 4) % 4 {
        case 1: .right
        case 2: .half
        case 3: .left
        default: .none
        }
    }

    private func resetEdits() {
        cropMode = .original
        cropOrientation = .landscape
        rotation = .none
        flipHorizontal = false
        flipVertical = false
        horizontal = 0.5
        vertical = 0.5
        zoom = 1
        freeWidthPercent = 100
        freeHeightPercent = 100
    }

    private func request() -> NativeImageEditRequest {
        NativeImageEditRequest(
            cropMode: cropMode,
            cropOrientation: cropOrientation,
            rotation: rotation,
            flipHorizontal: flipHorizontal,
            flipVertical: flipVertical,
            horizontalPosition: horizontal,
            verticalPosition: vertical,
            zoom: zoom,
            freeWidthPercent: freeWidthPercent,
            freeHeightPercent: freeHeightPercent,
            format: format
        )
    }

    private func calculatedCropDimensions(preview: Preview) -> (width: Int, height: Int)? {
        let swapsAxes = rotation == .left || rotation == .right
        let width = swapsAxes ? preview.height : preview.width
        let height = swapsAxes ? preview.width : preview.height
        guard let rectangle = try? NativeImageTransformService.cropRect(
            width: width,
            height: height,
            request: request()
        ) else { return nil }
        return (Int(rectangle.width), Int(rectangle.height))
    }

    private func loadPreview(_ url: URL) {
        cancelPreview()
        preview = nil
        isLoadingPreview = true
        let requestID = UUID()
        activePreviewRequestID = requestID
        previewTask = Task { @MainActor in
            defer {
                if activePreviewRequestID == requestID {
                    activePreviewRequestID = nil
                    isLoadingPreview = false
                }
            }
            do {
                let value = try await NativeImageTransformService.previewFile(at: url)
                try Task.checkCancellation()
                guard activePreviewRequestID == requestID, selectedURL == url else { return }
                preview = Preview(
                    data: value.pngData,
                    width: value.sourceWidth,
                    height: value.sourceHeight
                )
            } catch is CancellationError {
                return
            } catch {
                if activePreviewRequestID == requestID {
                    errorMessage = transformErrorText(error, model: model)
                }
            }
        }
    }

    private func exportEditedImage() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeProcessingRequestID = requestID
        let requested = request()
        processingTask = Task { @MainActor in
            var pendingURL: URL?
            var handedOff = false
            defer {
                if !handedOff, let pendingURL { TemporaryFiles.remove(pendingURL) }
                if activeProcessingRequestID == requestID {
                    activeProcessingRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await NativeImageTransformService.editFile(
                    at: selectedURL,
                    request: requested
                )
                try Task.checkCancellation()
                let url = try TemporaryFiles.write(
                    value.data,
                    filename: editedFilename(source: selectedURL, format: value.format)
                )
                pendingURL = url
                try Task.checkCancellation()
                guard activeProcessingRequestID == requestID else { return }
                result = NativeTransformOutput(
                    sourceName: selectedURL.lastPathComponent,
                    value: value,
                    url: url
                )
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeProcessingRequestID == requestID {
                    errorMessage = transformErrorText(error, model: model)
                }
            }
        }
    }

    private func cancelPreview() {
        activePreviewRequestID = nil
        previewTask?.cancel()
        previewTask = nil
        isLoadingPreview = false
    }

    private func cancelProcessing() {
        activeProcessingRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { TemporaryFiles.remove(result.url) }
        result = nil
    }
}

struct ImageResizeDimensionsToolView: View {
    private struct Preview {
        let data: Data
        let width: Int
        let height: Int
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var preview: Preview?
    @State private var mode: ImageResizeMode
    @State private var width: Double
    @State private var height: Double
    @State private var lockAspectRatio: Bool
    @State private var editedAxis: ImageResizeEditedAxis
    @State private var format: NativeRasterOutputFormat
    @State private var result: NativeTransformOutput?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isLoadingPreview = false
    @State private var isProcessing = false
    @State private var previewTask: Task<Void, Never>?
    @State private var processingTask: Task<Void, Never>?
    @State private var activePreviewRequestID: UUID?
    @State private var activeProcessingRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        let requestedMode = ImageResizeMode(rawValue: launchParameters["mode"] ?? "") ?? .pixels
        let requestedWidth = Self.positiveValue(launchParameters["width"])
        let requestedHeight = Self.positiveValue(launchParameters["height"])
        _mode = State(initialValue: requestedMode)
        _width = State(initialValue: requestedWidth ?? (requestedMode == .percent ? 100 : 0))
        _height = State(initialValue: requestedHeight ?? (requestedMode == .percent ? 100 : 0))
        _lockAspectRatio = State(
            initialValue: Self.boolValue(launchParameters["lock_aspect_ratio"]) ?? true
        )
        _editedAxis = State(
            initialValue: requestedWidth == nil && requestedHeight != nil ? .height : .width
        )
        let formats = Self.resizeFormats
        let requestedFormat = NativeRasterOutputFormat(rawValue: launchParameters["format"] ?? "")
        _format = State(initialValue: requestedFormat.flatMap { formats.contains($0) ? $0 : nil } ?? .jpg)
    }

    private static var resizeFormats: [NativeRasterOutputFormat] {
        NativeImageTransformService.availableOutputFormats.filter { $0 != .avif }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Bild", en: "1. Image")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Bild aus Dateien wählen", en: "Choose image from Files"),
                            systemImage: "photo.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Text(model.text(
                        de: "Ein Bild bis 50 MiB. Ausgaben sind auf 8.192 px pro Kante und 16 Megapixel begrenzt.",
                        en: "One image up to 50 MiB. Outputs are limited to 8,192 px per edge and 16 megapixels."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing || isLoadingPreview)

                if isLoadingPreview {
                    HStack {
                        ProgressView()
                        Text(model.text(de: "Bilddaten werden geprüft …", en: "Checking image data …"))
                    }
                    .accessibilityElement(children: .combine)
                }

                if let preview {
                    ToolFormSection(title: model.text(de: "2. Abmessungen", en: "2. Dimensions")) {
                        if let image = PlatformSupport.image(data: preview.data) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 280)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                                .accessibilityLabel(model.text(de: "Quellbild", en: "Source image"))
                        }
                        Text(model.text(de: "Original", en: "Original") + ": \(preview.width) × \(preview.height) px")
                            .font(.subheadline.monospacedDigit())
                        Picker(model.text(de: "Modus", en: "Mode"), selection: $mode) {
                            Text(model.text(de: "Pixel", en: "Pixels")).tag(ImageResizeMode.pixels)
                            Text(model.text(de: "Prozent", en: "Percent")).tag(ImageResizeMode.percent)
                        }
                        .pickerStyle(.segmented)
                        HStack {
                            VStack(alignment: .leading) {
                                Text(model.text(de: "Breite", en: "Width") + unitSuffix)
                                    .font(.caption)
                                TextField(
                                    model.text(de: "Breite", en: "Width"),
                                    value: $width,
                                    format: .number
                                )
                                .withoutDecimalKeyboard()
                                .textFieldStyle(.roundedBorder)
                                .onChange(of: width) { _, _ in editedAxis = .width }
                            }
                            VStack(alignment: .leading) {
                                Text(model.text(de: "Höhe", en: "Height") + unitSuffix)
                                    .font(.caption)
                                TextField(
                                    model.text(de: "Höhe", en: "Height"),
                                    value: $height,
                                    format: .number
                                )
                                .withoutDecimalKeyboard()
                                .textFieldStyle(.roundedBorder)
                                .onChange(of: height) { _, _ in editedAxis = .height }
                            }
                        }
                        Toggle(model.text(de: "Seitenverhältnis beibehalten", en: "Keep aspect ratio"), isOn: $lockAspectRatio)
                        VStack(alignment: .leading, spacing: 8) {
                            Text(model.text(de: "Presets", en: "Presets"))
                                .font(.caption)
                            HStack {
                                Button("50 %") { applyPercentPreset(50) }
                                Button(model.text(de: "Lange Kante 1920", en: "Long edge 1920")) { applyLongEdge(1_920, preview: preview) }
                                Button(model.text(de: "Lange Kante 1080", en: "Long edge 1080")) { applyLongEdge(1_080, preview: preview) }
                            }
                            .buttonStyle(.bordered)
                        }
                        if let dimensions = calculatedDimensions(preview: preview) {
                            Text(model.text(de: "Ausgabe", en: "Output") + ": \(dimensions.width) × \(dimensions.height) px")
                                .font(.headline.monospacedDigit())
                        } else {
                            Text(model.text(
                                de: "Bitte positive Werte innerhalb der lokalen Ausgabegrenzen eingeben.",
                                en: "Enter positive values within the local output limits."
                            ))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        Picker(model.text(de: "Ausgabeformat", en: "Output format"), selection: $format) {
                            ForEach(Self.resizeFormats, id: \.self) {
                                Text($0.displayName).tag($0)
                            }
                        }
                        Text(model.text(
                            de: "Metadaten werden nicht übernommen. JPG füllt transparente Bereiche weiß.",
                            en: "Metadata is not copied. JPG fills transparent areas with white."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }
                    .disabled(isProcessing)
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { exportResizedImage() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Bildgröße wird lokal geändert …", en: "Resizing image locally …"))
                        }
                    } else {
                        Label(model.text(de: "Bild exportieren", en: "Export image"), systemImage: "arrow.up.left.and.arrow.down.right")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(
                    selectedURL == nil
                        || preview == nil
                        || calculatedDimensions(preview: preview) == nil
                        || isLoadingPreview
                        || isProcessing
                )

                if let result {
                    ResultCard {
                        Text(model.text(de: "Skaliertes Bild bereit", en: "Resized image ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(transformResultSummary(result))
                            .font(.subheadline.monospacedDigit())
                        ShareLink(
                            item: GenericResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "Teilen oder sichern", en: "Share or save"), systemImage: "square.and.arrow.up")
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image]) { response in
            switch response {
            case let .success(url):
                cancelPreview()
                cancelProcessing()
                clearResult()
                selectedURL = url
                errorMessage = nil
                loadPreview(url)
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: mode) { oldValue, newValue in
            guard oldValue != newValue else { return }
            if newValue == .percent {
                width = 100
                height = 100
            } else if let preview {
                width = Double(preview.width)
                height = Double(preview.height)
            }
            editedAxis = .width
            clearResult()
        }
        .onChange(of: resizeFingerprint) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelPreview()
            cancelProcessing()
            clearResult()
        }
    }

    private var unitSuffix: String { mode == .pixels ? " · px" : " · %" }

    private var resizeFingerprint: String {
        [
            mode.rawValue,
            String(width),
            String(height),
            String(lockAspectRatio),
            editedAxis.rawValue,
            format.rawValue,
        ].joined(separator: "|")
    }

    private func request() -> NativeImageDimensionRequest {
        NativeImageDimensionRequest(
            mode: mode,
            width: width,
            height: height,
            lockAspectRatio: lockAspectRatio,
            editedAxis: editedAxis,
            format: format
        )
    }

    private func calculatedDimensions(preview: Preview?) -> (width: Int, height: Int)? {
        guard let preview else { return nil }
        guard let value = try? ImageResizeService.calculate(
            sourceWidth: preview.width,
            sourceHeight: preview.height,
            request: ImageResizeRequest(
                mode: mode,
                width: width,
                height: height,
                lockAspectRatio: lockAspectRatio,
                editedAxis: editedAxis
            )
        ), value.width <= NativeImageTransformSafetyLimits.production.maximumOutputEdge,
           value.height <= NativeImageTransformSafetyLimits.production.maximumOutputEdge,
           value.width <= Int.max / value.height,
           value.width * value.height <= NativeImageTransformSafetyLimits.production.maximumOutputPixelCount else {
            return nil
        }
        return (value.width, value.height)
    }

    private func applyPercentPreset(_ value: Double) {
        mode = .percent
        width = value
        height = value
        lockAspectRatio = true
        editedAxis = .width
    }

    private func applyLongEdge(_ edge: Int, preview: Preview) {
        let scale = Double(edge) / Double(max(preview.width, preview.height))
        mode = .pixels
        width = Double(max(1, Int((Double(preview.width) * scale).rounded())))
        height = Double(max(1, Int((Double(preview.height) * scale).rounded())))
        lockAspectRatio = true
        editedAxis = preview.width >= preview.height ? .width : .height
    }

    private func loadPreview(_ url: URL) {
        cancelPreview()
        preview = nil
        isLoadingPreview = true
        let requestID = UUID()
        activePreviewRequestID = requestID
        previewTask = Task { @MainActor in
            defer {
                if activePreviewRequestID == requestID {
                    activePreviewRequestID = nil
                    isLoadingPreview = false
                }
            }
            do {
                let value = try await NativeImageTransformService.previewFile(at: url)
                try Task.checkCancellation()
                guard activePreviewRequestID == requestID, selectedURL == url else { return }
                preview = Preview(
                    data: value.pngData,
                    width: value.sourceWidth,
                    height: value.sourceHeight
                )
                if mode == .pixels {
                    if width <= 0 { width = Double(value.sourceWidth) }
                    if height <= 0 { height = Double(value.sourceHeight) }
                }
            } catch is CancellationError {
                return
            } catch {
                if activePreviewRequestID == requestID {
                    errorMessage = transformErrorText(error, model: model)
                }
            }
        }
    }

    private func exportResizedImage() {
        guard let selectedURL, let preview, calculatedDimensions(preview: preview) != nil else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeProcessingRequestID = requestID
        let requested = request()
        processingTask = Task { @MainActor in
            var pendingURL: URL?
            var handedOff = false
            defer {
                if !handedOff, let pendingURL { TemporaryFiles.remove(pendingURL) }
                if activeProcessingRequestID == requestID {
                    activeProcessingRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await NativeImageTransformService.resizeFile(
                    at: selectedURL,
                    request: requested
                )
                try Task.checkCancellation()
                let url = try TemporaryFiles.write(
                    value.data,
                    filename: resizedFilename(source: selectedURL, format: value.format)
                )
                pendingURL = url
                try Task.checkCancellation()
                guard activeProcessingRequestID == requestID else { return }
                result = NativeTransformOutput(
                    sourceName: selectedURL.lastPathComponent,
                    value: value,
                    url: url
                )
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeProcessingRequestID == requestID {
                    errorMessage = transformErrorText(error, model: model)
                }
            }
        }
    }

    private func cancelPreview() {
        activePreviewRequestID = nil
        previewTask?.cancel()
        previewTask = nil
        isLoadingPreview = false
    }

    private func cancelProcessing() {
        activeProcessingRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { TemporaryFiles.remove(result.url) }
        result = nil
    }

    private static func positiveValue(_ raw: String?) -> Double? {
        guard let raw, let value = Double(raw), value.isFinite, value > 0 else { return nil }
        return value
    }

    private static func boolValue(_ raw: String?) -> Bool? {
        switch raw?.lowercased() {
        case "true", "1": true
        case "false", "0": false
        default: nil
        }
    }
}

private func convertedFilename(source: URL, format: NativeRasterOutputFormat) -> String {
    transformFilename(source: source, suffix: "converted", format: format)
}

private func editedFilename(source: URL, format: NativeRasterOutputFormat) -> String {
    transformFilename(source: source, suffix: "edited", format: format)
}

private func resizedFilename(source: URL, format: NativeRasterOutputFormat) -> String {
    transformFilename(source: source, suffix: "resized", format: format)
}

private func transformFilename(
    source: URL,
    suffix: String,
    format: NativeRasterOutputFormat
) -> String {
    let stem = source.deletingPathExtension().lastPathComponent
    return TemporaryFiles.safeFilename("\(stem)-\(suffix).\(format.filenameExtension)")
}

private func transformResultSummary(_ value: NativeTransformOutput) -> String {
    let bytes = ByteCountFormatter.string(fromByteCount: Int64(value.byteCount), countStyle: .file)
    return "\(value.width) × \(value.height) px · \(bytes)"
}

@MainActor
private func transformErrorText(_ error: Error, model: AppModel) -> String {
    guard let error = error as? NativeImageTransformError else {
        return model.errorText(for: error)
    }
    return switch error {
    case .invalidLimits:
        model.text(de: "Die lokalen Sicherheitsgrenzen sind ungültig.", en: "The local safety limits are invalid.")
    case .unsupportedInputFormat:
        model.text(
            de: "Die Datei ist kein unterstütztes JPG-, PNG-, WebP-, AVIF-, GIF-, BMP-, HEIC- oder HEIF-Bild auf diesem Gerät.",
            en: "The file is not a supported JPG, PNG, WebP, AVIF, GIF, BMP, HEIC, or HEIF image on this device."
        )
    case let .unsupportedOutputFormat(format):
        model.text(
            de: "Dieses Gerät stellt keinen lokalen \(format.displayName)-Encoder bereit.",
            en: "This device does not provide a local \(format.displayName) encoder."
        )
    case let .inputTooLarge(maximumBytes):
        model.text(
            de: "Das Bild überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
            en: "The image exceeds the local \(maximumBytes / 1_048_576) MB limit."
        )
    case let .batchInputTooLarge(maximumBytes):
        model.text(
            de: "Die Auswahl überschreitet das lokale Stapellimit von \(maximumBytes / 1_048_576) MB.",
            en: "The selection exceeds the local \(maximumBytes / 1_048_576) MB batch limit."
        )
    case let .batchOutputTooLarge(maximumBytes):
        model.text(
            de: "Die Ergebnisse überschreiten das lokale Stapellimit von \(maximumBytes / 1_048_576) MB.",
            en: "The results exceed the local \(maximumBytes / 1_048_576) MB batch limit."
        )
    case let .tooManyFiles(maximum):
        model.text(de: "Wähle höchstens \(maximum) Bilder.", en: "Choose no more than \(maximum) images.")
    case .invalidDimensions, .invalidCrop, .invalidOptions:
        model.text(de: "Prüfe Abmessungen, Ausschnitt und Format.", en: "Check the dimensions, crop, and format.")
    case let .sourceLimitExceeded(maximumPixels, maximumEdge):
        model.text(
            de: "Das Quellbild darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) px pro Kante haben.",
            en: "The source must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
        )
    case let .decodedLimitExceeded(maximumPixels):
        model.text(
            de: "Die Bearbeitung in voller Auflösung ist auf \(maximumPixels / 1_000_000) Megapixel begrenzt.",
            en: "Full-resolution processing is limited to \(maximumPixels / 1_000_000) megapixels."
        )
    case let .outputLimitExceeded(maximumPixels, maximumEdge):
        model.text(
            de: "Die Ausgabe darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) px pro Kante haben.",
            en: "The output must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
        )
    case .allocationFailed:
        model.text(de: "Das Bild ist für den verfügbaren Gerätespeicher zu groß.", en: "The image is too large for available device memory.")
    case .encodingFailed:
        model.text(de: "Das Bild konnte nicht lokal codiert werden.", en: "The image could not be encoded locally.")
    case let .outputTooLarge(maximumBytes):
        model.text(
            de: "Das Ergebnis überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
            en: "The result exceeds the local \(maximumBytes / 1_048_576) MB limit."
        )
    }
}

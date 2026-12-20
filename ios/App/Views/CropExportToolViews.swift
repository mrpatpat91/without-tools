import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

struct SocialCropToolView: View {
    private struct Preview {
        let data: Data
        let width: Int
        let height: Int
    }

    private struct Result {
        let value: NativeSocialCropResult
        let url: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var preset: SocialImagePreset
    @State private var horizontal = 0.5
    @State private var vertical = 0.5
    @State private var zoom = 1.0
    @State private var preview: Preview?
    @State private var result: Result?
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
        // Only the canonical typed preset is accepted. Every unknown key or value is discarded.
        _preset = State(
            initialValue: SocialImagePreset(rawValue: launchParameters["preset"] ?? "")
                ?? .instagramPost
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Format und Bild", en: "1. Format and image")) {
                    Picker(model.text(de: "Social-Format", en: "Social format"), selection: $preset) {
                        ForEach(SocialImagePreset.allCases, id: \.self) { value in
                            Text("\(value.displayName(languageCode: model.languageCode)) · \(value.width) × \(value.height) px")
                                .tag(value)
                        }
                    }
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
                        de: "Öffnet die Dateiauswahl. Exportiert wird erst nach deiner Bestätigung.",
                        en: "Opens the file picker. Export starts only after your confirmation."
                    ))
                    Text(model.text(
                        de: "Ein Bild, höchstens 50 MB und 24 Megapixel dekodiert. Animierte Bilder verwenden nur das erste Bild.",
                        en: "One image, up to 50 MB and 24 decoded megapixels. Animated images use only their first frame."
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

                if let preview, let image = PlatformSupport.image(data: preview.data) {
                    ToolFormSection(title: model.text(de: "2. Ausschnitt", en: "2. Crop")) {
                        AdjustableCropPreview(
                            image: image,
                            sourceWidth: preview.width,
                            sourceHeight: preview.height,
                            targetWidth: preset.width,
                            targetHeight: preset.height,
                            selection: selection,
                            showsPassportGuides: false,
                            accessibilityLabel: model.text(
                                de: "Vorschau des Social-Ausschnitts",
                                en: "Social crop preview"
                            ),
                            accessibilityHint: model.text(
                                de: "Der Export wird direkt aus dem Originalbild berechnet, nicht aus dieser Vorschau.",
                                en: "Export is calculated directly from the original image, not from this preview."
                            )
                        )
                        cropControls
                        Button {
                            resetCrop()
                        } label: {
                            Label(model.text(de: "Mittigen Ausschnitt wiederherstellen", en: "Reset centred crop"), systemImage: "scope")
                        }
                        .buttonStyle(.bordered)
                        Text(model.text(
                            de: "Die Vorschau dient nur zur Auswahl. Das JPG wird in exakter Zielauflösung direkt aus den normalisierten Originalpixeln erstellt.",
                            en: "The preview is only for choosing the crop. The exact-size JPG is rendered directly from the orientation-normalized original pixels."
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

                Button { exportSocialImage() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "JPG wird lokal erstellt …", en: "Creating JPG locally …"))
                        }
                    } else {
                        Label(model.text(de: "JPG in Zielauflösung exportieren", en: "Export exact-size JPG"), systemImage: "crop")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || preview == nil || isLoadingPreview || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Social-JPG bereit", en: "Social JPG ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        if let image = PlatformSupport.image(data: result.value.output.data) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 420)
                                .accessibilityLabel(model.text(de: "Exportiertes Social-Bild", en: "Exported social image"))
                        }
                        Text("\(result.value.preset.displayName(languageCode: model.languageCode)) · \(result.value.output.width) × \(result.value.output.height) px · \(formattedBytes(result.value.output.data.count))")
                            .font(.subheadline.monospacedDigit())
                        ShareLink(
                            item: JPEGResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "JPG teilen oder sichern", en: "Share or save JPG"), systemImage: "square.and.arrow.up")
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
                loadPreview(for: url)
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: preset) { _, _ in clearResult() }
        .onChange(of: horizontal) { _, _ in clearResult() }
        .onChange(of: vertical) { _, _ in clearResult() }
        .onChange(of: zoom) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelPreview()
            cancelProcessing()
            clearResult()
        }
    }

    private var cropControls: some View {
        VStack(alignment: .leading, spacing: 14) {
            cropSlider(
                title: model.text(de: "Zoom", en: "Zoom"),
                value: $zoom,
                range: 1...NativeCropExportLimits.maximumZoom,
                step: 0.1,
                valueText: String(format: "%.1f×", zoom),
                hint: model.text(de: "1 zeigt den größten passenden Ausschnitt.", en: "1 shows the largest crop that fits.")
            )
            cropSlider(
                title: model.text(de: "Horizontal", en: "Horizontal"),
                value: $horizontal,
                range: 0...1,
                step: 0.01,
                valueText: "\(Int((horizontal * 100).rounded())) %",
                hint: model.text(de: "0 ist links, 100 ist rechts.", en: "0 is left and 100 is right.")
            )
            cropSlider(
                title: model.text(de: "Vertikal", en: "Vertical"),
                value: $vertical,
                range: 0...1,
                step: 0.01,
                valueText: "\(Int((vertical * 100).rounded())) %",
                hint: model.text(de: "0 ist oben, 100 ist unten.", en: "0 is top and 100 is bottom.")
            )
        }
    }

    private func cropSlider(
        title: String,
        value: Binding<Double>,
        range: ClosedRange<Double>,
        step: Double,
        valueText: String,
        hint: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(title)
                Spacer()
                Text(valueText).monospacedDigit().foregroundStyle(.secondary)
            }
            Slider(value: value, in: range, step: step) { Text(title) }
                .accessibilityValue(valueText)
                .accessibilityHint(hint)
        }
    }

    private var selection: NormalizedCropSelection {
        NormalizedCropSelection(horizontal: horizontal, vertical: vertical, zoom: zoom)
    }

    private func resetCrop() {
        horizontal = 0.5
        vertical = 0.5
        zoom = 1
    }

    private func loadPreview(for url: URL) {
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
                let value = try await ImagePreviewService.previewFile(at: url)
                try Task.checkCancellation()
                guard activePreviewRequestID == requestID, selectedURL == url else { return }
                preview = Preview(data: value.data, width: value.width, height: value.height)
            } catch is CancellationError {
                return
            } catch {
                if activePreviewRequestID == requestID {
                    errorMessage = cropExportErrorText(error, model: model)
                }
            }
        }
    }

    private func exportSocialImage() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeProcessingRequestID = requestID
        let requestedPreset = preset
        let requestedSelection = selection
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
                let value = try await NativeCropExportService.socialFile(
                    at: selectedURL,
                    preset: requestedPreset,
                    selection: requestedSelection
                )
                try Task.checkCancellation()
                let url = try TemporaryFiles.write(
                    value.output.data,
                    filename: "without-social-\(requestedPreset.rawValue)-\(requestedPreset.width)x\(requestedPreset.height).jpg"
                )
                pendingURL = url
                try Task.checkCancellation()
                guard activeProcessingRequestID == requestID else { return }
                result = Result(value: value, url: url)
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeProcessingRequestID == requestID {
                    errorMessage = cropExportErrorText(error, model: model)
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
        if let url = result?.url { TemporaryFiles.remove(url) }
        result = nil
    }

    private func formattedBytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }
}

struct PassportPhotoToolView: View {
    private struct Preview {
        let data: Data
        let width: Int
        let height: Int
    }

    private struct Result {
        let value: NativePassportPhotoResult
        let photoURL: URL
        let sheetURL: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var horizontal = 0.5
    @State private var vertical = 0.5
    @State private var zoom = 1.0
    @State private var preview: Preview?
    @State private var result: Result?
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

    init(entry: ToolCatalogEntry) {
        self.entry = entry
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Porträt", en: "1. Portrait")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Porträt aus Dateien wählen", en: "Choose portrait from Files"),
                            systemImage: "person.crop.rectangle.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Fotos werden erst nach deiner Bestätigung erstellt.",
                        en: "Opens the file picker. Photos are created only after your confirmation."
                    ))
                    Text(model.text(
                        de: "Ein Bild, höchstens 50 MB und 24 Megapixel dekodiert. Animierte Bilder verwenden nur das erste Bild.",
                        en: "One image, up to 50 MB and 24 decoded megapixels. Animated images use only their first frame."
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

                if let preview, let image = PlatformSupport.image(data: preview.data) {
                    ToolFormSection(title: model.text(de: "2. Ausschnitt und Hilfslinien", en: "2. Crop and guides")) {
                        AdjustableCropPreview(
                            image: image,
                            sourceWidth: preview.width,
                            sourceHeight: preview.height,
                            targetWidth: PassportPhotoContract.photoWidth,
                            targetHeight: PassportPhotoContract.photoHeight,
                            selection: selection,
                            showsPassportGuides: true,
                            accessibilityLabel: model.text(de: "Vorschau des Passfoto-Ausschnitts", en: "Passport-photo crop preview"),
                            accessibilityHint: model.text(
                                de: "Durchgezogene Linien zeigen die Kopfhöhenzone, gestrichelte Linien die Augenzone. Dies ist keine amtliche Prüfung.",
                                en: "Solid lines show the head-height zone and dashed lines the eye zone. This is not an official check."
                            )
                        )
                        passportCropControls
                        Button { resetCrop() } label: {
                            Label(model.text(de: "Mittigen Ausschnitt wiederherstellen", en: "Reset centred crop"), systemImage: "scope")
                        }
                        .buttonStyle(.bordered)
                        Text(model.text(
                            de: "Durchgezogen: Kopfhöhenzone · gestrichelt: Augenzone. Für Anträge auf deutsche Reisepässe und Personalausweise im Inland müssen Lichtbilder seit 1. Mai 2025 digital vorliegen: aufgenommen bei der Behörde oder von einem registrierten inländischen Fotodienstleister. Bei deutschen Auslandsvertretungen können Ausnahmen gelten und Papierbilder erforderlich sein. Diese JPG-/Papierausgabe ist kein behördlicher digitaler Übermittlungsweg und prüft weder Biometrie noch Annahme; maßgeblich ist die zuständige Behörde.",
                            en: "Solid: head-height zone · dashed: eye zone. For German passport and identity-card applications in Germany, photos must be supplied digitally since 1 May 2025: captured at the authority or by a registered domestic photo provider. German missions abroad may apply exceptions and may require a paper photo. This JPG/print output is not an official digital transfer route and verifies neither biometrics nor acceptance; check with the responsible authority."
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

                Button { createPassportPhotos() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Fotos werden lokal erstellt …", en: "Creating photos locally …"))
                        }
                    } else {
                        Label(model.text(de: "Einzelfoto und Druckbogen erstellen", en: "Create photo and print sheet"), systemImage: "person.crop.rectangle")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || preview == nil || isLoadingPreview || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Beide JPGs bereit", en: "Both JPGs ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        if let image = PlatformSupport.image(data: result.value.photo.data) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 420)
                                .accessibilityLabel(model.text(de: "Erstelltes Passfoto", en: "Created passport photo"))
                        }
                        Text(model.text(
                            de: "Einzelfoto: 413 × 531 px · 35 × 45 mm · 300 dpi",
                            en: "Single photo: 413 × 531 px · 35 × 45 mm · 300 dpi"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(
                            item: JPEGResultArtifact(url: result.photoURL),
                            preview: SharePreview(Text(result.photoURL.lastPathComponent))
                        ) {
                            Label(model.text(de: "Einzelfoto teilen oder sichern", en: "Share or save single photo"), systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)
                        Text(model.text(
                            de: "Druckbogen: 1181 × 1772 px · 10 × 15 cm · 6 Fotos · 300 dpi",
                            en: "Print sheet: 1181 × 1772 px · 10 × 15 cm · 6 photos · 300 dpi"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(
                            item: JPEGResultArtifact(url: result.sheetURL),
                            preview: SharePreview(Text(result.sheetURL.lastPathComponent))
                        ) {
                            Label(model.text(de: "Druckbogen teilen oder sichern", en: "Share or save print sheet"), systemImage: "square.and.arrow.up.on.square")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        Text(model.text(
                            de: "Bitte prüfe vor Verwendung die aktuellen Vorgaben der zuständigen Behörde.",
                            en: "Check the responsible authority's current requirements before use."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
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
                loadPreview(for: url)
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: horizontal) { _, _ in clearResult() }
        .onChange(of: vertical) { _, _ in clearResult() }
        .onChange(of: zoom) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelPreview()
            cancelProcessing()
            clearResult()
        }
    }

    private var passportCropControls: some View {
        VStack(alignment: .leading, spacing: 14) {
            passportSlider(
                title: model.text(de: "Zoom", en: "Zoom"),
                value: $zoom,
                range: 1...NativeCropExportLimits.maximumZoom,
                step: 0.1,
                valueText: String(format: "%.1f×", zoom),
                hint: model.text(de: "1 zeigt den größten 7-zu-9-Ausschnitt.", en: "1 shows the largest 7-to-9 crop.")
            )
            passportSlider(
                title: model.text(de: "Horizontal", en: "Horizontal"),
                value: $horizontal,
                range: 0...1,
                step: 0.01,
                valueText: "\(Int((horizontal * 100).rounded())) %",
                hint: model.text(de: "0 ist links, 100 ist rechts.", en: "0 is left and 100 is right.")
            )
            passportSlider(
                title: model.text(de: "Vertikal", en: "Vertical"),
                value: $vertical,
                range: 0...1,
                step: 0.01,
                valueText: "\(Int((vertical * 100).rounded())) %",
                hint: model.text(de: "0 ist oben, 100 ist unten.", en: "0 is top and 100 is bottom.")
            )
        }
    }

    private func passportSlider(
        title: String,
        value: Binding<Double>,
        range: ClosedRange<Double>,
        step: Double,
        valueText: String,
        hint: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(title)
                Spacer()
                Text(valueText).monospacedDigit().foregroundStyle(.secondary)
            }
            Slider(value: value, in: range, step: step) { Text(title) }
                .accessibilityValue(valueText)
                .accessibilityHint(hint)
        }
    }

    private var selection: NormalizedCropSelection {
        NormalizedCropSelection(horizontal: horizontal, vertical: vertical, zoom: zoom)
    }

    private func resetCrop() {
        horizontal = 0.5
        vertical = 0.5
        zoom = 1
    }

    private func loadPreview(for url: URL) {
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
                let value = try await ImagePreviewService.previewFile(at: url)
                try Task.checkCancellation()
                guard activePreviewRequestID == requestID, selectedURL == url else { return }
                preview = Preview(data: value.data, width: value.width, height: value.height)
            } catch is CancellationError {
                return
            } catch {
                if activePreviewRequestID == requestID {
                    errorMessage = cropExportErrorText(error, model: model)
                }
            }
        }
    }

    private func createPassportPhotos() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeProcessingRequestID = requestID
        let requestedSelection = selection
        processingTask = Task { @MainActor in
            var pendingURLs: [URL] = []
            var handedOff = false
            defer {
                if !handedOff { pendingURLs.forEach { TemporaryFiles.remove($0) } }
                if activeProcessingRequestID == requestID {
                    activeProcessingRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await NativeCropExportService.passportFile(
                    at: selectedURL,
                    selection: requestedSelection
                )
                try Task.checkCancellation()
                let photoURL = try TemporaryFiles.write(
                    value.photo.data,
                    filename: "without-passport-photo-35x45mm.jpg"
                )
                pendingURLs.append(photoURL)
                let sheetURL = try TemporaryFiles.write(
                    value.sheet.data,
                    filename: "without-passport-sheet-10x15cm.jpg"
                )
                pendingURLs.append(sheetURL)
                try Task.checkCancellation()
                guard activeProcessingRequestID == requestID else { return }
                result = Result(value: value, photoURL: photoURL, sheetURL: sheetURL)
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeProcessingRequestID == requestID {
                    errorMessage = cropExportErrorText(error, model: model)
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
        if let result {
            TemporaryFiles.remove(result.photoURL)
            TemporaryFiles.remove(result.sheetURL)
        }
        result = nil
    }
}

private struct AdjustableCropPreview: View {
    let image: Image
    let sourceWidth: Int
    let sourceHeight: Int
    let targetWidth: Int
    let targetHeight: Int
    let selection: NormalizedCropSelection
    let showsPassportGuides: Bool
    let accessibilityLabel: String
    let accessibilityHint: String

    var body: some View {
        Color.white
            .aspectRatio(Double(sourceWidth) / Double(sourceHeight), contentMode: .fit)
            .overlay {
                image.resizable().scaledToFit()
            }
            .overlay {
                GeometryReader { geometry in
                    Canvas { context, size in
                        drawOverlay(context: &context, size: size)
                    }
                }
            }
            .frame(maxHeight: 420)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.primary.opacity(0.25)))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(accessibilityLabel)
            .accessibilityValue(
                "\(targetWidth) × \(targetHeight), \(Int((selection.horizontal * 100).rounded())) %, \(Int((selection.vertical * 100).rounded())) %, \(String(format: "%.1f", selection.zoom))×"
            )
            .accessibilityHint(accessibilityHint)
    }

    private func drawOverlay(context: inout GraphicsContext, size: CGSize) {
        guard let crop = try? CropExportGeometry.cropRect(
            sourceWidth: sourceWidth,
            sourceHeight: sourceHeight,
            targetWidth: targetWidth,
            targetHeight: targetHeight,
            selection: selection
        ) else { return }
        let scaleX = size.width / Double(sourceWidth)
        let scaleY = size.height / Double(sourceHeight)
        let rectangle = CGRect(
            x: crop.x * scaleX,
            y: crop.y * scaleY,
            width: crop.width * scaleX,
            height: crop.height * scaleY
        )

        var shade = Path()
        shade.addRect(CGRect(x: 0, y: 0, width: size.width, height: max(0, rectangle.minY)))
        shade.addRect(CGRect(x: 0, y: rectangle.maxY, width: size.width, height: max(0, size.height - rectangle.maxY)))
        shade.addRect(CGRect(x: 0, y: rectangle.minY, width: max(0, rectangle.minX), height: rectangle.height))
        shade.addRect(CGRect(x: rectangle.maxX, y: rectangle.minY, width: max(0, size.width - rectangle.maxX), height: rectangle.height))
        context.fill(shade, with: .color(.black.opacity(0.58)))

        var border = Path()
        border.addRect(rectangle)
        context.stroke(border, with: .color(.white), style: StrokeStyle(lineWidth: 3))
        context.stroke(border, with: .color(.black), style: StrokeStyle(lineWidth: 1))

        guard showsPassportGuides else { return }
        drawGuideLines(context: &context, rectangle: rectangle, fractions: [0.12, 0.82], dashed: false)
        drawGuideLines(context: &context, rectangle: rectangle, fractions: [0.38, 0.5], dashed: true)
    }

    private func drawGuideLines(
        context: inout GraphicsContext,
        rectangle: CGRect,
        fractions: [Double],
        dashed: Bool
    ) {
        var path = Path()
        for fraction in fractions {
            let y = rectangle.minY + rectangle.height * fraction
            path.move(to: CGPoint(x: rectangle.minX, y: y))
            path.addLine(to: CGPoint(x: rectangle.maxX, y: y))
        }
        let outerStyle = StrokeStyle(lineWidth: 3, dash: dashed ? [8, 6] : [])
        let innerStyle = StrokeStyle(lineWidth: 1, dash: dashed ? [8, 6] : [])
        context.stroke(path, with: .color(.white), style: outerStyle)
        context.stroke(path, with: .color(.black), style: innerStyle)
    }
}

@MainActor
private func cropExportErrorText(_ error: Error, model: AppModel) -> String {
    switch error {
    case NativeCropExportError.invalidSelection:
        model.text(de: "Der Ausschnitt ist ungültig.", en: "The crop is invalid.")
    case let NativeCropExportError.sourceTooSmall(minimumWidth, minimumHeight):
        model.text(
            de: "Das Bild muss mindestens \(minimumWidth) × \(minimumHeight) Pixel groß sein.",
            en: "The image must be at least \(minimumWidth) × \(minimumHeight) pixels."
        )
    case let NativeCropExportError.sourceEdgeLimitExceeded(maximumEdge):
        model.text(
            de: "Das Quellbild überschreitet das lokale Kantenlimit von \(maximumEdge) Pixeln.",
            en: "The source image exceeds the local \(maximumEdge)-pixel edge limit."
        )
    case let NativeCropExportError.decodedLimitExceeded(maximumPixels, maximumEdge):
        model.text(
            de: "Das dekodierte Bild darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) Pixel pro Kante haben.",
            en: "The decoded image must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) pixels per edge."
        )
    case NativeCropExportError.encodingFailed:
        model.text(de: "Das JPG konnte nicht erstellt werden.", en: "The JPG could not be created.")
    default:
        model.errorText(for: error)
    }
}

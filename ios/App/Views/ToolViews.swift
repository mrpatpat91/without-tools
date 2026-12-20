import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

struct ToolDetailView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]

    var body: some View {
        switch entry.id {
        case .convert:
            ImageConvertToolView(entry: entry, launchParameters: launchParameters)
        case .imageedit:
            ImageEditToolView(entry: entry, launchParameters: launchParameters)
        case .imageresize:
            ImageResizeDimensionsToolView(entry: entry, launchParameters: launchParameters)
        case .shrink:
            ShrinkImageView(entry: entry, launchParameters: launchParameters)
        case .ki:
            AILabelToolView(entry: entry, launchParameters: launchParameters)
        case .hash:
            HashFileView(entry: entry)
        case .password:
            PasswordView(entry: entry, launchParameters: launchParameters)
        case .qr:
            QRCodeToolView(entry: entry, launchParameters: launchParameters)
        case .unittime:
            UnitTimeToolView(entry: entry, launchParameters: launchParameters)
        case .devicecheck:
            DeviceCheckToolView(entry: entry, launchParameters: launchParameters)
        case .contactfiles:
            ContactFilesToolView(entry: entry, launchParameters: launchParameters)
        case .zipfiles:
            NativeZIPCreateToolView(entry: entry, launchParameters: launchParameters)
        case .audioprocess:
            AudioProcessToolView(entry: entry, launchParameters: launchParameters)
        case .voice:
            VoiceTranscriptionToolView(entry: entry, launchParameters: launchParameters)
        case .csv:
            CSVAnalysisToolView(entry: entry, launchParameters: launchParameters)
        case .tableconvert:
            NativeTableConvertToolView(entry: entry, launchParameters: launchParameters)
        case .tablemerge:
            NativeTableMergeToolView(entry: entry, launchParameters: launchParameters)
        case .diff:
            FileDiffToolView(entry: entry, launchParameters: launchParameters)
        case .ocr:
            OCRToolView(entry: entry)
        case .background:
            BackgroundRemovalToolView(entry: entry)
        case .wm:
            ImageWatermarkToolView(entry: entry, launchParameters: launchParameters)
        case .social:
            SocialCropToolView(entry: entry, launchParameters: launchParameters)
        case .imagecollage:
            ImageCollageToolView(entry: entry, launchParameters: launchParameters)
        case .imagecolors:
            ImageColorsToolView(entry: entry, launchParameters: launchParameters)
        case .exif:
            ImageMetadataRemovalToolView(entry: entry)
        case .exifview:
            ImageMetadataViewerToolView(entry: entry)
        case .idcopy:
            NativeIDCopyToolView(entry: entry, launchParameters: launchParameters)
        case .scan:
            ScanDocumentToolView(entry: entry, launchParameters: launchParameters)
        case .img2pdf:
            ImageToPDFToolView(entry: entry, launchParameters: launchParameters)
        case .merge:
            PDFMergeToolView(entry: entry, launchParameters: launchParameters)
        case .pdfsplit:
            PDFSplitToolView(entry: entry, launchParameters: launchParameters)
        case .pdfextract:
            PDFExtractToolView(entry: entry, launchParameters: launchParameters)
        case .pdfimages:
            PDFImagesToolView(entry: entry, launchParameters: launchParameters)
        case .pdftext:
            PDFTextToolView(entry: entry, launchParameters: launchParameters)
        case .pdfcompare:
            PDFCompareToolView(entry: entry, launchParameters: launchParameters)
        case .form:
            PDFFormToolView(entry: entry, launchParameters: launchParameters)
        case .pdfpages:
            PDFPagesToolView(entry: entry, launchParameters: launchParameters)
        case .pdfwatermark:
            PDFWatermarkToolView(entry: entry, launchParameters: launchParameters)
        case .pdfnumbers:
            PDFNumbersToolView(entry: entry, launchParameters: launchParameters)
        case .pdfmetadata:
            PDFMetadataToolView(entry: entry, launchParameters: launchParameters)
        case .pdfcompress:
            PDFRasterCompressToolView(entry: entry, launchParameters: launchParameters)
        case .redact:
            PDFRedactionToolView(entry: entry, launchParameters: launchParameters)
        case .sign:
            PDFSignatureToolView(entry: entry, launchParameters: launchParameters)
        case .pdfa:
            PDFAPreparationToolView(entry: entry, launchParameters: launchParameters)
        case .invoice:
            InvoiceToolView(entry: entry, launchParameters: launchParameters)
        case .passport:
            PassportPhotoToolView(entry: entry)
        case .cv:
            CVToolView(entry: entry, launchParameters: launchParameters)
        case .pdfxlsx:
            PDFXLSXToolView(entry: entry, launchParameters: launchParameters)
        case .pdfdocx:
            PDFDOCXToolView(entry: entry, launchParameters: launchParameters)
        case .pdfembeddedimages:
            PDFEmbeddedImagesToolView(entry: entry, launchParameters: launchParameters)
        case .videotrim:
            VideoTrimToolView(entry: entry, launchParameters: launchParameters)
        case .videogif:
            VideoGIFToolView(entry: entry, launchParameters: launchParameters)
        case .videomute:
            VideoMuteToolView(entry: entry, launchParameters: launchParameters)
        case .videosocial:
            VideoSocialToolView(entry: entry, launchParameters: launchParameters)
        case .videocompress:
            VideoCompressToolView(entry: entry, launchParameters: launchParameters)
        case .videoconvert:
            VideoConvertToolView(entry: entry, launchParameters: launchParameters)
        case .videoaudio:
            VideoAudioToolView(entry: entry, launchParameters: launchParameters)
        case .favicon:
            FaviconToolView(entry: entry)
        default:
            ComingSoonView(entry: entry)
        }
    }
}

private struct ShrinkViewResult {
    let value: ImageShrinkResult
    let url: URL
}

private struct ShrinkImageView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var targetKilobytes: Double
    @State private var result: ShrinkViewResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        let requested = launchParameters["target_kb"].flatMap(Double.init)
        _targetKilobytes = State(initialValue: requested ?? 500)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Bild", en: "1. Image")) {
                    Button {
                        isImporting = true
                    } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "Bild aus Dateien wählen", en: "Choose image from Files"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet den Dateiauswahldialog. Es wird noch nichts verarbeitet.",
                        en: "Opens the file picker. Nothing is processed yet."
                    ))
                    Text(model.text(
                        de: "Bis 50 MB, 8192 px je Kante und 50 MP. Große Quellen werden vor der JPG-Komprimierung lokal auf höchstens 4096 px / 16 MP Arbeitsauflösung reduziert.",
                        en: "Up to 50 MB, 8192 px per edge and 50 MP. Large sources are reduced locally to a maximum 4096 px / 16 MP working resolution before JPG compression."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "2. Zielgröße", en: "2. Target size")) {
                    HStack {
                        TextField(
                            model.text(de: "Kilobyte", en: "Kilobytes"),
                            value: $targetKilobytes,
                            format: .number
                        )
                        .withoutDecimalKeyboard()
                        .textFieldStyle(.roundedBorder)
                        Text("KB")
                            .foregroundStyle(.secondary)
                    }
                    HStack {
                        presetButton(500, title: "500 KB")
                        presetButton(2_048, title: "2 MB")
                        presetButton(5_120, title: "5 MB")
                    }
                    Text(model.text(de: "Bereich: mehr als 0 bis 51.200 KB", en: "Range: above 0 to 51,200 KB"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    startProcessing()
                } label: {
                    if isProcessing {
                        HStack {
                            ProgressView()
                                .tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Wird verkleinert …", en: "Resizing …"))
                        }
                    } else {
                        Label(model.text(de: "Lokal verkleinern", en: "Resize locally"), systemImage: "arrow.down.right.and.arrow.up.left")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(
                    selectedURL == nil
                        || isProcessing
                        || !targetKilobytes.isFinite
                        || targetKilobytes <= 0
                        || targetKilobytes > Double(ImageShrinkService.maximumTargetKilobytes)
                )

                if let result {
                    ResultCard {
                        Text(model.text(de: "JPG bereit", en: "JPG ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text("\(result.value.width) × \(result.value.height) px · \(formattedBytes(result.value.data.count))")
                            .font(.body.monospacedDigit())
                        if result.value.sourceWasDownscaled {
                            Text(model.text(
                                de: "Sichere Arbeitsauflösung: \(result.value.sourceWidth) × \(result.value.sourceHeight) → \(result.value.workingWidth) × \(result.value.workingHeight) px.",
                                en: "Safe working resolution: \(result.value.sourceWidth) × \(result.value.sourceHeight) → \(result.value.workingWidth) × \(result.value.workingHeight) px."
                            ))
                            .foregroundStyle(.secondary)
                        }
                        if !result.value.metTarget {
                            Text(model.text(
                                de: "Die Zielgröße ist technisch zu klein. Dies ist das kleinste sicher erzeugte Ergebnis.",
                                en: "The target is technically too small. This is the smallest safely generated result."
                            ))
                            .foregroundStyle(.secondary)
                        }
                        ShareLink(
                            item: JPEGResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "Teilen oder in Dateien sichern", en: "Share or save to Files"), systemImage: "square.and.arrow.up")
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image]) { selection in
            switch selection {
            case let .success(url):
                cancelProcessing()
                selectedURL = url
                errorMessage = nil
                clearResult()
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onDisappear {
            cancelProcessing()
            clearResult()
        }
        .onChange(of: errorMessage) { _, message in
            errorIsFocused = message != nil
        }
        .onChange(of: result != nil) { _, isReady in
            resultIsFocused = isReady
        }
    }

    private func presetButton(_ value: Double, title: String) -> some View {
        Button(title) { targetKilobytes = value }
            .buttonStyle(.bordered)
            .frame(maxWidth: .infinity)
    }

    private func startProcessing() {
        guard let selectedURL else { return }
        processingTask?.cancel()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let requestedTargetKilobytes = targetKilobytes
        processingTask = Task { @MainActor in
            defer {
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await ImageShrinkService.shrinkFile(
                    at: selectedURL,
                    targetKilobytes: requestedTargetKilobytes
                )
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                let url = try TemporaryFiles.write(value.data, filename: "without-image.jpg")
                result = ShrinkViewResult(value: value, url: url)
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID {
                    errorMessage = model.errorText(for: error)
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

    private func clearResult() {
        if let url = result?.url { TemporaryFiles.remove(url) }
        result = nil
    }

    private func formattedBytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }
}

private struct HashFileView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var expectedHash = ""
    @State private var result: SHA256Result?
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

                ToolFormSection(title: model.text(de: "Datei", en: "File")) {
                    Button {
                        isImporting = true
                    } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "Datei wählen", en: "Choose file"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)

                    TextField(
                        model.text(de: "Erwarteter SHA-256 (optional)", en: "Expected SHA-256 (optional)"),
                        text: $expectedHash,
                        axis: .vertical
                    )
                    .withoutHashInputBehavior()
                    .font(.body.monospaced())
                    .textFieldStyle(.roundedBorder)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    startHashing()
                } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Hash wird berechnet …", en: "Calculating hash …"))
                        }
                    } else {
                        Label(model.text(de: "SHA-256 berechnen", en: "Calculate SHA-256"), systemImage: "number")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(matchTitle(result.matchesExpected))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(result.hexadecimal)
                            .font(.body.monospaced())
                            .textSelection(.enabled)
                            .accessibilityLabel(model.text(de: "Berechneter SHA-256", en: "Calculated SHA-256"))
                            .accessibilityValue(result.hexadecimal)
                        HStack {
                            Button {
                                PlatformSupport.copyToPasteboard(result.hexadecimal)
                            } label: {
                                Label(model.text(de: "Kopieren", en: "Copy"), systemImage: "doc.on.doc")
                            }
                            ShareLink(item: result.hexadecimal) {
                                Label(model.text(de: "Teilen", en: "Share"), systemImage: "square.and.arrow.up")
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.item]) { selection in
            switch selection {
            case let .success(url):
                cancelProcessing()
                selectedURL = url
                result = nil
                errorMessage = nil
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onDisappear { cancelProcessing() }
        .onChange(of: errorMessage) { _, message in
            errorIsFocused = message != nil
        }
        .onChange(of: result != nil) { _, isReady in
            resultIsFocused = isReady
        }
    }

    private func startHashing() {
        guard let selectedURL else { return }
        processingTask?.cancel()
        result = nil
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let requestedExpectedHash = expectedHash.isEmpty ? nil : expectedHash
        processingTask = Task { @MainActor in
            defer {
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await SHA256Service.hashFile(
                    at: selectedURL,
                    expectedHash: requestedExpectedHash
                )
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                result = value
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID {
                    errorMessage = model.errorText(for: error)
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

    private func matchTitle(_ match: Bool?) -> String {
        switch match {
        case true: model.text(de: "Stimmt überein", en: "Match")
        case false: model.text(de: "Stimmt nicht überein", en: "No match")
        case nil: model.text(de: "Hash bereit", en: "Hash ready")
        }
    }
}

private struct PasswordView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var length = 20
    @State private var includeLowercase = true
    @State private var includeUppercase = true
    @State private var includeNumbers = true
    @State private var includeSymbols = true
    @State private var excludeAmbiguous = true
    @State private var password: String?
    @State private var errorMessage: String?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _length = State(initialValue: launchParameters["length"].flatMap(Int.init) ?? 20)
        _includeLowercase = State(initialValue: Self.boolValue(launchParameters["lowercase"], fallback: true))
        _includeUppercase = State(initialValue: Self.boolValue(launchParameters["uppercase"], fallback: true))
        _includeNumbers = State(initialValue: Self.boolValue(launchParameters["numbers"], fallback: true))
        _includeSymbols = State(initialValue: Self.boolValue(launchParameters["symbols"], fallback: true))
        _excludeAmbiguous = State(initialValue: Self.boolValue(launchParameters["exclude_ambiguous"], fallback: true))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "Einstellungen", en: "Settings")) {
                    HStack {
                        Text(model.text(de: "Länge", en: "Length"))
                        Spacer()
                        TextField("20", value: $length, format: .number)
                            .withoutNumberKeyboard()
                            .multilineTextAlignment(.trailing)
                            .textFieldStyle(.roundedBorder)
                            .frame(maxWidth: 120)
                    }
                    Toggle(model.text(de: "Kleinbuchstaben", en: "Lowercase"), isOn: $includeLowercase)
                    Toggle(model.text(de: "Großbuchstaben", en: "Uppercase"), isOn: $includeUppercase)
                    Toggle(model.text(de: "Zahlen", en: "Numbers"), isOn: $includeNumbers)
                    Toggle(model.text(de: "Sonderzeichen", en: "Symbols"), isOn: $includeSymbols)
                    Toggle(model.text(de: "Mehrdeutige Zeichen ausschließen", en: "Exclude ambiguous characters"), isOn: $excludeAmbiguous)
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    generate()
                } label: {
                    Label(model.text(de: "Passwort erzeugen", en: "Generate password"), systemImage: "key")
                }
                .buttonStyle(PrimaryActionButtonStyle())

                if let password {
                    ResultCard {
                        Text(model.text(de: "Passwort bereit", en: "Password ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(password)
                            .font(.title3.monospaced())
                            .textSelection(.enabled)
                            .accessibilityLabel(model.text(de: "Erzeugtes Passwort", en: "Generated password"))
                        Button {
                            PlatformSupport.copyToPasteboard(password)
                        } label: {
                            Label(model.text(de: "In Zwischenablage kopieren", en: "Copy to clipboard"), systemImage: "doc.on.doc")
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
        .onChange(of: errorMessage) { _, message in
            errorIsFocused = message != nil
        }
        .onChange(of: password != nil) { _, isReady in
            resultIsFocused = isReady
        }
    }

    private func generate() {
        errorMessage = nil
        password = nil
        do {
            password = try PasswordGenerator.generate(
                options: PasswordOptions(
                    length: length,
                    includeLowercase: includeLowercase,
                    includeUppercase: includeUppercase,
                    includeNumbers: includeNumbers,
                    includeSymbols: includeSymbols,
                    excludeAmbiguous: excludeAmbiguous
                )
            )
        } catch {
            errorMessage = model.errorText(for: error)
        }
    }

    private static func boolValue(_ value: String?, fallback: Bool) -> Bool {
        guard let value else { return fallback }
        return switch value.lowercased() {
        case "true", "1": true
        case "false", "0": false
        default: fallback
        }
    }
}

private struct ComingSoonView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "Bald", en: "Soon")) {
                    Text(model.text(
                        de: "Dieses Werkzeug ist in der nativen App noch nicht geprüft. Es gibt hier keine Attrappe und keine automatische Weiterleitung zur Website.",
                        en: "This tool hasn't been verified in the native app yet. There is no fake interface and no automatic website redirect."
                    ))
                    .foregroundStyle(.secondary)
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
    }
}

import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

struct OCRToolView: View {
    private struct OCRViewResult {
        let value: NativeOCRResult
        let url: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var includeGerman = true
    @State private var includeEnglish = true
    @State private var result: OCRViewResult?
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
                ToolFormSection(title: model.text(de: "Datei und Sprachen", en: "File and languages")) {
                    Button {
                        isImporting = true
                    } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Bild oder PDF wählen", en: "Choose image or PDF"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Toggle(model.text(de: "Deutsch", en: "German"), isOn: $includeGerman)
                    Toggle(model.text(de: "Englisch", en: "English"), isOn: $includeEnglish)
                    Text(model.text(
                        de: "PDFs werden nacheinander verarbeitet, höchstens 50 Seiten. Die Erkennung läuft mit Apple Vision auf diesem Gerät.",
                        en: "PDFs are processed one page at a time, up to 50 pages. Recognition uses Apple Vision on this device."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    recognize()
                } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Text wird erkannt …", en: "Recognizing text …"))
                        }
                    } else {
                        Label(model.text(de: "Text lokal erkennen", en: "Recognize text locally"), systemImage: "text.viewfinder")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing || (!includeGerman && !includeEnglish))

                if let result {
                    ResultCard {
                        Text(result.value.text.isEmpty
                             ? model.text(de: "Kein Text erkannt", en: "No text recognized")
                             : model.text(de: "Text bereit", en: "Text ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.value.pages.count) Seite(n)",
                            en: "\(result.value.pages.count) page(s)"
                        ))
                        .font(.subheadline.monospacedDigit())
                        if !result.value.text.isEmpty {
                            Text(previewText(result.value.text))
                                .font(.body.monospaced())
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if result.value.text.count > 50_000 {
                                Text(model.text(
                                    de: "Die Vorschau ist gekürzt; die TXT-Datei enthält den gesamten erkannten Text.",
                                    en: "The preview is shortened; the TXT file contains all recognized text."
                                ))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            }
                        }
                        HStack {
                            Button {
                                PlatformSupport.copyToPasteboard(result.value.text)
                            } label: {
                                Label(model.text(de: "Kopieren", en: "Copy"), systemImage: "doc.on.doc")
                            }
                            ShareLink(
                                item: PlainTextResultArtifact(url: result.url),
                                preview: SharePreview(Text(result.url.lastPathComponent))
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
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
        .fileImporter(
            isPresented: $isImporting,
            allowedContentTypes: [.image, .pdf]
        ) { selection in
            switch selection {
            case let .success(url):
                cancelProcessing()
                clearResult()
                selectedURL = url
                errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Die Datei konnte nicht aus der Auswahl geöffnet werden. Es wurde nichts verarbeitet.",
                    en: "The file could not be opened from the picker. Nothing was processed."
                )
            }
        }
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private func recognize() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let languages: [NativeOCRLanguage] = [
            includeGerman ? .german : nil,
            includeEnglish ? .english : nil,
        ].compactMap { $0 }
        processingTask = Task { @MainActor in
            defer {
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await NativeOCRProcessor.recognizeFile(
                    at: selectedURL,
                    languages: languages
                )
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                let data = Data(value.text.utf8)
                let url = try TemporaryFiles.write(data, filename: "without-ocr.txt")
                result = OCRViewResult(value: value, url: url)
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = model.errorText(for: error) }
            }
        }
    }

    private func previewText(_ value: String) -> String {
        String(value.prefix(50_000))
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
}

struct BackgroundRemovalToolView: View {
    private struct BackgroundViewResult {
        let value: NativeBackgroundRemovalResult
        let url: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var result: BackgroundViewResult?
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
                    Button {
                        isImporting = true
                    } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Bild aus Dateien wählen", en: "Choose image from Files"),
                            systemImage: "doc.badge.plus"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    Text(model.text(
                        de: "Apple Vision trennt erkennbare Vordergrundobjekte vollständig lokal. Große Kamerafotos bis 50 MP werden auf höchstens 4096 px / 16 MP Arbeitsauflösung reduziert. Bei feinen Kanten, Glas oder Haaren kann Nacharbeit nötig sein.",
                        en: "Apple Vision separates recognizable foreground objects entirely locally. Large camera photos up to 50 MP are reduced to a maximum 4096 px / 16 MP working resolution. Fine edges, glass, or hair may need further editing."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    removeBackground()
                } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Hintergrund wird entfernt …", en: "Removing background …"))
                        }
                    } else {
                        Label(model.text(de: "Hintergrund lokal entfernen", en: "Remove background locally"), systemImage: "person.crop.rectangle")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)

                if let result {
                    ResultCard {
                        Text(model.text(de: "Transparentes PNG bereit", en: "Transparent PNG ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        if let image = PlatformSupport.image(data: result.value.pngData) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 420)
                                .accessibilityLabel(model.text(de: "Freigestelltes Bild", en: "Image with background removed"))
                        }
                        Text("\(result.value.width) × \(result.value.height) px · \(result.value.foregroundInstanceCount) "
                             + model.text(de: "Vordergrundobjekt(e)", en: "foreground object(s)"))
                            .font(.subheadline.monospacedDigit())
                        if result.value.sourceWasDownscaled {
                            Text(model.text(
                                de: "Sicher lokal reduziert: \(result.value.sourceWidth) × \(result.value.sourceHeight) → \(result.value.width) × \(result.value.height) px.",
                                en: "Safely reduced on-device: \(result.value.sourceWidth) × \(result.value.sourceHeight) → \(result.value.width) × \(result.value.height) px."
                            ))
                            .foregroundStyle(.secondary)
                        }
                        ShareLink(
                            item: PNGResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "PNG teilen oder sichern", en: "Share or save PNG"), systemImage: "square.and.arrow.up")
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
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private func removeBackground() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        processingTask = Task { @MainActor in
            defer {
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let value = try await NativeBackgroundRemovalProcessor.removeBackground(from: selectedURL)
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                let url = try TemporaryFiles.write(value.pngData, filename: "without-background.png")
                result = BackgroundViewResult(value: value, url: url)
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
}

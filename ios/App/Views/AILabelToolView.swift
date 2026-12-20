import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct AILabelPDFResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

struct AILabelToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var authenticity: NativeAILabelAuthenticity?
    @State private var technicalEdit: NativeAILabelTechnicalEdit?
    @State private var publicationContext: NativeAILabelContext?
    @State private var sourceType: NativeAILabelSourceType
    @State private var contextTextEnabled: Bool
    @State private var visibleLabelEnabled: Bool
    @State private var position: NativeAILabelPosition
    @State private var style: NativeAILabelStyle
    @State private var size: NativeAILabelSize
    @State private var contextWasOverridden: Bool
    @State private var visibleWasOverridden: Bool
    @State private var selectedURL: URL?
    @State private var result: NativeAILabelArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        let authenticity = launchParameters["real"].flatMap(NativeAILabelAuthenticity.init(rawValue:))
        let technicalEdit = launchParameters["edit"].flatMap(NativeAILabelTechnicalEdit.init(rawValue:))
        let publicationContext = launchParameters["kontext"].flatMap(NativeAILabelContext.init(rawValue:))
        let assessment = authenticity.flatMap { authenticity in
            technicalEdit.flatMap { technicalEdit in
                publicationContext.map {
                    NativeAILabelAssessment(
                        authenticity: authenticity,
                        technicalEdit: technicalEdit,
                        context: $0
                    )
                }
            }
        }
        let recommendation = assessment.map {
            NativeAILabelService.recommendation(for: NativeAILabelService.level(for: $0))
        }
        let requestedVisible = Self.strictBoolean(launchParameters["visible_label"])

        _authenticity = State(initialValue: authenticity)
        _technicalEdit = State(initialValue: technicalEdit)
        _publicationContext = State(initialValue: publicationContext)
        _sourceType = State(
            initialValue: launchParameters["image_type"].flatMap(NativeAILabelSourceType.init(rawValue:))
                ?? .generated
        )
        _contextTextEnabled = State(initialValue: recommendation?.providesContextText ?? false)
        _visibleLabelEnabled = State(
            initialValue: requestedVisible ?? recommendation?.appliesVisibleLabel ?? false
        )
        _position = State(
            initialValue: launchParameters["position"].flatMap(NativeAILabelPosition.init(rawValue:))
                ?? .bottomRight
        )
        _style = State(
            initialValue: launchParameters["style"].flatMap(NativeAILabelStyle.init(rawValue:))
                ?? .white
        )
        _size = State(
            initialValue: launchParameters["size"].flatMap(NativeAILabelSize.init(rawValue:))
                ?? .minimal
        )
        _contextWasOverridden = State(initialValue: false)
        _visibleWasOverridden = State(initialValue: requestedVisible != nil)
        // Only the catalog's typed values above are read. Unknown keys and values are discarded,
        // and selecting or importing them never starts image processing.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                assessmentSection
                outputSection
                fileSection

                Text(NativeAILabelService.disclaimer(locale: nativeLocale))
                    .font(.footnote.weight(.medium))
                    .accessibilityElement(children: .combine)
                Text(NativeAILabelService.legalStatus(locale: nativeLocale))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityElement(children: .combine)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { process() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(
                                de: "JPG und Protokoll werden lokal erstellt …",
                                en: "Creating the JPG and record locally …"
                            ))
                        }
                    } else {
                        Label(
                            model.text(
                                de: "Nach Selbsteinschätzung kennzeichnen",
                                en: "Mark from self-assessment"
                            ),
                            systemImage: "checkmark.seal"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || assessment == nil || isProcessing)
                .accessibilityHint(model.text(
                    de: "Erst diese Bestätigung liest das Bild und erstellt lokal ein neues JPG sowie das PDF-Protokoll.",
                    en: "Only this confirmation reads the image and locally creates a new JPG and the PDF record."
                ))

                if let result {
                    ResultCard {
                        Text(model.text(de: "Kennzeichnung und Protokoll bereit", en: "Label and record ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        if let image = PlatformSupport.image(data: result.imageData) {
                            image
                                .resizable()
                                .scaledToFit()
                                .frame(maxHeight: 420)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.primary.opacity(0.18)))
                                .accessibilityLabel(model.text(
                                    de: "Vorschau des technisch gekennzeichneten JPG",
                                    en: "Preview of the technically marked JPG"
                                ))
                        }
                        LabeledContent(
                            model.text(de: "Selbsteinschätzung", en: "Self-assessment"),
                            value: model.text(de: "Stufe \(result.level.rawValue)", en: "Level \(result.level.rawValue)")
                        )
                        LabeledContent(
                            "JPG",
                            value: "\(result.width) × \(result.height) px · \(formattedBytes(result.imageByteCount))"
                        )
                        LabeledContent("PDF", value: formattedBytes(result.protocolByteCount))
                        Text(model.text(
                            de: "Das JPG enthält IPTC DigitalSourceType im standardmäßigen XMP-Paket. Das PDF dokumentiert deine Antworten und die tatsächlich gewählten Einstellungen; beides ist kein Rechts- oder Konformitätsnachweis.",
                            en: "The JPG contains IPTC DigitalSourceType in the standard XMP packet. The PDF records your answers and settings actually used; neither is legal or conformity evidence."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        ShareLink(
                            item: JPEGResultArtifact(url: result.imageURL),
                            preview: SharePreview(Text(result.imageFilename))
                        ) {
                            Label(
                                model.text(de: "Gekennzeichnetes JPG teilen oder sichern", en: "Share or save marked JPG"),
                                systemImage: "square.and.arrow.up"
                            )
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)
                        ShareLink(
                            item: AILabelPDFResultArtifact(url: result.protocolURL),
                            preview: SharePreview(Text(result.protocolFilename))
                        ) {
                            Label(
                                model.text(de: "PDF-Protokoll teilen oder sichern", en: "Share or save PDF record"),
                                systemImage: "doc"
                            )
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 760)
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
        .onChange(of: authenticity) { _, _ in assessmentChanged() }
        .onChange(of: technicalEdit) { _, _ in assessmentChanged() }
        .onChange(of: publicationContext) { _, _ in assessmentChanged() }
        .onChange(of: sourceType) { _, _ in invalidateResult() }
        .onChange(of: position) { _, _ in invalidateResult() }
        .onChange(of: style) { _, _ in invalidateResult() }
        .onChange(of: size) { _, _ in invalidateResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelProcessing()
            clearResult()
        }
    }

    private var assessmentSection: some View {
        ToolFormSection(title: model.text(de: "1. Selbsteinschätzung", en: "1. Self-assessment")) {
            Text(model.text(
                de: "Beantworte alle drei Fragen. Die Berechnung nutzt ausschließlich diese Angaben; der Bildinhalt wird nie analysiert.",
                en: "Answer all three questions. The calculation uses only these answers; image content is never analysed."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
            assessmentPicker(
                model.text(
                    de: "Könnte das Bild für eine echte Aufnahme gehalten werden?",
                    en: "Could the image be mistaken for a real photograph?"
                ),
                selection: $authenticity
            ) {
                Text(model.text(de: "Ja", en: "Yes")).tag(NativeAILabelAuthenticity?.some(.couldBeReal))
                Text(model.text(de: "Nein, erkennbar künstlich", en: "No, clearly artificial"))
                    .tag(NativeAILabelAuthenticity?.some(.clearlyArtificial))
                Text(model.text(de: "Unklar", en: "Unclear")).tag(NativeAILabelAuthenticity?.some(.unclear))
            }
            assessmentPicker(
                model.text(
                    de: "Nur technische Bearbeitung (Zuschnitt, Rauschen, Belichtung)?",
                    en: "Only technical editing (crop, noise, exposure)?"
                ),
                selection: $technicalEdit
            ) {
                Text(model.text(de: "Ja", en: "Yes")).tag(NativeAILabelTechnicalEdit?.some(.yes))
                Text(model.text(de: "Nein", en: "No")).tag(NativeAILabelTechnicalEdit?.some(.no))
            }
            assessmentPicker(model.text(de: "Kontext?", en: "Context?"), selection: $publicationContext) {
                Text(model.text(de: "Werbung/Information", en: "Advertising/information"))
                    .tag(NativeAILabelContext?.some(.publicInformation))
                Text(model.text(
                    de: "Erkennbar künstlerisch, satirisch, fiktional",
                    en: "Clearly artistic, satirical or fictional"
                ))
                .tag(NativeAILabelContext?.some(.artistic))
                Text(model.text(de: "Privat", en: "Private")).tag(NativeAILabelContext?.some(.privateUse))
            }
            Group {
                if let assessment {
                    let level = NativeAILabelService.level(for: assessment)
                    Text(NativeAILabelService.outcome(for: level, locale: nativeLocale))
                } else {
                    Text(model.text(
                        de: "Beantworte alle drei Fragen, um die Selbsteinschätzung zu sehen.",
                        en: "Answer all three questions to see the self-assessment."
                    ))
                }
            }
            .font(.subheadline)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.primary.opacity(0.055), in: RoundedRectangle(cornerRadius: 10))
            .accessibilityElement(children: .combine)
        }
        .disabled(isProcessing)
    }

    private var outputSection: some View {
        ToolFormSection(title: model.text(de: "2. Technische Ausgabe", en: "2. Technical output")) {
            Picker(model.text(de: "Deine Beschreibung der Quelle", en: "Your source description"), selection: $sourceType) {
                Text(model.text(de: "KI-generiert", en: "AI-generated")).tag(NativeAILabelSourceType.generated)
                Text(model.text(de: "Mit KI bearbeitet", en: "AI-edited")).tag(NativeAILabelSourceType.edited)
            }
            Toggle(
                model.text(
                    de: "IPTC DigitalSourceType immer in die Metadaten schreiben",
                    en: "Always write IPTC DigitalSourceType metadata"
                ),
                isOn: .constant(true)
            )
            .disabled(true)
            Toggle(
                model.text(
                    de: "Textbaustein für das unmittelbare Umfeld bereitstellen",
                    en: "Provide wording for the immediate context"
                ),
                isOn: Binding(
                    get: { contextTextEnabled },
                    set: { value in
                        contextWasOverridden = true
                        contextTextEnabled = value
                        invalidateResult()
                    }
                )
            )
            .disabled(assessment == nil)
            Toggle(
                model.text(de: "Sichtbares Label einbrennen", en: "Embed a visible label"),
                isOn: Binding(
                    get: { visibleLabelEnabled },
                    set: { value in
                        visibleWasOverridden = true
                        visibleLabelEnabled = value
                        invalidateResult()
                    }
                )
            )
            .disabled(assessment == nil)
            Button(model.text(de: "Vorgeschlagene Einstellungen übernehmen", en: "Use suggested settings")) {
                applyRecommendation()
            }
            .buttonStyle(.bordered)
            .disabled(assessment == nil)

            if contextTextEnabled, assessment != nil {
                VStack(alignment: .leading, spacing: 8) {
                    Text(model.text(
                        de: "Textbaustein für das unmittelbare Umfeld",
                        en: "Wording for the immediate context"
                    ))
                    .font(.headline)
                    Text("DE: \(NativeAILabelService.contextTextDE)")
                    Text("EN: \(NativeAILabelService.contextTextEN)")
                    Button {
                        PlatformSupport.copyToPasteboard(
                            "DE: \(NativeAILabelService.contextTextDE)\nEN: \(NativeAILabelService.contextTextEN)"
                        )
                    } label: {
                        Label(model.text(de: "DE + EN kopieren", en: "Copy DE + EN"), systemImage: "doc.on.doc")
                    }
                    .buttonStyle(.bordered)
                }
                .font(.subheadline)
                .padding(12)
                .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))
            }

            if visibleLabelEnabled, assessment != nil {
                Picker(model.text(de: "Position", en: "Position"), selection: $position) {
                    Text(model.text(de: "Unten rechts", en: "Bottom right")).tag(NativeAILabelPosition.bottomRight)
                    Text(model.text(de: "Unten links", en: "Bottom left")).tag(NativeAILabelPosition.bottomLeft)
                    Text(model.text(de: "Oben rechts", en: "Top right")).tag(NativeAILabelPosition.topRight)
                    Text(model.text(de: "Oben links", en: "Top left")).tag(NativeAILabelPosition.topLeft)
                }
                Picker(model.text(de: "Stil", en: "Style"), selection: $style) {
                    Text(model.text(de: "Weiß", en: "White")).tag(NativeAILabelStyle.white)
                    Text(model.text(de: "Schwarz", en: "Black")).tag(NativeAILabelStyle.black)
                }
                .pickerStyle(.segmented)
                Picker(model.text(de: "Größe", en: "Size"), selection: $size) {
                    Text(model.text(de: "Minimal", en: "Minimal")).tag(NativeAILabelSize.minimal)
                    Text(model.text(de: "Dezent", en: "Subtle")).tag(NativeAILabelSize.subtle)
                    Text(model.text(de: "Standard", en: "Standard")).tag(NativeAILabelSize.standard)
                }
                .pickerStyle(.segmented)
                Text(model.text(
                    de: "Das sichtbare Label wird ausschließlich proportional zur Bildgröße skaliert.",
                    en: "The visible label is scaled strictly in proportion to the image size."
                ))
                .font(.caption)
                .foregroundStyle(.secondary)
            }
        }
        .disabled(isProcessing)
    }

    private var fileSection: some View {
        ToolFormSection(title: model.text(de: "3. Bild", en: "3. Image")) {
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
                de: "Öffnet die Dateiauswahl. Das Bild wird erst nach der separaten Bestätigung gelesen.",
                en: "Opens the file picker. The image is read only after the separate confirmation."
            ))
            Text(model.text(
                de: "Ein Bild bis 50 MB und 24 Megapixel dekodiert. JPG, PNG, HEIC, WebP, AVIF, GIF oder BMP, soweit Image I/O des Geräts das Format unterstützt; bei Animationen zählt nur das erste Bild.",
                en: "One image up to 50 MB and 24 decoded megapixels. JPG, PNG, HEIC, WebP, AVIF, GIF or BMP where the device’s Image I/O supports the format; animations use only the first frame."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
            Text(model.text(
                de: "Das Ergebnis wird neu als JPG codiert. Gängige Aufnahme-, Kamera-, Autoren- und Standortmetadaten der Quelle werden nicht kopiert; hinzu kommen nur technische JPG-Felder und das neue DigitalSourceType-XMP-Paket.",
                en: "The result is re-encoded as a new JPG. Common capture, camera, author and location metadata from the source is not copied; only technical JPG fields and the new DigitalSourceType XMP packet are added."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var nativeLocale: NativeAILabelLocale {
        NativeAILabelLocale(languageCode: model.languageCode)
    }

    private var assessment: NativeAILabelAssessment? {
        guard let authenticity, let technicalEdit, let publicationContext else { return nil }
        return NativeAILabelAssessment(
            authenticity: authenticity,
            technicalEdit: technicalEdit,
            context: publicationContext
        )
    }

    private func assessmentPicker<Selection: Hashable, Content: View>(
        _ title: String,
        selection: Binding<Selection?>,
        @ViewBuilder content: () -> Content
    ) -> some View {
        Picker(title, selection: selection) {
            Text(model.text(de: "Bitte wählen", en: "Choose an answer")).tag(Optional<Selection>.none)
            content()
        }
    }

    private func assessmentChanged() {
        invalidateResult()
        guard let assessment else {
            contextTextEnabled = false
            visibleLabelEnabled = false
            return
        }
        let recommendation = NativeAILabelService.recommendation(
            for: NativeAILabelService.level(for: assessment)
        )
        if !contextWasOverridden { contextTextEnabled = recommendation.providesContextText }
        if !visibleWasOverridden { visibleLabelEnabled = recommendation.appliesVisibleLabel }
    }

    private func applyRecommendation() {
        guard let assessment else { return }
        contextWasOverridden = false
        visibleWasOverridden = false
        let recommendation = NativeAILabelService.recommendation(
            for: NativeAILabelService.level(for: assessment)
        )
        contextTextEnabled = recommendation.providesContextText
        visibleLabelEnabled = recommendation.appliesVisibleLabel
        invalidateResult()
    }

    private func process() {
        guard let selectedURL, let assessment else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let options = NativeAILabelOptions(
            assessment: assessment,
            sourceType: sourceType,
            providesContextText: contextTextEnabled,
            appliesVisibleLabel: visibleLabelEnabled,
            position: position,
            style: style,
            size: size,
            locale: nativeLocale
        )
        processingTask = Task { @MainActor in
            var pending: NativeAILabelArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending {
                    NativeAILabelService.removeOutput(containing: pending.imageURL)
                }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeAILabelService.processFile(at: selectedURL, options: options)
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

    private func invalidateResult() {
        cancelProcessing()
        clearResult()
        errorMessage = nil
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativeAILabelService.removeOutput(containing: result.imageURL) }
        result = nil
    }

    private func localizedError(_ error: Error) -> String {
        switch error {
        case let NativeImageProcessingError.inputTooLarge(maximumBytes):
            return model.text(
                de: "Das Bild überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
                en: "The image exceeds the local \(maximumBytes / 1_048_576) MB limit."
            )
        case NativeImageProcessingError.unreadableInput:
            return model.text(de: "Das Bild konnte nicht gelesen werden.", en: "The image could not be read.")
        case NativeImageProcessingError.unsupportedImage:
            return model.text(
                de: "Die Datei ist auf diesem Gerät kein unterstütztes Bild.",
                en: "The file is not a supported image on this device."
            )
        case let NativeImageProcessingError.sourcePixelLimitExceeded(maximumPixels):
            return model.text(
                de: "Das Bild überschreitet das lokale Limit von \(maximumPixels / 1_000_000) Megapixeln.",
                en: "The image exceeds the local \(maximumPixels / 1_000_000)-megapixel limit."
            )
        case NativeImageProcessingError.invalidOptions:
            return model.text(
                de: "Das Bild ist für das proportionale sichtbare Label zu klein oder hat ungültige Maße.",
                en: "The image is too small for the proportional visible label or has invalid dimensions."
            )
        case NativeImageProcessingError.allocationFailed:
            return model.text(
                de: "Das Bild ist für den verfügbaren Gerätespeicher zu groß.",
                en: "The image is too large for the available device memory."
            )
        case let error as NativeAILabelError:
            switch error {
            case .filenameTooLong:
                return model.text(
                    de: "Der Quelldateiname überschreitet das lokale Zeichenlimit.",
                    en: "The source filename exceeds the local character limit."
                )
            case .outputTooLarge:
                return model.text(
                    de: "Das gekennzeichnete JPG überschreitet das lokale Ausgabelimit.",
                    en: "The marked JPG exceeds the local output limit."
                )
            case .protocolTooLarge:
                return model.text(
                    de: "Das PDF-Protokoll überschreitet das lokale Ausgabelimit.",
                    en: "The PDF record exceeds the local output limit."
                )
            default:
                return model.text(
                    de: "JPG oder PDF-Protokoll konnten nicht sicher erstellt werden.",
                    en: "The JPG or PDF record could not be created safely."
                )
            }
        default:
            return model.text(
                de: "JPG oder PDF-Protokoll konnten nicht sicher erstellt werden.",
                en: "The JPG or PDF record could not be created safely."
            )
        }
    }

    private func formattedBytes(_ count: UInt64) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file)
    }

    private static func strictBoolean(_ value: String?) -> Bool? {
        switch value?.lowercased() {
        case "true", "1": true
        case "false", "0": false
        default: nil
        }
    }
}

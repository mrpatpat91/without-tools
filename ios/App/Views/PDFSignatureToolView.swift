import CoreTransferable
import CoreGraphics
import Foundation
import ImageIO
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore
#if canImport(UIKit) && canImport(PencilKit)
import PencilKit
import UIKit
#endif

private struct PDFSignatureResultArtifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { SentTransferredFile($0.url) }
    }
}

private struct PDFSignaturePreviewState {
    let value: NativePDFSignaturePreview
    let image: CGImage
}

private enum PDFSignatureActiveElement: String, CaseIterable, Identifiable {
    case signature
    case date
    case location

    var id: String { rawValue }
}

/// A local, visible signature appearance. The app supports a drawn or chosen graphic
/// signature and exposes both direct manipulation and accessible numeric controls. The
/// legacy typed-name Intent remains deliberately separate and backward compatible.
struct PDFSignatureToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedPDFURL: URL?
    @State private var selectedSignatureURL: URL?
    @State private var graphic: NativePDFSignatureGraphic?
    @State private var graphicImage: CGImage?
    @State private var preview: PDFSignaturePreviewState?
    @State private var pageNumber: Int
    @State private var placement: NativePDFSignaturePlacement
    @State private var dateText: String
    @State private var locationText = ""
    @State private var includesDate = false
    @State private var includesLocation = false
    @State private var datePlacement = NativePDFSignaturePlacement(
        x: 0.62, y: 0.70, width: 0.28, height: 0.06
    )
    @State private var locationPlacement = NativePDFSignaturePlacement(
        x: 0.62, y: 0.88, width: 0.28, height: 0.06
    )
    @State private var activeElement: PDFSignatureActiveElement = .signature
    @State private var confirmed = false
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImportingPDF = false
    @State private var isImportingSignature = false
    @State private var isLoadingPreview = false
    @State private var isPreparingSignature = false
    @State private var isProcessing = false
    @State private var task: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        let requestedPage = launchParameters["page"].flatMap(Int.init) ?? 1
        _pageNumber = State(initialValue: (1...NativePDFLimits.maximumPageCount).contains(requestedPage) ? requestedPage : 1)
        // Keep historical deep-link values useful while discarding unknown/out-of-range
        // parameters. Their 2:1 placeholder is corrected to the actual graphic aspect
        // as soon as a signature is drawn or prepared.
        let requestedWidth = launchParameters["size_percent"].flatMap(Int.init)
            .flatMap { [10, 20, 30, 40].contains($0) ? Double($0) / 100 : nil } ?? 0.20
        let height = requestedWidth / 2
        let requestedPosition = launchParameters["position"]
        let x: Double
        switch requestedPosition {
        case "bl": x = 0.06
        case "bc": x = (1 - requestedWidth) / 2
        case "br": x = 1 - requestedWidth - 0.06
        default: x = NativePDFSignaturePlacement.defaultPlacement.x
        }
        _placement = State(initialValue: NativePDFSignaturePlacement(
            x: max(0, x), y: 1 - height - 0.08, width: requestedWidth, height: height
        ))
        // Capture the user's locale/calendar/timezone once. Editing, page changes and
        // export never regenerate this value underneath the user.
        _dateText = State(initialValue: Self.initialDateText())
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                pdfSection
                signatureSection
                metadataSection
                previewSection
                warningSection
                if let errorMessage { ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused) }
                exportButton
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
        .fileImporter(isPresented: $isImportingPDF, allowedContentTypes: [.pdf]) { selection in
            switch selection {
            case let .success(url):
                cancelWork(); clearResult(); selectedPDFURL = url; preview = nil; errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Die PDF-Auswahl konnte nicht geöffnet werden. Es wurde nichts verarbeitet.",
                    en: "The PDF selection could not be opened. Nothing was processed."
                )
            }
        }
        .fileImporter(
            isPresented: $isImportingSignature,
            allowedContentTypes: [.png, .jpeg, UTType("org.webmproject.webp") ?? .image]
        ) { selection in
            switch selection {
            case let .success(url):
                cancelWork(); clearResult(); selectedSignatureURL = url; graphic = nil; graphicImage = nil; errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Die Bildauswahl konnte nicht geöffnet werden. Es wurde nichts verarbeitet.",
                    en: "The image selection could not be opened. Nothing was processed."
                )
            }
        }
        .onChange(of: pageNumber) { _, _ in
            cancelPreviewLoad()
            preview = nil
            clearResult()
        }
        .onChange(of: placement) { _, _ in clearResult() }
        .onChange(of: datePlacement) { _, _ in clearResult() }
        .onChange(of: locationPlacement) { _, _ in clearResult() }
        .onChange(of: dateText) { _, _ in textValueChanged(kind: .date) }
        .onChange(of: locationText) { _, _ in textValueChanged(kind: .location) }
        .onChange(of: includesDate) { _, enabled in
            if enabled { activeElement = .date; clampTextPlacement(kind: .date) }
            else if activeElement == .date { activeElement = .signature }
            clearResult()
        }
        .onChange(of: includesLocation) { _, enabled in
            if enabled { activeElement = .location; clampTextPlacement(kind: .location) }
            else if activeElement == .location { activeElement = .signature }
            clearResult()
        }
        .onChange(of: activeElement) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelWork(); clearResult() }
    }

    private var pdfSection: some View {
        ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
            Button { isImportingPDF = true } label: {
                Label(selectedPDFURL?.lastPathComponent ?? model.text(de: "PDF wählen", en: "Choose PDF"), systemImage: "doc.badge.plus")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(model.text(de: "Öffnet die Dateiauswahl. Es wird noch nichts verarbeitet.", en: "Opens the file picker. Nothing is processed yet."))
            Text(model.text(
                de: "Eine ungeschützte PDF bis 150 MiB und 10.000 Seiten. Die Vorschau und der Export starten erst nach einer ausdrücklichen Aktion.",
                en: "One unlocked PDF up to 150 MiB and 10,000 pages. Preview and export start only after an explicit action."
            )).font(.caption).foregroundStyle(.secondary)
        }
        .disabled(isBusy)
    }

    private var signatureSection: some View {
        ToolFormSection(title: model.text(de: "Unterschrift", en: "Signature")) {
            Text(model.text(
                de: "Zeichne direkt oder wähle eine PNG-, JPEG- oder WebP-Datei. Importierte Bilder werden erst nach „Unterschrift vorbereiten“ lokal in ein größenbegrenztes sRGB-PNG ohne Quellmetadaten oder eingebettete Profile umgewandelt.",
                en: "Draw directly or choose a PNG, JPEG, or WebP file. Imported images are converted locally to a bounded sRGB PNG without source metadata or embedded profiles only after “Prepare signature”."
            )).font(.caption).foregroundStyle(.secondary)
            #if canImport(UIKit) && canImport(PencilKit)
            SignatureDrawingPad { data in
                do {
                    let prepared = try NativePDFSignatureGraphicService.prepare(drawnPNGData: data)
                    let image = try NativePDFSignatureGraphicService.validatePrepared(prepared)
                    graphic = prepared; graphicImage = image; selectedSignatureURL = nil; errorMessage = nil
                    clampPlacement(); clearResult()
                } catch {
                    graphic = nil
                    graphicImage = nil
                    clearResult()
                    errorMessage = signatureErrorText(error)
                }
            }
            .frame(height: 150)
            .accessibilityLabel(model.text(de: "Unterschrift zeichnen", en: "Draw signature"))
            .accessibilityHint(model.text(de: "Zeichne mit Finger oder Apple Pencil. Die gezeichnete Unterschrift wird noch nicht exportiert.", en: "Draw with a finger or Apple Pencil. The drawn signature is not exported yet."))
            #else
            Text(model.text(de: "Das Zeichnen steht in der iPhone- und iPad-App zur Verfügung.", en: "Drawing is available in the iPhone and iPad app."))
                .font(.caption).foregroundStyle(.secondary)
            #endif
            HStack {
                Button { isImportingSignature = true } label: {
                    Label(selectedSignatureURL?.lastPathComponent ?? model.text(de: "Bild wählen", en: "Choose image"), systemImage: "photo.badge.plus")
                }
                .buttonStyle(.bordered)
                Button { prepareSelectedSignature() } label: {
                    if isPreparingSignature { ProgressView() } else { Label(model.text(de: "Unterschrift vorbereiten", en: "Prepare signature"), systemImage: "checkmark.seal") }
                }
                .buttonStyle(.bordered)
                .disabled(selectedSignatureURL == nil || isBusy)
            }
            Text(model.text(
                de: "Rohdatei: höchstens 150 MiB. Die vorbereitete PNG-Unterschrift: höchstens 20 MiB und 4 Millionen Pixel.",
                en: "Raw file: up to 150 MiB. Prepared PNG signature: up to 20 MiB and 4 million pixels."
            )).font(.caption).foregroundStyle(.secondary)
        }
        .disabled(isBusy)
    }

    private var metadataSection: some View {
        ToolFormSection(title: model.text(de: "Datum und Ort", en: "Date and location")) {
            Text(model.text(
                de: "Beide Angaben sind optional und werden als zwei unabhängig platzierbare Textfelder auf derselben gewählten PDF-Seite eingefügt. Es wird kein Standortdienst verwendet.",
                en: "Both details are optional and are added as two independently placeable text fields on the same selected PDF page. Location Services are not used."
            )).font(.caption).foregroundStyle(.secondary)

            Toggle(model.text(de: "Datum hinzufügen", en: "Add date"), isOn: $includesDate)
                .accessibilityHint(model.text(
                    de: "Aktiviert ein bearbeitbares, mit dem heutigen lokalen Datum vorbefülltes Textfeld.",
                    en: "Enables an editable text field prefilled once with today's local date."
                ))
            TextField(model.text(de: "Datum", en: "Date"), text: $dateText)
                .textFieldStyle(.roundedBorder)
                .disabled(!includesDate || isBusy)
                .accessibilityLabel(model.text(de: "Datumstext", en: "Date text"))
                .accessibilityHint(model.text(
                    de: "Optional, einzeilig, höchstens 120 Zeichen.",
                    en: "Optional, one line, up to 120 characters."
                ))

            Toggle(model.text(de: "Ort hinzufügen", en: "Add location"), isOn: $includesLocation)
                .accessibilityHint(model.text(
                    de: "Aktiviert ein leeres, frei bearbeitbares Ortsfeld. Der Standort wird nicht automatisch ermittelt.",
                    en: "Enables an empty, freely editable location field. Your location is not detected automatically."
                ))
            TextField(model.text(de: "Ort", en: "Location"), text: $locationText)
                .textFieldStyle(.roundedBorder)
                .disabled(!includesLocation || isBusy)
                .accessibilityLabel(model.text(de: "Ortstext", en: "Location text"))
                .accessibilityHint(model.text(
                    de: "Optional, einzeilig, höchstens 120 Zeichen.",
                    en: "Optional, one line, up to 120 characters."
                ))

            Text(model.text(
                de: "Leere Felder werden weggelassen. Text bleibt vollständig auf dem Gerät und wird mit einer lokalen Systemschrift statisch in die PDF gezeichnet.",
                en: "Blank fields are omitted. Text stays entirely on the device and is drawn statically into the PDF with a local system font."
            )).font(.caption).foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var previewSection: some View {
        ToolFormSection(title: model.text(de: "Platzierung auf der PDF-Seite", en: "Place on PDF page")) {
            Stepper(model.text(de: "Seite \(pageNumber)", en: "Page \(pageNumber)"), value: $pageNumber, in: 1...NativePDFLimits.maximumPageCount)
                .accessibilityHint(model.text(de: "Wähle die Seite für die Vorschau und den Export.", en: "Choose the page for preview and export."))
                .disabled(isBusy)
            Button { loadPreview() } label: {
                if isLoadingPreview { Label(model.text(de: "Vorschau wird geladen …", en: "Loading preview …"), systemImage: "eye") }
                else { Label(model.text(de: "Vorschau laden", en: "Load preview"), systemImage: "eye") }
            }
            .buttonStyle(.bordered)
            .disabled(selectedPDFURL == nil || isBusy)
            if let preview, let graphicImage {
                activeElementPicker
                PDFSignaturePlacementCanvas(
                    page: preview.image,
                    signature: graphicImage,
                    signaturePlacement: $placement,
                    dateText: includedNormalizedText(kind: .date),
                    datePlacement: $datePlacement,
                    locationText: includedNormalizedText(kind: .location),
                    locationPlacement: $locationPlacement,
                    activeElement: $activeElement,
                    uprightPageAspect: preview.value.uprightPageAspect,
                    signatureElementLabel: model.text(de: "Unterschrift", en: "Signature"),
                    dateElementLabel: model.text(de: "Datum", en: "Date"),
                    locationElementLabel: model.text(de: "Ort", en: "Location"),
                    accessibilityLabel: model.text(de: "PDF-Vorschau mit Unterschrift, Datum und Ort", en: "PDF preview with signature, date and location"),
                    accessibilityHint: model.text(
                        de: "Wähle ein Element und ziehe es zum Verschieben. Für eine barrierefreie Größenänderung nutze die Breitensteuerung.",
                        en: "Select an element and drag it to move it. Use the width control for an accessible size adjustment."
                    )
                )
                .frame(minHeight: 260, maxHeight: 520)
                .accessibilityIdentifier("pdf-signature-preview")
                Text(model.text(
                    de: "Tippe auf Unterschrift, Datum oder Ort, um das Element auszuwählen. Ziehe es oder ändere seine Größe mit zwei Fingern. Jedes Element bleibt vollständig innerhalb der sichtbaren, beschnittenen Seite.",
                    en: "Tap the signature, date, or location to select it. Drag it or resize it with two fingers. Each element stays fully inside the visible cropped page."
                )).font(.caption).foregroundStyle(.secondary)
                placementControls
            } else if preview != nil {
                Text(model.text(de: "Zeichne oder bereite zuerst eine Unterschrift vor.", en: "Draw or prepare a signature first."))
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .disabled(isProcessing)
    }

    private var activeElementPicker: some View {
        Picker(model.text(de: "Aktives Element", en: "Active element"), selection: $activeElement) {
            Text(model.text(de: "Unterschrift", en: "Signature"))
                .tag(PDFSignatureActiveElement.signature)
            if includesDate {
                Text(model.text(de: "Datum", en: "Date"))
                    .tag(PDFSignatureActiveElement.date)
            }
            if includesLocation {
                Text(model.text(de: "Ort", en: "Location"))
                    .tag(PDFSignatureActiveElement.location)
            }
        }
        .pickerStyle(.segmented)
        .accessibilityHint(model.text(
            de: "Legt fest, welches Element Ziehen, Größensteuerung und Pfeiltasten verändern.",
            en: "Chooses which element dragging, the size control, and arrow buttons modify."
        ))
    }

    private var placementControls: some View {
        VStack(alignment: .leading, spacing: 8) {
            let widthPercent = Int((activePlacement.width * 100).rounded())
            Stepper(model.text(de: "Breite \(widthPercent)%", en: "Width \(widthPercent)%"), value: Binding(
                get: { widthPercent },
                set: { setActiveWidthPercent($0) }
            ), in: 5...95, step: 1)
            .accessibilityLabel(model.text(
                de: "Breite: \(activeElementName)",
                en: "Width: \(activeElementName)"
            ))
            .accessibilityHint(model.text(de: "Mit Plus und Minus proportional vergrößern oder verkleinern.", en: "Use plus and minus to resize proportionally."))
            HStack {
                Button { nudge(dx: -0.02, dy: 0) } label: { Image(systemName: "arrow.left") }
                Button { nudge(dx: 0.02, dy: 0) } label: { Image(systemName: "arrow.right") }
                Button { nudge(dx: 0, dy: -0.02) } label: { Image(systemName: "arrow.up") }
                Button { nudge(dx: 0, dy: 0.02) } label: { Image(systemName: "arrow.down") }
            }
            .buttonStyle(.bordered)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(model.text(
                de: "Verschieben: \(activeElementName)",
                en: "Move: \(activeElementName)"
            ))
        }
    }

    private var warningSection: some View {
        ToolFormSection(title: model.text(de: "Wichtiger Hinweis", en: "Important notice")) {
            Label(model.text(
                de: "Dies platziert nur eine statische sichtbare Unterschrift. Es ist keine kryptografische, zertifikatsbasierte oder qualifizierte digitale PDF-Signatur.",
                en: "This places only a static visible signature. It is not a cryptographic, certificate-backed, or qualified digital PDF signature."
            ), systemImage: "exclamationmark.shield").font(.subheadline)
            Toggle(model.text(
                de: "Ich bestätige, dass ich eine sichtbare Unterschrift und keine digitale Zertifikatssignatur erstellen möchte.",
                en: "I confirm that I want to create a visible signature, not a digital certificate signature."
            ), isOn: $confirmed)
        }.disabled(isBusy)
    }

    @ViewBuilder
    private var exportButton: some View {
        Button { applySignature() } label: {
            if isProcessing { HStack { ProgressView().tint(PlatformSupport.backgroundColor); Text(model.text(de: "PDF wird lokal erstellt …", en: "Creating PDF locally …")) } }
            else { Label(model.text(de: "Unterschrift lokal in PDF setzen", en: "Place signature locally in PDF"), systemImage: "signature") }
        }
        .buttonStyle(PrimaryActionButtonStyle())
        .disabled(selectedPDFURL == nil || graphic == nil || preview == nil || !confirmed || isBusy)
        if isBusy {
            Button(role: .cancel) { cancelWork() } label: { Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark") }
                .buttonStyle(.bordered)
        }
    }

    private func resultCard(_ result: NativePDFArtifact) -> some View {
        ResultCard {
            Text(model.text(de: "PDF mit sichtbarer Unterschrift bereit", en: "PDF with visible signature ready"))
                .font(.title2.bold()).accessibilityAddTraits(.isHeader).accessibilityFocused($resultIsFocused)
            Text("\(result.pageCount ?? 0) · \(formattedBytes(result.byteCount))").font(.subheadline.monospacedDigit())
            ShareLink(item: PDFSignatureResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
                Label(model.text(de: "PDF teilen oder sichern", en: "Share or save PDF"), systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
            }.buttonStyle(.borderedProminent).tint(.primary)
        }
    }

    private var isBusy: Bool { isProcessing || isLoadingPreview || isPreparingSignature }

    private func prepareSelectedSignature() {
        guard let selectedSignatureURL else { return }
        cancelWork(); errorMessage = nil; isPreparingSignature = true
        let requestID = UUID(); activeRequestID = requestID
        task = Task { @MainActor in
            defer { if activeRequestID == requestID { activeRequestID = nil; isPreparingSignature = false } }
            do {
                let prepared = try await NativePDFSignatureGraphicService.prepare(from: selectedSignatureURL)
                let image = try NativePDFSignatureGraphicService.validatePrepared(prepared)
                try Task.checkCancellation(); guard activeRequestID == requestID else { return }
                graphic = prepared; graphicImage = image; clampPlacement(); clearResult()
            } catch is CancellationError { } catch { if activeRequestID == requestID { errorMessage = signatureErrorText(error) } }
        }
    }

    private func loadPreview() {
        guard let selectedPDFURL else { return }
        let request = NativePDFSignaturePreviewRequest(pageNumber: pageNumber)
        cancelWork(); errorMessage = nil; isLoadingPreview = true
        activeRequestID = request.id
        task = Task { @MainActor in
            defer {
                if activeRequestID == request.id {
                    activeRequestID = nil
                    isLoadingPreview = false
                }
            }
            do {
                let value = try await NativePDFProcessor.signaturePreview(
                    selectedPDFURL,
                    pageNumber: request.pageNumber
                )
                guard let source = CGImageSourceCreateWithData(value.imageData as CFData, nil),
                      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw NativePDFProcessingError.imageEncodingFailed }
                try Task.checkCancellation()
                guard request.accepts(
                    activeRequestID: activeRequestID,
                    selectedPageNumber: pageNumber,
                    resultPageNumber: value.pageNumber
                ) else { return }
                preview = PDFSignaturePreviewState(value: value, image: image)
                clampPlacement(pageAspect: value.uprightPageAspect)
                clearResult()
            } catch is CancellationError { } catch {
                if activeRequestID == request.id { errorMessage = signatureErrorText(error) }
            }
        }
    }

    private func applySignature() {
        guard let selectedPDFURL, let graphic, confirmed,
              preview?.value.pageNumber == pageNumber else { return }
        var textOverlays: [NativePDFSignatureTextOverlay] = []
        if includesDate {
            textOverlays.append(NativePDFSignatureTextOverlay(
                kind: .date, text: dateText, placement: datePlacement
            ))
        }
        if includesLocation {
            textOverlays.append(NativePDFSignatureTextOverlay(
                kind: .location, text: locationText, placement: locationPlacement
            ))
        }
        do {
            let pageAspect = try validatedPreviewAspect()
            try NativePDFSignatureTextService.validateOverlays(
                textOverlays,
                uprightPageAspect: pageAspect
            )
        } catch {
            errorMessage = signatureErrorText(error)
            return
        }
        // Snapshot every value before detached work begins. Subsequent field edits,
        // selection changes or cancellation cannot mutate the in-flight export.
        let options = NativePDFGraphicSignatureOptions(
            graphic: graphic,
            pageNumber: pageNumber,
            placement: placement,
            textOverlays: textOverlays
        )
        // The preview is a separately decoded page image. Drop it before the full PDF
        // re-emission so a large document never keeps preview pixels alive alongside the
        // staged source and output writer.
        preview = nil
        cancelWork(); clearResult(); errorMessage = nil; isProcessing = true
        let requestID = UUID(); activeRequestID = requestID
        task = Task { @MainActor in
            var pending: NativePDFArtifact?; var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFProcessor.removeOutput(containing: pending.url) }
                if activeRequestID == requestID { activeRequestID = nil; isProcessing = false }
            }
            do {
                pending = try await NativePDFProcessor.addGraphicSignature(selectedPDFURL, options: options)
                try Task.checkCancellation(); guard activeRequestID == requestID, let pending else { return }
                result = pending; handedOff = true
            } catch is CancellationError { } catch { if activeRequestID == requestID { errorMessage = signatureErrorText(error) } }
        }
    }

    private func setActiveWidthPercent(_ value: Int) {
        guard let normalizedAspectRatio = activeNormalizedAspectRatio else { return }
        let newWidth = Double(value) / 100
        let newHeight = newWidth / normalizedAspectRatio
        let current = activePlacement
        let requested = NativePDFSignaturePlacement(
            x: current.x, y: current.y, width: newWidth, height: newHeight
        )
        if activeElement == .signature {
            setActivePlacement(requested.clamped(
                preservingNormalizedAspectRatio: normalizedAspectRatio
            ) ?? current)
        } else if let pageAspect = preview?.value.uprightPageAspect,
                  let clamped = try? NativePDFSignatureTextService.clampedPlacement(
                    requested,
                    for: activeElement == .date ? dateText : locationText,
                    uprightPageAspect: pageAspect
                  ) {
            setActivePlacement(clamped)
        }
    }

    private func nudge(dx: Double, dy: Double) {
        guard let normalizedAspectRatio = activeNormalizedAspectRatio else { return }
        let current = activePlacement
        let requested = NativePDFSignaturePlacement(
            x: current.x + dx,
            y: current.y + dy,
            width: current.width,
            height: current.height
        )
        if activeElement == .signature {
            setActivePlacement(requested.clamped(
                preservingNormalizedAspectRatio: normalizedAspectRatio
            ) ?? current)
        } else if let pageAspect = preview?.value.uprightPageAspect,
                  let clamped = try? NativePDFSignatureTextService.clampedPlacement(
                    requested,
                    for: activeElement == .date ? dateText : locationText,
                    uprightPageAspect: pageAspect
                  ) {
            setActivePlacement(clamped)
        }
    }

    private func clampPlacement() {
        guard let normalizedAspectRatio else { return }
        placement = placement.clamped(preservingNormalizedAspectRatio: normalizedAspectRatio)
            ?? NativePDFSignaturePlacement.defaultPlacement.clamped(preservingNormalizedAspectRatio: normalizedAspectRatio)
            ?? placement
    }

    private func clampPlacement(pageAspect: Double) {
        guard let graphic, pageAspect.isFinite, pageAspect > 0 else { return }
        let normalizedAspectRatio = graphic.aspectRatio / pageAspect
        placement = placement.clamped(preservingNormalizedAspectRatio: normalizedAspectRatio)
            ?? NativePDFSignaturePlacement.defaultPlacement.clamped(preservingNormalizedAspectRatio: normalizedAspectRatio)
            ?? placement
        clampTextPlacement(kind: .date, pageAspect: pageAspect)
        clampTextPlacement(kind: .location, pageAspect: pageAspect)
    }

    private var normalizedAspectRatio: Double? {
        guard let graphic, let preview else { return nil }
        let pageAspect = preview.value.uprightPageAspect
        guard pageAspect.isFinite, pageAspect > 0 else { return nil }
        return graphic.aspectRatio / pageAspect
    }

    private var activePlacement: NativePDFSignaturePlacement {
        switch activeElement {
        case .signature: placement
        case .date: datePlacement
        case .location: locationPlacement
        }
    }

    private func setActivePlacement(_ value: NativePDFSignaturePlacement) {
        switch activeElement {
        case .signature: placement = value
        case .date: datePlacement = value
        case .location: locationPlacement = value
        }
    }

    private var activeNormalizedAspectRatio: Double? {
        guard let pageAspect = preview?.value.uprightPageAspect else { return nil }
        switch activeElement {
        case .signature:
            return normalizedAspectRatio
        case .date:
            return try? NativePDFSignatureTextService.normalizedAspectRatio(
                for: dateText, uprightPageAspect: pageAspect
            )
        case .location:
            return try? NativePDFSignatureTextService.normalizedAspectRatio(
                for: locationText, uprightPageAspect: pageAspect
            )
        }
    }

    private var activeElementName: String {
        switch activeElement {
        case .signature: model.text(de: "Unterschrift", en: "Signature")
        case .date: model.text(de: "Datum", en: "Date")
        case .location: model.text(de: "Ort", en: "Location")
        }
    }

    private func textValueChanged(kind: NativePDFSignatureTextKind) {
        clampTextPlacement(kind: kind)
        clearResult()
    }

    private func clampTextPlacement(kind: NativePDFSignatureTextKind) {
        guard let pageAspect = preview?.value.uprightPageAspect else { return }
        clampTextPlacement(kind: kind, pageAspect: pageAspect)
    }

    private func clampTextPlacement(
        kind: NativePDFSignatureTextKind,
        pageAspect: Double
    ) {
        let rawText = kind == .date ? dateText : locationText
        let current = kind == .date ? datePlacement : locationPlacement
        guard let clamped = try? NativePDFSignatureTextService.clampedPlacement(
            current,
            for: rawText,
            uprightPageAspect: pageAspect
        ) else { return }
        if kind == .date { datePlacement = clamped }
        else { locationPlacement = clamped }
    }

    private func includedNormalizedText(
        kind: NativePDFSignatureTextKind
    ) -> String? {
        let included = kind == .date ? includesDate : includesLocation
        let rawText = kind == .date ? dateText : locationText
        guard included else { return nil }
        return try? NativePDFSignatureTextService.metrics(for: rawText)?.normalizedText
    }

    private func validatedPreviewAspect() throws -> Double {
        guard let preview,
              preview.value.pageNumber == pageNumber,
              preview.value.uprightPageAspect.isFinite,
              preview.value.uprightPageAspect > 0 else {
            throw NativePDFSignatureTextError.invalidPlacement
        }
        return preview.value.uprightPageAspect
    }

    private func cancelPreviewLoad() {
        guard isLoadingPreview else { return }
        activeRequestID = nil
        task?.cancel()
        task = nil
        isLoadingPreview = false
    }
    private func cancelWork() { activeRequestID = nil; task?.cancel(); task = nil; isProcessing = false; isLoadingPreview = false; isPreparingSignature = false }
    private func clearResult() { if let result { NativePDFProcessor.removeOutput(containing: result.url) }; result = nil }
    private func formattedBytes(_ count: UInt64) -> String { ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file) }
    private func signatureErrorText(_ error: Error) -> String {
        switch error {
        case NativePDFSignatureGraphicError.inputTooLarge:
            return model.text(de: "Die Bilddatei überschreitet das lokale Limit von 150 MiB.", en: "The image file exceeds the local 150 MiB limit.")
        case NativePDFSignatureGraphicError.preparedImageTooLarge:
            return model.text(de: "Die vorbereitete PNG-Unterschrift überschreitet das lokale Limit von 20 MiB.", en: "The prepared PNG signature exceeds the local 20 MiB limit.")
        case NativePDFSignatureGraphicError.imageTooLarge:
            return model.text(de: "Die Unterschrift überschreitet das lokale Pixel-Limit.", en: "The signature exceeds the local pixel limit.")
        case NativePDFSignatureGraphicError.invalidImage:
            return model.text(de: "Wähle oder zeichne eine lesbare PNG-, JPEG- oder WebP-Unterschrift mit mindestens einem sichtbaren Pixel.", en: "Choose or draw a readable PNG, JPEG, or WebP signature with at least one visible pixel.")
        case NativePDFSignatureTextError.tooLong:
            return model.text(de: "Datum und Ort dürfen jeweils höchstens 120 Zeichen enthalten.", en: "Date and location may contain at most 120 characters each.")
        case NativePDFSignatureTextError.invalidCharacters:
            return model.text(de: "Datum und Ort müssen sichtbarer, einzeiliger Text ohne Steuer- oder Richtungszeichen sein.", en: "Date and location must be visible, single-line text without control or direction-changing characters.")
        case NativePDFSignatureTextError.unsupportedGlyphs:
            return model.text(de: "Ein Zeichen in Datum oder Ort kann mit der lokalen PDF-Schrift nicht sicher dargestellt werden.", en: "A character in the date or location cannot be rendered safely with the local PDF font.")
        case NativePDFSignatureTextError.duplicateKind,
             NativePDFSignatureTextError.invalidPlacement:
            return model.text(de: "Die Textplatzierung ist ungültig. Lade die Vorschau erneut und halte Datum und Ort innerhalb der Seite.", en: "The text placement is invalid. Reload the preview and keep the date and location inside the page.")
        case NativePDFProcessingError.encryptedPDF:
            return model.text(de: "Passwortgeschützte PDFs werden nicht unterstützt.", en: "Password-protected PDFs are not supported.")
        case NativePDFProcessingError.inputTooLarge, NativePDFProcessingError.totalInputTooLarge,
             NativePDFProcessingError.outputTooLarge, NativePDFProcessingError.pageLimitExceeded:
            return model.text(de: "Die PDF überschreitet eine lokale Sicherheitsgrenze.", en: "The PDF exceeds a local safety limit.")
        case NativePDFProcessingError.invalidSignature:
            return model.text(de: "Die Signaturposition ist ungültig. Lade die Vorschau erneut und setze die Unterschrift innerhalb der Seite.", en: "The signature placement is invalid. Reload the preview and keep the signature inside the page.")
        default:
            return model.text(de: "Die sichtbare Unterschrift konnte lokal nicht erstellt werden.", en: "The visible signature could not be created locally.")
        }
    }

    private static func initialDateText(now: Date = Date()) -> String {
        NativePDFSignatureTextService.generatedDateText(now: now)
    }
}

private struct PDFSignaturePlacementCanvas: View {
    let page: CGImage
    let signature: CGImage
    @Binding var signaturePlacement: NativePDFSignaturePlacement
    let dateText: String?
    @Binding var datePlacement: NativePDFSignaturePlacement
    let locationText: String?
    @Binding var locationPlacement: NativePDFSignaturePlacement
    @Binding var activeElement: PDFSignatureActiveElement
    let uprightPageAspect: Double
    let signatureElementLabel: String
    let dateElementLabel: String
    let locationElementLabel: String
    let accessibilityLabel: String
    let accessibilityHint: String

    var body: some View {
        GeometryReader { geometry in
            let size = fittedSize(in: geometry.size, image: page)
            let graphicAspect = Double(signature.width) / Double(signature.height)
            let normalizedAspectRatio = graphicAspect / uprightPageAspect
            ZStack(alignment: .topLeading) {
                Image(decorative: page, scale: 1)
                    .resizable()
                    .interpolation(.high)
                    .frame(width: size.width, height: size.height)
                    .accessibilityLabel(accessibilityLabel)
                    .accessibilityHint(accessibilityHint)
                PDFSignatureMovableOverlay(
                    placement: $signaturePlacement,
                    activeElement: $activeElement,
                    element: .signature,
                    canvasSize: size,
                    normalizedAspectRatio: normalizedAspectRatio,
                    rawText: nil,
                    uprightPageAspect: uprightPageAspect,
                    accessibilityLabel: signatureElementLabel
                ) {
                    Image(decorative: signature, scale: 1)
                        .resizable()
                        .interpolation(.high)
                }
                if let dateText,
                   let ratio = try? NativePDFSignatureTextService.normalizedAspectRatio(
                    for: dateText,
                    uprightPageAspect: uprightPageAspect
                   ) {
                    PDFSignatureMovableOverlay(
                        placement: $datePlacement,
                        activeElement: $activeElement,
                        element: .date,
                        canvasSize: size,
                        normalizedAspectRatio: ratio,
                        rawText: dateText,
                        uprightPageAspect: uprightPageAspect,
                        accessibilityLabel: dateElementLabel
                    ) {
                        PDFSignaturePreviewText(text: dateText)
                    }
                }
                if let locationText,
                   let ratio = try? NativePDFSignatureTextService.normalizedAspectRatio(
                    for: locationText,
                    uprightPageAspect: uprightPageAspect
                   ) {
                    PDFSignatureMovableOverlay(
                        placement: $locationPlacement,
                        activeElement: $activeElement,
                        element: .location,
                        canvasSize: size,
                        normalizedAspectRatio: ratio,
                        rawText: locationText,
                        uprightPageAspect: uprightPageAspect,
                        accessibilityLabel: locationElementLabel
                    ) {
                        PDFSignaturePreviewText(text: locationText)
                    }
                }
            }
            .frame(width: size.width, height: size.height)
            .accessibilityElement(children: .contain)
            .position(x: geometry.size.width / 2, y: geometry.size.height / 2)
        }
    }

    private func fittedSize(in available: CGSize, image: CGImage) -> CGSize {
        let ratio = CGFloat(image.width) / CGFloat(image.height)
        guard available.width > 0, available.height > 0, ratio.isFinite, ratio > 0 else { return .zero }
        return available.width / available.height > ratio
            ? CGSize(width: available.height * ratio, height: available.height)
            : CGSize(width: available.width, height: available.width / ratio)
    }
}

private struct PDFSignaturePreviewText: View {
    let text: String

    var body: some View {
        Canvas(opaque: false, rendersAsynchronously: false) { graphicsContext, size in
            graphicsContext.withCGContext { context in
                let destination = CGRect(origin: .zero, size: size)
                context.saveGState()
                defer { context.restoreGState() }
                context.clip(to: destination)
                try? NativePDFSignatureTextService.drawPreviewText(
                    text,
                    in: context,
                    destination: destination
                )
            }
        }
        .accessibilityHidden(true)
        .background(.white.opacity(0.001))
    }
}

private struct PDFSignatureMovableOverlay<Content: View>: View {
    @Binding var placement: NativePDFSignaturePlacement
    @Binding var activeElement: PDFSignatureActiveElement
    let element: PDFSignatureActiveElement
    let canvasSize: CGSize
    let normalizedAspectRatio: Double
    let rawText: String?
    let uprightPageAspect: Double
    let accessibilityLabel: String
    let content: Content
    @State private var dragStart: CGPoint?
    @State private var placementAtDragStart: NativePDFSignaturePlacement?
    @State private var placementAtMagnification: NativePDFSignaturePlacement?

    init(
        placement: Binding<NativePDFSignaturePlacement>,
        activeElement: Binding<PDFSignatureActiveElement>,
        element: PDFSignatureActiveElement,
        canvasSize: CGSize,
        normalizedAspectRatio: Double,
        rawText: String?,
        uprightPageAspect: Double,
        accessibilityLabel: String,
        @ViewBuilder content: () -> Content
    ) {
        _placement = placement
        _activeElement = activeElement
        self.element = element
        self.canvasSize = canvasSize
        self.normalizedAspectRatio = normalizedAspectRatio
        self.rawText = rawText
        self.uprightPageAspect = uprightPageAspect
        self.accessibilityLabel = accessibilityLabel
        self.content = content()
    }

    var body: some View {
        content
            .frame(
                width: placement.width * canvasSize.width,
                height: placement.height * canvasSize.height
            )
            .contentShape(Rectangle())
            .overlay(Rectangle().stroke(
                activeElement == element ? Color.accentColor : .clear,
                lineWidth: 2
            ))
            .offset(
                x: placement.x * canvasSize.width,
                y: placement.y * canvasSize.height
            )
            .onTapGesture { activeElement = element }
            .simultaneousGesture(dragGesture)
            .simultaneousGesture(magnificationGesture)
            .accessibilityElement()
            .accessibilityLabel(accessibilityLabel)
            .accessibilityAddTraits(activeElement == element ? [.isSelected] : [])
    }

    private var dragGesture: some Gesture {
        DragGesture().onChanged { value in
            activeElement = element
            if dragStart == nil {
                dragStart = value.startLocation
                placementAtDragStart = placement
            }
            guard canvasSize.width > 0, canvasSize.height > 0,
                  let start = dragStart,
                  let original = placementAtDragStart else { return }
            let requested = NativePDFSignaturePlacement(
                x: original.x + Double((value.location.x - start.x) / canvasSize.width),
                y: original.y + Double((value.location.y - start.y) / canvasSize.height),
                width: original.width,
                height: original.height
            )
            placement = clamped(requested) ?? original
        }.onEnded { _ in
            dragStart = nil
            placementAtDragStart = nil
        }
    }

    private var magnificationGesture: some Gesture {
        MagnificationGesture().onChanged { factor in
            activeElement = element
            if placementAtMagnification == nil { placementAtMagnification = placement }
            guard factor.isFinite, factor > 0,
                  let original = placementAtMagnification else { return }
            let requested = NativePDFSignaturePlacement(
                x: original.x,
                y: original.y,
                width: original.width * factor,
                height: original.height * factor
            )
            placement = clamped(requested) ?? original
        }.onEnded { _ in
            placementAtMagnification = nil
        }
    }

    private func clamped(
        _ requested: NativePDFSignaturePlacement
    ) -> NativePDFSignaturePlacement? {
        if let rawText {
            return try? NativePDFSignatureTextService.clampedPlacement(
                requested,
                for: rawText,
                uprightPageAspect: uprightPageAspect
            )
        }
        return requested.clamped(
            preservingNormalizedAspectRatio: normalizedAspectRatio
        )
    }
}

#if canImport(UIKit) && canImport(PencilKit)
private struct SignatureDrawingPad: UIViewRepresentable {
    let onChanged: (Data) -> Void
    func makeUIView(context: Context) -> PKCanvasView {
        let view = PKCanvasView()
        view.backgroundColor = .clear
        view.isOpaque = false
        view.tool = PKInkingTool(.pen, color: .black, width: 4)
        view.delegate = context.coordinator
        return view
    }
    func updateUIView(_ uiView: PKCanvasView, context: Context) { context.coordinator.onChanged = onChanged }
    func makeCoordinator() -> Coordinator { Coordinator(onChanged: onChanged) }
    final class Coordinator: NSObject, PKCanvasViewDelegate {
        var onChanged: (Data) -> Void
        init(onChanged: @escaping (Data) -> Void) { self.onChanged = onChanged }
        func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
            guard canvasView.bounds.width > 0, canvasView.bounds.height > 0 else { return }
            let image = canvasView.drawing.image(from: canvasView.bounds, scale: 2)
            guard let data = image.pngData() else { return }
            onChanged(data)
        }
    }
}
#endif

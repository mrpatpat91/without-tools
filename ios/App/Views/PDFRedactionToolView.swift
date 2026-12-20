import CoreTransferable
import CoreGraphics
import Foundation
import ImageIO
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct PDFRedactionArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private struct PDFRedactionPreviewState {
    let value: NativePDFRedactionPreview
    let image: CGImage
}

/// PDF-only, local redaction. A preview is deliberately loaded only after a tap; it
/// stays in memory and never starts processing or creates an output by itself.
struct PDFRedactionToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var page = "1"
    @State private var x = "0"
    @State private var y = "0"
    @State private var width = "0.25"
    @State private var height = "0.10"
    @State private var redactions: [NativePDFRedaction] = []
    @State private var selectedRedactionIndex: Int?
    @State private var isDrawingNewRedaction = false
    @State private var preview: PDFRedactionPreviewState?
    @State private var result: NativePDFRedactionResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var isLoadingPreview = false
    @State private var processingTask: Task<Void, Never>?
    @State private var previewTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @State private var activePreviewRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters _: [String: String] = [:]) {
        self.entry = entry
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "PDF", en: "PDF")) {
                    Button { isImporting = true } label: {
                        Label(selectedURL?.lastPathComponent ?? model.text(de: "PDF auswählen", en: "Choose PDF"), systemImage: "doc.badge.plus")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Es wird erst nach der ausdrücklichen Aktion unten verarbeitet.",
                        en: "Opens the file picker. It is processed only after the explicit action below."
                    ))
                    Text(model.text(
                        de: "Eine ungeschützte PDF bis 150 MB und 1.000 Seiten. Seiten werden einzeln gerendert; insgesamt gilt ein Limit von 48 Millionen Pixeln und 256 MB Ausgabe.",
                        en: "One unprotected PDF up to 150 MB and 1,000 pages. Pages render one at a time; the limits are 48 million pixels in total and a 256 MB output."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing || isLoadingPreview)

                ToolFormSection(title: model.text(de: "Seitenvorschau", en: "Page preview")) {
                    Text(model.text(
                        de: "Lade eine verkleinerte Vorschau lokal in den Arbeitsspeicher. Ziehe einen Bereich wie einen Bildausschnitt auf: innen verschieben, an acht Griffen präzise skalieren. Die Zahlenfelder unten bleiben für unterstützende Eingabe verfügbar.",
                        en: "Load a reduced preview locally into memory. Draw an area like an image crop: move it from the inside and resize it precisely with eight handles. The number fields below remain available for assistive input."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)

                    VStack(alignment: .leading, spacing: 12) {
                        coordinateField(model.text(de: "Vorschauseite", en: "Preview page"), text: $page, integerOnly: true)
                        Button { loadPreview() } label: {
                            if isLoadingPreview {
                                Label(model.text(de: "Vorschau wird geladen …", en: "Loading preview …"), systemImage: "eye")
                            } else {
                                Label(model.text(de: "Vorschau laden", en: "Load preview"), systemImage: "eye")
                            }
                        }
                        .buttonStyle(.bordered)
                        .disabled(selectedURL == nil || isProcessing || isLoadingPreview)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    if isLoadingPreview {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text(model.text(de: "Vorschau wird nur lokal geladen …", en: "Loading preview locally only …"))
                                .font(.caption)
                            Spacer()
                            Button(model.text(de: "Abbrechen", en: "Cancel")) { cancelPreview() }
                                .buttonStyle(.bordered)
                        }
                    }

                    if let preview {
                        VStack(spacing: 10) {
                            Text(model.text(
                                de: "Seite \(preview.value.pageNumber) von \(preview.value.pageCount)",
                                en: "Page \(preview.value.pageNumber) of \(preview.value.pageCount)"
                            ))
                            .font(.caption.monospacedDigit())
                            .accessibilityLabel(model.text(
                                de: "Vorschau: Seite \(preview.value.pageNumber) von \(preview.value.pageCount)",
                                en: "Preview: page \(preview.value.pageNumber) of \(preview.value.pageCount)"
                            ))
                            HStack(spacing: 12) {
                                Button { movePreviewPage(by: -1) } label: {
                                    Label(model.text(de: "Zurück", en: "Previous"), systemImage: "chevron.left")
                                }
                                .buttonStyle(.bordered)
                                .disabled(preview.value.pageNumber <= 1 || isLoadingPreview || isProcessing)

                                Button { movePreviewPage(by: 1) } label: {
                                    Label(model.text(de: "Weiter", en: "Next"), systemImage: "chevron.right")
                                }
                                .buttonStyle(.bordered)
                                .disabled(preview.value.pageNumber >= preview.value.pageCount || isLoadingPreview || isProcessing)
                            }
                        }

                        PDFRedactionPreviewCanvas(
                            image: preview.image,
                            uprightPageAspectRatio: preview.value.uprightPageAspectRatio,
                            pageNumber: preview.value.pageNumber,
                            redactions: redactions.enumerated().compactMap { index, redaction in
                                redaction.pageNumber == preview.value.pageNumber
                                    ? PDFRedactionCanvasItem(id: index, redaction: redaction)
                                    : nil
                            },
                            selectedIndex: selectedRedactionIndex,
                            hasAnySavedRedactions: !redactions.isEmpty,
                            forceNewSelection: isDrawingNewRedaction,
                            accessibilityLabel: model.text(de: "PDF-Seitenvorschau", en: "PDF page preview"),
                            accessibilityHint: model.text(
                                de: "Ziehe einen neuen Bereich auf. Tippe einen vorhandenen Bereich an, verschiebe ihn innen oder skaliere ihn an einem der acht Griffe. VoiceOver-Aktionen und Bedienelemente folgen darunter.",
                                en: "Draw a new area. Select an existing area, move it from the inside, or resize it with any of its eight handles. VoiceOver actions and controls follow below."
                            ),
                            onSelection: addPreviewRedaction,
                            onSelect: selectRedaction,
                            onDeselect: {
                                selectedRedactionIndex = nil
                                isDrawingNewRedaction = false
                            },
                            onChange: updateRedaction,
                            onDelete: removeRedaction
                        )
                        .frame(minHeight: 220, maxHeight: 520)
                        .accessibilityIdentifier("pdf-redaction-preview")

                        HStack(spacing: 12) {
                            Button {
                                selectedRedactionIndex = nil
                                isDrawingNewRedaction = true
                            } label: {
                                Label(
                                    model.text(de: "Neuen Bereich aufziehen", en: "Draw new area"),
                                    systemImage: "plus.rectangle"
                                )
                            }
                            .buttonStyle(.bordered)
                            .frame(minHeight: 44)

                            if isDrawingNewRedaction {
                                Text(model.text(de: "Ziehe jetzt auf der Seite.", en: "Now drag on the page."))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }

                        if let selection = selectedRedactionOnPreview(pageNumber: preview.value.pageNumber) {
                            redactionEditorControls(index: selection.index, redaction: selection.redaction)
                        }
                    }
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Schwarzen Bereich hinzufügen", en: "Add black area")) {
                    Text(model.text(
                        de: "Werte beziehen sich auf die aufrechte, beschnittene Seite: Seite ab 1; X/Y von oben links; Breite/Höhe. Alle Koordinaten sind Anteile von 0 bis 1 und müssen vollständig auf der Seite liegen.",
                        en: "Values refer to the upright, cropped page: page starts at 1; X/Y start at the top left; then width/height. All coordinates are fractions from 0 to 1 and must fit fully inside the page."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 132), spacing: 12)], alignment: .leading, spacing: 12) {
                        coordinateField(model.text(de: "Seite", en: "Page"), text: $page, integerOnly: true)
                        coordinateField("X", text: $x)
                        coordinateField("Y", text: $y)
                        coordinateField(model.text(de: "Breite", en: "Width"), text: $width)
                        coordinateField(model.text(de: "Höhe", en: "Height"), text: $height)
                    }
                    Button { saveRedactionFromFields() } label: {
                        Label(
                            hasSelectedRedaction
                                ? model.text(de: "Ausgewählten Bereich aktualisieren", en: "Update selected area")
                                : model.text(de: "Hinzufügen", en: "Add"),
                            systemImage: hasSelectedRedaction ? "pencil" : "plus.rectangle.on.rectangle"
                        )
                    }
                    .buttonStyle(.bordered)
                    .disabled(selectedURL == nil || isLoadingPreview)
                    .accessibilityHint(model.text(
                        de: hasSelectedRedaction
                            ? "Übernimmt die Zahlen in den ausgewählten schwarzen Bereich."
                            : "Fügt den eingegebenen schwarzen Bereich zur lokalen Redaktionsliste hinzu.",
                        en: hasSelectedRedaction
                            ? "Applies the numbers to the selected black area."
                            : "Adds the entered black area to the local redaction list."
                    ))
                    if redactions.isEmpty {
                        Text(model.text(de: "Noch kein Bereich hinzugefügt.", en: "No areas added yet."))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(Array(redactions.enumerated()), id: \.offset) { index, redaction in
                            HStack {
                                Button { showRedaction(at: index) } label: {
                                    Text("#\(index + 1) · \(model.text(de: "Seite", en: "Page")) \(redaction.pageNumber) · x \(redaction.x.formatted(.number.precision(.fractionLength(3)))) · y \(redaction.y.formatted(.number.precision(.fractionLength(3)))) · \(redaction.width.formatted(.number.precision(.fractionLength(3)))) × \(redaction.height.formatted(.number.precision(.fractionLength(3))))")
                                        .font(.caption.monospacedDigit())
                                        .multilineTextAlignment(.leading)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(model.text(de: "Bereich \(index + 1) bearbeiten", en: "Edit area \(index + 1)"))
                                Spacer()
                                Button(role: .destructive) { removeRedaction(at: index) } label: {
                                    Image(systemName: "trash")
                                        .frame(minWidth: 44, minHeight: 44)
                                }
                                .accessibilityLabel(model.text(de: "Bereich \(index + 1) entfernen", en: "Remove area \(index + 1)"))
                            }
                        }
                    }
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "Irreversible Redaktion", en: "Irreversible redaction")) {
                    Text(model.text(
                        de: "Die Original-PDF wird nicht verändert. Die neue PDF enthält nur flache, deckende und verlustfrei eingebettete sRGB-Rasterseiten mit eingebrannten schwarzen Bereichen. Der ursprüngliche Text und die ursprünglichen PDF-Objekte werden nicht übernommen. Textsuche, Vektoren, Links, Formulare, Kommentare, Signaturen, Ebenen, Anhänge, Quellmetadaten, Tags/Barrierefreiheit, Transparenz, Farbprofile und genaue Druckqualität gehen verloren. Nicht für Archiv- oder signierte Dokumente verwenden.",
                        en: "The original PDF is not changed. The new PDF contains only flat, opaque sRGB raster pages embedded losslessly with burned-in black areas. Original text and PDF objects are not carried over. Searchability, vectors, links, forms, comments, signatures, layers, attachments, source metadata, tags/accessibility, transparency, colour profiles, and exact print quality are lost. Do not use for archival or signed documents."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { redact() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "PDF wird lokal redigiert …", en: "Redacting PDF locally …"))
                        }
                    } else {
                        Label(model.text(de: "PDF unwiderruflich redigieren", en: "Redact PDF irreversibly"), systemImage: "rectangle.fill")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || redactions.isEmpty || isProcessing)
                .accessibilityHint(model.text(
                    de: "Erstellt erst jetzt eine neue, irreversible Raster-PDF mit den schwarzen Bereichen.",
                    en: "Only now creates a new, irreversible raster PDF with the black areas."
                ))

                if isProcessing {
                    Button(model.text(de: "Redigierung abbrechen", en: "Cancel redaction")) { cancelProcessing() }
                        .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "Redigierte PDF bereit", en: "Redacted PDF ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount) Seite(n) · \(result.redactionCount) Bereich(e) · \(redactionBytes(result.artifact.byteCount))",
                            en: "\(result.pageCount) page(s) · \(result.redactionCount) area(s) · \(redactionBytes(result.artifact.byteCount))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        Text(result.resolutionWasLimited
                            ? model.text(de: "Mindestens \(Int(result.lowestEffectiveDPI.rounded())) dpi effektiv; große Seiten wurden innerhalb der Pixelgrenze reduziert.", en: "At least \(Int(result.lowestEffectiveDPI.rounded())) dpi effective; large pages were reduced within the pixel limit.")
                            : model.text(de: "150 dpi Raster-PDF; die ursprüngliche PDF bleibt unverändert.", en: "150 dpi raster PDF; the original PDF remains unchanged.")
                        )
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        ShareLink(item: PDFRedactionArtifact(url: result.artifact.url), preview: SharePreview(Text(result.artifact.filename))) {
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
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.pdf]) { selection in
            switch selection {
            case let .success(url):
                cancelProcessing()
                cancelPreview()
                clearResult()
                selectedURL = url
                redactions = []
                selectedRedactionIndex = nil
                isDrawingNewRedaction = false
                preview = nil
                page = "1"
                errorMessage = nil
            case .failure:
                errorMessage = model.text(de: "Die PDF-Datei konnte nicht ausgewählt werden.", en: "The PDF file could not be selected.")
            }
        }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { cancelPreview(); cancelProcessing(); clearResult() }
    }

    @ViewBuilder
    private func coordinateField(_ label: String, text: Binding<String>, integerOnly: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption)
            TextField(label, text: text)
                .textFieldStyle(.roundedBorder)
                .modifier(PDFRedactionKeyboardModifier(integerOnly: integerOnly))
                .accessibilityLabel(label)
        }
    }

    private var hasSelectedRedaction: Bool {
        guard let selectedRedactionIndex else { return false }
        return redactions.indices.contains(selectedRedactionIndex)
    }

    private func saveRedactionFromFields() {
        guard let pageNumber = strictInteger(page),
              let x = strictDecimal(x), let y = strictDecimal(y),
              let width = strictDecimal(width), let height = strictDecimal(height) else {
            errorMessage = model.text(de: "Gib für Seite, X, Y, Breite und Höhe gültige Zahlen ein.", en: "Enter valid numbers for page, X, Y, width, and height.")
            return
        }
        guard pageNumber >= 1,
              preview.map({ pageNumber <= $0.value.pageCount }) ?? true else {
            errorMessage = model.text(
                de: "Wähle eine vorhandene Seite ab 1.",
                en: "Choose an existing page starting at 1."
            )
            return
        }
        let redaction = NativePDFRedaction(pageNumber: pageNumber, x: x, y: y, width: width, height: height)
        guard x >= 0, y >= 0, width > 0, height > 0, x < 1, y < 1, width <= 1 - x, height <= 1 - y else {
            errorMessage = model.text(de: "Der Bereich muss vollständig innerhalb der Seite liegen: X/Y ab 0, Breite/Höhe größer als 0 und alle Werte höchstens 1.", en: "The area must fit fully inside the page: X/Y from 0, width/height greater than 0, and all values at most 1.")
            return
        }
        if let selectedRedactionIndex, redactions.indices.contains(selectedRedactionIndex) {
            let original = redactions[selectedRedactionIndex]
            guard let validated = NativePDFRedactionEditorGeometry.validatedEdit(
                original: original,
                replacement: redaction,
                knownPageCount: preview?.value.pageCount
            ) else {
                errorMessage = preview == nil && original.pageNumber != redaction.pageNumber
                    ? model.text(
                        de: "Lade zuerst eine Vorschau, bevor du den Bereich auf eine andere Seite verschiebst.",
                        en: "Load a preview before moving the area to another page."
                    )
                    : model.text(
                        de: "Wähle eine vorhandene Zielseite.",
                        en: "Choose an existing destination page."
                    )
                return
            }
            updateRedaction(at: selectedRedactionIndex, to: validated)
            if original.pageNumber != validated.pageNumber,
               preview?.value.pageNumber != validated.pageNumber {
                loadPreview()
            }
            return
        }
        guard redactions.count < NativePDFRedactionService.maximumRedactions else {
            errorMessage = model.text(de: "Das lokale Limit von \(NativePDFRedactionService.maximumRedactions) Bereichen ist erreicht.", en: "The local limit of \(NativePDFRedactionService.maximumRedactions) areas has been reached.")
            return
        }
        clearResult()
        redactions.append(redaction)
        selectedRedactionIndex = redactions.indices.last
        isDrawingNewRedaction = false
        errorMessage = nil
    }

    private func removeRedaction(at index: Int) {
        guard redactions.indices.contains(index) else { return }
        clearResult()
        redactions.remove(at: index)
        if selectedRedactionIndex == index {
            selectedRedactionIndex = nil
        } else if let selectedRedactionIndex, selectedRedactionIndex > index {
            self.selectedRedactionIndex = selectedRedactionIndex - 1
        }
    }

    private func addPreviewRedaction(_ selection: NativePDFRedaction) {
        guard redactions.count < NativePDFRedactionService.maximumRedactions else {
            errorMessage = model.text(de: "Das lokale Limit von \(NativePDFRedactionService.maximumRedactions) Bereichen ist erreicht.", en: "The local limit of \(NativePDFRedactionService.maximumRedactions) areas has been reached.")
            return
        }
        clearResult()
        redactions.append(selection)
        selectedRedactionIndex = redactions.indices.last
        isDrawingNewRedaction = false
        page = String(selection.pageNumber)
        x = formattedCoordinate(selection.x)
        y = formattedCoordinate(selection.y)
        width = formattedCoordinate(selection.width)
        height = formattedCoordinate(selection.height)
        errorMessage = nil
    }

    private func loadPreview() {
        guard let selectedURL else { return }
        guard let pageNumber = strictInteger(page) else {
            errorMessage = model.text(de: "Gib eine gültige Vorschauseite ab 1 ein.", en: "Enter a valid preview page starting at 1.")
            return
        }
        if let selectedRedactionIndex,
           redactions.indices.contains(selectedRedactionIndex),
           redactions[selectedRedactionIndex].pageNumber != pageNumber {
            self.selectedRedactionIndex = nil
        }
        if preview?.value.pageNumber != pageNumber { isDrawingNewRedaction = false }
        cancelPreview()
        errorMessage = nil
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
                let value = try await NativePDFRedactionService.preview(selectedURL, pageNumber: pageNumber)
                try Task.checkCancellation()
                guard activePreviewRequestID == requestID,
                      self.selectedURL == selectedURL,
                      let source = CGImageSourceCreateWithData(value.imageData as CFData, nil),
                      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
                    if activePreviewRequestID == requestID {
                        errorMessage = model.text(de: "Die lokale Seitenvorschau konnte nicht erstellt werden.", en: "The local page preview could not be created.")
                    }
                    return
                }
                preview = PDFRedactionPreviewState(value: value, image: image)
                page = String(value.pageNumber)
                if let selectedRedactionIndex,
                   redactions.indices.contains(selectedRedactionIndex),
                   redactions[selectedRedactionIndex].pageNumber != value.pageNumber {
                    self.selectedRedactionIndex = nil
                }
                isDrawingNewRedaction = false
            } catch is CancellationError {
                return
            } catch {
                if activePreviewRequestID == requestID { errorMessage = errorText(error) }
            }
        }
    }

    private func movePreviewPage(by delta: Int) {
        guard let preview else { return }
        let requested = preview.value.pageNumber + delta
        guard (1...preview.value.pageCount).contains(requested) else { return }
        selectedRedactionIndex = nil
        isDrawingNewRedaction = false
        page = String(requested)
        loadPreview()
    }

    private func selectRedaction(_ index: Int) {
        guard redactions.indices.contains(index) else { return }
        selectedRedactionIndex = index
        isDrawingNewRedaction = false
        syncFields(with: redactions[index])
    }

    private func showRedaction(at index: Int) {
        guard redactions.indices.contains(index) else { return }
        let redaction = redactions[index]
        selectRedaction(index)
        guard preview?.value.pageNumber != redaction.pageNumber else { return }
        page = String(redaction.pageNumber)
        loadPreview()
    }

    private func updateRedaction(at index: Int, to redaction: NativePDFRedaction) {
        guard redactions.indices.contains(index) else { return }
        clearResult()
        redactions[index] = redaction
        selectedRedactionIndex = index
        isDrawingNewRedaction = false
        syncFields(with: redaction)
        errorMessage = nil
    }

    private func syncFields(with redaction: NativePDFRedaction) {
        page = String(redaction.pageNumber)
        x = formattedCoordinate(redaction.x)
        y = formattedCoordinate(redaction.y)
        width = formattedCoordinate(redaction.width)
        height = formattedCoordinate(redaction.height)
    }

    private func selectedRedactionOnPreview(pageNumber: Int) -> (index: Int, redaction: NativePDFRedaction)? {
        guard let selectedRedactionIndex,
              redactions.indices.contains(selectedRedactionIndex),
              redactions[selectedRedactionIndex].pageNumber == pageNumber else { return nil }
        return (selectedRedactionIndex, redactions[selectedRedactionIndex])
    }

    @ViewBuilder
    private func redactionEditorControls(index: Int, redaction: NativePDFRedaction) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(model.text(de: "Bereich \(index + 1) ausgewählt", en: "Area \(index + 1) selected"))
                .font(.headline)
            Text(model.text(
                de: "Ziehe innen zum Verschieben oder nutze die acht Griffe. Pfeiltasten verschieben; Wahltaste + Pfeil vergrößert, zusätzlich Umschalt verkleinert. Alle Schritte sind 0,5 %.",
                en: "Drag inside to move or use the eight handles. Arrow keys move; Option + arrow enlarges, adding Shift shrinks. Every step is 0.5%."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)

            Text(model.text(de: "Position", en: "Position"))
                .font(.caption.bold())
            HStack(spacing: 8) {
                redactionControlButton(
                    label: model.text(de: "Nach links", en: "Move left"),
                    systemImage: "arrow.left",
                    action: { applyEditorAdjustment(.moveLeft, at: index) }
                )
                redactionControlButton(
                    label: model.text(de: "Nach oben", en: "Move up"),
                    systemImage: "arrow.up",
                    action: { applyEditorAdjustment(.moveUp, at: index) }
                )
                redactionControlButton(
                    label: model.text(de: "Nach unten", en: "Move down"),
                    systemImage: "arrow.down",
                    action: { applyEditorAdjustment(.moveDown, at: index) }
                )
                redactionControlButton(
                    label: model.text(de: "Nach rechts", en: "Move right"),
                    systemImage: "arrow.right",
                    action: { applyEditorAdjustment(.moveRight, at: index) }
                )
            }

            Text(model.text(de: "Größe", en: "Size"))
                .font(.caption.bold())
            HStack(spacing: 8) {
                redactionControlButton(
                    label: model.text(de: "Schmaler", en: "Narrower"),
                    systemImage: "minus",
                    action: { applyEditorAdjustment(.rightEdgeLeft, at: index) }
                )
                redactionControlButton(
                    label: model.text(de: "Breiter", en: "Wider"),
                    systemImage: "arrow.left.and.right",
                    action: { applyEditorAdjustment(.rightEdgeRight, at: index) }
                )
                redactionControlButton(
                    label: model.text(de: "Niedriger", en: "Shorter"),
                    systemImage: "minus",
                    action: { applyEditorAdjustment(.bottomEdgeUp, at: index) }
                )
                redactionControlButton(
                    label: model.text(de: "Höher", en: "Taller"),
                    systemImage: "arrow.up.and.down",
                    action: { applyEditorAdjustment(.bottomEdgeDown, at: index) }
                )
                Spacer(minLength: 0)
                Button(role: .destructive) { removeRedaction(at: index) } label: {
                    Image(systemName: "trash")
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.bordered)
                .accessibilityLabel(model.text(de: "Ausgewählten Bereich löschen", en: "Delete selected area"))
            }

            Text("x \(formattedCoordinate(redaction.x)) · y \(formattedCoordinate(redaction.y)) · \(formattedCoordinate(redaction.width)) × \(formattedCoordinate(redaction.height))")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .background(.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 10))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pdf-redaction-selection-controls")
    }

    private func redactionControlButton(
        label: String,
        systemImage: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(.bordered)
        .accessibilityLabel(label)
    }

    private func applyEditorAdjustment(_ adjustment: PDFRedactionEditorAdjustment, at index: Int) {
        guard redactions.indices.contains(index) else { return }
        let current = redactions[index]
        let changed = pdfRedactionAdjusted(current, adjustment: adjustment)
        if let changed { updateRedaction(at: index, to: changed) }
    }

    private func redact() {
        guard let selectedURL, !redactions.isEmpty else { return }
        cancelProcessing()
        cancelPreview()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let options = NativePDFRedactionOptions(redactions: redactions)
        processingTask = Task { @MainActor in
            var pending: NativePDFRedactionResult?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativePDFRedactionService.removeOutput(containing: pending.artifact.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativePDFRedactionService.redact(selectedURL, options: options)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = errorText(error) }
            }
        }
    }

    private func errorText(_ error: Error) -> String {
        guard let error = error as? NativePDFRedactionError else { return model.errorText(for: error) }
        return switch error {
        case .unreadableInput:
            model.text(de: "Wähle eine lesbare PDF-Datei.", en: "Choose a readable PDF file.")
        case let .inputTooLarge(maximumBytes):
            model.text(de: "Die PDF ist größer als das lokale Limit von \(maximumBytes / 1_048_576) MB.", en: "The PDF exceeds the local \(maximumBytes / 1_048_576) MB limit.")
        case .encryptedPDF:
            model.text(de: "Passwortgeschützte oder gesperrte PDFs werden nicht unterstützt.", en: "Password-protected or locked PDFs are not supported.")
        case .emptyPDF:
            model.text(de: "Die PDF enthält keine Seiten.", en: "The PDF contains no pages.")
        case let .pageLimitExceeded(maximum):
            model.text(de: "Die PDF überschreitet das lokale Limit von \(maximum) Seiten.", en: "The PDF exceeds the local \(maximum)-page limit.")
        case .noRedactions:
            model.text(de: "Füge mindestens einen schwarzen Bereich hinzu.", en: "Add at least one black area.")
        case let .redactionLimitExceeded(maximum):
            model.text(de: "Die Anfrage überschreitet das lokale Limit von \(maximum) Bereichen.", en: "The request exceeds the local limit of \(maximum) areas.")
        case .invalidRedaction, .pageOutOfBounds:
            model.text(de: "Ein Bereich ist ungültig oder liegt nicht auf einer vorhandenen Seite.", en: "An area is invalid or is not on an existing page.")
        case .previewPageOutOfBounds:
            model.text(de: "Wähle eine vorhandene Seite für die Vorschau.", en: "Choose an existing page for the preview.")
        case .invalidPageDimensions, .pagePixelLimitExceeded, .totalPixelLimitExceeded:
            model.text(de: "Die PDF überschreitet die lokalen Seiten-, Pixel- oder Speichergrenzen.", en: "The PDF exceeds the local page, pixel, or memory limits.")
        case let .outputTooLarge(maximumBytes):
            model.text(de: "Die redigierte PDF überschreitet das lokale Ausgabelimit von \(maximumBytes / 1_048_576) MB.", en: "The redacted PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit.")
        case .processingFailed:
            model.text(de: "Die lokale redigierte PDF konnte nicht erstellt werden.", en: "The local redacted PDF could not be created.")
        }
    }

    private func strictInteger(_ value: String) -> Int? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
        return Int(trimmed)
    }

    private func strictDecimal(_ value: String) -> Double? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              trimmed.utf8.allSatisfy({ (48...57).contains($0) || $0 == 46 || $0 == 44 }),
              trimmed.filter({ $0 == "." }).count <= 1,
              trimmed.filter({ $0 == "," }).count <= 1,
              !trimmed.contains(".") || !trimmed.contains(","),
              let parsed = Double(trimmed.replacing(",", with: ".")), parsed.isFinite else { return nil }
        return parsed
    }

    private func formattedCoordinate(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(4)))
    }

    private func cancelPreview() {
        activePreviewRequestID = nil
        previewTask?.cancel()
        previewTask = nil
        isLoadingPreview = false
    }

    private func cancelProcessing() {
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativePDFRedactionService.removeOutput(containing: result.artifact.url) }
        result = nil
    }
}

private enum PDFRedactionEditorAdjustment {
    case moveLeft
    case moveRight
    case moveUp
    case moveDown
    case leftEdgeLeft
    case leftEdgeRight
    case rightEdgeLeft
    case rightEdgeRight
    case topEdgeUp
    case topEdgeDown
    case bottomEdgeUp
    case bottomEdgeDown
}

private func pdfRedactionAdjusted(
    _ current: NativePDFRedaction,
    adjustment: PDFRedactionEditorAdjustment,
    step: Double = 0.005
) -> NativePDFRedaction? {
    switch adjustment {
    case .moveLeft:
        NativePDFRedactionEditorGeometry.moved(current, normalizedDX: -step, normalizedDY: 0)
    case .moveRight:
        NativePDFRedactionEditorGeometry.moved(current, normalizedDX: step, normalizedDY: 0)
    case .moveUp:
        NativePDFRedactionEditorGeometry.moved(current, normalizedDX: 0, normalizedDY: -step)
    case .moveDown:
        NativePDFRedactionEditorGeometry.moved(current, normalizedDX: 0, normalizedDY: step)
    case .leftEdgeLeft:
        NativePDFRedactionEditorGeometry.resized(current, handle: .left, normalizedDX: -step, normalizedDY: 0)
    case .leftEdgeRight:
        NativePDFRedactionEditorGeometry.resized(current, handle: .left, normalizedDX: step, normalizedDY: 0)
    case .rightEdgeLeft:
        NativePDFRedactionEditorGeometry.resized(current, handle: .right, normalizedDX: -step, normalizedDY: 0)
    case .rightEdgeRight:
        NativePDFRedactionEditorGeometry.resized(current, handle: .right, normalizedDX: step, normalizedDY: 0)
    case .topEdgeUp:
        NativePDFRedactionEditorGeometry.resized(current, handle: .top, normalizedDX: 0, normalizedDY: -step)
    case .topEdgeDown:
        NativePDFRedactionEditorGeometry.resized(current, handle: .top, normalizedDX: 0, normalizedDY: step)
    case .bottomEdgeUp:
        NativePDFRedactionEditorGeometry.resized(current, handle: .bottom, normalizedDX: 0, normalizedDY: -step)
    case .bottomEdgeDown:
        NativePDFRedactionEditorGeometry.resized(current, handle: .bottom, normalizedDX: 0, normalizedDY: step)
    }
}

private struct PDFRedactionCanvasItem: Identifiable {
    let id: Int
    let redaction: NativePDFRedaction
}

private struct PDFRedactionCanvasInteraction {
    enum Mode {
        case idle
        case create
        case move(index: Int, initial: NativePDFRedaction)
        case resize(index: Int, handle: NativePDFRedactionResizeHandle, initial: NativePDFRedaction)
    }

    let mode: Mode
    let anchor: CGPoint
}

private struct PDFRedactionPreviewCanvas: View {
    @Environment(AppModel.self) private var model

    let image: CGImage
    let uprightPageAspectRatio: Double
    let pageNumber: Int
    let redactions: [PDFRedactionCanvasItem]
    let selectedIndex: Int?
    let hasAnySavedRedactions: Bool
    let forceNewSelection: Bool
    let accessibilityLabel: String
    let accessibilityHint: String
    let onSelection: (NativePDFRedaction) -> Void
    let onSelect: (Int) -> Void
    let onDeselect: () -> Void
    let onChange: (Int, NativePDFRedaction) -> Void
    let onDelete: (Int) -> Void

    @State private var interaction: PDFRedactionCanvasInteraction?
    @State private var draftSelection: NativePDFRedaction?

    var body: some View {
        canvas
            .focusable(selectedItem != nil)
            .onKeyPress(
                keys: [.leftArrow, .rightArrow, .upArrow, .downArrow],
                phases: .down,
                action: handleKeyPress
            )
            .modifier(PDFRedactionAccessibilityActions(
                model: model,
                label: accessibilityLabel,
                value: accessibilityValue,
                hint: accessibilityHint,
                adjust: adjustSelected,
                delete: {
                    if let selectedIndex { onDelete(selectedIndex) }
                }
            ))
    }

    private var canvas: some View {
        GeometryReader { geometry in
            let size = fittedSize(in: geometry.size)
            let origin = CGPoint(
                x: (geometry.size.width - size.width) / 2,
                y: (geometry.size.height - size.height) / 2
            )
            let interactionSize = CGSize(
                width: min(geometry.size.width, max(size.width, NativePDFRedactionEditorGeometry.handleTouchDiameter)),
                height: min(geometry.size.height, max(size.height, NativePDFRedactionEditorGeometry.handleTouchDiameter))
            )
            let canvasOriginInInteraction = CGPoint(
                x: (interactionSize.width - size.width) / 2,
                y: (interactionSize.height - size.height) / 2
            )
            let interactionBounds = CGRect(
                x: -canvasOriginInInteraction.x,
                y: -canvasOriginInInteraction.y,
                width: interactionSize.width,
                height: interactionSize.height
            )
            let selected = selectedItem
            ZStack(alignment: .topLeading) {
                ZStack(alignment: .topLeading) {
                    Image(decorative: image, scale: 1)
                        .resizable()
                        .interpolation(.high)
                        .frame(width: size.width, height: size.height)

                    ForEach(redactions.filter { $0.id != selectedIndex }) { item in
                        if let rect = NativePDFRedactionEditorGeometry.displayRect(
                            for: item.redaction,
                            canvasSize: size
                        ) {
                            inactiveOverlay(rect: rect)
                        }
                    }

                    if let selected,
                       let rect = NativePDFRedactionEditorGeometry.displayRect(
                           for: selected.redaction,
                           canvasSize: size
                       ) {
                        selectedOverlay(rect: rect, redaction: selected.redaction, canvasSize: size)
                    }

                    if let draftSelection,
                       let rect = NativePDFRedactionEditorGeometry.displayRect(
                           for: draftSelection,
                           canvasSize: size
                       ) {
                        Rectangle()
                            .fill(.black.opacity(0.45))
                            .overlay(
                                Rectangle().stroke(
                                    .white,
                                    style: StrokeStyle(lineWidth: 2, dash: [7, 5])
                                )
                            )
                            .frame(width: rect.width, height: rect.height)
                            .position(x: rect.midX, y: rect.midY)
                            .accessibilityHidden(true)
                    }
                }
                .frame(width: size.width, height: size.height)
                .position(x: origin.x + size.width / 2, y: origin.y + size.height / 2)

                Color.clear
                    .frame(width: interactionSize.width, height: interactionSize.height)
                    .contentShape(Rectangle())
                    .gesture(editorGesture(
                        canvasSize: size,
                        canvasOrigin: canvasOriginInInteraction,
                        interactionBounds: interactionBounds
                    ))
                    .position(x: geometry.size.width / 2, y: geometry.size.height / 2)
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
        }
    }

    private func inactiveOverlay(rect: CGRect) -> some View {
        Rectangle()
            .fill(Color.black.opacity(0.82))
            .overlay(Rectangle().stroke(Color.white.opacity(0.75), lineWidth: 1))
            .frame(width: rect.width, height: rect.height)
            .position(x: rect.midX, y: rect.midY)
            .accessibilityHidden(true)
    }

    private var selectedItem: PDFRedactionCanvasItem? {
        guard let selectedIndex else { return nil }
        return redactions.first { $0.id == selectedIndex }
    }

    private var accessibilityValue: String {
        guard let selected = selectedItem else {
            return model.text(de: "Kein Bereich ausgewählt", en: "No area selected")
        }
        let redaction = selected.redaction
        return model.text(
            de: "Bereich \(selected.id + 1), X \(percent(redaction.x)), Y \(percent(redaction.y)), Breite \(percent(redaction.width)), Höhe \(percent(redaction.height))",
            en: "Area \(selected.id + 1), X \(percent(redaction.x)), Y \(percent(redaction.y)), width \(percent(redaction.width)), height \(percent(redaction.height))"
        )
    }

    @ViewBuilder
    private func selectedOverlay(
        rect: CGRect,
        redaction: NativePDFRedaction,
        canvasSize: CGSize
    ) -> some View {
        Rectangle()
            .fill(.black.opacity(0.72))
            .overlay(Rectangle().stroke(.white, lineWidth: 3))
            .overlay(Rectangle().stroke(.black, lineWidth: 1))
            .overlay(cropGuides)
            .frame(width: rect.width, height: rect.height)
            .position(x: rect.midX, y: rect.midY)
            .accessibilityHidden(true)

        ForEach(NativePDFRedactionResizeHandle.allCases, id: \.self) { handle in
            if let centre = NativePDFRedactionEditorGeometry.handleCenter(
                handle,
                redaction: redaction,
                canvasSize: canvasSize
            ) {
                ZStack {
                    Circle().fill(.white)
                    Circle().stroke(.black, lineWidth: 1.5)
                }
                .frame(width: 14, height: 14)
                .frame(
                    width: NativePDFRedactionEditorGeometry.handleTouchDiameter,
                    height: NativePDFRedactionEditorGeometry.handleTouchDiameter
                )
                .contentShape(Rectangle())
                .position(centre)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
        }
    }

    private var cropGuides: some View {
        GeometryReader { geometry in
            Path { path in
                let width = geometry.size.width
                let height = geometry.size.height
                for fraction in [CGFloat(1) / 3, CGFloat(2) / 3] {
                    path.move(to: CGPoint(x: width * fraction, y: 0))
                    path.addLine(to: CGPoint(x: width * fraction, y: height))
                    path.move(to: CGPoint(x: 0, y: height * fraction))
                    path.addLine(to: CGPoint(x: width, y: height * fraction))
                }
            }
            .stroke(.white.opacity(0.7), lineWidth: 0.75)
        }
    }

    private func editorGesture(
        canvasSize: CGSize,
        canvasOrigin: CGPoint,
        interactionBounds: CGRect
    ) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { value in
                let start = pagePoint(value.startLocation, canvasOrigin: canvasOrigin)
                let location = pagePoint(value.location, canvasOrigin: canvasOrigin)
                let active = interaction ?? beginInteraction(
                    at: start,
                    canvasSize: canvasSize,
                    interactionBounds: interactionBounds
                )
                if interaction == nil { interaction = active }
                apply(active, location: location, translation: value.translation, canvasSize: canvasSize)
            }
            .onEnded { value in
                let start = pagePoint(value.startLocation, canvasOrigin: canvasOrigin)
                let location = pagePoint(value.location, canvasOrigin: canvasOrigin)
                let active = interaction ?? beginInteraction(
                    at: start,
                    canvasSize: canvasSize,
                    interactionBounds: interactionBounds
                )
                apply(active, location: location, translation: value.translation, canvasSize: canvasSize)
                if case .create = active.mode,
                   let selection = NativePDFRedactionEditorGeometry.selection(
                       pageNumber: pageNumber,
                       start: active.anchor,
                       end: location,
                       canvasSize: canvasSize
                   ) {
                    onSelection(selection)
                }
                interaction = nil
                draftSelection = nil
            }
    }

    private func beginInteraction(
        at point: CGPoint,
        canvasSize: CGSize,
        interactionBounds: CGRect
    ) -> PDFRedactionCanvasInteraction {
        if !forceNewSelection, let selected = selectedItem {
            if NativePDFRedactionEditorGeometry.isInInteriorMoveZone(
                point,
                redaction: selected.redaction,
                canvasSize: canvasSize
            ) {
                return PDFRedactionCanvasInteraction(
                    mode: .move(index: selected.id, initial: selected.redaction),
                    anchor: point
                )
            }
            if let handle = NativePDFRedactionEditorGeometry.hitTestHandle(
                at: point,
                redaction: selected.redaction,
                canvasSize: canvasSize,
                interactionBounds: interactionBounds
            ) {
                return PDFRedactionCanvasInteraction(
                    mode: .resize(index: selected.id, handle: handle, initial: selected.redaction),
                    anchor: point
                )
            }
        }

        if !forceNewSelection,
           let item = redactions.reversed().first(where: {
               NativePDFRedactionEditorGeometry.contains(point, in: $0.redaction, canvasSize: canvasSize)
           }) {
            onSelect(item.id)
            return PDFRedactionCanvasInteraction(
                mode: .move(index: item.id, initial: item.redaction),
                anchor: point
            )
        }

        guard CGRect(origin: .zero, size: canvasSize).contains(point) else {
            if !forceNewSelection { onDeselect() }
            return PDFRedactionCanvasInteraction(mode: .idle, anchor: point)
        }

        if !NativePDFRedactionEditorGeometry.allowsDirectSelectionCreation(
            hasAnySavedRedactions: hasAnySavedRedactions,
            forceNewSelection: forceNewSelection
        ) {
            onDeselect()
            return PDFRedactionCanvasInteraction(mode: .idle, anchor: point)
        }

        return PDFRedactionCanvasInteraction(mode: .create, anchor: point)
    }

    private func apply(
        _ interaction: PDFRedactionCanvasInteraction,
        location: CGPoint,
        translation: CGSize,
        canvasSize: CGSize
    ) {
        switch interaction.mode {
        case .idle:
            break
        case .create:
            draftSelection = NativePDFRedactionEditorGeometry.selection(
                pageNumber: pageNumber,
                start: interaction.anchor,
                end: location,
                canvasSize: canvasSize
            )
        case let .move(index, initial):
            if let moved = NativePDFRedactionEditorGeometry.moved(
                initial,
                translation: translation,
                canvasSize: canvasSize
            ), moved != initial {
                onChange(index, moved)
            }
        case let .resize(index, handle, initial):
            if let resized = NativePDFRedactionEditorGeometry.resized(
                initial,
                handle: handle,
                translation: translation,
                canvasSize: canvasSize
            ), resized != initial {
                onChange(index, resized)
            }
        }
    }

    private func adjustSelected(_ adjustment: PDFRedactionEditorAdjustment) -> KeyPress.Result {
        guard let selected = selectedItem else { return .ignored }
        let current = selected.redaction
        let changed = pdfRedactionAdjusted(current, adjustment: adjustment)
        guard let changed, changed != current else { return .ignored }
        onChange(selected.id, changed)
        return .handled
    }

    private func handleKeyPress(_ press: KeyPress) -> KeyPress.Result {
        let resize = press.modifiers.contains(.option)
        let shrink = resize && press.modifiers.contains(.shift)
        return switch press.key {
        case .leftArrow:
            adjustSelected(shrink ? .rightEdgeLeft : resize ? .leftEdgeLeft : .moveLeft)
        case .rightArrow:
            adjustSelected(shrink ? .leftEdgeRight : resize ? .rightEdgeRight : .moveRight)
        case .upArrow:
            adjustSelected(shrink ? .bottomEdgeUp : resize ? .topEdgeUp : .moveUp)
        case .downArrow:
            adjustSelected(shrink ? .topEdgeDown : resize ? .bottomEdgeDown : .moveDown)
        default: .ignored
        }
    }

    private func fittedSize(in available: CGSize) -> CGSize {
        NativePDFRedactionEditorGeometry.fittedCanvasSize(
            uprightPageAspectRatio: uprightPageAspectRatio,
            availableSize: available
        ) ?? .zero
    }

    private func pagePoint(_ point: CGPoint, canvasOrigin: CGPoint) -> CGPoint {
        CGPoint(x: point.x - canvasOrigin.x, y: point.y - canvasOrigin.y)
    }

    private func percent(_ value: Double) -> String {
        value.formatted(.percent.precision(.fractionLength(1)))
    }
}

private func redactionBytes(_ count: UInt64) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(clamping: count), countStyle: .file)
}

private struct PDFRedactionKeyboardModifier: ViewModifier {
    let integerOnly: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        #if canImport(UIKit)
        content.keyboardType(integerOnly ? .numberPad : .decimalPad)
        #else
        content
        #endif
    }
}

private struct PDFRedactionAccessibilityActions: ViewModifier {
    let model: AppModel
    let label: String
    let value: String
    let hint: String
    let adjust: (PDFRedactionEditorAdjustment) -> KeyPress.Result
    let delete: () -> Void

    func body(content: Content) -> some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityValue(value)
            .accessibilityHint(hint)
            .accessibilityAction(named: Text(model.text(de: "Nach links bewegen", en: "Move left"))) { _ = adjust(.moveLeft) }
            .accessibilityAction(named: Text(model.text(de: "Nach rechts bewegen", en: "Move right"))) { _ = adjust(.moveRight) }
            .accessibilityAction(named: Text(model.text(de: "Nach oben bewegen", en: "Move up"))) { _ = adjust(.moveUp) }
            .accessibilityAction(named: Text(model.text(de: "Nach unten bewegen", en: "Move down"))) { _ = adjust(.moveDown) }
            .accessibilityAction(named: Text(model.text(de: "Linke Kante nach links", en: "Move left edge left"))) { _ = adjust(.leftEdgeLeft) }
            .accessibilityAction(named: Text(model.text(de: "Linke Kante nach rechts", en: "Move left edge right"))) { _ = adjust(.leftEdgeRight) }
            .accessibilityAction(named: Text(model.text(de: "Rechte Kante nach links", en: "Move right edge left"))) { _ = adjust(.rightEdgeLeft) }
            .accessibilityAction(named: Text(model.text(de: "Rechte Kante nach rechts", en: "Move right edge right"))) { _ = adjust(.rightEdgeRight) }
            .accessibilityAction(named: Text(model.text(de: "Obere Kante nach oben", en: "Move top edge up"))) { _ = adjust(.topEdgeUp) }
            .accessibilityAction(named: Text(model.text(de: "Obere Kante nach unten", en: "Move top edge down"))) { _ = adjust(.topEdgeDown) }
            .accessibilityAction(named: Text(model.text(de: "Untere Kante nach oben", en: "Move bottom edge up"))) { _ = adjust(.bottomEdgeUp) }
            .accessibilityAction(named: Text(model.text(de: "Untere Kante nach unten", en: "Move bottom edge down"))) { _ = adjust(.bottomEdgeDown) }
            .accessibilityAction(named: Text(model.text(de: "Ausgewählten Bereich löschen", en: "Delete selected area"))) { delete() }
    }
}

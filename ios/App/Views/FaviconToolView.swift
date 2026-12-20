import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

struct FaviconToolView: View {
    private struct Output: Identifiable {
        var id: Int { size }
        let size: Int
        let filename: String
        let byteCount: Int
        let pngData: Data
        let url: URL
    }

    private struct ArchiveOutput {
        let filename: String
        let byteCount: Int
        let url: URL
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var preview: FaviconPreview?
    @State private var cropPercent = 100.0
    @State private var horizontalPercent = 50.0
    @State private var verticalPercent = 50.0
    @State private var outputs: [Output] = []
    @State private var archiveOutput: ArchiveOutput?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isLoadingPreview = false
    @State private var isProcessing = false
    @State private var previewTask: Task<Void, Never>?
    @State private var processingTask: Task<Void, Never>?
    @State private var activePreviewID: UUID?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Bild", en: "1. Image")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent
                                ?? model.text(de: "Bild auswählen", en: "Choose an image"),
                            systemImage: "photo"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .lineLimit(2)
                    }
                    .buttonStyle(.bordered)
                    .disabled(isProcessing)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Favicons werden erst über die Schaltfläche erstellt.",
                        en: "Opens the file picker. Favicons are only created with the action button."
                    ))

                    if isLoadingPreview {
                        HStack {
                            ProgressView()
                            Text(model.text(de: "Bild wird lokal geprüft …", en: "Checking image locally …"))
                        }
                        .font(.subheadline)
                    }
                    Text(model.text(
                        de: "Ein Bild bis 50 MB. JPG, PNG, WebP, AVIF, GIF, BMP, HEIC oder HEIF, soweit das Gerät den Codec unterstützt.",
                        en: "One image up to 50 MB. JPG, PNG, WebP, AVIF, GIF, BMP, HEIC or HEIF where the device supports the codec."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }

                if let preview {
                    ToolFormSection(title: model.text(de: "2. Quadratischer Ausschnitt", en: "2. Square crop")) {
                        FaviconCropPreview(
                            preview: preview,
                            cropScale: cropPercent / 100,
                            horizontalPosition: horizontalPercent / 100,
                            verticalPosition: verticalPercent / 100,
                            accessibilityLabel: model.text(
                                de: "Bildvorschau mit quadratischem Favicon-Ausschnitt",
                                en: "Image preview with square favicon crop"
                            )
                        )

                        Slider(value: $cropPercent, in: 10...100, step: 1) {
                            Text(model.text(de: "Ausschnittgröße", en: "Crop size"))
                        }
                        .accessibilityValue("\(Int(cropPercent)) %")
                        Text(model.text(
                            de: "Ausschnittgröße: \(Int(cropPercent)) %",
                            en: "Crop size: \(Int(cropPercent))%"
                        ))
                        .font(.caption.monospacedDigit())

                        Slider(value: $horizontalPercent, in: 0...100, step: 1) {
                            Text(model.text(de: "Waagerechte Position", en: "Horizontal position"))
                        }
                        .accessibilityValue("\(Int(horizontalPercent)) %")
                        Text(model.text(
                            de: "Waagerechte Position: \(Int(horizontalPercent)) %",
                            en: "Horizontal position: \(Int(horizontalPercent))%"
                        ))
                        .font(.caption.monospacedDigit())

                        Slider(value: $verticalPercent, in: 0...100, step: 1) {
                            Text(model.text(de: "Senkrechte Position", en: "Vertical position"))
                        }
                        .accessibilityValue("\(Int(verticalPercent)) %")
                        Text(model.text(
                            de: "Senkrechte Position: \(Int(verticalPercent)) %",
                            en: "Vertical position: \(Int(verticalPercent))%"
                        ))
                        .font(.caption.monospacedDigit())

                        Button {
                            cropPercent = 100
                            horizontalPercent = 50
                            verticalPercent = 50
                        } label: {
                            Label(
                                model.text(de: "Mittigen Standard wiederherstellen", en: "Restore centred default"),
                                systemImage: "scope"
                            )
                        }
                        .buttonStyle(.bordered)

                        Text(model.text(
                            de: "Transparente Bereiche bleiben transparent. Metadaten werden nicht übernommen; bei animierten Bildern wird das erste Einzelbild verwendet.",
                            en: "Transparent areas stay transparent. Metadata is not copied; animated images use their first frame."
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

                Button { createFavicons() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "PNG-Favicons werden erstellt …", en: "Creating PNG favicons …"))
                        }
                    } else {
                        Label(
                            model.text(de: "ZIP und fünf PNG-Favicons lokal erstellen", en: "Create ZIP and five PNG favicons locally"),
                            systemImage: "square.grid.2x2"
                        )
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || preview == nil || isLoadingPreview || isProcessing)

                if !outputs.isEmpty,
                   let archiveOutput,
                   outputs.count == FaviconService.sizes.count {
                    ResultCard {
                        Text(model.text(de: "ZIP und fünf PNG-Dateien bereit", en: "ZIP and five PNG files ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)

                        Text(model.text(
                            de: "Das ZIP enthält genau dieselben fünf PNG-Dateien in der unten gezeigten Reihenfolge.",
                            en: "The ZIP contains exactly the same five PNG files in the order shown below."
                        ))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)

                        HStack(spacing: 12) {
                            Image(systemName: "archivebox")
                                .font(.title2)
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(archiveOutput.filename).font(.headline)
                                Text(formattedBytes(archiveOutput.byteCount))
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                        ShareLink(
                            item: FaviconZIPResultArtifact(url: archiveOutput.url),
                            preview: SharePreview(Text(archiveOutput.filename))
                        ) {
                            Label(
                                model.text(de: "Vollständiges ZIP teilen oder sichern", en: "Share or save complete ZIP"),
                                systemImage: "square.and.arrow.up"
                            )
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)

                        Divider()

                        ForEach(outputs) { output in
                            VStack(alignment: .leading, spacing: 9) {
                                HStack(alignment: .center, spacing: 14) {
                                    if let image = PlatformSupport.image(data: output.pngData) {
                                        image
                                            .resizable()
                                            .interpolation(.none)
                                            .scaledToFit()
                                            .frame(width: 72, height: 72)
                                            .background(Color.primary.opacity(0.06))
                                            .overlay(Rectangle().stroke(Color.primary.opacity(0.18)))
                                            .accessibilityLabel(model.text(
                                                de: "Vorschau des \(output.size) mal \(output.size) Pixel Favicons",
                                                en: "Preview of the \(output.size) by \(output.size) pixel favicon"
                                            ))
                                    }
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text("\(output.size) × \(output.size) px")
                                            .font(.headline.monospacedDigit())
                                        Text(formattedBytes(output.byteCount))
                                            .font(.caption.monospacedDigit())
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                ShareLink(
                                    item: PNGResultArtifact(url: output.url),
                                    preview: SharePreview(Text(output.filename))
                                ) {
                                    Label(
                                        model.text(de: "PNG teilen oder sichern", en: "Share or save PNG"),
                                        systemImage: "square.and.arrow.up"
                                    )
                                    .frame(maxWidth: .infinity)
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image]) { selection in
            switch selection {
            case let .success(url):
                select(url)
            case let .failure(error):
                errorMessage = error.localizedDescription
            }
        }
        .onChange(of: cropPercent) { _, _ in clearOutputs() }
        .onChange(of: horizontalPercent) { _, _ in clearOutputs() }
        .onChange(of: verticalPercent) { _, _ in clearOutputs() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: outputs.isEmpty) { _, value in resultIsFocused = !value }
        .onDisappear {
            cancelPreview()
            cancelProcessing()
            clearOutputs()
        }
    }

    private func select(_ url: URL) {
        cancelPreview()
        cancelProcessing()
        clearOutputs()
        selectedURL = url
        preview = nil
        errorMessage = nil
        cropPercent = 100
        horizontalPercent = 50
        verticalPercent = 50
        isLoadingPreview = true
        let previewID = UUID()
        activePreviewID = previewID
        previewTask = Task { @MainActor in
            defer {
                if activePreviewID == previewID {
                    activePreviewID = nil
                    isLoadingPreview = false
                }
            }
            do {
                let value = try await FaviconService.previewFile(at: url)
                try Task.checkCancellation()
                guard activePreviewID == previewID, selectedURL == url else { return }
                preview = value
            } catch is CancellationError {
                return
            } catch {
                if activePreviewID == previewID { errorMessage = faviconErrorText(error) }
            }
        }
    }

    private func createFavicons() {
        guard let selectedURL, preview != nil else { return }
        cancelProcessing()
        clearOutputs()
        errorMessage = nil
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let crop = FaviconCropSelection(
            scale: cropPercent / 100,
            horizontalPosition: horizontalPercent / 100,
            verticalPosition: verticalPercent / 100
        )
        processingTask = Task { @MainActor in
            var staged: [FaviconTemporaryArtifact] = []
            var handedOff = false
            defer {
                if !handedOff { FaviconService.removeTemporaryOutputs(staged) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                let result = try await FaviconService.createFile(at: selectedURL, crop: crop)
                try Task.checkCancellation()
                staged = try FaviconService.stageTemporaryResult(result)
                try Task.checkCancellation()
                guard activeRequestID == requestID else { return }
                guard staged.count == result.outputs.count + 1,
                      staged.first?.kind == .archive else {
                    throw FaviconProcessingError.invalidOutputSet
                }
                var preparedOutputs: [Output] = []
                for (value, artifact) in zip(result.outputs, staged.dropFirst()) {
                    guard artifact.kind == .png(size: value.size) else {
                        throw FaviconProcessingError.invalidOutputSet
                    }
                    preparedOutputs.append(Output(
                        size: value.size,
                        filename: value.filename,
                        byteCount: value.pngData.count,
                        pngData: value.pngData,
                        url: artifact.url
                    ))
                }
                let archiveArtifact = staged[0]
                archiveOutput = ArchiveOutput(
                    filename: archiveArtifact.filename,
                    byteCount: archiveArtifact.byteCount,
                    url: archiveArtifact.url
                )
                outputs = preparedOutputs
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = faviconErrorText(error) }
            }
        }
    }

    private func cancelPreview() {
        activePreviewID = nil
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

    private func clearOutputs() {
        if let archiveOutput { TemporaryFiles.remove(archiveOutput.url) }
        archiveOutput = nil
        outputs.forEach { TemporaryFiles.remove($0.url) }
        outputs = []
    }

    private func faviconErrorText(_ error: Error) -> String {
        guard let error = error as? FaviconProcessingError else {
            return model.errorText(for: error)
        }
        switch error {
        case .invalidLimits:
            return model.text(de: "Die lokalen Favicon-Sicherheitsgrenzen sind ungültig.", en: "The local favicon safety limits are invalid.")
        case .emptyInput:
            return model.text(de: "Das gewählte Bild ist leer.", en: "The selected image is empty.")
        case let .inputTooLarge(maximumBytes):
            return model.text(
                de: "Das Bild überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
                en: "The image exceeds the local \(maximumBytes / 1_048_576) MB limit."
            )
        case .unreadableInput:
            return model.text(de: "Das gewählte Bild konnte nicht gelesen werden.", en: "The selected image could not be read.")
        case .unsupportedImage, .signatureMismatch:
            return model.text(
                de: "Die Datei ist auf diesem Gerät kein unterstütztes Bild.",
                en: "The file is not a supported image on this device."
            )
        case let .sourcePixelLimitExceeded(maximumPixels, maximumEdge):
            return model.text(
                de: "Das Quellbild darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) px pro Kante haben.",
                en: "The source image must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
            )
        case .invalidCrop:
            return model.text(de: "Prüfe Größe und Position des Ausschnitts.", en: "Check the crop size and position.")
        case let .decodeLimitExceeded(maximumPixels, maximumEdge):
            return model.text(
                de: "Das Bild kann nicht innerhalb von \(maximumPixels / 1_000_000) Megapixeln und \(maximumEdge) px pro Kante verarbeitet werden.",
                en: "The image cannot be processed within \(maximumPixels / 1_000_000) megapixels and \(maximumEdge) px per edge."
            )
        case .encodingFailed, .invalidOutputSet:
            return model.text(de: "Das vollständige PNG-Set konnte nicht erstellt werden.", en: "The complete PNG set could not be created.")
        case let .outputTooLarge(maximumBytes):
            return model.text(
                de: "Der Favicon-Export überschreitet das lokale Limit von \(maximumBytes / 1_048_576) MB.",
                en: "The favicon export exceeds the local \(maximumBytes / 1_048_576) MB limit."
            )
        }
    }

    private func formattedBytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }
}

private struct FaviconZIPResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .zip) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private struct FaviconCropPreview: View {
    let preview: FaviconPreview
    let cropScale: Double
    let horizontalPosition: Double
    let verticalPosition: Double
    let accessibilityLabel: String

    var body: some View {
        GeometryReader { geometry in
            let imageSize = aspectFitSize(in: geometry.size)
            let imageOrigin = CGPoint(
                x: (geometry.size.width - imageSize.width) / 2,
                y: (geometry.size.height - imageSize.height) / 2
            )
            let logicalSide = Double(min(preview.width, preview.height)) * cropScale
            let logicalX = Double(preview.width - Int(logicalSide.rounded())) * horizontalPosition
            let logicalY = Double(preview.height - Int(logicalSide.rounded())) * verticalPosition
            let scale = imageSize.width / CGFloat(preview.width)
            let cropRect = CGRect(
                x: imageOrigin.x + CGFloat(logicalX) * scale,
                y: imageOrigin.y + CGFloat(logicalY) * scale,
                width: CGFloat(logicalSide) * scale,
                height: CGFloat(logicalSide) * scale
            )

            ZStack(alignment: .topLeading) {
                Color.primary.opacity(0.04)
                if let image = PlatformSupport.image(data: preview.pngData) {
                    image
                        .resizable()
                        .scaledToFit()
                        .frame(width: imageSize.width, height: imageSize.height)
                        .position(
                            x: imageOrigin.x + imageSize.width / 2,
                            y: imageOrigin.y + imageSize.height / 2
                        )
                }
                Rectangle()
                    .stroke(Color.black, lineWidth: 5)
                    .overlay(Rectangle().stroke(Color.white, lineWidth: 2))
                    .frame(width: cropRect.width, height: cropRect.height)
                    .position(x: cropRect.midX, y: cropRect.midY)
                    .accessibilityHidden(true)
            }
        }
        .frame(height: previewHeight)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.primary.opacity(0.16)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
    }

    private var previewHeight: CGFloat {
        let ratio = CGFloat(preview.width) / CGFloat(preview.height)
        return min(360, max(190, 640 / max(0.5, ratio)))
    }

    private func aspectFitSize(in container: CGSize) -> CGSize {
        let ratio = CGFloat(preview.width) / CGFloat(preview.height)
        guard container.width > 0, container.height > 0 else { return .zero }
        if container.width / container.height > ratio {
            return CGSize(width: container.height * ratio, height: container.height)
        }
        return CGSize(width: container.width, height: container.width / ratio)
    }
}

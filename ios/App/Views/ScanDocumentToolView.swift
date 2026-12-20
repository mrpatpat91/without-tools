import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

#if os(iOS) && canImport(VisionKit)
import UIKit
import VisionKit
#endif

private struct ScanPDFArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { SentTransferredFile($0.url) }
    }
}

private struct ScanSelectedPage: Identifiable {
    let id = UUID()
    let url: URL
    let isTemporaryCapture: Bool
}

/// Native Scan UI. The App Intent is intentionally omitted: a credible scan
/// requires an explicit person-initiated camera or Files selection, and App
/// Intents cannot honestly promise that interactive capture contract.
struct ScanDocumentToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var pages: [ScanSelectedPage] = []
    @State private var mode: ScanDocumentMode = .document
    @State private var intensity = 15
    @State private var result: NativePDFArtifact?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isCapturing = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _mode = State(initialValue: ScanDocumentMode(rawValue: launchParameters["mode"] ?? "") ?? .document)
        let requestedIntensity = launchParameters["intensity"].flatMap(Int.init)
        _intensity = State(initialValue: requestedIntensity.flatMap { (1...30).contains($0) ? $0 : nil } ?? 15)
    }

    @ViewBuilder
    var body: some View {
        let screen = scanScreen
            .fileImporter(isPresented: $isImporting, allowedContentTypes: [.image], allowsMultipleSelection: true) {
                handleImport($0)
            }
            .onDisappear { cancelProcessing(); clearResult(); discardTemporaryCaptures() }
            .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
            .onChange(of: result != nil) { _, value in resultIsFocused = value }
            .onChange(of: mode) { _, _ in invalidateResultForChangedOptions() }
            .onChange(of: intensity) { _, _ in invalidateResultForChangedOptions() }
        #if os(iOS) && canImport(VisionKit)
        screen.sheet(isPresented: $isCapturing) {
            ScanDocumentCamera(completion: handleCapture)
        }
        #else
        screen
        #endif
    }

    private var scanScreen: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "1. Seiten", en: "1. Pages")) {
                    #if os(iOS) && canImport(VisionKit)
                    if VNDocumentCameraViewController.isSupported {
                        Button { isCapturing = true } label: {
                            Label(model.text(de: "Dokument mit Kamera erfassen", en: "Capture with document camera"), systemImage: "doc.viewfinder")
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.bordered)
                        .accessibilityHint(model.text(
                            de: "Öffnet die Dokumentkamera. Erfasste Seiten werden erst nach dem Erstellen verarbeitet.",
                            en: "Opens the document camera. Captured pages are not processed until Create is selected."
                        ))
                    }
                    #endif
                    Button { isImporting = true } label: {
                        Label(model.text(de: "Bilder aus Dateien wählen", en: "Choose images from Files"), systemImage: "photo.on.rectangle.angled")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Die gewählte Reihenfolge wird zur PDF-Reihenfolge. Es wird noch nichts verarbeitet.",
                        en: "The selected order becomes the PDF order. Nothing is processed yet."
                    ))
                    if pages.isEmpty {
                        Text(model.text(de: "Noch keine Seiten ausgewählt.", en: "No pages selected yet."))
                            .foregroundStyle(.secondary)
                    } else {
                        Text(model.text(
                            de: "\(pages.count) von höchstens \(ScanDocumentLimits.maximumPageCount) Seiten ausgewählt",
                            en: "\(pages.count) of up to \(ScanDocumentLimits.maximumPageCount) pages selected"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ForEach(pages) { page in
                            Text(page.url.lastPathComponent)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        Button(role: .destructive) { replacePages(with: []) } label: {
                            Label(model.text(de: "Seiten entfernen", en: "Remove pages"), systemImage: "trash")
                        }
                        .buttonStyle(.bordered)
                    }
                    Text(model.text(
                        de: "Die Dokumentkamera kann eine von iOS gelieferte Dokumentbegrenzung übernehmen. Bilder aus Dateien behalten ihre vorhandene Perspektive; diese App verspricht keine eigene Perspektivkorrektur.",
                        en: "The document camera may return an iOS-provided document crop. Files images keep their existing perspective; this app does not claim its own perspective correction."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    Text(model.text(
                        de: "Maximal \(ScanDocumentLimits.maximumPageCount) Seiten, 20 MB je Seite, 120 MB zusammen und 2.500 Pixel pro Kante nach dem lokalen Dekodieren.",
                        en: "Up to \(ScanDocumentLimits.maximumPageCount) pages, 20 MB per page, 120 MB total, and 2,500 pixels per edge after local decoding."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "2. Darstellung", en: "2. Appearance")) {
                    Picker(model.text(de: "Filter", en: "Filter"), selection: $mode) {
                        Text(model.text(de: "Dokument (S/W)", en: "Document (B/W)")).tag(ScanDocumentMode.document)
                        Text(model.text(de: "Graustufen", en: "Greyscale")).tag(ScanDocumentMode.greyscale)
                        Text(model.text(de: "Original", en: "Original")).tag(ScanDocumentMode.original)
                    }
                    .pickerStyle(.segmented)
                    if mode == .document {
                        Stepper(value: $intensity, in: 1...30) {
                            Text(model.text(de: "S/W-Intensität: \(intensity)", en: "B/W intensity: \(intensity)"))
                        }
                        Text(model.text(
                            de: "Die Intensität steuert nur die lokale Schwarzweiß-Schwelle. Höhere Werte machen mehr dunkle Pixel schwarz.",
                            en: "Intensity controls only the local black/white threshold. Higher values turn more dark pixels black."
                        ))
                        .font(.caption).foregroundStyle(.secondary)
                    }
                    Text(model.text(
                        de: "Jede Seite wird lokal neu gerendert und als A4-PDF gespeichert. Es werden keine Seiten hochgeladen und keine Textdaten erkannt.",
                        en: "Each page is re-rendered locally and saved as an A4 PDF. No pages are uploaded and no text is recognized."
                    ))
                    .font(.caption).foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage).accessibilityFocused($errorIsFocused)
                }

                Button { createPDF() } label: {
                    if isProcessing {
                        HStack { ProgressView().tint(PlatformSupport.backgroundColor); Text(model.text(de: "PDF wird erstellt …", en: "Creating PDF …")) }
                    } else {
                        Label(model.text(de: "Scan-PDF lokal erstellen", en: "Create scan PDF locally"), systemImage: "doc.richtext")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(pages.isEmpty || isProcessing)

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark")
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "Scan-PDF bereit", en: "Scan PDF ready"))
                            .font(.title2.bold()).accessibilityAddTraits(.isHeader).accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "\(result.pageCount ?? pages.count) Seite(n) · \(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file))",
                            en: "\(result.pageCount ?? pages.count) page(s) · \(ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file))"
                        ))
                        .font(.subheadline.monospacedDigit())
                        ShareLink(item: ScanPDFArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
                            Label(model.text(de: "PDF teilen oder sichern", en: "Share or save PDF"), systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent).tint(.primary)
                    }
                    ResultAdView()
                }
            }
            .padding(24).frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
    }

    private func handleImport(_ selection: Result<[URL], Error>) {
        switch selection {
        case let .success(urls):
            guard !urls.isEmpty, urls.count <= ScanDocumentLimits.maximumPageCount else {
                errorMessage = model.text(de: "Wähle 1 bis \(ScanDocumentLimits.maximumPageCount) Bilder.", en: "Choose 1 to \(ScanDocumentLimits.maximumPageCount) images.")
                return
            }
            replacePages(with: urls.map { ScanSelectedPage(url: $0, isTemporaryCapture: false) })
        case let .failure(error): errorMessage = error.localizedDescription
        }
    }

    private func appendCapturedPages(_ capturedURLs: [URL]) {
        guard !capturedURLs.isEmpty else { return }
        guard pages.count + capturedURLs.count <= ScanDocumentLimits.maximumPageCount else {
            capturedURLs.forEach { TemporaryFiles.remove($0) }
            errorMessage = model.text(de: "Zusammen sind höchstens \(ScanDocumentLimits.maximumPageCount) Seiten möglich.", en: "At most \(ScanDocumentLimits.maximumPageCount) pages can be collected.")
            return
        }
        cancelProcessing()
        clearResult()
        pages += capturedURLs.map { ScanSelectedPage(url: $0, isTemporaryCapture: true) }
        errorMessage = nil
    }

    private func handleCapture(_ capture: Result<[URL], Error>) {
        // Keep SwiftUI's sheet state in sync with every delegate exit so a
        // cancelled or failed camera can be opened again reliably.
        isCapturing = false
        switch capture {
        case let .success(urls): appendCapturedPages(urls)
        case let .failure(error): errorMessage = localizedError(error)
        }
    }

    private func createPDF() {
        guard !pages.isEmpty else { return }
        cancelProcessing(); clearResult(); errorMessage = nil; isProcessing = true
        let requestID = UUID(); activeRequestID = requestID
        let sourceURLs = pages.map(\.url); let selectedMode = mode; let selectedIntensity = intensity
        processingTask = Task { @MainActor in
            var pending: NativePDFArtifact?; var handedOff = false
            defer {
                if !handedOff, let pending { ScanDocumentService.removeOutput(containing: pending.url) }
                if activeRequestID == requestID { activeRequestID = nil; isProcessing = false }
            }
            do {
                pending = try await ScanDocumentService.createPDF(from: sourceURLs, mode: selectedMode, intensity: selectedIntensity)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending; handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = localizedError(error) }
            }
        }
    }

    private func replacePages(with replacement: [ScanSelectedPage]) {
        cancelProcessing(); clearResult(); discardTemporaryCaptures(); pages = replacement; errorMessage = nil
    }

    private func discardTemporaryCaptures() {
        pages.filter(\.isTemporaryCapture).forEach { TemporaryFiles.remove($0.url) }
        pages.removeAll(where: \.isTemporaryCapture)
    }

    private func cancelProcessing() { activeRequestID = nil; processingTask?.cancel(); processingTask = nil; isProcessing = false }
    private func clearResult() { if let result { ScanDocumentService.removeOutput(containing: result.url) }; result = nil }
    private func invalidateResultForChangedOptions() {
        guard !isProcessing, result != nil else { return }
        clearResult()
        errorMessage = nil
    }

    private func localizedError(_ error: Error) -> String {
        guard let error = error as? ScanDocumentError else { return model.text(de: "Die lokale Scan-PDF konnte nicht erstellt werden.", en: "The local scan PDF could not be created.") }
        switch error {
        case let .invalidPageCount(maximum): return model.text(de: "Wähle 1 bis \(maximum) Seiten.", en: "Choose 1 to \(maximum) pages.")
        case .invalidIntensity: return model.text(de: "Die S/W-Intensität muss zwischen 1 und 30 liegen.", en: "B/W intensity must be between 1 and 30.")
        case let .inputTooLarge(maximum): return model.text(de: "Eine Seite überschreitet das lokale Limit von \(maximum / 1_048_576) MB.", en: "A page exceeds the local \(maximum / 1_048_576) MB limit.")
        case let .totalInputTooLarge(maximum): return model.text(de: "Die Seiten überschreiten zusammen \(maximum / 1_048_576) MB.", en: "The pages exceed the combined \(maximum / 1_048_576) MB limit.")
        case .inputStagingFailed: return model.text(de: "Die ausgewählten Seiten konnten nicht lokal vorbereitet werden.", en: "The selected pages could not be prepared locally.")
        case .unreadableInput, .unsupportedImage: return model.text(de: "Eine Seite ist auf diesem Gerät nicht als Bild lesbar.", en: "A page is not a readable image on this device.")
        case let .sourcePixelLimitExceeded(maximum): return model.text(de: "Eine Seite überschreitet das lokale Dekodierlimit von \(maximum / 1_000_000) Megapixeln.", en: "A page exceeds the local \(maximum / 1_000_000)-megapixel decode limit.")
        case let .outputTooLarge(maximum): return model.text(de: "Die PDF überschreitet das lokale Limit von \(maximum / 1_048_576) MB.", en: "The PDF exceeds the local \(maximum / 1_048_576) MB limit.")
        case .outputFailed: return model.text(de: "Die lokale Scan-PDF konnte nicht erstellt werden.", en: "The local scan PDF could not be created.")
        }
    }
}

#if os(iOS) && canImport(VisionKit)
private struct ScanDocumentCamera: UIViewControllerRepresentable {
    let completion: (Result<[URL], Error>) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(completion: completion) }
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let controller = VNDocumentCameraViewController(); controller.delegate = context.coordinator; return controller
    }
    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let completion: (Result<[URL], Error>) -> Void
        init(completion: @escaping (Result<[URL], Error>) -> Void) { self.completion = completion }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
            controller.dismiss(animated: true) { self.completion(.success([])) }
        }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
            controller.dismiss(animated: true) { self.completion(.failure(error)) }
        }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            controller.dismiss(animated: true) {
                self.completion(Result { try ScanCameraCapture.stage(scan) })
            }
        }
    }
}

private enum ScanCameraCapture {
    /// VisionKit owns the original camera buffers. Before transferring a capture
    /// into this app's temporary area, make a small, orientation-normalized JPEG
    /// and enforce both page and aggregate byte budgets.
    static func stage(_ scan: VNDocumentCameraScan) throws -> [URL] {
        guard (1...ScanDocumentLimits.maximumPageCount).contains(scan.pageCount) else {
            throw ScanDocumentError.invalidPageCount(maximum: ScanDocumentLimits.maximumPageCount)
        }

        var urls: [URL] = []
        var totalBytes: UInt64 = 0
        do {
            urls.reserveCapacity(scan.pageCount)
            for index in 0..<scan.pageCount {
                let data = try autoreleasepool {
                    try encodedPage(scan.imageOfPage(at: index))
                }
                let byteCount = UInt64(data.count)
                guard byteCount <= ScanDocumentLimits.maximumInputBytesPerPage else {
                    throw ScanDocumentError.inputTooLarge(maximumBytes: ScanDocumentLimits.maximumInputBytesPerPage)
                }
                guard totalBytes <= ScanDocumentLimits.maximumTotalInputBytes,
                      byteCount <= ScanDocumentLimits.maximumTotalInputBytes - totalBytes else {
                    throw ScanDocumentError.totalInputTooLarge(maximumBytes: ScanDocumentLimits.maximumTotalInputBytes)
                }
                totalBytes += byteCount
                urls.append(try TemporaryFiles.write(data, filename: "scan-capture-\(index + 1).jpg"))
            }
            return urls
        } catch {
            urls.forEach { TemporaryFiles.remove($0) }
            throw error
        }
    }

    private static func encodedPage(_ image: UIImage) throws -> Data {
        guard let source = image.cgImage, source.width > 0, source.height > 0 else {
            throw ScanDocumentError.unreadableInput
        }
        let rawSize = CGSize(width: CGFloat(source.width), height: CGFloat(source.height))
        let isQuarterTurn: Bool
        switch image.imageOrientation {
        case .left, .leftMirrored, .right, .rightMirrored:
            isQuarterTurn = true
        default:
            isQuarterTurn = false
        }
        let sourceSize = isQuarterTurn
            ? CGSize(width: rawSize.height, height: rawSize.width)
            : rawSize
        let scale = min(1, CGFloat(2_000) / max(sourceSize.width, sourceSize.height))
        let outputSize = CGSize(
            width: max(1, floor(sourceSize.width * scale)),
            height: max(1, floor(sourceSize.height * scale))
        )
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = 1
        return UIGraphicsImageRenderer(size: outputSize, format: format).jpegData(withCompressionQuality: 0.84) { _ in
            image.draw(in: CGRect(origin: .zero, size: outputSize))
        }
    }
}
#endif

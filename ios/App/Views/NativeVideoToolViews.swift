import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct NativeMP4Artifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .mpeg4Movie) { SentTransferredFile($0.url) }
    }
}

private struct NativeMOVArtifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .quickTimeMovie) { SentTransferredFile($0.url) }
    }
}

private struct NativeM4AArtifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .mpeg4Audio) { SentTransferredFile($0.url) }
    }
}

private struct NativeGIFArtifact: Transferable, Sendable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .gif) { SentTransferredFile($0.url) }
    }
}

private enum NativeVideoScreenMode {
    case trim
    case gif
    case mute
    case social
    case compress
    case convert
    case extractAudio
}

struct VideoTrimToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]
    var body: some View { NativeVideoToolScreen(entry: entry, mode: .trim, launchParameters: launchParameters) }
}

struct VideoGIFToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]
    var body: some View { NativeVideoToolScreen(entry: entry, mode: .gif, launchParameters: launchParameters) }
}

struct VideoMuteToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]
    var body: some View { NativeVideoToolScreen(entry: entry, mode: .mute, launchParameters: launchParameters) }
}

struct VideoSocialToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]
    var body: some View { NativeVideoToolScreen(entry: entry, mode: .social, launchParameters: launchParameters) }
}

struct VideoCompressToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]
    var body: some View { NativeVideoToolScreen(entry: entry, mode: .compress, launchParameters: launchParameters) }
}

struct VideoConvertToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]
    var body: some View { NativeVideoToolScreen(entry: entry, mode: .convert, launchParameters: launchParameters) }
}

struct VideoAudioToolView: View {
    let entry: ToolCatalogEntry
    let launchParameters: [String: String]
    var body: some View { NativeVideoToolScreen(entry: entry, mode: .extractAudio, launchParameters: launchParameters) }
}

private struct NativeVideoToolScreen: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry
    let mode: NativeVideoScreenMode

    @State private var selectedURL: URL?
    @State private var start: String
    @State private var end: String
    @State private var gifDuration: Double
    @State private var gifFPS: Int
    @State private var gifWidth: Int
    @State private var socialPreset: NativeSocialVideoPreset
    @State private var socialFit: NativeSocialVideoFit
    @State private var compressionMiB: Double
    @State private var conversionContainer: NativeVideoContainer
    @State private var result: NativeVideoResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var requestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, mode: NativeVideoScreenMode, launchParameters: [String: String]) {
        self.entry = entry
        self.mode = mode
        // Only known, bounded values are adopted. Unknown keys and malformed values are discarded.
        let startValue = NativeVideoTimeParser.seconds(
            launchParameters[mode == .gif ? "start_seconds" : "start"] ?? ""
        )
        let endValue = NativeVideoTimeParser.seconds(launchParameters["end"] ?? "")
        _start = State(initialValue: startValue.map(Self.formatSeconds) ?? "0")
        _end = State(initialValue: endValue.map(Self.formatSeconds) ?? "30")
        let duration = Double(launchParameters["duration_seconds"] ?? "").flatMap {
            $0.isFinite && (0.1...NativeVideoLimits.maximumGIFDurationSeconds).contains($0) ? $0 : nil
        }
        _gifDuration = State(initialValue: duration ?? 3)
        let fps = Int(launchParameters["fps"] ?? "").flatMap {
            (1...NativeVideoLimits.maximumGIFFPS).contains($0) ? $0 : nil
        }
        _gifFPS = State(initialValue: fps ?? 12)
        let width = Int(launchParameters["width"] ?? "").flatMap {
            (1...NativeVideoLimits.maximumGIFWidth).contains($0) ? $0 : nil
        }
        _gifWidth = State(initialValue: width ?? 480)
        _socialPreset = State(initialValue: NativeSocialVideoPreset(rawValue: launchParameters["preset"] ?? "") ?? .vertical)
        _socialFit = State(initialValue: NativeSocialVideoFit(rawValue: launchParameters["fit"] ?? "") ?? .fill)
        let targetMiB = Double(launchParameters["target_mb"] ?? "").flatMap {
            $0.isFinite && (1...1_024).contains($0) ? $0 : nil
        }
        _compressionMiB = State(initialValue: targetMiB ?? 25)
        _conversionContainer = State(initialValue: NativeVideoContainer(rawValue: launchParameters["format"] ?? "") ?? .mp4)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                nativeHeader
                ToolFormSection(title: model.text(de: "Video", en: "Video")) {
                    Button { isImporting = true } label: {
                        Label(
                            selectedURL?.lastPathComponent ?? model.text(de: "Video aus Dateien wählen", en: "Choose video from Files"),
                            systemImage: "film"
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Die Verarbeitung beginnt erst mit der Aktionstaste.",
                        en: "Opens the file picker. Processing starts only with the action button."
                    ))
                    options
                    Text(safetyNote)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Text(disclosureNote)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { process() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Wird lokal verarbeitet …", en: "Processing locally …"))
                        }
                    } else {
                        Label(actionTitle, systemImage: mode == .gif ? "photo.stack" : "film.stack")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing || operation == nil)

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark")
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "Datei bereit", en: "File ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(resultSummary(result))
                            .font(.subheadline.monospacedDigit())
                        Text(resultDisclosure(result))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        shareLink(result)
                    }
                    switch mode {
                    case .trim:
                        ResultAdView()
                    case .gif:
                        ResultAdView()
                    case .mute:
                        ResultAdView()
                    case .social:
                        ResultAdView()
                    case .compress:
                        ResultAdView()
                    case .convert:
                        ResultAdView()
                    case .extractAudio:
                        ResultAdView()
                    }
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.movie]) { response in
            switch response {
            case let .success(url):
                cancelProcessing()
                clearResult()
                selectedURL = url
                errorMessage = nil
            case .failure:
                errorMessage = model.text(
                    de: "Das Video konnte nicht aus der Auswahl geöffnet werden. Es wurde nichts verarbeitet.",
                    en: "The video could not be opened from the picker. Nothing was processed."
                )
            }
        }
        .onDisappear { cancelProcessing(); clearResult() }
        .onChange(of: optionRevision) { _, _ in invalidateResultAfterOptionChange() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    @ViewBuilder
    private var options: some View {
        switch mode {
        case .trim:
            HStack {
                TextField(model.text(de: "Start (Sek. oder m:ss)", en: "Start (sec or m:ss)"), text: $start)
                TextField(model.text(de: "Ende (Sek. oder m:ss)", en: "End (sec or m:ss)"), text: $end)
            }
            .textFieldStyle(.roundedBorder)
        case .gif:
            HStack {
                TextField(model.text(de: "Start in Sekunden", en: "Start in seconds"), text: $start)
                    .textFieldStyle(.roundedBorder)
                Stepper(value: $gifDuration, in: 0.1...NativeVideoLimits.maximumGIFDurationSeconds, step: 0.1) {
                    Text(model.text(de: "Dauer: \(formattedGIFDuration) s", en: "Duration: \(formattedGIFDuration) s"))
                }
            }
            Stepper(value: $gifFPS, in: 1...NativeVideoLimits.maximumGIFFPS) {
                Text("\(gifFPS) FPS")
            }
            Picker(model.text(de: "Breite", en: "Width"), selection: $gifWidth) {
                ForEach([320, 480, 720], id: \.self) { Text("\($0) px").tag($0) }
            }
        case .mute:
            EmptyView()
        case .social:
            Picker(model.text(de: "Format", en: "Format"), selection: $socialPreset) {
                Text("9:16 · 1080 × 1920").tag(NativeSocialVideoPreset.vertical)
                Text("1:1 · 1080 × 1080").tag(NativeSocialVideoPreset.square)
            }
            Picker(model.text(de: "Bildanpassung", en: "Framing"), selection: $socialFit) {
                Text(model.text(de: "Füllen und mittig beschneiden", en: "Fill and centre-crop")).tag(NativeSocialVideoFit.fill)
                Text(model.text(de: "Vollständig mit schwarzen Rändern", en: "Fit with black borders")).tag(NativeSocialVideoFit.fit)
            }
        case .compress:
            HStack {
                TextField(model.text(de: "Zielgröße in MiB", en: "Target size in MiB"), value: $compressionMiB, format: .number)
                    .withoutDecimalKeyboard()
                    .textFieldStyle(.roundedBorder)
                Text("MiB").foregroundStyle(.secondary)
            }
            Text(model.text(
                de: "1 bis 1024 MiB. Das Ergebnis wird nur als zielerreicht markiert, wenn es die gewählte Obergrenze einhält.",
                en: "1 to 1,024 MiB. The result is marked on-target only when it stays within the chosen ceiling."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        case .convert:
            Picker(model.text(de: "Zielcontainer", en: "Target container"), selection: $conversionContainer) {
                Text("MP4 · H.264/AAC").tag(NativeVideoContainer.mp4)
                Text("MOV · H.264/AAC").tag(NativeVideoContainer.mov)
            }
        case .extractAudio:
            Text(model.text(
                de: "Die erste lesbare Tonspur wird als AAC in einer M4A-Datei exportiert. Dieser lokale AVFoundation-Extraktionspfad bietet weder MP3- noch WebM-Ausgabe an.",
                en: "The first readable audio track is exported as AAC in an M4A file. This local AVFoundation extraction path offers neither MP3 nor WebM output."
            ))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
    }

    private var operation: NativeVideoOperation? {
        switch mode {
        case .trim:
            guard let start = NativeVideoTimeParser.seconds(start),
                  let end = NativeVideoTimeParser.seconds(end) else { return nil }
            return .trim(startSeconds: start, endSeconds: end)
        case .gif:
            guard let start = NativeVideoTimeParser.seconds(start) else { return nil }
            return .gif(startSeconds: start, durationSeconds: gifDuration, framesPerSecond: gifFPS, width: gifWidth)
        case .mute: return .mute
        case .social: return .social(preset: socialPreset, fit: socialFit)
        case .compress:
            guard compressionMiB.isFinite,
                  compressionMiB >= 1,
                  compressionMiB <= 1_024 else { return nil }
            return .compress(targetBytes: UInt64((compressionMiB * 1_024 * 1_024).rounded(.down)))
        case .convert: return .convert(container: conversionContainer)
        case .extractAudio: return .extractAudio
        }
    }

    private var actionTitle: String {
        switch mode {
        case .trim: model.text(de: "Ausschnitt als MP4 erstellen", en: "Create trimmed MP4")
        case .gif: model.text(de: "GIF erstellen", en: "Create GIF")
        case .mute: model.text(de: "Tonspuren entfernen", en: "Remove audio tracks")
        case .social: model.text(de: "Social-MP4 erstellen", en: "Create social MP4")
        case .compress: model.text(de: "MP4 lokal verkleinern", en: "Compress MP4 locally")
        case .convert: model.text(de: "Video lokal konvertieren", en: "Convert video locally")
        case .extractAudio: model.text(de: "AAC-M4A lokal extrahieren", en: "Extract AAC M4A locally")
        }
    }

    private var formattedGIFDuration: String {
        gifDuration.formatted(.number.precision(.fractionLength(1)))
    }

    private var safetyNote: String {
        switch mode {
        case .extractAudio:
            return model.text(
                de: "Nur die erste Tonspur, die Apples lokale AVFoundation auf diesem Gerät lesen kann; Eingabe höchstens 512 MiB, Tonspur höchstens 2 Stunden, 8–192 kHz und 1–8 Kanäle, AAC-M4A-Ausgabe höchstens 1 GiB. Für diesen reinen Audiopfad gilt keine Video-Pixelgrenze. Kein Upload.",
                en: "Only the first audio track readable by Apple's local AVFoundation on this device; input up to 512 MiB, audio track up to two hours, 8–192 kHz and 1–8 channels, and AAC M4A output up to 1 GiB. No video-pixel limit applies to this audio-only path. No upload."
            )
        case .mute, .convert:
            return model.text(
                de: "Nur Medien, die Apples lokale AVFoundation auf diesem Gerät lesen kann; Eingabe höchstens 512 MiB, erste Bildspur höchstens 2 Stunden sowie 8192 Pixel pro Kante und 33.554.432 Pixel. Ausgabe höchstens 1 GiB. Kein Upload.",
                en: "Only media readable by Apple's local AVFoundation on this device; input up to 512 MiB, first video track up to two hours, 8,192 pixels per edge and 33,554,432 pixels. Output up to 1 GiB. No upload."
            )
        default:
            return model.text(
                de: "Nur Medien, die Apples lokale AVFoundation auf diesem Gerät lesen kann; höchstens 512 MiB, 4 Stunden und 8192 Pixel pro Kante. Kein Upload.",
                en: "Only media readable by Apple's local AVFoundation on this device; up to 512 MiB, four hours and 8192 pixels per edge. No upload."
            )
        }
    }

    private var disclosureNote: String {
        switch mode {
        case .trim:
            model.text(de: "Verwendet die erste Bild- und optional die erste Tonspur. Das MP4 wird neu kodiert; Untertitel, Kapitel und Metadaten entfallen. Höchstens 2 Stunden Ausgabe.", en: "Uses the first video and optional first audio track. The MP4 is re-encoded; subtitles, chapters and metadata are removed. Output is limited to two hours.")
        case .gif:
            model.text(de: "Ohne Ton. Höchstens 12 Sekunden, 15 FPS, 720 × 1280 Pixel, 180 Frames und 50 MiB Ausgabe.", en: "No audio. Limited to 12 seconds, 15 FPS, 720 × 1280 pixels, 180 frames and 50 MiB output.")
        case .mute:
            model.text(de: "Behält nur die erste Bildspur. Alle Tonspuren, Untertitel, Kapitel und Metadaten entfallen; wenn möglich ohne neue Bildkodierung, sonst als H.264-MP4.", en: "Keeps only the first video track. All audio tracks, subtitles, chapters and metadata are removed; pass-through when possible, otherwise an H.264 MP4.")
        case .social:
            model.text(de: "Verwendet die erste Bild- und optional die erste Tonspur. H.264/AAC-MP4; Untertitel, Kapitel und Metadaten entfallen. Höchstens 30 Minuten.", en: "Uses the first video and optional first audio track. H.264/AAC MP4; subtitles, chapters and metadata are removed. Limited to 30 minutes.")
        case .compress:
            model.text(de: "Verwendet die kleinste lokale Apple-H.264/AAC-Voreinstellung. Höchstens 30 Minuten. Wenn die Zielgröße nicht erreichbar ist, wird dies klar als kleinstes lokales Ergebnis angezeigt. Die nominale Bildrate bleibt bis 60 FPS, variable Bildraten werden konstant. HDR, Dolby Vision, Alpha und 10-Bit bleiben nicht erhalten; Untertitel, Kapitel und Quellmetadaten entfallen.", en: "Uses Apple's smallest local H.264/AAC preset. Limited to 30 minutes. If the target cannot be reached, the result is clearly shown as the smallest local result. Nominal frame rate is retained up to 60 FPS; variable rates become constant. HDR, Dolby Vision, alpha and 10-bit are not preserved; subtitles, chapters and source metadata are removed.")
        case .convert:
            model.text(de: "Nur MP4 oder MOV mit H.264/AAC, sofern dieses Gerät exportieren kann. Dieser AVFoundation-Exportpfad bietet kein WebM an. Die nominale Bildrate bleibt bis 60 FPS, variable Bildraten werden konstant. HDR, Dolby Vision, Alpha und 10-Bit bleiben nicht erhalten; Untertitel, Kapitel und Quellmetadaten entfallen.", en: "Only MP4 or MOV with H.264/AAC when this device can export it. This AVFoundation export path does not offer WebM. Nominal frame rate is retained up to 60 FPS; variable rates become constant. HDR, Dolby Vision, alpha and 10-bit are not preserved; subtitles, chapters and source metadata are removed.")
        case .extractAudio:
            model.text(de: "Nur die erste Tonspur. AAC in M4A; keine Bildspur, Untertitel, Kapitel oder Quellmetadaten. Technische AAC-Wiedergabeinformationen zu Priming/Padding können verbleiben. Höchstens zwei Stunden.", en: "Only the first audio track. AAC in M4A; no video, subtitles, chapters, or source metadata. Technical AAC priming/padding playback information may remain. Limited to two hours.")
        }
    }

    private func process() {
        guard let selectedURL, let operation else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let id = UUID()
        requestID = id
        processingTask = Task { @MainActor in
            var pending: NativeVideoResult?
            var handedOff = false
            defer {
                if !handedOff { pending?.remove() }
                if requestID == id { requestID = nil; isProcessing = false }
            }
            do {
                pending = try await NativeVideoProcessor.process(sourceURL: selectedURL, operation: operation)
                try Task.checkCancellation()
                guard requestID == id, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if requestID == id { errorMessage = nativeVideoErrorText(error) }
            }
        }
    }

    private var optionRevision: String {
        switch mode {
        case .trim: "trim|\(start)|\(end)"
        case .gif: "gif|\(start)|\(gifDuration)|\(gifFPS)|\(gifWidth)"
        case .mute: "mute"
        case .social: "social|\(socialPreset.rawValue)|\(socialFit.rawValue)"
        case .compress: "compress|\(compressionMiB)"
        case .convert: "convert|\(conversionContainer.rawValue)"
        case .extractAudio: "audio"
        }
    }

    private func invalidateResultAfterOptionChange() {
        guard result != nil || isProcessing else { return }
        cancelProcessing()
        clearResult()
        errorMessage = model.text(
            de: "Einstellungen geändert. Bitte das Ergebnis neu erstellen.",
            en: "Settings changed. Please create the result again."
        )
    }

    private func cancelProcessing() {
        requestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        result?.remove()
        result = nil
    }

    private func resultSummary(_ result: NativeVideoResult) -> String {
        let size = (try? SecurityScopedFileAccess.fileSize(at: result.url)) ?? 0
        let bytes = ByteCountFormatter.string(fromByteCount: Int64(clamping: size), countStyle: .file)
        let frames = result.frameCount.map { " · \($0) Frames" } ?? ""
        let media = result.contentType == .mpeg4Audio
            ? "AAC M4A"
            : "\(result.width) × \(result.height) px"
        return "\(media) · \(result.durationSeconds.formatted(.number.precision(.fractionLength(1)))) s\(frames) · \(bytes)"
    }

    private func resultDisclosure(_ result: NativeVideoResult) -> String {
        if mode == .mute {
            return result.wasReencoded
                ? model.text(de: "Die Bildspur wurde als H.264 neu kodiert.", en: "The video track was re-encoded as H.264.")
                : model.text(de: "Die Bildspur wurde ohne neue Kodierung kopiert.", en: "The video track was copied without re-encoding.")
        }
        if mode == .compress, result.metRequestedTarget == false {
            return model.text(
                de: "Die gewählte Zielgröße war mit Apples kleinster lokaler Voreinstellung nicht erreichbar. Dieses Ergebnis ist nicht als zielerreicht markiert.",
                en: "The selected target was not reachable with Apple's smallest local preset. This result is not marked on-target."
            )
        }
        return disclosureNote
    }

    @ViewBuilder
    private func shareLink(_ result: NativeVideoResult) -> some View {
        if result.contentType == .gif {
            ShareLink(item: NativeGIFArtifact(url: result.url), preview: SharePreview(Text(result.url.lastPathComponent))) {
                Label(model.text(de: "GIF teilen oder sichern", en: "Share or save GIF"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        } else if result.contentType == .mpeg4Movie {
            ShareLink(item: NativeMP4Artifact(url: result.url), preview: SharePreview(Text(result.url.lastPathComponent))) {
                Label(model.text(de: "MP4 teilen oder sichern", en: "Share or save MP4"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        } else if result.contentType == .quickTimeMovie {
            ShareLink(item: NativeMOVArtifact(url: result.url), preview: SharePreview(Text(result.url.lastPathComponent))) {
                Label(model.text(de: "MOV teilen oder sichern", en: "Share or save MOV"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        } else if result.contentType == .mpeg4Audio {
            ShareLink(item: NativeM4AArtifact(url: result.url), preview: SharePreview(Text(result.url.lastPathComponent))) {
                Label(model.text(de: "M4A teilen oder sichern", en: "Share or save M4A"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        } else {
            ShareLink(item: GenericResultArtifact(url: result.url), preview: SharePreview(Text(result.url.lastPathComponent))) {
                Label(model.text(de: "Datei teilen oder sichern", en: "Share or save file"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
        }
    }

    private func nativeVideoErrorText(_ error: Error) -> String {
        guard let error = error as? NativeVideoError else { return error.localizedDescription }
        switch error {
        case .inputTooLarge: return model.text(de: "Das Video überschreitet 512 MiB.", en: "The video exceeds 512 MiB.")
        case .invalidDuration: return model.text(de: "Die Laufzeit ist ungültig oder überschreitet vier Stunden.", en: "The duration is invalid or exceeds four hours.")
        case .missingVideoTrack: return model.text(de: "Keine von Apple lesbare Bildspur gefunden.", en: "No Apple-readable video track was found.")
        case .unsupportedDimensions: return model.text(de: "Die Bildabmessungen überschreiten das lokale Sicherheitslimit.", en: "The dimensions exceed the local safety limit.")
        case .unsupportedMedia: return model.text(de: "Apple kann diese Mediendatei auf diesem Gerät nicht lesen.", en: "Apple cannot read this media file on this device.")
        case .invalidRange: return model.text(de: "Der gewählte Zeitbereich liegt außerhalb des Videos.", en: "The selected time range is outside the video.")
        case .outputDurationLimit: return model.text(de: "Die gewünschte Ausgabe ist für dieses Werkzeug zu lang.", en: "The requested output is too long for this tool.")
        case .gifLimit: return model.text(de: "Das GIF überschreitet ein lokales Dauer-, Frame- oder Pixellimit.", en: "The GIF exceeds a local duration, frame or pixel limit.")
        case .stagingFailed: return model.text(de: "Das Video konnte nicht geschützt lokal vorbereitet werden.", en: "The video could not be copied into protected local staging.")
        case .exportUnavailable: return model.text(de: "Dieses Gerät kann das Video nicht im erforderlichen Format exportieren.", en: "This device cannot export the video in the required format.")
        case .exportFailed: return model.text(de: "Der lokale Videoexport ist fehlgeschlagen.", en: "The local video export failed.")
        case .outputTooLarge: return model.text(de: "Das Ergebnis überschreitet das lokale Ausgabelimit.", en: "The result exceeds the local output limit.")
        case .frameGenerationFailed: return model.text(de: "Ein GIF-Frame konnte nicht lokal dekodiert werden.", en: "A GIF frame could not be decoded locally.")
        case .missingAudioTrack: return model.text(de: "Keine von Apple lesbare Tonspur gefunden.", en: "No Apple-readable audio track was found.")
        case .invalidTargetSize: return model.text(de: "Die Zielgröße muss zwischen 1 und 1024 MiB liegen.", en: "The target size must be between 1 and 1,024 MiB.")
        }
    }

    private static func formatSeconds(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...3)))
    }

    @ViewBuilder
    private var nativeHeader: some View {
        ToolScreenHeader(entry: entry)
    }
}

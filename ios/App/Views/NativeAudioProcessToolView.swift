import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct NativeAudioM4AArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .mpeg4Audio) { SentTransferredFile($0.url) }
    }
}

/// Native-specific UI for catalog `audioprocess`. It purposefully exposes only
/// operations the local Apple exporter actually performs: one audio track,
/// optional trim, and AAC/M4A output. The web-only MP3/WAV/normalization values
/// are ignored rather than misleadingly mapped to a different operation.
struct AudioProcessToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var start: String
    @State private var end: String
    @State private var result: NativeAudioProcessResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var requestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // Adopt only the catalog's known bounded values. `volume` and `format`
        // are intentionally not read: native does not claim EBU R128, MP3, or WAV.
        _start = State(initialValue: Self.seconds(launchParameters["start"] ?? "").map(Self.format) ?? "0")
        _end = State(initialValue: Self.seconds(launchParameters["end"] ?? "").map(Self.format) ?? "")
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                nativeHeader
                ToolFormSection(title: model.text(de: "Audio", en: "Audio")) {
                    inputControls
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
                        Label(model.text(de: "Ausschnitt als M4A erstellen", en: "Create trimmed M4A"), systemImage: "waveform.badge.plus")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing || resolvedRange == nil)

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark")
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "M4A bereit", en: "M4A ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(summary(result))
                            .font(.subheadline.monospacedDigit())
                        Text(model.text(
                            de: "AAC/M4A, neu kodiert ohne Quellmetadaten, Kapitel oder Begleitspuren.",
                            en: "AAC/M4A, re-encoded without source metadata, chapters, or companion tracks."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        ShareLink(
                            item: NativeAudioM4AArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "M4A teilen oder sichern", en: "Share or save M4A"), systemImage: "square.and.arrow.up")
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
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.audio]) { response in
            switch response {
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
        .onChange(of: start) { _, _ in invalidateResultAfterOptionChange() }
        .onChange(of: end) { _, _ in invalidateResultAfterOptionChange() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private var resolvedRange: (start: Double, end: Double?)? {
        guard let start = Self.seconds(start) else { return nil }
        let trimmedEnd = end.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmedEnd.isEmpty { return (start, nil) }
        guard let parsedEnd = Self.seconds(trimmedEnd) else { return nil }
        return (start, parsedEnd)
    }

    private var nativeHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(entry.name.value(languageCode: model.languageCode))
                .font(.largeTitle.bold())
                .accessibilityAddTraits(.isHeader)
            Text(model.text(
                de: "Eine Audiodatei wählen, optional schneiden und lokal als AAC/M4A speichern.",
                en: "Choose one audio file, optionally trim it, and save it locally as AAC/M4A."
            ))
            .font(.body)
            .foregroundStyle(.secondary)
            Label(
                model.text(de: "Lokal auf diesem Gerät", en: "Local on this device"),
                systemImage: "lock.shield"
            )
            .font(.subheadline.weight(.medium))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var inputControls: some View {
        Button { isImporting = true } label: {
            Label(selectedFileLabel, systemImage: "waveform")
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.bordered)
        .accessibilityHint(filePickerHint)

        HStack {
            TextField(startLabel, text: $start)
            TextField(endLabel, text: $end)
        }
        .textFieldStyle(.roundedBorder)
        .accessibilityElement(children: .contain)
        Text(nativeContractNote)
            .font(.caption)
            .foregroundStyle(.secondary)
        Text(safetyNote)
            .font(.caption)
            .foregroundStyle(.secondary)
    }

    private var selectedFileLabel: String {
        selectedURL?.lastPathComponent ?? model.text(de: "Audiodatei aus Dateien wählen", en: "Choose audio from Files")
    }

    private var filePickerHint: String {
        model.text(de: "Öffnet die Dateiauswahl. Die Verarbeitung beginnt erst mit der Aktionstaste.", en: "Opens the file picker. Processing starts only with the action button.")
    }

    private var startLabel: String { model.text(de: "Start (Sek. oder m:ss)", en: "Start (sec or m:ss)") }
    private var endLabel: String { model.text(de: "Ende – leer = Dateiende", en: "End – blank = file end") }
    private var nativeContractNote: String {
        model.text(de: "Nur die erste von Apple lesbare Tonspur. Ausgabe: AAC in M4A; MP3, WAV und EBU-R128-Normalisierung werden in der App nicht angeboten.", en: "Uses only the first Apple-readable audio track. Output: AAC in M4A; MP3, WAV, and EBU R128 normalization are not offered in the app.")
    }
    private var safetyNote: String {
        model.text(de: "Kein Upload. Höchstens 256 MiB Eingabe, zwei Stunden Quelle/Ausgabe, acht Kanäle und 192 kHz. Quellmetadaten, Kapitel und Begleitspuren werden entfernt; technische AAC-Wiedergabeinformationen können verbleiben.", en: "No upload. Up to 256 MiB input, two hours of source/output, eight channels, and 192 kHz. Source metadata, chapters, and companion tracks are removed; technical AAC playback information may remain.")
    }

    private func process() {
        guard let selectedURL, let range = resolvedRange else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let id = UUID()
        requestID = id
        processingTask = Task { @MainActor in
            var pending: NativeAudioProcessResult?
            var handedOff = false
            defer {
                if !handedOff { pending?.remove() }
                if requestID == id { requestID = nil; isProcessing = false }
            }
            do {
                pending = try await NativeAudioProcessProcessor.process(
                    sourceURL: selectedURL,
                    startSeconds: range.start,
                    endSeconds: range.end
                )
                try Task.checkCancellation()
                guard requestID == id, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if requestID == id { errorMessage = errorText(error) }
            }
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

    private func summary(_ result: NativeAudioProcessResult) -> String {
        let seconds = result.durationSeconds.formatted(.number.precision(.fractionLength(1)))
        let bytes = ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file)
        return "AAC/M4A · \(seconds) s · \(bytes)"
    }

    private func errorText(_ error: Error) -> String {
        guard let error = error as? NativeAudioProcessError else { return error.localizedDescription }
        switch error {
        case .inputTooLarge: return model.text(de: "Die Audiodatei überschreitet 256 MiB.", en: "The audio file exceeds 256 MiB.")
        case .invalidDuration: return model.text(de: "Die Laufzeit ist ungültig oder überschreitet zwei Stunden.", en: "The duration is invalid or exceeds two hours.")
        case .invalidRange: return model.text(de: "Der gewählte Zeitbereich liegt außerhalb der Audiodatei.", en: "The selected time range is outside the audio file.")
        case .outputDurationLimit: return model.text(de: "Die gewünschte Ausgabe ist zu lang.", en: "The requested output is too long.")
        case .unsupportedMedia: return model.text(de: "Apple kann diese Audiodatei auf diesem Gerät nicht lesen.", en: "Apple cannot read this audio file on this device.")
        case .unsupportedAudioFormat: return model.text(de: "Samplerate oder Kanalzahl überschreitet das lokale Sicherheitslimit.", en: "The sample rate or channel count exceeds the local safety limit.")
        case .missingAudioTrack: return model.text(de: "Keine von Apple lesbare Tonspur gefunden.", en: "No Apple-readable audio track was found.")
        case .stagingFailed: return model.text(de: "Die Audiodatei konnte nicht geschützt lokal vorbereitet werden.", en: "The audio file could not be copied into protected local staging.")
        case .exportUnavailable: return model.text(de: "Dieses Gerät kann die Audiodatei nicht als AAC/M4A exportieren.", en: "This device cannot export the audio as AAC/M4A.")
        case .exportFailed: return model.text(de: "Der lokale Audioexport ist fehlgeschlagen.", en: "The local audio export failed.")
        case .outputTooLarge: return model.text(de: "Das Ergebnis überschreitet das lokale Ausgabelimit.", en: "The result exceeds the local output limit.")
        }
    }

    private static func seconds(_ value: String) -> Double? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 32 else { return nil }
        let parts = trimmed.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard (1...3).contains(parts.count) else { return nil }
        func whole(_ value: String) -> Double? {
            guard !value.isEmpty, value.utf8.allSatisfy({ (48...57).contains($0) }), let number = Double(value) else { return nil }
            return number
        }
        func secondsPart(_ value: String, underMinute: Bool) -> Double? {
            let normalized = value.replacingOccurrences(of: ",", with: ".")
            let bits = normalized.split(separator: ".", omittingEmptySubsequences: false)
            guard (1...2).contains(bits.count), whole(String(bits[0])) != nil,
                  bits.count == 1 || ((1...3).contains(bits[1].count) && bits[1].utf8.allSatisfy({ (48...57).contains($0) })),
                  let number = Double(normalized), number.isFinite,
                  !underMinute || number < 60 else { return nil }
            return number
        }
        let output: Double
        switch parts.count {
        case 1:
            guard let value = secondsPart(parts[0], underMinute: false) else { return nil }
            output = value
        case 2:
            guard let minutes = whole(parts[0]), let seconds = secondsPart(parts[1], underMinute: true) else { return nil }
            output = minutes * 60 + seconds
        default:
            guard let hours = whole(parts[0]), let minutes = whole(parts[1]), minutes < 60,
                  let seconds = secondsPart(parts[2], underMinute: true) else { return nil }
            output = hours * 3_600 + minutes * 60 + seconds
        }
        return output.isFinite ? output : nil
    }

    private static func format(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...3)))
    }
}

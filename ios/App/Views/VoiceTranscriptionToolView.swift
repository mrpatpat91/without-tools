import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct VoiceTranscriptArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .plainText) { SentTransferredFile($0.url) }
    }
}

/// Native voice transcription is intentionally smaller than the browser's
/// bundled-Whisper implementation: the user chooses one language, and Apple
/// must confirm an installed on-device recognizer before recognition begins.
/// Input is first copied into bounded protected staging so an unsafe file is
/// rejected before the permission prompt. There is no automatic language
/// detection or network fallback.
struct VoiceTranscriptionToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var selectedURL: URL?
    @State private var language: NativeVoiceLanguage
    @State private var result: NativeVoiceTranscriptionResult?
    @State private var errorMessage: String?
    @State private var isImporting = false
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        // The canonical `auto` value has no truthful Apple on-device equivalent.
        // Only a declared, non-executing explicit language prefill is adopted.
        let requested = launchParameters["language"].flatMap(NativeVoiceLanguage.init(catalogValue:))
        _language = State(initialValue: requested ?? .en)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                nativeHeader

                ToolFormSection(title: model.text(de: "1. Sprachmemo", en: "1. Voice memo")) {
                    Button { isImporting = true } label: {
                        Label(selectedFileLabel, systemImage: "waveform")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(model.text(
                        de: "Öffnet die Dateiauswahl. Die Erkennung beginnt erst mit der Aktionstaste.",
                        en: "Opens the file picker. Recognition starts only with the action button."
                    ))

                    Text(model.text(
                        de: "Eine von Apple lesbare Audiodatei, höchstens 1 GiB und 5 Minuten. Sie wird geschützt lokal in 1-MiB-Stücken vorbereitet; nicht jedes Dateiformat oder jeder Codec ist auf jedem Gerät lesbar.",
                        en: "One Apple-readable audio file, up to 1 GiB and 5 minutes. It is prepared in protected local 1 MiB chunks; not every file format or codec is readable on every device."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                ToolFormSection(title: model.text(de: "2. Sprache", en: "2. Language")) {
                    Picker(model.text(de: "Gesprochene Sprache", en: "Spoken language"), selection: $language) {
                        ForEach(NativeVoiceLanguage.allCases) { choice in
                            Text(languageName(choice))
                                .tag(choice)
                        }
                    }
                    .pickerStyle(.menu)
                    .accessibilityHint(model.text(
                        de: "Wähle die gesprochene Sprache ausdrücklich. Die App erkennt keine Sprache automatisch.",
                        en: "Choose the spoken language explicitly. The app does not detect language automatically."
                    ))
                    Text(model.text(
                        de: "Die Apple-Erkennung muss für diese Sprache auf diesem Gerät lokal installiert und verfügbar sein. Es gibt keinen Server- oder Netzwerkausweichweg.",
                        en: "Apple recognition for this language must be installed and available locally on this device. There is no server or network fallback."
                    ))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .disabled(isProcessing)

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { transcribe() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "Wird lokal transkribiert …", en: "Transcribing locally …"))
                        }
                    } else {
                        Label(model.text(de: "Lokal transkribieren", en: "Transcribe locally"), systemImage: "text.badge.checkmark")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(selectedURL == nil || isProcessing)
                .accessibilityHint(model.text(
                    de: "Erst diese Taste kann die iOS-Freigabe für die lokale Spracherkennung anfragen.",
                    en: "Only this button may request iOS permission for local speech recognition."
                ))

                if isProcessing {
                    Button(role: .cancel) { cancelProcessing() } label: {
                        Label(model.text(de: "Abbrechen", en: "Cancel"), systemImage: "xmark")
                    }
                    .buttonStyle(.bordered)
                }

                if let result {
                    ResultCard {
                        Text(model.text(de: "TXT bereit", en: "TXT ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(summary(result))
                            .font(.subheadline.monospacedDigit())
                        Text(model.text(
                            de: "Die Vorschau ist zur Schonung der Oberfläche gekürzt; die TXT-Datei enthält das vollständige lokale Ergebnis. Die temporäre Datei wird beim Verlassen entfernt.",
                            en: "The preview is shortened to keep the interface responsive; the TXT file contains the full local result. The temporary file is removed when you leave."
                        ))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        Text(transcriptPreview(result.transcript))
                            .font(.body)
                            .textSelection(.enabled)
                            .accessibilityLabel(model.text(de: "Transkriptvorschau", en: "Transcript preview"))
                        ShareLink(
                            item: VoiceTranscriptArtifact(url: result.url),
                            preview: SharePreview(Text(result.filename))
                        ) {
                            Label(model.text(de: "TXT teilen oder in Dateien sichern", en: "Share or save TXT to Files"), systemImage: "square.and.arrow.up")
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
        .onChange(of: language) { _, _ in invalidateResultAfterOptionChange() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    private var nativeHeader: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
                .font(.largeTitle.bold())
                .accessibilityAddTraits(.isHeader)
            Text(NativeCapabilityRegistry.displayDescription(for: entry).value(languageCode: model.languageCode))
                .font(.body)
                .foregroundStyle(.secondary)
            Label(model.text(de: "Lokal auf diesem Gerät", en: "Local on this device"), systemImage: "lock.shield")
                .font(.subheadline.weight(.medium))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var selectedFileLabel: String {
        selectedURL?.lastPathComponent ?? model.text(de: "Audiodatei aus Dateien wählen", en: "Choose audio from Files")
    }

    private func transcribe() {
        guard let selectedURL else { return }
        cancelProcessing()
        clearResult()
        errorMessage = nil
        isProcessing = true
        let id = UUID()
        activeRequestID = id
        let selectedLanguage = language
        processingTask = Task { @MainActor in
            var pending: NativeVoiceTranscriptionResult?
            var handedOff = false
            defer {
                if !handedOff { pending?.remove() }
                if activeRequestID == id {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeVoiceTranscriptionProcessor.transcribe(
                    sourceURL: selectedURL,
                    language: selectedLanguage
                )
                try Task.checkCancellation()
                guard activeRequestID == id, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == id { errorMessage = errorText(error) }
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
        activeRequestID = nil
        processingTask?.cancel()
        processingTask = nil
        isProcessing = false
    }

    private func clearResult() {
        result?.remove()
        result = nil
    }

    private func summary(_ result: NativeVoiceTranscriptionResult) -> String {
        let duration = result.sourceDurationSeconds.formatted(.number.precision(.fractionLength(1)))
        let bytes = ByteCountFormatter.string(fromByteCount: Int64(result.byteCount), countStyle: .file)
        let name = isGerman ? result.language.germanName : result.language.englishName
        return "\(name) · \(duration) s · \(bytes)"
    }

    private var isGerman: Bool {
        model.languageCode?.lowercased().hasPrefix("de") == true
    }

    private func languageName(_ language: NativeVoiceLanguage) -> String {
        isGerman ? language.germanName : language.englishName
    }

    private func transcriptPreview(_ transcript: String) -> String {
        let maximumCharacters = 8_000
        guard transcript.count > maximumCharacters else { return transcript }
        return String(transcript.prefix(maximumCharacters)) + model.text(
            de: "\n\n[Die Vorschau endet hier. Die TXT-Datei enthält den vollständigen Text.]",
            en: "\n\n[Preview ends here. The TXT file contains the full text.]"
        )
    }

    private func errorText(_ error: Error) -> String {
        guard let error = error as? NativeVoiceTranscriptionError else { return error.localizedDescription }
        switch error {
        case .inputTooLarge:
            return model.text(de: "Die Audiodatei überschreitet die lokale 1-GiB-Grenze.", en: "The audio file exceeds the local 1 GiB limit.")
        case .invalidInput:
            return model.text(de: "Wähle eine reguläre lokale Audiodatei aus Dateien.", en: "Choose a regular local audio file from Files.")
        case .stagingFailed:
            return model.text(de: "Die Audiodatei konnte nicht geschützt lokal vorbereitet werden.", en: "The audio file could not be copied into protected local staging.")
        case .noAudioTrack:
            return model.text(de: "Apple findet in dieser Datei keine lesbare Tonspur.", en: "Apple found no readable audio track in this file.")
        case .invalidDuration:
            return model.text(de: "Die Laufzeit ist ungültig oder länger als 5 Minuten.", en: "The duration is invalid or longer than 5 minutes.")
        case .authorizationDenied:
            return model.text(de: "Die iOS-Freigabe für Spracherkennung wurde abgelehnt.", en: "iOS speech-recognition permission was denied.")
        case .authorizationRestricted:
            return model.text(de: "Die iOS-Spracherkennung ist auf diesem Gerät eingeschränkt.", en: "iOS speech recognition is restricted on this device.")
        case .speechUnavailable:
            return model.text(de: "Die iOS-Spracherkennung ist auf diesem Gerät derzeit nicht verfügbar.", en: "iOS speech recognition is not currently available on this device.")
        case .onDeviceRecognitionUnavailable:
            return model.text(de: "Für diese Sprache ist auf diesem Gerät keine lokale Apple-Erkennung installiert. Es wird nichts hochgeladen.", en: "This language has no installed local Apple recognizer on this device. Nothing is uploaded.")
        case .emptyTranscript:
            return model.text(de: "Die lokale Erkennung hat keinen Text zurückgegeben.", en: "Local recognition returned no text.")
        case .transcriptTooLarge:
            return model.text(de: "Der erkannte Text überschreitet die lokale 1-MiB-Grenze.", en: "The recognized text exceeds the local 1 MiB limit.")
        case .recognitionTimedOut:
            return model.text(de: "Die lokale Erkennung wurde nach dem Sicherheitslimit beendet.", en: "Local recognition was stopped after the safety limit.")
        case .recognitionFailed:
            return model.text(de: "Die lokale Apple-Spracherkennung ist fehlgeschlagen.", en: "Local Apple speech recognition failed.")
        }
    }
}

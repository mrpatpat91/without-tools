import Foundation
import SwiftUI
import WithoutCore

#if os(iOS) && canImport(AVFoundation) && canImport(UIKit)
@preconcurrency import AVFoundation
import Observation
import UIKit

/// A hardware check deliberately has no result file, sharing action, App Intent,
/// or shortcut. Camera and microphone access each begin only after their own
/// visible button is tapped, and stopping the view releases both hardware paths.
struct DeviceCheckToolView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    let entry: ToolCatalogEntry

    @State private var camera = DeviceCameraPreviewController()
    @State private var microphone = DeviceMicrophoneLevelController()
    @State private var keyboardProbe = ""
    @State private var keyboardTestIsActive = false
    @State private var keyboardInputDetected = false
    @FocusState private var keyboardFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters _: [String: String] = [:]) {
        self.entry = entry
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "1. Kamera", en: "1. Camera")) {
                    Text(model.text(
                        de: "Zeigt nach deiner Bestätigung nur eine Live-Vorschau. Es wird kein Foto oder Video aufgenommen oder gespeichert.",
                        en: "Shows a live preview only after you confirm. No photo or video is captured or stored."
                    ))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                    if camera.state == .running {
                        DeviceCameraPreview(session: camera.session)
                            .frame(maxWidth: .infinity)
                            .aspectRatio(4.0 / 3.0, contentMode: .fit)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .accessibilityLabel(model.text(
                                de: "Live-Kameravorschau ohne Aufnahme",
                                en: "Live camera preview without recording"
                            ))
                        Button(role: .cancel) { camera.stop() } label: {
                            Label(model.text(de: "Kameratest beenden", en: "Stop camera test"), systemImage: "video.slash")
                        }
                        .buttonStyle(.bordered)
                    } else {
                        Button { camera.start() } label: {
                            if camera.state == .requestingPermission {
                                HStack {
                                    ProgressView()
                                    Text(model.text(de: "Kamerazugriff wird angefragt …", en: "Requesting camera access …"))
                                }
                            } else {
                                Label(model.text(de: "Live-Vorschau starten", en: "Start live preview"), systemImage: "video")
                            }
                        }
                        .buttonStyle(.bordered)
                        .disabled(camera.state == .requestingPermission)
                        .accessibilityHint(model.text(
                            de: "Fragt erst jetzt nach Kamerazugriff und startet keine Aufnahme.",
                            en: "Requests camera access only now and never starts a recording."
                        ))
                    }
                    hardwareStatus(camera.state, kind: .camera)
                }

                ToolFormSection(title: model.text(de: "2. Mikrofon", en: "2. Microphone")) {
                    Text(model.text(
                        de: "Misst nach deiner Bestätigung nur die momentane Lautstärke. Audio wird weder aufgezeichnet noch gespeichert.",
                        en: "Measures only the momentary level after you confirm. Audio is never recorded or stored."
                    ))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                    ProgressView(value: microphone.level)
                        .tint(.primary)
                        .accessibilityLabel(model.text(de: "Mikrofonpegel", en: "Microphone level"))
                        .accessibilityValue("\(Int((microphone.level * 100).rounded()))%")
                    if microphone.state == .running {
                        Button(role: .cancel) { microphone.stop() } label: {
                            Label(model.text(de: "Mikrofontest beenden", en: "Stop microphone test"), systemImage: "mic.slash")
                        }
                        .buttonStyle(.bordered)
                    } else {
                        Button { microphone.start() } label: {
                            if microphone.state == .requestingPermission {
                                HStack {
                                    ProgressView()
                                    Text(model.text(de: "Mikrofonzugriff wird angefragt …", en: "Requesting microphone access …"))
                                }
                            } else {
                                Label(model.text(de: "Pegeltest starten", en: "Start level test"), systemImage: "mic")
                            }
                        }
                        .buttonStyle(.bordered)
                        .disabled(microphone.state == .requestingPermission)
                        .accessibilityHint(model.text(
                            de: "Fragt erst jetzt nach Mikrofonzugriff. Es wird keine Audiodatei angelegt.",
                            en: "Requests microphone access only now. No audio file is created."
                        ))
                    }
                    hardwareStatus(microphone.state, kind: .microphone)
                }

                ToolFormSection(title: model.text(de: "3. Tastatur", en: "3. Keyboard")) {
                    Text(model.text(
                        de: "Prüft, ob die Tastatur Eingaben an das Feld sendet. Eingegebene Zeichen werden unmittelbar verworfen und nicht angezeigt oder gespeichert.",
                        en: "Checks whether the keyboard sends input to the field. Typed characters are immediately discarded; they are not shown or stored."
                    ))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                    if keyboardTestIsActive {
                        TextField(
                            model.text(de: "Hier eine beliebige Taste drücken", en: "Press any key here"),
                            text: $keyboardProbe
                        )
                        .textFieldStyle(.roundedBorder)
                        .focused($keyboardFocused)
                        .onChange(of: keyboardProbe) { _, value in
                            guard !value.isEmpty else { return }
                            keyboardInputDetected = true
                            keyboardProbe = ""
                        }
                        .onKeyPress(phases: [.down, .repeat]) { _ in
                            keyboardInputDetected = true
                            return .ignored
                        }
                        .accessibilityHint(model.text(
                            de: "Eingegebene Zeichen werden sofort verworfen.",
                            en: "Typed characters are discarded immediately."
                        ))
                        Text(keyboardInputDetected
                            ? model.text(de: "Eingabe erkannt.", en: "Input detected.")
                            : model.text(de: "Warte auf eine Eingabe …", en: "Waiting for input …")
                        )
                        .font(.subheadline.weight(.medium))
                        .accessibilityAddTraits(.isStaticText)
                        Button(role: .cancel) { stopKeyboardTest() } label: {
                            Label(model.text(de: "Tastaturtest beenden", en: "Stop keyboard test"), systemImage: "keyboard.chevron.compact.down")
                        }
                        .buttonStyle(.bordered)
                    } else {
                        Button { startKeyboardTest() } label: {
                            Label(model.text(de: "Tastaturtest starten", en: "Start keyboard test"), systemImage: "keyboard")
                        }
                        .buttonStyle(.bordered)
                        .accessibilityHint(model.text(
                            de: "Aktiviert ein leeres Testfeld. Erst eine Eingabe prüft die Tastatur.",
                            en: "Activates an empty test field. Only an input then tests the keyboard."
                        ))
                    }
                }

                Text(model.text(
                    de: "Diese Diagnose erzeugt keine Datei und hat deshalb keine Export- oder Teilen-Aktion.",
                    en: "This diagnostic creates no file, so there is no export or sharing action."
                ))
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { tearDown() }
        }
        .onDisappear { tearDown() }
    }

    private func startKeyboardTest() {
        keyboardProbe = ""
        keyboardInputDetected = false
        keyboardTestIsActive = true
        Task { @MainActor in keyboardFocused = true }
    }

    private func stopKeyboardTest() {
        keyboardFocused = false
        keyboardProbe = ""
        keyboardTestIsActive = false
        keyboardInputDetected = false
    }

    private func tearDown() {
        camera.stop()
        microphone.stop()
        stopKeyboardTest()
    }

    @ViewBuilder
    private func hardwareStatus(_ state: DeviceCheckHardwareState, kind: DeviceCheckHardwareKind) -> some View {
        let text: String = switch state {
        case .idle:
            model.text(de: "Noch nicht gestartet.", en: "Not started yet.")
        case .requestingPermission:
            model.text(de: "Warte auf deine Berechtigung …", en: "Waiting for your permission …")
        case .running:
            kind == .camera
                ? model.text(de: "Live-Vorschau aktiv. Keine Aufnahme.", en: "Live preview active. No recording.")
                : model.text(de: "Pegeltest aktiv. Keine Aufnahme.", en: "Level test active. No recording.")
        case .denied:
            kind == .camera
                ? model.text(de: "Kamerazugriff wurde nicht erlaubt. Du kannst ihn später in iOS Einstellungen ändern.", en: "Camera access was not allowed. You can change it later in iOS Settings.")
                : model.text(de: "Mikrofonzugriff wurde nicht erlaubt. Du kannst ihn später in iOS Settings ändern.", en: "Microphone access was not allowed. You can change it later in iOS Settings.")
        case .unavailable:
            kind == .camera
                ? model.text(de: "Keine verfügbare Kamera für die Vorschau gefunden.", en: "No camera is available for a preview.")
                : model.text(de: "Kein Mikrofoneingang ist für den Pegeltest verfügbar.", en: "No microphone input is available for the level test.")
        case .failed:
            kind == .camera
                ? model.text(de: "Die Kameravorschau konnte nicht gestartet werden.", en: "The camera preview could not start.")
                : model.text(de: "Der Mikrofonpegeltest konnte nicht gestartet werden.", en: "The microphone level test could not start.")
        }
        Text(text)
            .font(.caption)
            .foregroundStyle(.secondary)
            .accessibilityAddTraits(.isStaticText)
    }
}

private enum DeviceCheckHardwareKind {
    case camera
    case microphone
}

private enum DeviceCheckHardwareState: Equatable {
    case idle
    case requestingPermission
    case running
    case denied
    case unavailable
    case failed
}

@MainActor
@Observable
private final class DeviceCameraPreviewController {
    var state: DeviceCheckHardwareState = .idle
    var session: AVCaptureSession { owner.session }

    private let owner: DeviceCameraSessionOwner
    private var requestID: UUID?

    init() {
        owner = DeviceCameraSessionOwner()
    }

    func start() {
        guard state != .running, state != .requestingPermission else { return }
        let identifier = UUID()
        requestID = identifier
        state = .requestingPermission
        Task { [weak self] in
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            guard let self, self.requestID == identifier else { return }
            guard granted else {
                self.state = .denied
                return
            }
            self.owner.start { [weak self] result in
                Task { @MainActor [weak self] in
                    guard let self, self.requestID == identifier else { return }
                    self.state = switch result {
                    case .running: .running
                    case .unavailable: .unavailable
                    case .failed: .failed
                    }
                }
            }
        }
    }

    func stop() {
        requestID = nil
        owner.stop()
        state = .idle
    }
}

private enum DeviceCameraSessionResult: Sendable {
    case running
    case unavailable
    case failed
}

private final class DeviceCameraSessionOwner: @unchecked Sendable {
    let session = AVCaptureSession()

    private let queue = DispatchQueue(label: "tools.without.devicecheck.camera")
    private var isConfigured = false

    init() {}

    func start(completion: @escaping @Sendable (DeviceCameraSessionResult) -> Void) {
        queue.async { [self] in
            guard configureIfNeeded() else {
                completion(.unavailable)
                return
            }
            guard !session.isRunning else {
                completion(.running)
                return
            }
            session.startRunning()
            completion(session.isRunning ? .running : .failed)
        }
    }

    func stop() {
        queue.async { [self] in
            if session.isRunning { session.stopRunning() }
            session.beginConfiguration()
            for input in session.inputs { session.removeInput(input) }
            session.commitConfiguration()
            isConfigured = false
        }
    }

    private func configureIfNeeded() -> Bool {
        guard !isConfigured else { return true }
        guard let camera = AVCaptureDevice.default(for: .video) else { return false }
        do {
            let input = try AVCaptureDeviceInput(device: camera)
            session.beginConfiguration()
            defer { session.commitConfiguration() }
            session.sessionPreset = .medium
            guard session.canAddInput(input) else { return false }
            session.addInput(input)
            isConfigured = true
            return true
        } catch {
            return false
        }
    }
}

private struct DeviceCameraPreview: UIViewRepresentable {
    let session: AVCaptureSession

    func makeUIView(context _: Context) -> DeviceCameraPreviewView {
        DeviceCameraPreviewView(session: session)
    }

    func updateUIView(_ view: DeviceCameraPreviewView, context _: Context) {
        view.previewLayer.session = session
    }
}

private final class DeviceCameraPreviewView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

    var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

    init(session: AVCaptureSession) {
        super.init(frame: .zero)
        previewLayer.session = session
        previewLayer.videoGravity = .resizeAspectFill
        isAccessibilityElement = true
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }
}

@MainActor
@Observable
private final class DeviceMicrophoneLevelController {
    var state: DeviceCheckHardwareState = .idle
    var level = 0.0

    private var engine: AVAudioEngine?
    private var requestID: UUID?

    func start() {
        guard state != .running, state != .requestingPermission else { return }
        let identifier = UUID()
        requestID = identifier
        state = .requestingPermission
        Task { [weak self] in
            let granted = await AVCaptureDevice.requestAccess(for: .audio)
            guard let self, self.requestID == identifier else { return }
            guard granted else {
                self.state = .denied
                return
            }
            self.beginMonitoring(requestID: identifier)
        }
    }

    func stop() {
        requestID = nil
        releaseResources()
        level = 0
        state = .idle
    }

    private func beginMonitoring(requestID identifier: UUID) {
        do {
            let audioSession = AVAudioSession.sharedInstance()
            try audioSession.setCategory(.record, mode: .measurement, options: [])
            try audioSession.setActive(true)

            let engine = AVAudioEngine()
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else {
                releaseResources()
                state = .unavailable
                return
            }
            self.engine = engine
            input.installTap(onBus: 0, bufferSize: 1_024, format: format) { [weak self] buffer, _ in
                let rms = Self.rootMeanSquare(buffer)
                let value = DeviceCheckMetrics.normalizedLevel(rms: rms)
                Task { @MainActor [weak self] in
                    guard self?.requestID == identifier else { return }
                    self?.level = value
                }
            }
            engine.prepare()
            try engine.start()
            guard requestID == identifier else {
                stop()
                return
            }
            state = .running
        } catch {
            releaseResources()
            level = 0
            state = .failed
        }
    }

    private func releaseResources() {
        if let engine {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
            engine.reset()
        }
        engine = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private nonisolated static func rootMeanSquare(_ buffer: AVAudioPCMBuffer) -> Float {
        guard let samples = buffer.floatChannelData,
              buffer.frameLength > 0 else { return 0 }
        let count = Int(buffer.frameLength)
        let channel = samples[0]
        var sum: Float = 0
        for index in 0..<count {
            let sample = channel[index]
            sum += sample * sample
        }
        return (sum / Float(count)).squareRoot()
    }
}

#else

// The app ships for iOS. This fallback keeps the local macOS type-check target
// honest without pretending that its camera and microphone APIs are available.
struct DeviceCheckToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    init(entry: ToolCatalogEntry, launchParameters _: [String: String] = [:]) {
        self.entry = entry
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                Text(model.text(
                    de: "Der Geräte-Test verwendet auf iPhone und iPad eine explizit gestartete Kamera-Livevorschau, einen Mikrofonpegel und ein Tastatur-Testfeld. Die lokale macOS-Prüfumgebung stellt diese iOS-Hardwareoberfläche nicht bereit.",
                    en: "On iPhone and iPad, Device test uses an explicitly started live camera preview, microphone level and keyboard test field. The local macOS verification environment does not provide this iOS hardware interface."
                ))
                .foregroundStyle(.secondary)
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
    }
}

#endif

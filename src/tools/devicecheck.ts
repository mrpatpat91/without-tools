import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { formatKeyboardEventValue, resolveDeviceFeatureState } from '../utils/device-check'
import type { DeviceFeatureState } from '../utils/device-check'

interface ActiveMicrophone {
  stream: MediaStream
  context: AudioContext
  source: MediaStreamAudioSourceNode
  analyser: AnalyserNode
  samples: Uint8Array<ArrayBuffer>
  frame: number
}

type AudioContextWindow = Window & typeof globalThis & {
  webkitAudioContext?: typeof AudioContext
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    privacy: 'Nothing is recorded, stored or uploaded. Camera and microphone permission is requested only after you press Start.',
    microphone: 'Microphone',
    microphoneStart: 'Start microphone',
    microphoneStop: 'Stop microphone',
    level: 'Live level',
    camera: 'Webcam',
    cameraStart: 'Start webcam',
    cameraStop: 'Stop webcam',
    cameraLabel: 'Local webcam preview',
    keyboard: 'Keyboard',
    keyboardLabel: 'Test field',
    keyboardPrompt: 'Tap here, then press a key',
    lastKey: 'Last key',
    code: 'Code',
    requesting: 'Waiting for browser permission …',
    microphoneActive: 'Microphone active. Audio is analysed only for the live level.',
    microphoneStopped: 'Microphone stopped.',
    cameraActive: 'Webcam active. The video stays on this device.',
    cameraStopped: 'Webcam stopped.',
    insecure: 'This check requires HTTPS or localhost.',
    unsupportedMicrophone: 'Microphone testing is not supported by this browser.',
    unsupportedCamera: 'Webcam testing is not supported by this browser.',
    denied: 'Permission was denied or blocked in the browser settings.',
    noMicrophone: 'No microphone was found.',
    noCamera: 'No webcam was found.',
    unavailable: 'The device is unavailable or already in use.',
    microphoneFailed: 'The microphone could not be started.',
    cameraFailed: 'The webcam could not be started.',
  } : {
    privacy: 'Nichts wird aufgenommen, gespeichert oder hochgeladen. Die Freigabe für Kamera und Mikrofon wird erst nach Start angefragt.',
    microphone: 'Mikrofon',
    microphoneStart: 'Mikrofon starten',
    microphoneStop: 'Mikrofon stoppen',
    level: 'Live-Pegel',
    camera: 'Webcam',
    cameraStart: 'Webcam starten',
    cameraStop: 'Webcam stoppen',
    cameraLabel: 'Lokale Webcam-Vorschau',
    keyboard: 'Tastatur',
    keyboardLabel: 'Testfeld',
    keyboardPrompt: 'Hier tippen, dann Taste drücken',
    lastKey: 'Letzte Taste',
    code: 'Code',
    requesting: 'Warte auf die Freigabe im Browser …',
    microphoneActive: 'Mikrofon aktiv. Der Ton wird nur für den Live-Pegel ausgewertet.',
    microphoneStopped: 'Mikrofon gestoppt.',
    cameraActive: 'Webcam aktiv. Das Bild bleibt auf diesem Gerät.',
    cameraStopped: 'Webcam gestoppt.',
    insecure: 'Diese Prüfung benötigt HTTPS oder localhost.',
    unsupportedMicrophone: 'Der Mikrofon-Test wird von diesem Browser nicht unterstützt.',
    unsupportedCamera: 'Der Webcam-Test wird von diesem Browser nicht unterstützt.',
    denied: 'Die Freigabe wurde abgelehnt oder in den Browser-Einstellungen blockiert.',
    noMicrophone: 'Kein Mikrofon gefunden.',
    noCamera: 'Keine Webcam gefunden.',
    unavailable: 'Das Gerät ist nicht verfügbar oder wird bereits verwendet.',
    microphoneFailed: 'Das Mikrofon konnte nicht gestartet werden.',
    cameraFailed: 'Die Webcam konnte nicht gestartet werden.',
  }

  setTrustedMarkup(root, `
    <p class="devicecheck-note">${copy.privacy}</p>

    <section class="devicecheck-section" id="devicecheck-microphone" aria-labelledby="devicecheck-microphone-title">
      <h2 id="devicecheck-microphone-title">${copy.microphone}</h2>
      <button class="btn" id="devicecheck-microphone-button" type="button">${copy.microphoneStart}</button>
      <div class="frow">
        <span class="fl" id="devicecheck-meter-label">${copy.level}</span>
        <div class="devicecheck-meter" id="devicecheck-meter" role="progressbar" aria-labelledby="devicecheck-meter-label" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div>
      </div>
      <div class="status" id="devicecheck-microphone-status" role="status" aria-live="polite"></div>
    </section>

    <section class="devicecheck-section" id="devicecheck-camera" aria-labelledby="devicecheck-camera-title">
      <h2 id="devicecheck-camera-title">${copy.camera}</h2>
      <button class="btn" id="devicecheck-camera-button" type="button">${copy.cameraStart}</button>
      <video class="devicecheck-video" id="devicecheck-video" aria-label="${copy.cameraLabel}" playsinline muted hidden></video>
      <div class="status" id="devicecheck-camera-status" role="status" aria-live="polite"></div>
    </section>

    <section class="devicecheck-section devicecheck-keyboard" aria-labelledby="devicecheck-keyboard-title">
      <h2 id="devicecheck-keyboard-title">${copy.keyboard}</h2>
      <div class="frow">
        <label class="fl" for="devicecheck-keyboard-input">${copy.keyboardLabel}</label>
        <input id="devicecheck-keyboard-input" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${copy.keyboardPrompt}">
      </div>
      <div id="devicecheck-keyboard-output" role="status" aria-live="polite" aria-atomic="true">
        <div class="kv"><b>${copy.lastKey}</b><span id="devicecheck-key">—</span></div>
        <div class="kv"><b>${copy.code}</b><span id="devicecheck-code">—</span></div>
      </div>
    </section>
  `)

  const microphoneSection = required<HTMLElement>(root, '#devicecheck-microphone')
  const microphoneButton = required<HTMLButtonElement>(root, '#devicecheck-microphone-button')
  const microphoneStatus = required<HTMLElement>(root, '#devicecheck-microphone-status')
  const meter = required<HTMLElement>(root, '#devicecheck-meter')
  const meterFill = required<HTMLElement>(meter, 'span')
  const cameraSection = required<HTMLElement>(root, '#devicecheck-camera')
  const cameraButton = required<HTMLButtonElement>(root, '#devicecheck-camera-button')
  const cameraStatus = required<HTMLElement>(root, '#devicecheck-camera-status')
  const video = required<HTMLVideoElement>(root, '#devicecheck-video')
  const keyboardInput = required<HTMLInputElement>(root, '#devicecheck-keyboard-input')
  const keyboardOutput = required<HTMLElement>(root, '#devicecheck-keyboard-output')
  const keyOutput = required<HTMLElement>(root, '#devicecheck-key')
  const codeOutput = required<HTMLElement>(root, '#devicecheck-code')

  const AudioContextConstructor = getAudioContextConstructor()
  const hasGetUserMedia = typeof navigator.mediaDevices?.getUserMedia === 'function'
  const microphoneSupport = resolveDeviceFeatureState({
    secureContext: window.isSecureContext,
    hasGetUserMedia,
    hasRequiredApi: Boolean(AudioContextConstructor),
  })
  const cameraSupport = resolveDeviceFeatureState({
    secureContext: window.isSecureContext,
    hasGetUserMedia,
  })

  let disposed = false
  let microphoneOperation = 0
  let cameraOperation = 0
  let microphoneStarting = false
  let cameraStarting = false
  let microphone: ActiveMicrophone | null = null
  let pendingAudioContext: AudioContext | null = null
  let cameraStream: MediaStream | null = null

  applyInitialSupport(microphoneSupport, microphoneButton, microphoneStatus, copy.unsupportedMicrophone)
  applyInitialSupport(cameraSupport, cameraButton, cameraStatus, copy.unsupportedCamera)

  microphoneButton.addEventListener('click', () => {
    if (microphone) stopMicrophone(true)
    else if (!microphoneStarting) void startMicrophone()
  })

  cameraButton.addEventListener('click', () => {
    if (cameraStream) stopCamera(true)
    else if (!cameraStarting) void startCamera()
  })

  keyboardInput.addEventListener('keydown', (event) => {
    const value = formatKeyboardEventValue(event, locale)
    keyOutput.textContent = value.key
    codeOutput.textContent = value.code
    if (keyboardOutput.dataset.resultReady !== 'true') keyboardOutput.dataset.resultReady = 'true'
  })
  keyboardInput.addEventListener('input', () => { keyboardInput.value = '' })

  async function startMicrophone(): Promise<void> {
    if (microphoneSupport !== 'available' || !AudioContextConstructor || disposed) return
    const operation = ++microphoneOperation
    microphoneStarting = true
    delete microphoneSection.dataset.resultReady
    microphoneButton.disabled = true
    microphoneSection.setAttribute('aria-busy', 'true')
    setStatus(microphoneStatus, copy.requesting)
    let context: AudioContext | null = null
    let stream: MediaStream | null = null

    try {
      context = new AudioContextConstructor()
      pendingAudioContext = context
      if (context.state === 'suspended') await context.resume().catch(() => undefined)
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (disposed || operation !== microphoneOperation) {
        stopTracks(stream)
        await context.close().catch(() => undefined)
        return
      }
      if (context.state === 'suspended') await context.resume()
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = .75
      source.connect(analyser)
      const active: ActiveMicrophone = {
        stream,
        context,
        source,
        analyser,
        samples: new Uint8Array(analyser.fftSize),
        frame: 0,
      }
      microphone = active
      pendingAudioContext = null
      microphoneButton.textContent = copy.microphoneStop
      setStatus(microphoneStatus, copy.microphoneActive)
      microphoneSection.dataset.resultReady = 'true'
      updateMeter(active)
    } catch (error) {
      if (stream) stopTracks(stream)
      if (context) await context.close().catch(() => undefined)
      if (!disposed && operation === microphoneOperation) {
        setStatus(microphoneStatus, mediaErrorMessage(error, 'microphone'), true)
        microphoneSection.dataset.resultReady = 'true'
      }
    } finally {
      if (pendingAudioContext === context) pendingAudioContext = null
      if (!disposed && operation === microphoneOperation) {
        microphoneStarting = false
        microphoneButton.disabled = false
        microphoneSection.setAttribute('aria-busy', 'false')
      }
    }
  }

  function updateMeter(active: ActiveMicrophone): void {
    if (disposed || microphone !== active) return
    active.analyser.getByteTimeDomainData(active.samples)
    let energy = 0
    for (const sample of active.samples) {
      const value = (sample - 128) / 128
      energy += value * value
    }
    const rms = Math.sqrt(energy / active.samples.length)
    const level = Math.min(100, Math.round(rms * 300))
    meterFill.style.setProperty('--devicecheck-meter-level', `${level}%`)
    meter.setAttribute('aria-valuenow', String(level))
    active.frame = window.requestAnimationFrame(() => updateMeter(active))
  }

  function stopMicrophone(announce: boolean): void {
    microphoneOperation += 1
    microphoneStarting = false
    const active = microphone
    microphone = null
    if (active) {
      window.cancelAnimationFrame(active.frame)
      active.source.disconnect()
      active.analyser.disconnect()
      stopTracks(active.stream)
      void active.context.close().catch(() => undefined)
    }
    if (pendingAudioContext) {
      void pendingAudioContext.close().catch(() => undefined)
      pendingAudioContext = null
    }
    meterFill.style.setProperty('--devicecheck-meter-level', '0%')
    meter.setAttribute('aria-valuenow', '0')
    microphoneButton.textContent = copy.microphoneStart
    microphoneButton.disabled = microphoneSupport !== 'available'
    microphoneSection.setAttribute('aria-busy', 'false')
    if (announce) setStatus(microphoneStatus, copy.microphoneStopped)
  }

  async function startCamera(): Promise<void> {
    if (cameraSupport !== 'available' || disposed) return
    const operation = ++cameraOperation
    cameraStarting = true
    delete cameraSection.dataset.resultReady
    cameraButton.disabled = true
    cameraSection.setAttribute('aria-busy', 'true')
    setStatus(cameraStatus, copy.requesting)
    let stream: MediaStream | null = null

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'user' } },
      })
      if (disposed || operation !== cameraOperation) {
        stopTracks(stream)
        return
      }
      cameraStream = stream
      video.srcObject = stream
      video.hidden = false
      await video.play()
      if (disposed || operation !== cameraOperation) {
        stopCamera(false)
        return
      }
      cameraButton.textContent = copy.cameraStop
      setStatus(cameraStatus, copy.cameraActive)
      cameraSection.dataset.resultReady = 'true'
    } catch (error) {
      if (stream) stopTracks(stream)
      cameraStream = null
      resetVideo(video)
      if (!disposed && operation === cameraOperation) {
        setStatus(cameraStatus, mediaErrorMessage(error, 'camera'), true)
        cameraSection.dataset.resultReady = 'true'
      }
    } finally {
      if (!disposed && operation === cameraOperation) {
        cameraStarting = false
        cameraButton.disabled = false
        cameraSection.setAttribute('aria-busy', 'false')
      }
    }
  }

  function stopCamera(announce: boolean): void {
    cameraOperation += 1
    cameraStarting = false
    if (cameraStream) stopTracks(cameraStream)
    cameraStream = null
    resetVideo(video)
    cameraButton.textContent = copy.cameraStart
    cameraButton.disabled = cameraSupport !== 'available'
    cameraSection.setAttribute('aria-busy', 'false')
    if (announce) setStatus(cameraStatus, copy.cameraStopped)
  }

  function applyInitialSupport(
    state: DeviceFeatureState,
    button: HTMLButtonElement,
    status: HTMLElement,
    unsupported: string,
  ): void {
    button.disabled = state !== 'available'
    if (state === 'insecure') setStatus(status, copy.insecure, true)
    else if (state === 'unsupported') setStatus(status, unsupported, true)
  }

  function mediaErrorMessage(error: unknown, kind: 'microphone' | 'camera'): string {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') return copy.denied
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return kind === 'camera' ? copy.noCamera : copy.noMicrophone
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return copy.unavailable
    return kind === 'camera' ? copy.cameraFailed : copy.microphoneFailed
  }

  return () => {
    disposed = true
    stopMicrophone(false)
    stopCamera(false)
  }
}

function getAudioContextConstructor(): typeof AudioContext | null {
  const target = window as AudioContextWindow
  return target.AudioContext ?? target.webkitAudioContext ?? null
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

function resetVideo(video: HTMLVideoElement): void {
  video.pause()
  video.srcObject = null
  video.removeAttribute('src')
  video.hidden = true
  video.load()
}

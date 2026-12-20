import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderResults } from '../utils/files'
import {
  SCREEN_RECORDING_MAX_DURATION_MS,
  createRecordingTimer,
  formatRecordingDuration,
  isIosOrIpadOs,
  preferredScreenRecordingMime,
  screenRecordingLimit,
  screenRecordingName,
  type ScreenRecordingLimit,
} from '../utils/screen-record'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    audio: 'Include system or tab audio when the browser offers it',
    mic: 'Include microphone voiceover',
    start: 'Start screen recording',
    pause: 'Pause',
    resume: 'Resume',
    stop: 'Stop recording',
    duration: 'Recording time',
    unsupported: 'Screen recording is not available in this browser.',
    iosTipHeading: 'Tip for iPhone & iPad',
    iosTip: 'Safari on iOS and iPadOS does not support web screen capture (getDisplayMedia). Use the built-in screen recording in Control Center instead: swipe down from the top-right corner, tap the Screen Recording button, or press and hold it to include microphone audio.',
    choosing: 'Choose a screen, window or tab in the browser dialog …',
    choosingMic: 'Requesting microphone access for voiceover …',
    recording: 'Recording locally …',
    paused: 'Recording paused.',
    denied: 'Screen sharing was cancelled or not permitted.',
    micDenied: 'Microphone permission was denied. Uncheck microphone voiceover or allow access to record.',
    failed: 'The recording could not be created.',
    done: 'Recording ready.',
    sizeLimit: 'The recording stopped at the 256 MB local memory limit.',
    durationLimit: 'The recording stopped at the 30-minute limit.',
    preview: 'Local preview of the shared screen',
    note: 'Nothing is uploaded. The browser decides which screens and audio sources can be shared. Recording stops automatically after 30 minutes or before it exceeds 256 MB in memory.',
  } : {
    audio: 'System- oder Tab-Ton einbeziehen, wenn der Browser ihn anbietet',
    mic: 'Mikrofon-Kommentar (Voiceover) aufnehmen',
    start: 'Bildschirmaufnahme starten',
    pause: 'Pausieren',
    resume: 'Fortsetzen',
    stop: 'Aufnahme beenden',
    duration: 'Aufnahmezeit',
    unsupported: 'Bildschirmaufnahme ist in diesem Browser nicht verfügbar.',
    iosTipHeading: 'Tipp für iPhone & iPad',
    iosTip: 'Safari auf iOS und iPadOS unterstützt keine Web-Bildschirmaufnahme (getDisplayMedia). Nutze stattdessen die integrierte Bildschirmaufnahme im Kontrollzentrum: von oben rechts nach unten wischen und auf das Aufnahme-Symbol tippen (für Mikrofon-Ton lange gedrückt halten).',
    choosing: 'Bildschirm, Fenster oder Tab im Browserdialog wählen …',
    choosingMic: 'Mikrofonzugriff für Voiceover anfragen …',
    recording: 'Nimmt lokal auf …',
    paused: 'Aufnahme pausiert.',
    denied: 'Bildschirmfreigabe wurde abgebrochen oder nicht erlaubt.',
    micDenied: 'Mikrofonzugriff wurde nicht erlaubt. Deaktiviere Voiceover oder erlaube das Mikrofon.',
    failed: 'Die Aufnahme konnte nicht erstellt werden.',
    done: 'Aufnahme ist bereit.',
    sizeLimit: 'Die Aufnahme wurde an der lokalen Speichergrenze von 256 MB beendet.',
    durationLimit: 'Die Aufnahme wurde nach 30 Minuten beendet.',
    preview: 'Lokale Vorschau des geteilten Bildschirms',
    note: 'Nichts wird hochgeladen. Der Browser entscheidet, welche Bildschirme und Tonquellen geteilt werden können. Die Aufnahme endet automatisch nach 30 Minuten oder bevor sie im Speicher 256 MB überschreitet.',
  }

  const onIos = isIosOrIpadOs(
    navigator.userAgent,
    navigator.platform,
    navigator.maxTouchPoints ?? 0,
  )

  setTrustedMarkup(root, `
    <div class="frow">
      <label class="check-label"><input id="screenrecord-audio" type="checkbox"><span>${copy.audio}</span></label>
    </div>
    <div class="frow">
      <label class="check-label"><input id="screenrecord-mic" type="checkbox"><span>${copy.mic}</span></label>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="legal-placeholder" id="screenrecord-ios-tip" hidden>
      <p class="lbl">${copy.iosTipHeading}</p>
      <p>${copy.iosTip}</p>
    </div>
    <div class="kv" id="screenrecord-timer-row" hidden>
      <b>${copy.duration}</b>
      <span id="screenrecord-timer">00:00</span>
    </div>
    <video class="screenrecord-preview" id="screenrecord-preview" muted playsinline hidden aria-label="${copy.preview}"></video>
    <div class="btn-row">
      <button class="btn" id="screenrecord-start" type="button">${copy.start}</button>
      <button class="btn ghost" id="screenrecord-pause" type="button" disabled>${copy.pause}</button>
      <button class="btn ghost" id="screenrecord-resume" type="button" disabled>${copy.resume}</button>
      <button class="btn ghost" id="screenrecord-stop" type="button" disabled>${copy.stop}</button>
    </div>
    <div class="status" id="screenrecord-status" role="status"></div>
    <div class="result" id="screenrecord-result"></div>
  `)

  const audio = required<HTMLInputElement>(root, '#screenrecord-audio')
  const mic = required<HTMLInputElement>(root, '#screenrecord-mic')
  const iosTip = required<HTMLElement>(root, '#screenrecord-ios-tip')
  const timerRow = required<HTMLElement>(root, '#screenrecord-timer-row')
  const timerReadout = required<HTMLElement>(root, '#screenrecord-timer')
  const preview = required<HTMLVideoElement>(root, '#screenrecord-preview')
  const start = required<HTMLButtonElement>(root, '#screenrecord-start')
  const pause = required<HTMLButtonElement>(root, '#screenrecord-pause')
  const resume = required<HTMLButtonElement>(root, '#screenrecord-resume')
  const stop = required<HTMLButtonElement>(root, '#screenrecord-stop')
  const status = required<HTMLElement>(root, '#screenrecord-status')
  const result = required<HTMLElement>(root, '#screenrecord-result')

  let displayStream: MediaStream | null = null
  let micStream: MediaStream | null = null
  let recordedStream: MediaStream | null = null
  let audioContext: AudioContext | null = null
  let recorder: MediaRecorder | null = null
  let chunks: Blob[] = []
  let chunkBytes = 0
  let durationTimer: ReturnType<typeof setTimeout> | null = null
  let tickerInterval: ReturnType<typeof setInterval> | null = null
  let automaticLimit: ScreenRecordingLimit | null = null
  let disposed = false
  const timer = createRecordingTimer()

  audio.checked = contextBooleanParameter(params.include_audio)
  mic.checked = contextBooleanParameter(params.include_mic)

  const mediaDevices = navigator.mediaDevices as (MediaDevices & {
    getDisplayMedia?: (constraints?: DisplayMediaStreamOptions) => Promise<MediaStream>
  }) | undefined
  if (!mediaDevices?.getDisplayMedia || !('MediaRecorder' in window)) {
    start.disabled = true
    audio.disabled = true
    mic.disabled = true
    if (onIos) iosTip.hidden = false
    setStatus(status, onIos ? `${copy.unsupported} ${copy.iosTipHeading}` : copy.unsupported, true)
  } else if (onIos) {
    iosTip.hidden = false
  }

  start.addEventListener('click', async () => {
    if (!mediaDevices?.getDisplayMedia || recorder) return
    clearResults(result)
    setStatus(status, copy.choosing)
    start.disabled = true
    audio.disabled = true
    mic.disabled = true
    let micPermissionFailed = false
    try {
      const selectedDisplay = await mediaDevices.getDisplayMedia({ video: true, audio: audio.checked })
      if (disposed) {
        stopStreamTracks(selectedDisplay)
        return
      }
      displayStream = selectedDisplay

      let selectedMic: MediaStream | null = null
      if (mic.checked) {
        if (!mediaDevices.getUserMedia) {
          micPermissionFailed = true
          throw new DOMException('Microphone capture unavailable.', 'NotSupportedError')
        }
        setStatus(status, copy.choosingMic)
        try {
          selectedMic = await mediaDevices.getUserMedia({ audio: true, video: false })
        } catch (micError) {
          micPermissionFailed = true
          throw micError
        }
        if (disposed) {
          stopStreamTracks(selectedMic)
          releaseStreams()
          return
        }
        micStream = selectedMic
      }

      const combined = await buildRecordedStream(selectedDisplay, selectedMic)
      if (disposed) {
        stopStreamTracks(combined.stream)
        if (combined.audioContext) void combined.audioContext.close().catch(() => {})
        releaseStreams()
        return
      }
      recordedStream = combined.stream
      audioContext = combined.audioContext

      preview.srcObject = selectedDisplay
      preview.hidden = false
      void preview.play().catch(() => {})
      chunks = []
      chunkBytes = 0
      automaticLimit = null
      const mimeType = preferredScreenRecordingMime((mime) => MediaRecorder.isTypeSupported(mime))
      recorder = mimeType ? new MediaRecorder(recordedStream, { mimeType }) : new MediaRecorder(recordedStream)
      recorder.addEventListener('dataavailable', handleData)
      recorder.addEventListener('stop', handleStop, { once: true })
      selectedDisplay.getVideoTracks()[0]?.addEventListener('ended', stopRecording, { once: true })
      recorder.start(1_000)

      timer.start(performance.now())
      timerRow.hidden = false
      updateTimerDisplay()
      startTicker()
      scheduleDurationLimit()

      pause.disabled = typeof recorder.pause !== 'function'
      resume.disabled = true
      stop.disabled = false
      setStatus(status, copy.recording)
    } catch (error) {
      const failedRecorder = recorder
      if (failedRecorder && failedRecorder.state !== 'inactive') failedRecorder.stop()
      failedRecorder?.removeEventListener('dataavailable', handleData)
      failedRecorder?.removeEventListener('stop', handleStop)
      recorder = null
      chunks = []
      chunkBytes = 0
      automaticLimit = null
      timer.reset()
      releaseStreams()
      start.disabled = false
      audio.disabled = false
      mic.disabled = false
      pause.disabled = true
      resume.disabled = true
      stop.disabled = true
      const isDenied = error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name)
      const message = micPermissionFailed ? copy.micDenied : isDenied ? copy.denied : copy.failed
      setStatus(status, message, true)
    }
  })

  pause.addEventListener('click', () => {
    if (!recorder || recorder.state !== 'recording' || typeof recorder.pause !== 'function') return
    recorder.pause()
    timer.pause(performance.now())
    clearDurationTimer()
    clearTicker()
    updateTimerDisplay()
    pause.disabled = true
    resume.disabled = false
    setStatus(status, copy.paused)
  })

  resume.addEventListener('click', () => {
    if (!recorder || recorder.state !== 'paused' || typeof recorder.resume !== 'function') return
    recorder.resume()
    timer.resume(performance.now())
    updateTimerDisplay()
    startTicker()
    scheduleDurationLimit()
    pause.disabled = false
    resume.disabled = true
    setStatus(status, copy.recording)
  })

  stop.addEventListener('click', stopRecording)

  function handleData(event: BlobEvent): void {
    if (event.data.size < 1 || automaticLimit === 'size') return
    const limit = screenRecordingLimit(chunkBytes, event.data.size, timer.elapsed(performance.now()))
    if (limit) {
      automaticLimit = limit
      stopRecording()
      return
    }
    chunks.push(event.data)
    chunkBytes += event.data.size
  }

  function stopRecording(): void {
    pause.disabled = true
    resume.disabled = true
    stop.disabled = true
    clearDurationTimer()
    clearTicker()
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    else releaseStreams()
  }

  function handleStop(): void {
    const finishedRecorder = recorder
    const mime = finishedRecorder?.mimeType || chunks.find(({ type }) => type)?.type || 'video/webm'
    const blob = new Blob(chunks, { type: mime })
    recorder?.removeEventListener('dataavailable', handleData)
    recorder = null
    chunks = []
    chunkBytes = 0
    timer.reset()
    releaseStreams()
    if (!disposed && blob.size > 0) {
      renderResults(result, [{ blob, name: screenRecordingName(new Date(), blob.type || mime, locale), description: fmtKB(blob.size) }])
      setStatus(status, automaticLimit === 'size' ? copy.sizeLimit : automaticLimit === 'duration' ? copy.durationLimit : copy.done)
    } else if (!disposed) {
      setStatus(status, copy.failed, true)
    }
    if (!disposed) {
      start.disabled = false
      audio.disabled = false
      mic.disabled = false
      pause.disabled = true
      resume.disabled = true
      stop.disabled = true
    }
  }

  function scheduleDurationLimit(): void {
    clearDurationTimer()
    const remainingMs = timer.remaining(performance.now(), SCREEN_RECORDING_MAX_DURATION_MS)
    if (remainingMs <= 0) {
      automaticLimit = 'duration'
      stopRecording()
      return
    }
    durationTimer = setTimeout(() => {
      automaticLimit = 'duration'
      stopRecording()
    }, remainingMs)
  }

  function startTicker(): void {
    clearTicker()
    tickerInterval = setInterval(updateTimerDisplay, 250)
  }

  function updateTimerDisplay(): void {
    timerReadout.textContent = formatRecordingDuration(timer.elapsed(performance.now()))
  }

  function releaseStreams(): void {
    clearDurationTimer()
    clearTicker()
    stopStreamTracks(recordedStream)
    stopStreamTracks(displayStream)
    stopStreamTracks(micStream)
    recordedStream = null
    displayStream = null
    micStream = null
    if (audioContext) {
      void audioContext.close().catch(() => {})
      audioContext = null
    }
    preview.pause()
    preview.srcObject = null
    preview.hidden = true
    timerRow.hidden = true
    timerReadout.textContent = '00:00'
  }

  function clearDurationTimer(): void {
    if (durationTimer !== null) clearTimeout(durationTimer)
    durationTimer = null
  }

  function clearTicker(): void {
    if (tickerInterval !== null) clearInterval(tickerInterval)
    tickerInterval = null
  }

  return () => {
    disposed = true
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    recorder?.removeEventListener('dataavailable', handleData)
    recorder = null
    chunks = []
    timer.reset()
    releaseStreams()
    clearResults(result)
  }
}

async function buildRecordedStream(
  displayStream: MediaStream,
  micStream: MediaStream | null,
): Promise<{ stream: MediaStream; audioContext: AudioContext | null }> {
  const videoTracks = displayStream.getVideoTracks()
  const displayAudioTracks = displayStream.getAudioTracks()
  const micAudioTracks = micStream?.getAudioTracks() ?? []

  if (displayAudioTracks.length > 0 && micAudioTracks.length > 0) {
    const AudioContextCtor = window.AudioContext
      ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (AudioContextCtor) {
      const ctx = new AudioContextCtor()
      if (ctx.state === 'suspended') await ctx.resume()
      const destination = ctx.createMediaStreamDestination()
      const displaySource = ctx.createMediaStreamSource(new MediaStream(displayAudioTracks))
      const micSource = ctx.createMediaStreamSource(new MediaStream(micAudioTracks))
      displaySource.connect(destination)
      micSource.connect(destination)
      return {
        stream: new MediaStream([...videoTracks, ...destination.stream.getAudioTracks()]),
        audioContext: ctx,
      }
    }
  }

  if (micAudioTracks.length > 0 && displayAudioTracks.length === 0) {
    return {
      stream: new MediaStream([...videoTracks, ...micAudioTracks]),
      audioContext: null,
    }
  }

  return { stream: displayStream, audioContext: null }
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return
  for (const track of stream.getTracks()) track.stop()
}

function contextBooleanParameter(value: unknown): boolean {
  return value === true || value === 'true' || value === '1'
}

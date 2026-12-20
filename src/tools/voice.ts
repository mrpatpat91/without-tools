import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, renderFileList, replaceExtension } from '../utils/files'
import {
  VOICE_LANGUAGES,
  VOICE_LONG_MAX_SECONDS,
  VOICE_MAX_COMPRESSED_BYTES,
  VOICE_MAX_WAV_BYTES,
  VOICE_TINY_MODEL,
  VoiceInputError,
  decodeBrowserVoiceAudio,
  decodeVoiceWavToMono16k,
  formatVoiceBinarySize,
  formatVoiceMebibytes,
  isVoiceLanguage,
  supportsBrowserVoiceDecode,
  supportsLocalVoiceRuntime,
  transcriptText,
  validateVoiceInput,
  voiceInputAcceptAttribute,
  type VoiceInputKind,
  type VoiceLanguage,
} from '../utils/voice'
import { formatSrt, formatVtt, transcribeVoiceChunked } from '../utils/voice-chunked'
import { VoiceWorkerError } from '../utils/voice-worker'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copyLocale = english ? 'en' : 'de'
  const compressedLimit = formatVoiceMebibytes(VOICE_MAX_COMPRESSED_BYTES, copyLocale)
  const wavLimit = formatVoiceBinarySize(VOICE_MAX_WAV_BYTES, copyLocale)
  const modelLimit = formatVoiceMebibytes(VOICE_TINY_MODEL.bytes, copyLocale)
  const maxMinutes = Math.round(VOICE_LONG_MAX_SECONDS / 60)
  const legacyBaseRequested = params.model === 'base'
  const copy = english ? {
    choose: 'Choose an audio file',
    formats: `WAV up to ${wavLimit} · MP3, M4A, AAC, OGG, Opus or WebM up to ${compressedLimit}`,
    record: 'Record from microphone',
    stopRecord: 'Stop recording',
    recording: (secs: number) => `Recording locally … ${formatDuration(secs)}`,
    recordedReady: (secs: number) => `Microphone recording ready (${formatDuration(secs)}). Press “Transcribe locally”.`,
    micUnavailable: 'Microphone recording is not available in this browser.',
    micDenied: 'Microphone permission was denied or no microphone was found.',
    language: 'Recognition language',
    run: 'Transcribe locally',
    cancel: 'Cancel',
    preparingWav: 'Reading WAV locally in small chunks …',
    preparingAudio: 'Decoding audio locally in this browser …',
    runtime: 'Preparing the local speech runtime …',
    modelDownload: 'Loading the local Tiny speech model …',
    modelInit: 'Starting the local speech model …',
    transcribing: (progress?: number, chunkIndex?: number, totalChunks?: number) => {
      const part = totalChunks && totalChunks > 1 && chunkIndex !== undefined ? ` (part ${chunkIndex + 1}/${totalChunks})` : ''
      return progress === undefined ? `Transcribing locally${part} …` : `Transcribing locally${part} … ${Math.round(progress * 100)} %`
    },
    cancelling: 'Stopping local transcription …',
    cancelled: 'Local transcription cancelled. No text was kept.',
    done: 'Local transcription complete.',
    empty: 'No speech was recognized.',
    result: 'Transcription',
    detectedLanguage: (language: string) => language ? `Detected language: ${language}` : 'Language could not be detected.',
    copy: 'Copy',
    copied: 'Text copied.',
    selected: 'Text selected. Please copy it.',
    saveTxt: 'Save as TXT',
    saveSrt: 'Save as SRT',
    saveVtt: 'Save as VTT',
    privacy: 'Nothing is uploaded. The Tiny model, microphone recording, audio decoding and transcription stay in this browser.',
    limits: `Up to ${maxMinutes} minutes via 30-second overlapping local chunks. WAV is read incrementally (up to ${wavLimit}); browser-decoded formats are limited to ${compressedLimit}.`,
    license: `whisper.cpp and OpenAI Whisper Tiny model · MIT · ${modelLimit} model download on first use`,
    legacyBase: 'The Base selection from this old URL is ignored. This tool always uses the local Tiny model.',
    unsupportedBrowser: 'This browser can still read supported WAV files, but it cannot decode compressed audio locally.',
    unsupportedRuntime: 'This browser does not support the required local WebAssembly SIMD worker. No audio or model will be loaded.',
    errors: {
      'empty-input': 'The selected file is empty.',
      'unsupported-input': 'Choose WAV, MP3, M4A, AAC, OGG, Opus or WebM audio.',
      'compressed-too-large': `Compressed browser-decoded audio is limited to ${compressedLimit}.`,
      'wav-too-large': `WAV input is limited to ${wavLimit}.`,
      'malformed-wav': 'This WAV file is malformed or does not contain a complete RIFF/WAVE stream.',
      'unsupported-wav': 'Only PCM 16-bit or Float32 mono/stereo WAV files are supported.',
      'wav-header-too-large': 'This WAV header is unusually large and is not supported.',
      'wav-stream-chunk-too-large': 'This WAV stream delivered an unexpectedly large chunk and was stopped safely.',
      'duration-limit': `Audio is limited to ${maxMinutes} minutes.`,
      'pcm-limit': 'The decoded local audio exceeds the safe memory limit.',
      'decoder-unavailable': 'This browser cannot decode this audio locally.',
      'decoder-failed': 'This browser could not decode the selected audio.',
      'metadata-timeout': 'This browser took too long to read the audio metadata.',
      'read-timeout': 'This browser took too long to read the selected compressed audio.',
      'decode-timeout': 'This browser took too long to decode the selected audio.',
      'aborted': 'Local transcription cancelled. No text was kept.',
      worker: 'The local speech runtime could not complete. Try a shorter or clearer recording.',
    },
  } : {
    choose: 'Audiodatei auswählen',
    formats: `WAV bis ${wavLimit} · MP3, M4A, AAC, OGG, Opus oder WebM bis ${compressedLimit}`,
    record: 'Mit Mikrofon aufnehmen',
    stopRecord: 'Aufnahme stoppen',
    recording: (secs: number) => `Lokal aufnehmen … ${formatDuration(secs)}`,
    recordedReady: (secs: number) => `Mikrofonaufnahme bereit (${formatDuration(secs)}). Klicke auf „Lokal transkribieren“.`,
    micUnavailable: 'Mikrofonaufnahme wird in diesem Browser nicht unterstützt.',
    micDenied: 'Mikrofonzugriff wurde verweigert oder es wurde kein Mikrofon gefunden.',
    language: 'Sprache der Erkennung',
    run: 'Lokal transkribieren',
    cancel: 'Abbrechen',
    preparingWav: 'Lese WAV lokal in kleinen Abschnitten …',
    preparingAudio: 'Dekodiere Audio lokal in diesem Browser …',
    runtime: 'Bereite die lokale Sprachlaufzeit vor …',
    modelDownload: 'Lade das lokale Tiny-Sprachmodell …',
    modelInit: 'Starte das lokale Sprachmodell …',
    transcribing: (progress?: number, chunkIndex?: number, totalChunks?: number) => {
      const part = totalChunks && totalChunks > 1 && chunkIndex !== undefined ? ` (Abschnitt ${chunkIndex + 1}/${totalChunks})` : ''
      return progress === undefined ? `Transkribiere lokal${part} …` : `Transkribiere lokal${part} … ${Math.round(progress * 100)} %`
    },
    cancelling: 'Stoppe lokale Transkription …',
    cancelled: 'Lokale Transkription abgebrochen. Es wurde kein Text behalten.',
    done: 'Lokale Transkription fertig.',
    empty: 'Es wurde keine Sprache erkannt.',
    result: 'Transkription',
    detectedLanguage: (language: string) => language ? `Erkannte Sprache: ${language}` : 'Sprache konnte nicht erkannt werden.',
    copy: 'Kopieren',
    copied: 'Text kopiert.',
    selected: 'Text ist ausgewählt. Bitte kopieren.',
    saveTxt: 'Als TXT sichern',
    saveSrt: 'Als SRT sichern',
    saveVtt: 'Als VTT sichern',
    privacy: 'Nichts wird hochgeladen. Tiny-Modell, Mikrofonaufnahme, Audiodekodierung und Transkription bleiben in diesem Browser.',
    limits: `Bis zu ${maxMinutes} Minuten über überlappende 30-Sekunden-Abschnitte. WAV wird schrittweise gelesen (bis ${wavLimit}); browserdekodierte Formate sind auf ${compressedLimit} begrenzt.`,
    license: `whisper.cpp und OpenAI Whisper Tiny-Modell · MIT · ${modelLimit} Modelldownload bei erster Nutzung`,
    legacyBase: 'Die Base-Auswahl aus dieser alten URL wird ignoriert. Dieses Werkzeug verwendet immer das lokale Tiny-Modell.',
    unsupportedBrowser: 'Dieser Browser kann weiterhin unterstützte WAV-Dateien lesen, aber keine komprimierten Audiodateien lokal dekodieren.',
    unsupportedRuntime: 'Dieser Browser unterstützt den benötigten lokalen WebAssembly-SIMD-Worker nicht. Es werden weder Audio noch Modell geladen.',
    errors: {
      'empty-input': 'Die gewählte Datei ist leer.',
      'unsupported-input': 'Bitte WAV-, MP3-, M4A-, AAC-, OGG-, Opus- oder WebM-Audio wählen.',
      'compressed-too-large': `Komprimiertes, browserdekodiertes Audio ist auf ${compressedLimit} begrenzt.`,
      'wav-too-large': `WAV-Eingaben sind auf ${wavLimit} begrenzt.`,
      'malformed-wav': 'Diese WAV-Datei ist fehlerhaft oder enthält keinen vollständigen RIFF/WAVE-Datenstrom.',
      'unsupported-wav': 'Unterstützt werden nur PCM-16-Bit- oder Float32-WAV-Dateien mit Mono oder Stereo.',
      'wav-header-too-large': 'Dieser WAV-Header ist ungewöhnlich groß und wird nicht unterstützt.',
      'wav-stream-chunk-too-large': 'Dieser WAV-Datenstrom hat einen unerwartet großen Abschnitt geliefert und wurde sicher gestoppt.',
      'duration-limit': `Audio ist auf ${maxMinutes} Minuten begrenzt.`,
      'pcm-limit': 'Das dekodierte lokale Audio überschreitet die sichere Speichergrenze.',
      'decoder-unavailable': 'Dieser Browser kann dieses Audio nicht lokal dekodieren.',
      'decoder-failed': 'Dieser Browser konnte die gewählte Audiodatei nicht dekodieren.',
      'metadata-timeout': 'Dieser Browser hat zu lange gebraucht, um die Audio-Metadaten zu lesen.',
      'read-timeout': 'Dieser Browser hat zu lange gebraucht, um das gewählte komprimierte Audio zu lesen.',
      'decode-timeout': 'Dieser Browser hat zu lange gebraucht, um die gewählte Audiodatei zu dekodieren.',
      'aborted': 'Lokale Transkription abgebrochen. Es wurde kein Text behalten.',
      worker: 'Die lokale Sprachlaufzeit konnte nicht fertig werden. Bitte eine kürzere oder deutlichere Aufnahme versuchen.',
    },
  }
  const languageOptions = VOICE_LANGUAGES.map((value) => `<option value="${value}">${languageLabel(value, english)}</option>`).join('')
  const micSupported = typeof navigator !== 'undefined'
    && typeof navigator.mediaDevices?.getUserMedia === 'function'
    && typeof MediaRecorder !== 'undefined'
  setTrustedMarkup(root, `
    <label class="drop" for="voice-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="voice-file" type="file" accept="${voiceInputAcceptAttribute()}">
    <div class="btn-row">
      <button class="btn ghost" id="voice-mic" type="button"${micSupported ? '' : ' hidden'}>${copy.record}</button>
    </div>
    <div class="filelist" id="voice-list"></div>
    <div class="voice-options">
      <div class="frow"><label class="fl" for="voice-language">${copy.language}</label><select id="voice-language">${languageOptions}</select></div>
    </div>
    <div class="btn-row"><button class="btn" id="voice-go" type="button" disabled>${copy.run}</button><button class="btn ghost" id="voice-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="voice-status" role="status" aria-live="polite"></div>
    <section class="voice-output" id="voice-output" hidden aria-labelledby="voice-output-label">
      <div class="frow"><label class="fl" id="voice-output-label" for="voice-text">${copy.result}</label><textarea id="voice-text" readonly spellcheck="true"></textarea></div>
      <p class="voice-result-meta" id="voice-meta"></p>
      <div class="btn-row" id="voice-actions"><button class="btn ghost" id="voice-copy" type="button">${copy.copy}</button></div>
    </section>
    ${legacyBaseRequested ? `<p class="license-note" id="voice-legacy-model-note" role="note">${copy.legacyBase}</p>` : ''}
    <p class="voice-note">${copy.privacy}</p>
    <p class="license-note">${copy.limits}</p>
    <p class="license-note">${copy.license}</p>
  `)

  const input = required<HTMLInputElement>(root, '#voice-file')
  const micButton = required<HTMLButtonElement>(root, '#voice-mic')
  const list = required<HTMLElement>(root, '#voice-list')
  const language = required<HTMLSelectElement>(root, '#voice-language')
  const button = required<HTMLButtonElement>(root, '#voice-go')
  const cancelButton = required<HTMLButtonElement>(root, '#voice-cancel')
  const status = required<HTMLElement>(root, '#voice-status')
  const output = required<HTMLElement>(root, '#voice-output')
  const text = required<HTMLTextAreaElement>(root, '#voice-text')
  const meta = required<HTMLElement>(root, '#voice-meta')
  const actions = required<HTMLElement>(root, '#voice-actions')
  const copyButton = required<HTMLButtonElement>(root, '#voice-copy')
  let file: File | null = null
  let kind: VoiceInputKind | null = null
  let activeController: AbortController | null = null
  let busy = false
  let operation = 0
  let disposed = false
  let recorder: MediaRecorder | null = null
  let micStream: MediaStream | null = null
  let micTimer: number | null = null
  let micStartedAt = 0
  const runtimeSupported = supportsLocalVoiceRuntime()

  if (isVoiceLanguage(params.language)) language.value = params.language
  if (!runtimeSupported) setStatus(status, copy.unsupportedRuntime, true)
  else if (!supportsBrowserVoiceDecode()) setStatus(status, copy.unsupportedBrowser, true)

  function clearOutput(): void {
    clearResultDownloads(output)
    output.hidden = true
    delete output.dataset.resultReady
    text.value = ''
    meta.textContent = ''
  }

  function stopMicStream(): void {
    if (micTimer !== null) {
      window.clearInterval(micTimer)
      micTimer = null
    }
    if (micStream) {
      for (const track of micStream.getTracks()) track.stop()
      micStream = null
    }
    recorder = null
    micButton.textContent = copy.record
  }

  function updateControls(): void {
    const recording = recorder !== null
    input.disabled = busy || recording
    language.disabled = busy
    micButton.disabled = !runtimeSupported || busy
    button.disabled = !runtimeSupported || busy || recording || !file || !kind
    cancelButton.hidden = !busy
    cancelButton.disabled = !busy || activeController?.signal.aborted === true
  }

  micButton.addEventListener('click', async () => {
    if (busy || !runtimeSupported) return
    if (recorder) {
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch {
        stopMicStream()
        updateControls()
      }
      return
    }
    if (!micSupported) {
      setStatus(status, copy.micUnavailable, true)
      return
    }
    try {
      clearOutput()
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (disposed) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      const chosenMime = pickRecorderMimeType()
      const mediaRecorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream)
      const chunks: Blob[] = []
      micStream = stream
      recorder = mediaRecorder
      micStartedAt = Date.now()
      micButton.textContent = copy.stopRecord
      setStatus(status, copy.recording(0))
      micTimer = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - micStartedAt) / 1_000)
        setStatus(status, copy.recording(elapsed))
        if (elapsed >= VOICE_LONG_MAX_SECONDS && recorder && recorder.state !== 'inactive') {
          recorder.stop()
        }
      }, 500)
      mediaRecorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      })
      mediaRecorder.addEventListener('stop', () => {
        const elapsed = Math.max(1, Math.round((Date.now() - micStartedAt) / 1_000))
        const mime = (mediaRecorder.mimeType || chosenMime || 'audio/webm').split(';')[0]
        const ext = mime === 'audio/mp4' ? '.m4a' : mime === 'audio/ogg' ? '.ogg' : '.webm'
        stopMicStream()
        if (disposed) return
        const recordedBlob = new Blob(chunks, { type: mime })
        const recordedFile = new File([recordedBlob], `${english ? 'recording' : 'aufnahme'}${ext}`, { type: mime })
        try {
          kind = validateVoiceInput(recordedFile)
          file = recordedFile
          renderFileList(list, [recordedFile])
          setStatus(status, copy.recordedReady(elapsed))
        } catch (error) {
          file = null
          kind = null
          renderFileList(list, [])
          setStatus(status, `${english ? 'Error' : 'Fehler'}: ${voiceErrorMessage(error, copy)}`, true)
        }
        updateControls()
      })
      mediaRecorder.start(1_000)
      updateControls()
    } catch {
      stopMicStream()
      setStatus(status, copy.micDenied, true)
      updateControls()
    }
  })

  input.addEventListener('change', () => {
    operation += 1
    file = null
    kind = null
    clearOutput()
    setStatus(status, '')
    const selected = input.files?.[0] ?? null
    if (selected) {
      try {
        kind = validateVoiceInput(selected)
        file = selected
      } catch (error) {
        input.value = ''
        setStatus(status, `${english ? 'Error' : 'Fehler'}: ${voiceErrorMessage(error, copy)}`, true)
      }
    }
    renderFileList(list, file ? [file] : [])
    updateControls()
  })

  button.addEventListener('click', async () => {
    if (!file || !kind || busy) return
    const source = file
    const sourceKind = kind
    const selectedLanguage: VoiceLanguage = isVoiceLanguage(language.value) ? language.value : 'auto'
    const currentOperation = ++operation
    const controller = new AbortController()
    activeController = controller
    busy = true
    setBusy(root, button, true)
    clearOutput()
    updateControls()
    let pcm: Float32Array | undefined
    try {
      setStatus(status, sourceKind === 'wav' ? copy.preparingWav : copy.preparingAudio)
      pcm = sourceKind === 'wav'
        ? await decodeVoiceWavToMono16k(source, controller.signal, { maxSeconds: VOICE_LONG_MAX_SECONDS })
        : await decodeBrowserVoiceAudio(source, controller.signal, undefined, undefined, { maxSeconds: VOICE_LONG_MAX_SECONDS })
      ensureNotAborted(controller.signal)
      const transcription = await transcribeVoiceChunked(pcm, selectedLanguage, {
        signal: controller.signal,
        onProgress: ({ stage, progress, chunkIndex, totalChunks }) => {
          if (disposed || currentOperation !== operation || controller.signal.aborted) return
          if (stage === 'runtime') setStatus(status, copy.runtime)
          else if (stage === 'model-download') setStatus(status, copy.modelDownload)
          else if (stage === 'model-init') setStatus(status, copy.modelInit)
          else setStatus(status, copy.transcribing(progress, chunkIndex, totalChunks))
        },
      })
      pcm = undefined
      ensureNotAborted(controller.signal)
      const transcript = transcriptText(transcription.segments)
      if (!transcript) {
        clearOutput()
        setStatus(status, copy.empty, true)
        return
      }
      text.value = transcript
      actions.appendChild(createResultDownload(
        output,
        new Blob([text.value], { type: 'text/plain;charset=utf-8' }),
        replaceExtension(source.name, english ? '-transcript.txt' : '-transkript.txt'),
        { label: copy.saveTxt },
      ))
      const srt = formatSrt(transcription.segments)
      if (srt) {
        actions.appendChild(createResultDownload(
          output,
          new Blob([srt], { type: 'application/x-subrip;charset=utf-8' }),
          replaceExtension(source.name, '.srt'),
          { label: copy.saveSrt },
        ))
      }
      const vtt = formatVtt(transcription.segments)
      if (vtt) {
        actions.appendChild(createResultDownload(
          output,
          new Blob([vtt], { type: 'text/vtt;charset=utf-8' }),
          replaceExtension(source.name, '.vtt'),
          { label: copy.saveVtt },
        ))
      }
      meta.textContent = copy.detectedLanguage(transcription.language)
      output.hidden = false
      output.dataset.resultReady = 'true'
      setStatus(status, text.value ? copy.done : copy.empty, !text.value)
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      const cancelled = controller.signal.aborted || (error instanceof VoiceInputError && error.code === 'aborted') || (error instanceof DOMException && error.name === 'AbortError')
      setStatus(status, cancelled ? copy.cancelled : `${english ? 'Error' : 'Fehler'}: ${voiceErrorMessage(error, copy)}`, !cancelled)
    } finally {
      wipePcm(pcm)
      if (activeController === controller) activeController = null
      busy = false
      if (!disposed) {
        setBusy(root, button, false)
        updateControls()
      }
    }
  })

  cancelButton.addEventListener('click', () => {
    if (!busy || !activeController || activeController.signal.aborted) return
    activeController.abort()
    cancelButton.disabled = true
    setStatus(status, copy.cancelling)
  })

  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text.value)
      setStatus(status, copy.copied)
    } catch {
      text.focus()
      text.select()
      setStatus(status, copy.selected)
    }
  })

  return () => {
    disposed = true
    operation += 1
    activeController?.abort()
    activeController = null
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop() } catch { /* ignore */ }
    }
    stopMicStream()
    file = null
    kind = null
    clearOutput()
    root.removeAttribute('aria-busy')
  }
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return ''
  for (const candidate of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate
  }
  return ''
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function ensureNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new VoiceInputError('aborted')
}

function wipePcm(pcm: Float32Array | undefined): void {
  try {
    pcm?.fill(0)
  } catch {
    // Successful worker transfer detaches the page-owned PCM ArrayBuffer.
  }
}

function voiceErrorMessage(
  error: unknown,
  copy: { errors: Record<string, string> },
): string {
  if (error instanceof VoiceInputError) return copy.errors[error.code] ?? copy.errors.worker
  if (error instanceof VoiceWorkerError) return error.code === 'aborted' ? copy.errors.aborted : copy.errors.worker
  return copy.errors.worker
}

function languageLabel(value: VoiceLanguage, english: boolean): string {
  const labels: Record<VoiceLanguage, readonly [string, string]> = {
    auto: ['Automatisch erkennen', 'Detect automatically'],
    de: ['Deutsch', 'German'], en: ['Englisch', 'English'], fr: ['Französisch', 'French'], es: ['Spanisch', 'Spanish'],
    it: ['Italienisch', 'Italian'], pt: ['Portugiesisch', 'Portuguese'], nl: ['Niederländisch', 'Dutch'], pl: ['Polnisch', 'Polish'],
    tr: ['Türkisch', 'Turkish'], uk: ['Ukrainisch', 'Ukrainian'], ru: ['Russisch', 'Russian'], ar: ['Arabisch', 'Arabic'],
    zh: ['Chinesisch', 'Chinese'], ja: ['Japanisch', 'Japanese'], ko: ['Koreanisch', 'Korean'],
  }
  return labels[value][english ? 1 : 0]
}

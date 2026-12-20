import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import {
  LocalMediaCapabilityError,
  loadLocalAudio,
  loadLocalVideo,
  verifyLocalVideoResult,
  type LoadedLocalMedia,
} from '../utils/local-media'
import {
  LOCAL_AUDIO_MAX_INPUT_BYTES,
  LOCAL_VIDEO_MAX_INPUT_BYTES,
  LOCAL_VIDEO_MAX_OUTPUT_BYTES,
  type LocalAudioMetadata,
  type LocalVideoMetadata,
} from '../utils/local-media-policy'
import { verifyLocalGifResult } from '../utils/local-gif'
import {
  MissingAudioTrackError,
  instantAudioCapabilities,
  verifyLocalAudioResult,
} from '../utils/media-ui-audio'
import { anyLocalVideoCapabilities } from './fast-render'
import type {
  AudioToolCopy,
  BoundedAudioToolDefinition,
  BoundedVideoAudioToolDefinition,
  BoundedVideoToolDefinition,
  VideoToolCopy,
} from './types'

export function mountBoundedVideoTool(context: ToolContext, definition: BoundedVideoToolDefinition): () => void {
  const { root, locale } = context
  const english = locale === 'en'
  const copy = videoCopy(english)
  const prefix = definition.id
  setTrustedMarkup(root, `
    <label class="drop" for="${prefix}-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="${prefix}-file" type="file" accept="video/*">
    <div class="filelist" id="${prefix}-list"></div>
    <div id="${prefix}-preview"></div>
    <fieldset class="local-media-controls" id="${prefix}-controls" hidden disabled>${definition.controls(prefix, english)}</fieldset>
    <p class="license-note">${copy.localNote}</p>
    <div class="btn-row">
      <button class="btn" id="${prefix}-go" type="button" disabled>${copy.process}</button>
      <button class="btn ghost" id="${prefix}-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="${prefix}-status" role="status"></div>
    <div class="result" id="${prefix}-result"></div>
  `)

  const input = required<HTMLInputElement>(root, `#${prefix}-file`)
  const list = required<HTMLElement>(root, `#${prefix}-list`)
  const preview = required<HTMLElement>(root, `#${prefix}-preview`)
  const controls = required<HTMLFieldSetElement>(root, `#${prefix}-controls`)
  const action = required<HTMLButtonElement>(root, `#${prefix}-go`)
  const cancel = required<HTMLButtonElement>(root, `#${prefix}-cancel`)
  const status = required<HTMLElement>(root, `#${prefix}-status`)
  const result = required<HTMLElement>(root, `#${prefix}-result`)
  // A tool-specific capability is its complete processor contract. GIF uses
  // rVFC + Canvas2D + ImageDecoder and must not be disabled merely because a
  // browser lacks the unrelated MediaRecorder/captureStream video path.
  const capability = definition.capability?.() ?? anyLocalVideoCapabilities()
  let source: LoadedLocalMedia<HTMLVideoElement, LocalVideoMetadata> | null = null
  let file: File | null = null
  let generation = 0
  let active: AbortController | null = null
  let activeCompletion: Promise<void> | null = null
  let selecting: AbortController | null = null
  let sourceSession: AbortController | null = null
  let disposed = false

  const invalidate = (): void => {
    clearResults(result)
    if (!active) setStatus(status, '')
    syncAction()
  }
  definition.initializeControls?.(root, prefix, context, invalidate)

  if (!capability.supported) {
    input.disabled = true
    setStatus(status, english ? capability.reason ?? copy.unsupported : copy.unsupported, true)
  }

  input.addEventListener('change', () => { void selectFile() })
  action.addEventListener('click', () => { void process() })
  cancel.addEventListener('click', () => {
    if (!active) return
    active.abort()
    cancel.disabled = true
    setStatus(status, copy.cancelled)
  })

  async function selectFile(): Promise<void> {
    const token = ++generation
    active?.abort()
    selecting?.abort()
    sourceSession?.abort()
    sourceSession = null
    // Do not release the visible source or start a second decoder until the
    // cancelled run has closed its recorder/audio context and wiped buffers.
    const running = activeCompletion
    if (running) await running
    if (disposed || token !== generation) return
    const controller = new AbortController()
    selecting = controller
    source?.dispose()
    source = null
    file = input.files?.[0] ?? null
    renderFileList(list, file ? [file] : [])
    controls.hidden = true
    action.disabled = true
    clearResults(result)
    setStatus(status, '')
    if (!file || !capability.supported) {
      if (selecting === controller) selecting = null
      return
    }
    input.disabled = true
    root.setAttribute('aria-busy', 'true')
    setStatus(status, copy.loading)
    try {
      const loaded = await loadLocalVideo(file, preview, LOCAL_VIDEO_MAX_INPUT_BYTES, controller.signal)
      if (disposed || token !== generation || file !== input.files?.[0]) {
        loaded.dispose()
        return
      }
      source = loaded
      const session = new AbortController()
      sourceSession = session
      controls.hidden = false
      controls.disabled = false
      setStatus(status, '')
      definition.onSourceLoaded?.(root, prefix, loaded.metadata, invalidate, { file, video: loaded.element, signal: session.signal })
      syncAction()
    } catch (error) {
      if (!disposed && token === generation) setStatus(status, detail(copy.loadFailed, error, english), true)
    } finally {
      if (!disposed && token === generation) {
        if (selecting === controller) selecting = null
        input.disabled = false
        root.setAttribute('aria-busy', 'false')
      }
    }
  }

  async function process(): Promise<void> {
    const loaded = source
    const selected = file
    if (!loaded || !selected || active || disposed) return
    const token = ++generation
    const controller = new AbortController()
    let finishRun: (() => void) | undefined
    const completion = new Promise<void>((resolve) => { finishRun = resolve })
    active = controller
    activeCompletion = completion
    setRunning(true)
    clearResults(result)
    setStatus(status, copy.processing)
    try {
      const output = await definition.run({
        root,
        video: loaded.element,
        file: selected,
        metadata: loaded.metadata,
        signal: controller.signal,
        english,
        onProgress: (progress, observedFrames) => {
          if (!disposed && token === generation) {
            setStatus(status, `${copy.processing} ${Math.round(progress * 100)}% · ${observedFrames} ${copy.frames}`)
          }
        },
      })
      const verified = output.verification.kind === 'video'
        ? await verifyLocalVideoResult(output.blob, { ...output.verification.options, signal: controller.signal })
        : output.verification.kind === 'video-lossless'
          ? await verifyLosslessVideoResult(output.blob, output.verification, controller.signal)
          : await verifyLocalGifResult(output.blob, output.verification, controller.signal)
      if (disposed || token !== generation) return
      renderResults(result, [{
        blob: output.blob,
        name: output.name,
        description: `${output.description} · ${verified.width} × ${verified.height} · ${fmtKB(output.blob.size)}`,
      }])
      setStatus(status, copy.ready)
    } catch (error) {
      if (disposed || token !== generation) return
      if (isAbort(error)) setStatus(status, copy.cancelled)
      else setStatus(status, detail(copy.failed, error, english), true)
    } finally {
      if (active === controller) active = null
      finishRun?.()
      if (activeCompletion === completion) activeCompletion = null
      if (!disposed && token === generation) setRunning(false)
    }
  }

  function setRunning(running: boolean): void {
    setBusy(root, action, running)
    input.disabled = running || !capability.supported
    controls.disabled = running
    syncAction()
    cancel.hidden = !running
    cancel.disabled = !running
  }

  function syncAction(): void {
    let ready = false
    if (!active && source && file && capability.supported) {
      try {
        const validation = definition.validationError?.(root, prefix, source.metadata, file, english)
        if (validation) setStatus(status, validation, true)
        ready = !validation && (definition.canRun?.(root, prefix, source.metadata, file) ?? true)
      } catch {
        ready = false
      }
    }
    action.disabled = !ready
  }

  return () => {
    disposed = true
    generation += 1
    active?.abort()
    selecting?.abort()
    selecting = null
    sourceSession?.abort()
    sourceSession = null
    source?.dispose()
    source = null
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

export function mountBoundedAudioTool(context: ToolContext, definition: BoundedAudioToolDefinition): () => void {
  const { root, locale } = context
  const english = locale === 'en'
  const copy = audioCopy(english)
  const prefix = definition.id
  setTrustedMarkup(root, `
    <label class="drop" for="${prefix}-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="${prefix}-file" type="file" accept="audio/*">
    <div class="filelist" id="${prefix}-list"></div>
    <div id="${prefix}-preview"></div>
    <fieldset class="local-media-controls" id="${prefix}-controls" hidden disabled>${definition.controls(prefix, english)}</fieldset>
    <p class="license-note">${copy.localNote}</p>
    <div class="btn-row">
      <button class="btn" id="${prefix}-go" type="button" disabled>${copy.process}</button>
      <button class="btn ghost" id="${prefix}-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="${prefix}-status" role="status"></div>
    <div class="result" id="${prefix}-result"></div>
  `)

  const input = required<HTMLInputElement>(root, `#${prefix}-file`)
  const list = required<HTMLElement>(root, `#${prefix}-list`)
  const preview = required<HTMLElement>(root, `#${prefix}-preview`)
  const controls = required<HTMLFieldSetElement>(root, `#${prefix}-controls`)
  const action = required<HTMLButtonElement>(root, `#${prefix}-go`)
  const cancel = required<HTMLButtonElement>(root, `#${prefix}-cancel`)
  const status = required<HTMLElement>(root, `#${prefix}-status`)
  const result = required<HTMLElement>(root, `#${prefix}-result`)
  const capability = definition.capability?.() ?? instantAudioCapabilities()
  let source: LoadedLocalMedia<HTMLAudioElement, LocalAudioMetadata> | null = null
  let file: File | null = null
  let generation = 0
  let active: AbortController | null = null
  let activeCompletion: Promise<void> | null = null
  let selecting: AbortController | null = null
  let sourceSession: AbortController | null = null
  let disposed = false

  const invalidate = (): void => {
    clearResults(result)
    if (!active) setStatus(status, '')
    syncAction()
  }
  definition.initializeControls?.(root, prefix, context, invalidate)

  if (!capability.supported) {
    input.disabled = true
    setStatus(status, english ? capability.reason ?? copy.unsupported : copy.unsupported, true)
  }

  input.addEventListener('change', () => { void selectFile() })
  action.addEventListener('click', () => { void process() })
  cancel.addEventListener('click', () => {
    if (!active) return
    active.abort()
    cancel.disabled = true
    setStatus(status, copy.cancelled)
  })

  async function selectFile(): Promise<void> {
    const token = ++generation
    active?.abort()
    selecting?.abort()
    sourceSession?.abort()
    sourceSession = null
    const running = activeCompletion
    if (running) await running
    if (disposed || token !== generation) return
    const controller = new AbortController()
    selecting = controller
    source?.dispose()
    source = null
    file = input.files?.[0] ?? null
    renderFileList(list, file ? [file] : [])
    controls.hidden = true
    action.disabled = true
    clearResults(result)
    setStatus(status, '')
    if (!file || !capability.supported) {
      if (selecting === controller) selecting = null
      return
    }
    input.disabled = true
    root.setAttribute('aria-busy', 'true')
    setStatus(status, copy.loading)
    try {
      const loaded = await loadLocalAudio(file, preview, LOCAL_AUDIO_MAX_INPUT_BYTES, controller.signal)
      if (disposed || token !== generation || file !== input.files?.[0]) {
        loaded.dispose()
        return
      }
      source = loaded
      const session = new AbortController()
      sourceSession = session
      controls.hidden = false
      controls.disabled = false
      setStatus(status, '')
      definition.onSourceLoaded?.(root, prefix, loaded.metadata, invalidate, { file, audio: loaded.element, signal: session.signal })
      syncAction()
    } catch (error) {
      if (!disposed && token === generation) setStatus(status, detail(copy.loadFailed, error, english), true)
    } finally {
      if (!disposed && token === generation) {
        if (selecting === controller) selecting = null
        input.disabled = false
        root.setAttribute('aria-busy', 'false')
      }
    }
  }

  async function process(): Promise<void> {
    const loaded = source
    const selected = file
    if (!loaded || !selected || active || disposed) return
    const token = ++generation
    const controller = new AbortController()
    let finishRun: (() => void) | undefined
    const completion = new Promise<void>((resolve) => { finishRun = resolve })
    active = controller
    activeCompletion = completion
    setRunning(true)
    clearResults(result)
    setStatus(status, copy.processing)
    try {
      const output = await definition.run({
        root,
        audio: loaded.element,
        file: selected,
        signal: controller.signal,
        english,
        onProgress: (progress) => {
          if (!disposed && token === generation) setStatus(status, `${copy.processing} ${Math.round(progress * 100)}%`)
        },
      })
      const format = output.format ?? (output.blob.type === 'audio/mp4' || /\.m4a$/i.test(output.name) ? 'm4a' : 'wav')
      const verified = await verifyLocalAudioResult(output.blob, output.expectedDuration, format, controller.signal)
      if (disposed || token !== generation) return
      const channels = verified.channels ?? output.channels
      const sampleRate = verified.sampleRate ?? output.sampleRate
      const tech = channels && sampleRate
        ? `${channels} ch · ${sampleRate / 1_000} kHz`
        : `${verified.duration.toFixed(1)} s`
      renderResults(result, [{
        blob: output.blob,
        name: output.name,
        description: `${output.description} · ${tech} · ${fmtKB(output.blob.size)}`,
      }])
      setStatus(status, copy.ready)
    } catch (error) {
      if (disposed || token !== generation) return
      if (isAbort(error)) setStatus(status, copy.cancelled)
      else setStatus(status, detail(copy.failed, error, english), true)
    } finally {
      if (active === controller) active = null
      finishRun?.()
      if (activeCompletion === completion) activeCompletion = null
      if (!disposed && token === generation) setRunning(false)
    }
  }

  function setRunning(running: boolean): void {
    setBusy(root, action, running)
    input.disabled = running || !capability.supported
    controls.disabled = running
    syncAction()
    cancel.hidden = !running
    cancel.disabled = !running
  }

  function syncAction(): void {
    let ready = false
    if (!active && source && capability.supported) {
      try {
        const validation = definition.validationError?.(root, prefix, source.metadata, english)
        if (validation) setStatus(status, validation, true)
        ready = !validation && (definition.canRun?.(root, prefix, source.metadata) ?? true)
      } catch {
        ready = false
      }
    }
    action.disabled = !ready
  }

  return () => {
    disposed = true
    generation += 1
    active?.abort()
    selecting?.abort()
    selecting = null
    sourceSession?.abort()
    sourceSession = null
    source?.dispose()
    source = null
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

/** Uses the video metadata loader but renders only a first-party WAV result. */
export function mountBoundedVideoAudioTool(context: ToolContext, definition: BoundedVideoAudioToolDefinition): () => void {
  const { root, locale } = context
  const english = locale === 'en'
  const copy = videoAudioCopy(english)
  const prefix = definition.id
  setTrustedMarkup(root, `
    <label class="drop" for="${prefix}-file"><b>${english ? 'Choose video' : 'Video auswählen'}</b>${copy.formats}</label>
    <input class="visually-hidden" id="${prefix}-file" type="file" accept="video/*">
    <div class="filelist" id="${prefix}-list"></div>
    <div id="${prefix}-preview"></div>
    <fieldset class="local-media-controls" id="${prefix}-controls" hidden disabled>${definition.controls(prefix, english)}</fieldset>
    <p class="license-note">${copy.localNote}</p>
    <div class="btn-row">
      <button class="btn" id="${prefix}-go" type="button" disabled>${copy.process}</button>
      <button class="btn ghost" id="${prefix}-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="${prefix}-status" role="status"></div>
    <div class="result" id="${prefix}-result"></div>
  `)

  const input = required<HTMLInputElement>(root, `#${prefix}-file`)
  const list = required<HTMLElement>(root, `#${prefix}-list`)
  const preview = required<HTMLElement>(root, `#${prefix}-preview`)
  const controls = required<HTMLFieldSetElement>(root, `#${prefix}-controls`)
  const action = required<HTMLButtonElement>(root, `#${prefix}-go`)
  const cancel = required<HTMLButtonElement>(root, `#${prefix}-cancel`)
  const status = required<HTMLElement>(root, `#${prefix}-status`)
  const result = required<HTMLElement>(root, `#${prefix}-result`)
  const capability = definition.capability?.() ?? instantAudioCapabilities()
  let source: LoadedLocalMedia<HTMLVideoElement, LocalVideoMetadata> | null = null
  let file: File | null = null
  let generation = 0
  let active: AbortController | null = null
  let activeCompletion: Promise<void> | null = null
  let selecting: AbortController | null = null
  let sourceSession: AbortController | null = null
  let disposed = false

  const invalidate = (): void => {
    clearResults(result)
    if (!active) setStatus(status, '')
    syncAction()
  }
  definition.initializeControls?.(root, prefix, context, invalidate)
  if (!capability.supported) {
    input.disabled = true
    setStatus(status, english ? capability.reason ?? copy.unsupported : copy.unsupported, true)
  }

  input.addEventListener('change', () => { void selectFile() })
  action.addEventListener('click', () => { void process() })
  cancel.addEventListener('click', () => {
    if (!active) return
    active.abort()
    cancel.disabled = true
    setStatus(status, copy.cancelled)
  })

  async function selectFile(): Promise<void> {
    const token = ++generation
    active?.abort()
    selecting?.abort()
    sourceSession?.abort()
    sourceSession = null
    const running = activeCompletion
    if (running) await running
    if (disposed || token !== generation) return
    const controller = new AbortController()
    selecting = controller
    source?.dispose()
    source = null
    file = input.files?.[0] ?? null
    renderFileList(list, file ? [file] : [])
    controls.hidden = true
    action.disabled = true
    clearResults(result)
    setStatus(status, '')
    if (!file || !capability.supported) {
      if (selecting === controller) selecting = null
      return
    }
    input.disabled = true
    root.setAttribute('aria-busy', 'true')
    setStatus(status, english ? 'Reading local video metadata …' : 'Lese lokale Videometadaten …')
    try {
      const loaded = await loadLocalVideo(file, preview, LOCAL_VIDEO_MAX_INPUT_BYTES, controller.signal)
      if (disposed || token !== generation || file !== input.files?.[0]) {
        loaded.dispose()
        return
      }
      source = loaded
      const session = new AbortController()
      sourceSession = session
      controls.hidden = false
      controls.disabled = false
      setStatus(status, '')
      definition.onSourceLoaded?.(root, prefix, loaded.metadata, invalidate, { file, video: loaded.element, signal: session.signal })
      syncAction()
    } catch (error) {
      if (!disposed && token === generation) setStatus(status, detail(copy.loadFailed, error, english), true)
    } finally {
      if (!disposed && token === generation) {
        if (selecting === controller) selecting = null
        input.disabled = false
        root.setAttribute('aria-busy', 'false')
      }
    }
  }

  async function process(): Promise<void> {
    const loaded = source
    const selected = file
    if (!loaded || !selected || active || disposed) return
    const token = ++generation
    const controller = new AbortController()
    let finishRun: (() => void) | undefined
    const completion = new Promise<void>((resolve) => { finishRun = resolve })
    active = controller
    activeCompletion = completion
    setRunning(true)
    clearResults(result)
    setStatus(status, copy.processing)
    try {
      const output = await definition.run({
        root,
        video: loaded.element,
        file: selected,
        metadata: loaded.metadata,
        signal: controller.signal,
        english,
        onProgress: (progress) => {
          if (!disposed && token === generation) setStatus(status, `${copy.processing} ${Math.round(progress * 100)}%`)
        },
      })
      const format = output.format ?? (output.blob.type === 'audio/mp4' || /\.m4a$/i.test(output.name) ? 'm4a' : 'wav')
      const verified = await verifyLocalAudioResult(output.blob, output.expectedDuration, format, controller.signal)
      if (disposed || token !== generation) return
      const channels = verified.channels ?? output.channels
      const sampleRate = verified.sampleRate ?? output.sampleRate
      const tech = channels && sampleRate
        ? `${channels} ch · ${sampleRate / 1_000} kHz`
        : `${verified.duration.toFixed(1)} s`
      renderResults(result, [{
        blob: output.blob,
        name: output.name,
        description: `${output.description} · ${tech} · ${fmtKB(output.blob.size)}`,
      }])
      setStatus(status, copy.ready)
    } catch (error) {
      if (disposed || token !== generation) return
      if (isAbort(error)) setStatus(status, copy.cancelled)
      else setStatus(status, detail(copy.failed, error, english), true)
    } finally {
      if (active === controller) active = null
      finishRun?.()
      if (activeCompletion === completion) activeCompletion = null
      if (!disposed && token === generation) setRunning(false)
    }
  }

  function setRunning(running: boolean): void {
    setBusy(root, action, running)
    input.disabled = running || !capability.supported
    controls.disabled = running
    syncAction()
    cancel.hidden = !running
    cancel.disabled = !running
  }

  function syncAction(): void {
    let ready = false
    if (!active && source && file && capability.supported) {
      try {
        const validation = definition.validationError?.(root, prefix, source.metadata, file, english)
        if (validation) setStatus(status, validation, true)
        ready = !validation && (definition.canRun?.(root, prefix, source.metadata, file) ?? true)
      } catch {
        ready = false
      }
    }
    action.disabled = !ready
  }

  return () => {
    disposed = true
    generation += 1
    active?.abort()
    selecting?.abort()
    selecting = null
    sourceSession?.abort()
    sourceSession = null
    source?.dispose()
    source = null
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function videoCopy(english: boolean): VideoToolCopy {
  return english ? {
    choose: 'Choose video',
    formats: 'The browser must decode the selected file locally; a filename extension alone is not accepted.',
    loading: 'Reading local video metadata …',
    loadFailed: 'This browser could not decode the selected local video within the safe limits.',
    process: 'Process locally',
    processing: 'Processing locally …',
    cancel: 'Cancel',
    cancelled: 'Processing cancelled.',
    ready: 'Verified local result ready.',
    failed: 'The local video result could not be created.',
    unsupported: 'This browser cannot safely process video locally.',
    localNote: 'Nothing is uploaded. Raw input: 512 MiB. Source: ≤600 s, ≤4096 px per edge and ≤8,847,360 pixels. Output: ≤1920 px per edge, ≤2,073,600 pixels, ≤36,000 decoded frames and ≤256 MiB. Rendering is real time and cancellable.',
    frames: 'frames',
  } : {
    choose: 'Video auswählen',
    formats: 'Der Browser muss die ausgewählte Datei lokal dekodieren; eine Dateiendung allein wird nicht akzeptiert.',
    loading: 'Lese lokale Videometadaten …',
    loadFailed: 'Dieser Browser konnte das ausgewählte lokale Video innerhalb der sicheren Grenzen nicht dekodieren.',
    process: 'Lokal verarbeiten',
    processing: 'Verarbeite lokal …',
    cancel: 'Abbrechen',
    cancelled: 'Verarbeitung abgebrochen.',
    ready: 'Geprüftes lokales Ergebnis ist bereit.',
    failed: 'Das lokale Videoergebnis konnte nicht erstellt werden.',
    unsupported: 'Dieser Browser kann Videos nicht sicher lokal verarbeiten.',
    localNote: 'Nichts wird hochgeladen. Rohdatei: 512 MiB. Quelle: ≤600 s, ≤4096 px je Kante und ≤8.847.360 Pixel. Ausgabe: ≤1920 px je Kante, ≤2.073.600 Pixel, ≤36.000 dekodierte Bilder und ≤256 MiB. Die Ausgabe läuft in Echtzeit und ist abbrechbar.',
    frames: 'Bilder',
  }
}

function audioCopy(english: boolean): AudioToolCopy {
  return english ? {
    choose: 'Choose audio',
    formats: 'The browser must decode the selected file locally; a filename extension alone is not accepted.',
    loading: 'Reading local audio metadata …',
    loadFailed: 'This browser could not decode the selected local audio within the safe limits.',
    process: 'Process locally',
    processing: 'Processing locally …',
    cancel: 'Cancel',
    cancelled: 'Processing cancelled.',
    ready: 'Verified local audio ready.',
    failed: 'The local audio result could not be created.',
    unsupported: 'This browser cannot safely process audio locally.',
    localNote: 'Nothing is uploaded. Raw input: 256 MiB; decoded audio: ≤300 s, 2 channels, 48 kHz and 115 MiB; output: ≤128 MiB. Processed offline without real-time playback.',
  } : {
    choose: 'Audio auswählen',
    formats: 'Der Browser muss die ausgewählte Datei lokal dekodieren; eine Dateiendung allein wird nicht akzeptiert.',
    loading: 'Lese lokale Audiometadaten …',
    loadFailed: 'Dieser Browser konnte das ausgewählte lokale Audio innerhalb der sicheren Grenzen nicht dekodieren.',
    process: 'Lokal verarbeiten',
    processing: 'Verarbeite lokal …',
    cancel: 'Abbrechen',
    cancelled: 'Verarbeitung abgebrochen.',
    ready: 'Geprüftes lokales Audio ist bereit.',
    failed: 'Das lokale Audioergebnis konnte nicht erstellt werden.',
    unsupported: 'Dieser Browser kann Audio nicht sicher lokal verarbeiten.',
    localNote: 'Nichts wird hochgeladen. Rohdatei: 256 MiB; dekodiertes Audio: ≤300 s, 2 Kanäle, 48 kHz und 115 MiB; Ausgabe: ≤128 MiB. Offline verarbeitet ohne Echtzeit-Wiedergabe.',
  }
}

export function videoAudioCopy(english: boolean): AudioToolCopy {
  return english ? {
    choose: 'Choose video',
    formats: 'The browser must decode the selected video locally; a filename extension alone is not accepted.',
    loading: 'Reading local video metadata …',
    loadFailed: 'This browser could not decode the selected local video within the safe limits.',
    process: 'Extract audio locally',
    processing: 'Extracting audio locally …',
    cancel: 'Cancel',
    cancelled: 'Processing cancelled.',
    ready: 'Verified local audio ready.',
    failed: 'The local audio result could not be created.',
    unsupported: 'This browser cannot safely extract local video audio.',
    localNote: 'Nothing is uploaded. Raw video: 512 MiB; source: ≤300 s, ≤4096 px per edge and ≤8,847,360 pixels. Decoded audio: 2 channels, 48 kHz and ≤115 MiB; output: ≤128 MiB. MP4/MOV AAC is extracted losslessly as M4A.',
  } : {
    choose: 'Video auswählen',
    formats: 'Der Browser muss das ausgewählte Video lokal dekodieren; eine Dateiendung allein wird nicht akzeptiert.',
    loading: 'Lese lokale Videometadaten …',
    loadFailed: 'Dieser Browser konnte das ausgewählte lokale Video innerhalb der sicheren Grenzen nicht dekodieren.',
    process: 'Ton lokal extrahieren',
    processing: 'Extrahiere Ton lokal …',
    cancel: 'Abbrechen',
    cancelled: 'Verarbeitung abgebrochen.',
    ready: 'Geprüftes lokales Audio ist bereit.',
    failed: 'Das lokale Audioergebnis konnte nicht erstellt werden.',
    unsupported: 'Dieser Browser kann Videoton nicht sicher lokal extrahieren.',
    localNote: 'Nichts wird hochgeladen. Rohvideo: 512 MiB; Quelle: ≤300 s, ≤4096 px je Kante und ≤8.847.360 Pixel. Dekodiertes Audio: 2 Kanäle, 48 kHz und ≤115 MiB; Ausgabe: ≤128 MiB. MP4/MOV-AAC wird verlustfrei als M4A extrahiert.',
  }
}

async function verifyLosslessVideoResult(
  blob: Blob,
  options: { width: number, height: number, expectedDuration: number, durationTolerance?: number },
  signal?: AbortSignal,
): Promise<LocalVideoMetadata> {
  if (blob.size < 1 || blob.size > LOCAL_VIDEO_MAX_OUTPUT_BYTES) {
    throw new RangeError('Local video result exceeds its safe output limit.')
  }
  const host = document.createElement('div')
  host.hidden = true
  document.body.appendChild(host)
  let loaded: LoadedLocalMedia<HTMLVideoElement> | undefined
  try {
    const file = new File([blob], 'local-result.mp4', { type: blob.type || 'video/mp4' })
    loaded = await loadLocalVideo(file, host, LOCAL_VIDEO_MAX_OUTPUT_BYTES, signal)
    const metadata = loaded.metadata
    if (metadata.width !== options.width || metadata.height !== options.height) {
      throw new Error('The local result dimensions do not match the source video.')
    }
    const tolerance = options.durationTolerance ?? Math.min(2, Math.max(0.25, options.expectedDuration * 0.15))
    if (Math.abs(metadata.duration - options.expectedDuration) > tolerance) {
      throw new Error('The local result duration does not match the cut range.')
    }
    return metadata
  } finally {
    loaded?.dispose()
    host.remove()
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function detail(fallback: string, error: unknown, english: boolean): string {
  if (error instanceof MissingAudioTrackError) return english
    ? 'This video has no audio track to extract.'
    : 'Dieses Video enthält keine Tonspur zum Extrahieren.'
  if (error instanceof LocalMediaCapabilityError) return english
    ? 'This browser cannot safely complete this local media operation.'
    : 'Dieser Browser kann diese lokale Medienverarbeitung nicht sicher abschließen.'
  if (error instanceof RangeError) return localizedRangeError(error.message, english)
  return english ? `Error: ${fallback}` : `Fehler: ${fallback}`
}

export function localizedRangeError(message: string, english: boolean): string {
  if (/raw input|raw file|raw media|file exceeds/i.test(message)) return english ? 'The selected file exceeds the local raw input limit.' : 'Die ausgewählte Datei überschreitet die lokale Rohdateigrenze.'
  if (/not be smaller|compression result/i.test(message)) return english ? 'The browser could not create a smaller local result.' : 'Der Browser konnte kein kleineres lokales Ergebnis erstellen.'
  if (/duration|range|time/i.test(message)) return english ? 'The selected time range exceeds the local duration envelope.' : 'Der gewählte Zeitbereich überschreitet die lokale Dauergrenze.'
  if (/pixel|dimension|edge|frame|aspect/i.test(message)) return english ? 'The decoded video dimensions, aspect ratio or frame envelope are too large for this browser-local processor.' : 'Die dekodierten Videoabmessungen, das Seitenverhältnis oder die Bildgrenze sind für diese browserlokale Verarbeitung zu groß.'
  if (/audio|PCM|WAV|sample|channel/i.test(message)) return english ? 'The decoded audio exceeds the local WAV envelope.' : 'Das dekodierte Audio überschreitet die lokale WAV-Grenze.'
  if (/output|target/i.test(message)) return english ? 'The requested local output exceeds its safe size envelope.' : 'Die gewünschte lokale Ausgabe überschreitet ihre sichere Größengrenze.'
  return english ? 'The selected local media data is outside the safe processing envelope.' : 'Die ausgewählten lokalen Mediendaten liegen außerhalb der sicheren Verarbeitungsgrenzen.'
}

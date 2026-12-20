import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { decodeImage, releaseCanvas, toCanvas } from '../utils/image'
import {
  MAX_PERSON_BACKGROUND_INPUT_BYTES,
  MAX_PERSON_BACKGROUND_OUTPUT_BYTES,
  NoProminentPersonError,
  createPersonAlphaMask,
  createPersonBackgroundPlan,
  hasLocalWebGlSupport,
} from '../utils/person-background'
import { WebGlUnavailableError, loadLocalPersonSegmenter, type LocalPersonSegmenter } from '../utils/person-background-runtime'

export function mount(context: ToolContext): () => void {
  const en = context.locale === 'en'
  const copy = en ? {
    choose: 'Select an image', start: 'Remove person background', cancel: 'Cancel',
    formats: 'JPG · PNG · WebP · AVIF · HEIC (local codec) · People (100% local)',
    ready: 'Ready. The local person model starts only after you click.',
    unsupported: 'This device cannot run the bounded local WebGL path. No image was sent anywhere.',
    loading: 'Loading image locally …', processing: 'Separating prominent people locally …',
    cancelled: 'Cancelled. No partial file was kept.', complete: 'Transparent PNG is ready.',
    input: 'Choose one image up to 50 MiB.', tooLarge: 'The image exceeds the safe local pixel or memory envelope.',
    noPerson: 'No prominent person was found, so no misleading transparent file was created.',
    failed: 'The person background could not be removed on this device.',
    privacy: 'The image stays on this device. The Apache-2.0 model is a fixed same-origin file, loaded only after you start.',
    limits: 'Input: 50 MiB, 8,192 px per edge and 50 MP. The decoded image is limited to 4,096 px per edge / 16 MP; output PNG is limited to 64 MiB.',
    limits2: 'This removes backgrounds around prominent people only. Similar-scale people may all be included; small or distant people can be rejected, and fine hair, fingers, glass and soft edges can be imperfect.',
  } : {
    choose: 'Bild auswählen', start: 'Personen-Hintergrund entfernen', cancel: 'Abbrechen',
    formats: 'JPG · PNG · WebP · AVIF · HEIC (lokaler Codec) · Personen (100 % lokal)',
    ready: 'Bereit. Das lokale Personenmodell startet erst nach deinem Klick.',
    unsupported: 'Dieses Gerät kann den begrenzten lokalen WebGL-Pfad nicht ausführen. Es wurde kein Bild übertragen.',
    loading: 'Lade Bild lokal …', processing: 'Trenne hervorgehobene Personen lokal …',
    cancelled: 'Abgebrochen. Es wurde keine Teildatei behalten.', complete: 'Transparentes PNG ist bereit.',
    input: 'Bitte genau ein Bild bis 50 MiB wählen.', tooLarge: 'Das Bild überschreitet die sichere lokale Pixel- oder Speichergrenze.',
    noPerson: 'Es wurde keine hervorgehobene Person gefunden; deshalb entsteht keine irreführend transparente Datei.',
    failed: 'Der Personen-Hintergrund konnte auf diesem Gerät nicht entfernt werden.',
    privacy: 'Das Bild bleibt auf diesem Gerät. Das Apache-2.0-Modell ist eine feste Same-Origin-Datei und wird erst nach deinem Start geladen.',
    limits: 'Eingabe: 50 MiB, 8.192 px je Kante und 50 MP. Das dekodierte Bild ist auf 4.096 px je Kante / 16 MP begrenzt; PNG-Ausgabe auf 64 MiB.',
    limits2: 'Personen (100 % lokal): entfernt Hintergründe um hervorgehobene Personen mit einem 332-KB-Apache-2.0-Modell. Feine Haare, Finger, Glas und weiche Kanten können ungenau sein. Die native iOS-App mit Apple Vision stellt auch beliebige Objekte frei.',
  }
  setTrustedMarkup(context.root, `
    <label class="drop" for="background-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="background-file" type="file" accept="image/*,.heic,.heif,.avif">
    <div class="filelist" id="background-list"></div>
    <div class="btn-row"><button class="btn" id="background-go" type="button" disabled>${copy.start}</button><button class="btn ghost" id="background-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="background-status" role="status"></div><div class="upscale-preview-wrap" id="background-preview-wrap" hidden><img class="image-preview" id="background-preview" alt="${en ? 'Cutout preview' : 'Vorschau Freistellung'}"></div><div class="result" id="background-result"></div>
    <p class="license-note">${copy.privacy}</p><p class="license-note">${copy.limits}</p><p class="license-note">${copy.limits2}</p>
  `)
  const input = required<HTMLInputElement>(context.root, '#background-file')
  const list = required<HTMLElement>(context.root, '#background-list')
  const go = required<HTMLButtonElement>(context.root, '#background-go')
  const cancel = required<HTMLButtonElement>(context.root, '#background-cancel')
  const status = required<HTMLElement>(context.root, '#background-status')
  const previewWrap = required<HTMLElement>(context.root, '#background-preview-wrap')
  const previewImg = required<HTMLImageElement>(context.root, '#background-preview')
  const result = required<HTMLElement>(context.root, '#background-result')
  let file: File | null = null
  let running = false
  let operation = 0
  let controller: AbortController | null = null
  let disposed = false
  const supported = hasLocalWebGlSupport()
  setStatus(status, supported ? copy.ready : copy.unsupported, !supported)

  input.addEventListener('change', () => {
    if (running) {
      operation += 1
      controller?.abort()
      // A WebGL readback may not stop immediately. Keep the sole active
      // operation reserved until its finally block releases every surface.
    }
    else operation += 1
    file = input.files?.[0] ?? null
    controller?.abort()
    clearResults(result)
    previewImg.removeAttribute('src')
    previewWrap.hidden = true
    renderFileList(list, file ? [file] : [])
    go.disabled = !supported || !validSelection(file) || running
    if (file && !validSelection(file)) setStatus(status, copy.input, true)
    else if (supported) setStatus(status, copy.ready)
  })
  cancel.addEventListener('click', () => controller?.abort())
  go.addEventListener('click', () => { void run() })

  async function run(): Promise<void> {
    const selected = file
    if (!selected || running || !supported) return
    const current = ++operation
    running = true
    const currentController = new AbortController()
    controller = currentController
    go.disabled = true
    cancel.hidden = false
    clearResults(result)
    previewImg.removeAttribute('src')
    previewWrap.hidden = true
    let source: HTMLCanvasElement | null = null
    let output: HTMLCanvasElement | null = null
    let alphaMask: HTMLCanvasElement | null = null
    let decoded: Awaited<ReturnType<typeof decodeImage>> | null = null
    let segmenter: LocalPersonSegmenter | null = null
    try {
      if (!Number.isSafeInteger(selected.size) || selected.size < 1 || selected.size > MAX_PERSON_BACKGROUND_INPUT_BYTES) throw new InputError()
      setStatus(status, copy.loading)
      decoded = await decodeImage(selected, { maxInputBytes: MAX_PERSON_BACKGROUND_INPUT_BYTES, oversizePolicy: 'downscale', signal: currentController.signal })
      assertCurrent(current, currentController.signal)
      createPersonBackgroundPlan(decoded.width, decoded.height)
      source = toCanvas(decoded)
      decoded.dispose()
      decoded = null
      setStatus(status, copy.processing)
      segmenter = await loadLocalPersonSegmenter(currentController.signal, () => currentController.abort())
      const mask = await segmenter.segment(source, currentController.signal)
      assertCurrent(current, currentController.signal)
      let alpha: ImageData
      try { alpha = createPersonAlphaMask(mask.probabilities, mask.width, mask.height) } finally { mask.probabilities.fill(0) }
      alphaMask = document.createElement('canvas')
      alphaMask.width = alpha.width
      alphaMask.height = alpha.height
      const alphaContext = alphaMask.getContext('2d')
      if (!alphaContext) throw new Error('Canvas unavailable')
      try { alphaContext.putImageData(alpha, 0, 0) } finally { alpha.data.fill(0) }
      output = document.createElement('canvas')
      output.width = source.width
      output.height = source.height
      const outputContext = output.getContext('2d')
      if (!outputContext) throw new Error('Canvas unavailable')
      outputContext.drawImage(source, 0, 0)
      outputContext.globalCompositeOperation = 'destination-in'
      outputContext.imageSmoothingEnabled = true
      outputContext.drawImage(alphaMask, 0, 0, output.width, output.height)
      outputContext.globalCompositeOperation = 'source-over'
      const blob = await boundedPngBlob(output, currentController.signal)
      assertCurrent(current, currentController.signal)
      if (blob.size > MAX_PERSON_BACKGROUND_OUTPUT_BYTES) throw new OutputError()
      renderResults(result, [{ blob, name: replaceExtension(selected.name, '-person.png'), description: copy.complete }])
      previewImg.src = required<HTMLAnchorElement>(result, '#result-download').href
      previewWrap.hidden = false
      setStatus(status, copy.complete)
    } catch (error) {
      if (disposed || current !== operation) return
      if (isAbort(error)) setStatus(status, copy.cancelled)
      else if (error instanceof NoProminentPersonError) setStatus(status, copy.noPerson, true)
      else if (error instanceof InputError) setStatus(status, copy.input, true)
      else if (error instanceof OutputError || error instanceof RangeError) setStatus(status, copy.tooLarge, true)
      else if (error instanceof WebGlUnavailableError) setStatus(status, copy.unsupported, true)
      else setStatus(status, copy.failed, true)
    } finally {
      // Keep neither the model nor a WebGL tensor cache after an operation.
      // In particular a cancellation while mask.data() is reading back can
      // finish only after that readback; the runtime then discards it and this
      // cleanup releases the model and listener before controls re-enable.
      segmenter?.dispose()
      decoded?.dispose()
      releaseCanvas(source)
      releaseCanvas(output)
      releaseCanvas(alphaMask)
      if (!disposed && controller === currentController) {
        running = false
        controller = null
        cancel.hidden = true
        go.disabled = !validSelection(file) || !supported
      }
    }
  }
  function assertCurrent(current: number, signal: AbortSignal): void {
    if (disposed || current !== operation || signal.aborted) throw new DOMException('Cancelled', 'AbortError')
  }
  return () => {
    disposed = true
    operation += 1
    controller?.abort()
    clearResults(result)
  }
}

class InputError extends Error {}
class OutputError extends Error {}
function isAbort(error: unknown): boolean { return error instanceof DOMException && error.name === 'AbortError' }
function validSelection(file: File | null): file is File { return Boolean(file && Number.isSafeInteger(file.size) && file.size >= 1 && file.size <= MAX_PERSON_BACKGROUND_INPUT_BYTES) }

/** No data-URL fallback: that would retain large base64 and binary copies. */
function boundedPngBlob(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob> {
  if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'))
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = window.setTimeout(() => finish(() => reject(new Error('PNG export timed out.'))), 30_000)
    const abort = () => finish(() => reject(new DOMException('Cancelled', 'AbortError')))
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      callback()
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) return abort()
    try {
      canvas.toBlob((blob) => finish(() => blob ? resolve(blob) : reject(new Error('PNG export failed.'))), 'image/png')
    } catch (error) {
      finish(() => reject(error))
    }
  })
}

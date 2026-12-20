import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension, type DownloadResult } from '../utils/files'
import {
  ImageDecodeError,
  canvasBlob,
  decodeImage,
  fillJpegBackground,
  isHeic,
  releaseCanvas,
  toCanvas,
} from '../utils/image'
import { encodeCanvasInWorker } from '../utils/image-encode'
import { createZipBundleResult } from '../utils/zip-bundle'

export function mount(context: ToolContext): () => void {
  const { root, locale } = context
  const en = locale === 'en'
  const copy = en ? {
    choose: 'Select images',
    format: 'Output format',
    convert: 'Convert',
    cancel: 'Cancel',
    cancelled: 'Conversion cancelled.',
    converting: 'Converting',
    done: 'done',
    converted: 'files converted.',
    partial: (ok: number, failed: string[]) => `${ok} converted; ${failed.length} failed (${failed.join(', ')}).`,
    failed: 'Conversion failed.',
    heicUnavailable: 'This HEIC/HEIF file could not be decoded locally (damaged file, unsupported HEIF variant or not enough memory).',
    quality: 'Quality',
    large: 'Large photos (over 16 MP, up to 50 MP) are reduced to max. 4096 px on the long edge.',
    avifUnavailable: 'The local AVIF codec could not process this image.',
  } : {
    choose: 'Bilder auswählen',
    format: 'Zielformat',
    convert: 'Konvertieren',
    cancel: 'Abbrechen',
    cancelled: 'Konvertierung abgebrochen.',
    converting: 'Konvertiere',
    done: 'fertig',
    converted: 'Dateien konvertiert.',
    partial: (ok: number, failed: string[]) => `${ok} konvertiert; ${failed.length} fehlgeschlagen (${failed.join(', ')}).`,
    failed: 'Konvertierung fehlgeschlagen.',
    heicUnavailable: 'Diese HEIC/HEIF-Datei konnte lokal nicht gelesen werden (beschädigt, nicht unterstützte HEIF-Variante oder zu wenig Speicher).',
    quality: 'Qualität',
    large: 'Große Fotos (über 16 MP, bis 50 MP) werden auf max. 4096 px an der langen Kante verkleinert.',
    avifUnavailable: 'Der lokale AVIF-Codec konnte dieses Bild nicht verarbeiten.',
  }
  setTrustedMarkup(root, `
    <label class="drop" for="conv-file"><b>${copy.choose}</b>${en ? 'JPG · PNG · WebP · AVIF · HEIC (all browsers)' : 'JPG · PNG · WebP · AVIF · HEIC (alle Browser)'}</label>
    <input class="visually-hidden" id="conv-file" type="file" accept="image/*,.heic,.heif,.avif" multiple>
    <div class="row">
      <label class="lbl" for="conv-format">${copy.format}</label>
      <select id="conv-format">
        <option value="jpg"${context.params.to && context.params.to !== 'jpg' ? '' : ' selected'}>JPG</option>
        <option value="png"${context.params.to === 'png' ? ' selected' : ''}>PNG</option>
        <option value="webp"${context.params.to === 'webp' ? ' selected' : ''}>WebP</option>
        <option value="avif"${context.params.to === 'avif' ? ' selected' : ''}>AVIF</option>
      </select>
    </div>
    <div class="row">
      <label class="lbl" for="conv-quality">${copy.quality} <output id="conv-quality-value">90</output></label>
      <input id="conv-quality" type="range" min="40" max="100" step="1" value="90">
    </div>
    <p class="note">${copy.large}</p>
    <div class="filelist" id="conv-list"></div>
    <div class="btn-row">
      <button class="btn" id="conv-go" type="button" disabled>${copy.convert}</button>
      <button class="btn ghost" id="conv-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="conv-status" role="status"></div>
    <div class="result" id="conv-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#conv-file')
  const format = required<HTMLSelectElement>(root, '#conv-format')
  const list = required<HTMLElement>(root, '#conv-list')
  const button = required<HTMLButtonElement>(root, '#conv-go')
  const cancelButton = required<HTMLButtonElement>(root, '#conv-cancel')
  const status = required<HTMLElement>(root, '#conv-status')
  const result = required<HTMLElement>(root, '#conv-result')
  const qualityInput = required<HTMLInputElement>(root, '#conv-quality')
  const qualityValue = required<HTMLOutputElement>(root, '#conv-quality-value')
  const syncQuality = (): void => {
    qualityValue.textContent = qualityInput.value
    qualityInput.disabled = format.value === 'png'
  }
  qualityInput.addEventListener('input', syncQuality)
  format.addEventListener('change', syncQuality)
  syncQuality()
  let files: File[] = []
  let operation = 0
  let activeController: AbortController | null = null
  let disposed = false

  input.addEventListener('change', () => {
    operation += 1
    activeController?.abort()
    activeController = null
    files = Array.from(input.files ?? [])
    renderFileList(list, files)
    clearResults(result)
    updateSelectionState(true)
  })

  cancelButton.addEventListener('click', () => {
    if (!activeController) return
    operation += 1
    activeController.abort()
    activeController = null
    cancelButton.disabled = true
    setStatus(status, copy.cancelled)
  })

  button.addEventListener('click', async () => {
    if (!files.length || disposed) return
    const selectedFiles = files.slice()
    const token = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    input.disabled = true
    format.disabled = true
    qualityInput.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    setBusy(root, button, true)
    clearResults(result)
    const type = outputMimeType(format.value)
    const extension = type === 'image/jpeg' ? '.jpg' : type === 'image/png' ? '.png' : type === 'image/webp' ? '.webp' : '.avif'
    try {
      const outputs: DownloadResult[] = []
      const failedNames: string[] = []
      let lastError: unknown = null
      let lastFailedFile: File | null = null
      for (let index = 0; index < selectedFiles.length; index += 1) {
        if (disposed || token !== operation || controller.signal.aborted) return
        const file = selectedFiles[index]
        setStatus(status, `${copy.converting} ${index + 1} ${en ? 'of' : 'von'} ${selectedFiles.length} …`)
        let canvas: HTMLCanvasElement | null = null
        try {
          canvas = await fileCanvas(file, controller.signal)
          if (disposed || token !== operation || controller.signal.aborted) return
          if (type === 'image/jpeg') fillJpegBackground(canvas)
          const quality = Math.min(1, Math.max(0.4, Number(qualityInput.value) / 100))
          const blob = type === 'image/avif'
            ? await encodeCanvasInWorker(canvas, 'image/avif', quality * 0.85, { signal: controller.signal })
            : await canvasBlob(canvas, type, type === 'image/png' ? undefined : quality)
          outputs.push({ blob, name: replaceExtension(file.name, extension), description: `${fmtKB(blob.size)} · ${copy.done}` })
        } catch (fileError) {
          if (isAbortError(fileError) || controller.signal.aborted) return
          failedNames.push(file.name)
          lastError = fileError
          lastFailedFile = file
        } finally {
          releaseCanvas(canvas)
        }
      }
      if (disposed || token !== operation || controller.signal.aborted) return
      if (!outputs.length && lastFailedFile) {
        setStatus(status, formatConvertError(lastFailedFile, lastError, type, copy, en), true)
        return
      }
      const bundle = await createZipBundleResult(outputs, en ? 'converted-images.zip' : 'konvertierte-bilder.zip', locale, controller.signal)
      if (disposed || token !== operation || controller.signal.aborted) return
      const finalOutputs = bundle ? [bundle, ...outputs] : outputs
      renderResults(result, finalOutputs)
      if (failedNames.length) {
        setStatus(status, copy.partial(outputs.length, failedNames), true)
      } else {
        setStatus(status, outputs.length > 1 ? `${outputs.length} ${copy.converted}` : '')
      }
    } catch (error) {
      if (disposed || token !== operation || isAbortError(error) || controller.signal.aborted) return
      setStatus(status, formatConvertError(selectedFiles[0], error, type, copy, en), true)
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed && token === operation) {
        input.disabled = false
        format.disabled = false
        syncQuality()
        cancelButton.hidden = true
        cancelButton.disabled = false
        setBusy(root, button, false)
        updateSelectionState(false)
      }
    }
  })

  function updateSelectionState(updateStatus: boolean): void {
    button.disabled = files.length === 0
    if (updateStatus) setStatus(status, '')
  }

  return () => {
    disposed = true
    operation += 1
    activeController?.abort()
    activeController = null
    files = []
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

async function fileCanvas(file: File, signal?: AbortSignal): Promise<HTMLCanvasElement> {
  const image = await decodeImage(file, { signal })
  try {
    return toCanvas(image)
  } finally {
    image.dispose()
  }
}

function formatConvertError(
  file: File,
  error: unknown,
  type: string,
  copy: { failed: string; heicUnavailable: string; avifUnavailable: string },
  en: boolean,
): string {
  const message = error instanceof Error ? error.message : copy.failed
  if (isHeic(file) && error instanceof ImageDecodeError && error.code === 'unsupported-codec') return copy.heicUnavailable
  if (isAvif(file) && error instanceof ImageDecodeError && error.code === 'decode-failed') return copy.avifUnavailable
  if (error instanceof ImageDecodeError) return en ? `Error: ${message}` : `Fehler: ${message}`
  if ((isAvif(file) || type === 'image/avif') && /avif|encoding|decoding|wasm|memory/i.test(message)) return copy.avifUnavailable
  return en ? `Error: ${copy.failed}` : `Fehler: ${message}`
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function isAvif(file: File): boolean {
  return file.type.toLowerCase() === 'image/avif' || /\.avif$/i.test(file.name)
}

function outputMimeType(value: string): string {
  if (value === 'png') return 'image/png'
  if (value === 'webp') return 'image/webp'
  if (value === 'avif') return 'image/avif'
  return 'image/jpeg'
}

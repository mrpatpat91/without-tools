import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension, type DownloadResult } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import { stripMetadata } from '../utils/metadata-strip'
import { createZipBundleResult } from '../utils/zip-bundle'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Select images',
    action: 'Remove metadata',
    cancel: 'Cancel',
    cancelled: 'Metadata removal cancelled.',
    cleaning: (index: number, total: number) => `Cleaning ${index} of ${total} …`,
    removed: 'Metadata removed',
    lossless: 'lossless, original quality',
    doneBatch: (count: number) => `${count} images cleaned.`,
    partial: (ok: number, failed: string[]) => `${ok} cleaned; ${failed.length} failed (${failed.join(', ')}).`,
    failed: 'Error: Metadata could not be removed.',
    suffix: '-no-exif',
    zipName: 'images-no-exif.zip',
  } : {
    choose: 'Bilder auswählen',
    action: 'Metadaten entfernen',
    cancel: 'Abbrechen',
    cancelled: 'Metadaten-Entfernung abgebrochen.',
    cleaning: (index: number, total: number) => `Bereinige ${index} von ${total} …`,
    removed: 'Metadaten entfernt',
    lossless: 'verlustfrei, Originalqualität',
    doneBatch: (count: number) => `${count} Bilder bereinigt.`,
    partial: (ok: number, failed: string[]) => `${ok} bereinigt; ${failed.length} fehlgeschlagen (${failed.join(', ')}).`,
    failed: 'Fehler: Metadaten konnten nicht entfernt werden.',
    suffix: '-ohne-exif',
    zipName: 'bilder-ohne-exif.zip',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="exif-file"><b>${copy.choose}</b>JPG · PNG · HEIC · WebP</label>
    <input class="visually-hidden" id="exif-file" type="file" accept="image/*,.heic,.heif" multiple>
    <div class="filelist" id="exif-list"></div>
    <div class="btn-row">
      <button class="btn" id="exif-go" type="button" disabled>${copy.action}</button>
      <button class="btn ghost" id="exif-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="exif-status" role="status"></div>
    <div class="result" id="exif-result"></div>
  `)
  const input = required<HTMLInputElement>(root, '#exif-file')
  const list = required<HTMLElement>(root, '#exif-list')
  const button = required<HTMLButtonElement>(root, '#exif-go')
  const cancelButton = required<HTMLButtonElement>(root, '#exif-cancel')
  const status = required<HTMLElement>(root, '#exif-status')
  const result = required<HTMLElement>(root, '#exif-result')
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
    button.disabled = files.length === 0
    clearResults(result)
    setStatus(status, '')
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
    cancelButton.hidden = false
    cancelButton.disabled = false
    setBusy(root, button, true)
    clearResults(result)
    try {
      const outputs: DownloadResult[] = []
      const failedNames: string[] = []
      for (let index = 0; index < selectedFiles.length; index += 1) {
        if (disposed || token !== operation || controller.signal.aborted) return
        const file = selectedFiles[index]
        setStatus(status, copy.cleaning(index + 1, selectedFiles.length))
        let canvas: HTMLCanvasElement | null = null
        try {
          const stripped = await tryLosslessStrip(file)
          if (stripped) {
            outputs.push({
              blob: stripped.blob,
              name: replaceExtension(file.name, `${copy.suffix}${stripped.extension}`),
              description: `${copy.removed} · ${copy.lossless} · ${fmtKB(stripped.blob.size)}`,
            })
            continue
          }
          const image = await decodeImage(file, { signal: controller.signal })
          try {
            if (disposed || token !== operation || controller.signal.aborted) return
            canvas = toCanvas(image)
            const target = preserveAlphaOutputFormat(file)
            if (target.mime === 'image/jpeg') fillJpegBackground(canvas)
            const blob = await canvasBlob(canvas, target.mime, target.mime === 'image/png' ? undefined : 0.92)
            outputs.push({
              blob,
              name: replaceExtension(file.name, `${copy.suffix}${target.extension}`),
              description: `${copy.removed} · ${fmtKB(blob.size)}`,
            })
          } finally {
            releaseCanvas(canvas)
            image.dispose()
          }
        } catch (fileError) {
          if (fileError instanceof DOMException && fileError.name === 'AbortError') return
          failedNames.push(file.name)
        }
      }
      if (disposed || token !== operation || controller.signal.aborted) return
      if (!outputs.length) {
        setStatus(status, copy.failed, true)
        return
      }
      const bundle = await createZipBundleResult(outputs, copy.zipName, locale, controller.signal)
      if (disposed || token !== operation || controller.signal.aborted) return
      renderResults(result, bundle ? [bundle, ...outputs] : outputs)
      if (failedNames.length) setStatus(status, copy.partial(outputs.length, failedNames), true)
      else setStatus(status, outputs.length > 1 ? copy.doneBatch(outputs.length) : '')
    } catch (error) {
      if (disposed || token !== operation || (error instanceof DOMException && error.name === 'AbortError')) return
      setStatus(status, copy.failed, true)
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed && token === operation) {
        input.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        setBusy(root, button, false)
        button.disabled = files.length === 0
      }
    }
  })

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

function preserveAlphaOutputFormat(file: File): { mime: 'image/png' | 'image/webp' | 'image/jpeg'; extension: '.png' | '.webp' | '.jpg' } {
  const mime = file.type.toLowerCase()
  const lower = file.name.toLowerCase()
  if (mime === 'image/png' || lower.endsWith('.png')) return { mime: 'image/png', extension: '.png' }
  if (mime === 'image/webp' || lower.endsWith('.webp')) return { mime: 'image/webp', extension: '.webp' }
  return { mime: 'image/jpeg', extension: '.jpg' }
}

const EXTENSIONS = { jpeg: '.jpg', png: '.png', webp: '.webp' } as const
const MIMES = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const

async function tryLosslessStrip(file: File): Promise<{ blob: Blob; extension: string } | null> {
  const result = stripMetadata(new Uint8Array(await file.arrayBuffer()))
  if (!result) return null
  const part = result.bytes.buffer.slice(result.bytes.byteOffset, result.bytes.byteOffset + result.bytes.byteLength) as ArrayBuffer
  return { blob: new Blob([part], { type: MIMES[result.format] }), extension: EXTENSIONS[result.format] }
}

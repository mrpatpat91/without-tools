import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension, type DownloadResult } from '../utils/files'
import { ImageDecodeError, decodeImage, isHeic } from '../utils/image'
import { requireNumericInputByteLimit } from '../utils/agent-controls'
import { compressJpegToTarget } from '../utils/target-size'
import { createZipBundleResult } from '../utils/zip-bundle'

export function mount(context: ToolContext): () => void {
  const { root, route, params, locale } = context
  const en = locale === 'en'
  const maxInputBytes = requireNumericInputByteLimit(route.inputLimits)
  const copy = en ? {
    choose: 'Select images',
    application: 'Job application portal · under 2 MB',
    authority: 'Government office · under 500 KB',
    email: 'Email attachment · under 5 MB',
    custom: 'Custom target size',
    target: 'Target size in KB',
    noLimit: 'Enter any positive target. Very small targets stop at the smallest readable local JPEG (160 px / quality 5 %). Multiple files are bundled as a ZIP download.',
    largeInput: 'Large camera photos up to 8192 px per edge and 50 megapixels (including HEIC in all browsers) are reduced to a bounded working resolution (maximum 4096 px / 16 MP) before JPG compression.',
    invalidTarget: 'Enter a target size greater than 0 KB.',
    shrink: 'Reduce size',
    cancel: 'Cancel',
    cancelled: 'Compression cancelled.',
    shrinking: 'Reducing size …',
    shrinkingMany: (index: number, total: number) => `Reducing image ${index} of ${total} …`,
    doneMany: (count: number) => `${count} images reduced.`,
    partial: (ok: number, failed: string[]) => `${ok} reduced; ${failed.length} failed (${failed.join(', ')}).`,
    minimum: ' (Minimum reached)',
    failed: 'Image could not be reduced.',
    heicUnavailable: 'This HEIC/HEIF file could not be decoded locally.',
  } : {
    choose: 'Bilder auswählen',
    application: 'Bewerbungsportal · unter 2 MB',
    authority: 'Amt · unter 500 KB',
    email: 'E-Mail-Anhang · unter 5 MB',
    custom: 'Eigene Zielgröße',
    target: 'Zielgröße in KB',
    noLimit: 'Beliebige positive Zielgröße. Sehr kleine Ziele enden beim kleinsten noch sinnvollen lokalen JPEG (160 px / Qualität 5 %). Mehrere Bilder werden zusätzlich als ZIP bereitgestellt.',
    largeInput: 'Große Kamerafotos bis 8192 px je Kante und 50 Megapixel (inkl. HEIC in allen Browsern) werden vor der JPG-Komprimierung automatisch auf eine begrenzte Arbeitsauflösung (höchstens 4096 px / 16 MP) verkleinert.',
    invalidTarget: 'Bitte eine Zielgröße größer als 0 KB eingeben.',
    shrink: 'Verkleinern',
    cancel: 'Abbrechen',
    cancelled: 'Verkleinerung abgebrochen.',
    shrinking: 'Verkleinere …',
    shrinkingMany: (index: number, total: number) => `Verkleinere Bild ${index} von ${total} …`,
    doneMany: (count: number) => `${count} Bilder verkleinert.`,
    partial: (ok: number, failed: string[]) => `${ok} verkleinert; ${failed.length} fehlgeschlagen (${failed.join(', ')}).`,
    minimum: ' (Minimum erreicht)',
    failed: 'Verkleinerung fehlgeschlagen.',
    heicUnavailable: 'Diese HEIC/HEIF-Datei konnte lokal nicht gelesen werden.',
  }
  const initialKb = typeof params.target_kb === 'number' && params.target_kb > 0 ? String(params.target_kb) : '500'
  const initialPreset = initialKb === '500' || initialKb === '2048' || initialKb === '5120' ? initialKb : 'custom'
  setTrustedMarkup(root, `
    <label class="drop" for="shrink-file"><b>${copy.choose}</b>HEIC · JPG · PNG · WebP · AVIF</label>
    <input class="visually-hidden" id="shrink-file" type="file" accept="image/*,.heic,.heif,.avif" multiple>
    <div class="row">
      <label class="lbl" for="shrink-preset">Preset</label>
      <select id="shrink-preset">
        <option value="2048"${initialPreset === '2048' ? ' selected' : ''}>${copy.application}</option>
        <option value="500"${initialPreset === '500' ? ' selected' : ''}>${copy.authority}</option>
        <option value="5120"${initialPreset === '5120' ? ' selected' : ''}>${copy.email}</option>
        <option value="custom"${initialPreset === 'custom' ? ' selected' : ''}>${copy.custom}</option>
      </select>
    </div>
    <div class="row">
      <label class="lbl" for="shrink-kb">${copy.target}</label>
      <input id="shrink-kb" type="number" min="0.001" step="any" value="${initialKb}" inputmode="decimal" required aria-describedby="shrink-target-note">
    </div>
    <p class="license-note" id="shrink-target-note">${copy.noLimit}</p>
    <p class="license-note">${copy.largeInput}</p>
    <div class="filelist" id="shrink-list"></div>
    <div class="btn-row">
      <button class="btn" id="shrink-go" type="button" disabled>${copy.shrink}</button>
      <button class="btn ghost" id="shrink-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="shrink-status" role="status"></div>
    <div class="result" id="shrink-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#shrink-file')
  const preset = required<HTMLSelectElement>(root, '#shrink-preset')
  const target = required<HTMLInputElement>(root, '#shrink-kb')
  const list = required<HTMLElement>(root, '#shrink-list')
  const button = required<HTMLButtonElement>(root, '#shrink-go')
  const cancelButton = required<HTMLButtonElement>(root, '#shrink-cancel')
  const status = required<HTMLElement>(root, '#shrink-status')
  const result = required<HTMLElement>(root, '#shrink-result')
  let files: File[] = []
  let operation = 0
  let activeController: AbortController | null = null
  let disposed = false

  preset.addEventListener('change', () => {
    if (preset.value !== 'custom') {
      target.value = preset.value
      updateButton()
      return
    }
    target.focus()
    target.select()
  })
  target.addEventListener('input', () => {
    preset.value = target.value === '500' ? '500' : target.value === '2048' ? '2048' : target.value === '5120' ? '5120' : 'custom'
    updateButton()
  })

  input.addEventListener('change', () => {
    operation += 1
    activeController?.abort()
    activeController = null
    files = Array.from(input.files ?? [])
    renderFileList(list, files)
    updateButton()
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
    const targetBytes = parseTargetBytes(target.value)
    if (targetBytes === null) {
      setStatus(status, copy.invalidTarget, true)
      target.focus()
      return
    }
    const selectedFiles = files.slice()
    const token = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    input.disabled = true
    preset.disabled = true
    target.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    setBusy(root, button, true)
    clearResults(result)
    try {
      const outputs: DownloadResult[] = []
      const failedNames: string[] = []
      let lastError: unknown = null
      let lastFailedFile: File | null = null
      let singleDownscaledNote = ''
      for (let index = 0; index < selectedFiles.length; index += 1) {
        if (disposed || token !== operation || controller.signal.aborted) return
        const currentFile = selectedFiles[index]
        setStatus(status, selectedFiles.length === 1 ? copy.shrinking : copy.shrinkingMany(index + 1, selectedFiles.length))
        try {
          const image = await decodeImage(currentFile, {
            maxInputBytes,
            oversizePolicy: 'downscale',
            signal: controller.signal,
          })
          try {
            if (disposed || token !== operation || controller.signal.aborted) return
            const output = await compressJpegToTarget(image, targetBytes)
            if (disposed || token !== operation || controller.signal.aborted) return
            const name = replaceExtension(currentFile.name, en ? '-small.jpg' : '-klein.jpg')
            const minimum = output.reached ? '' : copy.minimum
            outputs.push({
              blob: output.blob,
              name,
              description: `${fmtKB(currentFile.size)} → ${fmtKB(output.blob.size)}${minimum}`,
            })
            if (selectedFiles.length === 1 && image.wasDownscaled) {
              singleDownscaledNote = en
                ? `Local working resolution: ${image.originalWidth} × ${image.originalHeight} → ${image.width} × ${image.height} px.`
                : `Lokale Arbeitsauflösung: ${image.originalWidth} × ${image.originalHeight} → ${image.width} × ${image.height} px.`
            }
          } finally {
            image.dispose()
          }
        } catch (fileError) {
          if (disposed || token !== operation || (fileError instanceof DOMException && fileError.name === 'AbortError') || controller.signal.aborted) return
          failedNames.push(currentFile.name)
          lastError = fileError
          lastFailedFile = currentFile
        }
      }
      if (disposed || token !== operation || controller.signal.aborted) return
      if (!outputs.length && lastFailedFile) {
        const message = lastError instanceof Error ? lastError.message : copy.failed
        const heicBlocked = isHeic(lastFailedFile) && (
          (lastError instanceof ImageDecodeError && lastError.code === 'unsupported-codec')
          || /heic|codec|decode|decoder/i.test(message)
        )
        if (heicBlocked) setStatus(status, copy.heicUnavailable, true)
        else setStatus(status, en ? `Error: ${message}` : `Fehler: ${message}`, true)
        return
      }
      const bundle = await createZipBundleResult(outputs, en ? 'shrunk-images.zip' : 'verkleinerte-bilder.zip', locale, controller.signal)
      if (disposed || token !== operation || controller.signal.aborted) return
      renderResults(result, bundle ? [bundle, ...outputs] : outputs)
      if (failedNames.length) setStatus(status, copy.partial(outputs.length, failedNames), true)
      else if (outputs.length > 1) setStatus(status, copy.doneMany(outputs.length))
      else setStatus(status, singleDownscaledNote)
    } catch (error) {
      if (disposed || token !== operation || (error instanceof DOMException && error.name === 'AbortError')) return
      const message = error instanceof Error ? error.message : copy.failed
      setStatus(status, en ? `Error: ${message}` : `Fehler: ${message}`, true)
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed && token === operation) {
        input.disabled = false
        preset.disabled = false
        target.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        setBusy(root, button, false)
        updateButton()
      }
    }
  })

  function updateButton(): void {
    button.disabled = files.length === 0 || parseTargetBytes(target.value) === null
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

export function parseTargetBytes(value: string): number | null {
  const kilobytes = Number(value)
  if (!Number.isFinite(kilobytes) || kilobytes <= 0) return null
  const bytes = Math.floor(kilobytes * 1024)
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null
}

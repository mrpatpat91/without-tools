import type { DecodedImage } from '../utils/image'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension, type DownloadResult } from '../utils/files'
import { createZipBundleResult } from '../utils/zip-bundle'
import { canvasBlob, decodeImage, fillJpegBackground, MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS, releaseCanvas } from '../utils/image'
import { calculateImageResize, resizeToLongEdge, type ImageResizeAxis, type ImageResizeCalculation, type ImageResizeMode } from '../utils/image-resize'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose images (one or many)',
    quality: 'Quality (JPG/WebP)',
    downscaled: 'Very large image: it was reduced to a safe size when loading.',
    batchNote: 'Several files: the first image sets the preview; each file is scaled by the same rule. Result as ZIP.',
    zipName: 'resized-images.zip',
    partial: (ok: number, failed: string[]) => `${ok} resized; ${failed.length} failed (${failed.join(', ')}).`,
    formats: 'JPG · PNG · HEIC · WebP',
    mode: 'Mode',
    pixels: 'Pixels',
    percent: 'Percent',
    width: 'Width',
    height: 'Height',
    lock: 'Keep aspect ratio',
    presets: 'Presets',
    half: '50 %',
    fullHd: 'Full HD · 1920 px long edge',
    long1080: '1080 px long edge',
    format: 'Output format',
    original: 'Original',
    output: 'Output',
    export: 'Export image',
    loading: 'Loading image …',
    loadError: 'The image could not be loaded.',
    exporting: 'Resizing from the original image …',
    exportError: 'The image could not be exported.',
    invalid: 'Enter positive width and height values.',
    limit: `Browser safety limit: output up to ${MAX_CANVAS_EDGE} px per edge and ${MAX_CANVAS_PIXELS / 1_000_000} megapixels.`,
    overLimit: 'These output dimensions exceed the browser safety limit. Choose smaller dimensions.',
    ready: 'Image created at the selected dimensions.',
  } : {
    choose: 'Bilder auswählen (eins oder mehrere)',
    quality: 'Qualität (JPG/WebP)',
    downscaled: 'Sehr großes Bild: Es wurde beim Laden auf eine sichere Größe verkleinert.',
    batchNote: 'Mehrere Dateien: Das erste Bild bestimmt die Vorschau; jede Datei wird nach derselben Regel skaliert. Ergebnis als ZIP.',
    zipName: 'skalierte-bilder.zip',
    partial: (ok: number, failed: string[]) => `${ok} skaliert; ${failed.length} fehlgeschlagen (${failed.join(', ')}).`,
    formats: 'JPG · PNG · HEIC · WebP',
    mode: 'Modus',
    pixels: 'Pixel',
    percent: 'Prozent',
    width: 'Breite',
    height: 'Höhe',
    lock: 'Seitenverhältnis beibehalten',
    presets: 'Presets',
    half: '50 %',
    fullHd: 'Full HD · lange Kante 1920 px',
    long1080: 'Lange Kante 1080 px',
    format: 'Ausgabeformat',
    original: 'Original',
    output: 'Ausgabe',
    export: 'Bild exportieren',
    loading: 'Lade Bild …',
    loadError: 'Das Bild konnte nicht geladen werden.',
    exporting: 'Ändere Größe aus dem Originalbild …',
    exportError: 'Das Bild konnte nicht exportiert werden.',
    invalid: 'Bitte positive Werte für Breite und Höhe eingeben.',
    limit: `Technische Browser-Grenze: Ausgabe bis ${MAX_CANVAS_EDGE} px je Kante und ${MAX_CANVAS_PIXELS / 1_000_000} Megapixel.`,
    overLimit: 'Diese Ausgabemaße überschreiten die technische Browser-Grenze. Bitte kleinere Maße wählen.',
    ready: 'Bild in den gewählten Abmessungen erstellt.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="imageresize-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="imageresize-file" type="file" accept="image/*,.heic,.heif" multiple>
    <div class="filelist" id="imageresize-list"></div>
    <div class="imageresize-controls" id="imageresize-controls" hidden>
      <div class="imageresize-fields">
        <div class="frow">
          <label class="fl" for="imageresize-mode">${copy.mode}</label>
          <select id="imageresize-mode">
            <option value="pixels" selected>${copy.pixels}</option>
            <option value="percent">${copy.percent}</option>
          </select>
        </div>
        <div class="frow">
          <label class="fl" for="imageresize-format">${copy.format}</label>
          <select id="imageresize-format">
            <option value="jpg" selected>JPG</option>
            <option value="png">PNG</option>
            <option value="webp">WebP</option>
          </select>
        </div>
        <div class="frow">
          <label class="fl" id="imageresize-width-label" for="imageresize-width">${copy.width} · px</label>
          <input id="imageresize-width" type="number" min="1" step="1" inputmode="decimal">
        </div>
        <div class="frow">
          <label class="fl" id="imageresize-height-label" for="imageresize-height">${copy.height} · px</label>
          <input id="imageresize-height" type="number" min="1" step="1" inputmode="decimal">
        </div>
      </div>
      <div class="row">
        <label class="lbl" for="imageresize-quality">${copy.quality}: <span id="imageresize-quality-value">92</span> %</label>
        <input id="imageresize-quality" type="range" min="40" max="100" step="1" value="92">
      </div>
      <p class="license-note" id="imageresize-batch" hidden>${copy.batchNote}</p>
      <div class="row">
        <label class="check-label" for="imageresize-lock"><input id="imageresize-lock" type="checkbox" checked>${copy.lock}</label>
      </div>
      <div class="frow">
        <span class="fl" id="imageresize-presets-label">${copy.presets}</span>
        <div class="imageresize-presets" role="group" aria-labelledby="imageresize-presets-label">
          <button class="btn ghost" id="imageresize-half" type="button">${copy.half}</button>
          <button class="btn ghost" id="imageresize-fullhd" type="button">${copy.fullHd}</button>
          <button class="btn ghost" id="imageresize-1080" type="button">${copy.long1080}</button>
        </div>
      </div>
      <div class="imageresize-live" aria-live="polite" aria-atomic="true">
        <p><span>${copy.original}:</span> <strong id="imageresize-original"></strong></p>
        <p><span>${copy.output}:</span> <strong id="imageresize-output"></strong></p>
        <p class="imageresize-warning" id="imageresize-warning" hidden></p>
      </div>
      <p class="license-note">${copy.limit}</p>
      <div class="btn-row"><button class="btn" id="imageresize-go" type="button">${copy.export}</button></div>
    </div>
    <div class="status" id="imageresize-status" role="status"></div>
    <div class="result" id="imageresize-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#imageresize-file')
  const list = required<HTMLElement>(root, '#imageresize-list')
  const controls = required<HTMLElement>(root, '#imageresize-controls')
  const modeSelect = required<HTMLSelectElement>(root, '#imageresize-mode')
  const format = required<HTMLSelectElement>(root, '#imageresize-format')
  const widthLabel = required<HTMLLabelElement>(root, '#imageresize-width-label')
  const heightLabel = required<HTMLLabelElement>(root, '#imageresize-height-label')
  const widthInput = required<HTMLInputElement>(root, '#imageresize-width')
  const heightInput = required<HTMLInputElement>(root, '#imageresize-height')
  const aspectLock = required<HTMLInputElement>(root, '#imageresize-lock')
  const halfPreset = required<HTMLButtonElement>(root, '#imageresize-half')
  const fullHdPreset = required<HTMLButtonElement>(root, '#imageresize-fullhd')
  const long1080Preset = required<HTMLButtonElement>(root, '#imageresize-1080')
  const originalOutput = required<HTMLElement>(root, '#imageresize-original')
  const dimensionsOutput = required<HTMLElement>(root, '#imageresize-output')
  const warning = required<HTMLElement>(root, '#imageresize-warning')
  const exportButton = required<HTMLButtonElement>(root, '#imageresize-go')
  const quality = required<HTMLInputElement>(root, '#imageresize-quality')
  const qualityValue = required<HTMLElement>(root, '#imageresize-quality-value')
  const batchNote = required<HTMLElement>(root, '#imageresize-batch')
  const status = required<HTMLElement>(root, '#imageresize-status')
  const result = required<HTMLElement>(root, '#imageresize-result')
  const editingControls: Array<HTMLInputElement | HTMLSelectElement | HTMLButtonElement> = [
    input,
    modeSelect,
    format,
    quality,
    widthInput,
    heightInput,
    aspectLock,
    halfPreset,
    fullHdPreset,
    long1080Preset,
  ]

  let file: File | null = null
  let allFiles: File[] = []
  let source: DecodedImage | null = null
  let resizeMode: ImageResizeMode = 'pixels'
  let editedAxis: ImageResizeAxis = 'width'
  let loadOperation = 0
  let destroyed = false

  input.addEventListener('change', async () => {
    const operation = ++loadOperation
    allFiles = Array.from(input.files ?? [])
    const selected = allFiles[0] ?? null
    file = selected
    batchNote.hidden = allFiles.length < 2
    renderFileList(list, allFiles)
    clearResults(result)
    setStatus(status, '')
    controls.hidden = true
    source?.dispose()
    source = null
    root.setAttribute('aria-busy', 'false')
    if (!selected) return

    root.setAttribute('aria-busy', 'true')
    setStatus(status, copy.loading)
    try {
      const decoded = await decodeImage(selected)
      if (destroyed || operation !== loadOperation || file !== selected) {
        decoded.dispose()
        return
      }
      source = decoded
      resetValues()
      controls.hidden = false
      updateInterface(true)
      setStatus(status, decoded.wasDownscaled ? copy.downscaled : '')
    } catch (error) {
      if (destroyed || operation !== loadOperation) return
      const detail = !english && error instanceof Error ? ` ${error.message}` : ''
      setStatus(status, `${copy.loadError}${detail}`, true)
    } finally {
      if (!destroyed && operation === loadOperation) {
        root.setAttribute('aria-busy', 'false')
        updateLiveDimensions()
      }
    }
  })

  modeSelect.addEventListener('change', () => {
    const nextMode = modeSelect.value === 'percent' ? 'percent' : 'pixels'
    if (nextMode === resizeMode) return
    const previous = currentCalculation()
    resizeMode = nextMode
    if (source && previous) {
      if (resizeMode === 'pixels') {
        widthInput.value = String(previous.width)
        heightInput.value = String(previous.height)
      } else if (aspectLock.checked) {
        const percentage = editedAxis === 'width'
          ? previous.width / source.width * 100
          : previous.height / source.height * 100
        widthInput.value = numberInputValue(percentage)
        heightInput.value = numberInputValue(percentage)
      } else {
        widthInput.value = numberInputValue(previous.width / source.width * 100)
        heightInput.value = numberInputValue(previous.height / source.height * 100)
      }
    }
    updateInterface(false)
  })

  widthInput.addEventListener('input', () => {
    editedAxis = 'width'
    updateInterface(aspectLock.checked)
  })
  heightInput.addEventListener('input', () => {
    editedAxis = 'height'
    updateInterface(aspectLock.checked)
  })
  aspectLock.addEventListener('change', () => updateInterface(aspectLock.checked))
  format.addEventListener('change', invalidateResult)
  quality.addEventListener('input', () => {
    qualityValue.textContent = quality.value
    invalidateResult()
  })

  halfPreset.addEventListener('click', () => {
    if (!source) return
    resizeMode = 'percent'
    modeSelect.value = resizeMode
    aspectLock.checked = true
    editedAxis = 'width'
    widthInput.value = '50'
    heightInput.value = '50'
    updateInterface(true)
  })
  fullHdPreset.addEventListener('click', () => applyLongEdgePreset(1920))
  long1080Preset.addEventListener('click', () => applyLongEdgePreset(1080))

  exportButton.addEventListener('click', async () => {
    const calculation = currentCalculation()
    const currentSource = source
    const currentFile = file
    if (!currentSource || !currentFile || !calculation || !isSafe(calculation)) return
    setBusy(root, exportButton, true)
    setEditingDisabled(true)
    clearResults(result)
    setStatus(status, copy.exporting)
    const q = Math.min(1, Math.max(0.4, Number(quality.value) / 100))
    const outputType = imageOutputMime(format.value)
    const extension = outputType === 'image/jpeg' ? '.jpg' : outputType === 'image/png' ? '.png' : '.webp'
    const batch = allFiles.length > 1 ? allFiles.slice() : [currentFile]
    try {
      const outputs: DownloadResult[] = []
      const failed: string[] = []
      for (let index = 0; index < batch.length; index += 1) {
        if (destroyed) return
        const item = batch[index]
        if (batch.length > 1) setStatus(status, `${copy.exporting} ${index + 1} ${english ? 'of' : 'von'} ${batch.length}`)
        let decoded: DecodedImage | null = null
        let output: HTMLCanvasElement | null = null
        try {
          decoded = item === currentFile ? null : await decodeImage(item)
          const src = decoded ?? currentSource
          const size = item === currentFile
            ? calculation
            : resizeMode === 'percent'
              ? calculateImageResize(src.width, src.height, 'percent', calculation.widthValue, calculation.heightValue, false, editedAxis)
              : aspectLock.checked
                ? calculateImageResize(src.width, src.height, 'pixels', calculation.widthValue, calculation.heightValue, true, editedAxis)
                : {
                    width: Math.max(1, Math.round(calculation.widthValue)),
                    height: Math.max(1, Math.round(calculation.heightValue)),
                    widthValue: calculation.widthValue,
                    heightValue: calculation.heightValue,
                  }
          if (!isSafe(size)) throw new Error(copy.overLimit)
          output = document.createElement('canvas')
          output.width = size.width
          output.height = size.height
          const drawing = output.getContext('2d')
          if (!drawing) throw new Error(copy.exportError)
          drawing.imageSmoothingEnabled = true
          drawing.imageSmoothingQuality = 'high'
          drawing.drawImage(src.source, 0, 0, src.width, src.height, 0, 0, size.width, size.height)
          if (outputType === 'image/jpeg') fillJpegBackground(output)
          const blob = await canvasBlob(output, outputType, outputType === 'image/png' ? undefined : q)
          outputs.push({
            blob,
            name: replaceExtension(item.name, `${english ? '-resized' : '-skaliert'}${extension}`),
            description: `${size.width} × ${size.height} px · ${fmtKB(blob.size)}`,
          })
        } catch (itemError) {
          if (batch.length === 1) throw itemError
          failed.push(item.name)
        } finally {
          releaseCanvas(output)
          decoded?.dispose()
        }
      }
      if (destroyed) return
      if (!outputs.length) throw new Error(copy.exportError)
      if (outputs.length > 1) {
        const bundle = await createZipBundleResult(outputs, copy.zipName, locale)
        renderResults(result, bundle ? [bundle, ...outputs] : outputs)
      } else {
        renderResults(result, outputs)
      }
      if (failed.length) setStatus(status, copy.partial(outputs.length, failed), true)
      else setStatus(status, copy.ready)
    } catch (error) {
      const message = english ? copy.exportError : error instanceof Error ? error.message : copy.exportError
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${message}`, true)
    } finally {
      setBusy(root, exportButton, false)
      setEditingDisabled(false)
      updateLiveDimensions()
    }
  })

  function resetValues(): void {
    if (!source) return
    resizeMode = params.mode === 'percent' ? 'percent' : 'pixels'
    modeSelect.value = resizeMode
    const configuredWidth = typeof params.width === 'number' ? params.width : undefined
    const configuredHeight = typeof params.height === 'number' ? params.height : undefined
    editedAxis = configuredWidth === undefined && configuredHeight !== undefined ? 'height' : 'width'
    aspectLock.checked = typeof params.lock_aspect_ratio === 'boolean' ? params.lock_aspect_ratio : true
    widthInput.value = String(configuredWidth ?? (resizeMode === 'percent' ? 100 : source.width))
    heightInput.value = String(configuredHeight ?? (resizeMode === 'percent' ? 100 : source.height))
  }

  function applyLongEdgePreset(longEdge: number): void {
    if (!source) return
    const dimensions = resizeToLongEdge(source.width, source.height, longEdge)
    resizeMode = 'pixels'
    modeSelect.value = resizeMode
    aspectLock.checked = true
    editedAxis = source.width >= source.height ? 'width' : 'height'
    widthInput.value = String(dimensions.width)
    heightInput.value = String(dimensions.height)
    updateInterface(true)
  }

  function updateInterface(syncLockedValue: boolean): void {
    const percent = resizeMode === 'percent'
    const unit = percent ? '%' : 'px'
    widthLabel.textContent = `${copy.width} · ${unit}`
    heightLabel.textContent = `${copy.height} · ${unit}`
    widthInput.step = percent ? 'any' : '1'
    heightInput.step = percent ? 'any' : '1'
    widthInput.min = percent ? '0' : '1'
    heightInput.min = percent ? '0' : '1'
    if (syncLockedValue) syncInputs()
    invalidateResult()
    updateLiveDimensions()
  }

  function syncInputs(): void {
    const calculation = currentCalculation()
    if (!calculation) return
    widthInput.value = numberInputValue(calculation.widthValue)
    heightInput.value = numberInputValue(calculation.heightValue)
  }

  function currentCalculation(): ImageResizeCalculation | null {
    if (!source) return null
    try {
      return calculateImageResize(
        source.width,
        source.height,
        resizeMode,
        widthInput.valueAsNumber,
        heightInput.valueAsNumber,
        aspectLock.checked,
        editedAxis,
      )
    } catch {
      return null
    }
  }

  function updateLiveDimensions(): void {
    if (!source) {
      exportButton.disabled = true
      return
    }
    originalOutput.textContent = `${source.width} × ${source.height} px`
    const calculation = currentCalculation()
    if (!calculation) {
      dimensionsOutput.textContent = '—'
      warning.textContent = copy.invalid
      warning.hidden = false
      exportButton.disabled = true
      return
    }
    dimensionsOutput.textContent = `${calculation.width} × ${calculation.height} px`
    const safe = isSafe(calculation)
    warning.textContent = safe ? '' : copy.overLimit
    warning.hidden = safe
    exportButton.disabled = !safe || root.getAttribute('aria-busy') === 'true'
  }

  function invalidateResult(): void {
    clearResults(result)
    setStatus(status, '')
  }

  function setEditingDisabled(disabled: boolean): void {
    editingControls.forEach((control) => { control.disabled = disabled })
  }

  function isSafe(calculation: { width: number; height: number }): boolean {
    return calculation.width <= MAX_CANVAS_EDGE
      && calculation.height <= MAX_CANVAS_EDGE
      && calculation.width * calculation.height <= MAX_CANVAS_PIXELS
  }

  return () => {
    destroyed = true
    loadOperation += 1
    source?.dispose()
    source = null
  }
}

function imageOutputMime(value: string): string {
  if (value === 'png') return 'image/png'
  if (value === 'webp') return 'image/webp'
  return 'image/jpeg'
}

function numberInputValue(value: number): string {
  return String(Math.round(value * 100) / 100)
}

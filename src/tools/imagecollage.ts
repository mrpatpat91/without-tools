import Sortable from 'sortablejs'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderResults } from '../utils/files'
import { calculateImageCollageLayout } from '../utils/image-collage'
import type { ImageCollageMode, ImageCollageSourceSize } from '../utils/image-collage'
import { canvasBlob, decodeImage, releaseCanvas } from '../utils/image'

const PREVIEW_MAX_EDGE = 1_200
const PREVIEW_MAX_PIXELS = 1_200_000

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose images',
    drop: 'at least two · selection order is kept',
    layout: 'Layout',
    side: 'Side by side',
    stacked: 'One below another',
    contact: 'Contact sheet',
    format: 'Format',
    gap: 'Gap',
    bg: 'Background',
    order: 'Drag to reorder:',
    downscaled: ' Very large images were reduced automatically.',
    create: 'Combine images',
    minimum: 'Choose at least two images.',
    reading: (index: number, total: number) => `Reading image ${index} of ${total} …`,
    drawing: (index: number, total: number) => `Combining image ${index} of ${total} …`,
    ready: 'One combined image created locally.',
    limited: ' Images were reduced to fit the browser-safe canvas size.',
    failed: 'The images could not be combined on this device.',
    preview: 'Preview of the combined image',
  } : {
    choose: 'Bilder auswählen',
    drop: 'mindestens zwei · Auswahlreihenfolge bleibt erhalten',
    layout: 'Anordnung',
    side: 'nebeneinander',
    stacked: 'untereinander',
    contact: 'als Raster',
    format: 'Format',
    gap: 'Abstand',
    bg: 'Hintergrund',
    order: 'Zum Sortieren ziehen:',
    downscaled: ' Sehr große Bilder wurden automatisch verkleinert.',
    create: 'Bilder zusammenfügen',
    minimum: 'Bitte mindestens zwei Bilder auswählen.',
    reading: (index: number, total: number) => `Lese Bild ${index} von ${total} …`,
    drawing: (index: number, total: number) => `Füge Bild ${index} von ${total} ein …`,
    ready: 'Ein zusammengefügtes Bild lokal erstellt.',
    limited: ' Bilder wurden passend zur browsersicheren Canvas-Größe verkleinert.',
    failed: 'Die Bilder konnten auf diesem Gerät nicht zusammengefügt werden.',
    preview: 'Vorschau des zusammengefügten Bildes',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="imagecollage-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="imagecollage-file" type="file" accept="image/*,.heic,.heif" multiple>
    <div class="row">
      <label class="lbl" for="imagecollage-layout">${copy.layout}</label>
      <select id="imagecollage-layout">
        <option value="side-by-side">${copy.side}</option>
        <option value="stacked">${copy.stacked}</option>
        <option value="contact-sheet">${copy.contact}</option>
      </select>
      <label class="lbl" for="imagecollage-format">${copy.format}</label>
      <select id="imagecollage-format">
        <option value="jpg">JPG</option>
        <option value="png">PNG</option>
      </select>
    </div>
    <div class="row">
      <label class="lbl" for="imagecollage-gap">${copy.gap}: <output id="imagecollage-gapv">24</output> px</label>
      <input id="imagecollage-gap" type="range" min="0" max="100" value="24">
      <label class="lbl" for="imagecollage-bg">${copy.bg}</label>
      <input id="imagecollage-bg" type="color" value="#ffffff">
    </div>
    <p class="license-note" id="imagecollage-order" hidden>${copy.order}</p>
    <ol class="filelist" id="imagecollage-list"></ol>
    <canvas class="preview-canvas imagecollage-preview" id="imagecollage-preview" role="img" aria-label="${copy.preview}" hidden></canvas>
    <div class="btn-row"><button class="btn" id="imagecollage-go" type="button" disabled>${copy.create}</button></div>
    <div class="status" id="imagecollage-status" role="status" aria-live="polite"></div>
    <div class="result" id="imagecollage-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#imagecollage-file')
  const layoutSelect = required<HTMLSelectElement>(root, '#imagecollage-layout')
  const formatSelect = required<HTMLSelectElement>(root, '#imagecollage-format')
  const list = required<HTMLElement>(root, '#imagecollage-list')
  const gapInput = required<HTMLInputElement>(root, '#imagecollage-gap')
  const gapOut = required<HTMLOutputElement>(root, '#imagecollage-gapv')
  const bgInput = required<HTMLInputElement>(root, '#imagecollage-bg')
  const orderNote = required<HTMLElement>(root, '#imagecollage-order')
  let downscaled = false
  const sortable = Sortable.create(list, {
    animation: 0,
    delay: 120,
    delayOnTouchOnly: true,
    onEnd: ({ oldIndex, newIndex }) => {
      if (oldIndex == null || newIndex == null || oldIndex === newIndex) return
      const [moved] = files.splice(oldIndex, 1)
      files.splice(newIndex, 0, moved)
      clearGeneratedOutput()
    },
  })
  function renderOrder(): void {
    list.replaceChildren(...files.map((f) => {
      const li = document.createElement('li')
      li.textContent = f.name
      li.style.cursor = 'grab'
      return li
    }))
    orderNote.hidden = files.length < 2
  }
  const preview = required<HTMLCanvasElement>(root, '#imagecollage-preview')
  const button = required<HTMLButtonElement>(root, '#imagecollage-go')
  const status = required<HTMLElement>(root, '#imagecollage-status')
  const result = required<HTMLElement>(root, '#imagecollage-result')

  let files: File[] = []
  let disposed = false
  let operation = 0

  input.addEventListener('change', () => {
    files = Array.from(input.files ?? [])
    renderOrder()
    resetOutput()
    button.disabled = files.length < 2
    setStatus(status, files.length === 1 ? copy.minimum : '')
  })
  gapInput.addEventListener('input', () => { gapOut.textContent = gapInput.value; clearGeneratedOutput() })
  bgInput.addEventListener('input', clearGeneratedOutput)
  layoutSelect.addEventListener('change', clearGeneratedOutput)
  formatSelect.addEventListener('change', clearGeneratedOutput)

  button.addEventListener('click', async () => {
    if (files.length < 2 || disposed) {
      if (!disposed) setStatus(status, copy.minimum, true)
      return
    }
    const sources = [...files]
    const mode = selectedMode(layoutSelect.value)
    const format = formatSelect.value === 'png' ? 'png' : 'jpg'
    const currentOperation = ++operation
    const sizes: ImageCollageSourceSize[] = []
    downscaled = false
    const gap = Number(gapInput.value) || 0
    const bg = /^#[0-9a-f]{6}$/i.test(bgInput.value) ? bgInput.value : '#ffffff'
    let output: HTMLCanvasElement | null = null

    setBusy(root, button, true)
    setControlsDisabled(true)
    resetOutput()

    const decodedImages: Array<Awaited<ReturnType<typeof decodeImage>>> = []
    try {
      for (let index = 0; index < sources.length; index += 1) {
        setStatus(status, copy.reading(index + 1, sources.length))
        const decoded = await decodeImage(sources[index])
        if (disposed || currentOperation !== operation) {
          decoded.dispose()
          return
        }
        if (decoded.wasDownscaled) downscaled = true
        decodedImages.push(decoded)
        sizes.push({ width: decoded.width, height: decoded.height })
        await yieldToBrowser()
      }

      const layout = calculateImageCollageLayout(sizes, mode, { gap })
      output = document.createElement('canvas')
      output.width = layout.width
      output.height = layout.height
      const context = output.getContext('2d')
      if (!context) throw new Error(copy.failed)
      context.fillStyle = bg
      context.fillRect(0, 0, output.width, output.height)
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'

      for (const placement of layout.placements) {
        setStatus(status, copy.drawing(placement.sourceIndex + 1, sources.length))
        if (disposed || currentOperation !== operation) return
        const decoded = decodedImages[placement.sourceIndex]
        context.drawImage(
          decoded.source,
          0,
          0,
          decoded.width,
          decoded.height,
          placement.x,
          placement.y,
          placement.width,
          placement.height,
        )
        await yieldToBrowser()
      }

      if (disposed || currentOperation !== operation) return
      drawPreview(output, preview, bg)
      const mime = format === 'png' ? 'image/png' : 'image/jpeg'
      const blob = await canvasBlob(output, mime, format === 'jpg' ? .92 : undefined)
      if (disposed || currentOperation !== operation) return
      renderResults(result, [{
        blob,
        name: outputName(mode, format, english),
        description: `${format.toUpperCase()} · ${layout.width} × ${layout.height} px · ${fmtKB(blob.size)}`,
      }])
      setStatus(status, `${copy.ready}${layout.limited ? copy.limited : ''}${downscaled ? copy.downscaled : ''}`)
    } catch {
      if (!disposed && currentOperation === operation) {
        resetOutput()
        setStatus(status, copy.failed, true)
      }
    } finally {
      for (const decoded of decodedImages) decoded.dispose()
      releaseCanvas(output)
      if (!disposed && currentOperation === operation) {
        setBusy(root, button, false)
        setControlsDisabled(false)
        button.disabled = files.length < 2
      }
    }
  })

  function resetOutput(): void {
    clearResults(result)
    preview.hidden = true
    releaseCanvas(preview)
  }

  function clearGeneratedOutput(): void {
    resetOutput()
    setStatus(status, '')
  }

  function setControlsDisabled(disabled: boolean): void {
    input.disabled = disabled
    layoutSelect.disabled = disabled
    formatSelect.disabled = disabled
    gapInput.disabled = disabled
    bgInput.disabled = disabled
    sortable.option('disabled', disabled)
  }

  return () => {
    disposed = true
    operation += 1
    sortable.destroy()
    resetOutput()
  }
}

function selectedMode(value: string): ImageCollageMode {
  if (value === 'stacked' || value === 'contact-sheet') return value
  return 'side-by-side'
}

function outputName(mode: ImageCollageMode, format: string, english: boolean): string {
  const label = mode === 'contact-sheet'
    ? (english ? 'contact-sheet' : 'bilder-raster')
    : mode === 'stacked'
      ? (english ? 'images-stacked' : 'bilder-untereinander')
      : (english ? 'images-side-by-side' : 'bilder-nebeneinander')
  return `${label}.${format}`
}

function drawPreview(source: HTMLCanvasElement, preview: HTMLCanvasElement, bg: string): void {
  const scale = Math.min(
    1,
    PREVIEW_MAX_EDGE / source.width,
    PREVIEW_MAX_EDGE / source.height,
    Math.sqrt(PREVIEW_MAX_PIXELS / (source.width * source.height)),
  )
  preview.width = Math.max(1, Math.round(source.width * scale))
  preview.height = Math.max(1, Math.round(source.height * scale))
  const context = preview.getContext('2d')
  if (!context) {
    releaseCanvas(preview)
    throw new Error('Preview canvas is unavailable.')
  }
  context.fillStyle = bg
  context.fillRect(0, 0, preview.width, preview.height)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, source.width, source.height, 0, 0, preview.width, preview.height)
  preview.hidden = false
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

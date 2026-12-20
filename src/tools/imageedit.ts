import type { DecodedImage } from '../utils/image'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas } from '../utils/image'
import { imageTransform, largestInscribedRect, mapImageCropBetweenTransforms, MAX_STRAIGHTEN_DEGREES, type ImageTransform } from '../utils/image-edit'
import { renderTransformedImageCrop } from '../utils/image-crop-render'
import { ManualCropEditor, type ManualCropRenderedSource } from '../utils/manual-crop-editor'
import { cropRectToPixels, type CropConstraint, type CropRatio, type CropRect } from '../utils/manual-crop'

type CropMode = 'free' | 'original' | '1:1' | '4:3' | '3:2' | '16:9'
type CropOrientation = 'landscape' | 'portrait'

const CROP_MODES: readonly CropMode[] = ['free', 'original', '1:1', '4:3', '3:2', '16:9']
const FIXED_RATIOS: Readonly<Record<Exclude<CropMode, 'free' | 'original'>, CropRatio>> = {
  '1:1': { width: 1, height: 1 },
  '4:3': { width: 4, height: 3 },
  '3:2': { width: 3, height: 2 },
  '16:9': { width: 16, height: 9 },
}

export function imageEditRotationDelta(
  direction: 'left' | 'right',
  mirrorHorizontal: boolean,
  mirrorVertical: boolean,
): number {
  const visualRight = mirrorHorizontal === mirrorVertical ? 1 : -1
  return direction === 'right' ? visualRight : -visualRight
}

export function imageEditOutputSize(crop: Pick<CropRect, 'width' | 'height'>, constraint: CropConstraint): { width: number; height: number } {
  if (constraint.ratio) {
    const ratio = reducedRatio(constraint.ratio.width, constraint.ratio.height)
    const units = Math.max(1, Math.round(Math.min(crop.width / ratio.width, crop.height / ratio.height)))
    return { width: units * ratio.width, height: units * ratio.height }
  }
  return { width: Math.max(1, Math.round(crop.width)), height: Math.max(1, Math.round(crop.height)) }
}

/** Returns the selected fixed ratio, optionally with its width and height exchanged. */
export function imageEditFixedRatio(mode: CropMode, portrait = false): CropRatio | null {
  const ratio = mode === 'free' || mode === 'original' ? null : FIXED_RATIOS[mode]
  if (!ratio || !portrait || ratio.width === ratio.height) return ratio
  return { width: ratio.height, height: ratio.width }
}

function imageEditSupportsCropOrientation(mode: CropMode): boolean {
  const ratio = imageEditFixedRatio(mode)
  return Boolean(ratio && ratio.width !== ratio.height)
}

export function imageEditCropOrientationLabels(
  locale: 'de' | 'en',
  mode: CropMode,
  orientation: CropOrientation,
): { text: string; ariaLabel: string } | null {
  if (!imageEditSupportsCropOrientation(mode)) return null
  const ratio = imageEditFixedRatio(mode, orientation === 'portrait')!
  const nextOrientation: CropOrientation = orientation === 'portrait' ? 'landscape' : 'portrait'
  const nextRatio = imageEditFixedRatio(mode, nextOrientation === 'portrait')!
  const english = locale === 'en'
  const currentName = orientation === 'portrait'
    ? english ? 'Portrait' : 'Hochformat'
    : english ? 'Landscape' : 'Querformat'
  const nextName = nextOrientation === 'portrait'
    ? english ? 'Portrait' : 'Hochformat'
    : english ? 'Landscape' : 'Querformat'
  const current = `${currentName} ${ratio.width}:${ratio.height}`
  const next = `${nextName} ${nextRatio.width}:${nextRatio.height}`
  return {
    text: `${english ? 'Orientation' : 'Ausrichtung'}: ${currentName} · ${ratio.width}:${ratio.height}`,
    ariaLabel: english
      ? `Crop orientation: ${current}. Switch to ${next}.`
      : `Ausrichtung des Ausschnitts: ${current}. Zu ${next} wechseln.`,
  }
}

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose one image',
    formats: 'JPG · PNG · HEIC · WebP',
    rotateLeft: 'Rotate 90° left',
    rotateRight: 'Rotate 90° right',
    mirrorHorizontal: 'Flip horizontally',
    mirrorVertical: 'Flip vertically',
    reset: 'Reset edits',
    straighten: 'Straighten',
    downscaled: 'Very large image was reduced automatically.',
    crop: 'Crop ratio',
    free: 'Free',
    original: 'Original ratio',
    editor: 'Use or adjust the image crop',
    help: 'The default is ready · drag to reposition · resize at corners or edges · pinch or use Zoom',
    exportFormat: 'Output format',
    export: 'Export image',
    loading: 'Loading image …',
    loadError: 'The image could not be loaded.',
    chooseCrop: 'The default crop is ready. Adjust it only if needed.',
    exporting: 'Creating image from the original pixels …',
    exportError: 'The image could not be exported.',
    tooLarge: 'The crop is too large for safe export on this device. Choose a smaller crop or resize the image first.',
    ready: 'Image created from the original resolution.',
    originalExport: 'Without an adjustment, the full image is used; fixed ratios use the largest centred area. Very large photos are reduced to max. 4096 px / 16 MP on load, and straightening resamples the image.',
  } : {
    choose: 'Ein Bild auswählen',
    formats: 'JPG · PNG · HEIC · WebP',
    rotateLeft: '90° nach links drehen',
    rotateRight: '90° nach rechts drehen',
    mirrorHorizontal: 'Horizontal spiegeln',
    mirrorVertical: 'Vertikal spiegeln',
    reset: 'Bearbeitung zurücksetzen',
    straighten: 'Gerade ausrichten',
    downscaled: 'Sehr großes Bild wurde automatisch verkleinert.',
    crop: 'Seitenverhältnis',
    free: 'Frei',
    original: 'Originalformat',
    editor: 'Bild-Ausschnitt verwenden oder anpassen',
    help: 'Standard ist direkt nutzbar · zum Verschieben ziehen · an Ecken oder Kanten ändern · Pinch oder Zoom verwenden',
    exportFormat: 'Ausgabeformat',
    export: 'Bild exportieren',
    loading: 'Lade Bild …',
    loadError: 'Das Bild konnte nicht geladen werden.',
    chooseCrop: 'Der Standardausschnitt ist bereit. Nur bei Bedarf anpassen.',
    exporting: 'Erstelle Bild aus den Originalpixeln …',
    exportError: 'Das Bild konnte nicht exportiert werden.',
    tooLarge: 'Der Ausschnitt ist für eine sichere Ausgabe auf diesem Gerät zu groß. Bitte einen kleineren Bereich wählen oder das Bild zuerst verkleinern.',
    ready: 'Bild aus der Originalauflösung erstellt.',
    originalExport: 'Ohne Anpassung wird das ganze Bild verwendet; feste Formate nutzen den größten mittigen Bereich. Sehr große Fotos werden beim Laden auf max. 4096 px / 16 MP begrenzt; beim Begradigen wird das Bild neu gerastert.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="imageedit-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="imageedit-file" type="file" accept="image/*,.heic,.heif">
    <div class="filelist" id="imageedit-list"></div>
    <div class="imageedit-controls" id="imageedit-controls" hidden>
      <div class="imageedit-actions" role="group" aria-label="${english ? 'Rotate and flip' : 'Drehen und spiegeln'}">
        <button class="btn ghost" id="imageedit-left" type="button">${copy.rotateLeft}</button>
        <button class="btn ghost" id="imageedit-right" type="button">${copy.rotateRight}</button>
        <button class="btn ghost" id="imageedit-mirror-h" type="button" aria-pressed="false">${copy.mirrorHorizontal}</button>
        <button class="btn ghost" id="imageedit-mirror-v" type="button" aria-pressed="false">${copy.mirrorVertical}</button>
        <button class="btn ghost imageedit-reset" id="imageedit-reset" type="button">${copy.reset}</button>
      </div>
      <div class="frow">
        <label class="fl" for="imageedit-straighten">${copy.straighten}: <output id="imageedit-straighten-value">0</output>°</label>
        <input id="imageedit-straighten" type="range" min="-${MAX_STRAIGHTEN_DEGREES}" max="${MAX_STRAIGHTEN_DEGREES}" step="0.5" value="0">
      </div>
      <div class="imageedit-fields">
        <div class="frow">
          <label class="fl" for="imageedit-crop">${copy.crop}</label>
          <select id="imageedit-crop">
            <option value="free">${copy.free}</option>
            <option value="original" selected>${copy.original}</option>
            <option value="1:1">1:1</option>
            <option value="4:3">4:3</option>
            <option value="3:2">3:2</option>
            <option value="16:9">16:9</option>
          </select>
          <button class="btn ghost imageedit-orientation" id="imageedit-orientation" type="button" aria-pressed="false" hidden></button>
        </div>
        <div class="frow">
          <label class="fl" for="imageedit-format">${copy.exportFormat}</label>
          <select id="imageedit-format">
            <option value="jpg" selected>JPG</option>
            <option value="png">PNG</option>
            <option value="webp">WebP</option>
          </select>
        </div>
      </div>
      <div id="imageedit-crop-editor"></div>
      <p class="imageedit-help">${copy.help}</p>
      <p class="license-note">${copy.originalExport}</p>
      <div class="btn-row"><button class="btn" id="imageedit-go" type="button" disabled>${copy.export}</button></div>
    </div>
    <div class="status" id="imageedit-status" role="status"></div>
    <div class="result" id="imageedit-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#imageedit-file')
  const list = required<HTMLElement>(root, '#imageedit-list')
  const controls = required<HTMLElement>(root, '#imageedit-controls')
  const cropHost = required<HTMLElement>(root, '#imageedit-crop-editor')
  const rotateLeft = required<HTMLButtonElement>(root, '#imageedit-left')
  const rotateRight = required<HTMLButtonElement>(root, '#imageedit-right')
  const mirrorH = required<HTMLButtonElement>(root, '#imageedit-mirror-h')
  const mirrorV = required<HTMLButtonElement>(root, '#imageedit-mirror-v')
  const resetButton = required<HTMLButtonElement>(root, '#imageedit-reset')
  const cropSelect = required<HTMLSelectElement>(root, '#imageedit-crop')
  const orientationButton = required<HTMLButtonElement>(root, '#imageedit-orientation')
  const format = required<HTMLSelectElement>(root, '#imageedit-format')
  const exportButton = required<HTMLButtonElement>(root, '#imageedit-go')
  const status = required<HTMLElement>(root, '#imageedit-status')
  const result = required<HTMLElement>(root, '#imageedit-result')

  const straightenInput = required<HTMLInputElement>(root, '#imageedit-straighten')
  const straightenValue = required<HTMLOutputElement>(root, '#imageedit-straighten-value')
  let file: File | null = null
  let base: DecodedImage | null = null
  let source: DecodedImage | null = null
  let angle = 0
  let quarterTurns = 0
  let mirrorHorizontal = false
  let mirrorVertical = false
  let cropOrientation: CropOrientation = 'landscape'
  let loadOperation = 0
  let destroyed = false

  const cropEditor = new ManualCropEditor(cropHost, {
    idPrefix: 'imageedit-crop',
    locale,
    ariaLabel: copy.editor,
    useDefaultSelection: true,
    onChange: (selection) => {
      exportButton.disabled = !source || !cropEditor.getEffectiveSelection() || root.getAttribute('aria-busy') === 'true'
      clearResults(result)
      if (source) setStatus(status, selection ? '' : copy.chooseCrop)
    },
  })

  input.addEventListener('change', async () => {
    const operation = ++loadOperation
    const selected = input.files?.[0] ?? null
    file = selected
    renderFileList(list, selected ? [selected] : [])
    clearResults(result)
    setStatus(status, '')
    controls.hidden = true
    cropEditor.setSource(null)
    disposeImages()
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
      base = decoded
      source = decoded
      resetTransformState()
      controls.hidden = false
      updateCropSource(null)
      updateButtons()
      setStatus(status, decoded.wasDownscaled ? `${copy.chooseCrop} ${copy.downscaled}` : copy.chooseCrop)
    } catch (error) {
      if (destroyed || operation !== loadOperation) return
      const detail = !english && error instanceof Error ? ` ${error.message}` : ''
      setStatus(status, `${copy.loadError}${detail}`, true)
    } finally {
      if (!destroyed && operation === loadOperation) {
        root.setAttribute('aria-busy', 'false')
        exportButton.disabled = !source || !cropEditor.getEffectiveSelection()
      }
    }
  })

  straightenInput.addEventListener('input', () => { straightenValue.textContent = straightenInput.value })
  straightenInput.addEventListener('change', () => {
    if (!base) return
    const next = Number(straightenInput.value) || 0
    if (next === angle) return
    angle = next
    applyStraighten()
    updateCropSource(null)
    clearResults(result)
    setStatus(status, copy.chooseCrop)
  })
  rotateLeft.addEventListener('click', () => changeTransform(() => {
    quarterTurns += imageEditRotationDelta('left', mirrorHorizontal, mirrorVertical)
  }))
  rotateRight.addEventListener('click', () => changeTransform(() => {
    quarterTurns += imageEditRotationDelta('right', mirrorHorizontal, mirrorVertical)
  }))
  mirrorH.addEventListener('click', () => changeTransform(() => { mirrorHorizontal = !mirrorHorizontal }))
  mirrorV.addEventListener('click', () => changeTransform(() => { mirrorVertical = !mirrorVertical }))
  resetButton.addEventListener('click', () => {
    if (!source) return
    resetTransformState()
    updateCropSource(null)
    updateButtons()
    clearResults(result)
    setStatus(status, copy.chooseCrop)
  })
  cropSelect.addEventListener('change', () => {
    if (!source) return
    cropEditor.setConstraint(currentConstraint(currentTransform()))
    updateCropOrientationButton()
    clearResults(result)
  })
  orientationButton.addEventListener('click', () => {
    if (!source || !imageEditSupportsCropOrientation(currentCropMode())) return
    cropOrientation = cropOrientation === 'landscape' ? 'portrait' : 'landscape'
    cropEditor.setConstraint(currentConstraint(currentTransform()))
    updateCropOrientationButton()
    clearResults(result)
  })
  format.addEventListener('change', () => {
    clearResults(result)
    setStatus(status, cropEditor.getSelection() ? '' : copy.chooseCrop)
  })

  exportButton.addEventListener('click', async () => {
    const currentSource = source
    const currentFile = file
    const selection = cropEditor.getEffectiveSelection()
    if (!currentSource || !currentFile || !selection) {
      setStatus(status, copy.chooseCrop, true)
      return
    }
    setBusy(root, exportButton, true)
    setExportLocked(true)
    clearResults(result)
    setStatus(status, copy.exporting)
    let output: HTMLCanvasElement | null = null
    try {
      const transform = currentTransform()
      const constraint = cropSelect.value === 'original' ? {} : currentConstraint(transform)
      const crop = cropRectToPixels(selection, transformedBounds(transform), constraint)
      const outputSize = imageEditOutputSize(crop, constraint)
      output = renderTransformedImageCrop(currentSource, transform, crop, outputSize)
      const outputType = imageOutputMime(format.value)
      if (outputType === 'image/jpeg') fillJpegBackground(output)
      const blob = await canvasBlob(output, outputType, outputType === 'image/png' ? undefined : .92)
      if (destroyed || currentSource !== source) return
      const extension = outputType === 'image/jpeg' ? '.jpg' : outputType === 'image/png' ? '.png' : '.webp'
      const suffix = `${english ? '-edited' : '-bearbeitet'}${extension}`
      renderResults(result, [{
        blob,
        name: replaceExtension(currentFile.name, suffix),
        description: `${outputSize.width} × ${outputSize.height} px · ${fmtKB(blob.size)}`,
      }])
      if (english) result.querySelectorAll<HTMLButtonElement>('.result-item .btn').forEach((control) => { control.textContent = 'Download' })
      setStatus(status, copy.ready)
    } catch (error) {
      const tooLarge = error instanceof RangeError
      const message = tooLarge ? copy.tooLarge : english ? copy.exportError : error instanceof Error ? error.message : copy.exportError
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${message}`, true)
    } finally {
      releaseCanvas(output)
      setExportLocked(false)
      setBusy(root, exportButton, false)
      exportButton.disabled = !source || !cropEditor.getEffectiveSelection()
    }
  })

  function resetTransformState(): void {
    quarterTurns = 0
    angle = 0
    straightenInput.value = '0'
    straightenValue.textContent = '0'
    if (base) applyStraighten()
    mirrorHorizontal = false
    mirrorVertical = false
    cropSelect.value = typeof params.crop === 'string' ? params.crop : 'original'
    cropOrientation = params.orientation === 'portrait' ? 'portrait' : 'landscape'
    updateCropOrientationButton()
  }

  function applyStraighten(): void {
    if (!base) return
    const previous = source
    if (angle === 0) {
      source = base
    } else {
      const size = largestInscribedRect(base.width, base.height, angle)
      const canvas = document.createElement('canvas')
      canvas.width = size.width
      canvas.height = size.height
      const context = canvas.getContext('2d')
      if (!context) {
        source = base
      } else {
        context.imageSmoothingEnabled = true
        context.imageSmoothingQuality = 'high'
        context.translate(size.width / 2, size.height / 2)
        context.rotate(angle * Math.PI / 180)
        context.drawImage(base.source, -base.width / 2, -base.height / 2, base.width, base.height)
        source = {
          source: canvas,
          width: size.width,
          height: size.height,
          originalWidth: base.originalWidth,
          originalHeight: base.originalHeight,
          wasDownscaled: base.wasDownscaled,
          dispose: () => releaseCanvas(canvas),
        }
      }
    }
    if (previous && previous !== base && previous !== source) previous.dispose()
  }

  function disposeImages(): void {
    if (source && source !== base) source.dispose()
    base?.dispose()
    base = null
    source = null
  }

  function changeTransform(change: () => void): void {
    if (!source) return
    const previousTransform = currentTransform()
    const previousSelection = cropEditor.getSelection()
    change()
    const nextTransform = currentTransform()
    const mapped = previousSelection
      ? mapImageCropBetweenTransforms(previousSelection, previousTransform, nextTransform)
      : null
    updateCropSource(mapped)
    updateButtons()
    clearResults(result)
    setStatus(status, mapped ? '' : copy.chooseCrop)
  }

  function updateCropSource(selection: CropRect | null): void {
    if (!source) {
      cropEditor.setSource(null)
      return
    }
    const transform = currentTransform()
    cropEditor.setConstraint({})
    cropEditor.setSource(transformedPreviewSource(source, transform))
    cropEditor.setConstraint(currentConstraint(transform))
    if (selection) cropEditor.setSelection(selection)
  }

  function currentTransform(): ImageTransform {
    if (!source) throw new Error(copy.loadError)
    return imageTransform(source.width, source.height, quarterTurns, mirrorHorizontal, mirrorVertical)
  }

  function currentConstraint(transform: ImageTransform): CropConstraint {
    const mode = currentCropMode()
    if (mode === 'free') return {}
    if (mode === 'original') return { ratio: reducedRatio(transform.width, transform.height) }
    return { ratio: imageEditFixedRatio(mode, cropOrientation === 'portrait')! }
  }

  function currentCropMode(): CropMode {
    return CROP_MODES.includes(cropSelect.value as CropMode) ? cropSelect.value as CropMode : 'free'
  }

  function updateCropOrientationButton(): void {
    const mode = currentCropMode()
    const labels = imageEditCropOrientationLabels(english ? 'en' : 'de', mode, cropOrientation)
    orientationButton.hidden = !labels
    if (!labels) return
    orientationButton.textContent = labels.text
    orientationButton.setAttribute('aria-pressed', String(cropOrientation === 'portrait'))
    orientationButton.setAttribute('aria-label', labels.ariaLabel)
  }

  function updateButtons(): void {
    mirrorH.setAttribute('aria-pressed', String(mirrorHorizontal))
    mirrorV.setAttribute('aria-pressed', String(mirrorVertical))
  }

  function setExportLocked(locked: boolean): void {
    input.disabled = locked
    cropHost.toggleAttribute('inert', locked)
    for (const control of [straightenInput, rotateLeft, rotateRight, mirrorH, mirrorV, resetButton, cropSelect, orientationButton, format]) {
      control.disabled = locked
    }
  }

  return () => {
    destroyed = true
    loadOperation += 1
    cropEditor.destroy()
    disposeImages()
  }
}

function imageOutputMime(value: string): string {
  if (value === 'png') return 'image/png'
  if (value === 'webp') return 'image/webp'
  return 'image/jpeg'
}

function transformedPreviewSource(source: DecodedImage, transform: ImageTransform): ManualCropRenderedSource {
  return {
    width: transform.width,
    height: transform.height,
    draw: (context, destination) => {
      const [a, b, c, d, e, f] = transform.matrix
      const scaleX = destination.width / transform.width
      const scaleY = destination.height / transform.height
      context.setTransform(
        scaleX * a,
        scaleY * b,
        scaleX * c,
        scaleY * d,
        destination.x + scaleX * e,
        destination.y + scaleY * f,
      )
      context.drawImage(source.source, 0, 0, source.width, source.height)
      context.setTransform(1, 0, 0, 1, 0, 0)
    },
  }
}

function transformedBounds(transform: ImageTransform) {
  return { x: 0, y: 0, width: transform.width, height: transform.height }
}

function reducedRatio(width: number, height: number): CropRatio {
  const divisor = greatestCommonDivisor(width, height)
  return { width: width / divisor, height: height / divisor }
}

function greatestCommonDivisor(first: number, second: number): number {
  let a = Math.abs(first)
  let b = Math.abs(second)
  while (b) [a, b] = [b, a % b]
  return a || 1
}

import type { DecodedImage } from '../utils/image'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas } from '../utils/image'
import { renderDecodedImageCrop } from '../utils/image-crop-render'
import { ManualCropEditor } from '../utils/manual-crop-editor'
import { cropRectToPixels, type CropRatio } from '../utils/manual-crop'

interface SocialPreset {
  id: string
  labelDe: string
  labelEn: string
  width: number
  height: number
}

const PRESETS: readonly SocialPreset[] = [
  { id: 'instagram_post', labelDe: 'Instagram Post 1:1', labelEn: 'Instagram Post 1:1', width: 1080, height: 1080 },
  { id: 'instagram_portrait', labelDe: 'Instagram Portrait 4:5', labelEn: 'Instagram Portrait 4:5', width: 1080, height: 1350 },
  { id: 'instagram_story', labelDe: 'Story/Reel 9:16', labelEn: 'Story/Reel 9:16', width: 1080, height: 1920 },
  { id: 'tiktok', labelDe: 'TikTok 9:16', labelEn: 'TikTok 9:16', width: 1080, height: 1920 },
  { id: 'youtube_thumbnail', labelDe: 'YouTube Thumbnail 16:9', labelEn: 'YouTube Thumbnail 16:9', width: 1280, height: 720 },
  { id: 'linkedin_banner', labelDe: 'LinkedIn-Banner 4:1', labelEn: 'LinkedIn Banner 4:1', width: 1584, height: 396 },
  { id: 'x_header', labelDe: 'X-Header 3:1', labelEn: 'X Header 3:1', width: 1500, height: 500 },
]

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    format: 'Format',
    choose: 'Choose image',
    formats: 'JPG · PNG · HEIC · WebP',
    editor: 'Use or adjust the crop for the selected social format',
    help: 'A centred crop is ready · drag to reposition · resize at corners or edges · pinch or use Zoom',
    export: 'Export JPG',
    loading: 'Loading image …',
    loadError: 'The image could not be loaded.',
    chooseCrop: 'The centred format crop is ready. Adjust it only if needed.',
    exporting: 'Creating JPG from the original image …',
    exportError: 'The JPG could not be created.',
    ready: 'JPG created at the exact target resolution.',
  } : {
    format: 'Format',
    choose: 'Bild auswählen',
    formats: 'JPG · PNG · HEIC · WebP',
    editor: 'Ausschnitt für das gewählte Social-Format verwenden oder anpassen',
    help: 'Mittiger Ausschnitt ist bereit · zum Verschieben ziehen · an Ecken oder Kanten ändern · Pinch oder Zoom verwenden',
    export: 'JPG exportieren',
    loading: 'Bild wird geladen …',
    loadError: 'Das Bild konnte nicht geladen werden.',
    chooseCrop: 'Der mittige Formatausschnitt ist bereit. Nur bei Bedarf anpassen.',
    exporting: 'JPG wird aus dem Originalbild erstellt …',
    exportError: 'Das JPG konnte nicht erstellt werden.',
    ready: 'JPG in exakter Zielauflösung erstellt.',
  }

  setTrustedMarkup(root, `
    <div class="row social-format-row">
      <div class="frow social-format-field">
        <label class="fl" for="social-format">${copy.format}</label>
        <select id="social-format">
          ${PRESETS.map((preset) => `<option value="${preset.id}"${params.preset === preset.id ? ' selected' : ''}>${english ? preset.labelEn : preset.labelDe} (${preset.width} × ${preset.height})</option>`).join('')}
        </select>
      </div>
    </div>
    <label class="drop" for="social-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="social-file" type="file" accept="image/*,.heic,.heif">
    <div class="filelist" id="social-list"></div>
    <div class="social-editor" id="social-editor" hidden>
      <div id="social-crop"></div>
      <p class="social-help">${copy.help}</p>
      <p class="social-resolution" id="social-resolution"></p>
      <div class="btn-row"><button class="btn" id="social-go" type="button" disabled>${copy.export}</button></div>
    </div>
    <div class="status" id="social-status" role="status"></div>
    <div class="result" id="social-result"></div>
  `)

  const format = required<HTMLSelectElement>(root, '#social-format')
  const input = required<HTMLInputElement>(root, '#social-file')
  const list = required<HTMLElement>(root, '#social-list')
  const editorHolder = required<HTMLElement>(root, '#social-editor')
  const cropHost = required<HTMLElement>(root, '#social-crop')
  const resolution = required<HTMLElement>(root, '#social-resolution')
  const button = required<HTMLButtonElement>(root, '#social-go')
  const status = required<HTMLElement>(root, '#social-status')
  const result = required<HTMLElement>(root, '#social-result')

  let selected = PRESETS.find((preset) => preset.id === params.preset) ?? PRESETS[0]
  let source: DecodedImage | null = null
  let sourceFile: File | null = null
  let loadOperation = 0
  let destroyed = false

  const cropEditor = new ManualCropEditor(cropHost, {
    idPrefix: 'social-crop',
    locale,
    ariaLabel: copy.editor,
    constraint: { ratio: presetRatio(selected) },
    useDefaultSelection: true,
    onChange: (selection) => {
      button.disabled = !source || !cropEditor.getEffectiveSelection() || root.getAttribute('aria-busy') === 'true'
      clearResults(result)
      setStatus(status, source && !selection ? copy.chooseCrop : '')
    },
  })

  updateFormatText()

  format.addEventListener('change', () => {
    selected = PRESETS.find((preset) => preset.id === format.value) ?? PRESETS[0]
    cropEditor.setConstraint({ ratio: presetRatio(selected) })
    updateFormatText()
    clearResults(result)
  })

  input.addEventListener('change', async () => {
    const operation = ++loadOperation
    const file = input.files?.[0] ?? null
    sourceFile = file
    renderFileList(list, file ? [file] : [])
    clearResults(result)
    editorHolder.hidden = true
    cropEditor.setSource(null)
    source?.dispose()
    source = null
    root.setAttribute('aria-busy', 'false')
    if (!file) {
      setStatus(status, '')
      return
    }

    root.setAttribute('aria-busy', 'true')
    setStatus(status, copy.loading)
    try {
      const decoded = await decodeImage(file)
      if (destroyed || operation !== loadOperation || sourceFile !== file) {
        decoded.dispose()
        return
      }
      source = decoded
      cropEditor.setSource(decoded)
      editorHolder.hidden = false
      setStatus(status, copy.chooseCrop)
    } catch (error) {
      if (destroyed || operation !== loadOperation) return
      const detail = error instanceof Error && !english ? ` ${error.message}` : ''
      setStatus(status, `${copy.loadError}${detail}`, true)
    } finally {
      if (!destroyed && operation === loadOperation) {
        root.setAttribute('aria-busy', 'false')
        button.disabled = !source || !cropEditor.getEffectiveSelection()
      }
    }
  })

  button.addEventListener('click', async () => {
    const currentSource = source
    const selection = cropEditor.getEffectiveSelection()
    if (!currentSource || !selection) {
      setStatus(status, copy.chooseCrop, true)
      return
    }
    setBusy(root, button, true)
    setExportLocked(true)
    clearResults(result)
    setStatus(status, copy.exporting)
    let output: HTMLCanvasElement | null = null
    try {
      const constraint = { ratio: presetRatio(selected) }
      const crop = cropRectToPixels(selection, sourceBounds(currentSource), constraint)
      output = renderDecodedImageCrop(currentSource, crop, { width: selected.width, height: selected.height })
      fillJpegBackground(output)
      const blob = await canvasBlob(output, 'image/jpeg', 0.93)
      if (destroyed || currentSource !== source) return
      const name = `social-${selected.id}-${selected.width}x${selected.height}.jpg`
      renderResults(result, [{
        blob,
        name,
        description: `${selected.width} × ${selected.height} · JPG · ${fmtKB(blob.size)}`,
      }])
      if (english) result.querySelectorAll<HTMLButtonElement>('.result-item .btn').forEach((control) => { control.textContent = 'Download' })
      setStatus(status, copy.ready)
    } catch (error) {
      const detail = error instanceof Error && !english ? ` ${error.message}` : ''
      setStatus(status, `${copy.exportError}${detail}`, true)
    } finally {
      releaseCanvas(output)
      setExportLocked(false)
      setBusy(root, button, false)
      button.disabled = !source || !cropEditor.getEffectiveSelection()
    }
  })

  function updateFormatText(): void {
    resolution.textContent = `${english ? selected.labelEn : selected.labelDe} · ${selected.width} × ${selected.height} px`
  }

  function setExportLocked(locked: boolean): void {
    input.disabled = locked
    format.disabled = locked
    cropHost.toggleAttribute('inert', locked)
  }

  return () => {
    destroyed = true
    loadOperation += 1
    cropEditor.destroy()
    source?.dispose()
    source = null
  }
}

function presetRatio(preset: SocialPreset): CropRatio {
  const divisor = greatestCommonDivisor(preset.width, preset.height)
  return { width: preset.width / divisor, height: preset.height / divisor }
}

function sourceBounds(source: DecodedImage) {
  return { x: 0, y: 0, width: source.width, height: source.height }
}

function greatestCommonDivisor(first: number, second: number): number {
  let a = Math.abs(first)
  let b = Math.abs(second)
  while (b) [a, b] = [b, a % b]
  return a || 1
}

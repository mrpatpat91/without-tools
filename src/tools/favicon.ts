import type { DecodedImage } from '../utils/image'
import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import { canvasBlob, decodeImage, releaseCanvas } from '../utils/image'
import { renderDecodedImageCrop } from '../utils/image-crop-render'
import { ManualCropEditor } from '../utils/manual-crop-editor'
import { cropRectToPixels, type CropRect } from '../utils/manual-crop'
import { zipSync } from 'fflate'
import { buildIco, faviconHtmlSnippet, faviconManifest } from '../utils/imga-favicon'

const FAVICON_SIZES = [16, 32, 48, 180, 192, 512] as const
const SVG_RASTER_EDGE = 512
const SQUARE_CROP = { ratio: { width: 1, height: 1 } } as const

export function mount(context: ToolContext): () => void {
  const { root } = context
  const en = isEnglish(context)
  const text = en ? {
    choose: 'Choose an image',
    formats: 'JPG · PNG · SVG · HEIC · WebP',
    snippet: 'HTML snippet for your <head>',
    copy: 'Copy',
    copied: 'Copied.',
    downscaled: ' Very large image was reduced automatically.',
    create: 'Create favicon set (ICO + PNG)',
    loadingImage: 'Loading image …',
    loading: 'Creating favicons …',
    done: 'Favicon set (ICO, PNGs, manifest) created. No file was uploaded.',
    chooseFirst: 'Choose an image first.',
    loadError: 'The image could not be loaded.',
    error: 'Favicons could not be created.',
    download: 'Download',
    description: 'PNG · square image crop',
    note: 'A centred square crop is ready automatically and can be adjusted directly on the image. Download the complete ZIP set or any PNG size separately.',
    cropLabel: 'Use or adjust the square favicon crop',
    set: 'ZIP · ICO, PNGs, site.webmanifest',
  } : {
    choose: 'Bild auswählen',
    formats: 'JPG · PNG · SVG · HEIC · WebP',
    snippet: 'HTML-Snippet für den <head>',
    copy: 'Kopieren',
    copied: 'Kopiert.',
    downscaled: ' Sehr großes Bild wurde automatisch verkleinert.',
    create: 'Favicon-Set erstellen (ICO + PNG)',
    loadingImage: 'Lade Bild …',
    loading: 'Erstelle Favicons …',
    done: 'Favicon-Set (ICO, PNGs, Manifest) erstellt. Keine Datei wurde hochgeladen.',
    chooseFirst: 'Bitte zuerst ein Bild auswählen.',
    loadError: 'Das Bild konnte nicht geladen werden.',
    error: 'Favicons konnten nicht erstellt werden.',
    download: 'Herunterladen',
    description: 'PNG · quadratischer Bildausschnitt',
    note: 'Ein mittiger quadratischer Ausschnitt ist automatisch bereit und kann direkt im Bild angepasst werden. Das vollständige ZIP-Set und jede PNG-Größe stehen zum Download bereit.',
    cropLabel: 'Quadratischen Favicon-Ausschnitt verwenden oder anpassen',
    set: 'ZIP · ICO, PNGs, site.webmanifest',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="favicon-file"><b>${text.choose}</b>${text.formats}</label>
    <input class="visually-hidden" id="favicon-file" type="file" accept="image/*,.svg,.heic,.heif">
    <div class="filelist" id="favicon-list"></div>
    <p class="license-note">${text.note}</p>
    <div id="favicon-crop" hidden></div>
    <div class="btn-row"><button class="btn" id="favicon-go" type="button" disabled>${text.create}</button></div>
    <div class="status" id="favicon-status" role="status"></div>
    <div class="result" id="favicon-result" aria-live="polite"></div>
    <div id="favicon-snippet-box" hidden>
      <p class="license-note">${text.snippet}</p>
      <pre><code id="favicon-snippet"></code></pre>
      <div class="btn-row"><button class="btn ghost" id="favicon-copy" type="button">${text.copy}</button></div>
    </div>
  `)

  const input = required<HTMLInputElement>(root, '#favicon-file')
  const list = required<HTMLElement>(root, '#favicon-list')
  const cropHost = required<HTMLElement>(root, '#favicon-crop')
  const button = required<HTMLButtonElement>(root, '#favicon-go')
  const status = required<HTMLElement>(root, '#favicon-status')
  const result = required<HTMLElement>(root, '#favicon-result')
  const snippetBox = required<HTMLElement>(root, '#favicon-snippet-box')
  const snippetCode = required<HTMLElement>(root, '#favicon-snippet')
  const copyButton = required<HTMLButtonElement>(root, '#favicon-copy')
  const onCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(snippetCode.textContent ?? '')
      setStatus(status, text.copied)
    } catch {
      const range = document.createRange()
      range.selectNodeContents(snippetCode)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  }
  copyButton.addEventListener('click', onCopy)
  let file: File | null = null
  let source: DecodedImage | null = null
  let operation = 0
  let loading = false
  let exporting = false
  let destroyed = false

  const cropEditor = new ManualCropEditor(cropHost, {
    idPrefix: 'favicon-crop',
    locale: en ? 'en' : 'de',
    constraint: SQUARE_CROP,
    ariaLabel: text.cropLabel,
    useDefaultSelection: true,
    onChange: () => {
      if (destroyed) return
      clearResults(result)
      if (!loading && !exporting) setStatus(status, '')
      updateButton()
    },
  })

  const handleFileChange = async (): Promise<void> => {
    const currentOperation = ++operation
    const selected = input.files?.[0] ?? null
    file = selected
    loading = Boolean(selected)
    exporting = false
    input.disabled = false
    cropHost.removeAttribute('inert')
    renderFileList(list, selected ? [selected] : [])
    clearResults(result)
    snippetBox.hidden = true
    cropHost.hidden = true
    cropEditor.setSource(null)
    source?.dispose()
    source = null
    root.setAttribute('aria-busy', String(loading))
    updateButton()
    setStatus(status, selected ? text.loadingImage : '')
    if (!selected) return

    try {
      const decoded = isSvg(selected) ? await decodeSvg(selected) : await decodeImage(selected)
      if (destroyed || currentOperation !== operation || file !== selected) {
        decoded.dispose()
        return
      }
      source = decoded
      cropHost.hidden = false
      cropEditor.setSource(decoded)
      setStatus(status, decoded.wasDownscaled ? text.downscaled.trim() : '')
    } catch (error) {
      if (destroyed || currentOperation !== operation) return
      setStatus(status, `${en ? 'Error' : 'Fehler'}: ${en ? text.loadError : error instanceof Error ? error.message : text.loadError}`, true)
    } finally {
      if (!destroyed && currentOperation === operation) {
        loading = false
        root.setAttribute('aria-busy', 'false')
        updateButton()
      }
    }
  }

  const handleCreate = async (): Promise<void> => {
    const selectedFile = file
    const selectedSource = source
    const selectedCrop = cropEditor.getEffectiveSelection()
    if (!selectedFile || !selectedSource || !selectedCrop) {
      setStatus(status, text.chooseFirst, true)
      return
    }

    const currentOperation = ++operation
    exporting = true
    input.disabled = true
    cropHost.setAttribute('inert', '')
    root.setAttribute('aria-busy', 'true')
    updateButton()
    clearResults(result)
    snippetBox.hidden = true
    setStatus(status, text.loading)
    const canvases: HTMLCanvasElement[] = []
    let handled = false

    try {
      const crop = cropRectToPixels(
        selectedCrop,
        { x: 0, y: 0, width: selectedSource.width, height: selectedSource.height },
        SQUARE_CROP,
      )

      const outputs: Array<{ blob: Blob; name: string; detail: string }> = []
      for (const size of FAVICON_SIZES) {
        canvases.push(renderDecodedImageCrop(selectedSource, crop, { width: size, height: size }))
      }
      for (let index = 0; index < FAVICON_SIZES.length; index += 1) {
        const size = FAVICON_SIZES[index]
        const blob = await canvasBlob(canvases[index], 'image/png')
        if (!isCurrentExport(currentOperation, selectedFile, selectedSource, selectedCrop)) return
        outputs.push({ blob, name: `favicon-${size}x${size}.png`, detail: `${size} × ${size} px · ${text.description}` })
      }

      const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>
      for (const output of outputs) {
        entries[output.name] = new Uint8Array(await output.blob.arrayBuffer())
        if (!isCurrentExport(currentOperation, selectedFile, selectedSource, selectedCrop)) return
      }
      const pngBytes = new Map<number, Uint8Array>()
      for (const output of outputs) {
        const size = Number(/favicon-(\d+)x/.exec(output.name)?.[1])
        pngBytes.set(size, entries[output.name])
      }
      const ico = buildIco([16, 32, 48].map((size) => ({ size, bytes: pngBytes.get(size)! })))
      const manifest = new TextEncoder().encode(faviconManifest())
      entries['favicon.ico'] = ico
      entries['apple-touch-icon.png'] = pngBytes.get(180)!
      entries['android-chrome-192x192.png'] = pngBytes.get(192)!
      entries['android-chrome-512x512.png'] = pngBytes.get(512)!
      entries['favicon-16x16.png'] = pngBytes.get(16)!
      entries['favicon-32x32.png'] = pngBytes.get(32)!
      entries['site.webmanifest'] = manifest
      entries['head-snippet.html'] = new TextEncoder().encode(faviconHtmlSnippet() + '\n')
      for (const name of ['favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'favicon-180x180.png', 'favicon-192x192.png', 'favicon-512x512.png']) delete entries[name]
      const zipped = zipSync(entries, { level: 6 })
      const zipBlob = new Blob([zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer], { type: 'application/zip' })
      outputs.unshift(
        { blob: zipBlob, name: 'favicon-set.zip', detail: text.set },
        { blob: new Blob([ico.slice().buffer as ArrayBuffer], { type: 'image/x-icon' }), name: 'favicon.ico', detail: 'ICO · 16, 32, 48 px' },
        { blob: new Blob([manifest.slice().buffer as ArrayBuffer], { type: 'application/manifest+json' }), name: 'site.webmanifest', detail: 'Web App Manifest' },
      )
      snippetCode.textContent = faviconHtmlSnippet()

      if (!isCurrentExport(currentOperation, selectedFile, selectedSource, selectedCrop)) return
      renderResults(result, outputs.map((output) => ({
        blob: output.blob,
        name: output.name,
        description: `${output.detail} · ${fmtKB(output.blob.size)}`,
      })))
      snippetBox.hidden = false
      setStatus(status, text.done)
      handled = true
    } catch (error) {
      if (!destroyed && currentOperation === operation) {
        setStatus(status, `${en ? 'Error' : 'Fehler'}: ${error instanceof Error ? error.message : text.error}`, true)
        handled = true
      }
    } finally {
      canvases.forEach(releaseCanvas)
      if (!destroyed && currentOperation === operation) {
        exporting = false
        input.disabled = false
        cropHost.removeAttribute('inert')
        root.setAttribute('aria-busy', 'false')
        if (!handled) setStatus(status, '')
        updateButton()
      }
    }
  }

  input.addEventListener('change', handleFileChange)
  button.addEventListener('click', handleCreate)

  function isCurrentExport(
    currentOperation: number,
    selectedFile: File,
    selectedSource: DecodedImage,
    selectedCrop: CropRect,
  ): boolean {
    if (destroyed || currentOperation !== operation || file !== selectedFile || source !== selectedSource) return false
    const currentCrop = cropEditor.getEffectiveSelection()
    return Boolean(currentCrop
      && currentCrop.x === selectedCrop.x
      && currentCrop.y === selectedCrop.y
      && currentCrop.width === selectedCrop.width
      && currentCrop.height === selectedCrop.height)
  }

  function updateButton(): void {
    button.disabled = loading || exporting || !file || !source || !cropEditor.getEffectiveSelection()
  }

  return () => {
    if (destroyed) return
    destroyed = true
    operation += 1
    input.removeEventListener('change', handleFileChange)
    button.removeEventListener('click', handleCreate)
    copyButton.removeEventListener('click', onCopy)
    cropEditor.destroy()
    source?.dispose()
    source = null
    file = null
    input.disabled = false
    root.setAttribute('aria-busy', 'false')
    clearResults(result)
  }
}

function isEnglish(context: ToolContext): boolean {
  const locale = (context as ToolContext & { locale?: string }).locale
  return locale ? locale.toLowerCase().startsWith('en') : /^\/en(?:\/|$)/.test(window.location.pathname)
}

function isSvg(file: File): boolean {
  return file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)
}

async function decodeSvg(file: File): Promise<DecodedImage> {
  if (file.size < 1 || file.size > 5 * 1024 * 1024) throw new Error('SVG')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('SVG'))
      image.src = url
    })
    const naturalWidth = image.naturalWidth || SVG_RASTER_EDGE
    const naturalHeight = image.naturalHeight || SVG_RASTER_EDGE
    const scale = SVG_RASTER_EDGE / Math.max(naturalWidth, naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('SVG')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return {
      source: canvas,
      width: canvas.width,
      height: canvas.height,
      originalWidth: naturalWidth,
      originalHeight: naturalHeight,
      wasDownscaled: false,
      dispose: () => releaseCanvas(canvas),
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

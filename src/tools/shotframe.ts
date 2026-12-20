import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, fmtKB, replaceExtension } from '../utils/files'
import { canvasBlob, decodeImage, releaseCanvas, type DecodedImage } from '../utils/image'
import {
  ASPECT_PRESETS,
  BACKGROUND_PRESETS,
  DEFAULT_SHOT_FRAME_OPTIONS,
  canvasPointToNormalizedImage,
  createDemoScreenshotCanvas,
  normalizeBlurRect,
  renderBeautifiedScreenshot,
  type AspectPresetId,
  type BackgroundPresetId,
  type NormalizedRect,
  type ShotFrameLayout,
  type ShotFrameOptions,
} from '../utils/shot-frame'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    dropTitle: 'Choose screenshot or paste with Cmd/Ctrl+V',
    dropSub: 'PNG · JPG · WebP · HEIC · 100% local',
    demoBtn: 'Load Demo Screenshot',
    backgroundLabel: 'Background',
    aspectLabel: 'Aspect ratio',
    aspectAuto: 'Auto',
    paddingLabel: 'Padding',
    radiusLabel: 'Corner radius',
    windowBar: 'macOS window bar',
    shadow: 'Drop shadow',
    watermark: 'Subtle badge ("0 KB · without.tools")',
    blurHint: 'Tip: Drag directly on the screenshot to permanently pixelate sensitive data.',
    undoBlur: 'Undo Blur',
    clearBlurs: 'Clear Blurs',
    copyPng: 'Copy PNG',
    downloadPng: 'Download PNG',
    copiedPng: 'PNG copied to clipboard.',
    copyUnsupported: 'Clipboard image copy is not supported in this browser — use Download PNG instead.',
    copyFailed: 'Could not copy PNG to clipboard — use Download PNG instead.',
    loaded: (name: string, w: number, h: number) => `Loaded ${name} (${w} × ${h} px).`,
    demoLoaded: 'Demo screenshot loaded. Drag over any credential below to pixelate it.',
    pastedLoaded: (w: number, h: number) => `Pasted screenshot from clipboard (${w} × ${h} px).`,
    blurCount: (count: number) => count === 1 ? '1 redaction area active.' : `${count} redaction areas active.`,
    decodeError: 'Could not decode image. Please choose a valid PNG, JPG, WebP, or HEIC file.',
    readyMeta: (w: number, h: number, size: string) => `${w} × ${h} px · PNG · ${size}`,
  } : {
    dropTitle: 'Screenshot wählen oder mit Cmd/Ctrl+V einfügen',
    dropSub: 'PNG · JPG · WebP · HEIC · 100 % lokal',
    demoBtn: 'Demo-Screenshot laden',
    backgroundLabel: 'Hintergrund',
    aspectLabel: 'Seitenverhältnis',
    aspectAuto: 'Auto',
    paddingLabel: 'Abstand',
    radiusLabel: 'Eckenradius',
    windowBar: 'macOS-Fensterleiste',
    shadow: 'Schlagschatten',
    watermark: 'Dezentes Badge ("0 KB · without.tools")',
    blurHint: 'Tipp: Direkt auf dem Screenshot ziehen, um sensible Daten dauerhaft zu verpixeln.',
    undoBlur: 'Verpixelung rückgängig',
    clearBlurs: 'Alle Verpixelungen löschen',
    copyPng: 'PNG kopieren',
    downloadPng: 'PNG herunterladen',
    copiedPng: 'PNG in die Zwischenablage kopiert.',
    copyUnsupported: 'Bild-Kopieren wird in diesem Browser nicht unterstützt — bitte PNG herunterladen.',
    copyFailed: 'PNG konnte nicht kopiert werden — bitte PNG herunterladen.',
    loaded: (name: string, w: number, h: number) => `${name} geladen (${w} × ${h} px).`,
    demoLoaded: 'Demo-Screenshot geladen. Ziehe über ein Feld, um es zu verpixeln.',
    pastedLoaded: (w: number, h: number) => `Screenshot aus Zwischenablage eingefügt (${w} × ${h} px).`,
    blurCount: (count: number) => count === 1 ? '1 Verpixelungsbereich aktiv.' : `${count} Verpixelungsbereiche aktiv.`,
    decodeError: 'Bild konnte nicht geladen werden. Bitte eine gültige PNG-, JPG-, WebP- oder HEIC-Datei wählen.',
    readyMeta: (w: number, h: number, size: string) => `${w} × ${h} px · PNG · ${size}`,
  }

  const bgOptionsMarkup = BACKGROUND_PRESETS.map((preset) => (
    `<option value="${preset.id}">${english ? preset.labelEn : preset.labelDe}</option>`
  )).join('')

  const aspectOptionsMarkup = ASPECT_PRESETS.map((aspect) => (
    `<option value="${aspect}">${aspect === 'auto' ? copy.aspectAuto : aspect}</option>`
  )).join('')

  setTrustedMarkup(root, `
    <label class="drop" for="shotframe-file" id="shotframe-drop"><b>${copy.dropTitle}</b>${copy.dropSub}</label>
    <input class="visually-hidden" id="shotframe-file" type="file" accept="image/*,.heic,.heif">
    <div class="btn-row">
      <button class="btn ghost" id="shotframe-demo" type="button">${copy.demoBtn}</button>
    </div>
    <div class="row" id="shotframe-controls">
      <div class="frow">
        <label class="fl" for="shotframe-bg">${copy.backgroundLabel}</label>
        <select id="shotframe-bg">${bgOptionsMarkup}</select>
      </div>
      <div class="frow">
        <label class="fl" for="shotframe-aspect">${copy.aspectLabel}</label>
        <select id="shotframe-aspect">${aspectOptionsMarkup}</select>
      </div>
      <div class="frow">
        <label class="fl" for="shotframe-padding">${copy.paddingLabel}: <span id="shotframe-padding-val">${DEFAULT_SHOT_FRAME_OPTIONS.padding}</span> px</label>
        <input id="shotframe-padding" type="range" min="16" max="128" step="4" value="${DEFAULT_SHOT_FRAME_OPTIONS.padding}">
      </div>
      <div class="frow">
        <label class="fl" for="shotframe-radius">${copy.radiusLabel}: <span id="shotframe-radius-val">${DEFAULT_SHOT_FRAME_OPTIONS.radius}</span> px</label>
        <input id="shotframe-radius" type="range" min="0" max="32" step="2" value="${DEFAULT_SHOT_FRAME_OPTIONS.radius}">
      </div>
    </div>
    <div class="row">
      <label class="check-label" for="shotframe-bar"><input id="shotframe-bar" type="checkbox" checked> ${copy.windowBar}</label>
      <label class="check-label" for="shotframe-shadow"><input id="shotframe-shadow" type="checkbox" checked> ${copy.shadow}</label>
      <label class="check-label" for="shotframe-watermark"><input id="shotframe-watermark" type="checkbox"> ${copy.watermark}</label>
    </div>
    <p class="license-note">${copy.blurHint}</p>
    <div class="btn-row">
      <button class="btn ghost" id="shotframe-undo-blur" type="button" disabled>${copy.undoBlur}</button>
      <button class="btn ghost" id="shotframe-clear-blur" type="button" disabled>${copy.clearBlurs}</button>
    </div>
    <div class="status" id="shotframe-status" role="status"></div>
    <div class="result" id="shotframe-result" aria-live="polite">
      <canvas class="shotframe-canvas" id="shotframe-canvas"></canvas>
      <div class="rd" id="shotframe-meta"></div>
      <div class="btn-row" id="shotframe-actions">
        <button class="btn ghost" id="shotframe-copy" type="button" disabled>${copy.copyPng}</button>
      </div>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#shotframe-file')
  const dropZone = required<HTMLElement>(root, '#shotframe-drop')
  const demoButton = required<HTMLButtonElement>(root, '#shotframe-demo')
  const bgSelect = required<HTMLSelectElement>(root, '#shotframe-bg')
  const aspectSelect = required<HTMLSelectElement>(root, '#shotframe-aspect')
  const paddingInput = required<HTMLInputElement>(root, '#shotframe-padding')
  const paddingValue = required<HTMLElement>(root, '#shotframe-padding-val')
  const radiusInput = required<HTMLInputElement>(root, '#shotframe-radius')
  const radiusValue = required<HTMLElement>(root, '#shotframe-radius-val')
  const barCheckbox = required<HTMLInputElement>(root, '#shotframe-bar')
  const shadowCheckbox = required<HTMLInputElement>(root, '#shotframe-shadow')
  const watermarkCheckbox = required<HTMLInputElement>(root, '#shotframe-watermark')
  const undoBlurButton = required<HTMLButtonElement>(root, '#shotframe-undo-blur')
  const clearBlurButton = required<HTMLButtonElement>(root, '#shotframe-clear-blur')
  const status = required<HTMLElement>(root, '#shotframe-status')
  const result = required<HTMLElement>(root, '#shotframe-result')
  const canvas = required<HTMLCanvasElement>(root, '#shotframe-canvas')
  const meta = required<HTMLElement>(root, '#shotframe-meta')
  const actions = required<HTMLElement>(root, '#shotframe-actions')
  const copyButton = required<HTMLButtonElement>(root, '#shotframe-copy')

  let disposed = false
  let decodedSource: DecodedImage | null = null
  let demoCanvas: HTMLCanvasElement | null = null
  let activeSource: CanvasImageSource | null = null
  let sourceName = 'screenshot.png'
  let currentLayout: ShotFrameLayout | null = null
  let blurRects: NormalizedRect[] = []
  let dragStart: { x: number; y: number } | null = null
  let dragPreview: NormalizedRect | null = null
  let latestBlob: Blob | null = null
  let exportToken = 0

  function currentOptions(): ShotFrameOptions {
    const activeRects = dragPreview ? [...blurRects, dragPreview] : blurRects
    return {
      background: bgSelect.value as BackgroundPresetId,
      aspect: aspectSelect.value as AspectPresetId,
      padding: Number(paddingInput.value),
      radius: Number(radiusInput.value),
      windowBar: barCheckbox.checked,
      shadow: shadowCheckbox.checked,
      watermark: watermarkCheckbox.checked,
      blurRects: activeRects,
    }
  }

  function updateBlurButtons(): void {
    const hasBlurs = blurRects.length > 0
    undoBlurButton.disabled = !hasBlurs
    clearBlurButton.disabled = !hasBlurs
  }

  function releaseCurrentSource(): void {
    decodedSource?.dispose()
    decodedSource = null
    if (demoCanvas) {
      releaseCanvas(demoCanvas)
      demoCanvas = null
    }
    activeSource = null
  }

  async function refreshDownloadBlob(): Promise<void> {
    if (!activeSource || disposed) return
    const token = ++exportToken
    try {
      const blob = await canvasBlob(canvas, 'image/png')
      if (disposed || token !== exportToken) return
      latestBlob = blob
      copyButton.disabled = false
      clearResultDownloads(actions)
      const downloadName = replaceExtension(sourceName, '-shotframe.png')
      const link = createResultDownload(actions, blob, downloadName, {
        label: copy.downloadPng,
      })
      actions.appendChild(link)
      meta.textContent = copy.readyMeta(canvas.width, canvas.height, fmtKB(blob.size))
      result.classList.add('show')
      result.dataset.resultReady = 'true'
    } catch {
      if (!disposed && token === exportToken) {
        copyButton.disabled = true
      }
    }
  }

  function render(includeExport = true): void {
    if (!activeSource || disposed) return
    const rendered = renderBeautifiedScreenshot(activeSource, currentOptions(), canvas)
    currentLayout = rendered.layout
    if (dragPreview) {
      const ctx = canvas.getContext('2d')
      const normalized = normalizeBlurRect(dragPreview)
      if (ctx && normalized) {
        ctx.save()
        ctx.strokeStyle = '#38bdf8'
        ctx.lineWidth = 2
        ctx.setLineDash([6, 4])
        ctx.strokeRect(
          currentLayout.imageX + normalized.x * currentLayout.imageWidth,
          currentLayout.imageY + normalized.y * currentLayout.imageHeight,
          normalized.width * currentLayout.imageWidth,
          normalized.height * currentLayout.imageHeight,
        )
        ctx.restore()
      }
    }
    if (includeExport) {
      void refreshDownloadBlob()
    }
  }

  async function loadImageFile(file: File, fromClipboard = false): Promise<void> {
    if (disposed) return
    try {
      const decoded = await decodeImage(file)
      if (disposed) {
        decoded.dispose()
        return
      }
      releaseCurrentSource()
      decodedSource = decoded
      activeSource = decoded.source
      sourceName = file.name || 'screenshot.png'
      blurRects = []
      dragStart = null
      dragPreview = null
      updateBlurButtons()
      setStatus(
        status,
        fromClipboard
          ? copy.pastedLoaded(decoded.width, decoded.height)
          : copy.loaded(sourceName, decoded.width, decoded.height),
      )
      render(true)
    } catch {
      if (!disposed) {
        setStatus(status, copy.decodeError, true)
      }
    }
  }

  function loadDemo(): void {
    if (disposed) return
    releaseCurrentSource()
    demoCanvas = createDemoScreenshotCanvas(english ? 'en' : 'de')
    activeSource = demoCanvas
    sourceName = 'demo-screenshot.png'
    blurRects = []
    dragStart = null
    dragPreview = null
    updateBlurButtons()
    setStatus(status, copy.demoLoaded)
    render(true)
  }

  function pointerToNormalized(event: PointerEvent): { x: number; y: number } | null {
    if (!currentLayout) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const canvasX = ((event.clientX - rect.left) / rect.width) * canvas.width
    const canvasY = ((event.clientY - rect.top) / rect.height) * canvas.height
    return canvasPointToNormalizedImage(canvasX, canvasY, currentLayout)
  }

  const onFileChange = () => {
    const file = fileInput.files?.[0]
    if (file) void loadImageFile(file)
  }

  const onDragOver = (event: DragEvent) => {
    event.preventDefault()
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    const file = event.dataTransfer?.files?.[0]
    if (file) void loadImageFile(file)
  }

  const onPaste = (event: ClipboardEvent) => {
    const items = event.clipboardData?.items
    if (!items) return
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          event.preventDefault()
          void loadImageFile(file, true)
          return
        }
      }
    }
  }

  const onControlChange = () => {
    paddingValue.textContent = paddingInput.value
    radiusValue.textContent = radiusInput.value
    render(true)
  }

  const onPointerDown = (event: PointerEvent) => {
    if (!activeSource || !currentLayout) return
    const point = pointerToNormalized(event)
    if (!point) return
    dragStart = point
    dragPreview = { x: point.x, y: point.y, width: 0, height: 0 }
    canvas.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent) => {
    if (!dragStart) return
    const point = pointerToNormalized(event)
    if (!point) return
    dragPreview = {
      x: dragStart.x,
      y: dragStart.y,
      width: point.x - dragStart.x,
      height: point.y - dragStart.y,
    }
    render(false)
  }

  const finishDrag = (event: PointerEvent) => {
    if (!dragStart) return
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId)
    }
    const candidate = dragPreview ? normalizeBlurRect(dragPreview) : null
    dragStart = null
    dragPreview = null
    if (candidate) {
      blurRects = [...blurRects, candidate]
      updateBlurButtons()
      setStatus(status, copy.blurCount(blurRects.length))
    }
    render(true)
  }

  const onUndoBlur = () => {
    if (blurRects.length === 0) return
    blurRects = blurRects.slice(0, -1)
    updateBlurButtons()
    setStatus(status, blurRects.length > 0 ? copy.blurCount(blurRects.length) : '')
    render(true)
  }

  const onClearBlurs = () => {
    if (blurRects.length === 0) return
    blurRects = []
    updateBlurButtons()
    setStatus(status, '')
    render(true)
  }

  const onCopyPng = async () => {
    if (!latestBlob) return
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      setStatus(status, copy.copyUnsupported, true)
      return
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': latestBlob })])
      setStatus(status, copy.copiedPng)
    } catch {
      setStatus(status, copy.copyFailed, true)
    }
  }

  fileInput.addEventListener('change', onFileChange)
  dropZone.addEventListener('dragover', onDragOver)
  dropZone.addEventListener('drop', onDrop)
  demoButton.addEventListener('click', loadDemo)
  bgSelect.addEventListener('change', onControlChange)
  aspectSelect.addEventListener('change', onControlChange)
  paddingInput.addEventListener('input', onControlChange)
  radiusInput.addEventListener('input', onControlChange)
  barCheckbox.addEventListener('change', onControlChange)
  shadowCheckbox.addEventListener('change', onControlChange)
  watermarkCheckbox.addEventListener('change', onControlChange)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', finishDrag)
  canvas.addEventListener('pointercancel', finishDrag)
  undoBlurButton.addEventListener('click', onUndoBlur)
  clearBlurButton.addEventListener('click', onClearBlurs)
  copyButton.addEventListener('click', onCopyPng)
  window.addEventListener('paste', onPaste)

  return () => {
    disposed = true
    exportToken += 1
    window.removeEventListener('paste', onPaste)
    clearResultDownloads(actions)
    releaseCurrentSource()
    releaseCanvas(canvas)
  }
}

export default { mount }

import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import { canvasBlob, decodeImage, releaseCanvas, type DecodedImage } from '../utils/image'
import {
  PASSPORT_DEFAULT_MAX_ZOOM,
  PASSPORT_HARD_MAX_ZOOM,
  PASSPORT_MIN_ZOOM,
  clampPassportTransform,
  createInitialPassportTransform,
  renderPassportFrame,
  zoomPassportTransformAt,
  type PassportDimensions,
  type PassportTransform,
} from '../utils/passport-math'

interface PassportPreset {
  id: string
  de: string
  en: string
  mmW: number
  mmH: number
  photoW: number
  photoH: number
  sheetW: number
  sheetH: number
  sheetLabel: string
  ratio: { width: number; height: number }
  ratioAttr: '35-45' | '1-1' | '33-48'
  slug: string
}

export const PASSPORT_PRESETS: readonly PassportPreset[] = [
  { id: 'eu', de: 'EU / Deutschland 35 × 45 mm', en: 'EU / Germany 35 × 45 mm', mmW: 35, mmH: 45, photoW: 413, photoH: 531, sheetW: 1181, sheetH: 1772, sheetLabel: '10 × 15 cm', ratio: { width: 7, height: 9 }, ratioAttr: '35-45', slug: 'eu-35x45' },
  { id: 'us', de: 'USA 2 × 2 Zoll (51 × 51 mm)', en: 'US 2 × 2 in (51 × 51 mm)', mmW: 51, mmH: 51, photoW: 600, photoH: 600, sheetW: 1200, sheetH: 1800, sheetLabel: '4 × 6 in', ratio: { width: 1, height: 1 }, ratioAttr: '1-1', slug: 'us-2x2in' },
  { id: 'uk', de: 'Großbritannien 35 × 45 mm', en: 'UK 35 × 45 mm', mmW: 35, mmH: 45, photoW: 413, photoH: 531, sheetW: 1181, sheetH: 1772, sheetLabel: '10 × 15 cm', ratio: { width: 7, height: 9 }, ratioAttr: '35-45', slug: 'uk-35x45' },
  { id: 'visa', de: 'China / Schengen-Visum 33 × 48 mm', en: 'China / Schengen visa 33 × 48 mm', mmW: 33, mmH: 48, photoW: 390, photoH: 567, sheetW: 1181, sheetH: 1772, sheetLabel: '10 × 15 cm', ratio: { width: 11, height: 16 }, ratioAttr: '33-48', slug: 'visa-33x48' },
  { id: 'in', de: 'Indien 35 × 35 mm', en: 'India 35 × 35 mm', mmW: 35, mmH: 35, photoW: 413, photoH: 413, sheetW: 1181, sheetH: 1772, sheetLabel: '10 × 15 cm', ratio: { width: 1, height: 1 }, ratioAttr: '1-1', slug: 'in-35x35' },
]

export function passportSheetGrid(preset: Pick<PassportPreset, 'photoW' | 'photoH' | 'sheetW' | 'sheetH'>): { columns: number; rows: number } {
  return {
    columns: Math.max(1, Math.floor(preset.sheetW / preset.photoW)),
    rows: Math.max(1, Math.floor(preset.sheetH / preset.photoH)),
  }
}

interface GuideLabels {
  head: string
  eyes: string
  chin: string
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Select portrait',
    canvasAria: 'Passport photo frame. Drag to position, scroll or pinch to zoom, use arrow keys to nudge.',
    hint: 'Drag photo to position · Scroll or pinch to zoom · Arrow keys to nudge',
    zoom: 'Zoom',
    straighten: 'Straighten',
    guide: 'Show biometric guide',
    reset: 'Center & Reset',
    disclaimerSummary: 'Official requirements & digital photo note (Germany)',
    disclaimer: 'For German passport and identity-card applications in Germany, photos must be supplied digitally since 1 May 2025: captured at the authority or by a registered domestic photo provider. German missions abroad may apply exceptions and may require a paper photo. This JPG/print output is not an official digital transfer route and verifies neither biometrics nor acceptance; check with the responsible authority.',
    create: 'Create photos',
    loading: 'Loading portrait …',
    loadError: 'The portrait could not be loaded.',
    tooSmall: 'The portrait is too small.',
    ready: 'Photos ready. Please check official requirements yourself.',
    exportError: 'The passport photo could not be created.',
    photos: (n: number) => `${n} photos`,
    preset: 'Format',
    downscaled: 'Very large image was reduced automatically.',
    labels: { head: 'Head', eyes: 'Eyes', chin: 'Chin' } as GuideLabels,
    photoFile: (slug: string) => `passport-photo-${slug}.jpg`,
    sheetFile: (slug: string) => `passport-photo-sheet-${slug}.jpg`,
  } : {
    choose: 'Porträt auswählen',
    canvasAria: 'Passfoto-Rahmen. Foto zum Ausrichten ziehen, zum Zoomen scrollen oder pinchen, Pfeiltasten zum Feinjustieren.',
    hint: 'Foto zum Ausrichten ziehen · Scrollen oder Pinchen zum Zoomen · Pfeiltasten zum Feinjustieren',
    zoom: 'Zoom',
    straighten: 'Begradigen',
    guide: 'Biometrie-Schablone anzeigen',
    reset: 'Zentrieren & Zurücksetzen',
    disclaimerSummary: 'Hinweis zu behördlichen Anforderungen & digitalem Lichtbild',
    disclaimer: 'Für Anträge auf deutsche Reisepässe und Personalausweise im Inland müssen Lichtbilder seit 1. Mai 2025 digital vorliegen: aufgenommen bei der Behörde oder von einem registrierten inländischen Fotodienstleister. Bei deutschen Auslandsvertretungen können Ausnahmen gelten und Papierbilder erforderlich sein. Diese JPG-/Papierausgabe ist kein behördlicher digitaler Übermittlungsweg und prüft weder Biometrie noch Annahme; maßgeblich ist die zuständige Behörde.',
    create: 'Fotos erstellen',
    loading: 'Lade Porträt …',
    loadError: 'Porträt konnte nicht geladen werden.',
    tooSmall: 'Das Porträt ist zu klein.',
    ready: 'Fotos erstellt. Bitte behördliche Anforderungen selbst prüfen.',
    exportError: 'Passfoto konnte nicht erstellt werden.',
    photos: (n: number) => `${n} Fotos`,
    preset: 'Format',
    downscaled: 'Sehr großes Bild wurde automatisch verkleinert.',
    labels: { head: 'Kopf', eyes: 'Augen', chin: 'Kinn' } as GuideLabels,
    photoFile: (slug: string) => `passfoto-${slug}.jpg`,
    sheetFile: (slug: string) => `passfoto-druckbogen-${slug}.jpg`,
  }

  setTrustedMarkup(root, `
    <label class="drop" for="passport-file"><b>${copy.choose}</b>JPG · PNG · HEIC · WebP</label>
    <input class="visually-hidden" id="passport-file" type="file" accept="image/*,.heic,.heif">
    <div class="filelist" id="passport-list"></div>
    <div class="row"><label class="lbl" for="passport-preset">${copy.preset}</label><select id="passport-preset">${PASSPORT_PRESETS.map((p) => `<option value="${p.id}">${english ? p.en : p.de}</option>`).join('')}</select></div>
    <div id="passport-editor" hidden>
      <div class="passport-stage">
        <canvas class="passport-canvas" id="passport-canvas" data-ratio="35-45" tabindex="0" role="application" aria-label="${copy.canvasAria}"></canvas>
        <p class="passport-hint">${copy.hint}</p>
      </div>
      <div class="passport-controls" id="passport-controls">
        <div class="passport-slider-row">
          <div class="passport-slider-head">
            <label for="passport-zoom">${copy.zoom}</label>
            <output id="passport-zoom-value" for="passport-zoom">100%</output>
          </div>
          <input id="passport-zoom" type="range" min="100" max="400" step="1" value="100">
        </div>
        <div class="passport-slider-row">
          <div class="passport-slider-head">
            <label for="passport-rotate">${copy.straighten}</label>
            <output id="passport-rotate-value" for="passport-rotate">0.0°</output>
          </div>
          <input id="passport-rotate" type="range" min="-15" max="15" step="0.5" value="0">
        </div>
        <div class="passport-actions">
          <label class="passport-toggle">
            <input id="passport-guide" type="checkbox" checked>
            <span>${copy.guide}</span>
          </label>
          <button class="btn ghost passport-reset" id="passport-reset" type="button">${copy.reset}</button>
        </div>
      </div>
      <div class="btn-row"><button class="btn" id="passport-go" type="button" disabled>${copy.create}</button></div>
      <details class="passport-disclaimer">
        <summary>${copy.disclaimerSummary}</summary>
        <p>${copy.disclaimer}</p>
      </details>
    </div>
    <div class="status" id="passport-status" role="status"></div>
    <div class="result" id="passport-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#passport-file')
  const list = required<HTMLElement>(root, '#passport-list')
  const presetSelect = required<HTMLSelectElement>(root, '#passport-preset')
  const editorHolder = required<HTMLElement>(root, '#passport-editor')
  const canvas = required<HTMLCanvasElement>(root, '#passport-canvas')
  const controlsHolder = required<HTMLElement>(root, '#passport-controls')
  const zoomSlider = required<HTMLInputElement>(root, '#passport-zoom')
  const zoomOutput = required<HTMLOutputElement>(root, '#passport-zoom-value')
  const rotateSlider = required<HTMLInputElement>(root, '#passport-rotate')
  const rotateOutput = required<HTMLOutputElement>(root, '#passport-rotate-value')
  const guideCheckbox = required<HTMLInputElement>(root, '#passport-guide')
  const resetButton = required<HTMLButtonElement>(root, '#passport-reset')
  const button = required<HTMLButtonElement>(root, '#passport-go')
  const status = required<HTMLElement>(root, '#passport-status')
  const result = required<HTMLElement>(root, '#passport-result')

  let preset: PassportPreset = PASSPORT_PRESETS[0]
  let file: File | null = null
  let source: DecodedImage | null = null
  let transform: PassportTransform = { zoom: PASSPORT_MIN_ZOOM, panX: 0, panY: 0, rotationDeg: 0 }
  let showGuide = true
  let loadOperation = 0
  let exporting = false
  let destroyed = false
  let rafId: number | null = null

  const activePointers = new Map<number, { x: number; y: number }>()
  let dragStart: { x: number; y: number; panX: number; panY: number } | null = null
  let pinchStart: {
    distance: number
    zoom: number
    panX: number
    panY: number
    midX: number
    midY: number
  } | null = null

  function frameDimensions(): PassportDimensions {
    return { width: preset.photoW, height: preset.photoH }
  }

  function sourceDimensions(): PassportDimensions {
    return source ? { width: source.width, height: source.height } : frameDimensions()
  }

  function syncControls(): void {
    const zoomPct = Math.round(transform.zoom * 100)
    const sliderMax = Math.max(PASSPORT_DEFAULT_MAX_ZOOM * 100, Math.min(PASSPORT_HARD_MAX_ZOOM * 100, Math.ceil(zoomPct / 50) * 50))
    zoomSlider.max = String(sliderMax)
    zoomSlider.value = String(zoomPct)
    zoomOutput.textContent = `${zoomPct}%`

    const deg = Math.round(transform.rotationDeg * 2) / 2
    rotateSlider.value = String(deg)
    const sign = deg > 0 ? '+' : ''
    rotateOutput.textContent = `${sign}${deg.toFixed(1)}°`
  }

  function markEdited(): void {
    clearResults(result)
    if (source && !exporting) setStatus(status, '')
  }

  function scheduleRender(): void {
    if (destroyed || rafId !== null) return
    rafId = window.requestAnimationFrame(() => {
      rafId = null
      renderPreview()
    })
  }

  function renderPreview(): void {
    if (destroyed || !source || editorHolder.hidden) return
    const rect = canvas.getBoundingClientRect()
    const cssWidth = Math.max(180, Math.round(rect.width || 340))
    const cssHeight = Math.max(180, Math.round(cssWidth * (preset.photoH / preset.photoW)))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const targetW = Math.round(cssWidth * dpr)
    const targetH = Math.round(cssHeight * dpr)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.scale(dpr, dpr)
    renderPassportFrame(ctx, source.source, sourceDimensions(), { width: cssWidth, height: cssHeight }, transform)
    if (showGuide) {
      drawBiometricOverlay(ctx, cssWidth, cssHeight, copy.labels)
    }
    ctx.restore()
  }

  function resetFraming(): void {
    if (!source) return
    transform = createInitialPassportTransform(sourceDimensions(), frameDimensions())
    syncControls()
    scheduleRender()
  }

  function updateButton(): void {
    button.disabled = exporting || !source
  }

  // Resize observer keeps preview crisp on viewport / layout changes
  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => scheduleRender())
    : null
  resizeObserver?.observe(canvas)

  presetSelect.addEventListener('change', () => {
    preset = PASSPORT_PRESETS.find((p) => p.id === presetSelect.value) ?? PASSPORT_PRESETS[0]
    canvas.dataset.ratio = preset.ratioAttr
    if (source) {
      transform = clampPassportTransform(transform, sourceDimensions(), frameDimensions())
      syncControls()
      scheduleRender()
    }
    clearResults(result)
    updateButton()
  })

  zoomSlider.addEventListener('input', () => {
    if (!source) return
    const nextZoom = Number(zoomSlider.value) / 100
    transform = clampPassportTransform({ ...transform, zoom: nextZoom }, sourceDimensions(), frameDimensions())
    syncControls()
    markEdited()
    scheduleRender()
  })

  rotateSlider.addEventListener('input', () => {
    if (!source) return
    const nextDeg = Number(rotateSlider.value)
    transform = clampPassportTransform({ ...transform, rotationDeg: nextDeg }, sourceDimensions(), frameDimensions())
    syncControls()
    markEdited()
    scheduleRender()
  })

  guideCheckbox.addEventListener('change', () => {
    showGuide = guideCheckbox.checked
    scheduleRender()
  })

  resetButton.addEventListener('click', () => {
    if (!source) return
    resetFraming()
    markEdited()
  })

  function pointerDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!source || exporting) return
    event.preventDefault()
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(event.pointerId)
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    canvas.classList.add('is-dragging')

    if (activePointers.size === 1) {
      pinchStart = null
      dragStart = {
        x: event.clientX,
        y: event.clientY,
        panX: transform.panX,
        panY: transform.panY,
      }
    } else if (activePointers.size === 2) {
      dragStart = null
      const pts = Array.from(activePointers.values())
      const rect = canvas.getBoundingClientRect()
      const midX = ((pts[0].x + pts[1].x) / 2 - rect.left) / Math.max(1, rect.width) - 0.5
      const midY = ((pts[0].y + pts[1].y) / 2 - rect.top) / Math.max(1, rect.height) - 0.5
      pinchStart = {
        distance: Math.max(1, pointerDistance(pts[0], pts[1])),
        zoom: transform.zoom,
        panX: transform.panX,
        panY: transform.panY,
        midX,
        midY,
      }
    }
  })

  canvas.addEventListener('pointermove', (event) => {
    if (!source || exporting || !activePointers.has(event.pointerId)) return
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const rect = canvas.getBoundingClientRect()
    const w = Math.max(1, rect.width)
    const h = Math.max(1, rect.height)

    if (activePointers.size === 2 && pinchStart) {
      const pts = Array.from(activePointers.values())
      const dist = Math.max(1, pointerDistance(pts[0], pts[1]))
      const nextZoom = pinchStart.zoom * (dist / pinchStart.distance)
      const curMidX = ((pts[0].x + pts[1].x) / 2 - rect.left) / w - 0.5
      const curMidY = ((pts[0].y + pts[1].y) / 2 - rect.top) / h - 0.5
      const zoomed = zoomPassportTransformAt(
        { ...transform, zoom: pinchStart.zoom, panX: pinchStart.panX, panY: pinchStart.panY },
        nextZoom,
        pinchStart.midX,
        pinchStart.midY,
        sourceDimensions(),
        frameDimensions(),
      )
      transform = clampPassportTransform(
        {
          ...zoomed,
          panX: zoomed.panX + (curMidX - pinchStart.midX),
          panY: zoomed.panY + (curMidY - pinchStart.midY),
        },
        sourceDimensions(),
        frameDimensions(),
      )
      syncControls()
      markEdited()
      scheduleRender()
      return
    }

    if (activePointers.size === 1 && dragStart) {
      const dx = (event.clientX - dragStart.x) / w
      const dy = (event.clientY - dragStart.y) / h
      transform = clampPassportTransform(
        { ...transform, panX: dragStart.panX + dx, panY: dragStart.panY + dy },
        sourceDimensions(),
        frameDimensions(),
      )
      markEdited()
      scheduleRender()
    }
  })

  function releasePointer(event: PointerEvent): void {
    activePointers.delete(event.pointerId)
    if (activePointers.size < 2) pinchStart = null
    if (activePointers.size === 1) {
      const remaining = Array.from(activePointers.values())[0]
      dragStart = {
        x: remaining.x,
        y: remaining.y,
        panX: transform.panX,
        panY: transform.panY,
      }
    } else if (activePointers.size === 0) {
      dragStart = null
      canvas.classList.remove('is-dragging')
    }
  }

  canvas.addEventListener('pointerup', releasePointer)
  canvas.addEventListener('pointercancel', releasePointer)

  canvas.addEventListener('wheel', (event) => {
    if (!source || exporting) return
    event.preventDefault()
    const rect = canvas.getBoundingClientRect()
    const fx = (event.clientX - rect.left) / Math.max(1, rect.width) - 0.5
    const fy = (event.clientY - rect.top) / Math.max(1, rect.height) - 0.5
    const factor = Math.exp(-event.deltaY * 0.0018)
    transform = zoomPassportTransformAt(
      transform,
      transform.zoom * factor,
      fx,
      fy,
      sourceDimensions(),
      frameDimensions(),
    )
    syncControls()
    markEdited()
    scheduleRender()
  }, { passive: false })

  canvas.addEventListener('keydown', (event) => {
    if (!source || exporting) return
    const step = event.shiftKey ? 0.04 : 0.012
    let handled = true
    if (event.key === 'ArrowLeft') {
      transform = clampPassportTransform({ ...transform, panX: transform.panX - step }, sourceDimensions(), frameDimensions())
    } else if (event.key === 'ArrowRight') {
      transform = clampPassportTransform({ ...transform, panX: transform.panX + step }, sourceDimensions(), frameDimensions())
    } else if (event.key === 'ArrowUp') {
      transform = clampPassportTransform({ ...transform, panY: transform.panY - step }, sourceDimensions(), frameDimensions())
    } else if (event.key === 'ArrowDown') {
      transform = clampPassportTransform({ ...transform, panY: transform.panY + step }, sourceDimensions(), frameDimensions())
    } else if (event.key === '+' || event.key === '=') {
      transform = clampPassportTransform({ ...transform, zoom: transform.zoom + 0.1 }, sourceDimensions(), frameDimensions())
    } else if (event.key === '-' || event.key === '_') {
      transform = clampPassportTransform({ ...transform, zoom: transform.zoom - 0.1 }, sourceDimensions(), frameDimensions())
    } else if (event.key === '0') {
      transform = createInitialPassportTransform(sourceDimensions(), frameDimensions())
    } else {
      handled = false
    }
    if (!handled) return
    event.preventDefault()
    syncControls()
    markEdited()
    scheduleRender()
  })

  input.addEventListener('change', async () => {
    const operation = ++loadOperation
    const selected = input.files?.[0] ?? null
    file = selected
    renderFileList(list, selected ? [selected] : [])
    clearResults(result)
    editorHolder.hidden = true
    source?.dispose()
    source = null
    exporting = false
    updateButton()
    setStatus(status, '')
    root.setAttribute('aria-busy', 'false')
    if (!selected) return

    root.setAttribute('aria-busy', 'true')
    setStatus(status, copy.loading)
    let decoded: DecodedImage | null = null
    try {
      decoded = await decodeImage(selected)
      if (destroyed || operation !== loadOperation || file !== selected) return
      if (decoded.width < 16 || decoded.height < 16) {
        throw new Error(copy.tooSmall)
      }
      source = decoded
      decoded = null
      canvas.dataset.ratio = preset.ratioAttr
      editorHolder.hidden = false
      resetFraming()
      setStatus(status, source.wasDownscaled ? copy.downscaled : '')
    } catch (error) {
      if (destroyed || operation !== loadOperation) return
      const message = error instanceof Error ? error.message : copy.loadError
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${message}`, true)
    } finally {
      decoded?.dispose()
      if (!destroyed && operation === loadOperation) {
        root.setAttribute('aria-busy', 'false')
        updateButton()
      }
    }
  })

  button.addEventListener('click', async () => {
    const currentSource = source
    if (!currentSource) return
    exporting = true
    input.disabled = true
    controlsHolder.setAttribute('inert', '')
    updateButton()
    setBusy(root, button, true)
    clearResults(result)
    let photo: HTMLCanvasElement | null = null
    let sheet: HTMLCanvasElement | null = null
    try {
      photo = document.createElement('canvas')
      photo.width = preset.photoW
      photo.height = preset.photoH
      const photoCtx = photo.getContext('2d')
      if (!photoCtx) throw new Error(copy.exportError)
      renderPassportFrame(
        photoCtx,
        currentSource.source,
        { width: currentSource.width, height: currentSource.height },
        { width: preset.photoW, height: preset.photoH },
        transform,
      )
      sheet = printSheet(photo, preset)
      const photoBlob = await jpegWithDpi(await canvasBlob(photo, 'image/jpeg', 0.95), 300)
      const sheetBlob = await jpegWithDpi(await canvasBlob(sheet, 'image/jpeg', 0.95), 300)
      if (destroyed || currentSource !== source) return
      const grid = passportSheetGrid(preset)
      renderResults(result, [
        { blob: photoBlob, name: copy.photoFile(preset.slug), description: `${preset.mmW} × ${preset.mmH} mm · 300 dpi · ${fmtKB(photoBlob.size)}` },
        { blob: sheetBlob, name: copy.sheetFile(preset.slug), description: `${preset.sheetLabel} · ${copy.photos(grid.columns * grid.rows)} · 300 dpi · ${fmtKB(sheetBlob.size)}` },
      ])
      if (english) result.querySelectorAll<HTMLButtonElement>('button').forEach((control) => { control.textContent = 'Download' })
      setStatus(status, copy.ready)
    } catch (error) {
      if (!destroyed) {
        const message = !english && error instanceof Error ? error.message : copy.exportError
        setStatus(status, `${english ? 'Error' : 'Fehler'}: ${message}`, true)
      }
    } finally {
      releaseCanvas(photo)
      releaseCanvas(sheet)
      exporting = false
      if (!destroyed) {
        input.disabled = false
        controlsHolder.removeAttribute('inert')
        setBusy(root, button, false)
        updateButton()
      }
    }
  })

  return () => {
    if (destroyed) return
    destroyed = true
    loadOperation += 1
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      rafId = null
    }
    resizeObserver?.disconnect()
    activePointers.clear()
    source?.dispose()
    source = null
  }
}

function drawDualStroke(
  ctx: CanvasRenderingContext2D,
  drawPath: () => void,
  innerStyle: string,
  innerWidth: number,
  dash: number[] = [],
): void {
  ctx.save()
  ctx.setLineDash(dash)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)'
  ctx.lineWidth = innerWidth + 2
  ctx.beginPath()
  drawPath()
  ctx.stroke()

  ctx.strokeStyle = innerStyle
  ctx.lineWidth = innerWidth
  ctx.beginPath()
  drawPath()
  ctx.stroke()
  ctx.restore()
}

function drawEdgeLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.save()
  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
  const padX = 5
  const padY = 2.5
  const metrics = ctx.measureText(text)
  const boxW = metrics.width + padX * 2
  const boxH = 14 + padY
  const rx = 4
  const left = x
  const top = y - boxH / 2

  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)'
  ctx.beginPath()
  ctx.roundRect(left, top, boxW, boxH, rx)
  ctx.fill()

  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, left + padX, y + 0.5)
  ctx.restore()
}

function drawBiometricOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  labels: GuideLabels,
): void {
  const cx = width * 0.5
  const crownY = height * 0.12
  const chinY = height * 0.80
  const eyeTopY = height * 0.38
  const eyeBottomY = height * 0.50
  const ovalCy = (crownY + chinY) / 2
  const ovalRx = width * 0.28
  const ovalRy = (chinY - crownY) / 2

  ctx.save()

  // Subtle eye-zone band fill
  ctx.fillStyle = 'rgba(94, 234, 212, 0.10)'
  ctx.fillRect(0, eyeTopY, width, eyeBottomY - eyeTopY)

  // Vertical center line for nose alignment
  drawDualStroke(
    ctx,
    () => {
      ctx.moveTo(cx, height * 0.06)
      ctx.lineTo(cx, height * 0.94)
    },
    'rgba(255, 255, 255, 0.45)',
    1,
    [4, 6],
  )

  // Eye-zone dashed horizontal guides (38% - 50%)
  drawDualStroke(
    ctx,
    () => {
      ctx.moveTo(0, eyeTopY)
      ctx.lineTo(width, eyeTopY)
      ctx.moveTo(0, eyeBottomY)
      ctx.lineTo(width, eyeBottomY)
    },
    'rgba(94, 234, 212, 0.92)',
    1.25,
    [6, 5],
  )

  // Head oval silhouette
  drawDualStroke(
    ctx,
    () => {
      ctx.ellipse(cx, ovalCy, ovalRx, ovalRy, 0, 0, Math.PI * 2)
    },
    'rgba(255, 255, 255, 0.92)',
    1.6,
  )

  // Subtle shoulders arc
  drawDualStroke(
    ctx,
    () => {
      ctx.moveTo(width * 0.08, height)
      ctx.quadraticCurveTo(width * 0.14, height * 0.85, cx - ovalRx * 0.52, height * 0.81)
      ctx.moveTo(width * 0.92, height)
      ctx.quadraticCurveTo(width * 0.86, height * 0.85, cx + ovalRx * 0.52, height * 0.81)
    },
    'rgba(255, 255, 255, 0.72)',
    1.4,
  )

  // Crisp edge labels
  drawEdgeLabel(ctx, labels.head, 8, crownY)
  drawEdgeLabel(ctx, labels.eyes, 8, (eyeTopY + eyeBottomY) / 2)
  drawEdgeLabel(ctx, labels.chin, 8, chinY)

  ctx.restore()
}

function printSheet(photo: HTMLCanvasElement, preset: PassportPreset): HTMLCanvasElement {
  const sheet = document.createElement('canvas')
  sheet.width = preset.sheetW
  sheet.height = preset.sheetH
  const context = sheet.getContext('2d')
  if (!context) throw new Error('Druckbogen konnte nicht angelegt werden.')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, sheet.width, sheet.height)
  const { columns, rows } = passportSheetGrid(preset)
  const marginX = Math.round((preset.sheetW - preset.photoW * columns) / 2)
  const marginY = Math.round((preset.sheetH - preset.photoH * rows) / 2)
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = marginX + column * preset.photoW
      const y = marginY + row * preset.photoH
      context.drawImage(photo, x, y)
      context.strokeStyle = '#d4d4d8'
      context.lineWidth = 1
      context.strokeRect(x + 0.5, y + 0.5, preset.photoW - 1, preset.photoH - 1)
    }
  }
  return sheet
}

async function jpegWithDpi(blob: Blob, dpi: number): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(...bytes.slice(6, 10)) === 'JFIF') {
    bytes[13] = 1
    bytes[14] = (dpi >> 8) & 255
    bytes[15] = dpi & 255
    bytes[16] = (dpi >> 8) & 255
    bytes[17] = dpi & 255
  }
  return new Blob([bytes.buffer], { type: 'image/jpeg' })
}

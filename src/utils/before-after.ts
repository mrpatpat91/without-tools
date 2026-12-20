export interface BeforeAfterOptions {
  before: HTMLCanvasElement | HTMLImageElement
  after: HTMLCanvasElement | HTMLImageElement
  beforeLabel?: string
  afterLabel?: string
  initialSplit?: number
  ariaLabel?: string
  hintText?: string
  maxCanvasEdge?: number
}

export interface BeforeAfterController {
  element: HTMLElement
  canvas: HTMLCanvasElement
  range: HTMLInputElement
  getSplit(): number
  setSplit(ratio: number): void
  redraw(): void
  destroy(): void
}

export function clampSplit(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.max(0, Math.min(1, ratio))
}

export function computeComparisonCanvasSize(
  width: number,
  height: number,
  maxEdge = 1600,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return { width: 1, height: 1 }
  }
  const safeMax = Math.max(1, Math.floor(maxEdge))
  const longest = Math.max(width, height)
  if (longest <= safeMax) {
    return { width: Math.round(width), height: Math.round(height) }
  }
  const ratio = safeMax / longest
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  }
}

export function pointerClientXToSplit(clientX: number, rectLeft: number, rectWidth: number): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(rectLeft) || !Number.isFinite(rectWidth) || rectWidth <= 0) {
    return 0.5
  }
  return clampSplit((clientX - rectLeft) / rectWidth)
}

function sourceDimensions(source: HTMLCanvasElement | HTMLImageElement): { width: number; height: number } {
  if (source instanceof HTMLCanvasElement) {
    return { width: source.width, height: source.height }
  }
  return {
    width: source.naturalWidth || source.width,
    height: source.naturalHeight || source.height,
  }
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  align: 'left' | 'right',
  scale: number,
): void {
  const fontSize = Math.max(11, Math.round(13 * scale))
  const padX = Math.round(10 * scale)
  const padY = Math.round(5 * scale)
  const radius = Math.round(6 * scale)
  ctx.save()
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`
  ctx.textBaseline = 'middle'
  const textWidth = ctx.measureText(text).width
  const boxW = textWidth + padX * 2
  const boxH = fontSize + padY * 2
  const boxX = align === 'left' ? x : x - boxW

  ctx.fillStyle = 'rgba(15, 17, 21, 0.76)'
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(boxX, y, boxW, boxH, radius)
  } else {
    ctx.rect(boxX, y, boxW, boxH)
  }
  ctx.fill()

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)'
  ctx.lineWidth = Math.max(1, scale)
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'left'
  ctx.fillText(text, boxX + padX, y + boxH / 2 + 0.5)
  ctx.restore()
}

export function createBeforeAfterSlider(options: BeforeAfterOptions): BeforeAfterController {
  const {
    before,
    after,
    beforeLabel = 'BEFORE',
    afterLabel = 'AFTER',
    initialSplit = 0.5,
    ariaLabel = 'Before and after comparison',
    hintText = 'Drag image or slider to compare',
    maxCanvasEdge = 1600,
  } = options

  let split = clampSplit(initialSplit)
  let dragging = false
  let activePointerId: number | null = null

  const stage = document.createElement('div')
  stage.className = 'before-after-stage'

  const canvas = document.createElement('canvas')
  canvas.className = 'before-after-canvas'
  canvas.setAttribute('aria-hidden', 'true')

  const afterSize = sourceDimensions(after)
  const canvasSize = computeComparisonCanvasSize(afterSize.width, afterSize.height, maxCanvasEdge)
  canvas.width = canvasSize.width
  canvas.height = canvasSize.height

  const controls = document.createElement('div')
  controls.className = 'before-after-controls'

  const hint = document.createElement('span')
  hint.className = 'before-after-hint'
  hint.textContent = hintText

  const range = document.createElement('input')
  range.className = 'before-after-range'
  range.type = 'range'
  range.min = '0'
  range.max = '100'
  range.step = '1'
  range.value = String(Math.round(split * 100))
  range.setAttribute('aria-label', ariaLabel)

  controls.append(hint, range)
  stage.append(canvas, controls)

  function redraw(): void {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    if (w < 1 || h < 1) return

    const splitX = Math.round(w * split)
    const uiScale = Math.max(0.75, Math.min(1.6, Math.min(w, h) / 640))

    // 1. Draw full-resolution "After" on the right / base layer
    ctx.save()
    ctx.clearRect(0, 0, w, h)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(after, 0, 0, w, h)
    ctx.restore()

    // 2. Clip left side and draw "Before" scaled to matching dimensions
    if (splitX > 0) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, splitX, h)
      ctx.clip()
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'low'
      ctx.drawImage(before, 0, 0, w, h)
      ctx.restore()
    }

    // 3. Corner badges
    const margin = Math.round(12 * uiScale)
    if (splitX > margin * 2) {
      drawBadge(ctx, beforeLabel, margin, margin, 'left', uiScale)
    }
    if (w - splitX > margin * 2) {
      drawBadge(ctx, afterLabel, w - margin, margin, 'right', uiScale)
    }

    // 4. Crisp vertical divider line
    const lineW = Math.max(2, Math.round(2.5 * uiScale))
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
    ctx.shadowBlur = Math.round(6 * uiScale)
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = lineW
    ctx.beginPath()
    ctx.moveTo(splitX, 0)
    ctx.lineTo(splitX, h)
    ctx.stroke()

    // 5. Centered circular drag handle with ↔ arrows
    const handleRadius = Math.max(14, Math.round(18 * uiScale))
    const centerY = h / 2
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(splitX, centerY, handleRadius, 0, Math.PI * 2)
    ctx.fill()

    ctx.shadowBlur = 0
    ctx.strokeStyle = 'rgba(15, 17, 21, 0.24)'
    ctx.lineWidth = Math.max(1, Math.round(1.5 * uiScale))
    ctx.stroke()

    ctx.fillStyle = '#111318'
    ctx.font = `700 ${Math.max(13, Math.round(16 * uiScale))}px system-ui, -apple-system, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('↔', splitX, centerY + 0.5)
    ctx.restore()
  }

  function setSplit(ratio: number): void {
    split = clampSplit(ratio)
    range.value = String(Math.round(split * 100))
    redraw()
  }

  function updateFromPointer(event: PointerEvent): void {
    const rect = canvas.getBoundingClientRect()
    setSplit(pointerClientXToSplit(event.clientX, rect.left, rect.width))
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    dragging = true
    activePointerId = event.pointerId
    if (typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(event.pointerId)
      } catch {
        // Ignore capture errors in synthetic test environments.
      }
    }
    updateFromPointer(event)
  }

  function onPointerMove(event: PointerEvent): void {
    if (!dragging) return
    if (activePointerId !== null && event.pointerId !== activePointerId) return
    updateFromPointer(event)
  }

  function onPointerUp(event: PointerEvent): void {
    if (!dragging) return
    if (activePointerId !== null && event.pointerId !== activePointerId) return
    dragging = false
    activePointerId = null
  }

  function onRangeInput(): void {
    split = clampSplit(Number(range.value) / 100)
    redraw()
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  range.addEventListener('input', onRangeInput)

  redraw()

  return {
    element: stage,
    canvas,
    range,
    getSplit: () => split,
    setSplit,
    redraw,
    destroy() {
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      range.removeEventListener('input', onRangeInput)
      canvas.width = 0
      canvas.height = 0
    },
  }
}

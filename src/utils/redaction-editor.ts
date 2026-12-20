import { releaseCanvas } from './image'

export interface Redaction {
  /** Stable editor identity; ignored by destructive raster export. */
  id?: string
  x: number
  y: number
  width: number
  height: number
}

export interface PixelRedaction {
  x: number
  y: number
  width: number
  height: number
}

export interface SourceRedaction {
  x: number
  y: number
  width: number
  height: number
}

export function normalisePercentRedaction(
  xPercent: number,
  yPercent: number,
  widthPercent: number,
  heightPercent: number,
  sourceWidth: number,
  sourceHeight: number,
): Redaction {
  assertPixels(sourceWidth, sourceHeight)
  const minimumWidth = 1 / sourceWidth
  const minimumHeight = 1 / sourceHeight
  const rawX = finiteOr(xPercent, 0) / 100
  const rawY = finiteOr(yPercent, 0) / 100
  const x = clamp(rawX, 0, 1 - minimumWidth)
  const y = clamp(rawY, 0, 1 - minimumHeight)
  return {
    x,
    y,
    width: clamp(finiteOr(widthPercent, 0) / 100, minimumWidth, 1 - x),
    height: clamp(finiteOr(heightPercent, 0) / 100, minimumHeight, 1 - y),
  }
}

export function redactionPixelRect(redaction: Redaction, targetWidth: number, targetHeight: number): PixelRedaction {
  assertPixels(targetWidth, targetHeight)
  if (redaction.width <= 0 || redaction.height <= 0) return { x: 0, y: 0, width: 0, height: 0 }
  const x = Math.floor(snapPixelEdge(clamp(redaction.x, 0, 1) * targetWidth))
  const y = Math.floor(snapPixelEdge(clamp(redaction.y, 0, 1) * targetHeight))
  const right = Math.ceil(snapPixelEdge(clamp(redaction.x + redaction.width, 0, 1) * targetWidth))
  const bottom = Math.ceil(snapPixelEdge(clamp(redaction.y + redaction.height, 0, 1) * targetHeight))
  return {
    x: Math.min(targetWidth - 1, x),
    y: Math.min(targetHeight - 1, y),
    width: Math.max(1, Math.min(targetWidth, right) - Math.min(targetWidth - 1, x)),
    height: Math.max(1, Math.min(targetHeight, bottom) - Math.min(targetHeight - 1, y)),
  }
}

/** Maps a normalised redaction to the upright rendered-page coordinate space. */
export function redactionSourceRect(redaction: Redaction, sourceWidth: number, sourceHeight: number): SourceRedaction {
  const safe = normalisePercentRedaction(
    redaction.x * 100,
    redaction.y * 100,
    redaction.width * 100,
    redaction.height * 100,
    sourceWidth,
    sourceHeight,
  )
  return {
    x: safe.x * sourceWidth,
    y: safe.y * sourceHeight,
    width: safe.width * sourceWidth,
    height: safe.height * sourceHeight,
  }
}

/** Maps an upright rendered-page rectangle back to scale-independent coordinates. */
export function sourceRectRedaction(rectangle: SourceRedaction, sourceWidth: number, sourceHeight: number): Redaction {
  assertPixels(sourceWidth, sourceHeight)
  return normalisePercentRedaction(
    rectangle.x / sourceWidth * 100,
    rectangle.y / sourceHeight * 100,
    rectangle.width / sourceWidth * 100,
    rectangle.height / sourceHeight * 100,
    sourceWidth,
    sourceHeight,
  )
}

type Overlay = (context: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => void

export class RedactionEditor {
  readonly canvas: HTMLCanvasElement
  private readonly source: HTMLCanvasElement
  private redactions: Redaction[] = []
  private draft: Redaction | null = null
  private overlay: Overlay | null = null
  private start: { x: number; y: number } | null = null

  constructor(canvas: HTMLCanvasElement, source: HTMLCanvasElement, initial: Redaction[] = []) {
    this.canvas = canvas
    this.source = document.createElement('canvas')
    this.source.width = source.width
    this.source.height = source.height
    const context = this.source.getContext('2d')
    if (!context) throw new Error('Bearbeitungsfläche konnte nicht angelegt werden.')
    context.drawImage(source, 0, 0)
    this.canvas.width = source.width
    this.canvas.height = source.height
    this.redactions = initial.map((redaction) => ({ ...redaction }))
    this.bindPointer()
    this.redraw()
  }

  setOverlay(overlay: Overlay | null): void {
    this.overlay = overlay
    this.redraw()
  }

  addPercent(x: number, y: number, width: number, height: number): void {
    this.redactions.push(normalisePercentRedaction(x, y, width, height, this.source.width, this.source.height))
    this.redraw()
  }

  undo(): boolean {
    const removed = this.redactions.pop()
    this.redraw()
    return Boolean(removed)
  }

  getRedactions(): Redaction[] {
    return this.redactions.map((redaction) => ({ ...redaction }))
  }

  exportCanvas(): HTMLCanvasElement {
    const output = document.createElement('canvas')
    output.width = this.source.width
    output.height = this.source.height
    this.drawInto(output, true)
    return output
  }

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel)
    this.canvas.removeEventListener('lostpointercapture', this.onLostPointerCapture)
    releaseCanvas(this.source)
    releaseCanvas(this.canvas)
    this.redactions = []
    this.draft = null
    this.overlay = null
    this.start = null
  }

  private redraw(): void {
    this.drawInto(this.canvas, false)
  }

  private drawInto(target: HTMLCanvasElement, _includeOverlay: boolean): void {
    const context = target.getContext('2d')
    if (!context) throw new Error('Bearbeitungsfläche konnte nicht gelesen werden.')
    context.clearRect(0, 0, target.width, target.height)
    context.drawImage(this.source, 0, 0, target.width, target.height)
    context.fillStyle = '#000'
    for (const redaction of [...this.redactions, ...(this.draft ? [this.draft] : [])]) {
      const rectangle = redactionPixelRect(redaction, target.width, target.height)
      if (rectangle.width > 0 && rectangle.height > 0) context.fillRect(rectangle.x, rectangle.y, rectangle.width, rectangle.height)
    }
    if (this.overlay) this.overlay(context, target)
  }

  private bindPointer(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown)
    this.canvas.addEventListener('pointermove', this.onPointerMove)
    this.canvas.addEventListener('pointerup', this.onPointerUp)
    this.canvas.addEventListener('pointercancel', this.onPointerCancel)
    this.canvas.addEventListener('lostpointercapture', this.onLostPointerCapture)
  }

  private point(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect()
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    }
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!event.isPrimary) return
    this.canvas.setPointerCapture(event.pointerId)
    this.start = this.point(event)
    this.draft = { x: this.start.x, y: this.start.y, width: 0, height: 0 }
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.start || !event.isPrimary) return
    const current = this.point(event)
    this.draft = {
      x: Math.min(this.start.x, current.x),
      y: Math.min(this.start.y, current.y),
      width: Math.abs(current.x - this.start.x),
      height: Math.abs(current.y - this.start.y),
    }
    this.redraw()
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!event.isPrimary) return
    if (this.draft && this.draft.width * this.source.width >= 1 && this.draft.height * this.source.height >= 1) this.redactions.push(this.draft)
    this.start = null
    this.draft = null
    this.redraw()
  }

  private readonly onPointerCancel = (): void => {
    this.start = null
    this.draft = null
    this.redraw()
  }

  private readonly onLostPointerCapture = (): void => {
    if (this.start) this.onPointerCancel()
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

function snapPixelEdge(value: number): number {
  const nearestInteger = Math.round(value)
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(value)) * 8
  return Math.abs(value - nearestInteger) <= tolerance ? nearestInteger : value
}

function assertPixels(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Redaction dimensions must be positive safe integers.')
  }
}

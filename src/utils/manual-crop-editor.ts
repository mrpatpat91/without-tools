import { setTrustedMarkup } from './dom'
import type { Locale } from '../types'
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS, releaseCanvas } from './image'
import {
  CROP_HANDLES,
  centeredCropRect,
  cropRectFromDrag,
  inscribeCropRatio,
  moveCropRect,
  previewPointToSource,
  reframeCropRatio,
  resizeCropRect,
  scaleCropRect,
  type CropBounds,
  type CropConstraint,
  type CropHandle,
  type CropPoint,
  type CropRect,
} from './manual-crop'

export interface ManualCropEditorOptions {
  locale: Locale
  /** Stable, human-readable prefix used for every editor control. */
  idPrefix?: string
  constraint?: CropConstraint
  useDefaultSelection?: boolean
  onChange?: (selection: CropRect | null) => void
  ariaLabel?: string
  previewOverlay?: (preview: ManualCropOverlayPreview) => void
  showThirds?: boolean
}

export interface ManualCropRenderedSource {
  width: number
  height: number
  draw: (context: CanvasRenderingContext2D, destination: CropRect) => void
}

export interface ManualCropCanvasSource {
  source: CanvasImageSource
  width: number
  height: number
}

export type ManualCropSource = ManualCropCanvasSource | ManualCropRenderedSource

export interface ManualCropOverlayPreview {
  context: CanvasRenderingContext2D
  sourceBounds: CropBounds
  previewBounds: CropBounds
  selectionSource: CropRect
  selectionPreview: CropRect
}

type PointerMode = 'create' | 'move' | 'resize'

interface PointerInteraction {
  kind: 'pointer'
  mode: PointerMode
  pointerId: number
  startClient: CropPoint
  startSource: CropPoint
  startSelection: CropRect | null
  rollbackSelection: CropRect | null
  handle: CropHandle | null
  moved: boolean
}

interface PinchInteraction {
  kind: 'pinch'
  pointerIds: readonly [number, number]
  startSelection: CropRect
  rollbackSelection: CropRect | null
  startDistance: number
  anchor: CropPoint
  startMidpoint: CropPoint
}

type CropInteraction = PointerInteraction | PinchInteraction

interface EditorCopy {
  editor: string
  preview: string
  selection: string
  instruction: string
  dimensions: (width: number, height: number) => string
  defaultDimensions: (width: number, height: number) => string
  start: string
  clear: string
  useDefault: string
  zoom: string
  numeric: string
  x: string
  y: string
  width: string
  height: string
  handles: Record<CropHandle, string>
}

const INITIAL_ZOOM_MAX = 800
const POINTER_DRAG_THRESHOLD = 3
const PREVIEW_HANDLE_INSET = 24

/**
 * A reusable manual crop surface. It never takes ownership of the supplied
 * DecodedImage. Explicit crop coordinates returned by getSelection() and
 * onChange are in original source-image pixels. Opted-in callers can use the
 * full or largest centred constraint crop through getEffectiveSelection().
 */
export class ManualCropEditor {
  private readonly root: HTMLElement
  private readonly stage: HTMLElement
  private readonly viewport: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly maskTop: HTMLElement
  private readonly maskRight: HTMLElement
  private readonly maskBottom: HTMLElement
  private readonly maskLeft: HTMLElement
  private readonly selectionElement: HTMLElement
  private readonly status: HTMLElement
  private readonly zoomSlider: HTMLInputElement
  private readonly zoomOutput: HTMLOutputElement
  private readonly numericInputs: Record<'x' | 'y' | 'width' | 'height', HTMLInputElement>
  private readonly startButton: HTMLButtonElement
  private readonly clearButton: HTMLButtonElement
  private readonly copy: EditorCopy
  private readonly useDefaultSelection: boolean
  private readonly onChange?: (selection: CropRect | null) => void
  private readonly previewOverlay?: (preview: ManualCropOverlayPreview) => void
  private readonly pointers = new Map<number, CropPoint>()
  private readonly resizeObserver: ResizeObserver | null
  private source: ManualCropSource | null = null
  private constraint: CropConstraint
  private selection: CropRect | null = null
  private interaction: CropInteraction | null = null
  private resizeFrame = 0
  private zoomPercent = 100
  private destroyed = false

  constructor(host: HTMLElement, options: ManualCropEditorOptions) {
    this.copy = editorCopy(options.locale)
    this.useDefaultSelection = options.useDefaultSelection ?? false
    this.onChange = options.onChange
    this.previewOverlay = options.previewOverlay
    this.constraint = cloneConstraint(options.constraint ?? {})
    const id = options.idPrefix ?? host.id
    if (!/^[a-z][a-z0-9-]*$/.test(id)) {
      throw new Error('Manual crop editors require a stable idPrefix or host id.')
    }

    setTrustedMarkup(host, `
      <div class="manual-crop-editor" aria-label="${escapeAttribute(options.ariaLabel ?? this.copy.editor)}">
        <div class="manual-crop-stage" id="${id}-stage" tabindex="0" role="group" aria-label="${escapeAttribute(options.ariaLabel ?? this.copy.editor)}" aria-describedby="${id}-status">
          <div class="manual-crop-viewport">
            <canvas class="manual-crop-canvas" id="${id}-preview" role="img" aria-label="${escapeAttribute(this.copy.preview)}"></canvas>
            <div class="manual-crop-overlay">
              <div class="manual-crop-mask manual-crop-mask-top"></div>
              <div class="manual-crop-mask manual-crop-mask-right"></div>
              <div class="manual-crop-mask manual-crop-mask-bottom"></div>
              <div class="manual-crop-mask manual-crop-mask-left"></div>
              <div class="manual-crop-selection" tabindex="0" role="group" aria-label="${escapeAttribute(this.copy.selection)}" hidden>
                ${options.showThirds === false ? '' : `
                  <span class="manual-crop-third manual-crop-third-v manual-crop-third-v1" aria-hidden="true"></span>
                  <span class="manual-crop-third manual-crop-third-v manual-crop-third-v2" aria-hidden="true"></span>
                  <span class="manual-crop-third manual-crop-third-h manual-crop-third-h1" aria-hidden="true"></span>
                  <span class="manual-crop-third manual-crop-third-h manual-crop-third-h2" aria-hidden="true"></span>
                `}
                ${CROP_HANDLES.map((handle) => `<button class="manual-crop-handle manual-crop-handle-${handle}" id="${id}-handle-${handle}" type="button" data-crop-handle="${handle}" aria-label="${escapeAttribute(this.copy.handles[handle])}"></button>`).join('')}
              </div>
            </div>
          </div>
        </div>
        <p class="manual-crop-status" id="${id}-status" aria-live="polite"></p>
        <div class="row manual-crop-controls">
          <label class="lbl" for="${id}-zoom">${this.copy.zoom}</label>
          <input id="${id}-zoom" type="range" min="100" max="${INITIAL_ZOOM_MAX}" step="1" value="100" disabled>
          <output for="${id}-zoom">100 %</output>
          <button class="btn ghost small manual-crop-start" id="${id}-start" type="button" disabled>${this.copy.start}</button>
          <button class="btn ghost small manual-crop-clear" id="${id}-clear" type="button" disabled>${this.copy.clear}</button>
        </div>
        <fieldset class="manual-crop-numeric">
          <legend>${this.copy.numeric}</legend>
          ${numericCropField(id, 'x', this.copy.x)}
          ${numericCropField(id, 'y', this.copy.y)}
          ${numericCropField(id, 'width', this.copy.width)}
          ${numericCropField(id, 'height', this.copy.height)}
        </fieldset>
      </div>
    `)

    this.root = requiredElement<HTMLElement>(host, '.manual-crop-editor')
    this.stage = requiredElement<HTMLElement>(this.root, '.manual-crop-stage')
    this.viewport = requiredElement<HTMLElement>(this.root, '.manual-crop-viewport')
    this.canvas = requiredElement<HTMLCanvasElement>(this.root, '.manual-crop-canvas')
    this.maskTop = requiredElement<HTMLElement>(this.root, '.manual-crop-mask-top')
    this.maskRight = requiredElement<HTMLElement>(this.root, '.manual-crop-mask-right')
    this.maskBottom = requiredElement<HTMLElement>(this.root, '.manual-crop-mask-bottom')
    this.maskLeft = requiredElement<HTMLElement>(this.root, '.manual-crop-mask-left')
    this.selectionElement = requiredElement<HTMLElement>(this.root, '.manual-crop-selection')
    this.status = requiredElement<HTMLElement>(this.root, '.manual-crop-status')
    this.zoomSlider = requiredElement<HTMLInputElement>(this.root, `#${id}-zoom`)
    this.zoomOutput = requiredElement<HTMLOutputElement>(this.root, `output[for="${id}-zoom"]`)
    this.numericInputs = {
      x: requiredElement<HTMLInputElement>(this.root, `#${id}-x`),
      y: requiredElement<HTMLInputElement>(this.root, `#${id}-y`),
      width: requiredElement<HTMLInputElement>(this.root, `#${id}-width`),
      height: requiredElement<HTMLInputElement>(this.root, `#${id}-height`),
    }
    this.startButton = requiredElement<HTMLButtonElement>(this.root, '.manual-crop-start')
    this.clearButton = requiredElement<HTMLButtonElement>(this.root, '.manual-crop-clear')
    this.startButton.hidden = this.useDefaultSelection
    if (this.useDefaultSelection) this.clearButton.textContent = this.copy.useDefault
    for (const handle of CROP_HANDLES) requiredElement<HTMLButtonElement>(this.root, `[data-crop-handle="${handle}"]`)

    this.viewport.addEventListener('pointerdown', this.onPointerDown)
    this.viewport.addEventListener('pointermove', this.onPointerMove)
    this.viewport.addEventListener('pointerup', this.onPointerUp)
    this.viewport.addEventListener('pointercancel', this.onPointerCancel)
    this.viewport.addEventListener('lostpointercapture', this.onLostPointerCapture)
    this.stage.addEventListener('keydown', this.onKeyDown)
    this.zoomSlider.addEventListener('input', this.onZoomInput)
    for (const input of Object.values(this.numericInputs)) input.addEventListener('change', this.onNumericChange)
    this.startButton.addEventListener('click', this.onStart)
    this.clearButton.addEventListener('click', this.onClear)
    window.addEventListener('resize', this.onWindowResize)
    this.resizeObserver = 'ResizeObserver' in window ? new ResizeObserver(this.schedulePreview) : null
    this.resizeObserver?.observe(this.stage)
    this.renderSelection(false)
  }

  /** Sets a caller-owned image and clears the previous user selection. */
  setSource(source: ManualCropSource | null): void {
    if (this.destroyed) return
    if (source && (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width <= 0 || source.height <= 0)) {
      throw new RangeError('Manual crop source dimensions must be positive safe integers.')
    }
    this.cancelInteraction(false)
    this.source = source
    this.selection = null
    this.viewport.hidden = !source
    this.resetZoom()
    this.renderSelection(false)
    this.schedulePreview()
    this.emitChange()
  }

  /** Changes the drawing constraint without ever creating a missing selection. */
  setConstraint(constraint: CropConstraint): void {
    if (this.destroyed) return
    this.cancelInteraction(false)
    const previousConstraint = this.constraint
    const nextConstraint = cloneConstraint(constraint)
    if (this.source && this.selection && nextConstraint.ratio) {
      const bounds = this.sourceBounds()
      this.selection = previousConstraint.ratio
        ? reframeCropRatio(this.selection, previousConstraint.ratio, nextConstraint.ratio, bounds)
        : inscribeCropRatio(this.selection, nextConstraint.ratio, bounds)
      this.selection = scaleCropRect(this.selection, 1, rectCenter(this.selection), bounds, nextConstraint)
    }
    this.constraint = nextConstraint
    this.resetZoom()
    this.renderSelection(false)
    this.emitChange()
  }

  /** Returns a defensive copy in original source-image pixel coordinates. */
  getSelection(): CropRect | null {
    return cloneRect(this.selection)
  }

  /** Returns the explicit crop or the immediately usable default crop. */
  getEffectiveSelection(): CropRect | null {
    return cloneRect(this.effectiveSelection())
  }

  /** Restores an explicit selection, or clears it when passed null. */
  setSelection(selection: CropRect | null, options: { focus?: boolean } = {}): void {
    if (this.destroyed) return
    this.cancelInteraction(false)
    if (!selection) this.selection = null
    else {
      if (!this.source) throw new Error('A crop source is required before setting a selection.')
      const bounds = this.sourceBounds()
      let next = moveCropRect(selection, { x: 0, y: 0 }, bounds)
      if (this.constraint.ratio) next = inscribeCropRatio(next, this.constraint.ratio, bounds)
      this.selection = scaleCropRect(next, 1, rectCenter(next), bounds, this.constraint)
    }
    this.resetZoom()
    this.renderSelection(Boolean(options.focus))
    this.emitChange()
  }

  /** Requests a fresh bounded preview without changing source or selection. */
  redraw(): void {
    this.schedulePreview()
  }

  clear(): void {
    if (this.destroyed) return
    this.cancelInteraction(false)
    this.selection = null
    this.resetZoom()
    this.renderSelection(true)
    this.emitChange()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    window.cancelAnimationFrame(this.resizeFrame)
    window.removeEventListener('resize', this.onWindowResize)
    this.resizeObserver?.disconnect()
    this.viewport.removeEventListener('pointerdown', this.onPointerDown)
    this.viewport.removeEventListener('pointermove', this.onPointerMove)
    this.viewport.removeEventListener('pointerup', this.onPointerUp)
    this.viewport.removeEventListener('pointercancel', this.onPointerCancel)
    this.viewport.removeEventListener('lostpointercapture', this.onLostPointerCapture)
    this.stage.removeEventListener('keydown', this.onKeyDown)
    this.zoomSlider.removeEventListener('input', this.onZoomInput)
    for (const input of Object.values(this.numericInputs)) input.removeEventListener('change', this.onNumericChange)
    this.startButton.removeEventListener('click', this.onStart)
    this.clearButton.removeEventListener('click', this.onClear)
    this.pointers.clear()
    this.interaction = null
    this.source = null
    this.selection = null
    releaseCanvas(this.canvas)
    this.root.remove()
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.source || this.destroyed || this.pointers.size >= 2) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.preventDefault()
    this.status.setAttribute('aria-live', 'off')
    const client = { x: event.clientX, y: event.clientY }
    this.pointers.set(event.pointerId, client)
    try {
      this.viewport.setPointerCapture(event.pointerId)
    } catch {}

    if (this.pointers.size === 2) {
      if (this.interaction?.kind === 'pointer' && this.interaction.startSelection) {
        this.startPinch(this.selection ?? this.interaction.startSelection, this.interaction.rollbackSelection)
      } else {
        this.pointers.delete(event.pointerId)
        try {
          this.viewport.releasePointerCapture(event.pointerId)
        } catch {}
      }
      return
    }

    const sourcePoint = this.sourcePoint(client)
    const handleElement = closestHandle(event.target)
    const handle = handleElement?.dataset.cropHandle as CropHandle | undefined
    const effectiveSelection = this.effectiveSelection()
    const inside = effectiveSelection ? pointInside(sourcePoint, effectiveSelection) : false
    const createInsideDefault = this.useDefaultSelection && !this.selection && !this.constraint.ratio
    const mode: PointerMode = handle ? 'resize' : inside && !createInsideDefault ? 'move' : 'create'
    const startSelection = cloneRect(effectiveSelection)
    this.interaction = {
      kind: 'pointer',
      mode,
      pointerId: event.pointerId,
      startClient: client,
      startSource: sourcePoint,
      startSelection,
      rollbackSelection: cloneRect(this.selection),
      handle: handle ?? null,
      moved: false,
    }
    this.resetZoom()
    if (mode === 'create') {
      this.selection = null
      this.renderSelection(false)
    }
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.source || !this.pointers.has(event.pointerId) || !this.interaction) return
    event.preventDefault()
    const client = { x: event.clientX, y: event.clientY }
    this.pointers.set(event.pointerId, client)
    if (this.interaction.kind === 'pinch') {
      this.movePinch()
      return
    }
    if (this.interaction.pointerId !== event.pointerId) return
    const sourcePoint = this.sourcePoint(client)
    const distance = Math.hypot(client.x - this.interaction.startClient.x, client.y - this.interaction.startClient.y)
    this.interaction.moved ||= distance >= POINTER_DRAG_THRESHOLD
    const bounds = this.sourceBounds()
    if (this.interaction.mode === 'create') {
      this.selection = cropRectFromDrag(this.interaction.startSource, sourcePoint, bounds, this.constraint)
    } else if (this.interaction.mode === 'move' && this.interaction.startSelection) {
      this.selection = moveCropRect(this.interaction.startSelection, {
        x: sourcePoint.x - this.interaction.startSource.x,
        y: sourcePoint.y - this.interaction.startSource.y,
      }, bounds)
    } else if (this.interaction.mode === 'resize' && this.interaction.startSelection && this.interaction.handle) {
      this.selection = resizeCropRect(
        this.interaction.startSelection,
        this.interaction.handle,
        sourcePoint,
        bounds,
        this.constraint,
      )
    }
    this.renderSelection(false)
    this.emitChange()
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.pointers.has(event.pointerId)) return
    event.preventDefault()
    this.pointers.delete(event.pointerId)
    if (!this.interaction) {
      this.status.setAttribute('aria-live', 'polite')
      return
    }
    if (this.interaction.kind === 'pinch') {
      if (this.source && this.selection && this.pointers.size === 1) {
        const [pointerId, client] = [...this.pointers.entries()][0]
        const selection = cloneRect(this.selection) as CropRect
        this.interaction = {
          kind: 'pointer',
          mode: 'move',
          pointerId,
          startClient: client,
          startSource: this.sourcePoint(client),
          startSelection: selection,
          rollbackSelection: selection,
          handle: null,
          moved: false,
        }
        this.resetZoom()
        this.renderSelection(false)
        this.emitChange()
        return
      }
      this.interaction = null
      this.pointers.clear()
      this.status.setAttribute('aria-live', 'polite')
      this.renderSelection(true)
      this.emitChange()
      return
    }
    if (this.interaction.pointerId !== event.pointerId) return
    if (!this.interaction.moved) this.selection = cloneRect(this.interaction.rollbackSelection)
    this.interaction = null
    this.resetZoom()
    this.status.setAttribute('aria-live', 'polite')
    this.renderSelection(true)
    this.emitChange()
  }

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (!this.pointers.has(event.pointerId)) return
    event.preventDefault()
    this.cancelInteraction(true)
  }

  private readonly onLostPointerCapture = (event: PointerEvent): void => {
    if (this.pointers.has(event.pointerId)) this.cancelInteraction(true)
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (this.interaction) this.cancelInteraction(true)
      else this.clear()
      return
    }
    if (this.source && !this.selection && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      this.startCrop()
      return
    }
    if (!this.source || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    const effectiveSelection = this.effectiveSelection()
    if (!effectiveSelection) return
    event.preventDefault()
    if (!this.selection) this.selection = cloneRect(effectiveSelection)
    if (!this.selection) return
    const step = event.shiftKey ? 10 : 1
    const delta = {
      x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
      y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
    }
    const handleElement = closestHandle(event.target)
    const handle = handleElement?.dataset.cropHandle as CropHandle | undefined
    const bounds = this.sourceBounds()
    if (handle) {
      const point = handlePoint(this.selection, handle)
      this.selection = resizeCropRect(this.selection, handle, {
        x: point.x + delta.x,
        y: point.y + delta.y,
      }, bounds, this.constraint)
    } else {
      this.selection = moveCropRect(this.selection, delta, bounds)
    }
    this.resetZoom()
    this.renderSelection(true)
    this.emitChange()
  }

  private readonly onZoomInput = (): void => {
    if (!this.source) return
    const effectiveSelection = this.effectiveSelection()
    if (!effectiveSelection) return
    if (!this.selection) this.selection = cloneRect(effectiveSelection)
    if (!this.selection) return
    const requested = Math.max(100, Number(this.zoomSlider.value))
    const previous = cloneRect(this.selection)
    if (!previous) return
    const factor = requested / this.zoomPercent
    const anchor = rectCenter(previous)
    this.selection = scaleCropRect(previous, factor, anchor, this.sourceBounds(), this.constraint)
    const achievedFactor = previous.width / this.selection.width
    this.zoomPercent = Math.max(100, Math.round(this.zoomPercent * achievedFactor))
    this.expandZoomMaximum(this.zoomPercent)
    this.syncZoom()
    this.renderSelection(false)
    this.emitChange()
  }

  private readonly onNumericChange = (): void => {
    if (!this.source || this.destroyed) return
    const values = {
      x: this.numericInputs.x.valueAsNumber,
      y: this.numericInputs.y.valueAsNumber,
      width: this.numericInputs.width.valueAsNumber,
      height: this.numericInputs.height.valueAsNumber,
    }
    if (!Number.isFinite(values.x) || !Number.isFinite(values.y)
      || !Number.isFinite(values.width) || !Number.isFinite(values.height)
      || values.x < 0 || values.y < 0 || values.width <= 0 || values.height <= 0) {
      this.syncNumericInputs()
      return
    }
    this.cancelInteraction(false)
    this.selection = cropRectFromDrag(
      { x: values.x, y: values.y },
      { x: values.x + values.width, y: values.y + values.height },
      this.sourceBounds(),
      this.constraint,
    )
    this.resetZoom()
    this.renderSelection(true)
    this.emitChange()
  }

  private readonly onStart = (): void => this.startCrop()

  private readonly onClear = (): void => this.clear()

  private readonly onWindowResize = (): void => {
    this.cancelInteraction(true)
    this.schedulePreview()
  }

  private startPinch(startSelection: CropRect, rollbackSelection: CropRect | null): void {
    if (this.pointers.size < 2) return
    this.selection = cloneRect(startSelection)
    const entries = [...this.pointers.entries()].slice(0, 2)
    const midpoint = midpointOf(entries[0][1], entries[1][1])
    this.interaction = {
      kind: 'pinch',
      pointerIds: [entries[0][0], entries[1][0]],
      startSelection: cloneRect(startSelection) as CropRect,
      rollbackSelection: cloneRect(rollbackSelection),
      startDistance: Math.max(1, distanceBetween(entries[0][1], entries[1][1])),
      anchor: this.sourcePoint(midpoint),
      startMidpoint: this.sourcePoint(midpoint),
    }
    this.resetZoom()
  }

  private movePinch(): void {
    if (!this.source || !this.selection || this.interaction?.kind !== 'pinch') return
    const first = this.pointers.get(this.interaction.pointerIds[0])
    const second = this.pointers.get(this.interaction.pointerIds[1])
    if (!first || !second) return
    const midpoint = midpointOf(first, second)
    const sourceMidpoint = this.sourcePoint(midpoint)
    const factor = Math.max(0.01, distanceBetween(first, second) / this.interaction.startDistance)
    const scaled = scaleCropRect(
      this.interaction.startSelection,
      factor,
      this.interaction.anchor,
      this.sourceBounds(),
      this.constraint,
    )
    this.selection = moveCropRect(scaled, {
      x: sourceMidpoint.x - this.interaction.startMidpoint.x,
      y: sourceMidpoint.y - this.interaction.startMidpoint.y,
    }, this.sourceBounds())
    const achieved = this.interaction.startSelection.width / this.selection.width
    this.zoomPercent = Math.max(100, Math.round(achieved * 100))
    this.expandZoomMaximum(this.zoomPercent)
    this.syncZoom()
    this.renderSelection(false)
    this.emitChange()
  }

  private cancelInteraction(emit: boolean): void {
    this.status.setAttribute('aria-live', 'polite')
    if (!this.interaction) {
      this.pointers.clear()
      return
    }
    this.selection = cloneRect(this.interaction.rollbackSelection)
    this.interaction = null
    this.pointers.clear()
    this.resetZoom()
    this.renderSelection(false)
    if (emit) this.emitChange()
  }

  private startCrop(): void {
    if (!this.source || this.selection || this.destroyed) return
    const bounds = this.sourceBounds()
    this.selection = this.effectiveSelection() ?? centeredCropRect(bounds, this.constraint)
    this.resetZoom()
    this.renderSelection(true)
    this.emitChange()
  }

  private readonly schedulePreview = (): void => {
    if (this.destroyed) return
    window.cancelAnimationFrame(this.resizeFrame)
    this.resizeFrame = window.requestAnimationFrame(this.drawPreview)
  }

  private readonly drawPreview = (): void => {
    if (!this.source || this.destroyed || this.stage.clientWidth <= 0 || this.stage.clientHeight <= 0) {
      releaseCanvas(this.canvas)
      return
    }
    const stageWidth = this.stage.clientWidth
    const stageHeight = this.stage.clientHeight
    const availableWidth = Math.max(1, stageWidth - PREVIEW_HANDLE_INSET * 2)
    const availableHeight = Math.max(1, stageHeight - PREVIEW_HANDLE_INSET * 2)
    const scale = Math.min(availableWidth / this.source.width, availableHeight / this.source.height)
    const cssWidth = Math.max(1, this.source.width * scale)
    const cssHeight = Math.max(1, this.source.height * scale)
    const left = (stageWidth - cssWidth) / 2
    const top = (stageHeight - cssHeight) / 2
    this.viewport.style.setProperty('--crop-viewport-left', `${left}px`)
    this.viewport.style.setProperty('--crop-viewport-top', `${top}px`)
    this.viewport.style.setProperty('--crop-viewport-width', `${cssWidth}px`)
    this.viewport.style.setProperty('--crop-viewport-height', `${cssHeight}px`)

    const pixelRatio = safePixelRatio(cssWidth, cssHeight)
    const width = Math.max(1, Math.round(cssWidth * pixelRatio))
    const height = Math.max(1, Math.round(cssHeight * pixelRatio))
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    const context = this.canvas.getContext('2d')
    if (!context) return
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    if (isRenderedSource(this.source)) {
      context.save()
      this.source.draw(context, { x: 0, y: 0, width, height })
      context.restore()
    } else context.drawImage(this.source.source, 0, 0, this.source.width, this.source.height, 0, 0, width, height)
    this.drawPreviewOverlay(context, width, height)
    this.renderSelection(false, false)
  }

  private renderSelection(focus: boolean, redrawOverlay = true): void {
    const selection = this.effectiveSelection()
    const source = this.source
    const visible = Boolean(selection && source)
    const isDefault = visible && !this.selection
    this.selectionElement.hidden = !visible
    this.selectionElement.classList.toggle('is-default', isDefault)
    for (const mask of [this.maskTop, this.maskRight, this.maskBottom, this.maskLeft]) mask.hidden = !visible
    this.zoomSlider.disabled = !visible
    this.startButton.disabled = !source || visible
    this.clearButton.disabled = !this.selection
    for (const input of Object.values(this.numericInputs)) input.disabled = !visible
    if (!selection || !source) {
      this.status.textContent = source ? this.copy.instruction : ''
      this.syncNumericInputs()
      if (focus && source) this.startButton.focus({ preventScroll: true })
      if (redrawOverlay && this.previewOverlay) this.schedulePreview()
      return
    }
    const left = selection.x / source.width * 100
    const top = selection.y / source.height * 100
    const width = selection.width / source.width * 100
    const height = selection.height / source.height * 100
    setPercentRect(this.selectionElement, left, top, width, height)
    setPercentRect(this.maskTop, 0, 0, 100, top)
    setPercentRect(this.maskRight, left + width, top, Math.max(0, 100 - left - width), height)
    setPercentRect(this.maskBottom, 0, top + height, 100, Math.max(0, 100 - top - height))
    setPercentRect(this.maskLeft, 0, top, left, height)
    const widthPixels = Math.max(1, Math.round(selection.width))
    const heightPixels = Math.max(1, Math.round(selection.height))
    this.status.textContent = isDefault
      ? this.copy.defaultDimensions(widthPixels, heightPixels)
      : this.copy.dimensions(widthPixels, heightPixels)
    this.syncNumericInputs()
    if (focus) this.selectionElement.focus({ preventScroll: true })
    if (redrawOverlay && this.previewOverlay) this.schedulePreview()
  }

  private drawPreviewOverlay(context: CanvasRenderingContext2D, width: number, height: number): void {
    if (!this.previewOverlay || !this.source) return
    const selection = this.effectiveSelection()
    if (!selection) return
    const sourceBounds = this.sourceBounds()
    const previewBounds = { x: 0, y: 0, width, height }
    const selectionPreview = sourceRectToPreview(selection, sourceBounds, previewBounds)
    context.save()
    context.beginPath()
    context.rect(selectionPreview.x, selectionPreview.y, selectionPreview.width, selectionPreview.height)
    context.clip()
    this.previewOverlay({
      context,
      sourceBounds,
      previewBounds,
      selectionSource: cloneRect(selection) as CropRect,
      selectionPreview,
    })
    context.restore()
  }

  private sourcePoint(client: CropPoint): CropPoint {
    return previewPointToSource(client, viewportBounds(this.viewport), this.sourceBounds())
  }

  private sourceBounds(): CropBounds {
    if (!this.source) throw new Error('No crop source is set.')
    return { x: 0, y: 0, width: this.source.width, height: this.source.height }
  }

  private effectiveSelection(): CropRect | null {
    if (this.selection) return this.selection
    if (!this.useDefaultSelection || !this.source) return null
    return centeredCropRect(this.sourceBounds(), this.constraint, 1)
  }

  private resetZoom(): void {
    this.zoomPercent = 100
    this.zoomSlider.max = String(INITIAL_ZOOM_MAX)
    this.syncZoom()
  }

  private expandZoomMaximum(percent: number): void {
    let maximum = Math.max(INITIAL_ZOOM_MAX, Number(this.zoomSlider.max) || INITIAL_ZOOM_MAX)
    while (percent >= maximum && maximum <= Number.MAX_SAFE_INTEGER / 2) maximum *= 2
    this.zoomSlider.max = String(maximum)
  }

  private syncZoom(): void {
    this.zoomSlider.value = String(this.zoomPercent)
    this.zoomOutput.value = `${this.zoomPercent} %`
  }

  private syncNumericInputs(): void {
    const selection = this.effectiveSelection()
    const source = this.source
    const values = selection ? {
      x: Math.round(selection.x),
      y: Math.round(selection.y),
      width: Math.max(1, Math.round(selection.width)),
      height: Math.max(1, Math.round(selection.height)),
    } : { x: 0, y: 0, width: 0, height: 0 }
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const input = this.numericInputs[key]
      input.value = String(values[key])
      input.max = source ? String(key === 'x' || key === 'width' ? source.width : source.height) : ''
    }
  }

  private emitChange(): void {
    this.onChange?.(this.getSelection())
  }
}

function editorCopy(locale: Locale): EditorCopy {
  if (locale === 'en') return {
    editor: 'Manual crop editor',
    preview: 'Complete image. Draw a crop rectangle on the image.',
    selection: 'Selected crop. Drag to move it or use the handles to resize it.',
    instruction: 'Draw the crop directly on the image.',
    dimensions: (width, height) => `Selected crop: ${width} × ${height} px`,
    defaultDimensions: (width, height) => `Default crop: ${width} × ${height} px · ready to use or adjust`,
    start: 'Start with keyboard',
    clear: 'Clear crop',
    useDefault: 'Use default',
    zoom: 'Zoom',
    numeric: 'Crop coordinates in source pixels',
    x: 'X',
    y: 'Y',
    width: 'Width',
    height: 'Height',
    handles: {
      n: 'Resize crop from the top',
      ne: 'Resize crop from the top right',
      e: 'Resize crop from the right',
      se: 'Resize crop from the bottom right',
      s: 'Resize crop from the bottom',
      sw: 'Resize crop from the bottom left',
      w: 'Resize crop from the left',
      nw: 'Resize crop from the top left',
    },
  }
  return {
    editor: 'Manueller Bildzuschnitt',
    preview: 'Vollständiges Bild. Ausschnitt direkt auf dem Bild aufziehen.',
    selection: 'Gewählter Ausschnitt. Zum Verschieben ziehen oder mit den Griffen anpassen.',
    instruction: 'Ausschnitt direkt auf dem Bild aufziehen.',
    dimensions: (width, height) => `Gewählter Ausschnitt: ${width} × ${height} px`,
    defaultDimensions: (width, height) => `Standardausschnitt: ${width} × ${height} px · direkt nutzbar oder anpassen`,
    start: 'Per Tastatur starten',
    clear: 'Ausschnitt löschen',
    useDefault: 'Standard verwenden',
    zoom: 'Zoom',
    numeric: 'Ausschnitt in Originalpixeln',
    x: 'X',
    y: 'Y',
    width: 'Breite',
    height: 'Höhe',
    handles: {
      n: 'Ausschnitt oben anpassen',
      ne: 'Ausschnitt oben rechts anpassen',
      e: 'Ausschnitt rechts anpassen',
      se: 'Ausschnitt unten rechts anpassen',
      s: 'Ausschnitt unten anpassen',
      sw: 'Ausschnitt unten links anpassen',
      w: 'Ausschnitt links anpassen',
      nw: 'Ausschnitt oben links anpassen',
    },
  }
}

function numericCropField(id: string, name: 'x' | 'y' | 'width' | 'height', label: string): string {
  const minimum = name === 'width' || name === 'height' ? 1 : 0
  return `<label for="${id}-${name}">${escapeAttribute(label)}<input id="${id}-${name}" type="number" min="${minimum}" step="1" inputmode="numeric" disabled></label>`
}

function handlePoint(rect: CropRect, handle: CropHandle): CropPoint {
  const x = handle.includes('w') ? rect.x : handle.includes('e') ? rect.x + rect.width : rect.x + rect.width / 2
  const y = handle.includes('n') ? rect.y : handle.includes('s') ? rect.y + rect.height : rect.y + rect.height / 2
  return { x, y }
}

function setPercentRect(element: HTMLElement, left: number, top: number, width: number, height: number): void {
  element.style.setProperty('--crop-rect-left', `${left}%`)
  element.style.setProperty('--crop-rect-top', `${top}%`)
  element.style.setProperty('--crop-rect-width', `${width}%`)
  element.style.setProperty('--crop-rect-height', `${height}%`)
}

function sourceRectToPreview(rect: CropRect, source: CropBounds, preview: CropBounds): CropRect {
  return {
    x: preview.x + (rect.x - source.x) / source.width * preview.width,
    y: preview.y + (rect.y - source.y) / source.height * preview.height,
    width: rect.width / source.width * preview.width,
    height: rect.height / source.height * preview.height,
  }
}

function viewportBounds(viewport: HTMLElement): CropBounds {
  const rect = viewport.getBoundingClientRect()
  return { x: rect.left, y: rect.top, width: Math.max(1, rect.width), height: Math.max(1, rect.height) }
}

function pointInside(point: CropPoint, rect: CropRect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height
}

function rectCenter(rect: CropRect): CropPoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

function cloneRect(rect: CropRect | null): CropRect | null {
  return rect ? { ...rect } : null
}

function cloneConstraint(constraint: CropConstraint): CropConstraint {
  return { ...constraint, ratio: constraint.ratio ? { ...constraint.ratio } : constraint.ratio }
}

function midpointOf(first: CropPoint, second: CropPoint): CropPoint {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
}

function distanceBetween(first: CropPoint, second: CropPoint): number {
  return Math.hypot(second.x - first.x, second.y - first.y)
}

function safePixelRatio(width: number, height: number): number {
  const deviceRatio = Math.max(1, window.devicePixelRatio || 1)
  const edgeRatio = Math.min(MAX_CANVAS_EDGE / width, MAX_CANVAS_EDGE / height)
  const areaRatio = Math.sqrt(MAX_CANVAS_PIXELS / (width * height))
  return Math.max(1, Math.min(deviceRatio, edgeRatio, areaRatio))
}

function closestHandle(target: EventTarget | null): HTMLButtonElement | null {
  return target instanceof Element ? target.closest<HTMLButtonElement>('[data-crop-handle]') : null
}

function isRenderedSource(source: ManualCropSource): source is ManualCropRenderedSource {
  return 'draw' in source && typeof source.draw === 'function'
}

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error(`Missing manual crop element: ${selector}`)
  return element
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

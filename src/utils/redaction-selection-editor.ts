import type { Locale } from '../types'
import { required, setTrustedMarkup } from './dom'
import { releaseCanvas } from './image'
import {
  CROP_HANDLES,
  cropRectFromDrag,
  moveCropRect,
  previewPointToSource,
  resizeCropRect,
  type CropBounds,
  type CropHandle,
  type CropPoint,
  type CropRect,
} from './manual-crop'
import {
  normalisePercentRedaction,
  redactionSourceRect,
  sourceRectRedaction,
  type Redaction,
} from './redaction-editor'

interface RedactionSelectionEditorOptions {
  locale: Locale
  selectedId?: string | null
  onChange?: (redactions: Redaction[]) => void
}

type Interaction = {
  mode: 'create' | 'move' | 'resize'
  pointerId: number
  startClient: CropPoint
  startSource: CropPoint
  startRect: CropRect | null
  rollback: Redaction[]
  rollbackSelectedId: string | null
  rollbackCreateMode: boolean
  handle: CropHandle | null
  moved: boolean
}

interface EditorCopy {
  editor: string
  preview: string
  instruction: string
  creating: string
  selected: (index: number, width: number, height: number) => string
  area: (index: number) => string
  newArea: string
  deselect: string
  deleteSelected: string
  clearAll: string
  handles: Record<CropHandle, string>
}

const POINTER_DRAG_THRESHOLD = 3
const PREVIEW_HANDLE_INSET = 24
let nextRedactionId = 0

/**
 * Crop-style multi-rectangle editor for document redaction. The source canvas
 * is copied and never mutated; normalised redactions remain the caller's only
 * persisted state and therefore do not depend on preview scale.
 */
export class RedactionSelectionEditor {
  private readonly root: HTMLElement
  private readonly stage: HTMLElement
  private readonly viewport: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly overlay: HTMLElement
  private readonly status: HTMLElement
  private readonly newButton: HTMLButtonElement
  private readonly deselectButton: HTMLButtonElement
  private readonly deleteButton: HTMLButtonElement
  private readonly clearButton: HTMLButtonElement
  private readonly copy: EditorCopy
  private readonly onChange?: (redactions: Redaction[]) => void
  private readonly sourceWidth: number
  private readonly sourceHeight: number
  private readonly resizeObserver: ResizeObserver | null
  private redactions: Redaction[]
  private selectedId: string | null = null
  private createMode: boolean
  private interaction: Interaction | null = null
  private resizeFrame = 0
  private destroyed = false

  constructor(host: HTMLElement, source: HTMLCanvasElement, initial: Redaction[] = [], options: RedactionSelectionEditorOptions) {
    if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1) {
      throw new RangeError('Redaction source dimensions must be positive safe integers.')
    }
    this.sourceWidth = source.width
    this.sourceHeight = source.height
    this.copy = editorCopy(options.locale)
    this.onChange = options.onChange
    this.redactions = normaliseRedactionIdentities(initial.map((redaction) => ({
      ...normalisePercentRedaction(
        redaction.x * 100,
        redaction.y * 100,
        redaction.width * 100,
        redaction.height * 100,
        source.width,
        source.height,
      ),
      id: redaction.id,
    })))
    this.selectedId = options.selectedId && this.redactions.some((redaction) => redaction.id === options.selectedId)
      ? options.selectedId
      : null
    this.createMode = this.redactions.length === 0

    setTrustedMarkup(host, `
      <div class="redaction-crop-editor">
        <div class="redaction-crop-stage" tabindex="0" role="group" aria-label="${escapeAttribute(this.copy.editor)}" aria-describedby="redaction-crop-status">
          <div class="redaction-crop-viewport">
            <canvas class="redaction-crop-canvas" role="img" aria-label="${escapeAttribute(this.copy.preview)}"></canvas>
            <div class="redaction-crop-overlay"></div>
          </div>
        </div>
        <p class="manual-crop-status" id="redaction-crop-status" aria-live="polite"></p>
        <div class="btn-row redaction-crop-controls">
          <button class="btn ghost small" id="redaction-crop-new" type="button">${this.copy.newArea}</button>
          <button class="btn ghost small" id="redaction-crop-deselect" type="button">${this.copy.deselect}</button>
          <button class="btn ghost small" id="redaction-crop-delete" type="button">${this.copy.deleteSelected}</button>
          <button class="btn ghost small" id="redaction-crop-clear" type="button">${this.copy.clearAll}</button>
        </div>
      </div>
    `)
    this.root = required<HTMLElement>(host, '.redaction-crop-editor')
    this.stage = required<HTMLElement>(this.root, '.redaction-crop-stage')
    this.viewport = required<HTMLElement>(this.root, '.redaction-crop-viewport')
    this.canvas = required<HTMLCanvasElement>(this.root, '.redaction-crop-canvas')
    this.overlay = required<HTMLElement>(this.root, '.redaction-crop-overlay')
    this.status = required<HTMLElement>(this.root, '#redaction-crop-status')
    this.newButton = required<HTMLButtonElement>(this.root, '#redaction-crop-new')
    this.deselectButton = required<HTMLButtonElement>(this.root, '#redaction-crop-deselect')
    this.deleteButton = required<HTMLButtonElement>(this.root, '#redaction-crop-delete')
    this.clearButton = required<HTMLButtonElement>(this.root, '#redaction-crop-clear')

    this.canvas.width = source.width
    this.canvas.height = source.height
    const context = this.canvas.getContext('2d')
    if (!context) throw new Error('Redaction preview could not be created.')
    context.drawImage(source, 0, 0)

    this.viewport.addEventListener('pointerdown', this.onPointerDown)
    this.viewport.addEventListener('pointermove', this.onPointerMove)
    this.viewport.addEventListener('pointerup', this.onPointerUp)
    this.viewport.addEventListener('pointercancel', this.onPointerCancel)
    this.viewport.addEventListener('lostpointercapture', this.onLostPointerCapture)
    this.stage.addEventListener('keydown', this.onKeyDown)
    this.newButton.addEventListener('click', this.onNew)
    this.deselectButton.addEventListener('click', this.onDeselect)
    this.deleteButton.addEventListener('click', this.onDelete)
    this.clearButton.addEventListener('click', this.onClear)
    window.addEventListener('resize', this.schedulePreview)
    this.resizeObserver = 'ResizeObserver' in window ? new ResizeObserver(this.schedulePreview) : null
    this.resizeObserver?.observe(this.stage)
    this.render()
    this.schedulePreview()
  }

  addPercent(x: number, y: number, width: number, height: number): void {
    if (this.destroyed) return
    this.cancelInteraction(false)
    const redaction = {
      ...normalisePercentRedaction(x, y, width, height, this.sourceWidth, this.sourceHeight),
      id: createRedactionId(this.redactions),
    }
    this.redactions.push(redaction)
    this.selectedId = redaction.id
    this.createMode = false
    this.render({ focus: true })
    this.emitChange()
  }

  getRedactions(): Redaction[] {
    return cloneRedactions(this.redactions)
  }

  getSelectedId(): string | null {
    return this.selectedId
  }

  undo(): boolean {
    if (!this.redactions.length || this.destroyed) return false
    this.cancelInteraction(false)
    this.redactions.pop()
    this.selectedId = this.redactions.at(-1)?.id ?? null
    this.createMode = this.redactions.length === 0
    this.render({ focus: this.selectedId !== null })
    this.emitChange()
    return true
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    window.cancelAnimationFrame(this.resizeFrame)
    window.removeEventListener('resize', this.schedulePreview)
    this.resizeObserver?.disconnect()
    this.viewport.removeEventListener('pointerdown', this.onPointerDown)
    this.viewport.removeEventListener('pointermove', this.onPointerMove)
    this.viewport.removeEventListener('pointerup', this.onPointerUp)
    this.viewport.removeEventListener('pointercancel', this.onPointerCancel)
    this.viewport.removeEventListener('lostpointercapture', this.onLostPointerCapture)
    this.stage.removeEventListener('keydown', this.onKeyDown)
    this.newButton.removeEventListener('click', this.onNew)
    this.deselectButton.removeEventListener('click', this.onDeselect)
    this.deleteButton.removeEventListener('click', this.onDelete)
    this.clearButton.removeEventListener('click', this.onClear)
    releaseCanvas(this.canvas)
    this.redactions = []
    this.interaction = null
    this.root.remove()
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || (event.pointerType === 'mouse' && event.button !== 0) || event.isPrimary === false) return
    const rectangleElement = closestRectangle(event.target)
    const rectangleId = rectangleElement?.dataset.redactionId ?? null
    const validIndex = rectangleId === null ? null : this.redactions.findIndex((redaction) => redaction.id === rectangleId)
    const selectedIndex = this.selectedIndex()
    const client = { x: event.clientX, y: event.clientY }
    const handle = validIndex !== null && validIndex >= 0 && validIndex === selectedIndex
      ? redactionHandleAtPreviewPoint(client, this.redactions[validIndex], viewportBounds(this.viewport))
      : null
    const areaIndex = validIndex !== null && validIndex >= 0 ? validIndex : null
    const mode: Interaction['mode'] | null = this.createMode
      ? 'create'
      : handle && areaIndex !== null
        ? 'resize'
        : areaIndex !== null
          ? 'move'
          : null
    if (!mode) {
      this.selectedId = null
      this.render()
      return
    }
    event.preventDefault()
    const source = this.sourcePoint(client)
    const rollbackSelectedId = this.selectedId
    const rollbackCreateMode = this.createMode
    if (areaIndex !== null && mode !== 'create') {
      this.selectedId = this.redactions[areaIndex].id ?? null
      this.createMode = false
    }
    this.status.setAttribute('aria-live', 'off')
    try { this.viewport.setPointerCapture(event.pointerId) } catch {}
    this.interaction = {
      mode,
      pointerId: event.pointerId,
      startClient: client,
      startSource: source,
      startRect: areaIndex === null || mode === 'create' ? null : redactionSourceRect(this.redactions[areaIndex], this.sourceWidth, this.sourceHeight),
      rollback: cloneRedactions(this.redactions),
      rollbackSelectedId,
      rollbackCreateMode,
      handle,
      moved: false,
    }
    if (mode === 'create') this.selectedId = null
    this.render({ preserveInteraction: true })
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    const interaction = this.interaction
    if (!interaction || interaction.pointerId !== event.pointerId || event.isPrimary === false) return
    event.preventDefault()
    const client = { x: event.clientX, y: event.clientY }
    const distance = Math.hypot(client.x - interaction.startClient.x, client.y - interaction.startClient.y)
    interaction.moved ||= distance >= POINTER_DRAG_THRESHOLD
    if (!interaction.moved) return
    const point = this.sourcePoint(client)
    const bounds = this.sourceBounds()
    let rectangle: CropRect
    if (interaction.mode === 'create') {
      rectangle = cropRectFromDrag(interaction.startSource, point, bounds, this.constraint())
      const index = this.selectedIndex()
      if (index === null) {
        const redaction = {
          ...sourceRectRedaction(rectangle, this.sourceWidth, this.sourceHeight),
          id: createRedactionId(this.redactions),
        }
        this.redactions.push(redaction)
        this.selectedId = redaction.id
      } else this.redactions[index] = withPreservedId(this.redactions[index], sourceRectRedaction(rectangle, this.sourceWidth, this.sourceHeight))
    } else {
      const index = this.selectedIndex()
      if (index === null || !interaction.startRect) return
      rectangle = interaction.mode === 'move'
        ? moveCropRect(interaction.startRect, {
          x: point.x - interaction.startSource.x,
          y: point.y - interaction.startSource.y,
        }, bounds)
        : resizeCropRect(interaction.startRect, interaction.handle as CropHandle, point, bounds, this.constraint())
      this.redactions[index] = withPreservedId(this.redactions[index], sourceRectRedaction(rectangle, this.sourceWidth, this.sourceHeight))
    }
    this.render({ preserveInteraction: true })
    this.emitChange()
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const interaction = this.interaction
    if (!interaction || interaction.pointerId !== event.pointerId) return
    event.preventDefault()
    if (!interaction.moved) {
      this.redactions = interaction.rollback
      if (interaction.mode === 'create') {
        this.selectedId = interaction.rollbackSelectedId
        this.createMode = interaction.rollbackCreateMode
      } else this.createMode = false
    } else if (interaction.mode === 'create') this.createMode = false
    this.interaction = null
    this.status.setAttribute('aria-live', 'polite')
    this.render({ focus: interaction.moved && this.selectedId !== null })
    this.emitChange()
  }

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.interaction?.pointerId !== event.pointerId) return
    event.preventDefault()
    this.cancelInteraction(true)
  }

  private readonly onLostPointerCapture = (event: PointerEvent): void => {
    if (this.interaction?.pointerId === event.pointerId) this.cancelInteraction(true)
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const targetRectangle = closestRectangle(event.target)
    const targetId = targetRectangle?.dataset.redactionId ?? null
    if (targetRectangle === event.target && targetId && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      if (this.redactions.some((redaction) => redaction.id === targetId)) {
        this.selectedId = targetId
        this.createMode = false
        this.render({ focus: true })
      }
      return
    }
    if (targetRectangle === event.target && targetId && [
      'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Backspace',
    ].includes(event.key) && this.redactions.some((redaction) => redaction.id === targetId)) {
      this.selectedId = targetId
      this.createMode = false
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      if (this.interaction) this.cancelInteraction(true)
      else {
        this.selectedId = null
        this.createMode = false
        this.render({ focusStage: true })
      }
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && this.selectedId !== null) {
      event.preventDefault()
      this.deleteSelected()
      return
    }
    if (this.selectedId === null || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const index = this.selectedIndex()
    if (index === null) return
    const rectangle = redactionSourceRect(this.redactions[index], this.sourceWidth, this.sourceHeight)
    const step = event.shiftKey ? 10 : 1
    const delta = {
      x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
      y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
    }
    const handleElement = closestHandle(event.target)
    const handle = handleElement?.dataset.cropHandle as CropHandle | undefined
    const next = handle
      ? resizeCropRect(rectangle, handle, {
        x: handlePoint(rectangle, handle).x + delta.x,
        y: handlePoint(rectangle, handle).y + delta.y,
      }, this.sourceBounds(), this.constraint())
      : moveCropRect(rectangle, delta, this.sourceBounds())
    this.redactions[index] = withPreservedId(this.redactions[index], sourceRectRedaction(next, this.sourceWidth, this.sourceHeight))
    this.render({ focus: true, focusHandle: handle })
    this.emitChange()
  }

  private readonly onNew = (): void => {
    this.cancelInteraction(false)
    this.selectedId = null
    this.createMode = true
    this.render({ focusStage: true })
  }

  private readonly onDeselect = (): void => {
    this.cancelInteraction(false)
    this.selectedId = null
    this.createMode = false
    this.render({ focusStage: true })
  }

  private readonly onDelete = (): void => this.deleteSelected()

  private readonly onClear = (): void => {
    if (!this.redactions.length || this.destroyed) return
    this.cancelInteraction(false)
    this.redactions = []
    this.selectedId = null
    this.createMode = true
    this.render({ focusStage: true })
    this.emitChange()
  }

  private deleteSelected(): void {
    const selectedIndex = this.selectedIndex()
    if (selectedIndex === null || this.destroyed) return
    this.cancelInteraction(false)
    this.redactions.splice(selectedIndex, 1)
    this.selectedId = this.redactions[Math.min(selectedIndex, this.redactions.length - 1)]?.id ?? null
    this.createMode = this.redactions.length === 0
    this.render({ focus: this.selectedId !== null, focusStage: this.selectedId === null })
    this.emitChange()
  }

  private cancelInteraction(emit: boolean): void {
    if (!this.interaction) return
    this.redactions = this.interaction.rollback
    this.selectedId = this.interaction.rollbackSelectedId
    this.createMode = this.interaction.rollbackCreateMode
    this.interaction = null
    this.status.setAttribute('aria-live', 'polite')
    this.render()
    if (emit) this.emitChange()
  }

  private render(options: { focus?: boolean; focusHandle?: CropHandle; focusStage?: boolean; preserveInteraction?: boolean } = {}): void {
    if (options.preserveInteraction && this.interaction) {
      this.renderInteractionGeometry()
      return
    }
    this.overlay.replaceChildren()
    for (const [index, redaction] of this.redactions.entries()) {
      const rectangle = document.createElement('div')
      rectangle.className = 'redaction-crop-selection'
      const selected = redaction.id === this.selectedId
      rectangle.classList.toggle('is-selected', selected)
      rectangle.dataset.redactionId = redaction.id ?? ''
      rectangle.tabIndex = 0
      rectangle.setAttribute('role', 'group')
      rectangle.setAttribute('aria-label', this.copy.area(index + 1))
      setPercentRect(rectangle, redaction)
      if (selected) {
        for (const handle of CROP_HANDLES) {
          const button = document.createElement('button')
          button.className = `manual-crop-handle manual-crop-handle-${handle}`
          button.type = 'button'
          button.dataset.cropHandle = handle
          button.setAttribute('aria-label', this.copy.handles[handle])
          rectangle.append(button)
        }
      }
      this.overlay.append(rectangle)
    }
    this.stage.classList.toggle('is-creating', this.createMode)
    this.newButton.disabled = this.createMode
    this.deselectButton.disabled = this.selectedId === null && !this.createMode
    this.deleteButton.disabled = this.selectedId === null
    this.clearButton.disabled = this.redactions.length === 0
    const selectedIndex = this.selectedIndex()
    const selected = selectedIndex === null ? null : this.redactions[selectedIndex]
    if (selected && selectedIndex !== null) {
      const source = redactionSourceRect(selected, this.sourceWidth, this.sourceHeight)
      this.status.textContent = this.copy.selected(selectedIndex + 1, Math.max(1, Math.round(source.width)), Math.max(1, Math.round(source.height)))
    } else this.status.textContent = this.createMode ? this.copy.creating : this.copy.instruction
    if (options.focusHandle) this.overlay.querySelector<HTMLButtonElement>(`[data-crop-handle="${options.focusHandle}"]`)?.focus({ preventScroll: true })
    else if (options.focus) this.overlay.querySelector<HTMLElement>('.redaction-crop-selection.is-selected')?.focus({ preventScroll: true })
    else if (options.focusStage) this.stage.focus({ preventScroll: true })
  }

  private renderInteractionGeometry(): void {
    const selectedIndex = this.selectedIndex()
    const selected = selectedIndex === null ? null : this.redactions[selectedIndex]
    for (const rectangle of this.overlay.querySelectorAll<HTMLElement>('.redaction-crop-selection')) {
      rectangle.classList.toggle('is-selected', Boolean(selected?.id && rectangle.dataset.redactionId === selected.id))
    }
    const selectionElement = selected?.id
      ? [...this.overlay.querySelectorAll<HTMLElement>('.redaction-crop-selection')]
        .find((rectangle) => rectangle.dataset.redactionId === selected.id) ?? null
      : null
    if (selected && selectionElement) setPercentRect(selectionElement, selected)
    else if (selected) {
      const rectangle = document.createElement('div')
      rectangle.className = 'redaction-crop-selection is-selected'
      rectangle.dataset.redactionId = selected.id ?? ''
      rectangle.tabIndex = 0
      rectangle.setAttribute('role', 'group')
      rectangle.setAttribute('aria-label', this.copy.area(selectedIndex as number + 1))
      setPercentRect(rectangle, selected)
      this.overlay.append(rectangle)
    }
    this.clearButton.disabled = this.redactions.length === 0
  }

  private readonly schedulePreview = (): void => {
    if (this.destroyed) return
    window.cancelAnimationFrame(this.resizeFrame)
    this.resizeFrame = window.requestAnimationFrame(() => {
      if (this.destroyed || this.stage.clientWidth <= 0 || this.stage.clientHeight <= 0) return
      const availableWidth = Math.max(1, this.stage.clientWidth - PREVIEW_HANDLE_INSET * 2)
      const availableHeight = Math.max(1, this.stage.clientHeight - PREVIEW_HANDLE_INSET * 2)
      const scale = Math.min(availableWidth / this.sourceWidth, availableHeight / this.sourceHeight)
      const width = Math.max(1, this.sourceWidth * scale)
      const height = Math.max(1, this.sourceHeight * scale)
      this.viewport.style.setProperty('--redaction-viewport-left', `${(this.stage.clientWidth - width) / 2}px`)
      this.viewport.style.setProperty('--redaction-viewport-top', `${(this.stage.clientHeight - height) / 2}px`)
      this.viewport.style.setProperty('--redaction-viewport-width', `${width}px`)
      this.viewport.style.setProperty('--redaction-viewport-height', `${height}px`)
    })
  }

  private sourcePoint(client: CropPoint): CropPoint {
    return previewPointToSource(client, viewportBounds(this.viewport), this.sourceBounds())
  }

  private sourceBounds(): CropBounds {
    return { x: 0, y: 0, width: this.sourceWidth, height: this.sourceHeight }
  }

  private constraint(): { minWidth: number; minHeight: number } {
    return { minWidth: 1, minHeight: 1 }
  }

  private emitChange(): void {
    this.onChange?.(this.getRedactions())
  }

  private selectedIndex(): number | null {
    if (this.selectedId === null) return null
    const index = this.redactions.findIndex((redaction) => redaction.id === this.selectedId)
    return index >= 0 ? index : null
  }
}

function editorCopy(locale: Locale): EditorCopy {
  if (locale === 'en') return {
    editor: 'Redaction areas on the visible document page',
    preview: 'Visible document page with editable black redaction areas',
    instruction: 'Choose New area, then drag it directly over a private detail.',
    creating: 'Draw a new area on the visible page.',
    selected: (index, width, height) => `Area ${index} selected: ${width} × ${height} px. Drag to move; use the eight handles to resize.`,
    area: (index) => `Black area ${index}. Drag to move or use the eight resize handles.`,
    newArea: 'New area',
    deselect: 'Finish editing',
    deleteSelected: 'Delete selected',
    clearAll: 'Clear page',
    handles: {
      n: 'Resize selected area from the top',
      ne: 'Resize selected area from the top right',
      e: 'Resize selected area from the right',
      se: 'Resize selected area from the bottom right',
      s: 'Resize selected area from the bottom',
      sw: 'Resize selected area from the bottom left',
      w: 'Resize selected area from the left',
      nw: 'Resize selected area from the top left',
    },
  }
  return {
    editor: 'Schwärzungsflächen auf der sichtbaren Dokumentseite',
    preview: 'Sichtbare Dokumentseite mit bearbeitbaren schwarzen Schwärzungsflächen',
    instruction: '„Neue Fläche“ wählen und direkt über einer vertraulichen Stelle aufziehen.',
    creating: 'Neue Fläche auf der sichtbaren Seite aufziehen.',
    selected: (index, width, height) => `Fläche ${index} gewählt: ${width} × ${height} px. Zum Verschieben ziehen; mit acht Griffen anpassen.`,
    area: (index) => `Schwarze Fläche ${index}. Zum Verschieben ziehen oder mit acht Griffen anpassen.`,
    newArea: 'Neue Fläche',
    deselect: 'Bearbeitung beenden',
    deleteSelected: 'Gewählte löschen',
    clearAll: 'Seite leeren',
    handles: {
      n: 'Gewählte Fläche oben anpassen',
      ne: 'Gewählte Fläche oben rechts anpassen',
      e: 'Gewählte Fläche rechts anpassen',
      se: 'Gewählte Fläche unten rechts anpassen',
      s: 'Gewählte Fläche unten anpassen',
      sw: 'Gewählte Fläche unten links anpassen',
      w: 'Gewählte Fläche links anpassen',
      nw: 'Gewählte Fläche oben links anpassen',
    },
  }
}

function setPercentRect(element: HTMLElement, redaction: Redaction): void {
  element.style.setProperty('--redaction-left', `${redaction.x * 100}%`)
  element.style.setProperty('--redaction-top', `${redaction.y * 100}%`)
  element.style.setProperty('--redaction-width', `${redaction.width * 100}%`)
  element.style.setProperty('--redaction-height', `${redaction.height * 100}%`)
}

function viewportBounds(viewport: HTMLElement): CropBounds {
  const rectangle = viewport.getBoundingClientRect()
  return { x: rectangle.left, y: rectangle.top, width: rectangle.width, height: rectangle.height }
}

function closestHandle(target: EventTarget | null): HTMLButtonElement | null {
  return target instanceof Element ? target.closest<HTMLButtonElement>('[data-crop-handle]') : null
}

function closestRectangle(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>('[data-redaction-id]') : null
}

function handlePoint(rectangle: CropRect, handle: CropHandle): CropPoint {
  const x = handle.includes('w') ? rectangle.x : handle.includes('e') ? rectangle.x + rectangle.width : rectangle.x + rectangle.width / 2
  const y = handle.includes('n') ? rectangle.y : handle.includes('s') ? rectangle.y + rectangle.height : rectangle.y + rectangle.height / 2
  return { x, y }
}

function cloneRedactions(redactions: Redaction[]): Redaction[] {
  return redactions.map((redaction) => ({ ...redaction }))
}

export function normaliseRedactionIdentities(redactions: readonly Redaction[]): Redaction[] {
  const used = new Set<string>()
  const reserved = new Set<string>()
  for (const redaction of redactions) {
    const number = redactionIdNumber(redaction.id)
    if (number === null) continue
    reserved.add(redaction.id as string)
    nextRedactionId = Math.max(nextRedactionId, number)
  }
  return redactions.map((redaction) => {
    const retained = redactionIdNumber(redaction.id)
    let id: string
    if (retained !== null && !used.has(redaction.id as string)) {
      id = redaction.id as string
    } else id = nextAvailableRedactionId(new Set([...reserved, ...used]))
    used.add(id)
    return { ...redaction, id }
  })
}

export function createRedactionId(existing: readonly Redaction[] = []): string {
  const reserved = new Set<string>()
  for (const redaction of existing) {
    if (!redaction.id) continue
    reserved.add(redaction.id)
    const number = redactionIdNumber(redaction.id)
    if (number !== null) nextRedactionId = Math.max(nextRedactionId, number)
  }
  return nextAvailableRedactionId(reserved)
}

function nextAvailableRedactionId(reserved: ReadonlySet<string>): string {
  do {
    nextRedactionId = nextRedactionId >= Number.MAX_SAFE_INTEGER ? 1 : nextRedactionId + 1
  } while (reserved.has(`redaction-${nextRedactionId}`))
  return `redaction-${nextRedactionId}`
}

function redactionIdNumber(value: string | undefined): number | null {
  if (typeof value !== 'string' || !/^redaction-[1-9][0-9]*$/.test(value)) return null
  const number = Number(value.slice('redaction-'.length))
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

function withPreservedId(previous: Redaction, rectangle: Redaction): Redaction {
  return { ...rectangle, id: previous.id ?? createRedactionId() }
}

export function redactionHandleAtPreviewPoint(client: CropPoint, redaction: Redaction, bounds: CropBounds): CropHandle | null {
  if (bounds.width <= 0 || bounds.height <= 0) return null
  const rectangle: CropRect = {
    x: bounds.x + redaction.x * bounds.width,
    y: bounds.y + redaction.y * bounds.height,
    width: redaction.width * bounds.width,
    height: redaction.height * bounds.height,
  }
  const moveCoreHalfWidth = Math.min(10, rectangle.width * .22)
  const moveCoreHalfHeight = Math.min(10, rectangle.height * .22)
  const centre = { x: rectangle.x + rectangle.width / 2, y: rectangle.y + rectangle.height / 2 }
  if (Math.abs(client.x - centre.x) <= moveCoreHalfWidth && Math.abs(client.y - centre.y) <= moveCoreHalfHeight) return null
  let nearest: { handle: CropHandle; distance: number } | null = null
  for (const handle of CROP_HANDLES) {
    const point = handlePoint(rectangle, handle)
    const deltaX = Math.abs(client.x - point.x)
    const deltaY = Math.abs(client.y - point.y)
    if (deltaX > 22 || deltaY > 22) continue
    const distance = deltaX * deltaX + deltaY * deltaY
    if (!nearest || distance < nearest.distance) nearest = { handle, distance }
  }
  return nearest?.handle ?? null
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

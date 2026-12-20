import { setTrustedMarkup } from './dom'
import type { Locale } from '../types'
import {
  clampDocumentPoint,
  cloneDocumentQuad,
  quadPoints,
  type DocumentPoint,
  type DocumentQuad,
} from './document-corners'
import { releaseCanvas } from './image'

type CornerKey = keyof DocumentQuad

interface DocumentCornerEditorOptions {
  locale: Locale
  onChange?: (quad: DocumentQuad) => void
}

interface ActivePointer {
  id: number
  key: CornerKey
}

const CORNER_KEYS: readonly CornerKey[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft']

export class DocumentCornerEditor {
  private readonly root: HTMLElement
  private readonly stage: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly polygon: SVGPolygonElement
  private readonly handles: Record<CornerKey, HTMLButtonElement>
  private readonly status: HTMLElement
  private readonly labels: Record<CornerKey, string>
  private readonly onChange?: (quad: DocumentQuad) => void
  private source: HTMLCanvasElement | null = null
  private quad: DocumentQuad | null = null
  private active: ActivePointer | null = null
  private destroyed = false

  constructor(host: HTMLElement, options: DocumentCornerEditorOptions) {
    const english = options.locale === 'en'
    this.labels = english ? {
      topLeft: 'Top-left corner',
      topRight: 'Top-right corner',
      bottomRight: 'Bottom-right corner',
      bottomLeft: 'Bottom-left corner',
    } : {
      topLeft: 'Ecke oben links',
      topRight: 'Ecke oben rechts',
      bottomRight: 'Ecke unten rechts',
      bottomLeft: 'Ecke unten links',
    }
    this.onChange = options.onChange
    setTrustedMarkup(host, `
      <div class="document-corner-editor">
        <div class="document-corner-stage" role="group" aria-label="${english ? 'Adjust the four document corners' : 'Vier Dokumentecken anpassen'}">
          <canvas class="document-corner-canvas" role="img" aria-label="${english ? 'Photo with document outline' : 'Foto mit Dokumentumriss'}"></canvas>
          <svg class="document-corner-overlay" aria-hidden="true"><polygon></polygon></svg>
          ${CORNER_KEYS.map((key) => `<button class="document-corner-handle" type="button" data-corner="${key}" aria-label="${this.labels[key]}"></button>`).join('')}
        </div>
        <p class="document-corner-status" aria-live="polite"></p>
      </div>
    `)
    this.root = requiredElement(host, '.document-corner-editor')
    this.stage = requiredElement(this.root, '.document-corner-stage')
    this.canvas = requiredElement(this.root, '.document-corner-canvas')
    this.polygon = requiredElement(this.root, '.document-corner-overlay polygon')
    this.status = requiredElement(this.root, '.document-corner-status')
    this.handles = Object.fromEntries(CORNER_KEYS.map((key) => [
      key,
      requiredElement<HTMLButtonElement>(this.root, `[data-corner="${key}"]`),
    ])) as Record<CornerKey, HTMLButtonElement>

    this.stage.addEventListener('pointerdown', this.onPointerDown)
    this.stage.addEventListener('pointermove', this.onPointerMove)
    this.stage.addEventListener('pointerup', this.onPointerUp)
    this.stage.addEventListener('pointercancel', this.onPointerCancel)
    this.stage.addEventListener('lostpointercapture', this.onLostPointerCapture)
    this.stage.addEventListener('keydown', this.onKeyDown)
    this.stage.hidden = true
  }

  setSource(source: HTMLCanvasElement | null, quad: DocumentQuad | null): void {
    if (this.destroyed) return
    this.active = null
    this.source = source
    this.quad = source && quad ? cloneDocumentQuad(quad) : null
    this.stage.hidden = !source || !this.quad
    if (!source || !this.quad) {
      releaseCanvas(this.canvas)
      this.status.textContent = ''
      return
    }
    this.canvas.width = source.width
    this.canvas.height = source.height
    const context = this.canvas.getContext('2d')
    if (!context) throw new Error('Dokumentvorschau konnte nicht angelegt werden.')
    context.drawImage(source, 0, 0)
    this.render()
  }

  setCorners(quad: DocumentQuad): void {
    if (!this.source || this.destroyed) return
    this.quad = cloneDocumentQuad(quad)
    this.render()
    this.emitChange()
  }

  getCorners(): DocumentQuad | null {
    return this.quad ? cloneDocumentQuad(this.quad) : null
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.stage.removeEventListener('pointerdown', this.onPointerDown)
    this.stage.removeEventListener('pointermove', this.onPointerMove)
    this.stage.removeEventListener('pointerup', this.onPointerUp)
    this.stage.removeEventListener('pointercancel', this.onPointerCancel)
    this.stage.removeEventListener('lostpointercapture', this.onLostPointerCapture)
    this.stage.removeEventListener('keydown', this.onKeyDown)
    this.source = null
    this.quad = null
    this.active = null
    releaseCanvas(this.canvas)
    this.root.remove()
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || !this.source || !this.quad || (event.pointerType === 'mouse' && event.button !== 0)) return
    const handle = closestHandle(event.target)
    const key = handle?.dataset.corner as CornerKey | undefined
    if (!key || !CORNER_KEYS.includes(key)) return
    event.preventDefault()
    this.active = { id: event.pointerId, key }
    try {
      this.stage.setPointerCapture(event.pointerId)
    } catch {}
    this.moveCorner(key, this.eventPoint(event), false)
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.active || this.active.id !== event.pointerId) return
    event.preventDefault()
    this.moveCorner(this.active.key, this.eventPoint(event), true)
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.active || this.active.id !== event.pointerId) return
    event.preventDefault()
    this.moveCorner(this.active.key, this.eventPoint(event), true)
    this.active = null
  }

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.active?.id === event.pointerId) this.active = null
  }

  private readonly onLostPointerCapture = (event: PointerEvent): void => {
    if (this.active?.id === event.pointerId) this.active = null
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.source || !this.quad || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    const handle = closestHandle(event.target)
    const key = handle?.dataset.corner as CornerKey | undefined
    if (!key || !CORNER_KEYS.includes(key)) return
    event.preventDefault()
    const step = event.shiftKey ? 10 : 1
    const current = this.quad[key]
    this.moveCorner(key, {
      x: current.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
      y: current.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0),
    }, true)
  }

  private eventPoint(event: PointerEvent): DocumentPoint {
    if (!this.source) return { x: 0, y: 0 }
    const bounds = this.canvas.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return { x: 0, y: 0 }
    return {
      x: (event.clientX - bounds.left) / bounds.width * this.source.width,
      y: (event.clientY - bounds.top) / bounds.height * this.source.height,
    }
  }

  private moveCorner(key: CornerKey, point: DocumentPoint, announce: boolean): void {
    if (!this.source || !this.quad) return
    this.quad[key] = clampDocumentPoint(point, { width: this.source.width, height: this.source.height })
    this.render()
    if (announce) {
      const current = this.quad[key]
      this.status.textContent = `${this.labels[key]} · ${Math.round(current.x)} × ${Math.round(current.y)} px`
    }
    this.emitChange()
  }

  private render(): void {
    if (!this.source || !this.quad) return
    const points = quadPoints(this.quad)
    this.polygon.setAttribute('points', points.map(({ x, y }) => `${x},${y}`).join(' '))
    const overlay = this.polygon.ownerSVGElement
    overlay?.setAttribute('viewBox', `0 0 ${this.source.width} ${this.source.height}`)
    CORNER_KEYS.forEach((key) => {
      const point = this.quad?.[key]
      if (!point) return
      const handle = this.handles[key]
      handle.style.setProperty('--document-corner-left', `${point.x / this.source!.width * 100}%`)
      handle.style.setProperty('--document-corner-top', `${point.y / this.source!.height * 100}%`)
    })
  }

  private emitChange(): void {
    if (this.quad) this.onChange?.(cloneDocumentQuad(this.quad))
  }
}

function closestHandle(target: EventTarget | null): HTMLButtonElement | null {
  return target instanceof Element ? target.closest<HTMLButtonElement>('[data-corner]') : null
}

function requiredElement<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error(`Missing document-corner element: ${selector}`)
  return element
}

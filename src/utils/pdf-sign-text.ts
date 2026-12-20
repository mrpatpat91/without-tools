import {
  normalizePdfRotation,
  previewRectToPdfImagePlacement,
} from './signature-placement'
import fontkit from '@pdf-lib/fontkit'
import robotoRegularDataUrl from '../vendor/pdf-sign/Roboto-Regular.ttf?inline'
import type {
  NormalizedSignatureRect,
  PdfCropBox,
  PdfRotation,
} from './signature-placement'

export const MAX_PDF_SIGN_TEXT_SCALARS = 120
export const MAX_PDF_SIGN_TEXT_BYTES = 480
export const MAX_PDF_SIGN_TEXT_OVERLAYS = 2
export const MIN_PDF_SIGN_FONT_SIZE_NORM = .005
export const MAX_PDF_SIGN_FONT_SIZE_NORM = .2
export const PDF_SIGN_PREVIEW_FONT_FAMILY = 'WITHOUT PDF Sign Roboto'

const MIN_RENDERED_FONT_SIZE = 4
const MAX_RENDERED_FONT_SIZE = 144
const PDF_SIGN_FONT_BYTES = decodeFontDataUrl(robotoRegularDataUrl)
const PDF_SIGN_FONT = fontkit.create(PDF_SIGN_FONT_BYTES)

export type PdfSignTextKind = 'date' | 'location'

export interface PdfSignTextOverlay {
  kind: PdfSignTextKind
  text: string
  /** Top-left of the exact bundled-font metric box in the upright preview. */
  position: { x: number; y: number }
  /** The sole scale source, as a fraction of the upright visible page height. */
  fontSizeNorm: number
}

export interface PdfSignTextMetrics {
  /** Sum of the CID advances pdf-lib writes; deliberately excludes kerning. */
  advanceWidthAtSizeOne: number
  /** Exact union of glyph path bounds under those unkerned advances. */
  inkMinXAtSizeOne: number
  inkMinYAtSizeOne: number
  inkMaxXAtSizeOne: number
  inkMaxYAtSizeOne: number
  widthAtSizeOne: number
  heightAtSizeOne: number
}

export interface PdfSignVisiblePageSize {
  /** Upright CropBox width in PDF points. */
  width: number
  /** Upright CropBox height in PDF points. */
  height: number
}

export class PdfSignTextFitError extends RangeError {
  constructor() {
    super('PDF text cannot fit the visible crop box at the minimum readable size.')
    this.name = 'PdfSignTextFitError'
  }
}

export interface PdfSignTextDrawPlacement {
  x: number
  y: number
  size: number
  rotate: PdfRotation
  /** Exact upright metric box occupied by the exported text. */
  visibleRect: NormalizedSignatureRect
}

export interface PdfSignVisibleTextRect extends NormalizedSignatureRect {
  size: number
}

/**
 * Produces the canonical single-line value sent to the worker. Blank values are
 * intentionally omitted; malformed values return null and must be rejected by
 * the caller when the original value was not blank.
 */
export function normalizePdfSignText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().normalize('NFC')
  if (!text) return null
  return isSafePdfSignText(text) ? text : null
}

/** A worker-side exact validator. It never silently trims or normalizes input. */
export function isCanonicalPdfSignText(value: unknown): value is string {
  if (typeof value !== 'string') return false
  return normalizePdfSignText(value) === value
}

export function isPdfSignTextKind(value: unknown): value is PdfSignTextKind {
  return value === 'date' || value === 'location'
}

export function isValidPdfSignTextOverlays(value: unknown): value is PdfSignTextOverlay[] {
  if (value === undefined) return true
  if (!Array.isArray(value) || value.length > MAX_PDF_SIGN_TEXT_OVERLAYS) return false
  const kinds = new Set<PdfSignTextKind>()
  let scalars = 0
  let bytes = 0
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return false
    const overlay = entry as Record<string, unknown>
    if (!isPdfSignTextKind(overlay.kind) || kinds.has(overlay.kind)) return false
    if (!isCanonicalPdfSignText(overlay.text) || !pdfSignFontMetrics(overlay.text) || !isNormalizedPosition(overlay.position)) return false
    if (typeof overlay.fontSizeNorm !== 'number'
      || !Number.isFinite(overlay.fontSizeNorm)
      || overlay.fontSizeNorm < MIN_PDF_SIGN_FONT_SIZE_NORM
      || overlay.fontSizeNorm > MAX_PDF_SIGN_FONT_SIZE_NORM) return false
    kinds.add(overlay.kind)
    scalars += [...overlay.text].length
    bytes += new TextEncoder().encode(overlay.text).byteLength
  }
  return scalars <= MAX_PDF_SIGN_TEXT_SCALARS * MAX_PDF_SIGN_TEXT_OVERLAYS
    && bytes <= MAX_PDF_SIGN_TEXT_BYTES * MAX_PDF_SIGN_TEXT_OVERLAYS
}

/**
 * Maps the exact one-line glyph-path box from the upright PDF.js preview into
 * unrotated PDF user space, including negative bearings and baseline offsets.
 */
export function previewTextToPdfPlacement(
  overlay: PdfSignTextOverlay,
  crop: PdfCropBox,
  rotation: number,
  metrics: PdfSignTextMetrics,
): PdfSignTextDrawPlacement {
  if (!isValidPdfSignTextOverlays([overlay])) throw new RangeError('PDF text overlay is invalid.')
  if (![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) || crop.width <= 0 || crop.height <= 0) {
    throw new RangeError('PDF crop box is invalid.')
  }
  if (![metrics.advanceWidthAtSizeOne, metrics.widthAtSizeOne, metrics.heightAtSizeOne].every(isPositiveFinite)
    || ![metrics.inkMinXAtSizeOne, metrics.inkMinYAtSizeOne, metrics.inkMaxXAtSizeOne, metrics.inkMaxYAtSizeOne].every(Number.isFinite)
    || Math.abs(metrics.inkMaxXAtSizeOne - metrics.inkMinXAtSizeOne - metrics.widthAtSizeOne) > 1e-7
    || Math.abs(metrics.inkMaxYAtSizeOne - metrics.inkMinYAtSizeOne - metrics.heightAtSizeOne) > 1e-7) {
    throw new RangeError('PDF text metrics are invalid.')
  }

  const rotate = normalizePdfRotation(rotation)
  const visibleRect = visiblePdfSignTextRect(overlay, crop, rotate, metrics)
  const size = visibleRect.size

  const box = previewRectToPdfImagePlacement(visibleRect, crop, rotate)
  const minX = metrics.inkMinXAtSizeOne * size
  const minY = metrics.inkMinYAtSizeOne * size
  if (rotate === 0) return { x: box.x - minX, y: box.y - minY, size, rotate, visibleRect }
  if (rotate === 90) return { x: box.x + minY, y: box.y - minX, size, rotate, visibleRect }
  if (rotate === 180) return { x: box.x + minX, y: box.y + minY, size, rotate, visibleRect }
  return { x: box.x - minY, y: box.y + minX, size, rotate, visibleRect }
}

export function visiblePdfSignTextRect(
  overlay: PdfSignTextOverlay,
  crop: PdfCropBox,
  rotation: number,
  metrics: PdfSignTextMetrics,
): PdfSignVisibleTextRect {
  const rotate = normalizePdfRotation(rotation)
  const visibleWidth = rotate === 90 || rotate === 270 ? crop.height : crop.width
  const visibleHeight = rotate === 90 || rotate === 270 ? crop.width : crop.height
  const size = overlay.fontSizeNorm * visibleHeight
  if (!Number.isFinite(size) || size < MIN_RENDERED_FONT_SIZE) throw new RangeError('PDF text would be unreadably small.')
  if (size > MAX_RENDERED_FONT_SIZE) throw new RangeError('PDF text is too large.')
  const rect: PdfSignVisibleTextRect = {
    x: overlay.position.x,
    y: overlay.position.y,
    width: metrics.widthAtSizeOne * size / visibleWidth,
    height: metrics.heightAtSizeOne * size / visibleHeight,
    size,
  }
  if (!isNormalizedRect(rect)) throw new RangeError('PDF text does not fit the visible crop box.')
  return rect
}

export function fitPdfSignTextOverlay(
  overlay: PdfSignTextOverlay,
  visiblePage: PdfSignVisiblePageSize,
  metrics: PdfSignTextMetrics,
): PdfSignTextOverlay {
  if (!isPositiveFinite(visiblePage.width) || !isPositiveFinite(visiblePage.height)) {
    throw new RangeError('Visible PDF page size is invalid.')
  }
  const visiblePageAspect = visiblePage.width / visiblePage.height
  const minimumFontSizeNorm = Math.max(MIN_PDF_SIGN_FONT_SIZE_NORM, MIN_RENDERED_FONT_SIZE / visiblePage.height)
  const maxSizeNorm = Math.min(
    MAX_PDF_SIGN_FONT_SIZE_NORM,
    MAX_RENDERED_FONT_SIZE / visiblePage.height,
    visiblePageAspect / metrics.widthAtSizeOne,
    1 / metrics.heightAtSizeOne,
  )
  if (!Number.isFinite(maxSizeNorm) || maxSizeNorm + Number.EPSILON < minimumFontSizeNorm) {
    throw new PdfSignTextFitError()
  }
  const fontSizeNorm = clamp(overlay.fontSizeNorm, minimumFontSizeNorm, maxSizeNorm)
  const width = metrics.widthAtSizeOne * fontSizeNorm / visiblePageAspect
  const height = metrics.heightAtSizeOne * fontSizeNorm
  return {
    ...overlay,
    position: {
      x: clamp(overlay.position.x, 0, Math.max(0, 1 - width)),
      y: clamp(overlay.position.y, 0, Math.max(0, 1 - height)),
    },
    fontSizeNorm,
  }
}

/** Exact metrics used by pdf-lib's subset-embedded, pinned local Roboto. */
export function pdfSignFontMetrics(text: string): PdfSignTextMetrics | null {
  if (!isCanonicalPdfSignText(text)) return null
  if ([...text].some((character) => !PDF_SIGN_FONT.hasGlyphForCodePoint(character.codePointAt(0)!))) return null
  const glyphs = PDF_SIGN_FONT.layout(text).glyphs
  let advanceWidth = 0
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const glyph of glyphs) {
    const bounds = glyph.path.bbox
    if ([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite)) {
      minX = Math.min(minX, advanceWidth + bounds.minX)
      minY = Math.min(minY, bounds.minY)
      maxX = Math.max(maxX, advanceWidth + bounds.maxX)
      maxY = Math.max(maxY, bounds.maxY)
    }
    advanceWidth += glyph.advanceWidth
  }
  if (![advanceWidth, minX, minY, maxX, maxY].every(Number.isFinite) || advanceWidth <= 0 || maxX <= minX || maxY <= minY) return null
  const scale = 1 / PDF_SIGN_FONT.unitsPerEm
  return {
    advanceWidthAtSizeOne: advanceWidth * scale,
    inkMinXAtSizeOne: minX * scale,
    inkMinYAtSizeOne: minY * scale,
    inkMaxXAtSizeOne: maxX * scale,
    inkMaxYAtSizeOne: maxY * scale,
    widthAtSizeOne: (maxX - minX) * scale,
    heightAtSizeOne: (maxY - minY) * scale,
  }
}

/** Paints the same shaped glyph IDs and unkerned CID advances used by pdf-lib. */
export function drawPdfSignTextGlyphPaths(
  context: CanvasRenderingContext2D,
  text: string,
  size: number,
  originX: number,
  baseline: number,
): void {
  if (!pdfSignFontMetrics(text) || !isPositiveFinite(size) || ![originX, baseline].every(Number.isFinite)) {
    throw new RangeError('PDF text preview glyph geometry is invalid.')
  }
  context.save()
  context.translate(originX, baseline)
  context.scale(size / PDF_SIGN_FONT.unitsPerEm, -size / PDF_SIGN_FONT.unitsPerEm)
  let advanceWidth = 0
  for (const glyph of PDF_SIGN_FONT.layout(text).glyphs) {
    context.save()
    context.translate(advanceWidth, 0)
    context.beginPath()
    const drawPath = glyph.path.toFunction() as (target: CanvasRenderingContext2D) => void
    drawPath(context)
    context.fill()
    context.restore()
    advanceWidth += glyph.advanceWidth
  }
  context.restore()
}

export function pdfSignFontBytes(): Uint8Array {
  return PDF_SIGN_FONT_BYTES.slice()
}

export function pdfSignFontArrayBuffer(): ArrayBuffer {
  const bytes = PDF_SIGN_FONT_BYTES.slice()
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/**
 * Prefills the editable date once from the device's local calendar. Locales
 * whose formatted output is not representable by the pinned PDF font receive
 * a deterministic ASCII local-calendar date instead of broken glyphs.
 */
export function formatPdfSignLocalDate(date: Date, locale: string): string {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new RangeError('PDF signing date is invalid.')
  // These marks are added by some Intl implementations around date fields;
  // stripping them is confined to this generated default, never user text.
  const localized = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date)
    .replace(/[\u061C\u200E\u200F]/gu, '')
  const normalized = normalizePdfSignText(localized)
  if (normalized && pdfSignFontMetrics(normalized)) return normalized
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function isSafePdfSignText(text: string): boolean {
  if ([...text].length > MAX_PDF_SIGN_TEXT_SCALARS) return false
  if (new TextEncoder().encode(text).byteLength > MAX_PDF_SIGN_TEXT_BYTES) return false
  if (/\p{C}|[\r\n\u2028\u2029]/u.test(text)) return false
  if (!/[\p{L}\p{N}\p{P}]/u.test(text)) return false
  return !hasLoneSurrogate(text)
}

function decodeFontDataUrl(value: string): Uint8Array {
  const match = /^data:[^,]*;base64,([A-Za-z0-9+/=]+)$/u.exec(value)
  if (!match) throw new Error('The local PDF signing font is not embedded.')
  const binary = atob(match[1])
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index)
    if (unit >= 0xD800 && unit <= 0xDBFF) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true
      index += 1
    } else if (unit >= 0xDC00 && unit <= 0xDFFF) return true
  }
  return false
}

function isNormalizedPosition(value: unknown): value is { x: number; y: number } {
  if (!value || typeof value !== 'object') return false
  const position = value as Record<string, unknown>
  return typeof position.x === 'number' && Number.isFinite(position.x) && position.x >= 0 && position.x <= 1
    && typeof position.y === 'number' && Number.isFinite(position.y) && position.y >= 0 && position.y <= 1
}

function isNormalizedRect(rect: NormalizedSignatureRect): boolean {
  return rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0
    && rect.x + rect.width <= 1 && rect.y + rect.height <= 1
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

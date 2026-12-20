const SIGNATURE_PDF_MARGIN = 40
const DEFAULT_SIGNATURE_PAGE_WIDTH_PERCENT = 25
// Matches the existing public size_percent contract: 0.1% of the visible page.
const MIN_SIGNATURE_WIDTH = .001

export type SignaturePosition = 'bl' | 'bc' | 'br'
export type PdfRotation = 0 | 90 | 180 | 270

export interface SignaturePlacement {
  x: number
  y: number
  width: number
  height: number
}

/** A rectangle in the visible (top-left-origin) PDF crop box. */
export interface NormalizedSignatureRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PdfCropBox {
  x: number
  y: number
  width: number
  height: number
}

export interface PdfImageDrawPlacement extends SignaturePlacement {
  /** Counter-rotation in PDF user space, so the mark remains upright in the rotated PDF.js preview. */
  rotate: PdfRotation
}

/**
 * Keeps the full, aspect-ratio-locked signature in the visible crop box. It
 * deliberately works in fractions so a preview of any resolution exports the
 * exact same placement.
 */
export function clampSignatureRect(
  rect: NormalizedSignatureRect,
  aspectRatio: number,
): NormalizedSignatureRect {
  if (!isPositiveFinite(aspectRatio)) throw new RangeError('Signature aspect ratio must be positive.')
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) throw new RangeError('Signature rectangle must be finite.')

  const requestedWidth = Math.max(MIN_SIGNATURE_WIDTH, rect.width)
  const requestedHeight = requestedWidth / aspectRatio
  const scale = Math.min(1 / requestedWidth, 1 / requestedHeight, 1)
  const width = requestedWidth * scale
  const height = requestedHeight * scale
  return {
    x: clamp(rect.x, 0, 1 - width),
    y: clamp(rect.y, 0, 1 - height),
    width,
    height,
  }
}

export function moveSignatureRect(
  rect: NormalizedSignatureRect,
  deltaX: number,
  deltaY: number,
  aspectRatio: number,
): NormalizedSignatureRect {
  return clampSignatureRect({ ...rect, x: rect.x + deltaX, y: rect.y + deltaY }, aspectRatio)
}

export function resizeSignatureRect(
  rect: NormalizedSignatureRect,
  requestedWidth: number,
  aspectRatio: number,
): NormalizedSignatureRect {
  return clampSignatureRect({ ...rect, width: requestedWidth }, aspectRatio)
}

export function signatureRectFromLegacy(
  position: SignaturePosition,
  pageWidthPercent: number,
  aspectRatio: number,
): NormalizedSignatureRect {
  if (!isPosition(position) || !isPositiveFinite(pageWidthPercent)) throw new RangeError('Legacy signature placement is invalid.')
  const rect = clampSignatureRect({ x: 0, y: 0, width: pageWidthPercent / 100, height: 0 }, aspectRatio)
  const margin = Math.min(.067, (1 - rect.width) / 2, (1 - rect.height) / 2)
  return clampSignatureRect({
    ...rect,
    x: position === 'bl' ? margin : position === 'bc' ? (1 - rect.width) / 2 : 1 - rect.width - margin,
    y: 1 - rect.height - margin,
  }, aspectRatio)
}

/** Rejects values received by the worker; no clamping turns malicious input into a placement. */
export function isNormalizedSignatureRect(value: unknown): value is NormalizedSignatureRect {
  if (!value || typeof value !== 'object') return false
  const rect = value as Record<string, unknown>
  const values = [rect.x, rect.y, rect.width, rect.height]
  if (!values.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) return false
  const { x, y, width, height } = rect as unknown as NormalizedSignatureRect
  return width > 0 && height > 0 && width <= 1 && height <= 1
    && x >= 0 && y >= 0 && x + width <= 1 && y + height <= 1
}

/** Validates that a worker request cannot stretch the embedded signature. */
export function hasProportionalSignatureAspect(
  rect: NormalizedSignatureRect,
  imageAspect: number,
  crop: PdfCropBox,
  rotation: number,
): boolean {
  if (!isNormalizedSignatureRect(rect) || !isPositiveFinite(imageAspect) || !isPositiveFinite(crop.width) || !isPositiveFinite(crop.height)) return false
  const normalizedRotation = normalizePdfRotation(rotation)
  const visibleCropAspect = normalizedRotation === 90 || normalizedRotation === 270
    ? crop.height / crop.width
    : crop.width / crop.height
  const requestedAspect = rect.width / rect.height
  const expectedAspect = imageAspect / visibleCropAspect
  return Math.abs(requestedAspect - expectedAspect) <= Math.max(1e-7, expectedAspect * 1e-6)
}

/**
 * Converts the top-left preview rectangle into PDF user-space coordinates.
 * PDF.js previews the crop box after /Rotate; pdf-lib draws in the unrotated
 * crop box. The returned dimensions are therefore swapped for 90° pages.
 */
export function previewRectToPdfPlacement(
  rect: NormalizedSignatureRect,
  crop: PdfCropBox,
  rotation: number,
): SignaturePlacement {
  if (!isNormalizedSignatureRect(rect) || ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) || crop.width <= 0 || crop.height <= 0) {
    throw new RangeError('PDF signature placement is invalid.')
  }
  const normalizedRotation = normalizePdfRotation(rotation)
  const { x, y, width, height } = rect
  if (normalizedRotation === 0) {
    return { x: crop.x + x * crop.width, y: crop.y + (1 - y - height) * crop.height, width: width * crop.width, height: height * crop.height }
  }
  if (normalizedRotation === 90) {
    return { x: crop.x + y * crop.width, y: crop.y + x * crop.height, width: height * crop.width, height: width * crop.height }
  }
  if (normalizedRotation === 180) {
    return { x: crop.x + (1 - x - width) * crop.width, y: crop.y + y * crop.height, width: width * crop.width, height: height * crop.height }
  }
  return {
    x: crop.x + (1 - y - height) * crop.width,
    y: crop.y + (1 - x - width) * crop.height,
    width: height * crop.width,
    height: width * crop.height,
  }
}

/**
 * Returns the actual `pdf-lib` image arguments. A page's /Rotate turns page
 * contents in the viewer; the image gets the inverse visual rotation and a
 * corrected anchor so its asymmetric pixels stay upright in the preview.
 */
export function previewRectToPdfImagePlacement(
  rect: NormalizedSignatureRect,
  crop: PdfCropBox,
  rotation: number,
): PdfImageDrawPlacement {
  const placement = previewRectToPdfPlacement(rect, crop, rotation)
  const normalizedRotation = normalizePdfRotation(rotation)
  if (normalizedRotation === 0) return { ...placement, rotate: 0 }
  if (normalizedRotation === 90) {
    return {
      x: placement.x + placement.width,
      y: placement.y,
      width: placement.height,
      height: placement.width,
      rotate: 90,
    }
  }
  if (normalizedRotation === 180) {
    return {
      x: placement.x + placement.width,
      y: placement.y + placement.height,
      width: placement.width,
      height: placement.height,
      rotate: 180,
    }
  }
  return {
    x: placement.x,
    y: placement.y + placement.height,
    width: placement.height,
    height: placement.width,
    rotate: 270,
  }
}

export function normalizePdfRotation(rotation: number): PdfRotation {
  if (!Number.isFinite(rotation) || rotation % 90 !== 0) throw new RangeError('PDF rotation must be a multiple of 90 degrees.')
  return ((rotation % 360 + 360) % 360) as PdfRotation
}

export function fitSignaturePlacement(
  imageWidth: number,
  imageHeight: number,
  pageWidth: number,
  pageHeight: number,
  position: SignaturePosition,
  pageWidthPercent = DEFAULT_SIGNATURE_PAGE_WIDTH_PERCENT,
): SignaturePlacement {
  if (![imageWidth, imageHeight, pageWidth, pageHeight, pageWidthPercent].every((value) => Number.isFinite(value) && value > 0)) {
    throw new RangeError('Signature and page dimensions must be positive.')
  }
  const margin = Math.max(0, Math.min(SIGNATURE_PDF_MARGIN, (pageWidth - 1) / 2, (pageHeight - 1) / 2))
  const availableWidth = Math.max(1, pageWidth - margin * 2)
  const availableHeight = Math.max(1, pageHeight - margin * 2)
  const requestedWidth = pageWidth * pageWidthPercent / 100
  const scale = Math.min(requestedWidth / imageWidth, availableWidth / imageWidth, availableHeight / imageHeight)
  const width = imageWidth * scale
  const height = imageHeight * scale
  const x = position === 'bl' ? margin : position === 'bc' ? (pageWidth - width) / 2 : pageWidth - width - margin
  return { x, y: margin, width, height }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

function isPosition(value: unknown): value is SignaturePosition {
  return value === 'bl' || value === 'bc' || value === 'br'
}

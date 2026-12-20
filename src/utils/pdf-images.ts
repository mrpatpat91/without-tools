import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from './image'

export type PdfImageFormat = 'jpg' | 'png'
export type PdfPageFileLabel = 'page' | 'seite'

export interface PdfImageScalePlan {
  scale: number
  width: number
  height: number
  effectiveDpi: number
  limited: boolean
}

export interface PdfImageCanvasLimits {
  maxEdge?: number
  maxPixels?: number
}

const PDF_POINTS_PER_INCH = 72

export function calculatePdfImageScale(
  widthPoints: number,
  heightPoints: number,
  dpi: number,
  limits: PdfImageCanvasLimits = {},
): PdfImageScalePlan {
  assertPositiveFinite(widthPoints, 'widthPoints')
  assertPositiveFinite(heightPoints, 'heightPoints')
  assertPositiveFinite(dpi, 'dpi')
  const maxEdge = Math.floor(limits.maxEdge ?? MAX_CANVAS_EDGE)
  const maxPixels = Math.floor(limits.maxPixels ?? MAX_CANVAS_PIXELS)
  assertPositiveFinite(maxEdge, 'maxEdge')
  assertPositiveFinite(maxPixels, 'maxPixels')

  const requestedScale = dpi / PDF_POINTS_PER_INCH
  let scale = Math.min(
    requestedScale,
    maxEdge / widthPoints,
    maxEdge / heightPoints,
    Math.sqrt(maxPixels / (widthPoints * heightPoints)),
  )
  assertPositiveFinite(scale, 'scale')
  let width = Math.max(1, Math.ceil(widthPoints * scale))
  let height = Math.max(1, Math.ceil(heightPoints * scale))

  while (width > maxEdge || height > maxEdge || width * height > maxPixels) {
    const correction = Math.min(
      maxEdge / width,
      maxEdge / height,
      Math.sqrt(maxPixels / (width * height)),
    )
    scale *= correction * (1 - 1e-12)
    width = Math.max(1, Math.ceil(widthPoints * scale))
    height = Math.max(1, Math.ceil(heightPoints * scale))
  }

  return {
    scale,
    width,
    height,
    effectiveDpi: scale * PDF_POINTS_PER_INCH,
    limited: scale < requestedScale * (1 - 1e-10),
  }
}

export function pdfPageImageName(
  sourceName: string,
  pageNumber: number,
  totalPages: number,
  format: PdfImageFormat,
  pageLabel: PdfPageFileLabel = 'page',
): string {
  if (!Number.isInteger(pageNumber) || !Number.isInteger(totalPages) || pageNumber < 1 || totalPages < pageNumber) {
    throw new RangeError('Invalid PDF page number.')
  }
  const stem = sourceName.replace(/\.[^./]+$/, '').trim() || 'document'
  const digits = Math.max(2, String(totalPages).length)
  return `${stem}-${pageLabel}-${String(pageNumber).padStart(digits, '0')}.${format}`
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive.`)
}

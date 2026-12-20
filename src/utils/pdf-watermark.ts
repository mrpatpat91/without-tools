export type PdfWatermarkPosition = 'diagonal' | 'bottom-right'

export interface PdfWatermarkLayout {
  x: number
  y: number
  fontSize: number
  rotation: number
}

export function calculatePdfWatermarkLayout(
  pageWidth: number,
  pageHeight: number,
  textWidthAtUnitSize: number,
  textHeightAtUnitSize: number,
  position: PdfWatermarkPosition,
  pageRotation = 0,
): PdfWatermarkLayout {
  for (const value of [pageWidth, pageHeight, textWidthAtUnitSize, textHeightAtUnitSize]) {
    if (!Number.isFinite(value) || value <= 0) throw new Error('Invalid watermark dimensions.')
  }

  const rotation = normalizePageRotation(pageRotation)
  const rotated = rotation === 90 || rotation === 270
  const visualWidth = rotated ? pageHeight : pageWidth
  const visualHeight = rotated ? pageWidth : pageHeight
  const shortEdge = Math.min(visualWidth, visualHeight)
  const margin = Math.max(6, shortEdge * .04)
  const visualRotation = position === 'diagonal' ? 45 : 0
  const maximumFontSize = position === 'diagonal' ? shortEdge * .1 : shortEdge * .045
  const availableWidth = position === 'diagonal'
    ? Math.hypot(visualWidth, visualHeight) * .7
    : Math.max(1, visualWidth - margin * 2)
  const fontSize = Math.min(maximumFontSize, availableWidth / textWidthAtUnitSize)
  const textWidth = textWidthAtUnitSize * fontSize
  const textHeight = textHeightAtUnitSize * fontSize
  let visualX: number
  let visualY: number

  if (position === 'diagonal') {
    const radians = visualRotation * Math.PI / 180
    const centreOffsetX = Math.cos(radians) * textWidth / 2 - Math.sin(radians) * textHeight / 2
    const centreOffsetY = Math.sin(radians) * textWidth / 2 + Math.cos(radians) * textHeight / 2
    visualX = visualWidth / 2 - centreOffsetX
    visualY = visualHeight / 2 - centreOffsetY
  } else {
    visualX = visualWidth - margin - textWidth
    visualY = margin
  }

  const point = visualPointToPdf(visualX, visualY, pageWidth, pageHeight, rotation)
  return {
    x: point.x,
    y: point.y,
    fontSize,
    rotation: (visualRotation + rotation) % 360,
  }
}

export function normalizePageRotation(value: number): 0 | 90 | 180 | 270 {
  if (!Number.isFinite(value)) throw new Error('Invalid page rotation.')
  const normalized = ((value % 360) + 360) % 360
  if (normalized === 0 || normalized === 90 || normalized === 180 || normalized === 270) return normalized
  throw new Error('Unsupported page rotation.')
}

export function visualPointToPdf(
  x: number,
  y: number,
  pageWidth: number,
  pageHeight: number,
  rotation: 0 | 90 | 180 | 270,
): { x: number; y: number } {
  if (rotation === 90) return { x: pageWidth - y, y: x }
  if (rotation === 180) return { x: pageWidth - x, y: pageHeight - y }
  if (rotation === 270) return { x: y, y: pageHeight - x }
  return { x, y }
}

export interface CustomWatermarkLayout {
  /** PDF-space origin of the (unrotated) content box's lower-left corner. */
  x: number
  y: number
  /** Size relative to unit content (font size for text, width for images). */
  size: number
  /** pdf-lib rotation in degrees (counter-clockwise), including page rotation. */
  rotation: number
}

/**
 * Places content of the given unit-size dimensions. The base size fits the
 * available area; sizePercent (1-300) scales it. The content is rotated by
 * `angle` degrees (counter-clockwise, visual) around its own centre, which sits
 * at the page centre or in the bottom-right corner area. `baseBoost` enlarges
 * the base fit (used for logos).
 */
export function calculateCustomWatermarkLayout(
  pageWidth: number,
  pageHeight: number,
  unitWidth: number,
  unitHeight: number,
  position: PdfWatermarkPosition,
  angle: number,
  sizePercent: number,
  pageRotation = 0,
  baseBoost = 1,
): CustomWatermarkLayout {
  for (const value of [pageWidth, pageHeight, unitWidth, unitHeight]) {
    if (!Number.isFinite(value) || value <= 0) throw new Error('Invalid watermark dimensions.')
  }
  const rotation = normalizePageRotation(pageRotation)
  const rotated = rotation === 90 || rotation === 270
  const visualWidth = rotated ? pageHeight : pageWidth
  const visualHeight = rotated ? pageWidth : pageHeight
  const shortEdge = Math.min(visualWidth, visualHeight)
  const margin = Math.max(6, shortEdge * .04)
  const factor = Math.min(300, Math.max(1, Number.isFinite(sizePercent) ? sizePercent : 100)) / 100
  const safeAngle = Number.isFinite(angle) ? angle : 0
  const radians = safeAngle * Math.PI / 180
  const base = (position === 'diagonal'
    ? Math.min(shortEdge * .1 / unitHeight, Math.hypot(visualWidth, visualHeight) * .7 / unitWidth)
    : Math.min(shortEdge * .045 / unitHeight, Math.max(1, visualWidth - margin * 2) / unitWidth)) * baseBoost
  const size = base * factor
  const width = unitWidth * size
  const height = unitHeight * size
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const halfExtentX = Math.abs(cos) * width / 2 + Math.abs(sin) * height / 2
  const halfExtentY = Math.abs(sin) * width / 2 + Math.abs(cos) * height / 2
  let centreX = visualWidth / 2
  let centreY = visualHeight / 2
  if (position !== 'diagonal') {
    centreX = visualWidth - margin - halfExtentX
    centreY = margin + halfExtentY
  }
  centreX = Math.min(Math.max(centreX, 0), visualWidth)
  centreY = Math.min(Math.max(centreY, 0), visualHeight)
  const visualX = centreX - (cos * width / 2 - sin * height / 2)
  const visualY = centreY - (sin * width / 2 + cos * height / 2)
  const point = visualPointToPdf(visualX, visualY, pageWidth, pageHeight, rotation)
  return { x: point.x, y: point.y, size, rotation: (((safeAngle + rotation) % 360) + 360) % 360 }
}

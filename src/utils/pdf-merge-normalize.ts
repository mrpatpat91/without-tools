export type PdfMergePageSize = 'match-first' | 'a4' | 'letter' | 'original'

export interface PageDimensions {
  width: number
  height: number
}

export interface NormalizedPagePlacement {
  alreadyMatches: boolean
  targetWidth: number
  targetHeight: number
  x: number
  y: number
  drawWidth: number
  drawHeight: number
  rotateDegrees: 0 | 90 | -90 | -180
}

export const A4_SIZE: PageDimensions = { width: 595.28, height: 841.89 }
export const LETTER_SIZE: PageDimensions = { width: 612, height: 792 }
const MATCH_TOLERANCE_PT = 1.5

export function normaliseRotation(angle: number): 0 | 90 | 180 | 270 {
  const mod = ((Math.round(angle) % 360) + 360) % 360
  if (mod === 90 || mod === 180 || mod === 270) return mod
  return 0
}

export function visualPageDimensions(rawWidth: number, rawHeight: number, rotationAngle: number): PageDimensions {
  const rot = normaliseRotation(rotationAngle)
  if (rot === 90 || rot === 270) return { width: rawHeight, height: rawWidth }
  return { width: rawWidth, height: rawHeight }
}

export function resolveMergeTargetSize(
  mode: PdfMergePageSize,
  firstPage?: PageDimensions | null,
): PageDimensions | null {
  if (mode === 'original') return null
  if (mode === 'a4') return A4_SIZE
  if (mode === 'letter') return LETTER_SIZE
  if (firstPage && firstPage.width > 0 && firstPage.height > 0) return firstPage
  return A4_SIZE
}

/**
 * Computes exact drawPage placement to fit & center a source PDF page
 * onto a uniform target size with zero stretching or clipping, handling
 * PDF /Rotate (clockwise 90/180/270) accurately.
 */
export function computeNormalizedPlacement(
  rawWidth: number,
  rawHeight: number,
  rotationAngle: number,
  target: PageDimensions,
): NormalizedPagePlacement {
  const rot = normaliseRotation(rotationAngle)
  const visual = visualPageDimensions(rawWidth, rawHeight, rot)

  if (
    Math.abs(visual.width - target.width) <= MATCH_TOLERANCE_PT
    && Math.abs(visual.height - target.height) <= MATCH_TOLERANCE_PT
  ) {
    return {
      alreadyMatches: true,
      targetWidth: target.width,
      targetHeight: target.height,
      x: 0,
      y: 0,
      drawWidth: rawWidth,
      drawHeight: rawHeight,
      rotateDegrees: 0,
    }
  }

  const scale = Math.min(target.width / visual.width, target.height / visual.height)
  const drawWidth = rawWidth * scale
  const drawHeight = rawHeight * scale

  // PDF /Rotate is clockwise; pdf-lib drawPage rotate is counter-clockwise.
  if (rot === 90) {
    return {
      alreadyMatches: false,
      targetWidth: target.width,
      targetHeight: target.height,
      x: (target.width - drawHeight) / 2,
      y: (target.height + drawWidth) / 2,
      drawWidth,
      drawHeight,
      rotateDegrees: -90,
    }
  }
  if (rot === 180) {
    return {
      alreadyMatches: false,
      targetWidth: target.width,
      targetHeight: target.height,
      x: (target.width + drawWidth) / 2,
      y: (target.height + drawHeight) / 2,
      drawWidth,
      drawHeight,
      rotateDegrees: -180,
    }
  }
  if (rot === 270) {
    return {
      alreadyMatches: false,
      targetWidth: target.width,
      targetHeight: target.height,
      x: (target.width + drawHeight) / 2,
      y: (target.height - drawWidth) / 2,
      drawWidth,
      drawHeight,
      rotateDegrees: 90,
    }
  }
  return {
    alreadyMatches: false,
    targetWidth: target.width,
    targetHeight: target.height,
    x: (target.width - drawWidth) / 2,
    y: (target.height - drawHeight) / 2,
    drawWidth,
    drawHeight,
    rotateDegrees: 0,
  }
}

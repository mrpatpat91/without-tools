export type ImagePageSize = 'a4' | 'letter' | 'fit'
export type ImagePageMargin = 'none' | 'small' | 'normal'

export const MARGIN_POINTS: Record<ImagePageMargin, number> = { none: 0, small: 18, normal: 36 }
const PAGE_POINTS: Record<'a4' | 'letter', [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] }
const FIT_MAX_EDGE = 842

export interface ImagePageLayout {
  pageWidth: number
  pageHeight: number
  x: number
  y: number
  width: number
  height: number
}

/** Places an image on a page: centred and scaled to fit inside the margins. */
export function calculateImagePageLayout(imageWidth: number, imageHeight: number, size: ImagePageSize, margin: ImagePageMargin): ImagePageLayout {
  if (!(imageWidth > 0) || !(imageHeight > 0)) throw new RangeError('Invalid image dimensions.')
  const gap = MARGIN_POINTS[margin]
  if (size === 'fit') {
    const scale = Math.min(1, FIT_MAX_EDGE / Math.max(imageWidth, imageHeight))
    const width = imageWidth * scale
    const height = imageHeight * scale
    return { pageWidth: width + gap * 2, pageHeight: height + gap * 2, x: gap, y: gap, width, height }
  }
  let [pageWidth, pageHeight] = PAGE_POINTS[size]
  // Landscape images get a landscape page so they are not shrunk needlessly.
  if (imageWidth > imageHeight) [pageWidth, pageHeight] = [pageHeight, pageWidth]
  const scale = Math.min((pageWidth - gap * 2) / imageWidth, (pageHeight - gap * 2) / imageHeight)
  const width = imageWidth * scale
  const height = imageHeight * scale
  return { pageWidth, pageHeight, x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height }
}

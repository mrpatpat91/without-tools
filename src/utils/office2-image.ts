import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas } from './image'

export type CvPhotoAspect = 'square' | 'portrait'

export interface EmbeddedImageAsset {
  format: 'jpeg' | 'png'
  bytes: Uint8Array
  width: number
  height: number
}

export interface CropRect {
  sx: number
  sy: number
  sw: number
  sh: number
  targetWidth: number
  targetHeight: number
}

const CV_PHOTO_MAX_EDGE = 480
const LOGO_MAX_WIDTH = 640
const LOGO_MAX_HEIGHT = 320

export function detectJpgOrPngFormat(file: Pick<File, 'name' | 'type'>): 'jpeg' | 'png' | null {
  const mime = file.type.toLowerCase().split(';', 1)[0].trim()
  if (mime === 'image/png') return 'png'
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpeg'
  if (mime && mime !== 'application/octet-stream') return null
  const name = file.name.toLowerCase()
  if (name.endsWith('.png')) return 'png'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpeg'
  return null
}

export function computeCenterCrop(
  width: number,
  height: number,
  aspect: CvPhotoAspect,
  maxEdge = CV_PHOTO_MAX_EDGE,
): CropRect {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    throw new RangeError('Invalid image dimensions.')
  }
  const targetRatio = aspect === 'portrait' ? 3 / 4 : 1
  const sourceRatio = width / height
  let sw = width
  let sh = height
  if (sourceRatio > targetRatio) {
    sw = Math.max(1, Math.round(height * targetRatio))
  } else if (sourceRatio < targetRatio) {
    sh = Math.max(1, Math.round(width / targetRatio))
  }
  const sx = Math.max(0, Math.floor((width - sw) / 2))
  const sy = Math.max(0, Math.floor((height - sh) / 2))
  const scale = Math.min(1, maxEdge / Math.max(sw, sh))
  const targetWidth = Math.max(1, Math.round(sw * scale))
  const targetHeight = Math.max(1, Math.round(sh * scale))
  return { sx, sy, sw, sh, targetWidth, targetHeight }
}

export function computeContainSize(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError('Invalid image dimensions.')
  }
  if (!Number.isFinite(maxWidth) || !Number.isFinite(maxHeight) || maxWidth <= 0 || maxHeight <= 0) {
    throw new RangeError('Invalid target box dimensions.')
  }
  const scale = Math.min(maxWidth / width, maxHeight / height)
  return {
    width: Math.max(1, width * scale),
    height: Math.max(1, height * scale),
  }
}

export async function prepareCvPhotoAsset(
  file: File,
  aspect: CvPhotoAspect,
  locale: 'de' | 'en',
  signal?: AbortSignal,
): Promise<EmbeddedImageAsset> {
  const format = detectJpgOrPngFormat(file)
  if (!format) {
    throw new Error(locale === 'en'
      ? 'Please choose a JPG or PNG image.'
      : 'Bitte ein JPG- oder PNG-Bild auswählen.')
  }
  const decoded = await decodeImage(file, { signal })
  let canvas: HTMLCanvasElement | null = null
  try {
    const crop = computeCenterCrop(decoded.width, decoded.height, aspect)
    canvas = document.createElement('canvas')
    canvas.width = crop.targetWidth
    canvas.height = crop.targetHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable.')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(
      decoded.source,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      0,
      0,
      crop.targetWidth,
      crop.targetHeight,
    )
    if (format === 'jpeg') fillJpegBackground(canvas)
    const mime = format === 'png' ? 'image/png' : 'image/jpeg'
    const blob = await canvasBlob(canvas, mime, format === 'jpeg' ? 0.9 : undefined)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return { format, bytes, width: crop.targetWidth, height: crop.targetHeight }
  } finally {
    if (canvas) releaseCanvas(canvas)
    decoded.dispose()
  }
}

export async function prepareInvoiceLogoAsset(
  file: File,
  locale: 'de' | 'en',
  signal?: AbortSignal,
): Promise<EmbeddedImageAsset> {
  const format = detectJpgOrPngFormat(file)
  if (!format) {
    throw new Error(locale === 'en'
      ? 'Please choose a JPG or PNG logo image.'
      : 'Bitte ein JPG- oder PNG-Logo auswählen.')
  }
  const decoded = await decodeImage(file, { signal })
  let canvas: HTMLCanvasElement | null = null
  try {
    const scale = Math.min(1, LOGO_MAX_WIDTH / decoded.width, LOGO_MAX_HEIGHT / decoded.height)
    const targetWidth = Math.max(1, Math.round(decoded.width * scale))
    const targetHeight = Math.max(1, Math.round(decoded.height * scale))
    canvas = document.createElement('canvas')
    canvas.width = targetWidth
    canvas.height = targetHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable.')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(decoded.source, 0, 0, targetWidth, targetHeight)
    if (format === 'jpeg') fillJpegBackground(canvas)
    const mime = format === 'png' ? 'image/png' : 'image/jpeg'
    const blob = await canvasBlob(canvas, mime, format === 'jpeg' ? 0.92 : undefined)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return { format, bytes, width: targetWidth, height: targetHeight }
  } finally {
    if (canvas) releaseCanvas(canvas)
    decoded.dispose()
  }
}

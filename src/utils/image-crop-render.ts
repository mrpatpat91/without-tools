import type { DecodedImage } from './image'
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from './image'
import type { ImageTransform } from './image-edit'
import type { CropRect } from './manual-crop'

export interface CropRenderSize {
  width: number
  height: number
}

export function boundedCropRenderSize(
  crop: Pick<CropRect, 'width' | 'height'>,
  maximumEdge = MAX_CANVAS_EDGE,
  maximumPixels = MAX_CANVAS_PIXELS,
): CropRenderSize {
  assertPositiveFinite(crop.width, crop.height, 'crop')
  assertPositiveFinite(maximumEdge, maximumPixels, 'render limit')
  const scale = Math.min(
    1,
    maximumEdge / Math.max(crop.width, crop.height),
    Math.sqrt(maximumPixels / (crop.width * crop.height)),
  )
  return {
    width: Math.max(1, Math.round(crop.width * scale)),
    height: Math.max(1, Math.round(crop.height * scale)),
  }
}

export function renderDecodedImageCrop(
  image: DecodedImage,
  crop: CropRect,
  outputSize: CropRenderSize = boundedCropRenderSize(crop),
): HTMLCanvasElement {
  assertCropInside(crop, image.width, image.height)
  const canvas = createOutputCanvas(outputSize)
  const context = canvas.getContext('2d')
  if (!context) {
    canvas.width = 0
    canvas.height = 0
    throw new Error('Bildfläche konnte nicht angelegt werden.')
  }
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(
    image.source,
    crop.x,
    crop.y,
    crop.width,
    crop.height,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  return canvas
}

export function renderTransformedImageCrop(
  image: DecodedImage,
  transform: ImageTransform,
  crop: CropRect,
  outputSize: CropRenderSize = boundedCropRenderSize(crop),
): HTMLCanvasElement {
  assertCropInside(crop, transform.width, transform.height)
  const canvas = createOutputCanvas(outputSize)
  const context = canvas.getContext('2d')
  if (!context) {
    canvas.width = 0
    canvas.height = 0
    throw new Error('Bildfläche konnte nicht angelegt werden.')
  }
  const [a, b, c, d, e, f] = transform.matrix
  const scaleX = canvas.width / crop.width
  const scaleY = canvas.height / crop.height
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.setTransform(
    scaleX * a,
    scaleY * b,
    scaleX * c,
    scaleY * d,
    scaleX * (e - crop.x),
    scaleY * (f - crop.y),
  )
  context.drawImage(image.source, 0, 0, image.width, image.height)
  context.setTransform(1, 0, 0, 1, 0, 0)
  return canvas
}

function createOutputCanvas(size: CropRenderSize): HTMLCanvasElement {
  if (!Number.isSafeInteger(size.width) || !Number.isSafeInteger(size.height) || size.width <= 0 || size.height <= 0) {
    throw new RangeError('Ausgabegröße muss aus positiven ganzen Pixelwerten bestehen.')
  }
  if (size.width > MAX_CANVAS_EDGE || size.height > MAX_CANVAS_EDGE || size.width * size.height > MAX_CANVAS_PIXELS) {
    throw new RangeError('Der gewählte Ausschnitt ist für eine sichere Ausgabe auf diesem Gerät zu groß.')
  }
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  return canvas
}

function assertCropInside(crop: CropRect, width: number, height: number): void {
  if (![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) || crop.width <= 0 || crop.height <= 0) {
    throw new RangeError('Der Bildausschnitt ist ungültig.')
  }
  const epsilon = 1e-6
  if (crop.x < -epsilon || crop.y < -epsilon || crop.x + crop.width > width + epsilon || crop.y + crop.height > height + epsilon) {
    throw new RangeError('Der Bildausschnitt liegt außerhalb des Originals.')
  }
}

function assertPositiveFinite(first: number, second: number, label: string): void {
  if (!Number.isFinite(first) || !Number.isFinite(second) || first <= 0 || second <= 0) {
    throw new RangeError(`${label} must use positive finite values.`)
  }
}

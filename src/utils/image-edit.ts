export type ImageCropMode = 'free' | 'original' | '1:1' | '4:3' | '3:2' | '16:9'

export interface ImageSize {
  width: number
  height: number
}

export interface ImageCrop extends ImageSize {
  x: number
  y: number
}

export interface ImageTransform extends ImageSize {
  matrix: readonly [number, number, number, number, number, number]
}

export interface ImagePoint {
  x: number
  y: number
}

const CROP_RATIOS: Readonly<Record<Exclude<ImageCropMode, 'free' | 'original'>, number>> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '3:2': 3 / 2,
  '16:9': 16 / 9,
}

const CROP_RATIO_PARTS: Readonly<Record<Exclude<ImageCropMode, 'free' | 'original'>, readonly [number, number]>> = {
  '1:1': [1, 1],
  '4:3': [4, 3],
  '3:2': [3, 2],
  '16:9': [16, 9],
}

// Below this edge length, rounding an arbitrary source ratio becomes visibly inaccurate.
// Fixed presets use exact integer ratio units and can safely go smaller.
const MIN_ARBITRARY_RATIO_EDGE = 64

export function imageTransform(
  sourceWidth: number,
  sourceHeight: number,
  quarterTurns: number,
  mirrorHorizontal: boolean,
  mirrorVertical: boolean,
): ImageTransform {
  assertDimensions(sourceWidth, sourceHeight)
  const turns = normaliseQuarterTurns(quarterTurns)
  const width = turns % 2 === 0 ? sourceWidth : sourceHeight
  const height = turns % 2 === 0 ? sourceHeight : sourceWidth
  let matrix: [number, number, number, number, number, number]

  if (turns === 1) matrix = [0, 1, -1, 0, sourceHeight, 0]
  else if (turns === 2) matrix = [-1, 0, 0, -1, sourceWidth, sourceHeight]
  else if (turns === 3) matrix = [0, -1, 1, 0, 0, sourceWidth]
  else matrix = [1, 0, 0, 1, 0, 0]

  if (mirrorHorizontal) {
    matrix[0] *= -1
    matrix[2] *= -1
    matrix[4] = width - matrix[4]
  }
  if (mirrorVertical) {
    matrix[1] *= -1
    matrix[3] *= -1
    matrix[5] = height - matrix[5]
  }

  matrix = matrix.map((value) => Object.is(value, -0) ? 0 : value) as typeof matrix

  return { width, height, matrix }
}

export function centeredImageCrop(
  width: number,
  height: number,
  mode: ImageCropMode,
  freeWidth = 1,
  freeHeight = 1,
): ImageCrop {
  assertDimensions(width, height)
  if (mode === 'original') return { x: 0, y: 0, width, height }

  if (mode === 'free') {
    const cropWidth = Math.max(1, Math.round(width * clampFraction(freeWidth)))
    const cropHeight = Math.max(1, Math.round(height * clampFraction(freeHeight)))
    return centred(width, height, cropWidth, cropHeight)
  }

  const ratio = CROP_RATIOS[mode]
  if (!ratio) throw new RangeError('Unknown image crop mode.')
  const sourceRatio = width / height
  const cropWidth = sourceRatio > ratio ? Math.max(1, Math.floor(height * ratio)) : width
  const cropHeight = sourceRatio > ratio ? height : Math.max(1, Math.floor(width / ratio))
  return centred(width, height, cropWidth, cropHeight)
}

export function positionedImageCrop(
  width: number,
  height: number,
  mode: ImageCropMode,
  centerX = 0.5,
  centerY = 0.5,
  zoom = 1,
  freeWidth = 1,
  freeHeight = 1,
): ImageCrop {
  const base = centeredImageCrop(width, height, mode, freeWidth, freeHeight)
  const maximumZoom = maximumPositionedImageZoom(width, height, mode, freeWidth, freeHeight)
  const safeZoom = Number.isFinite(zoom) ? clamp(zoom, 1, maximumZoom) : 1
  const ratioParts = mode === 'free' || mode === 'original' ? null : CROP_RATIO_PARTS[mode]
  const maximumRatioUnits = ratioParts
    ? Math.floor(Math.min(base.width / ratioParts[0], base.height / ratioParts[1]))
    : 0
  const ratioUnits = maximumRatioUnits > 0 ? Math.max(1, Math.floor(maximumRatioUnits / safeZoom)) : 0
  const cropWidth = ratioParts && ratioUnits > 0
    ? ratioParts[0] * ratioUnits
    : Math.max(1, Math.floor(base.width / safeZoom))
  const cropHeight = ratioParts && ratioUnits > 0
    ? ratioParts[1] * ratioUnits
    : Math.max(1, Math.floor(base.height / safeZoom))
  const focalX = clampNormalised(centerX)
  const focalY = clampNormalised(centerY)
  return {
    x: clampInteger(Math.floor(focalX * width - cropWidth / 2), 0, width - cropWidth),
    y: clampInteger(Math.floor(focalY * height - cropHeight / 2), 0, height - cropHeight),
    width: cropWidth,
    height: cropHeight,
  }
}

export function maximumPositionedImageZoom(
  width: number,
  height: number,
  mode: ImageCropMode,
  freeWidth = 1,
  freeHeight = 1,
): number {
  const base = centeredImageCrop(width, height, mode, freeWidth, freeHeight)
  if (mode !== 'free' && mode !== 'original') {
    const [ratioWidth, ratioHeight] = CROP_RATIO_PARTS[mode]
    return Math.max(1, Math.floor(Math.min(base.width / ratioWidth, base.height / ratioHeight)))
  }
  const shortEdge = Math.min(base.width, base.height)
  return Math.max(1, shortEdge / Math.min(shortEdge, MIN_ARBITRARY_RATIO_EDGE))
}

export function transformedImagePoint(transform: ImageTransform, point: ImagePoint): ImagePoint {
  assertPoint(point)
  const [a, b, c, d, e, f] = transform.matrix
  return {
    x: a * point.x + c * point.y + e,
    y: b * point.x + d * point.y + f,
  }
}

export function sourceImagePoint(transform: ImageTransform, point: ImagePoint): ImagePoint {
  assertPoint(point)
  const [a, b, c, d, e, f] = transform.matrix
  const determinant = a * d - b * c
  if (determinant === 0) throw new RangeError('Image transform is not invertible.')
  const x = point.x - e
  const y = point.y - f
  return {
    x: (d * x - c * y) / determinant,
    y: (-b * x + a * y) / determinant,
  }
}

export function mapImageCropBetweenTransforms(
  crop: ImageCrop,
  from: ImageTransform,
  to: ImageTransform,
): ImageCrop {
  if (![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) || crop.width <= 0 || crop.height <= 0) {
    throw new RangeError('Image crop must use positive finite dimensions.')
  }
  const points = [
    { x: crop.x, y: crop.y },
    { x: crop.x + crop.width, y: crop.y },
    { x: crop.x, y: crop.y + crop.height },
    { x: crop.x + crop.width, y: crop.y + crop.height },
  ].map((point) => transformedImagePoint(to, sourceImagePoint(from, point)))
  const left = Math.min(...points.map((point) => point.x))
  const top = Math.min(...points.map((point) => point.y))
  const right = Math.max(...points.map((point) => point.x))
  const bottom = Math.max(...points.map((point) => point.y))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function anchoredImageCropCenter(
  anchor: ImagePoint,
  localPoint: ImagePoint,
  crop: ImageSize,
): ImagePoint {
  assertPoint(anchor)
  assertPoint(localPoint)
  assertDimensions(crop.width, crop.height)
  return {
    x: anchor.x + (0.5 - clampNormalised(localPoint.x)) * crop.width,
    y: anchor.y + (0.5 - clampNormalised(localPoint.y)) * crop.height,
  }
}

function centred(width: number, height: number, cropWidth: number, cropHeight: number): ImageCrop {
  return {
    x: Math.floor((width - cropWidth) / 2),
    y: Math.floor((height - cropHeight) / 2),
    width: cropWidth,
    height: cropHeight,
  }
}

function normaliseQuarterTurns(value: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(value)) return 0
  return ((Math.trunc(value) % 4 + 4) % 4) as 0 | 1 | 2 | 3
}

function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(0, Math.min(1, value))
}

function clampNormalised(value: number): number {
  if (!Number.isFinite(value)) return 0.5
  return Math.max(0, Math.min(1, value))
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

function clampInteger(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

function assertPoint(point: ImagePoint): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new RangeError('Image point must be finite.')
}

function assertDimensions(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError('Image dimensions must be positive safe integers.')
  }
}

export const MAX_STRAIGHTEN_DEGREES = 45

/** Largest axis-aligned rectangle (same centre) that fits inside a width x height image rotated by `degrees`. */
export function largestInscribedRect(width: number, height: number, degrees: number): ImageSize {
  assertDimensions(width, height)
  const limited = Number.isFinite(degrees) ? Math.max(-MAX_STRAIGHTEN_DEGREES, Math.min(MAX_STRAIGHTEN_DEGREES, degrees)) : 0
  const angle = Math.abs(limited) * Math.PI / 180
  if (angle < 1e-9) return { width, height }
  const sin = Math.sin(angle)
  const cos = Math.cos(angle)
  const widthIsLonger = width >= height
  const longSide = widthIsLonger ? width : height
  const shortSide = widthIsLonger ? height : width
  let rectWidth: number
  let rectHeight: number
  if (shortSide <= 2 * sin * cos * longSide || Math.abs(sin - cos) < 1e-10) {
    const x = 0.5 * shortSide
    rectWidth = widthIsLonger ? x / sin : x / cos
    rectHeight = widthIsLonger ? x / cos : x / sin
  } else {
    const cos2 = cos * cos - sin * sin
    rectWidth = (width * cos - height * sin) / cos2
    rectHeight = (height * cos - width * sin) / cos2
  }
  return {
    width: Math.max(1, Math.min(width, Math.floor(rectWidth + 1e-6))),
    height: Math.max(1, Math.min(height, Math.floor(rectHeight + 1e-6))),
  }
}

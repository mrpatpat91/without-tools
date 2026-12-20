export type ImageResizeMode = 'pixels' | 'percent'
export type ImageResizeAxis = 'width' | 'height'

export interface ImageResizeCalculation {
  width: number
  height: number
  widthValue: number
  heightValue: number
}

export function calculateImageResize(
  sourceWidth: number,
  sourceHeight: number,
  mode: ImageResizeMode,
  widthValue: number,
  heightValue: number,
  aspectLocked: boolean,
  editedAxis: ImageResizeAxis,
): ImageResizeCalculation {
  assertDimension(sourceWidth)
  assertDimension(sourceHeight)

  if (mode === 'pixels') {
    let requestedWidth = positiveInteger(widthValue)
    let requestedHeight = positiveInteger(heightValue)
    if (aspectLocked && editedAxis === 'width') requestedHeight = positiveInteger(requestedWidth * sourceHeight / sourceWidth)
    if (aspectLocked && editedAxis === 'height') requestedWidth = positiveInteger(requestedHeight * sourceWidth / sourceHeight)
    return {
      width: requestedWidth,
      height: requestedHeight,
      widthValue: requestedWidth,
      heightValue: requestedHeight,
    }
  }

  if (mode !== 'percent') throw new RangeError('Unknown image resize mode.')
  let requestedWidth = positiveNumber(widthValue)
  let requestedHeight = positiveNumber(heightValue)
  if (aspectLocked && editedAxis === 'width') requestedHeight = requestedWidth
  if (aspectLocked && editedAxis === 'height') requestedWidth = requestedHeight
  return {
    width: positiveInteger(sourceWidth * requestedWidth / 100),
    height: positiveInteger(sourceHeight * requestedHeight / 100),
    widthValue: requestedWidth,
    heightValue: requestedHeight,
  }
}

export function resizeToLongEdge(sourceWidth: number, sourceHeight: number, longEdge: number): { width: number; height: number } {
  assertDimension(sourceWidth)
  assertDimension(sourceHeight)
  const target = positiveInteger(longEdge)
  const scale = target / Math.max(sourceWidth, sourceHeight)
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  }
}

function positiveInteger(value: number): number {
  const rounded = Math.max(1, Math.round(positiveNumber(value)))
  if (!Number.isSafeInteger(rounded)) throw new RangeError('Resize dimensions must be safe integers.')
  return rounded
}

function positiveNumber(value: number): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError('Resize values must be positive numbers.')
  return value
}

function assertDimension(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError('Image dimensions must be positive safe integers.')
}

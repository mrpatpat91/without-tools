export const CROP_HANDLES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const

export type CropHandle = typeof CROP_HANDLES[number]

export interface CropPoint {
  x: number
  y: number
}

export interface CropRect extends CropPoint {
  width: number
  height: number
}

/** A rectangle defining the coordinate space in which a crop may exist. */
export interface CropBounds extends CropRect {}

/** Positive integer terms, reduced internally before use. */
export interface CropRatio {
  width: number
  height: number
}

export interface CropConstraint {
  minWidth?: number
  minHeight?: number
  ratio?: CropRatio | null
}

/** Creates a centred crop at the requested scale inside the source bounds. */
export function centeredCropRect(
  bounds: CropBounds,
  constraint: CropConstraint = {},
  scale = .76,
): CropRect {
  const safeBounds = validateBounds(bounds)
  if (!Number.isFinite(scale) || scale <= 0 || scale > 1) throw new RangeError('Crop scale must be between zero and one.')
  const margin = (1 - scale) / 2
  const box = cropRectFromDrag(
    { x: safeBounds.x + safeBounds.width * margin, y: safeBounds.y + safeBounds.height * margin },
    { x: safeBounds.x + safeBounds.width * (1 - margin), y: safeBounds.y + safeBounds.height * (1 - margin) },
    safeBounds,
    { minWidth: constraint.minWidth, minHeight: constraint.minHeight },
  )
  if (!constraint.ratio) return box
  const selection = inscribeCropRatio(box, constraint.ratio, safeBounds)
  return scaleCropRect(selection, 1, {
    x: selection.x + selection.width / 2,
    y: selection.y + selection.height / 2,
  }, safeBounds, constraint)
}

/**
 * Creates a user-owned rectangle from two source-space points. The controller
 * remains responsible for keeping `CropRect | null`; this function never
 * invents a selection before the user starts a drag.
 */
export function cropRectFromDrag(
  anchor: CropPoint,
  point: CropPoint,
  bounds: CropBounds,
  constraint: CropConstraint = {},
): CropRect {
  const safeBounds = validateBounds(bounds)
  const safeAnchor = clampPoint(anchor, safeBounds)
  const safePoint = clampPoint(point, safeBounds)
  const resolved = resolveConstraint(constraint, safeBounds)
  const directionX = dragDirection(safeAnchor.x, safePoint.x, safeBounds.x, right(safeBounds))
  const directionY = dragDirection(safeAnchor.y, safePoint.y, safeBounds.y, bottom(safeBounds))
  const maximumWidth = directionX === 1 ? right(safeBounds) - safeAnchor.x : safeAnchor.x - safeBounds.x
  const maximumHeight = directionY === 1 ? bottom(safeBounds) - safeAnchor.y : safeAnchor.y - safeBounds.y

  if (resolved.ratio) {
    const units = containedRatioUnits(
      Math.abs(safePoint.x - safeAnchor.x),
      Math.abs(safePoint.y - safeAnchor.y),
      resolved.ratio,
    )
    const minimumUnits = minimumRatioUnits(resolved, resolved.ratio)
    const maximumUnits = Math.min(
      maximumWidth / resolved.ratio.width,
      maximumHeight / resolved.ratio.height,
    )
    const targetUnits = maximumUnits + EPSILON >= minimumUnits
      ? clamp(units, minimumUnits, maximumUnits)
      : minimumUnits
    return fitRectInside(rectFromCorner(
      safeAnchor,
      directionX,
      directionY,
      targetUnits,
      resolved.ratio,
    ), safeBounds)
  }

  const width = maximumWidth + EPSILON >= resolved.minWidth
    ? clamp(Math.abs(safePoint.x - safeAnchor.x), resolved.minWidth, maximumWidth)
    : resolved.minWidth
  const height = maximumHeight + EPSILON >= resolved.minHeight
    ? clamp(Math.abs(safePoint.y - safeAnchor.y), resolved.minHeight, maximumHeight)
    : resolved.minHeight
  return fitRectInside({
    x: directionX === 1 ? safeAnchor.x : safeAnchor.x - width,
    y: directionY === 1 ? safeAnchor.y : safeAnchor.y - height,
    width,
    height,
  }, safeBounds)
}

/** Resizes one of eight handles to the current absolute source-space point. */
export function resizeCropRect(
  start: CropRect,
  handle: CropHandle,
  point: CropPoint,
  bounds: CropBounds,
  constraint: CropConstraint = {},
): CropRect {
  assertHandle(handle)
  const safeBounds = validateBounds(bounds)
  const resolved = resolveConstraint(constraint, safeBounds)
  const safePoint = clampPoint(point, safeBounds)
  const safeStart = resolved.ratio
    ? ensureMinimumRatioRect(fitRectInside(validateRect(start), safeBounds), safeBounds, resolved, resolved.ratio)
    : ensureMinimumFreeRect(fitRectInside(validateRect(start), safeBounds), safeBounds, resolved)

  if (!resolved.ratio) return resizeFreeRect(safeStart, handle, safePoint, safeBounds, resolved)
  const horizontal = hasWest(handle) || hasEast(handle)
  const vertical = hasNorth(handle) || hasSouth(handle)
  if (horizontal && vertical) {
    return resizeRatioCorner(safeStart, handle, safePoint, safeBounds, resolved, resolved.ratio)
  }
  if (horizontal) return resizeRatioHorizontalEdge(safeStart, handle, safePoint, safeBounds, resolved, resolved.ratio)
  return resizeRatioVerticalEdge(safeStart, handle, safePoint, safeBounds, resolved, resolved.ratio)
}

/** Moves a crop by a source-space delta while preserving its size. */
export function moveCropRect(start: CropRect, delta: CropPoint, bounds: CropBounds): CropRect {
  const safeBounds = validateBounds(bounds)
  const safeStart = fitRectInside(validateRect(start), safeBounds)
  assertPoint(delta, 'Crop movement')
  return {
    ...safeStart,
    x: clamp(safeStart.x + delta.x, safeBounds.x, right(safeBounds) - safeStart.width),
    y: clamp(safeStart.y + delta.y, safeBounds.y, bottom(safeBounds) - safeStart.height),
  }
}

/** Returns the largest exact-ratio rectangle centered inside an existing crop. */
export function inscribeCropRatio(start: CropRect, requestedRatio: CropRatio, bounds: CropBounds): CropRect {
  const safeBounds = validateBounds(bounds)
  const safeStart = fitRectInside(validateRect(start), safeBounds)
  const ratio = normaliseRatio(requestedRatio)
  const units = Math.min(safeStart.width / ratio.width, safeStart.height / ratio.height)
  const width = units * ratio.width
  const height = units * ratio.height
  return {
    x: safeStart.x + (safeStart.width - width) / 2,
    y: safeStart.y + (safeStart.height - height) / 2,
    width,
    height,
  }
}

/**
 * Changes a locked crop ratio while preserving its centre and relative zoom.
 * Repeated ratio changes therefore do not progressively shrink an owner-drawn crop.
 */
export function reframeCropRatio(
  start: CropRect,
  previousRatio: CropRatio,
  requestedRatio: CropRatio,
  bounds: CropBounds,
): CropRect {
  const safeBounds = validateBounds(bounds)
  const safeStart = fitRectInside(validateRect(start), safeBounds)
  const previous = normaliseRatio(previousRatio)
  const requested = normaliseRatio(requestedRatio)
  const center = { x: safeStart.x + safeStart.width / 2, y: safeStart.y + safeStart.height / 2 }
  const previousMaximum = centeredRatioUnits(center, safeBounds, previous)
  const currentUnits = Math.min(safeStart.width / previous.width, safeStart.height / previous.height)
  const relativeScale = clamp(currentUnits / previousMaximum, 0, 1)
  const requestedUnits = centeredRatioUnits(center, safeBounds, requested) * relativeScale
  const width = requestedUnits * requested.width
  const height = requestedUnits * requested.height
  return {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
  }
}

/**
 * Uniformly scales a crop around a source-space anchor. A factor greater than
 * one zooms in, so the selected source rectangle becomes smaller.
 */
export function scaleCropRect(
  start: CropRect,
  factor: number,
  anchor: CropPoint,
  bounds: CropBounds,
  constraint: CropConstraint = {},
): CropRect {
  if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('Crop scale must be greater than zero.')
  const safeBounds = validateBounds(bounds)
  const resolved = resolveConstraint(constraint, safeBounds)
  const safeStart = resolved.ratio
    ? ensureMinimumRatioRect(fitRectInside(validateRect(start), safeBounds), safeBounds, resolved, resolved.ratio)
    : ensureMinimumFreeRect(fitRectInside(validateRect(start), safeBounds), safeBounds, resolved)
  const safeAnchor = clampPoint(anchor, safeStart)
  const localX = (safeAnchor.x - safeStart.x) / safeStart.width
  const localY = (safeAnchor.y - safeStart.y) / safeStart.height

  let width = safeStart.width / factor
  let height = safeStart.height / factor
  const growForMinimum = Math.max(1, resolved.minWidth / width, resolved.minHeight / height)
  width *= growForMinimum
  height *= growForMinimum
  const shrinkToBounds = Math.min(1, safeBounds.width / width, safeBounds.height / height)
  width *= shrinkToBounds
  height *= shrinkToBounds
  if (width + EPSILON < resolved.minWidth || height + EPSILON < resolved.minHeight) {
    throw new RangeError('The crop minimum cannot be preserved at this aspect ratio.')
  }

  return fitRectInside({
    x: safeAnchor.x - localX * width,
    y: safeAnchor.y - localY * height,
    width,
    height,
  }, safeBounds)
}

/** Maps and clamps a point from a displayed image rectangle to source space. */
export function previewPointToSource(
  point: CropPoint,
  previewBounds: CropBounds,
  sourceBounds: CropBounds,
): CropPoint {
  const preview = validateBounds(previewBounds)
  const source = validateBounds(sourceBounds)
  assertPoint(point, 'Preview point')
  return {
    x: clamp(
      source.x + (point.x - preview.x) / preview.width * source.width,
      source.x,
      right(source),
    ),
    y: clamp(
      source.y + (point.y - preview.y) / preview.height * source.height,
      source.y,
      bottom(source),
    ),
  }
}

/** Converts the selection to bounded source pixels, using fractional sampling only when an exact ratio is smaller than one ratio unit. */
export function cropRectToPixels(
  start: CropRect,
  bounds: CropBounds,
  constraint: CropConstraint = {},
): CropRect {
  const safeBounds = validatePixelBounds(bounds)
  const resolved = resolveConstraint(constraint, safeBounds)
  const safeStart = resolved.ratio
    ? ensureMinimumRatioRect(fitRectInside(validateRect(start), safeBounds), safeBounds, resolved, resolved.ratio)
    : ensureMinimumFreeRect(fitRectInside(validateRect(start), safeBounds), safeBounds, resolved)

  if (resolved.ratio) {
    const minimumUnits = Math.max(1, Math.ceil(minimumRatioUnits(resolved, resolved.ratio)))
    const maximumUnits = Math.floor(maximumRatioUnits(safeBounds, resolved.ratio))
    if (maximumUnits < minimumUnits) {
      const requestedUnits = Math.min(
        safeStart.width / resolved.ratio.width,
        safeStart.height / resolved.ratio.height,
      )
      const units = clamp(
        requestedUnits,
        minimumRatioUnits(resolved, resolved.ratio),
        maximumRatioUnits(safeBounds, resolved.ratio),
      )
      const width = units * resolved.ratio.width
      const height = units * resolved.ratio.height
      const centerX = safeStart.x + safeStart.width / 2
      const centerY = safeStart.y + safeStart.height / 2
      return {
        x: clamp(centerX - width / 2, safeBounds.x, right(safeBounds) - width),
        y: clamp(centerY - height / 2, safeBounds.y, bottom(safeBounds) - height),
        width,
        height,
      }
    }
    const requestedUnits = Math.round(Math.min(
      safeStart.width / resolved.ratio.width,
      safeStart.height / resolved.ratio.height,
    ))
    const units = clampInteger(requestedUnits, minimumUnits, maximumUnits)
    const width = units * resolved.ratio.width
    const height = units * resolved.ratio.height
    const centerX = safeStart.x + safeStart.width / 2
    const centerY = safeStart.y + safeStart.height / 2
    return {
      x: clampInteger(Math.round(centerX - width / 2), safeBounds.x, right(safeBounds) - width),
      y: clampInteger(Math.round(centerY - height / 2), safeBounds.y, bottom(safeBounds) - height),
      width,
      height,
    }
  }

  const width = clampInteger(Math.round(safeStart.width), Math.ceil(resolved.minWidth), safeBounds.width)
  const height = clampInteger(Math.round(safeStart.height), Math.ceil(resolved.minHeight), safeBounds.height)
  return {
    x: clampInteger(Math.round(safeStart.x), safeBounds.x, right(safeBounds) - width),
    y: clampInteger(Math.round(safeStart.y), safeBounds.y, bottom(safeBounds) - height),
    width,
    height,
  }
}

interface ResolvedCropConstraint {
  minWidth: number
  minHeight: number
  ratio: CropRatio | null
}

const EPSILON = 1e-9

function resizeFreeRect(
  start: CropRect,
  handle: CropHandle,
  point: CropPoint,
  bounds: CropBounds,
  constraint: ResolvedCropConstraint,
): CropRect {
  let left = start.x
  let top = start.y
  let cropRight = right(start)
  let cropBottom = bottom(start)
  if (hasWest(handle)) left = clamp(point.x, bounds.x, cropRight - constraint.minWidth)
  if (hasEast(handle)) cropRight = clamp(point.x, left + constraint.minWidth, right(bounds))
  if (hasNorth(handle)) top = clamp(point.y, bounds.y, cropBottom - constraint.minHeight)
  if (hasSouth(handle)) cropBottom = clamp(point.y, top + constraint.minHeight, bottom(bounds))
  return { x: left, y: top, width: cropRight - left, height: cropBottom - top }
}

function resizeRatioCorner(
  start: CropRect,
  handle: CropHandle,
  point: CropPoint,
  bounds: CropBounds,
  constraint: ResolvedCropConstraint,
  ratio: CropRatio,
): CropRect {
  const east = hasEast(handle)
  const south = hasSouth(handle)
  const directionX = east ? 1 : -1
  const directionY = south ? 1 : -1
  const anchor = {
    x: east ? start.x : right(start),
    y: south ? start.y : bottom(start),
  }
  const units = containedRatioUnits(
    Math.max(0, directionX * (point.x - anchor.x)),
    Math.max(0, directionY * (point.y - anchor.y)),
    ratio,
  )
  const maximumUnits = Math.min(
    (east ? right(bounds) - anchor.x : anchor.x - bounds.x) / ratio.width,
    (south ? bottom(bounds) - anchor.y : anchor.y - bounds.y) / ratio.height,
  )
  return rectFromCorner(
    anchor,
    directionX,
    directionY,
    clamp(units, minimumRatioUnits(constraint, ratio), maximumUnits),
    ratio,
  )
}

function resizeRatioHorizontalEdge(
  start: CropRect,
  handle: CropHandle,
  point: CropPoint,
  bounds: CropBounds,
  constraint: ResolvedCropConstraint,
  ratio: CropRatio,
): CropRect {
  const east = hasEast(handle)
  const direction = east ? 1 : -1
  const anchorX = east ? start.x : right(start)
  const centerY = start.y + start.height / 2
  const requestedUnits = Math.max(0, direction * (point.x - anchorX)) / ratio.width
  const maximumUnits = Math.min(
    (east ? right(bounds) - anchorX : anchorX - bounds.x) / ratio.width,
    2 * Math.min(centerY - bounds.y, bottom(bounds) - centerY) / ratio.height,
  )
  const units = clamp(requestedUnits, minimumRatioUnits(constraint, ratio), maximumUnits)
  const width = units * ratio.width
  const height = units * ratio.height
  return {
    x: east ? anchorX : anchorX - width,
    y: centerY - height / 2,
    width,
    height,
  }
}

function resizeRatioVerticalEdge(
  start: CropRect,
  handle: CropHandle,
  point: CropPoint,
  bounds: CropBounds,
  constraint: ResolvedCropConstraint,
  ratio: CropRatio,
): CropRect {
  const south = hasSouth(handle)
  const direction = south ? 1 : -1
  const anchorY = south ? start.y : bottom(start)
  const centerX = start.x + start.width / 2
  const requestedUnits = Math.max(0, direction * (point.y - anchorY)) / ratio.height
  const maximumUnits = Math.min(
    2 * Math.min(centerX - bounds.x, right(bounds) - centerX) / ratio.width,
    (south ? bottom(bounds) - anchorY : anchorY - bounds.y) / ratio.height,
  )
  const units = clamp(requestedUnits, minimumRatioUnits(constraint, ratio), maximumUnits)
  const width = units * ratio.width
  const height = units * ratio.height
  return {
    x: centerX - width / 2,
    y: south ? anchorY : anchorY - height,
    width,
    height,
  }
}

function ensureMinimumFreeRect(
  start: CropRect,
  bounds: CropBounds,
  constraint: ResolvedCropConstraint,
): CropRect {
  const width = Math.max(start.width, constraint.minWidth)
  const height = Math.max(start.height, constraint.minHeight)
  return fitRectInside({ ...start, width, height }, bounds)
}

function ensureMinimumRatioRect(
  start: CropRect,
  bounds: CropBounds,
  constraint: ResolvedCropConstraint,
  ratio: CropRatio,
): CropRect {
  const inscribed = inscribeCropRatio(start, ratio, bounds)
  const units = Math.max(
    inscribed.width / ratio.width,
    minimumRatioUnits(constraint, ratio),
  )
  const width = units * ratio.width
  const height = units * ratio.height
  const initialCenterX = inscribed.x + inscribed.width / 2
  const initialCenterY = inscribed.y + inscribed.height / 2
  const centerX = clamp(initialCenterX, bounds.x + width / 2, right(bounds) - width / 2)
  const centerY = clamp(initialCenterY, bounds.y + height / 2, bottom(bounds) - height / 2)
  return {
    x: centerX - width / 2,
    y: centerY - height / 2,
    width,
    height,
  }
}

function resolveConstraint(constraint: CropConstraint, bounds: CropBounds): ResolvedCropConstraint {
  const minWidth = positiveMinimum(constraint.minWidth ?? 1, 'minimum width')
  const minHeight = positiveMinimum(constraint.minHeight ?? 1, 'minimum height')
  if (minWidth > bounds.width || minHeight > bounds.height) {
    throw new RangeError('The crop minimum must fit inside the source bounds.')
  }
  const ratio = constraint.ratio ? normaliseRatio(constraint.ratio) : null
  if (ratio && minimumRatioUnits({ minWidth, minHeight, ratio }, ratio) > maximumRatioUnits(bounds, ratio) + EPSILON) {
    throw new RangeError('The crop ratio and minimum must fit inside the source bounds.')
  }
  return { minWidth, minHeight, ratio }
}

function normaliseRatio(ratio: CropRatio): CropRatio {
  if (!Number.isSafeInteger(ratio.width) || !Number.isSafeInteger(ratio.height) || ratio.width <= 0 || ratio.height <= 0) {
    throw new RangeError('Crop ratios must use positive integer terms.')
  }
  const divisor = greatestCommonDivisor(ratio.width, ratio.height)
  return { width: ratio.width / divisor, height: ratio.height / divisor }
}

function minimumRatioUnits(constraint: ResolvedCropConstraint, ratio: CropRatio): number {
  return Math.max(constraint.minWidth / ratio.width, constraint.minHeight / ratio.height)
}

function maximumRatioUnits(bounds: CropBounds, ratio: CropRatio): number {
  return Math.min(bounds.width / ratio.width, bounds.height / ratio.height)
}

function centeredRatioUnits(center: CropPoint, bounds: CropBounds, ratio: CropRatio): number {
  return Math.min(
    2 * Math.min(center.x - bounds.x, right(bounds) - center.x) / ratio.width,
    2 * Math.min(center.y - bounds.y, bottom(bounds) - center.y) / ratio.height,
  )
}

function containedRatioUnits(width: number, height: number, ratio: CropRatio): number {
  return Math.min(width / ratio.width, height / ratio.height)
}

function rectFromCorner(
  anchor: CropPoint,
  directionX: 1 | -1,
  directionY: 1 | -1,
  units: number,
  ratio: CropRatio,
): CropRect {
  const width = units * ratio.width
  const height = units * ratio.height
  return {
    x: directionX === 1 ? anchor.x : anchor.x - width,
    y: directionY === 1 ? anchor.y : anchor.y - height,
    width,
    height,
  }
}

function fitRectInside(rect: CropRect, bounds: CropBounds): CropRect {
  const width = Math.min(rect.width, bounds.width)
  const height = Math.min(rect.height, bounds.height)
  return {
    x: clamp(rect.x, bounds.x, right(bounds) - width),
    y: clamp(rect.y, bounds.y, bottom(bounds) - height),
    width,
    height,
  }
}

function validateRect(rect: CropRect): CropRect {
  assertPoint(rect, 'Crop origin')
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) {
    throw new RangeError('Crop dimensions must be finite and positive.')
  }
  return { ...rect }
}

function validateBounds(bounds: CropBounds): CropBounds {
  assertPoint(bounds, 'Crop bounds origin')
  if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width <= 0 || bounds.height <= 0) {
    throw new RangeError('Crop bounds must be finite and positive.')
  }
  return { ...bounds }
}

function validatePixelBounds(bounds: CropBounds): CropBounds {
  const safe = validateBounds(bounds)
  if (![safe.x, safe.y, safe.width, safe.height].every(Number.isSafeInteger)) {
    throw new RangeError('Pixel bounds must use safe integers.')
  }
  return safe
}

function clampPoint(point: CropPoint, bounds: CropRect): CropPoint {
  assertPoint(point, 'Crop point')
  return {
    x: clamp(point.x, bounds.x, right(bounds)),
    y: clamp(point.y, bounds.y, bottom(bounds)),
  }
}

function assertPoint(point: CropPoint, label: string): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new RangeError(`${label} must be finite.`)
}

function positiveMinimum(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 1) throw new RangeError(`Crop ${label} must be at least one source pixel.`)
  return value
}

function assertHandle(handle: CropHandle): void {
  if (!CROP_HANDLES.includes(handle)) throw new RangeError('Unknown crop handle.')
}

function dragDirection(value: number, point: number, lower: number, upper: number): 1 | -1 {
  if (point > value) return 1
  if (point < value) return -1
  return upper - value >= value - lower ? 1 : -1
}

function hasNorth(handle: CropHandle): boolean {
  return handle.startsWith('n')
}

function hasSouth(handle: CropHandle): boolean {
  return handle.startsWith('s')
}

function hasEast(handle: CropHandle): boolean {
  return handle.endsWith('e')
}

function hasWest(handle: CropHandle): boolean {
  return handle.endsWith('w')
}

function right(rect: CropRect): number {
  return rect.x + rect.width
}

function bottom(rect: CropRect): number {
  return rect.y + rect.height
}

function greatestCommonDivisor(first: number, second: number): number {
  let left = first
  let rightValue = second
  while (rightValue !== 0) {
    const remainder = left % rightValue
    left = rightValue
    rightValue = remainder
  }
  return left
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

function clampInteger(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, Math.trunc(value)))
}

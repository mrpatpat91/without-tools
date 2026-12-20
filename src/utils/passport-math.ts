export interface PassportTransform {
  zoom: number
  panX: number
  panY: number
  rotationDeg: number
}

export interface PassportDimensions {
  width: number
  height: number
}

export interface PassportDrawPlan {
  scale: number
  centerX: number
  centerY: number
  rotationRad: number
}

export const PASSPORT_MIN_ZOOM = 1
export const PASSPORT_DEFAULT_MAX_ZOOM = 4
export const PASSPORT_HARD_MAX_ZOOM = 8
export const PASSPORT_MIN_ROTATION = -15
export const PASSPORT_MAX_ROTATION = 15

export function computeCoverScale(image: PassportDimensions, frame: PassportDimensions): number {
  if (image.width <= 0 || image.height <= 0 || frame.width <= 0 || frame.height <= 0) return 1
  return Math.max(frame.width / image.width, frame.height / image.height)
}

export function clampZoom(zoom: number, maxZoom = PASSPORT_HARD_MAX_ZOOM): number {
  if (!Number.isFinite(zoom)) return PASSPORT_MIN_ZOOM
  return Math.min(maxZoom, Math.max(PASSPORT_MIN_ZOOM, zoom))
}

export function clampRotation(rotationDeg: number): number {
  if (!Number.isFinite(rotationDeg)) return 0
  return Math.min(PASSPORT_MAX_ROTATION, Math.max(PASSPORT_MIN_ROTATION, rotationDeg))
}

export function computePanBounds(
  image: PassportDimensions,
  frame: PassportDimensions,
  zoom: number,
): { maxPanX: number; maxPanY: number } {
  const safeZoom = clampZoom(zoom)
  const scale = computeCoverScale(image, frame) * safeZoom
  const drawnW = image.width * scale
  const drawnH = image.height * scale
  return {
    maxPanX: Math.max(0, (drawnW - frame.width) / (2 * frame.width)),
    maxPanY: Math.max(0, (drawnH - frame.height) / (2 * frame.height)),
  }
}

export function clampPassportTransform(
  transform: PassportTransform,
  image: PassportDimensions,
  frame: PassportDimensions,
): PassportTransform {
  const zoom = clampZoom(transform.zoom)
  const rotationDeg = clampRotation(transform.rotationDeg)
  const { maxPanX, maxPanY } = computePanBounds(image, frame, zoom)
  const panX = (Number.isFinite(transform.panX) ? Math.min(maxPanX, Math.max(-maxPanX, transform.panX)) : 0) || 0
  const panY = (Number.isFinite(transform.panY) ? Math.min(maxPanY, Math.max(-maxPanY, transform.panY)) : 0) || 0
  return { zoom, panX, panY, rotationDeg }
}

/**
 * Computes initial cover-fit framing biased slightly upward (y = 0.25 instead of 0.5)
 * so heads in standard portraits start nicely framed inside the biometric oval.
 */
export function createInitialPassportTransform(
  image: PassportDimensions,
  frame: PassportDimensions,
): PassportTransform {
  const { maxPanY } = computePanBounds(image, frame, PASSPORT_MIN_ZOOM)
  return clampPassportTransform(
    {
      zoom: PASSPORT_MIN_ZOOM,
      panX: 0,
      panY: maxPanY * 0.5,
      rotationDeg: 0,
    },
    image,
    frame,
  )
}

/**
 * Zooms around a normalized focal point (fx, fy) relative to frame center
 * where fx, fy are in [-0.5, 0.5].
 */
export function zoomPassportTransformAt(
  current: PassportTransform,
  nextZoom: number,
  focalX: number,
  focalY: number,
  image: PassportDimensions,
  frame: PassportDimensions,
): PassportTransform {
  const clampedZoom = clampZoom(nextZoom)
  const ratio = clampedZoom / clampZoom(current.zoom)
  const panX = focalX - (focalX - current.panX) * ratio
  const panY = focalY - (focalY - current.panY) * ratio
  return clampPassportTransform(
    {
      zoom: clampedZoom,
      panX,
      panY,
      rotationDeg: current.rotationDeg,
    },
    image,
    frame,
  )
}

export function computePassportDrawPlan(
  transform: PassportTransform,
  image: PassportDimensions,
  frame: PassportDimensions,
): PassportDrawPlan {
  const clamped = clampPassportTransform(transform, image, frame)
  const rotationRad = (clamped.rotationDeg * Math.PI) / 180
  const absCos = Math.abs(Math.cos(rotationRad))
  const absSin = Math.abs(Math.sin(rotationRad))
  const requiredWidth = frame.width * absCos + frame.height * absSin
  const requiredHeight = frame.width * absSin + frame.height * absCos
  const coverScale = rotationRad === 0
    ? computeCoverScale(image, frame)
    : Math.max(requiredWidth / image.width, requiredHeight / image.height)
  const scale = coverScale * clamped.zoom
  return {
    scale,
    centerX: frame.width / 2 + clamped.panX * frame.width,
    centerY: frame.height / 2 + clamped.panY * frame.height,
    rotationRad,
  }
}

export function renderPassportFrame(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  image: PassportDimensions,
  frame: PassportDimensions,
  transform: PassportTransform,
): void {
  const plan = computePassportDrawPlan(transform, image, frame)
  context.save()
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, frame.width, frame.height)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.translate(plan.centerX, plan.centerY)
  if (plan.rotationRad !== 0) {
    context.rotate(plan.rotationRad)
  }
  context.scale(plan.scale, plan.scale)
  context.drawImage(source, -image.width / 2, -image.height / 2, image.width, image.height)
  context.restore()
}

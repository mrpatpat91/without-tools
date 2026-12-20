export interface DocumentPoint {
  x: number
  y: number
}

export interface DocumentQuad {
  topLeft: DocumentPoint
  topRight: DocumentPoint
  bottomRight: DocumentPoint
  bottomLeft: DocumentPoint
}

export interface DocumentBounds {
  width: number
  height: number
}

const MINIMUM_AREA_FRACTION = 0.0025

export function orderDocumentCorners(points: readonly DocumentPoint[]): DocumentQuad {
  if (points.length !== 4) throw new RangeError('Exactly four document corners are required.')
  points.forEach(assertPoint)
  const unique = new Set(points.map(({ x, y }) => `${x}:${y}`))
  if (unique.size !== 4) throw new RangeError('Document corners must be distinct.')

  const centre = points.reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }), { x: 0, y: 0 })
  const clockwise = [...points].sort((left, right) => (
    Math.atan2(left.y - centre.y, left.x - centre.x) - Math.atan2(right.y - centre.y, right.x - centre.x)
  ))
  const topLeftIndex = clockwise.reduce((best, point, index) => (
    point.x + point.y < clockwise[best].x + clockwise[best].y ? index : best
  ), 0)
  const rotated = [...clockwise.slice(topLeftIndex), ...clockwise.slice(0, topLeftIndex)]
  if (cross(rotated[0], rotated[1], rotated[2]) < 0) {
    rotated.splice(1, 3, rotated[3], rotated[2], rotated[1])
  }
  const [topLeft, topRight, bottomRight, bottomLeft] = rotated
  return { topLeft, topRight, bottomRight, bottomLeft }
}

export function defaultDocumentCorners(bounds: DocumentBounds, insetFraction = 0.035): DocumentQuad {
  const safe = validateBounds(bounds)
  if (!Number.isFinite(insetFraction) || insetFraction < 0 || insetFraction >= 0.5) {
    throw new RangeError('Document inset must be between zero and one half.')
  }
  const insetX = safe.width * insetFraction
  const insetY = safe.height * insetFraction
  return {
    topLeft: { x: insetX, y: insetY },
    topRight: { x: safe.width - insetX, y: insetY },
    bottomRight: { x: safe.width - insetX, y: safe.height - insetY },
    bottomLeft: { x: insetX, y: safe.height - insetY },
  }
}

export function cloneDocumentQuad(quad: DocumentQuad): DocumentQuad {
  return {
    topLeft: { ...quad.topLeft },
    topRight: { ...quad.topRight },
    bottomRight: { ...quad.bottomRight },
    bottomLeft: { ...quad.bottomLeft },
  }
}

export function clampDocumentPoint(point: DocumentPoint, bounds: DocumentBounds): DocumentPoint {
  assertPoint(point)
  const safe = validateBounds(bounds)
  return {
    x: clamp(point.x, 0, safe.width),
    y: clamp(point.y, 0, safe.height),
  }
}

export function validateDocumentQuad(quad: DocumentQuad, bounds: DocumentBounds): DocumentQuad {
  const safe = validateBounds(bounds)
  const result = cloneDocumentQuad(quad)
  const points = quadPoints(result)
  points.forEach((point) => {
    assertPoint(point)
    if (point.x < 0 || point.y < 0 || point.x > safe.width || point.y > safe.height) {
      throw new RangeError('Document corners must stay inside the source image.')
    }
  })

  const turns = points.map((point, index) => cross(point, points[(index + 1) % 4], points[(index + 2) % 4]))
  if (turns.some((turn) => turn <= 0)) throw new RangeError('Document corners must form a convex, non-crossing shape.')
  const minimumArea = safe.width * safe.height * MINIMUM_AREA_FRACTION
  if (documentQuadArea(result) < minimumArea) throw new RangeError('The selected document area is too small.')
  const size = perspectiveOutputSize(result)
  if (size.width < 32 || size.height < 32) throw new RangeError('The selected document edges are too short.')
  return result
}

export function documentQuadArea(quad: DocumentQuad): number {
  const points = quadPoints(quad)
  return Math.abs(points.reduce((area, point, index) => {
    const next = points[(index + 1) % points.length]
    return area + point.x * next.y - next.x * point.y
  }, 0)) / 2
}

export function perspectiveOutputSize(quad: DocumentQuad): { width: number; height: number } {
  const width = Math.max(distance(quad.topLeft, quad.topRight), distance(quad.bottomLeft, quad.bottomRight))
  const height = Math.max(distance(quad.topLeft, quad.bottomLeft), distance(quad.topRight, quad.bottomRight))
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  }
}

export function quadPoints(quad: DocumentQuad): [DocumentPoint, DocumentPoint, DocumentPoint, DocumentPoint] {
  return [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft]
}

function validateBounds(bounds: DocumentBounds): DocumentBounds {
  if (!Number.isSafeInteger(bounds.width) || !Number.isSafeInteger(bounds.height) || bounds.width < 1 || bounds.height < 1) {
    throw new RangeError('Document bounds must use positive safe integer dimensions.')
  }
  return bounds
}

function assertPoint(point: DocumentPoint): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new RangeError('Document corners must use finite coordinates.')
}

function cross(first: DocumentPoint, second: DocumentPoint, third: DocumentPoint): number {
  return (second.x - first.x) * (third.y - second.y) - (second.y - first.y) * (third.x - second.x)
}

function distance(first: DocumentPoint, second: DocumentPoint): number {
  return Math.hypot(first.x - second.x, first.y - second.y)
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

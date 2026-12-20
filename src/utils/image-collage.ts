import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from './image'

export type ImageCollageMode = 'side-by-side' | 'stacked' | 'contact-sheet'

export interface ImageCollageSourceSize {
  width: number
  height: number
}

export interface ImageCollagePlacement extends ImageCollageSourceSize {
  sourceIndex: number
  x: number
  y: number
}

export interface ImageCollageLayout {
  width: number
  height: number
  columns: number
  rows: number
  scale: number
  limited: boolean
  placements: ImageCollagePlacement[]
}

export interface ImageCollageLayoutOptions {
  gap?: number
  maxEdge?: number
  maxPixels?: number
}

interface UnscaledLayout {
  width: number
  height: number
  columns: number
  rows: number
  placements: ImageCollagePlacement[]
}

export function calculateImageCollageLayout(
  sources: readonly ImageCollageSourceSize[],
  mode: ImageCollageMode,
  options: ImageCollageLayoutOptions = {},
): ImageCollageLayout {
  if (!sources.length) throw new RangeError('At least one image is required.')
  const sizes = sources.map(({ width, height }) => {
    assertPositiveFinite(width, 'width')
    assertPositiveFinite(height, 'height')
    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }
  })
  const requestedGap = options.gap ?? 24
  if (!Number.isFinite(requestedGap) || requestedGap < 0) throw new RangeError('gap must not be negative.')
  const gap = Math.round(requestedGap)
  const maxEdge = Math.floor(options.maxEdge ?? MAX_CANVAS_EDGE)
  const maxPixels = Math.floor(options.maxPixels ?? MAX_CANVAS_PIXELS)
  assertPositiveFinite(maxEdge, 'maxEdge')
  assertPositiveFinite(maxPixels, 'maxPixels')

  const original = buildLayout(sizes, mode, gap)
  let scale = Math.min(
    1,
    maxEdge / original.width,
    maxEdge / original.height,
    Math.sqrt(maxPixels / (original.width * original.height)),
  )
  assertPositiveFinite(scale, 'scale')

  let previousKey = ''
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const scaledSizes = sizes.map(({ width, height }) => ({
      width: Math.max(1, Math.floor(width * scale)),
      height: Math.max(1, Math.floor(height * scale)),
    }))
    const scaledGap = Math.floor(gap * scale)
    const layout = buildLayout(scaledSizes, mode, scaledGap)
    if (layout.width <= maxEdge && layout.height <= maxEdge && layout.width * layout.height <= maxPixels) {
      return { ...layout, scale, limited: scale < 1 - 1e-10 }
    }

    const key = `${layout.width}:${layout.height}:${scaledGap}:${scaledSizes[0]?.width}:${scaledSizes[0]?.height}`
    if (key === previousKey) break
    previousKey = key
    const correction = Math.min(
      maxEdge / layout.width,
      maxEdge / layout.height,
      Math.sqrt(maxPixels / (layout.width * layout.height)),
    )
    scale *= correction * (1 - 1e-12)
    if (!Number.isFinite(scale) || scale <= 0) break
  }
  throw new RangeError('The images cannot fit on one safe canvas.')
}

function buildLayout(
  sizes: readonly ImageCollageSourceSize[],
  mode: ImageCollageMode,
  gap: number,
): UnscaledLayout {
  let maximumWidth = 0
  let maximumHeight = 0
  for (const { width, height } of sizes) {
    maximumWidth = Math.max(maximumWidth, width)
    maximumHeight = Math.max(maximumHeight, height)
  }

  if (mode === 'side-by-side') {
    let cursor = gap
    const placements = sizes.map(({ width, height }, sourceIndex) => {
      const placement = { sourceIndex, x: cursor, y: gap + Math.floor((maximumHeight - height) / 2), width, height }
      cursor += width + gap
      return placement
    })
    return {
      width: cursor,
      height: maximumHeight + gap * 2,
      columns: sizes.length,
      rows: 1,
      placements,
    }
  }

  if (mode === 'stacked') {
    let cursor = gap
    const placements = sizes.map(({ width, height }, sourceIndex) => {
      const placement = { sourceIndex, x: gap + Math.floor((maximumWidth - width) / 2), y: cursor, width, height }
      cursor += height + gap
      return placement
    })
    return {
      width: maximumWidth + gap * 2,
      height: cursor,
      columns: 1,
      rows: sizes.length,
      placements,
    }
  }

  const columns = Math.ceil(Math.sqrt(sizes.length))
  const rows = Math.ceil(sizes.length / columns)
  const placements = sizes.map(({ width, height }, sourceIndex) => {
    const column = sourceIndex % columns
    const row = Math.floor(sourceIndex / columns)
    return {
      sourceIndex,
      x: gap + column * (maximumWidth + gap) + Math.floor((maximumWidth - width) / 2),
      y: gap + row * (maximumHeight + gap) + Math.floor((maximumHeight - height) / 2),
      width,
      height,
    }
  })
  return {
    width: gap + columns * (maximumWidth + gap),
    height: gap + rows * (maximumHeight + gap),
    columns,
    rows,
    placements,
  }
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive.`)
}

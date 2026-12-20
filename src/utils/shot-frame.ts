export type BackgroundPresetId =
  | 'ocean'
  | 'sunset'
  | 'mint'
  | 'midnight'
  | 'rose'
  | 'sand'
  | 'graphite'
  | 'transparent'

export interface BackgroundPreset {
  readonly id: BackgroundPresetId
  readonly labelDe: string
  readonly labelEn: string
  readonly stops: readonly [string, string, string] | null
  readonly angleDeg: number
}

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  {
    id: 'ocean',
    labelDe: 'Ozean',
    labelEn: 'Ocean',
    stops: ['#0f4c81', '#1b7fa8', '#4fd1c5'],
    angleDeg: 135,
  },
  {
    id: 'sunset',
    labelDe: 'Sonnenuntergang',
    labelEn: 'Sunset',
    stops: ['#ff6b6b', '#f06595', '#f59f00'],
    angleDeg: 135,
  },
  {
    id: 'mint',
    labelDe: 'Minze',
    labelEn: 'Mint',
    stops: ['#0b7285', '#20c997', '#a9e34b'],
    angleDeg: 135,
  },
  {
    id: 'midnight',
    labelDe: 'Mitternacht',
    labelEn: 'Midnight',
    stops: ['#0f172a', '#1e293b', '#4338ca'],
    angleDeg: 140,
  },
  {
    id: 'rose',
    labelDe: 'Rosé',
    labelEn: 'Rose',
    stops: ['#be185d', '#ec4899', '#fbcfe8'],
    angleDeg: 135,
  },
  {
    id: 'sand',
    labelDe: 'Sand',
    labelEn: 'Sand',
    stops: ['#d6ccc2', '#e3d5ca', '#f5ebe0'],
    angleDeg: 135,
  },
  {
    id: 'graphite',
    labelDe: 'Graphit',
    labelEn: 'Graphite',
    stops: ['#18181b', '#3f3f46', '#71717a'],
    angleDeg: 135,
  },
  {
    id: 'transparent',
    labelDe: 'Transparent',
    labelEn: 'Transparent',
    stops: null,
    angleDeg: 135,
  },
] as const

export type AspectPresetId = 'auto' | '16:9' | '4:3' | '1:1' | '9:16'

export const ASPECT_PRESETS: readonly AspectPresetId[] = ['auto', '16:9', '4:3', '1:1', '9:16'] as const

export interface NormalizedRect {
  x: number
  y: number
  width: number
  height: number
}

export interface ShotFrameOptions {
  background: BackgroundPresetId
  aspect: AspectPresetId
  padding: number
  radius: number
  windowBar: boolean
  shadow: boolean
  watermark: boolean
  blurRects: readonly NormalizedRect[]
  pixelSize?: number
}

export interface ShotFrameLayout {
  canvasWidth: number
  canvasHeight: number
  frameX: number
  frameY: number
  frameWidth: number
  frameHeight: number
  imageX: number
  imageY: number
  imageWidth: number
  imageHeight: number
  titlebarHeight: number
  padding: number
  radius: number
}

export const DEFAULT_SHOT_FRAME_OPTIONS: ShotFrameOptions = {
  background: 'ocean',
  aspect: 'auto',
  padding: 56,
  radius: 14,
  windowBar: true,
  shadow: true,
  watermark: false,
  blurRects: [],
}

const ASPECT_RATIO_VALUES: Record<Exclude<AspectPresetId, 'auto'>, number> = {
  '16:9': 16 / 9,
  '4:3': 4 / 3,
  '1:1': 1,
  '9:16': 9 / 16,
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function getBackgroundPreset(id: BackgroundPresetId): BackgroundPreset {
  return BACKGROUND_PRESETS.find((preset) => preset.id === id) ?? BACKGROUND_PRESETS[0]
}

export function normalizeBlurRect(rect: NormalizedRect): NormalizedRect | null {
  const x1 = clamp(Math.min(rect.x, rect.x + rect.width), 0, 1)
  const y1 = clamp(Math.min(rect.y, rect.y + rect.height), 0, 1)
  const x2 = clamp(Math.max(rect.x, rect.x + rect.width), 0, 1)
  const y2 = clamp(Math.max(rect.y, rect.y + rect.height), 0, 1)
  const width = x2 - x1
  const height = y2 - y1
  if (width < 0.005 || height < 0.005) return null
  return { x: x1, y: y1, width, height }
}

export function computeShotFrameLayout(
  sourceWidth: number,
  sourceHeight: number,
  options: Pick<ShotFrameOptions, 'aspect' | 'padding' | 'radius' | 'windowBar'>,
): ShotFrameLayout {
  const imageWidth = Math.max(1, Math.round(sourceWidth))
  const imageHeight = Math.max(1, Math.round(sourceHeight))
  const padding = Math.round(clamp(options.padding, 16, 128))
  const radius = Math.round(clamp(options.radius, 0, 32))
  const titlebarHeight = options.windowBar ? Math.round(clamp(imageWidth * 0.036, 28, 44)) : 0

  const frameWidth = imageWidth
  const frameHeight = imageHeight + titlebarHeight

  let canvasWidth = frameWidth + padding * 2
  let canvasHeight = frameHeight + padding * 2

  if (options.aspect !== 'auto') {
    const targetRatio = ASPECT_RATIO_VALUES[options.aspect]
    const currentRatio = canvasWidth / canvasHeight
    if (currentRatio < targetRatio) {
      canvasWidth = Math.ceil(canvasHeight * targetRatio)
    } else if (currentRatio > targetRatio) {
      canvasHeight = Math.ceil(canvasWidth / targetRatio)
    }
  }

  const frameX = Math.round((canvasWidth - frameWidth) / 2)
  const frameY = Math.round((canvasHeight - frameHeight) / 2)

  return {
    canvasWidth,
    canvasHeight,
    frameX,
    frameY,
    frameWidth,
    frameHeight,
    imageX: frameX,
    imageY: frameY + titlebarHeight,
    imageWidth,
    imageHeight,
    titlebarHeight,
    padding,
    radius,
  }
}

export function canvasPointToNormalizedImage(
  canvasX: number,
  canvasY: number,
  layout: ShotFrameLayout,
): { x: number; y: number } {
  return {
    x: clamp((canvasX - layout.imageX) / layout.imageWidth, 0, 1),
    y: clamp((canvasY - layout.imageY) / layout.imageHeight, 0, 1),
  }
}

function getSourceDimensions(source: CanvasImageSource): { width: number; height: number } {
  if ('naturalWidth' in source && typeof source.naturalWidth === 'number' && source.naturalWidth > 0) {
    return { width: source.naturalWidth, height: (source as HTMLImageElement).naturalHeight }
  }
  if ('videoWidth' in source && typeof source.videoWidth === 'number' && source.videoWidth > 0) {
    return { width: source.videoWidth, height: (source as HTMLVideoElement).videoHeight }
  }
  const width = 'width' in source && typeof source.width === 'number' ? source.width : 1
  const height = 'height' in source && typeof source.height === 'number' ? source.height : 1
  return { width: Math.max(1, width), height: Math.max(1, height) }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

function fillBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  preset: BackgroundPreset,
): void {
  if (!preset.stops) return
  const rad = (preset.angleDeg * Math.PI) / 180
  const halfW = width / 2
  const halfH = height / 2
  const dx = Math.cos(rad) * halfW
  const dy = Math.sin(rad) * halfH
  const gradient = ctx.createLinearGradient(halfW - dx, halfH - dy, halfW + dx, halfH + dy)
  gradient.addColorStop(0, preset.stops[0])
  gradient.addColorStop(0.5, preset.stops[1])
  gradient.addColorStop(1, preset.stops[2])
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)
}

function drawWindowBar(
  ctx: CanvasRenderingContext2D,
  layout: ShotFrameLayout,
): void {
  if (layout.titlebarHeight <= 0) return
  const { frameX, frameY, frameWidth, titlebarHeight } = layout
  ctx.fillStyle = '#e8e8ec'
  ctx.fillRect(frameX, frameY, frameWidth, titlebarHeight)

  ctx.fillStyle = 'rgba(0, 0, 0, 0.08)'
  ctx.fillRect(frameX, frameY + titlebarHeight - 1, frameWidth, 1)

  const dotRadius = Math.max(4.5, Math.min(6.5, titlebarHeight * 0.18))
  const dotY = frameY + titlebarHeight / 2
  const startX = frameX + Math.round(titlebarHeight * 0.55)
  const gap = Math.round(dotRadius * 3.1)
  const colors = ['#ff5f56', '#ffbd2e', '#27c93f']

  colors.forEach((color, index) => {
    ctx.beginPath()
    ctx.arc(startX + index * gap, dotY, dotRadius, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  })
}

function applyPixelateRedactions(
  ctx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  layout: ShotFrameLayout,
  blurRects: readonly NormalizedRect[],
  pixelSize?: number,
): void {
  if (blurRects.length === 0) return
  const blockSize = Math.max(6, Math.round(pixelSize ?? Math.max(10, Math.min(22, layout.imageWidth / 55))))
  const scratch = document.createElement('canvas')
  const scratchCtx = scratch.getContext('2d')
  if (!scratchCtx) return

  for (const rawRect of blurRects) {
    const rect = normalizeBlurRect(rawRect)
    if (!rect) continue

    const rx = Math.floor(rect.x * layout.imageWidth)
    const ry = Math.floor(rect.y * layout.imageHeight)
    const rw = Math.max(1, Math.ceil(rect.width * layout.imageWidth))
    const rh = Math.max(1, Math.ceil(rect.height * layout.imageHeight))

    const smallW = Math.max(1, Math.round(rw / blockSize))
    const smallH = Math.max(1, Math.round(rh / blockSize))
    scratch.width = smallW
    scratch.height = smallH

    scratchCtx.imageSmoothingEnabled = true
    scratchCtx.clearRect(0, 0, smallW, smallH)
    scratchCtx.drawImage(sourceCanvas, rx, ry, rw, rh, 0, 0, smallW, smallH)

    ctx.save()
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(scratch, 0, 0, smallW, smallH, layout.imageX + rx, layout.imageY + ry, rw, rh)
    ctx.restore()
  }

  scratch.width = 0
  scratch.height = 0
}

export function renderBeautifiedScreenshot(
  source: CanvasImageSource,
  options: ShotFrameOptions,
  targetCanvas?: HTMLCanvasElement,
): { canvas: HTMLCanvasElement; layout: ShotFrameLayout } {
  const { width: srcW, height: srcH } = getSourceDimensions(source)
  const layout = computeShotFrameLayout(srcW, srcH, options)
  const canvas = targetCanvas ?? document.createElement('canvas')
  canvas.width = layout.canvasWidth
  canvas.height = layout.canvasHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context.')
  }

  ctx.clearRect(0, 0, layout.canvasWidth, layout.canvasHeight)

  const preset = getBackgroundPreset(options.background)
  fillBackground(ctx, layout.canvasWidth, layout.canvasHeight, preset)

  if (options.shadow) {
    ctx.save()
    ctx.shadowColor = 'rgba(15, 23, 42, 0.36)'
    ctx.shadowBlur = Math.round(clamp(layout.padding * 0.85, 20, 64))
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = Math.round(clamp(layout.padding * 0.35, 10, 28))
    drawRoundedRectPath(ctx, layout.frameX, layout.frameY, layout.frameWidth, layout.frameHeight, layout.radius)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.restore()
  }

  // Draw clipped window frame + screenshot + destructive pixelation
  ctx.save()
  drawRoundedRectPath(ctx, layout.frameX, layout.frameY, layout.frameWidth, layout.frameHeight, layout.radius)
  ctx.clip()

  drawWindowBar(ctx, layout)
  ctx.drawImage(source, layout.imageX, layout.imageY, layout.imageWidth, layout.imageHeight)

  if (options.blurRects.length > 0) {
    const tempSource = document.createElement('canvas')
    tempSource.width = layout.imageWidth
    tempSource.height = layout.imageHeight
    const tempCtx = tempSource.getContext('2d')
    if (tempCtx) {
      tempCtx.drawImage(source, 0, 0, layout.imageWidth, layout.imageHeight)
      applyPixelateRedactions(ctx, tempSource, layout, options.blurRects, options.pixelSize)
    }
    tempSource.width = 0
    tempSource.height = 0
  }

  ctx.restore()

  // Subtle border stroke around frame for crispness
  ctx.save()
  drawRoundedRectPath(ctx, layout.frameX + 0.5, layout.frameY + 0.5, layout.frameWidth - 1, layout.frameHeight - 1, layout.radius)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.restore()

  if (options.watermark) {
    const label = '0 KB · without.tools'
    const fontSize = Math.round(clamp(layout.canvasWidth * 0.015, 12, 18))
    ctx.save()
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
    ctx.textAlign = 'right'
    ctx.textBaseline = 'bottom'
    const margin = Math.max(14, Math.round(layout.padding * 0.35))
    ctx.fillStyle = preset.id === 'sand' || preset.id === 'transparent'
      ? 'rgba(15, 23, 42, 0.55)'
      : 'rgba(255, 255, 255, 0.72)'
    ctx.fillText(label, layout.canvasWidth - margin, layout.canvasHeight - margin)
    ctx.restore()
  }

  return { canvas, layout }
}

export function createDemoScreenshotCanvas(locale: 'de' | 'en'): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 560
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  ctx.fillStyle = '#0f172a'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  // Sidebar
  ctx.fillStyle = '#1e293b'
  ctx.fillRect(0, 0, 220, canvas.height)

  ctx.fillStyle = '#38bdf8'
  ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  ctx.fillText('Acme Cloud', 28, 48)

  ctx.fillStyle = '#94a3b8'
  ctx.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const navItems = locale === 'en'
    ? ['Overview', 'API Keys', 'Billing', 'Audit Log', 'Team']
    : ['Übersicht', 'API-Schlüssel', 'Abrechnung', 'Audit-Log', 'Team']
  navItems.forEach((item, index) => {
    if (index === 1) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)'
      ctx.fillRect(16, 86 + index * 42 - 22, 188, 34)
      ctx.fillStyle = '#f8fafc'
    } else {
      ctx.fillStyle = '#94a3b8'
    }
    ctx.fillText(item, 28, 86 + index * 42)
  })

  // Main panel
  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  ctx.fillText(locale === 'en' ? 'Production Credentials' : 'Produktions-Zugangsdaten', 260, 56)

  ctx.fillStyle = '#94a3b8'
  ctx.font = '400 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  ctx.fillText(
    locale === 'en'
      ? 'Drag over sensitive fields below to pixelate them permanently.'
      : 'Ziehe über sensible Felder unten, um sie dauerhaft zu verpixeln.',
    260,
    84,
  )

  const cards = [
    {
      label: locale === 'en' ? 'Admin Email' : 'Admin-E-Mail',
      value: 'clara.schmidt@acme-corp.example',
    },
    {
      label: locale === 'en' ? 'Live Secret Key' : 'Live-API-Schlüssel',
      value: ['sk', 'live', '98f7a6d5c4b3a2e1f09876543210abcd'].join('_'),
    },
    {
      label: locale === 'en' ? 'Monthly Revenue (MRR)' : 'Monatsumsatz (MRR)',
      value: '€ 48.920,00 · DE89 3704 0044 0532 0130 00',
    },
  ]

  cards.forEach((card, index) => {
    const y = 124 + index * 126
    ctx.fillStyle = '#1e293b'
    ctx.fillRect(260, y, 656, 98)
    ctx.strokeStyle = '#334155'
    ctx.lineWidth = 1
    ctx.strokeRect(260.5, y + 0.5, 655, 97)

    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.fillText(card.label, 284, y + 32)

    ctx.fillStyle = '#e2e8f0'
    ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(card.value, 284, y + 68)
  })

  return canvas
}

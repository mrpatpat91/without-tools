export const MAX_CANVAS_PIXELS = 16_000_000
export const MAX_CANVAS_EDGE = 4096
export const MAX_IMAGE_SOURCE_PIXELS = 50_000_000
export const MAX_IMAGE_SOURCE_EDGE = 8192
export const MAX_IMAGE_INPUT_BYTES = 150 * 1024 * 1024

export type ImageInputFormat = 'raster' | 'avif' | 'heic'
export type ImageOversizePolicy = 'reject' | 'downscale'

export interface ImageDecodeWorkerRequest {
  bytes: ArrayBuffer
  mimeType: string
  format: ImageInputFormat
  oversizePolicy: ImageOversizePolicy
}

export type ImageDecodeWorkerErrorCode =
  | 'invalid-input'
  | 'unsupported-codec'
  | 'source-dimensions'
  | 'working-dimensions'
  | 'decode-failed'

export type ImageDecodeWorkerResponse =
  | {
    ok: true
    bitmap: ImageBitmap
    width: number
    height: number
    originalWidth: number
    originalHeight: number
  }
  | { ok: false; code: ImageDecodeWorkerErrorCode }

export interface ImageDecodePlan {
  width: number
  height: number
  wasDownscaled: boolean
}

export function hasSafeImageDimensions(width: number, height: number): boolean {
  return Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && width >= 1
    && height >= 1
    && width <= MAX_CANVAS_EDGE
    && height <= MAX_CANVAS_EDGE
    && width <= Math.floor(MAX_CANVAS_PIXELS / height)
}

export function hasSafeImageSourceDimensions(width: number, height: number): boolean {
  return Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && width >= 1
    && height >= 1
    && width <= MAX_IMAGE_SOURCE_EDGE
    && height <= MAX_IMAGE_SOURCE_EDGE
    && width <= Math.floor(MAX_IMAGE_SOURCE_PIXELS / height)
}

export function boundedImageDecodePlan(
  width: number,
  height: number,
  oversizePolicy: ImageOversizePolicy,
): ImageDecodePlan | null {
  if (!hasSafeImageSourceDimensions(width, height)) return null
  if (hasSafeImageDimensions(width, height)) return { width, height, wasDownscaled: false }
  if (oversizePolicy !== 'downscale') return null

  const scale = Math.min(
    MAX_CANVAS_EDGE / width,
    MAX_CANVAS_EDGE / height,
    Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
  )
  const targetWidth = Math.max(1, Math.floor(width * scale))
  const targetHeight = Math.max(1, Math.floor(height * scale))
  if (!hasSafeImageDimensions(targetWidth, targetHeight)) return null
  return { width: targetWidth, height: targetHeight, wasDownscaled: true }
}

export function canAttemptBrowserHeicDecode(userAgent?: string, vendor?: string): boolean {
  const ua = userAgent ?? navigatorValue('userAgent')
  const browserVendor = vendor ?? navigatorValue('vendor')
  if (!ua) return false

  // HEIC/HEIF is not decoded by WITHOUT itself. It is only attempted when
  // the browser is likely to expose Apple's local WebKit codec. Safari
  // exposes a Version/17+ token; WKWebView often exposes AppleWebKit with
  // Apple vendor but no Safari version token. Desktop Chromium/Firefox on
  // macOS can otherwise leave createImageBitmap pending until our safety
  // watchdog fires, which feels broken and misleading.
  const safariVersion = parseSafariVersion(ua)
  if (safariVersion !== null && safariVersion < 17) return false
  const hasSafariEngine = /\bAppleWebKit\//i.test(ua) && /\bSafari\//i.test(ua)
  const hasAppleWebKitEngine = /\bAppleWebKit\//i.test(ua)
  if (!hasSafariEngine && safariVersion !== null) return false
  if (!hasAppleWebKitEngine) return false
  if (/\b(?:HeadlessChrome|Chrome|Chromium|CriOS|Firefox|FxiOS|Edg|EdgiOS|OPR|Opera)\//i.test(ua)) return false
  return /Apple/i.test(browserVendor) || /\b(?:iPhone|iPad|iPod)\b/i.test(ua) || /\bMacintosh\b/i.test(ua)
}

function navigatorValue(key: 'userAgent' | 'vendor'): string {
  const navigatorRecord = globalThis.navigator as unknown as Record<string, unknown> | undefined
  const value = navigatorRecord?.[key]
  return typeof value === 'string' ? value : ''
}

function parseSafariVersion(userAgent: string): number | null {
  const match = /\bVersion\/(\d+)(?:[._]\d+)?/i.exec(userAgent)
  if (!match) return null
  const version = Number.parseInt(match[1], 10)
  return Number.isSafeInteger(version) ? version : null
}

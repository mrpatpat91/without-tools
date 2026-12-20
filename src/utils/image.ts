import {
  MAX_IMAGE_INPUT_BYTES,
  boundedImageDecodePlan,
  canAttemptBrowserHeicDecode,
  hasSafeImageSourceDimensions,
  hasSafeImageDimensions,
  type ImageDecodePlan,
  type ImageDecodeWorkerRequest,
  type ImageDecodeWorkerResponse,
  type ImageInputFormat,
  type ImageOversizePolicy,
} from './image-protocol'
import { probeImageHeaderDimensions } from './image-header'

export {
  MAX_CANVAS_EDGE,
  MAX_CANVAS_PIXELS,
  MAX_IMAGE_INPUT_BYTES,
  MAX_IMAGE_SOURCE_EDGE,
  MAX_IMAGE_SOURCE_PIXELS,
} from './image-protocol'

export interface DecodedImage {
  source: CanvasImageSource
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  wasDownscaled: boolean
  dispose: () => void
}

export type ImageDecodeErrorCode =
  | 'input-too-large'
  | 'empty-file'
  | 'unsupported-format'
  | 'unsupported-codec'
  | 'source-dimensions'
  | 'working-dimensions'
  | 'decode-failed'
  | 'worker-failed'
  | 'timed-out'

export interface ImageDecodeWorkerPort {
  onmessage: ((event: MessageEvent<ImageDecodeWorkerResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null
  postMessage(message: ImageDecodeWorkerRequest, transfer: Transferable[]): void
  terminate(): void
}

export interface ImageDecodeOptions {
  signal?: AbortSignal
  timeoutMs?: number
  maxInputBytes?: number
  oversizePolicy?: ImageOversizePolicy
  workerFactory?: () => ImageDecodeWorkerPort
}

const DEFAULT_IMAGE_DECODE_TIMEOUT_MS = 45_000

export class ImageDecodeError extends Error {
  readonly code: ImageDecodeErrorCode

  constructor(code: ImageDecodeErrorCode, format?: ImageInputFormat) {
    super(localizedImageError(code, format))
    this.code = code
    this.name = 'ImageDecodeError'
  }
}

export function isHeic(file: File): boolean {
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
}

export async function decodeImage(file: File, options: ImageDecodeOptions = {}): Promise<DecodedImage> {
  const maxInputBytes = normalizeInputLimit(options.maxInputBytes)
  if (file.size < 1) throw new ImageDecodeError('empty-file')
  if (file.size > maxInputBytes) throw new ImageDecodeError('input-too-large')
  const source = classifyImageFile(file)
  if (!source) throw new ImageDecodeError('unsupported-format')
  const bytes = await file.arrayBuffer()
  if (options.signal?.aborted) throw abortError()
  if (bytes.byteLength < 1) throw new ImageDecodeError('empty-file')
  if (bytes.byteLength > maxInputBytes) throw new ImageDecodeError('input-too-large')
  return decodeImageFromBytes(bytes, source.mimeType, source.format, options)
}

export function decodeImageFromBytes(
  bytes: ArrayBuffer,
  mimeType: string,
  format: ImageInputFormat,
  options: ImageDecodeOptions = {},
): Promise<DecodedImage> {
  const {
    signal,
    timeoutMs = DEFAULT_IMAGE_DECODE_TIMEOUT_MS,
    oversizePolicy = 'downscale',
    workerFactory = createImageDecodeWorker,
  } = options
  const maxInputBytes = normalizeInputLimit(options.maxInputBytes)
  if (signal?.aborted) return Promise.reject(abortError())
  if (bytes.byteLength < 1) return Promise.reject(new ImageDecodeError('empty-file', format))
  if (bytes.byteLength > maxInputBytes) return Promise.reject(new ImageDecodeError('input-too-large', format))
  if (format === 'heic' && canAttemptBrowserHeicDecode()) {
    return decodeHeicOnMainThread(bytes, mimeType, oversizePolicy, signal, timeoutMs)
  }

  return new Promise((resolve, reject) => {
    let worker: ImageDecodeWorkerPort
    try {
      worker = workerFactory()
    } catch {
      reject(new ImageDecodeError('worker-failed', format))
      return
    }

    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
      callback()
    }
    const abort = (): void => finish(() => reject(abortError()))

    worker.onmessage = ({ data }) => {
      if (!isImageDecodeWorkerResponse(data)) {
        closePossibleBitmap(data)
        finish(() => reject(new ImageDecodeError('worker-failed', format)))
        return
      }
      if (!data.ok) {
        const code = data.code === 'unsupported-codec'
          ? 'unsupported-codec'
          : data.code === 'source-dimensions'
            ? 'source-dimensions'
            : data.code === 'working-dimensions'
              ? 'working-dimensions'
              : data.code === 'invalid-input'
                ? 'worker-failed'
                : 'decode-failed'
        finish(() => reject(new ImageDecodeError(code, format)))
        return
      }
      if (
        data.bitmap.width !== data.width
        || data.bitmap.height !== data.height
        || !hasSafeImageDimensions(data.width, data.height)
      ) {
        data.bitmap.close()
        finish(() => reject(new ImageDecodeError('working-dimensions', format)))
        return
      }
      if (!hasSafeImageSourceDimensions(data.originalWidth, data.originalHeight)) {
        data.bitmap.close()
        finish(() => reject(new ImageDecodeError('source-dimensions', format)))
        return
      }
      finish(() => resolve({
        source: data.bitmap,
        width: data.width,
        height: data.height,
        originalWidth: data.originalWidth,
        originalHeight: data.originalHeight,
        wasDownscaled: imageDimensionsWereReduced(data),
        dispose: () => data.bitmap.close(),
      }))
    }
    worker.onerror = (event) => {
      event.preventDefault()
      finish(() => reject(new ImageDecodeError('worker-failed', format)))
    }
    worker.onmessageerror = (event) => {
      event.preventDefault()
      finish(() => reject(new ImageDecodeError('worker-failed', format)))
    }
    signal?.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => {
      finish(() => reject(new ImageDecodeError('timed-out', format)))
    }, Math.max(1, timeoutMs))

    try {
      worker.postMessage({ bytes, mimeType, format, oversizePolicy }, [bytes])
    } catch {
      finish(() => reject(new ImageDecodeError('worker-failed', format)))
    }
  })
}

export function toCanvas(image: DecodedImage, maxDimension?: number): HTMLCanvasElement {
  const scaleByDimension = maxDimension && Math.max(image.width, image.height) > maxDimension
    ? maxDimension / Math.max(image.width, image.height)
    : 1
  const targetWidth = Math.max(1, Math.round(image.width * scaleByDimension))
  const targetHeight = Math.max(1, Math.round(image.height * scaleByDimension))
  if (!hasSafeImageDimensions(targetWidth, targetHeight)) {
    throw new ImageDecodeError('working-dimensions')
  }
  const canvas = document.createElement('canvas')
  canvas.width = targetWidth
  canvas.height = targetHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Bildfläche konnte nicht angelegt werden.')
  context.drawImage(image.source, 0, 0, targetWidth, targetHeight)
  return canvas
}

export function fillJpegBackground(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Bildfläche konnte nicht gelesen werden.')
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.globalCompositeOperation = 'source-over'
}

export async function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  if (type === 'image/avif') {
    // No browser canvas encodes AVIF reliably; always use the WASM worker.
    const { encodeCanvasInWorker } = await import('./image-encode')
    return encodeCanvasInWorker(canvas, 'image/avif', quality)
  }
  try {
    return await nativeCanvasBlob(canvas, type, quality)
  } catch (error) {
    if (type !== 'image/webp') throw error
    // Safari/WebKit cannot encode WebP from canvas (it silently returns PNG).
    // Fall back to the pinned single-thread libwebp WASM encoder in a worker.
    const { encodeCanvasInWorker } = await import('./image-encode')
    return encodeCanvasInWorker(canvas, 'image/webp', quality)
  }
}

async function nativeCanvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    let settled = false
    let watchdog = 0
    const finish = (value: Blob | null): void => {
      if (settled) return
      settled = true
      window.clearTimeout(watchdog)
      resolve(value)
    }
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      window.clearTimeout(watchdog)
      reject(error)
    }
    const fallback = (): boolean => {
      if (settled) return true
      try {
        finish(dataUrlToBlob(canvas.toDataURL(type, quality)))
        return true
      } catch {
        return false
      }
    }
    watchdog = window.setTimeout(() => {
      // Safari has occasionally failed to invoke the asynchronous callback.
      // A synchronous local fallback is attempted once. If that fallback also
      // fails, the export must reject instead of leaving the caller pending
      // forever; a late toBlob callback is ignored by the settled guard.
      if (!fallback()) fail(new Error('Bild konnte nicht exportiert werden.'))
    }, 30_000)
    try {
      if (typeof canvas.toBlob !== 'function') {
        if (!fallback()) fail(new Error('Bild konnte nicht exportiert werden.'))
        return
      }
      canvas.toBlob((value) => {
        if (value) finish(value)
        else if (!fallback()) finish(null)
      }, type, quality)
    } catch (error) {
      if (!fallback()) fail(error)
    }
  })
  if (!blob || blob.size === 0) throw new Error('Bild konnte nicht exportiert werden.')
  if (blob.type && blob.type !== type) throw new Error(`Dieses Gerät kann ${type} nicht ausgeben.`)
  return blob
}

export function dataUrlToBlob(value: string): Blob {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(value)
  if (!match) throw new Error('Ungültige lokale Bilddaten.')
  const type = match[1] || 'application/octet-stream'
  const encoded = match[3]
  if (!match[2]) return new Blob([decodeURIComponent(encoded)], { type })
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type })
}

export function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return
  canvas.width = 0
  canvas.height = 0
}

function createImageDecodeWorker(): ImageDecodeWorkerPort {
  return new Worker(new URL('../workers/image-decode.worker.ts', import.meta.url), {
    type: 'module',
    name: 'without-image-decode',
  })
}

async function decodeHeicOnMainThread(
  bytes: ArrayBuffer,
  mimeType: string,
  oversizePolicy: ImageOversizePolicy,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<DecodedImage> {
  const dimensions = probeImageHeaderDimensions(new Uint8Array(bytes), mimeType, 'heic')
  if (!dimensions) throw new ImageDecodeError('decode-failed', 'heic')
  if (!hasSafeImageSourceDimensions(dimensions.width, dimensions.height)) {
    throw new ImageDecodeError('source-dimensions', 'heic')
  }

  const plan = boundedImageDecodePlan(dimensions.width, dimensions.height, oversizePolicy)
  if (!plan) throw new ImageDecodeError('working-dimensions', 'heic')

  const bitmap = await createTimedHeicImageBitmap(
    new Blob([bytes], { type: mimeType }),
    plan,
    signal,
    timeoutMs,
  )
  if (!hasSafeImageDimensions(bitmap.width, bitmap.height)) {
    bitmap.close()
    throw new ImageDecodeError('working-dimensions', 'heic')
  }

  const unchanged = bitmap.width === dimensions.width && bitmap.height === dimensions.height
  const orientationSwapped = bitmap.width === dimensions.height && bitmap.height === dimensions.width
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    originalWidth: dimensions.width,
    originalHeight: dimensions.height,
    wasDownscaled: plan.wasDownscaled || (!unchanged && !orientationSwapped),
    dispose: () => bitmap.close(),
  }
}

function createTimedHeicImageBitmap(
  blob: Blob,
  plan: ImageDecodePlan,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<ImageBitmap> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const finishResolve = (bitmap: ImageBitmap): void => {
      if (settled) {
        bitmap.close()
        return
      }
      settled = true
      cleanup()
      resolve(bitmap)
    }
    const finishReject = (error: unknown): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const abort = (): void => finishReject(abortError())
    signal?.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => {
      finishReject(new ImageDecodeError('timed-out', 'heic'))
    }, Math.max(1, timeoutMs))

    const attemptDecode = (imageOrientation: boolean): void => {
      void createImageBitmap(blob, heicBitmapOptions(plan, imageOrientation)).then(
        finishResolve,
        () => {
          if (settled) return
          if (imageOrientation) {
            attemptDecode(false)
            return
          }
          finishReject(new ImageDecodeError('unsupported-codec', 'heic'))
        },
      )
    }
    attemptDecode(true)
  })
}

function heicBitmapOptions(plan: ImageDecodePlan, imageOrientation: boolean): ImageBitmapOptions {
  const options: ImageBitmapOptions = imageOrientation ? { imageOrientation: 'from-image' } : {}
  if (plan.wasDownscaled) {
    options.resizeWidth = plan.width
    options.resizeHeight = plan.height
    options.resizeQuality = 'high'
  }
  return options
}

function classifyImageFile(file: Pick<File, 'name' | 'type'>): { format: ImageInputFormat; mimeType: string } | null {
  const type = file.type.toLowerCase().split(';', 1)[0].trim()
  const name = file.name.toLowerCase()
  if (type === 'image/svg+xml' || name.endsWith('.svg') || name.endsWith('.svgz')) return null
  if (type === 'image/avif' || name.endsWith('.avif')) return { format: 'avif', mimeType: 'image/avif' }
  if (/^image\/hei[cf]$/.test(type) || /\.hei[cf]$/.test(name)) {
    return { format: 'heic', mimeType: type === 'image/heif' ? 'image/heif' : 'image/heic' }
  }
  const knownMime = /^(?:image\/(?:bmp|gif|jpeg|png|webp))$/.test(type) ? type : ''
  if (knownMime) return { format: 'raster', mimeType: knownMime }
  if (/\.(?:bmp|gif|jpe?g|png|webp)$/.test(name)) return { format: 'raster', mimeType: extensionMimeType(name) }
  return null
}

function extensionMimeType(name: string): string {
  if (name.endsWith('.png')) return 'image/png'
  if (name.endsWith('.webp')) return 'image/webp'
  if (name.endsWith('.gif')) return 'image/gif'
  if (name.endsWith('.bmp')) return 'image/bmp'
  return 'image/jpeg'
}

function normalizeInputLimit(value: number | undefined): number {
  if (value === undefined) return MAX_IMAGE_INPUT_BYTES
  if (!Number.isSafeInteger(value) || value < 1) return MAX_IMAGE_INPUT_BYTES
  return Math.min(value, MAX_IMAGE_INPUT_BYTES)
}

function isImageDecodeWorkerResponse(value: unknown): value is ImageDecodeWorkerResponse {
  if (typeof value !== 'object' || value === null || !('ok' in value) || typeof value.ok !== 'boolean') return false
  if (!value.ok) {
    return 'code' in value && (
      value.code === 'invalid-input'
      || value.code === 'unsupported-codec'
      || value.code === 'source-dimensions'
      || value.code === 'working-dimensions'
      || value.code === 'decode-failed'
    )
  }
  return 'width' in value
    && 'height' in value
    && 'originalWidth' in value
    && 'originalHeight' in value
    && 'bitmap' in value
    && typeof value.width === 'number'
    && typeof value.height === 'number'
    && typeof value.originalWidth === 'number'
    && typeof value.originalHeight === 'number'
    && isClosableBitmap(value.bitmap)
}

function imageDimensionsWereReduced(
  value: Extract<ImageDecodeWorkerResponse, { ok: true }>,
): boolean {
  const unchanged = value.originalWidth === value.width && value.originalHeight === value.height
  const orientationSwapped = value.originalWidth === value.height && value.originalHeight === value.width
  return !unchanged && !orientationSwapped
}

function isClosableBitmap(value: unknown): value is ImageBitmap {
  return typeof value === 'object'
    && value !== null
    && 'width' in value
    && 'height' in value
    && 'close' in value
    && typeof value.width === 'number'
    && typeof value.height === 'number'
    && typeof value.close === 'function'
}

function closePossibleBitmap(value: unknown): void {
  if (typeof value !== 'object' || value === null || !('bitmap' in value)) return
  if (isClosableBitmap(value.bitmap)) value.bitmap.close()
}

function localizedImageError(code: ImageDecodeErrorCode, format?: ImageInputFormat): string {
  const english = typeof document !== 'undefined'
    && document.documentElement.lang.toLowerCase().startsWith('en')
  if (code === 'input-too-large') {
    return english
      ? 'The image file exceeds the safe local size limit.'
      : 'Die Bilddatei überschreitet das sichere lokale Größenlimit.'
  }
  if (code === 'empty-file') return english ? 'The image file is empty.' : 'Die Bilddatei ist leer.'
  if (code === 'unsupported-format') {
    return english
      ? 'This image format is not supported for secure local processing.'
      : 'Dieses Bildformat wird für die sichere lokale Verarbeitung nicht unterstützt.'
  }
  if (code === 'unsupported-codec' && format === 'heic') {
    return english
      ? 'This HEIC/HEIF file could not be decoded locally. It may be damaged, use an unsupported HEIF variant, or the device ran out of memory.'
      : 'Diese HEIC/HEIF-Datei konnte lokal nicht gelesen werden. Sie ist eventuell beschädigt, nutzt eine nicht unterstützte HEIF-Variante oder dem Gerät fehlte Speicher.'
  }
  if (code === 'source-dimensions') {
    return english
      ? 'The image exceeds the safe source limit of 8192 px per edge or 50 megapixels.'
      : 'Das Bild überschreitet die sichere Eingabegrenze von 8192 px je Kante oder 50 Megapixeln.'
  }
  if (code === 'working-dimensions') {
    return english
      ? 'This tool limits image processing to 4096 px per edge and 16 megapixels.'
      : 'Dieses Werkzeug begrenzt die Bildverarbeitung auf 4096 px je Kante und 16 Megapixel.'
  }
  if (code === 'timed-out') {
    return english
      ? 'Local image processing took too long and was stopped.'
      : 'Die lokale Bildverarbeitung dauerte zu lange und wurde beendet.'
  }
  return english
    ? 'The image could not be decoded locally.'
    : 'Das Bild konnte lokal nicht gelesen werden.'
}

function abortError(): DOMException {
  return new DOMException('Local image decoding was cancelled.', 'AbortError')
}

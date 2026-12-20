import type { PDFPageProxy } from 'pdfjs-dist'
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from './image'

const MIB = 1024 * 1024
// Pinned PDF.js 5.4.149 `AnnotationMode.DISABLE`. Keep this local so Node
// utility tests do not load the browser-only modern display bundle.
const PDF_ANNOTATION_MODE_DISABLE = 0

export const PDF_EMBEDDED_IMAGE_LIMITS = Object.freeze({
  maxInputBytes: 150 * MIB,
  maxPages: 250,
  maxPageOperators: 100_000,
  maxOperators: 250_000,
  maxImageOperations: 2_000,
  maxObjectLoads: 512,
  maxUniqueRasters: 128,
  maxImages: 100,
  maxEdge: 4_096,
  maxPixelsPerImage: 8_000_000,
  maxTotalPixels: 24_000_000,
  maxImageWorkBytes: 128 * MIB,
  maxPngBytes: 64 * MIB,
  maxTotalPngBytes: 64 * MIB,
  maxZipBytes: 65 * MIB,
  jobTimeoutMs: 300_000,
  pageTimeoutMs: 60_000,
  objectTimeoutMs: 30_000,
  outputDecodeTimeoutMs: 30_000,
  cleanupTimeoutMs: 10_000,
})

export type PdfEmbeddedImageLimitCode =
  | 'input'
  | 'operators'
  | 'objects'
  | 'unique-rasters'
  | 'images'
  | 'image-dimensions'
  | 'image-work-bytes'
  | 'total-pixels'
  | 'png-bytes'
  | 'zip-bytes'

export class PdfEmbeddedImageLimitError extends Error {
  readonly code: PdfEmbeddedImageLimitCode

  constructor(code: PdfEmbeddedImageLimitCode) {
    super('PDF embedded-image processing exceeds the safe local limit.')
    this.code = code
    this.name = 'PdfEmbeddedImageLimitError'
  }
}

export class PdfEmbeddedImageTimeoutError extends Error {
  readonly stage: string

  constructor(stage: string) {
    super(`PDF embedded-image ${stage} timed out.`)
    this.stage = stage
    this.name = 'PdfEmbeddedImageTimeoutError'
  }
}

export interface PdfRasterSearchBudget {
  operators: number
  imageOperations: number
  objectLoads: number
}

export interface PdfRasterSearchOptions {
  signal?: AbortSignal
  budget?: PdfRasterSearchBudget
  operatorTimeoutMs?: number
  objectTimeoutMs?: number
  disableAnnotations?: boolean
}

export class PdfEmbeddedImageBudget {
  uniqueRasters = 0
  images = 0
  totalPixels = 0
  totalPngBytes = 0

  consumeUniqueRaster(): void {
    if (this.uniqueRasters >= PDF_EMBEDDED_IMAGE_LIMITS.maxUniqueRasters) {
      throw new PdfEmbeddedImageLimitError('unique-rasters')
    }
    this.uniqueRasters += 1
  }

  consumeImage(width: number, height: number): void {
    const pixels = assertPdfEmbeddedImageDimensions(width, height)
    if (this.images >= PDF_EMBEDDED_IMAGE_LIMITS.maxImages) throw new PdfEmbeddedImageLimitError('images')
    if (!Number.isSafeInteger(this.totalPixels + pixels) || this.totalPixels + pixels > PDF_EMBEDDED_IMAGE_LIMITS.maxTotalPixels) {
      throw new PdfEmbeddedImageLimitError('total-pixels')
    }
    this.images += 1
    this.totalPixels += pixels
  }

  consumePng(bytes: number): void {
    if (
      !Number.isSafeInteger(bytes)
      || bytes < 1
      || bytes > PDF_EMBEDDED_IMAGE_LIMITS.maxPngBytes
      || !Number.isSafeInteger(this.totalPngBytes + bytes)
      || this.totalPngBytes + bytes > PDF_EMBEDDED_IMAGE_LIMITS.maxTotalPngBytes
    ) throw new PdfEmbeddedImageLimitError('png-bytes')
    this.totalPngBytes += bytes
  }
}

export interface PdfRasterData {
  width: number
  height: number
  kind?: number
  data: ArrayLike<number>
}

export const PDF_IMAGE_KIND = {
  grayscale1Bit: 1,
  rgb24Bit: 2,
  rgba32Bit: 3,
} as const

const PDF_IMAGE_OPERATOR = {
  xObject: 85,
  inline: 86,
  inlineGroup: 87,
  xObjectRepeat: 88,
} as const

export function assertPdfEmbeddedImageDimensions(width: number, height: number): number {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new PdfEmbeddedImageLimitError('image-dimensions')
  }
  const pixels = width * height
  if (
    !Number.isSafeInteger(pixels)
    || pixels > PDF_EMBEDDED_IMAGE_LIMITS.maxPixelsPerImage
    || width > PDF_EMBEDDED_IMAGE_LIMITS.maxEdge
    || height > PDF_EMBEDDED_IMAGE_LIMITS.maxEdge
  ) throw new PdfEmbeddedImageLimitError('image-dimensions')
  return pixels
}

export function assertPdfEmbeddedImageWorkBytes(pixels: number, sourceBytes: number): number {
  if (!Number.isSafeInteger(pixels) || pixels < 1 || !Number.isSafeInteger(sourceBytes) || sourceBytes < 0) {
    throw new PdfEmbeddedImageLimitError('image-work-bytes')
  }
  const workBytes = sourceBytes + pixels * 12
  if (!Number.isSafeInteger(workBytes) || workBytes > PDF_EMBEDDED_IMAGE_LIMITS.maxImageWorkBytes) {
    throw new PdfEmbeddedImageLimitError('image-work-bytes')
  }
  return workBytes
}

export function pdfRasterToRgba(image: PdfRasterData): Uint8ClampedArray<ArrayBuffer> {
  const { width, height } = image
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error('Ungültige Bildabmessungen.')
  }
  const pixels = width * height
  if (
    !Number.isSafeInteger(pixels)
    || pixels > MAX_CANVAS_PIXELS
    || width > MAX_CANVAS_EDGE
    || height > MAX_CANVAS_EDGE
  ) throw new Error('Bildabmessungen überschreiten das sichere Verarbeitungslimit.')
  const source = image.data

  if (image.kind === PDF_IMAGE_KIND.grayscale1Bit) {
    const stride = Math.ceil(width / 8)
    if (source.length !== stride * height) throw new Error('Ungültige Schwarz-Weiß-Bilddatenlänge.')
    const target = new Uint8ClampedArray(pixels * 4)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const byte = source[y * stride + (x >> 3)] ?? 0
        const white = (byte & (1 << (7 - (x & 7)))) !== 0
        const offset = (y * width + x) * 4
        const value = white ? 255 : 0
        target[offset] = value
        target[offset + 1] = value
        target[offset + 2] = value
        target[offset + 3] = 255
      }
    }
    return target
  }

  const channels = image.kind === PDF_IMAGE_KIND.rgba32Bit ? 4 : image.kind === PDF_IMAGE_KIND.rgb24Bit ? 3 : 0
  if (channels === 0 || source.length !== pixels * channels) throw new Error('Ungültige Rasterbilddatenlänge.')
  const target = new Uint8ClampedArray(pixels * 4)
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const sourceOffset = pixel * channels
    const targetOffset = pixel * 4
    target[targetOffset] = source[sourceOffset] ?? 0
    target[targetOffset + 1] = source[sourceOffset + 1] ?? 0
    target[targetOffset + 2] = source[sourceOffset + 2] ?? 0
    target[targetOffset + 3] = channels === 4 ? source[sourceOffset + 3] ?? 255 : 255
  }
  return target
}

export function embeddedImageFilename(pageNumber: number, imageNumber: number): string {
  return `seite-${String(Math.max(1, pageNumber)).padStart(4, '0')}-bild-${String(Math.max(1, imageNumber)).padStart(3, '0')}.png`
}

export function embeddedImagesZipFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').trim() || 'document'
  return `${base}-bilder.zip`
}

export function pdfRasterObjectReference(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const reference = (value as { ref?: unknown }).ref
  return typeof reference === 'string' && /^[1-9]\d*R(?:[1-9]\d*)?$/.test(reference) ? reference : null
}

export async function findPdfPageRasterObjects(
  page: PDFPageProxy,
  options: PdfRasterSearchOptions = {},
): Promise<unknown[]> {
  const {
    signal,
    budget = { operators: 0, imageOperations: 0, objectLoads: 0 },
    operatorTimeoutMs = PDF_EMBEDDED_IMAGE_LIMITS.pageTimeoutMs,
    objectTimeoutMs = PDF_EMBEDDED_IMAGE_LIMITS.objectTimeoutMs,
    disableAnnotations = false,
  } = options
  throwIfAborted(signal)
  const operations = await waitForPdfEmbeddedTask(disableAnnotations
    ? page.getOperatorList({ annotationMode: PDF_ANNOTATION_MODE_DISABLE })
    : page.getOperatorList(), {
    signal,
    timeoutMs: operatorTimeoutMs,
    stage: 'operator-list',
  })
  throwIfAborted(signal)
  if (!Array.isArray(operations.fnArray) || !Array.isArray(operations.argsArray)) {
    throw new PdfEmbeddedImageLimitError('operators')
  }
  if (operations.fnArray.length > PDF_EMBEDDED_IMAGE_LIMITS.maxPageOperators) {
    throw new PdfEmbeddedImageLimitError('operators')
  }
  budget.operators += operations.fnArray.length
  if (!Number.isSafeInteger(budget.operators) || budget.operators > PDF_EMBEDDED_IMAGE_LIMITS.maxOperators) {
    throw new PdfEmbeddedImageLimitError('operators')
  }
  const seenReferences = new Set<string>()
  const seenInline = new WeakSet<object>()
  const candidates: unknown[] = []

  for (let index = 0; index < operations.fnArray.length; index += 1) {
    const operation = operations.fnArray[index]
    const args = operations.argsArray[index] ?? []
    if (operation === PDF_IMAGE_OPERATOR.xObject || operation === PDF_IMAGE_OPERATOR.xObjectRepeat) {
      const reference = args[0]
      if (typeof reference !== 'string' || seenReferences.has(reference)) continue
      seenReferences.add(reference)
      consumeImageOperations(budget, 1)
      consumeObjectLoad(budget)
      candidates.push(await pageObject(page, reference, signal, objectTimeoutMs))
    } else if (operation === PDF_IMAGE_OPERATOR.inline) {
      const inline = args[0]
      if (!inline || typeof inline !== 'object' || seenInline.has(inline)) continue
      seenInline.add(inline)
      consumeImageOperations(budget, 1)
      candidates.push(inline)
    } else if (operation === PDF_IMAGE_OPERATOR.inlineGroup) {
      // PDF.js combines repeated inline images into a padded atlas plus a crop
      // map. The atlas is a renderer optimization, not one source image. Count
      // its entries against the complexity budget but never publish the atlas
      // as a misleading standalone PNG.
      const map = args[1]
      consumeImageOperations(budget, Array.isArray(map) ? Math.max(1, map.length) : 1)
    }
  }
  return candidates
}

export interface PdfEmbeddedTaskOptions<T> {
  signal?: AbortSignal
  timeoutMs: number
  stage: string
  disposeLateValue?: (value: T) => void
}

export interface PdfEmbeddedStreamReaderCleanup {
  cancel(): Promise<void>
  releaseLock(): void
}

export async function settlePdfEmbeddedReaderCancellation(
  reader: PdfEmbeddedStreamReaderCleanup,
  cancellation?: PromiseLike<unknown>,
  timeoutMs = PDF_EMBEDDED_IMAGE_LIMITS.cleanupTimeoutMs,
): Promise<void> {
  const cancelTask = Promise.resolve(cancellation ?? Promise.resolve().then(() => reader.cancel()))
    .catch(() => undefined)
  try {
    await waitForPdfEmbeddedTask(cancelTask, {
      timeoutMs,
      stage: 'stream-cleanup',
    })
  } catch {
    // A stream implementation must not keep the UI busy after the bounded
    // extraction deadline. The cancellation promise remains rejection-safe.
  }
  try {
    reader.releaseLock()
  } catch {
    // A still-pending read can retain the lock until the browser settles it.
  }
}

export function waitForPdfEmbeddedTask<T>(
  task: PromiseLike<T>,
  { signal, timeoutMs, stage, disposeLateValue }: PdfEmbeddedTaskOptions<T>,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    let settled = false
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined
    const cleanup = (): void => {
      if (timeout !== undefined) globalThis.clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }
    const abort = (): void => finish(() => reject(abortError()))
    signal?.addEventListener('abort', abort, { once: true })
    timeout = globalThis.setTimeout(() => {
      finish(() => reject(new PdfEmbeddedImageTimeoutError(stage)))
    }, safeTimeout(timeoutMs))
    Promise.resolve(task).then(
      (value) => {
        if (settled) {
          disposeLateValue?.(value)
          return
        }
        finish(() => resolve(value))
      },
      (error) => finish(() => reject(error)),
    )
  })
}

function pageObject(page: PDFPageProxy, reference: string, signal: AbortSignal | undefined, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined
    const cleanup = (): void => {
      if (timeout !== undefined) globalThis.clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
    const abort = (): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(abortError())
    }
    const done = (value: unknown): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    if (signal?.aborted) {
      abort()
      return
    }
    signal?.addEventListener('abort', abort, { once: true })
    timeout = globalThis.setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      reject(new PdfEmbeddedImageTimeoutError('object'))
    }, safeTimeout(timeoutMs))
    try {
      const objects = reference.startsWith('g_') ? page.commonObjs : page.objs
      if (objects.has(reference)) done(objects.get(reference))
      else objects.get(reference, done)
    } catch (error) {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
  })
}

function consumeImageOperations(budget: PdfRasterSearchBudget, count: number): void {
  budget.imageOperations += count
  if (!Number.isSafeInteger(budget.imageOperations) || budget.imageOperations > PDF_EMBEDDED_IMAGE_LIMITS.maxImageOperations) {
    throw new PdfEmbeddedImageLimitError('objects')
  }
}

function consumeObjectLoad(budget: PdfRasterSearchBudget): void {
  budget.objectLoads += 1
  if (!Number.isSafeInteger(budget.objectLoads) || budget.objectLoads > PDF_EMBEDDED_IMAGE_LIMITS.maxObjectLoads) {
    throw new PdfEmbeddedImageLimitError('objects')
  }
}

function safeTimeout(value: number): number {
  return Number.isSafeInteger(value) && value > 0 ? value : 1
}

function abortError(): DOMException {
  return new DOMException('Operation aborted.', 'AbortError')
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

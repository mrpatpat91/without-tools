import type { ImageEncodeWorkerResponse, WasmImageEncodeType } from './image-encode-protocol'
import { MAX_WASM_ENCODE_PIXELS } from './image-encode-protocol'

const DEFAULT_ENCODE_TIMEOUT_MS = 120_000

/**
 * Encode RGBA pixels to WebP/AVIF in a dedicated same-origin worker so large
 * encodes never freeze the page. Used for AVIF output and as Safari's WebP
 * fallback (WebKit's canvas cannot encode WebP).
 */
export function encodeImageDataInWorker(
  image: ImageData,
  type: WasmImageEncodeType,
  quality = 0.82,
  options: { lossless?: boolean; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<Blob> {
  if (image.width * image.height > MAX_WASM_ENCODE_PIXELS) {
    return Promise.reject(new Error('Image is too large for local encoding.'))
  }
  if (options.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/image-encode.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-image-encode',
    })
    let settled = false
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
      worker.terminate()
      callback()
    }
    const abort = (): void => finish(() => reject(new DOMException('Aborted', 'AbortError')))
    const timer = setTimeout(() => finish(() => reject(new Error('Local image encoding took too long.'))), options.timeoutMs ?? DEFAULT_ENCODE_TIMEOUT_MS)
    options.signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = (event: MessageEvent<ImageEncodeWorkerResponse>) => {
      const data = event.data
      if (data.ok) finish(() => resolve(new Blob([data.bytes], { type: data.type })))
      else finish(() => reject(new Error(`Local ${type} encoding failed.`)))
    }
    worker.onerror = () => finish(() => reject(new Error(`Local ${type} encoder could not start.`)))
    const pixels = new Uint8ClampedArray(image.data).buffer
    worker.postMessage({
      pixels,
      width: image.width,
      height: image.height,
      type,
      quality: Math.min(1, Math.max(0, quality)),
      lossless: options.lossless,
    }, [pixels])
  })
}

/** Read a canvas and encode it with the WASM worker. */
export function encodeCanvasInWorker(
  canvas: HTMLCanvasElement,
  type: WasmImageEncodeType,
  quality?: number,
  options: { lossless?: boolean; signal?: AbortSignal } = {},
): Promise<Blob> {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return Promise.reject(new Error('Canvas could not be read.'))
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  return encodeImageDataInWorker(image, type, quality ?? 0.82, options)
}

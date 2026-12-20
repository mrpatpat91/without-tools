import { AnnotationMode, GlobalWorkerOptions, PDFWorker, getDocument } from 'pdfjs-dist'
export { AnnotationMode }
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS, releaseCanvas } from './image'

GlobalWorkerOptions.workerSrc = workerUrl

const MAX_PDF_INPUT_BYTES = 150 * 1024 * 1024
const MAX_PDF_PAGES = 10_000
const PDF_LOAD_TIMEOUT_MS = 120_000
const PDF_WORKER_CLEANUP_TIMEOUT_MS = 10_000

export interface LoadPdfOptions {
  signal?: AbortSignal
  timeoutMs?: number
  maxPages?: number
  maxImageSize?: number
  stopAtErrors?: boolean
}

export class PdfLoadTimeoutError extends Error {
  constructor() {
    super('PDF parser timed out.')
    this.name = 'PdfLoadTimeoutError'
  }
}

export function loadPdf(data: ArrayBuffer | Uint8Array, options: LoadPdfOptions = {}): Promise<PDFDocumentProxy> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (bytes.byteLength < 5 || bytes.byteLength > MAX_PDF_INPUT_BYTES) throw new Error('PDF input exceeds the safe local limit.')
  const maxPages = Number.isSafeInteger(options.maxPages) && (options.maxPages ?? 0) > 0
    ? Math.min(options.maxPages as number, MAX_PDF_PAGES)
    : MAX_PDF_PAGES
  const timeoutMs = Number.isSafeInteger(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
    ? options.timeoutMs as number
    : PDF_LOAD_TIMEOUT_MS
  const nativeWorker = new Worker(workerUrl, { type: 'module' })
  let worker: PDFWorker
  try {
    worker = PDFWorker.create({ port: nativeWorker })
  } catch (error) {
    nativeWorker.terminate()
    throw error
  }
  let workerTerminated = false
  const terminateWorker = (): void => {
    if (workerTerminated) return
    workerTerminated = true
    worker.destroy()
    nativeWorker.terminate()
  }
  let task: ReturnType<typeof getDocument>
  try {
    task = getDocument({
      data: bytes,
      worker,
      isEvalSupported: false,
      cMapUrl: '/vendor/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
      wasmUrl: '/vendor/pdfjs/wasm/',
      iccUrl: '/vendor/pdfjs/iccs/',
      ...(Number.isSafeInteger(options.maxImageSize) && (options.maxImageSize ?? 0) > 0
        ? { maxImageSize: options.maxImageSize }
        : {}),
      ...(options.stopAtErrors === undefined ? {} : { stopAtErrors: options.stopAtErrors }),
    })
  } catch (error) {
    terminateWorker()
    throw error
  }
  const stopTask = (): void => {
    void task.destroy().catch(() => undefined)
    terminateWorker()
  }
  if (options.signal?.aborted) {
    stopTask()
    return Promise.reject(abortError())
  }
  return new Promise((resolve, reject) => {
    let settled = false
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined
    const cleanup = (): void => {
      if (timeout !== undefined) globalThis.clearTimeout(timeout)
      options.signal?.removeEventListener('abort', abort)
    }
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }
    const abort = (): void => finish(() => {
      stopTask()
      reject(abortError())
    })
    options.signal?.addEventListener('abort', abort, { once: true })
    timeout = globalThis.setTimeout(() => finish(() => {
      stopTask()
      reject(new PdfLoadTimeoutError())
    }), timeoutMs)
    task.promise.then(
      (pdf) => {
        const managedPdf = managePdfWorkerLifecycle(pdf, terminateWorker)
        if (settled) {
          void managedPdf.destroy().catch(() => undefined)
          return
        }
        if (!Number.isSafeInteger(managedPdf.numPages) || managedPdf.numPages < 1 || managedPdf.numPages > maxPages) {
          finish(() => {
            void managedPdf.destroy().catch(() => undefined)
            reject(new Error('PDF page count exceeds the safe local limit.'))
          })
          return
        }
        finish(() => resolve(managedPdf))
      },
      (error) => finish(() => {
        stopTask()
        reject(error)
      }),
    )
  })
}

function managePdfWorkerLifecycle(pdf: PDFDocumentProxy, terminateWorker: () => void): PDFDocumentProxy {
  const destroyDocument = pdf.destroy.bind(pdf)
  let teardown: Promise<void> | undefined
  Object.defineProperty(pdf, 'destroy', {
    configurable: true,
    value: (): Promise<void> => {
      teardown ??= new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (callback: () => void): void => {
          if (settled) return
          settled = true
          globalThis.clearTimeout(timeout)
          terminateWorker()
          callback()
        }
        const timeout = globalThis.setTimeout(() => finish(resolve), PDF_WORKER_CLEANUP_TIMEOUT_MS)
        Promise.resolve().then(destroyDocument).then(
          () => finish(resolve),
          (error) => finish(() => reject(error)),
        )
      })
      return teardown
    },
  })
  return pdf
}

export async function renderPdfPage(page: PDFPageProxy, maxWidth = 900, signal?: AbortSignal): Promise<HTMLCanvasElement> {
  if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
  const base = page.getViewport({ scale: 1 })
  if (base.width <= 0 || base.height <= 0) throw new Error('PDF-Seite hat ungültige Abmessungen.')
  const scale = Math.min(
    2,
    maxWidth / base.width,
    MAX_CANVAS_EDGE / base.width,
    MAX_CANVAS_EDGE / base.height,
    Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)),
  )
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(viewport.width))
  canvas.height = Math.max(1, Math.ceil(viewport.height))
  const context = canvas.getContext('2d')
  if (!context) {
    releaseCanvas(canvas)
    throw new Error('PDF-Seite konnte nicht gerendert werden.')
  }
  const renderTask = page.render({ canvas, canvasContext: context, viewport, background: '#FFFFFF' })
  const cancel = (): void => renderTask.cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    await renderTask.promise
    if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
    return canvas
  } catch (error) {
    releaseCanvas(canvas)
    if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

function abortError(): DOMException {
  return new DOMException('Operation aborted.', 'AbortError')
}

import type { NormalizedSignatureRect, SignaturePosition } from './signature-placement'
import type { PdfSignTextOverlay } from './pdf-sign-text'

export interface PdfSignWorkerRequest {
  pdf: ArrayBuffer
  signature: ArrayBuffer
  page: number
  /** Preferred preview-space placement. Legacy fields remain accepted for old callers. */
  placement?: NormalizedSignatureRect
  position?: SignaturePosition
  sizePercent?: number
  /** Optional, independent date/location labels in upright preview coordinates. */
  textOverlays?: PdfSignTextOverlay[]
}

export type PdfSignWorkerResponse =
  | { ok: true; bytes: ArrayBuffer; pageIndex: number }
  | { ok: false; code: 'invalid-input' | 'parse-failed' | 'signature-failed' | 'save-failed' }

export class PdfSignWorkerError extends Error {
  readonly code: string

  constructor(code: string) {
    super('The PDF could not be signed safely.')
    this.code = code
    this.name = 'PdfSignWorkerError'
  }
}

export function signPdfInWorker(request: PdfSignWorkerRequest, signal?: AbortSignal): Promise<{ bytes: ArrayBuffer; pageIndex: number }> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/pdf-sign.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-pdf-sign-parser',
    })
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timeout !== undefined) clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      worker.terminate()
      callback()
    }
    const abort = (): void => finish(() => reject(abortError()))
    worker.addEventListener('message', ({ data }: MessageEvent<PdfSignWorkerResponse>) => {
      if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') {
        finish(() => reject(new PdfSignWorkerError('worker-failed')))
      } else if (!data.ok) finish(() => reject(new PdfSignWorkerError(data.code)))
      else if (!(data.bytes instanceof ArrayBuffer) || !Number.isSafeInteger(data.pageIndex)) {
        finish(() => reject(new PdfSignWorkerError('worker-failed')))
      } else finish(() => resolve({ bytes: data.bytes, pageIndex: data.pageIndex }))
    }, { once: true })
    worker.addEventListener('error', (event) => {
      event.preventDefault()
      finish(() => reject(new PdfSignWorkerError('worker-failed')))
    }, { once: true })
    worker.addEventListener('messageerror', () => finish(() => reject(new PdfSignWorkerError('worker-failed'))), { once: true })
    signal?.addEventListener('abort', abort, { once: true })
    timeout = setTimeout(() => finish(() => reject(new PdfSignWorkerError('timed-out'))), 120_000)
    try { worker.postMessage(request, [request.pdf, request.signature]) }
    catch { finish(() => reject(new PdfSignWorkerError('worker-failed'))) }
  })
}

function abortError(): Error {
  const error = new Error('PDF signing was cancelled.')
  error.name = 'AbortError'
  return error
}

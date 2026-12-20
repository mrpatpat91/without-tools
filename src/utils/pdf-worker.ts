import type {
  PdfWorkerErrorCode,
  PdfWorkerErrorDetails,
  PdfWorkerProgress,
  PdfWorkerRequest,
  PdfWorkerResponse,
  PdfWorkerResultFor,
} from '../workers/pdf-lib-protocol'

export interface RunPdfWorkerOptions {
  signal?: AbortSignal
  onProgress?: (progress: PdfWorkerProgress) => void
  timeoutMs?: number
}

const DEFAULT_PDF_WORKER_TIMEOUT_MS = 5 * 60 * 1000

export class PdfWorkerError extends Error {
  readonly code: PdfWorkerErrorCode
  readonly details?: PdfWorkerErrorDetails

  constructor(code: PdfWorkerErrorCode, details?: PdfWorkerErrorDetails) {
    super(code)
    this.name = 'PdfWorkerError'
    this.code = code
    this.details = details
  }
}

export function runPdfWorker<T extends PdfWorkerRequest>(
  request: T,
  options: RunPdfWorkerOptions = {},
): Promise<PdfWorkerResultFor<T>> {
  if (options.signal?.aborted) return Promise.reject(new PdfWorkerError('aborted'))

  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('../workers/pdf-lib.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      reject(new PdfWorkerError('worker-failed'))
      return
    }

    let settled = false
    const timeoutMs = Number.isSafeInteger(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? options.timeoutMs as number
      : DEFAULT_PDF_WORKER_TIMEOUT_MS
    const timeout = globalThis.setTimeout(() => {
      finish(() => reject(new PdfWorkerError('worker-failed')))
    }, timeoutMs)
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timeout)
      options.signal?.removeEventListener('abort', handleAbort)
      worker.removeEventListener('message', handleMessage)
      worker.removeEventListener('error', handleError)
      worker.removeEventListener('messageerror', handleMessageError)
      worker.terminate()
      callback()
    }
    const handleAbort = (): void => finish(() => reject(new PdfWorkerError('aborted')))
    const handleError = (event: ErrorEvent): void => {
      event.preventDefault()
      finish(() => reject(new PdfWorkerError('worker-failed')))
    }
    const handleMessageError = (): void => finish(() => reject(new PdfWorkerError('worker-failed')))
    const handleMessage = (event: MessageEvent<PdfWorkerResponse>): void => {
      const response = event.data
      if (!response || typeof response !== 'object') {
        handleMessageError()
        return
      }
      if (response.type === 'progress') {
        options.onProgress?.(response.progress)
        return
      }
      if (response.type === 'error') {
        finish(() => reject(new PdfWorkerError(response.code, response.details)))
        return
      }
      if (response.type !== 'result' || response.result.operation !== request.operation) {
        handleMessageError()
        return
      }
      finish(() => resolve(response.result as PdfWorkerResultFor<T>))
    }

    options.signal?.addEventListener('abort', handleAbort, { once: true })
    worker.addEventListener('message', handleMessage)
    worker.addEventListener('error', handleError)
    worker.addEventListener('messageerror', handleMessageError)
    try {
      worker.postMessage(request, requestTransferables(request))
    } catch {
      finish(() => reject(new PdfWorkerError('worker-failed')))
    }
  })
}

function requestTransferables(request: PdfWorkerRequest): Transferable[] {
  return request.operation === 'merge' ? request.inputs : [request.input]
}

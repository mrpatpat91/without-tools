export interface PdfCompressImageCandidate {
  pageIndex: number
  width: number
  height: number
  jpeg: ArrayBuffer
}

export interface PdfCompressWorkerRequest {
  source: ArrayBuffer
  candidates: PdfCompressImageCandidate[]
}

export type PdfCompressWorkerResponse =
  | { ok: true; bytes: ArrayBuffer; replaced: number; matched: number }
  | { ok: false; code: 'invalid-input' | 'parse-failed' | 'save-failed' }

export class PdfCompressWorkerError extends Error {
  readonly code: string

  constructor(code: string) {
    super('The PDF image replacement could not be completed safely.')
    this.code = code
    this.name = 'PdfCompressWorkerError'
  }
}

export function replacePdfImagesInWorker(
  request: PdfCompressWorkerRequest,
  signal?: AbortSignal,
): Promise<{ bytes: ArrayBuffer; replaced: number; matched: number }> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/pdf-compress.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-pdf-compress-parser',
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
    worker.addEventListener('message', ({ data }: MessageEvent<PdfCompressWorkerResponse>) => {
      if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') {
        finish(() => reject(new PdfCompressWorkerError('worker-failed')))
      } else if (!data.ok) finish(() => reject(new PdfCompressWorkerError(data.code)))
      else if (!(data.bytes instanceof ArrayBuffer) || !Number.isSafeInteger(data.replaced) || !Number.isSafeInteger(data.matched)) {
        finish(() => reject(new PdfCompressWorkerError('worker-failed')))
      } else finish(() => resolve(data))
    }, { once: true })
    worker.addEventListener('error', (event) => {
      event.preventDefault()
      finish(() => reject(new PdfCompressWorkerError('worker-failed')))
    }, { once: true })
    worker.addEventListener('messageerror', () => finish(() => reject(new PdfCompressWorkerError('worker-failed'))), { once: true })
    signal?.addEventListener('abort', abort, { once: true })
    timeout = setTimeout(() => finish(() => reject(new PdfCompressWorkerError('timed-out'))), 180_000)
    const transfers = [request.source, ...request.candidates.map(({ jpeg }) => jpeg)]
    try { worker.postMessage(request, transfers) }
    catch { finish(() => reject(new PdfCompressWorkerError('worker-failed'))) }
  })
}

function abortError(): Error {
  const error = new Error('PDF compression was cancelled.')
  error.name = 'AbortError'
  return error
}

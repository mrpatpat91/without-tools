import qpdfWasmUrl from '../vendor/qpdf/qpdf.wasm?url'
import StructureWorker from '../workers/pdf-compress-structure.worker.ts?worker&inline'
import type {
  PdfCompressStructureRequest,
  PdfCompressStructureResponse,
} from './pdf-compress-structure-protocol'

export interface StructureOutcome {
  bytes: Uint8Array
  level: number
  replaced: number
  reached: boolean
  savedBytes: number
}

export type PdfCompressStructureErrorCode = 'worker-unavailable' | 'timeout' | 'processing-failed'

export class PdfCompressStructureError extends Error {
  readonly code: PdfCompressStructureErrorCode

  constructor(code: PdfCompressStructureErrorCode) {
    super(
      code === 'timeout'
        ? 'PDF compression timed out.'
        : code === 'worker-unavailable'
          ? 'PDF compression worker is unavailable.'
          : 'PDF compression failed.',
    )
    this.name = 'PdfCompressStructureError'
    this.code = code
  }
}

const TIMEOUT_MS = 300_000

/**
 * Lossless qpdf rewrite plus escalating image re-encoding, in a worker.
 * Resolves with the best result when compression succeeds, or rejects with
 * PdfCompressStructureError on worker/processing failure or timeout.
 */
export function compressPdfStructure(
  input: Uint8Array,
  targetBytes: number,
  signal: AbortSignal,
  onProgress?: (step: number, total: number) => void,
): Promise<StructureOutcome> {
  if (signal.aborted) return Promise.reject(abortError())
  if (typeof Worker === 'undefined') return Promise.reject(new PdfCompressStructureError('worker-unavailable'))
  return new Promise((resolve, reject) => {
    let worker: Worker
    try { worker = new StructureWorker() } catch { reject(new PdfCompressStructureError('worker-unavailable')); return }
    let timeout: ReturnType<typeof setTimeout> | undefined
    let settled = false
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timeout !== undefined) clearTimeout(timeout)
      signal.removeEventListener('abort', onAbort)
      worker.terminate()
      callback()
    }
    const onAbort = (): void => finish(() => reject(abortError()))
    signal.addEventListener('abort', onAbort, { once: true })
    worker.addEventListener('message', ({ data }: MessageEvent<PdfCompressStructureResponse>) => {
      if (data?.type === 'progress') onProgress?.(data.step, data.total)
      else if (data?.type === 'done' && data.bytes instanceof ArrayBuffer) {
        finish(() => resolve({ ...data, bytes: new Uint8Array(data.bytes) }))
      } else finish(() => reject(new PdfCompressStructureError('processing-failed')))
    })
    worker.addEventListener('error', (event) => {
      event.preventDefault()
      finish(() => reject(new PdfCompressStructureError('processing-failed')))
    })
    worker.addEventListener('messageerror', () => finish(() => reject(new PdfCompressStructureError('processing-failed'))))
    timeout = setTimeout(() => finish(() => reject(new PdfCompressStructureError('timeout'))), TIMEOUT_MS)
    const copy = input.slice().buffer as ArrayBuffer
    const request: PdfCompressStructureRequest = { input: copy, targetBytes, wasmUrl: qpdfWasmUrl }
    try { worker.postMessage(request, [copy]) } catch { finish(() => reject(new PdfCompressStructureError('processing-failed'))) }
  })
}

function abortError(): Error {
  const error = new Error('PDF compression was cancelled.')
  error.name = 'AbortError'
  return error
}

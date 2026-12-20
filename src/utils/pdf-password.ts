import qpdfWasmUrl from '../vendor/qpdf/qpdf.wasm?url'
import QpdfPasswordWorker from '../workers/qpdf-password.worker.ts?worker&inline'
import { MAX_PDF_PASSWORD_INPUT_BYTES } from './pdf-password-core'
import type {
  PdfPasswordOperation,
  PdfPasswordWorkerErrorCode,
  PdfPasswordWorkerRequest,
  PdfPasswordWorkerResponse,
} from './pdf-password-core'

export {
  MAX_PDF_PASSWORD_INPUT_BYTES,
  MAX_PDF_PASSWORD_OUTPUT_BYTES,
  MAX_PDF_PASSWORD_UTF8_BYTES,
  createEncryptionResponseFile,
  createOwnerPassword,
  createPasswordFile,
  validateKnownPdfPassword,
  validateNewPdfPassword,
} from './pdf-password-core'
export type {
  KnownPdfPasswordValidation,
  NewPdfPasswordValidation,
  PdfPasswordOperation,
  PdfPasswordWorkerErrorCode,
  PdfPasswordWorkerRequest,
  PdfPasswordWorkerResponse,
} from './pdf-password-core'

export class PdfPasswordJobError extends Error {
  readonly code: PdfPasswordWorkerErrorCode | 'aborted'

  constructor(code: PdfPasswordWorkerErrorCode | 'aborted') {
    super(code)
    this.name = 'PdfPasswordJobError'
    this.code = code
  }
}

export interface PdfPasswordJob {
  cancel(): void
  promise: Promise<Uint8Array>
}

const PDF_PASSWORD_JOB_TIMEOUT_MS = 120_000

export function startPdfPasswordJob(
  input: ArrayBuffer,
  operation: PdfPasswordOperation,
  password: string,
): PdfPasswordJob {
  if (input.byteLength < 8 || input.byteLength > MAX_PDF_PASSWORD_INPUT_BYTES) {
    const code = input.byteLength > MAX_PDF_PASSWORD_INPUT_BYTES ? 'input-too-large' : 'processing-failed'
    const promise = Promise.reject<Uint8Array>(new PdfPasswordJobError(code))
    return { promise, cancel() {} }
  }
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
    const promise = Promise.reject<Uint8Array>(new PdfPasswordJobError('wasm-unavailable'))
    return { promise, cancel() {} }
  }

  let worker: Worker
  try {
    worker = new QpdfPasswordWorker()
  } catch {
    const promise = Promise.reject<Uint8Array>(new PdfPasswordJobError('wasm-unavailable'))
    return { promise, cancel() {} }
  }
  let settled = false
  let rejectPromise: ((error: PdfPasswordJobError) => void) | null = null
  let timeout: ReturnType<typeof setTimeout> | undefined

  const finish = (callback: () => void): void => {
    if (settled) return
    settled = true
    if (timeout !== undefined) clearTimeout(timeout)
    worker.terminate()
    callback()
  }

  const promise = new Promise<Uint8Array>((resolve, reject) => {
    rejectPromise = reject
    worker.addEventListener('message', ({ data }: MessageEvent<PdfPasswordWorkerResponse>) => {
      if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') {
        finish(() => reject(new PdfPasswordJobError('worker-error')))
      } else if (data.ok && data.output instanceof ArrayBuffer) {
        finish(() => resolve(new Uint8Array(data.output)))
      } else if (data.ok) {
        finish(() => reject(new PdfPasswordJobError('worker-error')))
      } else {
        finish(() => reject(new PdfPasswordJobError(data.code)))
      }
    })

    worker.addEventListener('error', () => {
      finish(() => reject(new PdfPasswordJobError('worker-error')))
    })

    worker.addEventListener('messageerror', () => {
      finish(() => reject(new PdfPasswordJobError('worker-error')))
    })

    timeout = setTimeout(() => {
      finish(() => reject(new PdfPasswordJobError('worker-error')))
    }, PDF_PASSWORD_JOB_TIMEOUT_MS)

    const request: PdfPasswordWorkerRequest = { input, operation, password, wasmUrl: qpdfWasmUrl }
    try {
      worker.postMessage(request, [input])
    } catch {
      finish(() => reject(new PdfPasswordJobError('worker-error')))
    }
  })

  return {
    promise,
    cancel() {
      finish(() => rejectPromise?.(new PdfPasswordJobError('aborted')))
    },
  }
}

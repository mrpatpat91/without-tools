export interface ExifSummary {
  hasMetadata: boolean
  captured?: string
  modified?: string
  camera?: string
  lens?: string
  aperture?: string
  exposure?: string
  iso?: string
  focalLength?: string
  dimensions?: string
  software?: string
  author?: string
  copyright?: string
  location?: string
}

export interface ExifWorkerRequest {
  bytes: ArrayBuffer
}

export type ExifWorkerErrorCode = 'invalid-input' | 'parse-failed'

export type ExifWorkerResponse =
  | { ok: true; summary: ExifSummary }
  | { ok: false; code: ExifWorkerErrorCode }

type ExifReaderErrorCode = ExifWorkerErrorCode | 'worker-failed' | 'timed-out'

export interface ExifWorkerPort {
  onmessage: ((event: MessageEvent<ExifWorkerResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null
  postMessage(message: ExifWorkerRequest, transfer: Transferable[]): void
  terminate(): void
}

export interface ExifWorkerOptions {
  signal?: AbortSignal
  timeoutMs?: number
  workerFactory?: () => ExifWorkerPort
}

const DEFAULT_TIMEOUT_MS = 30_000

export class ExifReaderError extends Error {
  readonly code: ExifReaderErrorCode

  constructor(code: ExifReaderErrorCode) {
    super('EXIF metadata could not be read.')
    this.code = code
    this.name = 'ExifReaderError'
  }
}

export async function readExifSummary(file: Blob, options: ExifWorkerOptions = {}): Promise<ExifSummary> {
  const bytes = await file.arrayBuffer()
  if (options.signal?.aborted) throw abortError()
  return readExifSummaryFromBytes(bytes, options)
}

export function readExifSummaryFromBytes(
  bytes: ArrayBuffer,
  options: ExifWorkerOptions = {},
): Promise<ExifSummary> {
  const { signal, timeoutMs = DEFAULT_TIMEOUT_MS, workerFactory = createExifWorker } = options
  if (signal?.aborted) return Promise.reject(abortError())

  return new Promise((resolve, reject) => {
    let worker: ExifWorkerPort
    try {
      worker = workerFactory()
    } catch {
      reject(new ExifReaderError('worker-failed'))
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
      if (!isExifWorkerResponse(data)) {
        finish(() => reject(new ExifReaderError('worker-failed')))
        return
      }
      if (data.ok) finish(() => resolve(data.summary))
      else finish(() => reject(new ExifReaderError(data.code)))
    }
    worker.onerror = (event) => {
      event.preventDefault()
      finish(() => reject(new ExifReaderError('worker-failed')))
    }
    worker.onmessageerror = (event) => {
      event.preventDefault()
      finish(() => reject(new ExifReaderError('worker-failed')))
    }
    signal?.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => {
      finish(() => reject(new ExifReaderError('timed-out')))
    }, Math.max(1, timeoutMs))

    try {
      worker.postMessage({ bytes }, [bytes])
    } catch {
      finish(() => reject(new ExifReaderError('worker-failed')))
    }
  })
}

function createExifWorker(): ExifWorkerPort {
  return new Worker(new URL('../workers/exif.worker.ts', import.meta.url), {
    type: 'module',
    name: 'without-exif',
  })
}

function isExifWorkerResponse(value: unknown): value is ExifWorkerResponse {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return false
  if (!value.ok) return value.code === 'invalid-input' || value.code === 'parse-failed'
  return isExifSummary(value.summary)
}

function isExifSummary(value: unknown): value is ExifSummary {
  if (!isRecord(value) || typeof value.hasMetadata !== 'boolean') return false
  return [
    'captured',
    'modified',
    'camera',
    'lens',
    'aperture',
    'exposure',
    'iso',
    'focalLength',
    'dimensions',
    'software',
    'author',
    'copyright',
    'location',
  ].every((key) => value[key] === undefined || typeof value[key] === 'string')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function abortError(): DOMException {
  return new DOMException('EXIF reading was cancelled.', 'AbortError')
}

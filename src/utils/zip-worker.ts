export interface ZipWorkerEntry {
  name: string
  data: ArrayBuffer
}

export interface ZipWorkerPackLimits {
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
  maxArchiveBytes: number
  store?: boolean
}

export type ZipWorkerRequest =
  | { operation: 'pack'; entries: ZipWorkerEntry[]; limits?: ZipWorkerPackLimits }
  | { operation: 'unpack'; archive: ArrayBuffer }

export type ZipWorkerResponse =
  | { ok: true; operation: 'pack'; archive: ArrayBuffer }
  | { ok: true; operation: 'unpack'; entries: ZipWorkerEntry[] }
  | { ok: false; code: 'invalid-input' | 'unsafe-archive' | 'processing-failed' }

export class ZipWorkerError extends Error {
  readonly code: 'invalid-input' | 'unsafe-archive' | 'processing-failed' | 'worker-failed' | 'timed-out'

  constructor(code: 'invalid-input' | 'unsafe-archive' | 'processing-failed' | 'worker-failed' | 'timed-out') {
    super('ZIP processing failed.')
    this.code = code
    this.name = 'ZipWorkerError'
  }
}

export function processZipInWorker(request: ZipWorkerRequest, signal?: AbortSignal): Promise<ZipWorkerResponse> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/zip.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-zip-parser',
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
    timeout = setTimeout(() => finish(() => reject(new ZipWorkerError('timed-out'))), 120_000)
    const abort = (): void => finish(() => reject(abortError()))
    worker.addEventListener('message', ({ data }: MessageEvent<ZipWorkerResponse>) => {
      if (!isZipWorkerResponse(data, request)) finish(() => reject(new ZipWorkerError('worker-failed')))
      else finish(() => resolve(data))
    }, { once: true })
    worker.addEventListener('error', (event) => {
      event.preventDefault()
      finish(() => reject(new ZipWorkerError('worker-failed')))
    }, { once: true })
    worker.addEventListener('messageerror', () => finish(() => reject(new ZipWorkerError('worker-failed'))), { once: true })
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const transfers = request.operation === 'pack'
        ? request.entries.map(({ data }) => data)
        : [request.archive]
      worker.postMessage(request, transfers)
    } catch {
      finish(() => reject(new ZipWorkerError('worker-failed')))
    }
  })
}

function isZipWorkerResponse(value: unknown, request: ZipWorkerRequest): value is ZipWorkerResponse {
  if (!value || typeof value !== 'object' || !('ok' in value) || typeof value.ok !== 'boolean') return false
  if (!value.ok) return 'code' in value && ['invalid-input', 'unsafe-archive', 'processing-failed'].includes(String(value.code))
  if (!('operation' in value)) return false
  const packLimits = request.operation === 'pack' ? request.limits : undefined
  return value.operation === 'pack'
    ? 'archive' in value
      && value.archive instanceof ArrayBuffer
      && (!packLimits || value.archive.byteLength <= packLimits.maxArchiveBytes)
    : value.operation === 'unpack' && 'entries' in value && Array.isArray(value.entries)
}

function abortError(): Error {
  const error = new Error('ZIP processing was cancelled.')
  error.name = 'AbortError'
  return error
}

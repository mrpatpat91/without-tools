import {
  InvalidExpectedHashError,
  bytesToHex,
  constantTimeishEqual,
  normalizeExpectedHash,
} from '../../../packages/core/hash/index'
import { HASH_CHUNK_BYTES, type HashWorkerRequest, type HashWorkerResponse } from '../../workers/hash-protocol'

export interface StreamedHashMetadata {
  algorithm: 'SHA-256'
  inputBytes: number
  hex: string
  matches: boolean | null
}

export interface StreamedHashResult {
  data: Uint8Array
  meta: StreamedHashMetadata
}

export interface HashFileProgress {
  processedBytes: number
  totalBytes: number
}

export interface HashFileOptions {
  expectedHash?: string
  signal?: AbortSignal
  onProgress?: (progress: HashFileProgress) => void
  workerFactory?: () => HashWorkerPort
}

export interface HashWorkerPort {
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void
  addEventListener(type: 'error' | 'messageerror', listener: (event: Event) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void
  removeEventListener(type: 'error' | 'messageerror', listener: (event: Event) => void): void
  postMessage(message: HashWorkerRequest): void
  terminate(): void
}

export class HashWorkerError extends Error {
  readonly code: 'aborted' | 'invalid-input' | 'invalid-stream' | 'unsafe-size' | 'worker-failed'

  constructor(code: HashWorkerError['code']) {
    super(hashWorkerErrorMessage(code))
    this.name = 'HashWorkerError'
    this.code = code
  }
}

let nextOperationNumber = 0

export function supportsWebHashRuntime(): boolean {
  return typeof Worker === 'function'
    && typeof File === 'function'
    && typeof Blob === 'function'
    && typeof Blob.prototype.arrayBuffer === 'function'
    && typeof Blob.prototype.slice === 'function'
}

/**
 * Computes SHA-256 in a dedicated worker. Only one fixed-size file slice is
 * materialized at a time; the selected file never leaves the local browser.
 */
export function hashFileInWorker(file: File, options: HashFileOptions = {}): Promise<StreamedHashResult> {
  if (!(file instanceof File)) return Promise.reject(new HashWorkerError('invalid-input'))
  if (!Number.isSafeInteger(file.size) || file.size < 0) return Promise.reject(new HashWorkerError('unsafe-size'))

  const expectedHash = normalizeExpectedHash(options.expectedHash ?? '')
  if (expectedHash && !/^[a-f0-9]{64}$/.test(expectedHash)) {
    return Promise.reject(new InvalidExpectedHashError())
  }
  if (options.signal?.aborted) return Promise.reject(abortError())

  return new Promise((resolve, reject) => {
    let worker: HashWorkerPort
    try {
      worker = options.workerFactory?.() ?? createHashWorker()
    } catch {
      reject(new HashWorkerError('worker-failed'))
      return
    }

    const operationID = nextOperationID()
    let settled = false
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', handleAbort)
      worker.removeEventListener('message', handleMessage)
      worker.removeEventListener('error', handleWorkerError)
      worker.removeEventListener('messageerror', handleWorkerError)
      worker.terminate()
      callback()
    }
    const handleAbort = (): void => finish(() => reject(abortError()))
    const handleWorkerError = (event: Event): void => {
      event.preventDefault()
      finish(() => reject(new HashWorkerError('worker-failed')))
    }
    const handleMessage = (event: MessageEvent<unknown>): void => {
      const response = event.data
      if (!isHashWorkerResponse(response) || response.operationID !== operationID) {
        finish(() => reject(new HashWorkerError('worker-failed')))
        return
      }
      if (response.type === 'progress') {
        if (response.totalBytes !== file.size || !isValidProgress(response)) {
          finish(() => reject(new HashWorkerError('invalid-stream')))
          return
        }
        try {
          options.onProgress?.({ processedBytes: response.processedBytes, totalBytes: response.totalBytes })
        } catch (error) {
          finish(() => reject(error))
        }
        return
      }
      if (response.type === 'error') {
        finish(() => reject(new HashWorkerError(response.code)))
        return
      }
      if (response.inputBytes !== file.size || !(response.digest instanceof ArrayBuffer) || response.digest.byteLength !== 32) {
        finish(() => reject(new HashWorkerError('invalid-stream')))
        return
      }
      const data = new Uint8Array(response.digest).slice()
      const hex = bytesToHex(data)
      finish(() => resolve({
        data,
        meta: {
          algorithm: 'SHA-256',
          inputBytes: response.inputBytes,
          hex,
          matches: expectedHash ? constantTimeishEqual(hex, expectedHash) : null,
        },
      }))
    }

    options.signal?.addEventListener('abort', handleAbort, { once: true })
    worker.addEventListener('message', handleMessage)
    worker.addEventListener('error', handleWorkerError)
    worker.addEventListener('messageerror', handleWorkerError)
    try {
      worker.postMessage({ type: 'hash', operationID, file, chunkBytes: HASH_CHUNK_BYTES })
    } catch {
      finish(() => reject(new HashWorkerError('worker-failed')))
    }
  })
}

function createHashWorker(): HashWorkerPort {
  return new Worker(new URL('../../workers/hash.worker.ts', import.meta.url), {
    type: 'module',
    name: 'without-sha256',
  }) as unknown as HashWorkerPort
}

function nextOperationID(): string {
  nextOperationNumber = nextOperationNumber >= Number.MAX_SAFE_INTEGER ? 1 : nextOperationNumber + 1
  return `sha256-${nextOperationNumber}`
}

function isHashWorkerResponse(value: unknown): value is HashWorkerResponse {
  if (!value || typeof value !== 'object' || !('type' in value) || !('operationID' in value)) return false
  if (typeof value.operationID !== 'string' || !value.operationID) return false
  if (value.type === 'progress') {
    return 'processedBytes' in value
      && 'totalBytes' in value
      && Number.isSafeInteger(value.processedBytes)
      && Number.isSafeInteger(value.totalBytes)
  }
  if (value.type === 'result') {
    return 'digest' in value
      && 'inputBytes' in value
      && value.digest instanceof ArrayBuffer
      && Number.isSafeInteger(value.inputBytes)
  }
  return value.type === 'error'
    && 'code' in value
    && (value.code === 'invalid-input' || value.code === 'invalid-stream' || value.code === 'unsafe-size')
}

function isValidProgress(progress: Extract<HashWorkerResponse, { type: 'progress' }>): boolean {
  return progress.processedBytes >= 0
    && progress.totalBytes >= 0
    && progress.processedBytes <= progress.totalBytes
}

function hashWorkerErrorMessage(code: HashWorkerError['code']): string {
  switch (code) {
  case 'aborted': return 'SHA-256 calculation was cancelled.'
  case 'unsafe-size': return 'The file size cannot be represented safely by this browser.'
  case 'invalid-input': return 'The selected file is not available for local hashing.'
  case 'invalid-stream': return 'The file could not be read as a complete local stream.'
  case 'worker-failed': return 'The local SHA-256 worker is unavailable.'
  }
}

function abortError(): HashWorkerError {
  return new HashWorkerError('aborted')
}

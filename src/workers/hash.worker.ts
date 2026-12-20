/// <reference lib="webworker" />

import { IncrementalSha256, HashStreamError, hashChunkSource } from '../../packages/core/hash/index'
import {
  HASH_CHUNK_BYTES,
  type HashWorkerRequest,
  type HashWorkerResponse,
} from './hash-protocol'
import { shouldReportHashProgress } from './hash-progress'

const scope = self as DedicatedWorkerGlobalScope

scope.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
  void processRequest(data)
})

scope.addEventListener('messageerror', () => {
  // A malformed message has no trustworthy operation id to report. The caller
  // treats message deserialization failure as a local worker failure and tears
  // the worker down.
})

async function processRequest(value: unknown): Promise<void> {
  if (!isHashWorkerRequest(value)) return
  const request = value
  let reportedBytes = 0
  let reportedProgress = false
  const reportProgress = (processedBytes: number, totalBytes: number): void => {
    reportedBytes = processedBytes
    reportedProgress = true
    scope.postMessage({
      type: 'progress',
      operationID: request.operationID,
      processedBytes,
      totalBytes,
    } satisfies HashWorkerResponse)
  }
  try {
    const result = await hashChunkSource(
      {
        size: request.file.size,
        read: async (start, end) => new Uint8Array(await request.file.slice(start, end).arrayBuffer()),
      },
      new IncrementalSha256(),
      {
        chunkBytes: HASH_CHUNK_BYTES,
        onProgress: (processedBytes, totalBytes) => {
          if (shouldReportHashProgress(reportedBytes, processedBytes, totalBytes)) {
            reportProgress(processedBytes, totalBytes)
          }
        },
      },
    )
    if (!reportedProgress || reportedBytes !== result.inputBytes) {
      reportProgress(result.inputBytes, request.file.size)
    }
    if (result.digest.byteLength !== 32) {
      postError(request.operationID, 'invalid-stream')
      return
    }
    const digest = ownedBuffer(result.digest)
    scope.postMessage({
      type: 'result',
      operationID: request.operationID,
      digest,
      inputBytes: result.inputBytes,
    } satisfies HashWorkerResponse, [digest])
  } catch (error) {
    postError(
      request.operationID,
      error instanceof HashStreamError && error.code === 'unsafe-size' ? 'unsafe-size' : 'invalid-stream',
    )
  }
}

function isHashWorkerRequest(value: unknown): value is HashWorkerRequest {
  if (!value || typeof value !== 'object') return false
  if (!('type' in value) || value.type !== 'hash') return false
  if (!('operationID' in value) || typeof value.operationID !== 'string' || !value.operationID) return false
  if (!('file' in value) || !(value.file instanceof File)) return false
  return 'chunkBytes' in value && value.chunkBytes === HASH_CHUNK_BYTES
}

function postError(operationID: string, code: Extract<HashWorkerResponse, { type: 'error' }>['code']): void {
  scope.postMessage({ type: 'error', operationID, code } satisfies HashWorkerResponse)
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export {}

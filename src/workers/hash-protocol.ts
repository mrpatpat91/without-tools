export const HASH_CHUNK_BYTES = 1_048_576

export interface HashWorkerRequest {
  type: 'hash'
  operationID: string
  file: File
  chunkBytes: number
}

export type HashWorkerResponse =
  | {
    type: 'progress'
    operationID: string
    processedBytes: number
    totalBytes: number
  }
  | {
    type: 'result'
    operationID: string
    digest: ArrayBuffer
    inputBytes: number
  }
  | {
    type: 'error'
    operationID: string
    code: 'invalid-input' | 'invalid-stream' | 'unsafe-size'
  }

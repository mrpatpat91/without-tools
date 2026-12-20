import type { PdfMergePageSize } from '../utils/pdf-merge-normalize'
import type { NormalizedPdfMetadataFields } from '../utils/pdf-metadata'
import type { PdfPageEdit } from '../utils/pdf-page-plan'
import type {
  PdfPageNumberLocale,
  PdfPageNumberPosition,
  PdfPageNumberStyle,
} from '../utils/pdf-numbers'
import type { PdfWatermarkPosition } from '../utils/pdf-watermark'

export type PdfWorkerErrorCode =
  | 'aborted'
  | 'encrypted-pdf'
  | 'empty-pdf'
  | 'invalid-options'
  | 'limits-exceeded'
  | 'operation-failed'
  | 'range-empty'
  | 'range-invalid-format'
  | 'range-invalid-page'
  | 'range-out-of-bounds'
  | 'range-reversed'
  | 'unsupported-text'
  | 'worker-failed'

export interface PdfWorkerErrorDetails {
  pageCount?: number
}

export interface PdfWorkerProgress {
  completed: number
  total: number
}

export interface PdfMergeRequest {
  operation: 'merge'
  inputs: ArrayBuffer[]
  options?: {
    pageSize?: PdfMergePageSize
  }
}

export interface PdfSplitRequest {
  operation: 'split'
  input: ArrayBuffer
  options: {
    mode: 'each' | 'ranges' | 'chunk100'
    range: string
  }
}

export interface PdfExtractRequest {
  operation: 'extract'
  input: ArrayBuffer
  options: {
    range: string
  }
}

export interface PdfMetadataReadRequest {
  operation: 'metadata-read'
  input: ArrayBuffer
}

export interface PdfMetadataWriteRequest {
  operation: 'metadata-write'
  input: ArrayBuffer
  options: {
    fields: NormalizedPdfMetadataFields
    removeAll: boolean
  }
}

export interface PdfNumberPagesRequest {
  operation: 'number-pages'
  input: ArrayBuffer
  options: {
    position: PdfPageNumberPosition
    style: PdfPageNumberStyle
    startNumber: number
    locale: PdfPageNumberLocale
  }
}

export interface PdfWatermarkRequest {
  operation: 'watermark'
  input: ArrayBuffer
  options: {
    text: string
    position: PdfWatermarkPosition
    opacity: number
  }
}

export interface PdfWritePagesRequest {
  operation: 'write-pages'
  input: ArrayBuffer
  options: {
    plan: PdfPageEdit[]
  }
}

export type PdfWorkerRequest =
  | PdfMergeRequest
  | PdfSplitRequest
  | PdfExtractRequest
  | PdfMetadataReadRequest
  | PdfMetadataWriteRequest
  | PdfNumberPagesRequest
  | PdfWatermarkRequest
  | PdfWritePagesRequest

export interface PdfBinaryResult {
  data: ArrayBuffer
  pageCount: number
}

export interface PdfMergeResult extends PdfBinaryResult {
  operation: 'merge'
  normalizedCount?: number
}

export interface PdfSplitOutput {
  data: ArrayBuffer
  first: number
  last: number
  pageCount: number
}

export interface PdfSplitResult {
  operation: 'split'
  outputs: PdfSplitOutput[]
  sourcePageCount: number
}

export interface PdfExtractResult extends PdfBinaryResult {
  operation: 'extract'
}

export interface PdfMetadataReadResult {
  operation: 'metadata-read'
  fields: {
    title: string
    author: string
    subject: string
    keywords: string
  }
}

export interface PdfMetadataWriteResult extends PdfBinaryResult {
  operation: 'metadata-write'
}

export interface PdfNumberPagesResult extends PdfBinaryResult {
  operation: 'number-pages'
}

export interface PdfWatermarkResult extends PdfBinaryResult {
  operation: 'watermark'
}

export interface PdfWritePagesResult extends PdfBinaryResult {
  operation: 'write-pages'
}

export type PdfWorkerResult =
  | PdfMergeResult
  | PdfSplitResult
  | PdfExtractResult
  | PdfMetadataReadResult
  | PdfMetadataWriteResult
  | PdfNumberPagesResult
  | PdfWatermarkResult
  | PdfWritePagesResult

export type PdfWorkerResultFor<T extends PdfWorkerRequest> = Extract<PdfWorkerResult, {
  operation: T['operation']
}>

export type PdfWorkerResponse =
  | { type: 'progress'; progress: PdfWorkerProgress }
  | { type: 'result'; result: PdfWorkerResult }
  | { type: 'error'; code: PdfWorkerErrorCode; details?: PdfWorkerErrorDetails }

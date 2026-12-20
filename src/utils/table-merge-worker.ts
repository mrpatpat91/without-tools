import type { OfficeDelimiter } from './office-decode'
import type { TableMergeFileFormat, TableMergeMode } from './table-merge'
import { TABLE_MERGE_LIMITS, type TableMergeInputErrorCode } from './table-merge-file'
import TableMergeWorker from '../workers/table-merge.worker.ts?worker&inline'

export interface TableMergeWorkerFile {
  format: TableMergeFileFormat
  bytes: ArrayBuffer
}

export interface TableMergePreviewData {
  columns: string[]
  rows: string[][]
  rowCount: number
}

export type TableMergeWorkerErrorCode = TableMergeInputErrorCode
  | 'not-loaded'
  | 'invalid-key'
  | 'export-too-large'
  | 'worker-failed'
  | 'timed-out'

type TableMergeWorkerRequest =
  | { id: number; operation: 'load'; files: TableMergeWorkerFile[]; fallbackHeader: string; delimiter?: OfficeDelimiter }
  | { id: number; operation: 'plan'; mode: TableMergeMode; keyColumn?: string }
  | { id: number; operation: 'export'; format?: 'csv' | 'xlsx' }

type TableMergeWorkerResponse =
  | { id: number; ok: true; operation: 'load'; commonColumns: string[]; inputRowCount: number }
  | { id: number; ok: true; operation: 'plan'; preview: TableMergePreviewData }
  | { id: number; ok: true; operation: 'export'; bytes: ArrayBuffer }
  | { id: number; ok: false; code: Exclude<TableMergeWorkerErrorCode, 'timed-out'>; fileIndex?: number }

export class TableMergeWorkerError extends Error {
  readonly code: TableMergeWorkerErrorCode
  readonly fileIndex?: number

  constructor(code: TableMergeWorkerErrorCode, fileIndex?: number) {
    super('The tables could not be merged safely.')
    this.name = 'TableMergeWorkerError'
    this.code = code
    this.fileIndex = fileIndex
  }
}

export class TableMergeWorkerClient {
  private readonly worker: Worker
  private readonly pending = new Map<number, {
    resolve: (value: TableMergeWorkerResponse) => void
    reject: (reason: unknown) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private nextId = 1
  private disposed = false

  constructor() {
    this.worker = new TableMergeWorker({ name: 'without-table-merge' })
    this.worker.addEventListener('message', ({ data }: MessageEvent<unknown>) => this.receive(data))
    this.worker.addEventListener('error', (event) => {
      event.preventDefault()
      this.failFatal()
    })
    this.worker.addEventListener('messageerror', () => this.failFatal())
  }

  async load(files: TableMergeWorkerFile[], fallbackHeader: string, delimiter: OfficeDelimiter = 'auto'): Promise<{ commonColumns: string[]; inputRowCount: number }> {
    const response = await this.send({ operation: 'load', files, fallbackHeader, delimiter }, files.map(({ bytes }) => bytes))
    if (!response.ok) throw new TableMergeWorkerError(response.code, response.fileIndex)
    if (response.operation !== 'load') throw new TableMergeWorkerError('worker-failed')
    return { commonColumns: response.commonColumns, inputRowCount: response.inputRowCount }
  }

  async plan(mode: TableMergeMode, keyColumn?: string): Promise<TableMergePreviewData> {
    const response = await this.send({ operation: 'plan', mode, keyColumn })
    if (!response.ok) throw new TableMergeWorkerError(response.code, response.fileIndex)
    if (response.operation !== 'plan') throw new TableMergeWorkerError('worker-failed')
    return response.preview
  }

  async export(format: 'csv' | 'xlsx' = 'csv'): Promise<ArrayBuffer> {
    const response = await this.send({ operation: 'export', format })
    if (!response.ok) throw new TableMergeWorkerError(response.code, response.fileIndex)
    if (response.operation !== 'export') throw new TableMergeWorkerError('worker-failed')
    return response.bytes
  }

  terminate(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker.terminate()
    this.failAll()
  }

  private send(
    request: Omit<Extract<TableMergeWorkerRequest, { operation: 'load' }>, 'id'>
      | Omit<Extract<TableMergeWorkerRequest, { operation: 'plan' }>, 'id'>
      | Omit<Extract<TableMergeWorkerRequest, { operation: 'export' }>, 'id'>,
    transfer: Transferable[] = [],
  ): Promise<TableMergeWorkerResponse> {
    if (this.disposed) return Promise.reject(new TableMergeWorkerError('worker-failed'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.disposed = true
        this.worker.terminate()
        reject(new TableMergeWorkerError('timed-out'))
        this.failAll()
      }, 120_000)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.worker.postMessage({ ...request, id } satisfies TableMergeWorkerRequest, transfer)
      } catch {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new TableMergeWorkerError('worker-failed'))
      }
    })
  }

  private receive(value: unknown): void {
    if (!isTableMergeWorkerResponse(value)) {
      this.failFatal()
      return
    }
    const pending = this.pending.get(value.id)
    if (!pending) return
    this.pending.delete(value.id)
    clearTimeout(pending.timer)
    pending.resolve(value)
  }

  private failAll(): void {
    const error = new TableMergeWorkerError('worker-failed')
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private failFatal(): void {
    if (!this.disposed) {
      this.disposed = true
      this.worker.terminate()
    }
    this.failAll()
  }
}

function isTableMergeWorkerResponse(value: unknown): value is TableMergeWorkerResponse {
  if (!value || typeof value !== 'object' || !('id' in value) || !Number.isSafeInteger(value.id)) return false
  if (!('ok' in value) || typeof value.ok !== 'boolean') return false
  if (!value.ok) {
    const validCode = 'code' in value && [
      'invalid-input',
      'unsafe-archive',
      'encoding',
      'empty',
      'limits',
      'parse-failed',
      'not-loaded',
      'invalid-key',
      'export-too-large',
      'worker-failed',
    ].includes(String(value.code))
    const validFileIndex = !('fileIndex' in value)
      || (Number.isSafeInteger(value.fileIndex) && Number(value.fileIndex) >= 0 && Number(value.fileIndex) < TABLE_MERGE_LIMITS.maxFiles)
    return validCode && validFileIndex
  }
  if (!('operation' in value)) return false
  if (value.operation === 'load') {
    return 'commonColumns' in value
      && isBoundedStringArray(value.commonColumns, TABLE_MERGE_LIMITS.maxMergedColumns)
      && 'inputRowCount' in value
      && Number.isSafeInteger(value.inputRowCount)
      && Number(value.inputRowCount) >= 0
      && Number(value.inputRowCount) <= TABLE_MERGE_LIMITS.maxRowsPerFile * TABLE_MERGE_LIMITS.maxFiles
  }
  if (value.operation === 'plan') {
    if (!('preview' in value) || !value.preview || typeof value.preview !== 'object') return false
    return 'columns' in value.preview
      && isBoundedStringArray(value.preview.columns, TABLE_MERGE_LIMITS.maxMergedColumns)
      && 'rows' in value.preview
      && Array.isArray(value.preview.rows)
      && value.preview.rows.length <= 6
      && value.preview.rows.every((row) => isBoundedStringArray(row, 10))
      && 'rowCount' in value.preview
      && Number.isSafeInteger(value.preview.rowCount)
      && Number(value.preview.rowCount) >= 0
      && Number(value.preview.rowCount) <= TABLE_MERGE_LIMITS.maxRowsPerFile * TABLE_MERGE_LIMITS.maxFiles
  }
  return value.operation === 'export'
    && 'bytes' in value
    && value.bytes instanceof ArrayBuffer
    && value.bytes.byteLength <= TABLE_MERGE_LIMITS.maxOutputBytes
}

function isBoundedStringArray(value: unknown, maximumLength: number): value is string[] {
  return Array.isArray(value)
    && value.length <= maximumLength
    && value.every((entry) => typeof entry === 'string' && entry.length <= TABLE_MERGE_LIMITS.maxCellCharacters)
}

export type { TableMergeWorkerRequest, TableMergeWorkerResponse }

import type { OfficeDelimiter } from './office-decode'
import {
  TABLE_CONVERT_LIMITS,
  validateTableInputBytes,
  type TableConvertErrorCode,
  type TableFileFormat,
} from './table-convert'

export interface TablePreviewData {
  rows: string[][]
  columnCount: number
  truncated: boolean
}

type TableWorkerRequest =
  | { id: number; operation: 'load'; bytes: ArrayBuffer; format: TableFileFormat; english: boolean; delimiter?: OfficeDelimiter }
  | { id: number; operation: 'preview'; sheetName: string }
  | { id: number; operation: 'export'; sheetName: string; format: TableFileFormat; english: boolean; delimiter?: OfficeDelimiter }

type TableWorkerResponse =
  | { id: number; ok: true; operation: 'load'; sheetNames: string[]; preview: TablePreviewData }
  | { id: number; ok: true; operation: 'preview'; preview: TablePreviewData }
  | { id: number; ok: true; operation: 'export'; bytes: ArrayBuffer; type: string }
  | { id: number; ok: false; code: TableConvertErrorCode | 'worker-failed' }

export type TableWorkerErrorCode = TableConvertErrorCode | 'worker-failed' | 'timed-out'

export class TableWorkerError extends Error {
  readonly code: TableWorkerErrorCode

  constructor(code: TableWorkerErrorCode) {
    super('The table file could not be processed safely.')
    this.code = code
    this.name = 'TableWorkerError'
  }
}

export class TableConvertWorkerClient {
  private readonly worker: Worker
  private readonly pending = new Map<number, {
    resolve: (value: TableWorkerResponse) => void
    reject: (reason: unknown) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private nextId = 1
  private disposed = false

  constructor() {
    this.worker = new Worker(new URL('../workers/table-convert.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-table-parser',
    })
    this.worker.addEventListener('message', ({ data }: MessageEvent<unknown>) => this.receive(data))
    this.worker.addEventListener('error', (event) => {
      event.preventDefault()
      this.failFatal()
    })
    this.worker.addEventListener('messageerror', () => this.failFatal())
  }

  async load(bytes: ArrayBuffer, format: TableFileFormat, english: boolean, delimiter: OfficeDelimiter = 'auto'): Promise<{ sheetNames: string[]; preview: TablePreviewData }> {
    if (!(bytes instanceof ArrayBuffer) || !['csv', 'xlsx', 'json'].includes(format) || typeof english !== 'boolean') {
      throw new TableWorkerError('invalid-input')
    }
    try {
      validateTableInputBytes(bytes.byteLength, format)
    } catch {
      throw new TableWorkerError('limits')
    }
    const response = await this.send({ operation: 'load', bytes, format, english, delimiter }, [bytes])
    if (!response.ok) throw new TableWorkerError(response.code)
    if (response.operation !== 'load') throw new TableWorkerError('worker-failed')
    return { sheetNames: response.sheetNames, preview: response.preview }
  }

  async preview(sheetName: string): Promise<TablePreviewData> {
    if (typeof sheetName !== 'string' || sheetName.length < 1 || sheetName.length > TABLE_CONVERT_LIMITS.maxSheetNameCharacters) {
      throw new TableWorkerError('invalid-input')
    }
    const response = await this.send({ operation: 'preview', sheetName })
    if (!response.ok) throw new TableWorkerError(response.code)
    if (response.operation !== 'preview') throw new TableWorkerError('worker-failed')
    return response.preview
  }

  async export(sheetName: string, format: TableFileFormat, english: boolean): Promise<{ bytes: ArrayBuffer; type: string }> {
    if (
      typeof sheetName !== 'string'
      || sheetName.length < 1
      || sheetName.length > TABLE_CONVERT_LIMITS.maxSheetNameCharacters
      || !['csv', 'xlsx', 'json'].includes(format)
      || typeof english !== 'boolean'
    ) throw new TableWorkerError('invalid-input')
    const response = await this.send({ operation: 'export', sheetName, format, english })
    if (!response.ok) throw new TableWorkerError(response.code)
    if (response.operation !== 'export') throw new TableWorkerError('worker-failed')
    return { bytes: response.bytes, type: response.type }
  }

  terminate(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker.terminate()
    this.failAll()
  }

  private send(
    request: Omit<Extract<TableWorkerRequest, { operation: 'load' }>, 'id'>
      | Omit<Extract<TableWorkerRequest, { operation: 'preview' }>, 'id'>
      | Omit<Extract<TableWorkerRequest, { operation: 'export' }>, 'id'>,
    transfer: Transferable[] = [],
  ): Promise<TableWorkerResponse> {
    if (this.disposed) return Promise.reject(new TableWorkerError('worker-failed'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.disposed = true
        this.worker.terminate()
        reject(new TableWorkerError('timed-out'))
        this.failAll()
      }, 120_000)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.worker.postMessage({ ...request, id } satisfies TableWorkerRequest, transfer)
      } catch {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new TableWorkerError('worker-failed'))
      }
    })
  }

  private receive(response: unknown): void {
    if (!isTableWorkerResponse(response)) {
      this.failFatal()
      return
    }
    const pending = this.pending.get(response.id)
    if (!pending) return
    this.pending.delete(response.id)
    clearTimeout(pending.timer)
    pending.resolve(response)
  }

  private failAll(): void {
    const error = new TableWorkerError('worker-failed')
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

function isTableWorkerResponse(value: unknown): value is TableWorkerResponse {
  if (!value || typeof value !== 'object' || !('id' in value) || !Number.isSafeInteger(value.id) || Number(value.id) < 1) return false
  if (!('ok' in value) || typeof value.ok !== 'boolean') return false
  if (!value.ok) {
    return 'code' in value && [
      'invalid-input',
      'unsafe-archive',
      'encoding',
      'limits',
      'parse-failed',
      'export-too-large',
      'worker-failed',
    ].includes(String(value.code))
  }
  if (!('operation' in value)) return false
  if (value.operation === 'load') {
    return 'sheetNames' in value
      && isBoundedStringArray(value.sheetNames, TABLE_CONVERT_LIMITS.maxSheets, TABLE_CONVERT_LIMITS.maxSheetNameCharacters)
      && value.sheetNames.length > 0
      && new Set(value.sheetNames).size === value.sheetNames.length
      && 'preview' in value
      && isTablePreviewData(value.preview)
  }
  if (value.operation === 'preview') return 'preview' in value && isTablePreviewData(value.preview)
  return value.operation === 'export'
    && 'bytes' in value
    && value.bytes instanceof ArrayBuffer
    && value.bytes.byteLength > 0
    && value.bytes.byteLength <= TABLE_CONVERT_LIMITS.maxOutputBytes
    && 'type' in value
    && [
      'text/csv;charset=utf-8',
      'application/json;charset=utf-8',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ].includes(String(value.type))
}

function isTablePreviewData(value: unknown): value is TablePreviewData {
  if (!value || typeof value !== 'object') return false
  if (!('rows' in value) || !Array.isArray(value.rows) || value.rows.length > TABLE_CONVERT_LIMITS.maxPreviewRows) return false
  if (!('columnCount' in value)
    || !Number.isSafeInteger(value.columnCount)
    || Number(value.columnCount) < 0
    || Number(value.columnCount) > TABLE_CONVERT_LIMITS.maxPreviewColumns) return false
  if (!('truncated' in value) || typeof value.truncated !== 'boolean') return false
  return value.rows.every((row) => isBoundedStringArray(
    row,
    TABLE_CONVERT_LIMITS.maxPreviewColumns,
    TABLE_CONVERT_LIMITS.maxPreviewCellCharacters,
  ))
}

function isBoundedStringArray(value: unknown, maximumLength: number, maximumCharacters: number): value is string[] {
  return Array.isArray(value)
    && value.length <= maximumLength
    && value.every((entry) => typeof entry === 'string' && entry.length <= maximumCharacters)
}

export type { TableWorkerRequest, TableWorkerResponse }

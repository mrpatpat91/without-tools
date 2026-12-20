export type TableFileFormat = 'csv' | 'xlsx' | 'json'
export type TableCell = string | number | boolean | null

export const TABLE_CONVERT_LIMITS = Object.freeze({
  maxInputBytes: 256 * 1024 * 1024,
  maxTextInputBytes: 64 * 1024 * 1024,
  maxSheets: 100,
  maxSheetNameCharacters: 128,
  maxRowsPerSheet: 100_000,
  maxColumnsPerSheet: 256,
  maxCells: 500_000,
  maxCellCharacters: 32_767,
  maxTotalCharacters: 32 * 1024 * 1024,
  maxOutputBytes: 64 * 1024 * 1024,
  maxPreviewRows: 6,
  maxPreviewColumns: 10,
  maxPreviewCellCharacters: 2_000,
  maxJsonDepth: 64,
})

export type TableConvertErrorCode =
  | 'invalid-input'
  | 'unsafe-archive'
  | 'encoding'
  | 'limits'
  | 'parse-failed'
  | 'export-too-large'

export class TableConvertError extends Error {
  readonly code: TableConvertErrorCode

  constructor(code: TableConvertErrorCode) {
    super('The table could not be processed inside the safe local limits.')
    this.name = 'TableConvertError'
    this.code = code
  }
}

export class TableConvertCancelledError extends Error {
  constructor() {
    super('Local table processing was cancelled.')
    this.name = 'TableConvertCancelledError'
  }
}

export interface NormalizedJsonTable {
  columns: string[]
  rows: Array<Record<string, TableCell>>
}

export function detectTableFileFormat(name: string): TableFileFormat | null {
  const match = name.trim().match(/\.([^.]+)$/)
  if (!match) return null
  const extension = match[1]?.toLowerCase()
  return extension === 'csv' || extension === 'xlsx' || extension === 'json' ? extension : null
}

export function tableOutputName(name: string, format: TableFileFormat): string {
  const stem = name.trim().replace(/\.(?:csv|xlsx|json)$/i, '').trim() || 'table'
  return `${stem}.${format}`
}

export function validateTableInputBytes(byteLength: number, format: TableFileFormat): void {
  const maximum = format === 'xlsx' ? TABLE_CONVERT_LIMITS.maxInputBytes : TABLE_CONVERT_LIMITS.maxTextInputBytes
  if (!Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > maximum) throw new TableConvertError('limits')
}

/**
 * Reads a selected table through an abortable stream. This keeps cancellation
 * effective before the worker starts instead of waiting for Blob.arrayBuffer().
 */
export async function readTableInputBytes(
  blob: Blob,
  format: TableFileFormat,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  validateTableInputBytes(blob.size, format)
  if (signal.aborted) throw new TableConvertCancelledError()

  const output = new Uint8Array(blob.size)
  const reader = blob.stream().getReader()
  let offset = 0
  const cancelRead = (): void => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancelRead, { once: true })
  try {
    while (offset < output.byteLength) {
      if (signal.aborted) throw new TableConvertCancelledError()
      const { done, value } = await reader.read()
      if (signal.aborted) throw new TableConvertCancelledError()
      if (done || !(value instanceof Uint8Array) || value.byteLength < 1 || value.byteLength > output.byteLength - offset) {
        throw new TableConvertError('invalid-input')
      }
      output.set(value, offset)
      offset += value.byteLength
    }
    const trailing = await reader.read()
    if (signal.aborted) throw new TableConvertCancelledError()
    if (!trailing.done || (trailing.value?.byteLength ?? 0) !== 0) throw new TableConvertError('invalid-input')
    return output.buffer
  } catch (error) {
    output.fill(0)
    if (signal.aborted && !(error instanceof TableConvertCancelledError)) throw new TableConvertCancelledError()
    throw error
  } finally {
    signal.removeEventListener('abort', cancelRead)
    reader.releaseLock()
  }
}

export function normalizeJsonTable(value: unknown): NormalizedJsonTable {
  if (!Array.isArray(value)) {
    throw new TypeError('JSON data must be an array of objects.')
  }
  if (value.length > TABLE_CONVERT_LIMITS.maxRowsPerSheet) throw new TableConvertError('limits')
  if (value.some((row) => row === null || typeof row !== 'object' || Array.isArray(row))) {
    throw new TypeError('JSON data must be an array of objects.')
  }

  const columns: string[] = []
  const knownColumns = new Set<string>()
  let characters = 0
  const countCharacters = (cell: TableCell): void => {
    const length = tableCellCharacters(cell)
    if (length > TABLE_CONVERT_LIMITS.maxCellCharacters) throw new TableConvertError('limits')
    characters += length
    if (!Number.isSafeInteger(characters) || characters > TABLE_CONVERT_LIMITS.maxTotalCharacters) {
      throw new TableConvertError('limits')
    }
  }
  const rows = value.map((source) => {
    const row: Record<string, TableCell> = {}
    for (const [key, cell] of Object.entries(source as Record<string, unknown>)) {
      if (!knownColumns.has(key)) {
        if (key.length > TABLE_CONVERT_LIMITS.maxCellCharacters) throw new TableConvertError('limits')
        knownColumns.add(key)
        columns.push(key)
        countCharacters(key)
        if (columns.length > TABLE_CONVERT_LIMITS.maxColumnsPerSheet) throw new TableConvertError('limits')
      }
      const normalized = normalizeCell(cell)
      countCharacters(normalized)
      Object.defineProperty(row, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: normalized,
      })
    }
    const rectangularCells = value.length * columns.length
    if (!Number.isSafeInteger(rectangularCells) || rectangularCells > TABLE_CONVERT_LIMITS.maxCells) {
      throw new TableConvertError('limits')
    }
    return row
  })
  return { columns, rows }
}

/**
 * Rejects impossible CSV dimensions before SheetJS materialises a worksheet.
 * Only counters are retained; quoted line breaks and a leading `sep=x` directive
 * follow the same narrow delimiter set used by the existing local parsers.
 */
export function preflightTableConvertCsv(text: string): void {
  if (typeof text !== 'string') throw new TableConvertError('invalid-input')
  if (text.length > TABLE_CONVERT_LIMITS.maxTotalCharacters) throw new TableConvertError('limits')
  const { separator, bodyStart } = csvSeparator(text)
  if (!separator || /[\u0000\r\n"]/u.test(separator)) throw new TableConvertError('parse-failed')

  let completedRows = 0
  let columns = 1
  let maximumColumns = 1
  let cellCharacters = 0
  let inQuotedField = false
  let quotedField = false
  let atFieldStart = true
  let pendingRecord = false

  const checkDimensions = (rows: number, width: number): void => {
    const cells = rows * width
    if (
      rows > TABLE_CONVERT_LIMITS.maxRowsPerSheet
      || width > TABLE_CONVERT_LIMITS.maxColumnsPerSheet
      || !Number.isSafeInteger(cells)
      || cells > TABLE_CONVERT_LIMITS.maxCells
    ) throw new TableConvertError('limits')
  }

  const finishCell = (): void => {
    columns += 1
    maximumColumns = Math.max(maximumColumns, columns)
    cellCharacters = 0
    inQuotedField = false
    quotedField = false
    atFieldStart = true
    checkDimensions(completedRows + 1, maximumColumns)
  }

  const finishRow = (): void => {
    completedRows += 1
    maximumColumns = Math.max(maximumColumns, columns)
    checkDimensions(completedRows, maximumColumns)
    columns = 1
    cellCharacters = 0
    inQuotedField = false
    quotedField = false
    atFieldStart = true
    pendingRecord = false
  }

  for (let index = bodyStart; index < text.length; index += 1) {
    const character = text[index]
    pendingRecord = true
    if (character === '"' && (quotedField || atFieldStart)) {
      quotedField = true
      inQuotedField = !inQuotedField
      atFieldStart = false
      cellCharacters += 1
    } else if (!inQuotedField && character === separator) {
      finishCell()
      continue
    } else if (!inQuotedField && (character === '\r' || character === '\n')) {
      if (character === '\r' && text[index + 1] === '\n') index += 1
      finishRow()
      continue
    } else {
      atFieldStart = false
      cellCharacters += 1
    }
    if (cellCharacters > TABLE_CONVERT_LIMITS.maxCellCharacters) throw new TableConvertError('limits')
  }

  if (pendingRecord) {
    completedRows += 1
    maximumColumns = Math.max(maximumColumns, columns)
    checkDimensions(completedRows, maximumColumns)
  }
  if (inQuotedField) throw new TableConvertError('parse-failed')
}

/** Rejects pathological nesting before JSON.parse can create a deep object graph. */
export function preflightTableConvertJson(text: string): void {
  if (typeof text !== 'string') throw new TableConvertError('invalid-input')
  if (text.length > TABLE_CONVERT_LIMITS.maxTotalCharacters) throw new TableConvertError('limits')
  let depth = 0
  let inString = false
  let escaped = false
  for (const character of text) {
    if (inString) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === '"') inString = false
      continue
    }
    if (character === '"') {
      inString = true
      continue
    }
    if (character === '[' || character === '{') {
      depth += 1
      if (depth > TABLE_CONVERT_LIMITS.maxJsonDepth) throw new TableConvertError('limits')
    } else if (character === ']' || character === '}') {
      depth -= 1
      if (depth < 0) throw new TableConvertError('parse-failed')
    }
  }
  if (inString || escaped || depth !== 0) throw new TableConvertError('parse-failed')
}

function normalizeCell(value: unknown): TableCell {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'object') {
    const serialized = JSON.stringify(value)
    return serialized ?? ''
  }
  return value === undefined ? null : String(value)
}

function tableCellCharacters(value: TableCell): number {
  if (value === null) return 0
  return String(value).length
}

const CSV_SEPARATOR_CANDIDATES = [',', '\t', ';', '|'] as const

function csvSeparator(text: string): { separator: string; bodyStart: number } {
  if (text.slice(0, 4) === 'sep=') {
    if (text[5] === '\r' && text[6] === '\n') return { separator: text[4] ?? '', bodyStart: 7 }
    if (text[5] === '\r' || text[5] === '\n') return { separator: text[4] ?? '', bodyStart: 6 }
  }

  const counts = new Map<string, number>(CSV_SEPARATOR_CANDIDATES.map((candidate) => [candidate, 0]))
  let inQuotes = false
  for (const character of text.slice(0, 1_024)) {
    if (character === '"') inQuotes = !inQuotes
    else if (!inQuotes && counts.has(character)) counts.set(character, (counts.get(character) ?? 0) + 1)
  }
  let separator: string = CSV_SEPARATOR_CANDIDATES[0]
  for (const candidate of CSV_SEPARATOR_CANDIDATES) {
    if ((counts.get(candidate) ?? 0) > (counts.get(separator) ?? 0)) separator = candidate
  }
  return { separator, bodyStart: 0 }
}

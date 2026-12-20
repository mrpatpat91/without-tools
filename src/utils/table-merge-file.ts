import { decodeCsvBytes, type OfficeDelimiter } from './office-decode'
import * as xlsx from 'xlsx'
import { normalizeTabularRows, type NormalizedMergeTable, type TableMergeFileFormat } from './table-merge'
import { inspectZipArchive, UnsafeZipError } from './zip-files'

export const TABLE_MERGE_LIMITS = Object.freeze({
  maxFiles: 20,
  maxInputBytes: 50 * 1024 * 1024,
  maxTotalInputBytes: 150 * 1024 * 1024,
  maxRowsPerFile: 200_000,
  maxColumnsPerFile: 256,
  maxCellsPerFile: 2_000_000,
  maxTotalCells: 4_000_000,
  maxMergedColumns: 512,
  maxCellCharacters: 1_000_000,
  maxTotalCharacters: 64 * 1024 * 1024,
  maxOutputBytes: 128 * 1024 * 1024,
})

const XLSX_ARCHIVE_LIMITS = Object.freeze({
  maxEntries: 2_000,
  maxEntryBytes: 32 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
  maxCompressionRatio: 100,
})

const CSV_SEPARATOR_CANDIDATES = [',', '\t', ';', '|'] as const

export type TableMergeInputErrorCode =
  | 'invalid-input'
  | 'unsafe-archive'
  | 'encoding'
  | 'empty'
  | 'limits'
  | 'parse-failed'

export class TableMergeInputError extends Error {
  readonly code: TableMergeInputErrorCode

  constructor(code: TableMergeInputErrorCode) {
    super('The table could not be processed safely.')
    this.name = 'TableMergeInputError'
    this.code = code
  }
}

export interface ParsedMergeTable {
  table: NormalizedMergeTable
  cells: number
  characters: number
}

export function parseMergeTableBytes(
  bytes: ArrayBuffer,
  format: TableMergeFileFormat,
  fallbackHeader: string,
  delimiter: OfficeDelimiter = 'auto',
): ParsedMergeTable {
  if (!(bytes instanceof ArrayBuffer) || !['csv', 'xlsx'].includes(format) || !fallbackHeader.trim()) {
    throw new TableMergeInputError('invalid-input')
  }
  if (bytes.byteLength > TABLE_MERGE_LIMITS.maxInputBytes) throw new TableMergeInputError('limits')

  let workbook: xlsx.WorkBook
  try {
    if (format === 'xlsx') {
      inspectZipArchive(new Uint8Array(bytes), XLSX_ARCHIVE_LIMITS)
      workbook = xlsx.read(bytes, {
        type: 'array',
        dense: true,
        cellDates: true,
        cellFormula: false,
        cellHTML: false,
        sheets: 0,
      })
    } else {
      const text = decodeCsvBytes(new Uint8Array(bytes), delimiter)
      preflightCsvText(text)
      workbook = xlsx.read(text, {
        type: 'string',
        dense: true,
        cellDates: true,
        cellFormula: false,
        cellHTML: false,
        sheets: 0,
      })
    }
  } catch (error) {
    if (error instanceof TableMergeInputError) throw error
    if (error instanceof UnsafeZipError) throw new TableMergeInputError('unsafe-archive')
    throw new TableMergeInputError('parse-failed')
  }

  const sheetName = workbook.SheetNames[0]
  const worksheet = sheetName ? workbook.Sheets[sheetName] : undefined
  const reference = worksheet?.['!ref']
  if (!worksheet || !reference) throw new TableMergeInputError('empty')

  let range: xlsx.Range
  try {
    range = xlsx.utils.decode_range(reference)
  } catch {
    throw new TableMergeInputError('parse-failed')
  }
  const width = range.e.c - range.s.c + 1
  const height = range.e.r - range.s.r + 1
  const rangeCells = width * height
  if (
    !Number.isSafeInteger(rangeCells)
    || width < 1
    || height < 1
    || width > TABLE_MERGE_LIMITS.maxColumnsPerFile
    || height - 1 > TABLE_MERGE_LIMITS.maxRowsPerFile
    || rangeCells > TABLE_MERGE_LIMITS.maxCellsPerFile
  ) throw new TableMergeInputError('limits')

  let sourceRows: unknown[][]
  try {
    sourceRows = xlsx.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: false,
      dateNF: 'yyyy-mm-dd HH:mm:ss',
      range: reference,
    })
  } catch {
    throw new TableMergeInputError('parse-failed')
  }
  const table = normalizeTabularRows(sourceRows, fallbackHeader)
  if (!table.columns.length) throw new TableMergeInputError('empty')
  if (
    table.columns.length > TABLE_MERGE_LIMITS.maxColumnsPerFile
    || table.rows.length > TABLE_MERGE_LIMITS.maxRowsPerFile
  ) throw new TableMergeInputError('limits')

  const cells = table.columns.length * (table.rows.length + 1)
  let characters = 0
  const countValue = (value: string): void => {
    if (value.length > TABLE_MERGE_LIMITS.maxCellCharacters) throw new TableMergeInputError('limits')
    characters += value.length
    if (!Number.isSafeInteger(characters) || characters > TABLE_MERGE_LIMITS.maxTotalCharacters) {
      throw new TableMergeInputError('limits')
    }
  }
  for (const value of table.columns) countValue(value)
  for (const row of table.rows) {
    for (const value of row) countValue(value)
  }
  return { table, cells, characters }
}

/**
 * Rejects CSV dimensions that cannot fit the public table limits before SheetJS
 * materialises a worksheet. The separator choice mirrors SheetJS' four-character
 * auto-detection set (including its `sep=x` directive), while the scanner keeps
 * only counters and never allocates a row or cell collection.
 */
export function preflightCsvText(text: string): void {
  if (typeof text !== 'string') throw new TableMergeInputError('invalid-input')
  const { separator, bodyStart } = csvSeparator(text)
  if (!separator || /[\u0000\r\n"]/u.test(separator)) throw new TableMergeInputError('parse-failed')

  let completedRows = 0
  let columns = 1
  let maximumColumns = 1
  let cellCharacters = 0
  let inQuotedField = false
  let quotedField = false
  let atFieldStart = true
  let pendingRecord = false

  const checkDimensions = (rows: number, width: number): void => {
    const rangeCells = rows * width
    if (
      rows - 1 > TABLE_MERGE_LIMITS.maxRowsPerFile
      || width > TABLE_MERGE_LIMITS.maxColumnsPerFile
      || !Number.isSafeInteger(rangeCells)
      || rangeCells > TABLE_MERGE_LIMITS.maxCellsPerFile
    ) throw new TableMergeInputError('limits')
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
    if (cellCharacters > TABLE_MERGE_LIMITS.maxCellCharacters) throw new TableMergeInputError('limits')
  }

  if (pendingRecord) {
    completedRows += 1
    maximumColumns = Math.max(maximumColumns, columns)
    checkDimensions(completedRows, maximumColumns)
  }
}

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

export function validateMergeTableCollection(parsed: readonly ParsedMergeTable[]): void {
  if (parsed.length < 2 || parsed.length > TABLE_MERGE_LIMITS.maxFiles) {
    throw new TableMergeInputError('invalid-input')
  }
  const totalCells = parsed.reduce((total, entry) => total + entry.cells, 0)
  const totalCharacters = parsed.reduce((total, entry) => total + entry.characters, 0)
  if (
    !Number.isSafeInteger(totalCells)
    || !Number.isSafeInteger(totalCharacters)
    || totalCells > TABLE_MERGE_LIMITS.maxTotalCells
    || totalCharacters > TABLE_MERGE_LIMITS.maxTotalCharacters
  ) throw new TableMergeInputError('limits')

  const mergedColumns = new Set(parsed.flatMap(({ table }) => table.columns))
  if (mergedColumns.size > TABLE_MERGE_LIMITS.maxMergedColumns) throw new TableMergeInputError('limits')
}

const FORMULA_PREFIX = /^[\t\r\n ]*[=+\-@]/

/** Builds an XLSX workbook (one sheet) from a merge plan. Formula-like text is apostrophe-prefixed. */
export function createTableMergeXlsxBytes(columns: readonly string[], rows: Iterable<readonly string[]>): ArrayBuffer {
  const safe = (value: string): string => (FORMULA_PREFIX.test(value) ? `'${value}` : value)
  const aoa: string[][] = [columns.map(safe)]
  for (const row of rows) {
    if (aoa.length > XLSX_MAX_ROWS) throw new RangeError('Too many rows for XLSX.')
    aoa.push(row.map(safe))
  }
  const sheet = xlsx.utils.aoa_to_sheet(aoa)
  const book = xlsx.utils.book_new()
  xlsx.utils.book_append_sheet(book, sheet, 'Merged')
  const out = xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  if (out.byteLength > TABLE_MERGE_LIMITS.maxOutputBytes) throw new RangeError('XLSX output too large.')
  return out
}

const XLSX_MAX_ROWS = 1_048_576

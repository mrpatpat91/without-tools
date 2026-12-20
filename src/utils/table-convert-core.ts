import { decodeCsvBytes, type OfficeDelimiter } from './office-decode'
import * as xlsx from 'xlsx'
import {
  normalizeJsonTable,
  preflightTableConvertCsv,
  preflightTableConvertJson,
  TABLE_CONVERT_LIMITS,
  TableConvertError,
  validateTableInputBytes,
  type TableFileFormat,
} from './table-convert'
import { inspectZipArchive, UnsafeZipError } from './zip-files'

export interface TableConvertPreviewData {
  rows: string[][]
  columnCount: number
  truncated: boolean
}

interface WorksheetEnvelope {
  width: number
  height: number
  cells: number
  characters: number
  range: xlsx.Range | null
}

export interface TableConvertSession {
  workbook: xlsx.WorkBook
  sheetNames: string[]
  envelopes: Map<string, WorksheetEnvelope>
}

const XLSX_ARCHIVE_LIMITS = Object.freeze({
  maxEntries: 5_000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: TABLE_CONVERT_LIMITS.maxInputBytes,
  maxCompressionRatio: 100,
})

export function parseTableConvertWorkbook(
  bytes: ArrayBuffer,
  format: TableFileFormat,
  english: boolean,
  delimiter: OfficeDelimiter = 'auto',
): TableConvertSession {
  if (!(bytes instanceof ArrayBuffer) || !['csv', 'xlsx', 'json'].includes(format)) {
    throw new TableConvertError('invalid-input')
  }
  validateTableInputBytes(bytes.byteLength, format)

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
      })
    } else {
      const text = format === 'csv' ? decodeCsvBytes(new Uint8Array(bytes), delimiter) : decodeUtf8(bytes).replace(/^\uFEFF/, '')
      if (text.length > TABLE_CONVERT_LIMITS.maxTotalCharacters) throw new TableConvertError('limits')
      if (format === 'csv') {
        preflightTableConvertCsv(text)
        workbook = xlsx.read(text, {
          type: 'string',
          dense: true,
          raw: true,
          cellDates: true,
          cellFormula: false,
          cellHTML: false,
        })
      } else {
        preflightTableConvertJson(text)
        const table = normalizeJsonTable(JSON.parse(text) as unknown)
        // Build via aoa_to_sheet so special keys like "__proto__" never trigger SheetJS's "__proto___NaN" quirk.
        const sheet = table.columns.length
          ? xlsx.utils.aoa_to_sheet([
            table.columns,
            ...table.rows.map((row) => table.columns.map((col) => (Object.prototype.hasOwnProperty.call(row, col) ? row[col] : ''))),
          ])
          : xlsx.utils.aoa_to_sheet([])
        workbook = xlsx.utils.book_new()
        xlsx.utils.book_append_sheet(workbook, sheet, english ? 'Data' : 'Daten')
      }
    }
  } catch (error) {
    if (error instanceof TableConvertError) throw error
    if (error instanceof UnsafeZipError) throw new TableConvertError('unsafe-archive')
    if (error instanceof TypeError && format === 'json') throw new TableConvertError('parse-failed')
    throw new TableConvertError('parse-failed')
  }

  const session: TableConvertSession = {
    workbook,
    sheetNames: [...workbook.SheetNames],
    envelopes: new Map(),
  }
  try {
    validateWorkbook(session)
    return session
  } catch (error) {
    disposeTableConvertSession(session)
    if (error instanceof TableConvertError) throw error
    throw new TableConvertError('parse-failed')
  }
}

export function createTableConvertPreview(session: TableConvertSession, sheetName: string): TableConvertPreviewData {
  const sheet = selectedSheet(session, sheetName)
  const envelope = session.envelopes.get(sheetName)
  if (!envelope?.range || envelope.width < 1 || envelope.height < 1) {
    return { rows: [], columnCount: 0, truncated: false }
  }
  const rowCount = Math.min(envelope.height, TABLE_CONVERT_LIMITS.maxPreviewRows)
  const columnCount = Math.min(envelope.width, TABLE_CONVERT_LIMITS.maxPreviewColumns)
  const rows: string[][] = []
  for (let rowOffset = 0; rowOffset < rowCount; rowOffset += 1) {
    const row: string[] = []
    for (let columnOffset = 0; columnOffset < columnCount; columnOffset += 1) {
      const cell = worksheetCell(sheet, envelope.range.s.r + rowOffset, envelope.range.s.c + columnOffset)
      row.push(previewCellValue(cell))
    }
    rows.push(row)
  }
  return {
    rows,
    columnCount,
    truncated: envelope.height > rowCount || envelope.width > columnCount,
  }
}

export function createTableConvertExport(
  session: TableConvertSession,
  sheetName: string,
  format: TableFileFormat,
  english: boolean,
): { bytes: ArrayBuffer; type: string } {
  if (!['csv', 'xlsx', 'json'].includes(format)) throw new TableConvertError('invalid-input')
  const sheet = selectedSheet(session, sheetName)
  const envelope = session.envelopes.get(sheetName)
  if (!envelope) throw new TableConvertError('invalid-input')
  const rows = materializeRows(sheet, envelope)
  try {
    const cleanSheet = xlsx.utils.aoa_to_sheet(rows, { cellDates: true })
    if (format === 'csv') {
      const protectedRows = rows.map((row) => row.map(protectSpreadsheetCell))
      try {
        const protectedSheet = xlsx.utils.aoa_to_sheet(protectedRows, { cellDates: true })
        const csv = xlsx.utils.sheet_to_csv(protectedSheet, { blankrows: false, FS: ',', RS: '\n' })
        if (csv.length > TABLE_CONVERT_LIMITS.maxOutputBytes) throw new TableConvertError('export-too-large')
        return encodedExport(`\uFEFF${csv}`, 'text/csv;charset=utf-8')
      } finally {
        for (const row of protectedRows) row.length = 0
        protectedRows.length = 0
      }
    }
    if (format === 'json') {
      const records = xlsx.utils.sheet_to_json<Record<string, unknown>>(cleanSheet, {
        raw: true,
        defval: null,
        blankrows: false,
      })
      const json = JSON.stringify(records, null, 2)
      if (json.length > TABLE_CONVERT_LIMITS.maxOutputBytes) throw new TableConvertError('export-too-large')
      return encodedExport(json, 'application/json;charset=utf-8')
    }
    const output = xlsx.utils.book_new()
    xlsx.utils.book_append_sheet(output, cleanSheet, english ? 'Data' : 'Daten')
    const bytes = xlsx.write(output, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer
    assertTableConvertOutputBytes(bytes.byteLength)
    return { bytes, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  } catch (error) {
    if (error instanceof TableConvertError) throw error
    throw new TableConvertError('parse-failed')
  } finally {
    for (const row of rows) row.length = 0
    rows.length = 0
  }
}

export function assertTableConvertOutputBytes(
  byteLength: number,
  maximumBytes = TABLE_CONVERT_LIMITS.maxOutputBytes,
): void {
  if (
    !Number.isSafeInteger(byteLength)
    || !Number.isSafeInteger(maximumBytes)
    || byteLength < 1
    || maximumBytes < 1
    || byteLength > maximumBytes
  ) throw new TableConvertError('export-too-large')
}

export function assertTableConvertRange(
  reference: string,
  maximumCells: number = TABLE_CONVERT_LIMITS.maxCells,
): { width: number; height: number; cells: number; range: xlsx.Range } {
  let range: xlsx.Range
  try {
    range = xlsx.utils.decode_range(reference)
  } catch {
    throw new TableConvertError('parse-failed')
  }
  const width = range.e.c - range.s.c + 1
  const height = range.e.r - range.s.r + 1
  const cells = width * height
  if (
    width < 1
    || height < 1
    || width > TABLE_CONVERT_LIMITS.maxColumnsPerSheet
    || height > TABLE_CONVERT_LIMITS.maxRowsPerSheet
    || !Number.isSafeInteger(cells)
    || !Number.isSafeInteger(maximumCells)
    || maximumCells < 1
    || cells > maximumCells
  ) throw new TableConvertError('limits')
  return { width, height, cells, range }
}

export function disposeTableConvertSession(session: TableConvertSession | null): void {
  if (!session) return
  for (const name of session.workbook.SheetNames) delete session.workbook.Sheets[name]
  session.workbook.SheetNames.length = 0
  session.sheetNames.length = 0
  session.envelopes.clear()
}

function validateWorkbook(session: TableConvertSession): void {
  const names = session.sheetNames
  if (
    names.length < 1
    || names.length > TABLE_CONVERT_LIMITS.maxSheets
    || new Set(names).size !== names.length
    || names.some((name) => typeof name !== 'string' || name.length < 1 || name.length > TABLE_CONVERT_LIMITS.maxSheetNameCharacters)
  ) throw new TableConvertError('limits')

  let totalCells = 0
  let totalCharacters = 0
  for (const name of names) {
    const sheet = session.workbook.Sheets[name]
    if (!sheet) throw new TableConvertError('parse-failed')
    const reference = sheet['!ref']
    if (!reference) {
      session.envelopes.set(name, { width: 0, height: 0, cells: 0, characters: 0, range: null })
      continue
    }
    const remainingCells = TABLE_CONVERT_LIMITS.maxCells - totalCells
    if (remainingCells < 1) throw new TableConvertError('limits')
    const dimensions = assertTableConvertRange(reference, remainingCells)
    let characters = 0
    for (let row = dimensions.range.s.r; row <= dimensions.range.e.r; row += 1) {
      for (let column = dimensions.range.s.c; column <= dimensions.range.e.c; column += 1) {
        const cell = worksheetCell(sheet, row, column)
        const length = cellValueCharacters(cell)
        if (length > TABLE_CONVERT_LIMITS.maxCellCharacters) throw new TableConvertError('limits')
        characters += length
        if (
          !Number.isSafeInteger(characters)
          || totalCharacters > TABLE_CONVERT_LIMITS.maxTotalCharacters - characters
        ) throw new TableConvertError('limits')
      }
    }
    totalCells += dimensions.cells
    totalCharacters += characters
    session.envelopes.set(name, { ...dimensions, characters })
  }
}

function selectedSheet(session: TableConvertSession, sheetName: string): xlsx.WorkSheet {
  if (
    typeof sheetName !== 'string'
    || sheetName.length < 1
    || sheetName.length > TABLE_CONVERT_LIMITS.maxSheetNameCharacters
    || !session.sheetNames.includes(sheetName)
  ) throw new TableConvertError('invalid-input')
  const sheet = session.workbook.Sheets[sheetName]
  if (!sheet) throw new TableConvertError('invalid-input')
  return sheet
}

function materializeRows(sheet: xlsx.WorkSheet, envelope: WorksheetEnvelope): unknown[][] {
  if (!envelope.range) return []
  const rows: unknown[][] = []
  let characters = 0
  try {
    for (let rowIndex = envelope.range.s.r; rowIndex <= envelope.range.e.r; rowIndex += 1) {
      const row: unknown[] = []
      for (let column = envelope.range.s.c; column <= envelope.range.e.c; column += 1) {
        const value = safeCellValue(worksheetCell(sheet, rowIndex, column))
        const length = valueCharacters(value)
        if (length > TABLE_CONVERT_LIMITS.maxCellCharacters) throw new TableConvertError('limits')
        characters += length
        if (!Number.isSafeInteger(characters) || characters > TABLE_CONVERT_LIMITS.maxTotalCharacters) {
          throw new TableConvertError('limits')
        }
        row.push(value)
      }
      rows.push(row)
    }
    return rows
  } catch (error) {
    for (const row of rows) row.length = 0
    rows.length = 0
    throw error
  }
}

function worksheetCell(sheet: xlsx.WorkSheet, row: number, column: number): xlsx.CellObject | undefined {
  const dense = (sheet as xlsx.WorkSheet & { '!data'?: Array<Array<xlsx.CellObject | undefined> | undefined> })['!data']
  if (Array.isArray(dense)) return dense[row]?.[column]
  const value = sheet[xlsx.utils.encode_cell({ r: row, c: column })]
  return value && typeof value === 'object' ? value as xlsx.CellObject : undefined
}

function safeCellValue(cell: xlsx.CellObject | undefined): unknown {
  const value = cell?.v
  if (value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean') return value ?? null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null
  return String(value)
}

function protectSpreadsheetCell(value: unknown): unknown {
  return typeof value === 'string' && /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@]/u.test(value) ? `'${value}` : value
}

function cellValueCharacters(cell: xlsx.CellObject | undefined): number {
  return valueCharacters(safeCellValue(cell))
}

function valueCharacters(value: unknown): number {
  if (value === null || value === undefined) return 0
  if (value instanceof Date) return value.toISOString().length
  return String(value).length
}

function previewCellValue(cell: xlsx.CellObject | undefined): string {
  const formatted = typeof cell?.w === 'string' ? cell.w : safeCellValue(cell)
  const value = formatted === null || formatted === undefined ? '' : String(formatted)
  return value.slice(0, TABLE_CONVERT_LIMITS.maxPreviewCellCharacters)
}

function decodeUtf8(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new TableConvertError('encoding')
  }
}

function encodedExport(value: string, type: string): { bytes: ArrayBuffer; type: string } {
  const view = new TextEncoder().encode(value)
  assertTableConvertOutputBytes(view.byteLength)
  const bytes = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer
  view.fill(0)
  return { bytes, type }
}

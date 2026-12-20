import * as xlsx from 'xlsx'
import { inspectZipArchive, UnsafeZipError } from './zip-files'

export type SheetInputFormat = 'xlsx' | 'xls' | 'xlsb' | 'ods' | 'fods' | 'csv' | 'tsv' | 'xml' | 'html' | 'json'
export type SheetOutputFormat = 'xlsx' | 'ods' | 'xlsb' | 'csv' | 'tsv' | 'json' | 'md' | 'html' | 'sql'

export const SHEET_CONVERT_LIMITS = Object.freeze({
  maxInputBytes: 64 * 1024 * 1024,
  maxArchiveEntries: 5_000,
  maxArchiveEntryBytes: 64 * 1024 * 1024,
  maxArchiveTotalBytes: 128 * 1024 * 1024,
  maxCompressionRatio: 100,
  maxSheets: 100,
  maxRows: 100_000,
  maxCols: 256,
  maxCells: 500_000,
  maxPreviewRows: 8,
  maxPreviewCols: 12,
})

export type SheetConvertErrorCode =
  | 'unsupported-format'
  | 'unsafe-archive'
  | 'too-large'
  | 'invalid-sheet'
  | 'empty-sheet'

export class SheetConvertError extends Error {
  readonly code: SheetConvertErrorCode

  constructor(code: SheetConvertErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'SheetConvertError'
    this.code = code
  }
}

export interface ParsedSheetSession {
  format: SheetInputFormat
  workbook: xlsx.WorkBook
  sheetNames: string[]
}

export interface SheetPreview {
  rows: string[][]
  colCount: number
  rowCount: number
  truncated: boolean
}

export function detectSheetInputFormat(name: string): SheetInputFormat | null {
  const lower = name.trim().toLowerCase()
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''
  switch (ext) {
    case 'xlsx': case 'xlsm': return 'xlsx'
    case 'xls': return 'xls'
    case 'xlsb': return 'xlsb'
    case 'ods': return 'ods'
    case 'fods': return 'fods'
    case 'csv': return 'csv'
    case 'tsv': case 'tab': return 'tsv'
    case 'xml': return 'xml'
    case 'html': case 'htm': return 'html'
    case 'json': return 'json'
    default: return null
  }
}

export function sheetOutputMime(format: SheetOutputFormat): string {
  switch (format) {
    case 'xlsx': return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    case 'ods': return 'application/vnd.oasis.opendocument.spreadsheet'
    case 'xlsb': return 'application/vnd.ms-excel.sheet.binary.macroEnabled.12'
    case 'csv': return 'text/csv;charset=utf-8'
    case 'tsv': return 'text/tab-separated-values;charset=utf-8'
    case 'json': return 'application/json;charset=utf-8'
    case 'md': return 'text/markdown;charset=utf-8'
    case 'html': return 'text/html;charset=utf-8'
    case 'sql': return 'application/sql;charset=utf-8'
  }
}

export function sheetOutputFilename(sourceName: string, format: SheetOutputFormat, sheetName?: string): string {
  const stem = sourceName.trim().replace(/\.[^.]+$/, '').trim() || 'table'
  const suffix = sheetName ? `-${slug(sheetName)}` : ''
  return `${stem}${suffix}.${format}`
}

export function defaultSheetOutputFormat(input: SheetInputFormat): SheetOutputFormat {
  if (input === 'csv' || input === 'tsv') return 'xlsx'
  if (input === 'ods' || input === 'xls' || input === 'xlsb') return 'xlsx'
  return 'csv'
}

export function parseSheetBytes(bytes: Uint8Array, fileName: string): ParsedSheetSession {
  if (bytes.byteLength === 0) throw new SheetConvertError('empty-sheet')
  if (bytes.byteLength > SHEET_CONVERT_LIMITS.maxInputBytes) throw new SheetConvertError('too-large')

  const format = detectSheetInputFormat(fileName)
  if (!format) throw new SheetConvertError('unsupported-format')

  let workbook: xlsx.WorkBook
  try {
    if (format === 'xlsx' || format === 'ods' || format === 'xlsb') {
      inspectZipArchive(bytes, {
        maxEntries: SHEET_CONVERT_LIMITS.maxArchiveEntries,
        maxEntryBytes: SHEET_CONVERT_LIMITS.maxArchiveEntryBytes,
        maxTotalBytes: SHEET_CONVERT_LIMITS.maxArchiveTotalBytes,
        maxCompressionRatio: SHEET_CONVERT_LIMITS.maxCompressionRatio,
      })
      workbook = xlsx.read(bytes, {
        type: 'array',
        dense: true,
        cellDates: true,
        UTC: true,
        cellFormula: false,
        cellHTML: false,
      })
    } else if (format === 'xls') {
      workbook = xlsx.read(bytes, {
        type: 'array',
        dense: true,
        cellDates: true,
        UTC: true,
        cellFormula: false,
        cellHTML: false,
      })
    } else if (format === 'json') {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
      const parsed: unknown = JSON.parse(text)
      if (!Array.isArray(parsed)) throw new SheetConvertError('invalid-sheet')
      if (parsed.length > SHEET_CONVERT_LIMITS.maxRows) throw new SheetConvertError('too-large')
      const keyCount = parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object'
        ? Array.isArray(parsed[0]) ? parsed[0].length : Object.keys(parsed[0] as Record<string, unknown>).length
        : 0
      if (keyCount > SHEET_CONVERT_LIMITS.maxCols || parsed.length * keyCount > SHEET_CONVERT_LIMITS.maxCells) {
        throw new SheetConvertError('too-large')
      }
      const sheet = parsed.length === 0
        ? xlsx.utils.aoa_to_sheet([])
        : Array.isArray(parsed[0])
          ? xlsx.utils.aoa_to_sheet(parsed as unknown[][])
          : xlsx.utils.json_to_sheet(parsed as Record<string, unknown>[])
      workbook = xlsx.utils.book_new()
      xlsx.utils.book_append_sheet(workbook, sheet, 'Data')
    } else if (format === 'csv' || format === 'tsv') {
      const text = decodeUtf8OrWin1252(bytes).replace(/^\uFEFF/, '')
      const detectedFs = format === 'tsv' ? '\t' : detectCsvDelimiter(text)
      const opts: xlsx.ParsingOptions = {
        type: 'string',
        dense: true,
        raw: true,
        cellDates: true,
        UTC: true,
        cellFormula: false,
        cellHTML: false,
        FS: detectedFs,
      }
      workbook = xlsx.read(text, opts)
    } else {
      // fods, xml (SpreadsheetML), html
      const text = decodeUtf8OrWin1252(bytes).replace(/^\uFEFF/, '')
      workbook = xlsx.read(text, {
        type: 'string',
        dense: true,
        cellDates: true,
        cellFormula: false,
        cellHTML: false,
      })
    }
  } catch (error) {
    if (error instanceof SheetConvertError) throw error
    if (error instanceof UnsafeZipError) throw new SheetConvertError('unsafe-archive')
    throw new SheetConvertError('invalid-sheet')
  }

  const sheetNames = workbook.SheetNames.slice(0, SHEET_CONVERT_LIMITS.maxSheets)
  if (!sheetNames.length) throw new SheetConvertError('empty-sheet')
  return { format, workbook, sheetNames }
}

export function previewWorksheet(session: ParsedSheetSession, sheetName: string): SheetPreview {
  const sheet = session.workbook.Sheets[sheetName]
  if (!sheet) throw new SheetConvertError('invalid-sheet')
  const aoa = xlsx.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: false })
  if (!aoa.length) return { rows: [], colCount: 0, rowCount: 0, truncated: false }
  const colCount = Math.min(SHEET_CONVERT_LIMITS.maxCols, Math.max(...aoa.map((r) => (Array.isArray(r) ? r.length : 0))))
  const previewCols = Math.min(colCount, SHEET_CONVERT_LIMITS.maxPreviewCols)
  const previewRows = aoa.slice(0, SHEET_CONVERT_LIMITS.maxPreviewRows).map((r) =>
    Array.from({ length: previewCols }, (_, idx) => formatCell(Array.isArray(r) ? r[idx] : '')),
  )
  return {
    rows: previewRows,
    colCount,
    rowCount: aoa.length,
    truncated: aoa.length > SHEET_CONVERT_LIMITS.maxPreviewRows || colCount > previewCols,
  }
}

export function exportWorksheet(
  session: ParsedSheetSession,
  sheetName: string,
  outputFormat: SheetOutputFormat,
  options: { safeCsvFormulas?: boolean } = {},
): Uint8Array {
  const sheet = session.workbook.Sheets[sheetName]
  if (!sheet) throw new SheetConvertError('invalid-sheet')
  const aoa = xlsx.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: false })
  if (aoa.length > SHEET_CONVERT_LIMITS.maxRows) throw new SheetConvertError('too-large')
  const colCount = aoa.reduce((max, r) => Math.max(max, Array.isArray(r) ? r.length : 0), 0)
  if (colCount > SHEET_CONVERT_LIMITS.maxCols || aoa.length * colCount > SHEET_CONVERT_LIMITS.maxCells) {
    throw new SheetConvertError('too-large')
  }

  const encoder = new TextEncoder()
  const safeCsv = options.safeCsvFormulas !== false

  if (outputFormat === 'xlsx' || outputFormat === 'ods' || outputFormat === 'xlsb') {
    const outBook = xlsx.utils.book_new()
    const cleanSheet = xlsx.utils.aoa_to_sheet(aoa, { cellDates: true, UTC: true })
    xlsx.utils.book_append_sheet(outBook, cleanSheet, sheetName.slice(0, 31) || 'Sheet1')
    const data = xlsx.write(outBook, { type: 'array', bookType: outputFormat }) as ArrayBuffer | Uint8Array
    return data instanceof Uint8Array ? data : new Uint8Array(data)
  }

  if (outputFormat === 'csv' || outputFormat === 'tsv') {
    const sep = outputFormat === 'tsv' ? '\t' : ','
    const rows = safeCsv
      ? aoa.map((r) => (Array.isArray(r) ? r.map(protectFormulaCell) : []))
      : aoa
    const outSheet = xlsx.utils.aoa_to_sheet(rows, { cellDates: true, UTC: true })
    const text = xlsx.utils.sheet_to_csv(outSheet, { FS: sep, RS: '\n', blankrows: false })
    return encoder.encode(outputFormat === 'csv' ? '\uFEFF' + text : text)
  }

  if (outputFormat === 'json') {
    if (!aoa.length) return encoder.encode('[]\n')
    const headers = deduplicateHeaders(
      Array.from({ length: colCount }, (_, idx) => formatCell(Array.isArray(aoa[0]) ? aoa[0][idx] : '') || `column_${idx + 1}`),
    )
    const records = aoa.slice(1).map((row) => {
      const obj: Record<string, unknown> = Object.create(null) as Record<string, unknown>
      headers.forEach((h, idx) => {
        const val = Array.isArray(row) ? row[idx] : ''
        Object.defineProperty(obj, h, {
          value: val instanceof Date ? val.toISOString() : val === undefined ? null : val,
          enumerable: true,
          configurable: true,
          writable: true,
        })
      })
      return obj
    })
    return encoder.encode(JSON.stringify(records, null, 2) + '\n')
  }

  if (outputFormat === 'md') {
    if (!aoa.length) return encoder.encode('')
    const header = Array.from({ length: colCount }, (_, idx) => escapeMd(formatCell(Array.isArray(aoa[0]) ? aoa[0][idx] : '')))
    const sep = header.map(() => '---')
    const lines = [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...aoa.slice(1).map((row) =>
        `| ${Array.from({ length: colCount }, (_, idx) => escapeMd(formatCell(Array.isArray(row) ? row[idx] : ''))).join(' | ')} |`,
      ),
    ]
    return encoder.encode(lines.join('\n') + '\n')
  }

  if (outputFormat === 'html') {
    const header = Array.from({ length: colCount }, (_, idx) => `<th>${escapeHtml(formatCell(Array.isArray(aoa[0]) ? aoa[0][idx] : ''))}</th>`).join('')
    const body = aoa.slice(1).map((row) =>
      `<tr>${Array.from({ length: colCount }, (_, idx) => `<td>${escapeHtml(formatCell(Array.isArray(row) ? row[idx] : ''))}</td>`).join('')}</tr>`,
    ).join('\n')
    const html = [
      '<!doctype html>',
      '<html lang="en">',
      '<head><meta charset="utf-8"><title>' + escapeHtml(sheetName) + '</title></head>',
      '<body><table>',
      `<thead><tr>${header}</tr></thead>`,
      `<tbody>\n${body}\n</tbody>`,
      '</table></body>',
      '</html>',
    ].join('\n')
    return encoder.encode(html + '\n')
  }

  // SQL INSERT statements
  if (!aoa.length) return encoder.encode('')
  const tableName = sqlIdent(sheetName || 'data_table')
  const headers = deduplicateHeaders(
    Array.from({ length: colCount }, (_, idx) => formatCell(Array.isArray(aoa[0]) ? aoa[0][idx] : '') || `col_${idx + 1}`),
  ).map(sqlIdent)
  const stmts = aoa.slice(1).map((row) => {
    const values = headers.map((_, idx) => sqlLiteral(Array.isArray(row) ? row[idx] : null))
    return `INSERT INTO ${tableName} (${headers.join(', ')}) VALUES (${values.join(', ')});`
  })
  return encoder.encode(stmts.join('\n') + '\n')
}

export function createSampleWorkbookBytes(): Uint8Array {
  const wb = xlsx.utils.book_new()
  const rows = [
    ['Product', 'Quarter', 'Units', 'Revenue_EUR', 'Active'],
    ['WITHOUT Web', 'Q4-2026', 1200, 0, true],
    ['WITHOUT Pro', 'Q4-2026', 340, 2036.6, true],
    ['WITHOUT Intranet', 'Q4-2026', 14, 6860, true],
  ]
  const sheet = xlsx.utils.aoa_to_sheet(rows)
  xlsx.utils.book_append_sheet(wb, sheet, 'Sales')
  const buf = xlsx.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array
  return buf instanceof Uint8Array ? buf : new Uint8Array(buf)
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : ''
  return String(value)
}

function protectFormulaCell(value: unknown): unknown {
  if (typeof value === 'string' && /^\s*[=+\-@\t\r]/.test(value)) {
    return `'${value}`
  }
  return value
}

function detectCsvDelimiter(text: string): string {
  const sample = text.split(/\r?\n/, 5).filter((line) => line.trim().length > 0).join('\n')
  let semi = 0
  let comma = 0
  let tab = 0
  let inQuotes = false
  for (let i = 0; i < sample.length; i += 1) {
    const ch = sample[i]
    if (ch === '"') {
      if (inQuotes && sample[i + 1] === '"') i += 1
      else inQuotes = !inQuotes
    } else if (!inQuotes) {
      if (ch === ';') semi += 1
      else if (ch === ',') comma += 1
      else if (ch === '\t') tab += 1
    }
  }
  if (semi > comma && semi >= tab) return ';'
  if (tab > comma && tab > semi) return '\t'
  return ','
}

function escapeMd(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function deduplicateHeaders(raw: string[]): string[] {
  const used = new Set<string>()
  return raw.map((name) => {
    const base = name.trim() || 'column'
    let candidate = base
    let n = 2
    while (used.has(candidate)) {
      candidate = `${base}_${n}`
      n += 1
    }
    used.add(candidate)
    return candidate
  })
}

function sqlIdent(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned && !/^\d/.test(cleaned) ? cleaned : `t_${cleaned || 'col'}`
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'NULL'
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value instanceof Date) return `'${value.toISOString().replace(/'/g, "''")}'`
  return `'${String(value).replace(/'/g, "''")}'`
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'sheet'
}

function decodeUtf8OrWin1252(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

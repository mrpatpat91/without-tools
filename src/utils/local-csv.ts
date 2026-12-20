/**
 * A deliberately small CSV processor for the browser.  It does not execute
 * queries, load a runtime, or use a worker supplied by a third party: callers
 * start every operation explicitly and retain the table in their own page.
 */
export const LOCAL_CSV_LIMITS = Object.freeze({
  // The browser keeps an interactive copy of the complete table for local
  // sorting, filtering, charts, and export.  Keep both the raw input and the
  // decoded/retained text bounded; these are deliberately lower than the
  // streaming native summary processor's envelope.
  maxInputBytes: 100 * 1024 * 1024,
  maxDecodedCharacters: 100_000_000,
  maxRows: 200_000,
  maxColumns: 100,
  maxCells: 5_000_000,
  maxCellCharacters: 16_384,
  maxTotalCharacters: 100_000_000,
  maxOutputBytes: 100 * 1024 * 1024,
  maxFilters: 8,
  maxFilterCharacters: 256,
  maxChartGroups: 24,
})

export type CsvDelimiter = ',' | ';' | '\t' | '|'
export type CsvSortDirection = 'asc' | 'desc'
export type CsvChartAggregation = 'count' | 'sum' | 'average'

export interface LocalCsvTable {
  columns: readonly string[]
  rows: readonly (readonly string[])[]
  delimiter: CsvDelimiter
  inputBytes: number
}

export interface LocalCsvLimits {
  maxInputBytes: number
  maxDecodedCharacters: number
  maxRows: number
  maxColumns: number
  maxCells: number
  maxCellCharacters: number
  maxTotalCharacters: number
  maxOutputBytes: number
  maxFilters: number
  maxFilterCharacters: number
  maxChartGroups: number
}

export interface LocalCsvParseOptions {
  limits?: Partial<LocalCsvLimits>
  signal?: AbortSignal
  yieldEvery?: number
  /** Testable/cooperative scheduling hook; defaults to a browser task yield. */
  yieldControl?: () => Promise<void>
  fallbackEncoding?: 'windows-1252'
}

/** The narrow subset of a selected File used by the streaming browser reader. */
export interface LocalCsvFile {
  readonly size: number
  stream(): ReadableStream<Uint8Array>
  slice?: (start?: number, end?: number) => Blob
}

export type CsvFilterOp = 'contains' | '=' | '≠' | '<' | '≤' | '>' | '≥'
export const CSV_FILTER_OPS: readonly CsvFilterOp[] = ['contains', '=', '≠', '<', '≤', '>', '≥']

export interface LocalCsvFilter {
  column: string
  value: string
  /** Defaults to a case-insensitive contains match. */
  op?: CsvFilterOp
}

/** Matches one cell. Numeric operators compare numbers when both sides are numeric, else text (case-insensitive). */
export function matchesCsvFilter(cell: string, op: CsvFilterOp, value: string): boolean {
  if (op === 'contains') return cell.toLowerCase().includes(value.toLowerCase())
  const a = finiteNumber(cell)
  const b = finiteNumber(value)
  let cmp: number
  if (a !== null && b !== null) cmp = a < b ? -1 : a > b ? 1 : 0
  else {
    if (op !== '=' && op !== '≠' && (a === null || b === null)) return false
    const x = cell.trim().toLowerCase()
    const y = value.trim().toLowerCase()
    cmp = x < y ? -1 : x > y ? 1 : 0
  }
  switch (op) {
    case '=': return cmp === 0
    case '≠': return cmp !== 0
    case '<': return cmp < 0
    case '≤': return cmp <= 0
    case '>': return cmp > 0
    default: return cmp >= 0
  }
}

/** Builds a table from raw cell rows (e.g. a spreadsheet sheet); first row is the header. */
export function tableFromRows(raw: readonly (readonly unknown[])[], inputBytes: number, limits?: Partial<LocalCsvLimits>): LocalCsvTable {
  const safe = resolvedLimits(limits)
  const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
  let width = 0
  for (const r of raw) width = Math.max(width, r.length)
  if (!width) throw new LocalCsvError('malformed')
  if (width > safe.maxColumns || raw.length - 1 > safe.maxRows) throw new LocalCsvError('limits')
  const columns = normalizeColumns(Array.from({ length: width }, (_, i) => text(raw[0][i])))
  const rows = raw.slice(1).map((r) => Array.from({ length: width }, (_, i) => text(r[i])))
  const table: LocalCsvTable = { columns, rows, delimiter: ',', inputBytes }
  validateTable(table, safe)
  return table
}

export interface LocalCsvSort {
  column: string
  direction: CsvSortDirection
}

export interface LocalCsvColumnSummary {
  column: string
  nonEmpty: number
  numeric: number
  min: number | null
  max: number | null
  sum: number | null
  average: number | null
}

export interface LocalCsvChartPoint {
  label: string
  value: number
  rows: number
}

export interface LocalCsvChart {
  aggregation: CsvChartAggregation
  points: readonly LocalCsvChartPoint[]
  omittedGroups: number
}

export type LocalCsvErrorCode = 'cancelled' | 'encoding' | 'limits' | 'malformed'

export class LocalCsvError extends Error {
  readonly code: LocalCsvErrorCode

  constructor(code: LocalCsvErrorCode) {
    super('The CSV file cannot be processed safely.')
    this.name = 'LocalCsvError'
    this.code = code
  }
}

const DELIMITERS: readonly CsvDelimiter[] = [',', ';', '\t', '|']

/** Parses an RFC 4180-style UTF-8 CSV byte buffer without loading rows into the DOM. */
export async function parseLocalCsv(
  bytes: Uint8Array,
  options: LocalCsvParseOptions = {},
): Promise<LocalCsvTable> {
  const limits = resolvedLimits(options.limits)
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > limits.maxInputBytes) throw new LocalCsvError('limits')
  checkCancelled(options.signal)

  let source: string
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    source = new TextDecoder('utf-16le').decode(bytes.subarray(2))
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    source = new TextDecoder('utf-16be').decode(bytes.subarray(2))
  } else {
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      if (options.fallbackEncoding === 'windows-1252') {
        source = new TextDecoder('windows-1252').decode(bytes)
      } else {
        throw new LocalCsvError('encoding')
      }
    }
  }
  return parseDecodedLocalCsv(source, bytes.byteLength, limits, options)
}

/**
 * Parses a selected Blob incrementally. It never makes a full ArrayBuffer
 * copy of the file, checks the byte and decoded-text envelopes while reading,
 * and cancels the reader as soon as the visible operation is aborted.
 */
export async function parseLocalCsvFile(file: LocalCsvFile, options: LocalCsvParseOptions = {}): Promise<LocalCsvTable> {
  if (file && typeof file.slice === 'function' && Number.isSafeInteger(file.size) && file.size >= 2) {
    const bom = new Uint8Array(await file.slice(0, 2).arrayBuffer())
    if (bom[0] === 0xff && bom[1] === 0xfe) {
      return parseLocalCsvFileWithEncoding(file, 'utf-16le', false, options)
    }
    if (bom[0] === 0xfe && bom[1] === 0xff) {
      return parseLocalCsvFileWithEncoding(file, 'utf-16be', false, options)
    }
  }
  try {
    return await parseLocalCsvFileWithEncoding(file, 'utf-8', true, options)
  } catch (error) {
    if (error instanceof LocalCsvError && error.code === 'encoding' && options.fallbackEncoding === 'windows-1252') {
      return parseLocalCsvFileWithEncoding(file, 'windows-1252', false, options)
    }
    throw error
  }
}

async function parseLocalCsvFileWithEncoding(
  file: LocalCsvFile,
  encoding: 'utf-8' | 'windows-1252' | 'utf-16le' | 'utf-16be',
  fatal: boolean,
  options: LocalCsvParseOptions,
): Promise<LocalCsvTable> {
  const limits = resolvedLimits(options.limits)
  if (!file || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > limits.maxInputBytes) {
    throw new LocalCsvError('limits')
  }
  checkCancelled(options.signal)

  const reader = file.stream().getReader()
  const decoder = new TextDecoder(encoding, { fatal })
  let inputBytes = 0
  let decodedCharacters = 0
  let sample = ''
  let parser: LocalCsvStreamParser | null = null
  let firstChunk = true
  const abortReader = () => { void reader.cancel() }
  options.signal?.addEventListener('abort', abortReader, { once: true })

  const consume = async (chunk: string): Promise<void> => {
    if (firstChunk && chunk.length > 0) {
      firstChunk = false
      if (chunk.startsWith('\uFEFF')) chunk = chunk.slice(1)
    }
    decodedCharacters += chunk.length
    if (decodedCharacters > limits.maxDecodedCharacters) throw new LocalCsvError('limits')
    if (!parser) {
      sample += chunk
      if (sample.length < 64 * 1024) return
      parser = new LocalCsvStreamParser(detectLocalCsvDelimiter(sample), inputBytes, limits, options)
      await parser.write(sample)
      sample = ''
      return
    }
    await parser.write(chunk)
  }

  try {
    while (true) {
      checkCancelled(options.signal)
      const { done, value } = await reader.read()
      checkCancelled(options.signal)
      if (done) break
      inputBytes += value.byteLength
      if (inputBytes > limits.maxInputBytes) throw new LocalCsvError('limits')
      try {
        await consume(decoder.decode(value, { stream: true }))
      } catch (error) {
        if (error instanceof TypeError) throw new LocalCsvError('encoding')
        throw error
      }
    }
    try {
      await consume(decoder.decode())
    } catch (error) {
      if (error instanceof TypeError) throw new LocalCsvError('encoding')
      throw error
    }
    if (!parser) parser = new LocalCsvStreamParser(detectLocalCsvDelimiter(sample), inputBytes, limits, options)
    if (sample) await parser.write(sample)
    return parser.finish(inputBytes)
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (options.signal?.aborted) throw new LocalCsvError('cancelled')
    throw error
  } finally {
    options.signal?.removeEventListener('abort', abortReader)
    reader.releaseLock()
  }
}

async function parseDecodedLocalCsv(
  source: string,
  inputBytes: number,
  limits: LocalCsvLimits,
  options: LocalCsvParseOptions,
): Promise<LocalCsvTable> {
  if (source.startsWith('\uFEFF')) source = source.slice(1)
  if (source.length > limits.maxDecodedCharacters) throw new LocalCsvError('limits')
  const parser = new LocalCsvStreamParser(detectLocalCsvDelimiter(source), inputBytes, limits, options)
  await parser.write(source)
  return parser.finish()
}

/** Stateful RFC-4180 parser that remains correct when a quote or CRLF crosses a Blob chunk. */
class LocalCsvStreamParser {
  private readonly rows: string[][] = []
  private columns: string[] | null = null
  private totalCells = 0
  private totalCharacters = 0
  private fields: string[] = []
  private cell = ''
  private inQuotes = false
  private quotePending = false
  private quotedCellClosed = false
  private atCellStart = true
  private recordTouched = false
  private skipLineFeed = false
  private quotedSkipLineFeed = false
  private scannedCharacters = 0
  private readonly yieldEvery: number
  private readonly yieldControl: () => Promise<void>
  private readonly delimiter: CsvDelimiter
  private readonly inputBytes: number
  private readonly limits: LocalCsvLimits
  private readonly options: LocalCsvParseOptions

  constructor(
    delimiter: CsvDelimiter,
    inputBytes: number,
    limits: LocalCsvLimits,
    options: LocalCsvParseOptions,
  ) {
    this.delimiter = delimiter
    this.inputBytes = inputBytes
    this.limits = limits
    this.options = options
    this.yieldEvery = positiveInteger(options.yieldEvery, 8_192)
    this.yieldControl = options.yieldControl ?? browserYield
  }

  async write(source: string): Promise<void> {
    for (const character of source) {
      if (this.scannedCharacters > 0 && this.scannedCharacters % this.yieldEvery === 0) {
        checkCancelled(this.options.signal)
        await this.yieldControl()
        checkCancelled(this.options.signal)
      }
      this.scannedCharacters += 1
      this.consume(character)
    }
  }

  finish(inputBytes = this.inputBytes): LocalCsvTable {
    if (this.quotePending) {
      this.quotePending = false
      this.inQuotes = false
      this.quotedCellClosed = true
    }
    if (this.inQuotes) throw new LocalCsvError('malformed')
    if (this.recordTouched || this.fields.length || this.cell.length) this.completeRecord()
    if (!this.columns) throw new LocalCsvError('malformed')
    return { columns: this.columns, rows: this.rows, delimiter: this.delimiter, inputBytes }
  }

  private consume(character: string): void {
    if (this.inQuotes) {
      this.consumeQuoted(character)
      return
    }
    this.consumeUnquoted(character)
  }

  private consumeQuoted(character: string): void {
    if (this.quotePending) {
      this.quotePending = false
      if (character === '"') {
        this.cell += '"'
        this.recordTouched = true
        this.assertCellLimit()
        return
      }
      this.inQuotes = false
      this.quotedCellClosed = true
      this.consumeUnquoted(character)
      return
    }
    if (this.quotedSkipLineFeed) {
      this.quotedSkipLineFeed = false
      if (character === '\n') return
    }
    if (character === '"') {
      this.quotePending = true
      return
    }
    if (character === '\r') {
      this.cell += '\n'
      this.recordTouched = true
      this.quotedSkipLineFeed = true
      this.assertCellLimit()
      return
    }
    this.cell += character
    this.recordTouched = true
    this.assertCellLimit()
  }

  private consumeUnquoted(character: string): void {
    if (this.skipLineFeed) {
      this.skipLineFeed = false
      if (character === '\n') return
    }
    if (character === this.delimiter) {
      this.completeCell()
      this.recordTouched = true
      return
    }
    if (character === '\n' || character === '\r') {
      this.completeRecord()
      this.skipLineFeed = character === '\r'
      return
    }
    if (character === '"') {
      if (!this.atCellStart || this.quotedCellClosed) throw new LocalCsvError('malformed')
      this.inQuotes = true
      this.recordTouched = true
      return
    }
    if (this.quotedCellClosed) throw new LocalCsvError('malformed')
    this.cell += character
    this.recordTouched = true
    this.atCellStart = false
    this.assertCellLimit()
  }

  private completeCell(): void {
    this.assertCellLimit()
    this.totalCharacters += this.cell.length
    if (this.totalCharacters > this.limits.maxTotalCharacters) throw new LocalCsvError('limits')
    this.fields.push(this.cell)
    this.cell = ''
    this.quotedCellClosed = false
    this.atCellStart = true
  }

  private completeRecord(): void {
    this.completeCell()
    if (!this.columns) {
      if (!this.fields.some((value) => value.trim())) throw new LocalCsvError('malformed')
      if (this.fields.length > this.limits.maxColumns) throw new LocalCsvError('limits')
      this.columns = normalizeColumns(this.fields)
      this.totalCells += this.columns.length
      if (this.totalCells > this.limits.maxCells) throw new LocalCsvError('limits')
    } else {
      if (this.fields.length > this.columns.length) throw new LocalCsvError('malformed')
      while (this.fields.length < this.columns.length) this.fields.push('')
      if (this.rows.length >= this.limits.maxRows || this.totalCells + this.fields.length > this.limits.maxCells) {
        throw new LocalCsvError('limits')
      }
      this.rows.push(this.fields)
      this.totalCells += this.fields.length
    }
    this.fields = []
    this.recordTouched = false
    this.atCellStart = true
  }

  private assertCellLimit(): void {
    if (this.cell.length > this.limits.maxCellCharacters) throw new LocalCsvError('limits')
  }
}

/** Detects a common CSV delimiter while ignoring separators inside quoted fields. */
export function detectLocalCsvDelimiter(source: string): CsvDelimiter {
  const sample = source.slice(0, 64 * 1024)
  let winner = DELIMITERS[0]
  let bestConsistency = 0
  let bestSupport = 0

  for (const delimiter of DELIMITERS) {
    const records = delimiterCountsByRecord(sample, delimiter)
    if (!records.length || records[0] === 0) continue
    const frequencies = new Map<number, number>()
    for (const count of records) frequencies.set(count, (frequencies.get(count) ?? 0) + 1)
    let support = 0
    for (const [count, frequency] of frequencies) {
      if (frequency > support || (frequency === support && count === records[0])) {
        support = frequency
      }
    }
    const consistency = support / records.length
    if (consistency > bestConsistency || (consistency === bestConsistency && support > bestSupport)) {
      winner = delimiter
      bestConsistency = consistency
      bestSupport = support
    }
  }
  return winner
}

/** Applies bounded case-insensitive contains filters to an already parsed table. */
export async function filterLocalCsv(
  table: LocalCsvTable,
  filters: readonly LocalCsvFilter[],
  options: LocalCsvParseOptions = {},
): Promise<LocalCsvTable> {
  const limits = resolvedLimits(options.limits)
  validateTable(table, limits)
  checkCancelled(options.signal)
  if (filters.length > limits.maxFilters) throw new LocalCsvError('limits')
  const prepared = filters.map((filter) => {
    const { column, value } = filter
    if (typeof value !== 'string' || value.length > limits.maxFilterCharacters) throw new LocalCsvError('limits')
    const index = table.columns.indexOf(column)
    if (index < 0) throw new RangeError('Unknown CSV column.')
    return { index, value, op: (filter.op ?? 'contains') as CsvFilterOp }
  }).filter(({ value }) => value.length > 0)
  if (!prepared.length) return table

  const rows: string[][] = []
  const yieldEvery = positiveInteger(options.yieldEvery, 1_024)
  const yieldControl = options.yieldControl ?? browserYield
  for (let index = 0; index < table.rows.length; index += 1) {
    if (index > 0 && index % yieldEvery === 0) {
      checkCancelled(options.signal)
      await yieldControl()
      checkCancelled(options.signal)
    }
    const row = table.rows[index]
    if (prepared.every((filter) => matchesCsvFilter(row[filter.index] ?? '', filter.op, filter.value))) {
      rows.push([...row])
    }
  }
  return { ...table, columns: [...table.columns], rows }
}

/** Returns a stable local sort. Empty values are consistently placed last. */
export function sortLocalCsv(table: LocalCsvTable, sort: LocalCsvSort, limits?: Partial<LocalCsvLimits>): LocalCsvTable {
  const safeLimits = resolvedLimits(limits)
  validateTable(table, safeLimits)
  const index = table.columns.indexOf(sort.column)
  if (index < 0 || !['asc', 'desc'].includes(sort.direction)) throw new RangeError('Unknown CSV sort.')
  const multiplier = sort.direction === 'asc' ? 1 : -1
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const rows = table.rows.map((row, rowIndex) => ({ row: [...row], rowIndex }))
  rows.sort((left, right) => {
    const first = left.row[index] ?? ''
    const second = right.row[index] ?? ''
    if (!first && second) return 1
    if (first && !second) return -1
    return collator.compare(first, second) * multiplier || left.rowIndex - right.rowIndex
  })
  return { ...table, columns: [...table.columns], rows: rows.map(({ row }) => row) }
}

export function summarizeLocalCsv(table: LocalCsvTable, limits?: Partial<LocalCsvLimits>): readonly LocalCsvColumnSummary[] {
  const safeLimits = resolvedLimits(limits)
  validateTable(table, safeLimits)
  return table.columns.map((column, index) => {
    let nonEmpty = 0
    let numeric = 0
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    let sum = 0
    let sumOverflowed = false
    for (const row of table.rows) {
      const value = row[index] ?? ''
      if (value.trim()) nonEmpty += 1
      const numericValue = finiteNumber(value)
      if (numericValue === null) continue
      numeric += 1
      min = Math.min(min, numericValue)
      max = Math.max(max, numericValue)
      sum += numericValue
      if (!Number.isFinite(sum)) sumOverflowed = true
    }
    const safeSum = numeric && !sumOverflowed ? sum : null
    return {
      column,
      nonEmpty,
      numeric,
      min: numeric ? min : null,
      max: numeric ? max : null,
      sum: safeSum,
      average: safeSum === null ? null : safeSum / numeric,
    }
  })
}

export function chartLocalCsv(
  table: LocalCsvTable,
  groupColumn: string,
  aggregation: CsvChartAggregation,
  valueColumn?: string,
  limits?: Partial<LocalCsvLimits>,
): LocalCsvChart {
  const safeLimits = resolvedLimits(limits)
  validateTable(table, safeLimits)
  const groupIndex = table.columns.indexOf(groupColumn)
  const valueIndex = valueColumn === undefined ? -1 : table.columns.indexOf(valueColumn)
  if (groupIndex < 0 || !['count', 'sum', 'average'].includes(aggregation)) throw new RangeError('Unknown CSV chart.')
  if (aggregation !== 'count' && valueIndex < 0) throw new RangeError('A numeric chart column is required.')

  const groups = new Map<string, { rows: number; numeric: number; sum: number }>()
  for (const row of table.rows) {
    const label = (row[groupIndex] ?? '').trim() || '(empty)'
    const group = groups.get(label) ?? { rows: 0, numeric: 0, sum: 0 }
    group.rows += 1
    if (aggregation !== 'count') {
      const value = finiteNumber(row[valueIndex] ?? '')
      if (value !== null) {
        group.numeric += 1
        group.sum += value
        if (!Number.isFinite(group.sum)) throw new LocalCsvError('limits')
      }
    }
    groups.set(label, group)
  }
  const points = [...groups].flatMap(([label, group]) => {
    if (aggregation !== 'count' && group.numeric === 0) return []
    const value = aggregation === 'count'
      ? group.rows
      : aggregation === 'sum'
        ? group.sum
        : group.sum / group.numeric
    return Number.isFinite(value) ? [{ label, rows: group.rows, value }] : []
  })
  points.sort((left, right) => right.value - left.value || left.label.localeCompare(right.label))
  return {
    aggregation,
    points: points.slice(0, safeLimits.maxChartGroups),
    omittedGroups: Math.max(0, points.length - safeLimits.maxChartGroups),
  }
}

/** Creates a UTF-8 CSV export with BOM (Excel-safe) and neutralizes spreadsheet formula prefixes. */
export function exportLocalCsv(table: LocalCsvTable, limits?: Partial<LocalCsvLimits>): Uint8Array {
  const safeLimits = resolvedLimits(limits)
  validateTable(table, safeLimits)
  const encoder = new TextEncoder()
  const lines = [table.columns, ...table.rows]
  const bom = new Uint8Array([0xef, 0xbb, 0xbf])
  const chunks: Uint8Array[] = [bom]
  let length = bom.byteLength
  if (length > safeLimits.maxOutputBytes) throw new LocalCsvError('limits')
  for (const row of lines) {
    const chunk = encoder.encode(`${row.map(escapedExportCell).join(',')}\r\n`)
    length += chunk.byteLength
    if (length > safeLimits.maxOutputBytes) throw new LocalCsvError('limits')
    chunks.push(chunk)
  }
  const output = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

function normalizeColumns(fields: readonly string[]): string[] {
  const used = new Set<string>()
  return fields.map((field, index) => {
    const base = field.trim() || `Column ${index + 1}`
    let candidate = base
    let suffix = 2
    while (used.has(candidate)) {
      candidate = `${base} (${suffix})`
      suffix += 1
    }
    used.add(candidate)
    return candidate
  })
}

function escapedExportCell(value: string): string {
  const protectedValue = /^[\t\r\n ]*[=+\-@]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(protectedValue) ? `"${protectedValue.replace(/"/g, '""')}"` : protectedValue
}

function finiteNumber(value: string): number | null {
  const trimmed = value.trim()
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    const number = Number(trimmed)
    return Number.isFinite(number) ? number : null
  }
  // Support German decimal format (e.g. "1.234,56" or "42,50").
  if (/^[+-]?(?:\d{1,3}(?:\.\d{3})+,\d+|\d+,\d+)$/.test(trimmed)) {
    const number = Number(trimmed.replace(/\./g, '').replace(',', '.'))
    return Number.isFinite(number) ? number : null
  }
  return null
}

function delimiterCountsByRecord(source: string, delimiter: CsvDelimiter): number[] {
  const records: number[] = []
  let count = 0
  let inQuotes = false
  let recordTouched = false
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    const next = source[index + 1]
    if (character === '"') {
      if (inQuotes && next === '"') {
        index += 1
        recordTouched = true
      } else {
        inQuotes = !inQuotes
        recordTouched = true
      }
      continue
    }
    if (inQuotes) {
      recordTouched = true
      continue
    }
    if (character === delimiter) {
      count += 1
      recordTouched = true
      continue
    }
    if (character === '\n' || character === '\r') {
      if (recordTouched) records.push(count)
      count = 0
      recordTouched = false
      if (character === '\r' && next === '\n') index += 1
      continue
    }
    recordTouched = true
  }
  if (recordTouched) records.push(count)
  return records
}

function validateTable(table: LocalCsvTable, limits: LocalCsvLimits): void {
  if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) throw new TypeError('Invalid CSV table.')
  if (!table.columns.length || table.columns.length > limits.maxColumns || table.rows.length > limits.maxRows) {
    throw new LocalCsvError('limits')
  }
  let cells = table.columns.length
  let characters = 0
  for (const column of table.columns) {
    if (typeof column !== 'string' || column.length > limits.maxCellCharacters) throw new LocalCsvError('limits')
    characters += column.length
  }
  for (const row of table.rows) {
    if (!Array.isArray(row) || row.length !== table.columns.length) throw new TypeError('Invalid CSV row.')
    cells += row.length
    for (const value of row) {
      if (typeof value !== 'string' || value.length > limits.maxCellCharacters) throw new LocalCsvError('limits')
      characters += value.length
    }
  }
  if (cells > limits.maxCells || characters > limits.maxTotalCharacters) throw new LocalCsvError('limits')
}

function resolvedLimits(overrides: Partial<LocalCsvLimits> | undefined): LocalCsvLimits {
  const candidate = { ...LOCAL_CSV_LIMITS, ...overrides }
  for (const value of Object.values(candidate)) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('CSV limits must be positive integers.')
  }
  return candidate
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return value === undefined ? fallback : Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function checkCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new LocalCsvError('cancelled')
}

function browserYield(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

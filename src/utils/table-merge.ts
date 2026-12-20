import { quoteIdentifier } from './csv-analysis'

export type TableMergeFileFormat = 'csv' | 'xlsx'
export type TableMergeMode = 'append' | 'deduplicate'

export interface NormalizedMergeTable {
  columns: string[]
  rows: string[][]
}

interface TableRowReference {
  table: number
  row: number
}

export interface TableMergePlan {
  columns: string[]
  tables: readonly NormalizedMergeTable[]
  columnMappings: number[][]
  mode: TableMergeMode
  rowCount: number
  deduplicatedRows: TableRowReference[] | null
}

export interface TableMergeQueryPlan {
  columns: string[]
  fileOrdinalColumn: string
  rowOrdinalColumn: string
  rankColumn: string
  query: string
}

export function detectTableMergeFileFormat(name: string): TableMergeFileFormat | null {
  const match = name.trim().match(/\.([^.]+)$/)
  const extension = match?.[1]?.toLowerCase()
  return extension === 'csv' || extension === 'xlsx' ? extension : null
}

export function normalizeTabularRows(rows: readonly (readonly unknown[])[], fallbackHeader = 'Column'): NormalizedMergeTable {
  if (!rows.length) return { columns: [], rows: [] }
  let width = 0
  for (const row of rows) width = Math.max(width, row.length)
  if (!width) return { columns: [], rows: [] }

  const header = rows[0] ?? []
  const used = new Set<string>()
  const columns = Array.from({ length: width }, (_, index) => {
    const headerValue = normalizeCell(header[index])
    const normalized = (index === 0 ? headerValue.replace(/^\uFEFF/, '') : headerValue).trim()
    const base = normalized || `${fallbackHeader} ${index + 1}`
    let candidate = base
    let suffix = 2
    while (used.has(candidate)) {
      candidate = `${base} (${suffix})`
      suffix += 1
    }
    used.add(candidate)
    return candidate
  })

  const normalizedRows = rows.slice(1).map((row) => columns.map((_, index) => normalizeCell(row[index])))
  return { columns, rows: normalizedRows }
}

export function commonTableColumns(tables: readonly NormalizedMergeTable[]): string[] {
  if (!tables.length) return []
  return tables[0].columns.filter((column) => tables.every((table) => table.columns.includes(column)))
}

export function buildTableMergePlan(
  tables: readonly NormalizedMergeTable[],
  mode: TableMergeMode,
  keyColumn?: string,
): TableMergePlan {
  if (tables.length < 2) throw new TypeError('At least two tables are required.')
  for (const table of tables) validateTable(table)

  const columns: string[] = []
  const knownColumns = new Set<string>()
  for (const table of tables) {
    for (const column of table.columns) {
      if (knownColumns.has(column)) continue
      knownColumns.add(column)
      columns.push(column)
    }
  }

  const columnMappings = tables.map((table) => {
    const positions = new Map(table.columns.map((column, index) => [column, index]))
    return columns.map((column) => positions.get(column) ?? -1)
  })

  if (mode === 'append') {
    return {
      columns,
      tables,
      columnMappings,
      mode,
      rowCount: tables.reduce((total, table) => total + table.rows.length, 0),
      deduplicatedRows: null,
    }
  }

  if (mode !== 'deduplicate') throw new TypeError('Unknown table merge mode.')
  if (!keyColumn || !tables.every((table) => table.columns.includes(keyColumn))) {
    throw new TypeError('The key column must exist in every table.')
  }

  const latestByKey = new Map<string, TableRowReference>()
  tables.forEach((table, tableIndex) => {
    const keyIndex = table.columns.indexOf(keyColumn)
    table.rows.forEach((row, rowIndex) => {
      const key = row[keyIndex] ?? ''
      if (latestByKey.has(key)) latestByKey.delete(key)
      latestByKey.set(key, { table: tableIndex, row: rowIndex })
    })
  })
  const deduplicatedRows = [...latestByKey.values()]
  return {
    columns,
    tables,
    columnMappings,
    mode,
    rowCount: deduplicatedRows.length,
    deduplicatedRows,
  }
}

export function* iterateTableMergeRows(plan: TableMergePlan): IterableIterator<string[]> {
  if (plan.mode === 'append') {
    for (let tableIndex = 0; tableIndex < plan.tables.length; tableIndex += 1) {
      const table = plan.tables[tableIndex]
      for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
        yield materializeRow(plan, { table: tableIndex, row: rowIndex })
      }
    }
    return
  }
  for (const reference of plan.deduplicatedRows ?? []) yield materializeRow(plan, reference)
}

export function createTableMergeCsvParts(
  plan: TableMergePlan,
  targetChunkLength = 1_048_576,
  maximumBytes = Number.POSITIVE_INFINITY,
): string[] {
  return createCsvParts(plan.columns, iterateTableMergeRows(plan), targetChunkLength, maximumBytes)
}

export function createNormalizedTableCsvParts(
  table: NormalizedMergeTable,
  targetChunkLength = 1_048_576,
  maximumBytes = Number.POSITIVE_INFINITY,
): string[] {
  validateTable(table)
  return createCsvParts(table.columns, table.rows, targetChunkLength, maximumBytes)
}

export function buildTableMergeQuery(
  tableColumns: readonly (readonly string[])[],
  tableNames: readonly string[],
  mode: TableMergeMode,
  keyColumn?: string,
): TableMergeQueryPlan {
  if (tableColumns.length < 2 || tableNames.length !== tableColumns.length) {
    throw new TypeError('Exactly one database table name is required per input table.')
  }
  const columns: string[] = []
  const usedColumns = new Set<string>()
  for (const sourceColumns of tableColumns) {
    if (!sourceColumns.length || sourceColumns.some((column) => !column) || new Set(sourceColumns).size !== sourceColumns.length) {
      throw new TypeError('Database input columns must be non-empty and unique.')
    }
    for (const column of sourceColumns) {
      if (usedColumns.has(column)) continue
      usedColumns.add(column)
      columns.push(column)
    }
  }
  if (new Set(tableNames).size !== tableNames.length || tableNames.some((name) => !name)) {
    throw new TypeError('Database table names must be non-empty and unique.')
  }
  if (mode === 'deduplicate' && (!keyColumn || !tableColumns.every((source) => source.includes(keyColumn)))) {
    throw new TypeError('The key column must exist in every table.')
  }
  if (mode !== 'append' && mode !== 'deduplicate') throw new TypeError('Unknown table merge mode.')

  const fileOrdinalColumn = reserveColumnName('__lokal_file_no', usedColumns)
  const rowOrdinalColumn = reserveColumnName('__lokal_row_no', usedColumns)
  const rankColumn = reserveColumnName('__lokal_key_rank', usedColumns)
  const union = tableColumns.map((sourceColumns, tableIndex) => {
    const available = new Set(sourceColumns)
    const values = columns.map((column) => available.has(column)
      ? quoteIdentifier(column)
      : `NULL::VARCHAR AS ${quoteIdentifier(column)}`)
    return `SELECT ${tableIndex}::BIGINT AS ${quoteIdentifier(fileOrdinalColumn)}, ${quoteIdentifier(rowOrdinalColumn)}, ${values.join(', ')} FROM ${quoteIdentifier(tableNames[tableIndex])}`
  }).join('\nUNION ALL\n')
  const selectedColumns = columns.map(quoteIdentifier).join(', ')

  const query = mode === 'append'
    ? `SELECT ${selectedColumns}\nFROM (\n${union}\n) AS ${quoteIdentifier('__lokal_union')}\nORDER BY ${quoteIdentifier(fileOrdinalColumn)}, ${quoteIdentifier(rowOrdinalColumn)}`
    : `SELECT ${selectedColumns}\nFROM (\n  SELECT *, ROW_NUMBER() OVER (PARTITION BY ${quoteIdentifier(keyColumn as string)} ORDER BY ${quoteIdentifier(fileOrdinalColumn)} DESC, ${quoteIdentifier(rowOrdinalColumn)} DESC) AS ${quoteIdentifier(rankColumn)}\n  FROM (\n${indent(union, 4)}\n  ) AS ${quoteIdentifier('__lokal_union')}\n) AS ${quoteIdentifier('__lokal_ranked')}\nWHERE ${quoteIdentifier(rankColumn)} = 1\nORDER BY ${quoteIdentifier(fileOrdinalColumn)}, ${quoteIdentifier(rowOrdinalColumn)}`

  return { columns, fileOrdinalColumn, rowOrdinalColumn, rankColumn, query }
}

function createCsvParts(
  columns: readonly string[],
  rows: Iterable<readonly string[]>,
  targetChunkLength: number,
  maximumBytes: number,
): string[] {
  if (!Number.isFinite(targetChunkLength) || targetChunkLength < 1) throw new RangeError('CSV chunk size must be positive.')
  if (!(maximumBytes > 0)) throw new RangeError('CSV byte limit must be positive.')
  const parts: string[] = []
  let chunk = ''
  let totalBytes = 0
  const encoder = new TextEncoder()

  const appendLine = (cells: readonly string[]): void => {
    const line = `${cells.map(csvCell).join(',')}\r\n`
    totalBytes += encoder.encode(line).byteLength
    if (!Number.isSafeInteger(totalBytes) || totalBytes > maximumBytes) {
      throw new RangeError('CSV output exceeds the safe byte limit.')
    }
    if (chunk && chunk.length + line.length > targetChunkLength) {
      parts.push(chunk)
      chunk = ''
    }
    if (!chunk && line.length >= targetChunkLength) parts.push(line)
    else chunk += line
  }

  appendLine(columns)
  for (const row of rows) appendLine(row)
  if (chunk) parts.push(chunk)
  return parts
}

export function tableMergeOutputName(sourceName: string, english: boolean): string {
  const fallback = english ? 'tables' : 'tabellen'
  const suffix = english ? 'merged' : 'zusammengefuehrt'
  const rawStem = sourceName.trim().replace(/\.(?:csv|xlsx)$/i, '').trim()
  const sanitized = rawStem
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|%]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[. -]+|[. -]+$/g, '')
  const stem = [...(sanitized || fallback)].slice(0, 80).join('').trim() || fallback
  return `${stem}-${suffix}.csv`
}

function validateTable(table: NormalizedMergeTable): void {
  if (!table.columns.length) throw new TypeError('A table requires at least one column.')
  if (table.columns.some((column) => !column)) throw new TypeError('Column names must not be empty.')
  if (new Set(table.columns).size !== table.columns.length) throw new TypeError('Column names must be unique.')
}

function materializeRow(plan: TableMergePlan, reference: TableRowReference): string[] {
  const table = plan.tables[reference.table]
  const row = table?.rows[reference.row] ?? []
  const mapping = plan.columnMappings[reference.table] ?? []
  return mapping.map((sourceIndex) => sourceIndex < 0 ? '' : row[sourceIndex] ?? '')
}

function normalizeCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString()
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  try {
    const serialized = JSON.stringify(value)
    return serialized ?? String(value)
  } catch {
    return String(value)
  }
}

function csvCell(value: string): string {
  const spreadsheetSafeValue = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@]/u.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(spreadsheetSafeValue)
    ? `"${spreadsheetSafeValue.replace(/"/g, '""')}"`
    : spreadsheetSafeValue
}

function reserveColumnName(base: string, used: Set<string>): string {
  let name = base
  while (used.has(name)) name = `${name}_`
  used.add(name)
  return name
}

function indent(value: string, spaces: number): string {
  const prefix = ' '.repeat(Math.max(0, spaces))
  return value.split('\n').map((line) => `${prefix}${line}`).join('\n')
}

export type SortDirection = 'asc' | 'desc'

export interface ColumnFilter {
  column: string
  value: string
}

export interface SortSpec {
  column: string
  direction: SortDirection
}

export interface TableQueryOptions {
  table?: string
  ordinalColumn?: string
  filters?: readonly ColumnFilter[]
  sort?: SortSpec | null
}

export type SqlValidationCode =
  | 'empty'
  | 'syntax'
  | 'multiple'
  | 'not-read-only'
  | 'external'

export type SqlValidationResult =
  | { ok: true; query: string }
  | { ok: false; code: SqlValidationCode }

export interface VirtualWindowInput {
  scrollTop: number
  scrollHeight: number
  viewportHeight: number
  totalRows: number
  rowHeight?: number
  overscan?: number
}

export interface VirtualWindow {
  start: number
  end: number
}

export async function xlsxSheetToCsv(
  file: Pick<File, 'arrayBuffer'>,
  name: string,
  xlsx: typeof import('xlsx'),
): Promise<string> {
  const workbook = xlsx.read(await file.arrayBuffer(), {
    type: 'array',
    dense: true,
    cellDates: true,
    cellFormula: false,
    cellHTML: false,
    sheets: [name],
  })
  const worksheet = workbook.Sheets[name]
  return worksheet ? xlsx.utils.sheet_to_csv(worksheet, { blankrows: false, RS: '\n' }) : ''
}

const BLOCKED_SQL = /\b(?:alter|attach|call|checkpoint|comment|copy|create|delete|detach|drop|export|force|grant|import|insert|install|load|merge|pragma|reset|revoke|set|truncate|update|use|vacuum)\b|\b(?:read|scan)_[a-z0-9_]*\b|\b[a-z0-9_]+_(?:scan|attach|query|secret)\b|\b(?:glob|query|query_table)\s*\(/i
const EXTERNAL_FUNCTION = /\b(?:http|https|s3|gs|azure|sqlite|postgres|mysql|iceberg|delta)_[a-z0-9_]*\b/i
const EXTERNAL_LITERAL = /^\s*(?:https?|s3|gs|azure|file|opfs):/i

export function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

export function quoteSqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export function buildWhereClause(filters: readonly ColumnFilter[] = []): string {
  const predicates = filters
    .filter(({ value }) => value.trim().length > 0)
    .map(({ column, value }) => `contains(lower(coalesce(CAST(${quoteIdentifier(column)} AS VARCHAR), '')), lower(${quoteSqlString(value.trim())}))`)
  return predicates.length ? ` WHERE ${predicates.join(' AND ')}` : ''
}

export function buildTableQuery({
  table = 'data',
  ordinalColumn = '__lokal_row_no',
  filters = [],
  sort = null,
}: TableQueryOptions = {}): string {
  const order = sort
    ? `${quoteIdentifier(sort.column)} ${sort.direction.toUpperCase()} NULLS LAST, ${quoteIdentifier(ordinalColumn)} ASC`
    : `${quoteIdentifier(ordinalColumn)} ASC`
  return `SELECT * EXCLUDE (${quoteIdentifier(ordinalColumn)}) FROM ${quoteIdentifier(table)}${buildWhereClause(filters)} ORDER BY ${order}`
}

export function buildPageQuery(query: string, start: number, size: number): string {
  const safeStart = Math.max(0, Math.floor(start))
  const safeSize = Math.max(1, Math.min(500, Math.floor(size)))
  return `${query} LIMIT ${safeSize} OFFSET ${safeStart}`
}

export function buildResultCountQuery(query: string): string {
  return `SELECT COUNT(*) AS total FROM ${resultSubquery(query)} AS "__lokal_result_count"`
}

export function buildResultDescribeQuery(query: string): string {
  return `DESCRIBE SELECT * FROM ${resultSubquery(query)} AS "__lokal_result_description"`
}

export function buildResultPageQuery(query: string, start: number, size: number): string {
  return buildPageQuery(
    `SELECT * FROM ${resultSubquery(query)} AS "__lokal_result_page"`,
    start,
    size,
  )
}

export function validateReadOnlySql(source: string): SqlValidationResult {
  const trimmed = source.trim()
  if (!trimmed) return { ok: false, code: 'empty' }

  const scanned = scanSql(trimmed)
  if (!scanned) return { ok: false, code: 'syntax' }
  if (scanned.code.includes('$')) return { ok: false, code: 'syntax' }
  if (scanned.quotedCalls.length) return { ok: false, code: 'not-read-only' }

  const semicolons = Array.from(scanned.code.matchAll(/;/g))
  if (semicolons.length > 1) return { ok: false, code: 'multiple' }
  const semicolonIndex = semicolons[0]?.index
  if (semicolonIndex !== undefined && scanned.code.slice(semicolonIndex + 1).trim()) {
    return { ok: false, code: 'multiple' }
  }

  const query = semicolonIndex === undefined
    ? trimmed
    : `${trimmed.slice(0, semicolonIndex)}${trimmed.slice(semicolonIndex + 1)}`.trim()
  const code = (semicolonIndex === undefined
    ? scanned.code
    : `${scanned.code.slice(0, semicolonIndex)}${scanned.code.slice(semicolonIndex + 1)}`).trim()
  if (!/^(?:select|with)\b/i.test(code)) return { ok: false, code: 'not-read-only' }
  if (BLOCKED_SQL.test(code)) return { ok: false, code: 'not-read-only' }
  if (EXTERNAL_FUNCTION.test(code)) return { ok: false, code: 'external' }
  if (scanned.literals.some((literal) => EXTERNAL_LITERAL.test(literal))) {
    return { ok: false, code: 'external' }
  }
  return { ok: true, query }
}

export function prepareReadOnlySql(query: string): string {
  return `${query}\n`
}

export function virtualSpacerHeight(
  totalRows: number,
  rowHeight = 38,
  minimum = 420,
  maximum = 8_000_000,
): number {
  const rows = Math.max(0, Math.floor(totalRows))
  return Math.max(minimum, Math.min(maximum, rows * rowHeight + rowHeight))
}

export function calculateVirtualWindow({
  scrollTop,
  scrollHeight,
  viewportHeight,
  totalRows,
  rowHeight = 38,
  overscan = 6,
}: VirtualWindowInput): VirtualWindow {
  const rows = Math.max(0, Math.floor(totalRows))
  if (!rows) return { start: 0, end: 0 }

  const safeRowHeight = Math.max(1, rowHeight)
  const safeOverscan = Math.max(0, Math.floor(overscan))
  const visibleRows = Math.max(1, Math.ceil(Math.max(1, viewportHeight) / safeRowHeight))
  const windowSize = Math.min(rows, visibleRows + safeOverscan * 2)
  const maxStart = Math.max(0, rows - windowSize)
  const maxScroll = Math.max(0, scrollHeight - viewportHeight)
  const ratio = maxScroll > 0 ? clamp(scrollTop / maxScroll, 0, 1) : 0
  const start = Math.round(ratio * maxStart)
  return { start, end: Math.min(rows, start + windowSize) }
}

interface SqlScan {
  code: string
  literals: string[]
  quotedCalls: string[]
}

function scanSql(source: string): SqlScan | null {
  let code = ''
  const literals: string[] = []
  const quotedCalls: string[] = []
  let index = 0

  while (index < source.length) {
    const char = source[index]
    const next = source[index + 1]

    if (char === '-' && next === '-') {
      code += '  '
      index += 2
      while (index < source.length && source[index] !== '\n') {
        code += ' '
        index += 1
      }
      continue
    }

    if (char === '/' && next === '*') {
      code += '  '
      index += 2
      let depth = 1
      while (index < source.length && depth > 0) {
        if (source[index] === '/' && source[index + 1] === '*') {
          depth += 1
          code += '  '
          index += 2
        } else if (source[index] === '*' && source[index + 1] === '/') {
          depth -= 1
          code += '  '
          index += 2
        } else {
          code += source[index] === '\n' ? '\n' : ' '
          index += 1
        }
      }
      if (depth > 0) return null
      continue
    }

    if (char === "'") {
      let literal = ''
      code += ' '
      index += 1
      let closed = false
      while (index < source.length) {
        if (source[index] === "'" && source[index + 1] === "'") {
          literal += "'"
          code += '  '
          index += 2
        } else if (source[index] === "'") {
          code += ' '
          index += 1
          closed = true
          break
        } else {
          literal += source[index]
          code += source[index] === '\n' ? '\n' : ' '
          index += 1
        }
      }
      if (!closed) return null
      literals.push(literal)
      continue
    }

    if (char === '"') {
      let identifier = ''
      code += ' '
      index += 1
      let closed = false
      while (index < source.length) {
        if (source[index] === '"' && source[index + 1] === '"') {
          identifier += '"'
          code += '  '
          index += 2
        } else if (source[index] === '"') {
          code += ' '
          index += 1
          closed = true
          break
        } else {
          identifier += source[index]
          code += source[index] === '\n' ? '\n' : ' '
          index += 1
        }
      }
      if (!closed) return null
      let lookahead = index
      while (/\s/.test(source[lookahead] ?? '')) lookahead += 1
      if (source[lookahead] === '(') quotedCalls.push(identifier)
      continue
    }

    code += char
    index += 1
  }

  return { code, literals, quotedCalls }
}

function resultSubquery(query: string): string {
  const terminated = query.endsWith('\n') ? query : `${query}\n`
  return `(\n${terminated})`
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

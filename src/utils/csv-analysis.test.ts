import { describe, expect, it } from 'vitest'
import {
  buildTableQuery,
  buildPageQuery,
  buildResultCountQuery,
  buildResultDescribeQuery,
  buildResultPageQuery,
  calculateVirtualWindow,
  prepareReadOnlySql,
  quoteIdentifier,
  quoteSqlString,
  validateReadOnlySql,
  virtualSpacerHeight,
  xlsxSheetToCsv,
} from './csv-analysis'

describe('CSV analysis SQL helpers', () => {
  it('quotes identifiers and values', () => {
    expect(quoteIdentifier('A "quoted" column')).toBe('"A ""quoted"" column"')
    expect(quoteSqlString("O'Reilly")).toBe("'O''Reilly'")
  })

  it('builds an escaped filtered and sorted query', () => {
    expect(buildTableQuery({
      filters: [{ column: 'Ort', value: "  O'Reilly  " }],
      sort: { column: 'Umsatz "netto"', direction: 'desc' },
    })).toBe(
      'SELECT * EXCLUDE ("__lokal_row_no") FROM "data" WHERE contains(lower(coalesce(CAST("Ort" AS VARCHAR), \'\')), lower(\'O\'\'Reilly\')) ORDER BY "Umsatz ""netto""" DESC NULLS LAST, "__lokal_row_no" ASC',
    )
  })

  it('bounds each virtual DOM fetch without limiting the table itself', () => {
    expect(buildPageQuery('SELECT * FROM data', 1_000_000.9, 900)).toBe('SELECT * FROM data LIMIT 500 OFFSET 1000000')
  })

  it('pages arbitrary SQL results through a subquery without adding every row to the DOM', () => {
    const query = 'SELECT * FROM data LIMIT 1000000'
    expect(buildResultPageQuery(query, 4_000_000.8, 50_000)).toBe(
      'SELECT * FROM (\nSELECT * FROM data LIMIT 1000000\n) AS "__lokal_result_page" LIMIT 500 OFFSET 4000000',
    )
    expect(buildResultCountQuery(query)).toBe(
      'SELECT COUNT(*) AS total FROM (\nSELECT * FROM data LIMIT 1000000\n) AS "__lokal_result_count"',
    )
    expect(buildResultDescribeQuery(query)).toBe(
      'DESCRIBE SELECT * FROM (\nSELECT * FROM data LIMIT 1000000\n) AS "__lokal_result_description"',
    )
  })

  it('terminates a trailing SQL line comment before closing the result subquery', () => {
    const query = 'SELECT * FROM data -- only local data\n'
    expect(buildResultPageQuery(query, 0, 24)).toContain(
      '-- only local data\n) AS "__lokal_result_page" LIMIT 24 OFFSET 0',
    )
  })

  it('accepts one unrestricted read-only SELECT or WITH query', () => {
    expect(validateReadOnlySql("-- local\nWITH chosen AS (SELECT * FROM data WHERE city = 'Bonn; Zentrum') SELECT * FROM chosen;")).toEqual({
      ok: true,
      query: "-- local\nWITH chosen AS (SELECT * FROM data WHERE city = 'Bonn; Zentrum') SELECT * FROM chosen",
    })
    expect(validateReadOnlySql('SELECT * FROM data LIMIT 1000000')).toEqual({
      ok: true,
      query: 'SELECT * FROM data LIMIT 1000000',
    })
    const longQuery = `SELECT '${'x'.repeat(25_000)}'`
    expect(validateReadOnlySql(longQuery)).toEqual({ ok: true, query: longQuery })
  })

  it.each([
    'DELETE FROM data',
    'WITH gone AS (DELETE FROM data RETURNING *) SELECT * FROM gone',
    "SELECT * FROM read_csv('records.csv')",
    "SELECT * FROM parquet_scan('records.parquet')",
    "SELECT * FROM query_table('data')",
    "SELECT * FROM \"glob\"('.')",
    "SELECT * FROM \"read_csv\"(chr(104) || 'ttps://example.test/data.csv')",
    "SELECT * FROM 'https://example.test/file.csv'",
    'INSTALL httpfs',
    'SELECT * FROM data; SELECT 1',
  ])('rejects unsafe SQL: %s', (query) => {
    expect(validateReadOnlySql(query).ok).toBe(false)
  })

  it('does not treat blocked words inside ordinary string literals as statements', () => {
    expect(validateReadOnlySql("SELECT * FROM data WHERE note = 'install later'").ok).toBe(true)
    expect(validateReadOnlySql("SELECT replace(name, 'AC/DC', 'Bericht.csv') FROM data").ok).toBe(true)
  })

  it('keeps trailing comments valid without wrapping or truncating the query', () => {
    const lineComment = validateReadOnlySql('SELECT 1 -- Ende')
    const blockComment = validateReadOnlySql('SELECT 1; /* Ende */')
    expect(lineComment).toEqual({ ok: true, query: 'SELECT 1 -- Ende' })
    expect(lineComment.ok && prepareReadOnlySql(lineComment.query)).toBe('SELECT 1 -- Ende\n')
    expect(blockComment).toEqual({ ok: true, query: 'SELECT 1 /* Ende */' })
  })
})

describe('XLSX worksheet ingestion', () => {
  it('does not pass a file-size or worksheet-row cap to SheetJS', async () => {
    let readOptions: Record<string, unknown> | undefined
    const xlsx = {
      read: (_data: ArrayBuffer, options: Record<string, unknown>) => {
        readOptions = options
        return { Sheets: { Large: { '!fullref': 'A1:A1000001' } } }
      },
      utils: {
        sheet_to_csv: () => 'all rows',
      },
    } as unknown as typeof import('xlsx')
    const file = { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }

    await expect(xlsxSheetToCsv(file, 'Large', xlsx)).resolves.toBe('all rows')
    expect(readOptions).toMatchObject({ sheets: ['Large'], dense: true })
    expect(readOptions).not.toHaveProperty('sheetRows')
  })
})

describe('CSV virtual row planning', () => {
  it('keeps the native spacer bounded for millions of rows', () => {
    expect(virtualSpacerHeight(5_000_000)).toBe(8_000_000)
  })

  it('maps the scrollbar to a small DOM window at the start and end', () => {
    const start = calculateVirtualWindow({
      scrollTop: 0,
      scrollHeight: 8_000_000,
      viewportHeight: 420,
      totalRows: 5_000_000,
    })
    const end = calculateVirtualWindow({
      scrollTop: 7_999_580,
      scrollHeight: 8_000_000,
      viewportHeight: 420,
      totalRows: 5_000_000,
    })

    expect(start).toEqual({ start: 0, end: 24 })
    expect(end.end).toBe(5_000_000)
    expect(end.end - end.start).toBe(24)
  })
})

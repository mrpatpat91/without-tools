import { describe, expect, it } from 'vitest'
import {
  buildTableMergePlan,
  buildTableMergeQuery,
  commonTableColumns,
  createNormalizedTableCsvParts,
  createTableMergeCsvParts,
  detectTableMergeFileFormat,
  iterateTableMergeRows,
  normalizeTabularRows,
  tableMergeOutputName,
  type NormalizedMergeTable,
} from './table-merge'

const first: NormalizedMergeTable = {
  columns: ['id', 'name'],
  rows: [['1', 'Ada'], ['2', 'Grace']],
}

const second: NormalizedMergeTable = {
  columns: ['id', 'email', 'name'],
  rows: [['1', 'ada@example.test', 'Ada L.'], ['3', 'linus@example.test', 'Linus']],
}

describe('table input normalisation', () => {
  it('detects only CSV and XLSX file names case-insensitively', () => {
    expect(detectTableMergeFileFormat('data.CSV')).toBe('csv')
    expect(detectTableMergeFileFormat('report.xlsx')).toBe('xlsx')
    expect(detectTableMergeFileFormat('old.xls')).toBeNull()
    expect(detectTableMergeFileFormat('data.json')).toBeNull()
    expect(detectTableMergeFileFormat('no-extension')).toBeNull()
  })

  it('trims headers, fills blanks, makes duplicates unique and normalises cells', () => {
    expect(normalizeTabularRows([
      ['\uFEFF id ', 'Name', '', 'Name'],
      [1, 'Ada', true, null],
      [2n, new Date('2026-08-08T12:00:00Z'), Number.NaN, { active: true }],
    ], 'Spalte')).toEqual({
      columns: ['id', 'Name', 'Spalte 3', 'Name (2)'],
      rows: [
        ['1', 'Ada', 'true', ''],
        ['2', '2026-08-08T12:00:00.000Z', '', '{"active":true}'],
      ],
    })
  })

  it('uses the widest row and accepts an empty input table', () => {
    expect(normalizeTabularRows([['A'], ['x', 'y']], 'Column')).toEqual({
      columns: ['A', 'Column 2'],
      rows: [['x', 'y']],
    })
    expect(normalizeTabularRows([])).toEqual({ columns: [], rows: [] })
  })
})

describe('table merging', () => {
  it('finds columns shared by every table in first-table order', () => {
    expect(commonTableColumns([first, second])).toEqual(['id', 'name'])
    expect(commonTableColumns([first, { columns: ['other'], rows: [] }])).toEqual([])
    expect(commonTableColumns([])).toEqual([])
  })

  it('appends all rows and maps the union of columns without mutating inputs', () => {
    const firstBefore = structuredClone(first)
    const plan = buildTableMergePlan([first, second], 'append')
    expect(plan.columns).toEqual(['id', 'name', 'email'])
    expect(plan.rowCount).toBe(4)
    expect([...iterateTableMergeRows(plan)]).toEqual([
      ['1', 'Ada', ''],
      ['2', 'Grace', ''],
      ['1', 'Ada L.', 'ada@example.test'],
      ['3', 'Linus', 'linus@example.test'],
    ])
    expect(first).toEqual(firstBefore)
  })

  it('keeps the last complete row per exact key in last-occurrence order', () => {
    const plan = buildTableMergePlan([first, second], 'deduplicate', 'id')
    expect(plan.rowCount).toBe(3)
    expect([...iterateTableMergeRows(plan)]).toEqual([
      ['2', 'Grace', ''],
      ['1', 'Ada L.', 'ada@example.test'],
      ['3', 'Linus', 'linus@example.test'],
    ])
  })

  it('treats an empty key as an exact key and lets its last row win', () => {
    const plan = buildTableMergePlan([
      { columns: ['id', 'value'], rows: [['', 'old'], ['x', 'keep']] },
      { columns: ['id', 'value'], rows: [['', 'new']] },
    ], 'deduplicate', 'id')
    expect([...iterateTableMergeRows(plan)]).toEqual([['x', 'keep'], ['', 'new']])
  })

  it('rejects ambiguous tables, missing tables and keys not present everywhere', () => {
    expect(() => buildTableMergePlan([first], 'append')).toThrow(TypeError)
    expect(() => buildTableMergePlan([first, { columns: [], rows: [] }], 'append')).toThrow(TypeError)
    expect(() => buildTableMergePlan([first, { columns: ['id', 'id'], rows: [] }], 'append')).toThrow(TypeError)
    expect(() => buildTableMergePlan([first, { columns: ['other'], rows: [] }], 'deduplicate', 'id')).toThrow(TypeError)
  })
})

describe('CSV output and file names', () => {
  it('writes the full merge with RFC-style quoting and CRLF in bounded chunks', () => {
    const plan = buildTableMergePlan([
      { columns: ['id', 'text'], rows: [['1', 'comma, quote " and\nline']] },
      { columns: ['id', 'text'], rows: [['2', 'Grüße']] },
    ], 'append')
    const parts = createTableMergeCsvParts(plan, 16)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join('')).toBe('id,text\r\n1,"comma, quote "" and\nline"\r\n2,Grüße\r\n')
    expect(() => createTableMergeCsvParts(plan, 0)).toThrow(RangeError)
    expect(() => createTableMergeCsvParts(plan, 16, 20)).toThrow(/safe byte limit/)
    expect(createTableMergeCsvParts(plan, 16, 100).join('')).toContain('Grüße')
  })

  it('neutralizes spreadsheet formula prefixes after Unicode whitespace, control and format characters', () => {
    const parts = createNormalizedTableCsvParts({
      columns: [' =header', '\u200B@format', 'value'],
      rows: [
        ['\t =1+1', '\u00A0+SUM', '=direct'],
        ['\u0001-42', '@command', "'already-text"],
      ],
    })
    expect(parts.join('')).toBe(
      "' =header,'\u200B@format,value\r\n'\t =1+1,'\u00A0+SUM,'=direct\r\n'\u0001-42,'@command,'already-text\r\n",
    )
  })

  it('creates safe bilingual names from the first source file', () => {
    expect(tableMergeOutputName('kunden.xlsx', false)).toBe('kunden-zusammengefuehrt.csv')
    expect(tableMergeOutputName('Quarter / 1.CSV', true)).toBe('Quarter - 1-merged.csv')
    expect(tableMergeOutputName('.xlsx', true)).toBe('tables-merged.csv')
  })

  it('serializes one normalized source table for local database ingestion', () => {
    expect(createNormalizedTableCsvParts({ columns: ['id', 'text'], rows: [['1', 'a,b']] }, 8).join('')).toBe('id,text\r\n1,"a,b"\r\n')
  })
})

describe('DuckDB merge queries', () => {
  it('builds an ordered UNION ALL and fills columns missing from a source', () => {
    const plan = buildTableMergeQuery(
      [['id', 'name'], ['id', 'email']],
      ['source_0', 'source_1'],
      'append',
    )
    expect(plan.columns).toEqual(['id', 'name', 'email'])
    expect(plan.query).toContain('UNION ALL')
    expect(plan.query).toContain('NULL::VARCHAR AS "email"')
    expect(plan.query).toContain('NULL::VARCHAR AS "name"')
    expect(plan.query).toContain('ORDER BY "__lokal_file_no", "__lokal_row_no"')
  })

  it('deduplicates in DuckDB with the last file and row winning', () => {
    const plan = buildTableMergeQuery(
      [['id', 'value'], ['id', 'value']],
      ['source_0', 'source_1'],
      'deduplicate',
      'id',
    )
    expect(plan.query).toContain('ROW_NUMBER() OVER (PARTITION BY "id" ORDER BY "__lokal_file_no" DESC, "__lokal_row_no" DESC)')
    expect(plan.query).toContain('WHERE "__lokal_key_rank" = 1')
  })

  it('reserves internal names without colliding with user columns and validates keys', () => {
    const columns = ['id', '__lokal_file_no', '__lokal_row_no', '__lokal_key_rank']
    const plan = buildTableMergeQuery([columns, columns], ['a', 'b'], 'append')
    expect(plan.fileOrdinalColumn).toBe('__lokal_file_no_')
    expect(plan.rowOrdinalColumn).toBe('__lokal_row_no_')
    expect(plan.rankColumn).toBe('__lokal_key_rank_')
    expect(() => buildTableMergeQuery([['id'], ['other']], ['a', 'b'], 'deduplicate', 'id')).toThrow(TypeError)
    expect(() => buildTableMergeQuery([['id'], ['id']], ['a'], 'append')).toThrow(TypeError)
  })
})

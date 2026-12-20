import * as xlsx from 'xlsx'
import { describe, expect, it } from 'vitest'
import {
  parseMergeTableBytes,
  preflightCsvText,
  TABLE_MERGE_LIMITS,
  validateMergeTableCollection,
  type ParsedMergeTable,
} from './table-merge-file'

const encoder = new TextEncoder()

describe('bounded table-merge input parsing', () => {
  it('parses UTF-8 CSV data without changing header or row order', () => {
    const parsed = parseMergeTableBytes(owned(encoder.encode('\uFEFFid,name\r\n1,Ada\r\n2,Grüße\r\n')), 'csv', 'Column')
    expect(parsed.table).toEqual({
      columns: ['id', 'name'],
      rows: [['1', 'Ada'], ['2', 'Grüße']],
    })
    expect(parsed.cells).toBe(6)
  })

  it('parses the first worksheet of a locally generated XLSX workbook', () => {
    const workbook = xlsx.utils.book_new()
    xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([
      ['id', 'name'],
      [1, 'Ada'],
    ]), 'Data')
    xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([['ignored']]), 'Second')
    const bytes = xlsx.write(workbook, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer

    expect(parseMergeTableBytes(bytes, 'xlsx', 'Column').table).toEqual({
      columns: ['id', 'name'],
      rows: [['1', 'Ada']],
    })
  })

  it('rejects invalid UTF-8, non-XLSX archives and over-wide CSV ranges', () => {
    expect(() => parseMergeTableBytes(owned(encoder.encode('not a zip')), 'xlsx', 'Column'))
      .toThrow(expect.objectContaining({ code: 'unsafe-archive' }))
    const header = Array.from({ length: TABLE_MERGE_LIMITS.maxColumnsPerFile + 1 }, (_, index) => `c${index}`).join(',')
    expect(() => parseMergeTableBytes(owned(encoder.encode(`${header}\n`)), 'csv', 'Column'))
      .toThrow(expect.objectContaining({ code: 'limits' }))
  })

  it('preflights impossible CSV dimensions before worksheet materialisation', () => {
    expect(() => preflightCsvText(`${'row\n'.repeat(TABLE_MERGE_LIMITS.maxRowsPerFile + 1)}row`))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => preflightCsvText(`${','.repeat(TABLE_MERGE_LIMITS.maxCellsPerFile)}value`))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => preflightCsvText(`sep=;\r\n${';'.repeat(TABLE_MERGE_LIMITS.maxColumnsPerFile)}value`))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => preflightCsvText('id,text\n1,"line one\nline two"\n')).not.toThrow()
  })

  it('enforces collection-wide cell and merged-column budgets', () => {
    const base = (columns: string[], rows: string[][], cells: number): ParsedMergeTable => ({
      table: { columns, rows },
      cells,
      characters: 1,
    })
    expect(() => validateMergeTableCollection([
      base(['id'], [['1']], TABLE_MERGE_LIMITS.maxTotalCells),
      base(['id'], [['2']], 1),
    ])).toThrow(expect.objectContaining({ code: 'limits' }))

    const firstColumns = Array.from({ length: 256 }, (_, index) => `a${index}`)
    const secondColumns = Array.from({ length: 257 }, (_, index) => `b${index}`)
    expect(() => validateMergeTableCollection([
      base(firstColumns, [], firstColumns.length),
      base(secondColumns, [], secondColumns.length),
    ])).toThrow(expect.objectContaining({ code: 'limits' }))
  })
})

function owned(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

describe('legacy encoding, delimiter and xlsx export', () => {
  it('decodes Windows-1252 and honours the delimiter', () => {
    const bytes = new Uint8Array([0x6e, 0x3b, 0x78, 0x0a, 0x4d, 0xfc, 0x3b, 0x31, 0x0a])
    const parsed = parseMergeTableBytes(bytes.buffer.slice(0) as ArrayBuffer, 'csv', 'Column', ';')
    expect(parsed.table.columns).toEqual(['n', 'x'])
    expect(parsed.table.rows).toEqual([['Mü', '1']])
    const tab = parseMergeTableBytes(new TextEncoder().encode('a\tb\n1\t2\n').buffer as ArrayBuffer, 'csv', 'Column', '\t')
    expect(tab.table.columns).toEqual(['a', 'b'])
  })
  it('creates a readable xlsx with formula protection', async () => {
    const { createTableMergeXlsxBytes } = await import('./table-merge-file')
    const out = createTableMergeXlsxBytes(['a', 'b'], [['=1+1', 'x']])
    const parsed = parseMergeTableBytes(out, 'xlsx', 'Column')
    expect(parsed.table.rows).toEqual([["'=1+1", 'x']])
  })
})

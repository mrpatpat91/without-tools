import { describe, expect, it } from 'vitest'
import tableConvertToolSource from '../tools/tableconvert.ts?raw'
import {
  detectTableFileFormat,
  normalizeJsonTable,
  preflightTableConvertCsv,
  preflightTableConvertJson,
  readTableInputBytes,
  tableOutputName,
  TABLE_CONVERT_LIMITS,
  TableConvertCancelledError,
  validateTableInputBytes,
} from './table-convert'

describe('table conversion file names', () => {
  it('detects only the three supported file extensions case-insensitively', () => {
    expect(detectTableFileFormat('data.CSV')).toBe('csv')
    expect(detectTableFileFormat('report.xlsx')).toBe('xlsx')
    expect(detectTableFileFormat('rows.JSON')).toBe('json')
    expect(detectTableFileFormat('archive.xls')).toBeNull()
    expect(detectTableFileFormat('no-extension')).toBeNull()
  })

  it('applies a lower raw-byte ceiling before decoding text formats', () => {
    expect(() => validateTableInputBytes(TABLE_CONVERT_LIMITS.maxTextInputBytes, 'json')).not.toThrow()
    expect(() => validateTableInputBytes(TABLE_CONVERT_LIMITS.maxTextInputBytes + 1, 'csv'))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => validateTableInputBytes(TABLE_CONVERT_LIMITS.maxInputBytes, 'xlsx')).not.toThrow()
  })

  it('replaces a supported extension and provides a safe fallback stem', () => {
    expect(tableOutputName('quarter.report.csv', 'xlsx')).toBe('quarter.report.xlsx')
    expect(tableOutputName(' DATA.JSON ', 'csv')).toBe('DATA.csv')
    expect(tableOutputName('.csv', 'json')).toBe('table.json')
  })
})

describe('table conversion mount cleanup', () => {
  it('revokes result URLs when the route unmounts', () => {
    expect(tableConvertToolSource).toMatch(
      /return \(\) => \{[\s\S]*?parser\?\.terminate\(\)[\s\S]*?clearResults\(result\)[\s\S]*?\n  \}/,
    )
  })
})

describe('abortable table input reads', () => {
  it('reads the exact selected bytes through the bounded stream', async () => {
    const controller = new AbortController()
    const bytes = await readTableInputBytes(new Blob([new Uint8Array([1, 2, 3, 4])]), 'csv', controller.signal)
    expect([...new Uint8Array(bytes)]).toEqual([1, 2, 3, 4])
  })

  it('stops before reading when the user already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(readTableInputBytes(new Blob(['a,b\n1,2']), 'csv', controller.signal))
      .rejects.toBeInstanceOf(TableConvertCancelledError)
  })

  it('cancels an in-progress stream instead of waiting for the remaining bytes', async () => {
    let firstChunkRead!: () => void
    const firstChunk = new Promise<void>((resolve) => { firstChunkRead = resolve })
    const blob = {
      size: 2,
      stream: () => new ReadableStream<Uint8Array>({
        pull(controller) {
          if (controller.desiredSize !== null) {
            controller.enqueue(new Uint8Array([1]))
            firstChunkRead()
          }
        },
      }),
    } as Blob
    const controller = new AbortController()
    const reading = readTableInputBytes(blob, 'csv', controller.signal)
    await firstChunk
    controller.abort()
    await expect(reading).rejects.toBeInstanceOf(TableConvertCancelledError)
  })
})

describe('JSON table normalisation', () => {
  it('keeps first-seen column order and scalar cell types', () => {
    expect(normalizeJsonTable([
      { name: 'Ada', active: true, count: 3 },
      { count: 4, note: null, name: 'Grace' },
    ])).toEqual({
      columns: ['name', 'active', 'count', 'note'],
      rows: [
        { name: 'Ada', active: true, count: 3 },
        { count: 4, note: null, name: 'Grace' },
      ],
    })
  })

  it('serializes nested JSON values into deterministic table cells', () => {
    expect(normalizeJsonTable([{ tags: ['a', 'b'], meta: { score: 2 } }])).toEqual({
      columns: ['tags', 'meta'],
      rows: [{ tags: '["a","b"]', meta: '{"score":2}' }],
    })
  })

  it('retains special object keys as ordinary columns', () => {
    const parsed = JSON.parse('[{"__proto__":"value","constructor":"text"}]') as unknown
    const table = normalizeJsonTable(parsed)
    expect(table.columns).toEqual(['__proto__', 'constructor'])
    expect(Object.keys(table.rows[0] ?? {})).toEqual(['__proto__', 'constructor'])
    expect(table.rows[0]?.__proto__).toBe('value')
  })

  it('allows an empty table but rejects non-object rows and non-array roots', () => {
    expect(normalizeJsonTable([])).toEqual({ columns: [], rows: [] })
    expect(() => normalizeJsonTable({ row: 1 })).toThrow(TypeError)
    expect(() => normalizeJsonTable([{ ok: true }, null])).toThrow(TypeError)
    expect(() => normalizeJsonTable([['not', 'an', 'object']])).toThrow(TypeError)
  })

  it('fails closed before normalising hostile row, column and string counts', () => {
    expect(() => normalizeJsonTable(new Array(TABLE_CONVERT_LIMITS.maxRowsPerSheet + 1).fill({})))
      .toThrow(expect.objectContaining({ code: 'limits' }))

    const columns = Object.fromEntries(Array.from(
      { length: TABLE_CONVERT_LIMITS.maxColumnsPerSheet + 1 },
      (_, index) => [`column-${index}`, index],
    ))
    expect(() => normalizeJsonTable([columns])).toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => normalizeJsonTable([{ value: 'x'.repeat(TABLE_CONVERT_LIMITS.maxCellCharacters + 1) }]))
      .toThrow(expect.objectContaining({ code: 'limits' }))
  })
})

describe('CSV table preflight', () => {
  it('keeps quoted line breaks while rejecting hostile columns, rows, cells and strings', () => {
    expect(() => preflightTableConvertCsv('id,text\n1,"line one\nline two"\n')).not.toThrow()
    expect(() => preflightTableConvertCsv(`${','.repeat(TABLE_CONVERT_LIMITS.maxColumnsPerSheet)}value`))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => preflightTableConvertCsv(`${'row\n'.repeat(TABLE_CONVERT_LIMITS.maxRowsPerSheet)}row`))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => preflightTableConvertCsv(`value\n${'x'.repeat(TABLE_CONVERT_LIMITS.maxCellCharacters + 1)}`))
      .toThrow(expect.objectContaining({ code: 'limits' }))

    const wideRow = `${Array.from({ length: TABLE_CONVERT_LIMITS.maxColumnsPerSheet }, () => 'x').join(',')}\n`
    const rowsOverCellBudget = Math.floor(TABLE_CONVERT_LIMITS.maxCells / TABLE_CONVERT_LIMITS.maxColumnsPerSheet) + 1
    expect(() => preflightTableConvertCsv(wideRow.repeat(rowsOverCellBudget)))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => preflightTableConvertCsv('id,text\n1,"unterminated'))
      .toThrow(expect.objectContaining({ code: 'parse-failed' }))
  })
})

describe('JSON table preflight', () => {
  it('bounds structural nesting while ignoring brackets inside strings', () => {
    expect(() => preflightTableConvertJson('[{"value":"[[{{"}]')).not.toThrow()
    const nested = `${'['.repeat(TABLE_CONVERT_LIMITS.maxJsonDepth + 1)}0${']'.repeat(TABLE_CONVERT_LIMITS.maxJsonDepth + 1)}`
    expect(() => preflightTableConvertJson(nested)).toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => preflightTableConvertJson('[{"value":"unterminated}]'))
      .toThrow(expect.objectContaining({ code: 'parse-failed' }))
  })
})

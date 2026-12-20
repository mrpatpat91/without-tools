import * as xlsx from 'xlsx'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { TABLE_CONVERT_LIMITS } from './table-convert'
import {
  assertTableConvertOutputBytes,
  assertTableConvertRange,
  createTableConvertExport,
  createTableConvertPreview,
  disposeTableConvertSession,
  parseTableConvertWorkbook,
} from './table-convert-core'

const encoder = new TextEncoder()

describe('bounded table-convert workbook sessions', () => {
  it('parses, previews, exports and explicitly releases a small UTF-8 CSV session', () => {
    const session = parseTableConvertWorkbook(owned(encoder.encode('id,name\n1,Ada\n2,Grace\n')), 'csv', true)

    expect(session.sheetNames).toHaveLength(1)
    expect(createTableConvertPreview(session, session.sheetNames[0])).toEqual({
      rows: [['id', 'name'], ['1', 'Ada'], ['2', 'Grace']],
      columnCount: 2,
      truncated: false,
    })
    const exported = createTableConvertExport(session, session.sheetNames[0], 'json', true)
    expect(exported.type).toBe('application/json;charset=utf-8')
    expect(JSON.parse(new TextDecoder().decode(exported.bytes))).toEqual([
      { id: '1', name: 'Ada' },
      { id: '2', name: 'Grace' },
    ])

    disposeTableConvertSession(session)
    expect(session.sheetNames).toEqual([])
    expect(session.workbook.SheetNames).toEqual([])
    expect(session.envelopes.size).toBe(0)
  })

  it('preserves identifier-like CSV text and neutralizes spreadsheet formulas on CSV export', () => {
    const source = 'id,big,date,exponent,boolean,formula\n00123,12345678901234567890,01-02,1E+20,TRUE,=1+1\n'
    const session = parseTableConvertWorkbook(owned(encoder.encode(source)), 'csv', true)
    expect(createTableConvertPreview(session, session.sheetNames[0]).rows[1]).toEqual([
      '00123', '12345678901234567890', '01-02', '1E+20', 'TRUE', '=1+1',
    ])
    const exported = createTableConvertExport(session, session.sheetNames[0], 'csv', true)
    expect(new TextDecoder().decode(exported.bytes)).toContain("'=1+1")
  })

  it('round-trips a bounded XLSX worksheet through a clean value-only XLSX output', () => {
    const workbook = xlsx.utils.book_new()
    const sheet = xlsx.utils.aoa_to_sheet([['id', 'name'], [1, 'Ada']])
    xlsx.utils.book_append_sheet(workbook, sheet, 'Input')
    const input = xlsx.write(workbook, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer
    const session = parseTableConvertWorkbook(input, 'xlsx', false)

    const exported = createTableConvertExport(session, 'Input', 'xlsx', false)
    expect(exported.bytes.byteLength).toBeGreaterThan(0)
    expect(exported.bytes.byteLength).toBeLessThanOrEqual(TABLE_CONVERT_LIMITS.maxOutputBytes)
    const output = xlsx.read(exported.bytes, { type: 'array', dense: true })
    expect(output.SheetNames).toEqual(['Daten'])
    expect(xlsx.utils.sheet_to_json(output.Sheets.Daten, { header: 1 })).toEqual([
      ['id', 'name'],
      [1, 'Ada'],
    ])
  })

  it('rejects hostile worksheet ranges and oversized cells without materialising their claimed rectangle', () => {
    expect(() => assertTableConvertRange('A1:XFD1048576'))
      .toThrow(expect.objectContaining({ code: 'limits' }))
    expect(() => assertTableConvertRange('A1:C2', 5))
      .toThrow(expect.objectContaining({ code: 'limits' }))

    const workbook = xlsx.utils.book_new()
    xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([['safe']]), 'Hostile')
    const benign = xlsx.write(workbook, { type: 'array', bookType: 'xlsx', compression: false }) as ArrayBuffer
    const archive = unzipSync(new Uint8Array(benign))
    const sheetXML = strFromU8(archive['xl/worksheets/sheet1.xml'])
    archive['xl/worksheets/sheet1.xml'] = strToU8(sheetXML.replace(/<dimension ref="[^"]+"\/>/, '<dimension ref="A1:XFD1048576"/>'))
    const rangeBomb = owned(zipSync(archive, { level: 0 }))
    expect(() => parseTableConvertWorkbook(rangeBomb, 'xlsx', true))
      .toThrow(expect.objectContaining({ code: 'limits' }))

    const longWorkbook = xlsx.utils.book_new()
    xlsx.utils.book_append_sheet(longWorkbook, xlsx.utils.aoa_to_sheet([
      ['value'],
      ['LONG_CELL_MARKER'],
    ]), 'Long')
    const longBenign = xlsx.write(longWorkbook, { type: 'array', bookType: 'xlsx', compression: false }) as ArrayBuffer
    const longArchive = unzipSync(new Uint8Array(longBenign))
    const longEntry = Object.entries(longArchive).find(([, bytes]) => strFromU8(bytes).includes('LONG_CELL_MARKER'))
    expect(longEntry).toBeDefined()
    const [longEntryName, longEntryBytes] = longEntry!
    longArchive[longEntryName] = strToU8(strFromU8(longEntryBytes).replace(
      'LONG_CELL_MARKER',
      'x'.repeat(TABLE_CONVERT_LIMITS.maxCellCharacters + 1),
    ))
    const longCell = owned(zipSync(longArchive, { level: 0 }))
    expect(() => parseTableConvertWorkbook(longCell, 'xlsx', true))
      .toThrow(expect.objectContaining({ code: 'limits' }))
  })

  it('enforces output bytes at the exact boundary without relying on a Blob allocation', () => {
    expect(() => assertTableConvertOutputBytes(8, 8)).not.toThrow()
    expect(() => assertTableConvertOutputBytes(9, 8))
      .toThrow(expect.objectContaining({ code: 'export-too-large' }))
    expect(() => assertTableConvertOutputBytes(0, 8))
      .toThrow(expect.objectContaining({ code: 'export-too-large' }))
  })

  it('rejects malformed UTF-8 and non-XLSX archives before SheetJS parsing', () => {
    expect(() => parseTableConvertWorkbook(owned(new TextEncoder().encode('{"a":1')), 'json', true))
      .toThrow()
    expect(() => parseTableConvertWorkbook(owned(encoder.encode('not a zip')), 'xlsx', true))
      .toThrow(expect.objectContaining({ code: 'unsafe-archive' }))
  })

  it('rejects an XLSX whose local expansion size contradicts its central directory', () => {
    const workbook = xlsx.utils.book_new()
    xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([['safe']]), 'Data')
    const forged = new Uint8Array(xlsx.write(workbook, { type: 'array', bookType: 'xlsx', compression: false }) as ArrayBuffer)
    expect(new DataView(forged.buffer, forged.byteOffset, forged.byteLength).getUint32(0, true)).toBe(0x04034b50)
    new DataView(forged.buffer, forged.byteOffset, forged.byteLength).setUint32(22, 65 * 1024 * 1024, true)
    expect(() => parseTableConvertWorkbook(owned(forged), 'xlsx', true))
      .toThrow(expect.objectContaining({ code: 'unsafe-archive' }))
  })
})

function owned(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

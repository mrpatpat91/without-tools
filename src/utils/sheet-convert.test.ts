import { describe, expect, it } from 'vitest'
import {
  createSampleWorkbookBytes,
  exportWorksheet,
  parseSheetBytes,
  previewWorksheet,
  SheetConvertError,
} from './sheet-convert'

describe('sheet-convert', () => {
  it('converts XLSX sample to ODS, XLS/XLSB, CSV, TSV, JSON, Markdown, HTML, and SQL', () => {
    const xlsxBytes = createSampleWorkbookBytes()
    const session = parseSheetBytes(xlsxBytes, 'sample.xlsx')
    expect(session.sheetNames).toEqual(['Sales'])

    const preview = previewWorksheet(session, 'Sales')
    expect(preview.rowCount).toBe(4)
    expect(preview.colCount).toBe(5)

    // ODS round-trip
    const ods = exportWorksheet(session, 'Sales', 'ods')
    const fromOds = parseSheetBytes(ods, 'out.ods')
    expect(previewWorksheet(fromOds, 'Sales').rowCount).toBe(4)

    // XLSB round-trip
    const xlsb = exportWorksheet(session, 'Sales', 'xlsb')
    const fromXlsb = parseSheetBytes(xlsb, 'out.xlsb')
    expect(previewWorksheet(fromXlsb, 'Sales').rowCount).toBe(4)

    // CSV & TSV
    const csv = new TextDecoder().decode(exportWorksheet(session, 'Sales', 'csv'))
    expect(csv).toContain('Product,Quarter,Units,Revenue_EUR,Active')
    expect(csv).toContain('WITHOUT Web')

    const tsv = new TextDecoder().decode(exportWorksheet(session, 'Sales', 'tsv'))
    expect(tsv).toContain('Product\tQuarter\tUnits')

    // JSON
    const json = JSON.parse(new TextDecoder().decode(exportWorksheet(session, 'Sales', 'json'))) as Record<string, unknown>[]
    expect(json).toHaveLength(3)
    expect(json[0].Product).toBe('WITHOUT Web')

    // Markdown table
    const md = new TextDecoder().decode(exportWorksheet(session, 'Sales', 'md'))
    expect(md).toContain('| Product | Quarter | Units | Revenue_EUR | Active |')
    expect(md).toContain('| --- | --- | --- | --- | --- |')

    // HTML table
    const html = new TextDecoder().decode(exportWorksheet(session, 'Sales', 'html'))
    expect(html).toContain('<table>')
    expect(html).toContain('<th>Product</th>')
    expect(html).toContain('<td>WITHOUT Intranet</td>')

    // SQL INSERT
    const sql = new TextDecoder().decode(exportWorksheet(session, 'Sales', 'sql'))
    expect(sql).toContain("INSERT INTO sales (product, quarter, units, revenue_eur, active) VALUES ('WITHOUT Web', 'Q4-2026', 1200, 0, TRUE);")
  })

  it('escapes formula injection prefixes in CSV/TSV by default', () => {
    const jsonBytes = new TextEncoder().encode(JSON.stringify([{ Name: 'Safe', Formula: '=cmd|calc' }]))
    const session = parseSheetBytes(jsonBytes, 'data.json')
    const escapedCsv = new TextDecoder().decode(exportWorksheet(session, 'Data', 'csv', { safeCsvFormulas: true }))
    expect(escapedCsv).toContain("'=cmd|calc")
    const rawCsv = new TextDecoder().decode(exportWorksheet(session, 'Data', 'csv', { safeCsvFormulas: false }))
    expect(rawCsv).toContain(',=cmd|calc')
  })

  it('imports HTML tables and TSV cleanly', () => {
    const html = '<table><tr><th>City</th><th>Pop</th></tr><tr><td>Berlin</td><td>3700000</td></tr></table>'
    const session = parseSheetBytes(new TextEncoder().encode(html), 'cities.html')
    const json = JSON.parse(new TextDecoder().decode(exportWorksheet(session, session.sheetNames[0], 'json'))) as Record<string, unknown>[]
    expect(json[0]).toEqual({ City: 'Berlin', Pop: 3700000 })

    const tsv = 'A\tB\n1\t2\n'
    const tsvSession = parseSheetBytes(new TextEncoder().encode(tsv), 'pairs.tsv')
    expect(previewWorksheet(tsvSession, tsvSession.sheetNames[0]).rows).toEqual([
      ['A', 'B'],
      ['1', '2'],
    ])
  })

  it('throws unsupported-format on unknown extensions', () => {
    expect(() => parseSheetBytes(new Uint8Array([1, 2, 3]), 'mystery.xyz')).toThrow(SheetConvertError)
  })
})

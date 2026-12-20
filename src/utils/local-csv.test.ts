import { describe, expect, it } from 'vitest'
import {
  LOCAL_CSV_LIMITS,
  LocalCsvError,
  chartLocalCsv,
  detectLocalCsvDelimiter,
  exportLocalCsv,
  filterLocalCsv,
  parseLocalCsv,
  parseLocalCsvFile,
  sortLocalCsv,
  summarizeLocalCsv,
} from './local-csv'

const encoder = new TextEncoder()

function csv(value: string): Uint8Array {
  return encoder.encode(value)
}

function chunkedFile(chunks: readonly Uint8Array[], size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0)) {
  return {
    size,
    stream: () => new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    }),
  }
}

function realisticCsvAboveLegacyLimit(): Uint8Array {
  // A normal two-column export: 50,000 rows, plain UTF-8 text, each cell far
  // below the per-cell envelope.  It is deliberately above the former 16 MiB
  // gate but below both retained-text and raw-byte production limits.
  const note = 'local record '.repeat(28)
  const bytes = csv(`id,note\n${Array.from({ length: 50_000 }, (_, index) => `${index},${note}`).join('\n')}\n`)
  expect(bytes.byteLength).toBeGreaterThan(16 * 1024 * 1024)
  expect(bytes.byteLength).toBeLessThanOrEqual(LOCAL_CSV_LIMITS.maxInputBytes)
  return bytes
}

function boundedChunks(bytes: Uint8Array, chunkBytes = 1 * 1024 * 1024): Uint8Array[] {
  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < bytes.byteLength; offset += chunkBytes) {
    chunks.push(bytes.slice(offset, Math.min(bytes.byteLength, offset + chunkBytes)))
  }
  return chunks
}

describe('local CSV parsing', () => {
  it('keeps the published logical-character ceilings decimal while byte ceilings remain binary', () => {
    expect(LOCAL_CSV_LIMITS.maxDecodedCharacters).toBe(100_000_000)
    expect(LOCAL_CSV_LIMITS.maxTotalCharacters).toBe(100_000_000)
    expect(LOCAL_CSV_LIMITS.maxInputBytes).toBe(100 * 1024 * 1024)
    expect(LOCAL_CSV_LIMITS.maxOutputBytes).toBe(100 * 1024 * 1024)
  })

  it('parses UTF-8 BOM, semicolons, CRLF and RFC 4180 escaped quotes', async () => {
    const table = await parseLocalCsv(csv('\uFEFFName;Note\r\nAda;"Hello; ""world"""\r\nLinus;"two\nlines"'))

    expect(table).toEqual({
      columns: ['Name', 'Note'],
      rows: [['Ada', 'Hello; "world"'], ['Linus', 'two\nlines']],
      delimiter: ';',
      inputBytes: csv('\uFEFFName;Note\r\nAda;"Hello; ""world"""\r\nLinus;"two\nlines"').byteLength,
    })
  })

  it('normalizes blank and duplicate headers and pads short data records', async () => {
    const table = await parseLocalCsv(csv('id,,id\n1,hello\n'))
    expect(table.columns).toEqual(['id', 'Column 2', 'id (2)'])
    expect(table.rows).toEqual([['1', 'hello', '']])
  })

  it('does not count quoted separators while detecting the delimiter', () => {
    expect(detectLocalCsvDelimiter('name;note\nAda;"x,y,z"\n')).toBe(';')
    expect(detectLocalCsvDelimiter('name\tamount\nAda\t5\n')).toBe('\t')
    expect(detectLocalCsvDelimiter('name,comment\nx,a|b|c\n')).toBe(',')
  })

  it.each([
    'name,note\nAda,"unclosed',
    'name,note\nAda,"closed"tail',
    'name,note\nAda,"quote""tail',
    'name,note\nAda,too,many',
  ])('rejects malformed CSV without guessing: %s', async (source) => {
    await expect(parseLocalCsv(csv(source))).rejects.toMatchObject({ code: 'malformed' })
  })

  it('rejects invalid UTF-8 and every configured resource bound', async () => {
    await expect(parseLocalCsv(new Uint8Array([0xff]))).rejects.toMatchObject({ code: 'encoding' })
    await expect(parseLocalCsv(csv('name\nAda'), { limits: { maxInputBytes: 2 } })).rejects.toMatchObject({ code: 'limits' })
    await expect(parseLocalCsv(csv('name,value\nAda,12345'), { limits: { maxCellCharacters: 4 } })).rejects.toMatchObject({ code: 'limits' })
    await expect(parseLocalCsv(csv('name,value'), { limits: { maxCells: 1 } })).rejects.toMatchObject({ code: 'limits' })
    await expect(parseLocalCsv(csv('a,b\n1,2\n3,4'), { limits: { maxCells: 5 } })).rejects.toMatchObject({ code: 'limits' })
    await expect(parseLocalCsv(csv('a\n12345\n'), { limits: { maxDecodedCharacters: 6 } })).rejects.toMatchObject({ code: 'limits' })
    await expect(parseLocalCsv(csv('a\n12345\n'), { limits: { maxDecodedCharacters: 8, maxTotalCharacters: 5 } })).rejects.toMatchObject({ code: 'limits' })
    await expect(parseLocalCsv(csv('a\n1\n2\n'), { limits: { maxRows: 1 } })).rejects.toMatchObject({ code: 'limits' })
  })

  it('accepts a realistic CSV above the former 16 MiB cap inside every retained-table bound', async () => {
    const bytes = realisticCsvAboveLegacyLimit()
    const table = await parseLocalCsvFile(chunkedFile(boundedChunks(bytes)), { yieldEvery: 1_000_000, yieldControl: async () => {} })
    expect(table.inputBytes).toBe(bytes.byteLength)
    expect(table.rows).toHaveLength(50_000)
    expect(table.columns).toEqual(['id', 'note'])
  })

  it('honours exact raw-byte boundaries before decoding and rejects the next byte', async () => {
    const boundary = csv('a\n1234\n')
    await expect(parseLocalCsv(boundary, { limits: { maxInputBytes: boundary.byteLength } })).resolves.toMatchObject({ inputBytes: boundary.byteLength })
    await expect(parseLocalCsv(boundary, { limits: { maxInputBytes: boundary.byteLength - 1 } })).rejects.toMatchObject({ code: 'limits' })
  })

  it('streams selected CSV bytes without an ArrayBuffer copy across quote and CRLF boundaries', async () => {
    const source = csv('name,note\r\nAda,"a ""quoted"" note"\r\n')
    const file = chunkedFile([
      source.slice(0, 12),
      source.slice(12, 21),
      source.slice(21, source.length - 1),
      source.slice(source.length - 1),
    ])
    await expect(parseLocalCsvFile(file)).resolves.toEqual({
      columns: ['name', 'note'],
      rows: [['Ada', 'a "quoted" note']],
      delimiter: ',',
      inputBytes: source.byteLength,
    })
    await expect(parseLocalCsvFile(chunkedFile([new Uint8Array([0xff])]))).rejects.toMatchObject({ code: 'encoding' })
    await expect(parseLocalCsvFile(
      chunkedFile([csv('a\n123\n')], 4),
      { limits: { maxInputBytes: 4 } },
    )).rejects.toMatchObject({ code: 'limits' })
  })

  it('cancels a pending selected-file stream and clears its reader', async () => {
    const controller = new AbortController()
    let cancelled = 0
    const file = {
      size: 12,
      stream: () => new ReadableStream<Uint8Array>({
        cancel() { cancelled += 1 },
      }),
    }
    const result = parseLocalCsvFile(file, { signal: controller.signal })
    await Promise.resolve()
    controller.abort()
    await expect(result).rejects.toMatchObject({ code: 'cancelled' })
    expect(cancelled).toBe(1)
  })

  it('yields and observes cancellation before continuing the scan', async () => {
    const controller = new AbortController()
    let yields = 0
    const result = parseLocalCsv(csv(`name\n${'Ada\n'.repeat(500)}`), {
      signal: controller.signal,
      yieldEvery: 1,
      yieldControl: async () => {
        yields += 1
        controller.abort()
      },
    })
    await expect(result).rejects.toMatchObject({ code: 'cancelled' })
    expect(yields).toBe(1)
  })
})

describe('local CSV analysis and export', () => {
  it('filters, stably sorts, summarizes and creates bounded chart data locally', async () => {
    const table = await parseLocalCsv(csv('city,amount\nBerlin,12\nBonn,4\nBerlin,8\nBonn,no\n'))
    const filtered = await filterLocalCsv(table, [{ column: 'city', value: 'ber' }])
    expect(filtered.rows).toEqual([['Berlin', '12'], ['Berlin', '8']])
    expect(sortLocalCsv(table, { column: 'amount', direction: 'asc' }).rows).toEqual([
      ['Bonn', '4'], ['Berlin', '8'], ['Berlin', '12'], ['Bonn', 'no'],
    ])
    expect(summarizeLocalCsv(table)[1]).toMatchObject({
      column: 'amount', nonEmpty: 4, numeric: 3, min: 4, max: 12, sum: 24, average: 8,
    })
    expect(chartLocalCsv(table, 'city', 'sum', 'amount')).toEqual({
      aggregation: 'sum',
      points: [{ label: 'Berlin', rows: 2, value: 20 }, { label: 'Bonn', rows: 2, value: 4 }],
      omittedGroups: 0,
    })
  })

  it('bounds filters and chart output instead of materializing arbitrary results', async () => {
    const table = await parseLocalCsv(csv(`group,value\n${Array.from({ length: 30 }, (_, index) => `g${index},1`).join('\n')}`))
    await expect(filterLocalCsv(table, Array.from({ length: LOCAL_CSV_LIMITS.maxFilters + 1 }, () => ({ column: 'group', value: 'g' })))).rejects.toMatchObject({ code: 'limits' })
    const chart = chartLocalCsv(table, 'group', 'count')
    expect(chart.points).toHaveLength(LOCAL_CSV_LIMITS.maxChartGroups)
    expect(chart.omittedGroups).toBe(6)
  })

  it('does not report non-decimal or missing values as numeric chart zeroes', async () => {
    const table = await parseLocalCsv(csv('group,value\nplain,no\nhex,0x10\nnumber,-3.5'))
    expect(summarizeLocalCsv(table)[1]).toMatchObject({ numeric: 1, min: -3.5, max: -3.5 })
    expect(chartLocalCsv(table, 'group', 'average', 'value').points).toEqual([
      { label: 'number', rows: 1, value: -3.5 },
    ])
  })

  it('exports UTF-8 CSV with BOM, escaped values and every formula-style prefix neutralized', async () => {
    const table = await parseLocalCsv(csv('name,note\nAda,"=SUM(1,2)"\nAt,@risk\nPlus,+1\nMinus,-1\nTab,"\t =1"'))
    const exported = exportLocalCsv(table)
    expect(Array.from(exported.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    expect(new TextDecoder().decode(exported)).toBe(
      'name,note\r\nAda,"\'=SUM(1,2)"\r\nAt,\'@risk\r\nPlus,\'+1\r\nMinus,\'-1\r\nTab,\'\t =1\r\n',
    )
    expect(() => exportLocalCsv(table, { maxOutputBytes: 5 })).toThrow(LocalCsvError)
  })

  it('decodes Windows-1252 German Excel CSVs when fallbackEncoding is enabled', async () => {
    // "Stadt;Größe\r\nMünchen;Groß" encoded in Windows-1252 (ö=0xF6, ß=0xDF, ü=0xFC)
    const win1252 = new Uint8Array([
      0x53, 0x74, 0x61, 0x64, 0x74, 0x3b, 0x47, 0x72, 0xf6, 0xdf, 0x65, 0x0d, 0x0a,
      0x4d, 0xfc, 0x6e, 0x63, 0x68, 0x65, 0x6e, 0x3b, 0x47, 0x72, 0x6f, 0xdf,
    ])
    const table = await parseLocalCsv(win1252, { fallbackEncoding: 'windows-1252' })
    expect(table.columns).toEqual(['Stadt', 'Größe'])
    expect(table.rows).toEqual([['München', 'Groß']])
  })
})

describe('numeric filters and spreadsheet rows', () => {
  it('matches operators', async () => {
    const { matchesCsvFilter, tableFromRows } = await import('./local-csv')
    expect(matchesCsvFilter('10', '>', '9')).toBe(true)
    expect(matchesCsvFilter('10', '<', '9')).toBe(false)
    expect(matchesCsvFilter('9', '≤', '9')).toBe(true)
    expect(matchesCsvFilter('abc', '>', '1')).toBe(false)
    expect(matchesCsvFilter('Abc', '=', 'abc')).toBe(true)
    expect(matchesCsvFilter('x', '≠', 'y')).toBe(true)
    expect(matchesCsvFilter('Hello', 'contains', 'ELL')).toBe(true)
    const t = tableFromRows([['a', 'a'], [1, null], ['x']], 5)
    expect(t.columns).toEqual(['a', 'a (2)'])
    expect(t.rows).toEqual([['1', ''], ['x', '']])
  })
})

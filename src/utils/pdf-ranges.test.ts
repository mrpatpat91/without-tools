import { describe, expect, it } from 'vitest'
import { PdfRangeError, pagesToRangeText, parsePdfPageRanges, pdfPageIndicesInSourceOrder, rangeTextToPages } from './pdf-ranges'

describe('PDF page ranges', () => {
  it('parses comma-separated pages and inclusive ranges as separate groups', () => {
    expect(parsePdfPageRanges('1-3, 5', 5)).toEqual([
      { first: 1, last: 3, pageIndices: [0, 1, 2] },
      { first: 5, last: 5, pageIndices: [4] },
    ])
  })

  it('accepts whitespace around a range separator and repeated groups', () => {
    expect(parsePdfPageRanges(' 2 - 4,2 ', 8)).toEqual([
      { first: 2, last: 4, pageIndices: [1, 2, 3] },
      { first: 2, last: 2, pageIndices: [1] },
    ])
  })

  it.each([
    ['', 'empty'],
    ['1,,2', 'invalid-format'],
    ['1-', 'invalid-format'],
    ['page 1', 'invalid-format'],
    ['0', 'invalid-page'],
    ['4-2', 'reversed-range'],
    ['6', 'out-of-bounds'],
  ] as const)('rejects %j with %s', (input, code) => {
    expect(() => parsePdfPageRanges(input, 5)).toThrowError(expect.objectContaining({ code }))
  })

  it('rejects invalid document page counts', () => {
    expect(() => parsePdfPageRanges('1', 0)).toThrowError(PdfRangeError)
    expect(() => parsePdfPageRanges('1', 1.5)).toThrowError(expect.objectContaining({ code: 'invalid-page-count' }))
  })

  it('does not impose a product count limit', () => {
    const [range] = parsePdfPageRanges('1-10000', 10000)
    expect(range.pageIndices).toHaveLength(10000)
    expect(range.pageIndices.at(-1)).toBe(9999)
  })

  it('deduplicates repeated selections and restores their source order', () => {
    const ranges = parsePdfPageRanges('3, 1-2, 2, 5-5', 5)
    expect(pdfPageIndicesInSourceOrder(ranges)).toEqual([0, 1, 2, 4])
  })
})

describe('page range text helpers', () => {
  it('compacts pages into ranges', () => {
    expect(pagesToRangeText([5, 1, 2, 3, 3])).toBe('1-3, 5')
    expect(pagesToRangeText([])).toBe('')
    expect(pagesToRangeText([2, 4, 6])).toBe('2, 4, 6')
  })
  it('parses range text to a page set and rejects invalid text', () => {
    expect([...rangeTextToPages('1-3, 5', 10)!]).toEqual([1, 2, 3, 5])
    expect(rangeTextToPages('', 10)!.size).toBe(0)
    expect(rangeTextToPages('1-', 10)).toBeNull()
    expect(rangeTextToPages('11', 10)).toBeNull()
  })
})

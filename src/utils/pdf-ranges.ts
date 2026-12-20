export type PdfRangeErrorCode =
  | 'empty'
  | 'invalid-page-count'
  | 'invalid-format'
  | 'invalid-page'
  | 'reversed-range'
  | 'out-of-bounds'

export class PdfRangeError extends Error {
  readonly code: PdfRangeErrorCode

  constructor(code: PdfRangeErrorCode) {
    super(code)
    this.name = 'PdfRangeError'
    this.code = code
  }
}

export interface PdfPageRange {
  first: number
  last: number
  pageIndices: number[]
}

export function parsePdfPageRanges(value: string, pageCount: number): PdfPageRange[] {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) throw new PdfRangeError('invalid-page-count')

  const input = value.trim()
  if (!input) throw new PdfRangeError('empty')

  return input.split(',').map((part) => {
    const token = part.trim()
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token)
    if (!match) throw new PdfRangeError('invalid-format')

    const first = pageNumber(match[1])
    const last = pageNumber(match[2] ?? match[1])
    if (last < first) throw new PdfRangeError('reversed-range')
    if (first > pageCount || last > pageCount) throw new PdfRangeError('out-of-bounds')

    return {
      first,
      last,
      pageIndices: Array.from({ length: last - first + 1 }, (_, index) => first + index - 1),
    }
  })
}

export function pdfPageIndicesInSourceOrder(ranges: readonly PdfPageRange[]): number[] {
  const selected = new Set<number>()
  for (const range of ranges) {
    for (const pageIndex of range.pageIndices) selected.add(pageIndex)
  }
  return [...selected].sort((left, right) => left - right)
}

function pageNumber(value: string): number {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new PdfRangeError('invalid-page')
  return parsed
}

/** Formats 1-based page numbers as a compact range text such as "1-3, 5". */
export function pagesToRangeText(pages: Iterable<number>): string {
  const sorted = [...new Set(pages)].filter((page) => Number.isSafeInteger(page) && page >= 1).sort((left, right) => left - right)
  const parts: string[] = []
  for (let index = 0; index < sorted.length;) {
    let end = index
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1
    parts.push(end > index ? `${sorted[index]}-${sorted[end]}` : String(sorted[index]))
    index = end + 1
  }
  return parts.join(', ')
}

/** Parses range text into a set of 1-based pages; returns null for invalid text. Empty text is an empty set. */
export function rangeTextToPages(value: string, pageCount: number): Set<number> | null {
  if (!value.trim()) return new Set()
  try {
    return new Set(pdfPageIndicesInSourceOrder(parsePdfPageRanges(value, pageCount)).map((index) => index + 1))
  } catch {
    return null
  }
}

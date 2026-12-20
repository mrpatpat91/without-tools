interface PositionedPdfText {
  text: string
  x: number
  y: number
  width: number
  height: number
}

interface PdfTextLike {
  str?: unknown
  transform?: unknown
  width?: unknown
  height?: unknown
}

interface PdfLine {
  y: number
  height: number
  tokens: PositionedPdfText[]
}

export function pdfTextItemsToRows(items: readonly unknown[]): string[][] {
  const tokens = items.map(toPositionedText).filter((item): item is PositionedPdfText => item !== null)
  tokens.sort((left, right) => Math.abs(left.y - right.y) > 0.5 ? right.y - left.y : left.x - right.x)

  const lines: PdfLine[] = []
  for (const token of tokens) {
    const previous = lines.at(-1)
    const tolerance = Math.max(2, Math.min(7, Math.max(token.height, previous?.height ?? 0) * 0.45))
    if (!previous || Math.abs(previous.y - token.y) > tolerance) {
      lines.push({ y: token.y, height: token.height, tokens: [token] })
      continue
    }
    previous.tokens.push(token)
    previous.y = (previous.y * (previous.tokens.length - 1) + token.y) / previous.tokens.length
    previous.height = Math.max(previous.height, token.height)
  }

  return lines
    .map(({ tokens: lineTokens }) => tokensToCells(lineTokens))
    .filter((row) => row.some(Boolean))
}

export function pdfXlsxFilename(filename: string, english = false): string {
  const base = filename.replace(/\.[^.]+$/, '').trim() || 'document'
  return `${base}-${english ? 'tables' : 'tabellen'}.xlsx`
}

export function pdfPageSheetName(pageNumber: number, english: boolean): string {
  return `${english ? 'Page' : 'Seite'} ${Math.max(1, Math.trunc(pageNumber))}`
}

function toPositionedText(value: unknown): PositionedPdfText | null {
  if (!value || typeof value !== 'object') return null
  const item = value as PdfTextLike
  if (typeof item.str !== 'string' || !item.str.trim()) return null
  if (!Array.isArray(item.transform) || item.transform.length < 6) return null
  const a = Number(item.transform[0]) || 0
  const b = Number(item.transform[1]) || 0
  const c = Number(item.transform[2]) || 0
  const d = Number(item.transform[3]) || 0
  const tx = Number(item.transform[4])
  const ty = Number(item.transform[5])
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null
  const xScale = Math.hypot(a, b)
  const yScale = Math.hypot(c, d)
  // Project (tx, ty) onto the glyph's reading basis so 90°/180°/270° rotated PDF tables stay upright.
  const x = xScale > 0 ? (tx * a + ty * b) / xScale : tx
  const y = yScale > 0 ? (tx * c + ty * d) / yScale : ty
  const height = finitePositive(item.height) ?? (yScale > 0 ? yScale : 10)
  const width = finitePositive(item.width) ?? Math.max(height * 0.45, item.str.trim().length * height * 0.4)
  return { text: item.str.trim(), x, y, width, height }
}

function tokensToCells(tokens: PositionedPdfText[]): string[] {
  tokens.sort((left, right) => left.x - right.x)
  const cells: string[] = []
  let text = ''
  let previous: PositionedPdfText | null = null

  for (const token of tokens) {
    if (!previous) {
      text = token.text
      previous = token
      continue
    }

    const gap = token.x - (previous.x + previous.width)
    const columnGap = Math.max(14, Math.max(previous.height, token.height) * 1.4)
    if (gap > columnGap) {
      cells.push(text.trim())
      text = token.text
    } else {
      const needsSpace = gap > Math.max(1, Math.min(previous.height, token.height) * 0.08)
        && !/\s$/.test(text)
        && !/^\s/.test(token.text)
      text += `${needsSpace ? ' ' : ''}${token.text}`
    }
    previous = token
  }

  if (text.trim()) cells.push(text.trim())
  return cells
}

function finitePositive(value: unknown): number | null {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

export const PDF_XLSX_PREVIEW_ROWS = 40

/** Pads rows to a rectangular grid and limits them for an on-screen preview. */
export function pdfPreviewGrid(rows: readonly (readonly string[])[], maxRows = PDF_XLSX_PREVIEW_ROWS): { cells: string[][]; columns: number; truncated: number } {
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const cells = rows.slice(0, maxRows).map((row) => Array.from({ length: columns }, (_, index) => row[index] ?? ''))
  return { cells, columns, truncated: Math.max(0, rows.length - cells.length) }
}

/** Sorted, de-duplicated 1-based page numbers within 1..total. */
export function pdfSelectedPages(selected: Iterable<number>, total: number): number[] {
  return [...new Set([...selected].filter((page) => Number.isInteger(page) && page >= 1 && page <= total))].sort((a, b) => a - b)
}

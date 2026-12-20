/**
 * Layout heuristics that turn PDF.js text items into structured blocks
 * (headings, paragraphs, lists, tables) for DOCX output. Pure functions, no DOM.
 */

export interface DocxRun {
  text: string
  bold: boolean
  italic: boolean
}

export type DocxBlock =
  | { type: 'heading'; level: 1 | 2 | 3; runs: DocxRun[] }
  | { type: 'paragraph'; runs: DocxRun[] }
  | { type: 'list'; ordered: boolean; listIndex: number; runs: DocxRun[] }
  | { type: 'table'; rows: DocxRun[][][] }
  | { type: 'image'; data: Uint8Array; mime: 'image/png' | 'image/jpeg'; widthPt: number; heightPt: number }
  | { type: 'pagebreak' }

interface Token {
  text: string
  x: number
  y: number
  width: number
  size: number
  bold: boolean
  italic: boolean
}

interface Cell {
  x: number
  runs: DocxRun[]
}

export interface LayoutLine {
  y: number
  x: number
  size: number
  cells: Cell[]
  runs: DocxRun[]
  text: string
}

const BOLD_RE = /bold|black|heavy|semibold|demi|extrabold/i
const ITALIC_RE = /italic|oblique|kursiv/i
const BULLET_RE = /^([•●▪■◦○·‣⁃*–—-])\s+/u
const NUMBER_RE = /^(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)]\s+/u

export function fontStyleFromName(name: string | undefined): { bold: boolean; italic: boolean } {
  const clean = (name ?? '').replace(/^[A-Z]{6}\+/, '')
  return { bold: BOLD_RE.test(clean), italic: ITALIC_RE.test(clean) }
}

export function toTokens(items: readonly unknown[], fontNames: Readonly<Record<string, string>> = {}): Token[] {
  const tokens: Token[] = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as { str?: unknown; transform?: unknown; width?: unknown; height?: unknown; fontName?: unknown }
    if (typeof item.str !== 'string' || !item.str.trim()) continue
    if (!Array.isArray(item.transform) || item.transform.length < 6) continue
    const x = Number(item.transform[4])
    const y = Number(item.transform[5])
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const heightFromTransform = Math.hypot(Number(item.transform[2]) || 0, Number(item.transform[3]) || 0)
    const size = heightFromTransform > 0 ? heightFromTransform : Number(item.height) > 0 ? Number(item.height) : 10
    const width = Number(item.width) > 0 ? Number(item.width) : item.str.length * size * 0.5
    const fontKey = typeof item.fontName === 'string' ? item.fontName : ''
    const style = fontStyleFromName(fontNames[fontKey] ?? fontKey)
    tokens.push({ text: item.str, x, y, width, size, ...style })
  }
  return tokens
}

function pushRun(runs: DocxRun[], text: string, bold: boolean, italic: boolean): void {
  const last = runs.at(-1)
  if (last && last.bold === bold && last.italic === italic) last.text += text
  else runs.push({ text, bold, italic })
}

function cellsFromTokens(tokens: Token[]): Cell[] {
  tokens.sort((a, b) => a.x - b.x)
  const cells: Cell[] = []
  let current: Cell | null = null
  let previous: Token | null = null
  for (const token of tokens) {
    if (!current || !previous) {
      current = { x: token.x, runs: [] }
      pushRun(current.runs, token.text, token.bold, token.italic)
      cells.push(current)
    } else {
      const gap = token.x - (previous.x + previous.width)
      if (gap > Math.max(14, Math.max(previous.size, token.size) * 1.6)) {
        current = { x: token.x, runs: [] }
        pushRun(current.runs, token.text, token.bold, token.italic)
        cells.push(current)
      } else {
        const space = gap > Math.min(previous.size, token.size) * 0.12 && !/\s$/.test(previous.text) && !/^\s/.test(token.text)
        pushRun(current.runs, `${space ? ' ' : ''}${token.text}`, token.bold, token.italic)
      }
    }
    previous = token
  }
  for (const cell of cells) trimRuns(cell.runs)
  return cells
}

function trimRuns(runs: DocxRun[]): void {
  if (runs.length) runs[0].text = runs[0].text.replace(/^\s+/, '')
  const last = runs.at(-1)
  if (last) last.text = last.text.replace(/\s+$/, '')
}

export function buildLines(tokens: Token[]): LayoutLine[] {
  const sorted = [...tokens].sort((a, b) => (Math.abs(a.y - b.y) > 0.5 ? b.y - a.y : a.x - b.x))
  const groups: Token[][] = []
  const ys: number[] = []
  for (const token of sorted) {
    const index = groups.length - 1
    if (index >= 0 && Math.abs(ys[index] - token.y) <= Math.max(2, token.size * 0.4)) groups[index].push(token)
    else {
      groups.push([token])
      ys.push(token.y)
    }
  }
  return groups.map((group, index) => {
    const cells = cellsFromTokens(group)
    const runs: DocxRun[] = []
    cells.forEach((cell, cellIndex) => {
      if (cellIndex > 0) pushRun(runs, ' ', false, false)
      for (const run of cell.runs) pushRun(runs, run.text, run.bold, run.italic)
    })
    // dominant font size by character count
    const weights = new Map<number, number>()
    for (const token of group) {
      const key = Math.round(token.size * 2) / 2
      weights.set(key, (weights.get(key) ?? 0) + token.text.length)
    }
    const size = [...weights.entries()].sort((a, b) => b[1] - a[1])[0][0]
    return {
      y: ys[index],
      x: Math.min(...group.map((token) => token.x)),
      size,
      cells,
      runs,
      text: runs.map((run) => run.text).join(''),
    }
  })
}

/** Most common font size across all lines, weighted by characters. */
export function bodyFontSize(lines: readonly LayoutLine[]): number {
  const weights = new Map<number, number>()
  for (const line of lines) weights.set(line.size, (weights.get(line.size) ?? 0) + line.text.length)
  return [...weights.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10
}

/** Maps distinct larger font sizes to heading levels 1..3 (largest first). */
export function headingSizes(lines: readonly LayoutLine[], body: number): number[] {
  const sizes = new Set<number>()
  for (const line of lines) {
    if (line.size >= body * 1.15 && line.text.length <= 140) sizes.add(line.size)
  }
  return [...sizes].sort((a, b) => b - a).slice(0, 3)
}

export function detectListMarker(text: string): { ordered: boolean; rest: string } | null {
  const bullet = BULLET_RE.exec(text)
  if (bullet) return { ordered: false, rest: text.slice(bullet[0].length) }
  const number = NUMBER_RE.exec(text)
  if (number) return { ordered: true, rest: text.slice(number[0].length) }
  return null
}

function stripPrefix(runs: DocxRun[], length: number): DocxRun[] {
  const out: DocxRun[] = []
  let remaining = length
  for (const run of runs) {
    if (remaining >= run.text.length) {
      remaining -= run.text.length
      continue
    }
    out.push({ ...run, text: run.text.slice(remaining) })
    remaining = 0
  }
  return out
}

interface TableCandidate {
  rows: Cell[][]
}

/** Column starts from clustered cell x positions (tolerance in points). */
export function detectColumns(rows: readonly (readonly { x: number }[])[], tolerance = 6): number[] {
  const xs = rows.flatMap((row) => row.map((cell) => cell.x)).sort((a, b) => a - b)
  const clusters: { sum: number; count: number }[] = []
  let anchor = -Infinity
  for (const x of xs) {
    if (x - anchor > tolerance || !clusters.length) {
      clusters.push({ sum: x, count: 1 })
      anchor = x
    } else {
      const cluster = clusters[clusters.length - 1]
      cluster.sum += x
      cluster.count += 1
    }
  }
  // keep columns supported by at least two rows
  return clusters.filter((cluster) => cluster.count >= 2).map((cluster) => cluster.sum / cluster.count)
}

function asTable(run: LayoutLine[]): TableCandidate | null {
  if (run.length < 2) return null
  const columns = detectColumns(run.map((line) => line.cells))
  if (columns.length < 2) return null
  const rows: Cell[][] = run.map((line) => {
    const row: Cell[] = columns.map((x) => ({ x, runs: [] }))
    for (const cell of line.cells) {
      let index = 0
      for (let i = 0; i < columns.length; i += 1) if (columns[i] <= cell.x + 6) index = i
      const target = row[index]
      if (target.runs.length) pushRun(target.runs, ' ', false, false)
      for (const r of cell.runs) pushRun(target.runs, r.text, r.bold, r.italic)
    }
    return row
  })
  const filled = rows.filter((row) => row.filter((cell) => cell.runs.length).length >= 2).length
  return filled >= 2 ? { rows } : null
}

export interface LayoutOptions {
  /** Running list counter so numbered lists restart per list. */
  nextListIndex?: number
}

/** Converts the lines of one page into blocks. */
export function linesToBlocks(
  lines: readonly LayoutLine[],
  body: number,
  headings: readonly number[],
  options: LayoutOptions = {},
): DocxBlock[] {
  const blocks: DocxBlock[] = []
  let listIndex = options.nextListIndex ?? 1
  let lastList: 'bullet' | 'number' | null = null
  let paragraph: { runs: DocxRun[]; y: number; size: number } | null = null

  const flush = (): void => {
    if (paragraph) blocks.push({ type: 'paragraph', runs: paragraph.runs })
    paragraph = null
  }

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    // table run: consecutive multi-cell lines
    if (line.cells.length >= 2 && !detectListMarker(line.text)) {
      let j = i
      while (j < lines.length && lines[j].cells.length >= 2 && lines[j].size < body * 1.15) j += 1
      const table = asTable(lines.slice(i, j) as LayoutLine[])
      if (table) {
        flush()
        lastList = null
        blocks.push({ type: 'table', rows: table.rows.map((row) => row.map((cell) => cell.runs)) })
        i = j
        continue
      }
    }

    const headingIndex = headings.indexOf(line.size)
    if (headingIndex >= 0 && line.text.length <= 140) {
      flush()
      lastList = null
      blocks.push({ type: 'heading', level: (headingIndex + 1) as 1 | 2 | 3, runs: line.runs.map((run) => ({ ...run, bold: false })) })
      i += 1
      continue
    }

    const marker = detectListMarker(line.text)
    if (marker) {
      flush()
      const kind = marker.ordered ? 'number' : 'bullet'
      if (lastList !== kind) {
        if (kind === 'number') listIndex += 1
      }
      lastList = kind
      const prefix = line.text.length - marker.rest.length
      blocks.push({
        type: 'list',
        ordered: marker.ordered,
        listIndex: marker.ordered ? listIndex : 0,
        runs: stripPrefix(line.runs, prefix),
      })
      i += 1
      continue
    }

    // continuation of a list item: indented line directly after a list block
    const previousBlock = blocks.at(-1)
    if (lastList && previousBlock?.type === 'list' && !paragraph && line.x > lines[i - 1].x + 4 && lines[i - 1].y - line.y < line.size * 1.8) {
      previousBlock.runs.push({ text: ' ', bold: false, italic: false }, ...line.runs)
      i += 1
      continue
    }

    lastList = null
    if (paragraph && paragraph.y - line.y < Math.max(paragraph.size, line.size) * 1.7) {
      pushRun(paragraph.runs, ' ', false, false)
      for (const run of line.runs) pushRun(paragraph.runs, run.text, run.bold, run.italic)
      paragraph.y = line.y
    } else {
      flush()
      paragraph = { runs: line.runs.map((run) => ({ ...run })), y: line.y, size: line.size }
    }
    i += 1
  }
  flush()
  return blocks
}

/** Convenience: items of a single page → blocks. Heading sizes are derived per call unless given. */
export function pageItemsToBlocks(
  items: readonly unknown[],
  fontNames: Readonly<Record<string, string>> = {},
  context?: { body: number; headings: readonly number[] },
): DocxBlock[] {
  const lines = buildLines(toTokens(items, fontNames))
  if (!lines.length) return []
  const body = context?.body ?? bodyFontSize(lines)
  const headings = context?.headings ?? headingSizes(lines, body)
  return linesToBlocks(lines, body, headings)
}

/** Document-wide body size and heading sizes from all pages' items. */
export function documentLayoutContext(pagesItems: readonly (readonly unknown[])[], fontNames: Readonly<Record<string, string>> = {}): { body: number; headings: number[] } {
  const lines = pagesItems.flatMap((items) => buildLines(toTokens(items, fontNames)))
  const body = bodyFontSize(lines)
  return { body, headings: headingSizes(lines, body) }
}

import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import type { MarkdownBlock, MarkdownInline } from './markdown-render'

export interface MdPdfFonts { regular: Uint8Array; bold: Uint8Array }

export function wrapText(text: string, measure: (s: string) => number, maxWidth: number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = word
      const candidate = line ? `${line} ${w}` : w
      if (measure(candidate) <= maxWidth) { line = candidate; continue }
      if (line) { out.push(line); line = '' }
      // hard-break words wider than a line
      while (measure(w) > maxWidth && w.length > 1) {
        let n = w.length - 1
        while (n > 1 && measure(w.slice(0, n)) > maxWidth) n -= 1
        out.push(w.slice(0, n))
        w = w.slice(n)
      }
      line = w
    }
    out.push(line)
  }
  return out
}

export function inlineToPlain(nodes: readonly MarkdownInline[]): string {
  return nodes.map((n) => (n.kind === 'text' || n.kind === 'code' ? n.text : inlineToPlain(n.children))).join('')
}

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 56

export async function renderMarkdownPdf(blocks: readonly MarkdownBlock[], title: string, fonts: MdPdfFonts): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const regular = await doc.embedFont(fonts.regular, { subset: true })
  const bold = await doc.embedFont(fonts.bold, { subset: true })
  doc.setTitle(title)
  doc.setCreator('without.tools')
  const state = { page: doc.addPage([PAGE_W, PAGE_H]) as PDFPage, y: PAGE_H - MARGIN }
  const contentW = PAGE_W - MARGIN * 2
  const safe = (font: PDFFont, s: string): string => {
    const set = new Set(font.getCharacterSet())
    let r = ''
    for (const ch of s) r += ch === '\t' ? '    ' : (set.has(ch.codePointAt(0) ?? 0) || ch === ' ' ? ch : '?')
    return r
  }
  const ensure = (h: number): void => {
    if (state.y - h < MARGIN) { state.page = doc.addPage([PAGE_W, PAGE_H]); state.y = PAGE_H - MARGIN }
  }
  const para = (text: string, o: { font?: PDFFont; size?: number; x?: number; width?: number; gap?: number; color?: [number, number, number] } = {}): void => {
    const font = o.font ?? regular
    const size = o.size ?? 11
    const x = o.x ?? MARGIN
    const width = o.width ?? contentW - (x - MARGIN)
    const lh = size * 1.4
    const t = safe(font, text)
    for (const l of wrapText(t, (s) => font.widthOfTextAtSize(s, size), width)) {
      ensure(lh)
      state.y -= lh
      if (l) state.page.drawText(l, { x, y: state.y + size * 0.25, size, font, color: rgb(...(o.color ?? [0.1, 0.1, 0.1])) })
    }
    state.y -= o.gap ?? 6
  }
  const walk = (list: readonly MarkdownBlock[], indent: number): void => {
    for (const b of list) {
      const x = MARGIN + indent
      switch (b.kind) {
        case 'heading': {
          const size = [0, 22, 18, 15, 13, 12, 11][b.level]
          ensure(size * 2)
          state.y -= 6
          para(inlineToPlain(b.children), { font: bold, size, x, gap: 6 })
          break
        }
        case 'paragraph': para(inlineToPlain(b.children), { x }); break
        case 'code': {
          const size = 9
          const lh = size * 1.4
          const t = safe(regular, b.text)
          const lines = wrapText(t, (s) => regular.widthOfTextAtSize(s, size), contentW - indent - 12)
          for (const l of lines) {
            ensure(lh)
            state.page.drawRectangle({ x, y: state.y - lh, width: contentW - indent, height: lh, color: rgb(0.95, 0.95, 0.96) })
            state.y -= lh
            if (l) state.page.drawText(l, { x: x + 6, y: state.y + 3, size, font: regular, color: rgb(0.1, 0.1, 0.1) })
          }
          state.y -= 8
          break
        }
        case 'blockquote': {
          const start = state.y
          const page = state.page
          walk(b.blocks, indent + 14)
          if (state.page === page) page.drawLine({ start: { x: x + 3, y: start }, end: { x: x + 3, y: state.y + 4 }, thickness: 2, color: rgb(0.7, 0.7, 0.7) })
          break
        }
        case 'list': {
          b.items.forEach((item, n) => {
            const bullet = item.checked !== undefined ? (item.checked ? '[x]' : '[ ]') : b.ordered ? `${n + 1}.` : '•'
            ensure(16)
            const mark = safe(regular, bullet)
            state.page.drawText(mark, { x, y: state.y - 11 + 3, size: 11, font: regular, color: rgb(0.1, 0.1, 0.1) })
            para(inlineToPlain(item.children), { x: x + 20, gap: 2 })
            walk(item.blocks, indent + 20)
          })
          state.y -= 4
          break
        }
        case 'hr':
          ensure(12)
          state.y -= 6
          state.page.drawLine({ start: { x, y: state.y }, end: { x: PAGE_W - MARGIN, y: state.y }, thickness: 0.8, color: rgb(0.7, 0.7, 0.7) })
          state.y -= 8
          break
        case 'table': {
          const cols = b.header.length
          const colW = (contentW - indent) / cols
          const size = 9.5
          const drawRow = (cells: MarkdownInline[][], font: PDFFont, shade: boolean): void => {
            const wrapped = cells.map((c) => wrapText(safe(font, inlineToPlain(c)), (s) => font.widthOfTextAtSize(s, size), colW - 8))
            const rows = Math.max(...wrapped.map((w) => w.length))
            const h = rows * size * 1.35 + 6
            ensure(h)
            if (shade) state.page.drawRectangle({ x, y: state.y - h, width: colW * cols, height: h, color: rgb(0.93, 0.93, 0.95) })
            wrapped.forEach((lines, c) => lines.forEach((l, r) => {
              if (!l) return
              const al = b.align[c]
              const w = font.widthOfTextAtSize(l, size)
              const dx = al === 'right' ? colW - 8 - w : al === 'center' ? (colW - 8 - w) / 2 : 0
              state.page.drawText(l, { x: x + c * colW + 4 + dx, y: state.y - 4 - size - r * size * 1.35 + 2, size, font, color: rgb(0.1, 0.1, 0.1) })
            }))
            state.page.drawLine({ start: { x, y: state.y - h }, end: { x: x + colW * cols, y: state.y - h }, thickness: 0.5, color: rgb(0.75, 0.75, 0.78) })
            state.y -= h
          }
          drawRow(b.header, bold, true)
          for (const r of b.rows) drawRow(r, regular, false)
          state.y -= 10
          break
        }
      }
    }
  }
  walk(blocks, 0)
  return doc.save()
}

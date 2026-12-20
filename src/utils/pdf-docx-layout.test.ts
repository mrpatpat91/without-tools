import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { validateDocxArchive } from './diff-text'
import { createStructuredDocx } from './pdf-docx'
import { detectColumns, detectListMarker, fontStyleFromName, pageItemsToBlocks } from './pdf-docx-layout'

const item = (str: string, x: number, y: number, size = 10, fontName = 'f', width = str.length * size * 0.5) =>
  ({ str, transform: [size, 0, 0, size, x, y], width, height: size, fontName })

describe('pdf-docx layout heuristics', () => {
  it('reads bold/italic from font names', () => {
    expect(fontStyleFromName('ABCDEF+Arial-BoldItalicMT')).toEqual({ bold: true, italic: true })
    expect(fontStyleFromName('Helvetica')).toEqual({ bold: false, italic: false })
  })

  it('maps font-size clusters to headings and merges body lines', () => {
    const blocks = pageItemsToBlocks([
      item('Title', 50, 800, 24),
      item('Section', 50, 760, 16),
      item('Body line one of text that is long enough', 50, 730, 10),
      item('continues here.', 50, 718, 10),
      item('Second paragraph.', 50, 680, 10),
    ])
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'heading', 'paragraph', 'paragraph'])
    expect(blocks[0]).toMatchObject({ level: 1 })
    expect(blocks[1]).toMatchObject({ level: 2 })
    const para = blocks[2]
    expect(para.type === 'paragraph' && para.runs.map((r) => r.text).join('')).toBe('Body line one of text that is long enough continues here.')
  })

  it('detects bullets and numbered lists', () => {
    expect(detectListMarker('• Apple')).toEqual({ ordered: false, rest: 'Apple' })
    expect(detectListMarker('2) Pear')).toEqual({ ordered: true, rest: 'Pear' })
    expect(detectListMarker('Normal text')).toBeNull()
    const blocks = pageItemsToBlocks([
      item('• One', 50, 700), item('• Two', 50, 688),
      item('1. First', 50, 650), item('2. Second', 50, 638),
    ])
    expect(blocks.map((b) => b.type)).toEqual(['list', 'list', 'list', 'list'])
    expect(blocks[0]).toMatchObject({ ordered: false })
    expect(blocks[2]).toMatchObject({ ordered: true })
    expect(blocks[3]).toMatchObject({ ordered: true, listIndex: (blocks[2] as { listIndex: number }).listIndex })
  })

  it('detects column-aligned tables', () => {
    const blocks = pageItemsToBlocks([
      item('Name', 50, 700), item('Qty', 200, 700), item('Price', 300, 700),
      item('Apple', 50, 688), item('3', 200, 688), item('1.20', 300, 688),
      item('Pear', 50, 676), item('5', 201, 676), item('2.00', 300, 676),
    ])
    expect(blocks).toHaveLength(1)
    const table = blocks[0]
    expect(table.type).toBe('table')
    if (table.type === 'table') {
      expect(table.rows).toHaveLength(3)
      expect(table.rows[2].map((c) => c.map((r) => r.text).join(''))).toEqual(['Pear', '5', '2.00'])
    }
    expect(detectColumns([[{ x: 50 }, { x: 200 }], [{ x: 51 }, { x: 199 }]])).toHaveLength(2)
  })

  it('writes a valid DOCX with styles, numbering and tables', () => {
    const blocks = pageItemsToBlocks([
      item('Title', 50, 800, 24, 'Arial-Bold'),
      item('• A & B', 50, 700), item('1. One', 50, 650),
      item('Name', 50, 600), item('Qty', 200, 600), item('Apple', 50, 588), item('3', 200, 588),
    ], { 'Arial-Bold': 'Arial-Bold' })
    const bytes = createStructuredDocx([blocks, []], 'en')
    const archive = unzipSync(bytes)
    const xml = strFromU8(archive['word/document.xml'])
    expect(xml).toContain('w:val="Heading1"')
    expect(xml).toContain('<w:tbl>')
    expect(xml).toContain('A &amp; B')
    expect(strFromU8(archive['word/numbering.xml'])).toContain('w:numId="2"')
    expect(() => validateDocxArchive(bytes)).not.toThrow()
  })
})

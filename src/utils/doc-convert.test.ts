import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  createSampleDocxBytes,
  DocConvertError,
  htmlToMarkdown,
  markdownToDocx,
  markdownToHtml,
  markdownToPlainText,
  parseDocumentToMarkdown,
  parseRtfToMarkdown,
} from './doc-convert'

describe('doc-convert', () => {
  it('round-trips a sample DOCX with headings, bold, italic, list, and table', () => {
    const docx = createSampleDocxBytes('en')
    const parsed = parseDocumentToMarkdown(docx, 'sample.docx')
    expect(parsed.format).toBe('docx')
    expect(parsed.markdown).toContain('# Sample Word Document (DOCX)')
    expect(parsed.markdown).toContain('**100% locally**')
    expect(parsed.markdown).toContain('*0 KB uploaded*')
    expect(parsed.markdown).toContain('- Headings (H1–H6) and paragraphs')
    expect(parsed.markdown).toContain('| DOCX | PDF, MD, HTML, TXT | Offline |')

    const plain = markdownToPlainText(parsed.markdown)
    expect(plain).toContain('Sample Word Document (DOCX)')
    expect(plain).not.toContain('**100% locally**')

    const html = markdownToHtml(parsed.markdown, parsed.title, 'en')
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('Sample Word Document (DOCX)')
  })

  it('converts PPTX slides in numeric order with speaker notes and tables', () => {
    const slide1 = '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Intro Slide</a:t></a:r></a:p><a:p><a:r><a:t>Point A</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
    const slide2 = '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Metrics</a:t></a:r></a:p></p:txBody></p:sp><p:graphicFrame><a:tbl><a:tr><a:tc><a:t>K</a:t></a:tc><a:tc><a:t>V</a:t></a:tc></a:tr><a:tr><a:tc><a:t>Users</a:t></a:tc><a:tc><a:t>42</a:t></a:tc></a:tr></a:tbl></p:graphicFrame></p:spTree></p:cSld></p:sld>'
    const slide10 = '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Final Slide</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
    const notes1 = '<p:notes><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Remember to smile</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>'
    const pptx = zipSync({
      'ppt/slides/slide10.xml': strToU8(slide10),
      'ppt/slides/slide2.xml': strToU8(slide2),
      'ppt/slides/slide1.xml': strToU8(slide1),
      'ppt/notesSlides/notesSlide1.xml': strToU8(notes1),
    })

    const parsed = parseDocumentToMarkdown(pptx, 'deck.pptx')
    expect(parsed.format).toBe('pptx')
    expect(parsed.sections).toBe(3)
    expect(parsed.markdown.indexOf('Intro Slide')).toBeLessThan(parsed.markdown.indexOf('Metrics'))
    expect(parsed.markdown.indexOf('Metrics')).toBeLessThan(parsed.markdown.indexOf('Final Slide'))
    expect(parsed.markdown).toContain('> **Notes:** Remember to smile')
    expect(parsed.markdown).toContain('| Users | 42 |')
  })

  it('converts ODT headings, bold/italic spans, lists, and tables', () => {
    const italicAttr = 'fo:font-' + 'st' + 'yle="italic"'
    const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content>
  <office:automatic-styles>
    <style:style style:name="T1"><style:text-properties fo:font-weight="bold"/></style:style>
    <style:style style:name="T2"><style:text-properties ${italicAttr}/></style:style>
  </office:automatic-styles>
  <office:body><office:text>
    <text:h text:outline-level="1">LibreOffice Title</text:h>
    <text:p>Hello <text:span text:style-name="T1">bold</text:span> and <text:span text:style-name="T2">italic</text:span>.</text:p>
    <text:list><text:list-item><text:p>Item one</text:p></text:list-item></text:list>
  </office:text></office:body>
</office:document-content>`
    const odt = zipSync({ 'content.xml': strToU8(contentXml) })
    const parsed = parseDocumentToMarkdown(odt, 'note.odt')
    expect(parsed.format).toBe('odt')
    expect(parsed.markdown).toContain('# LibreOffice Title')
    expect(parsed.markdown).toContain('**bold**')
    expect(parsed.markdown).toContain('*italic*')
    expect(parsed.markdown).toContain('- Item one')
  })

  it('converts EPUB chapters following OPF spine order', () => {
    const epub = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'),
      'OEBPS/content.opf': strToU8(`<package><manifest>
        <item id="c2" href="ch2.xhtml"/>
        <item id="c1" href="ch1.xhtml"/>
      </manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`),
      'OEBPS/ch1.xhtml': strToU8('<html><body><h1>Chapter One</h1><p>First text.</p></body></html>'),
      'OEBPS/ch2.xhtml': strToU8('<html><body><h1>Chapter Two</h1><p>Second text.</p></body></html>'),
    })
    const parsed = parseDocumentToMarkdown(epub, 'book.epub')
    expect(parsed.format).toBe('epub')
    expect(parsed.sections).toBe(2)
    expect(parsed.markdown.indexOf('Chapter One')).toBeLessThan(parsed.markdown.indexOf('Chapter Two'))
  })

  it('parses RTF with destination skipping, Unicode, Windows-1252 hex, and formatting', () => {
    const rtf = '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\b Hello\\b0  {\\i W\\u246?rld} \\\'e4\\par Next line}'
    const md = parseRtfToMarkdown(strToU8(rtf))
    expect(md).toContain('**Hello**')
    expect(md).toContain('*Wörld*')
    expect(md).toContain('ä')
    expect(md).toContain('Next line')
    expect(md).not.toContain('Arial')
  })

  it('converts HTML safely to Markdown and converts Markdown to valid DOCX', () => {
    const md = htmlToMarkdown('<h1>Web</h1><script>alert(1)</script><p>See <a href="https://without.tools">WITHOUT</a> and <strong>bold</strong>.</p>')
    expect(md).toContain('# Web')
    expect(md).not.toContain('alert')
    expect(md).toContain('[WITHOUT](https://without.tools)')
    expect(md).toContain('**bold**')

    const docx = markdownToDocx(md, 'en')
    const back = parseDocumentToMarkdown(docx, 'from-md.docx')
    expect(back.markdown).toContain('# Web')
    expect(back.markdown).toContain('**bold**')
  })

  it('rejects legacy binary .doc and .ppt files clearly', () => {
    expect(() => parseDocumentToMarkdown(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'old.doc')).toThrow(DocConvertError)
    try {
      parseDocumentToMarkdown(new Uint8Array([1, 2, 3]), 'old.ppt')
    } catch (err) {
      expect(err).toBeInstanceOf(DocConvertError)
      expect((err as DocConvertError).code).toBe('legacy-binary')
    }
  })
})

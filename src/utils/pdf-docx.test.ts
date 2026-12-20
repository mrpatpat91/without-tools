import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { validateDocxArchive } from './diff-text'
import { buildWordDocumentXml, createTextDocx, pdfToDocxFilename } from './pdf-docx'

describe('PDF text DOCX package', () => {
  it('creates a ZIP with the required Office Open XML parts', () => {
    const bytes = createTextDocx(['Erste Seite'], 'de')
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04])
    expect(() => validateDocxArchive(bytes)).not.toThrow()

    const files = unzipSync(bytes)
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/app.xml',
      'docProps/core.xml',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml',
    ])
    expect(strFromU8(files['[Content_Types].xml'])).toContain('wordprocessingml.document.main+xml')
    expect(strFromU8(files['_rels/.rels'])).toContain('Target="word/document.xml"')
    expect(strFromU8(files['word/document.xml'])).toContain('Erste Seite')
  })

  it('writes text as paragraphs and separates PDF pages with page breaks', () => {
    const xml = buildWordDocumentXml([
      'Absatz eins\n\nAbsatz zwei',
      'Seite zwei & <Ende>',
      '',
    ], 'de')

    expect(xml).toContain('<w:t xml:space="preserve">Absatz eins</w:t>')
    expect(xml).toContain('<w:p/>')
    expect(xml).toContain('Seite zwei &amp; &lt;Ende&gt;')
    expect(xml.match(/<w:br w:type="page"\/>/g)).toHaveLength(2)
    expect(xml).toContain('<w:pgSz w:w="11906" w:h="16838"/>')
  })

  it('removes invalid XML control characters and keeps Unicode text', () => {
    const xml = buildWordDocumentXml(['Grüße\u0000\u0008 🙂\tEnde'], 'en')
    expect(xml).toContain('Grüße 🙂    Ende')
    expect(xml).not.toContain('\u0000')
    expect(xml).not.toContain('\u0008')

    const files = unzipSync(createTextDocx(['English text'], 'en'))
    expect(strFromU8(files['word/styles.xml'])).toContain('<w:lang w:val="en-GB"/>')
  })

  it('uses the PDF stem for the output filename', () => {
    expect(pdfToDocxFilename('Bericht.final.pdf')).toBe('Bericht.final.docx')
    expect(pdfToDocxFilename('.pdf')).toBe('document.docx')
  })
})

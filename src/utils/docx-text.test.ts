import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { extractDocxTextFromBytes, wordprocessingXmlToText } from './docx-text'

describe('DOCX text extraction', () => {
  it('extracts paragraphs, tabs, line breaks and XML entities', () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>Hallo &amp; Welt</w:t></w:r></w:p><w:p><w:r><w:t>Zwei</w:t><w:tab/><w:t>Spalten</w:t><w:br/><w:t>&#x1F642;</w:t></w:r></w:p></w:body></w:document>'
    expect(wordprocessingXmlToText(xml)).toBe('Hallo & Welt\nZwei\tSpalten\n🙂')
  })

  it('reads the main document before optional text parts', () => {
    const archive = zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>Dokument</w:t></w:r></w:p></w:body></w:document>'),
      'word/footer1.xml': strToU8('<w:ftr><w:p><w:r><w:t>Fußzeile</w:t></w:r></w:p></w:ftr>'),
      'word/media/image.png': new Uint8Array([1, 2, 3]),
    })
    expect(extractDocxTextFromBytes(archive)).toBe('Dokument\n\nFußzeile')
  })

  it('rejects archives without the main WordprocessingML part', () => {
    const archive = zipSync({ '[Content_Types].xml': strToU8('<Types/>') })
    expect(() => extractDocxTextFromBytes(archive)).toThrow(/document part/u)
  })
})

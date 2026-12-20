import { describe, expect, it } from 'vitest'
import { formatPdfTextPages, pdfTextFilename } from './pdf-text'

describe('PDF text output', () => {
  it('keeps pages separate and trims only their outer whitespace', () => {
    expect(formatPdfTextPages([' First page \n', '', 'Third'], 'en')).toBe(
      '--- Page 1 ---\nFirst page\n\n--- Page 2 ---\n\n\n--- Page 3 ---\nThird',
    )
    expect(formatPdfTextPages(['Eins', 'Zwei'], 'de')).toBe(
      '--- Seite 1 ---\nEins\n\n--- Seite 2 ---\nZwei',
    )
  })

  it('creates a stable TXT filename for PDFs and extensionless files', () => {
    expect(pdfTextFilename('Bericht.PDF')).toBe('Bericht-text.txt')
    expect(pdfTextFilename('scan.final.pdf')).toBe('scan.final-text.txt')
    expect(pdfTextFilename('archiv')).toBe('archiv-text.txt')
    expect(pdfTextFilename('.pdf')).toBe('document-text.txt')
  })
})

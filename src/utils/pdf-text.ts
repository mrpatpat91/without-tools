import type { Locale } from '../types'

export function formatPdfTextPages(pages: readonly string[], locale: Locale): string {
  const page = locale === 'en' ? 'Page' : 'Seite'
  return pages
    .map((text, index) => `--- ${page} ${index + 1} ---\n${text.trim()}`)
    .join('\n\n')
}

export function pdfTextFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').trim() || 'document'
  return `${base}-text.txt`
}

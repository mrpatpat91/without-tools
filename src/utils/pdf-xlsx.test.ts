import { describe, expect, it } from 'vitest'
import { pdfPageSheetName, pdfTextItemsToRows, pdfXlsxFilename } from './pdf-xlsx'

function item(str: string, x: number, y: number, width = 24, height = 10): unknown {
  return { str, transform: [10, 0, 0, 10, x, y], width, height }
}

describe('pdfTextItemsToRows', () => {
  it('ordnet Zeilen von oben nach unten und trennt große Spaltenabstände', () => {
    expect(pdfTextItemsToRows([
      item('20,00', 180, 680),
      item('Preis', 180, 700),
      item('Artikel', 20, 700, 36),
      item('Stift', 20, 680),
    ])).toEqual([
      ['Artikel', 'Preis'],
      ['Stift', '20,00'],
    ])
  })

  it('verbindet nahe Wörter innerhalb derselben Zelle', () => {
    expect(pdfTextItemsToRows([
      item('Lange', 20, 700, 28),
      item('Beschreibung', 52, 700, 62),
      item('3', 180, 700, 6),
    ])).toEqual([['Lange Beschreibung', '3']])
  })

  it('ignoriert Markierungen und leere Textobjekte', () => {
    expect(pdfTextItemsToRows([{ type: 'beginMarkedContent' }, item(' ', 0, 0), item('Wert', 10, 10)])).toEqual([['Wert']])
  })
})

describe('PDF-XLSX Dateinamen', () => {
  it('erzeugt lokale Ausgabe- und Blattnamen', () => {
    expect(pdfXlsxFilename('bericht.pdf')).toBe('bericht-tabellen.xlsx')
    expect(pdfPageSheetName(2, false)).toBe('Seite 2')
    expect(pdfPageSheetName(2, true)).toBe('Page 2')
  })
})

import { pdfPreviewGrid, pdfSelectedPages } from './pdf-xlsx'

describe('pdf-xlsx preview helpers', () => {
  it('pads rows and truncates the preview', () => {
    const grid = pdfPreviewGrid([['a'], ['b', 'c'], ['d']], 2)
    expect(grid).toEqual({ cells: [['a', ''], ['b', 'c']], columns: 2, truncated: 1 })
  })
  it('normalises selected pages', () => {
    expect(pdfSelectedPages([3, 1, 3, 0, 9], 5)).toEqual([1, 3])
  })
})

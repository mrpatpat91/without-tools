import { describe, expect, it } from 'vitest'
import {
  fitPdfSignTextOverlay,
  formatPdfSignLocalDate,
  isCanonicalPdfSignText,
  isValidPdfSignTextOverlays,
  normalizePdfSignText,
  pdfSignFontMetrics,
  previewTextToPdfPlacement,
} from './pdf-sign-text'
import { previewRectToPdfImagePlacement } from './signature-placement'
import type { PdfSignTextOverlay } from './pdf-sign-text'

const crop = { x: 25.5, y: 47.25, width: 400.5, height: 600.75 }

describe('PDF signing date and location text', () => {
  it('normalizes a bounded single line but rejects invisible, unsafe or oversized input', () => {
    expect(normalizePdfSignText('  Köln, 12. Aug. 2026  ')).toBe('Köln, 12. Aug. 2026')
    expect(normalizePdfSignText('e\u0301')).toBe('é')
    expect(normalizePdfSignText('   ')).toBeNull()
    expect(normalizePdfSignText('Berlin\n12.08.2026')).toBeNull()
    expect(normalizePdfSignText(`Berlin\u202E`)).toBeNull()
    expect(normalizePdfSignText('a'.repeat(121))).toBeNull()
    expect(normalizePdfSignText('\ud800')).toBeNull()
    expect(isCanonicalPdfSignText(' Köln')).toBe(false)
  })

  it('uses the exact bundled Roboto glyph gate and supports German text without substitution', () => {
    const metrics = pdfSignFontMetrics('ÄÖÜ äöü ß – München')!
    expect(metrics).not.toBeNull()
    expect(metrics.inkMaxXAtSizeOne - metrics.inkMinXAtSizeOne).toBeCloseTo(metrics.widthAtSizeOne)
    expect(metrics.inkMaxYAtSizeOne - metrics.inkMinYAtSizeOne).toBeCloseTo(metrics.heightAtSizeOne)
    expect(pdfSignFontMetrics('Tokyo 東京')).toBeNull()
    expect(pdfSignFontMetrics('Berlin 😀')).toBeNull()
  })

  it('unions exact glyph paths under PDF unkerned advances, including bearings and combining marks', () => {
    const juelich = pdfSignFontMetrics('jülich')!
    expect(juelich.inkMinXAtSizeOne).toBeCloseTo(-65 / 2048)
    expect(juelich.inkMinYAtSizeOne).toBeCloseTo(-437 / 2048)
    expect(juelich.inkMaxXAtSizeOne).toBeCloseTo(4675 / 2048)
    expect(juelich.advanceWidthAtSizeOne).toBeCloseTo(4812 / 2048)

    const combining = pdfSignFontMetrics('q\u0307')!
    expect(combining).not.toBeNull()
    expect(combining.inkMinYAtSizeOne).toBeCloseTo(-416 / 2048)
    expect(combining.inkMaxYAtSizeOne).toBeCloseTo(1476 / 2048)

    const av = pdfSignFontMetrics('AVAVAVAVAV')!
    expect(av.advanceWidthAtSizeOne).toBeCloseTo(13195 / 2048)
    expect(av.widthAtSizeOne).toBeCloseTo(13141 / 2048)
    expect(av.advanceWidthAtSizeOne).toBeGreaterThan(av.widthAtSizeOne)
  })

  it('keeps negative-bearing ink at the left edge and exact ink at the right edge for every rotation', () => {
    const text = 'jülich q\u0307'
    const metrics = pdfSignFontMetrics(text)!
    for (const rotation of [0, 90, 180, 270] as const) {
      const visiblePage = rotation === 90 || rotation === 270
        ? { width: crop.height, height: crop.width }
        : { width: crop.width, height: crop.height }
      for (const requestedX of [0, 1]) {
        const fitted = fitPdfSignTextOverlay(overlay('location', text, { x: requestedX, y: .3 }, .04), visiblePage, metrics)
        const placed = previewTextToPdfPlacement(fitted, crop, rotation, metrics)
        const box = previewRectToPdfImagePlacement(placed.visibleRect, crop, rotation)
        const minX = metrics.inkMinXAtSizeOne * placed.size
        const minY = metrics.inkMinYAtSizeOne * placed.size
        const expected = rotation === 0 ? { x: box.x - minX, y: box.y - minY }
          : rotation === 90 ? { x: box.x + minY, y: box.y - minX }
            : rotation === 180 ? { x: box.x + minX, y: box.y + minY }
              : { x: box.x - minY, y: box.y + minX }
        expect(placed.x).toBeCloseTo(expected.x)
        expect(placed.y).toBeCloseTo(expected.y)
        expect(placed.visibleRect.x).toBeCloseTo(requestedX === 0 ? 0 : 1 - placed.visibleRect.width)
        expect(placed.visibleRect.x + placed.visibleRect.width).toBeLessThanOrEqual(1)
      }
    }
  })

  it('uses a glyph-safe local-calendar date fallback for unsupported locales', () => {
    const localDate = new Date(2026, 7, 12, 12)
    for (const locale of ['de-DE', 'en-US']) {
      const formatted = formatPdfSignLocalDate(localDate, locale)
      expect(formatted).not.toBe('2026-08-12')
      expect(pdfSignFontMetrics(formatted)).not.toBeNull()
    }
    for (const locale of ['ar-EG', 'he-IL', 'th-TH']) {
      expect(formatPdfSignLocalDate(localDate, locale)).toBe('2026-08-12')
    }
  })

  it('clearly rejects unsupported user-script locations without rewriting them', () => {
    for (const location of ['東京', 'القاهرة', 'ירושלים']) {
      expect(normalizePdfSignText(location)).toBe(location)
      expect(pdfSignFontMetrics(location)).toBeNull()
      expect(isValidPdfSignTextOverlays([overlay('location', location)])).toBe(false)
    }
  })

  it('accepts at most one independent overlay of each kind and rejects malformed worker values', () => {
    const date = overlay('date', '12.08.2026')
    const location = overlay('location', 'Köln')
    expect(isValidPdfSignTextOverlays(undefined)).toBe(true)
    expect(isValidPdfSignTextOverlays([])).toBe(true)
    expect(isValidPdfSignTextOverlays([date, location])).toBe(true)
    expect(isValidPdfSignTextOverlays([date, date])).toBe(false)
    expect(isValidPdfSignTextOverlays([{ ...date, position: { x: Number.NaN, y: 0 } }])).toBe(false)
    expect(isValidPdfSignTextOverlays([{ ...date, fontSizeNorm: .201 }])).toBe(false)
    expect(isValidPdfSignTextOverlays([{ ...date, text: ' 12.08.2026' }])).toBe(false)
  })

  it('derives exact scale from fontSizeNorm and keeps the metric box inside every rotated offset CropBox', () => {
    const text = 'Köln, 12. Aug. 2026'
    const metrics = pdfSignFontMetrics(text)!
    for (const rotation of [0, 90, 180, 270]) {
      const visiblePage = rotation === 90 || rotation === 270
        ? { width: crop.height, height: crop.width }
        : { width: crop.width, height: crop.height }
      const fitted = fitPdfSignTextOverlay(overlay('location', text, { x: .72, y: .91 }, .08), visiblePage, metrics)
      const placed = previewTextToPdfPlacement(fitted, crop, rotation, metrics)
      expect(placed.size).toBeCloseTo(fitted.fontSizeNorm * (rotation === 90 || rotation === 270 ? crop.width : crop.height))
      expect(placed.visibleRect.x).toBeGreaterThanOrEqual(0)
      expect(placed.visibleRect.y).toBeGreaterThanOrEqual(0)
      expect(placed.visibleRect.x + placed.visibleRect.width).toBeLessThanOrEqual(1)
      expect(placed.visibleRect.y + placed.visibleRect.height).toBeLessThanOrEqual(1)
      expect(placed.rotate).toBe(rotation)
      expect([placed.x, placed.y, placed.size].every(Number.isFinite)).toBe(true)
    }
  })

  it('rejects a derived metric box that exceeds the crop instead of clamping in the worker', () => {
    const text = 'A long location name with descenders: Wuppertal'
    const metrics = pdfSignFontMetrics(text)!
    const unfitted = overlay('location', text, { x: .95, y: .98 }, .12)
    expect(() => previewTextToPdfPlacement(unfitted, crop, 0, metrics)).toThrow(/does not fit/)
  })

  it('rejects a long valid line that cannot fit a narrow fractional CropBox at the absolute 4pt minimum', () => {
    const text = 'W'.repeat(120)
    const metrics = pdfSignFontMetrics(text)!
    expect(() => fitPdfSignTextOverlay(
      overlay('location', text, { x: .9, y: .9 }, .2),
      { width: 19.25, height: 500.75 },
      metrics,
    )).toThrow(/minimum readable size/)
  })

  it('raises a requested size to the absolute 4pt minimum when that size still fits', () => {
    const text = 'Köln'
    const metrics = pdfSignFontMetrics(text)!
    const fitted = fitPdfSignTextOverlay(
      overlay('location', text, { x: .99, y: .99 }, .005),
      { width: 400.5, height: 200 },
      metrics,
    )
    expect(fitted.fontSizeNorm).toBeCloseTo(4 / 200)
    expect(fitted.position.x).toBeLessThan(.99)
    expect(fitted.position.y).toBeLessThan(.99)
  })
})

function overlay(
  kind: 'date' | 'location',
  text: string,
  position = { x: .1, y: .2 },
  fontSizeNorm = .03,
): PdfSignTextOverlay {
  return { kind, text, position, fontSizeNorm }
}

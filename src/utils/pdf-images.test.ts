import { describe, expect, it } from 'vitest'
import { calculatePdfImageScale, pdfPageImageName } from './pdf-images'

describe('PDF page image scale', () => {
  it('maps PDF points to the requested DPI', () => {
    const plan = calculatePdfImageScale(612, 792, 96)

    expect(plan.scale).toBeCloseTo(96 / 72)
    expect(plan.width).toBe(816)
    expect(plan.height).toBe(1056)
    expect(plan.effectiveDpi).toBeCloseTo(96)
    expect(plan.limited).toBe(false)
  })

  it('keeps an A4 page at 300 dpi within the shared canvas limits', () => {
    const plan = calculatePdfImageScale(595.28, 841.89, 300)

    expect(plan.width).toBe(2481)
    expect(plan.height).toBe(3508)
    expect(plan.effectiveDpi).toBeCloseTo(300)
    expect(plan.limited).toBe(false)
  })

  it('reduces unusually large pages without exceeding edge or pixel limits', () => {
    const plan = calculatePdfImageScale(2_000, 3_000, 300, {
      maxEdge: 4_096,
      maxPixels: 16_000_000,
    })

    expect(plan.width).toBeLessThanOrEqual(4_096)
    expect(plan.height).toBeLessThanOrEqual(4_096)
    expect(plan.width * plan.height).toBeLessThanOrEqual(16_000_000)
    expect(plan.effectiveDpi).toBeLessThan(300)
    expect(plan.limited).toBe(true)
  })

  it('rejects invalid page dimensions and DPI values', () => {
    expect(() => calculatePdfImageScale(0, 792, 150)).toThrow(RangeError)
    expect(() => calculatePdfImageScale(612, 792, Number.NaN)).toThrow(RangeError)
  })
})

describe('PDF page image filenames', () => {
  it('keeps the source stem and pads page numbers for stable sorting', () => {
    expect(pdfPageImageName('bericht.v2.PDF', 3, 12, 'jpg')).toBe('bericht.v2-page-03.jpg')
    expect(pdfPageImageName('scan.pdf', 105, 105, 'png', 'seite')).toBe('scan-seite-105.png')
  })

  it('uses a safe fallback for a source without a stem', () => {
    expect(pdfPageImageName('.pdf', 1, 1, 'png')).toBe('document-page-01.png')
  })
})

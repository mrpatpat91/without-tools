import { describe, expect, it } from 'vitest'
import { calculateImagePageLayout } from './pdfpolish-layout'

describe('image page layout', () => {
  it('centres a portrait image on A4 inside the margin', () => {
    const l = calculateImagePageLayout(1000, 2000, 'a4', 'normal')
    expect(l.pageWidth).toBeCloseTo(595.28)
    expect(l.x).toBeGreaterThanOrEqual(36 - 1e-9)
    expect(l.x + l.width).toBeLessThanOrEqual(595.28 - 36 + 1e-9)
    expect(l.y + l.height).toBeLessThanOrEqual(841.89 - 36 + 1e-9)
  })
  it('rotates the page for landscape images', () => {
    const l = calculateImagePageLayout(2000, 1000, 'letter', 'none')
    expect(l.pageWidth).toBe(792)
    expect(l.pageHeight).toBe(612)
    expect(l.width).toBeCloseTo(792)
  })
  it('fit mode wraps the image with the margin only', () => {
    const l = calculateImagePageLayout(400, 300, 'fit', 'small')
    expect(l.pageWidth).toBe(436)
    expect(l.pageHeight).toBe(336)
    expect(calculateImagePageLayout(4000, 2000, 'fit', 'none').pageWidth).toBeCloseTo(842)
  })
  it('rejects invalid dimensions', () => {
    expect(() => calculateImagePageLayout(0, 10, 'a4', 'none')).toThrow(RangeError)
  })
})

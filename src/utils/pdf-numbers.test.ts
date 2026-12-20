import { describe, expect, it } from 'vitest'
import {
  calculatePdfPageNumberPlacement,
  formatPdfPageNumber,
  normalisePageNumberStart,
  pageGetsNumber,
} from './pdf-numbers'

describe('PDF page number labels', () => {
  it('creates plain consecutive numbers from the selected start', () => {
    expect(formatPdfPageNumber(0, 3, 4, 'plain', 'de')).toBe('4')
    expect(formatPdfPageNumber(2, 3, 4, 'plain', 'en')).toBe('6')
  })

  it('localises the page-of-total format and includes the selected offset', () => {
    expect(formatPdfPageNumber(0, 3, 5, 'page-of-total', 'de')).toBe('Seite 5 von 7')
    expect(formatPdfPageNumber(2, 3, 5, 'page-of-total', 'en')).toBe('Page 7 of 7')
  })

  it('normalises unusable start values and rejects invalid page indexes', () => {
    expect(normalisePageNumberStart(Number.NaN)).toBe(1)
    expect(normalisePageNumberStart(0)).toBe(1)
    expect(normalisePageNumberStart(7.9)).toBe(7)
    expect(() => formatPdfPageNumber(3, 3, 1, 'plain', 'de')).toThrow(RangeError)
  })
})

describe('PDF page number placement', () => {
  it('supports top and left positions and skipping the first page', () => {
    expect(calculatePdfPageNumberPlacement(600, 800, 40, 9, 'top-left')).toEqual({ x: 28, y: 773 })
    expect(calculatePdfPageNumberPlacement(600, 800, 40, 9, 'top-right')).toEqual({ x: 532, y: 773 })
    expect(calculatePdfPageNumberPlacement(600, 800, 40, 9, 'bottom-left')).toEqual({ x: 28, y: 18 })
    expect(pageGetsNumber(0, true)).toBe(false)
    expect(pageGetsNumber(1, true)).toBe(true)
    expect(pageGetsNumber(0, false)).toBe(true)
    expect(formatPdfPageNumber(1, 3, 1, 'slash-total', 'de')).toBe('2 / 3')
  })

  it('centres text at the bottom of the page', () => {
    expect(calculatePdfPageNumberPlacement(600, 800, 40, 9, 'bottom-center')).toEqual({
      x: 280,
      y: 18,
    })
  })

  it('keeps right-aligned text inside the configured margin', () => {
    expect(calculatePdfPageNumberPlacement(600, 800, 40, 9, 'bottom-right')).toEqual({
      x: 532,
      y: 18,
    })
  })

  it('clamps placement for unusually small page boxes', () => {
    expect(calculatePdfPageNumberPlacement(20, 8, 30, 9, 'bottom-right')).toEqual({
      x: 0,
      y: 0,
    })
  })
})

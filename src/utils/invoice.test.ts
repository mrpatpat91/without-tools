import { describe, expect, it } from 'vitest'
import {
  calculateGroupedInvoiceTotals,
  calculateInvoiceTotals,
  formatEuroCents,
  formatVatPercent,
  invoiceLineTotalCents,
  normaliseInvoiceQuantity,
  parseEuroCents,
  smallBusinessNotice,
} from './invoice'

describe('invoice amount parsing', () => {
  it('converts decimal euro values to exact cents', () => {
    expect(parseEuroCents('19.99')).toBe(1_999)
    expect(parseEuroCents('19,99')).toBe(1_999)
    expect(parseEuroCents('1.005')).toBe(101)
    expect(parseEuroCents(0.1 + 0.2)).toBe(30)
  })

  it('normalises unusable and overly precise values', () => {
    expect(parseEuroCents('-2')).toBe(0)
    expect(parseEuroCents('not a price')).toBe(0)
    expect(normaliseInvoiceQuantity(2.3456)).toBe(2.346)
    expect(normaliseInvoiceQuantity(Number.NaN)).toBe(0)
  })
})

describe('invoice totals', () => {
  it('rounds each line to cents before adding it', () => {
    expect(invoiceLineTotalCents(2.5, 1_999)).toBe(4_998)
    expect(calculateInvoiceTotals([
      { quantity: 2.5, unitPriceCents: 1_999 },
      { quantity: 1, unitPriceCents: 2 },
    ])).toEqual({ netCents: 5_000, taxCents: 0, totalCents: 5_000 })
  })

  it('keeps net and total identical for a section 19 invoice', () => {
    const totals = calculateInvoiceTotals([
      { quantity: 3, unitPriceCents: 1_250 },
      { quantity: 1, unitPriceCents: 999 },
    ])
    expect(totals.netCents).toBe(4_749)
    expect(totals.taxCents).toBe(0)
    expect(totals.totalCents).toBe(totals.netCents)
  })

  it('groups per-line VAT rates (0 / 7 / 19 / custom) and rounds each rate group to cents', () => {
    const grouped = calculateGroupedInvoiceTotals([
      { quantity: 1, unitPriceCents: 10_000, vatRatePercent: 19 },
      { quantity: 2, unitPriceCents: 5_000, vatRatePercent: 19 },
      { quantity: 1, unitPriceCents: 1_000, vatRatePercent: 7 },
      { quantity: 1, unitPriceCents: 2_500, vatRatePercent: 0 },
      { quantity: 1, unitPriceCents: 1_000, vatRatePercent: 10.5 },
    ])

    expect(grouped.groups).toEqual([
      { vatRatePercent: 0, netCents: 2_500, taxCents: 0, grossCents: 2_500 },
      { vatRatePercent: 7, netCents: 1_000, taxCents: 70, grossCents: 1_070 },
      { vatRatePercent: 10.5, netCents: 1_000, taxCents: 105, grossCents: 1_105 },
      { vatRatePercent: 19, netCents: 20_000, taxCents: 3_800, grossCents: 23_800 },
    ])
    expect(grouped.netCents).toBe(24_500)
    expect(grouped.taxCents).toBe(3_975)
    expect(grouped.totalCents).toBe(28_475)
  })

  it('rounds half-cent and fractional-quantity VAT amounts deterministically to cents', () => {
    // 50 cents * 7% = 3.5 cents -> rounds to 4 cents
    // 333 cents * 19% = 63.27 cents -> rounds to 63 cents
    // 2.5 * 1999 = 4997.5 -> 4998 cents; 4998 * 19% = 949.62 -> 950 cents
    const grouped = calculateGroupedInvoiceTotals([
      { quantity: 1, unitPriceCents: 50, vatRatePercent: 7 },
      { quantity: 1, unitPriceCents: 333, vatRatePercent: 19 },
      { quantity: 2.5, unitPriceCents: 1_999, vatRatePercent: 19 },
    ])

    expect(grouped.groups).toEqual([
      { vatRatePercent: 7, netCents: 50, taxCents: 4, grossCents: 54 },
      // 333 + 4998 = 5331; 5331 * 19% = 1012.89 -> 1013 cents
      { vatRatePercent: 19, netCents: 5_331, taxCents: 1_013, grossCents: 6_344 },
    ])
    expect(grouped.netCents).toBe(5_381)
    expect(grouped.taxCents).toBe(1_017)
    expect(grouped.totalCents).toBe(6_398)
  })

  it('falls back to the invoice default VAT rate when a line omits vatRatePercent', () => {
    const grouped = calculateGroupedInvoiceTotals([
      { quantity: 1, unitPriceCents: 1_000 },
      { quantity: 1, unitPriceCents: 1_000, vatRatePercent: 7 },
    ], 19)

    expect(grouped.groups).toEqual([
      { vatRatePercent: 7, netCents: 1_000, taxCents: 70, grossCents: 1_070 },
      { vatRatePercent: 19, netCents: 1_000, taxCents: 190, grossCents: 1_190 },
    ])
    expect(grouped.totalCents).toBe(2_260)
  })
})

describe('invoice localisation', () => {
  it('formats EUR amounts and VAT percentages for German and English readers', () => {
    expect(formatEuroCents(123_456, 'de')).toBe('1.234,56 €')
    expect(formatEuroCents(123_456, 'en')).toBe('€1,234.56')
    expect(formatVatPercent(19, 'de')).toBe('19 %')
    expect(formatVatPercent(10.5, 'de')).toBe('10,5 %')
    expect(formatVatPercent(10.5, 'en')).toBe('10.5%')
  })

  it('provides a localised section 19 notice', () => {
    expect(smallBusinessNotice('de')).toContain('§ 19 UStG')
    expect(smallBusinessNotice('en')).toContain('section 19')
  })
})

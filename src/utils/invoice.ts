import type { Locale } from '../types'

export type InvoiceCurrency = 'EUR' | 'USD' | 'CHF' | 'GBP'

export const INVOICE_CURRENCIES: readonly InvoiceCurrency[] = ['EUR', 'USD', 'CHF', 'GBP']

export interface InvoiceLineAmount {
  quantity: number
  unitPriceCents: number
  vatRatePercent?: number
}

export interface InvoiceTotals {
  netCents: number
  taxCents: number
  totalCents: number
}

export interface InvoiceVatGroup {
  vatRatePercent: number
  netCents: number
  taxCents: number
  grossCents: number
}

export interface InvoiceGroupedTotals extends InvoiceTotals {
  groups: InvoiceVatGroup[]
}

export function parseEuroCents(value: string | number): number {
  let input = String(value).trim()
  if (!input) return 0
  // Handle German thousands format ONLY when a decimal comma is present (e.g. "1.234,56"),
  // so decimal values like "1.005" keep their decimal point.
  if (/^-?\d{1,3}(?:\.\d{3})+,\d*$/.test(input)) {
    input = input.replace(/\./g, '').replace(',', '.')
  } else {
    input = input.replace(',', '.')
  }

  const decimal = /^(\d+)(?:\.(\d*))?$/.exec(input)
  if (decimal) {
    const euros = Number(decimal[1])
    const fraction = decimal[2] ?? ''
    const cents = Number((fraction + '00').slice(0, 2))
    const roundsUp = Number(fraction[2] ?? '0') >= 5
    const result = euros * 100 + cents + (roundsUp ? 1 : 0)
    return Number.isSafeInteger(result) ? result : 0
  }

  const numeric = Number(input)
  if (!Number.isFinite(numeric) || numeric < 0) return 0
  const result = Math.round((numeric + Number.EPSILON) * 100)
  return Number.isSafeInteger(result) ? result : 0
}

export function normaliseInvoiceQuantity(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.round((value + Number.EPSILON) * 1_000) / 1_000
}

export function invoiceLineTotalCents(quantity: number, unitPriceCents: number): number {
  const safeQuantity = normaliseInvoiceQuantity(quantity)
  const safeUnitPrice = Number.isSafeInteger(unitPriceCents) && unitPriceCents >= 0 ? unitPriceCents : 0
  const total = Math.round(safeQuantity * safeUnitPrice)
  return Number.isSafeInteger(total) ? total : 0
}

export function normaliseVatRate(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.min(100, Math.round((value + Number.EPSILON) * 100) / 100)
}

export function calculateGroupedInvoiceTotals(
  lines: readonly InvoiceLineAmount[],
  defaultVatRatePercent = 0,
): InvoiceGroupedTotals {
  const fallbackRate = normaliseVatRate(defaultVatRatePercent)
  const netByRate = new Map<number, number>()
  for (const line of lines) {
    const rate = normaliseVatRate(line.vatRatePercent ?? fallbackRate)
    const lineNet = invoiceLineTotalCents(line.quantity, line.unitPriceCents)
    const previous = netByRate.get(rate) ?? 0
    const next = previous + lineNet
    netByRate.set(rate, Number.isSafeInteger(next) ? next : previous)
  }

  const sortedRates = Array.from(netByRate.keys()).sort((left, right) => left - right)
  const groups: InvoiceVatGroup[] = sortedRates.map((vatRatePercent) => {
    const netCents = netByRate.get(vatRatePercent) ?? 0
    const rateBps = Math.round(vatRatePercent * 100)
    const taxCents = rateBps === 0 ? 0 : Math.round((netCents * rateBps) / 10_000)
    const grossCents = Number.isSafeInteger(netCents + taxCents) ? netCents + taxCents : netCents
    return { vatRatePercent, netCents, taxCents, grossCents }
  })

  const netCents = groups.reduce((sum, group) => {
    const next = sum + group.netCents
    return Number.isSafeInteger(next) ? next : sum
  }, 0)
  const taxCents = groups.reduce((sum, group) => {
    const next = sum + group.taxCents
    return Number.isSafeInteger(next) ? next : sum
  }, 0)
  const totalCents = Number.isSafeInteger(netCents + taxCents) ? netCents + taxCents : netCents
  return { netCents, taxCents, totalCents, groups }
}

export function calculateInvoiceTotals(lines: readonly InvoiceLineAmount[], vatRatePercent = 0): InvoiceTotals {
  const { netCents, taxCents, totalCents } = calculateGroupedInvoiceTotals(lines, vatRatePercent)
  return { netCents, taxCents, totalCents }
}

export function formatCurrencyCents(cents: number, locale: Locale, currency: InvoiceCurrency = 'EUR'): string {
  const safeCents = Number.isSafeInteger(cents) && cents >= 0 ? cents : 0
  const safeCurrency = INVOICE_CURRENCIES.includes(currency) ? currency : 'EUR'
  return new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'de-DE', {
    style: 'currency',
    currency: safeCurrency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeCents / 100)
}

export function formatEuroCents(cents: number, locale: Locale): string {
  return formatCurrencyCents(cents, locale, 'EUR')
}

export function formatVatPercent(vatRatePercent: number, locale: Locale): string {
  const safeRate = normaliseVatRate(vatRatePercent)
  const formatted = new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'de-DE', {
    maximumFractionDigits: 2,
  }).format(safeRate)
  return locale === 'en' ? `${formatted}%` : `${formatted} %`
}

export function formatVatLabel(vatRatePercent: number, locale: Locale): string {
  const percent = formatVatPercent(vatRatePercent, locale)
  return locale === 'en' ? `VAT (${percent})` : `Umsatzsteuer (${percent})`
}

export function smallBusinessNotice(locale: Locale): string {
  return locale === 'en'
    ? 'No VAT is charged under section 19 of the German VAT Act (UStG).'
    : 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.'
}

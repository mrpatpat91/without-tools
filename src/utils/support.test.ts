import { describe, expect, it } from 'vitest'
import { routesByLocale } from '../catalog'
import type { ToolRoute } from '../types'
import { adKeywordsForTool, donationHref } from './support'

describe('voluntary support link', () => {
  it('uses the configured PayPal destination in both languages', () => {
    expect(donationHref('de')).toBe('https://www.paypal.com/paypalme/patrickglocker')
    expect(donationHref('en')).toBe('https://www.paypal.com/paypalme/patrickglocker')
  })
})

describe('EthicalAds tool keywords', () => {
  it('uses the required contextual keywords for representative tool groups', () => {
    expect(adKeywordsForTool(route('csv'))).toBe('csv,data,sql')
    expect(adKeywordsForTool(route('pdfcompress'))).toBe('pdf,documents,privacy')
    expect(adKeywordsForTool(route('convert'))).toBe('images,photography,webp')
  })

  it('provides three fixed, content-independent keywords for every localized route', () => {
    for (const candidate of [...routesByLocale.de, ...routesByLocale.en]) {
      const keywords = adKeywordsForTool(candidate).split(',')
      expect(keywords).toHaveLength(3)
      expect(keywords.every((keyword) => /^[a-z0-9-]+$/.test(keyword))).toBe(true)
    }
  })
})

function route(id: string): ToolRoute {
  const candidate = routesByLocale.de.find((entry) => entry.id === id)
  if (!candidate) throw new Error(`Test route is missing: ${id}`)
  return candidate
}

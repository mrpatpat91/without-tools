import { describe, expect, it } from 'vitest'
import { routesByLocale } from '../catalog'
import {
  getHomeSponsors,
  getSponsorSlots,
  isB2BHighIntentTool,
  pickResultSponsor,
  renderB2BToolCallout,
  renderSponsorRailMarkup,
} from './sponsors'

describe('zero-tracking static native sponsors', () => {
  it('ships four indie sponsor board slots in both EN and DE with internal links by default', () => {
    for (const locale of ['en', 'de'] as const) {
      const slots = getHomeSponsors(locale)
      expect(slots).toEqual(getSponsorSlots(locale))
      expect(slots).toHaveLength(4)
      expect(slots.map((s) => s.id)).toEqual([
        'open-source',
        'enterprise-docker',
        'founding-sponsor-1',
        'founding-sponsor-2',
      ])
      for (const slot of slots) {
        expect(slot.href.startsWith(locale === 'en' ? '/pricing/' : '/de/preise/')).toBe(true)
        expect(slot.iconSvg).not.toMatch(/style\s*=|<style|https?:\/\//i)
      }
    }
  })

  it('renders static rail markup free of inline styles and external origins', () => {
    const htmlEn = renderSponsorRailMarkup('en')
    const htmlDe = renderSponsorRailMarkup('de')
    expect(htmlEn).toContain('/pricing/#sponsor')
    expect(htmlEn).toContain('/pricing/#enterprise')
    expect(htmlEn).toContain('Founding Sponsor Slot #1')
    expect(htmlEn).toContain('Founding Sponsor Slot #2')
    expect(htmlDe).toContain('/de/preise/#sponsor')
    expect(htmlDe).toContain('/de/preise/#enterprise')
    expect(htmlEn).not.toMatch(/style\s*=|<style|https?:\/\//i)
    expect(htmlDe).not.toMatch(/style\s*=|<style|https?:\/\//i)
  })

  it('identifies all 12 B2B high-intent tools and renders contextual B2B callouts', () => {
    const expectedB2B = [
      'erechnung',
      'invoice',
      'epcqr',
      'redact',
      'idcopy',
      'pdfa',
      'promptmask',
      'ki',
      'sign',
      'pdfpassword',
      'csv',
      'tablemerge',
    ]
    for (const id of expectedB2B) {
      expect(isB2BHighIntentTool(id)).toBe(true)
    }
    expect(isB2BHighIntentTool('convert')).toBe(false)
    expect(isB2BHighIntentTool('qr')).toBe(false)

    const calloutEn = renderB2BToolCallout('en')
    const calloutDe = renderB2BToolCallout('de')
    expect(calloutEn).toContain('/pricing/#enterprise')
    expect(calloutEn).toContain('€490/yr')
    expect(calloutDe).toContain('/de/preise/#enterprise')
    expect(calloutDe).toContain('490 €/Jahr')
  })

  it('picks contextually relevant self-hosted slots for result screens', () => {
    const convert = routesByLocale.en.find((r) => r.id === 'convert')!
    const redact = routesByLocale.en.find((r) => r.id === 'redact')!
    const idcopy = routesByLocale.en.find((r) => r.id === 'idcopy')!
    expect(pickResultSponsor(convert, 'en').id).toBe('open-source')
    expect(pickResultSponsor(redact, 'en').id).toBe('enterprise-docker')
    expect(pickResultSponsor(idcopy, 'en').id).toBe('enterprise-docker')
  })
})

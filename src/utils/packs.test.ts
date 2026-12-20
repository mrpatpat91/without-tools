import { describe, expect, it } from 'vitest'
import { filterRoutesByPack, getPackById, parsePackParam, PERSONA_PACKS } from './packs'

describe('PERSONA_PACKS', () => {
  it('defines all plus 6 curated persona packs with EN and DE labels and taglines', () => {
    expect(PERSONA_PACKS.map((p) => p.id)).toEqual([
      'all',
      'claude',
      'students',
      'privacy',
      'freelancer',
      'dev',
      'creator',
    ])

    for (const pack of PERSONA_PACKS) {
      expect(pack.label.en.length).toBeGreaterThan(0)
      expect(pack.label.de.length).toBeGreaterThan(0)
      expect(pack.tagline.en.length).toBeGreaterThan(0)
      expect(pack.tagline.de.length).toBeGreaterThan(0)
      if (pack.id !== 'all') {
        expect(pack.toolIds.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('getPackById', () => {
  it('returns matching pack case-insensitively and undefined for invalid IDs', () => {
    expect(getPackById('students')?.label.en).toBe('Students')
    expect(getPackById('DEV')?.label.de).toBe('Entwickler')
    expect(getPackById('unknown')).toBeUndefined()
    expect(getPackById(null)).toBeUndefined()
    expect(getPackById(undefined)).toBeUndefined()
  })
})

describe('parsePackParam', () => {
  it('parses valid pack query params with or without leading question mark', () => {
    expect(parsePackParam('?pack=students')).toBe('students')
    expect(parsePackParam('?foo=1&pack=Privacy&bar=2')).toBe('privacy')
    expect(parsePackParam('pack=freelancer')).toBe('freelancer')
    expect(parsePackParam('?pack=all')).toBe('all')
  })

  it('returns null for missing or unknown pack params', () => {
    expect(parsePackParam('')).toBeNull()
    expect(parsePackParam('?foo=bar')).toBeNull()
    expect(parsePackParam('?pack=nonexistent')).toBeNull()
  })
})

describe('filterRoutesByPack', () => {
  const sampleRoutes = [
    { id: 'llmpack', label: 'LLM Pack' },
    { id: 'promptmask', label: 'Prompt Mask' },
    { id: 'erechnung', label: 'E-Rechnung' },
    { id: 'shotframe', label: 'Shot Frame' },
    { id: 'jsonformat', label: 'JSON Format' },
  ]

  it('returns all routes when packId is all, null, or undefined', () => {
    expect(filterRoutesByPack(sampleRoutes, 'all')).toEqual(sampleRoutes)
    expect(filterRoutesByPack(sampleRoutes, null)).toEqual(sampleRoutes)
    expect(filterRoutesByPack(sampleRoutes, undefined)).toEqual(sampleRoutes)
  })

  it('filters routes to only those included in the selected persona pack', () => {
    expect(filterRoutesByPack(sampleRoutes, 'dev').map((r) => r.id)).toEqual([
      'llmpack',
      'promptmask',
      'jsonformat',
    ])
    expect(filterRoutesByPack(sampleRoutes, 'creator').map((r) => r.id)).toEqual(['shotframe'])
    expect(filterRoutesByPack(sampleRoutes, 'freelancer').map((r) => r.id)).toEqual(['erechnung'])
  })
})

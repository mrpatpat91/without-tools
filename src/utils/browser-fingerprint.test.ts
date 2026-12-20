import { describe, expect, it } from 'vitest'
import {
  calculateUniquenessScore,
  collectBrowserSignals,
  formatPrivacyReportText,
  formatUtcOffset,
  type BrowserSignals,
} from './browser-fingerprint'

function makeSignals(overrides: Partial<BrowserSignals> = {}): BrowserSignals {
  return {
    screenResolution: '2560 × 1440',
    viewport: '1440 × 900',
    devicePixelRatio: 2,
    colorDepth: 24,
    hardwareConcurrency: 10,
    deviceMemoryGb: 8,
    timezone: 'Europe/Berlin',
    utcOffsetMinutes: -60,
    languages: ['de-DE', 'en-US'],
    platform: 'MacIntel',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    maxTouchPoints: 0,
    cookiesEnabled: true,
    doNotTrack: null,
    globalPrivacyControl: true,
    webglVendor: 'Apple Inc.',
    webglRenderer: 'Apple M3 Pro',
    canvasHash: 'a'.repeat(64),
    collectedAt: '2026-12-05T20:00:00.000Z',
    ...overrides,
  }
}

describe('browser-fingerprint', () => {
  it('classifies rich browser signals as High entropy', () => {
    const assessment = calculateUniquenessScore(makeSignals())
    expect(assessment.level).toBe('High')
    expect(assessment.score).toBeGreaterThanOrEqual(68)
    expect(assessment.contributingSignals).toContain('Canvas 2D hash')
    expect(assessment.contributingSignals).toContain('WebGL GPU renderer')
  })

  it('classifies partially restricted signals as Medium entropy', () => {
    const assessment = calculateUniquenessScore(makeSignals({
      canvasHash: null,
      webglRenderer: null,
      deviceMemoryGb: null,
      languages: ['en-US'],
    }))
    expect(assessment.level).toBe('Medium')
    expect(assessment.score).toBeGreaterThanOrEqual(40)
    expect(assessment.score).toBeLessThan(68)
  })

  it('classifies heavily hardened signals as Low entropy', () => {
    const assessment = calculateUniquenessScore(makeSignals({
      canvasHash: null,
      webglVendor: null,
      webglRenderer: null,
      screenResolution: 'Unknown',
      devicePixelRatio: 1,
      hardwareConcurrency: null,
      deviceMemoryGb: null,
      timezone: 'Unknown',
      languages: [],
      userAgent: 'Unknown',
    }))
    expect(assessment.level).toBe('Low')
    expect(assessment.score).toBeLessThan(40)
  })

  it('formats UTC offsets cleanly', () => {
    expect(formatUtcOffset(-60)).toBe('UTC+01:00')
    expect(formatUtcOffset(300)).toBe('UTC-05:00')
    expect(formatUtcOffset(-330)).toBe('UTC+05:30')
    expect(formatUtcOffset(0)).toBe('UTC+00:00')
  })

  it('formats bilingual privacy reports with zero-upload notice', () => {
    const signals = makeSignals()
    const assessment = calculateUniquenessScore(signals)
    const reportEn = formatPrivacyReportText(signals, assessment, 'en')
    const reportDe = formatPrivacyReportText(signals, assessment, 'de')
    expect(reportEn).toContain('0 cookies · 0 external requests · 0 KB uploaded')
    expect(reportEn).toContain('Apple M3 Pro')
    expect(reportDe).toContain('0 Cookies · 0 externe Anfragen · 0 KB hochgeladen')
    expect(reportDe).toContain('Europe/Berlin')
  })

  it('collectBrowserSignals runs safely in headless test environment without throwing', async () => {
    const signals = await collectBrowserSignals()
    expect(signals.collectedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(Array.isArray(signals.languages)).toBe(true)
    expect(typeof signals.utcOffsetMinutes).toBe('number')
  })
})

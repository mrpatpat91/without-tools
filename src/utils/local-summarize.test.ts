import { describe, expect, it } from 'vitest'
import {
  SAMPLE_ARTICLE_DE,
  SAMPLE_ARTICLE_EN,
  detectBuiltInSummarizerSupport,
  runLocalSummary,
  summarizeExtractive,
} from './local-summarize'

describe('detectBuiltInSummarizerSupport', () => {
  it('safely returns unsupported when no Chrome built-in AI globals exist', () => {
    expect(detectBuiltInSummarizerSupport({})).toEqual({ supported: false, api: 'none' })
    expect(detectBuiltInSummarizerSupport(null)).toEqual({ supported: false, api: 'none' })
  })

  it('detects modern Summarizer and legacy ai.summarizer globals', () => {
    expect(detectBuiltInSummarizerSupport({ Summarizer: { create: async () => ({}) } })).toEqual({
      supported: true,
      api: 'Summarizer',
    })
    expect(
      detectBuiltInSummarizerSupport({ ai: { summarizer: { create: async () => ({}) } } }),
    ).toEqual({
      supported: true,
      api: 'ai.summarizer',
    })
  })
})

describe('summarizeExtractive', () => {
  it('generates concise bullet points and word-reduction stats', () => {
    const result = summarizeExtractive(SAMPLE_ARTICLE_EN, {
      mode: 'bullets',
      length: 'short',
      locale: 'en',
    })
    expect(result.engine).toBe('local-extractive')
    expect(result.bullets.length).toBeLessThanOrEqual(3)
    expect(result.bullets.length).toBeGreaterThan(0)
    expect(result.summaryText.startsWith('- ')).toBe(true)
    expect(result.originalWords).toBeGreaterThan(result.summaryWords)
    expect(result.reductionPercent).toBeGreaterThan(0)
  })

  it('produces a coherent paragraph in tldr mode', () => {
    const result = summarizeExtractive(SAMPLE_ARTICLE_EN, {
      mode: 'tldr',
      length: 'short',
      locale: 'en',
    })
    expect(result.summaryText).not.toContain('\n- ')
    expect(result.summaryWords).toBeGreaterThan(0)
  })

  it('extracts genuine action items in actions mode (EN & DE)', () => {
    const enResult = summarizeExtractive(SAMPLE_ARTICLE_EN, {
      mode: 'actions',
      length: 'medium',
      locale: 'en',
    })
    expect(enResult.summaryText).toMatch(/must complete|Please verify|should also publish/i)

    const deResult = summarizeExtractive(SAMPLE_ARTICLE_DE, {
      mode: 'actions',
      length: 'medium',
      locale: 'de',
    })
    expect(deResult.summaryText).toMatch(/muss|Bitte prüfen|sollten/i)
  })

  it('penalizes near-duplicate sentences via Jaccard similarity', () => {
    const repeated = [
      'Local processing reduces cloud storage costs by 90 percent for enterprise teams.',
      'Local processing reduces cloud storage costs by 90 percent for enterprise teams today.',
      'Security audits confirmed zero third-party data egress across all browser tools.',
    ].join(' ')
    const result = summarizeExtractive(repeated, {
      mode: 'bullets',
      length: 'short',
      locale: 'en',
    })
    expect(result.bullets).toHaveLength(2)
  })

  it('includes key phrases in keyterms mode', () => {
    const result = summarizeExtractive(SAMPLE_ARTICLE_EN, {
      mode: 'keyterms',
      length: 'short',
      locale: 'en',
    })
    expect(result.keyPhrases.length).toBeGreaterThan(0)
    expect(result.summaryText).toContain('Key Terms:')
  })
})

describe('runLocalSummary', () => {
  it('falls back cleanly to local-extractive when built-in AI is unavailable', async () => {
    const result = await runLocalSummary(SAMPLE_ARTICLE_EN, {
      mode: 'bullets',
      length: 'short',
      locale: 'en',
    })
    expect(result.engine).toBe('local-extractive')
    expect(result.summaryText.length).toBeGreaterThan(0)
  })

  it('falls back to local-extractive within <2500ms when Chrome Summarizer hangs', async () => {
    const g = globalThis as Record<string, unknown>
    const prev = g.Summarizer
    g.Summarizer = {
      availability: () => new Promise(() => {}),
      create: () => new Promise(() => {}),
    }
    try {
      const start = Date.now()
      const result = await runLocalSummary(SAMPLE_ARTICLE_EN, {
        mode: 'tldr',
        length: 'short',
        locale: 'en',
      })
      const elapsed = Date.now() - start
      expect(result.engine).toBe('local-extractive')
      expect(result.summaryText.length).toBeGreaterThan(0)
      expect(elapsed).toBeLessThan(2500)
    } finally {
      if (prev === undefined) delete g.Summarizer
      else g.Summarizer = prev
    }
  })
})

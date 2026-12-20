import { describe, expect, it } from 'vitest'
import {
  AI_LABEL_GUIDE_PATHS,
  aiLabelGuideLocale,
  renderAiLabelGuideMarkup,
} from './ai-label-guide'

describe('AI labelling SEO guide', () => {
  it('recognises both standalone routes without relying on an /en prefix', () => {
    expect(aiLabelGuideLocale('muss-ich-ki-bilder-kennzeichnen')).toBe('de')
    expect(aiLabelGuideLocale('do-i-need-to-label-ai-images')).toBe('en')
    expect(aiLabelGuideLocale('en/do-i-need-to-label-ai-images')).toBeUndefined()
    expect(AI_LABEL_GUIDE_PATHS.en).toBe('/do-i-need-to-label-ai-images/')
  })

  it.each([
    { locale: 'de', h1: 'Muss ich KI-Bilder kennzeichnen?', faqCount: 8 },
    { locale: 'en', h1: 'Do I need to label AI images?', faqCount: 4 },
  ] as const)('renders the full static $locale assessment and structured data', ({ locale, h1, faqCount }) => {
    const markup = renderAiLabelGuideMarkup(locale, {
      canonical: `https://without.example${AI_LABEL_GUIDE_PATHS[locale]}`,
      image: `https://without.example/og-ai-label-${locale}.png`,
      imprint: `https://without.example/${locale === 'en' ? 'en/imprint' : 'impressum'}/`,
    })
    expect(markup).toContain(`<h1>${h1}</h1>`)
    expect(markup.match(/<fieldset\b/g)).toHaveLength(3)
    expect(markup.match(/data-ai-guide-answer/g)).toHaveLength(8)
    expect(markup).not.toMatch(/type="file"/i)
    expect(markup.match(/<section class="ai-guide-faq"[\s\S]*?<\/section>/)?.[0].match(/<h3>/g)).toHaveLength(faqCount)
    expect(markup).toContain('"@type":"Article"')
    expect(markup).toContain('"@type":"FAQPage"')
    expect(markup).not.toContain('__CANONICAL_URL__')
    expect(markup).not.toContain('__OG_IMAGE_URL__')
    expect(markup).not.toContain('__IMPRINT_URL__')
  })

  it('keeps the legal caveats visible in both languages', () => {
    const urls = {
      canonical: 'https://without.example/guide/',
      image: 'https://without.example/guide.png',
      imprint: 'https://without.example/imprint/',
    }
    const german = renderAiLabelGuideMarkup('de', urls)
    const english = renderAiLabelGuideMarkup('en', urls)

    expect(german).toContain('Eine Täuschungsabsicht ist dafür nicht erforderlich.')
    expect(german).toContain('Betreiber im Sinne der KI-VO')
    expect(german).toContain('Die Leitlinien und Fragen-und-Antworten der Kommission sind nicht bindend.')
    expect(english).toContain('The Commission Guidelines and questions and answers are non-binding.')
  })
})

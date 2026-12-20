import type { Locale } from './types'

export interface AiLabelGuideMetadata {
  title: string
  description: string
  socialImagePath: string
  socialImageAlt: string
}

export const AI_LABEL_GUIDE_PATHS = {
  de: '/muss-ich-ki-bilder-kennzeichnen/',
  en: '/do-i-need-to-label-ai-images/',
} as const

export const AI_LABEL_GUIDE_TOOL_PATHS = {
  de: '/ki-kennzeichnung/',
  en: '/en/label-ai-images/',
} as const

export const AI_LABEL_GUIDE_METADATA: Record<Locale, AiLabelGuideMetadata> = {
  de: {
    title: 'Muss ich KI-Bilder kennzeichnen? Selbsteinschätzung | WITHOUT.',
    description: 'Drei Fragen zur Kennzeichnung von KI-Bildern nach Art. 50 KI-VO. Sofortige Selbsteinschätzung, Quellen und Übergabe an das lokale Werkzeug.',
    socialImagePath: '/og-ai-label-de.png',
    socialImageAlt: 'WITHOUT. Muss ich KI-Bilder kennzeichnen?',
  },
  en: {
    title: 'Do I need to label AI images? Self-assessment | WITHOUT.',
    description: 'Three questions about AI image disclosure under Article 50 of the EU AI Act, with an immediate self-assessment, official sources and a local tool.',
    socialImagePath: '/og-ai-label-en.png',
    socialImageAlt: 'WITHOUT. Do I need to label AI images?',
  },
}

export function aiLabelGuideLocale(rawPath: string): Locale | undefined {
  if (rawPath === AI_LABEL_GUIDE_PATHS.de.replaceAll('/', '')) return 'de'
  if (rawPath === AI_LABEL_GUIDE_PATHS.en.replaceAll('/', '')) return 'en'
  return undefined
}

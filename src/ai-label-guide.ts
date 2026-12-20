import type { Locale } from './types'
import guideMarkupDe from './content/ai-label-guide.de.html?raw'
import guideMarkupEn from './content/ai-label-guide.en.html?raw'
import { AI_LABEL_GUIDE_TOOL_PATHS } from './ai-label-guide-config'
export {
  AI_LABEL_GUIDE_METADATA,
  AI_LABEL_GUIDE_PATHS,
  AI_LABEL_GUIDE_TOOL_PATHS,
  aiLabelGuideLocale,
} from './ai-label-guide-config'
import {
  aiLabelAssessmentOutcome,
  aiLabelAssessmentSearchParams,
  calculateAiLabelAssessment,
  isCompleteAiLabelAssessment,
  type AiLabelAssessmentAnswers,
} from './utils/ai-label-assessment'

export function renderAiLabelGuideMarkup(
  locale: Locale,
  urls: { canonical: string; image: string; imprint: string },
): string {
  const markup = locale === 'en' ? guideMarkupEn : guideMarkupDe
  return markup
    .replaceAll('__CANONICAL_URL__', urls.canonical)
    .replaceAll('__OG_IMAGE_URL__', urls.image)
    .replaceAll('__IMPRINT_URL__', urls.imprint)
}

export function enhanceAiLabelGuide(root: ParentNode, locale: Locale): void {
  const form = root.querySelector<HTMLFormElement>('[data-ai-guide-form]')
  const result = root.querySelector<HTMLElement>('[data-ai-guide-result]')
  const cta = root.querySelector<HTMLAnchorElement>('[data-ai-guide-cta]')
  if (!form || !result || !cta) return

  const controls = Array.from(form.querySelectorAll<HTMLInputElement>('[data-ai-guide-answer]'))
  const incomplete = locale === 'en'
    ? 'Answer all three questions to see the self-assessment.'
    : 'Beantworte alle drei Fragen, um die Selbsteinschätzung zu sehen.'

  const readAnswers = (): Partial<AiLabelAssessmentAnswers> => {
    const value = (name: string): string | undefined => form.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value
    return {
      authenticity: value('guide-authenticity') as AiLabelAssessmentAnswers['authenticity'] | undefined,
      technicalEdit: value('guide-technical') as AiLabelAssessmentAnswers['technicalEdit'] | undefined,
      context: value('guide-context') as AiLabelAssessmentAnswers['context'] | undefined,
    }
  }

  const update = (): void => {
    const answers = readAnswers()
    if (!isCompleteAiLabelAssessment(answers)) {
      result.textContent = incomplete
      cta.hidden = true
      return
    }
    result.textContent = aiLabelAssessmentOutcome(calculateAiLabelAssessment(answers), locale)
    cta.href = `${AI_LABEL_GUIDE_TOOL_PATHS[locale]}?${aiLabelAssessmentSearchParams(answers).toString()}`
    cta.hidden = false
  }

  form.addEventListener('submit', (event) => event.preventDefault())
  controls.forEach((control) => control.addEventListener('change', update))
  update()
}

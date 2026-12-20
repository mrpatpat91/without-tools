import type { Locale } from '../types'

export type AuthenticityAnswer = 'yes' | 'artificial' | 'unclear'
export type TechnicalEditAnswer = 'yes' | 'no'
export type PublicationContext = 'public' | 'artistic' | 'private'
export type AiLabelAssessmentLevel = 0 | 1 | 2

export interface AiLabelAssessmentAnswers {
  authenticity: AuthenticityAnswer
  technicalEdit: TechnicalEditAnswer
  context: PublicationContext
}

export interface AiLabelAssessmentQuestion {
  question: string
  answer: string
}

export interface AiLabelRecommendation {
  metadata: true
  contextText: boolean
  visibleLabel: boolean
}

export const AI_CONTEXT_TEXT = {
  de: 'Dieses Bild wurde mit künstlicher Intelligenz erzeugt.',
  en: 'This image was generated using artificial intelligence.',
} as const

export const AI_LABEL_LEGAL_STATUS_DATE = '2026-08-08'
export const AI_LABEL_GUIDELINES_DATE = '2026-07-20'

export const AI_LABEL_ASSESSMENT_COPY = {
  de: {
    authenticity: 'Könnte das Bild für eine echte Aufnahme gehalten werden?',
    technicalEdit: 'Nur technische Bearbeitung (Zuschnitt, Rauschen, Belichtung)?',
    context: 'Kontext?',
    answers: {
      authenticity: { yes: 'Ja', artificial: 'Nein, erkennbar künstlich', unclear: 'Unklar' },
      technicalEdit: { yes: 'Ja', no: 'Nein' },
      context: {
        public: 'Werbung/Information',
        artistic: 'Erkennbar künstlerisch, satirisch, fiktional',
        private: 'Privat',
      },
    },
  },
  en: {
    authenticity: 'Could the image be mistaken for a real photograph?',
    technicalEdit: 'Only technical editing (crop, noise, exposure)?',
    context: 'Context?',
    answers: {
      authenticity: { yes: 'Yes', artificial: 'No, clearly artificial', unclear: 'Unclear' },
      technicalEdit: { yes: 'Yes', no: 'No' },
      context: {
        public: 'Advertising/information',
        artistic: 'Clearly artistic, satirical or fictional',
        private: 'Private',
      },
    },
  },
} as const

export function calculateAiLabelAssessment(answers: AiLabelAssessmentAnswers): AiLabelAssessmentLevel {
  if (answers.context === 'private' || answers.technicalEdit === 'yes' || answers.authenticity === 'artificial') return 0
  if (answers.context === 'artistic') return 1
  return 2
}

export function aiLabelRecommendation(level: AiLabelAssessmentLevel): AiLabelRecommendation {
  return {
    metadata: true,
    contextText: level >= 1,
    visibleLabel: level >= 2,
  }
}

export function aiLabelAssessmentQuestions(
  answers: AiLabelAssessmentAnswers,
  locale: Locale,
): AiLabelAssessmentQuestion[] {
  const copy = AI_LABEL_ASSESSMENT_COPY[locale]
  return [
    { question: copy.authenticity, answer: copy.answers.authenticity[answers.authenticity] },
    { question: copy.technicalEdit, answer: copy.answers.technicalEdit[answers.technicalEdit] },
    { question: copy.context, answer: copy.answers.context[answers.context] },
  ]
}

export function aiLabelAssessmentOutcome(level: AiLabelAssessmentLevel, locale: Locale): string {
  if (locale === 'en') {
    if (level === 0) return 'Based on your answers, level 0 could be appropriate. Metadata could suffice as technical documentation; it would not prove that legal duties were met. “Private” means purely personal and non-professional use, and “technical only” means minor, non-substantive changes.'
    if (level === 1) return 'Based on your answers, level 1 could be appropriate. Metadata plus wording in the immediate context could be suitable.'
    return 'Based on your answers, level 2 could be appropriate. A visible label in addition to metadata and contextual wording could be suitable.'
  }
  if (level === 0) return 'Nach deinen Angaben könnte Stufe 0 passen. Metadaten könnten als technische Dokumentation genügen; sie wären kein Nachweis erfüllter gesetzlicher Pflichten. „Privat“ meint ausschließlich persönliche und nicht berufliche Nutzung, „nur technisch“ nur geringfügige, nicht inhaltliche Änderungen.'
  if (level === 1) return 'Nach deinen Angaben könnte Stufe 1 passen. Metadaten plus ein Text im unmittelbaren Umfeld könnten angemessen sein.'
  return 'Nach deinen Angaben könnte Stufe 2 passen. Zusätzlich zu Metadaten und Umfeld-Text könnte ein sichtbares Label angemessen sein.'
}

export function aiLabelLegalStatus(locale: Locale): string {
  return locale === 'en'
    ? 'As of 8 August 2026: Article 50 of the EU AI Act as amended by Regulation (EU) 2026/1744 (Digital Omnibus), and European Commission Guidelines of 20 July 2026.'
    : 'Stand: 8. August 2026, Art. 50 KI-VO in der durch Verordnung (EU) 2026/1744 (Digital Omnibus) geänderten Fassung und Leitlinien der Europäischen Kommission vom 20. Juli 2026.'
}

export function aiLabelDisclaimer(locale: Locale): string {
  return locale === 'en'
    ? 'This is a self-assessment based only on the user’s answers. It is not legal advice and does not replace review by a lawyer. Responsibility remains with the user, and the law may change. The tool does not assess image content automatically and uses no image recognition or automatic classification.'
    : 'Dies ist eine Selbsteinschätzung ausschließlich anhand der Angaben des Anwenders. Sie ist keine Rechtsberatung und ersetzt keine anwaltliche Prüfung. Die Verantwortung bleibt beim Anwender; die Rechtslage kann sich ändern. Das Tool bewertet den Bildinhalt nicht automatisch und nutzt weder Bilderkennung noch Auto-Klassifikation.'
}

export function isCompleteAiLabelAssessment(
  answers: Partial<AiLabelAssessmentAnswers>,
): answers is AiLabelAssessmentAnswers {
  return (answers.authenticity === 'yes' || answers.authenticity === 'artificial' || answers.authenticity === 'unclear')
    && (answers.technicalEdit === 'yes' || answers.technicalEdit === 'no')
    && (answers.context === 'public' || answers.context === 'artistic' || answers.context === 'private')
}

export function parseAiLabelAssessmentSearchParams(
  params: URLSearchParams,
): Partial<AiLabelAssessmentAnswers> {
  const singleValue = (key: string): string | undefined => {
    const values = params.getAll(key)
    return values.length === 1 ? values[0] : undefined
  }
  const authenticity = singleValue('real') ?? singleValue('authenticity')
  const technicalEdit = singleValue('edit') ?? singleValue('technical')
  const context = singleValue('kontext') ?? singleValue('context')
  return {
    authenticity: authenticity === 'ja' || authenticity === 'yes' ? 'yes'
      : authenticity === 'kuenstlich' || authenticity === 'artificial' ? 'artificial'
        : authenticity === 'unklar' || authenticity === 'unclear' ? 'unclear'
          : undefined,
    technicalEdit: technicalEdit === 'ja' || technicalEdit === 'yes' ? 'yes'
      : technicalEdit === 'nein' || technicalEdit === 'no' ? 'no'
        : undefined,
    context: context === 'werbung' || context === 'public' ? 'public'
      : context === 'kunst' || context === 'artistic' ? 'artistic'
        : context === 'privat' || context === 'private' ? 'private'
          : undefined,
  }
}

export function aiLabelAssessmentSearchParams(
  answers: Partial<AiLabelAssessmentAnswers>,
): URLSearchParams {
  const params = new URLSearchParams()
  if (answers.authenticity === 'yes' || answers.authenticity === 'artificial' || answers.authenticity === 'unclear') {
    params.set('real', answers.authenticity === 'yes' ? 'ja' : answers.authenticity === 'artificial' ? 'kuenstlich' : 'unklar')
  }
  if (answers.technicalEdit === 'yes' || answers.technicalEdit === 'no') {
    params.set('edit', answers.technicalEdit === 'yes' ? 'ja' : 'nein')
  }
  if (answers.context === 'public' || answers.context === 'artistic' || answers.context === 'private') {
    params.set('kontext', answers.context === 'public' ? 'werbung' : answers.context === 'artistic' ? 'kunst' : 'privat')
  }
  return params
}

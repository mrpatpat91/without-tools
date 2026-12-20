import { describe, expect, it } from 'vitest'
import {
  AI_CONTEXT_TEXT,
  aiLabelAssessmentSearchParams,
  aiLabelAssessmentOutcome,
  aiLabelAssessmentQuestions,
  aiLabelLegalStatus,
  aiLabelRecommendation,
  calculateAiLabelAssessment,
  isCompleteAiLabelAssessment,
  parseAiLabelAssessmentSearchParams,
} from './ai-label-assessment'

describe('AI labelling self-assessment', () => {
  it.each([
    { authenticity: 'yes', technicalEdit: 'no', context: 'private' },
    { authenticity: 'unclear', technicalEdit: 'yes', context: 'public' },
    { authenticity: 'artificial', technicalEdit: 'no', context: 'public' },
    { authenticity: 'artificial', technicalEdit: 'no', context: 'artistic' },
  ] as const)('assigns level 0 to private, technical-only or clearly artificial cases', (answers) => {
    expect(calculateAiLabelAssessment(answers)).toBe(0)
  })

  it('assigns level 1 only to the remaining clearly artistic context', () => {
    expect(calculateAiLabelAssessment({ authenticity: 'unclear', technicalEdit: 'no', context: 'artistic' })).toBe(1)
  })

  it.each(['yes', 'unclear'] as const)('treats %s conservatively and assigns level 2 in public context', (authenticity) => {
    expect(calculateAiLabelAssessment({ authenticity, technicalEdit: 'no', context: 'public' })).toBe(2)
  })

  it('maps levels to recommendations while keeping metadata implicit and mandatory', () => {
    expect(aiLabelRecommendation(0)).toEqual({ metadata: true, contextText: false, visibleLabel: false })
    expect(aiLabelRecommendation(1)).toEqual({ metadata: true, contextText: true, visibleLabel: false })
    expect(aiLabelRecommendation(2)).toEqual({ metadata: true, contextText: true, visibleLabel: true })
  })

  it('returns questions and answers in the selected UI language', () => {
    const answers = { authenticity: 'unclear', technicalEdit: 'no', context: 'public' } as const
    expect(aiLabelAssessmentQuestions(answers, 'de')).toEqual([
      { question: 'Könnte das Bild für eine echte Aufnahme gehalten werden?', answer: 'Unklar' },
      { question: 'Nur technische Bearbeitung (Zuschnitt, Rauschen, Belichtung)?', answer: 'Nein' },
      { question: 'Kontext?', answer: 'Werbung/Information' },
    ])
    expect(aiLabelAssessmentQuestions(answers, 'en')[0].answer).toBe('Unclear')
  })

  it('uses only conditional wording for the calculated outcome', () => {
    expect(aiLabelAssessmentOutcome(0, 'de')).toContain('könnte')
    expect(aiLabelAssessmentOutcome(1, 'de')).toContain('könnten')
    expect(aiLabelAssessmentOutcome(2, 'en')).toContain('could')
  })

  it('describes level 0 metadata as documentation rather than proof', () => {
    expect(aiLabelAssessmentOutcome(0, 'de')).toContain('technische Dokumentation')
    expect(aiLabelAssessmentOutcome(0, 'de')).toContain('kein Nachweis')
    expect(aiLabelAssessmentOutcome(0, 'en')).toContain('technical documentation')
    expect(aiLabelAssessmentOutcome(0, 'en')).toContain('would not prove')
  })

  it('keeps the required contextual wording exact and detects incomplete answers', () => {
    expect(AI_CONTEXT_TEXT.de).toBe('Dieses Bild wurde mit künstlicher Intelligenz erzeugt.')
    expect(AI_CONTEXT_TEXT.en).toBe('This image was generated using artificial intelligence.')
    expect(isCompleteAiLabelAssessment({ authenticity: 'yes', technicalEdit: 'no' })).toBe(false)
    expect(isCompleteAiLabelAssessment({ authenticity: 'yes', technicalEdit: 'no', context: 'public' })).toBe(true)
  })

  it('round-trips every complete answer combination through stable query parameters', () => {
    const authenticityAnswers = ['yes', 'artificial', 'unclear'] as const
    const technicalAnswers = ['yes', 'no'] as const
    const contexts = ['public', 'artistic', 'private'] as const
    for (const authenticity of authenticityAnswers) {
      for (const technicalEdit of technicalAnswers) {
        for (const context of contexts) {
          const answers = { authenticity, technicalEdit, context }
          const params = aiLabelAssessmentSearchParams(answers)
          const real = authenticity === 'yes' ? 'ja' : authenticity === 'artificial' ? 'kuenstlich' : 'unklar'
          const edit = technicalEdit === 'yes' ? 'ja' : 'nein'
          const kontext = context === 'public' ? 'werbung' : context === 'artistic' ? 'kunst' : 'privat'
          expect(params.toString()).toBe(`real=${real}&edit=${edit}&kontext=${kontext}`)
          expect(parseAiLabelAssessmentSearchParams(params)).toEqual(answers)
        }
      }
    }
  })

  it('accepts valid partial query state and ignores invalid or duplicate values', () => {
    expect(parseAiLabelAssessmentSearchParams(new URLSearchParams('real=unklar&kontext=privat'))).toEqual({
      authenticity: 'unclear',
      technicalEdit: undefined,
      context: 'private',
    })
    expect(parseAiLabelAssessmentSearchParams(new URLSearchParams('real=ja&real=unklar&edit=maybe&kontext=werbung&level=2'))).toEqual({
      authenticity: undefined,
      technicalEdit: undefined,
      context: 'public',
    })
    expect(parseAiLabelAssessmentSearchParams(new URLSearchParams('authenticity=yes&technical=no&context=artistic'))).toEqual({
      authenticity: 'yes',
      technicalEdit: 'no',
      context: 'artistic',
    })
  })

  it('includes the current Digital Omnibus amendment in both legal-status lines', () => {
    expect(aiLabelLegalStatus('de')).toContain('Verordnung (EU) 2026/1744')
    expect(aiLabelLegalStatus('en')).toContain('Regulation (EU) 2026/1744')
  })
})

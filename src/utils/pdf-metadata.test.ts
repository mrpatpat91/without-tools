import { describe, expect, it } from 'vitest'
import { normalizePdfMetadataFields } from './pdf-metadata'

describe('PDF metadata field normalization', () => {
  it('trims fields and replaces line breaks with ordinary spaces', () => {
    expect(normalizePdfMetadataFields({
      title: '  Jahresbericht\n2026 ',
      author: '  Ada   Lovelace ',
      subject: '\tFinanzen\t',
      keywords: '',
    })).toEqual({
      title: 'Jahresbericht 2026',
      author: 'Ada Lovelace',
      subject: 'Finanzen',
      keywords: [],
    })
  })

  it('splits, deduplicates and preserves the order of keywords', () => {
    expect(normalizePdfMetadataFields({
      title: '',
      author: '',
      subject: '',
      keywords: 'Steuer, 2026; steuer\n Amtliche   Unterlagen ',
    }).keywords).toEqual(['Steuer', '2026', 'Amtliche Unterlagen'])
  })

  it('keeps an existing space-separated keyword string intact', () => {
    expect(normalizePdfMetadataFields({
      title: '',
      author: '',
      subject: '',
      keywords: 'invoice finance archive',
    }).keywords).toEqual(['invoice finance archive'])
  })
})

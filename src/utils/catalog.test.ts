import { describe, expect, it } from 'vitest'
import {
  addRecentToolId,
  filterCatalogEntries,
  matchesCatalogSearch,
  normaliseCatalogText,
  validateRecentToolIds,
} from './catalog'

const entries = [
  {
    id: 'convert',
    label: 'Konvertieren',
    sublabel: 'HEIC → JPG',
    synonyms: ['iPhone Foto'],
  },
  {
    id: 'shrink',
    label: 'Verkleinern',
    sublabel: 'auf Ziel-KB',
    synonyms: ['zu groß', 'Amt'],
  },
  {
    id: 'cv',
    label: 'Résumé',
    sublabel: 'form → preview → PDF',
  },
] as const

describe('catalog search', () => {
  it('normalises case, diacritics, German sharp s and punctuation', () => {
    expect(normaliseCatalogText('  RÉSUMÉ · Größe & Ämter  ')).toBe('resume grosse amter')
  })

  it('matches label, sublabel, descriptions and catalog synonyms without locale-specific logic', () => {
    expect(filterCatalogEntries(entries, 'heic')).toEqual([entries[0]])
    expect(filterCatalogEntries(entries, 'IPHONE foto')).toEqual([entries[0]])
    expect(filterCatalogEntries(entries, 'zu gross amt')).toEqual([entries[1]])
    expect(filterCatalogEntries(entries, 'resume pdf')).toEqual([entries[2]])
  })

  it('requires every query term and treats an empty query as a match', () => {
    expect(matchesCatalogSearch(entries[0], 'iphone jpg')).toBe(true)
    expect(matchesCatalogSearch(entries[0], 'iphone pdf')).toBe(false)
    expect(filterCatalogEntries(entries, '  ')).toEqual(entries)
  })
})

describe('recent tool IDs', () => {
  const validIds = ['convert', 'shrink', 'cv', 'qr', 'hash']

  it('keeps only unique, valid IDs and caps the stored list at four', () => {
    expect(validateRecentToolIds([
      'stale',
      'convert',
      42,
      'shrink',
      'convert',
      'cv',
      'qr',
      'hash',
    ], validIds)).toEqual(['convert', 'shrink', 'cv', 'qr'])
    expect(validateRecentToolIds('not-an-array', validIds)).toEqual([])
    expect(validateRecentToolIds(['convert'], validIds, 0)).toEqual([])
  })

  it('moves the latest valid tool to the front without mutating the input', () => {
    const current = ['convert', 'shrink', 'cv', 'qr']
    expect(addRecentToolId(current, 'cv', validIds)).toEqual(['cv', 'convert', 'shrink', 'qr'])
    expect(current).toEqual(['convert', 'shrink', 'cv', 'qr'])
  })

  it('retains valid history for an unknown ID and accepts a smaller limit', () => {
    expect(addRecentToolId(['convert', 'shrink'], 'removed', validIds)).toEqual(['convert', 'shrink'])
    expect(addRecentToolId(['convert', 'shrink'], 'cv', validIds, 2)).toEqual(['cv', 'convert'])
  })
})

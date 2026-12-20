import type { Locale } from '../types'

export interface TextMetrics {
  words: number
  characters: number
  charactersNoSpaces: number
  sentences: number
  paragraphs: number
  lines: number
  readingMinutes: number
  speakingMinutes: number
  topWords: Array<{ word: string; count: number }>
}

export type TextTransform =
  | 'upper'
  | 'lower'
  | 'title'
  | 'sentence'
  | 'camel'
  | 'snake'
  | 'kebab'
  | 'trim'
  | 'remove-empty'
  | 'dedupe-lines'
  | 'sort-lines'

export function analyzeText(text: string, locale: Locale = 'en'): TextMetrics {
  const normalized = text.replace(/\r\n?/g, '\n')
  const characters = countGraphemes(normalized, locale)
  const charactersNoSpaces = countGraphemes(normalized.replace(/\s+/gu, ''), locale)
  const wordList = extractWords(normalized, locale)
  const words = wordList.length
  const sentences = countSentences(normalized, locale)
  const paragraphs = normalized.trim()
    ? normalized.trim().split(/\n\s*\n+/).filter((p) => p.trim().length > 0).length
    : 0
  const lines = normalized.length === 0 ? 0 : normalized.split('\n').length

  const freq = new Map<string, number>()
  for (const w of wordList) {
    const key = w.toLocaleLowerCase(locale)
    if (key.length < 2) continue
    freq.set(key, (freq.get(key) ?? 0) + 1)
  }
  const topWords = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], locale))
    .slice(0, 5)
    .map(([word, count]) => ({ word, count }))

  return {
    words,
    characters,
    charactersNoSpaces,
    sentences,
    paragraphs,
    lines,
    readingMinutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 220)),
    speakingMinutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 130)),
    topWords,
  }
}

export function transformText(text: string, mode: TextTransform, locale: Locale = 'en'): string {
  const normalized = text.replace(/\r\n?/g, '\n')
  switch (mode) {
    case 'upper':
      return normalized.toLocaleUpperCase(locale)
    case 'lower':
      return normalized.toLocaleLowerCase(locale)
    case 'title':
      return normalized.replace(/\p{L}[\p{L}\p{M}'’-]*/gu, (word) =>
        word.slice(0, 1).toLocaleUpperCase(locale) + word.slice(1).toLocaleLowerCase(locale))
    case 'sentence':
      return normalized
        .toLocaleLowerCase(locale)
        .replace(/(^|[.!?]\s+|\n+)(\p{L})/gu, (_, prefix: string, ch: string) => `${prefix}${ch.toLocaleUpperCase(locale)}`)
    case 'camel':
      return splitIdentifierTokens(normalized)
        .map((token, idx) => idx === 0
          ? token.toLocaleLowerCase(locale)
          : token.slice(0, 1).toLocaleUpperCase(locale) + token.slice(1).toLocaleLowerCase(locale))
        .join('')
    case 'snake':
      return splitIdentifierTokens(normalized).map((t) => t.toLocaleLowerCase(locale)).join('_')
    case 'kebab':
      return splitIdentifierTokens(normalized).map((t) => t.toLocaleLowerCase(locale)).join('-')
    case 'trim':
      return normalized.split('\n').map((line) => line.trim().replace(/[ \t]{2,}/g, ' ')).join('\n').trim()
    case 'remove-empty':
      return normalized.split('\n').filter((line) => line.trim().length > 0).join('\n')
    case 'dedupe-lines': {
      const seen = new Set<string>()
      return normalized.split('\n').filter((line) => {
        if (seen.has(line)) return false
        seen.add(line)
        return true
      }).join('\n')
    }
    case 'sort-lines':
      return normalized.split('\n').sort((a, b) => a.localeCompare(b, locale)).join('\n')
  }
}

function splitIdentifierTokens(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

function countGraphemes(input: string, locale: Locale): number {
  if (!input) return 0
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' })
    let count = 0
    for (const _ of segmenter.segment(input)) count += 1
    return count
  }
  return Array.from(input).length
}

function extractWords(input: string, locale: Locale): string[] {
  if (!input.trim()) return []
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(locale, { granularity: 'word' })
    const out: string[] = []
    for (const seg of segmenter.segment(input)) {
      if (seg.isWordLike) out.push(seg.segment)
    }
    return out
  }
  return input.match(/[\p{L}\p{N}]+/gu) ?? []
}

function countSentences(input: string, locale: Locale): number {
  if (!input.trim()) return 0
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(locale, { granularity: 'sentence' })
    let count = 0
    for (const seg of segmenter.segment(input)) {
      if (seg.segment.trim().length > 0) count += 1
    }
    return count
  }
  return input.split(/[.!?]+/).filter((s) => s.trim().length > 0).length
}

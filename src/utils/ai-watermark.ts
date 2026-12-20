import { unzlibSync } from 'fflate'
import type { Locale } from '../types'
import { stripMetadata, type StripFormat } from './metadata-strip'

export type PerturbIntensity = 'subtle' | 'balanced' | 'deep'
export type CadenceBadge = 'high-ai-cadence' | 'mixed-cadence' | 'human-varied'
export type DisruptionStatus = 'intact' | 'weakened' | 'broken'
export type RewriteEngine = 'local-perturber' | 'chrome-builtin-ai'
export type ForensicViewMode = 'original' | 'lsb-xray' | 'residual-xray'
export type FileCleanMode = 'deep-pixel' | 'lossless'

export interface StylometryAudit {
  wordCount: number
  sentenceCount: number
  burstinessCV: number
  emDashCount: number
  emDashPer100Words: number
  hiddenUnicodeCount: number
  zeroWidthCount: number
  variationSelectorCount: number
  tagBlockCount: number
  unusualSpaceCount: number
  homoglyphCount: number
  clicheMatches: string[]
  badge: CadenceBadge
}

export interface NgramDisruption {
  n: number
  totalNgrams: number
  brokenNgrams: number
  disruptedPercent: number
  status: DisruptionStatus
}

export interface HighlightedTokenSegment {
  text: string
  intactWindow: boolean
}

export interface SurvivingNgramRange {
  startChar: number
  endChar: number
  startToken: number
  endToken: number
  tokenCount: number
}

export interface PerturbOptions {
  locale: Locale
  intensity: PerturbIntensity
  seed?: number
}

export interface PerturbResult {
  rewrittenText: string
  engine: RewriteEngine
  removedHiddenChars: number
  removedVariationSelectors: number
  removedTagChars: number
  normalizedSpaces: number
  normalizedHomoglyphs: number
  emDashesReplaced: number
  phrasesReplaced: number
  disruption: NgramDisruption
  beforeAudit: StylometryAudit
  afterAudit: StylometryAudit
}

export interface LocalRewriteOptions extends PerturbOptions {
  signal?: AbortSignal
  scope?: unknown
}

export type ProvenanceFormat = 'png' | 'jpeg' | 'webp' | 'isobmff' | 'svg' | 'pdf' | 'unknown'

export interface ProvenanceChunk {
  chunkType: string
  byteLength: number
  detail: string
}

export interface ProvenanceScanResult {
  format: ProvenanceFormat
  hasC2pa: boolean
  hasAiProvenance: boolean
  hasPromptLeak: boolean
  detectedSources: string[]
  chunks: ProvenanceChunk[]
  extractedTextSnippets: string[]
  canStripLosslessly: boolean
}

export interface StripProvenanceResult {
  cleanedBytes: Uint8Array
  format: StripFormat
  removedBytes: number
  verifyScan: ProvenanceScanResult
}

export interface PixelForensicsResult {
  width: number
  height: number
  lsbBalanceDeviation: number
  lsbSpatialCorrelation: number
  lsbChiSquareScore: number
  hiddenAsciiPayload: string | null
  hasAlphaWatermarkAnomaly: boolean
  alphaAnomalyPixelRatio: number
  suspicious: boolean
  reasons: string[]
}

export interface PixelScrubResult {
  cleaned: ImageData
  psnrDb: number
}

export const SAMPLE_CLAUDE_TEXT_EN =
  'In today\'s rapidly evolving digital landscape, it\'s worth noting that modern teams must delve into the intricate tapestry of privacy-first engineering — not only to foster trust, but also to leverage resilient local workflows. Moreover, seamless client-side processing plays a pivotal role in safeguarding sensitive information — a crucial testament to thoughtful architecture. Furthermore, organizations that adopt a holistic, multifaceted approach can underscore their commitment to transparency while significantly reducing operational risk. It is important to note that every small improvement contributes to a broader transformation — ultimately empowering users to retain full control. In conclusion, building transparent software requires deliberate, sustained effort.'

export const SAMPLE_CLAUDE_TEXT_DE =
  'In der sich rasant entwickelnden digitalen Landschaft ist es wichtig zu beachten, dass moderne Teams maßgeblich auf datenschutzfreundliche Architektur setzen müssen — nicht nur um Vertrauen zu stärken, sondern auch um nahtlos lokale Arbeitsabläufe zu nutzen. Darüber hinaus unterstreicht die direkte Verarbeitung im Browser zweifellos den Wert transparenter Systeme — ein ganzheitlicher Ansatz mit nachhaltiger Wirkung. Nichtsdestotrotz erfordert eine facettenreiche Umsetzung klare Prioritäten und eine sorgfältige Planung im Alltag. Zusammenfassend lässt sich sagen, dass lokale Werkzeuge den Schutz sensibler Dokumente deutlich verbessern — und Anwendern endlich wieder die volle Kontrolle über ihre eigenen Dateien zurückgeben.'

// ============================================================================
// A. Invisible, Steganographic & Typographic Watermark Detection + Scrubbing
// ============================================================================

const ZERO_WIDTH_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u180E\u00AD]/g
const VARIATION_SELECTORS_RE = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu
const TAG_BLOCK_RE = /[\u{E0000}-\u{E007F}]/gu
const ALL_INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u180E\u00AD\uFE00-\uFE0F\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu
const UNUSUAL_SPACE_RE = /[\u202F\u2000-\u200A\u00A0\u205F]/g
const EMOJI_BASE_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u20E3\u2764]/u

function isEmojiJoiner(text: string, index: number): boolean {
  const ch = text[index]
  if (ch !== '\u200D' && ch !== '\uFE0F') return false
  // Inspect previous code point (handling surrogate pairs).
  const prevIndex = index >= 2 && (text.charCodeAt(index - 1) & 0xfc00) === 0xdc00 && (text.charCodeAt(index - 2) & 0xfc00) === 0xd800
    ? index - 2
    : index - 1
  if (prevIndex < 0) return false
  const prevCp = text.codePointAt(prevIndex)
  if (prevCp === undefined) return false
  const prevChar = String.fromCodePoint(prevCp)
  const prevIsEmoji = EMOJI_BASE_RE.test(prevChar)
    || (prevCp >= 0x1f3fb && prevCp <= 0x1f3ff) // skin tone modifier
    || (ch === '\u200D' && prevCp === 0xfe0f) // e.g. ❤️‍🔥 or 👩🏻‍💻
  if (ch === '\uFE0F') return prevIsEmoji
  // For ZWJ (U+200D), require emoji base before AND after (skipping optional FE0F/skin tone).
  if (!prevIsEmoji) return false
  const nextCp = text.codePointAt(index + 1)
  if (nextCp === undefined) return false
  return EMOJI_BASE_RE.test(String.fromCodePoint(nextCp))
}

function stripInvisibleChars(text: string): string {
  return text.replace(ALL_INVISIBLE_RE, (match, offset: number, whole: string) => (
    isEmojiJoiner(whole, offset) ? match : ''
  ))
}

function countNonEmojiMatches(text: string, re: RegExp): number {
  let count = 0
  const clone = new RegExp(re.source, re.flags)
  let m: RegExpExecArray | null
  while ((m = clone.exec(text)) !== null) {
    if (!isEmojiJoiner(text, m.index)) count += 1
  }
  return count
}

const HOMOGLYPH_TO_LATIN: Record<string, string> = {
  // Cyrillic lookalikes
  '\u0430': 'a', // а
  '\u0410': 'A', // А
  '\u0435': 'e', // е
  '\u0415': 'E', // Е
  '\u0456': 'i', // і
  '\u0406': 'I', // І
  '\u043E': 'o', // о
  '\u041E': 'O', // О
  '\u0440': 'p', // р
  '\u0420': 'P', // Р
  '\u0441': 'c', // с
  '\u0421': 'C', // С
  '\u0443': 'y', // у
  '\u0423': 'Y', // У
  '\u0445': 'x', // х
  '\u0425': 'X', // Х
  '\u0455': 's', // ѕ
  '\u0405': 'S', // Ѕ
  '\u0458': 'j', // ј
  '\u0408': 'J', // Ј
  '\u0412': 'B', // В
  '\u041D': 'H', // Н
  '\u041A': 'K', // К
  '\u041C': 'M', // М
  '\u0422': 'T', // Т
  // Greek lookalikes
  '\u0391': 'A', // Α
  '\u0392': 'B', // Β
  '\u0395': 'E', // Ε
  '\u0396': 'Z', // Ζ
  '\u0397': 'H', // Η
  '\u0399': 'I', // Ι
  '\u039A': 'K', // Κ
  '\u039C': 'M', // Μ
  '\u039D': 'N', // Ν
  '\u039F': 'O', // Ο
  '\u03A1': 'P', // Ρ
  '\u03A4': 'T', // Τ
  '\u03A5': 'Y', // Υ
  '\u03A7': 'X', // Χ
  '\u03BF': 'o', // ο
  '\u03B1': 'a', // α (only inside Latin words!)
  '\u03BD': 'v', // ν (only inside Latin words!)
}

const LATIN_LETTER_RE = /[A-Za-zÄÖÜäöüß]/
const CYRILLIC_LETTER_RE = /[\u0400-\u04FF]/
const STANDALONE_CYRILLIC_LATIN_LOOKALIKES = new Set(['\u0430', '\u0410', '\u0406', '\u0456'])

function normalizeMixedHomoglyphs(text: string): { text: string; count: number } {
  let latinTotal = 0
  let nonLatinTotal = 0
  for (const ch of text) {
    if (LATIN_LETTER_RE.test(ch)) latinTotal += 1
    else if (/\p{L}/u.test(ch)) nonLatinTotal += 1
  }
  const latinDominant = latinTotal > 0 && latinTotal >= nonLatinTotal * 3

  const matches: Array<{ word: string; start: number; end: number }> = []
  const wordRe = /[\p{L}]+/gu
  let wm: RegExpExecArray | null
  while ((wm = wordRe.exec(text)) !== null) {
    matches.push({ word: wm[0], start: wm.index, end: wm.index + wm[0].length })
  }

  let count = 0
  let outText = ''
  let cursor = 0

  for (let idx = 0; idx < matches.length; idx++) {
    const { word, start, end } = matches[idx]
    outText += text.slice(cursor, start)
    cursor = end

    const hasLatin = LATIN_LETTER_RE.test(word)
    if (!hasLatin) {
      if (latinDominant && word.length === 1 && STANDALONE_CYRILLIC_LATIN_LOOKALIKES.has(word)) {
        const prevWord = idx > 0 ? matches[idx - 1].word : ''
        const nextWord = idx + 1 < matches.length ? matches[idx + 1].word : ''
        const adjacentCyrillic =
          CYRILLIC_LETTER_RE.test(prevWord) || CYRILLIC_LETTER_RE.test(nextWord)
        if (!adjacentCyrillic) {
          const mapped = HOMOGLYPH_TO_LATIN[word]
          if (mapped) {
            count += 1
            outText += mapped
            continue
          }
        }
      }
      outText += word
      continue
    }

    let out = ''
    let changed = false
    for (const ch of word) {
      const mapped = HOMOGLYPH_TO_LATIN[ch]
      if (mapped) {
        out += mapped
        count += 1
        changed = true
      } else {
        out += ch
      }
    }
    outText += changed ? out : word
  }

  outText += text.slice(cursor)
  return { text: outText, count }
}

const EN_CLICHES = [
  "it's worth noting",
  'it is important to note',
  'in conclusion',
  'not only',
  'delve',
  'tapestry',
  'crucial',
  'underscore',
  'testament',
  'pivotal',
  'foster',
  'multifaceted',
  'seamless',
  'leverage',
  'holistic',
  'moreover',
  'furthermore',
]

const DE_CLICHES = [
  'zusammenfassend lässt sich sagen',
  'es ist wichtig zu beachten',
  'darüber hinaus',
  'nicht nur',
  'maßgeblich',
  'nahtlos',
  'unterstreicht',
  'zweifellos',
  'nichtsdestotrotz',
  'ganzheitlich',
  'facettenreich',
]

const EN_CLICHE_REGEXES = EN_CLICHES.map((phrase) => {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return {
    phrase,
    re: new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu'),
  }
})

const DE_CLICHE_REGEXES = DE_CLICHES.map((phrase) => {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return {
    phrase,
    re: new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu'),
  }
})

function tokenizeLowerWords(text: string): string[] {
  const cleaned = stripInvisibleChars(text).replace(UNUSUAL_SPACE_RE, ' ')
  const matches = cleaned.toLowerCase().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)
  return matches ?? []
}

interface PositionedToken {
  raw: string
  lower: string
  start: number
  end: number
}

function tokenizeWithOffsets(text: string): PositionedToken[] {
  const tokens: PositionedToken[] = []
  const re = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    tokens.push({
      raw: m[0],
      lower: m[0].toLowerCase(),
      start: m.index,
      end: m.index + m[0].length,
    })
  }
  return tokens
}

function splitIntoSentences(text: string): string[] {
  const cleaned = stripInvisibleChars(text)
    .replace(UNUSUAL_SPACE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return []
  return cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

export function auditTextStylometry(text: string, locale: Locale): StylometryAudit {
  const zeroWidthCount = countNonEmojiMatches(text, ZERO_WIDTH_BIDI_RE)
  const variationSelectorCount = countNonEmojiMatches(text, VARIATION_SELECTORS_RE)

  const tagMatches = text.match(TAG_BLOCK_RE)
  const tagBlockCount = tagMatches ? tagMatches.length : 0

  const hiddenUnicodeCount = zeroWidthCount + variationSelectorCount + tagBlockCount

  const unusualSpaceMatches = text.match(UNUSUAL_SPACE_RE)
  const unusualSpaceCount = unusualSpaceMatches ? unusualSpaceMatches.length : 0

  const strippedInvisible = stripInvisibleChars(text).replace(UNUSUAL_SPACE_RE, ' ')
  const homoResult = normalizeMixedHomoglyphs(strippedInvisible)
  const homoglyphCount = homoResult.count

  const words = tokenizeLowerWords(homoResult.text)
  const wordCount = words.length
  const sentences = splitIntoSentences(homoResult.text)
  const sentenceCount = sentences.length

  let burstinessCV = 0
  if (sentenceCount >= 2) {
    const lengths = sentences.map((s) => tokenizeLowerWords(s).length).filter((n) => n > 0)
    if (lengths.length >= 2) {
      const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length
      if (mean > 0) {
        const variance =
          lengths.reduce((acc, len) => acc + (len - mean) * (len - mean), 0) / lengths.length
        burstinessCV = Math.round((Math.sqrt(variance) / mean) * 100) / 100
      }
    }
  }

  const emDashMatches = homoResult.text.match(/—|\s--\s/g)
  const emDashCount = emDashMatches ? emDashMatches.length : 0
  const emDashPer100Words =
    wordCount > 0 ? Math.round((emDashCount / wordCount) * 1000) / 10 : 0

  const lower = homoResult.text.toLowerCase()
  const cliches = locale === 'de' ? DE_CLICHE_REGEXES : EN_CLICHE_REGEXES
  const clicheMatches: string[] = []
  for (const { phrase, re } of cliches) {
    if (re.test(lower)) {
      clicheMatches.push(phrase)
    }
  }

  let badge: CadenceBadge = 'human-varied'
  if (
    clicheMatches.length >= 2 ||
    emDashPer100Words >= 1.5 ||
    hiddenUnicodeCount > 0 ||
    homoglyphCount > 0 ||
    unusualSpaceCount > 0 ||
    (sentenceCount >= 3 && burstinessCV < 0.35 && clicheMatches.length >= 1)
  ) {
    badge = 'high-ai-cadence'
  } else if (
    clicheMatches.length >= 1 ||
    emDashPer100Words >= 0.5 ||
    (sentenceCount >= 3 && burstinessCV < 0.4)
  ) {
    badge = 'mixed-cadence'
  }

  return {
    wordCount,
    sentenceCount,
    burstinessCV,
    emDashCount,
    emDashPer100Words,
    hiddenUnicodeCount,
    zeroWidthCount,
    variationSelectorCount,
    tagBlockCount,
    unusualSpaceCount,
    homoglyphCount,
    clicheMatches,
    badge,
  }
}

function getEffectiveN(origWordCount: number, n: number): number {
  if (origWordCount < 8) {
    return origWordCount >= 5 ? Math.min(n, 3) : Math.min(n, 2)
  }
  return n
}

export function computeNgramDisruption(
  originalText: string,
  rewrittenText: string,
  n = 4,
): NgramDisruption {
  const origWords = tokenizeLowerWords(originalText)
  const newWords = tokenizeLowerWords(rewrittenText)

  const effectiveN = getEffectiveN(origWords.length, n)
  if (origWords.length < effectiveN || effectiveN < 1) {
    return {
      n: effectiveN,
      totalNgrams: 0,
      brokenNgrams: 0,
      disruptedPercent: 0,
      status: 'intact',
    }
  }

  const newNgramSet = new Set<string>()
  for (let i = 0; i <= newWords.length - effectiveN; i++) {
    newNgramSet.add(newWords.slice(i, i + effectiveN).join(' '))
  }

  const totalNgrams = origWords.length - effectiveN + 1
  let brokenNgrams = 0
  for (let i = 0; i <= origWords.length - effectiveN; i++) {
    const gram = origWords.slice(i, i + effectiveN).join(' ')
    if (!newNgramSet.has(gram)) {
      brokenNgrams += 1
    }
  }

  const disruptedPercent =
    totalNgrams > 0 ? Math.round((brokenNgrams / totalNgrams) * 100) : 0

  let status: DisruptionStatus = 'intact'
  if (disruptedPercent >= 55) status = 'broken'
  else if (disruptedPercent >= 25) status = 'weakened'

  return {
    n: effectiveN,
    totalNgrams,
    brokenNgrams,
    disruptedPercent,
    status,
  }
}

export function findSurvivingNgramRanges(
  originalText: string,
  candidateText: string,
  n = 4,
): SurvivingNgramRange[] {
  const origWords = tokenizeLowerWords(originalText)
  const effectiveN = getEffectiveN(origWords.length, n)
  if (origWords.length < effectiveN || effectiveN < 1) return []

  const origNgramSet = new Set<string>()
  for (let i = 0; i <= origWords.length - effectiveN; i++) {
    origNgramSet.add(origWords.slice(i, i + effectiveN).join(' '))
  }

  const candTokens = tokenizeWithOffsets(candidateText)
  if (candTokens.length < effectiveN) return []

  const intact = new Uint8Array(candTokens.length)
  for (let i = 0; i <= candTokens.length - effectiveN; i++) {
    const gram = candTokens
      .slice(i, i + effectiveN)
      .map((t) => t.lower)
      .join(' ')
    if (origNgramSet.has(gram)) {
      for (let k = i; k < i + effectiveN; k++) intact[k] = 1
    }
  }

  const ranges: SurvivingNgramRange[] = []
  let i = 0
  while (i < candTokens.length) {
    if (!intact[i]) {
      i += 1
      continue
    }
    const startIdx = i
    while (i < candTokens.length && intact[i]) i += 1
    const endIdx = i - 1
    ranges.push({
      startChar: candTokens[startIdx].start,
      endChar: candTokens[endIdx].end,
      startToken: startIdx,
      endToken: endIdx,
      tokenCount: endIdx - startIdx + 1,
    })
  }
  return ranges
}

export function getHighlightedTokens(
  originalText: string,
  rewrittenText: string,
  n = 4,
): HighlightedTokenSegment[] {
  if (!rewrittenText) return []
  const ranges = findSurvivingNgramRanges(originalText, rewrittenText, n)
  if (ranges.length === 0) {
    return [{ text: rewrittenText, intactWindow: false }]
  }

  const segments: HighlightedTokenSegment[] = []
  let cursor = 0
  for (const r of ranges) {
    if (r.startChar > cursor) {
      segments.push({ text: rewrittenText.slice(cursor, r.startChar), intactWindow: false })
    }
    segments.push({ text: rewrittenText.slice(r.startChar, r.endChar), intactWindow: true })
    cursor = r.endChar
  }
  if (cursor < rewrittenText.length) {
    segments.push({ text: rewrittenText.slice(cursor), intactWindow: false })
  }
  return segments
}

// ============================================================================
// B. Seeded PRNG, Protection, Syntactic Restructuring & 450+ Domain Rules
// ============================================================================

function createRng(seed: number): () => number {
  let state = (seed >>> 0) || 1
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function matchCase(source: string, replacement: string): string {
  if (!source || !replacement) return replacement
  if (source === source.toUpperCase() && /[A-ZÄÖÜ]/.test(source) && source.length > 1) {
    return replacement.toUpperCase()
  }
  if (source[0] === source[0].toUpperCase() && source[0] !== source[0].toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1)
  }
  return replacement
}

type RulePos = 'noun' | 'verb' | 'adj' | 'non-noun' | 'participle'

interface ReplacementRule {
  pattern: string
  options: string[]
  tier: 1 | 2 | 3 | 4 // 1 = subtle, 2 = balanced, 3 = deep, 4 = surviving-island breaker
  pos?: RulePos
}

// Expand regular German adjectives across exact matched inflections (-e, -en, -er, -es, -em) + base form
function expandDeAdj(
  base: string,
  alts: string[],
  tier: 2 | 3 | 4,
): ReplacementRule[] {
  const endings = ['', 'e', 'en', 'er', 'es', 'em']
  return endings.map((end) => ({
    pattern: `${base}${end}`,
    options: alts.map((a) => `${a}${end}`),
    tier,
  }))
}

const EN_RULES: ReplacementRule[] = [
  // ---- Tier 1: Clichés, AI tells & wordy idioms ----
  { pattern: "in today's rapidly evolving digital landscape,", options: ['today,', 'in modern software,', 'right now,'], tier: 1 },
  { pattern: "it's worth noting that", options: ['notably,', 'keep in mind that', 'in practice,'], tier: 1 },
  { pattern: 'it is important to note that', options: ['note that', 'notably,', 'in practice,'], tier: 1 },
  { pattern: 'in conclusion,', options: ['overall,', 'to sum up,', 'in short,'], tier: 1 },
  { pattern: 'plays a pivotal role in', options: ['matters greatly for', 'directly shapes', 'is central to'], tier: 1 },
  { pattern: 'a crucial testament to', options: ['clear proof of', 'strong evidence of', 'a direct sign of'], tier: 1 },
  { pattern: 'not only', options: ['not just', 'not merely', 'not simply'], tier: 1 },
  { pattern: 'but also', options: ['but equally', 'and also', 'as well as'], tier: 1 },
  { pattern: 'moreover,', options: ['also,', 'beyond that,', 'on top of that,'], tier: 1 },
  { pattern: 'furthermore,', options: ['in addition,', 'besides,', 'what is more,'], tier: 1 },
  { pattern: 'delve into', options: ['examine', 'dig into', 'look closely at'], tier: 1 },
  { pattern: 'intricate tapestry of', options: ['complex mix of', 'web of', 'details behind'], tier: 1 },
  { pattern: 'tapestry', options: ['mix', 'blend', 'network'], tier: 1 },
  { pattern: 'crucial', options: ['key', 'essential', 'vital'], tier: 1 },
  { pattern: 'underscore', options: ['highlight', 'show', 'confirm'], tier: 1 },
  { pattern: 'underscores', options: ['highlights', 'shows', 'confirms'], tier: 1 },
  { pattern: 'testament', options: ['proof', 'evidence', 'sign'], tier: 1 },
  { pattern: 'pivotal', options: ['central', 'key', 'major'], tier: 1 },
  { pattern: 'foster', options: ['build', 'encourage', 'support'], tier: 1 },
  { pattern: 'fosters', options: ['builds', 'encourages', 'supports'], tier: 1 },
  { pattern: 'multifaceted', options: ['layered', 'broad', 'varied'], tier: 1 },
  { pattern: 'seamless', options: ['smooth', 'direct', 'frictionless'], tier: 1 },
  { pattern: 'seamlessly', options: ['smoothly', 'directly', 'cleanly'], tier: 1 },
  { pattern: 'leverage', options: ['use', 'apply', 'rely on'], tier: 1 },
  { pattern: 'leverages', options: ['uses', 'applies', 'relies on'], tier: 1 },
  { pattern: 'leveraging', options: ['using', 'applying', 'relying on'], tier: 1 },
  { pattern: 'holistic', options: ['complete', 'end-to-end', 'unified'], tier: 1 },
  // Wordy structural phrases (100% grammar-safe across all registers)
  { pattern: 'due to the fact that', options: ['because', 'since'], tier: 1 },
  { pattern: 'in spite of the fact that', options: ['although', 'even though'], tier: 1 },
  { pattern: 'for the purpose of', options: ['to', 'for'], tier: 1 },
  { pattern: 'in order to', options: ['to'], tier: 1 },
  { pattern: 'with respect to', options: ['regarding', 'on', 'concerning'], tier: 1 },
  { pattern: 'with regard to', options: ['regarding', 'about', 'concerning'], tier: 1 },
  { pattern: 'in relation to', options: ['regarding', 'about'], tier: 1 },
  { pattern: 'in terms of', options: ['regarding', 'for'], tier: 1 },
  { pattern: 'prior to', options: ['before', 'ahead of'], tier: 1 },
  { pattern: 'subsequent to', options: ['after', 'following'], tier: 1 },
  { pattern: 'a large number of', options: ['many', 'numerous'], tier: 1 },
  { pattern: 'a significant number of', options: ['many', 'numerous'], tier: 1 },
  { pattern: 'at the same time', options: ['meanwhile', 'concurrently', 'simultaneously'], tier: 1 },
  { pattern: 'at the present time', options: ['currently', 'now'], tier: 1 },
  { pattern: 'at this point in time', options: ['currently', 'now'], tier: 1 },
  { pattern: 'on a regular basis', options: ['regularly', 'routinely'], tier: 1 },
  { pattern: 'in the event that', options: ['if'], tier: 1 },
  { pattern: 'in the absence of', options: ['without'], tier: 1 },
  { pattern: 'in accordance with', options: ['under', 'following', 'per'], tier: 1 },
  { pattern: 'pursuant to', options: ['under', 'following'], tier: 1 },
  { pattern: 'is able to', options: ['can'], tier: 1 },
  { pattern: 'are able to', options: ['can'], tier: 1 },
  { pattern: 'was able to', options: ['could'], tier: 1 },
  { pattern: 'were able to', options: ['could'], tier: 1 },
  { pattern: 'has the ability to', options: ['can'], tier: 1 },
  { pattern: 'have the ability to', options: ['can'], tier: 1 },
  { pattern: 'as a result of', options: ['because of', 'from', 'owing to'], tier: 1 },
  { pattern: 'as a consequence of', options: ['because of', 'following'], tier: 1 },
  { pattern: 'on the other hand', options: ['conversely', 'by contrast'], tier: 1 },
  { pattern: 'in addition to', options: ['besides', 'alongside'], tier: 1 },
  { pattern: 'as well as', options: ['along with', 'and also', 'plus'], tier: 1 },

  // ---- Tier 2: Balanced domain-general lexical perturbations ----
  { pattern: 'is required to', options: ['has to', 'needs to'], tier: 2 },
  { pattern: 'are required to', options: ['have to', 'need to'], tier: 2 },
  { pattern: 'is designed to', options: ['aims to', 'works to'], tier: 2 },
  { pattern: 'are designed to', options: ['aim to', 'work to'], tier: 2 },
  { pattern: 'is intended to', options: ['aims to', 'seeks to'], tier: 2 },
  { pattern: 'are intended to', options: ['aim to', 'seek to'], tier: 2 },
  { pattern: 'is used to', options: ['serves to', 'helps to'], tier: 2 },
  { pattern: 'are used to', options: ['serve to', 'help to'], tier: 2 },
  { pattern: 'for example', options: ['for instance', 'such as'], tier: 2 },
  { pattern: 'for instance', options: ['for example'], tier: 2 },
  { pattern: 'in particular', options: ['specifically', 'especially', 'notably'], tier: 2 },
  { pattern: 'in general', options: ['broadly', 'overall', 'typically'], tier: 2 },
  { pattern: 'in addition', options: ['also', 'besides', 'further'], tier: 2 },
  { pattern: 'in contrast', options: ['by comparison', 'conversely'], tier: 2 },
  { pattern: 'by contrast', options: ['in comparison', 'conversely'], tier: 2 },
  { pattern: 'as a result', options: ['consequently', 'therefore', 'thus'], tier: 2 },
  { pattern: 'rather than', options: ['instead of'], tier: 2 },
  { pattern: 'instead of', options: ['rather than'], tier: 2 },
  { pattern: 'even though', options: ['although', 'though'], tier: 2 },
  { pattern: 'whether or not', options: ['whether'], tier: 2 },
  { pattern: 'such as', options: ['like', 'including'], tier: 2 },
  { pattern: 'notwithstanding', options: ['despite', 'regardless of'], tier: 2 },
  { pattern: 'local workflows', options: ['on-device workflows', 'offline routines', 'browser-side pipelines'], tier: 2 },
  { pattern: 'modern', options: ['current', "today's", 'contemporary'], tier: 2 },
  { pattern: 'teams', options: ['groups', 'engineers', 'builders'], tier: 2 },
  { pattern: 'resilient', options: ['reliable', 'durable', 'dependable'], tier: 2 },
  { pattern: 'workflows', options: ['pipelines', 'routines', 'processes'], tier: 2 },
  { pattern: 'client-side', options: ['in-browser', 'on-device', 'local-first'], tier: 2 },
  { pattern: 'processing', options: ['handling', 'execution', 'computation'], tier: 2 },
  { pattern: 'safeguarding', options: ['protecting', 'securing', 'guarding'], tier: 2 },
  { pattern: 'sensitive', options: ['private', 'confidential', 'protected'], tier: 2 },
  { pattern: 'information', options: ['data', 'records', 'details'], tier: 2 },
  { pattern: 'thoughtful', options: ['careful', 'deliberate', 'clean'], tier: 2 },
  { pattern: 'architecture', options: ['design', 'structure', 'engineering'], tier: 2 },
  { pattern: 'organizations', options: ['companies', 'groups', 'institutions'], tier: 2 },
  { pattern: 'adopt', options: ['choose', 'pick', 'embrace'], tier: 2 },
  { pattern: 'approach', options: ['strategy', 'method', 'model'], tier: 2, pos: 'noun' },
  { pattern: 'commitment', options: ['dedication', 'focus', 'pledge'], tier: 2 },
  { pattern: 'transparency', options: ['openness', 'clarity', 'visibility'], tier: 2 },
  { pattern: 'significantly', options: ['sharply', 'meaningfully', 'notably'], tier: 2 },
  { pattern: 'reducing', options: ['cutting', 'lowering', 'trimming'], tier: 2 },
  { pattern: 'operational', options: ['day-to-day', 'practical', 'running'], tier: 2 },
  { pattern: 'risk', options: ['exposure', 'hazard', 'downside'], tier: 2, pos: 'noun' },
  { pattern: 'improvement', options: ['upgrade', 'refinement', 'gain'], tier: 2 },
  { pattern: 'contributes', options: ['adds', 'leads', 'feeds'], tier: 2 },
  { pattern: 'broader', options: ['wider', 'larger', 'deeper'], tier: 2 },
  { pattern: 'transformation', options: ['shift', 'change', 'evolution'], tier: 2 },
  { pattern: 'ultimately', options: ['in the end', 'finally', 'over time'], tier: 2 },
  { pattern: 'empowering', options: ['enabling', 'letting', 'helping'], tier: 2 },
  { pattern: 'users', options: ['people', 'readers', 'individuals'], tier: 2 },
  { pattern: 'retain', options: ['keep', 'hold onto', 'maintain'], tier: 2 },
  { pattern: 'control', options: ['ownership', 'command', 'authority'], tier: 2, pos: 'noun' },
  { pattern: 'building', options: ['creating', 'shipping', 'crafting'], tier: 2 },
  { pattern: 'transparent', options: ['open', 'clear', 'verifiable'], tier: 2 },
  { pattern: 'software', options: ['tools', 'applications', 'systems'], tier: 2 },
  { pattern: 'requires', options: ['demands', 'needs', 'calls for'], tier: 2 },
  { pattern: 'require', options: ['demand', 'need', 'call for'], tier: 2 },
  { pattern: 'required', options: ['needed', 'necessary', 'mandatory'], tier: 2 },
  { pattern: 'requiring', options: ['needing', 'demanding', 'calling for'], tier: 2 },
  { pattern: 'deliberate', options: ['intentional', 'careful', 'focused'], tier: 2 },
  { pattern: 'sustained', options: ['steady', 'ongoing', 'consistent'], tier: 2 },
  { pattern: 'effort', options: ['work', 'discipline', 'attention'], tier: 2 },

  // ---- Tier 3: Deep domain-general verbs, adverbs, adjectives, connectors (180+ entries) ----
  { pattern: 'important', options: ['meaningful', 'notable', 'vital'], tier: 3 },
  { pattern: 'significant', options: ['substantial', 'notable', 'marked'], tier: 3 },
  { pattern: 'substantial', options: ['considerable', 'notable', 'sizeable'], tier: 3 },
  { pattern: 'considerable', options: ['substantial', 'notable', 'meaningful'], tier: 3 },
  { pattern: 'effective', options: ['practical', 'capable', 'reliable'], tier: 3 },
  { pattern: 'effectively', options: ['reliably', 'well', 'capably'], tier: 3 },
  { pattern: 'efficient', options: ['fast', 'lean', 'streamlined'], tier: 3 },
  { pattern: 'efficiently', options: ['swiftly', 'cleanly', 'economically'], tier: 3 },
  { pattern: 'essential', options: ['necessary', 'core', 'vital'], tier: 3 },
  { pattern: 'necessary', options: ['needed', 'essential', 'required'], tier: 3 },
  { pattern: 'sufficient', options: ['adequate', 'enough'], tier: 3 },
  { pattern: 'adequate', options: ['sufficient', 'suitable', 'acceptable'], tier: 3 },
  { pattern: 'appropriate', options: ['suitable', 'fitting', 'proper'], tier: 3 },
  { pattern: 'relevant', options: ['pertinent', 'applicable', 'related'], tier: 3 },
  { pattern: 'applicable', options: ['relevant', 'governing', 'pertinent'], tier: 3 },
  { pattern: 'comprehensive', options: ['thorough', 'full', 'detailed'], tier: 3 },
  { pattern: 'robust', options: ['sturdy', 'solid', 'strong'], tier: 3 },
  { pattern: 'innovative', options: ['fresh', 'new', 'original'], tier: 3 },
  { pattern: 'complex', options: ['involved', 'detailed', 'intricate'], tier: 3, pos: 'adj' },
  { pattern: 'various', options: ['several', 'multiple', 'different'], tier: 3 },
  { pattern: 'numerous', options: ['many', 'several', 'multiple'], tier: 3 },
  { pattern: 'multiple', options: ['several', 'numerous', 'various'], tier: 3 },
  { pattern: 'several', options: ['multiple', 'various', 'a few'], tier: 3 },
  { pattern: 'specific', options: ['particular', 'defined', 'exact'], tier: 3 },
  { pattern: 'particular', options: ['specific', 'certain', 'distinct'], tier: 3 },
  { pattern: 'primary', options: ['main', 'chief', 'principal'], tier: 3 },
  { pattern: 'initial', options: ['first', 'opening', 'starting'], tier: 3 },
  { pattern: 'final', options: ['last', 'closing', 'ultimate'], tier: 3 },
  { pattern: 'current', options: ['present', 'existing', 'active'], tier: 3 },
  { pattern: 'existing', options: ['current', 'present', 'established'], tier: 3 },
  { pattern: 'previous', options: ['prior', 'earlier', 'preceding'], tier: 3 },
  { pattern: 'earlier', options: ['prior', 'previous', 'preceding'], tier: 3 },
  { pattern: 'subsequent', options: ['later', 'following', 'ensuing'], tier: 3 },
  { pattern: 'additional', options: ['extra', 'further', 'added'], tier: 3 },
  { pattern: 'frequent', options: ['regular', 'recurring', 'repeated'], tier: 3 },
  { pattern: 'common', options: ['widespread', 'typical', 'usual'], tier: 3 },
  { pattern: 'typical', options: ['standard', 'usual', 'normal'], tier: 3 },
  { pattern: 'standard', options: ['conventional', 'established', 'regular'], tier: 3 },
  { pattern: 'severe', options: ['serious', 'intense', 'acute'], tier: 3 },
  { pattern: 'critical', options: ['vital', 'essential', 'decisive'], tier: 3 },
  { pattern: 'immediate', options: ['prompt', 'instant', 'direct'], tier: 3 },
  { pattern: 'rapid', options: ['quick', 'fast', 'swift'], tier: 3 },
  { pattern: 'gradual', options: ['steady', 'progressive', 'incremental'], tier: 3 },
  { pattern: 'complete', options: ['full', 'entire', 'thorough'], tier: 3 },
  { pattern: 'entire', options: ['whole', 'full', 'complete'], tier: 3 },
  { pattern: 'separate', options: ['distinct', 'independent', 'individual'], tier: 3 },
  { pattern: 'distinct', options: ['separate', 'clear', 'individual'], tier: 3 },
  { pattern: 'similar', options: ['comparable', 'akin', 'alike'], tier: 3 },
  { pattern: 'different', options: ['distinct', 'separate', 'varied'], tier: 3 },
  { pattern: 'accurate', options: ['precise', 'exact', 'reliable'], tier: 3 },
  { pattern: 'precise', options: ['exact', 'accurate', 'strict'], tier: 3 },
  { pattern: 'reliable', options: ['dependable', 'consistent', 'trustworthy'], tier: 3 },
  { pattern: 'consistent', options: ['steady', 'uniform', 'regular'], tier: 3 },
  { pattern: 'confidential', options: ['private', 'restricted', 'privileged'], tier: 3 },
  { pattern: 'explicit', options: ['clear', 'direct', 'express'], tier: 3 },
  { pattern: 'potential', options: ['possible', 'prospective', 'likely'], tier: 3 },
  { pattern: 'evident', options: ['clear', 'apparent', 'visible'], tier: 3 },
  { pattern: 'minimal', options: ['slight', 'modest', 'low'], tier: 3 },
  { pattern: 'excessive', options: ['undue', 'extreme', 'unreasonable'], tier: 3 },
  { pattern: 'mandatory', options: ['required', 'obligatory', 'compulsory'], tier: 3 },
  { pattern: 'written', options: ['documented', 'recorded'], tier: 3 },
  { pattern: 'reasonable', options: ['fair', 'sensible', 'sound'], tier: 3 },
  // Verbs (inflected)
  { pattern: 'ensure', options: ['verify', 'make sure', 'confirm'], tier: 3 },
  { pattern: 'ensures', options: ['verifies', 'confirms', 'guarantees'], tier: 3 },
  { pattern: 'ensured', options: ['verified', 'confirmed', 'guaranteed'], tier: 3 },
  { pattern: 'ensuring', options: ['verifying', 'confirming', 'guaranteeing'], tier: 3 },
  { pattern: 'provide', options: ['offer', 'supply', 'deliver'], tier: 3 },
  { pattern: 'provides', options: ['offers', 'supplies', 'delivers'], tier: 3 },
  { pattern: 'provided', options: ['supplied', 'offered', 'delivered'], tier: 3 },
  { pattern: 'providing', options: ['offering', 'supplying', 'delivering'], tier: 3 },
  { pattern: 'enable', options: ['allow', 'let', 'permit'], tier: 3 },
  { pattern: 'enables', options: ['allows', 'lets', 'permits'], tier: 3 },
  { pattern: 'enabled', options: ['allowed', 'permitted'], tier: 3 },
  { pattern: 'enabling', options: ['allowing', 'permitting'], tier: 3 },
  { pattern: 'allow', options: ['permit', 'enable', 'let'], tier: 3 },
  { pattern: 'allows', options: ['permits', 'enables', 'lets'], tier: 3 },
  { pattern: 'allowed', options: ['permitted', 'enabled'], tier: 3 },
  { pattern: 'utilize', options: ['use', 'apply', 'employ'], tier: 3 },
  { pattern: 'utilizes', options: ['uses', 'applies', 'employs'], tier: 3 },
  { pattern: 'utilized', options: ['used', 'applied', 'employed'], tier: 3 },
  { pattern: 'utilizing', options: ['using', 'applying', 'employing'], tier: 3 },
  { pattern: 'implement', options: ['build', 'deploy', 'apply'], tier: 3 },
  { pattern: 'implements', options: ['builds', 'applies', 'enforces'], tier: 3 },
  { pattern: 'implemented', options: ['built', 'deployed', 'applied'], tier: 3 },
  { pattern: 'enhance', options: ['improve', 'boost', 'strengthen'], tier: 3 },
  { pattern: 'enhances', options: ['improves', 'boosts', 'strengthens'], tier: 3 },
  { pattern: 'enhanced', options: ['improved', 'boosted', 'strengthened'], tier: 3 },
  { pattern: 'optimize', options: ['tune', 'refine', 'streamline'], tier: 3 },
  { pattern: 'optimizes', options: ['tunes', 'refines', 'streamlines'], tier: 3 },
  { pattern: 'demonstrate', options: ['show', 'prove', 'establish'], tier: 3 },
  { pattern: 'demonstrates', options: ['shows', 'proves', 'establishes'], tier: 3 },
  { pattern: 'demonstrated', options: ['showed', 'proved', 'established'], tier: 3 },
  { pattern: 'indicate', options: ['show', 'point to', 'signal'], tier: 3 },
  { pattern: 'indicates', options: ['shows', 'signals', 'suggests'], tier: 3 },
  { pattern: 'indicated', options: ['showed', 'signaled', 'suggested'], tier: 3 },
  { pattern: 'determine', options: ['establish', 'decide', 'find'], tier: 3 },
  { pattern: 'determines', options: ['establishes', 'decides', 'sets'], tier: 3 },
  { pattern: 'determined', options: ['established', 'found', 'decided'], tier: 3 },
  { pattern: 'identify', options: ['spot', 'detect', 'pinpoint'], tier: 3 },
  { pattern: 'identifies', options: ['spots', 'detects', 'pinpoints'], tier: 3 },
  { pattern: 'identified', options: ['found', 'detected', 'pinpointed'], tier: 3 },
  { pattern: 'evaluate', options: ['assess', 'review', 'examine'], tier: 3 },
  { pattern: 'evaluates', options: ['assesses', 'reviews', 'examines'], tier: 3 },
  { pattern: 'evaluated', options: ['assessed', 'reviewed', 'examined'], tier: 3 },
  { pattern: 'obtain', options: ['get', 'acquire', 'secure'], tier: 3 },
  { pattern: 'obtains', options: ['gets', 'acquires', 'secures'], tier: 3 },
  { pattern: 'obtained', options: ['got', 'acquired', 'secured'], tier: 3 },
  { pattern: 'receive', options: ['get', 'obtain', 'accept'], tier: 3 },
  { pattern: 'receives', options: ['gets', 'obtains', 'accepts'], tier: 3 },
  { pattern: 'received', options: ['got', 'obtained', 'accepted'], tier: 3 },
  { pattern: 'maintain', options: ['keep', 'preserve', 'uphold'], tier: 3 },
  { pattern: 'maintains', options: ['keeps', 'preserves', 'upholds'], tier: 3 },
  { pattern: 'maintained', options: ['kept', 'preserved', 'upheld'], tier: 3 },
  { pattern: 'reduce', options: ['lower', 'cut', 'decrease'], tier: 3 },
  { pattern: 'reduces', options: ['lowers', 'cuts', 'decreases'], tier: 3 },
  { pattern: 'reduced', options: ['lowered', 'cut', 'decreased'], tier: 3 },
  { pattern: 'increase', options: ['raise', 'boost', 'elevate'], tier: 3 },
  { pattern: 'increases', options: ['raises', 'boosts', 'elevates'], tier: 3 },
  { pattern: 'increased', options: ['raised', 'boosted', 'elevated'], tier: 3 },
  { pattern: 'increasing', options: ['raising', 'elevating'], tier: 3 },
  { pattern: 'improve', options: ['strengthen', 'raise', 'refine'], tier: 3 },
  { pattern: 'improves', options: ['strengthens', 'raises', 'refines'], tier: 3 },
  { pattern: 'improved', options: ['strengthened', 'raised', 'refined'], tier: 3 },
  { pattern: 'prevent', options: ['stop', 'block', 'avert'], tier: 3 },
  { pattern: 'prevents', options: ['stops', 'blocks', 'averts'], tier: 3 },
  { pattern: 'prevented', options: ['stopped', 'blocked', 'averted'], tier: 3 },
  { pattern: 'protect', options: ['guard', 'shield', 'defend'], tier: 3 },
  { pattern: 'protects', options: ['guards', 'shields', 'defends'], tier: 3 },
  { pattern: 'protected', options: ['guarded', 'shielded', 'secured'], tier: 3 },
  { pattern: 'perform', options: ['carry out', 'run', 'conduct'], tier: 3 },
  { pattern: 'performs', options: ['carries out', 'runs', 'conducts'], tier: 3 },
  { pattern: 'performed', options: ['carried out', 'ran', 'conducted'], tier: 3 },
  { pattern: 'execute', options: ['run', 'carry out', 'process'], tier: 3 },
  { pattern: 'executes', options: ['runs', 'carries out', 'processes'], tier: 3 },
  { pattern: 'executed', options: ['ran', 'carried out', 'completed'], tier: 3 },
  { pattern: 'establish', options: ['set up', 'create', 'define'], tier: 3 },
  { pattern: 'establishes', options: ['sets up', 'creates', 'defines'], tier: 3 },
  { pattern: 'established', options: ['set up', 'created', 'defined'], tier: 3 },
  { pattern: 'specify', options: ['state', 'define', 'set out'], tier: 3 },
  { pattern: 'specifies', options: ['states', 'defines', 'sets out'], tier: 3 },
  { pattern: 'specified', options: ['stated', 'defined', 'set out'], tier: 3 },
  { pattern: 'describe', options: ['outline', 'detail', 'explain'], tier: 3 },
  { pattern: 'describes', options: ['outlines', 'details', 'explains'], tier: 3 },
  { pattern: 'described', options: ['outlined', 'detailed', 'explained'], tier: 3 },
  { pattern: 'examine', options: ['inspect', 'review', 'study'], tier: 3 },
  { pattern: 'examines', options: ['inspects', 'reviews', 'studies'], tier: 3 },
  { pattern: 'examined', options: ['inspected', 'reviewed', 'studied'], tier: 3 },
  { pattern: 'analyze', options: ['examine', 'inspect', 'review'], tier: 3 },
  { pattern: 'analyzes', options: ['examines', 'inspects', 'reviews'], tier: 3 },
  { pattern: 'analyzed', options: ['examined', 'inspected', 'reviewed'], tier: 3 },
  { pattern: 'monitor', options: ['track', 'watch', 'observe'], tier: 3, pos: 'verb' },
  { pattern: 'monitors', options: ['tracks', 'watches', 'observes'], tier: 3, pos: 'verb' },
  { pattern: 'monitored', options: ['tracked', 'observed', 'followed'], tier: 3 },
  { pattern: 'manage', options: ['handle', 'oversee', 'direct'], tier: 3 },
  { pattern: 'manages', options: ['handles', 'oversees', 'directs'], tier: 3 },
  { pattern: 'managed', options: ['handled', 'overseen', 'directed'], tier: 3 },
  { pattern: 'generate', options: ['produce', 'create', 'yield'], tier: 3 },
  { pattern: 'generates', options: ['produces', 'creates', 'yields'], tier: 3 },
  { pattern: 'generated', options: ['produced', 'created', 'yielded'], tier: 3 },
  { pattern: 'produce', options: ['generate', 'yield', 'create'], tier: 3, pos: 'verb' },
  { pattern: 'produces', options: ['generates', 'yields', 'creates'], tier: 3 },
  { pattern: 'produced', options: ['generated', 'yielded', 'created'], tier: 3 },
  { pattern: 'remove', options: ['strip', 'delete', 'clear'], tier: 3 },
  { pattern: 'removes', options: ['strips', 'deletes', 'clears'], tier: 3 },
  { pattern: 'removed', options: ['stripped', 'deleted', 'cleared'], tier: 3 },
  { pattern: 'modify', options: ['alter', 'adjust', 'change'], tier: 3 },
  { pattern: 'modifies', options: ['alters', 'adjusts', 'changes'], tier: 3 },
  { pattern: 'modified', options: ['altered', 'adjusted', 'changed'], tier: 3 },
  { pattern: 'verify', options: ['confirm', 'check', 'validate'], tier: 3 },
  { pattern: 'verifies', options: ['confirms', 'checks', 'validates'], tier: 3 },
  { pattern: 'verified', options: ['confirmed', 'checked', 'validated'], tier: 3 },
  { pattern: 'confirm', options: ['verify', 'validate', 'establish'], tier: 3 },
  { pattern: 'confirms', options: ['verifies', 'validates', 'establishes'], tier: 3 },
  { pattern: 'confirmed', options: ['verified', 'validated', 'established'], tier: 3 },
  { pattern: 'observe', options: ['note', 'watch', 'see'], tier: 3 },
  { pattern: 'observes', options: ['notes', 'watches', 'sees'], tier: 3 },
  { pattern: 'observed', options: ['noted', 'seen', 'recorded'], tier: 3 },
  { pattern: 'occur', options: ['happen', 'arise', 'take place'], tier: 3 },
  { pattern: 'occurs', options: ['happens', 'arises', 'takes place'], tier: 3 },
  { pattern: 'occurred', options: ['happened', 'arose', 'took place'], tier: 3 },
  { pattern: 'remain', options: ['stay'], tier: 3 },
  { pattern: 'remains', options: ['stays'], tier: 3 },
  { pattern: 'remained', options: ['stayed'], tier: 3 },
  { pattern: 'contain', options: ['hold', 'include', 'carry'], tier: 3 },
  { pattern: 'contains', options: ['holds', 'includes', 'carries'], tier: 3 },
  { pattern: 'contained', options: ['held', 'included', 'carried'], tier: 3 },
  { pattern: 'include', options: ['cover', 'contain', 'encompass'], tier: 3 },
  { pattern: 'includes', options: ['covers', 'contains', 'encompasses'], tier: 3 },
  { pattern: 'included', options: ['covered', 'contained'], tier: 3 },
  // Broad academic / scientific / security / software verbs
  { pattern: 'accelerates', options: ['speeds up', 'hastens'], tier: 3 },
  { pattern: 'accelerated', options: ['sped up', 'hastened'], tier: 3 },
  { pattern: 'impairing', options: ['weakening', 'disrupting'], tier: 3 },
  { pattern: 'impairs', options: ['weakens', 'disrupts'], tier: 3 },
  { pattern: 'impaired', options: ['weakened', 'disrupted'], tier: 3 },
  { pattern: 'lowered', options: ['reduced', 'decreased'], tier: 3 },
  { pattern: 'lowers', options: ['reduces', 'decreases'], tier: 3 },
  { pattern: 'lowering', options: ['reducing', 'decreasing'], tier: 3 },
  { pattern: 'flagged', options: ['marked', 'highlighted'], tier: 3 },
  { pattern: 'replaced', options: ['substituted', 'swapped'], tier: 3 },
  { pattern: 'replaces', options: ['substitutes', 'swaps'], tier: 3 },
  { pattern: 'altered', options: ['modified', 'changed'], tier: 3 },
  { pattern: 'alters', options: ['modifies', 'changes'], tier: 3 },
  { pattern: 'causing', options: ['triggering', 'inducing'], tier: 3 },
  { pattern: 'without causing', options: ['while avoiding'], tier: 3 },
  { pattern: 'issued', options: ['granted', 'signed'], tier: 3 },
  { pattern: 'forwards', options: ['routes', 'relays'], tier: 3 },
  { pattern: 'dropping', options: ['severing', 'interrupting'], tier: 3 },
  { pattern: 'consistently', options: ['steadily', 'reliably'], tier: 3 },
  { pattern: 'legitimate', options: ['valid', 'authentic'], tier: 3 },
  { pattern: 'genuine', options: ['authentic', 'real'], tier: 3 },
  { pattern: 'untouched', options: ['unaltered', 'intact'], tier: 3 },
  { pattern: 'native', options: ['original', 'primary'], tier: 3 },
  { pattern: 'predictable', options: ['consistent', 'reliable'], tier: 3 },
  { pattern: 'spoofed', options: ['forged', 'impersonated'], tier: 3 },
  { pattern: 'regular', options: ['routine', 'consistent'], tier: 3 },
  { pattern: 'serious', options: ['severe', 'major'], tier: 3 },
  { pattern: 'active', options: ['live', 'ongoing'], tier: 3 },
  { pattern: 'incoming', options: ['inbound', 'arriving'], tier: 3 },
  { pattern: 'exceed', options: ['surpass', 'go beyond', 'top'], tier: 3 },
  { pattern: 'exceeds', options: ['surpasses', 'goes beyond', 'tops'], tier: 3 },
  { pattern: 'exceeded', options: ['surpassed', 'went beyond'], tier: 3 },
  { pattern: 'restrict', options: ['limit', 'curb', 'confine'], tier: 3 },
  { pattern: 'restricts', options: ['limits', 'curbs', 'confines'], tier: 3 },
  { pattern: 'restricted', options: ['limited', 'curbed', 'confined'], tier: 3 },
  { pattern: 'prohibit', options: ['bar', 'forbid', 'ban'], tier: 3 },
  { pattern: 'prohibits', options: ['bars', 'forbids', 'bans'], tier: 3 },
  { pattern: 'prohibited', options: ['barred', 'forbidden', 'banned'], tier: 3 },
  { pattern: 'notify', options: ['inform', 'alert', 'advise'], tier: 3 },
  { pattern: 'notifies', options: ['informs', 'alerts', 'advises'], tier: 3 },
  { pattern: 'notified', options: ['informed', 'alerted', 'advised'], tier: 3 },
  { pattern: 'submit', options: ['file', 'send', 'deliver'], tier: 3 },
  { pattern: 'submits', options: ['files', 'sends', 'delivers'], tier: 3 },
  { pattern: 'submitted', options: ['filed', 'sent', 'delivered'], tier: 3 },
  { pattern: 'mitigate', options: ['lessen', 'ease', 'curb'], tier: 3 },
  { pattern: 'mitigates', options: ['lessens', 'eases', 'curbs'], tier: 3 },
  { pattern: 'resolve', options: ['settle', 'fix', 'clear up'], tier: 3 },
  { pattern: 'resolves', options: ['settles', 'fixes', 'clears up'], tier: 3 },
  { pattern: 'resolved', options: ['settled', 'fixed', 'cleared'], tier: 3 },
  { pattern: 'validate', options: ['check', 'verify', 'confirm'], tier: 3 },
  { pattern: 'validates', options: ['checks', 'verifies', 'confirms'], tier: 3 },
  { pattern: 'validated', options: ['checked', 'verified', 'confirmed'], tier: 3 },
  { pattern: 'transmit', options: ['send', 'relay', 'forward'], tier: 3 },
  { pattern: 'transmits', options: ['sends', 'relays', 'forwards'], tier: 3 },
  { pattern: 'transmitted', options: ['sent', 'relayed', 'forwarded'], tier: 3 },
  { pattern: 'administer', options: ['give', 'deliver', 'apply'], tier: 3 },
  { pattern: 'administered', options: ['given', 'delivered', 'applied'], tier: 3 },
  // Adverbs & transitions
  { pattern: 'however', options: ['yet', 'still', 'though'], tier: 3 },
  { pattern: 'therefore', options: ['so', 'as a result', 'thus'], tier: 3 },
  { pattern: 'additionally', options: ['also', 'plus', 'besides'], tier: 3 },
  { pattern: 'consequently', options: ['as a result', 'so', 'hence'], tier: 3 },
  { pattern: 'accordingly', options: ['therefore', 'thus', 'so'], tier: 3 },
  { pattern: 'nevertheless', options: ['still', 'yet', 'even so'], tier: 3 },
  { pattern: 'nonetheless', options: ['still', 'yet', 'even so'], tier: 3 },
  { pattern: 'meanwhile', options: ['at the same time', 'in parallel'], tier: 3 },
  { pattern: 'similarly', options: ['likewise', 'in the same way'], tier: 3 },
  { pattern: 'likewise', options: ['similarly', 'in parallel'], tier: 3 },
  { pattern: 'typically', options: ['usually', 'normally', 'generally'], tier: 3 },
  { pattern: 'usually', options: ['typically', 'normally', 'ordinarily'], tier: 3 },
  { pattern: 'generally', options: ['broadly', 'typically', 'commonly'], tier: 3 },
  { pattern: 'commonly', options: ['frequently', 'often', 'widely'], tier: 3 },
  { pattern: 'frequently', options: ['often', 'regularly', 'repeatedly'], tier: 3 },
  { pattern: 'currently', options: ['now', 'presently', 'at present'], tier: 3 },
  { pattern: 'previously', options: ['before', 'earlier', 'formerly'], tier: 3 },
  { pattern: 'subsequently', options: ['later', 'afterward', 'next'], tier: 3 },
  { pattern: 'immediately', options: ['promptly', 'at once', 'right away'], tier: 3 },
  { pattern: 'promptly', options: ['quickly', 'right away', 'without delay'], tier: 3 },
  { pattern: 'rapidly', options: ['quickly', 'fast', 'swiftly'], tier: 3 },
  { pattern: 'gradually', options: ['steadily', 'slowly', 'step by step'], tier: 3 },
  { pattern: 'strictly', options: ['closely', 'rigorously', 'tightly'], tier: 3 },
  { pattern: 'directly', options: ['straight', 'immediately', 'firsthand'], tier: 3 },
  { pattern: 'explicitly', options: ['clearly', 'expressly', 'directly'], tier: 3 },
  { pattern: 'specifically', options: ['especially', 'notably', 'in particular'], tier: 3 },
  { pattern: 'particularly', options: ['especially', 'notably', 'specifically'], tier: 3 },
  { pattern: 'primarily', options: ['mainly', 'chiefly', 'mostly'], tier: 3 },
  { pattern: 'largely', options: ['mostly', 'mainly', 'broadly'], tier: 3 },
  { pattern: 'partially', options: ['partly', 'in part'], tier: 3 },
  { pattern: 'completely', options: ['fully', 'entirely', 'wholly'], tier: 3 },
  { pattern: 'entirely', options: ['fully', 'completely', 'wholly'], tier: 3 },
  { pattern: 'solely', options: ['only', 'exclusively', 'merely'], tier: 3 },
  { pattern: 'exclusively', options: ['solely', 'only'], tier: 3 },
  { pattern: 'approximately', options: ['roughly', 'about', 'nearly'], tier: 3 },
  { pattern: 'substantially', options: ['markedly', 'considerably', 'sharply'], tier: 3 },
  { pattern: 'considerably', options: ['markedly', 'substantially', 'notably'], tier: 3 },
  { pattern: 'slightly', options: ['marginally', 'modestly', 'a little'], tier: 3 },
  { pattern: 'automatically', options: ['autonomously', 'dynamically'], tier: 3 },
  { pattern: 'independently', options: ['separately', 'on its own'], tier: 3 },
  { pattern: 'simultaneously', options: ['concurrently', 'at once', 'in parallel'], tier: 3 },
  { pattern: 'concurrently', options: ['simultaneously', 'in parallel'], tier: 3 },
  { pattern: 'every', options: ['each'], tier: 3 },
  { pattern: 'small', options: ['minor', 'modest'], tier: 3 },
  { pattern: 'full', options: ['complete', 'total'], tier: 3 },
  // Everyday & narrative multi-word / adverb / verb / adjective rules (domain-agnostic)
  { pattern: 'heading back home', options: ['returning home', 'going back home'], tier: 3 },
  { pattern: 'straight days', options: ['consecutive days'], tier: 3 },
  { pattern: 'by the afternoon', options: ['in the afternoon', 'later that afternoon'], tier: 3 },
  { pattern: 'yesterday morning', options: ['early yesterday'], tier: 3 },
  { pattern: 'in town', options: ['nearby', 'in the neighborhood'], tier: 3 },
  { pattern: 'near the', options: ['close to the', 'by the'], tier: 3 },
  { pattern: 'a few', options: ['several', 'a handful of'], tier: 3 },
  { pattern: 'everyone', options: ['everybody'], tier: 3 },
  { pattern: 'everybody', options: ['everyone'], tier: 3 },
  { pattern: 'someone', options: ['somebody'], tier: 3 },
  { pattern: 'somebody', options: ['someone'], tier: 3 },
  { pattern: 'no one', options: ['nobody'], tier: 3 },
  { pattern: 'nobody', options: ['no one'], tier: 3 },
  { pattern: 'crowded', options: ['packed', 'busy'], tier: 3 },
  { pattern: 'quiet', options: ['peaceful', 'calm'], tier: 3 },
  { pattern: 'hungry', options: ['famished', 'ready to eat'], tier: 3 },
  { pattern: 'promised', options: ['predicted', 'forecast'], tier: 3 },
  { pattern: 'grabbed', options: ['picked up', 'bought'], tier: 3 },
  { pattern: 'stopped', options: ['paused', 'halted'], tier: 3 },
  { pattern: 'drove', options: ['headed', 'traveled'], tier: 3 },
  { pattern: 'started', options: ['began'], tier: 3 },
  { pattern: 'began', options: ['started'], tier: 3 },
  { pattern: 'finished', options: ['completed'], tier: 3 },
  { pattern: 'tried', options: ['attempted'], tier: 3 },
  { pattern: 'decided', options: ['chose', 'opted'], tier: 3 },
  { pattern: 'felt', options: ['grew'], tier: 3 },
  { pattern: 'seemed', options: ['appeared'], tier: 3 },
  { pattern: 'appeared', options: ['seemed'], tier: 3 },
  { pattern: 'returned', options: ['came back', 'went back'], tier: 3 },
  { pattern: 'realized', options: ['noticed', 'recognized'], tier: 3 },
  { pattern: 'noticed', options: ['spotted', 'observed'], tier: 3 },
  { pattern: 'remembered', options: ['recalled'], tier: 3 },
  { pattern: 'recently', options: ['lately'], tier: 3 },
  { pattern: 'nearly', options: ['almost'], tier: 3 },
  { pattern: 'almost', options: ['nearly'], tier: 3 },
  { pattern: 'finally', options: ['eventually'], tier: 3 },
  { pattern: 'eventually', options: ['ultimately', 'in time'], tier: 3 },
  { pattern: 'difficult', options: ['challenging', 'tough'], tier: 3 },
  { pattern: 'simple', options: ['straightforward', 'basic'], tier: 3 },
  { pattern: 'easy', options: ['straightforward', 'effortless'], tier: 3 },

  // ---- Tier 4: Surviving-Island Breaker Lexicon (ONLY applied inside surviving >=4-gram islands!) ----
  { pattern: 'shall', options: ['must'], tier: 4 },
  { pattern: 'may', options: ['might', 'could'], tier: 4, pos: 'verb' },
  { pattern: 'might', options: ['may', 'could'], tier: 4 },
  { pattern: 'often', options: ['frequently', 'commonly'], tier: 4 },
  { pattern: 'always', options: ['invariably', 'consistently'], tier: 4 },
  { pattern: 'also', options: ['likewise', 'additionally'], tier: 4 },
  { pattern: 'because', options: ['since'], tier: 4 },
  { pattern: 'although', options: ['though', 'even though'], tier: 4 },
  { pattern: 'within', options: ['inside'], tier: 4 },
  { pattern: 'through', options: ['via'], tier: 4 },
  { pattern: 'using', options: ['via', 'with'], tier: 4 },
  { pattern: 'regarding', options: ['concerning', 'about'], tier: 4 },
  { pattern: 'despite', options: ['notwithstanding', 'in spite of'], tier: 4 },
  { pattern: 'during', options: ['throughout'], tier: 4 },
  { pattern: 'until', options: ['up until'], tier: 4 },
  { pattern: 'many', options: ['numerous', 'multiple'], tier: 4 },
  { pattern: 'major', options: ['main', 'primary', 'key'], tier: 4 },
  { pattern: 'minor', options: ['slight', 'modest', 'small'], tier: 4 },
  { pattern: 'large', options: ['sizable', 'broad', 'substantial'], tier: 4 },
  { pattern: 'high', options: ['elevated', 'strong'], tier: 4 },
  { pattern: 'low', options: ['reduced', 'modest'], tier: 4 },
  { pattern: 'strong', options: ['solid', 'firm', 'robust'], tier: 4 },
  { pattern: 'broad', options: ['wide', 'extensive'], tier: 4 },
  { pattern: 'wide', options: ['broad', 'extensive'], tier: 4 },
  { pattern: 'short', options: ['brief', 'concise'], tier: 4 },
  { pattern: 'long', options: ['extended', 'lengthy'], tier: 4 },
  { pattern: 'new', options: ['fresh', 'recent'], tier: 4 },
  { pattern: 'other', options: ['additional', 'further'], tier: 4, pos: 'adj' },
  { pattern: 'single', options: ['individual', 'sole'], tier: 4 },
  { pattern: 'total', options: ['overall', 'combined'], tier: 4 },
  { pattern: 'valid', options: ['legitimate', 'sound'], tier: 4 },
  { pattern: 'safe', options: ['secure', 'protected'], tier: 4 },
  { pattern: 'secure', options: ['safe', 'protected'], tier: 4, pos: 'adj' },
  { pattern: 'private', options: ['confidential', 'restricted'], tier: 4 },
  { pattern: 'direct', options: ['straightforward', 'immediate'], tier: 4, pos: 'adj' },
  { pattern: 'formal', options: ['official', 'structured'], tier: 4 },
  { pattern: 'practical', options: ['applied', 'workable'], tier: 4 },
  { pattern: 'possible', options: ['feasible', 'potential'], tier: 4 },
  { pattern: 'likely', options: ['probable', 'expected'], tier: 4 },
  { pattern: 'available', options: ['accessible', 'ready'], tier: 4 },
  { pattern: 'trail', options: ['path', 'footpath'], tier: 4, pos: 'noun' },
  { pattern: 'harbor', options: ['port', 'marina'], tier: 4, pos: 'noun' },
  { pattern: 'coast', options: ['shore', 'coastline'], tier: 4, pos: 'noun' },
  // Verbs (island breaker — base forms POS-guarded!)
  { pattern: 'use', options: ['employ', 'apply'], tier: 4, pos: 'verb' },
  { pattern: 'uses', options: ['employs', 'applies'], tier: 4, pos: 'verb' },
  { pattern: 'used', options: ['employed', 'applied'], tier: 4 },
  { pattern: 'make', options: ['form', 'build', 'create'], tier: 4, pos: 'verb' },
  { pattern: 'makes', options: ['creates', 'forms', 'renders'], tier: 4 },
  { pattern: 'made', options: ['created', 'formed', 'built'], tier: 4 },
  { pattern: 'show', options: ['reveal', 'display', 'indicate'], tier: 4, pos: 'verb' },
  { pattern: 'shows', options: ['reveals', 'displays', 'indicates'], tier: 4, pos: 'verb' },
  { pattern: 'showed', options: ['revealed', 'displayed', 'indicated'], tier: 4 },
  { pattern: 'shown', options: ['revealed', 'demonstrated'], tier: 4 },
  { pattern: 'find', options: ['locate', 'uncover', 'spot'], tier: 4, pos: 'verb' },
  { pattern: 'finds', options: ['locates', 'uncovers', 'spots'], tier: 4 },
  { pattern: 'found', options: ['discovered', 'located', 'spotted'], tier: 4 },
  { pattern: 'keep', options: ['retain', 'preserve', 'hold'], tier: 4, pos: 'verb' },
  { pattern: 'keeps', options: ['retains', 'preserves', 'holds'], tier: 4 },
  { pattern: 'kept', options: ['retained', 'preserved', 'held'], tier: 4 },
  { pattern: 'need', options: ['require', 'call for'], tier: 4, pos: 'verb' },
  { pattern: 'needs', options: ['requires', 'calls for'], tier: 4, pos: 'verb' },
  { pattern: 'needed', options: ['required', 'necessary'], tier: 4 },
  { pattern: 'help', options: ['assist', 'aid', 'support'], tier: 4, pos: 'verb' },
  { pattern: 'helps', options: ['assists', 'aids', 'supports'], tier: 4 },
  { pattern: 'create', options: ['build', 'form', 'produce'], tier: 4 },
  { pattern: 'creates', options: ['builds', 'forms', 'produces'], tier: 4 },
  { pattern: 'created', options: ['built', 'formed', 'produced'], tier: 4 },
  { pattern: 'cause', options: ['trigger', 'produce', 'induce'], tier: 4, pos: 'verb' },
  { pattern: 'causes', options: ['triggers', 'produces', 'induces'], tier: 4, pos: 'verb' },
  { pattern: 'caused', options: ['triggered', 'produced', 'induced'], tier: 4 },
  { pattern: 'support', options: ['back', 'assist', 'sustain'], tier: 4, pos: 'verb' },
  { pattern: 'supports', options: ['backs', 'assists', 'sustains'], tier: 4 },
  { pattern: 'supported', options: ['backed', 'assisted', 'sustained'], tier: 4 },
  { pattern: 'store', options: ['save', 'keep', 'retain'], tier: 4, pos: 'verb' },
  { pattern: 'stores', options: ['saves', 'keeps', 'retains'], tier: 4, pos: 'verb' },
  { pattern: 'stored', options: ['saved', 'kept', 'retained'], tier: 4 },
  { pattern: 'send', options: ['transmit', 'deliver', 'dispatch'], tier: 4 },
  { pattern: 'sends', options: ['transmits', 'delivers', 'dispatches'], tier: 4 },
  { pattern: 'sent', options: ['transmitted', 'delivered', 'dispatched'], tier: 4 },
  { pattern: 'check', options: ['verify', 'inspect', 'review'], tier: 4, pos: 'verb' },
  { pattern: 'checks', options: ['verifies', 'inspects', 'reviews'], tier: 4, pos: 'verb' },
  { pattern: 'checked', options: ['verified', 'inspected', 'reviewed'], tier: 4 },
  { pattern: 'detect', options: ['spot', 'identify', 'uncover'], tier: 4 },
  { pattern: 'detects', options: ['spots', 'identifies', 'uncovers'], tier: 4 },
  { pattern: 'detected', options: ['spotted', 'identified', 'uncovered'], tier: 4 },
  { pattern: 'report', options: ['log', 'record', 'disclose'], tier: 4, pos: 'verb' },
  { pattern: 'report', options: ['summary', 'briefing', 'document'], tier: 4, pos: 'noun' },
  { pattern: 'reports', options: ['logs', 'records', 'discloses'], tier: 4, pos: 'verb' },
  { pattern: 'reported', options: ['logged', 'recorded', 'noted'], tier: 4 },
  { pattern: 'review', options: ['inspect', 'examine', 'assess'], tier: 4, pos: 'verb' },
  { pattern: 'reviews', options: ['inspects', 'examines', 'assesses'], tier: 4, pos: 'verb' },
  { pattern: 'reviewed', options: ['inspected', 'examined', 'assessed'], tier: 4 },
  { pattern: 'handle', options: ['process', 'manage', 'address'], tier: 4, pos: 'verb' },
  { pattern: 'handles', options: ['processes', 'manages', 'addresses'], tier: 4, pos: 'verb' },
  { pattern: 'handled', options: ['processed', 'managed', 'addressed'], tier: 4 },
  { pattern: 'update', options: ['refresh', 'revise', 'amend'], tier: 4, pos: 'verb' },
  { pattern: 'updates', options: ['refreshes', 'revises', 'amends'], tier: 4, pos: 'verb' },
  { pattern: 'updated', options: ['refreshed', 'revised', 'amended'], tier: 4 },
  { pattern: 'limit', options: ['cap', 'restrict', 'bound'], tier: 4, pos: 'verb' },
  { pattern: 'limits', options: ['caps', 'restricts', 'bounds'], tier: 4, pos: 'verb' },
  { pattern: 'limited', options: ['capped', 'restricted', 'bounded'], tier: 4 },
  { pattern: 'avoid', options: ['prevent', 'bypass', 'skip'], tier: 4 },
  { pattern: 'avoids', options: ['prevents', 'bypasses', 'skips'], tier: 4 },
  { pattern: 'avoided', options: ['prevented', 'bypassed'], tier: 4 },
  { pattern: 'apply', options: ['enforce', 'use', 'invoke'], tier: 4 },
  { pattern: 'applies', options: ['holds', 'governs', 'takes effect'], tier: 4 },
  { pattern: 'applied', options: ['used', 'enforced', 'invoked'], tier: 4 },
  { pattern: 'follow', options: ['obey', 'adhere to', 'observe'], tier: 4 },
  { pattern: 'follows', options: ['obeys', 'adheres to', 'observes'], tier: 4 },
  { pattern: 'followed', options: ['obeyed', 'observed', 'tracked'], tier: 4 },
  { pattern: 'enforce', options: ['apply', 'uphold', 'impose'], tier: 4 },
  { pattern: 'enforces', options: ['applies', 'upholds', 'imposes'], tier: 4 },
  { pattern: 'enforced', options: ['applied', 'upheld', 'imposed'], tier: 4 },
  { pattern: 'comply', options: ['conform', 'adhere'], tier: 4 },
  { pattern: 'complies', options: ['conforms', 'adheres'], tier: 4 },
  { pattern: 'failed', options: ['did not succeed', 'broke down'], tier: 4 },
  // Domain-accurate nouns (Legal / Medical / CS / Academic — ONLY inside surviving islands, POS-guarded!)
  { pattern: 'agreement', options: ['contract', 'accord'], tier: 4, pos: 'noun' },
  { pattern: 'contract', options: ['agreement'], tier: 4, pos: 'noun' },
  { pattern: 'party', options: ['signatory', 'side'], tier: 4, pos: 'noun' },
  { pattern: 'parties', options: ['signatories', 'sides'], tier: 4, pos: 'noun' },
  { pattern: 'obligation', options: ['duty', 'commitment'], tier: 4, pos: 'noun' },
  { pattern: 'obligations', options: ['duties', 'commitments'], tier: 4, pos: 'noun' },
  { pattern: 'provision', options: ['clause', 'term'], tier: 4, pos: 'noun' },
  { pattern: 'provisions', options: ['clauses', 'terms'], tier: 4, pos: 'noun' },
  { pattern: 'clause', options: ['provision', 'term'], tier: 4, pos: 'noun' },
  { pattern: 'clauses', options: ['provisions', 'terms'], tier: 4, pos: 'noun' },
  { pattern: 'liability', options: ['responsibility', 'accountability'], tier: 4, pos: 'noun' },
  { pattern: 'breach', options: ['violation', 'default'], tier: 4, pos: 'noun' },
  { pattern: 'termination', options: ['cancellation', 'ending'], tier: 4, pos: 'noun' },
  { pattern: 'notice', options: ['notification'], tier: 4, pos: 'noun' },
  { pattern: 'consent', options: ['approval', 'permission'], tier: 4, pos: 'noun' },
  { pattern: 'damages', options: ['compensation'], tier: 4, pos: 'noun' },
  { pattern: 'dispute', options: ['conflict', 'claim'], tier: 4, pos: 'noun' },
  { pattern: 'amendment', options: ['modification', 'revision'], tier: 4, pos: 'noun' },
  { pattern: 'patient', options: ['subject', 'individual'], tier: 4, pos: 'noun' },
  { pattern: 'patients', options: ['subjects', 'individuals'], tier: 4, pos: 'noun' },
  { pattern: 'participants', options: ['subjects', 'volunteers'], tier: 4, pos: 'noun' },
  { pattern: 'adults', options: ['individuals', 'volunteers'], tier: 4, pos: 'noun' },
  { pattern: 'concentrations', options: ['levels'], tier: 4, pos: 'noun' },
  { pattern: 'complications', options: ['adverse events', 'problems'], tier: 4, pos: 'noun' },
  { pattern: 'fibers', options: ['tissue', 'cells'], tier: 4, pos: 'noun' },
  { pattern: 'exercise', options: ['training', 'activity'], tier: 4, pos: 'noun' },
  { pattern: 'training', options: ['conditioning', 'exercise'], tier: 4, pos: 'noun' },
  { pattern: 'reviewers', options: ['analysts', 'auditors'], tier: 4, pos: 'noun' },
  { pattern: 'characters', options: ['symbols', 'glyphs'], tier: 4, pos: 'noun' },
  { pattern: 'lookalikes', options: ['homoglyphs', 'substitutes'], tier: 4, pos: 'noun' },
  { pattern: 'phrase', options: ['expression', 'clause'], tier: 4, pos: 'noun' },
  { pattern: 'terms', options: ['expressions', 'words'], tier: 4, pos: 'noun' },
  { pattern: 'words', options: ['terms', 'expressions'], tier: 4, pos: 'noun' },
  { pattern: 'attacks', options: ['attempts', 'exploits'], tier: 4, pos: 'noun' },
  { pattern: 'treatment', options: ['therapy', 'regimen'], tier: 4, pos: 'noun' },
  { pattern: 'therapy', options: ['treatment', 'regimen'], tier: 4, pos: 'noun' },
  { pattern: 'symptoms', options: ['signs', 'complaints'], tier: 4, pos: 'noun' },
  { pattern: 'symptom', options: ['sign'], tier: 4, pos: 'noun' },
  { pattern: 'dosage', options: ['dose'], tier: 4, pos: 'noun' },
  { pattern: 'dose', options: ['dosage'], tier: 4, pos: 'noun' },
  { pattern: 'adverse', options: ['harmful', 'unfavorable'], tier: 4 },
  { pattern: 'efficacy', options: ['effectiveness'], tier: 4, pos: 'noun' },
  { pattern: 'clinical', options: ['medical'], tier: 4 },
  { pattern: 'cohort', options: ['group'], tier: 4, pos: 'noun' },
  { pattern: 'outcome', options: ['result'], tier: 4, pos: 'noun' },
  { pattern: 'outcomes', options: ['results'], tier: 4, pos: 'noun' },
  { pattern: 'monitoring', options: ['tracking', 'observation'], tier: 4 },
  { pattern: 'diagnosis', options: ['assessment'], tier: 4, pos: 'noun' },
  { pattern: 'protocol', options: ['regimen', 'procedure'], tier: 4, pos: 'noun' },
  { pattern: 'system', options: ['platform', 'engine'], tier: 4, pos: 'noun' },
  { pattern: 'systems', options: ['platforms', 'engines'], tier: 4, pos: 'noun' },
  { pattern: 'algorithm', options: ['procedure', 'method'], tier: 4, pos: 'noun' },
  { pattern: 'latency', options: ['delay'], tier: 4, pos: 'noun' },
  { pattern: 'throughput', options: ['capacity'], tier: 4, pos: 'noun' },
  { pattern: 'request', options: ['call'], tier: 4, pos: 'noun' },
  { pattern: 'requests', options: ['calls'], tier: 4, pos: 'noun' },
  { pattern: 'response', options: ['reply'], tier: 4, pos: 'noun' },
  { pattern: 'server', options: ['host'], tier: 4, pos: 'noun' },
  { pattern: 'servers', options: ['hosts'], tier: 4, pos: 'noun' },
  { pattern: 'database', options: ['datastore'], tier: 4, pos: 'noun' },
  { pattern: 'query', options: ['lookup'], tier: 4, pos: 'noun' },
  { pattern: 'queries', options: ['lookups'], tier: 4, pos: 'noun' },
  { pattern: 'error', options: ['fault'], tier: 4, pos: 'noun' },
  { pattern: 'errors', options: ['faults'], tier: 4, pos: 'noun' },
  { pattern: 'failure', options: ['outage', 'fault'], tier: 4, pos: 'noun' },
  { pattern: 'packet', options: ['frame'], tier: 4, pos: 'noun' },
  { pattern: 'packets', options: ['frames'], tier: 4, pos: 'noun' },
  { pattern: 'thread', options: ['worker'], tier: 4, pos: 'noun' },
  { pattern: 'threads', options: ['workers'], tier: 4, pos: 'noun' },
  { pattern: 'node', options: ['peer', 'host'], tier: 4, pos: 'noun' },
  { pattern: 'nodes', options: ['peers', 'hosts'], tier: 4, pos: 'noun' },
  { pattern: 'payload', options: ['message', 'body'], tier: 4, pos: 'noun' },
  { pattern: 'configuration', options: ['setup'], tier: 4, pos: 'noun' },
  { pattern: 'deployment', options: ['rollout'], tier: 4, pos: 'noun' },
  { pattern: 'performance', options: ['speed'], tier: 4, pos: 'noun' },
  { pattern: 'metric', options: ['measure'], tier: 4, pos: 'noun' },
  { pattern: 'metrics', options: ['measures'], tier: 4, pos: 'noun' },
  { pattern: 'component', options: ['module'], tier: 4, pos: 'noun' },
  { pattern: 'components', options: ['modules'], tier: 4, pos: 'noun' },
  { pattern: 'study', options: ['investigation', 'analysis'], tier: 4, pos: 'noun' },
  { pattern: 'analysis', options: ['evaluation', 'review'], tier: 4, pos: 'noun' },
  { pattern: 'method', options: ['technique', 'procedure'], tier: 4, pos: 'noun' },
  { pattern: 'methods', options: ['techniques', 'procedures'], tier: 4, pos: 'noun' },
  { pattern: 'data', options: ['measurements', 'records'], tier: 4, pos: 'noun' },
  { pattern: 'results', options: ['findings'], tier: 4, pos: 'noun' },
  { pattern: 'result', options: ['finding'], tier: 4, pos: 'noun' },
  { pattern: 'findings', options: ['results'], tier: 4, pos: 'noun' },
  { pattern: 'evidence', options: ['proof'], tier: 4, pos: 'noun' },
  { pattern: 'factor', options: ['element', 'driver'], tier: 4, pos: 'noun' },
  { pattern: 'factors', options: ['elements', 'drivers'], tier: 4, pos: 'noun' },
  { pattern: 'effect', options: ['impact'], tier: 4, pos: 'noun' },
  { pattern: 'effects', options: ['impacts'], tier: 4, pos: 'noun' },
  { pattern: 'impact', options: ['effect'], tier: 4, pos: 'noun' },
  { pattern: 'period', options: ['span', 'window'], tier: 4, pos: 'noun' },
  { pattern: 'group', options: ['set'], tier: 4, pos: 'noun' },
  { pattern: 'groups', options: ['sets'], tier: 4, pos: 'noun' },
  { pattern: 'model', options: ['framework'], tier: 4, pos: 'noun' },
  { pattern: 'models', options: ['frameworks'], tier: 4, pos: 'noun' },
  { pattern: 'process', options: ['procedure', 'workflow'], tier: 4, pos: 'noun' },
  { pattern: 'step', options: ['stage'], tier: 4, pos: 'noun' },
  { pattern: 'steps', options: ['stages'], tier: 4, pos: 'noun' },
  { pattern: 'issue', options: ['problem', 'concern'], tier: 4, pos: 'noun' },
  { pattern: 'issues', options: ['problems', 'concerns'], tier: 4, pos: 'noun' },
  { pattern: 'problem', options: ['issue', 'challenge'], tier: 4, pos: 'noun' },
  { pattern: 'solution', options: ['fix', 'remedy'], tier: 4, pos: 'noun' },
  { pattern: 'benefit', options: ['advantage', 'gain'], tier: 4, pos: 'noun' },
  { pattern: 'benefits', options: ['advantages', 'gains'], tier: 4, pos: 'noun' },
  { pattern: 'cost', options: ['expense'], tier: 4, pos: 'noun' },
  { pattern: 'costs', options: ['expenses'], tier: 4, pos: 'noun' },
  { pattern: 'document', options: ['file', 'record'], tier: 4, pos: 'noun' },
  { pattern: 'documents', options: ['files', 'records'], tier: 4, pos: 'noun' },
  { pattern: 'record', options: ['entry', 'log'], tier: 4, pos: 'noun' },
  { pattern: 'records', options: ['entries', 'logs'], tier: 4, pos: 'noun' },
  { pattern: 'policy', options: ['guideline', 'rule'], tier: 4, pos: 'noun' },
  { pattern: 'requirement', options: ['condition', 'rule'], tier: 4, pos: 'noun' },
  { pattern: 'requirements', options: ['conditions', 'rules'], tier: 4, pos: 'noun' },
  { pattern: 'company', options: ['firm', 'business'], tier: 4, pos: 'noun' },
  { pattern: 'companies', options: ['firms', 'businesses'], tier: 4, pos: 'noun' },
  { pattern: 'customer', options: ['client', 'buyer'], tier: 4, pos: 'noun' },
  { pattern: 'customers', options: ['clients', 'buyers'], tier: 4, pos: 'noun' },
  { pattern: 'employee', options: ['worker', 'staff member'], tier: 4, pos: 'noun' },
  { pattern: 'employees', options: ['workers', 'staff'], tier: 4, pos: 'noun' },
]

// Strictly gender-locked, case-locked, and verb-order-safe German rules!
const DE_RULES: ReplacementRule[] = [
  // ---- Tier 1: Clichés, AI tells & case-locked functional phrases ----
  { pattern: 'in der sich rasant entwickelnden digitalen landschaft', options: ['im heutigen digitalen Alltag', 'in modernen Software-Projekten', 'heute'], tier: 1 },
  { pattern: 'zusammenfassend lässt sich sagen, dass', options: ['kurz gesagt:', 'insgesamt zeigt sich, dass'], tier: 1 },
  { pattern: 'es ist wichtig zu beachten, dass', options: ['wichtig ist, dass', 'in der Praxis gilt, dass', 'man sollte bedenken, dass'], tier: 1 },
  { pattern: 'darüber hinaus', options: ['außerdem', 'zudem', 'zusätzlich'], tier: 1 },
  { pattern: 'nichtsdestotrotz', options: ['trotzdem', 'dennoch', 'gleichwohl'], tier: 1 },
  { pattern: 'nicht nur', options: ['nicht bloß', 'nicht allein', 'nicht lediglich'], tier: 1 },
  { pattern: 'sondern auch', options: ['sondern ebenso', 'sondern zugleich'], tier: 1 },
  { pattern: 'maßgeblich', options: ['stark', 'entscheidend', 'spürbar'], tier: 1 },
  { pattern: 'nahtlos', options: ['direkt', 'reibungslos', 'ohne Umwege'], tier: 1 },
  { pattern: 'unterstreicht', options: ['zeigt', 'betont', 'bestätigt'], tier: 1 },
  { pattern: 'zweifellos', options: ['klar', 'offensichtlich', 'deutlich'], tier: 1 },
  { pattern: 'ganzheitlicher', options: ['vollständiger', 'durchdachter', 'umfassender'], tier: 1 },
  { pattern: 'ganzheitlichen', options: ['vollständigen', 'durchdachten', 'umfassenden'], tier: 1 },
  { pattern: 'ganzheitliche', options: ['vollständige', 'durchdachte', 'umfassende'], tier: 1 },
  { pattern: 'ganzheitliches', options: ['vollständiges', 'durchdachtes', 'umfassendes'], tier: 1 },
  { pattern: 'ganzheitlich', options: ['vollständig', 'durchdacht', 'umfassend'], tier: 1 },
  { pattern: 'facettenreiche', options: ['vielseitige', 'breite', 'differenzierte'], tier: 1 },
  { pattern: 'facettenreichen', options: ['vielseitigen', 'breiten', 'differenzierten'], tier: 1 },
  { pattern: 'facettenreich', options: ['vielseitig', 'breit', 'differenziert'], tier: 1 },
  // Case-locked German multi-word functional & structural phrases
  { pattern: 'im rahmen von', options: ['innerhalb von', 'bei'], tier: 1 },
  { pattern: 'im rahmen der', options: ['innerhalb der'], tier: 1 },
  { pattern: 'im rahmen des', options: ['innerhalb des'], tier: 1 },
  { pattern: 'in bezug auf', options: ['mit Blick auf', 'im Hinblick auf'], tier: 1 },
  { pattern: 'im hinblick auf', options: ['mit Blick auf', 'in Bezug auf'], tier: 1 },
  { pattern: 'aufgrund von', options: ['infolge von', 'wegen'], tier: 1 },
  { pattern: 'aufgrund der', options: ['wegen der', 'infolge der'], tier: 1 },
  { pattern: 'aufgrund des', options: ['wegen des', 'infolge des'], tier: 1 },
  { pattern: 'auf basis von', options: ['auf Grundlage von', 'anhand von'], tier: 1 },
  { pattern: 'auf grundlage von', options: ['auf Basis von', 'anhand von'], tier: 1 },
  { pattern: 'unter berücksichtigung von', options: ['unter Beachtung von', 'unter Einbeziehung von'], tier: 1 },
  { pattern: 'unter berücksichtigung der', options: ['unter Beachtung der', 'unter Einbeziehung der'], tier: 1 },
  { pattern: 'unter berücksichtigung des', options: ['unter Beachtung des', 'unter Einbeziehung des'], tier: 1 },
  { pattern: 'im vergleich zu', options: ['gegenüber', 'verglichen mit'], tier: 1 },
  { pattern: 'im gegensatz zu', options: ['im Unterschied zu'], tier: 1 },
  { pattern: 'mithilfe von', options: ['anhand von', 'mit Unterstützung von'], tier: 1 },
  { pattern: 'mit hilfe von', options: ['anhand von', 'mit Unterstützung von'], tier: 1 },
  { pattern: 'für den fall, dass', options: ['falls', 'sofern'], tier: 1 },
  { pattern: 'unter der voraussetzung, dass', options: ['sofern', 'vorausgesetzt, dass'], tier: 1 },
  { pattern: 'zur verfügung stellen', options: ['bereitstellen'], tier: 1 },
  { pattern: 'zur verfügung gestellt', options: ['bereitgestellt'], tier: 1 },
  { pattern: 'zur verfügung steht', options: ['bereitsteht'], tier: 1 },
  { pattern: 'zur verfügung stehen', options: ['bereitstehen'], tier: 1 },
  { pattern: 'in der regel', options: ['üblicherweise', 'meist'], tier: 1 },
  { pattern: 'auf diese weise', options: ['dadurch', 'so'], tier: 1 },
  { pattern: 'in erster linie', options: ['vorrangig', 'primär'], tier: 1 },
  { pattern: 'nach wie vor', options: ['weiterhin', 'unverändert'], tier: 1 },
  { pattern: 'zum beispiel', options: ['beispielsweise', 'etwa'], tier: 1 },
  { pattern: 'unter anderem', options: ['etwa', 'darunter'], tier: 1 },
  { pattern: 'im allgemeinen', options: ['generell', 'allgemein'], tier: 1 },
  { pattern: 'im wesentlichen', options: ['hauptsächlich', 'überwiegend'], tier: 1 },
  { pattern: 'ohne weiteres', options: ['problemlos', 'mühelos'], tier: 1 },

  // ---- Tier 2: Balanced lexical perturbations (strictly gender-locked & case-guarded!) ----
  { pattern: 'moderne', options: ['heutige', 'aktuelle', 'zeitgemäße'], tier: 2 },
  { pattern: 'modernen', options: ['heutigen', 'aktuellen', 'zeitgemäßen'], tier: 2 },
  { pattern: 'teams', options: ['Gruppen', 'Projektteams', 'Fachgruppen'], tier: 2, pos: 'noun' },
  { pattern: 'datenschutzfreundliche', options: ['datensparsame', 'private', 'sichere'], tier: 2 },
  { pattern: 'architektur', options: ['Struktur', 'Bauweise', 'Gestaltung'], tier: 2, pos: 'noun' }, // all die
  { pattern: 'stärken', options: ['aufbauen', 'fördern', 'festigen'], tier: 2, pos: 'non-noun' },
  { pattern: 'lokale', options: ['geräteeigene', 'offlinefähige', 'direkte'], tier: 2 },
  { pattern: 'lokalen', options: ['geräteeigenen', 'offlinefähigen', 'direkten'], tier: 2 },
  { pattern: 'arbeitsabläufe', options: ['Prozesse', 'Workflows', 'Routinen'], tier: 2, pos: 'noun' }, // all Pl
  { pattern: 'nutzen', options: ['einsetzen', 'verwenden', 'anwenden'], tier: 2, pos: 'non-noun' },
  { pattern: 'nutzt', options: ['verwendet', 'gebraucht'], tier: 2 },
  { pattern: 'direkte', options: ['unmittelbare', 'eigene'], tier: 2 },
  { pattern: 'verarbeitung', options: ['Berechnung', 'Ausführung', 'Bearbeitung'], tier: 2, pos: 'noun' }, // all die
  { pattern: 'wert', options: ['Nutzen', 'Vorteil', 'Stellenwert'], tier: 2, pos: 'noun' }, // all der
  { pattern: 'transparenter', options: ['offener', 'nachvollziehbarer', 'klarer'], tier: 2 },
  { pattern: 'transparente', options: ['offene', 'nachvollziehbare', 'klare'], tier: 2 },
  { pattern: 'transparenten', options: ['offenen', 'nachvollziehbaren', 'klaren'], tier: 2 },
  { pattern: 'systeme', options: ['Werkzeuge', 'Lösungen', 'Anwendungen'], tier: 2, pos: 'noun' }, // all Pl
  { pattern: 'ansatz', options: ['Weg', 'Ansatzpunkt', 'Baustein'], tier: 2, pos: 'noun' }, // all der
  { pattern: 'nachhaltiger', options: ['dauerhafter', 'bleibender', 'langfristiger'], tier: 2 },
  { pattern: 'wirkung', options: ['Auswirkung', 'Folge', 'Tragweite'], tier: 2, pos: 'noun' }, // all die
  { pattern: 'erfordert', options: ['braucht', 'verlangt', 'benötigt'], tier: 2 },
  { pattern: 'erfordern', options: ['brauchen', 'verlangen', 'benötigen'], tier: 2 },
  { pattern: 'umsetzung', options: ['Einführung', 'Realisierung', 'Praxis'], tier: 2, pos: 'noun' }, // all die
  { pattern: 'klare', options: ['eindeutige', 'feste', 'konkrete'], tier: 2 },
  { pattern: 'prioritäten', options: ['Schwerpunkte', 'Ziele', 'Maßstäbe'], tier: 2, pos: 'noun' }, // all Pl
  { pattern: 'sorgfältige', options: ['genaue', 'saubere', 'gründliche'], tier: 2 },
  { pattern: 'planung', options: ['Vorbereitung', 'Strukturierung', 'Abstimmung'], tier: 2, pos: 'noun' }, // all die
  { pattern: 'alltag', options: ['Regelbetrieb', 'Betrieb', 'Praxiseinsatz'], tier: 2, pos: 'noun' }, // all der
  { pattern: 'werkzeuge', options: ['Tools', 'Programme', 'Hilfsmittel'], tier: 2, pos: 'noun' }, // all Pl
  { pattern: 'schutz', options: ['Rückhalt', 'Schutzschirm', 'Erhalt'], tier: 2, pos: 'noun' }, // all der
  { pattern: 'sensibler', options: ['vertraulicher', 'privater', 'geschützter'], tier: 2 },
  { pattern: 'sensible', options: ['vertrauliche', 'private', 'geschützte'], tier: 2 },
  { pattern: 'sensiblen', options: ['vertraulichen', 'privaten', 'geschützten'], tier: 2 },
  { pattern: 'dokumente', options: ['Unterlagen', 'Dateien', 'Daten'], tier: 2, pos: 'noun' }, // all Pl
  { pattern: 'dokumenten', options: ['Unterlagen', 'Dateien', 'Daten'], tier: 2, pos: 'noun' }, // all Dat Pl
  { pattern: 'deutlich', options: ['klar', 'spürbar', 'eindeutig'], tier: 2 },
  { pattern: 'verbessern', options: ['steigern', 'stärken', 'optimieren'], tier: 2 },
  { pattern: 'verbessert', options: ['steigert', 'stärkt', 'optimiert'], tier: 2 },
  { pattern: 'anwendern', options: ['Nutzern', 'Menschen', 'Teams'], tier: 2, pos: 'noun' }, // all Dat Pl
  { pattern: 'volle', options: ['vollständige', 'direkte', 'eigene'], tier: 2 },
  { pattern: 'kontrolle', options: ['Hoheit', 'Steuerung', 'Übersicht'], tier: 2, pos: 'noun' }, // all die
  { pattern: 'eigenen', options: ['persönlichen', 'lokalen', 'privaten'], tier: 2 },
  { pattern: 'dateien', options: ['Dokumente', 'Daten', 'Unterlagen'], tier: 2, pos: 'noun' }, // all Pl
  { pattern: 'zurückgeben', options: ['sichern', 'überlassen', 'zurückbringen'], tier: 2 },
  // Case-locked general German phrases (legal, clinical, technical, everyday)
  { pattern: 'nach den gesetzlichen', options: ['gemäß den gesetzlichen'], tier: 2 },
  { pattern: 'geltend machen', options: ['einfordern', 'beanspruchen'], tier: 2 },
  { pattern: 'pro minute', options: ['je Minute'], tier: 2 },
  { pattern: 'pro sekunde', options: ['je Sekunde'], tier: 2 },
  { pattern: 'pro stunde', options: ['je Stunde'], tier: 2 },
  { pattern: 'pro tag', options: ['je Tag'], tier: 2 },
  { pattern: 'pro jahr', options: ['je Jahr'], tier: 2 },
  { pattern: 'bei patienten', options: ['bei Betroffenen', 'bei Erkrankten'], tier: 2 },
  { pattern: 'aus diesem grund', options: ['deshalb', 'daher'], tier: 2 },
  { pattern: 'zu diesem zweck', options: ['hierfür', 'dazu'], tier: 2 },
  { pattern: 'unter umständen', options: ['gegebenenfalls', 'eventuell'], tier: 2 },
  { pattern: 'ersetzt werden', options: ['ausgetauscht werden', 'abgelöst werden'], tier: 2 },
  { pattern: 'vermieden werden', options: ['verhindert werden', 'abgewendet werden'], tier: 2 },
  { pattern: 'ausgewertet werden', options: ['analysiert werden', 'geprüft werden'], tier: 2 },
  { pattern: 'kontrolliert werden', options: ['überprüft werden', 'überwacht werden'], tier: 2 },
  { pattern: 'protokolliert werden', options: ['aufgezeichnet werden', 'erfasst werden'], tier: 2 },

  // ---- Tier 3: Deep adverbs, connectors, inseparable verbs & inflected adjectives ----
  // Adverbs & syntax-safe connectors
  { pattern: 'jedoch', options: ['allerdings', 'indes'], tier: 3 },
  { pattern: 'allerdings', options: ['jedoch', 'indes'], tier: 3 },
  { pattern: 'daher', options: ['deshalb', 'darum', 'folglich'], tier: 3 },
  { pattern: 'deshalb', options: ['daher', 'darum', 'deswegen'], tier: 3 },
  { pattern: 'deswegen', options: ['deshalb', 'daher', 'darum'], tier: 3 },
  { pattern: 'somit', options: ['dadurch', 'damit', 'folglich'], tier: 3 },
  { pattern: 'außerdem', options: ['zudem', 'überdies', 'ferner'], tier: 3 },
  { pattern: 'zudem', options: ['außerdem', 'darüber hinaus', 'ferner'], tier: 3 },
  { pattern: 'trotzdem', options: ['dennoch', 'gleichwohl'], tier: 3 },
  { pattern: 'dennoch', options: ['trotzdem', 'gleichwohl'], tier: 3 },
  { pattern: 'hingegen', options: ['dagegen', 'demgegenüber'], tier: 3 },
  { pattern: 'insbesondere', options: ['vor allem', 'besonders', 'gerade'], tier: 3 },
  { pattern: 'grundsätzlich', options: ['prinzipiell', 'generell', 'im Kern'], tier: 3 },
  { pattern: 'derzeit', options: ['aktuell', 'momentan', 'gegenwärtig'], tier: 3 },
  { pattern: 'aktuell', options: ['derzeit', 'gegenwärtig', 'momentan'], tier: 3 },
  { pattern: 'bereits', options: ['schon'], tier: 3 },
  { pattern: 'stets', options: ['immer', 'durchweg'], tier: 3 },
  { pattern: 'häufig', options: ['oft', 'oftmals', 'vielfach'], tier: 3 },
  { pattern: 'oftmals', options: ['häufig', 'oft', 'vielfach'], tier: 3 },
  { pattern: 'beispielsweise', options: ['etwa', 'zum Beispiel'], tier: 3 },
  { pattern: 'gegebenenfalls', options: ['unter Umständen', 'allenfalls'], tier: 3 },
  { pattern: 'möglicherweise', options: ['eventuell', 'unter Umständen'], tier: 3 },
  { pattern: 'voraussichtlich', options: ['vermutlich', 'mutmaßlich'], tier: 3 },
  { pattern: 'erheblich', options: ['spürbar', 'beträchtlich', 'merklich'], tier: 3 },
  { pattern: 'wesentlich', options: ['entscheidend', 'zentral', 'maßgeblich'], tier: 3 },
  { pattern: 'vollständig', options: ['komplett', 'gänzlich', 'lückenlos'], tier: 3 },
  { pattern: 'teilweise', options: ['zum Teil', 'stellenweise'], tier: 3 },
  { pattern: 'überwiegend', options: ['größtenteils', 'mehrheitlich', 'vorwiegend'], tier: 3 },
  { pattern: 'ausschließlich', options: ['lediglich', 'allein', 'nur'], tier: 3 },
  { pattern: 'lediglich', options: ['nur', 'bloß', 'allein'], tier: 3 },
  { pattern: 'mindestens', options: ['wenigstens'], tier: 3 },
  { pattern: 'höchstens', options: ['maximal'], tier: 3 },
  { pattern: 'ungefähr', options: ['etwa', 'rund', 'circa'], tier: 3 },
  { pattern: 'sofort', options: ['umgehend', 'unverzüglich', 'direkt'], tier: 3 },
  { pattern: 'unverzüglich', options: ['umgehend', 'sofort'], tier: 3 },
  { pattern: 'regelmäßig', options: ['fortlaufend', 'laufend'], tier: 3 },
  { pattern: 'zusätzlich', options: ['ergänzend', 'weiterhin'], tier: 3 },
  { pattern: 'gleichzeitig', options: ['zugleich', 'parallel'], tier: 3 },
  { pattern: 'zunächst', options: ['anfangs', 'erst einmal'], tier: 3 },
  { pattern: 'anschließend', options: ['danach', 'daraufhin'], tier: 3 },
  { pattern: 'schließlich', options: ['letztlich', 'zuletzt'], tier: 3 },
  { pattern: 'bisher', options: ['bislang'], tier: 3 },
  { pattern: 'bislang', options: ['bisher'], tier: 3 },
  { pattern: 'zukünftig', options: ['künftig'], tier: 3 },
  { pattern: 'künftig', options: ['zukünftig'], tier: 3 },
  { pattern: 'ausdrücklich', options: ['explizit'], tier: 3 },
  { pattern: 'explizit', options: ['ausdrücklich'], tier: 3 },
  { pattern: 'unmittelbar', options: ['direkt'], tier: 3 },
  { pattern: 'sorgfältig', options: ['gründlich', 'gewissenhaft', 'genau'], tier: 3 },
  { pattern: 'zuverlässig', options: ['verlässlich'], tier: 3 },
  { pattern: 'effektiv', options: ['wirksam', 'praktisch'], tier: 3 },
  { pattern: 'effizient', options: ['schnell', 'sparsam', 'schlank'], tier: 3 },
  { pattern: 'ausreichend', options: ['hinreichend', 'genügend'], tier: 3 },
  { pattern: 'hinsichtlich', options: ['bezüglich'], tier: 3 }, // both Genitiv!
  { pattern: 'bezüglich', options: ['hinsichtlich'], tier: 3 }, // both Genitiv!
  // Exact-syntax subordinating conjunctions (verb-final -> verb-final)
  { pattern: 'obwohl', options: ['obgleich', 'wenngleich'], tier: 3 },
  { pattern: 'sofern', options: ['falls'], tier: 3 },
  { pattern: 'falls', options: ['sofern'], tier: 3 },
  { pattern: 'weshalb', options: ['weswegen'], tier: 3 },
  { pattern: 'weswegen', options: ['weshalb'], tier: 3 },
  // Everyday & narrative German phrases, adverbs & verbs (100% gender-, case- & syntax-safe!)
  { pattern: 'gestern morgen', options: ['am gestrigen Morgen'], tier: 3 },
  { pattern: 'am nachmittag', options: ['nachmittags'], tier: 3 },
  { pattern: 'am vormittag', options: ['vormittags'], tier: 3 },
  { pattern: 'am wochenende', options: ['an den Wochenenden', 'übers Wochenende'], tier: 3 },
  { pattern: 'nach hause fuhren', options: ['heimkehrten', 'zurückfuhren'], tier: 3 },
  { pattern: 'nach hause', options: ['heimwärts'], tier: 3 },
  { pattern: 'an den see', options: ['zum See'], tier: 3 },
  { pattern: 'am ufer', options: ['direkt am Ufer'], tier: 3 },
  { pattern: 'im dorf', options: ['im Ort'], tier: 3 },
  { pattern: 'spazieren gehen', options: ['wandern'], tier: 3 },
  { pattern: 'früh', options: ['zeitig'], tier: 3 },
  { pattern: 'schon', options: ['bereits'], tier: 3 },
  { pattern: 'ziemlich', options: ['recht', 'durchaus'], tier: 3 },
  { pattern: 'endlich', options: ['schließlich', 'nun'], tier: 3 },
  { pattern: 'danach', options: ['anschließend', 'daraufhin'], tier: 3 },
  { pattern: 'entspannt', options: ['gelassen', 'ruhig'], tier: 3 },
  { pattern: 'manchmal', options: ['gelegentlich', 'bisweilen'], tier: 3 },
  { pattern: 'gelegentlich', options: ['manchmal', 'bisweilen'], tier: 3 },
  { pattern: 'meistens', options: ['meist', 'zumeist'], tier: 3 },
  { pattern: 'vielleicht', options: ['möglicherweise', 'eventuell'], tier: 3 },
  { pattern: 'wahrscheinlich', options: ['vermutlich'], tier: 3 },
  { pattern: 'angekündigt', options: ['vorhergesagt', 'gemeldet'], tier: 3 },
  { pattern: 'fanden', options: ['entdeckten'], tier: 3 },
  { pattern: 'kauften', options: ['holten', 'besorgten'], tier: 3 },
  { pattern: 'kaufte', options: ['holte', 'besorgte'], tier: 3 },
  { pattern: 'bekamen', options: ['erhielten'], tier: 3 },
  { pattern: 'fuhren', options: ['reisten'], tier: 3 },
  { pattern: 'begannen', options: ['starteten'], tier: 3 },
  { pattern: 'begann', options: ['startete'], tier: 3 },
  { pattern: 'viele', options: ['zahlreiche', 'etliche'], tier: 3 },
  { pattern: 'vielen', options: ['zahlreichen', 'etlichen'], tier: 3 },
  { pattern: 'einige', options: ['mehrere', 'etliche'], tier: 3 },
  { pattern: 'einigen', options: ['mehreren', 'etlichen'], tier: 3 },
  { pattern: 'mehrere', options: ['etliche', 'verschiedene'], tier: 3 },
  { pattern: 'mehreren', options: ['etlichen', 'verschiedenen'], tier: 3 },
  { pattern: 'alle', options: ['sämtliche'], tier: 3 },
  { pattern: 'allen', options: ['sämtlichen'], tier: 3 },
  { pattern: 'aller', options: ['sämtlicher'], tier: 3 },
  // Broad domain-general German adverbs & syntax-safe connectors
  { pattern: 'dadurch', options: ['hierdurch', 'damit'], tier: 3 },
  { pattern: 'exakt', options: ['genau', 'präzise'], tier: 3 },
  { pattern: 'zeitnah', options: ['rasch', 'zügig'], tier: 3 },
  { pattern: 'schrittweise', options: ['stufenweise', 'sukzessive'], tier: 3 },
  { pattern: 'frühzeitig', options: ['rechtzeitig'], tier: 3 },
  { pattern: 'engmaschig', options: ['fortlaufend', 'sorgfältig'], tier: 3 },
  { pattern: 'typischerweise', options: ['üblicherweise', 'regelmäßig'], tier: 3 },
  { pattern: 'unbeschränkt', options: ['uneingeschränkt', 'vollumfänglich'], tier: 3 },
  { pattern: 'schuldhaft', options: ['pflichtwidrig'], tier: 3 },
  { pattern: 'strukturiert', options: ['systematisch', 'geordnet'], tier: 3 },
  { pattern: 'individuell', options: ['persönlich', 'jeweils'], tier: 3 },
  { pattern: 'unmöglich', options: ['ausgeschlossen'], tier: 3 },
  { pattern: 'dauerhaft', options: ['langfristig', 'anhaltend'], tier: 3 },
  { pattern: 'ständig', options: ['laufend', 'fortwährend'], tier: 3 },
  { pattern: 'ebenso', options: ['gleichfalls', 'genauso'], tier: 3 },
  { pattern: 'ebenfalls', options: ['ebenso', 'gleichfalls'], tier: 3 },
  { pattern: 'insgesamt', options: ['im Ganzen'], tier: 3 },
  ...expandDeAdj('ruhig', ['still', 'friedlich'], 3),
  // Exact-conjugation single-word inseparable German verbs (safe in BOTH V2 and V-final!)
  { pattern: 'zeigt', options: ['belegt', 'verdeutlicht'], tier: 3 },
  { pattern: 'zeigen', options: ['belegen', 'verdeutlichen'], tier: 3 },
  { pattern: 'zeigte', options: ['belegte', 'verdeutlichte'], tier: 3 },
  { pattern: 'zeigten', options: ['belegten', 'verdeutlichten'], tier: 3 },
  { pattern: 'ermöglicht', options: ['erlaubt'], tier: 3 },
  { pattern: 'ermöglichen', options: ['erlauben'], tier: 3 },
  { pattern: 'benötigt', options: ['braucht', 'erfordert', 'verlangt'], tier: 3 },
  { pattern: 'benötigen', options: ['brauchen', 'erfordern', 'verlangen'], tier: 3 },
  { pattern: 'enthält', options: ['umfasst', 'beinhaltet'], tier: 3 },
  { pattern: 'umfasst', options: ['enthält', 'beinhaltet'], tier: 3 },
  { pattern: 'umfassen', options: ['enthalten', 'beinhalten'], tier: 3 },
  { pattern: 'bietet', options: ['liefert', 'gewährt', 'eröffnet'], tier: 3 },
  { pattern: 'bieten', options: ['liefern', 'gewähren', 'eröffnen'], tier: 3 },
  { pattern: 'verwendet', options: ['benutzt', 'gebraucht'], tier: 3 },
  { pattern: 'verwenden', options: ['nutzen', 'gebrauchen'], tier: 3 },
  { pattern: 'erhält', options: ['bekommt', 'empfängt'], tier: 3 },
  { pattern: 'erstellt', options: ['erzeugt', 'generiert'], tier: 3 },
  { pattern: 'erstellen', options: ['erzeugen', 'generieren'], tier: 3 },
  { pattern: 'erzeugt', options: ['generiert', 'produziert'], tier: 3 },
  { pattern: 'erzeugen', options: ['generieren', 'produzieren'], tier: 3 },
  { pattern: 'prüft', options: ['kontrolliert', 'überprüft', 'untersucht'], tier: 3 },
  { pattern: 'prüfen', options: ['kontrollieren', 'überprüfen', 'untersuchen'], tier: 3 },
  { pattern: 'überprüft', options: ['kontrolliert', 'verifiziert'], tier: 3 },
  { pattern: 'überprüfen', options: ['prüfen', 'kontrollieren', 'verifizieren'], tier: 3 },
  { pattern: 'validiert', options: ['überprüft', 'kontrolliert'], tier: 3 },
  { pattern: 'validieren', options: ['prüfen', 'überprüfen'], tier: 3 },
  { pattern: 'kontrollieren', options: ['überprüfen', 'überwachen'], tier: 3 },
  { pattern: 'überschreitet', options: ['übersteigt'], tier: 3 },
  { pattern: 'überschreiten', options: ['übersteigen'], tier: 3 },
  { pattern: 'antwortet', options: ['reagiert'], tier: 3 },
  { pattern: 'antworten', options: ['reagieren'], tier: 3, pos: 'non-noun' },
  { pattern: 'beruhen', options: ['basieren', 'gründen'], tier: 3 },
  { pattern: 'beruht', options: ['basiert', 'gründet'], tier: 3 },
  { pattern: 'verlangen', options: ['fordern', 'beanspruchen'], tier: 3, pos: 'non-noun' },
  { pattern: 'verlangt', options: ['erfordert', 'beansprucht'], tier: 3 },
  { pattern: 'unterbleibt', options: ['entfällt'], tier: 3 },
  { pattern: 'anzuzeigen', options: ['zu melden', 'mitzuteilen'], tier: 3 },
  { pattern: 'begrenzt', options: ['beschränkt', 'limitiert'], tier: 3 },
  { pattern: 'abgesetzt', options: ['beendet', 'gestoppt'], tier: 3 },
  { pattern: 'protokolliert', options: ['erfasst', 'aufgezeichnet'], tier: 3, pos: 'participle' },
  { pattern: 'reduziert', options: ['verringert', 'minimiert'], tier: 3 },
  { pattern: 'reduzieren', options: ['senken', 'verringern', 'mindern'], tier: 3 },
  { pattern: 'verringert', options: ['reduziert', 'minimiert'], tier: 3 },
  { pattern: 'verringern', options: ['senken', 'mindern', 'reduzieren'], tier: 3 },
  { pattern: 'erhöht', options: ['verstärkt'], tier: 3 },
  { pattern: 'erhöhen', options: ['steigern', 'verstärken'], tier: 3 },
  { pattern: 'verhindert', options: ['blockiert'], tier: 3 },
  { pattern: 'verhindern', options: ['unterbinden', 'vermeiden'], tier: 3 },
  { pattern: 'vermeidet', options: ['umgeht', 'verhindert', 'unterbindet'], tier: 3 },
  { pattern: 'vermeiden', options: ['umgehen', 'verhindern', 'unterbinden'], tier: 3 },
  { pattern: 'schützt', options: ['bewahrt', 'sichert', 'wahrt'], tier: 3 },
  { pattern: 'schützen', options: ['bewahren', 'sichern', 'wahren'], tier: 3 },
  { pattern: 'gewährleistet', options: ['garantiert'], tier: 3 },
  { pattern: 'gewährleisten', options: ['garantieren', 'sichern'], tier: 3 },
  { pattern: 'bestimmt', options: ['definiert', 'ermittelt'], tier: 3 },
  { pattern: 'bestimmen', options: ['definieren', 'ermitteln', 'regeln'], tier: 3 },
  { pattern: 'beschreibt', options: ['erläutert', 'schildert'], tier: 3 },
  { pattern: 'beschreiben', options: ['erläutern', 'schildern'], tier: 3 },
  { pattern: 'erklärt', options: ['erläutert', 'begründet'], tier: 3 },
  { pattern: 'erklären', options: ['erläutern', 'begründen'], tier: 3 },
  { pattern: 'unterstützt', options: ['begleitet'], tier: 3 },
  { pattern: 'unterstützen', options: ['fördern', 'begleiten', 'stärken'], tier: 3 },
  { pattern: 'verarbeitet', options: ['bearbeitet', 'behandelt'], tier: 3 },
  { pattern: 'verarbeiten', options: ['bearbeiten', 'behandeln'], tier: 3 },
  { pattern: 'speichert', options: ['sichert', 'hinterlegt', 'archiviert'], tier: 3 },
  { pattern: 'speichern', options: ['sichern', 'hinterlegen', 'archivieren'], tier: 3 },
  { pattern: 'überträgt', options: ['sendet', 'übermittelt'], tier: 3 },
  { pattern: 'übermittelt', options: ['versendet'], tier: 3 },
  { pattern: 'übermitteln', options: ['senden', 'übertragen'], tier: 3 },
  { pattern: 'entfernt', options: ['beseitigt'], tier: 3 },
  { pattern: 'entfernen', options: ['löschen', 'beseitigen'], tier: 3 },
  { pattern: 'verändert', options: ['modifiziert'], tier: 3 },
  { pattern: 'verändern', options: ['wandeln', 'modifizieren'], tier: 3 },
  { pattern: 'erkennt', options: ['identifiziert', 'entdeckt'], tier: 3 },
  { pattern: 'erkennen', options: ['identifizieren', 'entdecken'], tier: 3 },
  { pattern: 'erfasst', options: ['registriert', 'dokumentiert', 'ermittelt'], tier: 3 },
  { pattern: 'erfassen', options: ['registrieren', 'dokumentieren', 'ermitteln'], tier: 3 },
  { pattern: 'bewertet', options: ['beurteilt', 'analysiert'], tier: 3 },
  { pattern: 'bewerten', options: ['beurteilen', 'prüfen'], tier: 3 },
  { pattern: 'analysiert', options: ['untersucht', 'bewertet'], tier: 3 },
  { pattern: 'analysieren', options: ['untersuchen', 'prüfen'], tier: 3 },
  { pattern: 'untersucht', options: ['analysiert', 'bewertet'], tier: 3 },
  { pattern: 'untersuchen', options: ['prüfen', 'analysieren'], tier: 3 },
  { pattern: 'dokumentiert', options: ['protokolliert', 'erfasst', 'verzeichnet'], tier: 3 },
  { pattern: 'dokumentieren', options: ['protokollieren', 'erfassen', 'verzeichnen'], tier: 3 },
  // Inflected regular adjectives (exact inflection agreement!)
  ...expandDeAdj('wichtig', ['zentral', 'wesentlich', 'bedeutsam'], 3),
  ...expandDeAdj('wesentlich', ['zentral', 'maßgeblich', 'tragend'], 3),
  ...expandDeAdj('gesetzlich', ['rechtlich', 'geltend'], 3),
  ...expandDeAdj('vorhersehbar', ['absehbar', 'erwartbar'], 3),
  ...expandDeAdj('erkennbar', ['offensichtlich', 'sichtbar'], 3),
  ...expandDeAdj('eingehend', ['ankommend', 'eintreffend'], 3),
  ...expandDeAdj('abgelaufen', ['verfallen', 'ungültig'], 3),
  ...expandDeAdj('fehlgeschlagen', ['gescheitert', 'misslungen'], 3),
  ...expandDeAdj('wiederholt', ['mehrfach', 'erneut'], 3),
  ...expandDeAdj('chronisch', ['dauerhaft', 'anhaltend'], 3),
  ...expandDeAdj('reduziert', ['vermindert', 'verringert'], 3),
  ...expandDeAdj('persistierend', ['anhaltend', 'fortbestehend'], 3),
  ...expandDeAdj('automatisch', ['selbsttätig', 'eigenständig'], 3),
  ...expandDeAdj('erforderlich', ['notwendig', 'nötig'], 3),
  ...expandDeAdj('notwendig', ['erforderlich', 'nötig'], 3),
  ...expandDeAdj('erheblich', ['beträchtlich', 'spürbar', 'merklich'], 3),
  ...expandDeAdj('zusätzlich', ['ergänzend', 'weiterführend'], 3),
  ...expandDeAdj('relevant', ['maßgeblich', 'einschlägig', 'bedeutsam'], 3),
  ...expandDeAdj('geeignet', ['passend', 'zweckmäßig'], 3),
  ...expandDeAdj('angemessen', ['passend', 'vertretbar'], 3),
  ...expandDeAdj('vollständig', ['komplett', 'lückenlos', 'umfassend'], 3),
  ...expandDeAdj('eindeutig', ['klar', 'unmissverständlich', 'zweifelsfrei'], 3),
  ...expandDeAdj('zuverlässig', ['verlässlich', 'belastbar'], 3),
  ...expandDeAdj('bestehend', ['vorhanden', 'etabliert', 'geltend'], 3),
  ...expandDeAdj('vorhanden', ['bestehend', 'verfügbar'], 3),
  ...expandDeAdj('verfügbar', ['bereitstehend', 'nutzbar', 'zugänglich'], 3),
  ...expandDeAdj('entscheidend', ['maßgeblich', 'wesentlich'], 3),
  ...expandDeAdj('schwerwiegend', ['gravierend', 'ernsthaft', 'erheblich'], 3),
  ...expandDeAdj('umfangreich', ['weitreichend', 'umfassend'], 3),
  ...expandDeAdj('spezifisch', ['konkret', 'gezielt', 'bestimmt'], 3),
  ...expandDeAdj('allgemein', ['generell', 'grundlegend'], 3),
  ...expandDeAdj('verschieden', ['unterschiedlich'], 3),
  ...expandDeAdj('unterschiedlich', ['verschieden', 'abweichend'], 3),
  ...expandDeAdj('ähnlich', ['vergleichbar', 'gleichartig'], 3),
  ...expandDeAdj('möglich', ['denkbar', 'machbar'], 3),
  ...expandDeAdj('typisch', ['üblich', 'gängig'], 3),
  ...expandDeAdj('üblich', ['gängig', 'gebräuchlich'], 3),
  ...expandDeAdj('verbindlich', ['bindend', 'feststehend'], 3),
  ...expandDeAdj('gültig', ['wirksam', 'geltend'], 3),
  ...expandDeAdj('gering', ['niedrig', 'begrenzt'], 3),
  ...expandDeAdj('schnell', ['rasch', 'zügig'], 3),

  // ---- Tier 4: Surviving-Island Breaker Lexicon (strictly gender-locked & syntax-safe!) ----
  { pattern: 'sowie', options: ['und auch', 'und'], tier: 4 },
  { pattern: 'beziehungsweise', options: ['oder', 'bzw.'], tier: 4 },
  { pattern: 'weil', options: ['da'], tier: 4 },
  // Gender-locked nouns (EVERY option strictly matches exact grammatical gender & number!)
  { pattern: 'vereinbarung', options: ['Abmachung', 'Regelung'], tier: 4 }, // die
  { pattern: 'regelung', options: ['Bestimmung', 'Vorschrift'], tier: 4 }, // die
  { pattern: 'vorschrift', options: ['Bestimmung', 'Regelung'], tier: 4 }, // die
  { pattern: 'pflicht', options: ['Verpflichtung', 'Obliegenheit'], tier: 4 }, // die
  { pattern: 'pflichten', options: ['Verpflichtungen', 'Aufgaben'], tier: 4 }, // Pl
  { pattern: 'verpflichtung', options: ['Pflicht', 'Bindung'], tier: 4 }, // die
  { pattern: 'haftung', options: ['Verantwortlichkeit', 'Einstandspflicht'], tier: 4 }, // die
  { pattern: 'frist', options: ['Zeitspanne', 'Laufzeit'], tier: 4 }, // die
  { pattern: 'kündigung', options: ['Beendigung', 'Auflösung'], tier: 4 }, // die
  { pattern: 'zustimmung', options: ['Einwilligung', 'Freigabe'], tier: 4 }, // die
  { pattern: 'einwilligung', options: ['Zustimmung', 'Genehmigung'], tier: 4 }, // die
  { pattern: 'mitteilung', options: ['Benachrichtigung', 'Nachricht'], tier: 4 }, // die
  { pattern: 'partei', options: ['Vertragspartei', 'Seite'], tier: 4 }, // die
  { pattern: 'parteien', options: ['Seiten', 'Vertragsparteien'], tier: 4 }, // Pl (identical in all cases!)
  { pattern: 'schaden', options: ['Verlust', 'Nachteil'], tier: 4 }, // der
  { pattern: 'verstoß', options: ['Regelbruch', 'Rechtsverstoß'], tier: 4 }, // der
  { pattern: 'änderung', options: ['Anpassung', 'Ergänzung'], tier: 4 }, // die
  { pattern: 'änderungen', options: ['Anpassungen', 'Korrekturen'], tier: 4 }, // Pl
  { pattern: 'klausel', options: ['Bestimmung', 'Passage'], tier: 4 }, // die
  { pattern: 'voraussetzung', options: ['Bedingung', 'Anforderung'], tier: 4 }, // die
  { pattern: 'bedingung', options: ['Voraussetzung', 'Vorgabe'], tier: 4 }, // die
  { pattern: 'bedingungen', options: ['Voraussetzungen', 'Vorgaben'], tier: 4 }, // Pl
  { pattern: 'behandlung', options: ['Therapie'], tier: 4 }, // die
  { pattern: 'therapie', options: ['Behandlung', 'Maßnahme'], tier: 4 }, // die
  { pattern: 'bestimmungen', options: ['Vorschriften', 'Regelungen'], tier: 4 }, // Pl
  { pattern: 'schäden', options: ['Verluste', 'Nachteile'], tier: 4 }, // Pl
  { pattern: 'mängel', options: ['Fehler', 'Defekte'], tier: 4 }, // Pl
  { pattern: 'verletzung', options: ['Missachtung', 'Übertretung'], tier: 4 }, // die
  { pattern: 'vertragspflichten', options: ['Vertragsbindungen', 'Hauptpflichten'], tier: 4 }, // Pl
  { pattern: 'pflichtverletzung', options: ['Pflichtwidrigkeit'], tier: 4 }, // die
  { pattern: 'anzeige', options: ['Meldung', 'Mitteilung'], tier: 4 }, // die
  { pattern: 'abhilfe', options: ['Behebung', 'Beseitigung'], tier: 4 }, // die
  { pattern: 'zugriffe', options: ['Abrufe', 'Zugriffsversuche'], tier: 4 }, // Pl
  { pattern: 'anomalien', options: ['Auffälligkeiten', 'Abweichungen'], tier: 4 }, // Pl
  { pattern: 'fehlversuchen', options: ['Fehlzugriffen', 'Fehlschlägen'], tier: 4 }, // Dat Pl
  { pattern: 'endpunkt', options: ['Zielpunkt', 'Schnittstellenpunkt'], tier: 4 }, // der
  { pattern: 'dosissteigerung', options: ['Dosiserhöhung'], tier: 4 }, // die
  { pattern: 'basistherapie', options: ['Grundtherapie', 'Standardtherapie'], tier: 4 }, // die
  { pattern: 'zieldosis', options: ['Zieldosierung'], tier: 4 }, // die
  { pattern: 'blutdruck', options: ['Blutdruckwert'], tier: 4 }, // der
  { pattern: 'reizhusten', options: ['Hustenreiz'], tier: 4 }, // der
  { pattern: 'token', options: ['Zugangstoken'], tier: 4 }, // Pl/Sg
  { pattern: 'statuscode', options: ['Antwortcode', 'HTTP-Code'], tier: 4 }, // der
  { pattern: 'schlüsselcache', options: ['Schlüsselspeicher'], tier: 4 }, // der
  { pattern: 'studie', options: ['Untersuchung', 'Erhebung'], tier: 4 }, // die
  { pattern: 'untersuchung', options: ['Prüfung', 'Analyse'], tier: 4 }, // die
  { pattern: 'untersuchungen', options: ['Prüfungen', 'Analysen'], tier: 4 }, // Pl
  { pattern: 'dosierung', options: ['Dosis', 'Gabe'], tier: 4 }, // die
  { pattern: 'dosis', options: ['Dosierung', 'Menge'], tier: 4 }, // die
  { pattern: 'nebenwirkungen', options: ['Begleiterscheinungen', 'Folgeerscheinungen'], tier: 4 }, // Pl
  { pattern: 'symptome', options: ['Beschwerden', 'Anzeichen'], tier: 4 }, // Pl
  { pattern: 'diagnose', options: ['Feststellung', 'Befundung'], tier: 4 }, // die
  { pattern: 'befund', options: ['Nachweis', 'Status'], tier: 4 }, // der
  { pattern: 'verlauf', options: ['Fortschritt', 'Gang'], tier: 4 }, // der
  { pattern: 'überwachung', options: ['Kontrolle', 'Beobachtung'], tier: 4 }, // die
  { pattern: 'gruppe', options: ['Kohorte', 'Teilgruppe'], tier: 4 }, // die
  { pattern: 'ergebnis', options: ['Resultat'], tier: 4 }, // das
  { pattern: 'ergebnisse', options: ['Resultate', 'Befunde'], tier: 4 }, // Pl
  { pattern: 'ergebnissen', options: ['Resultaten', 'Befunden'], tier: 4 }, // Dat Pl
  { pattern: 'wirksamkeit', options: ['Effektivität', 'Wirkungskraft'], tier: 4 }, // die
  { pattern: 'entwicklung', options: ['Veränderung', 'Tendenz'], tier: 4 }, // die
  { pattern: 'verbesserung', options: ['Steigerung', 'Besserung'], tier: 4 }, // die
  { pattern: 'anwendung', options: ['Applikation', 'Software'], tier: 4 }, // die
  { pattern: 'anwendungen', options: ['Programme', 'Applikationen'], tier: 4 }, // Pl
  { pattern: 'anfrage', options: ['Abfrage', 'Anforderung'], tier: 4 }, // die
  { pattern: 'anfragen', options: ['Abfragen', 'Aufrufe'], tier: 4 }, // Pl
  { pattern: 'antwort', options: ['Rückmeldung', 'Reaktion'], tier: 4 }, // die
  { pattern: 'verbindung', options: ['Leitung', 'Kopplung'], tier: 4 }, // die
  { pattern: 'verzögerung', options: ['Latenz', 'Wartezeit'], tier: 4 }, // die
  { pattern: 'latenz', options: ['Verzögerung', 'Antwortzeit'], tier: 4 }, // die
  { pattern: 'sicherheit', options: ['Absicherung', 'Schutzfunktion'], tier: 4 }, // die
  { pattern: 'verschlüsselung', options: ['Chiffrierung', 'Kodierung'], tier: 4 }, // die
  { pattern: 'berechtigung', options: ['Freigabe', 'Erlaubnis'], tier: 4 }, // die
  { pattern: 'berechtigungen', options: ['Rechte', 'Freigaben'], tier: 4 }, // Pl
  { pattern: 'konfiguration', options: ['Einstellung', 'Einrichtung'], tier: 4 }, // die
  { pattern: 'schnittstelle', options: ['Anbindung', 'Verbindung'], tier: 4 }, // die
  { pattern: 'komponente', options: ['Einheit', 'Teileinheit'], tier: 4 }, // die
  { pattern: 'komponenten', options: ['Module', 'Bausteine'], tier: 4 }, // Pl
  { pattern: 'leistung', options: ['Kapazität', 'Effizienz'], tier: 4 }, // die
  { pattern: 'speicherung', options: ['Ablage', 'Sicherung'], tier: 4 }, // die
  { pattern: 'übertragung', options: ['Übermittlung', 'Weiterleitung'], tier: 4 }, // die
  { pattern: 'ausführung', options: ['Abarbeitung', 'Durchführung'], tier: 4 }, // die
  { pattern: 'prüfung', options: ['Kontrolle', 'Überprüfung'], tier: 4 }, // die
  { pattern: 'ausfall', options: ['Stillstand', 'Abbruch'], tier: 4 }, // der
  { pattern: 'zugriff', options: ['Zugang', 'Abruf'], tier: 4 }, // der
  { pattern: 'prozess', options: ['Ablauf', 'Vorgang'], tier: 4 }, // der
  { pattern: 'prozesse', options: ['Abläufe', 'Vorgänge'], tier: 4 }, // Pl
  { pattern: 'prozessen', options: ['Abläufen', 'Vorgängen'], tier: 4 }, // Dat Pl
  { pattern: 'daten', options: ['Informationen', 'Angaben'], tier: 4 }, // Pl
  { pattern: 'informationen', options: ['Angaben', 'Details'], tier: 4 }, // Pl
  { pattern: 'methode', options: ['Technik', 'Vorgehensweise'], tier: 4 }, // die
  { pattern: 'methoden', options: ['Techniken', 'Verfahren'], tier: 4 }, // Pl
  { pattern: 'lösung', options: ['Option', 'Antwort'], tier: 4 }, // die
  { pattern: 'lösungen', options: ['Optionen', 'Ansätze'], tier: 4 }, // Pl
  { pattern: 'struktur', options: ['Gliederung', 'Ordnung'], tier: 4 }, // die
  { pattern: 'grundlage', options: ['Basis', 'Ausgangsbasis'], tier: 4 }, // die
  { pattern: 'basis', options: ['Grundlage', 'Ausgangsbasis'], tier: 4 }, // die
  { pattern: 'aufgabe', options: ['Tätigkeit', 'Funktion'], tier: 4 }, // die
  { pattern: 'aufgaben', options: ['Tätigkeiten', 'Pflichten'], tier: 4 }, // Pl
  { pattern: 'ziel', options: ['Vorhaben', 'Endziel'], tier: 4 }, // das
  { pattern: 'ziele', options: ['Vorhaben', 'Vorgaben'], tier: 4 }, // Pl
  { pattern: 'problem', options: ['Hindernis', 'Hemmnis'], tier: 4 }, // das
  { pattern: 'probleme', options: ['Schwierigkeiten', 'Hindernisse'], tier: 4 }, // Pl
  { pattern: 'risiko', options: ['Wagnis'], tier: 4 }, // das
  { pattern: 'risiken', options: ['Gefahren', 'Unsicherheiten'], tier: 4 }, // Pl
  { pattern: 'vorteil', options: ['Nutzen', 'Gewinn'], tier: 4 }, // der
  { pattern: 'vorteile', options: ['Vorzüge', 'Pluspunkte'], tier: 4 }, // Pl
  { pattern: 'nachteil', options: ['Mangel', 'Schwachpunkt'], tier: 4 }, // der
  { pattern: 'nachteile', options: ['Schwächen', 'Einbußen'], tier: 4 }, // Pl
  { pattern: 'kosten', options: ['Ausgaben', 'Aufwendungen'], tier: 4 }, // Pl
  { pattern: 'menge', options: ['Anzahl', 'Summe'], tier: 4 }, // die
  { pattern: 'anzahl', options: ['Zahl', 'Menge'], tier: 4 }, // die
  { pattern: 'dauer', options: ['Zeitspanne', 'Länge'], tier: 4 }, // die
  { pattern: 'zeitraum', options: ['Abschnitt', 'Zeitabschnitt'], tier: 4 }, // der
  { pattern: 'bereich', options: ['Sektor', 'Abschnitt'], tier: 4 }, // der
  { pattern: 'bereiche', options: ['Sektoren', 'Felder'], tier: 4 }, // Pl
  { pattern: 'bereichen', options: ['Sektoren', 'Feldern'], tier: 4 }, // Dat Pl
  { pattern: 'phase', options: ['Stufe', 'Etappe'], tier: 4 }, // die
  { pattern: 'schritt', options: ['Arbeitsschritt', 'Teilschritt'], tier: 4 }, // der
  { pattern: 'schritte', options: ['Etappen', 'Maßnahmen'], tier: 4 }, // Pl
  { pattern: 'maßnahme', options: ['Vorkehrung', 'Aktion'], tier: 4 }, // die
  { pattern: 'maßnahmen', options: ['Vorkehrungen', 'Schritte'], tier: 4 }, // Pl
  { pattern: 'ursache', options: ['Quelle', 'Wurzel'], tier: 4 }, // die
  { pattern: 'folge', options: ['Konsequenz', 'Auswirkung'], tier: 4 }, // die
  { pattern: 'folgen', options: ['Konsequenzen', 'Auswirkungen'], tier: 4 }, // Pl
  { pattern: 'qualität', options: ['Güte', 'Beschaffenheit'], tier: 4 }, // die
  { pattern: 'nutzung', options: ['Verwendung', 'Anwendung'], tier: 4 }, // die
  { pattern: 'verwendung', options: ['Nutzung', 'Anwendung'], tier: 4 }, // die
  { pattern: 'durchführung', options: ['Ausführung', 'Abwicklung'], tier: 4 }, // die
  { pattern: 'auswertung', options: ['Analyse', 'Beurteilung'], tier: 4 }, // die
  { pattern: 'bewertung', options: ['Beurteilung', 'Einschätzung'], tier: 4 }, // die
  { pattern: 'entscheidung', options: ['Festlegung', 'Wahl'], tier: 4 }, // die
  { pattern: 'anforderung', options: ['Vorgabe', 'Bedingung'], tier: 4 }, // die
  { pattern: 'anforderungen', options: ['Vorgaben', 'Kriterien'], tier: 4 }, // Pl
  { pattern: 'richtlinie', options: ['Vorgabe', 'Leitlinie'], tier: 4 }, // die
  { pattern: 'richtlinien', options: ['Vorgaben', 'Leitlinien'], tier: 4 }, // Pl
  { pattern: 'dokumentation', options: ['Aufzeichnung', 'Protokollierung'], tier: 4 }, // die
  { pattern: 'nutzern', options: ['Anwendern'], tier: 4 }, // Dat Pl
  { pattern: 'mitarbeitenden', options: ['Beschäftigten'], tier: 4 }, // Dat/Gen Pl
  { pattern: 'menschen', options: ['Leute', 'Personen'], tier: 4 }, // Pl
  { pattern: 'personen', options: ['Menschen', 'Leute'], tier: 4 }, // Pl
  { pattern: 'weg', options: ['Pfad'], tier: 4 }, // der
  { pattern: 'parkplatz', options: ['Stellplatz'], tier: 4 }, // der
  { pattern: 'wetterbericht', options: ['Wetterdienst'], tier: 4 }, // der
  { pattern: 'bäckerei', options: ['Backstube'], tier: 4 }, // die
  { pattern: 'voll', options: ['belegt', 'überfüllt'], tier: 4 },
]

interface CompiledWordRule {
  options: string[]
  tier: 1 | 2 | 3 | 4
  pos?: RulePos
}

interface CompiledRuleSet {
  phraseRules: Array<{ re: RegExp; options: string[]; tier: 1 | 2 | 3 }>
  wordRules: Map<string, CompiledWordRule[]>
  islandWordMap: Map<string, CompiledWordRule[]>
}

function inferDefaultPos(rule: ReplacementRule, locale: Locale): RulePos | undefined {
  if (rule.pos) return rule.pos
  if (locale === 'de' && rule.options.length > 0 && rule.options.every((o) => /^[A-ZÄÖÜ]/.test(o))) {
    return 'noun'
  }
  return undefined
}

function compileRuleSet(rules: ReplacementRule[], locale: Locale): CompiledRuleSet {
  const phraseRules: Array<{ re: RegExp; options: string[]; tier: 1 | 2 | 3 }> = []
  const wordRules = new Map<string, CompiledWordRule[]>()
  const islandWordMap = new Map<string, CompiledWordRule[]>()

  for (const rule of rules) {
    const key = rule.pattern.toLowerCase()
    const isSingleWord = /^[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*$/u.test(key)
    if (isSingleWord) {
      const entry: CompiledWordRule = {
        options: rule.options,
        tier: rule.tier,
        pos: inferDefaultPos(rule, locale),
      }
      const existingIsland = islandWordMap.get(key)
      if (!existingIsland) {
        islandWordMap.set(key, [entry])
      } else if (!existingIsland.some((e) => e.pos === entry.pos)) {
        existingIsland.push(entry)
      }
      if (rule.tier <= 3) {
        const existingWord = wordRules.get(key)
        if (!existingWord) {
          wordRules.set(key, [entry])
        } else if (!existingWord.some((e) => e.pos === entry.pos)) {
          existingWord.push(entry)
        }
      }
    } else if (rule.tier <= 3) {
      const escaped = rule.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      phraseRules.push({
        re: new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'),
        options: rule.options,
        tier: rule.tier as 1 | 2 | 3,
      })
    }
  }

  return { phraseRules, wordRules, islandWordMap }
}

const COMPILED_EN = compileRuleSet(EN_RULES, 'en')
const COMPILED_DE = compileRuleSet(DE_RULES, 'de')

const EN_VERB_PREV = new Set([
  'to', 'can', 'could', 'may', 'might', 'must', 'shall', 'should', 'will', 'would',
  'cannot', "can't", "won't", "don't", "doesn't", "didn't", 'do', 'does', 'did', 'not',
  'i', 'we', 'you', 'they', 'also', 'often', 'always', 'never', 'only', 'just',
  'quickly', 'reliably', 'automatically', 'directly', 'safely', 'properly', 'still',
])
const EN_NOUN_BLOCK_PREV = new Set([
  'to', 'can', 'could', 'may', 'might', 'must', 'shall', 'should', 'will', 'would',
  'cannot', "can't", "won't", "don't", "doesn't", "didn't", 'do', 'does', 'did',
])
const EN_DETERMINERS = new Set([
  'the', 'a', 'an', 'this', 'that', 'these', 'those', 'my', 'our', 'your', 'his', 'her',
  'its', 'their', 'each', 'every', 'any', 'no', 'some', 'such', 'which', 'whose',
])
const EN_COMPLEX_NOUN_PREV = new Set([
  'chain', 'protein', 'enzyme', 'immune', 'receptor', 'vitamin', 'building', 'industrial',
  'histocompatibility', 'transcription', 'signaling', 'molecular', 'nuclear', 'golf', 'sports',
])
const EN_COMPLEX_NOUN_NEXT = new Set([
  'activity', 'formation', 'assembly', 'binding', 'subunit', 'subunits', 'structure', 'ii', 'iii', 'iv',
])
const EN_EVERY_QUANT_NEXT = /^(?:\d+|two|three|four|five|six|seven|eight|nine|ten|few|other|several|couple)$/i
const DE_WEIL_BLOCK_PREV = new Set(['nur', 'nicht', 'gerade', 'allein', 'bloß', 'eben', 'erst'])
const DE_NOMINAL_PREV = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines',
  'zum', 'zur', 'im', 'am', 'vom', 'beim', 'ins', 'ans', 'für', 'ohne', 'durch', 'mit',
  'diese', 'dieser', 'dieses', 'diesen', 'diesem', 'ihre', 'ihrer', 'seine', 'seiner', 'unsere',
])

function resolveTokenSurface(raw: string, placeholders: string[]): string {
  const m = /^\uE000(\d+)\uE001$/.exec(raw)
  return m ? (placeholders[Number(m[1])] ?? raw) : raw
}

function isSentenceStart(text: string, start: number): boolean {
  const before = text.slice(Math.max(0, start - 6), start).trimEnd()
  return before.length === 0 || /[.!?:\n"„“«(]$/.test(before)
}

function isRuleAllowedInContext(
  rule: CompiledWordRule,
  tok: PositionedToken,
  tokens: PositionedToken[],
  tokIdx: number,
  working: string,
  placeholders: string[],
  locale: Locale,
): boolean {
  const prevLower = tokIdx > 0 ? tokens[tokIdx - 1].lower : ''
  const nextTok = tokIdx + 1 < tokens.length ? tokens[tokIdx + 1] : null
  const nextLower = nextTok ? nextTok.lower : ''

  // Check if a protected placeholder immediately follows this token (e.g. "every \uE0000\uE001" for "every 15")
  const betweenNext = nextTok ? working.slice(tok.end, nextTok.start) : working.slice(tok.end, tok.end + 12)
  const protAfter = /^\s*(\uE000\d+\uE001)/.exec(betweenNext)
  const nextRestored = protAfter
    ? resolveTokenSurface(protAfter[1], placeholders)
    : nextTok?.raw ?? ''

  if (locale === 'de') {
    const startsUpper = /^[A-ZÄÖÜ]/.test(tok.raw)
    if (rule.pos === 'noun') {
      // German nouns MUST be capitalized! Never convert lowercase adverbs/verbs (weg, wert, schaden, kosten, folge).
      if (!startsUpper) return false
    } else if (rule.pos === 'non-noun') {
      // Never convert nominalized German verbs/adjectives ("der Nutzen", "die Stärken", "das Verlangen")
      if (startsUpper && (!isSentenceStart(working, tok.start) || DE_NOMINAL_PREV.has(prevLower))) {
        return false
      }
    } else if (rule.pos === 'participle') {
      // Only match as German past participle (passive/perfect context in clause)
      const clause = working.slice(Math.max(0, tok.start - 60), Math.min(working.length, tok.end + 40))
      if (!/\b(?:werden|wird|wurde|wurden|worden|ist|sind|war|waren|hat|haben|hatte|hatten)\b/i.test(clause)) {
        return false
      }
    } else if (startsUpper && !isSentenceStart(working, tok.start) && DE_NOMINAL_PREV.has(prevLower)) {
      // Generic lowercase rule hitting a capitalized German noun -> skip
      return false
    }

    if (tok.lower === 'weil' && DE_WEIL_BLOCK_PREV.has(prevLower)) {
      return false
    }
    return true
  }

  // English context-aware POS guards
  if (tok.lower === 'every' && EN_EVERY_QUANT_NEXT.test(nextRestored.trim())) {
    return false
  }
  if (tok.lower === 'may' && tok.raw[0] === 'M') {
    // Guard capitalized month "May" (or "May 15")
    if (!isSentenceStart(working, tok.start) || /^\d/.test(nextRestored.trim())) return false
  }
  if (tok.lower === 'other') {
    if (prevLower === 'each' || prevLower === 'an' || nextLower === 'than' || nextLower === 'hand') {
      return false
    }
  }
  if (tok.lower === 'complex') {
    if (EN_COMPLEX_NOUN_PREV.has(prevLower) || EN_COMPLEX_NOUN_NEXT.has(nextLower)) {
      return false
    }
  }

  if (rule.pos === 'verb') {
    // Base/3sg verbs that are also common nouns (report, store, limit, check, support, use, need, show, find, monitor)
    if (EN_DETERMINERS.has(prevLower)) return false
    const isThirdSg = tok.lower.endsWith('s') && !tok.lower.endsWith('ss')
    if (!isThirdSg && tok.lower !== 'may') {
      // For base forms, require unambiguous verbal context (modal/to/subject/conjunction) OR disallow after noun modifiers
      if (!EN_VERB_PREV.has(prevLower) && prevLower !== 'and' && prevLower !== 'or') {
        return false
      }
    }
    if (isThirdSg && (prevLower === 'of' || prevLower === 'for' || prevLower === 'with' || prevLower === 'in')) {
      return false
    }
  } else if (rule.pos === 'noun') {
    if (EN_NOUN_BLOCK_PREV.has(prevLower)) return false
  } else if (rule.pos === 'adj') {
    if (prevLower === 'to') return false
  }

  return true
}

function selectRuleOptions(
  rules: CompiledWordRule[] | undefined,
  maxTier: 1 | 2 | 3 | 4,
  tok: PositionedToken,
  tokens: PositionedToken[],
  tokIdx: number,
  working: string,
  placeholders: string[],
  locale: Locale,
): CompiledWordRule | null {
  if (!rules) return null
  for (const rule of rules) {
    if (rule.tier > maxTier) continue
    if (isRuleAllowedInContext(rule, tok, tokens, tokIdx, working, placeholders, locale)) {
      return rule
    }
  }
  return null
}

function replaceEmDashes(text: string, rng: () => number): { text: string; count: number } {
  let count = 0
  const result = text.replace(/\s*(?:—|--)\s*([^\n.,!?;:—]+)/g, (match, clause: string, offset: number) => {
    count += 1
    const trimmed = clause.trim()
    if (!trimmed) return match
    const pick = rng()
    if (offset > 24 && pick < 0.38) {
      const cap = trimmed[0].toUpperCase() + trimmed.slice(1)
      return `. ${cap}`
    }
    if (trimmed.length <= 48 && pick < 0.68) {
      return ` (${trimmed})`
    }
    return `, ${trimmed}`
  })
  return { text: result, count }
}

const AN_EXCEPTIONS = /^(?:hour|honest|honor|honour|heir|mri|sql|http|https|html|xml|xmp|lsb|llm|api|sdk|ssh|ssl|fda|ema|nda|sla|rpc|rsa|ecc|aes|ecg|ekg|icu)/i
const A_EXCEPTIONS = /^(?:uni|use|usu|util|eur|one|once|ubi|utop|uk\b|url|uri|uuid|utf|usb)/i

function fixEnglishArticles(text: string): string {
  return text.replace(/\b(a|an)\s+([A-Za-z][A-Za-z'-]*)/gi, (match, art: string, next: string) => {
    const lowerNext = next.toLowerCase()
    const needsAn =
      (/^[aeiou]/.test(lowerNext) && !A_EXCEPTIONS.test(lowerNext)) ||
      AN_EXCEPTIONS.test(lowerNext)
    const lowerArt = art.toLowerCase()
    if (needsAn && lowerArt === 'a') {
      return `${matchCase(art, 'an')} ${next}`
    }
    if (!needsAn && lowerArt === 'an') {
      return `${matchCase(art, 'a')} ${next}`
    }
    return match
  })
}

function restructureSentences(
  text: string,
  locale: Locale,
  intensity: PerturbIntensity,
  rng: () => number,
): { text: string; changes: number } {
  if (intensity === 'subtle') return { text, changes: 0 }
  let working = text
  let changes = 0

  if (locale === 'de') {
    // 100% grammar-safe German infinitive-clause transforms:
    // Only collapse "ist in der Lage, X zu Y" -> "kann X Y" when no coordinate "und ... zu" follows in the sentence;
    // otherwise safely swap "ist in der Lage" -> "vermag es" (preserves both "zu ... und ... zu"!)
    working = working.replace(/[^.!?\n]+[.!?]?/g, (sentence) => {
      if (/\b(?:ist|sind) in der Lage\b/i.test(sentence)) {
        if (/\bund\b[^.,;]*\bzu\b/i.test(sentence)) {
          changes += 1
          return sentence
            .replace(/\bist in der Lage\b/gi, (m) => matchCase(m, 'vermag es'))
            .replace(/\bsind in der Lage\b/gi, (m) => matchCase(m, 'vermögen es'))
        }
        return sentence
          .replace(
            /\bist in der Lage,\s*([^.,;\n]+?)\s+zu\s+([\p{L}]+)/giu,
            (_m, obj: string, inf: string) => {
              changes += 1
              return `kann ${obj.trim()} ${inf}`
            },
          )
          .replace(
            /\bsind in der Lage,\s*([^.,;\n]+?)\s+zu\s+([\p{L}]+)/giu,
            (_m, obj: string, inf: string) => {
              changes += 1
              return `können ${obj.trim()} ${inf}`
            },
          )
      }
      return sentence
    })
    // "um <obj> zu gewährleisten" -> "um <obj> abzusichern" / "um <obj> sicherzustellen"
    working = working.replace(
      /\bum\s+([^.,;\n]{2,80}?)\s+zu\s+gewährleisten\b/giu,
      (_m, obj: string) => {
        changes += 1
        const alt = rng() < 0.5 ? 'abzusichern' : 'sicherzustellen'
        return `um ${obj.trim()} ${alt}`
      },
    )
    // Split long German compound sentences cleanly at `; `
    working = working.replace(/;\s+([\p{L}])/gu, (_m, nextChar: string) => {
      changes += 1
      return `. ${nextChar.toUpperCase()}`
    })
    return { text: working, changes }
  }

  // English safe syntactic transforms:
  // 1. Split semicolon-joined compound sentences
  working = working.replace(/;\s+([a-zA-Z])/g, (_m, ch: string) => {
    changes += 1
    return `. ${ch.toUpperCase()}`
  })

  // 2. Fix comma-spliced ", however, " into two crisp sentences
  working = working.replace(/,\s+however,\s+([a-zA-Z])/g, (_m, ch: string) => {
    changes += 1
    const lead = rng() < 0.5 ? 'Still, ' : 'Yet '
    return `. ${lead}${ch.toLowerCase()}`
  })

  // 3. Split 24+ word compound sentences at `, while ` / `, whereas ` when both clauses are substantial
  working = working.replace(/[^.!?\n]+[.!?]/g, (sentence) => {
    const leadWs = sentence.match(/^\s*/)?.[0] ?? ''
    const trimmed = sentence.slice(leadWs.length)
    const words = trimmed.trim().split(/\s+/)
    if (words.length < 24) return sentence
    const splitRe = /,\s+(while|whereas)\s+([A-Za-z][^.!?\n]{28,}[.!?])$/i
    const m = splitRe.exec(trimmed)
    if (!m) return sentence
    const left = trimmed.slice(0, m.index).trim()
    const right = m[2].trim()
    if (left.split(/\s+/).length < 7 || right.split(/\s+/).length < 6) return sentence
    changes += 1
    const connector = m[1].toLowerCase() === 'whereas' ? 'Conversely,' : 'Meanwhile,'
    const rightLower = /^[A-Z][a-z]/.test(right) ? right[0].toLowerCase() + right.slice(1) : right
    return `${leadWs}${left}. ${connector} ${rightLower}`
  })

  // 4. In deep mode, safely reorder unambiguous fronted subordinate clauses ("Although/Because/Since A, Full-NP B.")
  if (intensity === 'deep') {
    const safeSubj =
      /^(the|a|an|this|these|those|most|many|each|every|all|both|patients|users|teams|systems|courts|parties|clinicians|engineers|researchers|companies|organizations)\b/i
    working = working.replace(
      /(^|[.!?]\s+)(Although|Because|Since)\s+([^,.;:!?\n]{12,95}),\s+([^,.;:!?\n]{12,110})\./g,
      (match, prefix: string, conj: string, clauseA: string, clauseB: string) => {
        if (!safeSubj.test(clauseB.trim())) return match
        // Avoid altering when clauseA starts with a proper noun or placeholder sentinel
        if (/[\uE000\uE001]/.test(clauseA) && clauseA.trim().startsWith('\uE000')) return match
        changes += 1
        const capB = clauseB.trim()[0].toUpperCase() + clauseB.trim().slice(1)
        const lowA =
          /^[A-Z][a-z]/.test(clauseA.trim()) && !/^[A-Z]{2,}/.test(clauseA.trim())
            ? clauseA.trim()[0].toLowerCase() + clauseA.trim().slice(1)
            : clauseA.trim()
        return `${prefix}${capB}, ${conj.toLowerCase()} ${lowA}.`
      },
    )
  }

  return { text: working, changes }
}

const EN_CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bdo not(?=\s+[A-Za-z])/gi, "don't"],
  [/\bdoes not(?=\s+[A-Za-z])/gi, "doesn't"],
  [/\bdid not(?=\s+[A-Za-z])/gi, "didn't"],
  [/\bis not(?=\s+[A-Za-z])/gi, "isn't"],
  [/\bare not(?=\s+[A-Za-z])/gi, "aren't"],
  [/\bwas not(?=\s+[A-Za-z])/gi, "wasn't"],
  [/\bwere not(?=\s+[A-Za-z])/gi, "weren't"],
  [/\bhas not(?=\s+[A-Za-z])/gi, "hasn't"],
  [/\bhave not(?=\s+[A-Za-z])/gi, "haven't"],
  [/\bwill not(?=\s+[A-Za-z])/gi, "won't"],
  [/\bwould not(?=\s+[A-Za-z])/gi, "wouldn't"],
  [/\bshould not(?=\s+[A-Za-z])/gi, "shouldn't"],
  [/\bcould not(?=\s+[A-Za-z])/gi, "couldn't"],
  [/\bcannot(?=\s+[A-Za-z])/gi, "can't"],
]

// Targeted surviving-island breaker pass: ONLY edits inside remaining >= 4-gram original windows
// while NEVER touching protected placeholder sentinels (\uE000..\uE001).
function breakSurvivingNgrams(
  originalText: string,
  workingWithPlaceholders: string,
  placeholders: string[],
  locale: Locale,
  intensity: PerturbIntensity,
  rng: () => number,
): { text: string; replacements: number } {
  if (intensity === 'subtle') return { text: workingWithPlaceholders, replacements: 0 }

  const restore = (s: string) =>
    s.replace(/\uE000(\d+)\uE001/g, (_, idxStr: string) => placeholders[Number(idxStr)] ?? '')

  const origWords = tokenizeLowerWords(originalText)
  const effectiveN = getEffectiveN(origWords.length, 4)
  if (origWords.length < effectiveN) return { text: workingWithPlaceholders, replacements: 0 }

  const origNgramSet = new Set<string>()
  for (let i = 0; i <= origWords.length - effectiveN; i++) {
    origNgramSet.add(origWords.slice(i, i + effectiveN).join(' '))
  }

  // Fast pre-compiled lookup map of Tier 1..4 single-word rules for surviving islands
  const singleWordMap = (locale === 'de' ? COMPILED_DE : COMPILED_EN).islandWordMap

  // Also allow safe English contractions and reporting-"that" omission inside surviving islands
  let working = workingWithPlaceholders
  let replacements = 0
  const minIslandLen = intensity === 'deep' ? effectiveN : effectiveN + 2
  const maxPasses = intensity === 'deep' ? 2 : 1

  for (let pass = 0; pass < maxPasses; pass++) {
    // Locate protected placeholder char ranges so we never edit inside them
    const protectedSpans: Array<[number, number]> = []
    const protRe = /\uE000\d+\uE001/g
    let pm: RegExpExecArray | null
    while ((pm = protRe.exec(working)) !== null) {
      protectedSpans.push([pm.index, pm.index + pm[0].length])
    }
    const isProtected = (start: number, end: number) =>
      protectedSpans.some(([ps, pe]) => start < pe && end > ps)

    // Tokenize working text directly; skip placeholder numeric tokens by mapping them cleanly
    // Actually match words on working text with offsets, excluding placeholder spans
    const allTokens = tokenizeWithOffsets(working).filter((t) => !isProtected(t.start, t.end))
    if (allTokens.length < effectiveN) break

    // Build surviving intact flags by checking consecutive token sequences against origNgramSet
    // Note: if a protected span sits between two tokens, it's still part of the restored text,
    // so check intact windows on the restored string to be 100% accurate, or match directly on
    // non-protected runs!
    const intact = new Uint8Array(allTokens.length)
    for (let i = 0; i <= allTokens.length - effectiveN; i++) {
      // Ensure no protected span splits this n-gram window
      let splitByProt = false
      for (let k = i; k < i + effectiveN - 1; k++) {
        const between = working.slice(allTokens[k].end, allTokens[k + 1].start)
        if (between.includes('\uE000')) {
          splitByProt = true
          break
        }
      }
      if (splitByProt) continue
      const gram = allTokens
        .slice(i, i + effectiveN)
        .map((t) => t.lower)
        .join(' ')
      if (origNgramSet.has(gram)) {
        for (let k = i; k < i + effectiveN; k++) intact[k] = 1
      }
    }

    // Collect edits from right to left so offsets stay valid
    const edits: Array<{ start: number; end: number; value: string }> = []
    let idx = 0
    while (idx < allTokens.length) {
      if (!intact[idx]) {
        idx += 1
        continue
      }
      const islandStart = idx
      while (idx < allTokens.length && intact[idx]) idx += 1
      const islandEnd = idx - 1
      const islandLen = islandEnd - islandStart + 1
      if (islandLen < minIslandLen) continue

      // Step through island in windows of size effectiveN, replacing 1 safe token per window
      let pos = islandStart
      while (pos <= islandEnd - (effectiveN - 1)) {
        const winEnd = Math.min(islandEnd, pos + effectiveN - 1)
        let editedAt = -1

        // Prefer middle tokens of the window (breaks maximum overlapping 4-grams!)
        const order: number[] = []
        const mid = Math.floor((pos + winEnd) / 2)
        order.push(mid)
        for (let d = 1; d <= effectiveN; d++) {
          if (mid + d <= winEnd) order.push(mid + d)
          if (mid - d >= pos) order.push(mid - d)
        }

        for (const candIdx of order) {
          const tok = allTokens[candIdx]
          const prevLower = candIdx > 0 ? allTokens[candIdx - 1].lower : ''
          const nextLower = candIdx + 1 < allTokens.length ? allTokens[candIdx + 1].lower : ''
          const matchedRule = selectRuleOptions(
            singleWordMap.get(tok.lower),
            4,
            tok,
            allTokens,
            candIdx,
            working,
            placeholders,
            locale,
          )
          const alts = matchedRule?.options
          if (alts && alts.length > 0) {
            // Pick an alternative that differs from original token and doesn't duplicate adjacent words (e.g. "worker workers")
            const filtered = alts.filter((a) => {
              const al = a.toLowerCase()
              const firstW = al.split(/\s+/)[0]
              const lastW = al.split(/\s+/).pop() ?? al
              const rootEq = (x: string, y: string) =>
                x === y || x === `${y}s` || `${x}s` === y
              return al !== tok.lower && !rootEq(firstW, prevLower) && !rootEq(lastW, nextLower)
            })
            if (filtered.length > 0) {
              const choice = filtered[Math.floor(rng() * filtered.length)]
              edits.push({
                start: tok.start,
                end: tok.end,
                value: matchCase(tok.raw, choice),
              })
              editedAt = candIdx
              break
            }
          }
        }

        // Fallback inside surviving EN islands: safe function-word / contraction transforms
        if (editedAt === -1 && locale === 'en' && intensity === 'deep') {
          const spanStart = allTokens[pos].start
          const spanEnd = allTokens[winEnd].end
          const slice = working.slice(spanStart, spanEnd)
          if (!slice.includes('\uE000')) {
            // 1. Safe contractions
            let matched = false
            for (const [cre, repl] of EN_CONTRACTIONS) {
              cre.lastIndex = 0
              const cm = cre.exec(slice)
              if (cm) {
                edits.push({
                  start: spanStart + cm.index,
                  end: spanStart + cm.index + cm[0].length,
                  value: matchCase(cm[0], repl),
                })
                editedAt = pos + 1
                matched = true
                break
              }
            }
            // 2. Safe restrictive "which" -> "that" (when not preceded by comma or preposition)
            if (!matched) {
              const beforeSlice = working.slice(Math.max(0, spanStart - 18), spanStart)
              const wm = /\bwhich\b/i.exec(slice)
              if (wm) {
                const prec = (beforeSlice + slice.slice(0, wm.index)).trimEnd()
                if (
                  !prec.endsWith(',') &&
                  !/\b(?:in|on|by|to|of|for|at|with|from|under|through|during|upon|about|into)$/i.test(prec)
                ) {
                  edits.push({
                    start: spanStart + wm.index,
                    end: spanStart + wm.index + wm[0].length,
                    value: matchCase(wm[0], 'that'),
                  })
                  editedAt = pos + 1
                  matched = true
                }
              }
            }
            // 3. Safe reporting-verb optional "that" omission ("shows that X" -> "shows X")
            if (!matched) {
              const tm = /\b(shows|showed|indicates|indicated|confirms|confirmed|ensures|suggests|suggested|notes|noted|states|stated|means|meant|expects|expected|assumes|assumed|proves|proved|verifies|verified|demonstrates|demonstrated|reports|reported)\s+that\b/i.exec(slice)
              if (tm) {
                edits.push({
                  start: spanStart + tm.index,
                  end: spanStart + tm.index + tm[0].length,
                  value: tm[1],
                })
                editedAt = pos + 1
              }
            }
          }
        }

        // Fallback inside surviving DE islands: safe ", aber " -> ", jedoch ", ", damit " -> ", sodass ", "Wenn " -> "Sobald/Falls ", and idiom-guarded "oder" -> "beziehungsweise"
        if (editedAt === -1 && locale === 'de' && intensity === 'deep') {
          const spanStart = allTokens[pos].start
          const spanEnd = allTokens[winEnd].end
          const slice = working.slice(spanStart, spanEnd)
          if (!slice.includes('\uE000')) {
            const am = /,\s+aber\b/i.exec(slice)
            const dm = /,\s+damit\b/i.exec(slice)
            const wm = /\bwenn\b/i.exec(slice)
            if (am) {
              edits.push({
                start: spanStart + am.index,
                end: spanStart + am.index + am[0].length,
                value: ', jedoch',
              })
              editedAt = pos + 1
            } else if (dm) {
              edits.push({
                start: spanStart + dm.index,
                end: spanStart + dm.index + dm[0].length,
                value: ', sodass',
              })
              editedAt = pos + 1
            } else if (wm && isSentenceStart(working, spanStart + wm.index)) {
              const alt = rng() < 0.5 ? 'sobald' : 'falls'
              edits.push({
                start: spanStart + wm.index,
                end: spanStart + wm.index + wm[0].length,
                value: matchCase(wm[0], alt),
              })
              editedAt = pos + 1
            } else {
              const om = /\boder\b/i.exec(slice)
              const contextAround = working.slice(
                Math.max(0, spanStart - 40),
                Math.min(working.length, spanStart + (om?.index ?? 0) + 24),
              )
              const isFixedIdiom =
                /\b(?:entweder|ob|weder)\b/i.test(contextAround) ||
                /\b(?:mehr\s+oder\s+weniger|ein\s+oder\s+zwei|früher\s+oder\s+später|so\s+oder\s+so)\b/i.test(
                  contextAround,
                )
              if (om && !isFixedIdiom) {
                edits.push({
                  start: spanStart + om.index,
                  end: spanStart + om.index + om[0].length,
                  value: matchCase(om[0], 'beziehungsweise'),
                })
                editedAt = pos + 1
              }
            }
          }
        }

        pos = editedAt >= 0 ? editedAt + effectiveN : pos + 1
      }
    }

    if (edits.length === 0) break

    // Apply edits from right to left (deduplicating any overlapping spans)
    edits.sort((a, b) => b.start - a.start)
    let lastStart = Infinity
    for (const e of edits) {
      if (e.end > lastStart) continue
      working = working.slice(0, e.start) + e.value + working.slice(e.end)
      lastStart = e.start
      replacements += 1
    }

    // Stop early if we've already achieved strong disruption (>= 72%)
    const currentDisrupt = computeNgramDisruption(originalText, restore(working), 4)
    if (currentDisrupt.disruptedPercent >= 72) break
  }

  return { text: working, replacements }
}

export function perturbTokenChain(text: string, options: PerturbOptions): PerturbResult {
  const beforeAudit = auditTextStylometry(text, options.locale)
  const seed = options.seed ?? 1
  const rng = createRng(seed)

  // 1. Strip all invisible watermark characters (zero-width/bidi, SneakyBits variation selectors, tag block),
  //    normalize unusual LLM spaces (U+202F, U+2000..U+200A, U+00A0), and normalize mixed homoglyphs!
  const removedHiddenChars = beforeAudit.hiddenUnicodeCount
  const removedVariationSelectors = beforeAudit.variationSelectorCount
  const removedTagChars = beforeAudit.tagBlockCount
  const normalizedSpaces = beforeAudit.unusualSpaceCount

  let working = stripInvisibleChars(text)
    .replace(UNUSUAL_SPACE_RE, ' ')

  const homoRes = normalizeMixedHomoglyphs(working)
  working = homoRes.text
  const normalizedHomoglyphs = homoRes.count

  // 2. Protect fenced code blocks, inline code, URLs, emails, file paths, and numbers/versions
  const placeholders: string[] = []
  const protectPattern =
    /```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s)>,;\]"']+|[\w.+-]+@[\w-]+\.[\w.-]+|(?:[A-Za-z]:\\|\.\.?\/|\/[A-Za-z0-9._-]+\/)[\w.@/\\-]+|\b[\w-]+\/[\w./-]+\.[A-Za-z0-9]{1,8}\b|(?:[$€£¥]\s*)?\b\d+(?:[.,:/-]\d+)*%?\b/g

  working = working.replace(protectPattern, (m) => {
    const idx = placeholders.length
    placeholders.push(m)
    return `\uE000${idx}\uE001`
  })

  // 3. Em-Dash De-Claudifier
  const emRes = replaceEmDashes(working, rng)
  working = emRes.text

  // 4. Safe Syntactic Restructuring (Pass 1a)
  const synthRes = restructureSentences(working, options.locale, options.intensity, rng)
  working = synthRes.text
  let phrasesReplaced = synthRes.changes

  // 5. Tiered lexical & phrase perturbation (Pass 1b — pre-compiled phrases + single O(N) word pass!)
  const maxTier = options.intensity === 'subtle' ? 1 : options.intensity === 'balanced' ? 2 : 3
  const compiled = options.locale === 'de' ? COMPILED_DE : COMPILED_EN

  for (const rule of compiled.phraseRules) {
    if (rule.tier > maxTier) continue
    rule.re.lastIndex = 0
    working = working.replace(rule.re, (matched) => {
      if (rule.tier === 2 && options.intensity === 'balanced' && rng() < 0.2) {
        return matched
      }
      phrasesReplaced += 1
      const choice = rule.options[Math.floor(rng() * rule.options.length)]
      return matchCase(matched, choice)
    })
  }

  // Single linear pass for single-word rules (prevents cascading collisions & 200x faster!)
  const wordTokens = tokenizeWithOffsets(working)
  if (wordTokens.length > 0) {
    const wordEdits: Array<{ start: number; end: number; value: string }> = []
    for (let i = 0; i < wordTokens.length; i++) {
      const tok = wordTokens[i]
      // Skip numeric sentinel tokens inside \uE000..\uE001
      if (
        (tok.start > 0 && working.charCodeAt(tok.start - 1) === 0xe000) ||
        (tok.end < working.length && working.charCodeAt(tok.end) === 0xe001)
      ) {
        continue
      }
      const rule = selectRuleOptions(
        compiled.wordRules.get(tok.lower),
        maxTier,
        tok,
        wordTokens,
        i,
        working,
        placeholders,
        options.locale,
      )
      if (!rule) continue
      if (rule.tier === 2 && options.intensity === 'balanced' && rng() < 0.2) continue
      const prevLower = i > 0 ? wordTokens[i - 1].lower : ''
      const nextLower = i + 1 < wordTokens.length ? wordTokens[i + 1].lower : ''
      const candidates = rule.options.filter((opt) => {
        const ol = opt.toLowerCase()
        const firstW = ol.split(/\s+/)[0]
        const lastW = ol.split(/\s+/).pop() ?? ol
        const rootEq = (x: string, y: string) => x === y || x === `${y}s` || `${x}s` === y
        return ol !== tok.lower && !rootEq(firstW, prevLower) && !rootEq(lastW, nextLower)
      })
      if (candidates.length === 0) continue
      const choice = candidates[Math.floor(rng() * candidates.length)]
      wordEdits.push({ start: tok.start, end: tok.end, value: matchCase(tok.raw, choice) })
      phrasesReplaced += 1
    }
    for (let i = wordEdits.length - 1; i >= 0; i--) {
      const e = wordEdits[i]
      working = working.slice(0, e.start) + e.value + working.slice(e.end)
    }
  }

  // 6. Targeted "Surviving 4-Gram Island" Breaker Pass (Pass 2)
  const islandRes = breakSurvivingNgrams(
    text,
    working,
    placeholders,
    options.locale,
    options.intensity,
    rng,
  )
  working = islandRes.text
  phrasesReplaced += islandRes.replacements

  // 7. Grammar & spacing polish (English a/an article agreement + punctuation cleanup)
  if (options.locale === 'en') {
    working = fixEnglishArticles(working)
  }
  working = working
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/\.\s*\./g, '.')
    .replace(/ {2,}/g, ' ')
    .trim()

  // 8. Restore protected spans verbatim
  working = working.replace(/\uE000(\d+)\uE001/g, (_, idxStr: string) => {
    return placeholders[Number(idxStr)] ?? ''
  })

  const afterAudit = auditTextStylometry(working, options.locale)
  const disruption = computeNgramDisruption(text, working, 4)

  return {
    rewrittenText: working,
    engine: 'local-perturber',
    removedHiddenChars,
    removedVariationSelectors,
    removedTagChars,
    normalizedSpaces,
    normalizedHomoglyphs,
    emDashesReplaced: emRes.count,
    phrasesReplaced,
    disruption,
    beforeAudit,
    afterAudit,
  }
}

interface ChromeRewriterInstance {
  rewrite(input: string, options?: { signal?: AbortSignal }): Promise<string>
  destroy?: () => void
}

interface ChromeRewriterConstructor {
  availability?: (options?: Record<string, unknown>) => Promise<string>
  create: (options?: Record<string, unknown>) => Promise<ChromeRewriterInstance>
}

interface ChromeLanguageModelSession {
  prompt(input: string, options?: { signal?: AbortSignal }): Promise<string>
  destroy?: () => void
}

interface ChromeLanguageModelConstructor {
  availability?: (options?: Record<string, unknown>) => Promise<string>
  create: (options?: Record<string, unknown>) => Promise<ChromeLanguageModelSession>
}

interface GlobalWithRewriteAi {
  Rewriter?: ChromeRewriterConstructor
  LanguageModel?: ChromeLanguageModelConstructor
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'))
      return
    }
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (val) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(val)
      },
      (err) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        reject(err)
      },
    )
  })
}

export async function runLocalAiRewrite(
  text: string,
  options: LocalRewriteOptions,
): Promise<PerturbResult> {
  const deterministic = perturbTokenChain(text, options)
  if (!text.trim() || options.signal?.aborted) return deterministic

  const scope = (options.scope ?? globalThis) as GlobalWithRewriteAi
  if (!scope || typeof scope !== 'object') return deterministic

  const internal = new AbortController()
  const linkAbort = () => internal.abort()
  options.signal?.addEventListener('abort', linkAbort, { once: true })

  try {
    if (scope.Rewriter && typeof scope.Rewriter.create === 'function') {
      if (typeof scope.Rewriter.availability === 'function') {
        const avail = await withTimeout(scope.Rewriter.availability(), 1500, internal.signal)
        if (avail !== 'available' && avail !== 'readily') return deterministic
      }
      const rewriter = await withTimeout(
        scope.Rewriter.create({ tone: 'as-is', length: 'as-is' }),
        1500,
        internal.signal,
      )
      try {
        const aiText = await withTimeout(
          rewriter.rewrite(deterministic.rewrittenText, { signal: internal.signal }),
          12000,
          internal.signal,
        )
        const trimmed = aiText.trim()
        if (trimmed.length >= 10) {
          return {
            ...deterministic,
            rewrittenText: trimmed,
            engine: 'chrome-builtin-ai',
            disruption: computeNgramDisruption(text, trimmed, 4),
            afterAudit: auditTextStylometry(trimmed, options.locale),
          }
        }
      } finally {
        rewriter.destroy?.()
      }
    } else if (scope.LanguageModel && typeof scope.LanguageModel.create === 'function') {
      if (typeof scope.LanguageModel.availability === 'function') {
        const avail = await withTimeout(scope.LanguageModel.availability(), 1500, internal.signal)
        if (avail !== 'available' && avail !== 'readily') return deterministic
      }
      const session = await withTimeout(scope.LanguageModel.create(), 1500, internal.signal)
      try {
        const prompt =
          options.locale === 'de'
            ? `Formuliere den folgenden Text natürlich und mit variabler Satzlänge um, ohne die Bedeutung zu ändern:\n\n${deterministic.rewrittenText}`
            : `Rewrite the following text naturally with varied sentence cadence while preserving its exact meaning:\n\n${deterministic.rewrittenText}`
        const aiText = await withTimeout(
          session.prompt(prompt, { signal: internal.signal }),
          12000,
          internal.signal,
        )
        const trimmed = aiText.trim()
        if (trimmed.length >= 10) {
          return {
            ...deterministic,
            rewrittenText: trimmed,
            engine: 'chrome-builtin-ai',
            disruption: computeNgramDisruption(text, trimmed, 4),
            afterAudit: auditTextStylometry(trimmed, options.locale),
          }
        }
      } finally {
        session.destroy?.()
      }
    }
  } catch {
    internal.abort()
    return deterministic
  } finally {
    options.signal?.removeEventListener('abort', linkAbort)
  }

  return deterministic
}

// ============================================================================
// C. Image Pixel & Steganography Forensics + Forensic X-Ray + Deep Pixel Scrub
// ============================================================================

function createImageDataSafe(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): ImageData {
  if (typeof ImageData === 'function') {
    const copy = new Uint8ClampedArray(data.length)
    copy.set(data)
    return new ImageData(copy, width, height)
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData
}

function isCleanAsciiPayloadByte(byte: number): boolean {
  // Printable ASCII excluding rare noise symbols (|, ~, ^, `, \, {, }, <, >, $, ;) that cause random-photo false positives
  if (byte >= 0x30 && byte <= 0x39) return true // 0-9
  if (byte >= 0x41 && byte <= 0x5a) return true // A-Z
  if (byte >= 0x61 && byte <= 0x7a) return true // a-z
  return (
    byte === 0x20 || // space
    byte === 0x5f || // _
    byte === 0x2d || // -
    byte === 0x3d || // =
    byte === 0x2e || // .
    byte === 0x3a || // :
    byte === 0x2c || // ,
    byte === 0x2f || // /
    byte === 0x21 || // !
    byte === 0x3f || // ?
    byte === 0x40 || // @
    byte === 0x23 || // #
    byte === 0x25 || // %
    byte === 0x26 || // &
    byte === 0x28 || // (
    byte === 0x29 || // )
    byte === 0x2b || // +
    byte === 0x22 || // "
    byte === 0x27 || // '
    byte === 0x5b || // [
    byte === 0x5d    // ]
  )
}

function extractPrintableFromBits(bits: Uint8Array, msbFirst: boolean): string | null {
  const byteCount = Math.floor(bits.length / 8)
  if (byteCount < 10) return null
  let best = ''
  let cur = ''
  let curStartByte = 0
  let distinctChars = new Set<string>()
  let alnumCount = 0

  const flush = () => {
    const trimmed = cur.trim()
    const isHeaderPayload =
      curStartByte <= 4 && trimmed.length >= 10 && distinctChars.size >= 5 && alnumCount >= 7
    const isLongPayload =
      trimmed.length >= 14 && distinctChars.size >= 6 && alnumCount >= 10
    if ((isHeaderPayload || isLongPayload) && trimmed.length > best.length) {
      best = trimmed
    }
    cur = ''
    distinctChars = new Set<string>()
    alnumCount = 0
  }

  for (let b = 0; b < byteCount; b++) {
    let byte = 0
    if (msbFirst) {
      for (let k = 0; k < 8; k++) {
        byte = (byte << 1) | bits[b * 8 + k]
      }
    } else {
      for (let k = 0; k < 8; k++) {
        byte |= bits[b * 8 + k] << k
      }
    }
    if (isCleanAsciiPayloadByte(byte)) {
      if (cur.length === 0) curStartByte = b
      const ch = String.fromCharCode(byte)
      cur += ch
      distinctChars.add(ch)
      if (/[A-Za-z0-9]/.test(ch)) alnumCount += 1
      if (cur.length >= 160) {
        flush()
        break
      }
    } else {
      flush()
    }
  }
  flush()
  return best.length >= 10 ? best : null
}

export function analyzeImagePixels(imageData: ImageData): PixelForensicsResult {
  const { data, width, height } = imageData
  const totalPixels = width * height
  if (totalPixels === 0 || data.length < totalPixels * 4) {
    return {
      width,
      height,
      lsbBalanceDeviation: 0,
      lsbSpatialCorrelation: 0,
      lsbChiSquareScore: 0,
      hiddenAsciiPayload: null,
      hasAlphaWatermarkAnomaly: false,
      alphaAnomalyPixelRatio: 0,
      suspicious: false,
      reasons: [],
    }
  }

  // Track active (non-flat) pixels so solid white/black images and flat-color UI screenshots
  // NEVER false-trigger statistical LSB balance or spatial-correlation warnings.
  let activePixels = 0
  let activeOnesR = 0
  let activeOnesG = 0
  let activeOnesB = 0
  let activeAdjMatchR = 0
  let activeAdjMatchG = 0
  let activeAdjMatchB = 0
  let activeAdjPairs = 0

  let nearOpaqueAlpha = 0
  let transparentAlpha = 0

  const histR = new Uint32Array(256)
  const histG = new Uint32Array(256)
  const histB = new Uint32Array(256)

  const bitSamplePixels = Math.min(totalPixels, 2048)
  const rgbBits = new Uint8Array(bitSamplePixels * 3)
  const rOnlyBits = new Uint8Array(bitSamplePixels)

  for (let y = 0; y < height; y++) {
    const rowStart = y * width
    for (let x = 0; x < width; x++) {
      const pxIdx = rowStart + x
      const off = pxIdx * 4
      const r = data[off]
      const g = data[off + 1]
      const b = data[off + 2]
      const a = data[off + 3]

      const r0 = r & 1
      const g0 = g & 1
      const b0 = b & 1

      histR[r] += 1
      histG[g] += 1
      histB[b] += 1

      if (a >= 250 && a <= 254) nearOpaqueAlpha += 1
      else if (a < 250) transparentAlpha += 1

      if (pxIdx < bitSamplePixels) {
        rgbBits[pxIdx * 3] = r0
        rgbBits[pxIdx * 3 + 1] = g0
        rgbBits[pxIdx * 3 + 2] = b0
        rOnlyBits[pxIdx] = r0
      }

      const hasLeft = x > 0
      const hasUp = y > 0
      let diffLeft = false
      let diffUp = false
      if (hasLeft) {
        const prevOff = off - 4
        diffLeft =
          data[prevOff] !== r || data[prevOff + 1] !== g || data[prevOff + 2] !== b
      }
      if (hasUp) {
        const upOff = off - width * 4
        diffUp = data[upOff] !== r || data[upOff + 1] !== g || data[upOff + 2] !== b
      }

      if (diffLeft || diffUp) {
        activePixels += 1
        activeOnesR += r0
        activeOnesG += g0
        activeOnesB += b0
        if (diffLeft) {
          const prevOff = off - 4
          if ((data[prevOff] & 1) === r0) activeAdjMatchR += 1
          if ((data[prevOff + 1] & 1) === g0) activeAdjMatchG += 1
          if ((data[prevOff + 2] & 1) === b0) activeAdjMatchB += 1
          activeAdjPairs += 1
        }
      }
    }
  }

  // Statistical LSB balance/correlation only apply when enough non-flat textured pixels exist
  // (avoids false positives on tiny 1x1/2x2 images and flat solid-color UI screenshots).
  const hasStatisticalSupport = activePixels >= 256 && activePixels / totalPixels >= 0.12

  let lsbBalanceDeviation = 0
  if (hasStatisticalSupport) {
    const devR = Math.abs(activeOnesR / activePixels - 0.5)
    const devG = Math.abs(activeOnesG / activePixels - 0.5)
    const devB = Math.abs(activeOnesB / activePixels - 0.5)
    lsbBalanceDeviation = Math.round(Math.max(devR, devG, devB) * 1000) / 1000
  }

  let lsbSpatialCorrelation = 0
  if (hasStatisticalSupport && activeAdjPairs >= 128) {
    const corrR = activeAdjMatchR / activeAdjPairs - 0.5
    const corrG = activeAdjMatchG / activeAdjPairs - 0.5
    const corrB = activeAdjMatchB / activeAdjPairs - 0.5
    const maxCorr =
      Math.abs(corrR) >= Math.abs(corrG) && Math.abs(corrR) >= Math.abs(corrB)
        ? corrR
        : Math.abs(corrG) >= Math.abs(corrB)
          ? corrG
          : corrB
    lsbSpatialCorrelation = Math.round(maxCorr * 1000) / 1000
  }

  // Pairs-of-Values Chi-Square anomaly across R, G, B
  const computePovChi = (hist: Uint32Array): number => {
    let chi = 0
    let activePairs = 0
    for (let k = 0; k < 128; k++) {
      const even = hist[k * 2]
      const odd = hist[k * 2 + 1]
      const avg = (even + odd) * 0.5
      if (avg >= 4) {
        chi += ((even - avg) * (even - avg) + (odd - avg) * (odd - avg)) / avg
        activePairs += 1
      }
    }
    return activePairs > 0 ? chi / activePairs : 0
  }
  const avgPovChi = hasStatisticalSupport
    ? (computePovChi(histR) + computePovChi(histG) + computePovChi(histB)) / 3
    : 0

  // Extract hidden ASCII header from R0/G0/B0 or R0 LSB bitstreams (MSB-first and LSB-first)
  const hiddenAsciiPayload =
    extractPrintableFromBits(rgbBits, true) ??
    extractPrintableFromBits(rgbBits, false) ??
    extractPrintableFromBits(rOnlyBits, true) ??
    extractPrintableFromBits(rOnlyBits, false)

  const alphaAnomalyPixelRatio = Math.round((nearOpaqueAlpha / totalPixels) * 10000) / 10000
  const transparentRatio = transparentAlpha / totalPixels
  const hasAlphaWatermarkAnomaly =
    totalPixels >= 16 &&
    nearOpaqueAlpha > 0 &&
    transparentRatio < 0.05 &&
    (alphaAnomalyPixelRatio >= 0.002 || nearOpaqueAlpha >= 16)

  // Normalized anomaly score (0..100)
  let score = 0
  if (hiddenAsciiPayload) score += 60
  if (hasAlphaWatermarkAnomaly) score += 35
  score += Math.min(45, lsbBalanceDeviation * 140)
  score += Math.min(35, Math.abs(lsbSpatialCorrelation) * 110)
  if (avgPovChi > 4.0) score += Math.min(20, (avgPovChi - 4.0) * 3)
  const lsbChiSquareScore = Math.min(100, Math.round(score))

  const reasons: string[] = []
  if (hiddenAsciiPayload) {
    reasons.push(`Hidden LSB ASCII payload detected ("${hiddenAsciiPayload.slice(0, 48)}")`)
  }
  if (hasAlphaWatermarkAnomaly) {
    reasons.push(
      `Semi-transparent alpha watermark anomaly (${nearOpaqueAlpha} near-opaque A=250..254 pixels)`,
    )
  }
  if (hasStatisticalSupport && lsbBalanceDeviation >= 0.12) {
    reasons.push(`Biased LSB bit-plane distribution (deviation ${lsbBalanceDeviation.toFixed(3)} from 0.500)`)
  }
  if (hasStatisticalSupport && Math.abs(lsbSpatialCorrelation) >= 0.16) {
    reasons.push(`Structured LSB spatial pattern (correlation ${lsbSpatialCorrelation.toFixed(3)})`)
  }

  const suspicious =
    Boolean(hiddenAsciiPayload) ||
    hasAlphaWatermarkAnomaly ||
    (hasStatisticalSupport && (lsbBalanceDeviation >= 0.12 || Math.abs(lsbSpatialCorrelation) >= 0.16))

  return {
    width,
    height,
    lsbBalanceDeviation,
    lsbSpatialCorrelation,
    lsbChiSquareScore,
    hiddenAsciiPayload,
    hasAlphaWatermarkAnomaly,
    alphaAnomalyPixelRatio,
    suspicious,
    reasons,
  }
}

export function renderForensicView(
  imageData: ImageData,
  mode: 'lsb-xray' | 'residual-xray',
): ImageData {
  const { data, width, height } = imageData
  const out = new Uint8ClampedArray(width * height * 4)

  if (mode === 'lsb-xray') {
    for (let i = 0; i < data.length; i += 4) {
      out[i] = (data[i] & 1) * 255
      out[i + 1] = (data[i + 1] & 1) * 255
      out[i + 2] = (data[i + 2] & 1) * 255
      out[i + 3] = 255
    }
    return createImageDataSafe(out, width, height)
  }

  // High-pass 3x3 Laplacian residual: |center * 4 - up - down - left - right| * 12
  for (let y = 0; y < height; y++) {
    const yUp = y > 0 ? y - 1 : 0
    const yDown = y < height - 1 ? y + 1 : height - 1
    for (let x = 0; x < width; x++) {
      const xLeft = x > 0 ? x - 1 : 0
      const xRight = x < width - 1 ? x + 1 : width - 1
      const cOff = (y * width + x) * 4
      const uOff = (yUp * width + x) * 4
      const dOff = (yDown * width + x) * 4
      const lOff = (y * width + xLeft) * 4
      const rOff = (y * width + xRight) * 4

      for (let ch = 0; ch < 3; ch++) {
        const lap = Math.abs(
          data[cOff + ch] * 4 -
            data[uOff + ch] -
            data[dOff + ch] -
            data[lOff + ch] -
            data[rOff + ch],
        )
        out[cOff + ch] = Math.min(255, lap * 12)
      }
      out[cOff + 3] = 255
    }
  }
  return createImageDataSafe(out, width, height)
}

function clampByte(v: number): number {
  if (v <= 0) return 0
  if (v >= 255) return 255
  return Math.round(v)
}

function bilinearSample(
  plane: Float32Array,
  width: number,
  height: number,
  sx: number,
  sy: number,
): number {
  const cx = Math.max(0, Math.min(width - 1, sx))
  const cy = Math.max(0, Math.min(height - 1, sy))
  const x0 = Math.floor(cx)
  const y0 = Math.floor(cy)
  const x1 = Math.min(width - 1, x0 + 1)
  const y1 = Math.min(height - 1, y0 + 1)
  const fx = cx - x0
  const fy = cy - y0
  const v00 = plane[y0 * width + x0]
  const v10 = plane[y0 * width + x1]
  const v01 = plane[y1 * width + x0]
  const v11 = plane[y1 * width + x1]
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy
}

export function scrubPixelWatermarks(imageData: ImageData, seed = 1): PixelScrubResult {
  const { data, width, height } = imageData
  const n = width * height
  if (n === 0 || data.length < n * 4) {
    return { cleaned: createImageDataSafe(new Uint8ClampedArray(data), width, height), psnrDb: 99.9 }
  }

  const rng = createRng(seed)

  // Stage 1: Inspect alpha channel to decide opaque normalization vs alpha-LSB scrub
  let transparentCount = 0
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] < 250) transparentCount += 1
  }
  const opaqueLike = transparentCount / n < 0.01

  // Stage 2: Convert RGB -> YCbCr for subtle spectral/wavelet phase & chroma perturbation
  const Y = new Float32Array(n)
  const Cb = new Float32Array(n)
  const Cr = new Float32Array(n)

  for (let i = 0; i < n; i++) {
    const off = i * 4
    const r = data[off]
    const g = data[off + 1]
    const b = data[off + 2]
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b
    Cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b + 128
    Cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b + 128
  }

  // 2a. Edge-adaptive 3x3 chroma micro-filter (preserves crisp UI text & borders while perturbing smooth chroma)
  const edgeWeights = new Float32Array(n)
  const CbFilt = new Float32Array(n)
  const CrFilt = new Float32Array(n)
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1)
    const y1 = Math.min(height - 1, y + 1)
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1)
      const x1 = Math.min(width - 1, x + 1)
      const idx = y * width + x
      const gx = Math.abs(Y[y * width + x1] - Y[y * width + x0]) * 0.5
      const gy = Math.abs(Y[y1 * width + x] - Y[y0 * width + x]) * 0.5
      const grad = Math.max(gx, gy)
      const edgeWeight = 1 / (1 + (grad / 14) * (grad / 14))
      edgeWeights[idx] = edgeWeight

      let sumCb = 0
      let sumCr = 0
      let cnt = 0
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * width
        for (let xx = x0; xx <= x1; xx++) {
          sumCb += Cb[row + xx]
          sumCr += Cr[row + xx]
          cnt += 1
        }
      }
      const blend = 0.22 * edgeWeight
      CbFilt[idx] = Cb[idx] * (1 - blend) + (sumCb / cnt) * blend
      CrFilt[idx] = Cr[idx] * (1 - blend) + (sumCr / cnt) * blend
    }
  }

  // 2b. Edge-adaptive sub-pixel spectral phase shift (<= 0.30px on smooth regions, attenuated on sharp UI edges -> PSNR >= 38 dB!)
  const cx = (width - 1) * 0.5
  const cy = (height - 1) * 0.5
  const maxShift = 0.3

  const out = new Uint8ClampedArray(n * 4)
  let mseSum = 0

  for (let y = 0; y < height; y++) {
    const dyRaw = (y - cy) * 0.004
    const baseShiftY = maxShift * Math.tanh(dyRaw / maxShift)
    for (let x = 0; x < width; x++) {
      const idx = y * width + x
      const ew = edgeWeights[idx]
      const dxRaw = (x - cx) * 0.004
      const sx = x - maxShift * Math.tanh(dxRaw / maxShift) * ew
      const sy = y - baseShiftY * ew

      const yVal = bilinearSample(Y, width, height, sx, sy)
      const cbVal = bilinearSample(CbFilt, width, height, sx, sy) - 128
      const crVal = bilinearSample(CrFilt, width, height, sx, sy) - 128

      // Convert Y'Cb'Cr' back to RGB
      let r = clampByte(yVal + 1.402 * crVal)
      let g = clampByte(yVal - 0.344136 * cbVal - 0.714136 * crVal)
      let b = clampByte(yVal + 1.772 * cbVal)

      // Stage 3: Deterministic zero-mean triangular ±1..±2 LSB Stego Eraser
      // Completely decorrelates every R0, G0, B0 bit while keeping zero color bias & PSNR >= 38 dB!
      const applyLsbScrub = (val: number): number => {
        const tri = Math.round((rng() - rng()) * 2) // {-2, -1, 0, 1, 2}, zero mean
        const targetLsb = rng() < 0.5 ? 1 : 0
        let v = Math.max(0, Math.min(255, val + tri))
        if ((v & 1) !== targetLsb) {
          if (v === 255) v = 254
          else if (v === 0) v = 1
          else v += rng() < 0.5 ? 1 : -1
        }
        return v
      }

      r = applyLsbScrub(r)
      g = applyLsbScrub(g)
      b = applyLsbScrub(b)

      const off = (y * width + x) * 4
      const origA = data[off + 3]
      let outA = origA
      if (opaqueLike && origA >= 253) {
        outA = 255
      } else if (origA >= 2 && origA <= 253) {
        const targetA = rng() < 0.5 ? 1 : 0
        if ((origA & 1) !== targetA) {
          outA = origA + (rng() < 0.5 ? 1 : -1)
        }
      }

      out[off] = r
      out[off + 1] = g
      out[off + 2] = b
      out[off + 3] = outA

      const dr = r - data[off]
      const dg = g - data[off + 1]
      const db = b - data[off + 2]
      mseSum += dr * dr + dg * dg + db * db
    }
  }

  const mse = mseSum / (n * 3)
  const psnrDb =
    mse <= 1e-12 ? 99.9 : Math.round(10 * Math.log10((255 * 255) / mse) * 10) / 10

  return {
    cleaned: createImageDataSafe(out, width, height),
    psnrDb,
  }
}

// ============================================================================
// D. Binary C2PA Content Credentials, AI Provenance & PDF Metadata Inspector/Stripper
// ============================================================================

function readAscii(bytes: Uint8Array, start: number, end: number): string {
  const safeEnd = Math.min(end, bytes.length)
  let out = ''
  for (let i = start; i < safeEnd; i++) {
    out += String.fromCharCode(bytes[i])
  }
  return out
}

function decodeLatin1Printable(bytes: Uint8Array, maxChars = 4096): string {
  const len = Math.min(bytes.length, maxChars)
  let out = ''
  for (let i = 0; i < len; i++) {
    const c = bytes[i]
    if ((c >= 32 && c <= 126) || c === 9 || c === 10 || c === 13) {
      out += String.fromCharCode(c)
    } else if (c === 0) {
      out += ' '
    }
  }
  return out.replace(/\s+/g, ' ').trim()
}

function decodePdfHexUtf16(hex: string): string {
  const clean = hex.replace(/\s+/g, '')
  if (clean.length < 4 || clean.length % 2 !== 0) return ''
  // Strip UTF-16BE BOM FEFF
  if (clean.toUpperCase().startsWith('FEFF') && (clean.length - 4) % 4 === 0) {
    let out = ''
    for (let i = 4; i < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16)
      if (code >= 32 && code <= 126) out += String.fromCharCode(code)
    }
    return out
  }
  let out = ''
  for (let i = 0; i < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16)
    if (code >= 32 && code <= 126) out += String.fromCharCode(code)
  }
  return out
}

const SOURCE_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'Anthropic / Claude', re: /\b(?:anthropic|claude)\b/i },
  { label: 'OpenAI / DALL·E', re: /\b(?:openai|dall[·\s-]?e|chatgpt|gpt-image)\b/i },
  { label: 'Google / SynthID-C2PA', re: /\b(?:synthid|google\s+deepmind|imagen)\b/i },
  { label: 'Adobe Firefly', re: /\b(?:adobe\s+firefly|firefly)\b/i },
  { label: 'Midjourney', re: /\bmidjourney\b/i },
  { label: 'ComfyUI / Stable Diffusion', re: /\b(?:comfyui|stable\s*diffusion|automatic1111|cfg\s*scale|negative\s+prompt)\b/i },
]

function detectSourcesInText(text: string, sources: Set<string>): void {
  for (const { label, re } of SOURCE_PATTERNS) {
    if (re.test(text)) sources.add(label)
  }
}

function isSvgBytes(bytes: Uint8Array, fileName?: string): boolean {
  const lower = (fileName ?? '').toLowerCase()
  const headLen = Math.min(bytes.length, 2048)
  if (headLen === 0) return false
  // Reject binary files containing NUL bytes in prefix
  for (let i = 0; i < headLen; i++) {
    if (bytes[i] === 0) return false
  }
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, headLen))
    .replace(/^\uFEFF/, '')
    .trimStart()
  if (/^<svg\b/i.test(head)) return true
  if (/^(?:<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg[^>]*>|\s)+<svg\b/i.test(head)) {
    return true
  }
  return lower.endsWith('.svg') && /<svg\b/i.test(head)
}

function detectFormatFromBytes(bytes: Uint8Array, fileName?: string): ProvenanceFormat {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg'
  }
  if (
    bytes.length >= 12 &&
    readAscii(bytes, 0, 4) === 'RIFF' &&
    readAscii(bytes, 8, 12) === 'WEBP'
  ) {
    return 'webp'
  }
  if (bytes.length >= 12 && readAscii(bytes, 4, 8) === 'ftyp') {
    return 'isobmff'
  }
  if (bytes.length >= 5 && readAscii(bytes, 0, 5) === '%PDF-') {
    return 'pdf'
  }
  if (isSvgBytes(bytes, fileName)) {
    return 'svg'
  }
  const lower = (fileName ?? '').toLowerCase()
  if (lower.endsWith('.pdf')) return 'pdf'
  if (lower.endsWith('.avif') || lower.endsWith('.heic')) return 'isobmff'
  if (lower.endsWith('.svg')) return 'svg'
  return 'unknown'
}

const SVG_PROVENANCE_COMMENT_RE =
  /\b(?:c2pa|jumb|content\s+credentials|anthropic|claude|openai|chatgpt|dall[·\s-]?e|sora|gemini|imagen|synthid|midjourney|firefly|stable\s*diffusion|flux|comfyui|automatic1111|ai[_\s-]?generated|trainedalgorithmicmedia|digitalsourcetype|xmpmeta|xpacket|provenance|generated\s+(?:by|with)\s+(?:ai|claude|gpt|gemini))\b/i

function findSvgMetadataRanges(svg: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = []
  const tagRe = /<(\/?)metadata\b[^>]*?(\/?)>/gi
  let depth = 0
  let outerStart = -1
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(svg)) !== null) {
    const isClose = m[1] === '/'
    const isSelfClose = m[2] === '/'
    if (isSelfClose) continue
    if (!isClose) {
      if (depth === 0) outerStart = m.index
      depth += 1
    } else if (depth > 0) {
      depth -= 1
      if (depth === 0 && outerStart >= 0) {
        ranges.push({ start: outerStart, end: m.index + m[0].length })
        outerStart = -1
      }
    }
  }
  return ranges
}

function unescapePdfString(raw: string): string {
  return raw.replace(/\\([\\()nrtbf])/g, (_, ch: string) => (
    ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch === 't' ? '\t' : ch === 'b' ? '\b' : ch === 'f' ? '\f' : ch
  ))
}

const SVG_DESC_BLOCK_RE = /<desc\b[^>]*>[\s\S]*?<\/desc\s*>/gi
const SVG_C2PA_BLOCK_RE = /<c2pa:[A-Za-z0-9_.-]+\b[^>]*>[\s\S]*?<\/c2pa:[A-Za-z0-9_.-]+\s*>|<c2pa:[A-Za-z0-9_.-]+\b[^>]*\/>/gi
const SVG_XMP_BLOCK_RE = /<x:xmpmeta\b[^>]*>[\s\S]*?<\/x:xmpmeta\s*>/gi
const SVG_RDF_BLOCK_RE = /<rdf:RDF\b[^>]*>[\s\S]*?<\/rdf:RDF\s*>/gi
const SVG_XPACKET_RE = /<\?xpacket[\s\S]*?\?>/gi
const SVG_COMMENT_RE = /<!--([\s\S]*?)-->/g
const SVG_PROVENANCE_ATTR_RE =
  /\s+(?:xmlns:c2pa|data-(?:c2pa|provenance|ai-generated|ai-source|generator)[A-Za-z0-9_-]*|c2pa:[A-Za-z0-9_-]+)\s*=\s*(?:"[^"]*"|'[^']*')/gi

// JUMBF UUID: d8fec3d6-1b0e-483c-9297-5828877ec481
const JUMBF_UUID = [
  0xd8, 0xfe, 0xc3, 0xd6, 0x1b, 0x0e, 0x48, 0x3c,
  0x92, 0x97, 0x58, 0x28, 0x87, 0x7e, 0xc4, 0x81,
]

function hasBytesSequence(haystack: Uint8Array, needle: number[]): boolean {
  if (needle.length === 0 || haystack.length < needle.length) return false
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return true
  }
  return false
}

function inflatePdfFlateStreamsText(bytes: Uint8Array): string {
  // Inflate small FlateDecode /ObjStm and /Metadata streams (e.g. pdf-lib useObjectStreams: true)
  // with strict bounds (max 16 streams, max 64 KB each) so large PDFs remain instant and DoS-safe.
  const maxScan = Math.min(bytes.length, 524288)
  const parts: string[] = []
  let inflatedCount = 0
  let pos = 0

  const matchAsciiAt = (idx: number, needle: string): boolean => {
    if (idx + needle.length > maxScan) return false
    for (let k = 0; k < needle.length; k++) {
      if (bytes[idx + k] !== needle.charCodeAt(k)) return false
    }
    return true
  }

  while (pos < maxScan - 16 && inflatedCount < 16) {
    // Search for 'stream' keyword preceded by whitespace or '>'
    let streamIdx = -1
    for (let i = pos; i < maxScan - 10; i++) {
      if (
        bytes[i] === 0x73 && // 's'
        matchAsciiAt(i, 'stream') &&
        (i === 0 || bytes[i - 1] <= 0x20 || bytes[i - 1] === 0x3e)
      ) {
        const after = bytes[i + 6]
        if (after === 0x0a || after === 0x0d) {
          streamIdx = i
          break
        }
      }
    }
    if (streamIdx === -1) break

    // Check preceding dictionary (up to 320 bytes back) for FlateDecode + ObjStm/Metadata/XML
    const dictStart = Math.max(0, streamIdx - 320)
    const dictAscii = readAscii(bytes, dictStart, streamIdx)
    let dataStart = streamIdx + 6
    if (bytes[dataStart] === 0x0d && bytes[dataStart + 1] === 0x0a) dataStart += 2
    else if (bytes[dataStart] === 0x0a || bytes[dataStart] === 0x0d) dataStart += 1

    // Find 'endstream' within 64 KB
    const searchLimit = Math.min(bytes.length - 9, dataStart + 65536)
    let endIdx = -1
    for (let i = dataStart; i <= searchLimit; i++) {
      if (bytes[i] === 0x65 && matchAsciiAt(i, 'endstream')) {
        endIdx = i
        break
      }
    }
    if (endIdx === -1) {
      pos = dataStart
      continue
    }

    let dataEnd = endIdx
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d)) {
      dataEnd -= 1
    }

    if (
      /\/FlateDecode\b/.test(dictAscii) &&
      (/\/ObjStm\b|\/Metadata\b|\/XML\b/.test(dictAscii) || dataEnd - dataStart <= 4096)
    ) {
      try {
        const raw = unzlibSync(bytes.subarray(dataStart, dataEnd))
        if (raw.length > 0 && raw.length <= 131072) {
          parts.push(decodeLatin1Printable(raw, 16384))
          inflatedCount += 1
        }
      } catch {
        // Ignore non-zlib or malformed streams
      }
    }
    pos = endIdx + 9
  }
  return parts.join(' ')
}

function scanPdfProvenanceText(
  text: string,
  chunks: ProvenanceChunk[],
  analyzePayloadText: (chunkType: string, text: string) => void,
): void {
  // Match parenthesized /Info fields (preserving escaped parentheses like \(Claude\))
  const infoParenRe = /\/(Producer|Creator|Author|Keywords|Subject)\s*\(((?:\\.|[^\\)]){1,180})\)/g
  let im: RegExpExecArray | null
  while ((im = infoParenRe.exec(text)) !== null) {
    const val = unescapePdfString(im[2]).trim()
    if (!val) continue
    chunks.push({ chunkType: `PDF /${im[1]}`, byteLength: im[0].length, detail: val })
    analyzePayloadText(`PDF /${im[1]}`, val)
  }

  // Match UTF-16BE / hex-encoded /Info fields (pdf-lib writes <FEFF...> hex strings!)
  const infoHexRe = /\/(Producer|Creator|Author|Keywords|Subject)\s*<([0-9A-Fa-f\s]{4,360})>/g
  let hm: RegExpExecArray | null
  while ((hm = infoHexRe.exec(text)) !== null) {
    const decoded = decodePdfHexUtf16(hm[2]).trim()
    if (!decoded) continue
    chunks.push({ chunkType: `PDF /${hm[1]}`, byteLength: hm[0].length, detail: decoded })
    analyzePayloadText(`PDF /${hm[1]}`, decoded)
  }

  // Detect XMP /Metadata and /PieceInfo containers
  const xmpMatch = text.match(/<x:xmpmeta[\s\S]{0,4096}<\/x:xmpmeta>/i)
  if (xmpMatch) {
    chunks.push({
      chunkType: 'PDF XMP',
      byteLength: xmpMatch[0].length,
      detail: 'Document XMP / Metadata XML stream',
    })
    analyzePayloadText('PDF XMP', xmpMatch[0])
  } else if (/\/Type\s*\/Metadata|\/Subtype\s*\/XML/i.test(text)) {
    chunks.push({
      chunkType: 'PDF /Metadata',
      byteLength: 0,
      detail: 'Embedded PDF /Metadata stream',
    })
  }
  if (/\/PieceInfo\b/.test(text)) {
    chunks.push({
      chunkType: 'PDF /PieceInfo',
      byteLength: 0,
      detail: 'Private application /PieceInfo dictionary',
    })
  }

  // Also run full PDF scan for raw C2PA / AI provenance markers
  analyzePayloadText('PDF', text)
}

export function scanFileProvenance(bytes: Uint8Array, fileName?: string): ProvenanceScanResult {
  const format = detectFormatFromBytes(bytes, fileName)
  let hasC2pa = false
  let hasAiProvenance = false
  let hasPromptLeak = false
  const sources = new Set<string>()
  const chunks: ProvenanceChunk[] = []
  const snippets: string[] = []

  const pushSnippet = (label: string, raw: string) => {
    const clean = raw.trim().slice(0, 220)
    if (clean) snippets.push(`${label}: ${clean}`)
  }

  const analyzePayloadText = (chunkType: string, text: string) => {
    const prevSourcesSize = sources.size
    detectSourcesInText(text, sources)
    const foundC2pa = /\bc2pa\b|jumb|content\s+credentials/i.test(text)
    const foundAi = /trainedAlgorithmicMedia|c2pa\.created|digitalSourceType|ai[_\s-]?generated/i.test(text)
    const foundPrompt = /\b(?:negative\s+prompt|steps:\s*\d+|cfg\s+scale|sampler:|"prompt"\s*:|"workflow"\s*:)/i.test(text)
    if (foundC2pa) hasC2pa = true
    if (foundAi || sources.size > prevSourcesSize) hasAiProvenance = true
    if (foundPrompt) hasPromptLeak = true
    if (
      foundC2pa ||
      foundAi ||
      foundPrompt ||
      sources.size > prevSourcesSize ||
      chunkType === 'caBX' ||
      chunkType === 'APP11'
    ) {
      pushSnippet(chunkType, text)
    }
  }

  if (format === 'png') {
    let i = 8
    while (i + 12 <= bytes.length) {
      const len =
        ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0
      const type = readAscii(bytes, i + 4, i + 8)
      const dataStart = i + 8
      const dataEnd = dataStart + len
      if (dataEnd + 4 > bytes.length) break

      if (type === 'caBX' || type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'eXIf') {
        const payload = bytes.subarray(dataStart, dataEnd)
        let text = decodeLatin1Printable(payload)
        let detail = `${len} B`
        if (type === 'caBX') {
          hasC2pa = true
          detail = 'C2PA JUMBF Content Credentials box'
        } else if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
          const nul = payload.indexOf(0)
          const key = nul > 0 ? readAscii(payload, 0, Math.min(nul, 40)) : type
          detail = `Text metadata (${key})`
          if (type === 'zTXt' && nul > 0 && nul + 2 < payload.length && payload[nul + 1] === 0) {
            try {
              const inflated = unzlibSync(payload.subarray(nul + 2))
              if (inflated.byteLength <= 2 * 1024 * 1024) {
                text = `${key}\0${new TextDecoder('utf-8', { fatal: false }).decode(inflated)}`
              }
            } catch { /* ignore corrupt zlib */ }
          } else if (type === 'iTXt' && nul > 0 && nul + 2 < payload.length) {
            const compFlag = payload[nul + 1]
            const compMethod = payload[nul + 2]
            const langEnd = payload.indexOf(0, nul + 3)
            const transEnd = langEnd >= 0 ? payload.indexOf(0, langEnd + 1) : -1
            if (transEnd >= 0 && compFlag === 1 && compMethod === 0) {
              try {
                const inflated = unzlibSync(payload.subarray(transEnd + 1))
                if (inflated.byteLength <= 2 * 1024 * 1024) {
                  text = `${key}\0${new TextDecoder('utf-8', { fatal: false }).decode(inflated)}`
                }
              } catch { /* ignore corrupt zlib */ }
            }
          }
          if (/^(?:parameters|prompt|workflow)$/i.test(key)) {
            hasPromptLeak = true
            hasAiProvenance = true
          }
          if (key === 'XML:com.adobe.xmp') {
            detail = 'XMP metadata block'
          }
        } else if (type === 'eXIf') {
          detail = 'EXIF metadata block'
        }
        chunks.push({ chunkType: type, byteLength: len, detail })
        analyzePayloadText(type, text)
      }

      i = dataEnd + 4
      if (type === 'IEND') break
    }
  } else if (format === 'jpeg') {
    let i = 2
    while (i + 4 <= bytes.length) {
      if (bytes[i] !== 0xff) break
      while (bytes[i + 1] === 0xff) i += 1
      const marker = bytes[i + 1]
      if (marker === undefined || marker === 0xd9 || marker === 0xda) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      const len = (bytes[i + 2] << 8) | bytes[i + 3]
      if (len < 2 || i + 2 + len > bytes.length) break
      const payload = bytes.subarray(i + 4, i + 2 + len)
      if (marker === 0xeb || marker === 0xe1 || marker === 0xed) {
        const chunkType = marker === 0xeb ? 'APP11' : marker === 0xe1 ? 'APP1' : 'APP13'
        const text = decodeLatin1Printable(payload)
        let detail = `${len} B`
        if (marker === 0xeb) {
          if (readAscii(payload, 0, 2) === 'JP' || /c2pa|jumb/i.test(text)) {
            hasC2pa = true
            detail = 'JPEG APP11 JUMBF / C2PA segment'
          }
        } else if (marker === 0xe1) {
          detail = readAscii(payload, 0, 4) === 'Exif' ? 'EXIF segment' : 'XMP / APP1 segment'
        } else {
          detail = 'IPTC / Photoshop APP13 segment'
        }
        chunks.push({ chunkType, byteLength: len, detail })
        analyzePayloadText(chunkType, text)
      }
      i += 2 + len
    }
  } else if (format === 'webp') {
    let i = 12
    while (i + 8 <= bytes.length) {
      const type = readAscii(bytes, i, i + 4)
      const len =
        (bytes[i + 4] | (bytes[i + 5] << 8) | (bytes[i + 6] << 16) | (bytes[i + 7] << 24)) >>> 0
      const dataStart = i + 8
      const dataEnd = dataStart + len
      if (dataEnd > bytes.length) break
      if (type === 'C2PA' || type === 'JUMB' || type === 'XMP ' || type === 'EXIF') {
        const payload = bytes.subarray(dataStart, dataEnd)
        const text = decodeLatin1Printable(payload)
        if (type === 'C2PA' || type === 'JUMB') hasC2pa = true
        chunks.push({
          chunkType: type.trim(),
          byteLength: len,
          detail: type === 'C2PA' || type === 'JUMB' ? 'WebP C2PA / JUMBF chunk' : `WebP ${type.trim()} chunk`,
        })
        analyzePayloadText(type.trim(), text)
      }
      i = dataEnd + (len & 1)
    }
  } else if (format === 'isobmff') {
    const hasJumbfUuid = hasBytesSequence(bytes, JUMBF_UUID)
    // Walk top-level ISOBMFF boxes skipping large mdat payloads so metadata placed
    // after mdat (common in iPhone HEIC/AVIF) is still scanned.
    const textParts: string[] = []
    let pos = 0
    while (pos + 8 <= bytes.length) {
      let boxSize = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0
      const boxType = readAscii(bytes, pos + 4, pos + 8)
      let hdr = 8
      if (boxSize === 1 && pos + 16 <= bytes.length) {
        const hi = ((bytes[pos + 8] << 24) | (bytes[pos + 9] << 16) | (bytes[pos + 10] << 8) | bytes[pos + 11]) >>> 0
        const lo = ((bytes[pos + 12] << 24) | (bytes[pos + 13] << 16) | (bytes[pos + 14] << 8) | bytes[pos + 15]) >>> 0
        boxSize = hi * 0x100000000 + lo
        hdr = 16
      } else if (boxSize === 0) {
        boxSize = bytes.length - pos
      }
      if (boxSize < hdr || pos + boxSize > bytes.length) break
      if (boxType !== 'mdat' && (boxType === 'meta' || boxType === 'uuid' || boxType === 'jumb' || boxType === 'XMP ')) {
        textParts.push(decodeLatin1Printable(bytes.subarray(pos + hdr, pos + boxSize), 256 * 1024))
      }
      pos += boxSize
    }
    const text = textParts.length ? textParts.join('\n') : decodeLatin1Printable(bytes, 32768)
    if (hasJumbfUuid || /\bc2pa\b/i.test(text)) {
      hasC2pa = true
      chunks.push({
        chunkType: 'uuid/jumb',
        byteLength: bytes.length,
        detail: 'ISOBMFF JUMBF / C2PA container',
      })
    }
    analyzePayloadText('ISOBMFF', text)
  } else if (format === 'svg') {
    const svgText = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    const scanBlock = (chunkType: string, raw: string, detail: string) => {
      chunks.push({ chunkType, byteLength: raw.length, detail })
      analyzePayloadText(chunkType, raw)
    }

    for (const m of svgText.matchAll(SVG_C2PA_BLOCK_RE)) {
      hasC2pa = true
      scanBlock('c2pa:manifest', m[0], 'SVG C2PA Content Credentials element')
    }
    for (const range of findSvgMetadataRanges(svgText)) {
      const block = svgText.slice(range.start, range.end)
      if (/\bc2pa\b|jumb|content\s+credentials/i.test(block)) hasC2pa = true
      scanBlock('SVG <metadata>', block, 'SVG XML metadata block (XMP / RDF / C2PA)')
    }
    for (const m of svgText.matchAll(SVG_DESC_BLOCK_RE)) {
      if (SVG_PROVENANCE_COMMENT_RE.test(m[0])) {
        if (/\bc2pa\b|jumb|content\s+credentials/i.test(m[0])) hasC2pa = true
        scanBlock('SVG <desc>', m[0], 'AI / provenance description inside SVG')
      }
    }
    for (const m of svgText.matchAll(SVG_XMP_BLOCK_RE)) {
      if (/\bc2pa\b|jumb|content\s+credentials/i.test(m[0])) hasC2pa = true
      scanBlock('x:xmpmeta', m[0], 'Embedded XMP metadata block')
    }
    for (const m of svgText.matchAll(SVG_RDF_BLOCK_RE)) {
      if (/\bc2pa\b|jumb|content\s+credentials/i.test(m[0])) hasC2pa = true
      scanBlock('rdf:RDF', m[0], 'Embedded RDF provenance block')
    }
    for (const m of svgText.matchAll(SVG_XPACKET_RE)) {
      scanBlock('xpacket', m[0], 'Embedded Adobe XMP packet')
    }
    for (const m of svgText.matchAll(SVG_COMMENT_RE)) {
      const body = m[1] ?? ''
      if (SVG_PROVENANCE_COMMENT_RE.test(body)) {
        if (/\bc2pa\b|jumb|content\s+credentials/i.test(body)) hasC2pa = true
        scanBlock('XML comment', m[0], 'AI / provenance comment inside SVG')
      }
    }
    for (const m of svgText.matchAll(SVG_PROVENANCE_ATTR_RE)) {
      if (/c2pa/i.test(m[0])) hasC2pa = true
      if (/ai-generated|ai-source|generator|provenance/i.test(m[0])) hasAiProvenance = true
      scanBlock('SVG attr', m[0].trim(), 'Provenance / C2PA namespace or data attribute')
    }
  } else if (format === 'pdf') {
    // Scan head & tail of PDF plus bounded FlateDecode /ObjStm and /Metadata streams
    let text: string
    if (bytes.length <= 262144) {
      text = decodeLatin1Printable(bytes, bytes.length)
    } else {
      const head = decodeLatin1Printable(bytes.subarray(0, 131072), 131072)
      const tail = decodeLatin1Printable(bytes.subarray(bytes.length - 131072), 131072)
      text = `${head} ${tail}`
    }
    const inflatedText = inflatePdfFlateStreamsText(bytes)
    const combinedText = inflatedText ? `${text} ${inflatedText}` : text
    scanPdfProvenanceText(combinedText, chunks, analyzePayloadText)
  }

  return {
    format,
    hasC2pa,
    hasAiProvenance,
    hasPromptLeak,
    detectedSources: Array.from(sources),
    chunks,
    extractedTextSnippets: snippets.slice(0, 8),
    canStripLosslessly:
      format === 'png' ||
      format === 'jpeg' ||
      format === 'webp' ||
      format === 'svg' ||
      format === 'pdf',
  }
}

export function stripSvgProvenance(bytes: Uint8Array): {
  cleanedBytes: Uint8Array
  removedBytes: number
  verifyScan: ProvenanceScanResult
} {
  const original = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  const metaRanges = findSvgMetadataRanges(original)
  let withoutMeta = ''
  let metaCursor = 0
  for (const range of metaRanges) {
    withoutMeta += original.slice(metaCursor, range.start)
    const block = original.slice(range.start, range.end)
    if (!(SVG_PROVENANCE_COMMENT_RE.test(block) || /<(?:c2pa:|x:xmpmeta|rdf:RDF)/i.test(block))) {
      withoutMeta += block
    }
    metaCursor = range.end
  }
  withoutMeta += original.slice(metaCursor)
  let cleaned = withoutMeta
    .replace(SVG_C2PA_BLOCK_RE, '')
    .replace(SVG_DESC_BLOCK_RE, (block) =>
      SVG_PROVENANCE_COMMENT_RE.test(block) ? '' : block,
    )
    .replace(SVG_XMP_BLOCK_RE, '')
    .replace(SVG_RDF_BLOCK_RE, '')
    .replace(SVG_XPACKET_RE, '')
    .replace(SVG_COMMENT_RE, (full, inner: string) =>
      SVG_PROVENANCE_COMMENT_RE.test(inner) ? '' : full,
    )
    .replace(SVG_PROVENANCE_ATTR_RE, '')
    .replace(/\n[ \t]*\n[ \t]*\n+/g, '\n\n')
  const cleanedBytes = new TextEncoder().encode(cleaned)
  const verifyScan = scanFileProvenance(cleanedBytes, 'cleaned.svg')
  return {
    cleanedBytes,
    removedBytes: Math.max(0, bytes.length - cleanedBytes.length),
    verifyScan,
  }
}

export function stripFileProvenance(
  bytes: Uint8Array,
  fileName?: string,
): StripProvenanceResult | null {
  const format = detectFormatFromBytes(bytes, fileName)
  if (format === 'svg') {
    const svgStripped = stripSvgProvenance(bytes)
    return {
      cleanedBytes: svgStripped.cleanedBytes,
      format: 'svg' as unknown as StripFormat,
      removedBytes: svgStripped.removedBytes,
      verifyScan: svgStripped.verifyScan,
    }
  }
  const stripped = stripMetadata(bytes)
  if (!stripped) return null
  const verifyScan = scanFileProvenance(stripped.bytes)
  return {
    cleanedBytes: stripped.bytes,
    format: stripped.format,
    removedBytes: stripped.removedBytes,
    verifyScan,
  }
}

export function createSyntheticC2paSampleSvg(): Uint8Array {
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generated by Anthropic Claude · C2PA Content Credentials attached -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:c2pa="https://c2pa.org/specifications/1.3" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" width="240" height="120" viewBox="0 0 240 120" data-c2pa-source="anthropic-claude" role="img" aria-label="WITHOUT. Vector Sample">
  <metadata>
    <c2pa:manifest>jumb c2pa.created Anthropic Claude Content Credentials trainedAlgorithmicMedia</c2pa:manifest>
    <rdf:RDF>
      <rdf:Description digitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia" generator="Claude" />
    </rdf:RDF>
  </metadata>
  <rect width="240" height="120" fill="#f3f3ef"/>
  <rect width="240" height="10" fill="#d4ff00"/>
  <rect x="20" y="34" width="200" height="62" fill="none" stroke="#000" stroke-width="2"/>
  <text x="120" y="73" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="22" font-weight="900" fill="#000">WITHOUT.</text>
</svg>
`
  return new TextEncoder().encode(svg)
}

export async function stripPdfProvenance(bytes: Uint8Array): Promise<Uint8Array> {
  const { PDFDict, PDFDocument, PDFName, PDFRef, PDFStream } = await import('pdf-lib')
  const pdfDoc = await PDFDocument.load(bytes, {
    updateMetadata: false,
    ignoreEncryption: true,
  })
  if (pdfDoc.isEncrypted) {
    throw new Error('Encrypted PDF cannot be safely stripped without decrypting it first.')
  }

  const deleteDictEntryAndRef = (
    dict: { get(k: unknown): unknown; delete(k: unknown): boolean },
    keyName: string,
  ) => {
    const key = PDFName.of(keyName)
    const val = dict.get(key)
    if (val) {
      dict.delete(key)
      if (val instanceof PDFRef) {
        pdfDoc.context.delete(val)
      }
    }
  }

  // 1. Delete /Info dictionary & indirect object from trailer (strips Producer/Creator/Keywords/Custom AI tags)
  const infoRef = pdfDoc.context.trailerInfo.Info
  if (infoRef) {
    if (infoRef instanceof PDFRef) {
      pdfDoc.context.delete(infoRef)
    }
    delete pdfDoc.context.trailerInfo.Info
  }

  // 2. Delete Document Catalog /Metadata (XMP/C2PA) and /PieceInfo
  deleteDictEntryAndRef(pdfDoc.catalog, 'Metadata')
  deleteDictEntryAndRef(pdfDoc.catalog, 'PieceInfo')

  // 3. Delete Page-level /Metadata and /PieceInfo
  for (const page of pdfDoc.getPages()) {
    deleteDictEntryAndRef(page.node, 'Metadata')
    deleteDictEntryAndRef(page.node, 'PieceInfo')
  }

  // Collect AcroForm XFA refs so we never delete interactive XML form payloads.
  const xfaRefs = new Set<string>()
  const acroForm = pdfDoc.catalog.get(PDFName.of('AcroForm'))
  const acroDict = acroForm instanceof PDFDict ? acroForm : (acroForm instanceof PDFRef ? pdfDoc.context.lookup(acroForm) : undefined)
  if (acroDict instanceof PDFDict) {
    const xfa = acroDict.get(PDFName.of('XFA'))
    if (xfa instanceof PDFRef) xfaRefs.add(xfa.toString())
  }
  // 4. Purge any remaining orphaned /Type /Metadata or /Subtype /XML streams and any XObject/dict /Metadata or /PieceInfo links
  const metadataRefsToDelete: Array<Parameters<typeof pdfDoc.context.delete>[0]> = []
  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream) {
      const typeVal = obj.dict.get(PDFName.of('Type'))
      const subtypeVal = obj.dict.get(PDFName.of('Subtype'))
      if (
        typeVal === PDFName.of('Metadata') ||
        (subtypeVal === PDFName.of('XML') && !xfaRefs.has(ref.toString()))
      ) {
        metadataRefsToDelete.push(ref)
      } else {
        obj.dict.delete(PDFName.of('Metadata'))
        obj.dict.delete(PDFName.of('PieceInfo'))
      }
    } else if (obj instanceof PDFDict) {
      obj.delete(PDFName.of('Metadata'))
      obj.delete(PDFName.of('PieceInfo'))
    }
  }
  for (const ref of metadataRefsToDelete) {
    pdfDoc.context.delete(ref)
  }

  const saved = await pdfDoc.save({
    useObjectStreams: false,
    updateFieldAppearances: false,
  })
  return new Uint8Array(saved)
}

// ============================================================================
// E. Synthetic C2PA + LSB Demo PNG Builder
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const len = data.length
  out[0] = (len >>> 24) & 0xff
  out[1] = (len >>> 16) & 0xff
  out[2] = (len >>> 8) & 0xff
  out[3] = len & 0xff
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  const crc = crc32(out.subarray(4, 8 + len))
  out[8 + len] = (crc >>> 24) & 0xff
  out[9 + len] = (crc >>> 16) & 0xff
  out[10 + len] = (crc >>> 8) & 0xff
  out[11 + len] = crc & 0xff
  return out
}

export function createSyntheticC2paSamplePng(): Uint8Array {
  const width = 64
  const height = 64

  // IHDR: 64x64, 8-bit RGB (colorType=2)
  const ihdr = new Uint8Array(13)
  ihdr[3] = width
  ihdr[7] = height
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB

  // caBX JUMBF box payload
  const enc = new TextEncoder()
  const cabxData = enc.encode(
    'jumb\0c2pa\0Anthropic Claude Content Credentials · c2pa.created · http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
  )

  // tEXt chunk: Software\0Claude Artifact Generator
  const textData = enc.encode('Software\0Claude Artifact Generator')

  // Pack a subtle demo LSB stego header into the first rows + structured pattern so LSB X-Ray lights up!
  const lsbSecret = enc.encode('C2PA_STEGO_DEMO_WATERMARK_V2\0')
  const secretBits: number[] = []
  for (const byte of lsbSecret) {
    for (let k = 7; k >= 0; k--) {
      secretBits.push((byte >>> k) & 1)
    }
  }

  const rowBytes = 1 + width * 3
  const raw = new Uint8Array(height * rowBytes)
  let bitCursor = 0
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowBytes
    raw[rowOff] = 0 // filter None
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 3
      let r = ((x * 4) & 0xfe)
      let g = ((y * 4) & 0xfe)
      let b = (160 + ((x + y) % 40)) & 0xfe
      if (bitCursor < secretBits.length) {
        r |= secretBits[bitCursor++]
        if (bitCursor < secretBits.length) g |= secretBits[bitCursor++]
        if (bitCursor < secretBits.length) b |= secretBits[bitCursor++]
      } else if (((x >> 3) + (y >> 3)) % 2 === 0) {
        // Subtle checkerboard LSB watermark pattern visible in LSB X-Ray mode
        r |= 1
        g |= 1
        b |= 1
      }
      raw[px] = r
      raw[px + 1] = g
      raw[px + 2] = b
    }
  }

  // Uncompressed zlib stream (raw.length = 12352 < 65535 -> single store block)
  const len = raw.length
  const nlen = (~len) & 0xffff
  const zlib = new Uint8Array(2 + 5 + len + 4)
  zlib[0] = 0x78
  zlib[1] = 0x01
  zlib[2] = 0x01 // final block, uncompressed
  zlib[3] = len & 0xff
  zlib[4] = (len >>> 8) & 0xff
  zlib[5] = nlen & 0xff
  zlib[6] = (nlen >>> 8) & 0xff
  zlib.set(raw, 7)
  const adler = adler32(raw)
  zlib[7 + len] = (adler >>> 24) & 0xff
  zlib[8 + len] = (adler >>> 16) & 0xff
  zlib[9 + len] = (adler >>> 8) & 0xff
  zlib[10 + len] = adler & 0xff

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunks = [
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('caBX', cabxData),
    makePngChunk('tEXt', textData),
    makePngChunk('IDAT', zlib),
    makePngChunk('IEND', new Uint8Array(0)),
  ]
  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.length
  }
  return out
}

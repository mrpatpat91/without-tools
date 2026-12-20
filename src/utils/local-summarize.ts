import type { Locale } from '../types'

export type SummaryMode = 'bullets' | 'tldr' | 'actions' | 'keyterms'
export type SummaryLength = 'short' | 'medium' | 'long'
export type SummaryEngine = 'chrome-builtin-ai' | 'local-extractive'

export interface LocalSummaryOptions {
  mode: SummaryMode
  length: SummaryLength
  locale: Locale
}

export interface LocalSummaryResult {
  engine: SummaryEngine
  summaryText: string
  bullets: string[]
  keyPhrases: string[]
  originalWords: number
  summaryWords: number
  reductionPercent: number
  readingTimeSavedMinutes: number
}

export interface BuiltInSummarizerSupport {
  supported: boolean
  api: 'Summarizer' | 'ai.summarizer' | 'LanguageModel' | 'none'
}

interface ChromeSummarizerInstance {
  summarize(input: string, options?: { signal?: AbortSignal }): Promise<string>
  destroy?: () => void
}

interface ChromeSummarizerConstructor {
  availability?: (options?: Record<string, unknown>) => Promise<string>
  create: (options?: Record<string, unknown>) => Promise<ChromeSummarizerInstance>
}

interface LegacyAiNamespace {
  summarizer?: {
    capabilities?: () => Promise<{ available?: string }>
    create: (options?: Record<string, unknown>) => Promise<ChromeSummarizerInstance>
  }
}

interface GlobalWithBuiltInAi {
  Summarizer?: ChromeSummarizerConstructor
  LanguageModel?: unknown
  ai?: LegacyAiNamespace
}

const STOPWORDS = new Set([
  // English
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'been',
  'have', 'has', 'had', 'not', 'but', 'you', 'your', 'our', 'their', 'they', 'them',
  'will', 'would', 'could', 'should', 'can', 'may', 'might', 'about', 'into', 'over',
  'after', 'before', 'between', 'under', 'above', 'such', 'than', 'then', 'when',
  'where', 'which', 'while', 'who', 'whom', 'what', 'how', 'why', 'all', 'any', 'both',
  'each', 'more', 'most', 'other', 'some', 'only', 'also', 'very', 'just', 'there',
  'here', 'its', 'his', 'her', 'she', 'him', 'out', 'use', 'using', 'used',
  // German
  'der', 'die', 'das', 'und', 'oder', 'aber', 'nicht', 'ein', 'eine', 'einen', 'einem',
  'einer', 'eines', 'ist', 'sind', 'war', 'waren', 'sein', 'wird', 'werden', 'wurde',
  'wurden', 'haben', 'hat', 'hatte', 'hatten', 'mit', 'von', 'für', 'auf', 'aus', 'bei',
  'nach', 'über', 'unter', 'durch', 'gegen', 'ohne', 'zum', 'zur', 'vom', 'beim', 'ins',
  'als', 'wie', 'auch', 'noch', 'nur', 'schon', 'sehr', 'mehr', 'dass', 'weil', 'wenn',
  'denn', 'doch', 'hier', 'dort', 'dann', 'jetzt', 'wir', 'ihr', 'sie', 'uns', 'euch',
  'sich', 'dies', 'diese', 'dieser', 'dieses', 'alle', 'kann', 'können',
])

const ACTION_PATTERN =
  /\b(?:to[- ]?do|action\s*item|must|should|need\s+to|needs\s+to|please|ensure|verify|review|update|fix|deploy|send|schedule|complete|prepare|deadline|due\s+by|by\s+(?:monday|tuesday|wednesday|thursday|friday|eod|eow)|muss|müssen|sollte|sollten|bitte|prüfen|aktualisieren|erledigen|senden|planen|frist|bis\s+(?:montag|dienstag|mittwoch|donnerstag|freitag))\b|\?$/i

export function detectBuiltInSummarizerSupport(
  scope: unknown = globalThis,
): BuiltInSummarizerSupport {
  try {
    if (!scope || typeof scope !== 'object') {
      return { supported: false, api: 'none' }
    }
    const g = scope as GlobalWithBuiltInAi
    if ('Summarizer' in g && g.Summarizer && typeof g.Summarizer.create === 'function') {
      return { supported: true, api: 'Summarizer' }
    }
    if (g.ai?.summarizer && typeof g.ai.summarizer.create === 'function') {
      return { supported: true, api: 'ai.summarizer' }
    }
    if ('LanguageModel' in g && g.LanguageModel) {
      return { supported: true, api: 'LanguageModel' }
    }
    return { supported: false, api: 'none' }
  } catch {
    return { supported: false, api: 'none' }
  }
}

export function countWords(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)
  return matches ? matches.length : 0
}

function tokenizeWords(text: string): string[] {
  const matches = text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)
  if (!matches) return []
  return matches.filter((w) => !STOPWORDS.has(w))
}

interface ParsedSentence {
  index: number
  text: string
  tokens: string[]
  tokenSet: Set<string>
  nearHeading: boolean
}

function splitSentences(text: string, locale: Locale): ParsedSentence[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)

  const results: ParsedSentence[] = []
  let idx = 0
  let prevWasHeading = false

  const hasSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  const segmenter = hasSegmenter
    ? new Intl.Segmenter(locale === 'de' ? 'de' : 'en', { granularity: 'sentence' })
    : null

  for (const para of paragraphs) {
    const isHeading =
      /^#{1,6}\s+/.test(para) ||
      (para.length <= 90 && !/[.!?]$/.test(para) && !para.includes('\n'))

    if (isHeading) {
      prevWasHeading = true
      continue
    }

    const cleanedPara = para.replace(/\s+/g, ' ').trim()
    const rawSentences: string[] = []
    if (segmenter) {
      for (const seg of segmenter.segment(cleanedPara)) {
        const s = seg.segment.trim()
        if (s.length >= 12) rawSentences.push(s)
      }
    } else {
      for (const s of cleanedPara.split(/(?<=[.!?])\s+/)) {
        const trimmed = s.trim()
        if (trimmed.length >= 12) rawSentences.push(trimmed)
      }
    }

    for (let i = 0; i < rawSentences.length; i++) {
      const sentenceText = rawSentences[i]
      const tokens = tokenizeWords(sentenceText)
      results.push({
        index: idx++,
        text: sentenceText,
        tokens,
        tokenSet: new Set(tokens),
        nearHeading: prevWasHeading && i === 0,
      })
    }
    prevWasHeading = false
  }

  return results
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const item of a) {
    if (b.has(item)) intersection += 1
  }
  const union = a.size + b.size - intersection
  return union === 0 ? 0 : intersection / union
}

function extractKeyPhrases(sentences: ParsedSentence[], maxCount: number): string[] {
  const freq = new Map<string, number>()
  for (const s of sentences) {
    for (const token of s.tokens) {
      if (token.length >= 4 && !/^\d+$/.test(token)) {
        freq.set(token, (freq.get(token) ?? 0) + 1)
      }
    }
    for (let i = 0; i < s.tokens.length - 1; i++) {
      const a = s.tokens[i]
      const b = s.tokens[i + 1]
      if (a.length >= 3 && b.length >= 3 && a !== b) {
        const bigram = `${a} ${b}`
        freq.set(bigram, (freq.get(bigram) ?? 0) + 1.4)
      }
    }
  }
  return Array.from(freq.entries())
    .sort((x, y) => y[1] - x[1])
    .slice(0, maxCount)
    .map(([phrase]) => phrase)
}

function targetSentenceCount(total: number, length: SummaryLength): number {
  if (total <= 1) return total
  const base = length === 'short' ? 3 : length === 'medium' ? 5 : 8
  return Math.max(1, Math.min(total, base))
}

export function summarizeExtractive(
  text: string,
  options: LocalSummaryOptions,
): LocalSummaryResult {
  const trimmed = text.trim()
  const originalWords = countWords(trimmed)

  if (!trimmed) {
    return {
      engine: 'local-extractive',
      summaryText: '',
      bullets: [],
      keyPhrases: [],
      originalWords: 0,
      summaryWords: 0,
      reductionPercent: 0,
      readingTimeSavedMinutes: 0,
    }
  }

  const sentences = splitSentences(trimmed, options.locale)
  if (sentences.length === 0) {
    return {
      engine: 'local-extractive',
      summaryText: trimmed,
      bullets: [trimmed],
      keyPhrases: [],
      originalWords,
      summaryWords: originalWords,
      reductionPercent: 0,
      readingTimeSavedMinutes: 0,
    }
  }

  // Word frequency table
  const tf = new Map<string, number>()
  let maxTf = 1
  for (const s of sentences) {
    for (const tok of s.tokens) {
      const next = (tf.get(tok) ?? 0) + 1
      tf.set(tok, next)
      if (next > maxTf) maxTf = next
    }
  }

  const scored = sentences.map((s) => {
    const tfScore =
      s.tokens.length > 0
        ? s.tokens.reduce((sum, tok) => sum + (tf.get(tok) ?? 0) / maxTf, 0) /
          Math.sqrt(s.tokens.length)
        : 0

    // Lead and conclusion sentences carry higher informational weight
    const relPos = sentences.length > 1 ? s.index / (sentences.length - 1) : 0
    const positionWeight = relPos < 0.2 ? 1.25 : relPos > 0.85 ? 1.1 : 1.0

    // Numbers, percentages, currency, and capitalized entities
    const numericHits = (s.text.match(/\b\d+(?:[.,]\d+)?%?\b/g) ?? []).length
    const entityHits = (s.text.match(/(?<!^)\b[A-ZÄÖÜ][a-zäöüß]{2,}\b/g) ?? []).length
    const densityBoost = 1 + Math.min(0.4, numericHits * 0.1 + entityHits * 0.05)

    const headingBoost = s.nearHeading ? 1.2 : 1.0
    const isAction = ACTION_PATTERN.test(s.text)
    const actionBoost = options.mode === 'actions' ? (isAction ? 2.4 : 0.45) : 1.0

    return {
      sentence: s,
      isAction,
      score: tfScore * positionWeight * densityBoost * headingBoost * actionBoost,
    }
  })

  const limit = targetSentenceCount(sentences.length, options.length)
  const candidates =
    options.mode === 'actions' && scored.some((item) => item.isAction)
      ? scored.filter((item) => item.isAction).sort((a, b) => b.score - a.score)
      : [...scored].sort((a, b) => b.score - a.score)

  const chosen: ParsedSentence[] = []
  for (const cand of candidates) {
    if (chosen.length >= limit) break
    const tooSimilar = chosen.some(
      (existing) => jaccardSimilarity(existing.tokenSet, cand.sentence.tokenSet) > 0.55,
    )
    if (!tooSimilar) {
      chosen.push(cand.sentence)
    }
  }

  // Restore original document order for coherent reading
  chosen.sort((a, b) => a.index - b.index)
  const keyPhrases = extractKeyPhrases(sentences, options.length === 'short' ? 6 : 10)

  const bullets = chosen.map((s) => s.text)
  let summaryText: string
  if (options.mode === 'tldr') {
    summaryText = bullets.join(' ')
  } else if (options.mode === 'keyterms') {
    const heading = options.locale === 'de' ? 'Wichtige Begriffe:' : 'Key Terms:'
    summaryText = [
      ...bullets.map((b) => `- ${b}`),
      '',
      `${heading} ${keyPhrases.join(', ')}`,
    ].join('\n')
  } else {
    summaryText = bullets.map((b) => `- ${b}`).join('\n')
  }

  const summaryWords = countWords(summaryText)
  const reductionPercent =
    originalWords > 0
      ? Math.max(0, Math.round(((originalWords - summaryWords) / originalWords) * 100))
      : 0
  const readingTimeSavedMinutes = Math.max(
    0,
    Math.round(((originalWords - summaryWords) / 220) * 10) / 10,
  )

  return {
    engine: 'local-extractive',
    summaryText,
    bullets,
    keyPhrases,
    originalWords,
    summaryWords,
    reductionPercent,
    readingTimeSavedMinutes,
  }
}

function raceWithTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort()
      reject(new Error('timeout'))
    }, ms)
    promise.then(
      (val) => {
        clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

export async function runLocalSummary(
  text: string,
  options: LocalSummaryOptions & { signal?: AbortSignal },
): Promise<LocalSummaryResult> {
  const extractive = summarizeExtractive(text, options)
  if (!text.trim()) return extractive

  const support = detectBuiltInSummarizerSupport()
  if (!support.supported || support.api === 'LanguageModel') {
    return extractive
  }

  const typeMap: Record<SummaryMode, string> = {
    bullets: 'key-points',
    tldr: 'tldr',
    actions: 'key-points',
    keyterms: 'key-points',
  }

  const internalController = new AbortController()
  const onExternalAbort = () => internalController.abort()
  if (options.signal) {
    if (options.signal.aborted) return extractive
    options.signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  try {
    const g = globalThis as GlobalWithBuiltInAi
    let instance: ChromeSummarizerInstance | null = null

    if (support.api === 'Summarizer' && g.Summarizer) {
      const avail = g.Summarizer.availability
        ? await raceWithTimeout(g.Summarizer.availability(), 1500, internalController)
        : 'available'
      if (avail === 'available' || avail === 'readily') {
        instance = await raceWithTimeout(
          g.Summarizer.create({
            type: typeMap[options.mode],
            format: options.mode === 'tldr' ? 'plain-text' : 'markdown',
            length: options.length,
            signal: internalController.signal,
          }),
          1500,
          internalController,
        )
      }
    } else if (support.api === 'ai.summarizer' && g.ai?.summarizer) {
      const caps = g.ai.summarizer.capabilities
        ? await raceWithTimeout(g.ai.summarizer.capabilities(), 1500, internalController)
        : { available: 'readily' }
      if (caps.available === 'readily' || caps.available === 'available') {
        instance = await raceWithTimeout(
          g.ai.summarizer.create({
            type: typeMap[options.mode],
            format: options.mode === 'tldr' ? 'plain-text' : 'markdown',
            length: options.length,
            signal: internalController.signal,
          }),
          1500,
          internalController,
        )
      }
    }

    if (!instance) return extractive
    try {
      const aiOutput = (
        await raceWithTimeout(
          instance.summarize(text, { signal: internalController.signal }),
          8000,
          internalController,
        )
      ).trim()
      if (!aiOutput) return extractive
      const summaryWords = countWords(aiOutput)
      const originalWords = extractive.originalWords
      const reductionPercent =
        originalWords > 0
          ? Math.max(0, Math.round(((originalWords - summaryWords) / originalWords) * 100))
          : 0
      return {
        ...extractive,
        engine: 'chrome-builtin-ai',
        summaryText: aiOutput,
        summaryWords,
        reductionPercent,
        readingTimeSavedMinutes: Math.max(
          0,
          Math.round(((originalWords - summaryWords) / 220) * 10) / 10,
        ),
      }
    } finally {
      instance.destroy?.()
    }
  } catch {
    return extractive
  } finally {
    options.signal?.removeEventListener('abort', onExternalAbort)
  }
}

export const SAMPLE_ARTICLE_EN = `# Q4 Infrastructure & Privacy Review

Our engineering team migrated 14 internal document workflows to local browser execution during Q4. By removing server-side file uploads, average latency dropped by 68% and monthly cloud storage costs fell from $4,200 to $310.

Security audits confirmed zero third-party data egress across all client-side tools. Customers in healthcare and legal sectors specifically highlighted local-first processing as their main purchasing criterion.

## Next Steps & Action Items

The platform team must complete the CSP strict-mode rollout by Friday. Please verify that all PDF workers terminate cleanly after export. We should also publish an updated privacy benchmark report before the Q1 enterprise launch.`

export const SAMPLE_ARTICLE_DE = `# Q4 Infrastruktur- & Datenschutz-Review

Unser Engineering-Team hat im vierten Quartal 14 interne Dokumenten-Workflows auf lokale Browser-Ausführung umgestellt. Durch den Wegfall von Server-Uploads sank die durchschnittliche Latenz um 68 % und die monatlichen Cloud-Speicherkosten fielen von 4.200 € auf 310 €.

Sicherheitsaudits bestätigten null Datenabfluss an Drittanbieter in allen clientseitigen Tools. Kunden aus dem Gesundheits- und Rechtssektor nannten die lokale Verarbeitung ausdrücklich als wichtigstes Kaufkriterium.

## Nächste Schritte & Aufgaben

Das Plattform-Team muss den CSP-Strict-Mode-Rollout bis Freitag abschließen. Bitte prüfen, ob alle PDF-Worker nach dem Export sauber beendet werden. Außerdem sollten wir vor dem Q1-Enterprise-Launch einen aktualisierten Datenschutz-Benchmark veröffentlichen.`

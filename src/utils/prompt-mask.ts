export type MaskEntityType = 'email' | 'iban' | 'phone' | 'ip' | 'card' | 'secret' | 'vat' | 'term'

export interface MaskOptions {
  email?: boolean
  iban?: boolean
  phone?: boolean
  ip?: boolean
  card?: boolean
  secret?: boolean
  vat?: boolean
  customTerms?: string
}

export interface MaskMapping {
  placeholder: string
  original: string
  type: MaskEntityType
}

export interface MaskResult {
  maskedText: string
  mappings: MaskMapping[]
  countsByType: Record<MaskEntityType, number>
}

export interface RestoreResult {
  restoredText: string
  restoredCount: number
}

interface MatchSpan {
  start: number
  end: number
  original: string
  type: MaskEntityType
  priority: number
}

const PLACEHOLDER_PREFIX: Record<MaskEntityType, string> = {
  email: 'EMAIL',
  iban: 'IBAN',
  phone: 'PHONE',
  ip: 'IP',
  card: 'CARD',
  secret: 'SECRET',
  vat: 'VAT_ID',
  term: 'TERM',
}

const ALL_TYPES: readonly MaskEntityType[] = [
  'email',
  'iban',
  'phone',
  'ip',
  'card',
  'secret',
  'vat',
  'term',
]

export function isValidLuhn(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false
  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48
    if (doubleNext) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function parseCustomTerms(raw: string | undefined): string[] {
  if (!raw) return []
  const seen = new Set<string>()
  const terms: string[] = []
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    terms.push(trimmed)
  }
  return terms.sort((a, b) => b.length - a.length)
}

function isLikelyDate(value: string): boolean {
  return /^\d{4}[-/.]\d{2}[-/.]\d{2}$/.test(value) || /^\d{2}[-/.]\d{2}[-/.]\d{4}$/.test(value)
}

function isValidIbanCandidate(value: string): boolean {
  const compact = value.replace(/\s+/g, '')
  if (compact.length < 15 || compact.length > 34) return false
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(compact)) return false
  if (compact.startsWith('DE') && compact.length !== 22) return false
  const digitCount = (compact.match(/\d/g) ?? []).length
  return digitCount >= 10
}

function collectRegexSpans(
  input: string,
  regex: RegExp,
  type: MaskEntityType,
  priority: number,
  spans: MatchSpan[],
  validate?: (match: string) => boolean,
): void {
  regex.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(input)) !== null) {
    const value = match[0]
    if (!value) {
      regex.lastIndex += 1
      continue
    }
    if (validate && !validate(value)) continue
    spans.push({
      start: match.index,
      end: match.index + value.length,
      original: value,
      type,
      priority,
    })
  }
}

export function anonymizeText(input: string, options: MaskOptions = {}): MaskResult {
  const countsByType: Record<MaskEntityType, number> = {
    email: 0,
    iban: 0,
    phone: 0,
    ip: 0,
    card: 0,
    secret: 0,
    vat: 0,
    term: 0,
  }

  if (!input) {
    return { maskedText: '', mappings: [], countsByType }
  }

  const enabled = {
    email: options.email !== false,
    iban: options.iban !== false,
    phone: options.phone !== false,
    ip: options.ip !== false,
    card: options.card !== false,
    secret: options.secret !== false,
    vat: options.vat !== false,
  }

  const spans: MatchSpan[] = []

  // Priority 1: Secrets / API keys / JWTs / Bearer tokens
  if (enabled.secret) {
    const secretPatterns = [
      /\bBearer\s+[A-Za-z0-9\-._~+/]{16,}=*/g,
      /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
      /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
      /\bAKIA[0-9A-Z]{16}\b/g,
      /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
      /\bAIza[0-9A-Za-z_-]{30,}\b/g,
      /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    ]
    for (const pattern of secretPatterns) {
      collectRegexSpans(input, pattern, 'secret', 1, spans)
    }
  }

  // Priority 2: Emails
  if (enabled.email) {
    collectRegexSpans(
      input,
      /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      'email',
      2,
      spans,
    )
  }

  // Priority 3: IBANs
  if (enabled.iban) {
    collectRegexSpans(
      input,
      /\b[A-Za-z]{2}\d{2}(?:[ ]?[A-Za-z0-9]{4}){2,7}(?:[ ]?[A-Za-z0-9]{1,4})?\b/g,
      'iban',
      3,
      spans,
      isValidIbanCandidate,
    )
  }

  // Priority 4: German VAT / USt-IdNr
  if (enabled.vat) {
    collectRegexSpans(input, /\bDE\s?\d{9}\b/g, 'vat', 4, spans)
  }

  // Priority 5: Credit card numbers (Luhn-validated)
  if (enabled.card) {
    collectRegexSpans(
      input,
      /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g,
      'card',
      5,
      spans,
      (candidate) => {
        const digits = candidate.replace(/[ -]/g, '')
        return isValidLuhn(digits)
      },
    )
  }

  // Priority 6: IPv4 & IPv6
  if (enabled.ip) {
    collectRegexSpans(
      input,
      /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
      'ip',
      6,
      spans,
    )
    collectRegexSpans(
      input,
      /(?<![:\w])(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|:(?::[0-9a-fA-F]{1,4}){1,7})(?![:\w])/g,
      'ip',
      6,
      spans,
    )
  }

  // Priority 7: Phone numbers (DE/EU/US)
  if (enabled.phone) {
    collectRegexSpans(
      input,
      /(?<!\w)(?:\+\d{1,3}[\s.-]?(?:\(0?\d{1,5}\)|\d{1,5})|\(\d{2,5}\)|\b0\d{1,5}|\b[2-9]\d{2})[\s./-]?\d{2,5}(?:[\s./-]?\d{2,5}){0,3}(?!\w)/g,
      'phone',
      7,
      spans,
      (candidate) => {
        if (isLikelyDate(candidate)) return false
        const digits = candidate.replace(/\D/g, '')
        return digits.length >= 7 && digits.length <= 15
      },
    )
  }

  // Priority 8: Custom user terms
  const customTerms = parseCustomTerms(options.customTerms)
  for (const term of customTerms) {
    const escaped = escapeRegExp(term)
    const startsWord = /^[\p{L}\p{N}_]/u.test(term)
    const endsWord = /[\p{L}\p{N}_]$/u.test(term)
    const prefix = startsWord ? '(?<![\\p{L}\\p{N}_])' : ''
    const suffix = endsWord ? '(?![\\p{L}\\p{N}_])' : ''
    const pattern = new RegExp(`${prefix}${escaped}${suffix}`, 'giu')
    collectRegexSpans(input, pattern, 'term', 8, spans)
  }

  // Resolve overlaps: earlier start wins; on tie, higher priority (lower number) wins; then longer match wins
  spans.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start
    if (a.priority !== b.priority) return a.priority - b.priority
    return (b.end - b.start) - (a.end - a.start)
  })

  const accepted: MatchSpan[] = []
  let cursor = 0
  for (const span of spans) {
    if (span.start < cursor) continue
    accepted.push(span)
    cursor = span.end
  }

  const mappings: MaskMapping[] = []
  const valueToPlaceholder = new Map<string, string>()
  const existingPlaceholders = new Set(
    input.match(/\[(?:EMAIL|IBAN|PHONE|IP|CARD|SECRET|VAT_ID|TERM)_\d+\]/g) ?? [],
  )
  const nextIndex: Record<MaskEntityType, number> = {
    email: 0,
    iban: 0,
    phone: 0,
    ip: 0,
    card: 0,
    secret: 0,
    vat: 0,
    term: 0,
  }

  let output = ''
  let lastPos = 0

  for (const span of accepted) {
    output += input.slice(lastPos, span.start)
    const normalizedKey = span.type === 'term' || span.type === 'email' || span.type === 'iban'
      ? `${span.type}:${span.original.toLowerCase()}`
      : `${span.type}:${span.original}`

    let placeholder = valueToPlaceholder.get(normalizedKey)
    if (!placeholder) {
      do {
        nextIndex[span.type] += 1
        placeholder = `[${PLACEHOLDER_PREFIX[span.type]}_${nextIndex[span.type]}]`
      } while (existingPlaceholders.has(placeholder))
      existingPlaceholders.add(placeholder)
      valueToPlaceholder.set(normalizedKey, placeholder)
      mappings.push({
        placeholder,
        original: span.original,
        type: span.type,
      })
    }

    countsByType[span.type] += 1
    output += placeholder
    lastPos = span.end
  }

  output += input.slice(lastPos)

  // Ensure every key exists in countsByType
  for (const type of ALL_TYPES) {
    countsByType[type] = countsByType[type] ?? 0
  }

  return {
    maskedText: output,
    mappings,
    countsByType,
  }
}

export function restoreText(llmReply: string, mappings: readonly MaskMapping[]): RestoreResult {
  if (!llmReply || mappings.length === 0) {
    return { restoredText: llmReply, restoredCount: 0 }
  }

  const lookup = new Map<string, string>()
  for (const mapping of mappings) {
    lookup.set(mapping.placeholder, mapping.original)
  }

  let restoredCount = 0
  const restoredText = llmReply.replace(
    /\[(?:EMAIL|IBAN|PHONE|IP|CARD|SECRET|VAT_ID|TERM)_\d+\]/g,
    (token) => {
      const original = lookup.get(token)
      if (original === undefined) return token
      restoredCount += 1
      return original
    },
  )

  return { restoredText, restoredCount }
}

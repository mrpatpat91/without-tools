export type UnicodeCategory = 'invisible' | 'bidi' | 'space' | 'typography'

export interface BilingualLabel {
  de: string
  en: string
}

export interface UnicodeFinding {
  index: number
  char: string
  codePoint: number
  hex: string
  category: UnicodeCategory
  name: BilingualLabel
  securityNote?: BilingualLabel
}

export interface UnicodeInspection {
  findings: UnicodeFinding[]
  counts: Record<UnicodeCategory, number>
  total: number
  hasBidiWarning: boolean
}

export interface CleanOptions {
  removeInvisible: boolean
  removeBidi: boolean
  replaceSpaces: boolean
  normalizeTypography: boolean
}

export interface CleanResult {
  cleaned: string
  removedCount: number
  replacedCount: number
}

interface CharSpec {
  category: UnicodeCategory
  name: BilingualLabel
  replacement?: string
  securityNote?: BilingualLabel
}

const BIDI_SECURITY_NOTE: BilingualLabel = {
  de: 'Sicherheitswarnung: Bidirektionales Steuerzeichen (Trojan-Source-Risiko in Quellcode).',
  en: 'Security warning: Bidirectional control character (Trojan Source risk in source code).',
}

const CHAR_SPECS: Record<number, CharSpec> = {
  // Invisible & zero-width
  0x200b: { category: 'invisible', name: { de: 'Breitenloses Leerzeichen (ZWSP)', en: 'Zero-Width Space (ZWSP)' } },
  0x200c: { category: 'invisible', name: { de: 'Breitenloser Nichtverbinder (ZWNJ)', en: 'Zero-Width Non-Joiner (ZWNJ)' } },
  0x200d: { category: 'invisible', name: { de: 'Breitenloser Verbinder (ZWJ)', en: 'Zero-Width Joiner (ZWJ)' } },
  0x2060: { category: 'invisible', name: { de: 'Wortverbinder (Word Joiner)', en: 'Word Joiner' } },
  0xfeff: { category: 'invisible', name: { de: 'Byte Order Mark (BOM)', en: 'Byte Order Mark (BOM)' } },
  0x00ad: { category: 'invisible', name: { de: 'Bedingter Trennstrich (Soft Hyphen)', en: 'Soft Hyphen' } },
  0x034f: { category: 'invisible', name: { de: 'Kombinierender Graphem-Verbinder', en: 'Combining Grapheme Joiner' } },
  0x180e: { category: 'invisible', name: { de: 'Mongolisches Vokaltrennzeichen', en: 'Mongolian Vowel Separator' } },
  0x200e: { category: 'invisible', name: { de: 'Links-nach-Rechts-Zeichen (LRM)', en: 'Left-to-Right Mark (LRM)' } },
  0x200f: { category: 'invisible', name: { de: 'Rechts-nach-Links-Zeichen (RLM)', en: 'Right-to-Left Mark (RLM)' } },
  0x2061: { category: 'invisible', name: { de: 'Funktionsanwendung (unsichtbar)', en: 'Function Application' } },
  0x2062: { category: 'invisible', name: { de: 'Unsichtbares Malzeichen', en: 'Invisible Times' } },
  0x2063: { category: 'invisible', name: { de: 'Unsichtbares Trennzeichen', en: 'Invisible Separator' } },
  0x2064: { category: 'invisible', name: { de: 'Unsichtbares Pluszeichen', en: 'Invisible Plus' } },

  // Bidi overrides & isolates (Trojan Source)
  0x202a: { category: 'bidi', name: { de: 'Links-nach-Rechts-Einbettung (LRE)', en: 'Left-to-Right Embedding (LRE)' }, securityNote: BIDI_SECURITY_NOTE },
  0x202b: { category: 'bidi', name: { de: 'Rechts-nach-Links-Einbettung (RLE)', en: 'Right-to-Left Embedding (RLE)' }, securityNote: BIDI_SECURITY_NOTE },
  0x202c: { category: 'bidi', name: { de: 'Richtungsformatierung beenden (PDF)', en: 'Pop Directional Formatting (PDF)' }, securityNote: BIDI_SECURITY_NOTE },
  0x202d: { category: 'bidi', name: { de: 'Links-nach-Rechts-Überschreibung (LRO)', en: 'Left-to-Right Override (LRO)' }, securityNote: BIDI_SECURITY_NOTE },
  0x202e: { category: 'bidi', name: { de: 'Rechts-nach-Links-Überschreibung (RLO)', en: 'Right-to-Left Override (RLO)' }, securityNote: BIDI_SECURITY_NOTE },
  0x2066: { category: 'bidi', name: { de: 'Links-nach-Rechts-Isolierung (LRI)', en: 'Left-to-Right Isolate (LRI)' }, securityNote: BIDI_SECURITY_NOTE },
  0x2067: { category: 'bidi', name: { de: 'Rechts-nach-Links-Isolierung (RLI)', en: 'Right-to-Left Isolate (RLI)' }, securityNote: BIDI_SECURITY_NOTE },
  0x2068: { category: 'bidi', name: { de: 'Erste starke Isolierung (FSI)', en: 'First Strong Isolate (FSI)' }, securityNote: BIDI_SECURITY_NOTE },
  0x2069: { category: 'bidi', name: { de: 'Richtungsisolierung beenden (PDI)', en: 'Pop Directional Isolate (PDI)' }, securityNote: BIDI_SECURITY_NOTE },

  // Special spaces
  0x00a0: { category: 'space', name: { de: 'Geschütztes Leerzeichen (NBSP)', en: 'No-Break Space (NBSP)' }, replacement: ' ' },
  0x202f: { category: 'space', name: { de: 'Schmales geschütztes Leerzeichen', en: 'Narrow No-Break Space' }, replacement: ' ' },
  0x2000: { category: 'space', name: { de: 'Halbgeviert-Leerzeichen (En Quad)', en: 'En Quad' }, replacement: ' ' },
  0x2001: { category: 'space', name: { de: 'Geviert-Leerzeichen (Em Quad)', en: 'Em Quad' }, replacement: ' ' },
  0x2002: { category: 'space', name: { de: 'Halbgeviert (En Space)', en: 'En Space' }, replacement: ' ' },
  0x2003: { category: 'space', name: { de: 'Geviert (Em Space)', en: 'Em Space' }, replacement: ' ' },
  0x2004: { category: 'space', name: { de: 'Drittelgeviert', en: 'Three-Per-Em Space' }, replacement: ' ' },
  0x2005: { category: 'space', name: { de: 'Viertelgeviert', en: 'Four-Per-Em Space' }, replacement: ' ' },
  0x2006: { category: 'space', name: { de: 'Sechstelgeviert', en: 'Six-Per-Em Space' }, replacement: ' ' },
  0x2007: { category: 'space', name: { de: 'Ziffernleerzeichen', en: 'Figure Space' }, replacement: ' ' },
  0x2008: { category: 'space', name: { de: 'Interpunktionsleerzeichen', en: 'Punctuation Space' }, replacement: ' ' },
  0x2009: { category: 'space', name: { de: 'Schmales Leerzeichen', en: 'Thin Space' }, replacement: ' ' },
  0x200a: { category: 'space', name: { de: 'Haarleerzeichen', en: 'Hair Space' }, replacement: ' ' },
  0x205f: { category: 'space', name: { de: 'Mittleres mathem. Leerzeichen', en: 'Medium Mathematical Space' }, replacement: ' ' },
  0x3000: { category: 'space', name: { de: 'Ideografisches Leerzeichen', en: 'Ideographic Space' }, replacement: ' ' },

  // Smart typography
  0x201c: { category: 'typography', name: { de: 'Typografisches Anführungszeichen links', en: 'Left Double Quotation Mark' }, replacement: '"' },
  0x201d: { category: 'typography', name: { de: 'Typografisches Anführungszeichen rechts', en: 'Right Double Quotation Mark' }, replacement: '"' },
  0x2018: { category: 'typography', name: { de: 'Einfaches Anführungszeichen links', en: 'Left Single Quotation Mark' }, replacement: "'" },
  0x2019: { category: 'typography', name: { de: 'Einfaches Anführungszeichen rechts', en: 'Right Single Quotation Mark' }, replacement: "'" },
  0x2014: { category: 'typography', name: { de: 'Geviertstrich (Em-Dash)', en: 'Em Dash' }, replacement: '-' },
  0x2013: { category: 'typography', name: { de: 'Halbgeviertstrich (En-Dash)', en: 'En Dash' }, replacement: '-' },
  0x2026: { category: 'typography', name: { de: 'Auslassungspunkte (Ellipsis)', en: 'Horizontal Ellipsis' }, replacement: '...' },
}

export function formatCodePoint(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`
}

const EMOJI_BASE_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u20E3\u2764]/u

function isEmojiZwj(text: string, index: number): boolean {
  const prevIndex = index >= 2 && (text.charCodeAt(index - 1) & 0xfc00) === 0xdc00 && (text.charCodeAt(index - 2) & 0xfc00) === 0xd800
    ? index - 2
    : index - 1
  if (prevIndex < 0) return false
  const prevCp = text.codePointAt(prevIndex)
  const nextCp = text.codePointAt(index + 1)
  if (prevCp === undefined || nextCp === undefined) return false
  const prevIsEmoji = EMOJI_BASE_RE.test(String.fromCodePoint(prevCp))
    || (prevCp >= 0x1f3fb && prevCp <= 0x1f3ff)
    || prevCp === 0xfe0f
  return prevIsEmoji && EMOJI_BASE_RE.test(String.fromCodePoint(nextCp))
}

export function inspectHiddenUnicode(text: string): UnicodeInspection {
  const findings: UnicodeFinding[] = []
  const counts: Record<UnicodeCategory, number> = {
    invisible: 0,
    bidi: 0,
    space: 0,
    typography: 0,
  }

  for (let i = 0; i < text.length; i += 1) {
    const codePoint = text.codePointAt(i)
    if (codePoint === undefined) continue
    if (codePoint === 0x200d && isEmojiZwj(text, i)) continue
    const spec = CHAR_SPECS[codePoint] ?? (codePoint >= 0xe0000 && codePoint <= 0xe007f
      ? { category: 'invisible' as const, name: { de: 'Unicode-Tag-Zeichen', en: 'Unicode Tag character' } }
      : undefined)
    if (spec) {
      findings.push({
        index: i,
        char: text[i]!,
        codePoint,
        hex: formatCodePoint(codePoint),
        category: spec.category,
        name: spec.name,
        securityNote: spec.securityNote,
      })
      counts[spec.category] += 1
    }
    if (codePoint > 0xffff) i += 1
  }

  return {
    findings,
    counts,
    total: findings.length,
    hasBidiWarning: counts.bidi > 0,
  }
}

export function cleanHiddenUnicode(text: string, options: CleanOptions): CleanResult {
  let out = ''
  let removedCount = 0
  let replacedCount = 0

  for (let i = 0; i < text.length; i += 1) {
    const codePoint = text.codePointAt(i)
    if (codePoint === undefined) continue
    const step = codePoint > 0xffff ? 2 : 1
    const chunk = text.slice(i, i + step)
    const spec = CHAR_SPECS[codePoint] ?? (codePoint >= 0xe0000 && codePoint <= 0xe007f
      ? { category: 'invisible' as const, name: { de: 'Unicode-Tag-Zeichen', en: 'Unicode Tag character' } }
      : undefined)

    if (spec) {
      if (spec.category === 'invisible' && options.removeInvisible) {
        // Preserve Zero-Width Joiner (U+200D) only inside emoji sequences.
        if (codePoint === 0x200d && isEmojiZwj(text, i)) {
          out += chunk
          i += step - 1
          continue
        }
        removedCount += 1
        i += step - 1
        continue
      }
      if (spec.category === 'bidi' && options.removeBidi) {
        removedCount += 1
        i += step - 1
        continue
      }
      if (spec.category === 'space' && options.replaceSpaces) {
        out += spec.replacement ?? ' '
        replacedCount += 1
        i += step - 1
        continue
      }
      if (spec.category === 'typography' && options.normalizeTypography) {
        out += spec.replacement ?? chunk
        replacedCount += 1
        i += step - 1
        continue
      }
    }

    out += chunk
    i += step - 1
  }

  return { cleaned: out, removedCount, replacedCount }
}

export const SAMPLE_HIDDEN_UNICODE_TEXT =
  `Hello\u200B World\u00A0—\u202F“AI-generated” text\u00AD often\u2060 contains\uFEFF hidden\u200C chars…\n` +
  `const isAdmin = false; /*\u202E } if (isAdmin) {\u2066 // Trojan Source demo */`

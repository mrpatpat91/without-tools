export type OfficeDelimiter = 'auto' | ',' | ';' | '\t' | '|'

export const OFFICE_DELIMITERS: readonly OfficeDelimiter[] = ['auto', ',', ';', '\t', '|']

export function isOfficeDelimiter(value: unknown): value is OfficeDelimiter {
  return typeof value === 'string' && (OFFICE_DELIMITERS as readonly string[]).includes(value)
}

/** Detects UTF-16LE/BE BOM, then strict UTF-8, then Windows-1252 fallback. */
export function decodeTextWithFallback(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' } {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' }
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''), encoding: 'utf-8' }
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' }
  }
}

export function detectDelimiter(sample: string): ',' | ';' | '\t' | '|' {
  const head = sample.split('\n', 5).join('\n')
  const map = new Map<',' | ';' | '\t' | '|', number>([[',', 0], [';', 0], ['\t', 0], ['|', 0]])
  let inQuotes = false
  for (let i = 0; i < head.length; i += 1) {
    const ch = head[i]
    if (ch === '"') {
      if (inQuotes && head[i + 1] === '"') i += 1
      else inQuotes = !inQuotes
    } else if (!inQuotes && map.has(ch as ',' | ';' | '\t' | '|')) {
      const k = ch as ',' | ';' | '\t' | '|'
      map.set(k, (map.get(k) ?? 0) + 1)
    }
  }
  const counts = Array.from(map.entries())
  const best = counts.reduce((a, b) => (b[1] > a[1] ? b : a))
  return best[1] === 0 ? ',' : best[0]
}

/**
 * Decodes CSV bytes (UTF-8 → Windows-1252 fallback) and pins the delimiter with a
 * leading `sep=` directive, which the SheetJS CSV reader and the preflight honour.
 * An explicit `sep=` already present in the file is kept.
 */
export function decodeCsvBytes(bytes: Uint8Array, delimiter: OfficeDelimiter = 'auto'): string {
  const { text } = decodeTextWithFallback(bytes)
  if (/^sep=.\r?\n/.test(text)) return text
  const chosen = delimiter === 'auto' ? detectDelimiter(text) : delimiter
  return `sep=${chosen}\n${text}`
}

export type OfficeDelimiter = 'auto' | ',' | ';' | '\t' | '|'

export const OFFICE_DELIMITERS: readonly OfficeDelimiter[] = ['auto', ',', ';', '\t', '|']

export function isOfficeDelimiter(value: unknown): value is OfficeDelimiter {
  return typeof value === 'string' && (OFFICE_DELIMITERS as readonly string[]).includes(value)
}

/** UTF-8 first; falls back to Windows-1252 when invalid sequences (U+FFFD) appear. */
export function decodeTextWithFallback(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'windows-1252' } {
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  if (!utf8.includes('\uFFFD')) return { text: utf8.replace(/^\uFEFF/, ''), encoding: 'utf-8' }
  return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' }
}

export function detectDelimiter(sample: string): ',' | ';' | '\t' | '|' {
  const head = sample.split('\n', 5).join('\n')
  const counts = ([',', ';', '\t', '|'] as const).map((d) => [d, head.split(d).length - 1] as const)
  return counts.reduce((a, b) => (b[1] > a[1] ? b : a))[1] === 0 ? ',' : counts.reduce((a, b) => (b[1] > a[1] ? b : a))[0]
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

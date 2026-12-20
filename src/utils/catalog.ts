export const DEFAULT_RECENT_TOOL_LIMIT = 4

export interface SearchableCatalogEntry {
  id: string
  label: string
  sublabel?: string
  description?: string
  synonyms?: readonly string[]
}

export function normaliseCatalogText(value: string): string {
  return value
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function matchesCatalogSearch(entry: SearchableCatalogEntry, query: string): boolean {
  const terms = normaliseCatalogText(query).split(' ').filter(Boolean)
  if (!terms.length) return true

  const searchable = normaliseCatalogText([
    entry.label,
    entry.sublabel ?? '',
    entry.description ?? '',
    ...(entry.synonyms ?? []),
  ].join(' '))

  return terms.every((term) => searchable.includes(term))
}

export function filterCatalogEntries<T extends SearchableCatalogEntry>(
  entries: readonly T[],
  query: string,
): T[] {
  return entries.filter((entry) => matchesCatalogSearch(entry, query))
}

export function validateRecentToolIds(
  candidates: unknown,
  validToolIds: Iterable<string>,
  limit = DEFAULT_RECENT_TOOL_LIMIT,
): string[] {
  if (!Array.isArray(candidates)) return []
  const maximum = safeLimit(limit, DEFAULT_RECENT_TOOL_LIMIT)
  if (maximum === 0) return []
  const valid = new Set(validToolIds)
  const accepted = new Set<string>()
  const result: string[] = []

  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !valid.has(candidate) || accepted.has(candidate)) continue
    accepted.add(candidate)
    result.push(candidate)
    if (result.length >= maximum) break
  }
  return result
}

export function addRecentToolId(
  current: readonly string[],
  toolId: string,
  validToolIds: Iterable<string>,
  limit = DEFAULT_RECENT_TOOL_LIMIT,
): string[] {
  return validateRecentToolIds([toolId, ...current], validToolIds, limit)
}

function safeLimit(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback
}

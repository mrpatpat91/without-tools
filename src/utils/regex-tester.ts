export interface RegexMatchItem {
  index: number
  end: number
  text: string
  groups: string[]
  namedGroups: Record<string, string>
}

export interface RegexExecutionRequest {
  pattern: string
  flags: string
  input: string
  replacement?: string
}

export interface RegexExecutionResult {
  ok: true
  matches: RegexMatchItem[]
  truncated: boolean
  replaced?: string
}

export interface RegexExecutionError {
  ok: false
  message: string
}

export type RegexResponse = RegexExecutionResult | RegexExecutionError

export const REGEX_MAX_INPUT_CHARS = 500_000
export const REGEX_MAX_MATCHES = 5_000
export const ALLOWED_REGEX_FLAGS = new Set(['g', 'i', 'm', 's', 'u'])

export function sanitizeRegexFlags(flags: string): string {
  const unique = new Set<string>()
  for (const ch of flags) {
    if (ALLOWED_REGEX_FLAGS.has(ch)) unique.add(ch)
  }
  return Array.from(unique).join('')
}

export function executeRegex(request: RegexExecutionRequest): RegexResponse {
  if (request.input.length > REGEX_MAX_INPUT_CHARS) {
    return { ok: false, message: `Input exceeds ${REGEX_MAX_INPUT_CHARS.toLocaleString('en')} characters.` }
  }
  if (!request.pattern) {
    return { ok: true, matches: [], truncated: false, replaced: request.replacement !== undefined ? request.input : undefined }
  }
  const cleanFlags = sanitizeRegexFlags(request.flags)
  let regex: RegExp
  try {
    regex = new RegExp(request.pattern, cleanFlags)
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Invalid regular expression.' }
  }

  const matches: RegexMatchItem[] = []
  let truncated = false
  if (cleanFlags.includes('g')) {
    let hit: RegExpExecArray | null
    while ((hit = regex.exec(request.input)) !== null) {
      if (matches.length >= REGEX_MAX_MATCHES) {
        truncated = true
        break
      }
      matches.push({
        index: hit.index,
        end: hit.index + hit[0].length,
        text: hit[0],
        groups: hit.slice(1).map((g) => g ?? ''),
        namedGroups: hit.groups ? { ...hit.groups } : {},
      })
      if (hit[0].length === 0) regex.lastIndex += 1
    }
  } else {
    const hit = regex.exec(request.input)
    if (hit) {
      matches.push({
        index: hit.index,
        end: hit.index + hit[0].length,
        text: hit[0],
        groups: hit.slice(1).map((g) => g ?? ''),
        namedGroups: hit.groups ? { ...hit.groups } : {},
      })
    }
  }

  let replaced: string | undefined
  if (request.replacement !== undefined) {
    const replaceRegex = new RegExp(request.pattern, cleanFlags)
    replaced = request.input.replace(replaceRegex, request.replacement)
  }
  return { ok: true, matches, truncated, replaced }
}

export interface JsonFormatOptions {
  indent: 2 | 4 | '\t' | 0
  sortKeys?: boolean
}

export interface JsonStats {
  bytes: number
  keys: number
  depth: number
  rootType: string
}

export interface JsonValidationError {
  ok: false
  message: string
  line?: number
  column?: number
}

export interface JsonFormatSuccess {
  ok: true
  formatted: string
  stats: JsonStats
}

export type JsonFormatResult = JsonFormatSuccess | JsonValidationError

const MAX_JSON_INPUT_BYTES = 16 * 1024 * 1024
const MAX_JSON_DEPTH = 128

export function formatJsonText(input: string, options: JsonFormatOptions): JsonFormatResult {
  const bytes = new TextEncoder().encode(input).byteLength
  if (bytes > MAX_JSON_INPUT_BYTES) {
    return { ok: false, message: 'Input exceeds the 16 MiB local JSON limit.' }
  }
  if (!input.trim()) {
    return { ok: false, message: 'Input is empty.' }
  }
  let parsed: unknown
  try {
    const rawJson = (JSON as unknown as { rawJSON?: (src: string) => unknown }).rawJSON
    parsed = typeof rawJson === 'function'
      ? (JSON.parse as unknown as (text: string, reviver?: (key: string, value: unknown, context?: { source?: string }) => unknown) => unknown)(
        input,
        (_key, value, context) => {
          if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value) && typeof context?.source === 'string') {
            return rawJson(context.source)
          }
          return value
        },
      )
      : JSON.parse(input)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON.'
    const location = extractJsonErrorPosition(input, message)
    return { ok: false, message, ...location }
  }

  let keys = 0
  let maxDepth = 0
  const isRawJson = (JSON as unknown as { isRawJSON?: (value: unknown) => boolean }).isRawJSON
  const inspect = (value: unknown, depth: number): unknown => {
    if (depth > MAX_JSON_DEPTH) throw new RangeError(`JSON nesting exceeds ${MAX_JSON_DEPTH} levels.`)
    if (depth > maxDepth) maxDepth = depth
    if (typeof isRawJson === 'function' && isRawJson(value)) return value
    if (Array.isArray(value)) {
      return value.map((item) => inspect(item, depth + 1))
    }
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
      keys += entries.length
      if (options.sortKeys) entries.sort(([a], [b]) => a.localeCompare(b))
      const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>
      for (const [k, v] of entries) {
        Object.defineProperty(out, k, { value: inspect(v, depth + 1), enumerable: true, configurable: true, writable: true })
      }
      return out
    }
    return value
  }

  let normalized: unknown
  try {
    normalized = inspect(parsed, 0)
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'JSON nesting too deep.' }
  }

  const formatted = options.indent === 0
    ? JSON.stringify(normalized)
    : JSON.stringify(normalized, null, options.indent)
  const rootType = Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed
  return {
    ok: true,
    formatted,
    stats: {
      bytes: new TextEncoder().encode(formatted).byteLength,
      keys,
      depth: maxDepth,
      rootType,
    },
  }
}

export function extractJsonErrorPosition(input: string, message: string): { line?: number; column?: number } {
  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message)
  if (lineColMatch) {
    return { line: Number(lineColMatch[1]), column: Number(lineColMatch[2]) }
  }
  const posMatch = /position\s+(\d+)/i.exec(message)
  if (!posMatch) return {}
  const offset = Math.min(input.length, Math.max(0, Number(posMatch[1])))
  const prefix = input.slice(0, offset)
  const lines = prefix.split('\n')
  return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 }
}

export type DataFormat = 'json' | 'yaml' | 'toml'

export interface ConvertOk {
  ok: true
  detected: DataFormat
  target: DataFormat
  output: string
  bytes: number
}

export interface ConvertErr {
  ok: false
  message: string
  line?: number
}

export type ConvertResult = ConvertOk | ConvertErr

class ParseError extends Error {
  line?: number
  constructor(message: string, line?: number) {
    super(message)
    this.line = line
  }
}

export function detectFormat(input: string): DataFormat {
  const trimmed = input.trim()
  if (!trimmed) return 'json'
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed)
      return 'json'
    } catch {
      // Fall through to TOML/YAML detection
    }
  }
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  const hasTomlHeader = lines.some((l) => /^\[\[?[^\]]+\]\]?$/.test(l))
  const hasTomlAssign = lines.some((l) => /^[A-Za-z0-9_."'-]+\s*=\s*/.test(l))
  if (hasTomlHeader || hasTomlAssign) return 'toml'
  return 'yaml'
}

// ---------------------------------------------------------------------------
// Scalar helpers
// ---------------------------------------------------------------------------

function stripComment(line: string): string {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && inDouble) {
      i++
      continue
    }
    if (ch === '\'' && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i).trimEnd()
      }
    }
  }
  return line.trimEnd()
}

function unescapeDoubleQuoted(raw: string): string {
  return raw.replace(/\\(n|r|t|\\|"|\/|b|f|u[0-9a-fA-F]{4})/g, (_, esc: string) => {
    if (esc === 'n') return '\n'
    if (esc === 'r') return '\r'
    if (esc === 't') return '\t'
    if (esc === 'b') return '\b'
    if (esc === 'f') return '\f'
    if (esc.startsWith('u')) return String.fromCharCode(parseInt(esc.slice(1), 16))
    return esc
  })
}

function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = []
  let cur = ''
  let depth = 0
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && inDouble && i + 1 < text.length) {
      cur += ch + text[++i]
      continue
    }
    if (ch === '\'' && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++
      else if (ch === ']' || ch === '}') depth--
      else if (ch === sep && depth === 0) {
        parts.push(cur.trim())
        cur = ''
        continue
      }
    }
    cur += ch
  }
  if (cur.trim().length > 0) parts.push(cur.trim())
  return parts
}

function parseYamlScalar(raw: string, lineNo: number): unknown {
  const s = raw.trim()
  if (s === '' || s === 'null' || s === '~' || s === 'Null' || s === 'NULL') return null
  if (s === 'true' || s === 'True' || s === 'TRUE') return true
  if (s === 'false' || s === 'False' || s === 'FALSE') return false

  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return unescapeDoubleQuoted(s.slice(1, -1))
  }
  if (s.startsWith('\'') && s.endsWith('\'') && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, '\'')
  }

  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim()
    if (!inner) return []
    return splitTopLevel(inner, ',').map((item) => parseYamlScalar(item, lineNo))
  }

  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim()
    if (!inner) return {}
    const obj: Record<string, unknown> = {}
    for (const entry of splitTopLevel(inner, ',')) {
      const idx = entry.indexOf(':')
      if (idx === -1) throw new ParseError(`Expected ':' in inline mapping`, lineNo)
      const k = parseYamlKey(entry.slice(0, idx))
      obj[k] = parseYamlScalar(entry.slice(idx + 1), lineNo)
    }
    return obj
  }

  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(s)) {
    const num = Number(s)
    if (!Number.isNaN(num)) return num
  }

  return s
}

function parseYamlKey(raw: string): string {
  const s = raw.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith('\'') && s.endsWith('\''))) {
    return s.slice(1, -1)
  }
  return s
}

// ---------------------------------------------------------------------------
// YAML Parser
// ---------------------------------------------------------------------------

interface YamlLine {
  lineNo: number
  indent: number
  content: string
  raw: string
}

export function parseYaml(input: string): unknown {
  const rawLines = input.split(/\r?\n/)
  const lines: YamlLine[] = []
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i]
    const stripped = stripComment(raw)
    const trimmed = stripped.trim()
    if (!trimmed || trimmed === '---' || trimmed === '...') continue
    const indent = raw.search(/\S/)
    if (raw.slice(0, indent).includes('\t')) {
      throw new ParseError('Tabs are not allowed for YAML indentation', i + 1)
    }
    lines.push({ lineNo: i + 1, indent, content: trimmed, raw })
  }

  if (lines.length === 0) return null

  let pos = 0

  function parseBlockScalar(parentIndent: number, style: '|' | '>', chomp: '' | '-' | '+'): string {
    const startLine = lines[pos - 1].lineNo
    const blockLines: string[] = []
    let blockIndent = -1
    let rawIdx = startLine // 0-based index of next raw line

    while (rawIdx < rawLines.length) {
      const r = rawLines[rawIdx]
      if (r.trim() === '') {
        blockLines.push('')
        rawIdx++
        continue
      }
      const ind = r.search(/\S/)
      if (ind <= parentIndent) break
      if (blockIndent === -1) blockIndent = ind
      blockLines.push(r.slice(Math.min(blockIndent, ind)))
      rawIdx++
    }

    // Advance `pos` past all consumed lines
    while (pos < lines.length && lines[pos].lineNo <= rawIdx) {
      pos++
    }

    while (blockLines.length > 0 && blockLines[blockLines.length - 1] === '' && chomp !== '+') {
      blockLines.pop()
    }

    const joined = style === '>'
      ? blockLines.join('\n').replace(/([^\n])\n([^\n])/g, '$1 $2')
      : blockLines.join('\n')

    return chomp === '-' ? joined : `${joined}\n`
  }

  function findColonOutsideQuotes(str: string): number {
    let inSingle = false
    let inDouble = false
    for (let i = 0; i < str.length; i++) {
      const ch = str[i]
      if (ch === '\\' && inDouble) {
        i++
        continue
      }
      if (ch === '\'' && !inDouble) inSingle = !inSingle
      else if (ch === '"' && !inSingle) inDouble = !inDouble
      else if (ch === ':' && !inSingle && !inDouble) {
        if (i === str.length - 1 || str[i + 1] === ' ') return i
      }
    }
    return -1
  }

  function parseNode(minIndent: number): unknown {
    if (pos >= lines.length) return null
    const line = lines[pos]
    if (line.indent < minIndent) return null

    if (line.content === '-' || line.content.startsWith('- ')) {
      return parseSequence(line.indent)
    }

    const colonIdx = findColonOutsideQuotes(line.content)
    if (colonIdx !== -1) {
      return parseMapping(line.indent)
    }

    pos++
    return parseYamlScalar(line.content, line.lineNo)
  }

  function parseSequence(seqIndent: number): unknown[] {
    const arr: unknown[] = []
    while (pos < lines.length) {
      const line = lines[pos]
      if (line.indent < seqIndent) break
      if (line.indent > seqIndent) {
        throw new ParseError('Unexpected indentation in YAML sequence', line.lineNo)
      }
      if (!(line.content === '-' || line.content.startsWith('- '))) break

      const rest = line.content.slice(1).trim()
      pos++

      if (!rest) {
        if (pos < lines.length && lines[pos].indent > seqIndent) {
          arr.push(parseNode(lines[pos].indent))
        } else {
          arr.push(null)
        }
        continue
      }

      if (rest === '|' || rest === '|-' || rest === '|+' || rest === '>' || rest === '>-' || rest === '>+') {
        arr.push(parseBlockScalar(seqIndent, rest[0] as '|' | '>', (rest[1] ?? '') as '' | '-' | '+'))
        continue
      }

      const colonIdx = findColonOutsideQuotes(rest)
      if (colonIdx !== -1 && !rest.startsWith('{') && !rest.startsWith('[')) {
        const obj: Record<string, unknown> = {}
        const key = parseYamlKey(rest.slice(0, colonIdx))
        const valStr = rest.slice(colonIdx + 1).trim()
        const itemIndent = seqIndent + 2
        if (!valStr) {
          obj[key] = pos < lines.length && lines[pos].indent > seqIndent ? parseNode(lines[pos].indent) : null
        } else if (valStr === '|' || valStr === '|-' || valStr === '|+' || valStr === '>' || valStr === '>-' || valStr === '>+') {
          obj[key] = parseBlockScalar(seqIndent, valStr[0] as '|' | '>', (valStr[1] ?? '') as '' | '-' | '+')
        } else {
          obj[key] = parseYamlScalar(valStr, line.lineNo)
        }
        // Parse sibling keys of this inline mapping item
        while (pos < lines.length && lines[pos].indent >= itemIndent) {
          const next = lines[pos]
          const cIdx = findColonOutsideQuotes(next.content)
          if (cIdx === -1) break
          const k = parseYamlKey(next.content.slice(0, cIdx))
          const vStr = next.content.slice(cIdx + 1).trim()
          pos++
          if (!vStr) {
            obj[k] = pos < lines.length && lines[pos].indent > next.indent ? parseNode(lines[pos].indent) : null
          } else if (vStr === '|' || vStr === '|-' || vStr === '|+' || vStr === '>' || vStr === '>-' || vStr === '>+') {
            obj[k] = parseBlockScalar(next.indent, vStr[0] as '|' | '>', (vStr[1] ?? '') as '' | '-' | '+')
          } else {
            obj[k] = parseYamlScalar(vStr, next.lineNo)
          }
        }
        arr.push(obj)
      } else {
        arr.push(parseYamlScalar(rest, line.lineNo))
      }
    }
    return arr
  }

  const anchors = new Map<string, unknown>()

  function cloneYamlValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(cloneYamlValue)
    if (value && typeof value === 'object') {
      const copy: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) copy[k] = cloneYamlValue(v)
      return copy
    }
    return value
  }

  function resolveYamlAlias(raw: string): { found: boolean; value: unknown } {
    const m = /^\*([A-Za-z0-9_-]+)$/.exec(raw.trim())
    if (!m) return { found: false, value: undefined }
    if (!anchors.has(m[1])) return { found: false, value: undefined }
    return { found: true, value: cloneYamlValue(anchors.get(m[1])) }
  }

  function parseMapping(mapIndent: number): Record<string, unknown> {
    const obj: Record<string, unknown> = {}
    while (pos < lines.length) {
      const line = lines[pos]
      if (line.indent < mapIndent) break
      if (line.indent > mapIndent) {
        throw new ParseError('Unexpected indentation in YAML mapping', line.lineNo)
      }
      const colonIdx = findColonOutsideQuotes(line.content)
      if (colonIdx === -1) {
        throw new ParseError('Expected key: value pair in YAML mapping', line.lineNo)
      }
      const key = parseYamlKey(line.content.slice(0, colonIdx))
      let valStr = line.content.slice(colonIdx + 1).trim()
      let anchorName: string | null = null
      const anchorMatch = /^&([A-Za-z0-9_-]+)(?:\s+(.*))?$/.exec(valStr)
      if (anchorMatch) {
        anchorName = anchorMatch[1]
        valStr = (anchorMatch[2] ?? '').trim()
      }
      pos++

      let parsedVal: unknown
      if (!valStr) {
        if (pos < lines.length && lines[pos].indent > mapIndent) {
          parsedVal = parseNode(lines[pos].indent)
        } else if (pos < lines.length && lines[pos].indent === mapIndent && (lines[pos].content === '-' || lines[pos].content.startsWith('- '))) {
          parsedVal = parseSequence(mapIndent)
        } else {
          parsedVal = null
        }
      } else if (valStr === '|' || valStr === '|-' || valStr === '|+' || valStr === '>' || valStr === '>-' || valStr === '>+') {
        parsedVal = parseBlockScalar(mapIndent, valStr[0] as '|' | '>', (valStr[1] ?? '') as '' | '-' | '+')
      } else {
        const alias = resolveYamlAlias(valStr)
        parsedVal = alias.found ? alias.value : parseYamlScalar(valStr, line.lineNo)
      }

      if (anchorName) anchors.set(anchorName, parsedVal)

      if (key === '<<' && parsedVal && typeof parsedVal === 'object' && !Array.isArray(parsedVal)) {
        for (const [mk, mv] of Object.entries(parsedVal as Record<string, unknown>)) {
          if (!Object.prototype.hasOwnProperty.call(obj, mk)) obj[mk] = mv
        }
      } else {
        obj[key] = parsedVal
      }
    }
    return obj
  }

  return parseNode(0)
}

// ---------------------------------------------------------------------------
// YAML Serializer
// ---------------------------------------------------------------------------

function formatYamlString(s: string, indent: number): string {
  if (s.includes('\n')) {
    const pad = ' '.repeat(indent + 2)
    const chomp = s.endsWith('\n') ? '|' : '|-'
    const body = (s.endsWith('\n') ? s.slice(0, -1) : s)
      .split('\n')
      .map((l) => (l ? `${pad}${l}` : ''))
      .join('\n')
    return `${chomp}\n${body}`
  }
  const needsQuote =
    s === '' ||
    s !== s.trim() ||
    /^(?:true|false|null|~|yes|no|on|off)$/i.test(s) ||
    /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(s) ||
    /[:#{}[\],&*?|>!%@`"']/.test(s)
  return needsQuote ? JSON.stringify(s) : s
}

export function stringifyYaml(value: unknown, indent = 0): string {
  const pad = ' '.repeat(indent)
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value === 'string') return formatYamlString(value, indent)

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          const nested = stringifyYaml(item, indent + 2)
          if (nested === '{}' || nested === '[]') return `${pad}- ${nested}`
          return `${pad}-\n${nested}`
        }
        return `${pad}- ${stringifyYaml(item, indent + 2)}`
      })
      .join('\n')
  }

  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return '{}'
  return entries
    .map(([k, v]) => {
      const safeKey = /^[A-Za-z0-9_.-]+$/.test(k) ? k : JSON.stringify(k)
      if (v !== null && typeof v === 'object') {
        const nested = stringifyYaml(v, indent + 2)
        if (nested === '{}' || nested === '[]') return `${pad}${safeKey}: ${nested}`
        return `${pad}${safeKey}:\n${nested}`
      }
      return `${pad}${safeKey}: ${stringifyYaml(v, indent)}`
    })
    .join('\n')
}

// ---------------------------------------------------------------------------
// TOML Parser
// ---------------------------------------------------------------------------

function parseTomlKeyPath(raw: string, lineNo: number): string[] {
  const parts: string[] = []
  let cur = ''
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '\'' && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === '.' && !inSingle && !inDouble) {
      parts.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  if (parts.length === 0) throw new ParseError('Empty TOML key', lineNo)
  return parts.map((p) => {
    if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith('\'') && p.endsWith('\''))) {
      return p.slice(1, -1)
    }
    return p
  })
}

function parseTomlValue(raw: string, lineNo: number): unknown {
  const s = raw.trim()
  if (s === 'true') return true
  if (s === 'false') return false

  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return unescapeDoubleQuoted(s.slice(1, -1))
  }
  if (s.startsWith('\'') && s.endsWith('\'') && s.length >= 2) {
    return s.slice(1, -1)
  }

  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim()
    if (!inner) return []
    return splitTopLevel(inner, ',').map((item) => parseTomlValue(item, lineNo))
  }

  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim()
    if (!inner) return {}
    const obj: Record<string, unknown> = {}
    for (const pair of splitTopLevel(inner, ',')) {
      const eq = pair.indexOf('=')
      if (eq === -1) throw new ParseError(`Expected '=' in inline table`, lineNo)
      const path = parseTomlKeyPath(pair.slice(0, eq), lineNo)
      assignPath(obj, path, parseTomlValue(pair.slice(eq + 1), lineNo))
    }
    return obj
  }

  // ISO-8601 date / datetime
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(s)) {
    return s
  }

  const numeric = s.replace(/_/g, '')
  if (/^[+-]?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(numeric)) {
    const n = Number(numeric)
    if (!Number.isNaN(n)) return n
  }

  throw new ParseError(`Invalid TOML value: ${s}`, lineNo)
}

function assignPath(target: Record<string, unknown>, path: string[], value: unknown): void {
  let cur = target
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i]
    const existing = cur[seg]
    if (Array.isArray(existing)) {
      cur = existing[existing.length - 1] as Record<string, unknown>
    } else if (existing && typeof existing === 'object') {
      cur = existing as Record<string, unknown>
    } else {
      const next: Record<string, unknown> = {}
      cur[seg] = next
      cur = next
    }
  }
  cur[path[path.length - 1]] = value
}

export function parseToml(input: string): Record<string, unknown> {
  const root: Record<string, unknown> = {}
  let currentTable: Record<string, unknown> = root
  const rawLines = input.split(/\r?\n/)

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1
    let line = stripComment(rawLines[i]).trim()
    if (!line) continue

    // Array of tables [[a.b]]
    if (line.startsWith('[[') && line.endsWith(']]')) {
      const path = parseTomlKeyPath(line.slice(2, -2).trim(), lineNo)
      let cur = root
      for (let k = 0; k < path.length - 1; k++) {
        const seg = path[k]
        if (!cur[seg] || typeof cur[seg] !== 'object') cur[seg] = {}
        cur = Array.isArray(cur[seg])
          ? (cur[seg] as Record<string, unknown>[])[((cur[seg] as unknown[]).length) - 1]
          : (cur[seg] as Record<string, unknown>)
      }
      const last = path[path.length - 1]
      if (!Array.isArray(cur[last])) cur[last] = []
      const fresh: Record<string, unknown> = {}
      ;(cur[last] as Record<string, unknown>[]).push(fresh)
      currentTable = fresh
      continue
    }

    // Table [a.b]
    if (line.startsWith('[') && line.endsWith(']')) {
      const path = parseTomlKeyPath(line.slice(1, -1).trim(), lineNo)
      let cur = root
      for (const seg of path) {
        if (!cur[seg] || typeof cur[seg] !== 'object') cur[seg] = {}
        cur = Array.isArray(cur[seg])
          ? (cur[seg] as Record<string, unknown>[])[((cur[seg] as unknown[]).length) - 1]
          : (cur[seg] as Record<string, unknown>)
      }
      currentTable = cur
      continue
    }

    // Key = Value (handle multiline strings and multiline arrays)
    const eqIdx = line.indexOf('=')
    if (eqIdx === -1) {
      throw new ParseError(`Expected '=' in TOML assignment`, lineNo)
    }
    const keyPath = parseTomlKeyPath(line.slice(0, eqIdx), lineNo)
    let valPart = line.slice(eqIdx + 1).trim()

    if (valPart.startsWith('"""') || valPart.startsWith("'''")) {
      const delim = valPart.slice(0, 3)
      const afterOpen = valPart.slice(3)
      const closeInFirst = afterOpen.indexOf(delim)
      let body: string
      if (closeInFirst !== -1) {
        body = afterOpen.slice(0, closeInFirst)
      } else {
        const chunks: string[] = [afterOpen]
        let closed = false
        while (i + 1 < rawLines.length) {
          i++
          const nextRaw = rawLines[i]
          const closeIdx = nextRaw.indexOf(delim)
          if (closeIdx !== -1) {
            chunks.push(nextRaw.slice(0, closeIdx))
            closed = true
            break
          }
          chunks.push(nextRaw)
        }
        if (!closed) throw new ParseError('Unterminated TOML multiline string', lineNo)
        body = chunks.join('\n')
      }
      if (body.startsWith('\n')) body = body.slice(1)
      const finalVal = delim === '"""' ? unescapeDoubleQuoted(body) : body
      assignPath(currentTable, keyPath, finalVal)
      continue
    }

    if (valPart.startsWith('[') && !valPart.endsWith(']')) {
      while (i + 1 < rawLines.length && !valPart.endsWith(']')) {
        i++
        const nextChunk = stripComment(rawLines[i]).trim()
        if (nextChunk) valPart += ' ' + nextChunk
      }
    }

    assignPath(currentTable, keyPath, parseTomlValue(valPart, lineNo))
  }

  return root
}

// ---------------------------------------------------------------------------
// TOML Serializer
// ---------------------------------------------------------------------------

function formatTomlKey(k: string): string {
  return /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)
}

function formatTomlInline(value: unknown): string {
  if (value === null || value === undefined) return '""'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map((v) => formatTomlInline(v)).join(', ')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
  return `{ ${entries.map(([k, v]) => `${formatTomlKey(k)} = ${formatTomlInline(v)}`).join(', ')} }`
}

export function stringifyToml(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ParseError('TOML root must be an object/table')
  }

  const lines: string[] = []

  function emitTable(obj: Record<string, unknown>, prefix: string[]): void {
    const entries = Object.entries(obj)
    const scalars: Array<[string, unknown]> = []
    const tables: Array<[string, Record<string, unknown>]> = []
    const arrayTables: Array<[string, Record<string, unknown>[]]> = []

    for (const [k, v] of entries) {
      if (v === null || v === undefined) continue
      if (Array.isArray(v) && v.length > 0 && v.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
        arrayTables.push([k, v as Record<string, unknown>[]])
      } else if (typeof v === 'object' && !Array.isArray(v)) {
        tables.push([k, v as Record<string, unknown>])
      } else {
        scalars.push([k, v])
      }
    }

    if (prefix.length > 0 && (scalars.length > 0 || (tables.length === 0 && arrayTables.length === 0))) {
      if (lines.length > 0) lines.push('')
      lines.push(`[${prefix.map(formatTomlKey).join('.')}]`)
    }

    for (const [k, v] of scalars) {
      lines.push(`${formatTomlKey(k)} = ${formatTomlInline(v)}`)
    }

    for (const [k, tbl] of tables) {
      emitTable(tbl, [...prefix, k])
    }

    for (const [k, list] of arrayTables) {
      const fullPath = [...prefix, k].map(formatTomlKey).join('.')
      for (const item of list) {
        if (lines.length > 0) lines.push('')
        lines.push(`[[${fullPath}]]`)
        emitTable(item, [])
      }
    }
  }

  emitTable(value as Record<string, unknown>, [])
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Public Converter
// ---------------------------------------------------------------------------

export function convertStructuredData(
  input: string,
  source: DataFormat | 'auto',
  target: DataFormat,
): ConvertResult {
  if (!input.trim()) {
    return { ok: false, message: 'Input is empty.' }
  }

  const detected = source === 'auto' ? detectFormat(input) : source

  try {
    let parsed: unknown
    if (detected === 'json') {
      parsed = JSON.parse(input)
    } else if (detected === 'yaml') {
      parsed = parseYaml(input)
    } else {
      parsed = parseToml(input)
    }

    let output: string
    if (target === 'json') {
      output = JSON.stringify(parsed, null, 2)
    } else if (target === 'yaml') {
      output = stringifyYaml(parsed)
    } else {
      output = stringifyToml(parsed)
    }

    return {
      ok: true,
      detected,
      target,
      output,
      bytes: new TextEncoder().encode(output).byteLength,
    }
  } catch (err) {
    if (err instanceof ParseError) {
      return { ok: false, message: err.message, line: err.line }
    }
    const msg = err instanceof Error ? err.message : 'Parse error'
    return { ok: false, message: msg }
  }
}

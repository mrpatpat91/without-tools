export type SqlDialect = 'standard' | 'mysql' | 'sqlite' | 'bigquery'
export type SqlKeywordCase = 'upper' | 'lower' | 'preserve'
export type SqlIndent = 2 | 4 | '\t'

export interface SqlFormatOptions {
  dialect?: SqlDialect
  keywordCase?: SqlKeywordCase
  indent?: SqlIndent
}

export interface SqlFormatResult {
  formatted: string
  statements: number
  bytes: number
}

type TokenType = 'word' | 'string' | 'quoted' | 'line-comment' | 'block-comment' | 'number' | 'operator' | 'punct'

interface Token {
  type: TokenType
  value: string
}

const KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'AS', 'ON', 'USING',
  'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'NATURAL',
  'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'NULLS', 'FIRST', 'LAST',
  'LIMIT', 'OFFSET', 'FETCH', 'NEXT', 'ROWS', 'ONLY',
  'UNION', 'ALL', 'INTERSECT', 'EXCEPT', 'DISTINCT',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'RETURNING',
  'CREATE', 'ALTER', 'DROP', 'TABLE', 'VIEW', 'INDEX', 'SCHEMA', 'DATABASE', 'IF', 'EXISTS',
  'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'UNIQUE', 'CHECK', 'DEFAULT', 'CONSTRAINT',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'CAST', 'COALESCE', 'NULLIF',
  'WITH', 'RECURSIVE', 'OVER', 'PARTITION', 'WINDOW', 'QUALIFY',
  'BETWEEN', 'LIKE', 'ILIKE', 'ESCAPE', 'TRUE', 'FALSE', 'BEGIN', 'COMMIT', 'ROLLBACK',
  'EXPLAIN', 'ANALYZE', 'TRUNCATE', 'MERGE', 'MATCHED', 'REPLACE', 'IGNORE', 'DUPLICATE',
  'STRUCT', 'ARRAY', 'UNNEST', 'SAFE_CAST', 'EXCEPT', 'REPLACE',
])

const MAJOR_CLAUSES = new Set([
  'SELECT', 'FROM', 'WHERE', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'OFFSET',
  'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT', 'VALUES', 'SET', 'RETURNING',
  'INSERT INTO', 'UPDATE', 'DELETE FROM', 'WITH', 'QUALIFY', 'WINDOW',
  'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN',
  'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN', 'NATURAL JOIN',
])

const INDENTED_CLAUSES = new Set(['AND', 'OR', 'ON'])

const MULTI_WORD_CLAUSES: Array<string[]> = [
  ['LEFT', 'OUTER', 'JOIN'],
  ['RIGHT', 'OUTER', 'JOIN'],
  ['FULL', 'OUTER', 'JOIN'],
  ['INNER', 'JOIN'],
  ['LEFT', 'JOIN'],
  ['RIGHT', 'JOIN'],
  ['FULL', 'JOIN'],
  ['CROSS', 'JOIN'],
  ['NATURAL', 'JOIN'],
  ['GROUP', 'BY'],
  ['ORDER', 'BY'],
  ['UNION', 'ALL'],
  ['INSERT', 'INTO'],
  ['DELETE', 'FROM'],
]

export function tokenizeSql(input: string, dialect: SqlDialect = 'standard'): Token[] {
  const tokens: Token[] = []
  let i = 0
  const n = input.length

  while (i < n) {
    const ch = input[i]

    // Whitespace
    if (/\s/.test(ch)) {
      i++
      continue
    }

    // Line comment: -- or # (MySQL / BigQuery)
    if ((ch === '-' && input[i + 1] === '-') || (ch === '#' && (dialect === 'mysql' || dialect === 'bigquery'))) {
      const start = i
      while (i < n && input[i] !== '\n') i++
      tokens.push({ type: 'line-comment', value: input.slice(start, i) })
      continue
    }

    // Block comment: /* ... */
    if (ch === '/' && input[i + 1] === '*') {
      const start = i
      i += 2
      while (i < n && !(input[i] === '*' && input[i + 1] === '/')) i++
      if (i < n) i += 2
      tokens.push({ type: 'block-comment', value: input.slice(start, i) })
      continue
    }

    // Single-quoted string
    if (ch === '\'') {
      const start = i
      i++
      while (i < n) {
        if (input[i] === '\\' && i + 1 < n) {
          i += 2
        } else if (input[i] === '\'' && input[i + 1] === '\'') {
          i += 2
        } else if (input[i] === '\'') {
          i++
          break
        } else {
          i++
        }
      }
      tokens.push({ type: 'string', value: input.slice(start, i) })
      continue
    }

    // Double-quoted identifier / string or backtick identifier
    if (ch === '"' || ch === '`') {
      const quote = ch
      const start = i
      i++
      while (i < n) {
        if (input[i] === '\\' && i + 1 < n) {
          i += 2
        } else if (input[i] === quote && input[i + 1] === quote) {
          i += 2
        } else if (input[i] === quote) {
          i++
          break
        } else {
          i++
        }
      }
      tokens.push({ type: 'quoted', value: input.slice(start, i) })
      continue
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const start = i
      while (i < n && /[0-9._eE+-]/.test(input[i])) {
        if ((input[i] === '+' || input[i] === '-') && !/[eE]/.test(input[i - 1] ?? '')) break
        i++
      }
      tokens.push({ type: 'number', value: input.slice(start, i) })
      continue
    }

    // Words (identifiers / keywords)
    if (/[a-zA-Z_$@]/.test(ch)) {
      const start = i
      while (i < n && /[a-zA-Z0-9_$@]/.test(input[i])) i++
      tokens.push({ type: 'word', value: input.slice(start, i) })
      continue
    }

    // Punctuation
    if (ch === '(' || ch === ')' || ch === ',' || ch === ';' || ch === '.') {
      tokens.push({ type: 'punct', value: ch })
      i++
      continue
    }

    // Multi-char operators
    const three = input.slice(i, i + 3)
    const two = input.slice(i, i + 2)
    if (three === '->>' || three === '#>>') {
      tokens.push({ type: 'operator', value: three })
      i += 3
      continue
    }
    if (two === '!=' || two === '<>' || two === '<=' || two === '>=' || two === '||' || two === '::' || two === '->' || two === '#>') {
      tokens.push({ type: 'operator', value: two })
      i += 2
      continue
    }

    tokens.push({ type: 'operator', value: ch })
    i++
  }

  return tokens
}

function applyCase(word: string, keywordCase: SqlKeywordCase): string {
  if (!KEYWORDS.has(word.toUpperCase())) return word
  if (keywordCase === 'upper') return word.toUpperCase()
  if (keywordCase === 'lower') return word.toLowerCase()
  return word
}

function matchMultiWord(tokens: Token[], index: number): { phrase: string; count: number } | null {
  for (const seq of MULTI_WORD_CLAUSES) {
    if (index + seq.length > tokens.length) continue
    let ok = true
    for (let k = 0; k < seq.length; k++) {
      const t = tokens[index + k]
      if (t.type !== 'word' || t.value.toUpperCase() !== seq[k]) {
        ok = false
        break
      }
    }
    if (ok) {
      return { phrase: seq.join(' '), count: seq.length }
    }
  }
  return null
}

function formatPhrase(tokens: Token[], index: number, count: number, keywordCase: SqlKeywordCase): string {
  const parts: string[] = []
  for (let k = 0; k < count; k++) {
    parts.push(applyCase(tokens[index + k].value, keywordCase))
  }
  return parts.join(' ')
}

export function formatSql(sql: string, options: SqlFormatOptions = {}): SqlFormatResult {
  const dialect = options.dialect ?? 'standard'
  const keywordCase = options.keywordCase ?? 'upper'
  const indentUnit = options.indent === '\t' ? '\t' : ' '.repeat(options.indent ?? 2)

  const tokens = tokenizeSql(sql, dialect)
  if (tokens.length === 0) {
    return { formatted: '', statements: 0, bytes: 0 }
  }

  const lines: string[] = []
  let current = ''
  let depth = 0
  let inSelectList = false
  let statements = 1
  let prevToken: Token | null = null

  const indent = (extra = 0) => indentUnit.repeat(Math.max(0, depth + extra))

  const pushLine = () => {
    const trimmed = current.trimEnd()
    if (trimmed.length > 0) lines.push(trimmed)
    current = ''
  }

  const append = (text: string, spaceBefore = true) => {
    if (!current) {
      current = indent() + text
    } else if (spaceBefore && !current.endsWith(' ') && !current.endsWith('(') && !current.endsWith('.')) {
      current += ' ' + text
    } else {
      current += text
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]

    if (tok.type === 'line-comment') {
      if (current.trim().length > 0) {
        current += ' ' + tok.value
        pushLine()
      } else {
        lines.push(indent() + tok.value)
      }
      prevToken = tok
      continue
    }

    if (tok.type === 'block-comment') {
      append(tok.value)
      prevToken = tok
      continue
    }

    if (tok.type === 'punct' && tok.value === ';') {
      current += ';'
      pushLine()
      if (i < tokens.length - 1) {
        lines.push('')
        statements++
      }
      inSelectList = false
      prevToken = tok
      continue
    }

    if (tok.type === 'punct' && tok.value === '(') {
      const noSpaceAfterWord = prevToken?.type === 'word' && !KEYWORDS.has(prevToken.value.toUpperCase())
      append('(', !noSpaceAfterWord)
      depth++
      prevToken = tok
      continue
    }

    if (tok.type === 'punct' && tok.value === ')') {
      depth = Math.max(0, depth - 1)
      current += ')'
      prevToken = tok
      continue
    }

    if (tok.type === 'punct' && tok.value === '.') {
      current += '.'
      prevToken = tok
      continue
    }

    if (tok.type === 'punct' && tok.value === ',') {
      current += ','
      if (inSelectList && depth === 0) {
        pushLine()
        current = indent(1)
      }
      prevToken = tok
      continue
    }

    if (tok.type === 'word') {
      const multi = matchMultiWord(tokens, i)
      if (multi && MAJOR_CLAUSES.has(multi.phrase)) {
        const formatted = formatPhrase(tokens, i, multi.count, keywordCase)
        if (current.trim().length > 0) pushLine()
        current = indent() + formatted
        inSelectList = false
        prevToken = tokens[i + multi.count - 1]
        i += multi.count - 1
        continue
      }

      const upper = tok.value.toUpperCase()
      const cased = applyCase(tok.value, keywordCase)

      if (MAJOR_CLAUSES.has(upper)) {
        if (current.trim().length > 0) pushLine()
        current = indent() + cased
        inSelectList = upper === 'SELECT'
        prevToken = tok
        continue
      }

      if (INDENTED_CLAUSES.has(upper) && depth === 0) {
        if (current.trim().length > 0) pushLine()
        current = indent(1) + cased
        prevToken = tok
        continue
      }

      append(cased)
      prevToken = tok
      continue
    }

    if (tok.type === 'operator' && tok.value === '::') {
      current += '::'
      prevToken = tok
      continue
    }

    append(tok.value)
    prevToken = tok
  }

  pushLine()
  const formatted = lines.join('\n')
  return {
    formatted,
    statements,
    bytes: new TextEncoder().encode(formatted).byteLength,
  }
}

export function minifySql(sql: string, options: Pick<SqlFormatOptions, 'dialect' | 'keywordCase'> = {}): SqlFormatResult {
  const dialect = options.dialect ?? 'standard'
  const keywordCase = options.keywordCase ?? 'preserve'
  const tokens = tokenizeSql(sql, dialect).filter((t) => t.type !== 'line-comment' && t.type !== 'block-comment')

  if (tokens.length === 0) {
    return { formatted: '', statements: 0, bytes: 0 }
  }

  let out = ''
  let statements = 1
  let prev: Token | null = null

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    const val = tok.type === 'word' ? applyCase(tok.value, keywordCase) : tok.value

    if (tok.type === 'punct' && tok.value === ';') {
      out += ';'
      if (i < tokens.length - 1) {
        out += ' '
        statements++
      }
      prev = tok
      continue
    }

    if (!prev) {
      out += val
    } else if (
      tok.value === ',' ||
      tok.value === ')' ||
      tok.value === '.' ||
      tok.value === '::' ||
      prev.value === '(' ||
      prev.value === '.' ||
      prev.value === '::' ||
      (tok.value === '(' && prev.type === 'word' && !KEYWORDS.has(prev.value.toUpperCase()))
    ) {
      out += val
    } else {
      out += ' ' + val
    }
    prev = tok
  }

  const formatted = out.trim()
  return {
    formatted,
    statements,
    bytes: new TextEncoder().encode(formatted).byteLength,
  }
}

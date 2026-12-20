import { describe, expect, it } from 'vitest'
import { extractJsonErrorPosition, formatJsonText } from './json-format'

describe('json-format', () => {
  it('pretty-prints, minifies, and recursively sorts keys', () => {
    const raw = '{"z":1,"a":{"d":4,"b":[3,2]}}'
    const pretty = formatJsonText(raw, { indent: 2, sortKeys: true })
    expect(pretty.ok).toBe(true)
    if (!pretty.ok) return
    expect(pretty.formatted).toBe('{\n  "a": {\n    "b": [\n      3,\n      2\n    ],\n    "d": 4\n  },\n  "z": 1\n}')
    expect(pretty.stats.keys).toBe(4)
    expect(pretty.stats.rootType).toBe('object')

    const mini = formatJsonText(pretty.formatted, { indent: 0 })
    expect(mini.ok).toBe(true)
    if (mini.ok) expect(mini.formatted).toBe('{"a":{"b":[3,2],"d":4},"z":1}')
  })

  it('reports syntax errors with line and column', () => {
    const broken = '{\n  "ok": true,\n  "bad": }\n}'
    const res = formatJsonText(broken, { indent: 2 })
    expect(res.ok).toBe(false)
    expect(extractJsonErrorPosition('{"a": 1\n"b": 2}', 'Unexpected string in JSON at position 9')).toEqual({ line: 2, column: 2 })
  })

  it('rejects excessive nesting depth safely', () => {
    const deep = '['.repeat(140) + ']'.repeat(140)
    const res = formatJsonText(deep, { indent: 2 })
    expect(res.ok).toBe(false)
  })
})

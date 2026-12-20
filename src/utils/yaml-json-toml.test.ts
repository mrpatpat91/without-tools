import { describe, expect, it } from 'vitest'
import { convertStructuredData, detectFormat, parseToml, parseYaml } from './yaml-json-toml'

describe('yaml-json-toml', () => {
  it('auto-detects JSON, YAML, and TOML', () => {
    expect(detectFormat('{"a": 1}')).toBe('json')
    expect(detectFormat('[server]\nport = 8080')).toBe('toml')
    expect(detectFormat('name: without.tools\nlocal: true')).toBe('yaml')
  })

  it('parses nested YAML with lists, comments, and multiline scalars', () => {
    const yaml = `
# App config
name: without.tools
port: 3000
enabled: true
tags:
  - privacy
  - local
note: |
  Line one
  Line two
`
    const parsed = parseYaml(yaml) as Record<string, unknown>
    expect(parsed.name).toBe('without.tools')
    expect(parsed.port).toBe(3000)
    expect(parsed.enabled).toBe(true)
    expect(parsed.tags).toEqual(['privacy', 'local'])
    expect(parsed.note).toBe('Line one\nLine two\n')
  })

  it('parses TOML tables, array of tables, and inline tables', () => {
    const toml = `
title = "Demo"
[database]
ports = [8001, 8002]
meta = { env = "prod", active = true }

[[servers]]
name = "alpha"

[[servers]]
name = "beta"
`
    const parsed = parseToml(toml) as Record<string, unknown>
    expect(parsed.title).toBe('Demo')
    expect((parsed.database as Record<string, unknown>).ports).toEqual([8001, 8002])
    expect((parsed.servers as Array<Record<string, unknown>>).map((s) => s.name)).toEqual(['alpha', 'beta'])
  })

  it('converts YAML -> JSON -> TOML -> YAML roundtrip', () => {
    const y2j = convertStructuredData('app:\n  name: test\n  count: 3\n', 'yaml', 'json')
    expect(y2j.ok).toBe(true)
    if (!y2j.ok) return
    expect(JSON.parse(y2j.output)).toEqual({ app: { name: 'test', count: 3 } })

    const j2t = convertStructuredData(y2j.output, 'json', 'toml')
    expect(j2t.ok).toBe(true)
    if (!j2t.ok) return
    expect(j2t.output).toContain('[app]')
    expect(j2t.output).toContain('count = 3')

    const t2y = convertStructuredData(j2t.output, 'toml', 'yaml')
    expect(t2y.ok).toBe(true)
    if (!t2y.ok) return
    expect(t2y.output).toContain('name: test')
  })

  it('returns line-numbered error on invalid TOML', () => {
    const res = convertStructuredData('valid = 1\nbroken line without equals', 'toml', 'json')
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.line).toBe(2)
    }
  })
})

import { describe, expect, it } from 'vitest'
import { executeRegex, sanitizeRegexFlags } from './regex-tester'

describe('regex-tester', () => {
  it('finds all matches, capture groups and replacements safely', () => {
    const res = executeRegex({
      pattern: '(?<year>\\d{4})-(\\d{2})-(\\d{2})',
      flags: 'g',
      input: 'Dates: 2026-08-13 and 2026-12-05.',
      replacement: '$3.$2.$1',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.matches).toHaveLength(2)
    expect(res.matches[0]).toMatchObject({
      text: '2026-08-13',
      groups: ['2026', '08', '13'],
      namedGroups: { year: '2026' },
    })
    expect(res.replaced).toBe('Dates: 13.08.2026 and 05.12.2026.')
  })

  it('handles zero-length matches without infinite loops and rejects invalid regexes', () => {
    const zero = executeRegex({ pattern: '^', flags: 'gm', input: 'a\nb' })
    expect(zero.ok).toBe(true)
    if (zero.ok) expect(zero.matches).toHaveLength(2)

    const bad = executeRegex({ pattern: '([unclosed', flags: 'g', input: 'abc' })
    expect(bad.ok).toBe(false)
    expect(sanitizeRegexFlags('gimzxyu')).toBe('gimu')
  })
})

import { describe, expect, it } from 'vitest'
import {
  SAMPLE_HIDDEN_UNICODE_TEXT,
  cleanHiddenUnicode,
  inspectHiddenUnicode,
} from './unicode-strip'

describe('unicode-strip inspector & cleaner', () => {
  it('detects invisible, bidi, space, and typography characters with exact indices', () => {
    const input = `A\u200BB\u202EC\u00A0D\u2014E`
    const result = inspectHiddenUnicode(input)

    expect(result.total).toBe(4)
    expect(result.counts).toEqual({
      invisible: 1,
      bidi: 1,
      space: 1,
      typography: 1,
    })
    expect(result.hasBidiWarning).toBe(true)

    expect(result.findings[0]).toMatchObject({ index: 1, hex: 'U+200B', category: 'invisible' })
    expect(result.findings[1]).toMatchObject({ index: 3, hex: 'U+202E', category: 'bidi' })
    expect(result.findings[1]?.securityNote?.en).toMatch(/Trojan Source/)
    expect(result.findings[2]).toMatchObject({ index: 5, hex: 'U+00A0', category: 'space' })
    expect(result.findings[3]).toMatchObject({ index: 7, hex: 'U+2014', category: 'typography' })
  })

  it('cleans all enabled categories and counts removals vs replacements', () => {
    const input = `\uFEFFHello\u200B\u00A0\u201CWorld\u201D\u202E\u2026`
    const { cleaned, removedCount, replacedCount } = cleanHiddenUnicode(input, {
      removeInvisible: true,
      removeBidi: true,
      replaceSpaces: true,
      normalizeTypography: true,
    })

    expect(cleaned).toBe('Hello "World"...')
    expect(removedCount).toBe(3) // FEFF, 200B, 202E
    expect(replacedCount).toBe(4) // 00A0, 201C, 201D, 2026
  })

  it('respects individual toggle options', () => {
    const input = `A\u200BB\u00A0C\u2014D`
    const onlyInvisible = cleanHiddenUnicode(input, {
      removeInvisible: true,
      removeBidi: false,
      replaceSpaces: false,
      normalizeTypography: false,
    })
    expect(onlyInvisible.cleaned).toBe(`AB\u00A0C\u2014D`)
    expect(onlyInvisible.removedCount).toBe(1)
    expect(onlyInvisible.replacedCount).toBe(0)
  })

  it('handles clean ASCII text with zero findings', () => {
    const clean = 'Plain ASCII text 123!'
    const inspection = inspectHiddenUnicode(clean)
    expect(inspection.total).toBe(0)
    expect(inspection.hasBidiWarning).toBe(false)
    const cleaned = cleanHiddenUnicode(clean, {
      removeInvisible: true,
      removeBidi: true,
      replaceSpaces: true,
      normalizeTypography: true,
    })
    expect(cleaned.cleaned).toBe(clean)
    expect(cleaned.removedCount).toBe(0)
    expect(cleaned.replacedCount).toBe(0)
  })

  it('detects findings in the built-in sample text', () => {
    const inspection = inspectHiddenUnicode(SAMPLE_HIDDEN_UNICODE_TEXT)
    expect(inspection.total).toBeGreaterThan(8)
    expect(inspection.hasBidiWarning).toBe(true)
  })
})

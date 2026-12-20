import { describe, expect, it } from 'vitest'
import { computeWordDiff } from './diff.worker'

describe('word-diff worker computation', () => {
  it('keeps whitespace and identifies word additions', () => {
    const result = computeWordDiff('Hallo Welt', 'Hallo schöne Welt')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.changes.map(({ value }) => value).join('')).toBe('Hallo schöne Welt')
    expect(result.changes.some(({ added, value }) => added && value.includes('schöne'))).toBe(true)
  })

  it('compares text beyond the former hard character limit', () => {
    const text = 'wort '.repeat(100_001)
    const result = computeWordDiff(text, text)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.changes).toHaveLength(1)
    expect(result.changes[0]).toMatchObject({ count: 200_002, value: text, added: false, removed: false })
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTargetBytes } from '../tools/shrink'

describe('custom image target size', () => {
  it('accepts positive targets beyond the preset values without a fixed product maximum', () => {
    expect(parseTargetBytes('0.5')).toBe(512)
    expect(parseTargetBytes('7500')).toBe(7_680_000)
    expect(parseTargetBytes('1000000')).toBe(1_024_000_000)
  })

  it.each(['', '0', '-1', 'NaN', 'Infinity'])('rejects invalid target %s', (value) => {
    expect(parseTargetBytes(value)).toBeNull()
  })

  it('opts large camera photos into bounded working-resolution downscaling', () => {
    const source = readFileSync(new URL('../tools/shrink.ts', import.meta.url), 'utf8')
    expect(source).toContain("oversizePolicy: 'downscale'")
    expect(source).toContain('maxInputBytes,')
    expect(source).toContain('requireNumericInputByteLimit(route.inputLimits)')
    expect(source).toContain('image.originalWidth')
    expect(source).toContain('image.wasDownscaled')
  })
})

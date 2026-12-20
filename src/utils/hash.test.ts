import { describe, expect, it } from 'vitest'
import {
  bytesToHex,
  constantTimeishEqual,
  isHashMemoryError,
  normalizeExpectedHash,
} from '../../packages/core/hash/index'

describe('SHA-256 helpers', () => {
  it('normalises common published hash notation', () => {
    expect(normalizeExpectedHash(' SHA-256: AA bb\nCC ')).toBe('aabbcc')
    expect(normalizeExpectedHash('sha256:deadbeef')).toBe('deadbeef')
  })

  it('serialises digest bytes as lower-case hexadecimal', () => {
    expect(bytesToHex(Uint8Array.of(0, 15, 16, 255))).toBe('000f10ff')
  })

  it('compares the full strings instead of stopping at the first mismatch', () => {
    expect(constantTimeishEqual('abcd', 'abcd')).toBe(true)
    expect(constantTimeishEqual('abcd', 'abce')).toBe(false)
    expect(constantTimeishEqual('abcd', 'abc')).toBe(false)
  })

  it('recognises browser allocation failures without treating arbitrary errors as memory errors', () => {
    expect(isHashMemoryError(new RangeError('Invalid array length'))).toBe(true)
    expect(isHashMemoryError(new Error('Array buffer allocation failed'))).toBe(true)
    expect(isHashMemoryError(new Error('Operation failed'))).toBe(false)
  })
})

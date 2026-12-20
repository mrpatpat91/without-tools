import { describe, expect, it, vi } from 'vitest'
import {
  InvalidExpectedHashError,
  bytesToHex,
  constantTimeishEqual,
  isHashMemoryError,
  normalizeExpectedHash,
  runHash,
  type HashRuntimeDependencies,
} from './index'

const DIGEST = Uint8Array.from({ length: 32 }, (_, index) => index)

function runtime(): HashRuntimeDependencies {
  return {
    digestSha256: vi.fn(async () => DIGEST),
  }
}

describe('hash core', () => {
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

  it('returns raw digest bytes and typed metadata through an injected runtime', async () => {
    const source = Uint8Array.of(1, 2, 3)
    const dependencies = runtime()
    const result = await runHash(source, { expectedHash: bytesToHex(DIGEST) }, dependencies)

    expect(dependencies.digestSha256).toHaveBeenCalledWith(source)
    expect(result.data).toEqual(DIGEST)
    expect(result.data).not.toBe(DIGEST)
    expect(result.meta).toEqual({
      algorithm: 'SHA-256',
      inputBytes: 3,
      hex: bytesToHex(DIGEST),
      matches: true,
    })
  })

  it('reports no comparison when no expected hash was provided', async () => {
    await expect(runHash(new Uint8Array(), {}, runtime())).resolves.toMatchObject({
      meta: { matches: null },
    })
  })

  it('rejects invalid expected values and invalid runtime output', async () => {
    await expect(runHash(new Uint8Array(), { expectedHash: 'wrong' }, runtime()))
      .rejects.toBeInstanceOf(InvalidExpectedHashError)
    await expect(runHash(new Uint8Array(), {}, { digestSha256: async () => new Uint8Array(31) }))
      .rejects.toThrow('invalid digest')
  })

  it('recognises allocation failures without treating arbitrary errors as memory errors', () => {
    expect(isHashMemoryError(new RangeError('Invalid array length'))).toBe(true)
    expect(isHashMemoryError(new Error('Array buffer allocation failed'))).toBe(true)
    expect(isHashMemoryError(new Error('Operation failed'))).toBe(false)
  })
})

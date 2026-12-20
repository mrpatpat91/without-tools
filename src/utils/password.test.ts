import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isValidPasswordLength, PASSWORD_MAX_LENGTH } from '../tools/password'

describe('password length', () => {
  it('accepts positive whole-number lengths up to the shared device-memory cap', () => {
    expect(isValidPasswordLength(1)).toBe(true)
    expect(isValidPasswordLength(256)).toBe(true)
    expect(isValidPasswordLength(PASSWORD_MAX_LENGTH)).toBe(true)
    expect(isValidPasswordLength(PASSWORD_MAX_LENGTH + 1)).toBe(false)
  })

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects invalid length %s', (value) => {
    expect(isValidPasswordLength(value)).toBe(false)
  })

  it('exposes the same fixed HTML maximum', () => {
    const source = readFileSync(new URL('../tools/password.ts', import.meta.url), 'utf8')
    expect(source).toContain('max="${PASSWORD_MAX_LENGTH}"')
    expect(PASSWORD_MAX_LENGTH).toBe(4_096)
  })
})

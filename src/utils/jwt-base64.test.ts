import { describe, expect, it } from 'vitest'
import { decodeUtf8Base64, encodeUtf8Base64, inspectJwt, parseUrlQueryEntries, verifyJwtHmac } from './jwt-base64'

describe('jwt-base64 helpers', () => {
  it('round-trips UTF-8 strings in standard and URL-safe Base64', () => {
    const sample = 'Grüße aus München — naïve € 🚀'
    const std = encodeUtf8Base64(sample, false)
    const url = encodeUtf8Base64(sample, true)
    expect(url).not.toMatch(/[+/=]/)
    expect(decodeUtf8Base64(std)).toBe(sample)
    expect(decodeUtf8Base64(url)).toBe(sample)
  })

  it('decodes JWT header, payload, claims and verifies HS256 locally', async () => {
    const header = encodeUtf8Base64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), true)
    const payload = encodeUtf8Base64(JSON.stringify({ sub: '42', name: 'Ada', iat: 1_700_000_000, exp: 1_800_000_000 }), true)
    const secret = 'local-test-secret'
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`)))
    let bin = ''
    sig.forEach((b) => { bin += String.fromCharCode(b) })
    const sigB64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')

    const decoded = inspectJwt(`Bearer ${header}.${payload}.${sigB64}`, 1_750_000_000_000)
    expect(decoded.algorithm).toBe('HS256')
    expect(decoded.payload.name).toBe('Ada')
    expect(decoded.expired).toBe(false)
    expect(decoded.timestamps).toHaveLength(2)
    expect(await verifyJwtHmac(decoded, secret)).toBe(true)
    expect(await verifyJwtHmac(decoded, 'wrong-secret')).toBe(false)
  })

  it('parses URL query parameters cleanly', () => {
    expect(parseUrlQueryEntries('https://without.tools/en/json-formatter/?indent=2&sort=true')).toEqual([
      ['indent', '2'],
      ['sort', 'true'],
    ])
  })
})

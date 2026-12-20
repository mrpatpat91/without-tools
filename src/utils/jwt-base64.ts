export interface DecodedJwt {
  header: Record<string, unknown>
  payload: Record<string, unknown>
  signature: string
  signingInput: string
  algorithm: string
  timestamps: Array<{ claim: 'iat' | 'nbf' | 'exp'; unix: number; iso: string }>
  expired: boolean | null
}

const MAX_TEXT_BYTES = 4 * 1024 * 1024

export function encodeUtf8Base64(text: string, urlSafe = false): string {
  const bytes = new TextEncoder().encode(text)
  if (bytes.byteLength > MAX_TEXT_BYTES) throw new RangeError('Input exceeds the 4 MiB local limit.')
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  const encoded = btoa(binary)
  return urlSafe ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '') : encoded
}

export function decodeUtf8Base64(input: string): string {
  const stripped = input.replace(/\s+/g, '')
  if (!stripped) return ''
  if (stripped.length > MAX_TEXT_BYTES * 2) throw new RangeError('Input exceeds the safe local limit.')
  const normalized = stripped.replace(/-/g, '+').replace(/_/g, '/')
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4))
  if (normalized.length % 4 === 1) throw new RangeError('Invalid Base64 length.')
  const binary = atob(normalized + padding)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

export function inspectJwt(token: string, nowMs = Date.now()): DecodedJwt {
  const cleaned = token.trim().replace(/^Bearer\s+/i, '')
  const parts = cleaned.split('.')
  if (parts.length !== 3 || !parts[0] || !parts[1]) {
    throw new RangeError('A JWT must contain three dot-separated segments (header.payload.signature).')
  }
  const headerRaw = decodeUtf8Base64(parts[0])
  const payloadRaw = decodeUtf8Base64(parts[1])
  const header = JSON.parse(headerRaw) as unknown
  const payload = JSON.parse(payloadRaw) as unknown
  if (!header || typeof header !== 'object' || Array.isArray(header)) {
    throw new RangeError('JWT header must be a JSON object.')
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new RangeError('JWT payload must be a JSON object.')
  }
  const headerObj = header as Record<string, unknown>
  const payloadObj = payload as Record<string, unknown>
  const timestamps: DecodedJwt['timestamps'] = []
  for (const claim of ['iat', 'nbf', 'exp'] as const) {
    const val = payloadObj[claim]
    if (typeof val === 'number' && Number.isFinite(val)) {
      timestamps.push({ claim, unix: val, iso: new Date(val * 1000).toISOString() })
    }
  }
  const exp = typeof payloadObj.exp === 'number' && Number.isFinite(payloadObj.exp) ? payloadObj.exp : null
  const expired = exp === null ? null : exp * 1000 <= nowMs
  return {
    header: headerObj,
    payload: payloadObj,
    signature: parts[2],
    signingInput: `${parts[0]}.${parts[1]}`,
    algorithm: typeof headerObj.alg === 'string' ? headerObj.alg : 'unknown',
    timestamps,
    expired,
  }
}

export async function verifyJwtHmac(jwt: DecodedJwt, secret: string): Promise<boolean> {
  const hashName = jwt.algorithm === 'HS256' ? 'SHA-256'
    : jwt.algorithm === 'HS384' ? 'SHA-384'
      : jwt.algorithm === 'HS512' ? 'SHA-512'
        : null
  if (!hashName) throw new RangeError(`HMAC verification supports HS256, HS384, or HS512 (found ${jwt.algorithm}).`)
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto is unavailable in this browser.')
  const keyBytes = new TextEncoder().encode(secret)
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: hashName }, false, ['sign'])
  const sigBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(jwt.signingInput))
  const expected = bytesToBase64Url(new Uint8Array(sigBuffer))
  return constantTimeEqual(expected, jwt.signature)
}

export function parseUrlQueryEntries(input: string): Array<[string, string]> {
  const trimmed = input.trim()
  if (!trimmed) return []
  try {
    const url = new URL(trimmed)
    return Array.from(url.searchParams.entries())
  } catch {
    const queryIndex = trimmed.indexOf('?')
    const query = queryIndex >= 0 ? trimmed.slice(queryIndex + 1) : trimmed
    if (!query.includes('=')) return []
    return Array.from(new URLSearchParams(query).entries())
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

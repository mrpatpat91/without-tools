export type IdKind = 'uuid-v4' | 'uuid-v7' | 'ulid' | 'nanoid'

export interface GenerateOptions {
  kind: IdKind
  count: number
  uppercase?: boolean
  hyphens?: boolean
  nanoLength?: number
  nowMs?: number
}

export interface InspectedId {
  valid: boolean
  kind?: 'UUID' | 'ULID'
  version?: number
  variant?: string
  timestampMs?: number
  iso?: string
  error?: string
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CROCKFORD_MAP: Record<string, number> = {}
for (let i = 0; i < CROCKFORD.length; i++) {
  CROCKFORD_MAP[CROCKFORD[i]] = i
}
// Crockford aliases
CROCKFORD_MAP.O = 0
CROCKFORD_MAP.I = 1
CROCKFORD_MAP.L = 1

const NANOID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

function formatUuidHex(hex32: string, hyphens: boolean, uppercase: boolean): string {
  const formatted = hyphens
    ? `${hex32.slice(0, 8)}-${hex32.slice(8, 12)}-${hex32.slice(12, 16)}-${hex32.slice(16, 20)}-${hex32.slice(20)}`
    : hex32
  return uppercase ? formatted.toUpperCase() : formatted.toLowerCase()
}

export function generateUuidV4(options: { uppercase?: boolean; hyphens?: boolean } = {}): string {
  const bytes = randomBytes(16)
  bytes[6] = (bytes[6] & 0x0f) | 0x40 // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // RFC 4122 / 9562 variant
  return formatUuidHex(bytesToHex(bytes), options.hyphens ?? true, options.uppercase ?? false)
}

export function generateUuidV7(options: { uppercase?: boolean; hyphens?: boolean; nowMs?: number } = {}): string {
  const ts = Math.max(0, Math.floor(options.nowMs ?? Date.now()))
  const bytes = randomBytes(16)
  // 48-bit big-endian Unix timestamp in milliseconds
  bytes[0] = Math.floor(ts / 0x10000000000) & 0xff
  bytes[1] = Math.floor(ts / 0x100000000) & 0xff
  bytes[2] = (ts >>> 24) & 0xff
  bytes[3] = (ts >>> 16) & 0xff
  bytes[4] = (ts >>> 8) & 0xff
  bytes[5] = ts & 0xff
  bytes[6] = (bytes[6] & 0x0f) | 0x70 // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // RFC 9562 variant
  return formatUuidHex(bytesToHex(bytes), options.hyphens ?? true, options.uppercase ?? false)
}

export function generateUlid(options: { uppercase?: boolean; nowMs?: number } = {}): string {
  let ts = Math.max(0, Math.floor(options.nowMs ?? Date.now()))
  const timeChars = new Array<string>(10)
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = CROCKFORD[ts % 32]
    ts = Math.floor(ts / 32)
  }

  // 16 Crockford chars = 80 bits of randomness (unbiased: 32 divides 256)
  const rand = randomBytes(16)
  let randStr = ''
  for (let i = 0; i < 16; i++) {
    randStr += CROCKFORD[rand[i] & 31]
  }

  const ulid = timeChars.join('') + randStr
  return options.uppercase === false ? ulid.toLowerCase() : ulid
}

export function generateNanoId(length = 21): string {
  const clamped = Math.min(64, Math.max(6, Math.floor(length)))
  const rand = randomBytes(clamped)
  // Alphabet length is 64 (power of 2), so `byte & 63` is 100% unbiased
  let out = ''
  for (let i = 0; i < clamped; i++) {
    out += NANOID_ALPHABET[rand[i] & 63]
  }
  return out
}

export function generateIds(options: GenerateOptions): string[] {
  const count = Math.min(1000, Math.max(1, Math.floor(options.count)))
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    if (options.kind === 'uuid-v4') {
      out.push(generateUuidV4({ uppercase: options.uppercase, hyphens: options.hyphens }))
    } else if (options.kind === 'uuid-v7') {
      out.push(generateUuidV7({ uppercase: options.uppercase, hyphens: options.hyphens, nowMs: options.nowMs }))
    } else if (options.kind === 'ulid') {
      out.push(generateUlid({ uppercase: options.uppercase ?? true, nowMs: options.nowMs }))
    } else {
      out.push(generateNanoId(options.nanoLength ?? 21))
    }
  }
  return out
}

export function inspectId(raw: string): InspectedId {
  const trimmed = raw.trim()
  if (!trimmed) return { valid: false, error: 'Empty input' }

  // Check UUID (with or without hyphens)
  const uuidClean = trimmed.replace(/-/g, '')
  if (/^[0-9a-fA-F]{32}$/.test(uuidClean) && (trimmed.length === 32 || /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(trimmed))) {
    const version = parseInt(uuidClean[12], 16)
    const variantNibble = parseInt(uuidClean[16], 16)
    let variant = 'Unknown'
    if ((variantNibble & 0x8) === 0) variant = 'NCS (0xxx)'
    else if ((variantNibble & 0xc) === 0x8) variant = 'RFC 4122 / 9562 (10xx)'
    else if ((variantNibble & 0xe) === 0xc) variant = 'Microsoft (110x)'
    else variant = 'Future (111x)'

    if (version === 7) {
      const tsHex = uuidClean.slice(0, 12)
      const timestampMs = parseInt(tsHex, 16)
      return {
        valid: true,
        kind: 'UUID',
        version,
        variant,
        timestampMs,
        iso: new Date(timestampMs).toISOString(),
      }
    }

    return { valid: true, kind: 'UUID', version, variant }
  }

  // Check ULID (26 Crockford Base32 chars, first char <= 7)
  const upper = trimmed.toUpperCase()
  if (upper.length === 26 && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(upper)) {
    let ts = 0
    for (let i = 0; i < 10; i++) {
      const digit = CROCKFORD_MAP[upper[i]]
      if (digit === undefined) return { valid: false, error: 'Invalid ULID character' }
      ts = ts * 32 + digit
    }
    return {
      valid: true,
      kind: 'ULID',
      variant: 'Crockford Base32',
      timestampMs: ts,
      iso: new Date(ts).toISOString(),
    }
  }

  return { valid: false, error: 'Not a valid UUID or ULID' }
}

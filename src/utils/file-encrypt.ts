export const FILE_ENCRYPT_MAGIC = new Uint8Array([0x57, 0x45, 0x4e, 0x43, 0x01]) // "WENC\x01"
export const FILE_ENCRYPT_MAGIC_V2 = new Uint8Array([0x57, 0x45, 0x4e, 0x43, 0x02]) // "WENC\x02"
export const SALT_BYTES = 16
export const IV_BYTES = 12
export const PBKDF2_ITERATIONS = 310_000
export const PBKDF2_ITERATIONS_V2 = 600_000
export const MAX_ENCRYPT_FILE_BYTES = 100 * 1024 * 1024 // 100 MiB
export const TEXT_ARMOR_PREFIX = 'WITHOUT-ENC-V1:'

export type FileEncryptErrorCode =
  | 'EMPTY_PASSWORD'
  | 'INVALID_FORMAT'
  | 'WRONG_PASSWORD'
  | 'TOO_LARGE'
  | 'UNSUPPORTED_CRYPTO'

export class FileEncryptError extends Error {
  readonly code: FileEncryptErrorCode

  constructor(code: FileEncryptErrorCode, message: string) {
    super(message)
    this.name = 'FileEncryptError'
    this.code = code
  }
}

export interface EncryptedFileMeta {
  name: string
  type?: string
}

export interface DecryptedFileResult {
  data: Uint8Array
  name: string
  type: string
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4
  level: 'empty' | 'weak' | 'fair' | 'good' | 'strong'
}

const HEADER_BYTES = FILE_ENCRYPT_MAGIC.byteLength + SALT_BYTES + IV_BYTES
const GCM_TAG_BYTES = 16
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new FileEncryptError(
      'UNSUPPORTED_CRYPTO',
      'WebCrypto (crypto.subtle) is not available in this environment.',
    )
  }
  return subtle
}

function getRandomBytes(length: number): Uint8Array {
  if (!globalThis.crypto?.getRandomValues) {
    throw new FileEncryptError(
      'UNSUPPORTED_CRYPTO',
      'crypto.getRandomValues is not available in this environment.',
    )
  }
  const bytes = new Uint8Array(length)
  globalThis.crypto.getRandomValues(bytes)
  return bytes
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array,
  usage: 'encrypt' | 'decrypt',
  iterations = PBKDF2_ITERATIONS_V2,
): Promise<CryptoKey> {
  if (!password) {
    throw new FileEncryptError('EMPTY_PASSWORD', 'Password must not be empty.')
  }
  const subtle = getSubtle()
  const keyMaterial = await subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(password)),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

export async function encryptBytes(
  data: Uint8Array,
  meta: EncryptedFileMeta,
  password: string,
): Promise<Uint8Array> {
  if (!password) {
    throw new FileEncryptError('EMPTY_PASSWORD', 'Password must not be empty.')
  }
  if (data.byteLength > MAX_ENCRYPT_FILE_BYTES) {
    throw new FileEncryptError(
      'TOO_LARGE',
      `File exceeds the ${Math.round(MAX_ENCRYPT_FILE_BYTES / (1024 * 1024))} MiB limit.`,
    )
  }

  const salt = getRandomBytes(SALT_BYTES)
  const iv = getRandomBytes(IV_BYTES)
  const key = await deriveAesKey(password, salt, 'encrypt', PBKDF2_ITERATIONS_V2)

  const header = new Uint8Array(HEADER_BYTES)
  header.set(FILE_ENCRYPT_MAGIC_V2, 0)
  header.set(salt, FILE_ENCRYPT_MAGIC_V2.byteLength)
  header.set(iv, FILE_ENCRYPT_MAGIC_V2.byteLength + SALT_BYTES)

  const cleanName = (meta.name || 'file.bin').slice(0, 255)
  const cleanType = (meta.type || 'application/octet-stream').slice(0, 128)
  const metaBytes = encoder.encode(JSON.stringify({ name: cleanName, type: cleanType }))

  const plaintext = new Uint8Array(4 + metaBytes.byteLength + data.byteLength)
  const view = new DataView(plaintext.buffer)
  view.setUint32(0, metaBytes.byteLength, false)
  plaintext.set(metaBytes, 4)
  plaintext.set(data, 4 + metaBytes.byteLength)

  const subtle = getSubtle()
  const cipherBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(header) },
    key,
    toArrayBuffer(plaintext),
  )
  const cipherBytes = new Uint8Array(cipherBuffer)

  const out = new Uint8Array(HEADER_BYTES + cipherBytes.byteLength)
  out.set(header, 0)
  out.set(cipherBytes, HEADER_BYTES)
  return out
}

function matchesMagic(bytes: Uint8Array, magic: Uint8Array): boolean {
  for (let i = 0; i < magic.byteLength; i++) {
    if (bytes[i] !== magic[i]) return false
  }
  return true
}

export async function decryptBytes(
  encrypted: Uint8Array,
  password: string,
): Promise<DecryptedFileResult> {
  if (!password) {
    throw new FileEncryptError('EMPTY_PASSWORD', 'Password must not be empty.')
  }
  if (encrypted.byteLength < HEADER_BYTES + GCM_TAG_BYTES + 4) {
    throw new FileEncryptError('INVALID_FORMAT', 'Not a valid encrypted .without file.')
  }

  const isV2 = matchesMagic(encrypted, FILE_ENCRYPT_MAGIC_V2)
  const isV1 = !isV2 && matchesMagic(encrypted, FILE_ENCRYPT_MAGIC)
  if (!isV2 && !isV1) {
    throw new FileEncryptError('INVALID_FORMAT', 'Not a valid encrypted .without file.')
  }

  const header = encrypted.slice(0, HEADER_BYTES)
  const salt = encrypted.slice(FILE_ENCRYPT_MAGIC.byteLength, FILE_ENCRYPT_MAGIC.byteLength + SALT_BYTES)
  const iv = encrypted.slice(FILE_ENCRYPT_MAGIC.byteLength + SALT_BYTES, HEADER_BYTES)
  const cipherBytes = encrypted.slice(HEADER_BYTES)

  const iterations = isV2 ? PBKDF2_ITERATIONS_V2 : PBKDF2_ITERATIONS
  const key = await deriveAesKey(password, salt, 'decrypt', iterations)
  const subtle = getSubtle()

  let plainBuffer: ArrayBuffer
  try {
    const gcmParams: AesGcmParams = isV2
      ? { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(header) }
      : { name: 'AES-GCM', iv: toArrayBuffer(iv) }
    plainBuffer = await subtle.decrypt(
      gcmParams,
      key,
      toArrayBuffer(cipherBytes),
    )
  } catch {
    throw new FileEncryptError(
      'WRONG_PASSWORD',
      'Decryption failed. Wrong password or corrupted file.',
    )
  }

  const plaintext = new Uint8Array(plainBuffer)
  if (plaintext.byteLength < 4) {
    throw new FileEncryptError('INVALID_FORMAT', 'Decrypted payload is truncated.')
  }
  const view = new DataView(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength)
  const metaLen = view.getUint32(0, false)
  if (metaLen > plaintext.byteLength - 4) {
    throw new FileEncryptError('INVALID_FORMAT', 'Decrypted metadata header is invalid.')
  }

  let parsedMeta: { name?: unknown; type?: unknown }
  try {
    parsedMeta = JSON.parse(decoder.decode(plaintext.subarray(4, 4 + metaLen))) as {
      name?: unknown
      type?: unknown
    }
  } catch {
    throw new FileEncryptError('INVALID_FORMAT', 'Decrypted metadata could not be parsed.')
  }

  const name = typeof parsedMeta.name === 'string' && parsedMeta.name.trim()
    ? parsedMeta.name
    : 'decrypted-file'
  const type = typeof parsedMeta.type === 'string' && parsedMeta.type.trim()
    ? parsedMeta.type
    : 'application/octet-stream'
  const data = plaintext.slice(4 + metaLen)

  return { data, name, type }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array {
  let binary: string
  try {
    binary = atob(base64)
  } catch {
    throw new FileEncryptError('INVALID_FORMAT', 'Invalid base64 encoding in armored message.')
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export async function encryptText(plainText: string, password: string): Promise<string> {
  const bytes = encoder.encode(plainText)
  const encrypted = await encryptBytes(
    bytes,
    { name: 'message.txt', type: 'text/plain;charset=utf-8' },
    password,
  )
  return `${TEXT_ARMOR_PREFIX}${bytesToBase64(encrypted)}`
}

export async function decryptText(armored: string, password: string): Promise<string> {
  const compact = armored.replace(/\s+/g, '')
  if (!compact.startsWith(TEXT_ARMOR_PREFIX)) {
    throw new FileEncryptError(
      'INVALID_FORMAT',
      `Encrypted text must start with ${TEXT_ARMOR_PREFIX}`,
    )
  }
  const b64 = compact.slice(TEXT_ARMOR_PREFIX.length)
  if (!b64) {
    throw new FileEncryptError('INVALID_FORMAT', 'Encrypted text payload is empty.')
  }
  const encrypted = base64ToBytes(b64)
  const { data } = await decryptBytes(encrypted, password)
  return decoder.decode(data)
}

const PASSWORD_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*-_'

export function generateStrongPassword(length = 32): string {
  const safeLength = Math.max(12, Math.min(64, Math.floor(length)))
  const alphabetLen = PASSWORD_ALPHABET.length
  const maxUnbiased = Math.floor(256 / alphabetLen) * alphabetLen
  let result = ''
  while (result.length < safeLength) {
    const buf = getRandomBytes(safeLength * 2)
    for (let i = 0; i < buf.length && result.length < safeLength; i++) {
      const value = buf[i]
      if (value < maxUnbiased) {
        result += PASSWORD_ALPHABET[value % alphabetLen]
      }
    }
  }
  return result
}

export function evaluatePasswordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, level: 'empty' }
  let points = 0
  if (password.length >= 8) points += 1
  if (password.length >= 14) points += 1
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points += 1
  if (/\d/.test(password)) points += 1
  if (/[^A-Za-z0-9]/.test(password)) points += 1

  if (password.length < 8 || points <= 1) return { score: 1, level: 'weak' }
  if (points === 2) return { score: 2, level: 'fair' }
  if (points === 3 || points === 4) return { score: 3, level: 'good' }
  return { score: 4, level: 'strong' }
}

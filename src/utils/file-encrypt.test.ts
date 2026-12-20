import { describe, expect, it } from 'vitest'
import {
  FILE_ENCRYPT_MAGIC,
  FILE_ENCRYPT_MAGIC_V2,
  FileEncryptError,
  IV_BYTES,
  PBKDF2_ITERATIONS,
  SALT_BYTES,
  TEXT_ARMOR_PREFIX,
  decryptBytes,
  decryptText,
  encryptBytes,
  encryptText,
  evaluatePasswordStrength,
  generateStrongPassword,
} from './file-encrypt'

describe('file-encrypt (AES-256-GCM + PBKDF2-SHA256)', () => {
  it('round-trips binary file data and preserves encrypted filename and MIME type', async () => {
    const payload = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 253, 254, 255])
    const secretName = 'steuererklaerung-2026-geheim.pdf'
    const secretType = 'application/pdf'

    const encrypted = await encryptBytes(payload, { name: secretName, type: secretType }, 'SuperSicheresPasswort!99')

    // Starts with WENC\x02 magic header
    expect(Array.from(encrypted.slice(0, FILE_ENCRYPT_MAGIC_V2.length))).toEqual(Array.from(FILE_ENCRYPT_MAGIC_V2))

    // Original filename and MIME type must NOT appear in plaintext inside the encrypted container
    const rawAscii = new TextDecoder('latin1').decode(encrypted)
    expect(rawAscii).not.toContain('steuererklaerung')
    expect(rawAscii).not.toContain('application/pdf')

    const decrypted = await decryptBytes(encrypted, 'SuperSicheresPasswort!99')
    expect(decrypted.name).toBe(secretName)
    expect(decrypted.type).toBe(secretType)
    expect(Array.from(decrypted.data)).toEqual(Array.from(payload))
  })

  it('rejects wrong password with WRONG_PASSWORD error', async () => {
    const encrypted = await encryptBytes(new TextEncoder().encode('top secret'), { name: 'note.txt' }, 'correct-horse-battery')

    await expect(decryptBytes(encrypted, 'wrong-password')).rejects.toSatisfy((err: unknown) => {
      return err instanceof FileEncryptError && err.code === 'WRONG_PASSWORD'
    })
  })

  it('rejects tampered ciphertext with WRONG_PASSWORD error (GCM authentication)', async () => {
    const encrypted = await encryptBytes(new TextEncoder().encode('integrity test'), { name: 'doc.txt' }, 'my-pass-123!')
    const tampered = new Uint8Array(encrypted)
    tampered[tampered.length - 1] ^= 0xff

    await expect(decryptBytes(tampered, 'my-pass-123!')).rejects.toSatisfy((err: unknown) => {
      return err instanceof FileEncryptError && err.code === 'WRONG_PASSWORD'
    })
  })

  it('rejects invalid magic header with INVALID_FORMAT', async () => {
    const junk = new Uint8Array(64).fill(0x41)
    await expect(decryptBytes(junk, 'any-password')).rejects.toSatisfy((err: unknown) => {
      return err instanceof FileEncryptError && err.code === 'INVALID_FORMAT'
    })
  })

  it('round-trips armored UTF-8 text snippets for WhatsApp/Email', async () => {
    const message = 'Hallo! Hier ist der Türcode: 4829# 🔐 (bitte nicht weiterleiten)'
    const armored = await encryptText(message, 'WhatsAppVault!2026')

    expect(armored.startsWith(TEXT_ARMOR_PREFIX)).toBe(true)
    expect(armored).not.toContain('4829')

    // Tolerates whitespace/linebreaks introduced by email/chat clients
    const wrapped = `${armored.slice(0, 40)}\n  ${armored.slice(40)}`
    const decrypted = await decryptText(wrapped, 'WhatsAppVault!2026')
    expect(decrypted).toBe(message)
  })

  it('rejects wrong password on armored text', async () => {
    const armored = await encryptText('secret', 'pass-1')
    await expect(decryptText(armored, 'pass-2')).rejects.toSatisfy((err: unknown) => {
      return err instanceof FileEncryptError && err.code === 'WRONG_PASSWORD'
    })
  })

  it('generates strong 32-char default random passwords and evaluates strength', () => {
    const pwDefault = generateStrongPassword()
    expect(pwDefault).toHaveLength(32)
    const pw1 = generateStrongPassword(20)
    const pw2 = generateStrongPassword(20)
    expect(pw1).toHaveLength(20)
    expect(pw1).not.toBe(pw2)

    expect(evaluatePasswordStrength('').level).toBe('empty')
    expect(evaluatePasswordStrength('1234').level).toBe('weak')
    expect(evaluatePasswordStrength('Abcdef123456!@#').level).toBe('strong')
  })

  it('rejects tampered WENC\\x02 header bytes (AAD authentication) and stays backwards-compatible with WENC\\x01', async () => {
    const encryptedV2 = await encryptBytes(new TextEncoder().encode('aad test'), { name: 'aad.txt' }, 'pq-pass-2026!')
    const tamperedHeader = new Uint8Array(encryptedV2)
    tamperedHeader[FILE_ENCRYPT_MAGIC_V2.length] ^= 0x01 // flip bit in salt (inside authenticated header)
    await expect(decryptBytes(tamperedHeader, 'pq-pass-2026!')).rejects.toSatisfy((err: unknown) => {
      return err instanceof FileEncryptError && err.code === 'WRONG_PASSWORD'
    })

    // Construct a legacy WENC\x01 container (310_000 iterations, no AAD) and verify decryptBytes() still decrypts it
    const salt = new Uint8Array(SALT_BYTES).fill(0x11)
    const iv = new Uint8Array(IV_BYTES).fill(0x22)
    const enc = new TextEncoder()
    const keyMat = await crypto.subtle.importKey('raw', enc.encode('legacy-pass!'), 'PBKDF2', false, ['deriveKey'])
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt'],
    )
    const metaBytes = enc.encode(JSON.stringify({ name: 'legacy.txt', type: 'text/plain' }))
    const body = enc.encode('legacy-v1-ok')
    const plain = new Uint8Array(4 + metaBytes.length + body.length)
    new DataView(plain.buffer).setUint32(0, metaBytes.length, false)
    plain.set(metaBytes, 4)
    plain.set(body, 4 + metaBytes.length)
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain))
    const v1 = new Uint8Array(FILE_ENCRYPT_MAGIC.length + SALT_BYTES + IV_BYTES + cipher.length)
    v1.set(FILE_ENCRYPT_MAGIC, 0)
    v1.set(salt, FILE_ENCRYPT_MAGIC.length)
    v1.set(iv, FILE_ENCRYPT_MAGIC.length + SALT_BYTES)
    v1.set(cipher, FILE_ENCRYPT_MAGIC.length + SALT_BYTES + IV_BYTES)

    const decryptedV1 = await decryptBytes(v1, 'legacy-pass!')
    expect(decryptedV1.name).toBe('legacy.txt')
    expect(new TextDecoder().decode(decryptedV1.data)).toBe('legacy-v1-ok')
  })
})

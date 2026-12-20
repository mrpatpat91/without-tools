import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import createQpdfModule from '../vendor/qpdf/qpdf.js'
import {
  MAX_PDF_PASSWORD_INPUT_BYTES,
  MAX_PDF_PASSWORD_OUTPUT_BYTES,
  MAX_PDF_PASSWORD_UTF8_BYTES,
  createEncryptionResponseFile,
  createOwnerPassword,
  createPasswordFile,
  isPlausiblePDF,
  validateKnownPdfPassword,
  validateNewPdfPassword,
} from './pdf-password-core'

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

describe('PDF password validation', () => {
  it('requires a matching, non-empty password without control-line characters', () => {
    expect(validateNewPdfPassword('', '')).toBe('empty')
    expect(validateNewPdfPassword('secret', 'different')).toBe('mismatch')
    expect(validateNewPdfPassword('secret\n', 'secret\n')).toBe('line-break')
    expect(validateNewPdfPassword('secret\r', 'secret\r')).toBe('line-break')
    expect(validateNewPdfPassword('secret\0', 'secret\0')).toBe('line-break')
    expect(validateNewPdfPassword('secret', 'secret')).toBeNull()
  })

  it('defines bounded worker input/output contracts and validates PDF framing', () => {
    expect(MAX_PDF_PASSWORD_INPUT_BYTES).toBe(150 * 1024 * 1024)
    expect(MAX_PDF_PASSWORD_OUTPUT_BYTES).toBe(256 * 1024 * 1024)
    expect(isPlausiblePDF(new TextEncoder().encode('%PDF-1.7\n1 0 obj\nendobj\n%%EOF\n'))).toBe(true)
    expect(isPlausiblePDF(new TextEncoder().encode('%PDF-1.7\nmissing trailer'))).toBe(false)
  })

  it('uses the UTF-8 byte limit expected by qpdf AES-256 passwords', () => {
    const exactLimit = `${'ü'.repeat(63)}a`
    const overLimit = 'ü'.repeat(64)

    expect(new TextEncoder().encode(exactLimit)).toHaveLength(MAX_PDF_PASSWORD_UTF8_BYTES)
    expect(validateNewPdfPassword(exactLimit, exactLimit)).toBeNull()
    expect(validateNewPdfPassword(overLimit, overLimit)).toBe('too-long')
  })

  it('allows an empty known password but validates its representable bytes', () => {
    expect(validateKnownPdfPassword('')).toBeNull()
    expect(validateKnownPdfPassword('known\npassword')).toBe('line-break')
    expect(validateKnownPdfPassword('ü'.repeat(64))).toBe('too-long')
  })
})

describe('qpdf password inputs', () => {
  it('resolves the emitted root-relative WASM asset inside the inline Blob worker', () => {
    const worker = readFileSync(new URL('../workers/qpdf-password.worker.ts', import.meta.url), 'utf8')
    expect(worker).toContain("sameOriginWorkerURL(request.wasmUrl, globalThis.location)")
    expect(worker).toContain("filename.endsWith('.wasm') ? wasmURL : filename")
  })

  it('terminates a stalled or undecodable worker instead of waiting forever', () => {
    const source = readFileSync(new URL('./pdf-password.ts', import.meta.url), 'utf8')
    expect(source).toContain('PDF_PASSWORD_JOB_TIMEOUT_MS')
    expect(source).toContain("addEventListener('messageerror'")
    expect(source).toMatch(/setTimeout\(.*PDF_PASSWORD_JOB_TIMEOUT_MS/s)
  })

  it('builds an AES-256 response file without changing supported password characters', () => {
    const password = ' -Prüfung # @=42! '
    const ownerPassword = 'a'.repeat(64)
    const response = decode(createEncryptionResponseFile(password, ownerPassword))

    expect(response).toBe([
      '/input.pdf',
      '--password-mode=unicode',
      '--encrypt',
      `--user-password=${password}`,
      `--owner-password=${ownerPassword}`,
      '--bits=256',
      '--',
      '/output.pdf',
      '',
    ].join('\n'))
  })

  it('keeps leading and trailing spaces in a password file', () => {
    expect(decode(createPasswordFile(' password with spaces '))).toBe(' password with spaces \n')
  })

  it('turns 32 random bytes into a 64-character owner password', () => {
    const random = Uint8Array.from({ length: 32 }, (_, index) => index)
    expect(createOwnerPassword(random)).toBe('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')
    expect(() => createOwnerPassword(new Uint8Array(31))).toThrow()
  })
})

describe('vendored qpdf-WASM', () => {
  it('reports the pinned qpdf version', async () => {
    const lines: string[] = []
    const originalLog = console.log
    console.log = (...values: unknown[]) => { lines.push(values.join(' ')) }
    try {
      const qpdf = await createQpdfModule()
      expect(qpdf.callMain(['--version'])).toBe(0)
    } finally {
      console.log = originalLog
    }
    expect(lines.join('\n')).toContain('version 12.3.2')
  }, 30_000)

  it('sets AES-256 protection and removes it again with the known password', async () => {
    const sourceDocument = await PDFDocument.create()
    sourceDocument.addPage([300, 400])
    const source = await sourceDocument.save()
    const password = ' -Prüfung # @=42! '

    const encryptModule = await createQpdfModule()
    encryptModule.FS.writeFile('/input.pdf', source)
    encryptModule.FS.writeFile('/options.txt', createEncryptionResponseFile(password, 'a'.repeat(64)))
    expect(encryptModule.callMain(['@/options.txt'])).toBe(0)
    const encrypted = new Uint8Array(encryptModule.FS.readFile('/output.pdf'))

    expect(new TextDecoder('latin1').decode(encrypted)).toContain('/R 6')
    await expect(PDFDocument.load(encrypted)).rejects.toThrow(/encrypted/i)

    const decryptModule = await createQpdfModule()
    decryptModule.FS.writeFile('/input.pdf', encrypted)
    decryptModule.FS.writeFile('/password.txt', createPasswordFile(password))
    expect(decryptModule.callMain([
      '--password-file=/password.txt',
      '--decrypt',
      '/input.pdf',
      '/output.pdf',
    ])).toBe(0)

    const decrypted = new Uint8Array(decryptModule.FS.readFile('/output.pdf'))
    const reopened = await PDFDocument.load(decrypted)
    expect(reopened.getPageCount()).toBe(1)

    const wrongPasswordModule = await createQpdfModule()
    wrongPasswordModule.FS.writeFile('/input.pdf', encrypted)
    wrongPasswordModule.FS.writeFile('/password.txt', createPasswordFile('wrong password'))
    expect(wrongPasswordModule.callMain([
      '--password-file=/password.txt',
      '--decrypt',
      '/input.pdf',
      '/output.pdf',
    ])).toBe(2)
    expect(() => wrongPasswordModule.FS.readFile('/output.pdf')).toThrow()
  }, 30_000)
})

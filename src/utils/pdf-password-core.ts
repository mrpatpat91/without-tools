export const MAX_PDF_PASSWORD_UTF8_BYTES = 127
export const MAX_PDF_PASSWORD_INPUT_BYTES = 150 * 1024 * 1024
export const MAX_PDF_PASSWORD_OUTPUT_BYTES = 256 * 1024 * 1024

export type PdfPasswordOperation = 'encrypt' | 'decrypt'

export type PdfPasswordWorkerErrorCode =
  | 'encrypt-failed'
  | 'decrypt-failed'
  | 'out-of-memory'
  | 'input-too-large'
  | 'output-too-large'
  | 'processing-failed'
  | 'wasm-unavailable'
  | 'worker-error'

export interface PdfPasswordWorkerRequest {
  input: ArrayBuffer
  operation: PdfPasswordOperation
  password: string
  wasmUrl: string
}

export type PdfPasswordWorkerResponse =
  | { ok: true; output: ArrayBuffer }
  | { ok: false; code: PdfPasswordWorkerErrorCode }

export type NewPdfPasswordValidation = 'empty' | 'mismatch' | 'line-break' | 'too-long' | null
export type KnownPdfPasswordValidation = 'line-break' | 'too-long' | null

export function validateNewPdfPassword(password: string, confirmation: string): NewPdfPasswordValidation {
  if (!password) return 'empty'
  if (password !== confirmation) return 'mismatch'
  return validateKnownPdfPassword(password)
}

export function validateKnownPdfPassword(password: string): KnownPdfPasswordValidation {
  if (/[\r\n\0]/.test(password)) return 'line-break'
  if (new TextEncoder().encode(password).byteLength > MAX_PDF_PASSWORD_UTF8_BYTES) return 'too-long'
  return null
}

export function createEncryptionResponseFile(password: string, ownerPassword: string): Uint8Array {
  return new TextEncoder().encode([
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
}

export function createPasswordFile(password: string): Uint8Array {
  return new TextEncoder().encode(`${password}\n`)
}

export function createOwnerPassword(randomBytes: Uint8Array): string {
  if (randomBytes.byteLength < 32) throw new Error('At least 32 random bytes are required.')
  return Array.from(randomBytes.subarray(0, 32), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function isPlausiblePDF(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false
  const decoder = new TextDecoder('latin1')
  const header = decoder.decode(bytes.subarray(0, Math.min(bytes.byteLength, 1_024)))
  const trailer = decoder.decode(bytes.subarray(Math.max(0, bytes.byteLength - 4_096)))
  return header.includes('%PDF-') && trailer.includes('%%EOF')
}

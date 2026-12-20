export const EPC_MAX_UTF8_BYTES = 331
export const EPC_MAX_NAME_LENGTH = 70
export const EPC_MAX_REFERENCE_LENGTH = 35
export const EPC_MAX_REMITTANCE_LENGTH = 140
export const EPC_MIN_AMOUNT = 0.01
export const EPC_MAX_AMOUNT = 999_999_999.99

export const IBAN_COUNTRY_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24,
  AT: 20,
  BE: 16,
  BG: 22,
  CH: 21,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  EE: 20,
  ES: 24,
  FI: 18,
  FR: 27,
  GB: 22,
  GI: 23,
  GR: 27,
  HR: 21,
  HU: 28,
  IE: 22,
  IS: 26,
  IT: 27,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  MC: 27,
  MT: 31,
  NL: 18,
  NO: 15,
  PL: 28,
  PT: 25,
  RO: 24,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  VA: 22,
}

export type IbanErrorCode = 'EMPTY' | 'FORMAT' | 'LENGTH' | 'CHECKSUM'

export interface IbanValidationResult {
  valid: boolean
  normalized: string
  formatted: string
  country: string
  expectedLength?: number
  errorCode?: IbanErrorCode
}

export interface EpcQrInput {
  name: string
  iban: string
  bic?: string
  amountEur?: string | number
  remittance?: string
  reference?: string
}

export type EpcErrorCode =
  | 'MISSING_NAME'
  | 'NAME_TOO_LONG'
  | 'INVALID_IBAN'
  | 'INVALID_BIC'
  | 'INVALID_AMOUNT'
  | 'REFERENCE_TOO_LONG'
  | 'REMITTANCE_TOO_LONG'
  | 'BOTH_REF_AND_REMITTANCE'
  | 'PAYLOAD_TOO_LONG'

export interface EpcQrSuccess {
  ok: true
  payload: string
  byteLength: number
  normalizedIban: string
  formattedIban: string
  formattedAmount: string
}

export interface EpcQrFailure {
  ok: false
  errorCode: EpcErrorCode
  message: string
}

export type EpcQrResult = EpcQrSuccess | EpcQrFailure

const encoder = new TextEncoder()

export function normalizeIban(input: string): string {
  return input.replace(/[\s-]+/g, '').toUpperCase()
}

export function formatIban(input: string): string {
  const normalized = normalizeIban(input)
  return normalized.replace(/(.{4})(?=.)/g, '$1 ')
}

function mod97(iban: string): number {
  const rearranged = iban.slice(4) + iban.slice(0, 4)
  let remainder = 0
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i)
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97
    } else if (code >= 65 && code <= 90) {
      const value = code - 55 // A=10 .. Z=35
      remainder = (remainder * 100 + value) % 97
    } else {
      return -1
    }
  }
  return remainder
}

export function validateIban(input: string): IbanValidationResult {
  const normalized = normalizeIban(input)
  const formatted = formatIban(normalized)
  const country = normalized.slice(0, 2)
  const expectedLength = IBAN_COUNTRY_LENGTHS[country]

  if (!normalized) {
    return { valid: false, normalized, formatted, country, expectedLength, errorCode: 'EMPTY' }
  }
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(normalized)) {
    return { valid: false, normalized, formatted, country, expectedLength, errorCode: 'FORMAT' }
  }
  if (expectedLength !== undefined) {
    if (normalized.length !== expectedLength) {
      return { valid: false, normalized, formatted, country, expectedLength, errorCode: 'LENGTH' }
    }
  } else if (normalized.length < 15 || normalized.length > 34) {
    return { valid: false, normalized, formatted, country, errorCode: 'LENGTH' }
  }
  if (mod97(normalized) !== 1) {
    return { valid: false, normalized, formatted, country, expectedLength, errorCode: 'CHECKSUM' }
  }

  return { valid: true, normalized, formatted, country, expectedLength }
}

export function normalizeBic(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase()
}

export function validateBic(input: string): boolean {
  const normalized = normalizeBic(input)
  if (!normalized) return true
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(normalized)
}

function sanitizeLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}

function parseAmount(raw: string | number | undefined): { valid: boolean; formatted: string } {
  if (raw === undefined || raw === null) return { valid: true, formatted: '' }
  const str = typeof raw === 'number' ? String(raw) : raw.trim()
  if (!str) return { valid: true, formatted: '' }

  let normalized = str
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '').replace(',', '.')
  } else {
    normalized = normalized.replace(',', '.')
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return { valid: false, formatted: '' }
  }
  const value = Number.parseFloat(normalized)
  if (!Number.isFinite(value) || value < EPC_MIN_AMOUNT || value > EPC_MAX_AMOUNT) {
    return { valid: false, formatted: '' }
  }
  return { valid: true, formatted: `EUR${value.toFixed(2)}` }
}

export function buildEpcQrPayload(input: EpcQrInput): EpcQrResult {
  const name = sanitizeLine(input.name || '')
  if (!name) {
    return { ok: false, errorCode: 'MISSING_NAME', message: 'Recipient name is required.' }
  }
  if (name.length > EPC_MAX_NAME_LENGTH) {
    return {
      ok: false,
      errorCode: 'NAME_TOO_LONG',
      message: `Recipient name must be at most ${EPC_MAX_NAME_LENGTH} characters.`,
    }
  }

  const ibanResult = validateIban(input.iban || '')
  if (!ibanResult.valid) {
    return { ok: false, errorCode: 'INVALID_IBAN', message: 'IBAN is invalid.' }
  }

  const bic = normalizeBic(input.bic || '')
  if (!validateBic(bic)) {
    return { ok: false, errorCode: 'INVALID_BIC', message: 'BIC must be 8 or 11 characters.' }
  }

  const amount = parseAmount(input.amountEur)
  if (!amount.valid) {
    return {
      ok: false,
      errorCode: 'INVALID_AMOUNT',
      message: `Amount must be between ${EPC_MIN_AMOUNT} and ${EPC_MAX_AMOUNT} EUR.`,
    }
  }

  const reference = sanitizeLine(input.reference || '')
  const remittance = sanitizeLine(input.remittance || '')
  if (reference.length > EPC_MAX_REFERENCE_LENGTH) {
    return {
      ok: false,
      errorCode: 'REFERENCE_TOO_LONG',
      message: `Reference must be at most ${EPC_MAX_REFERENCE_LENGTH} characters.`,
    }
  }
  if (remittance.length > EPC_MAX_REMITTANCE_LENGTH) {
    return {
      ok: false,
      errorCode: 'REMITTANCE_TOO_LONG',
      message: `Remittance text must be at most ${EPC_MAX_REMITTANCE_LENGTH} characters.`,
    }
  }
  if (reference && remittance) {
    return {
      ok: false,
      errorCode: 'BOTH_REF_AND_REMITTANCE',
      message: 'Use either structured reference or unstructured remittance, not both.',
    }
  }

  const lines = [
    'BCD',
    '002',
    '1',
    'SCT',
    bic,
    name,
    ibanResult.normalized,
    amount.formatted,
    '',
    reference,
    remittance,
  ]
  const payload = lines.join('\n')
  const byteLength = encoder.encode(payload).byteLength

  if (byteLength > EPC_MAX_UTF8_BYTES) {
    return {
      ok: false,
      errorCode: 'PAYLOAD_TOO_LONG',
      message: `EPC QR payload exceeds ${EPC_MAX_UTF8_BYTES} UTF-8 bytes (${byteLength}).`,
    }
  }

  return {
    ok: true,
    payload,
    byteLength,
    normalizedIban: ibanResult.normalized,
    formattedIban: ibanResult.formatted,
    formattedAmount: amount.formatted,
  }
}

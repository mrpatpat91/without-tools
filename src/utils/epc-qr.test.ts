import { describe, expect, it } from 'vitest'
import {
  buildEpcQrPayload,
  formatIban,
  normalizeIban,
  validateBic,
  validateIban,
} from './epc-qr'

describe('epc-qr (ISO 13616 IBAN + EPC069-12 v002 GiroCode)', () => {
  it('normalizes and formats IBANs cleanly', () => {
    expect(normalizeIban('de89 3704 0044 0532 0130 00')).toBe('DE89370400440532013000')
    expect(formatIban('DE89370400440532013000')).toBe('DE89 3704 0044 0532 0130 00')
  })

  it('validates real ISO 13616 MOD-97 IBANs across SEPA countries', () => {
    expect(validateIban('DE89 3704 0044 0532 0130 00').valid).toBe(true)
    expect(validateIban('AT61 1904 3002 3457 3201').valid).toBe(true)
    expect(validateIban('CH93 0076 2011 6238 5295 7').valid).toBe(true)
    expect(validateIban('NL91 ABNA 0417 1643 00').valid).toBe(true)
    expect(validateIban('FR76 3000 6000 0112 3456 7890 189').valid).toBe(true)
  })

  it('rejects invalid IBAN checksums, wrong country lengths, and bad formats', () => {
    const badChecksum = validateIban('DE89 3704 0044 0532 0130 01')
    expect(badChecksum.valid).toBe(false)
    expect(badChecksum.errorCode).toBe('CHECKSUM')

    const badLength = validateIban('DE89 3704 0044 0532 0130')
    expect(badLength.valid).toBe(false)
    expect(badLength.errorCode).toBe('LENGTH')
    expect(badLength.expectedLength).toBe(22)

    const badFormat = validateIban('1234567890')
    expect(badFormat.valid).toBe(false)
    expect(badFormat.errorCode).toBe('FORMAT')
  })

  it('validates optional 8- and 11-char BIC codes', () => {
    expect(validateBic('')).toBe(true)
    expect(validateBic('COBADEFFXXX')).toBe(true)
    expect(validateBic('DEUTDEFF')).toBe(true)
    expect(validateBic('INVALID')).toBe(false)
    expect(validateBic('1234DEFF')).toBe(false)
  })

  it('builds exact EPC069-12 v002 payload with amount and remittance', () => {
    const res = buildEpcQrPayload({
      name: 'Max Mustermann',
      iban: 'DE89 3704 0044 0532 0130 00',
      bic: 'COBADEFFXXX',
      amountEur: '42,5',
      remittance: 'Rechnung 2026-0042',
    })

    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.payload).toBe([
      'BCD',
      '002',
      '1',
      'SCT',
      'COBADEFFXXX',
      'Max Mustermann',
      'DE89370400440532013000',
      'EUR42.50',
      '',
      '',
      'Rechnung 2026-0042',
    ].join('\n'))
    expect(res.formattedAmount).toBe('EUR42.50')
    expect(res.byteLength).toBeLessThanOrEqual(331)
  })

  it('builds valid payload without optional BIC or amount', () => {
    const res = buildEpcQrPayload({
      name: 'Vereinskasse e.V.',
      iban: 'DE89370400440532013000',
    })

    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.payload).toBe('BCD\n002\n1\nSCT\n\nVereinskasse e.V.\nDE89370400440532013000\n\n\n\n')
  })

  it('rejects out-of-range amount and invalid IBAN', () => {
    const badAmount = buildEpcQrPayload({
      name: 'Test',
      iban: 'DE89370400440532013000',
      amountEur: '0.00',
    })
    expect(badAmount.ok).toBe(false)
    if (!badAmount.ok) expect(badAmount.errorCode).toBe('INVALID_AMOUNT')

    const badIban = buildEpcQrPayload({
      name: 'Test',
      iban: 'DE00370400440532013000',
    })
    expect(badIban.ok).toBe(false)
    if (!badIban.ok) expect(badIban.errorCode).toBe('INVALID_IBAN')
  })
})

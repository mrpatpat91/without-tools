import { describe, expect, it } from 'vitest'
import { anonymizeText, isValidLuhn, restoreText } from './prompt-mask'

describe('prompt-mask', () => {
  it('anonymizes emails deterministically and restores them', () => {
    const input = 'Contact alice@example.com or bob@company.de. Repeat: alice@example.com.'
    const res = anonymizeText(input)
    expect(res.maskedText).toBe('Contact [EMAIL_1] or [EMAIL_2]. Repeat: [EMAIL_1].')
    expect(res.countsByType.email).toBe(3)
    expect(res.mappings).toHaveLength(2)

    const restored = restoreText('Hi [EMAIL_1], CC [EMAIL_2] and [EMAIL_1]!', res.mappings)
    expect(restored.restoredText).toBe('Hi alice@example.com, CC bob@company.de and alice@example.com!')
    expect(restored.restoredCount).toBe(3)
  })

  it('detects German and EU IBANs with or without spaces', () => {
    const input = 'DE IBAN: DE89 3704 0044 0532 0130 00 and compact DE89370400440532013000.'
    const res = anonymizeText(input)
    expect(res.maskedText).toBe('DE IBAN: [IBAN_1] and compact [IBAN_2].')
    expect(res.countsByType.iban).toBe(2)
  })

  it('detects German VAT IDs (USt-IdNr)', () => {
    const input = 'USt-IdNr: DE123456789'
    const res = anonymizeText(input)
    expect(res.maskedText).toBe('USt-IdNr: [VAT_ID_1]')
    expect(res.countsByType.vat).toBe(1)
  })

  it('validates credit card numbers with Luhn and ignores invalid numbers', () => {
    expect(isValidLuhn('4532015112830366')).toBe(true)
    expect(isValidLuhn('4532015112830367')).toBe(false)

    const input = 'Card 4532-0151-1283-0366 vs invalid 4532-0151-1283-0367.'
    const res = anonymizeText(input, { phone: false })
    expect(res.maskedText).toBe('Card [CARD_1] vs invalid 4532-0151-1283-0367.')
    expect(res.countsByType.card).toBe(1)
  })

  it('detects API keys, Bearer tokens, and JWTs', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    const input = [
      'OpenAI: sk-proj-1234567890abcdef123456',
      'AWS: AKIAIOSFODNN7EXAMPLE',
      'GitHub: ghp_1234567890abcdefghij1234567890',
      'Google: AIzaSyD-1234567890abcdefghij1234567890',
      'Slack: xoxb-1234567890-abcdefghij',
      'Auth: Bearer super_secret_token_1234567890',
      `JWT: ${jwt}`,
    ].join('\n')
    const res = anonymizeText(input)
    expect(res.countsByType.secret).toBe(7)
    expect(res.maskedText).toContain('[SECRET_1]')
    expect(res.maskedText).toContain('[SECRET_7]')

    const restored = restoreText(res.maskedText, res.mappings)
    expect(restored.restoredText).toBe(input)
    expect(restored.restoredCount).toBe(7)
  })

  it('detects IPv4 and IPv6 addresses', () => {
    const input = 'Hosts: 192.168.1.42 and 2001:0db8:85a3:0000:0000:8a2e:0370:7334 and 2001:db8::1.'
    const res = anonymizeText(input)
    expect(res.maskedText).toBe('Hosts: [IP_1] and [IP_2] and [IP_3].')
    expect(res.countsByType.ip).toBe(3)
  })

  it('detects DE/EU/US phone numbers without false-positiving on ISO dates', () => {
    const input = 'Call +49 30 12345678 or (555) 234-5678 on 2026-12-05.'
    const res = anonymizeText(input)
    expect(res.maskedText).toBe('Call [PHONE_1] or [PHONE_2] on 2026-12-05.')
    expect(res.countsByType.phone).toBe(2)
  })

  it('masks custom user terms case-insensitively and respects category toggles', () => {
    const input = 'Project Apollo for Acme GmbH, contact ceo@acme.de about project apollo.'
    const res = anonymizeText(input, {
      email: false,
      customTerms: 'Project Apollo, Acme GmbH',
    })
    expect(res.maskedText).toBe('[TERM_1] for [TERM_2], contact ceo@acme.de about [TERM_1].')
    expect(res.countsByType.email).toBe(0)
    expect(res.countsByType.term).toBe(3)

    const restored = restoreText('Summary for [TERM_2] on [TERM_1].', res.mappings)
    expect(restored.restoredText).toBe('Summary for Acme GmbH on Project Apollo.')
    expect(restored.restoredCount).toBe(2)
  })

  it('leaves unknown placeholders untouched on restore', () => {
    const res = restoreText('Hello [EMAIL_99]!', [])
    expect(res).toEqual({ restoredText: 'Hello [EMAIL_99]!', restoredCount: 0 })
  })
})

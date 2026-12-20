import { describe, expect, it } from 'vitest'
import type { CvData } from '../tools/cv'
import type { InvoiceData } from '../tools/invoice'
import {
  CV_DRAFT_SCHEMA,
  DraftValidationError,
  INVOICE_DRAFT_SCHEMA,
  parseCvDraft,
  parseInvoiceDraft,
  readDraftFileText,
  serializeCvDraft,
  serializeInvoiceDraft,
} from './office2-draft'

const sampleCv: CvData = {
  name: 'Erika Mustermann',
  professionalTitle: 'Produktdesign',
  email: 'erika@example.test',
  phone: '+49 30 123456',
  location: 'Berlin',
  website: 'example.test',
  profile: 'Erfahren im digitalen Produktdesign.',
  work: [{
    title: 'Senior Designer',
    place: 'Studio Nord',
    from: '2022',
    to: 'heute',
    description: 'Leitung des Designsystems.',
  }],
  education: [{
    title: 'B.A. Kommunikationsdesign',
    place: 'HTW Berlin',
    from: '2016',
    to: '2020',
    description: 'Schwerpunkt Typografie.',
  }],
  skills: ['Figma', 'Typografie'],
  languages: ['Deutsch', 'Englisch'],
}

const sampleInvoice: InvoiceData = {
  sender: 'Studio Nord\nMusterstr. 1\n10115 Berlin',
  recipient: 'Kunde GmbH\nHauptstr. 2\n20095 Hamburg',
  invoiceNumber: '2026-007',
  invoiceDate: '2026-08-08',
  dueDate: '2026-08-22',
  currency: 'EUR',
  vatRatePercent: 19,
  lines: [
    { description: 'Beratung', quantity: 2, unitPriceCents: 15_000, vatRatePercent: 19 },
    { description: 'Fachbuch', quantity: 1, unitPriceCents: 2_900, vatRatePercent: 7 },
    { description: 'Auslage steuerfrei', quantity: 1, unitPriceCents: 1_000, vatRatePercent: 0 },
  ],
  payment: 'IBAN DE00 0000 0000 0000 00',
  note: 'Vielen Dank!',
}

describe('CV draft JSON serialization and validation', () => {
  it('round-trips a valid CV draft cleanly', () => {
    const json = serializeCvDraft(sampleCv, 'line')
    expect(json).toContain(CV_DRAFT_SCHEMA)
    const restored = parseCvDraft(json, 'de')
    expect(restored.template).toBe('line')
    expect(restored.data).toEqual(sampleCv)
  })

  it('rejects wrong schema, malformed JSON, invalid template, and oversized payloads', () => {
    expect(() => parseCvDraft('{not-json', 'en')).toThrow(DraftValidationError)
    expect(() => parseCvDraft(JSON.stringify({ schema: 'other', template: 'clear', data: sampleCv }), 'en'))
      .toThrow(DraftValidationError)
    expect(() => parseCvDraft(JSON.stringify({ schema: CV_DRAFT_SCHEMA, template: 'unknown', data: sampleCv }), 'en'))
      .toThrow(DraftValidationError)
    expect(() => parseCvDraft(JSON.stringify({ schema: CV_DRAFT_SCHEMA, template: 'clear', data: { ...sampleCv, name: 123 } }), 'en'))
      .toThrow(DraftValidationError)
    const valid = serializeCvDraft(sampleCv, 'clear')
    expect(() => parseCvDraft(valid, 'de', 64)).toThrow(DraftValidationError)
  })
})

describe('Invoice draft JSON serialization and validation', () => {
  it('round-trips an invoice draft including per-line VAT rates', () => {
    const json = serializeInvoiceDraft(sampleInvoice)
    expect(json).toContain(INVOICE_DRAFT_SCHEMA)
    const restored = parseInvoiceDraft(json, 'de')
    expect(restored).toEqual(sampleInvoice)
  })

  it('rejects invalid currency, negative prices, out-of-range VAT, and oversized files', async () => {
    const badCurrency = JSON.stringify({
      schema: INVOICE_DRAFT_SCHEMA,
      data: { ...sampleInvoice, currency: 'BTC' },
    })
    expect(() => parseInvoiceDraft(badCurrency, 'en')).toThrow(DraftValidationError)

    const badVat = JSON.stringify({
      schema: INVOICE_DRAFT_SCHEMA,
      data: { ...sampleInvoice, lines: [{ description: 'x', quantity: 1, unitPriceCents: 100, vatRatePercent: 150 }] },
    })
    expect(() => parseInvoiceDraft(badVat, 'en')).toThrow(DraftValidationError)

    const negativePrice = JSON.stringify({
      schema: INVOICE_DRAFT_SCHEMA,
      data: { ...sampleInvoice, lines: [{ description: 'x', quantity: 1, unitPriceCents: -5, vatRatePercent: 19 }] },
    })
    expect(() => parseInvoiceDraft(negativePrice, 'en')).toThrow(DraftValidationError)

    const hugeFile = new File(['x'.repeat(256)], 'draft.json', { type: 'application/json' })
    await expect(readDraftFileText(hugeFile, 'en', 128)).rejects.toThrow(DraftValidationError)
  })
})

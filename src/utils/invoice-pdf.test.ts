import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { COPY_DE, COPY_EN, createInvoicePdf, type InvoiceData, type InvoiceFontAssets } from '../tools/invoice'

const INVOICE_FONT_FILES: InvoiceFontAssets = {
  regular: readFileSync(new URL('../vendor/cv/fonts/NotoSans-Regular.ttf', import.meta.url)),
  bold: readFileSync(new URL('../vendor/cv/fonts/NotoSans-Bold.ttf', import.meta.url)),
}

const longInvoice: InvoiceData = {
  sender: Array.from({ length: 80 }, (_, index) => `Vollständige Absenderzeile ${index + 1}`).join('\n'),
  recipient: Array.from({ length: 80 }, (_, index) => `Vollständige Empfängerzeile ${index + 1}`).join('\n'),
  invoiceNumber: `2026-${'sehr-lang-'.repeat(80)}ende`,
  invoiceDate: '2026-08-08',
  dueDate: '2026-08-22',
  lines: [{
    description: `${'Ausführliche Leistungsbeschreibung ohne Kürzung. '.repeat(500)}ENDE DER POSITION`,
    quantity: 1,
    unitPriceCents: 12_345,
  }],
  payment: `${'Vollständige Zahlungsangabe. '.repeat(200)}ENDE ZAHLUNG`,
  note: `${'Vollständiger Hinweis. '.repeat(200)}ENDE HINWEIS`,
}

describe('invoice PDF content flow', () => {
  it('flows unrestricted fields and a single very long item across pages', async () => {
    const bytes = await createInvoicePdf(longInvoice, COPY_DE, 'de', INVOICE_FONT_FILES)
    const document = await PDFDocument.load(bytes, { updateMetadata: false })

    expect(document.getPageCount()).toBeGreaterThan(8)
  }, 30_000)

  it('preserves Unicode names (Polish, Turkish, Greek, Cyrillic) and supports VAT + currency without ?', async () => {
    const unicodeInvoice: InvoiceData = {
      sender: 'Łukasz Żółć Consulting\nul. Łódź 5',
      recipient: 'Mustafa Şahin · Αθήνα · Київ',
      invoiceNumber: 'INV-2026-042',
      invoiceDate: '2026-08-08',
      dueDate: '2026-08-22',
      currency: 'USD',
      vatRatePercent: 19,
      lines: [{ description: 'Advisory — Türkçe & český', quantity: 2, unitPriceCents: 10_000 }],
      payment: 'Wire transfer',
      note: 'Thank you!',
    }
    const bytes = await createInvoicePdf(unicodeInvoice, COPY_EN, 'en', INVOICE_FONT_FILES)
    const document = await PDFDocument.load(bytes, { updateMetadata: false })
    expect(document.getPageCount()).toBe(1)
  })

  it('rejects unsupported glyphs explicitly instead of silently replacing them with ?', async () => {
    const emojiInvoice: InvoiceData = {
      ...longInvoice,
      sender: 'Jane Doe 🚀',
      recipient: 'Acme Corp',
      invoiceNumber: 'INV-1',
      lines: [{ description: 'Work', quantity: 1, unitPriceCents: 100 }],
      payment: '',
      note: '',
    }
    await expect(createInvoicePdf(emojiInvoice, COPY_EN, 'en', INVOICE_FONT_FILES))
      .rejects.toThrow(/U\+1F680/)
  })

  it('contains no fixed HTML character limits', () => {
    const source = readFileSync(new URL('../tools/invoice.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('maxlength=')
  })

  it('embeds a logo and renders grouped per-line VAT totals (0%, 7%, 19%, custom)', async () => {
    const pngLogo = new Uint8Array(Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ))
    const mixedVatInvoice: InvoiceData = {
      sender: 'Studio Nord\nBerlin',
      recipient: 'Kunde GmbH\nHamburg',
      invoiceNumber: 'INV-MIX-2026',
      invoiceDate: '2026-08-08',
      dueDate: '2026-08-22',
      currency: 'EUR',
      vatRatePercent: 19,
      logo: { format: 'png', bytes: pngLogo, width: 1, height: 1 },
      lines: [
        { description: 'Beratung', quantity: 1, unitPriceCents: 10_000, vatRatePercent: 19 },
        { description: 'Buch', quantity: 1, unitPriceCents: 2_000, vatRatePercent: 7 },
        { description: 'Auslage', quantity: 1, unitPriceCents: 500, vatRatePercent: 0 },
      ],
      payment: 'IBAN DE00',
      note: 'Danke',
    }

    const bytes = await createInvoicePdf(mixedVatInvoice, COPY_DE, 'de', INVOICE_FONT_FILES)
    const document = await PDFDocument.load(bytes, { updateMetadata: false })
    expect(document.getPageCount()).toBe(1)
    const text = await extractPdfText(bytes)
    expect(text).toContain('Umsatzsteuer (7 %)')
    expect(text).toContain('Umsatzsteuer (19 %)')
    expect(text).toContain('Brutto (19 %)')
    expect(text).toContain('Umsatzsteuer gesamt')
    expect(text).not.toContain('§ 19 UStG')
  }, 30_000)
})

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: bytes.slice(), isEvalSupported: false })
  const document = await task.promise
  const parts: string[] = []
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      try {
        const content = await page.getTextContent()
        parts.push(content.items.flatMap((item) => 'str' in item ? [item.str] : []).join(' '))
      } finally {
        page.cleanup()
      }
    }
  } finally {
    await document.destroy()
  }
  return parts.join('\n')
}

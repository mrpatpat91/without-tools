import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import {
  DEMO_XRECHNUNG_CII_XML,
  extractEmbeddedXmlFromPdf,
  parseEInvoiceXml,
  renderEInvoicePdf,
} from './e-rechnung'

const SAMPLE_UBL_INVOICE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>UBL-2026-9001</cbc:ID>
  <cbc:IssueDate>2026-05-01</cbc:IssueDate>
  <cbc:DueDate>2026-05-31</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:Note>Delivered electronically.</cbc:Note>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>992-54321-01</cbc:BuyerReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyName>
        <cbc:Name>AlpenTech AG</cbc:Name>
      </cac:PartyName>
      <cac:PostalAddress>
        <cbc:StreetName>Bahnhofstrasse 10</cbc:StreetName>
        <cbc:CityName>Zürich</cbc:CityName>
        <cbc:PostalZone>8001</cbc:PostalZone>
        <cac:Country>
          <cbc:IdentificationCode>CH</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>CHE112233445MWST</cbc:CompanyID>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:Contact>
        <cbc:ElectronicMail>billing@alpentech.example</cbc:ElectronicMail>
      </cac:Contact>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>Nordlicht GmbH</cbc:RegistrationName>
      </cac:PartyLegalEntity>
      <cac:PostalAddress>
        <cbc:StreetName>Hafenstraße 3</cbc:StreetName>
        <cbc:CityName>Hamburg</cbc:CityName>
        <cbc:PostalZone>20457</cbc:PostalZone>
        <cac:Country>
          <cbc:IdentificationCode>DE</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>
    <cbc:PaymentID>UBL-2026-9001</cbc:PaymentID>
    <cac:PayeeFinancialAccount>
      <cbc:ID>CH9300762011623852957</cbc:ID>
      <cbc:Name>AlpenTech AG</cbc:Name>
      <cac:FinancialInstitutionBranch>
        <cbc:ID>POFICHBEXXX</cbc:ID>
      </cac:FinancialInstitutionBranch>
    </cac:PayeeFinancialAccount>
  </cac:PaymentMeans>
  <cac:PaymentTerms>
    <cbc:Note>Net 30 days</cbc:Note>
  </cac:PaymentTerms>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">95.00</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">500.00</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">95.00</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>19</cbc:Percent>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">500.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">500.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">595.00</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">595.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="HUR">5</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">500.00</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>Security Architecture Review</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>19</cbc:Percent>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="EUR">100.00</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>
</ubl:Invoice>`

describe('e-rechnung parser & PDF renderer', () => {
  it('parses XRechnung CII (CrossIndustryInvoice) XML', () => {
    const parsed = parseEInvoiceXml(DEMO_XRECHNUNG_CII_XML)
    expect(parsed.syntax).toBe('CII')
    expect(parsed.format).toBe('xrechnung-cii')
    expect(parsed.invoiceNumber).toBe('RE-2026-0412')
    expect(parsed.issueDate).toBe('2026-04-12')
    expect(parsed.dueDate).toBe('2026-04-26')
    expect(parsed.currency).toBe('EUR')
    expect(parsed.buyerReference).toBe('991-12345-67')
    expect(parsed.seller.name).toBe('Musterwerk Digital GmbH')
    expect(parsed.seller.vatId).toBe('DE123456789')
    expect(parsed.buyer.name).toBe('Beispielstadt Verwaltung')
    expect(parsed.lineItems).toHaveLength(2)
    expect(parsed.lineItems[0]?.name).toBe('UX-Beratung & Barrierefreiheits-Audit (WCAG 2.2 AA)')
    expect(parsed.lineItems[0]?.quantity).toBe(8)
    expect(parsed.lineItems[0]?.unitPrice).toBe(125)
    expect(parsed.lineItems[0]?.lineTotal).toBe(1000)
    expect(parsed.netTotal).toBe(1250)
    expect(parsed.taxTotal).toBe(237.5)
    expect(parsed.grossTotal).toBe(1487.5)
    expect(parsed.payment.iban).toBe('DE89370400440532013000')
    expect(parsed.payment.bic).toBe('COBADEFFXXX')
  })

  it('parses XRechnung UBL (Invoice) XML', () => {
    const parsed = parseEInvoiceXml(SAMPLE_UBL_INVOICE_XML)
    expect(parsed.syntax).toBe('UBL')
    expect(parsed.format).toBe('xrechnung-ubl')
    expect(parsed.invoiceNumber).toBe('UBL-2026-9001')
    expect(parsed.issueDate).toBe('2026-05-01')
    expect(parsed.dueDate).toBe('2026-05-31')
    expect(parsed.buyerReference).toBe('992-54321-01')
    expect(parsed.seller.name).toBe('AlpenTech AG')
    expect(parsed.seller.vatId).toBe('CHE112233445MWST')
    expect(parsed.buyer.name).toBe('Nordlicht GmbH')
    expect(parsed.lineItems).toHaveLength(1)
    expect(parsed.lineItems[0]?.name).toBe('Security Architecture Review')
    expect(parsed.lineItems[0]?.lineTotal).toBe(500)
    expect(parsed.taxes).toHaveLength(1)
    expect(parsed.taxes[0]?.rate).toBe(19)
    expect(parsed.netTotal).toBe(500)
    expect(parsed.taxTotal).toBe(95)
    expect(parsed.grossTotal).toBe(595)
    expect(parsed.payment.iban).toBe('CH9300762011623852957')
    expect(parsed.payment.bic).toBe('POFICHBEXXX')
  })

  it('throws on unsupported XML root elements', () => {
    expect(() => parseEInvoiceXml('<root><child>hello</child></root>')).toThrow(/Unsupported E-Invoice/)
    expect(() => parseEInvoiceXml('not xml at all')).toThrow(/Invalid XML/)
  })

  it('extracts embedded ZUGFeRD/Factur-X XML from a PDF', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    await doc.attach(new TextEncoder().encode(DEMO_XRECHNUNG_CII_XML), 'factur-x.xml', {
      mimeType: 'text/xml',
      description: 'Factur-X / ZUGFeRD invoice XML',
    })
    const pdfBytes = await doc.save()
    const extracted = await extractEmbeddedXmlFromPdf(pdfBytes)
    expect(extracted).not.toBeNull()
    const parsed = parseEInvoiceXml(extracted!)
    expect(parsed.invoiceNumber).toBe('RE-2026-0412')
  })

  it('returns null when PDF has no embedded XML', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    const pdfBytes = await doc.save()
    const extracted = await extractEmbeddedXmlFromPdf(pdfBytes)
    expect(extracted).toBeNull()
  })

  it('renders a valid A4 PDF blob from a parsed e-invoice', async () => {
    const regular = new Uint8Array(
      readFileSync(resolve(process.cwd(), 'src/vendor/cv/fonts/NotoSans-Regular.ttf')),
    )
    const bold = new Uint8Array(
      readFileSync(resolve(process.cwd(), 'src/vendor/cv/fonts/NotoSans-Bold.ttf')),
    )
    const parsed = parseEInvoiceXml(DEMO_XRECHNUNG_CII_XML)
    const blob = await renderEInvoicePdf(parsed, 'de', { regular, bold })
    expect(blob.type).toBe('application/pdf')
    expect(blob.size).toBeGreaterThan(2000)
    const loaded = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()))
    expect(loaded.getPageCount()).toBe(1)
  })
})

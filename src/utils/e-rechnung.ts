import fontkit from '@pdf-lib/fontkit'
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  rgb,
} from 'pdf-lib'
import type { PDFFont, PDFPage } from 'pdf-lib'
import type { Locale } from '../types'
import { A4, pdfBlob } from './pdf'
import notoSansBoldUrl from '../vendor/cv/fonts/NotoSans-Bold.ttf?url'
import notoSansRegularUrl from '../vendor/cv/fonts/NotoSans-Regular.ttf?url'

export type EInvoiceFormat = 'xrechnung-cii' | 'xrechnung-ubl' | 'zugferd-pdf' | 'unknown'
export type EInvoiceSyntax = 'CII' | 'UBL'

export interface EInvoiceParty {
  name: string
  street?: string
  postalCode?: string
  city?: string
  countryCode?: string
  vatId?: string
  taxNumber?: string
  email?: string
}

export interface EInvoiceLineItem {
  id: string
  name: string
  description?: string
  quantity: number
  unitCode?: string
  unitPrice: number
  taxRate?: number
  lineTotal: number
}

export interface EInvoiceTaxBreakdown {
  rate: number
  categoryCode?: string
  taxableAmount: number
  taxAmount: number
}

export interface EInvoicePayment {
  iban?: string
  bic?: string
  accountName?: string
  paymentTerms?: string
  remittanceInfo?: string
}

export interface ParsedEInvoice {
  format: EInvoiceFormat
  syntax: EInvoiceSyntax
  invoiceNumber: string
  issueDate: string
  dueDate?: string
  typeCode?: string
  currency: string
  buyerReference?: string
  notes: string[]
  seller: EInvoiceParty
  buyer: EInvoiceParty
  lineItems: EInvoiceLineItem[]
  taxes: EInvoiceTaxBreakdown[]
  netTotal: number
  taxTotal: number
  grossTotal: number
  duePayableAmount?: number
  payment: EInvoicePayment
  rawXml: string
}

export interface EInvoiceFontAssets {
  regular: Uint8Array
  bold: Uint8Array
}

interface XmlNode {
  localName: string
  attributes: Record<string, string>
  children: XmlNode[]
  text: string
}

const FIXED_PDF_DATE = new Date('2000-01-01T00:00:00.000Z')
const INK = rgb(0.08, 0.08, 0.08)
const DIM = rgb(0.42, 0.42, 0.42)
const HAIR = rgb(0.86, 0.86, 0.86)
const SURFACE = rgb(0.96, 0.96, 0.97)
const MARGIN = 44
const FOOTER_LIMIT = 52

let cachedFontsPromise: Promise<EInvoiceFontAssets> | undefined

async function fetchFontBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Local font unavailable (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

async function loadEInvoiceFonts(): Promise<EInvoiceFontAssets> {
  cachedFontsPromise ??= Promise.all([
    fetchFontBytes(notoSansRegularUrl),
    fetchFontBytes(notoSansBoldUrl),
  ]).then(([regular, bold]) => ({ regular, bold }))
  try {
    return await cachedFontsPromise
  } catch (error) {
    cachedFontsPromise = undefined
    throw error
  }
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#([0-9]+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function stripNamespace(tagName: string): string {
  const colon = tagName.indexOf(':')
  return colon >= 0 ? tagName.slice(colon + 1) : tagName
}

function parseAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const regex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(attrSource)) !== null) {
    const rawName = match[1] ?? ''
    const value = decodeXmlEntities(match[2] ?? match[3] ?? '')
    attrs[stripNamespace(rawName)] = value
  }
  return attrs
}

/**
 * Lightweight, namespace-agnostic pure-TS XML tree parser.
 * Works identically in both browser and Node Vitest without DOMParser dependency.
 */
function parseXmlTree(xml: string): XmlNode | null {
  const cleaned = xml.replace(/^\uFEFF/, '').trim()
  if (!cleaned.startsWith('<')) return null

  const rootWrapper: XmlNode = { localName: '#root', attributes: {}, children: [], text: '' }
  const stack: XmlNode[] = [rootWrapper]
  let index = 0
  const length = cleaned.length

  while (index < length) {
    const lt = cleaned.indexOf('<', index)
    if (lt < 0) {
      const tail = cleaned.slice(index)
      if (tail && stack.length > 1) {
        stack[stack.length - 1]!.text += decodeXmlEntities(tail)
      }
      break
    }

    if (lt > index && stack.length > 1) {
      const textChunk = cleaned.slice(index, lt)
      stack[stack.length - 1]!.text += decodeXmlEntities(textChunk)
    }

    if (cleaned.startsWith('<!--', lt)) {
      const end = cleaned.indexOf('-->', lt + 4)
      index = end >= 0 ? end + 3 : length
      continue
    }

    if (cleaned.startsWith('<![CDATA[', lt)) {
      const end = cleaned.indexOf(']]>', lt + 9)
      if (end >= 0) {
        if (stack.length > 1) {
          stack[stack.length - 1]!.text += cleaned.slice(lt + 9, end)
        }
        index = end + 3
      } else {
        index = length
      }
      continue
    }

    if (cleaned.startsWith('<?', lt)) {
      const end = cleaned.indexOf('?>', lt + 2)
      index = end >= 0 ? end + 2 : length
      continue
    }

    if (cleaned.startsWith('<!', lt)) {
      const end = cleaned.indexOf('>', lt + 2)
      index = end >= 0 ? end + 1 : length
      continue
    }

    const gt = cleaned.indexOf('>', lt + 1)
    if (gt < 0) break

    const tagContent = cleaned.slice(lt + 1, gt).trim()
    index = gt + 1

    if (!tagContent) continue

    if (tagContent.startsWith('/')) {
      const closingLocal = stripNamespace(tagContent.slice(1).trim())
      for (let pos = stack.length - 1; pos >= 1; pos -= 1) {
        if (stack[pos]!.localName === closingLocal) {
          stack.length = pos
          break
        }
      }
      continue
    }

    const selfClosing = tagContent.endsWith('/')
    const inner = selfClosing ? tagContent.slice(0, -1).trim() : tagContent
    const spaceMatch = /\s/.exec(inner)
    const rawTag = spaceMatch ? inner.slice(0, spaceMatch.index) : inner
    const attrPart = spaceMatch ? inner.slice(spaceMatch.index + 1) : ''

    const node: XmlNode = {
      localName: stripNamespace(rawTag),
      attributes: attrPart ? parseAttributes(attrPart) : {},
      children: [],
      text: '',
    }

    stack[stack.length - 1]!.children.push(node)
    if (!selfClosing) {
      stack.push(node)
    }
  }

  return rootWrapper.children[0] ?? null
}

function child(node: XmlNode | null | undefined, name: string): XmlNode | undefined {
  if (!node) return undefined
  return node.children.find((item) => item.localName === name)
}

function children(node: XmlNode | null | undefined, name: string): XmlNode[] {
  if (!node) return []
  return node.children.filter((item) => item.localName === name)
}

function walkPath(node: XmlNode | null | undefined, ...names: string[]): XmlNode | undefined {
  let current: XmlNode | undefined = node ?? undefined
  for (const name of names) {
    current = child(current, name)
    if (!current) return undefined
  }
  return current
}

function nodeText(node: XmlNode | null | undefined): string {
  return node?.text.trim() ?? ''
}

function parseNumber(value: string | undefined, fallback = 0): number {
  if (!value) return fallback
  const normalized = value.trim().replace(',', '.')
  const parsed = Number.parseFloat(normalized)
  return Number.isFinite(parsed) ? parsed : fallback
}

function normalizeIsoDate(raw: string): string {
  const trimmed = raw.trim()
  if (/^\d{8}$/.test(trimmed)) {
    return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`
  }
  return trimmed
}

function parseCiiParty(partyNode: XmlNode | undefined): EInvoiceParty {
  const address = child(partyNode, 'PostalTradeAddress')
  const taxRegs = children(partyNode, 'SpecifiedTaxRegistration')
  let vatId: string | undefined
  let taxNumber: string | undefined
  for (const reg of taxRegs) {
    const idNode = child(reg, 'ID')
    const idVal = nodeText(idNode)
    if (!idVal) continue
    const scheme = (idNode?.attributes.schemeID ?? '').toUpperCase()
    if (scheme === 'VA' || (!scheme && /^[A-Z]{2}/.test(idVal))) {
      vatId ??= idVal
    } else if (scheme === 'FC') {
      taxNumber ??= idVal
    } else {
      vatId ??= idVal
    }
  }
  const email =
    nodeText(walkPath(partyNode, 'URIUniversalCommunication', 'URIID')) ||
    nodeText(walkPath(partyNode, 'DefinedTradeContact', 'EmailURIUniversalCommunication', 'URIID')) ||
    undefined

  return {
    name: nodeText(child(partyNode, 'Name')) || '-',
    street: nodeText(child(address, 'LineOne')) || undefined,
    postalCode: nodeText(child(address, 'PostcodeCode')) || undefined,
    city: nodeText(child(address, 'CityName')) || undefined,
    countryCode: nodeText(child(address, 'CountryID')) || undefined,
    vatId,
    taxNumber,
    email,
  }
}

function parseCiiInvoice(root: XmlNode, rawXml: string): ParsedEInvoice {
  const exchangedDoc = child(root, 'ExchangedDocument')
  const transaction = child(root, 'SupplyChainTradeTransaction')
  const agreement = child(transaction, 'ApplicableHeaderTradeAgreement')
  const settlement = child(transaction, 'ApplicableHeaderTradeSettlement')
  const summation = child(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation')

  const invoiceNumber = nodeText(child(exchangedDoc, 'ID')) || '-'
  const typeCode = nodeText(child(exchangedDoc, 'TypeCode')) || undefined
  const issueDateRaw = nodeText(walkPath(exchangedDoc, 'IssueDateTime', 'DateTimeString'))
  const issueDate = normalizeIsoDate(issueDateRaw)

  const notes = children(exchangedDoc, 'IncludedNote')
    .map((note) => nodeText(child(note, 'Content')))
    .filter(Boolean)

  const buyerReference = nodeText(child(agreement, 'BuyerReference')) || undefined
  const seller = parseCiiParty(child(agreement, 'SellerTradeParty'))
  const buyer = parseCiiParty(child(agreement, 'BuyerTradeParty'))

  const currency = nodeText(child(settlement, 'InvoiceCurrencyCode')) || 'EUR'

  const lineItems: EInvoiceLineItem[] = children(transaction, 'IncludedSupplyChainTradeLineItem').map(
    (line, idx) => {
      const id = nodeText(walkPath(line, 'AssociatedDocumentLineDocument', 'LineID')) || String(idx + 1)
      const product = child(line, 'SpecifiedTradeProduct')
      const name = nodeText(child(product, 'Name')) || '-'
      const description = nodeText(child(product, 'Description')) || undefined

      const lineAgreement = child(line, 'SpecifiedLineTradeAgreement')
      const unitPrice = parseNumber(
        nodeText(walkPath(lineAgreement, 'NetPriceProductTradePrice', 'ChargeAmount')) ||
          nodeText(walkPath(lineAgreement, 'GrossPriceProductTradePrice', 'ChargeAmount')),
      )

      const qtyNode = walkPath(line, 'SpecifiedLineTradeDelivery', 'BilledQuantity')
      const quantity = parseNumber(nodeText(qtyNode), 1)
      const unitCode = qtyNode?.attributes.unitCode || undefined

      const lineSettlement = child(line, 'SpecifiedLineTradeSettlement')
      const taxRateRaw = nodeText(walkPath(lineSettlement, 'ApplicableTradeTax', 'RateApplicablePercent'))
      const taxRate = taxRateRaw ? parseNumber(taxRateRaw) : undefined
      const lineTotal = parseNumber(
        nodeText(walkPath(lineSettlement, 'SpecifiedTradeSettlementLineMonetarySummation', 'LineTotalAmount')),
        quantity * unitPrice,
      )

      return { id, name, description, quantity, unitCode, unitPrice, taxRate, lineTotal }
    },
  )

  const taxes: EInvoiceTaxBreakdown[] = children(settlement, 'ApplicableTradeTax').map((tax) => ({
    rate: parseNumber(nodeText(child(tax, 'RateApplicablePercent'))),
    categoryCode: nodeText(child(tax, 'CategoryCode')) || undefined,
    taxableAmount: parseNumber(nodeText(child(tax, 'BasisAmount'))),
    taxAmount: parseNumber(nodeText(child(tax, 'CalculatedAmount'))),
  }))

  const paymentMeans = child(settlement, 'SpecifiedTradeSettlementPaymentMeans')
  const creditorAccount = child(paymentMeans, 'PayeePartyCreditorFinancialAccount')
  const creditorInstitution = child(paymentMeans, 'PayeeSpecifiedCreditorFinancialInstitution')
  const paymentTermsNode = child(settlement, 'SpecifiedTradePaymentTerms')
  const dueDateRaw = nodeText(walkPath(paymentTermsNode, 'DueDateDateTime', 'DateTimeString'))

  const payment: EInvoicePayment = {
    iban: nodeText(child(creditorAccount, 'IBANID')) || undefined,
    accountName: nodeText(child(creditorAccount, 'AccountName')) || undefined,
    bic: nodeText(child(creditorInstitution, 'BICID')) || undefined,
    paymentTerms: nodeText(child(paymentTermsNode, 'Description')) || undefined,
    remittanceInfo: nodeText(child(settlement, 'PaymentReference')) || undefined,
  }

  const netTotal = parseNumber(
    nodeText(child(summation, 'TaxBasisTotalAmount')) || nodeText(child(summation, 'LineTotalAmount')),
  )
  const taxTotal = parseNumber(nodeText(child(summation, 'TaxTotalAmount')))
  const grossTotal = parseNumber(nodeText(child(summation, 'GrandTotalAmount')), netTotal + taxTotal)
  const duePayableRaw = nodeText(child(summation, 'DuePayableAmount'))
  const duePayableAmount = duePayableRaw ? parseNumber(duePayableRaw) : undefined

  return {
    format: 'xrechnung-cii',
    syntax: 'CII',
    invoiceNumber,
    issueDate,
    dueDate: dueDateRaw ? normalizeIsoDate(dueDateRaw) : undefined,
    typeCode,
    currency,
    buyerReference,
    notes,
    seller,
    buyer,
    lineItems,
    taxes,
    netTotal,
    taxTotal,
    grossTotal,
    duePayableAmount,
    payment,
    rawXml,
  }
}

function parseUblParty(partyNode: XmlNode | undefined): EInvoiceParty {
  const address = child(partyNode, 'PostalAddress')
  const name =
    nodeText(walkPath(partyNode, 'PartyName', 'Name')) ||
    nodeText(walkPath(partyNode, 'PartyLegalEntity', 'RegistrationName')) ||
    '-'

  let vatId: string | undefined
  let taxNumber: string | undefined
  for (const scheme of children(partyNode, 'PartyTaxScheme')) {
    const companyId = nodeText(child(scheme, 'CompanyID'))
    const schemeId = nodeText(walkPath(scheme, 'TaxScheme', 'ID')).toUpperCase()
    if (!companyId) continue
    if (schemeId === 'VAT' || /^[A-Z]{2}/.test(companyId)) {
      vatId ??= companyId
    } else {
      taxNumber ??= companyId
    }
  }

  const email =
    nodeText(walkPath(partyNode, 'Contact', 'ElectronicMail')) ||
    nodeText(child(partyNode, 'EndpointID')) ||
    undefined

  return {
    name,
    street: nodeText(child(address, 'StreetName')) || undefined,
    postalCode: nodeText(child(address, 'PostalZone')) || undefined,
    city: nodeText(child(address, 'CityName')) || undefined,
    countryCode: nodeText(walkPath(address, 'Country', 'IdentificationCode')) || undefined,
    vatId,
    taxNumber,
    email,
  }
}

function parseUblInvoice(root: XmlNode, rawXml: string): ParsedEInvoice {
  const isCreditNote = root.localName === 'CreditNote'
  const invoiceNumber = nodeText(child(root, 'ID')) || '-'
  const issueDate = normalizeIsoDate(nodeText(child(root, 'IssueDate')))
  const dueDateRaw = nodeText(child(root, 'DueDate'))
  const typeCode =
    nodeText(child(root, isCreditNote ? 'CreditNoteTypeCode' : 'InvoiceTypeCode')) || undefined
  const currency = nodeText(child(root, 'DocumentCurrencyCode')) || 'EUR'
  const buyerReference = nodeText(child(root, 'BuyerReference')) || undefined
  const notes = children(root, 'Note').map((n) => nodeText(n)).filter(Boolean)

  const seller = parseUblParty(walkPath(root, 'AccountingSupplierParty', 'Party'))
  const buyer = parseUblParty(walkPath(root, 'AccountingCustomerParty', 'Party'))

  const lineTag = isCreditNote ? 'CreditNoteLine' : 'InvoiceLine'
  const qtyTag = isCreditNote ? 'CreditedQuantity' : 'InvoicedQuantity'

  const lineItems: EInvoiceLineItem[] = children(root, lineTag).map((line, idx) => {
    const id = nodeText(child(line, 'ID')) || String(idx + 1)
    const qtyNode = child(line, qtyTag)
    const quantity = parseNumber(nodeText(qtyNode), 1)
    const unitCode = qtyNode?.attributes.unitCode || undefined
    const lineTotal = parseNumber(nodeText(child(line, 'LineExtensionAmount')))
    const item = child(line, 'Item')
    const name = nodeText(child(item, 'Name')) || '-'
    const description = nodeText(child(item, 'Description')) || undefined
    const taxRateRaw = nodeText(walkPath(item, 'ClassifiedTaxCategory', 'Percent'))
    const taxRate = taxRateRaw ? parseNumber(taxRateRaw) : undefined
    const unitPrice = parseNumber(
      nodeText(walkPath(line, 'Price', 'PriceAmount')),
      quantity !== 0 ? lineTotal / quantity : lineTotal,
    )
    return { id, name, description, quantity, unitCode, unitPrice, taxRate, lineTotal }
  })

  const taxTotalNode = child(root, 'TaxTotal')
  const taxes: EInvoiceTaxBreakdown[] = children(taxTotalNode, 'TaxSubtotal').map((sub) => ({
    rate: parseNumber(nodeText(walkPath(sub, 'TaxCategory', 'Percent'))),
    categoryCode: nodeText(walkPath(sub, 'TaxCategory', 'ID')) || undefined,
    taxableAmount: parseNumber(nodeText(child(sub, 'TaxableAmount'))),
    taxAmount: parseNumber(nodeText(child(sub, 'TaxAmount'))),
  }))

  const paymentMeans = child(root, 'PaymentMeans')
  const account = child(paymentMeans, 'PayeeFinancialAccount')
  const payment: EInvoicePayment = {
    iban: nodeText(child(account, 'ID')) || undefined,
    accountName: nodeText(child(account, 'Name')) || undefined,
    bic: nodeText(walkPath(account, 'FinancialInstitutionBranch', 'ID')) || undefined,
    paymentTerms: nodeText(walkPath(root, 'PaymentTerms', 'Note')) || undefined,
    remittanceInfo: nodeText(child(paymentMeans, 'PaymentID')) || undefined,
  }

  const monetary = child(root, 'LegalMonetaryTotal')
  const netTotal = parseNumber(
    nodeText(child(monetary, 'TaxExclusiveAmount')) || nodeText(child(monetary, 'LineExtensionAmount')),
  )
  const taxTotal = parseNumber(nodeText(child(taxTotalNode, 'TaxAmount')))
  const grossTotal = parseNumber(nodeText(child(monetary, 'TaxInclusiveAmount')), netTotal + taxTotal)
  const payableRaw = nodeText(child(monetary, 'PayableAmount'))
  const duePayableAmount = payableRaw ? parseNumber(payableRaw) : undefined

  return {
    format: 'xrechnung-ubl',
    syntax: 'UBL',
    invoiceNumber,
    issueDate,
    dueDate: dueDateRaw ? normalizeIsoDate(dueDateRaw) : undefined,
    typeCode,
    currency,
    buyerReference,
    notes,
    seller,
    buyer,
    lineItems,
    taxes,
    netTotal,
    taxTotal,
    grossTotal,
    duePayableAmount,
    payment,
    rawXml,
  }
}

export function parseEInvoiceXml(xmlText: string): ParsedEInvoice {
  const root = parseXmlTree(xmlText)
  if (!root) {
    throw new Error('Invalid XML document: could not parse root element.')
  }

  if (root.localName === 'CrossIndustryInvoice') {
    return parseCiiInvoice(root, xmlText)
  }

  if (root.localName === 'Invoice' || root.localName === 'CreditNote') {
    return parseUblInvoice(root, xmlText)
  }

  throw new Error(`Unsupported E-Invoice XML root element: <${root.localName}>. Expected CrossIndustryInvoice, Invoice, or CreditNote.`)
}

function pdfStringValue(obj: unknown): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return obj.decodeText()
  }
  return ''
}

function collectEmbeddedFileSpecs(
  node: PDFDict,
  pdfDoc: PDFDocument,
  out: Array<{ name: string; spec: PDFDict }>,
): void {
  const namesArr = node.lookupMaybe(PDFName.of('Names'), PDFArray)
  if (namesArr) {
    for (let i = 0; i + 1 < namesArr.size(); i += 2) {
      const keyObj = namesArr.lookup(i)
      const valObj = namesArr.lookup(i + 1)
      if (valObj instanceof PDFDict) {
        const uf = pdfStringValue(valObj.lookup(PDFName.of('UF')))
        const f = pdfStringValue(valObj.lookup(PDFName.of('F')))
        const name = uf || f || pdfStringValue(keyObj)
        out.push({ name, spec: valObj })
      }
    }
  }
  const kidsArr = node.lookupMaybe(PDFName.of('Kids'), PDFArray)
  if (kidsArr) {
    for (let i = 0; i < kidsArr.size(); i += 1) {
      const kid = kidsArr.lookup(i)
      if (kid instanceof PDFDict) {
        collectEmbeddedFileSpecs(kid, pdfDoc, out)
      }
    }
  }
}

const PREFERRED_XML_NAMES = [
  'factur-x.xml',
  'zugferd-invoice.xml',
  'xrechnung.xml',
  'order-x.xml',
]

export async function extractEmbeddedXmlFromPdf(pdfBytes: Uint8Array): Promise<string | null> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true })
  const namesDict = pdfDoc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)
  if (!namesDict) return null
  const embeddedFiles = namesDict.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict)
  if (!embeddedFiles) return null

  const specs: Array<{ name: string; spec: PDFDict }> = []
  collectEmbeddedFileSpecs(embeddedFiles, pdfDoc, specs)
  if (specs.length === 0) return null

  const xmlSpecs = specs.filter((entry) => entry.name.toLowerCase().endsWith('.xml'))
  if (xmlSpecs.length === 0) return null

  xmlSpecs.sort((a, b) => {
    const idxA = PREFERRED_XML_NAMES.indexOf(a.name.toLowerCase())
    const idxB = PREFERRED_XML_NAMES.indexOf(b.name.toLowerCase())
    const scoreA = idxA >= 0 ? idxA : 99
    const scoreB = idxB >= 0 ? idxB : 99
    return scoreA - scoreB
  })

  for (const entry of xmlSpecs) {
    const efDict = entry.spec.lookupMaybe(PDFName.of('EF'), PDFDict)
    if (!efDict) continue
    const streamObj = efDict.lookup(PDFName.of('UF')) ?? efDict.lookup(PDFName.of('F'))
    if (streamObj instanceof PDFRawStream) {
      const decoded = decodePDFRawStream(streamObj).decode()
      return new TextDecoder('utf-8').decode(decoded)
    }
    if (streamObj instanceof PDFStream) {
      const bytes = streamObj.getContents()
      return new TextDecoder('utf-8').decode(bytes)
    }
  }

  return null
}

export function formatMoney(amount: number, currency: string, locale: Locale): string {
  try {
    return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
      style: 'currency',
      currency: currency || 'EUR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency || 'EUR'}`
  }
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  const splitLongToken = (token: string): string[] => {
    if (font.widthOfTextAtSize(token, size) <= maxWidth) return [token]
    const parts: string[] = []
    let chunk = ''
    for (const ch of token) {
      const next = chunk + ch
      if (chunk && font.widthOfTextAtSize(next, size) > maxWidth) {
        parts.push(chunk)
        chunk = ch
      } else {
        chunk = next
      }
    }
    if (chunk) parts.push(chunk)
    return parts
  }
  const tokens = words.flatMap(splitLongToken)
  let current = tokens[0]!
  for (let i = 1; i < tokens.length; i += 1) {
    const candidate = `${current} ${tokens[i]}`
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate
    } else {
      lines.push(current)
      current = tokens[i]!
    }
  }
  lines.push(current)
  return lines
}

function formatPartyLines(party: EInvoiceParty, locale: Locale): string[] {
  const lines: string[] = [party.name]
  if (party.street) lines.push(party.street)
  const cityLine = [party.postalCode, party.city].filter(Boolean).join(' ')
  if (cityLine) lines.push(cityLine)
  if (party.countryCode) lines.push(party.countryCode)
  if (party.vatId) lines.push(`${locale === 'de' ? 'USt-IdNr.' : 'VAT ID'}: ${party.vatId}`)
  if (party.taxNumber) lines.push(`${locale === 'de' ? 'Steuernr.' : 'Tax No.'}: ${party.taxNumber}`)
  if (party.email) lines.push(party.email)
  return lines
}

export async function renderEInvoicePdf(
  invoice: ParsedEInvoice,
  locale: Locale,
  fonts?: EInvoiceFontAssets,
): Promise<Blob> {
  const assets = fonts ?? (await loadEInvoiceFonts())
  const pdfDoc = await PDFDocument.create()
  pdfDoc.registerFontkit(fontkit)
  pdfDoc.setCreationDate(FIXED_PDF_DATE)
  pdfDoc.setModificationDate(FIXED_PDF_DATE)
  pdfDoc.setTitle(`${locale === 'de' ? 'E-Rechnung' : 'E-Invoice'} ${invoice.invoiceNumber}`)
  pdfDoc.setProducer('without.tools')

  const regular = await pdfDoc.embedFont(assets.regular, { subset: true })
  const bold = await pdfDoc.embedFont(assets.bold, { subset: true })

  const pageWidth = A4[0]
  const pageHeight = A4[1]
  const contentWidth = pageWidth - MARGIN * 2

  let page: PDFPage = pdfDoc.addPage(A4)
  let y = pageHeight - MARGIN

  const ensureSpace = (needed: number): void => {
    if (y - needed < FOOTER_LIMIT) {
      page = pdfDoc.addPage(A4)
      y = pageHeight - MARGIN
    }
  }

  const de = locale === 'de'
  const formatLabel =
    invoice.format === 'zugferd-pdf'
      ? 'ZUGFeRD / Factur-X'
      : invoice.syntax === 'UBL'
        ? 'XRechnung (UBL)'
        : 'XRechnung (CII)'

  // Header
  page.drawText(de ? 'E-Rechnung' : 'E-Invoice', { x: MARGIN, y: y - 18, size: 18, font: bold, color: INK })
  const badgeWidth = bold.widthOfTextAtSize(formatLabel, 9) + 14
  page.drawRectangle({
    x: pageWidth - MARGIN - badgeWidth,
    y: y - 18,
    width: badgeWidth,
    height: 18,
    color: SURFACE,
    borderColor: HAIR,
    borderWidth: 0.75,
  })
  page.drawText(formatLabel, {
    x: pageWidth - MARGIN - badgeWidth + 7,
    y: y - 12.5,
    size: 9,
    font: bold,
    color: INK,
  })
  y -= 34

  // Metadata strip
  const metaItems: Array<[string, string]> = [
    [de ? 'Rechnungsnr.' : 'Invoice #', invoice.invoiceNumber],
    [de ? 'Datum' : 'Issue Date', invoice.issueDate || '-'],
  ]
  if (invoice.dueDate) metaItems.push([de ? 'Fällig am' : 'Due Date', invoice.dueDate])
  if (invoice.buyerReference) metaItems.push([de ? 'Leitweg-ID' : 'Buyer Ref.', invoice.buyerReference])
  metaItems.push([de ? 'Währung' : 'Currency', invoice.currency])

  const colW = contentWidth / Math.min(metaItems.length, 4)
  metaItems.slice(0, 4).forEach(([label, val], idx) => {
    const x = MARGIN + idx * colW
    page.drawText(label, { x, y, size: 8, font: bold, color: DIM })
    page.drawText(val, { x, y: y - 13, size: 10, font: regular, color: INK })
  })
  y -= 30
  page.drawLine({ start: { x: MARGIN, y }, end: { x: pageWidth - MARGIN, y }, thickness: 0.75, color: HAIR })
  y -= 16

  // Seller & Buyer two-column block
  const halfW = (contentWidth - 20) / 2
  const sellerLines = formatPartyLines(invoice.seller, locale)
  const buyerLines = formatPartyLines(invoice.buyer, locale)
  page.drawText(de ? 'Rechnungssteller' : 'Seller', { x: MARGIN, y, size: 8.5, font: bold, color: DIM })
  page.drawText(de ? 'Rechnungsempfänger' : 'Buyer', { x: MARGIN + halfW + 20, y, size: 8.5, font: bold, color: DIM })
  y -= 13

  const maxPartyLines = Math.max(sellerLines.length, buyerLines.length)
  for (let i = 0; i < maxPartyLines; i += 1) {
    const sLine = sellerLines[i]
    const bLine = buyerLines[i]
    if (sLine) {
      page.drawText(sLine, { x: MARGIN, y, size: 9.5, font: i === 0 ? bold : regular, color: INK })
    }
    if (bLine) {
      page.drawText(bLine, { x: MARGIN + halfW + 20, y, size: 9.5, font: i === 0 ? bold : regular, color: INK })
    }
    y -= 13
  }
  y -= 12

  // Line items table header
  const colPos = MARGIN
  const colDesc = MARGIN + 34
  const colQty = MARGIN + 295
  const colUnit = MARGIN + 355
  const colVat = MARGIN + 422
  const colTotal = pageWidth - MARGIN

  const drawTableHeader = (): void => {
    page.drawRectangle({ x: MARGIN, y: y - 16, width: contentWidth, height: 18, color: SURFACE })
    page.drawText(de ? 'Pos' : 'Pos', { x: colPos + 4, y: y - 11, size: 8.5, font: bold, color: DIM })
    page.drawText(de ? 'Beschreibung' : 'Description', { x: colDesc, y: y - 11, size: 8.5, font: bold, color: DIM })
    page.drawText(de ? 'Menge' : 'Qty', { x: colQty, y: y - 11, size: 8.5, font: bold, color: DIM })
    page.drawText(de ? 'Einzelpreis' : 'Unit Price', { x: colUnit, y: y - 11, size: 8.5, font: bold, color: DIM })
    page.drawText(de ? 'MwSt.' : 'VAT', { x: colVat, y: y - 11, size: 8.5, font: bold, color: DIM })
    const totalLabel = de ? 'Gesamt' : 'Total'
    page.drawText(totalLabel, {
      x: colTotal - bold.widthOfTextAtSize(totalLabel, 8.5) - 4,
      y: y - 11,
      size: 8.5,
      font: bold,
      color: DIM,
    })
    y -= 24
  }

  drawTableHeader()

  for (const item of invoice.lineItems) {
    const descLines = wrapText(item.name, regular, 9, 250)
    const rowHeight = Math.max(18, descLines.length * 12 + 6)
    if (y - rowHeight < FOOTER_LIMIT) {
      page = pdfDoc.addPage(A4)
      y = pageHeight - MARGIN
      drawTableHeader()
    }

    page.drawText(item.id, { x: colPos + 4, y, size: 9, font: regular, color: DIM })
    descLines.forEach((line, idx) => {
      page.drawText(line, { x: colDesc, y: y - idx * 12, size: 9, font: regular, color: INK })
    })
    const qtyText = `${item.quantity}${item.unitCode ? ` ${item.unitCode}` : ''}`
    page.drawText(qtyText, { x: colQty, y, size: 9, font: regular, color: INK })
    page.drawText(formatMoney(item.unitPrice, invoice.currency, locale), {
      x: colUnit,
      y,
      size: 9,
      font: regular,
      color: INK,
    })
    page.drawText(item.taxRate !== undefined ? `${item.taxRate}%` : '-', {
      x: colVat,
      y,
      size: 9,
      font: regular,
      color: DIM,
    })
    const lineTotalText = formatMoney(item.lineTotal, invoice.currency, locale)
    page.drawText(lineTotalText, {
      x: colTotal - regular.widthOfTextAtSize(lineTotalText, 9) - 4,
      y,
      size: 9,
      font: regular,
      color: INK,
    })

    y -= rowHeight
    page.drawLine({ start: { x: MARGIN, y: y + 4 }, end: { x: pageWidth - MARGIN, y: y + 4 }, thickness: 0.4, color: HAIR })
  }

  y -= 10
  ensureSpace(90)

  // Totals block (right aligned)
  const summaryX = pageWidth - MARGIN - 210
  const drawTotalRow = (label: string, value: string, isBold = false): void => {
    const f = isBold ? bold : regular
    const size = isBold ? 10.5 : 9.5
    page.drawText(label, { x: summaryX, y, size, font: f, color: isBold ? INK : DIM })
    page.drawText(value, { x: colTotal - f.widthOfTextAtSize(value, size) - 4, y, size, font: f, color: INK })
    y -= 15
  }

  drawTotalRow(de ? 'Nettobetrag' : 'Net Total', formatMoney(invoice.netTotal, invoice.currency, locale))
  for (const tax of invoice.taxes) {
    drawTotalRow(
      `${de ? 'MwSt.' : 'VAT'} ${tax.rate}%`,
      formatMoney(tax.taxAmount, invoice.currency, locale),
    )
  }
  if (invoice.taxes.length === 0) {
    drawTotalRow(de ? 'MwSt. gesamt' : 'Tax Total', formatMoney(invoice.taxTotal, invoice.currency, locale))
  }
  page.drawLine({ start: { x: summaryX, y: y + 10 }, end: { x: colTotal, y: y + 10 }, thickness: 0.75, color: INK })
  y -= 4
  drawTotalRow(de ? 'Bruttobetrag' : 'Gross Total', formatMoney(invoice.grossTotal, invoice.currency, locale), true)
  if (invoice.duePayableAmount !== undefined && Math.abs(invoice.duePayableAmount - invoice.grossTotal) > 0.005) {
    drawTotalRow(
      de ? 'Zahlbetrag' : 'Amount Due',
      formatMoney(invoice.duePayableAmount, invoice.currency, locale),
      true,
    )
  }

  // Payment details
  if (invoice.payment.iban || invoice.payment.bic || invoice.payment.paymentTerms) {
    y -= 12
    ensureSpace(56)
    page.drawText(de ? 'Zahlungsinformationen' : 'Payment Details', { x: MARGIN, y, size: 9, font: bold, color: DIM })
    y -= 14
    if (invoice.payment.iban) {
      page.drawText(`IBAN: ${invoice.payment.iban}${invoice.payment.bic ? `   BIC: ${invoice.payment.bic}` : ''}`, {
        x: MARGIN,
        y,
        size: 9,
        font: regular,
        color: INK,
      })
      y -= 13
    }
    if (invoice.payment.remittanceInfo) {
      page.drawText(`${de ? 'Verwendungszweck' : 'Reference'}: ${invoice.payment.remittanceInfo}`, {
        x: MARGIN,
        y,
        size: 9,
        font: regular,
        color: INK,
      })
      y -= 13
    }
    if (invoice.payment.paymentTerms) {
      for (const line of wrapText(invoice.payment.paymentTerms, regular, 9, contentWidth)) {
        ensureSpace(14)
        page.drawText(line, { x: MARGIN, y, size: 9, font: regular, color: DIM })
        y -= 12
      }
    }
  }

  // Notes
  if (invoice.notes.length > 0) {
    y -= 10
    ensureSpace(36)
    page.drawText(de ? 'Hinweise' : 'Notes', { x: MARGIN, y, size: 9, font: bold, color: DIM })
    y -= 13
    for (const note of invoice.notes) {
      for (const line of wrapText(note, regular, 8.5, contentWidth)) {
        ensureSpace(14)
        page.drawText(line, { x: MARGIN, y, size: 8.5, font: regular, color: DIM })
        y -= 11.5
      }
    }
  }

  const bytes = await pdfDoc.save()
  return pdfBlob(bytes)
}

export const DEMO_XRECHNUNG_CII_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>RE-2026-0412</ram:ID>
    <ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime>
      <udt:DateTimeString format="102">20260412</udt:DateTimeString>
    </ram:IssueDateTime>
    <ram:IncludedNote>
      <ram:Content>Vielen Dank für Ihren Auftrag. Bitte überweisen Sie den Betrag innerhalb von 14 Tagen.</ram:Content>
    </ram:IncludedNote>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>1</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>UX-Beratung &amp; Barrierefreiheits-Audit (WCAG 2.2 AA)</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>125.00</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="HUR">8</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>S</ram:CategoryCode>
          <ram:RateApplicablePercent>19.00</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>1000.00</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>2</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>Technische Dokumentation (DE/EN)</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>250.00</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="C62">1</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>S</ram:CategoryCode>
          <ram:RateApplicablePercent>19.00</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>250.00</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>991-12345-67</ram:BuyerReference>
      <ram:SellerTradeParty>
        <ram:Name>Musterwerk Digital GmbH</ram:Name>
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>10115</ram:PostcodeCode>
          <ram:LineOne>Torstraße 42</ram:LineOne>
          <ram:CityName>Berlin</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
        <ram:URIUniversalCommunication>
          <ram:URIID schemeID="EM">buchhaltung@musterwerk.example</ram:URIID>
        </ram:URIUniversalCommunication>
        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">DE123456789</ram:ID>
        </ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>Beispielstadt Verwaltung</ram:Name>
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>80331</ram:PostcodeCode>
          <ram:LineOne>Marienplatz 8</ram:LineOne>
          <ram:CityName>München</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:PaymentReference>RE-2026-0412</ram:PaymentReference>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>58</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount>
          <ram:IBANID>DE89370400440532013000</ram:IBANID>
          <ram:AccountName>Musterwerk Digital GmbH</ram:AccountName>
        </ram:PayeePartyCreditorFinancialAccount>
        <ram:PayeeSpecifiedCreditorFinancialInstitution>
          <ram:BICID>COBADEFFXXX</ram:BICID>
        </ram:PayeeSpecifiedCreditorFinancialInstitution>
      </ram:SpecifiedTradeSettlementPaymentMeans>
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>237.50</ram:CalculatedAmount>
        <ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>1250.00</ram:BasisAmount>
        <ram:CategoryCode>S</ram:CategoryCode>
        <ram:RateApplicablePercent>19.00</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>
      <ram:SpecifiedTradePaymentTerms>
        <ram:Description>Zahlbar innerhalb von 14 Tagen ohne Abzug.</ram:Description>
        <ram:DueDateDateTime>
          <udt:DateTimeString format="102">20260426</udt:DateTimeString>
        </ram:DueDateDateTime>
      </ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>1250.00</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>1250.00</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">237.50</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>1487.50</ram:GrandTotalAmount>
        <ram:DuePayableAmount>1487.50</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`

import type { Locale } from '../types'
import type { CvData, TemplateId, TimelineEntry } from '../tools/cv'
import type { InvoiceData, InvoiceLine } from '../tools/invoice'
import {
  INVOICE_CURRENCIES,
  normaliseInvoiceQuantity,
  normaliseVatRate,
  type InvoiceCurrency,
} from './invoice'

export const MAX_DRAFT_BYTES = 1_048_576
export const CV_DRAFT_SCHEMA = 'without.cv.draft.v1'
export const INVOICE_DRAFT_SCHEMA = 'without.invoice.draft.v1'

const VALID_TEMPLATES: readonly TemplateId[] = ['clear', 'line', 'compact']
const MAX_TIMELINE_ENTRIES = 200
const MAX_LIST_ITEMS = 500
const MAX_INVOICE_LINES = 200
const MAX_TOTAL_CHARS = 500_000

export class DraftValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DraftValidationError'
  }
}

export async function readDraftFileText(
  file: File,
  locale: Locale,
  maxBytes = MAX_DRAFT_BYTES,
): Promise<string> {
  if (file.size < 1) {
    throw new DraftValidationError(locale === 'en' ? 'The selected JSON file is empty.' : 'Die ausgewählte JSON-Datei ist leer.')
  }
  if (file.size > maxBytes) {
    throw new DraftValidationError(locale === 'en'
      ? 'The draft file exceeds the 1 MB local size limit.'
      : 'Die Entwurfsdatei überschreitet das lokale Größenlimit von 1 MB.')
  }
  const text = await file.text()
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new DraftValidationError(locale === 'en'
      ? 'The draft file exceeds the 1 MB local size limit.'
      : 'Die Entwurfsdatei überschreitet das lokale Größenlimit von 1 MB.')
  }
  return text
}

export function serializeCvDraft(data: CvData, template: TemplateId): string {
  const payload = {
    schema: CV_DRAFT_SCHEMA,
    template: VALID_TEMPLATES.includes(template) ? template : 'clear',
    data: {
      name: data.name,
      professionalTitle: data.professionalTitle,
      email: data.email,
      phone: data.phone,
      location: data.location,
      website: data.website,
      profile: data.profile,
      work: data.work.map((entry) => ({
        title: entry.title,
        place: entry.place,
        from: entry.from,
        to: entry.to,
        description: entry.description,
      })),
      education: data.education.map((entry) => ({
        title: entry.title,
        place: entry.place,
        from: entry.from,
        to: entry.to,
        description: entry.description,
      })),
      skills: [...data.skills],
      languages: [...data.languages],
    },
  }
  return JSON.stringify(payload, null, 2)
}

export function parseCvDraft(
  raw: string,
  locale: Locale,
  maxBytes = MAX_DRAFT_BYTES,
): { template: TemplateId; data: CvData } {
  const parsed = parseJsonObject(raw, locale, maxBytes)
  if (parsed.schema !== CV_DRAFT_SCHEMA) {
    throw new DraftValidationError(locale === 'en'
      ? 'This JSON file is not a valid CV draft.'
      : 'Diese JSON-Datei ist kein gültiger Lebenslauf-Entwurf.')
  }
  const templateRaw = parsed.template
  if (typeof templateRaw !== 'string' || !VALID_TEMPLATES.includes(templateRaw as TemplateId)) {
    throw new DraftValidationError(locale === 'en'
      ? 'Invalid template in CV draft.'
      : 'Ungültige Vorlage im Lebenslauf-Entwurf.')
  }
  const body = asPlainObject(parsed.data, locale)
  const data: CvData = {
    name: asString(body.name, locale),
    professionalTitle: asString(body.professionalTitle, locale),
    email: asString(body.email, locale),
    phone: asString(body.phone, locale),
    location: asString(body.location, locale),
    website: asString(body.website, locale),
    profile: asString(body.profile, locale),
    work: parseTimelineArray(body.work, locale),
    education: parseTimelineArray(body.education, locale),
    skills: parseStringArray(body.skills, locale),
    languages: parseStringArray(body.languages, locale),
  }
  const totalChars = [
    data.name,
    data.professionalTitle,
    data.email,
    data.phone,
    data.location,
    data.website,
    data.profile,
    ...data.work.flatMap((entry) => Object.values(entry)),
    ...data.education.flatMap((entry) => Object.values(entry)),
    ...data.skills,
    ...data.languages,
  ].reduce((sum, part) => sum + part.length, 0)
  if (totalChars > MAX_TOTAL_CHARS) {
    throw new DraftValidationError(locale === 'en'
      ? 'The CV draft text exceeds the safe browser memory limit.'
      : 'Der Text im Lebenslauf-Entwurf überschreitet das sichere Speicherlimit.')
  }
  return { template: templateRaw as TemplateId, data }
}

export function serializeInvoiceDraft(data: InvoiceData): string {
  const currency: InvoiceCurrency = data.currency && INVOICE_CURRENCIES.includes(data.currency)
    ? data.currency
    : 'EUR'
  const payload = {
    schema: INVOICE_DRAFT_SCHEMA,
    data: {
      sender: data.sender,
      recipient: data.recipient,
      invoiceNumber: data.invoiceNumber,
      invoiceDate: data.invoiceDate,
      dueDate: data.dueDate,
      currency,
      vatRatePercent: normaliseVatRate(data.vatRatePercent ?? 0),
      lines: data.lines.map((line) => ({
        description: line.description,
        quantity: normaliseInvoiceQuantity(line.quantity),
        unitPriceCents: Number.isSafeInteger(line.unitPriceCents) && line.unitPriceCents >= 0 ? line.unitPriceCents : 0,
        vatRatePercent: normaliseVatRate(line.vatRatePercent ?? data.vatRatePercent ?? 0),
      })),
      payment: data.payment,
      note: data.note,
    },
  }
  return JSON.stringify(payload, null, 2)
}

export function parseInvoiceDraft(
  raw: string,
  locale: Locale,
  maxBytes = MAX_DRAFT_BYTES,
): InvoiceData {
  const parsed = parseJsonObject(raw, locale, maxBytes)
  if (parsed.schema !== INVOICE_DRAFT_SCHEMA) {
    throw new DraftValidationError(locale === 'en'
      ? 'This JSON file is not a valid invoice draft.'
      : 'Diese JSON-Datei ist kein gültiger Rechnungsentwurf.')
  }
  const body = asPlainObject(parsed.data, locale)
  const currencyRaw = body.currency ?? 'EUR'
  if (typeof currencyRaw !== 'string' || !INVOICE_CURRENCIES.includes(currencyRaw as InvoiceCurrency)) {
    throw new DraftValidationError(locale === 'en'
      ? 'Invalid currency in invoice draft.'
      : 'Ungültige Währung im Rechnungsentwurf.')
  }
  const defaultVatRaw = body.vatRatePercent ?? 0
  if (typeof defaultVatRaw !== 'number' || !Number.isFinite(defaultVatRaw) || defaultVatRaw < 0 || defaultVatRaw > 100) {
    throw new DraftValidationError(locale === 'en'
      ? 'Invalid VAT rate in invoice draft.'
      : 'Ungültiger Umsatzsteuersatz im Rechnungsentwurf.')
  }
  const vatRatePercent = normaliseVatRate(defaultVatRaw)
  if (!Array.isArray(body.lines) || body.lines.length > MAX_INVOICE_LINES) {
    throw new DraftValidationError(locale === 'en'
      ? 'Invalid or too many line items in invoice draft.'
      : 'Ungültige oder zu viele Positionen im Rechnungsentwurf.')
  }
  const lines: InvoiceLine[] = body.lines.map((item) => {
    const obj = asPlainObject(item, locale)
    const description = asString(obj.description, locale)
    if (typeof obj.quantity !== 'number' || !Number.isFinite(obj.quantity) || obj.quantity < 0) {
      throw new DraftValidationError(locale === 'en'
        ? 'Invalid line quantity in invoice draft.'
        : 'Ungültige Menge im Rechnungsentwurf.')
    }
    if (typeof obj.unitPriceCents !== 'number' || !Number.isSafeInteger(obj.unitPriceCents) || obj.unitPriceCents < 0) {
      throw new DraftValidationError(locale === 'en'
        ? 'Invalid unit price in invoice draft.'
        : 'Ungültiger Einzelpreis im Rechnungsentwurf.')
    }
    let lineVat = vatRatePercent
    if (obj.vatRatePercent !== undefined) {
      if (typeof obj.vatRatePercent !== 'number' || !Number.isFinite(obj.vatRatePercent) || obj.vatRatePercent < 0 || obj.vatRatePercent > 100) {
        throw new DraftValidationError(locale === 'en'
          ? 'Invalid line VAT rate in invoice draft.'
          : 'Ungültiger Positions-Steuersatz im Rechnungsentwurf.')
      }
      lineVat = normaliseVatRate(obj.vatRatePercent)
    }
    return {
      description,
      quantity: normaliseInvoiceQuantity(obj.quantity),
      unitPriceCents: obj.unitPriceCents,
      vatRatePercent: lineVat,
    }
  })

  const invoiceDate = asString(body.invoiceDate, locale)
  const dueDate = asString(body.dueDate, locale)
  const data: InvoiceData = {
    sender: asString(body.sender, locale),
    recipient: asString(body.recipient, locale),
    invoiceNumber: asString(body.invoiceNumber, locale),
    invoiceDate: isIsoDateOrEmpty(invoiceDate) ? invoiceDate : '',
    dueDate: isIsoDateOrEmpty(dueDate) ? dueDate : '',
    currency: currencyRaw as InvoiceCurrency,
    vatRatePercent,
    lines,
    payment: asString(body.payment, locale),
    note: asString(body.note, locale),
  }
  const totalChars = [
    data.sender,
    data.recipient,
    data.invoiceNumber,
    data.invoiceDate,
    data.dueDate,
    data.payment,
    data.note,
    ...data.lines.map((line) => line.description),
  ].reduce((sum, part) => sum + part.length, 0)
  if (totalChars > MAX_TOTAL_CHARS) {
    throw new DraftValidationError(locale === 'en'
      ? 'The invoice draft text exceeds the safe browser memory limit.'
      : 'Der Text im Rechnungsentwurf überschreitet das sichere Speicherlimit.')
  }
  return data
}

function parseJsonObject(raw: string, locale: Locale, maxBytes: number): Record<string, unknown> {
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    throw new DraftValidationError(locale === 'en'
      ? 'The draft file exceeds the 1 MB local size limit.'
      : 'Die Entwurfsdatei überschreitet das lokale Größenlimit von 1 MB.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new DraftValidationError(locale === 'en'
      ? 'The selected file is not valid JSON.'
      : 'Die ausgewählte Datei enthält kein gültiges JSON.')
  }
  return asPlainObject(parsed, locale)
}

function asPlainObject(value: unknown, locale: Locale): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DraftValidationError(locale === 'en'
      ? 'The draft file structure is invalid.'
      : 'Die Struktur der Entwurfsdatei ist ungültig.')
  }
  return value as Record<string, unknown>
}

function asString(value: unknown, locale: Locale): string {
  if (typeof value !== 'string') {
    throw new DraftValidationError(locale === 'en'
      ? 'The draft file contains an invalid text field.'
      : 'Die Entwurfsdatei enthält ein ungültiges Textfeld.')
  }
  return value
}

function parseTimelineArray(value: unknown, locale: Locale): TimelineEntry[] {
  if (!Array.isArray(value) || value.length > MAX_TIMELINE_ENTRIES) {
    throw new DraftValidationError(locale === 'en'
      ? 'Invalid or too many timeline entries in CV draft.'
      : 'Ungültige oder zu viele Stationen im Lebenslauf-Entwurf.')
  }
  return value.map((item) => {
    const obj = asPlainObject(item, locale)
    return {
      title: asString(obj.title, locale),
      place: asString(obj.place, locale),
      from: asString(obj.from, locale),
      to: asString(obj.to, locale),
      description: asString(obj.description, locale),
    }
  })
}

function parseStringArray(value: unknown, locale: Locale): string[] {
  if (!Array.isArray(value) || value.length > MAX_LIST_ITEMS) {
    throw new DraftValidationError(locale === 'en'
      ? 'Invalid list in CV draft.'
      : 'Ungültige Liste im Lebenslauf-Entwurf.')
  }
  return value.map((item) => asString(item, locale).trim()).filter(Boolean)
}

function isIsoDateOrEmpty(value: string): boolean {
  return value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value)
}

import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb } from 'pdf-lib'
import type { PDFFont, PDFImage, PDFPage } from 'pdf-lib'
import type { Locale, ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, createResultDownload, download, fmtKB } from '../utils/files'
import { releaseCanvas } from '../utils/image'
import {
  INVOICE_CURRENCIES,
  calculateGroupedInvoiceTotals,
  formatCurrencyCents,
  formatVatLabel,
  formatVatPercent,
  invoiceLineTotalCents,
  normaliseInvoiceQuantity,
  normaliseVatRate,
  parseEuroCents,
  smallBusinessNotice,
  type InvoiceCurrency,
} from '../utils/invoice'
import { parseInvoiceDraft, readDraftFileText, serializeInvoiceDraft } from '../utils/office2-draft'
import {
  computeContainSize,
  prepareInvoiceLogoAsset,
  type EmbeddedImageAsset,
} from '../utils/office2-image'
import { A4, pdfBlob } from '../utils/pdf'
import notoSansBoldUrl from '../vendor/cv/fonts/NotoSans-Bold.ttf?url'
import notoSansRegularUrl from '../vendor/cv/fonts/NotoSans-Regular.ttf?url'

const FIXED_PDF_DATE = new Date('2000-01-01T00:00:00.000Z')
const INK = rgb(0, 0, 0)
const DIM = rgb(115 / 255, 115 / 255, 115 / 255)
const HAIR = rgb(232 / 255, 232 / 255, 232 / 255)
const MARGIN = 44
const FOOTER_LIMIT = A4[1] - 46
const MAX_INVOICE_LINE_ITEMS = 200
const MAX_INVOICE_TOTAL_CHARACTERS = 500_000
const MAX_INVOICE_PAGES = 50

export interface InvoiceFontAssets {
  regular: Uint8Array
  bold: Uint8Array
}

let invoiceFontAssetsPromise: Promise<InvoiceFontAssets> | undefined

async function loadInvoiceFontAssets(): Promise<InvoiceFontAssets> {
  invoiceFontAssetsPromise ??= Promise.all([
    fetchInvoiceFont(notoSansRegularUrl),
    fetchInvoiceFont(notoSansBoldUrl),
  ]).then(([regular, bold]) => ({ regular, bold }))
  try {
    return await invoiceFontAssetsPromise
  } catch (error) {
    invoiceFontAssetsPromise = undefined
    throw error
  }
}

async function fetchInvoiceFont(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Local invoice font unavailable (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

export interface Copy {
  sender: string
  senderPlaceholder: string
  recipient: string
  recipientPlaceholder: string
  details: string
  invoiceNumber: string
  invoiceDate: string
  dueDate: string
  currency: string
  positions: string
  position: string
  description: string
  quantity: string
  unitPrice: string
  lineTotal: string
  addPosition: string
  removePosition: string
  payment: string
  paymentPlaceholder: string
  note: string
  notePlaceholder: string
  net: string
  vat: string
  total: string
  legal: string
  privacy: string
  create: string
  creating: string
  created: string
  changed: string
  failed: string
  download: string
  preview: string
  previewHelp: string
  previewPage: string
  pdfDescription: string
  invoiceHeading: string
  senderHeading: string
  recipientHeading: string
  paymentHeading: string
  noteHeading: string
  page: string
  continuation: string
  filename: string
  vatColumn: string
  gross: string
  vatTotal: string
  logo: string
  chooseLogo: string
  removeLogo: string
  logoLoaded: string
  logoRemoved: string
  exportDraft: string
  importDraft: string
  draftFilename: string
  draftExported: string
  draftImported: string
}

export interface InvoiceLine {
  description: string
  quantity: number
  unitPriceCents: number
  vatRatePercent?: number
}

export interface InvoiceData {
  sender: string
  recipient: string
  invoiceNumber: string
  invoiceDate: string
  dueDate: string
  currency?: InvoiceCurrency
  vatRatePercent?: number
  lines: InvoiceLine[]
  payment: string
  note: string
  logo?: EmbeddedImageAsset
}

export const COPY_DE: Copy = {
  sender: 'Absender',
  senderPlaceholder: 'Name oder Firma\nStraße und Hausnummer\nPLZ Ort\nSteuernummer, falls erforderlich',
  recipient: 'Empfänger',
  recipientPlaceholder: 'Name oder Firma\nStraße und Hausnummer\nPLZ Ort',
  details: 'Rechnungsangaben',
  invoiceNumber: 'Rechnungsnummer',
  invoiceDate: 'Rechnungsdatum',
  dueDate: 'Fällig am',
  currency: 'Währung',
  positions: 'Positionen',
  position: 'Position',
  description: 'Beschreibung',
  quantity: 'Menge',
  unitPrice: 'Einzelpreis',
  lineTotal: 'Summe',
  addPosition: 'Position hinzufügen',
  removePosition: 'Position entfernen',
  payment: 'Zahlungsangaben (optional)',
  paymentPlaceholder: 'IBAN, Zahlungsziel oder Verwendungszweck',
  note: 'Notiz (optional)',
  notePlaceholder: 'Zum Beispiel Leistungszeitraum oder Dank',
  net: 'Netto',
  vat: 'Umsatzsteuer (0 %)',
  total: 'Gesamt',
  legal: 'Vorlage für deutsche Kleinunternehmer nach § 19 UStG. Keine Rechts- oder Steuerberatung. Angaben und Pflichtangaben vor dem Versand prüfen.',
  privacy: 'Beliebig viele Positionen und vollständige Texte. Die Eingaben bleiben in diesem Browser und werden nicht gespeichert oder übertragen.',
  create: 'Vorschau erstellen',
  creating: 'Vorschau wird erstellt …',
  created: 'Vorschau ist bereit. Prüfe sie und speichere dann das PDF.',
  changed: 'Eingaben geändert. Bitte die Vorschau neu erstellen.',
  failed: 'Die Rechnung konnte nicht erstellt werden.',
  download: 'PDF speichern',
  preview: 'Vorschau',
  previewHelp: 'Gezeigt wird die erste Seite. Das gespeicherte PDF enthält alle Seiten.',
  previewPage: 'Vorschau Seite',
  pdfDescription: 'A4-PDF',
  invoiceHeading: 'RECHNUNG',
  senderHeading: 'ABSENDER',
  recipientHeading: 'EMPFÄNGER',
  paymentHeading: 'ZAHLUNGSANGABEN',
  noteHeading: 'NOTIZ',
  page: 'Seite',
  continuation: 'Fortsetzung',
  filename: 'rechnung',
  vatColumn: 'USt.',
  gross: 'Brutto',
  vatTotal: 'Umsatzsteuer gesamt',
  logo: 'Logo (optional, JPG/PNG)',
  chooseLogo: 'Logo wählen',
  removeLogo: 'Logo entfernen',
  logoLoaded: 'Logo geladen und bereit für das Rechnungs-PDF.',
  logoRemoved: 'Logo entfernt.',
  exportDraft: 'Entwurf exportieren (.json)',
  importDraft: 'Entwurf importieren (.json)',
  draftFilename: 'rechnung-entwurf.json',
  draftExported: 'Entwurf lokal als JSON heruntergeladen.',
  draftImported: 'Entwurf aus lokaler JSON-Datei geladen.',
}

export const COPY_EN: Copy = {
  sender: 'Sender',
  senderPlaceholder: 'Name or business\nStreet and number\nPostcode and city\nTax number, if required',
  recipient: 'Recipient',
  recipientPlaceholder: 'Name or business\nStreet and number\nPostcode and city',
  details: 'Invoice details',
  invoiceNumber: 'Invoice number',
  invoiceDate: 'Invoice date',
  dueDate: 'Due date',
  currency: 'Currency',
  positions: 'Items',
  position: 'Item',
  description: 'Description',
  quantity: 'Quantity',
  unitPrice: 'Unit price',
  lineTotal: 'Amount',
  addPosition: 'Add item',
  removePosition: 'Remove item',
  payment: 'Payment details (optional)',
  paymentPlaceholder: 'IBAN, payment term or reference',
  note: 'Note (optional)',
  notePlaceholder: 'For example service period or thanks',
  net: 'Net',
  vat: 'VAT (0%)',
  total: 'Total',
  legal: 'Template for German small businesses applying section 19 UStG. Not legal or tax advice. Check all details and mandatory information before sending.',
  privacy: 'Any number of items and complete text. Your entries stay in this browser and are neither stored nor transferred.',
  create: 'Create preview',
  creating: 'Creating preview …',
  created: 'Preview ready. Check it, then save the PDF.',
  changed: 'Details changed. Please create the preview again.',
  failed: 'The invoice could not be created.',
  download: 'Save PDF',
  preview: 'Preview',
  previewHelp: 'The first page is shown. The saved PDF contains every page.',
  previewPage: 'Preview page',
  pdfDescription: 'A4 PDF',
  invoiceHeading: 'INVOICE',
  senderHeading: 'SENDER',
  recipientHeading: 'RECIPIENT',
  paymentHeading: 'PAYMENT DETAILS',
  noteHeading: 'NOTE',
  page: 'Page',
  continuation: 'continued',
  filename: 'invoice',
  vatColumn: 'VAT',
  gross: 'Gross',
  vatTotal: 'Total VAT',
  logo: 'Logo (optional, JPG/PNG)',
  chooseLogo: 'Choose logo',
  removeLogo: 'Remove logo',
  logoLoaded: 'Logo loaded and ready for the invoice PDF.',
  logoRemoved: 'Logo removed.',
  exportDraft: 'Export draft (.json)',
  importDraft: 'Import draft (.json)',
  draftFilename: 'invoice-draft.json',
  draftExported: 'Draft downloaded locally as JSON.',
  draftImported: 'Draft loaded from local JSON file.',
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? COPY_EN : COPY_DE
  const today = localIsoDate(new Date())
  const due = localIsoDate(addDays(new Date(), 14))

  setTrustedMarkup(root, `
    <form id="invoice-form">
      <div class="btn-row">
        <button class="btn ghost small" id="invoice-draft-export" type="button">${copy.exportDraft}</button>
        <label class="btn ghost small" for="invoice-draft-import">${copy.importDraft}</label>
        <input class="visually-hidden" id="invoice-draft-import" type="file" accept=".json,application/json">
      </div>

      <div class="frow">
        <span class="fl">${copy.logo}</span>
        <div class="btn-row">
          <label class="btn ghost small" for="invoice-logo-input">${copy.chooseLogo}</label>
          <button class="btn ghost small" id="invoice-logo-remove" type="button" hidden>${copy.removeLogo}</button>
        </div>
        <input class="visually-hidden" id="invoice-logo-input" type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png">
      </div>
      <div class="filelist" id="invoice-logo-preview" hidden></div>

      <div class="invoice-two-columns">
        <div class="frow">
          <label class="fl" for="invoice-sender">${copy.sender}</label>
          <textarea id="invoice-sender" name="sender" rows="5" autocomplete="street-address" placeholder="${copy.senderPlaceholder}" required></textarea>
        </div>
        <div class="frow">
          <label class="fl" for="invoice-recipient">${copy.recipient}</label>
          <textarea id="invoice-recipient" name="recipient" rows="5" placeholder="${copy.recipientPlaceholder}" required></textarea>
        </div>
      </div>

      <h2 class="cat">${copy.details}</h2>
      <div class="invoice-two-columns">
        <div class="frow">
          <label class="fl" for="invoice-number">${copy.invoiceNumber}</label>
          <input id="invoice-number" name="invoiceNumber" type="text" autocomplete="off" required>
        </div>
        <div class="frow">
          <label class="fl" for="invoice-currency">${copy.currency}</label>
          <select id="invoice-currency" name="currency">
            ${INVOICE_CURRENCIES.map((code) => `<option value="${code}"${code === 'EUR' ? ' selected' : ''}>${code}</option>`).join('')}
          </select>
        </div>
        <div class="frow">
          <label class="fl" for="invoice-date">${copy.invoiceDate}</label>
          <input id="invoice-date" name="invoiceDate" type="date" value="${today}" required>
        </div>
        <div class="frow">
          <label class="fl" for="invoice-due">${copy.dueDate}</label>
          <input id="invoice-due" name="dueDate" type="date" value="${due}" required>
        </div>
        <div class="frow">
          <label class="fl" for="invoice-vat-mode">${english ? 'Default VAT rate' : 'Standard-Umsatzsteuer'}</label>
          <select id="invoice-vat-mode" name="vatMode">
            <option value="0" selected>${english ? '0% — German small business (§ 19 UStG)' : '0 % — Kleinunternehmer (§ 19 UStG)'}</option>
            <option value="7">7 %</option>
            <option value="19">19 %</option>
            <option value="custom">${english ? 'Custom %' : 'Eigener Satz (%)'}</option>
          </select>
        </div>
        <div class="frow" id="invoice-vat-custom-row" hidden>
          <label class="fl" for="invoice-vat-custom">${english ? 'Custom VAT (%)' : 'Eigener Steuersatz (%)'}</label>
          <input id="invoice-vat-custom" name="vatCustom" type="number" min="0" max="100" step="0.1" value="19" inputmode="decimal">
        </div>
      </div>

      <h2 class="cat">${copy.positions}</h2>
      <div id="invoice-lines" aria-live="polite"></div>
      <div class="btn-row"><button class="btn ghost small" id="invoice-add" type="button">${copy.addPosition}</button></div>

      <div class="invoice-summary" id="invoice-summary" aria-live="polite"></div>
      <p class="license-note" id="invoice-small-business-note">${smallBusinessNotice(locale)}</p>

      <div class="frow">
        <label class="fl" for="invoice-payment">${copy.payment}</label>
        <textarea class="invoice-short-textarea" id="invoice-payment" name="payment" rows="3" placeholder="${copy.paymentPlaceholder}"></textarea>
      </div>
      <div class="frow">
        <label class="fl" for="invoice-note">${copy.note}</label>
        <textarea class="invoice-short-textarea" id="invoice-note" name="note" rows="3" placeholder="${copy.notePlaceholder}"></textarea>
      </div>

      <p class="license-note">${copy.legal}</p>
      <p class="license-note">${copy.privacy}</p>
      <div class="btn-row"><button class="btn" id="invoice-create" type="submit">${copy.create}</button></div>
    </form>
    <div class="status" id="invoice-status" role="status" aria-live="polite"></div>
    <div class="result" id="invoice-result"></div>
  `)

  const form = required<HTMLFormElement>(root, '#invoice-form')
  const draftExportButton = required<HTMLButtonElement>(form, '#invoice-draft-export')
  const draftImportInput = required<HTMLInputElement>(form, '#invoice-draft-import')
  const logoInput = required<HTMLInputElement>(form, '#invoice-logo-input')
  const logoRemoveButton = required<HTMLButtonElement>(form, '#invoice-logo-remove')
  const logoPreview = required<HTMLElement>(form, '#invoice-logo-preview')
  const currencySelect = required<HTMLSelectElement>(root, '#invoice-currency')
  const vatModeSelect = required<HTMLSelectElement>(root, '#invoice-vat-mode')
  const vatCustomRow = required<HTMLElement>(root, '#invoice-vat-custom-row')
  const vatCustomInput = required<HTMLInputElement>(root, '#invoice-vat-custom')
  const summaryContainer = required<HTMLElement>(root, '#invoice-summary')
  const smallBusinessElement = required<HTMLElement>(root, '#invoice-small-business-note')
  const lines = required<HTMLElement>(root, '#invoice-lines')
  const addButton = required<HTMLButtonElement>(root, '#invoice-add')
  const createButton = required<HTMLButtonElement>(root, '#invoice-create')
  const status = required<HTMLElement>(root, '#invoice-status')
  const result = required<HTMLElement>(root, '#invoice-result')

  function selectedCurrency(): InvoiceCurrency {
    const value = currencySelect.value as InvoiceCurrency
    return INVOICE_CURRENCIES.includes(value) ? value : 'EUR'
  }

  function selectedVatRate(): number {
    if (vatModeSelect.value === 'custom') return normaliseVatRate(Number(vatCustomInput.value))
    return normaliseVatRate(Number(vatModeSelect.value))
  }

  function applyVatRateToSelect(select: HTMLSelectElement, customRow: HTMLElement, customInput: HTMLInputElement, rate: number): void {
    const safeRate = normaliseVatRate(rate)
    if (safeRate === 0 || safeRate === 7 || safeRate === 19) {
      select.value = String(safeRate)
      customRow.hidden = true
      customInput.disabled = true
    } else {
      select.value = 'custom'
      customInput.value = String(safeRate)
      customRow.hidden = false
      customInput.disabled = false
    }
  }

  function readLineVatRate(line: HTMLElement): number {
    const mode = required<HTMLSelectElement>(line, '[data-line-vat-mode]')
    const customInput = required<HTMLInputElement>(line, '[data-line-vat-custom]')
    if (mode.value === 'custom') return normaliseVatRate(Number(customInput.value))
    return normaliseVatRate(Number(mode.value))
  }

  function syncTaxUi(propagateDefault = false): void {
    const isCustom = vatModeSelect.value === 'custom'
    vatCustomRow.hidden = !isCustom
    vatCustomInput.disabled = !isCustom
    const defaultRate = selectedVatRate()
    const cur = selectedCurrency()
    lines.querySelectorAll<HTMLElement>('[data-invoice-line]').forEach((line) => {
      const priceLabel = required<HTMLLabelElement>(line, '[data-line-price-label]')
      priceLabel.textContent = `${copy.unitPrice} · ${cur}`
      const lineMode = required<HTMLSelectElement>(line, '[data-line-vat-mode]')
      const lineCustomRow = required<HTMLElement>(line, '[data-line-vat-custom-row]')
      const lineCustomInput = required<HTMLInputElement>(line, '[data-line-vat-custom]')
      if (propagateDefault && line.dataset.vatTouched !== 'true') {
        applyVatRateToSelect(lineMode, lineCustomRow, lineCustomInput, defaultRate)
      } else {
        const lineIsCustom = lineMode.value === 'custom'
        lineCustomRow.hidden = !lineIsCustom
        lineCustomInput.disabled = !lineIsCustom
      }
    })
  }

  let nextLineId = 0
  let generatedPreview = false
  let generationOperation = 0
  let logoAsset: EmbeddedImageAsset | null = null
  let logoPreviewUrl: string | null = null
  let logoAbort: AbortController | null = null
  let disposed = false

  addLine(false)
  syncTaxUi(true)
  updateAmounts()

  function revokeLogoPreviewUrl(): void {
    if (logoPreviewUrl) {
      URL.revokeObjectURL(logoPreviewUrl)
      logoPreviewUrl = null
    }
  }

  function renderLogoPreview(filename: string, asset: EmbeddedImageAsset): void {
    revokeLogoPreviewUrl()
    const blob = new Blob([asset.bytes.slice()], { type: asset.format === 'png' ? 'image/png' : 'image/jpeg' })
    logoPreviewUrl = URL.createObjectURL(blob)
    logoPreview.replaceChildren()
    const item = document.createElement('div')
    item.className = 'fitem'
    const image = document.createElement('img')
    image.src = logoPreviewUrl
    image.alt = filename
    const nameEl = document.createElement('div')
    nameEl.className = 'fn'
    nameEl.textContent = filename
    const sizeEl = document.createElement('div')
    sizeEl.className = 'fs'
    sizeEl.textContent = `${asset.width}×${asset.height} · ${fmtKB(asset.bytes.byteLength)}`
    item.append(image, nameEl, sizeEl)
    logoPreview.appendChild(item)
    logoPreview.hidden = false
    logoRemoveButton.hidden = false
  }

  function clearLogo(announce: boolean): void {
    logoAbort?.abort()
    logoAbort = null
    logoAsset = null
    logoInput.value = ''
    revokeLogoPreviewUrl()
    logoPreview.replaceChildren()
    logoPreview.hidden = true
    logoRemoveButton.hidden = true
    if (announce) {
      invalidateGeneratedPreview()
      setStatus(status, copy.logoRemoved)
    }
  }

  logoInput.addEventListener('change', async () => {
    const file = logoInput.files?.[0]
    logoInput.value = ''
    if (!file) return
    logoAbort?.abort()
    const controller = new AbortController()
    logoAbort = controller
    try {
      const prepared = await prepareInvoiceLogoAsset(file, locale, controller.signal)
      if (disposed || logoAbort !== controller) return
      logoAbort = null
      logoAsset = prepared
      renderLogoPreview(file.name, prepared)
      invalidateGeneratedPreview()
      setStatus(status, copy.logoLoaded)
    } catch (error) {
      if (disposed || logoAbort !== controller) return
      logoAbort = null
      const message = error instanceof Error ? error.message : copy.failed
      setStatus(status, message, true)
    }
  })
  logoRemoveButton.addEventListener('click', () => clearLogo(true))

  draftExportButton.addEventListener('click', () => {
    const data = collectInvoiceData(form, lines, selectedCurrency(), selectedVatRate())
    const json = serializeInvoiceDraft(data)
    download(new Blob([json], { type: 'application/json' }), copy.draftFilename)
    setStatus(status, copy.draftExported)
  })

  draftImportInput.addEventListener('change', async () => {
    const file = draftImportInput.files?.[0]
    draftImportInput.value = ''
    if (!file) return
    try {
      const text = await readDraftFileText(file, locale)
      const draft = parseInvoiceDraft(text, locale)
      if (disposed) return
      applyDraft(draft)
      invalidateGeneratedPreview()
      setStatus(status, copy.draftImported)
    } catch (error) {
      if (disposed) return
      const message = error instanceof Error ? error.message : copy.failed
      setStatus(status, message, true)
    }
  })

  function applyDraft(data: InvoiceData): void {
    required<HTMLTextAreaElement>(form, '#invoice-sender').value = data.sender
    required<HTMLTextAreaElement>(form, '#invoice-recipient').value = data.recipient
    required<HTMLInputElement>(form, '#invoice-number').value = data.invoiceNumber
    required<HTMLInputElement>(form, '#invoice-date').value = data.invoiceDate || today
    required<HTMLInputElement>(form, '#invoice-due').value = data.dueDate || due
    currencySelect.value = data.currency && INVOICE_CURRENCIES.includes(data.currency) ? data.currency : 'EUR'
    applyVatRateToSelect(vatModeSelect, vatCustomRow, vatCustomInput, data.vatRatePercent ?? 0)
    required<HTMLTextAreaElement>(form, '#invoice-payment').value = data.payment
    required<HTMLTextAreaElement>(form, '#invoice-note').value = data.note
    lines.replaceChildren()
    if (data.lines.length) {
      data.lines.forEach((line) => addLine(false, line))
    } else {
      addLine(false)
    }
    syncTaxUi(false)
    updateAmounts()
  }

  addButton.addEventListener('click', () => {
    if (lines.childElementCount >= MAX_INVOICE_LINE_ITEMS) {
      setStatus(status, english
        ? `At most ${MAX_INVOICE_LINE_ITEMS} line items are supported.`
        : `Höchstens ${MAX_INVOICE_LINE_ITEMS} Positionen werden unterstützt.`, true)
      return
    }
    addLine(true)
    invalidateGeneratedPreview()
  })
  form.addEventListener('input', (event) => {
    if (event.target === draftImportInput || event.target === logoInput) return
    const target = event.target as HTMLElement | null
    const isDefaultVat = target === vatModeSelect || target === vatCustomInput
    if (target?.matches('[data-line-vat-mode], [data-line-vat-custom]')) {
      const lineGroup = target.closest<HTMLElement>('[data-invoice-line]')
      if (lineGroup) lineGroup.dataset.vatTouched = 'true'
    }
    syncTaxUi(isDefaultVat)
    updateAmounts()
    invalidateGeneratedPreview()
  })
  form.addEventListener('change', (event) => {
    if (event.target === draftImportInput || event.target === logoInput) return
    const target = event.target as HTMLElement | null
    const isDefaultVat = target === vatModeSelect || target === vatCustomInput
    if (target?.matches('[data-line-vat-mode], [data-line-vat-custom]')) {
      const lineGroup = target.closest<HTMLElement>('[data-invoice-line]')
      if (lineGroup) lineGroup.dataset.vatTouched = 'true'
    }
    syncTaxUi(isDefaultVat)
    updateAmounts()
    invalidateGeneratedPreview()
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (!form.reportValidity()) return
    const data = collectInvoiceData(form, lines, selectedCurrency(), selectedVatRate(), logoAsset ?? undefined)
    if (!data.lines.length) return

    const operation = ++generationOperation
    clearGeneratedPreview()
    setStatus(status, copy.creating)
    setBusy(root, createButton, true)
    try {
      const output = await createInvoicePdf(data, copy, locale)
      const blob = pdfBlob(output)
      const filename = `${copy.filename}-${filenamePart(data.invoiceNumber)}.pdf`
      if (disposed || operation !== generationOperation) return
      const preview = await createInvoicePreview(output)
      if (disposed || operation !== generationOperation) {
        releaseCanvas(preview.canvas)
        return
      }
      renderInvoicePreview(result, preview.canvas, preview.pageCount, blob, filename, copy)
      generatedPreview = true
      setStatus(status, copy.created)
    } catch (error) {
      if (!disposed && operation === generationOperation) {
        const message = error instanceof Error && error.message ? error.message : copy.failed
        setStatus(status, message, true)
      }
    } finally {
      if (!disposed && operation === generationOperation) setBusy(root, createButton, false)
    }
  })

  function addLine(focus: boolean, initial?: InvoiceLine): void {
    nextLineId += 1
    const id = `invoice-line-${nextLineId}`
    const group = document.createElement('div')
    group.className = 'legal-placeholder invoice-line'
    group.dataset.invoiceLine = 'true'
    group.setAttribute('role', 'group')
    group.setAttribute('aria-labelledby', `${id}-heading`)
    setTrustedMarkup(group, `
      <p class="lbl" id="${id}-heading">${copy.position} ${lines.childElementCount + 1}</p>
      <div class="invoice-line-grid">
        <div class="frow">
          <label class="fl" for="${id}-description">${copy.description}</label>
          <input id="${id}-description" data-line-description type="text" required>
        </div>
        <div class="frow">
          <label class="fl" for="${id}-quantity">${copy.quantity}</label>
          <input id="${id}-quantity" data-line-quantity type="number" min="0.001" step="0.001" value="1" inputmode="decimal" required>
        </div>
        <div class="frow">
          <label class="fl" for="${id}-price" data-line-price-label>${copy.unitPrice} · ${selectedCurrency()}</label>
          <input id="${id}-price" data-line-price type="number" min="0" step="0.01" value="0.00" inputmode="decimal" required>
        </div>
      </div>
      <div class="invoice-two-columns">
        <div class="frow">
          <label class="fl" for="${id}-vat-mode">${copy.vatColumn}</label>
          <select id="${id}-vat-mode" data-line-vat-mode>
            <option value="0">${formatVatPercent(0, locale)}</option>
            <option value="7">${formatVatPercent(7, locale)}</option>
            <option value="19">${formatVatPercent(19, locale)}</option>
            <option value="custom">${english ? 'Custom %' : 'Eigener Satz (%)'}</option>
          </select>
        </div>
        <div class="frow" data-line-vat-custom-row hidden>
          <label class="fl" for="${id}-vat-custom">${english ? 'Custom VAT (%)' : 'Eigener Steuersatz (%)'}</label>
          <input id="${id}-vat-custom" data-line-vat-custom type="number" min="0" max="100" step="0.1" value="19" inputmode="decimal" disabled>
        </div>
      </div>
      <div class="frow">
        <span class="fl">${copy.lineTotal}</span>
        <div class="invoice-line-amount" data-line-total>${formatCurrencyCents(0, locale, selectedCurrency())}</div>
      </div>
      <div class="btn-row"><button class="btn ghost small" type="button" data-line-remove>${copy.removePosition}</button></div>
    `)
    const lineVatMode = required<HTMLSelectElement>(group, '[data-line-vat-mode]')
    const lineVatCustomRow = required<HTMLElement>(group, '[data-line-vat-custom-row]')
    const lineVatCustomInput = required<HTMLInputElement>(group, '[data-line-vat-custom]')
    if (initial) {
      required<HTMLInputElement>(group, '[data-line-description]').value = initial.description
      required<HTMLInputElement>(group, '[data-line-quantity]').value = String(normaliseInvoiceQuantity(initial.quantity))
      required<HTMLInputElement>(group, '[data-line-price]').value = (initial.unitPriceCents / 100).toFixed(2)
      const initialRate = initial.vatRatePercent ?? selectedVatRate()
      applyVatRateToSelect(lineVatMode, lineVatCustomRow, lineVatCustomInput, initialRate)
      if (initial.vatRatePercent !== undefined) group.dataset.vatTouched = 'true'
    } else {
      applyVatRateToSelect(lineVatMode, lineVatCustomRow, lineVatCustomInput, selectedVatRate())
    }
    required<HTMLButtonElement>(group, '[data-line-remove]').addEventListener('click', () => {
      if (lines.childElementCount <= 1) return
      group.remove()
      renumberLines()
      updateRemoveButtons()
      updateAmounts()
      invalidateGeneratedPreview()
    })
    lines.appendChild(group)
    updateRemoveButtons()
    updateAmounts()
    if (focus) required<HTMLInputElement>(group, '[data-line-description]').focus()
  }

  function renumberLines(): void {
    lines.querySelectorAll<HTMLElement>('[data-invoice-line]').forEach((line, index) => {
      const heading = line.querySelector<HTMLElement>('[id$="-heading"]')
      if (heading) heading.textContent = `${copy.position} ${index + 1}`
    })
  }

  function updateRemoveButtons(): void {
    const disabled = lines.childElementCount <= 1
    lines.querySelectorAll<HTMLButtonElement>('[data-line-remove]').forEach((button) => {
      button.disabled = disabled
    })
  }

  function appendSummaryRow(label: string, amountCents: number, currency: InvoiceCurrency): void {
    const row = document.createElement('div')
    row.className = 'kv'
    const key = document.createElement('b')
    key.textContent = label
    const value = document.createElement('span')
    value.textContent = formatCurrencyCents(amountCents, locale, currency)
    row.append(key, value)
    summaryContainer.appendChild(row)
  }

  function updateAmounts(): void {
    const currency = selectedCurrency()
    const defaultVatRate = selectedVatRate()
    const amounts = Array.from(lines.querySelectorAll<HTMLElement>('[data-invoice-line]')).map((line) => {
      const quantity = normaliseInvoiceQuantity(required<HTMLInputElement>(line, '[data-line-quantity]').valueAsNumber)
      const unitPriceCents = parseEuroCents(required<HTMLInputElement>(line, '[data-line-price]').value)
      const vatRatePercent = readLineVatRate(line)
      required<HTMLElement>(line, '[data-line-total]').textContent = formatCurrencyCents(
        invoiceLineTotalCents(quantity, unitPriceCents),
        locale,
        currency,
      )
      return { quantity, unitPriceCents, vatRatePercent }
    })
    const totals = calculateGroupedInvoiceTotals(amounts, defaultVatRate)
    summaryContainer.replaceChildren()
    if (totals.groups.length <= 1) {
      const singleRate = totals.groups[0]?.vatRatePercent ?? defaultVatRate
      appendSummaryRow(copy.net, totals.netCents, currency)
      appendSummaryRow(formatVatLabel(singleRate, locale), totals.taxCents, currency)
      appendSummaryRow(copy.total, totals.totalCents, currency)
    } else {
      for (const group of totals.groups) {
        const rateText = formatVatPercent(group.vatRatePercent, locale)
        appendSummaryRow(`${copy.net} (${rateText})`, group.netCents, currency)
        appendSummaryRow(formatVatLabel(group.vatRatePercent, locale), group.taxCents, currency)
        appendSummaryRow(`${copy.gross} (${rateText})`, group.grossCents, currency)
      }
      appendSummaryRow(copy.net, totals.netCents, currency)
      appendSummaryRow(copy.vatTotal, totals.taxCents, currency)
      appendSummaryRow(copy.total, totals.totalCents, currency)
    }
    const allZeroVat = totals.groups.length > 0
      ? totals.groups.every((group) => group.vatRatePercent === 0)
      : defaultVatRate === 0
    smallBusinessElement.hidden = !allZeroVat
  }

  function invalidateGeneratedPreview(): void {
    if (!generatedPreview && root.getAttribute('aria-busy') !== 'true') return
    generationOperation += 1
    clearGeneratedPreview()
    setBusy(root, createButton, false)
    setStatus(status, copy.changed)
  }

  function clearGeneratedPreview(): void {
    result.querySelectorAll<HTMLCanvasElement>('canvas').forEach(releaseCanvas)
    clearResults(result)
    result.removeAttribute('role')
    result.removeAttribute('aria-labelledby')
    result.removeAttribute('tabindex')
    generatedPreview = false
  }

  return () => {
    disposed = true
    generationOperation += 1
    clearLogo(false)
    clearGeneratedPreview()
  }
}

function collectInvoiceData(
  form: HTMLFormElement,
  lines: HTMLElement,
  currency: InvoiceCurrency,
  vatRatePercent: number,
  logo?: EmbeddedImageAsset,
): InvoiceData {
  const formData = new FormData(form)
  return {
    sender: formValue(formData, 'sender'),
    recipient: formValue(formData, 'recipient'),
    invoiceNumber: formValue(formData, 'invoiceNumber'),
    invoiceDate: formValue(formData, 'invoiceDate'),
    dueDate: formValue(formData, 'dueDate'),
    currency,
    vatRatePercent,
    lines: Array.from(lines.querySelectorAll<HTMLElement>('[data-invoice-line]')).map((line) => {
      const mode = required<HTMLSelectElement>(line, '[data-line-vat-mode]')
      const custom = required<HTMLInputElement>(line, '[data-line-vat-custom]')
      const lineVat = mode.value === 'custom'
        ? normaliseVatRate(Number(custom.value))
        : normaliseVatRate(Number(mode.value))
      return {
        description: required<HTMLInputElement>(line, '[data-line-description]').value.trim(),
        quantity: normaliseInvoiceQuantity(required<HTMLInputElement>(line, '[data-line-quantity]').valueAsNumber),
        unitPriceCents: parseEuroCents(required<HTMLInputElement>(line, '[data-line-price]').value),
        vatRatePercent: lineVat,
      }
    }),
    payment: formValue(formData, 'payment'),
    note: formValue(formData, 'note'),
    ...(logo ? { logo } : {}),
  }
}

function formValue(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

function filenamePart(value: string): string {
  const cleaned = value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return cleaned.slice(0, 60) || 'pdf'
}

function localIsoDate(value: Date): string {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function addDays(value: Date, days: number): Date {
  const next = new Date(value)
  next.setDate(next.getDate() + days)
  return next
}

function formatDate(value: string, locale: Locale): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return value
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

export async function createInvoicePdf(
  data: InvoiceData,
  copy: Copy,
  locale: Locale,
  providedFonts?: InvoiceFontAssets,
): Promise<Uint8Array> {
  assertInvoiceBounds(data, locale)
  const fonts = providedFonts ?? await loadInvoiceFontAssets()
  const document = await PDFDocument.create()
  document.registerFontkit(fontkit)
  const regular = await document.embedFont(fonts.regular, { subset: true })
  const bold = await document.embedFont(fonts.bold, { subset: true })
  const currency: InvoiceCurrency = data.currency && INVOICE_CURRENCIES.includes(data.currency) ? data.currency : 'EUR'
  const vatRatePercent = normaliseVatRate(data.vatRatePercent ?? 0)
  assertInvoiceTextSupported([regular, bold], data, copy, locale, currency, vatRatePercent)
  const embeddedLogo = data.logo
    ? (data.logo.format === 'png'
      ? await document.embedPng(data.logo.bytes)
      : await document.embedJpg(data.logo.bytes))
    : undefined
  const renderer = new InvoiceRenderer(document, regular, bold, copy, locale, currency, vatRatePercent)

  document.setTitle(`${copy.invoiceHeading} ${data.invoiceNumber}`)
  document.setAuthor(data.sender.split('\n')[0]?.trim() || 'WITHOUT.')
  document.setSubject(locale === 'en' ? 'Invoice created locally' : 'Lokal erstellte Rechnung')
  document.setCreator('WITHOUT.')
  document.setProducer('WITHOUT.')
  document.setLanguage(locale)
  document.setCreationDate(FIXED_PDF_DATE)
  document.setModificationDate(FIXED_PDF_DATE)

  renderer.drawDocument(data, embeddedLogo)
  renderer.drawFooters()
  return document.save({ addDefaultPage: false, useObjectStreams: false })
}

class InvoiceRenderer {
  private readonly document: PDFDocument
  private readonly regular: PDFFont
  private readonly bold: PDFFont
  private readonly copy: Copy
  private readonly locale: Locale
  private readonly currency: InvoiceCurrency
  private readonly vatRatePercent: number
  private page: PDFPage
  private y = MARGIN

  constructor(
    document: PDFDocument,
    regular: PDFFont,
    bold: PDFFont,
    copy: Copy,
    locale: Locale,
    currency: InvoiceCurrency,
    vatRatePercent: number,
  ) {
    this.document = document
    this.regular = regular
    this.bold = bold
    this.copy = copy
    this.locale = locale
    this.currency = currency
    this.vatRatePercent = vatRatePercent
    this.page = document.addPage(A4)
  }

  drawDocument(data: InvoiceData, logo?: PDFImage): void {
    this.drawHeader(data, logo)
    this.drawTable(data.lines)
    this.drawTotals(data.lines)
    if (data.payment) this.drawTextSection(this.copy.paymentHeading, data.payment)
    if (data.note) this.drawTextSection(this.copy.noteHeading, data.note)
  }

  drawFooters(): void {
    const pages = this.document.getPages()
    pages.forEach((page, index) => {
      page.drawLine({
        start: { x: MARGIN, y: 26 },
        end: { x: A4[0] - MARGIN, y: 26 },
        thickness: 0.4,
        color: HAIR,
      })
      const left = safePdfText(this.regular, this.copy.invoiceHeading)
      page.drawText(left, { x: MARGIN, y: 12, size: 7.5, font: this.regular, color: DIM })
      const label = safePdfText(this.regular, `${this.copy.page} ${index + 1} / ${pages.length}`)
      const width = this.regular.widthOfTextAtSize(label, 7.5)
      page.drawText(label, { x: A4[0] - MARGIN - width, y: 12, size: 7.5, font: this.regular, color: DIM })
    })
  }

  private drawHeader(data: InvoiceData, logo?: PDFImage): void {
    const startY = this.y
    let headingTop = startY
    if (logo) {
      const logoBox = computeContainSize(logo.width, logo.height, 140, 48)
      this.page.drawImage(logo, {
        x: MARGIN,
        y: A4[1] - startY - logoBox.height,
        width: logoBox.width,
        height: logoBox.height,
      })
      headingTop = startY + logoBox.height + 10
    }
    this.drawText(this.copy.invoiceHeading, MARGIN, headingTop, 25, this.bold, INK)

    const metaX = 353
    const metaWidth = A4[0] - MARGIN - metaX
    let metaY = startY + 1
    metaY = this.drawMeta(this.copy.invoiceNumber, data.invoiceNumber, metaX, metaY, metaWidth)
    metaY = this.drawMeta(this.copy.invoiceDate, formatDate(data.invoiceDate, this.locale), metaX, metaY, metaWidth)
    metaY = this.drawMeta(this.copy.dueDate, formatDate(data.dueDate, this.locale), metaX, metaY, metaWidth)
    this.y = Math.max(headingTop + 45, metaY + 7)
    this.drawRule(this.y)
    this.y += 20

    const senderLines = wrapText(this.regular, data.sender, 9.3, 230)
    const recipientLines = wrapText(this.regular, data.recipient, 9.3, 230)
    const blockHeight = 21 + Math.max(senderLines.length, recipientLines.length) * 13
    if (blockHeight <= 210 && this.y + blockHeight <= FOOTER_LIMIT) {
      this.drawPartyColumn(this.copy.senderHeading, senderLines, MARGIN, this.y)
      this.drawPartyColumn(this.copy.recipientHeading, recipientLines, 321, this.y)
      this.y += blockHeight + 17
    } else {
      this.drawFlowBlock(this.copy.senderHeading, senderLines)
      this.y += 7
      this.drawFlowBlock(this.copy.recipientHeading, recipientLines)
      this.y += 17
    }
    this.ensureSpace(23)
    this.drawRule(this.y)
    this.y += 22
  }

  private drawMeta(label: string, value: string, x: number, top: number, width: number): number {
    if (top + 25 > FOOTER_LIMIT) {
      this.newPage()
      top = this.y
    }
    const labelText = safePdfText(this.bold, label.toUpperCase())
    this.drawText(labelText, x, top, 7.4, this.bold, DIM)
    const valueLines = wrapText(this.regular, value, 9, width)
    let y = top + 10
    for (const line of valueLines) {
      if (y + 11 > FOOTER_LIMIT) {
        this.newPage()
        y = this.y
        this.drawText(labelText, x, y, 7.4, this.bold, DIM)
        y += 10
      }
      this.drawText(line, x, y, 9, this.regular, INK)
      y += 11
    }
    return y + 4
  }

  private drawPartyColumn(label: string, lines: string[], x: number, top: number): void {
    this.drawText(label, x, top, 7.8, this.bold, DIM)
    lines.forEach((line, index) => this.drawText(line, x, top + 18 + index * 13, 9.3, this.regular, INK))
  }

  private drawFlowBlock(label: string, lines: string[]): void {
    this.ensureSpace(28)
    this.drawText(label, MARGIN, this.y, 7.8, this.bold, DIM)
    this.y += 18
    for (const line of lines) {
      this.ensureSpace(14)
      this.drawText(line, MARGIN, this.y, 9.3, this.regular, INK)
      this.y += 13
    }
  }

  private drawTable(lines: InvoiceLine[]): void {
    this.ensureSpace(58)
    this.drawTableHeader()
    lines.forEach((line) => this.drawTableRow(line))
    this.y += 11
  }

  private drawTableHeader(): void {
    this.drawText(this.copy.description.toUpperCase(), MARGIN, this.y, 7.4, this.bold, DIM)
    this.drawRight(this.copy.quantity.toUpperCase(), 312, this.y, 7.4, this.bold, DIM, 48)
    this.drawRight(this.copy.unitPrice.toUpperCase(), 392, this.y, 7.4, this.bold, DIM, 72)
    this.drawRight(this.copy.vatColumn.toUpperCase(), 446, this.y, 7.4, this.bold, DIM, 46)
    this.drawRight(this.copy.lineTotal.toUpperCase(), A4[0] - MARGIN, this.y, 7.4, this.bold, DIM, 98)
    this.y += 15
    this.drawRule(this.y)
    this.y += 4
  }

  private drawTableRow(line: InvoiceLine): void {
    const descriptionLines = wrapText(this.regular, line.description, 9, 212)
    if (!descriptionLines.length) descriptionLines.push('')
    const lineVatRate = normaliseVatRate(line.vatRatePercent ?? this.vatRatePercent)
    let lineIndex = 0

    while (lineIndex < descriptionLines.length) {
      if (this.y + 27 > FOOTER_LIMIT) {
        this.newPage()
        this.drawTableHeader()
      }
      const availableLines = Math.max(1, Math.floor((FOOTER_LIMIT - this.y - 12) / 12))
      const segment = descriptionLines.slice(lineIndex, lineIndex + availableLines)
      lineIndex += segment.length
      const isLastSegment = lineIndex >= descriptionLines.length
      const rowHeight = Math.max(27, segment.length * 12 + 12)
      const textTop = this.y + 6

      segment.forEach((description, index) => {
        this.drawText(description, MARGIN, textTop + index * 12, 9, this.regular, INK)
      })
      if (isLastSegment) {
        this.drawRight(formatQuantity(line.quantity, this.locale), 312, textTop, 9, this.regular, INK, 48)
        this.drawRight(formatCurrencyCents(line.unitPriceCents, this.locale, this.currency), 392, textTop, 9, this.regular, INK, 72)
        this.drawRight(formatVatPercent(lineVatRate, this.locale), 446, textTop, 9, this.regular, DIM, 46)
        this.drawRight(
          formatCurrencyCents(invoiceLineTotalCents(line.quantity, line.unitPriceCents), this.locale, this.currency),
          A4[0] - MARGIN,
          textTop,
          9,
          this.regular,
          INK,
          98,
        )
      }
      this.y += rowHeight
      if (isLastSegment) this.drawRule(this.y, HAIR)
      else {
        this.newPage()
        this.drawTableHeader()
      }
    }
  }

  private drawTotals(lines: InvoiceLine[]): void {
    const totals = calculateGroupedInvoiceTotals(lines, this.vatRatePercent)
    const allZeroVat = totals.groups.length > 0
      ? totals.groups.every((group) => group.vatRatePercent === 0)
      : this.vatRatePercent === 0
    const noticeLines = allZeroVat
      ? wrapText(this.regular, smallBusinessNotice(this.locale), 8.2, A4[0] - MARGIN * 2)
      : []

    const labelX = 310
    const valueX = A4[0] - MARGIN

    if (totals.groups.length <= 1) {
      const singleRate = totals.groups[0]?.vatRatePercent ?? this.vatRatePercent
      const requiredHeight = 84 + noticeLines.length * 11
      this.ensureSpace(requiredHeight)
      this.drawText(this.copy.net, labelX, this.y, 9, this.regular, DIM)
      this.drawRight(formatCurrencyCents(totals.netCents, this.locale, this.currency), valueX, this.y, 9, this.regular, INK, 110)
      this.y += 17
      this.drawText(formatVatLabel(singleRate, this.locale), labelX, this.y, 9, this.regular, DIM)
      this.drawRight(formatCurrencyCents(totals.taxCents, this.locale, this.currency), valueX, this.y, 9, this.regular, INK, 110)
      this.y += 16
      this.page.drawLine({ start: { x: labelX, y: A4[1] - this.y }, end: { x: valueX, y: A4[1] - this.y }, thickness: 0.7, color: INK })
      this.y += 9
      this.drawText(this.copy.total, labelX, this.y, 10.5, this.bold, INK)
      this.drawRight(formatCurrencyCents(totals.totalCents, this.locale, this.currency), valueX, this.y, 10.5, this.bold, INK, 110)
      this.y += 28
    } else {
      for (const group of totals.groups) {
        this.ensureSpace(56)
        const rateText = formatVatPercent(group.vatRatePercent, this.locale)
        this.drawText(`${this.copy.net} (${rateText})`, labelX, this.y, 8.8, this.regular, DIM)
        this.drawRight(formatCurrencyCents(group.netCents, this.locale, this.currency), valueX, this.y, 8.8, this.regular, INK, 110)
        this.y += 15
        this.drawText(formatVatLabel(group.vatRatePercent, this.locale), labelX, this.y, 8.8, this.regular, DIM)
        this.drawRight(formatCurrencyCents(group.taxCents, this.locale, this.currency), valueX, this.y, 8.8, this.regular, INK, 110)
        this.y += 15
        this.drawText(`${this.copy.gross} (${rateText})`, labelX, this.y, 8.8, this.bold, DIM)
        this.drawRight(formatCurrencyCents(group.grossCents, this.locale, this.currency), valueX, this.y, 8.8, this.bold, INK, 110)
        this.y += 14
        this.page.drawLine({ start: { x: labelX, y: A4[1] - this.y }, end: { x: valueX, y: A4[1] - this.y }, thickness: 0.4, color: HAIR })
        this.y += 8
      }
      this.ensureSpace(78 + noticeLines.length * 11)
      this.drawText(this.copy.net, labelX, this.y, 9, this.regular, DIM)
      this.drawRight(formatCurrencyCents(totals.netCents, this.locale, this.currency), valueX, this.y, 9, this.regular, INK, 110)
      this.y += 16
      this.drawText(this.copy.vatTotal, labelX, this.y, 9, this.regular, DIM)
      this.drawRight(formatCurrencyCents(totals.taxCents, this.locale, this.currency), valueX, this.y, 9, this.regular, INK, 110)
      this.y += 16
      this.page.drawLine({ start: { x: labelX, y: A4[1] - this.y }, end: { x: valueX, y: A4[1] - this.y }, thickness: 0.7, color: INK })
      this.y += 9
      this.drawText(this.copy.total, labelX, this.y, 10.5, this.bold, INK)
      this.drawRight(formatCurrencyCents(totals.totalCents, this.locale, this.currency), valueX, this.y, 10.5, this.bold, INK, 110)
      this.y += 28
    }

    for (const line of noticeLines) {
      this.ensureSpace(12)
      this.drawText(line, MARGIN, this.y, 8.2, this.regular, DIM)
      this.y += 11
    }
    this.y += 10
  }

  private drawTextSection(title: string, text: string): void {
    this.ensureSpace(44)
    this.drawText(title, MARGIN, this.y, 7.8, this.bold, DIM)
    this.y += 18
    const lines = wrapText(this.regular, text, 9, A4[0] - MARGIN * 2)
    for (const line of lines) {
      this.ensureSpace(13)
      this.drawText(line, MARGIN, this.y, 9, this.regular, INK)
      this.y += 13
    }
    this.y += 14
  }

  private ensureSpace(height: number): void {
    if (this.y + height <= FOOTER_LIMIT) return
    this.newPage()
  }

  private newPage(): void {
    if (this.document.getPageCount() >= MAX_INVOICE_PAGES) {
      throw new RangeError(this.locale === 'en'
        ? `Invoices are limited to ${MAX_INVOICE_PAGES} pages to protect browser memory.`
        : `Rechnungen sind zum Schutz des Browserspeichers auf ${MAX_INVOICE_PAGES} Seiten begrenzt.`)
    }
    this.page = this.document.addPage(A4)
    this.y = MARGIN
    const continuation = `${this.copy.invoiceHeading} — ${this.copy.continuation}`
    this.drawText(continuation, MARGIN, this.y, 8.5, this.regular, DIM)
    this.y += 17
    this.drawRule(this.y)
    this.y += 20
  }

  private drawText(
    text: string,
    x: number,
    top: number,
    size: number,
    font: PDFFont,
    color: ReturnType<typeof rgb>,
  ): void {
    const safe = safePdfText(font, text)
    if (!safe) return
    this.page.drawText(safe, { x, y: A4[1] - top - size, size, font, color })
  }

  private drawRight(
    text: string,
    right: number,
    top: number,
    preferredSize: number,
    font: PDFFont,
    color: ReturnType<typeof rgb>,
    maxWidth: number,
  ): void {
    const safe = safePdfText(font, text)
    const size = fitFontSize(font, safe, preferredSize, maxWidth, 6.2)
    const width = font.widthOfTextAtSize(safe, size)
    this.drawText(safe, right - width, top, size, font, color)
  }

  private drawRule(top: number, color = INK): void {
    this.page.drawLine({
      start: { x: MARGIN, y: A4[1] - top },
      end: { x: A4[0] - MARGIN, y: A4[1] - top },
      thickness: color === INK ? 0.7 : 0.4,
      color,
    })
  }
}

function wrapText(font: PDFFont, input: string, size: number, maxWidth: number): string[] {
  const safeInput = safePdfText(font, input).replace(/\r/g, '')
  const output: string[] = []
  for (const paragraph of safeInput.split('\n')) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean)
    if (!words.length) {
      if (output.length && output[output.length - 1] !== '') output.push('')
      continue
    }
    let line = ''
    for (const word of words.flatMap((item) => splitWideWord(font, item, size, maxWidth))) {
      const candidate = line ? `${line} ${word}` : word
      if (!line || font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate
      else {
        output.push(line)
        line = word
      }
    }
    if (line) output.push(line)
  }
  return output
}

function splitWideWord(font: PDFFont, word: string, size: number, maxWidth: number): string[] {
  if (font.widthOfTextAtSize(word, size) <= maxWidth) return [word]
  const pieces: string[] = []
  let piece = ''
  for (const character of word) {
    const candidate = piece + character
    if (piece && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      pieces.push(piece)
      piece = character
    } else piece = candidate
  }
  if (piece) pieces.push(piece)
  return pieces
}

function fitFontSize(font: PDFFont, input: string, preferred: number, maxWidth: number, minimum: number): number {
  if (!input) return preferred
  const width = font.widthOfTextAtSize(input, preferred)
  return width > maxWidth ? Math.max(minimum, preferred * maxWidth / width) : preferred
}

function safePdfText(_font: PDFFont, input: string): string {
  return pdfText(input)
}

function pdfText(input: string): string {
  return input
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
}

function assertInvoiceBounds(data: InvoiceData, locale: Locale): void {
  if (data.lines.length > MAX_INVOICE_LINE_ITEMS) {
    throw new RangeError(locale === 'en'
      ? `At most ${MAX_INVOICE_LINE_ITEMS} line items are supported.`
      : `Höchstens ${MAX_INVOICE_LINE_ITEMS} Positionen werden unterstützt.`)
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
  if (totalChars > MAX_INVOICE_TOTAL_CHARACTERS) {
    throw new RangeError(locale === 'en'
      ? 'The invoice text exceeds the safe browser memory limit.'
      : 'Der Rechnungstext überschreitet das sichere Speicherlimit im Browser.')
  }
}

function assertInvoiceTextSupported(
  fonts: readonly PDFFont[],
  data: InvoiceData,
  copy: Copy,
  locale: Locale,
  currency: InvoiceCurrency,
  vatRatePercent: number,
): void {
  const supported = fonts.map((font) => new Set(font.getCharacterSet()))
  const lineRates = data.lines.map((line) => normaliseVatRate(line.vatRatePercent ?? vatRatePercent))
  const values = [
    ...Object.values(copy),
    formatVatLabel(vatRatePercent, locale),
    ...lineRates.flatMap((rate) => [formatVatLabel(rate, locale), formatVatPercent(rate, locale)]),
    formatCurrencyCents(0, locale, currency),
    smallBusinessNotice(locale),
    data.sender,
    data.recipient,
    data.invoiceNumber,
    data.invoiceDate,
    data.dueDate,
    data.payment,
    data.note,
    ...data.lines.map((line) => line.description),
  ]

  for (const character of pdfText(values.join('\n'))) {
    if (/\s/u.test(character)) continue
    const codePoint = character.codePointAt(0)
    if (codePoint !== undefined && supported.every((set) => set.has(codePoint))) continue
    const label = `U+${(codePoint ?? 0).toString(16).toUpperCase().padStart(4, '0')}`
    throw new Error(locale === 'en'
      ? `The local invoice font does not support ${JSON.stringify(character)} (${label}). Remove or replace this character.`
      : `Die lokale Rechnungsschrift unterstützt ${JSON.stringify(character)} (${label}) nicht. Bitte dieses Zeichen entfernen oder ersetzen.`)
  }
}

function formatQuantity(quantity: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'de-DE', {
    useGrouping: false,
    maximumFractionDigits: 3,
  }).format(normaliseInvoiceQuantity(quantity))
}

async function createInvoicePreview(bytes: Uint8Array): Promise<{ canvas: HTMLCanvasElement; pageCount: number }> {
  const { loadPdf, renderPdfPage } = await import('../utils/pdfjs')
  const document = await loadPdf(bytes)
  try {
    const page = await document.getPage(1)
    try {
      return { canvas: await renderPdfPage(page, 720), pageCount: document.numPages }
    } finally {
      page.cleanup()
    }
  } finally {
    await document.destroy()
  }
}

function renderInvoicePreview(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  pageCount: number,
  blob: Blob,
  filename: string,
  copy: Copy,
): void {
  clearResults(container)
  const title = document.createElement('h2')
  title.className = 'invoice-preview-title'
  title.id = 'invoice-preview-title'
  title.textContent = copy.preview
  const help = document.createElement('p')
  help.className = 'invoice-preview-help'
  help.textContent = copy.previewHelp

  const figure = document.createElement('figure')
  figure.className = 'invoice-preview-page'
  const pageLabel = `${copy.previewPage} 1 / ${pageCount}`
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', pageLabel)
  const caption = document.createElement('figcaption')
  caption.textContent = pageLabel
  figure.append(canvas, caption)

  const file = document.createElement('div')
  file.className = 'invoice-preview-file'
  const filenameElement = document.createElement('div')
  filenameElement.className = 'rt'
  filenameElement.textContent = filename
  const description = document.createElement('div')
  description.className = 'rd'
  description.textContent = `${copy.pdfDescription} · ${fmtKB(blob.size)}`
  const downloadLink = createResultDownload(container, blob, filename, { label: copy.download })
  file.append(filenameElement, description, downloadLink)

  container.append(title, help, figure, file)
  container.classList.add('show')
  container.setAttribute('role', 'region')
  container.setAttribute('aria-labelledby', title.id)
  container.tabIndex = -1
  container.focus({ preventScroll: true })
  container.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'nearest',
  })
}

import type { Locale, ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, createResultDownload, fmtKB, replaceExtension } from '../utils/files'
import {
  DEMO_XRECHNUNG_CII_XML,
  extractEmbeddedXmlFromPdf,
  formatMoney,
  parseEInvoiceXml,
  renderEInvoicePdf,
  type EInvoiceParty,
  type ParsedEInvoice,
} from '../utils/e-rechnung'

interface Copy {
  dropTitle: string
  dropSub: string
  chooseFile: string
  loadDemo: string
  parsing: string
  ready: string
  noEmbeddedXml: string
  failed: string
  seller: string
  buyer: string
  invoiceNumber: string
  issueDate: string
  dueDate: string
  buyerReference: string
  currency: string
  pos: string
  description: string
  qty: string
  unitPrice: string
  vat: string
  total: string
  netTotal: string
  taxTotal: string
  grossTotal: string
  amountDue: string
  payment: string
  notes: string
  downloadPdf: string
  downloadXml: string
  copyJson: string
  copiedJson: string
  copyFailed: string
  generatingPdf: string
  pdfReady: string
}

const COPY: Record<Locale, Copy> = {
  de: {
    dropTitle: 'XRechnung (.xml) oder ZUGFeRD (.pdf) hier ablegen',
    dropSub: '100 % lokal im Browser — keine Daten verlassen Ihr Gerät.',
    chooseFile: 'Datei wählen',
    loadDemo: 'Demo-XRechnung laden',
    parsing: 'E-Rechnung wird lokal gelesen …',
    ready: 'E-Rechnung erfolgreich gelesen.',
    noEmbeddedXml: 'In dieser PDF-Datei wurde keine eingebettete ZUGFeRD/Factur-X-XML-Datei gefunden.',
    failed: 'E-Rechnung konnte nicht gelesen werden.',
    seller: 'Rechnungssteller',
    buyer: 'Rechnungsempfänger',
    invoiceNumber: 'Rechnungsnr.',
    issueDate: 'Datum',
    dueDate: 'Fällig am',
    buyerReference: 'Leitweg-ID',
    currency: 'Währung',
    pos: 'Pos',
    description: 'Beschreibung',
    qty: 'Menge',
    unitPrice: 'Einzelpreis',
    vat: 'MwSt.',
    total: 'Gesamt',
    netTotal: 'Nettobetrag',
    taxTotal: 'MwSt. gesamt',
    grossTotal: 'Bruttobetrag',
    amountDue: 'Zahlbetrag',
    payment: 'Zahlungsinformationen',
    notes: 'Hinweise',
    downloadPdf: 'Lesbares A4-PDF herunterladen',
    downloadXml: 'Extrahiertes XML herunterladen',
    copyJson: 'JSON-Zusammenfassung kopieren',
    copiedJson: 'JSON-Zusammenfassung in die Zwischenablage kopiert.',
    copyFailed: 'Kopieren in die Zwischenablage fehlgeschlagen.',
    generatingPdf: 'A4-PDF wird erzeugt …',
    pdfReady: 'A4-PDF ist bereit zum Herunterladen.',
  },
  en: {
    dropTitle: 'Drop XRechnung (.xml) or ZUGFeRD (.pdf) here',
    dropSub: '100% local in your browser — no invoice data leaves your device.',
    chooseFile: 'Choose file',
    loadDemo: 'Load demo XRechnung',
    parsing: 'Parsing e-invoice locally…',
    ready: 'E-invoice parsed successfully.',
    noEmbeddedXml: 'No embedded ZUGFeRD / Factur-X XML was found in this PDF.',
    failed: 'Could not parse e-invoice.',
    seller: 'Seller',
    buyer: 'Buyer',
    invoiceNumber: 'Invoice #',
    issueDate: 'Issue date',
    dueDate: 'Due date',
    buyerReference: 'Buyer ref. (Leitweg-ID)',
    currency: 'Currency',
    pos: 'Pos',
    description: 'Description',
    qty: 'Qty',
    unitPrice: 'Unit price',
    vat: 'VAT',
    total: 'Total',
    netTotal: 'Net total',
    taxTotal: 'Tax total',
    grossTotal: 'Gross total',
    amountDue: 'Amount due',
    payment: 'Payment details',
    notes: 'Notes',
    downloadPdf: 'Download Readable A4 PDF',
    downloadXml: 'Download Extracted XML',
    copyJson: 'Copy JSON Summary',
    copiedJson: 'JSON summary copied to clipboard.',
    copyFailed: 'Could not copy to clipboard.',
    generatingPdf: 'Generating A4 PDF…',
    pdfReady: 'A4 PDF is ready to download.',
  },
}

function formatBadgeText(invoice: ParsedEInvoice): string {
  if (invoice.format === 'zugferd-pdf') return 'ZUGFeRD PDF'
  return invoice.syntax === 'UBL' ? 'XRechnung UBL' : 'XRechnung CII'
}

function buildPartyCard(title: string, party: EInvoiceParty, locale: Locale): HTMLElement {
  const card = document.createElement('div')
  card.className = 'card'

  const heading = document.createElement('div')
  heading.className = 'lbl'
  heading.textContent = title
  card.appendChild(heading)

  const name = document.createElement('strong')
  name.textContent = party.name
  card.appendChild(name)

  const lines: string[] = []
  if (party.street) lines.push(party.street)
  const cityLine = [party.postalCode, party.city].filter(Boolean).join(' ')
  if (cityLine) lines.push(cityLine)
  if (party.countryCode) lines.push(party.countryCode)
  if (party.vatId) lines.push(`${locale === 'de' ? 'USt-IdNr.' : 'VAT ID'}: ${party.vatId}`)
  if (party.taxNumber) lines.push(`${locale === 'de' ? 'Steuernr.' : 'Tax No.'}: ${party.taxNumber}`)
  if (party.email) lines.push(party.email)

  for (const line of lines) {
    const p = document.createElement('div')
    p.className = 'sub'
    p.textContent = line
    card.appendChild(p)
  }

  return card
}

export function mount({ root, locale }: ToolContext): () => void {
  const copy = COPY[locale]

  setTrustedMarkup(
    root,
    `<div class="panel">
      <div class="drop" id="er-drop" tabindex="0" role="button">
        <input type="file" id="er-file" accept=".xml,.pdf,application/xml,text/xml,application/pdf" hidden>
        <div class="dt">${copy.dropTitle}</div>
        <div class="ds">${copy.dropSub}</div>
        <div class="row">
          <button type="button" class="btn" id="er-choose">${copy.chooseFile}</button>
          <button type="button" class="btn sec" id="er-demo">${copy.loadDemo}</button>
        </div>
      </div>
      <div class="status" id="er-status"></div>
      <div id="er-preview" class="stack" hidden></div>
      <div id="er-actions" class="row" hidden>
        <button type="button" class="btn sec" id="er-copy-json">${copy.copyJson}</button>
      </div>
      <div class="results" id="er-results"></div>
    </div>`,
  )

  const dropZone = required<HTMLDivElement>(root, '#er-drop')
  const fileInput = required<HTMLInputElement>(root, '#er-file')
  const chooseBtn = required<HTMLButtonElement>(root, '#er-choose')
  const demoBtn = required<HTMLButtonElement>(root, '#er-demo')
  const statusEl = required<HTMLDivElement>(root, '#er-status')
  const previewEl = required<HTMLDivElement>(root, '#er-preview')
  const actionsEl = required<HTMLDivElement>(root, '#er-actions')
  const copyJsonBtn = required<HTMLButtonElement>(root, '#er-copy-json')
  const resultsEl = required<HTMLDivElement>(root, '#er-results')

  let activeInvoice: ParsedEInvoice | null = null
  let activeFileName = 'e-rechnung.xml'
  let disposed = false

  const renderPreview = (invoice: ParsedEInvoice): void => {
    previewEl.replaceChildren()
    previewEl.hidden = false
    actionsEl.hidden = false

    // Header row: Badge + Meta
    const headerCard = document.createElement('div')
    headerCard.className = 'card'

    const badge = document.createElement('span')
    badge.className = 'badge'
    badge.textContent = formatBadgeText(invoice)
    headerCard.appendChild(badge)

    const metaGrid = document.createElement('div')
    metaGrid.className = 'grid'
    const metaPairs: Array<[string, string]> = [
      [copy.invoiceNumber, invoice.invoiceNumber],
      [copy.issueDate, invoice.issueDate || '-'],
      ...(invoice.dueDate ? [[copy.dueDate, invoice.dueDate] as [string, string]] : []),
      ...(invoice.buyerReference ? [[copy.buyerReference, invoice.buyerReference] as [string, string]] : []),
      [copy.currency, invoice.currency],
    ]
    for (const [label, value] of metaPairs) {
      const cell = document.createElement('div')
      const lbl = document.createElement('div')
      lbl.className = 'lbl'
      lbl.textContent = label
      const val = document.createElement('div')
      val.textContent = value
      cell.append(lbl, val)
      metaGrid.appendChild(cell)
    }
    headerCard.appendChild(metaGrid)
    previewEl.appendChild(headerCard)

    // Parties
    const partyGrid = document.createElement('div')
    partyGrid.className = 'grid'
    partyGrid.append(
      buildPartyCard(copy.seller, invoice.seller, locale),
      buildPartyCard(copy.buyer, invoice.buyer, locale),
    )
    previewEl.appendChild(partyGrid)

    // Line items table
    if (invoice.lineItems.length > 0) {
      const tableWrap = document.createElement('div')
      tableWrap.className = 'table-wrap'
      const table = document.createElement('table')
      const thead = document.createElement('thead')
      const headRow = document.createElement('tr')
      for (const col of [copy.pos, copy.description, copy.qty, copy.unitPrice, copy.vat, copy.total]) {
        const th = document.createElement('th')
        th.textContent = col
        headRow.appendChild(th)
      }
      thead.appendChild(headRow)
      table.appendChild(thead)

      const tbody = document.createElement('tbody')
      for (const item of invoice.lineItems) {
        const tr = document.createElement('tr')
        const cells = [
          item.id,
          item.name,
          `${item.quantity}${item.unitCode ? ` ${item.unitCode}` : ''}`,
          formatMoney(item.unitPrice, invoice.currency, locale),
          item.taxRate !== undefined ? `${item.taxRate}%` : '-',
          formatMoney(item.lineTotal, invoice.currency, locale),
        ]
        for (const text of cells) {
          const td = document.createElement('td')
          td.textContent = text
          tr.appendChild(td)
        }
        tbody.appendChild(tr)
      }
      table.appendChild(tbody)
      tableWrap.appendChild(table)
      previewEl.appendChild(tableWrap)
    }

    // Totals card
    const totalsCard = document.createElement('div')
    totalsCard.className = 'card'
    const addTotalRow = (label: string, val: string, strong = false): void => {
      const row = document.createElement('div')
      row.className = 'row'
      const l = document.createElement(strong ? 'strong' : 'span')
      l.textContent = label
      const v = document.createElement(strong ? 'strong' : 'span')
      v.textContent = val
      row.append(l, v)
      totalsCard.appendChild(row)
    }
    addTotalRow(copy.netTotal, formatMoney(invoice.netTotal, invoice.currency, locale))
    for (const tax of invoice.taxes) {
      addTotalRow(`${copy.vat} ${tax.rate}%`, formatMoney(tax.taxAmount, invoice.currency, locale))
    }
    if (invoice.taxes.length === 0) {
      addTotalRow(copy.taxTotal, formatMoney(invoice.taxTotal, invoice.currency, locale))
    }
    addTotalRow(copy.grossTotal, formatMoney(invoice.grossTotal, invoice.currency, locale), true)
    if (invoice.duePayableAmount !== undefined && Math.abs(invoice.duePayableAmount - invoice.grossTotal) > 0.005) {
      addTotalRow(copy.amountDue, formatMoney(invoice.duePayableAmount, invoice.currency, locale), true)
    }
    previewEl.appendChild(totalsCard)

    // Payment & Notes
    if (invoice.payment.iban || invoice.payment.bic || invoice.payment.paymentTerms) {
      const payCard = document.createElement('div')
      payCard.className = 'card'
      const lbl = document.createElement('div')
      lbl.className = 'lbl'
      lbl.textContent = copy.payment
      payCard.appendChild(lbl)
      if (invoice.payment.iban) {
        const p = document.createElement('div')
        p.textContent = `IBAN: ${invoice.payment.iban}${invoice.payment.bic ? ` · BIC: ${invoice.payment.bic}` : ''}`
        payCard.appendChild(p)
      }
      if (invoice.payment.paymentTerms) {
        const p = document.createElement('div')
        p.className = 'sub'
        p.textContent = invoice.payment.paymentTerms
        payCard.appendChild(p)
      }
      previewEl.appendChild(payCard)
    }

    if (invoice.notes.length > 0) {
      const notesCard = document.createElement('div')
      notesCard.className = 'card'
      const lbl = document.createElement('div')
      lbl.className = 'lbl'
      lbl.textContent = copy.notes
      notesCard.appendChild(lbl)
      for (const note of invoice.notes) {
        const p = document.createElement('div')
        p.className = 'sub'
        p.textContent = note
        notesCard.appendChild(p)
      }
      previewEl.appendChild(notesCard)
    }
  }

  const processXml = async (xmlText: string, fileName: string, fromPdf: boolean): Promise<void> => {
    clearResults(resultsEl)
    setBusy(root, chooseBtn, true)
    setStatus(statusEl, copy.parsing)
    try {
      const parsed = parseEInvoiceXml(xmlText)
      if (fromPdf) parsed.format = 'zugferd-pdf'
      if (disposed) return

      activeInvoice = parsed
      activeFileName = fileName
      renderPreview(parsed)

      setStatus(statusEl, copy.generatingPdf)
      const pdf = await renderEInvoicePdf(parsed, locale)
      if (disposed) return

      const pdfName = replaceExtension(fileName, '.pdf')
      const pdfAnchor = createResultDownload(resultsEl, pdf, pdfName, {
        index: 0,
        label: `${copy.downloadPdf} (${fmtKB(pdf.size)})`,
      })

      const pdfBlock = document.createElement('div')
      pdfBlock.className = 'result-item'
      pdfBlock.appendChild(pdfAnchor)
      resultsEl.appendChild(pdfBlock)

      if (fromPdf) {
        const xmlBlob = new Blob([parsed.rawXml], { type: 'application/xml;charset=utf-8' })
        const xmlName = replaceExtension(fileName, '.xml')
        const xmlAnchor = createResultDownload(resultsEl, xmlBlob, xmlName, {
          index: 1,
          className: 'btn sec',
          label: `${copy.downloadXml} (${fmtKB(xmlBlob.size)})`,
        })
        const xmlBlock = document.createElement('div')
        xmlBlock.className = 'result-item'
        xmlBlock.appendChild(xmlAnchor)
        resultsEl.appendChild(xmlBlock)
      }

      resultsEl.classList.add('show')
      resultsEl.dataset.resultReady = 'true'
      setStatus(statusEl, copy.pdfReady)
    } catch (error) {
      const message = error instanceof Error ? error.message : copy.failed
      setStatus(statusEl, message, true)
    } finally {
      if (!disposed) setBusy(root, chooseBtn, false)
    }
  }

  const handleFile = async (file: File): Promise<void> => {
    clearResults(resultsEl)
    const lower = file.name.toLowerCase()
    if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
      setBusy(root, chooseBtn, true)
      setStatus(statusEl, copy.parsing)
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const xml = await extractEmbeddedXmlFromPdf(bytes)
        if (!xml) {
          setStatus(statusEl, copy.noEmbeddedXml, true)
          return
        }
        await processXml(xml, file.name, true)
      } catch (error) {
        setStatus(statusEl, error instanceof Error ? error.message : copy.failed, true)
      } finally {
        if (!disposed) setBusy(root, chooseBtn, false)
      }
      return
    }

    const text = await file.text()
    await processXml(text, file.name, false)
  }

  const onChooseClick = (e: Event): void => {
    e.stopPropagation()
    fileInput.click()
  }

  const onDropZoneClick = (): void => {
    fileInput.click()
  }

  const onFileChange = (): void => {
    const file = fileInput.files?.[0]
    if (file) void handleFile(file)
    fileInput.value = ''
  }

  const onDragOver = (e: DragEvent): void => {
    e.preventDefault()
    dropZone.classList.add('dragover')
  }

  const onDragLeave = (): void => {
    dropZone.classList.remove('dragover')
  }

  const onDrop = (e: DragEvent): void => {
    e.preventDefault()
    dropZone.classList.remove('dragover')
    const file = e.dataTransfer?.files?.[0]
    if (file) void handleFile(file)
  }

  const onDemoClick = (e: Event): void => {
    e.stopPropagation()
    void processXml(DEMO_XRECHNUNG_CII_XML, 'demo-xrechnung.xml', false)
  }

  const onCopyJson = async (): Promise<void> => {
    if (!activeInvoice) return
    try {
      const summary = {
        format: activeInvoice.format,
        syntax: activeInvoice.syntax,
        invoiceNumber: activeInvoice.invoiceNumber,
        issueDate: activeInvoice.issueDate,
        dueDate: activeInvoice.dueDate,
        currency: activeInvoice.currency,
        buyerReference: activeInvoice.buyerReference,
        seller: activeInvoice.seller,
        buyer: activeInvoice.buyer,
        lineItems: activeInvoice.lineItems,
        taxes: activeInvoice.taxes,
        netTotal: activeInvoice.netTotal,
        taxTotal: activeInvoice.taxTotal,
        grossTotal: activeInvoice.grossTotal,
        duePayableAmount: activeInvoice.duePayableAmount,
        payment: activeInvoice.payment,
        sourceFile: activeFileName,
      }
      await navigator.clipboard.writeText(JSON.stringify(summary, null, 2))
      setStatus(statusEl, copy.copiedJson)
    } catch {
      setStatus(statusEl, copy.copyFailed, true)
    }
  }

  chooseBtn.addEventListener('click', onChooseClick)
  dropZone.addEventListener('click', onDropZoneClick)
  fileInput.addEventListener('change', onFileChange)
  dropZone.addEventListener('dragover', onDragOver)
  dropZone.addEventListener('dragleave', onDragLeave)
  dropZone.addEventListener('drop', onDrop)
  demoBtn.addEventListener('click', onDemoClick)
  copyJsonBtn.addEventListener('click', onCopyJson)

  return () => {
    disposed = true
    clearResults(resultsEl)
    chooseBtn.removeEventListener('click', onChooseClick)
    dropZone.removeEventListener('click', onDropZoneClick)
    fileInput.removeEventListener('change', onFileChange)
    dropZone.removeEventListener('dragover', onDragOver)
    dropZone.removeEventListener('dragleave', onDragLeave)
    dropZone.removeEventListener('drop', onDrop)
    demoBtn.removeEventListener('click', onDemoClick)
    copyJsonBtn.removeEventListener('click', onCopyJson)
  }
}

export default { mount }

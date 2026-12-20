import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import { loadPdf } from '../utils/pdfjs'
import { pdfPageSheetName, pdfPreviewGrid, pdfSelectedPages, pdfTextItemsToRows, pdfXlsxFilename } from '../utils/pdf-xlsx'

type XlsxModule = typeof import('xlsx')

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'PDF with simple tables',
    notice: 'Text and simple rows are transferred. Complex layouts, merged cells, images and formatting are not reproduced faithfully. Scanned PDFs need OCR first.',
    action: 'Create Excel file',
    reading: 'Reading PDF …',
    page: 'Detecting rows on page',
    writing: 'Creating Excel file …',
    ready: 'Excel file created locally.',
    empty: 'No extractable text was found. A scanned PDF needs OCR first.',
    encrypted: 'The PDF is password-protected. Remove the password first.',
    failed: 'The PDF could not be converted.',
    memory: 'The browser does not have enough free memory for this PDF.',
    previewPage: 'Preview page',
    include: 'Export this page',
    all: 'All pages',
    none: 'No pages',
    prev: 'Previous',
    next: 'Next',
    columns: 'columns',
    rows: 'rows',
    more: (n: number) => `… ${n} more rows`,
    noRows: 'No text rows detected on this page.',
    selected: (n: number, total: number) => `${n} of ${total} pages selected`,
    noneSelected: 'Select at least one page.',
    thumbLabel: 'Page preview',
  } : {
    choose: 'PDF auswählen',
    drop: 'PDF mit einfachen Tabellen',
    notice: 'Text und einfache Zeilen werden übernommen. Komplexe Layouts, verbundene Zellen, Bilder und Formatierungen bleiben nicht originalgetreu. Gescannte PDFs brauchen zuerst OCR.',
    action: 'Excel-Datei erstellen',
    reading: 'Lese PDF …',
    page: 'Erkenne Zeilen auf Seite',
    writing: 'Erstelle Excel-Datei …',
    ready: 'Excel-Datei lokal erstellt.',
    empty: 'Kein extrahierbarer Text gefunden. Eine gescannte PDF braucht zuerst OCR.',
    encrypted: 'Die PDF ist passwortgeschützt. Bitte zuerst das Passwort entfernen.',
    failed: 'Die PDF konnte nicht umgewandelt werden.',
    memory: 'Der Browser hat nicht genug freien Speicher für diese PDF.',
    previewPage: 'Vorschau Seite',
    include: 'Diese Seite exportieren',
    all: 'Alle Seiten',
    none: 'Keine Seite',
    prev: 'Zurück',
    next: 'Weiter',
    columns: 'Spalten',
    rows: 'Zeilen',
    more: (n: number) => `… ${n} weitere Zeilen`,
    noRows: 'Auf dieser Seite wurden keine Textzeilen erkannt.',
    selected: (n: number, total: number) => `${n} von ${total} Seiten ausgewählt`,
    noneSelected: 'Bitte mindestens eine Seite auswählen.',
    thumbLabel: 'Seitenvorschau',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfxlsx-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfxlsx-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfxlsx-list"></div>
    <p class="license-note">${copy.notice}</p>
    <div class="pdfxlsx-preview" id="pdfxlsx-preview" hidden>
      <div class="btn-row">
        <button class="btn secondary" id="pdfxlsx-prev" type="button">${copy.prev}</button>
        <label>${copy.previewPage} <input id="pdfxlsx-pageno" type="number" min="1" value="1" inputmode="numeric"></label>
        <button class="btn secondary" id="pdfxlsx-next" type="button">${copy.next}</button>
        <label><input id="pdfxlsx-include" type="checkbox" checked> ${copy.include}</label>
        <button class="btn secondary" id="pdfxlsx-all" type="button">${copy.all}</button>
        <button class="btn secondary" id="pdfxlsx-none" type="button">${copy.none}</button>
      </div>
      <div class="status" id="pdfxlsx-count" aria-live="polite"></div>
      <canvas id="pdfxlsx-thumb" role="img" aria-label="${copy.thumbLabel}"></canvas>
      <div id="pdfxlsx-table"></div>
    </div>
    <div class="btn-row"><button class="btn" id="pdfxlsx-go" type="button" disabled>${copy.action}</button></div>
    <div class="status" id="pdfxlsx-status" role="status"></div>
    <div class="result" id="pdfxlsx-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#pdfxlsx-file')
  const list = required<HTMLElement>(root, '#pdfxlsx-list')
  const button = required<HTMLButtonElement>(root, '#pdfxlsx-go')
  const status = required<HTMLElement>(root, '#pdfxlsx-status')
  const result = required<HTMLElement>(root, '#pdfxlsx-result')
  const preview = required<HTMLElement>(root, '#pdfxlsx-preview')
  const prevButton = required<HTMLButtonElement>(root, '#pdfxlsx-prev')
  const nextButton = required<HTMLButtonElement>(root, '#pdfxlsx-next')
  const allButton = required<HTMLButtonElement>(root, '#pdfxlsx-all')
  const noneButton = required<HTMLButtonElement>(root, '#pdfxlsx-none')
  const pageInput = required<HTMLInputElement>(root, '#pdfxlsx-pageno')
  const includeBox = required<HTMLInputElement>(root, '#pdfxlsx-include')
  const count = required<HTMLElement>(root, '#pdfxlsx-count')
  const thumb = required<HTMLCanvasElement>(root, '#pdfxlsx-thumb')
  const tableHost = required<HTMLElement>(root, '#pdfxlsx-table')
  thumb.style.cssText = 'max-width:100%;height:auto;border:1px solid #ccc'
  tableHost.style.cssText = 'overflow:auto;max-height:22rem'

  let file: File | null = null
  let disposed = false
  let operation = 0
  let pdf: PDFDocumentProxy | null = null
  let current = 1
  let renderTask: { cancel: () => void } | null = null
  const selected = new Set<number>()
  const rowCache = new Map<number, string[][]>()

  async function closePdf(): Promise<void> {
    renderTask?.cancel()
    renderTask = null
    const old = pdf
    pdf = null
    rowCache.clear()
    selected.clear()
    preview.hidden = true
    tableHost.replaceChildren()
    if (old) await old.destroy().catch(() => undefined)
  }

  async function rowsFor(page: PDFPageProxy, pageNumber: number): Promise<string[][]> {
    const cached = rowCache.get(pageNumber)
    if (cached) return cached
    const content = await page.getTextContent()
    const rows = pdfTextItemsToRows(content.items)
    rowCache.set(pageNumber, rows)
    return rows
  }

  function updateCount(): void {
    const total = pdf?.numPages ?? 0
    count.textContent = copy.selected(selected.size, total)
    button.disabled = !file || selected.size === 0
    includeBox.checked = selected.has(current)
  }

  async function showPage(pageNumber: number): Promise<void> {
    const document_ = pdf
    if (!document_) return
    const token = operation
    current = Math.min(document_.numPages, Math.max(1, Math.trunc(pageNumber) || 1))
    pageInput.value = String(current)
    pageInput.max = String(document_.numPages)
    updateCount()
    renderTask?.cancel()
    renderTask = null
    try {
      const page = await document_.getPage(current)
      if (disposed || token !== operation || pdf !== document_) return
      try {
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(1.2, 360 / base.width)
        const viewport = page.getViewport({ scale })
        thumb.width = Math.max(1, Math.round(viewport.width))
        thumb.height = Math.max(1, Math.round(viewport.height))
        const context = thumb.getContext('2d', { alpha: false })
        if (context) {
          const task = page.render({ canvas: thumb, canvasContext: context, viewport, background: '#FFFFFF' })
          renderTask = task
          await task.promise.catch(() => undefined)
          renderTask = null
        }
        const rows = await rowsFor(page, current)
        if (disposed || token !== operation || pdf !== document_) return
        renderTablePreview(rows)
      } finally {
        page.cleanup()
      }
    } catch {
      // Preview is best effort; export still works.
    }
  }

  function renderTablePreview(rows: string[][]): void {
    tableHost.replaceChildren()
    const grid = pdfPreviewGrid(rows)
    if (!grid.cells.length) {
      const note = document.createElement('p')
      note.className = 'license-note'
      note.textContent = copy.noRows
      tableHost.append(note)
      return
    }
    const caption = document.createElement('p')
    caption.className = 'license-note'
    caption.textContent = `${rows.length} ${copy.rows} · ${grid.columns} ${copy.columns}`
    const table = document.createElement('table')
    const body = document.createElement('tbody')
    for (const row of grid.cells) {
      const tr = document.createElement('tr')
      for (const value of row) {
        const td = document.createElement('td')
        td.textContent = value
        td.style.cssText = 'border:1px solid #ccc;padding:2px 6px;white-space:nowrap'
        tr.append(td)
      }
      body.append(tr)
    }
    table.append(body)
    tableHost.append(caption, table)
    if (grid.truncated) {
      const more = document.createElement('p')
      more.className = 'license-note'
      more.textContent = copy.more(grid.truncated)
      tableHost.append(more)
    }
  }

  input.addEventListener('change', async () => {
    const token = ++operation
    file = input.files?.[0] ?? null
    renderFileList(list, file ? [file] : [])
    clearResults(result)
    setStatus(status, '')
    button.disabled = true
    await closePdf()
    if (!file) return
    try {
      setStatus(status, copy.reading)
      const loaded = await loadPdf(await file.arrayBuffer())
      if (disposed || token !== operation) {
        await loaded.destroy().catch(() => undefined)
        return
      }
      pdf = loaded
      for (let index = 1; index <= loaded.numPages; index += 1) selected.add(index)
      preview.hidden = false
      setStatus(status, '')
      await showPage(1)
    } catch (error) {
      if (disposed || token !== operation) return
      setStatus(status, isPasswordError(error) ? copy.encrypted : isMemoryError(error) ? copy.memory : copy.failed, true)
    }
  })

  prevButton.addEventListener('click', () => void showPage(current - 1))
  nextButton.addEventListener('click', () => void showPage(current + 1))
  pageInput.addEventListener('change', () => void showPage(Number(pageInput.value)))
  includeBox.addEventListener('change', () => {
    if (includeBox.checked) selected.add(current)
    else selected.delete(current)
    updateCount()
  })
  allButton.addEventListener('click', () => {
    for (let index = 1; index <= (pdf?.numPages ?? 0); index += 1) selected.add(index)
    updateCount()
  })
  noneButton.addEventListener('click', () => {
    selected.clear()
    updateCount()
  })

  button.addEventListener('click', async () => {
    const document_ = pdf
    if (!file || !document_) return
    const source = file
    const token = ++operation
    const pageNumbers = pdfSelectedPages(selected, document_.numPages)
    if (!pageNumbers.length) {
      setStatus(status, copy.noneSelected, true)
      return
    }
    setBusy(root, button, true)
    input.disabled = true
    clearResults(result)

    try {
      const pages: string[][][] = []
      const names: number[] = []
      let textCells = 0
      for (const pageNumber of pageNumbers) {
        if (disposed || token !== operation) return
        setStatus(status, `${copy.page} ${pageNumber} ${english ? 'of' : 'von'} ${document_.numPages} …`)
        const page = await document_.getPage(pageNumber)
        try {
          const rows = await rowsFor(page, pageNumber)
          pages.push(rows)
          names.push(pageNumber)
          textCells += rows.reduce((total, row) => total + row.filter(Boolean).length, 0)
        } finally {
          page.cleanup()
        }
        await nextTask()
      }

      if (!textCells) throw new NoPdfTextError()
      setStatus(status, copy.writing)
      const xlsx = await import('xlsx')
      if (disposed || token !== operation) return
      const blob = createWorkbookBlob(xlsx, pages, english, names)
      renderResults(result, [{ blob, name: pdfXlsxFilename(source.name, english), description: `XLSX · ${fmtKB(blob.size)} · ${pages.length} ${english ? 'worksheets' : 'Tabellenblätter'}` }])
      setStatus(status, copy.ready)
    } catch (error) {
      if (disposed || token !== operation) return
      if (error instanceof NoPdfTextError) setStatus(status, copy.empty, true)
      else if (isPasswordError(error)) setStatus(status, copy.encrypted, true)
      else if (isMemoryError(error)) setStatus(status, copy.memory, true)
      else setStatus(status, copy.failed, true)
    } finally {
      if (!disposed) {
        setBusy(root, button, false)
        input.disabled = false
        updateCount()
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    file = null
    void closePdf()
    root.removeAttribute('aria-busy')
  }
}

function createWorkbookBlob(xlsx: XlsxModule, pages: readonly string[][][], english: boolean, pageNumbers: readonly number[]): Blob {
  const workbook = xlsx.utils.book_new()
  pages.forEach((rows, index) => {
    const worksheet = xlsx.utils.aoa_to_sheet(rows.length ? rows : [['']])
    const widths = columnWidths(rows)
    if (widths.length) worksheet['!cols'] = widths.map((width) => ({ wch: width }))
    xlsx.utils.book_append_sheet(workbook, worksheet, pdfPageSheetName(pageNumbers[index] ?? index + 1, english))
  })
  const bytes = xlsx.write(workbook, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

function columnWidths(rows: readonly string[][]): number[] {
  const widths: number[] = []
  for (const row of rows.slice(0, 200)) {
    row.forEach((cell, index) => {
      widths[index] = Math.min(48, Math.max(widths[index] ?? 8, cell.length + 2))
    })
  }
  return widths
}

function isPasswordError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'PasswordException' || /password/i.test(error.message))
}

function isMemoryError(error: unknown): boolean {
  return error instanceof RangeError || (error instanceof Error && /memory|allocation|array buffer/i.test(error.message))
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

class NoPdfTextError extends Error {}

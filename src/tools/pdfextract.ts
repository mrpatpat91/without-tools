import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { pdfBlob } from '../utils/pdf'
import { PdfWorkerError, runPdfWorker } from '../utils/pdf-worker'
import { pagesToRangeText, rangeTextToPages } from '../utils/pdf-ranges'
import { renderPageThumbs } from '../utils/pdfpolish-thumbs'
import type { PageThumbs } from '../utils/pdfpolish-thumbs'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'One PDF',
    pages: 'Pages',
    page: 'Page',
    thumbs: 'Click pages to select or deselect them',
    hint: 'For example 1-3, 5, or click the page previews. Repeated pages are included once in their original order.',
    action: 'Extract pages',
    reading: 'Reading PDF …',
    writing: 'Creating PDF …',
    ready: 'Pages extracted.',
    count: (value: number) => `${value} ${value === 1 ? 'page' : 'pages'}`,
    empty: 'Enter at least one page or range.',
    invalidFormat: 'Use page numbers and ranges separated by commas, for example 1-3, 5.',
    invalidPage: 'Page numbers must be whole numbers starting at 1.',
    reversed: 'The first page of a range must not be after its last page.',
    bounds: (count: number) => `This PDF has ${count} ${count === 1 ? 'page' : 'pages'}. Enter pages from 1 to ${count}.`,
    noPages: 'The PDF contains no pages.',
    encrypted: 'Encrypted PDFs are not supported.',
    failed: 'The PDF could not be read or saved.',
    suffix: '-extracted-pages.pdf',
  } : {
    choose: 'PDF auswählen',
    drop: 'Eine PDF-Datei',
    pages: 'Seiten',
    page: 'Seite',
    thumbs: 'Seiten anklicken, um sie an- oder abzuwählen',
    hint: 'Zum Beispiel 1-3, 5, oder die Seitenvorschauen anklicken. Wiederholte Seiten werden einmal in ihrer ursprünglichen Reihenfolge übernommen.',
    action: 'Seiten extrahieren',
    reading: 'Lese PDF …',
    writing: 'Erstelle PDF …',
    ready: 'Seiten extrahiert.',
    count: (value: number) => `${value} ${value === 1 ? 'Seite' : 'Seiten'}`,
    empty: 'Mindestens eine Seite oder einen Bereich eingeben.',
    invalidFormat: 'Seitenzahlen und Bereiche mit Kommas trennen, zum Beispiel 1-3, 5.',
    invalidPage: 'Seitenzahlen müssen ganze Zahlen ab 1 sein.',
    reversed: 'Die erste Seite eines Bereichs darf nicht hinter der letzten liegen.',
    bounds: (count: number) => `Diese PDF hat ${count} ${count === 1 ? 'Seite' : 'Seiten'}. Bitte Seiten von 1 bis ${count} eingeben.`,
    noPages: 'Die PDF enthält keine Seiten.',
    encrypted: 'Verschlüsselte PDFs werden nicht unterstützt.',
    failed: 'Die PDF konnte nicht gelesen oder gespeichert werden.',
    suffix: '-seiten-auszug.pdf',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfextract-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfextract-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfextract-list"></div>
    <p class="license-note" id="pdfextract-count" aria-live="polite"></p>
    <div id="pdfextract-thumbs" role="group" aria-label="${copy.thumbs}"></div>
    <div class="frow">
      <label class="fl" for="pdfextract-pages">${copy.pages}</label>
      <input id="pdfextract-pages" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="1-3, 5" aria-describedby="pdfextract-hint">
      <p class="pdfextract-hint" id="pdfextract-hint">${copy.hint}</p>
    </div>
    <div class="btn-row"><button class="btn" id="pdfextract-go" type="button" disabled>${copy.action}</button></div>
    <div class="status" id="pdfextract-status" role="status"></div>
    <div class="result" id="pdfextract-result"></div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#pdfextract-file')
  const fileList = required<HTMLElement>(root, '#pdfextract-list')
  const pagesInput = required<HTMLInputElement>(root, '#pdfextract-pages')
  const pageCount = required<HTMLElement>(root, '#pdfextract-count')
  const thumbHost = required<HTMLElement>(root, '#pdfextract-thumbs')
  const button = required<HTMLButtonElement>(root, '#pdfextract-go')
  const status = required<HTMLElement>(root, '#pdfextract-status')
  const result = required<HTMLElement>(root, '#pdfextract-result')
  let file: File | null = null
  let busy = false
  let disposed = false
  let operation = 0
  let activeController: AbortController | null = null

  let thumbs: PageThumbs | null = null
  let thumbsToken = 0

  function updateControls(): void {
    button.disabled = busy || !file || !pagesInput.value.trim()
  }

  function invalidateResult(): void {
    activeController?.abort()
    activeController = null
    operation += 1
    clearResults(result)
    setStatus(status, '')
    updateControls()
  }

  function syncThumbsFromText(): void {
    if (!thumbs) return
    const parsed = rangeTextToPages(pagesInput.value, thumbs.pageCount)
    if (parsed) thumbs.setSelected(parsed)
  }

  function teardownThumbs(): void {
    thumbsToken += 1
    thumbs?.destroy()
    thumbs = null
    thumbHost.replaceChildren()
    pageCount.textContent = ''
  }

  fileInput.addEventListener('change', async () => {
    file = fileInput.files?.[0] ?? null
    renderFileList(fileList, file ? [file] : [])
    invalidateResult()
    teardownThumbs()
    if (!file) return
    const token = thumbsToken
    try {
      const bytes = await file.arrayBuffer()
      if (disposed || token !== thumbsToken) return
      const created = await renderPageThumbs(thumbHost, bytes, {
        selectable: true,
        label: (page) => `${copy.page} ${page}`,
        isCancelled: () => disposed || token !== thumbsToken,
        onToggle: (page) => {
          if (busy || !thumbs) return
          const current = rangeTextToPages(pagesInput.value, thumbs.pageCount) ?? new Set<number>()
          if (current.has(page)) current.delete(page)
          else current.add(page)
          pagesInput.value = pagesToRangeText(current)
          thumbs.setSelected(current)
          invalidateResult()
        },
      })
      if (disposed || token !== thumbsToken) {
        created.destroy()
        return
      }
      thumbs = created
      pageCount.textContent = copy.count(created.pageCount)
      syncThumbsFromText()
    } catch {
      // Preview is optional: typing a range still works.
    }
  })
  pagesInput.addEventListener('input', () => {
    invalidateResult()
    syncThumbsFromText()
  })

  button.addEventListener('click', async () => {
    if (!file || busy) return
    const sourceFile = file
    const rangeValue = pagesInput.value
    const currentOperation = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    busy = true
    setBusy(root, button, true)
    fileInput.disabled = true
    pagesInput.disabled = true
    clearResults(result)

    try {
      setStatus(status, copy.reading)
      const input = await sourceFile.arrayBuffer()
      if (controller.signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
      if (disposed || currentOperation !== operation) return

      setStatus(status, copy.writing)
      const output = await runPdfWorker({
        operation: 'extract',
        input,
        options: { range: rangeValue },
      }, { signal: controller.signal })
      const blob = pdfBlob(new Uint8Array(output.data))
      if (disposed || currentOperation !== operation) return

      renderResults(result, [{
        blob,
        name: replaceExtension(sourceFile.name, copy.suffix),
        description: `${copy.count(output.pageCount)} · ${fmtKB(blob.size)}`,
      }])
      setStatus(status, `${copy.ready} ${copy.count(output.pageCount)}.`)
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      if (!controller.signal.aborted) setStatus(status, errorMessage(error, copy), true)
    } finally {
      if (activeController === controller) activeController = null
      busy = false
      if (!disposed) {
        setBusy(root, button, false)
        fileInput.disabled = false
        pagesInput.disabled = false
        updateControls()
      }
    }
  })

  return () => {
    disposed = true
    teardownThumbs()
    activeController?.abort()
    activeController = null
    operation += 1
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function errorMessage(
  error: unknown,
  copy: {
    empty: string
    invalidFormat: string
    invalidPage: string
    reversed: string
    bounds: (count: number) => string
    noPages: string
    encrypted: string
    failed: string
  },
): string {
  if (!(error instanceof PdfWorkerError)) return copy.failed
  if (error.code === 'encrypted-pdf') return copy.encrypted
  if (error.code === 'range-empty') return copy.empty
  if (error.code === 'range-invalid-format') return copy.invalidFormat
  if (error.code === 'range-invalid-page') return copy.invalidPage
  if (error.code === 'range-reversed') return copy.reversed
  if (error.code === 'empty-pdf') return copy.noPages
  if (error.code === 'range-out-of-bounds' && error.details?.pageCount) return copy.bounds(error.details.pageCount)
  return copy.failed
}

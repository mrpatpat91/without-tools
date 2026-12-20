import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { createZipBundleResult } from '../utils/zip-bundle'
import type { DownloadResult } from '../utils/files'
import { canvasBlob, releaseCanvas } from '../utils/image'
import { calculatePdfImageScale, pdfPageImageName } from '../utils/pdf-images'
import { parsePdfPageRanges, pdfPageIndicesInSourceOrder } from '../utils/pdf-ranges'
import type { PdfImageFormat, PdfImageScalePlan } from '../utils/pdf-images'
import { loadPdf } from '../utils/pdfjs'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'each page becomes one image',
    format: 'Format',
    resolution: 'Resolution',
    export: 'Create images',
    note: 'Pages are rendered locally and offered as individual downloads, plus a ZIP file with all images when there are several.',
    pages: 'Pages (optional)',
    pagesPlaceholder: 'all, or e.g. 1-3, 5',
    badRange: (count: number) => `Invalid page range. This PDF has ${count} ${count === 1 ? 'page' : 'pages'}; use e.g. 1-3, 5.`,
    unsupported: 'Choose a PDF file.',
    opening: 'Opening PDF locally …',
    progress: (page: number, total: number) => `Rendering page ${page} of ${total} …`,
    ready: (count: number) => `${count} page images created locally.`,
    limited: ' Very large pages were reduced to the browser-safe canvas size.',
    failed: 'The PDF could not be opened or rendered.',
  } : {
    choose: 'PDF auswählen',
    drop: 'jede Seite wird ein Bild',
    format: 'Format',
    resolution: 'Auflösung',
    export: 'Bilder erstellen',
    note: 'Seiten werden lokal gerendert und einzeln zum Herunterladen angeboten, bei mehreren Bildern zusätzlich als ZIP-Datei.',
    pages: 'Seiten (optional)',
    pagesPlaceholder: 'alle, oder z. B. 1-3, 5',
    badRange: (count: number) => `Ungültiger Seitenbereich. Diese PDF hat ${count} ${count === 1 ? 'Seite' : 'Seiten'}; bitte z. B. 1-3, 5 eingeben.`,
    unsupported: 'Bitte eine PDF-Datei auswählen.',
    opening: 'PDF wird lokal geöffnet …',
    progress: (page: number, total: number) => `Rendere Seite ${page} von ${total} …`,
    ready: (count: number) => `${count} Seitenbilder lokal erstellt.`,
    limited: ' Sehr große Seiten wurden auf eine browsersichere Canvas-Größe verkleinert.',
    failed: 'Die PDF konnte nicht geöffnet oder gerendert werden.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfimages-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfimages-file" type="file" accept="application/pdf,.pdf">
    <div class="row">
      <label class="lbl" for="pdfimages-format">${copy.format}</label>
      <select id="pdfimages-format">
        <option value="jpg">JPG</option>
        <option value="png">PNG</option>
      </select>
      <label class="lbl" for="pdfimages-dpi">${copy.resolution}</label>
      <select id="pdfimages-dpi">
        <option value="96">96 dpi</option>
        <option value="150" selected>150 dpi</option>
        <option value="300">300 dpi</option>
      </select>
    </div>
    <div class="frow">
      <label class="fl" for="pdfimages-range">${copy.pages}</label>
      <input id="pdfimages-range" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${copy.pagesPlaceholder}">
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="filelist" id="pdfimages-list"></div>
    <div class="btn-row"><button class="btn" id="pdfimages-go" type="button" disabled>${copy.export}</button></div>
    <div class="status" id="pdfimages-status" role="status" aria-live="polite"></div>
    <div class="result" id="pdfimages-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#pdfimages-file')
  const formatSelect = required<HTMLSelectElement>(root, '#pdfimages-format')
  const dpiSelect = required<HTMLSelectElement>(root, '#pdfimages-dpi')
  const rangeInput = required<HTMLInputElement>(root, '#pdfimages-range')
  const list = required<HTMLElement>(root, '#pdfimages-list')
  const button = required<HTMLButtonElement>(root, '#pdfimages-go')
  const status = required<HTMLElement>(root, '#pdfimages-status')
  const result = required<HTMLElement>(root, '#pdfimages-result')

  let file: File | null = null
  let disposed = false
  let operation = 0
  let activeRenderTask: RenderTask | null = null

  input.addEventListener('change', () => {
    const selected = input.files?.[0] ?? null
    file = selected && isPdfFile(selected) ? selected : null
    renderFileList(list, file ? [file] : [])
    clearResults(result)
    button.disabled = !file
    setStatus(status, selected && !file ? copy.unsupported : '')
  })

  button.addEventListener('click', async () => {
    if (!file || disposed) return
    const source = file
    const format: PdfImageFormat = formatSelect.value === 'png' ? 'png' : 'jpg'
    const dpi = Number.parseInt(dpiSelect.value, 10)
    const rangeValue = rangeInput.value
    const currentOperation = ++operation
    const outputs: DownloadResult[] = []
    let pdf: PDFDocumentProxy | null = null
    let limited = false

    setBusy(root, button, true)
    input.disabled = true
    formatSelect.disabled = true
    dpiSelect.disabled = true
    rangeInput.disabled = true
    clearResults(result)
    setStatus(status, copy.opening)

    try {
      pdf = await loadPdf(await source.arrayBuffer())
      if (!pdf.numPages) throw new Error(copy.failed)
      let pageNumbers: number[]
      if (rangeValue.trim()) {
        try {
          pageNumbers = pdfPageIndicesInSourceOrder(parsePdfPageRanges(rangeValue, pdf.numPages)).map((index) => index + 1)
        } catch {
          setStatus(status, copy.badRange(pdf.numPages), true)
          return
        }
      } else pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1)

      for (let position = 0; position < pageNumbers.length; position += 1) {
        const pageNumber = pageNumbers[position]
        if (disposed || currentOperation !== operation) return
        setStatus(status, copy.progress(position + 1, pageNumbers.length))
        const page = await pdf.getPage(pageNumber)
        let canvas: HTMLCanvasElement | null = null
        try {
          const base = page.getViewport({ scale: 1 })
          const plan = calculatePdfImageScale(base.width, base.height, dpi)
          limited ||= plan.limited
          canvas = await renderPage(page, plan, (task) => { activeRenderTask = task })
          const blob = await canvasBlob(canvas, format === 'png' ? 'image/png' : 'image/jpeg', format === 'jpg' ? .92 : undefined)
          outputs.push({
            blob,
            name: pdfPageImageName(source.name, pageNumber, pdf.numPages, format, english ? 'page' : 'seite'),
            description: `${format.toUpperCase()} · ${plan.width} × ${plan.height} px · ${fmtKB(blob.size)}`,
          })
        } finally {
          activeRenderTask = null
          releaseCanvas(canvas)
          page.cleanup()
        }
        await yieldToBrowser()
      }

      if (disposed || currentOperation !== operation) return
      const bundle = await createZipBundleResult(
        outputs,
        replaceExtension(source.name, english ? '-pages.zip' : '-seiten.zip'),
        locale,
      )
      if (disposed || currentOperation !== operation) return
      renderResults(result, bundle ? [bundle, ...outputs] : outputs)
      setStatus(status, `${copy.ready(outputs.length)}${limited ? copy.limited : ''}`)
    } catch {
      if (!disposed && currentOperation === operation) {
        setStatus(status, copy.failed, true)
      }
    } finally {
      if (pdf) await pdf.destroy().catch(() => undefined)
      if (!disposed && currentOperation === operation) {
        setBusy(root, button, false)
        input.disabled = false
        formatSelect.disabled = false
        dpiSelect.disabled = false
        rangeInput.disabled = false
        button.disabled = !file
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    activeRenderTask?.cancel()
    activeRenderTask = null
    clearResults(result)
  }
}

async function renderPage(
  page: PDFPageProxy,
  plan: PdfImageScalePlan,
  setActiveTask: (task: RenderTask | null) => void,
): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale: plan.scale })
  const canvas = document.createElement('canvas')
  canvas.width = plan.width
  canvas.height = plan.height
  const context = canvas.getContext('2d')
  if (!context) {
    releaseCanvas(canvas)
    throw new Error('Canvas is unavailable.')
  }

  const task = page.render({ canvas, canvasContext: context, viewport, background: '#FFFFFF' })
  setActiveTask(task)
  try {
    await task.promise
    return canvas
  } catch (error) {
    releaseCanvas(canvas)
    throw error
  } finally {
    setActiveTask(null)
  }
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

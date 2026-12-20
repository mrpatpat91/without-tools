import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import { canvasBlob, releaseCanvas } from '../utils/image'
import { calculatePdfImageScale } from '../utils/pdf-images'
import { pdfBlob } from '../utils/pdf'
import {
  PDFA_JPEG_QUALITY,
  PDFA_PREPARATION_DPI,
  PDFA_TARGET,
  addPdfaInvisibleText,
  addPdfaRasterPage,
  embedPdfaTextFont,
  createPdfaPreparationDocument,
  preparedPdfFilename,
} from '../utils/pdfa'
import { AnnotationMode, loadPdf } from '../utils/pdfjs'
import rgbProfileUrl from '../vendor/icc/sRGB2014.icc?inline'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  setTrustedMarkup(root, `
    <label class="drop" for="pdfa-file"><b>${english ? 'Choose PDF' : 'PDF auswählen'}</b>${english ? 'Prepare a static PDF/A-2b version locally (not externally validated)' : 'Statische PDF/A-2b-Fassung lokal vorbereiten (nicht extern validiert)'}</label>
    <input class="visually-hidden" id="pdfa-file" type="file" accept="application/pdf,.pdf">
    <p class="license-note"><b>${english ? 'Prepared, not validated.' : 'Vorbereitet, nicht validiert.'}</b> ${english
      ? `The result receives ${PDFA_TARGET} identification and a local sRGB output profile. Standard conformance cannot be guaranteed without an external PDF/A validator.`
      : `Das Ergebnis erhält eine ${PDFA_TARGET}-Kennzeichnung und ein lokales sRGB-Ausgabeprofil. Ohne externen PDF/A-Validator kann keine Normkonformität garantiert werden.`}</p>
    <p class="license-note">${english
      ? 'Every page is rebuilt as a static image with an invisible text layer, so search and copy keep working (characters outside the bundled font are skipped). Links, forms, attachments and layers are removed. Printable visible annotations are flattened where PDF.js renders them; existing digital signatures become invalid.'
      : 'Jede Seite wird als statisches Bild mit unsichtbarer Textebene neu aufgebaut, sodass Suchen und Kopieren erhalten bleiben (Zeichen außerhalb der mitgelieferten Schrift entfallen). Links, Formulare, Anhänge und Ebenen entfallen. Druckbare sichtbare Anmerkungen werden eingebrannt, soweit PDF.js sie rendert; bestehende digitale Signaturen werden ungültig.'}</p>
    <p class="license-note">${english
      ? 'Limit: 150 MB. Pages are processed one at a time, but complex PDFs can still exceed this device’s memory. Compare the result visually.'
      : 'Grenze: 150 MB. Seiten werden nacheinander verarbeitet, trotzdem können komplexe PDFs den Gerätespeicher überfordern. Ergebnis visuell vergleichen.'}</p>
    <p class="license-note"><a href="/vendor/icc/PROVENANCE.txt" target="_blank" rel="noopener">${english ? 'sRGB profile source and licence' : 'Quelle und Lizenz des sRGB-Profils'}</a></p>
    <div class="filelist" id="pdfa-list"></div>
    <div class="btn-row"><button class="btn" id="pdfa-go" type="button" disabled>${english ? 'Prepare PDF/A version' : 'PDF/A-Fassung vorbereiten'}</button></div>
    <div class="status" id="pdfa-status" role="status"></div>
    <div class="result" id="pdfa-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#pdfa-file')
  const list = required<HTMLElement>(root, '#pdfa-list')
  const button = required<HTMLButtonElement>(root, '#pdfa-go')
  const status = required<HTMLElement>(root, '#pdfa-status')
  const result = required<HTMLElement>(root, '#pdfa-result')
  let file: File | null = null
  let pdf: PDFDocumentProxy | null = null
  let cancelRender: (() => void) | null = null
  let disposed = false

  input.addEventListener('change', () => {
    const selected = input.files?.[0] ?? null
    file = selected && isPdfFile(selected) ? selected : null
    renderFileList(list, file ? [file] : [])
    button.disabled = !file
    clearResults(result)
    setStatus(status, selected && !file ? (english ? 'Choose one PDF file.' : 'Bitte eine PDF-Datei auswählen.') : '', Boolean(selected && !file))
  })

  button.addEventListener('click', async () => {
    if (!file) return
    const source = file
    setBusy(root, button, true)
    input.disabled = true
    clearResults(result)
    let canvasLimited = false
    try {
      setStatus(status, english ? 'Loading local sRGB profile …' : 'Lade lokales sRGB-Profil …')
      const profile = await loadRgbProfile()
      ensureActive(disposed)
      const sourceBytes = new Uint8Array(await source.arrayBuffer())
      ensureActive(disposed)
      pdf = await loadPdf(sourceBytes)
      ensureActive(disposed)
      const output = await createPdfaPreparationDocument(profile)
      const textFont = await embedPdfaTextFont(output)
      let textItems = 0

      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        setStatus(status, english
          ? `Preparing page ${pageNumber} of ${pdf.numPages} …`
          : `Bereite Seite ${pageNumber} von ${pdf.numPages} vor …`)
        const page = await pdf.getPage(pageNumber)
        try {
          const rendered = await renderStaticPage(page, pdf, (cancel) => { cancelRender = cancel })
          cancelRender = null
          canvasLimited ||= rendered.limited
          try {
            const jpegBlob = await canvasBlob(rendered.canvas, 'image/jpeg', PDFA_JPEG_QUALITY)
            ensureActive(disposed)
            const outPage = await addPdfaRasterPage(
              output,
              new Uint8Array(await jpegBlob.arrayBuffer()),
              rendered.widthPoints,
              rendered.heightPoints,
            )
            try {
              const content = await page.getTextContent()
              textItems += addPdfaInvisibleText(outPage, textFont, content.items, page.getViewport({ scale: 1 }).transform)
            } catch {
              // Text layer is best effort; the raster page stays valid without it.
            }
          } finally {
            releaseCanvas(rendered.canvas)
          }
        } finally {
          cancelRender = null
          page.cleanup()
        }
        ensureActive(disposed)
        await yieldToBrowser()
      }

      const blob = pdfBlob(await output.save({ useObjectStreams: true }))
      ensureActive(disposed)
      setStatus(status, english
        ? 'Prepared, not validated. A PDF/A validator is still required.'
        : 'Vorbereitet, nicht validiert. Ein PDF/A-Validator ist weiterhin erforderlich.')
      renderResults(result, [{
        blob,
        name: preparedPdfFilename(source.name, locale),
        description: `${PDFA_TARGET} ${english ? 'prepared, not validated' : 'vorbereitet, nicht validiert'} · ${english ? (textItems > 0 ? 'page images + invisible text layer' : 'static page images') : (textItems > 0 ? 'Seitenbilder + unsichtbare Textebene' : 'statische Seitenbilder')} · ${pdf.numPages} ${english ? (pdf.numPages === 1 ? 'page' : 'pages') : (pdf.numPages === 1 ? 'Seite' : 'Seiten')} · ${fmtKB(blob.size)}${canvasLimited ? (english ? ' · resolution reduced for device limits' : ' · Auflösung wegen Gerätegrenzen reduziert') : ''}`,
      }])
    } catch (error) {
      if (!disposed && !isAbortError(error)) setStatus(status, pdfaErrorMessage(error, english), true)
    } finally {
      cancelRender = null
      if (pdf) {
        await pdf.destroy().catch(() => {})
        pdf = null
      }
      if (!disposed) {
        setBusy(root, button, false)
        input.disabled = false
        button.disabled = !file
      }
    }
  })

  return () => {
    disposed = true
    cancelRender?.()
    cancelRender = null
    if (pdf) void pdf.destroy().catch(() => {})
    pdf = null
  }
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

interface RenderedStaticPage {
  canvas: HTMLCanvasElement
  heightPoints: number
  limited: boolean
  widthPoints: number
}

async function renderStaticPage(
  page: PDFPageProxy,
  pdf: PDFDocumentProxy,
  registerCancel: (cancel: () => void) => void,
): Promise<RenderedStaticPage> {
  const base = page.getViewport({ scale: 1 })
  const plan = calculatePdfImageScale(base.width, base.height, PDFA_PREPARATION_DPI)
  const viewport = page.getViewport({ scale: plan.scale })
  const canvas = document.createElement('canvas')
  canvas.width = plan.width
  canvas.height = plan.height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) {
    releaseCanvas(canvas)
    throw new Error('Canvas could not be created.')
  }
  const task = page.render({
    canvas,
    canvasContext: context,
    viewport,
    background: '#FFFFFF',
    intent: 'print',
    annotationMode: AnnotationMode.ENABLE_STORAGE,
    printAnnotationStorage: pdf.annotationStorage.print,
  })
  registerCancel(() => task.cancel())
  try {
    await task.promise
    return {
      canvas,
      heightPoints: base.height,
      limited: plan.limited,
      widthPoints: base.width,
    }
  } catch (error) {
    releaseCanvas(canvas)
    throw error
  }
}

async function loadRgbProfile(): Promise<Uint8Array> {
  const response = await fetch(rgbProfileUrl)
  if (!response.ok) throw new Error(`Local ICC profile is unavailable (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

function pdfaErrorMessage(error: unknown, english: boolean): string {
  const detail = error instanceof Error ? `${error.name} ${error.message}`.toLowerCase() : ''
  if (error instanceof RangeError || /memory|allocation|array buffer|canvas area|too large/.test(detail)) {
    return english
      ? 'Error: This PDF exceeds the available device memory. Try a smaller PDF or a device with more memory.'
      : 'Fehler: Diese PDF übersteigt den verfügbaren Gerätespeicher. Kleinere PDF oder Gerät mit mehr Speicher verwenden.'
  }
  if (/password|encrypted/.test(detail)) {
    return english
      ? 'Error: Password-protected PDFs must be unlocked first.'
      : 'Fehler: Passwortgeschützte PDFs müssen zuerst entsperrt werden.'
  }
  return english
    ? 'Error: The PDF/A version could not be prepared. The source PDF may be damaged or unsupported.'
    : 'Fehler: Die PDF/A-Fassung konnte nicht vorbereitet werden. Die Quelldatei ist möglicherweise beschädigt oder wird nicht unterstützt.'
}

function ensureActive(disposed: boolean): void {
  if (disposed) throw new DOMException('Operation aborted.', 'AbortError')
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

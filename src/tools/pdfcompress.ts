import { PDFDocument } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { canvasBlob, releaseCanvas } from '../utils/image'
import { compressPdfStructure } from '../utils/pdf-compress-structure'
import { pdfBlob } from '../utils/pdf'
import { loadPdf, renderPdfPage } from '../utils/pdfjs'

interface CompressionPass {
  maxDimension: number
  quality: number
}

interface CompressionOutcome {
  blob: Blob
  reached: boolean
  reencoded: number
  matched: number
  unchanged: boolean
}

const RASTER_PASSES: CompressionPass[] = [
  { maxDimension: 1600, quality: .75 },
  { maxDimension: 1400, quality: .65 },
  { maxDimension: 1200, quality: .55 },
  { maxDimension: 1000, quality: .45 },
  { maxDimension: 800, quality: .35 },
]
const MAX_PDF_PAGES = 1_000
export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    hint: 'Scans and image-heavy PDFs',
    target: 'Target',
    mode: 'Method',
    preserve: 'Keep text and links (recommended)',
    raster: 'Last resort · destroys text selection',
    custom: 'Custom …',
    customLabel: 'Target size in KB',
    preserveNote: 'Lossless structure optimisation first, then embedded images (also inside forms) are re-encoded only as far as the target requires. Searchable text, links, vector graphics and form fields remain. Existing digital signatures become invalid when a PDF is changed.',
    rasterNote: 'Destroys text selection: every page is rendered as an image. Text, links and form fields will no longer be searchable or interactive. Use only if the other method is not small enough.',
    action: 'Compress PDF',
    cancel: 'Cancel',
    cancelled: 'Compression cancelled.',
    reading: 'Reading PDF …',
    pass: 'Compressing',
    page: 'page',
    of: 'of',
    failed: 'The PDF could not be compressed.',
    saved: 'saved',
    optimal: 'already optimally compressed',
    lossless: 'lossless optimisation',
    retained: 'Text and links retained',
    rasterised: 'Pages rasterised',
    images: 'images re-encoded',
    targetMissed: 'target not reached',
    unchanged: 'already smaller; original data retained',
  } : {
    choose: 'PDF auswählen',
    hint: 'Scans und bildlastige PDFs',
    target: 'Ziel',
    mode: 'Verfahren',
    preserve: 'Text und Links behalten (empfohlen)',
    raster: 'Notlösung · zerstört Textauswahl',
    custom: 'Eigene …',
    customLabel: 'Zielgröße in KB',
    preserveNote: 'Zuerst verlustfreie Strukturoptimierung, danach werden eingebettete Bilder (auch in Formularen) nur so weit neu enkodiert, wie das Ziel es erfordert. Durchsuchbarer Text, Links, Vektorgrafiken und Formularfelder bleiben erhalten. Vorhandene digitale Signaturen werden durch jede PDF-Änderung ungültig.',
    rasterNote: 'Zerstört die Textauswahl: Jede Seite wird als Bild gerendert. Text, Links und Formularfelder sind danach nicht mehr durchsuchbar oder interaktiv. Nur nutzen, wenn das andere Verfahren nicht klein genug wird.',
    action: 'PDF komprimieren',
    cancel: 'Abbrechen',
    cancelled: 'Komprimierung abgebrochen.',
    reading: 'Lese PDF …',
    pass: 'Komprimiere',
    page: 'Seite',
    of: 'von',
    failed: 'PDF konnte nicht komprimiert werden.',
    saved: 'gespart',
    optimal: 'bereits optimal komprimiert',
    lossless: 'verlustfreie Optimierung',
    retained: 'Text und Links behalten',
    rasterised: 'Seiten gerastert',
    images: 'Bilder neu enkodiert',
    targetMissed: 'Ziel nicht erreicht',
    unchanged: 'bereits kleiner; Originaldaten beibehalten',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="compress-file"><b>${copy.choose}</b>${copy.hint}</label>
    <input class="visually-hidden" id="compress-file" type="file" accept="application/pdf,.pdf">
    <div class="row">
      <label class="lbl" for="compress-target">${copy.target}</label>
      <select id="compress-target">
        <option value="5120"${params.target_kb === '2048' || params.target_kb === '1024' || params.target_kb === '500' ? '' : ' selected'}>${english ? 'Email · 5 MB' : 'E-Mail · 5 MB'}</option>
        <option value="2048"${params.target_kb === '2048' ? ' selected' : ''}>Portal · 2 MB</option>
        <option value="1024"${params.target_kb === '1024' ? ' selected' : ''}>${english ? 'Compact · 1 MB' : 'Kompakt · 1 MB'}</option>
        <option value="500"${params.target_kb === '500' ? ' selected' : ''}>${english ? 'Small · 500 KB' : 'Klein · 500 KB'}</option>
        <option value="custom">${copy.custom}</option>
      </select>
      <input id="compress-custom" type="number" min="10" max="1000000" step="1" value="300" aria-label="${copy.customLabel}" hidden>
    </div>
    <details class="adv-options"${params.mode === 'raster' ? ' open' : ''}>
      <summary>${english ? 'Advanced options' : 'Erweiterte Optionen'}</summary>
      <div class="adv-options-body">
        <div class="row">
          <label class="lbl" for="compress-mode">${copy.mode}</label>
          <select id="compress-mode"><option value="preserve"${params.mode === 'raster' ? '' : ' selected'}>${copy.preserve}</option><option value="raster"${params.mode === 'raster' ? ' selected' : ''}>${copy.raster}</option></select>
        </div>
        <p class="license-note" id="compress-note">${params.mode === 'raster' ? copy.rasterNote : copy.preserveNote}</p>
      </div>
    </details>
    <div class="filelist" id="compress-list"></div>
    <div class="btn-row"><button class="btn" id="compress-go" type="button" disabled>${copy.action}</button><button class="btn ghost" id="compress-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="compress-status" role="status"></div>
    <div class="result" id="compress-result"></div>
  `)
  const input = required<HTMLInputElement>(root, '#compress-file')
  const target = required<HTMLSelectElement>(root, '#compress-target')
  const custom = required<HTMLInputElement>(root, '#compress-custom')
  const mode = required<HTMLSelectElement>(root, '#compress-mode')
  const note = required<HTMLElement>(root, '#compress-note')
  const list = required<HTMLElement>(root, '#compress-list')
  const button = required<HTMLButtonElement>(root, '#compress-go')
  const cancelButton = required<HTMLButtonElement>(root, '#compress-cancel')
  const status = required<HTMLElement>(root, '#compress-status')
  const result = required<HTMLElement>(root, '#compress-result')
  let file: File | null = null
  let operation = 0
  let disposed = false
  let activeController: AbortController | null = null

  target.addEventListener('change', () => { custom.hidden = target.value !== 'custom' })
  const targetKb = (): number => {
    const value = target.value === 'custom' ? Number.parseInt(custom.value, 10) : Number.parseInt(target.value, 10)
    return Number.isFinite(value) ? Math.min(1_000_000, Math.max(10, value)) : 5120
  }

  mode.addEventListener('change', () => {
    note.textContent = mode.value === 'raster' ? copy.rasterNote : copy.preserveNote
    clearResults(result)
    setStatus(status, '')
  })

  input.addEventListener('change', () => {
    activeController?.abort()
    activeController = null
    operation += 1
    file = input.files?.[0] ?? null
    renderFileList(list, file ? [file] : [])
    button.disabled = !file
    clearResults(result)
    setStatus(status, '')
  })

  cancelButton.addEventListener('click', () => {
    if (!activeController) return
    activeController.abort()
    activeController = null
    cancelButton.disabled = true
    setStatus(status, copy.cancelled)
  })

  button.addEventListener('click', async () => {
    if (!file) return
    const source = file
    const selectedMode = mode.value
    const targetBytes = targetKb() * 1024
    const token = ++operation
    const controller = new AbortController()
    activeController = controller
    setBusy(root, button, true)
    input.disabled = true
    mode.disabled = true
    target.disabled = true
    custom.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    clearResults(result)
    let pdf: PDFDocumentProxy | null = null
    try {
      setStatus(status, copy.reading)
      const sourceBytes = new Uint8Array(await source.arrayBuffer())
      throwIfAborted(controller.signal)
      let outcome: CompressionOutcome
      if (selectedMode === 'raster') {
        pdf = await loadPdf(sourceBytes.slice())
        if (pdf.numPages < 1 || pdf.numPages > MAX_PDF_PAGES) throw new Error('PDF page count exceeds the safe processing limit.')
        const progress = (pass: number, totalPasses: number, page: number): void => {
          if (disposed || token !== operation) return
          setStatus(status, `${copy.pass} · ${pass}/${totalPasses} · ${copy.page} ${page} ${copy.of} ${pdf?.numPages ?? 0} …`)
        }
        const candidate = await compressRasterPages(pdf, targetBytes, controller.signal, progress)
        outcome = candidate.blob.size < sourceBytes.byteLength
          ? candidate
          : { blob: pdfBlob(sourceBytes), reached: sourceBytes.byteLength <= targetBytes, reencoded: 0, matched: 0, unchanged: true }
      } else {
        const structure = await compressPdfStructure(sourceBytes, targetBytes, controller.signal, (step, total) => {
          if (disposed || token !== operation) return
          setStatus(status, `${copy.pass} · ${step}/${total} …`)
        })
        outcome = {
          blob: pdfBlob(structure.bytes),
          reached: structure.reached,
          reencoded: structure.replaced,
          matched: structure.replaced,
          unchanged: structure.savedBytes <= 0,
        }
      }
      throwIfAborted(controller.signal)
      if (disposed || token !== operation) return

      const suffix = selectedMode === 'raster'
        ? outcome.unchanged ? copy.unchanged : copy.rasterised
        : outcome.unchanged
          ? copy.optimal
          : outcome.reencoded > 0
            ? `${copy.retained} · ${outcome.reencoded} ${copy.images}`
            : `${copy.retained} · ${copy.lossless}`
      const savedBytes = Math.max(0, source.size - outcome.blob.size)
      const savedPercent = source.size > 0 ? Math.round((savedBytes / source.size) * 100) : 0
      const description = `${fmtKB(source.size)} → ${fmtKB(outcome.blob.size)} · ${fmtKB(savedBytes)} ${copy.saved} (${savedPercent} %) · ${suffix}${outcome.reached ? '' : ` · ${copy.targetMissed}`}`
      const name = replaceExtension(source.name, english ? '-compressed.pdf' : '-komprimiert.pdf')
      setStatus(status, '')
      renderResults(result, [{ blob: outcome.blob, name, description }])
      localizeDownloadButton(result, english)
    } catch (error) {
      if (disposed || token !== operation) return
      if (isAbortError(error)) setStatus(status, copy.cancelled)
      else setStatus(status, english ? `Error: ${copy.failed}` : `Fehler: ${copy.failed}`, true)
    } finally {
      try {
        if (pdf) await pdf.destroy()
      } finally {
        if (!disposed && token === operation) {
          if (activeController === controller) activeController = null
          setBusy(root, button, false)
          input.disabled = false
          mode.disabled = false
          target.disabled = false
          custom.disabled = false
          button.disabled = !file
          cancelButton.hidden = true
          cancelButton.disabled = false
        }
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    activeController?.abort()
    activeController = null
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

async function compressRasterPages(
  pdf: PDFDocumentProxy,
  targetBytes: number,
  signal: AbortSignal,
  progress: (pass: number, totalPasses: number, page: number) => void,
): Promise<CompressionOutcome> {
  let best: Blob | null = null
  for (let passIndex = 0; passIndex < RASTER_PASSES.length; passIndex += 1) {
    throwIfAborted(signal)
    const output = await renderRasterPass(pdf, RASTER_PASSES[passIndex], signal, (page) => {
      progress(passIndex + 1, RASTER_PASSES.length, page)
    })
    if (!best || output.size < best.size) best = output
    if (output.size <= targetBytes) break
    await nextTask()
  }
  if (!best) throw new Error('PDF konnte nicht komprimiert werden.')
  return { blob: best, reached: best.size <= targetBytes, reencoded: pdf.numPages, matched: pdf.numPages, unchanged: false }
}

async function renderRasterPass(
  pdf: PDFDocumentProxy,
  pass: CompressionPass,
  signal: AbortSignal,
  progress: (page: number) => void,
): Promise<Blob> {
  const output = await PDFDocument.create()
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    throwIfAborted(signal)
    progress(pageNumber)
    const sourcePage = await pdf.getPage(pageNumber)
    const base = sourcePage.getViewport({ scale: 1 })
    const canvas = await renderPdfPage(sourcePage, pass.maxDimension, signal)
    try {
      const jpeg = await canvasBlob(canvas, 'image/jpeg', pass.quality)
      throwIfAborted(signal)
      const embedded = await output.embedJpg(await jpeg.arrayBuffer())
      const page = output.addPage([base.width, base.height])
      page.drawImage(embedded, { x: 0, y: 0, width: base.width, height: base.height })
    } finally {
      releaseCanvas(canvas)
      sourcePage.cleanup()
    }
  }
  return pdfBlob(await output.save({ useObjectStreams: true }))
}

function localizeDownloadButton(result: HTMLElement, english: boolean): void {
  if (english) result.querySelectorAll<HTMLButtonElement>('.btn').forEach((download) => { download.textContent = 'Download' })
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

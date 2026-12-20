import { PDFDocument, PDFName } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import { pdfBlob } from '../utils/pdf'
import { loadPdf, renderPdfPage } from '../utils/pdfjs'
import { RedactionEditor } from '../utils/redaction-editor'
import type { Redaction } from '../utils/redaction-editor'
import { RedactionSelectionEditor } from '../utils/redaction-selection-editor'

interface RedactionPage {
  blob: Blob
  width: number
  height: number
  redactions: Redaction[]
  selectedId: string | null
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  setTrustedMarkup(root, `
    <label class="drop" for="redact-file"><b>${english ? 'Select image or PDF' : 'Bild oder PDF auswählen'}</b>${english ? 'Then cover private details directly on the document' : 'Danach vertrauliche Stellen direkt im Dokument abdecken'}</label>
    <input class="visually-hidden" id="redact-file" type="file" accept="image/*,.heic,.heif,application/pdf,.pdf">
    <ol class="redaction-steps" aria-label="${english ? 'Three steps' : 'Drei Schritte'}">
      <li>${english ? 'Select a file.' : 'Datei auswählen.'}</li>
      <li>${english ? 'Draw each black area, then move it or resize it with the eight handles.' : 'Jede schwarze Fläche aufziehen, danach verschieben oder mit acht Griffen genau anpassen.'}</li>
      <li>${english ? 'Create and download the redacted file.' : 'Geschwärzte Datei erstellen und herunterladen.'}</li>
    </ol>
    <div class="filelist" id="redact-list"></div>
    <div id="redact-editor" hidden>
      <div class="page-switcher" id="redact-switcher" hidden>
        <button class="btn ghost small" id="redact-prev" type="button">${english ? 'Previous' : 'Zurück'}</button>
        <span id="redact-page-label"></span>
        <button class="btn ghost small" id="redact-next" type="button">${english ? 'Next' : 'Weiter'}</button>
      </div>
      <p class="redaction-instruction"><b>${english ? 'Redact:' : 'Schwärzen:'}</b> ${english ? 'Draw an area like a crop. Drag its interior to move it and use the eight handles to resize it precisely. Choose New area for every further detail.' : 'Eine Fläche wie beim Zuschneiden aufziehen. Zum Verschieben innen ziehen und mit den acht Griffen genau anpassen. Für jede weitere Stelle „Neue Fläche“ wählen.'}</p>
      <div id="redact-crop-editor"></div>
      <div class="btn-row"><button class="btn ghost" id="redact-undo" type="button">${english ? 'Remove last area' : 'Letzte Fläche entfernen'}</button></div>
      <details class="redaction-exact" id="redact-exact">
        <summary id="redact-exact-summary">${english ? 'Alternative: enter an exact area' : 'Alternative: Fläche genau eingeben'}</summary>
        <p class="license-note">${english ? 'Position and size as a percentage of the page.' : 'Position und Größe in Prozent der Seite.'}</p>
        <div class="redaction-fields" aria-label="${english ? 'Add an area using numeric values' : 'Fläche per Eingabe hinzufügen'}">
          <label>${english ? 'From left' : 'Von links'} %<input id="redact-x" type="number" min="0" max="100" value="20"></label>
          <label>${english ? 'From top' : 'Von oben'} %<input id="redact-y" type="number" min="0" max="100" value="70"></label>
          <label>${english ? 'Width' : 'Breite'} %<input id="redact-width" type="number" min="0" max="100" step="any" value="60"></label>
          <label>${english ? 'Height' : 'Höhe'} %<input id="redact-height" type="number" min="0" max="100" step="any" value="8"></label>
        </div>
        <div class="btn-row"><button class="btn ghost" id="redact-add" type="button">${english ? 'Add black area' : 'Schwarze Fläche hinzufügen'}</button></div>
      </details>
      <p class="redaction-pdf-note" id="redact-pdf-note" hidden><b>${english ? 'PDF note:' : 'PDF-Hinweis:'}</b> ${english ? 'Only pages with black areas are saved as images (no selectable text there). Untouched pages are copied unchanged and keep their text.' : 'Nur Seiten mit schwarzen Flächen werden als Bild gespeichert (dort kein markierbarer Text). Unberührte Seiten werden unverändert kopiert und behalten ihren Text.'}</p>
      <div class="btn-row"><button class="btn" id="redact-go" type="button">${english ? 'Create redacted file' : 'Geschwärzte Datei erstellen'}</button></div>
    </div>
    <div class="status" id="redact-status" role="status" aria-live="polite"></div>
    <div class="result" id="redact-result"></div>
  `)
  const input = required<HTMLInputElement>(root, '#redact-file')
  const list = required<HTMLElement>(root, '#redact-list')
  const editorHolder = required<HTMLElement>(root, '#redact-editor')
  const switcher = required<HTMLElement>(root, '#redact-switcher')
  const previous = required<HTMLButtonElement>(root, '#redact-prev')
  const next = required<HTMLButtonElement>(root, '#redact-next')
  const pageLabel = required<HTMLElement>(root, '#redact-page-label')
  const cropEditorHost = required<HTMLElement>(root, '#redact-crop-editor')
  const x = required<HTMLInputElement>(root, '#redact-x')
  const y = required<HTMLInputElement>(root, '#redact-y')
  const width = required<HTMLInputElement>(root, '#redact-width')
  const height = required<HTMLInputElement>(root, '#redact-height')
  const addButton = required<HTMLButtonElement>(root, '#redact-add')
  const undoButton = required<HTMLButtonElement>(root, '#redact-undo')
  const pdfNote = required<HTMLElement>(root, '#redact-pdf-note')
  const exportButton = required<HTMLButtonElement>(root, '#redact-go')
  const status = required<HTMLElement>(root, '#redact-status')
  const result = required<HTMLElement>(root, '#redact-result')
  let file: File | null = null
  let isPdf = false
  let pages: RedactionPage[] = []
  let currentIndex = 0
  let editor: RedactionSelectionEditor | null = null
  let previewOperation = 0
  let operation = 0
  let destroyed = false

  input.addEventListener('change', async () => {
    const selected = input.files?.[0] ?? null
    const currentOperation = ++operation
    setBusy(root, exportButton, false)
    file = selected
    renderFileList(list, file ? [file] : [])
    clearResults(result)
    clearEditor()
    pages = []
    editorHolder.hidden = true
    pdfNote.hidden = true
    if (!selected) return
    isPdf = selected.type === 'application/pdf' || /\.pdf$/i.test(selected.name)
    const isCurrentSelection = (): boolean => !destroyed && currentOperation === operation && file === selected
    try {
      const loadedPages = isPdf
        ? await pagesFromPdf(selected, status, english, isCurrentSelection)
        : [await pageFromImage(selected)]
      if (!isCurrentSelection()) return
      pages = loadedPages
      currentIndex = 0
      await showPage(0)
      if (!isCurrentSelection()) return
      editorHolder.hidden = false
      switcher.hidden = pages.length < 2
      pdfNote.hidden = !isPdf
      updateSwitcher()
      setStatus(status, isPdf
        ? (english ? `${pages.length} PDF pages are ready. Draw black areas now.` : `${pages.length} PDF-Seiten sind bereit. Jetzt schwarze Flächen aufziehen.`)
        : (english ? 'The image is ready. Draw black areas now.' : 'Das Bild ist bereit. Jetzt schwarze Flächen aufziehen.'))
    } catch {
      if (!isCurrentSelection()) return
      setStatus(status, english ? 'Error: The document could not be loaded.' : 'Fehler: Das Dokument konnte nicht geladen werden.', true)
    }
  })

  previous.addEventListener('click', () => void showPage(currentIndex - 1))
  next.addEventListener('click', () => void showPage(currentIndex + 1))
  addButton.addEventListener('click', () => editor?.addPercent(Number(x.value), Number(y.value), Number(width.value), Number(height.value)))
  undoButton.addEventListener('click', () => {
    if (!editor?.undo()) setStatus(status, english ? 'There is no area to remove.' : 'Keine Fläche zum Entfernen.')
  })

  async function showPage(index: number): Promise<void> {
    if (index < 0 || index >= pages.length) return
    saveCurrent()
    clearEditor()
    const currentPreview = previewOperation
    currentIndex = index
    const mime = pages[index].blob.type || 'image/jpeg'
    const ext = mime === 'image/png' ? 'png' : 'jpg'
    const pageFile = new File([pages[index].blob], `seite-${index + 1}.${ext}`, { type: mime })
    const image = await decodeImage(pageFile)
    let source: HTMLCanvasElement | null = null
    try {
      source = toCanvas(image)
      if (destroyed || currentPreview !== previewOperation || !pages[index]) return
      editor = new RedactionSelectionEditor(cropEditorHost, source, pages[index].redactions, {
        locale,
        selectedId: pages[index].selectedId,
        onChange: (redactions) => {
          if (!destroyed && pages[index]) pages[index].redactions = redactions
        },
      })
      setRedactionMinimum(width, source.width)
      setRedactionMinimum(height, source.height)
    } finally {
      releaseCanvas(source)
      image.dispose()
    }
    updateSwitcher()
  }

  function saveCurrent(): void {
    if (editor && pages[currentIndex]) {
      pages[currentIndex].redactions = editor.getRedactions()
      pages[currentIndex].selectedId = editor.getSelectedId()
    }
  }

  function updateSwitcher(): void {
    pageLabel.textContent = english ? `Page ${currentIndex + 1} of ${pages.length}` : `Seite ${currentIndex + 1} von ${pages.length}`
    previous.disabled = currentIndex === 0
    next.disabled = currentIndex === pages.length - 1
  }

  exportButton.addEventListener('click', async () => {
    if (!file || !pages.length) return
    saveCurrent()
    const selectedFile = file
    const selectedIsPdf = isPdf
    const selectedPages = pages.map((page) => ({
      ...page,
      redactions: page.redactions.map((redaction) => ({ ...redaction })),
    }))
    const currentOperation = operation
    setBusy(root, exportButton, true)
    clearResults(result)
    try {
      if (selectedIsPdf) {
        const pdf = await PDFDocument.create()
        let source: PDFDocument | null = null
        try { source = await PDFDocument.load(await selectedFile.arrayBuffer()) } catch { source = null }
        if (source && source.getPageCount() !== selectedPages.length) source = null
        for (let index = 0; index < selectedPages.length; index += 1) {
          if (!isCurrentOperation()) return
          setStatus(status, english ? `Creating page ${index + 1} of ${selectedPages.length} …` : `Erstelle Seite ${index + 1} von ${selectedPages.length} …`)
          if (source && selectedPages[index].redactions.length === 0) {
            const [copied] = await pdf.copyPages(source, [index])
            pdf.addPage(copied)
            continue
          }
          const jpeg = await exportPage(selectedPages[index], index)
          if (!isCurrentOperation()) return
          const embedded = await pdf.embedJpg(await jpeg.arrayBuffer())
          const page = pdf.addPage([selectedPages[index].width, selectedPages[index].height])
          page.drawImage(embedded, { x: 0, y: 0, width: selectedPages[index].width, height: selectedPages[index].height })
        }
        // Strip document Info and XMP metadata from the exported PDF so no hidden metadata leaks.
        pdf.catalog.delete(PDFName.of('Metadata'))
        delete pdf.context.trailerInfo.Info
        const blob = pdfBlob(await pdf.save({ updateFieldAppearances: false }))
        if (!isCurrentOperation()) return
        const name = replaceExtension(selectedFile.name, english ? '-redacted.pdf' : '-geschwaerzt.pdf')
        renderResults(result, [{ blob, name, description: english ? `PDF · ${selectedPages.length} pages · ${fmtKB(blob.size)}` : `PDF · ${selectedPages.length} Seiten · ${fmtKB(blob.size)}` }])
      } else {
        const blob = await exportPage(selectedPages[0], 0)
        if (!isCurrentOperation()) return
        const name = replaceExtension(selectedFile.name, english ? '-redacted.jpg' : '-geschwaerzt.jpg')
        renderResults(result, [{ blob, name, description: `${english ? 'Black areas permanently embedded' : 'Schwarze Flächen fest eingebettet'} · ${fmtKB(blob.size)}` }])
      }
      setStatus(status, selectedIsPdf
        ? (english ? 'Done. Redacted pages are flattened to images; untouched pages were copied unchanged.' : 'Fertig. Geschwärzte Seiten sind zu Bildern abgeflacht; unberührte Seiten wurden unverändert kopiert.')
        : (english ? 'Done. The black areas are permanently embedded in the image.' : 'Fertig. Die schwarzen Flächen sind fest ins Bild eingebettet.'))
    } catch {
      if (isCurrentOperation()) setStatus(status, english ? 'Error: The document could not be exported.' : 'Fehler: Das Dokument konnte nicht exportiert werden.', true)
    } finally {
      if (isCurrentOperation()) setBusy(root, exportButton, false)
    }

    function isCurrentOperation(): boolean {
      return !destroyed && operation === currentOperation && file === selectedFile
    }
  })

  async function exportPage(page: RedactionPage, index: number): Promise<Blob> {
    const mime = page.blob.type || 'image/jpeg'
    const ext = mime === 'image/png' ? 'png' : 'jpg'
    const pageFile = new File([page.blob], `seite-${index + 1}.${ext}`, { type: mime })
    const image = await decodeImage(pageFile)
    let source: HTMLCanvasElement | null = null
    const temporary = document.createElement('canvas')
    let temporaryEditor: RedactionEditor | null = null
    let output: HTMLCanvasElement | null = null
    try {
      source = toCanvas(image)
      temporaryEditor = new RedactionEditor(temporary, source, page.redactions)
      output = temporaryEditor.exportCanvas()
      fillJpegBackground(output)
      return await canvasBlob(output, 'image/jpeg', .94)
    } finally {
      temporaryEditor?.destroy()
      releaseCanvas(source)
      releaseCanvas(output)
      image.dispose()
    }
  }

  function clearEditor(): void {
    previewOperation += 1
    editor?.destroy()
    editor = null
  }

  return () => {
    if (destroyed) return
    destroyed = true
    operation += 1
    clearEditor()
    pages = []
    file = null
    clearResults(result)
  }
}

function setRedactionMinimum(input: HTMLInputElement, sourcePixels: number): void {
  input.min = String(100 / sourcePixels)
}

async function pageFromImage(file: File): Promise<RedactionPage> {
  const image = await decodeImage(file)
  let canvas: HTMLCanvasElement | null = null
  try {
    canvas = toCanvas(image, 2200)
    fillJpegBackground(canvas)
    const blob = await canvasBlob(canvas, 'image/jpeg', .94)
    return { blob, width: canvas.width, height: canvas.height, redactions: [], selectedId: null }
  } finally {
    releaseCanvas(canvas)
    image.dispose()
  }
}

async function pagesFromPdf(
  file: File,
  status: HTMLElement,
  english: boolean,
  isCurrentSelection: () => boolean,
): Promise<RedactionPage[]> {
  let pdf: PDFDocumentProxy | null = null
  const pages: RedactionPage[] = []
  try {
    const bytes = await file.arrayBuffer()
    if (!isCurrentSelection()) return []
    pdf = await loadPdf(bytes)
    if (!isCurrentSelection()) return []
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      if (!isCurrentSelection()) return []
      setStatus(status, english ? `Preparing PDF page ${pageNumber} of ${pdf.numPages} …` : `Bereite PDF-Seite ${pageNumber} von ${pdf.numPages} vor …`)
      const page = await pdf.getPage(pageNumber)
      let canvas: HTMLCanvasElement | null = null
      try {
        if (!isCurrentSelection()) return []
        const viewport = page.getViewport({ scale: 1 })
        canvas = await renderPdfPage(page, 1600)
        if (!isCurrentSelection()) return []
        // Use lossless PNG for the intermediate PDF page raster to avoid double-JPEG loss on export.
        const blob = await canvasBlob(canvas, 'image/png')
        if (!isCurrentSelection()) return []
        pages.push({ blob, width: viewport.width, height: viewport.height, redactions: [], selectedId: null })
      } finally {
        releaseCanvas(canvas)
        page.cleanup()
      }
    }
    return pages
  } finally {
    if (pdf) await pdf.destroy()
  }
}

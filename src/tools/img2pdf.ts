import { PDFDocument } from 'pdf-lib'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderResults } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import { pdfBlob } from '../utils/pdf'
import { createSortableFiles } from '../utils/pdfpolish-files'
import { calculateImagePageLayout } from '../utils/pdfpolish-layout'
import type { ImagePageMargin, ImagePageSize } from '../utils/pdfpolish-layout'

export function mount(context: ToolContext): () => void {
  const { root } = context
  const en = context.locale === 'en'
  const copy = en ? {
    choose: 'Select images',
    order: 'Drag to reorder after selecting',
    dragHint: 'Drag the images to change the page order.',
    more: 'Add more images',
    pageSize: 'Page size',
    fit: 'Fit to image',
    margin: 'Margin',
    marginNone: 'None',
    marginSmall: 'Small',
    marginNormal: 'Normal',
    create: 'Create PDF',
    cancel: 'Cancel',
    cancelled: 'PDF creation cancelled.',
    page: 'Page',
    of: 'of',
    pages: 'pages',
    failed: 'PDF could not be created.',
  } : {
    choose: 'Bilder auswählen',
    order: 'Reihenfolge danach per Ziehen ändern',
    dragHint: 'Bilder ziehen, um die Seitenreihenfolge zu ändern.',
    more: 'Weitere Bilder hinzufügen',
    pageSize: 'Seitengröße',
    fit: 'An Bild anpassen',
    margin: 'Rand',
    marginNone: 'Keiner',
    marginSmall: 'Klein',
    marginNormal: 'Normal',
    create: 'PDF erstellen',
    cancel: 'Abbrechen',
    cancelled: 'PDF-Erstellung abgebrochen.',
    page: 'Seite',
    of: 'von',
    pages: 'Seiten',
    failed: 'PDF konnte nicht erstellt werden.',
  }
  setTrustedMarkup(root, `
    <label class="drop" for="imgpdf-file"><b>${copy.choose}</b>${copy.order}</label>
    <input class="visually-hidden" id="imgpdf-file" type="file" accept="image/*,.heic,.heif" multiple>
    <input class="visually-hidden" id="imgpdf-add" type="file" accept="image/*,.heic,.heif" multiple>
    <div class="filelist" id="imgpdf-list"></div>
    <p class="license-note" id="imgpdf-hint" hidden>${copy.dragHint}</p>
    <details class="adv-options">
      <summary>${en ? 'Advanced options' : 'Erweiterte Optionen'}</summary>
      <div class="adv-options-body">
        <div class="row">
          <label class="lbl" for="imgpdf-size">${copy.pageSize}</label>
          <select id="imgpdf-size">
            <option value="a4" selected>A4</option>
            <option value="letter">Letter</option>
            <option value="fit">${copy.fit}</option>
          </select>
          <label class="lbl" for="imgpdf-margin">${copy.margin}</label>
          <select id="imgpdf-margin">
            <option value="none">${copy.marginNone}</option>
            <option value="small">${copy.marginSmall}</option>
            <option value="normal" selected>${copy.marginNormal}</option>
          </select>
        </div>
      </div>
    </details>
    <div class="btn-row">
      <button class="btn ghost" id="imgpdf-more" type="button" hidden>${copy.more}</button>
      <button class="btn" id="imgpdf-go" type="button" disabled>${copy.create}</button>
      <button class="btn ghost" id="imgpdf-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="imgpdf-status" role="status"></div>
    <div class="result" id="imgpdf-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#imgpdf-file')
  const addInput = required<HTMLInputElement>(root, '#imgpdf-add')
  const moreButton = required<HTMLButtonElement>(root, '#imgpdf-more')
  const hint = required<HTMLElement>(root, '#imgpdf-hint')
  const sizeSelect = required<HTMLSelectElement>(root, '#imgpdf-size')
  const marginSelect = required<HTMLSelectElement>(root, '#imgpdf-margin')
  const list = required<HTMLElement>(root, '#imgpdf-list')
  const button = required<HTMLButtonElement>(root, '#imgpdf-go')
  const cancelButton = required<HTMLButtonElement>(root, '#imgpdf-cancel')
  const status = required<HTMLElement>(root, '#imgpdf-status')
  const result = required<HTMLElement>(root, '#imgpdf-result')
  let files: File[] = []
  let operation = 0
  let activeController: AbortController | null = null
  let disposed = false
  const sortable = createSortableFiles(list, (next) => {
    files = next
    button.disabled = files.length === 0
    moreButton.hidden = files.length === 0
    hint.hidden = files.length < 2
  })

  input.addEventListener('change', () => {
    operation += 1
    activeController?.abort()
    activeController = null
    sortable.set(Array.from(input.files ?? []))
    clearResults(result)
    setStatus(status, '')
  })
  moreButton.addEventListener('click', () => addInput.click())
  addInput.addEventListener('change', () => {
    operation += 1
    activeController?.abort()
    activeController = null
    sortable.add(Array.from(addInput.files ?? []))
    addInput.value = ''
    clearResults(result)
    setStatus(status, '')
  })

  cancelButton.addEventListener('click', () => {
    if (!activeController) return
    operation += 1
    activeController.abort()
    activeController = null
    cancelButton.disabled = true
    setStatus(status, copy.cancelled)
  })

  button.addEventListener('click', async () => {
    if (!files.length || disposed) return
    const selectedFiles = files.slice()
    const token = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    input.disabled = true
    addInput.disabled = true
    moreButton.disabled = true
    sizeSelect.disabled = true
    marginSelect.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    setBusy(root, button, true)
    clearResults(result)
    try {
      const pdf = await PDFDocument.create()
      const pageSize = sizeSelect.value as ImagePageSize
      const pageMargin = marginSelect.value as ImagePageMargin
      for (let index = 0; index < selectedFiles.length; index += 1) {
        if (disposed || token !== operation || controller.signal.aborted) return
        setStatus(status, `${copy.page} ${index + 1} ${copy.of} ${selectedFiles.length} …`)
        const image = await decodeImage(selectedFiles[index], { signal: controller.signal })
        let canvas: HTMLCanvasElement | null = null
        try {
          if (disposed || token !== operation || controller.signal.aborted) return
          canvas = toCanvas(image, 2200)
          fillJpegBackground(canvas)
          const jpeg = await canvasBlob(canvas, 'image/jpeg', 0.88)
          const embedded = await pdf.embedJpg(await jpeg.arrayBuffer())
          const layout = calculateImagePageLayout(embedded.width, embedded.height, pageSize, pageMargin)
          const page = pdf.addPage([layout.pageWidth, layout.pageHeight])
          page.drawImage(embedded, { x: layout.x, y: layout.y, width: layout.width, height: layout.height })
        } finally {
          releaseCanvas(canvas)
          image.dispose()
        }
      }
      if (disposed || token !== operation || controller.signal.aborted) return
      const blob = pdfBlob(await pdf.save())
      if (disposed || token !== operation || controller.signal.aborted) return
      setStatus(status, '')
      renderResults(result, [{ blob, name: en ? 'images.pdf' : 'bilder.pdf', description: `${selectedFiles.length} ${copy.pages} · ${fmtKB(blob.size)}` }])
    } catch (error) {
      if (disposed || token !== operation || (error instanceof DOMException && error.name === 'AbortError')) return
      if (en) setStatus(status, `Error: ${copy.failed}`, true)
      else setStatus(status, `Fehler: ${copy.failed}`, true)
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed && token === operation) {
        input.disabled = false
        addInput.disabled = false
        moreButton.disabled = false
        sizeSelect.disabled = false
        marginSelect.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        setBusy(root, button, false)
        button.disabled = files.length === 0
      }
    }
  })

  return () => {
    disposed = true
    sortable.destroy()
    operation += 1
    activeController?.abort()
    activeController = null
    files = []
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

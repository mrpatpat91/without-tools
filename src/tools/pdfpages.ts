import Sortable from 'sortablejs'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { canvasBlob, releaseCanvas } from '../utils/image'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { pdfBlob } from '../utils/pdf'
import {
  normalizePdfPageRotation,
  reorderPdfPages,
  writePdfPages,
} from '../utils/pdf-pages'
import { loadPdf, renderPdfPage } from '../utils/pdfjs'

interface PageState {
  originalIndex: number
  rotation: number
  thumbnailHeight: number
  thumbnailUrl: string
  thumbnailWidth: number
}

interface ActiveOperation {
  controller: AbortController
  token: number
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'Reorder · rotate · delete pages',
    pagesLabel: 'PDF pages',
    save: 'Save PDF',
    cancel: 'Cancel',
    cancelled: 'Operation cancelled.',
    invalid: 'Choose one valid PDF file.',
    previewStart: 'Creating previews …',
    previewPage: 'Preview',
    readyDrag: 'Drag to reorder or use the arrow buttons.',
    page: 'Page',
    readError: 'The PDF could not be read.',
    emptyPdf: 'The PDF contains no pages.',
    noPages: 'No pages remain. Choose the PDF again to start over.',
    writingPage: 'Writing page',
    saveError: 'The PDF could not be saved.',
    drag: 'Drag page to reorder',
    moveUp: 'Move page up',
    moveDown: 'Move page down',
    rotate: 'Rotate page',
    remove: 'Delete page',
  } : {
    choose: 'PDF auswählen',
    drop: 'Seiten sortieren · drehen · löschen',
    pagesLabel: 'PDF-Seiten',
    save: 'PDF speichern',
    cancel: 'Abbrechen',
    cancelled: 'Vorgang abgebrochen.',
    invalid: 'Bitte eine gültige PDF-Datei auswählen.',
    previewStart: 'Erstelle Vorschauen …',
    previewPage: 'Vorschau',
    readyDrag: 'Zum Sortieren ziehen oder Pfeile benutzen.',
    page: 'Seite',
    readError: 'Die PDF konnte nicht gelesen werden.',
    emptyPdf: 'Die PDF enthält keine Seiten.',
    noPages: 'Keine Seiten mehr vorhanden. Wähle die PDF erneut aus, um neu zu beginnen.',
    writingPage: 'Schreibe Seite',
    saveError: 'Die PDF konnte nicht gespeichert werden.',
    drag: 'Seite zum Sortieren ziehen',
    moveUp: 'Seite nach oben',
    moveDown: 'Seite nach unten',
    rotate: 'Seite drehen',
    remove: 'Seite löschen',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfpages-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfpages-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfpages-list"></div>
    <div class="pages pdf-pages" id="pdfpages-pages" aria-label="${copy.pagesLabel}"></div>
    <div class="btn-row"><button class="btn" id="pdfpages-go" type="button" disabled>${copy.save}</button><button class="btn ghost" id="pdfpages-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="pdfpages-status" role="status"></div>
    <div class="result" id="pdfpages-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#pdfpages-file')
  const list = required<HTMLElement>(root, '#pdfpages-list')
  const holder = required<HTMLElement>(root, '#pdfpages-pages')
  const button = required<HTMLButtonElement>(root, '#pdfpages-go')
  const cancelButton = required<HTMLButtonElement>(root, '#pdfpages-cancel')
  const status = required<HTMLElement>(root, '#pdfpages-status')
  const result = required<HTMLElement>(root, '#pdfpages-result')

  let file: File | null = null
  let sourceBytes: Uint8Array | null = null
  let pages: PageState[] = []
  let disposed = false
  let editingLocked = false
  let operation = 0
  let activeOperation: ActiveOperation | null = null
  let activePdf: PDFDocumentProxy | null = null
  const destroyingPdfs = new WeakMap<PDFDocumentProxy, Promise<void>>()

  const sortable = Sortable.create(holder, {
    animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 120,
    delay: 120,
    delayOnTouchOnly: true,
    touchStartThreshold: 4,
    fallbackTolerance: 4,
    chosenClass: 'dragging',
    filter: '.page-actions button',
    preventOnFilter: false,
    onEnd: ({ oldIndex, newIndex }) => {
      if (
        editingLocked
        || oldIndex == null
        || newIndex == null
        || oldIndex < 0
        || newIndex < 0
        || oldIndex >= pages.length
        || newIndex >= pages.length
        || oldIndex === newIndex
      ) {
        renderPages()
        return
      }
      pages = reorderPdfPages(pages, oldIndex, newIndex)
      markEdited()
    },
  })

  input.addEventListener('change', () => {
    const selected = input.files?.[0] ?? null
    input.value = ''
    selectFile(selected)
  })

  cancelButton.addEventListener('click', () => {
    if (!activeOperation || activeOperation.controller.signal.aborted) return
    activeOperation.controller.abort()
    cancelButton.disabled = true
    if (activePdf) void destroyPdf(activePdf)
    setStatus(status, copy.cancelled)
  })

  button.addEventListener('click', () => void savePdf())

  function selectFile(selected: File | null): void {
    abortActiveOperation()
    file = selected && isPdfFile(selected) ? selected : null
    renderFileList(list, file ? [file] : [])
    clearResults(result)
    clearPages()
    setStatus(status, selected && !file ? copy.invalid : '', Boolean(selected && !file))
    if (file) void createPreviews(file)
  }

  async function createPreviews(sourceFile: File): Promise<void> {
    const token = ++operation
    const controller = new AbortController()
    const current: ActiveOperation = { controller, token }
    activeOperation = current
    const previewPages: PageState[] = []
    let pdf: PDFDocumentProxy | null = null
    editingLocked = true
    input.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    root.setAttribute('aria-busy', 'true')
    syncControls()
    setStatus(status, copy.previewStart)

    try {
      const bytes = new Uint8Array(await sourceFile.arrayBuffer())
      ensureActive(current)
      pdf = await loadPdf(bytes.slice())
      activePdf = pdf
      ensureActive(current)
      if (pdf.numPages < 1) throw new Error(copy.emptyPdf)

      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        ensureActive(current)
        setStatus(status, `${copy.previewPage} ${pageNumber} ${english ? 'of' : 'von'} ${pdf.numPages} …`)
        const pdfPage = await pdf.getPage(pageNumber)
        try {
          ensureActive(current)
          const canvas = await renderPdfPage(pdfPage, 180, controller.signal)
          try {
            ensureActive(current)
            const thumbnailWidth = canvas.width
            const thumbnailHeight = canvas.height
            const blob = await canvasBlob(canvas, 'image/jpeg', .75)
            ensureActive(current)
            const thumbnailUrl = URL.createObjectURL(blob)
            try {
              ensureActive(current)
              previewPages.push({
                originalIndex: pageNumber - 1,
                rotation: 0,
                thumbnailHeight,
                thumbnailUrl,
                thumbnailWidth,
              })
            } catch (error) {
              URL.revokeObjectURL(thumbnailUrl)
              throw error
            }
          } finally {
            releaseCanvas(canvas)
          }
        } finally {
          try { pdfPage.cleanup() }
          catch { /* PDF destruction can race a cancelled render. */ }
        }
        await yieldToBrowser()
      }

      ensureActive(current)
      pages = previewPages.splice(0)
      sourceBytes = bytes
      renderPages()
      setReadyStatus()
    } catch (error) {
      revokePages(previewPages)
      if (disposed || token !== operation) return
      if (controller.signal.aborted || isAbortError(error)) setStatus(status, copy.cancelled)
      else {
        clearPages()
        setStatus(status, error instanceof Error && error.message === copy.emptyPdf ? copy.emptyPdf : copy.readError, true)
      }
    } finally {
      if (pdf) await destroyPdf(pdf)
      if (activeOperation === current) activeOperation = null
      if (!disposed && token === operation) {
        editingLocked = false
        input.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        root.setAttribute('aria-busy', 'false')
        renderPages()
      }
    }
  }

  async function savePdf(): Promise<void> {
    if (!file || !sourceBytes || !pages.length || activeOperation) return
    const sourceFile = file
    const bytes = sourceBytes
    const plan = pages.map(({ originalIndex, rotation }) => ({ originalIndex, rotation }))
    const token = ++operation
    const controller = new AbortController()
    const current: ActiveOperation = { controller, token }
    activeOperation = current
    editingLocked = true
    input.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    setBusy(root, button, true)
    clearResults(result)
    renderPages()

    try {
      const outputBytes = await writePdfPages(bytes, plan, controller.signal, ({ completed, total }) => {
        if (disposed || token !== operation || controller.signal.aborted) return
        setStatus(status, `${copy.writingPage} ${completed} ${english ? 'of' : 'von'} ${total} …`)
      })
      ensureActive(current)
      const blob = pdfBlob(outputBytes)
      const name = replaceExtension(sourceFile.name, english ? '-pages.pdf' : '-seiten.pdf')
      setStatus(status, '')
      renderResults(result, [{
        blob,
        name,
        description: english
          ? `${plan.length} ${plan.length === 1 ? 'page' : 'pages'} · ${fmtKB(blob.size)}`
          : `${plan.length} ${plan.length === 1 ? 'Seite' : 'Seiten'} · ${fmtKB(blob.size)}`,
      }])
      localizeDownloadButton(result, english)
    } catch (error) {
      if (disposed || token !== operation) return
      if (controller.signal.aborted || isAbortError(error)) setStatus(status, copy.cancelled)
      else setStatus(status, copy.saveError, true)
    } finally {
      if (activeOperation === current) activeOperation = null
      if (!disposed && token === operation) {
        editingLocked = false
        input.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        setBusy(root, button, false)
        renderPages()
      }
    }
  }

  function renderPages(): void {
    holder.replaceChildren()
    pages.forEach((page, index) => {
      const card = document.createElement('article')
      card.className = 'page-card'
      card.dataset.page = String(page.originalIndex)
      card.setAttribute('aria-label', `${copy.page} ${index + 1}. ${copy.drag}`)

      const thumbnail = document.createElement('div')
      thumbnail.className = 'pdfpages-thumb'
      const image = document.createElement('img')
      image.src = page.thumbnailUrl
      image.alt = `${copy.page} ${index + 1}`
      applyThumbnailRotation(image, page)
      thumbnail.appendChild(image)

      const label = document.createElement('div')
      label.className = 'page-number'
      label.textContent = `${copy.page} ${index + 1}`
      const actions = document.createElement('div')
      actions.className = 'page-actions'
      actions.append(
        action('↑', `${copy.moveUp}: ${index + 1}`, () => move(index, -1), editingLocked || index === 0),
        action('↓', `${copy.moveDown}: ${index + 1}`, () => move(index, 1), editingLocked || index === pages.length - 1),
        action('↻', `${copy.rotate}: ${index + 1}`, () => rotate(index), editingLocked),
        action('×', `${copy.remove}: ${index + 1}`, () => remove(index), editingLocked),
      )
      card.append(thumbnail, label, actions)
      holder.appendChild(card)
    })
    syncControls()
  }

  function syncControls(): void {
    const hasEditablePages = Boolean(sourceBytes && pages.length)
    button.disabled = editingLocked || !hasEditablePages
    sortable.option('disabled', editingLocked || pages.length < 2)
    holder.setAttribute('aria-disabled', String(editingLocked || pages.length < 2))
  }

  function move(index: number, delta: number): void {
    if (editingLocked) return
    const target = index + delta
    if (target < 0 || target >= pages.length) return
    pages = reorderPdfPages(pages, index, target)
    markEdited()
  }

  function rotate(index: number): void {
    if (editingLocked || !pages[index]) return
    pages[index].rotation = normalizePdfPageRotation(pages[index].rotation + 90)
    markEdited()
  }

  function remove(index: number): void {
    if (editingLocked || !pages[index]) return
    const [removed] = pages.splice(index, 1)
    URL.revokeObjectURL(removed.thumbnailUrl)
    markEdited()
  }

  function markEdited(): void {
    clearResults(result)
    renderPages()
    if (pages.length) setReadyStatus()
    else setStatus(status, copy.noPages)
  }

  function setReadyStatus(): void {
    const pageWord = english
      ? (pages.length === 1 ? 'page' : 'pages')
      : (pages.length === 1 ? 'Seite' : 'Seiten')
    setStatus(status, `${pages.length} ${pageWord}. ${copy.readyDrag}`)
  }

  function clearPages(): void {
    revokePages(pages)
    pages = []
    sourceBytes = null
    holder.replaceChildren()
    if (!disposed) syncControls()
  }

  function abortActiveOperation(): void {
    if (!activeOperation || activeOperation.controller.signal.aborted) return
    activeOperation.controller.abort()
    if (activePdf) void destroyPdf(activePdf)
  }

  async function destroyPdf(pdf: PDFDocumentProxy): Promise<void> {
    const activeDestroy = destroyingPdfs.get(pdf)
    if (activeDestroy) return activeDestroy
    if (activePdf === pdf) activePdf = null
    const task = pdf.destroy().catch(() => undefined)
    destroyingPdfs.set(pdf, task)
    await task
  }

  function ensureActive(current: ActiveOperation): void {
    if (disposed || current.token !== operation || current.controller.signal.aborted) {
      throw new DOMException('Operation aborted.', 'AbortError')
    }
  }

  return () => {
    disposed = true
    operation += 1
    abortActiveOperation()
    activeOperation = null
    if (activePdf) void destroyPdf(activePdf)
    activePdf = null
    sortable.destroy()
    revokePages(pages)
    pages = []
    sourceBytes = null
    file = null
    holder.replaceChildren()
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function applyThumbnailRotation(image: HTMLImageElement, page: PageState): void {
  const rotation = normalizePdfPageRotation(page.rotation)
  const rotated = rotation === 90 || rotation === 270
  const visualWidth = rotated ? page.thumbnailHeight : page.thumbnailWidth
  const visualHeight = rotated ? page.thumbnailWidth : page.thumbnailHeight
  const scale = Math.min(1 / Math.max(1, visualWidth), 1.414 / Math.max(1, visualHeight))
  image.style.setProperty('--pdf-page-width', `${Math.max(1, page.thumbnailWidth) * scale * 100}%`)
  image.style.setProperty('--pdf-page-rotation', `${rotation}deg`)
}

function revokePages(pages: readonly PageState[]): void {
  pages.forEach(({ thumbnailUrl }) => URL.revokeObjectURL(thumbnailUrl))
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

function localizeDownloadButton(result: HTMLElement, english: boolean): void {
  if (english) result.querySelectorAll<HTMLButtonElement>('.btn').forEach((button) => { button.textContent = 'Download' })
}

function action(label: string, ariaLabel: string, handler: () => void, disabled = false): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.disabled = disabled
  button.setAttribute('aria-label', ariaLabel)
  button.addEventListener('click', handler)
  return button
}

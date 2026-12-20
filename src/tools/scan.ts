import { PDFDocument } from 'pdf-lib'
import Sortable from 'sortablejs'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderResults } from '../utils/files'
import { canvasBlob, decodeImage, releaseCanvas, toCanvas } from '../utils/image'
import { A4, pdfBlob } from '../utils/pdf'
import { DocumentCornerEditor } from '../utils/document-corner-editor'
import { defaultDocumentCorners, perspectiveOutputSize, validateDocumentQuad, type DocumentQuad } from '../utils/document-corners'
import { bradleyThreshold, toGrayscale, warpPerspective } from '../utils/scan-warp'

export interface ScanPage {
  blob: Blob
  url: string
}

export type ScanObjectURLStore = Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>

export const SCAN_MAX_PAGES = 20
export const SCAN_MAX_COLLECTED_BYTES = 128 * 1024 * 1024
export const SCAN_MAX_OUTPUT_BYTES = 150 * 1024 * 1024

export type ScanLimit = 'pages' | 'collected-bytes' | 'output-bytes'

export class ScanLimitError extends RangeError {
  readonly limit: ScanLimit

  constructor(limit: ScanLimit) {
    super(`The scan reached its safe ${limit} limit.`)
    this.name = 'ScanLimitError'
    this.limit = limit
  }
}

export class ScanCancelledError extends Error {
  constructor() {
    super('Local scan processing was cancelled.')
    this.name = 'ScanCancelledError'
  }
}

export function assertActiveScanOperation(
  signal: AbortSignal,
  token: number,
  currentOperation: number,
  destroyed: boolean,
): void {
  if (destroyed || signal.aborted || token !== currentOperation) throw new ScanCancelledError()
}

export async function prepareActiveScanPage(
  encodedPage: Promise<Blob>,
  signal: AbortSignal,
  token: number,
  currentOperation: () => number,
  isDestroyed: () => boolean,
  validate: (blob: Blob) => void,
  objectUrls: ScanObjectURLStore = URL,
): Promise<ScanPage> {
  const blob = await encodedPage
  assertActiveScanOperation(signal, token, currentOperation(), isDestroyed())
  validate(blob)
  const url = objectUrls.createObjectURL(blob)
  try {
    assertActiveScanOperation(signal, token, currentOperation(), isDestroyed())
    return { blob, url }
  } catch (error) {
    objectUrls.revokeObjectURL(url)
    throw error
  }
}

export function validateScanPageAddition(pageCount: number, collectedBytes: number, nextBytes: number): void {
  if (!Number.isSafeInteger(pageCount) || pageCount < 0 || pageCount >= SCAN_MAX_PAGES) throw new ScanLimitError('pages')
  if (!Number.isSafeInteger(collectedBytes) || collectedBytes < 0 || !Number.isSafeInteger(nextBytes) || nextBytes < 1
      || collectedBytes > SCAN_MAX_COLLECTED_BYTES - nextBytes) throw new ScanLimitError('collected-bytes')
}

export function validateScanOutputBytes(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > SCAN_MAX_OUTPUT_BYTES) throw new ScanLimitError('output-bytes')
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  setTrustedMarkup(root, `
    <label class="drop" for="scan-file"><b>${english ? 'Photograph a page' : 'Seite fotografieren'}</b>${english ? 'or choose a photo' : 'oder Foto auswählen'}</label>
    <input class="visually-hidden" id="scan-file" type="file" accept="image/*,.heic,.heif">
    <input class="visually-hidden" id="scan-camera" type="file" accept="image/*,.heic,.heif" capture="environment">
    <div class="btn-row"><button class="btn ghost" id="scan-camera-btn" type="button">${english ? 'Use camera' : 'Kamera verwenden'}</button></div>
    <p class="license-note" id="scan-corner-hint" hidden>${english ? 'Drag the four corners onto the page edges.' : 'Ziehe die vier Ecken auf die Seitenränder.'}</p>
    <div id="scan-corners"></div>
    <canvas class="preview-canvas" id="scan-preview" hidden></canvas>
    <div class="row" id="scan-controls" hidden>
      <label class="lbl" for="scan-mode">Filter</label>
      <select id="scan-mode">
        <option value="bw" selected>${english ? 'Document (B/W, adaptive)' : 'Dokument (S/W, adaptiv)'}</option>
        <option value="doc">${english ? 'Document (contrast)' : 'Dokument (Kontrast)'}</option>
        <option value="gray">${english ? 'Grayscale' : 'Graustufen'}</option>
        <option value="none">${english ? 'Original' : 'Original'}</option>
      </select>
      <label class="lbl" for="scan-intensity">${english ? 'Intensity' : 'Intensität'}</label>
      <input id="scan-intensity" type="range" min="1" max="30" value="16">
    </div>
    <div class="btn-row" id="scan-add-row" hidden><button class="btn ghost" id="scan-add" type="button">${english ? 'Add page' : 'Seite hinzufügen'}</button></div>
    <div class="pages" id="scan-pages" aria-label="${english ? 'Collected pages' : 'Gesammelte Seiten'}"></div>
    <p class="license-note">${english ? 'Up to 20 pages, 128 MiB of collected page images and a 150 MiB PDF.' : 'Höchstens 20 Seiten, 128 MiB gesammelte Seitenbilder und 150 MiB PDF.'}</p>
    <div class="btn-row">
      <button class="btn" id="scan-go" type="button" disabled>${english ? 'Save as PDF' : 'Als PDF speichern'}</button>
      <button class="btn ghost" id="scan-cancel" type="button" hidden>${english ? 'Cancel' : 'Abbrechen'}</button>
    </div>
    <div class="status" id="scan-status" role="status"></div>
    <div class="result" id="scan-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#scan-file')
  const camera = required<HTMLInputElement>(root, '#scan-camera')
  const cameraButton = required<HTMLButtonElement>(root, '#scan-camera-btn')
  const cornerHost = required<HTMLElement>(root, '#scan-corners')
  const cornerHint = required<HTMLElement>(root, '#scan-corner-hint')
  const preview = required<HTMLCanvasElement>(root, '#scan-preview')
  const controls = required<HTMLElement>(root, '#scan-controls')
  const addRow = required<HTMLElement>(root, '#scan-add-row')
  const mode = required<HTMLSelectElement>(root, '#scan-mode')
  const intensity = required<HTMLInputElement>(root, '#scan-intensity')
  const addButton = required<HTMLButtonElement>(root, '#scan-add')
  const pagesHolder = required<HTMLElement>(root, '#scan-pages')
  const saveButton = required<HTMLButtonElement>(root, '#scan-go')
  const cancelButton = required<HTMLButtonElement>(root, '#scan-cancel')
  const status = required<HTMLElement>(root, '#scan-status')
  const result = required<HTMLElement>(root, '#scan-result')
  let originalCanvas: HTMLCanvasElement | null = null
  let operation = 0
  let destroyed = false
  let activeController: AbortController | null = null
  let addingToken: number | null = null
  let savingToken: number | null = null
  const pages: ScanPage[] = []

  let corners: DocumentQuad | null = null
  let filterTimer = 0
  const editor = new DocumentCornerEditor(cornerHost, {
    locale,
    onChange: (quad) => {
      corners = quad
      window.clearTimeout(filterTimer)
      filterTimer = window.setTimeout(() => { try { applyFilter() } catch { /* invalid quad while dragging */ } }, 150)
    },
  })

  const applyFilter = () => {
    const sourceCanvas = originalCanvas
    if (!sourceCanvas) return
    const sourceContext = sourceCanvas.getContext('2d')
    if (!sourceContext) throw new Error(english ? 'The preview could not be created.' : 'Vorschau konnte nicht angelegt werden.')
    const quad = validateDocumentQuad(corners ?? defaultDocumentCorners(sourceCanvas), sourceCanvas)
    const size = perspectiveOutputSize(quad)
    const limit = Math.min(1, 1800 / Math.max(size.width, size.height))
    const outWidth = Math.max(1, Math.round(size.width * limit))
    const outHeight = Math.max(1, Math.round(size.height * limit))
    const sourceData = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height)
    const flat = warpPerspective(sourceData.data, sourceCanvas.width, sourceCanvas.height, quad, outWidth, outHeight)
    const pixels = new Uint8ClampedArray(flat)
    if (mode.value === 'bw') {
      const binary = bradleyThreshold(toGrayscale(flat), outWidth, outHeight, 4 + Number(intensity.value) * 0.6)
      for (let index = 0; index < binary.length; index += 1) {
        pixels[index * 4] = pixels[index * 4 + 1] = pixels[index * 4 + 2] = binary[index]
        pixels[index * 4 + 3] = 255
      }
    } else if (mode.value !== 'none') {
      const contrast = mode.value === 'doc' ? 1 + Number(intensity.value) / 10 : 1
      for (let index = 0; index < pixels.length; index += 4) {
        let gray = 0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2]
        if (mode.value === 'doc') gray = (gray - 150) * contrast + 180
        pixels[index] = pixels[index + 1] = pixels[index + 2] = Math.max(0, Math.min(255, gray))
      }
    }
    preview.width = outWidth
    preview.height = outHeight
    const context = preview.getContext('2d')
    if (!context) throw new Error(english ? 'The preview could not be created.' : 'Vorschau konnte nicht angelegt werden.')
    context.putImageData(new ImageData(pixels, outWidth, outHeight), 0, 0)
    preview.hidden = false
  }

  const applyFilterSafe = () => {
    try { applyFilter() } catch (error) { setStatus(status, error instanceof Error ? error.message : (english ? 'Preview failed.' : 'Vorschau fehlgeschlagen.'), true) }
  }
  mode.addEventListener('change', applyFilterSafe)
  intensity.addEventListener('input', applyFilterSafe)

  const loadPhoto = async (source: HTMLInputElement) => {
    const file = source.files?.[0]
    if (!file) return
    if (addingToken !== null || savingToken !== null) {
      source.value = ''
      return
    }
    if (pages.length >= SCAN_MAX_PAGES) {
      source.value = ''
      setStatus(status, scanLimitMessage(new ScanLimitError('pages'), english), true)
      return
    }
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller
    const currentOperation = ++operation
    clearCurrentPhoto()
    setStatus(status, english ? 'Loading photo …' : 'Lade Foto …')
    try {
      const image = await decodeImage(file, { signal: controller.signal })
      try {
        const original = toCanvas(image, 1800)
        if (destroyed || currentOperation !== operation) {
          releaseCanvas(original)
          return
        }
        originalCanvas = original
        corners = defaultDocumentCorners(original)
        editor.setSource(original, corners)
        cornerHint.hidden = false
        applyFilter()
        controls.hidden = false
        addRow.hidden = false
        setStatus(status, english ? 'Photo ready. Choose a filter and add the page.' : 'Foto bereit. Filter wählen und Seite hinzufügen.')
      } finally {
        image.dispose()
      }
    } catch (error) {
      if (destroyed || currentOperation !== operation || controller.signal.aborted) return
      clearCurrentPhoto()
      setStatus(status, english
        ? 'Error: The photo could not be read.'
        : 'Fehler: Das Foto konnte nicht gelesen werden.', true)
    } finally {
      if (activeController === controller) activeController = null
      source.value = ''
    }
  }
  input.addEventListener('change', () => { void loadPhoto(input) })
  camera.addEventListener('change', () => { void loadPhoto(camera) })
  cameraButton.addEventListener('click', () => camera.click())

  addButton.addEventListener('click', async () => {
    if (!preview.width || addingToken !== null || savingToken !== null) return
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller
    const currentOperation = ++operation
    addingToken = currentOperation
    syncScanBusyControls()
    setStatus(status, english ? 'Adding page …' : 'Füge Seite hinzu …')
    let preparedPage: ScanPage | null = null
    try {
      preparedPage = await prepareActiveScanPage(
        canvasBlob(preview, 'image/jpeg', 0.85),
        controller.signal,
        currentOperation,
        () => operation,
        () => destroyed,
        (blob) => validateScanPageAddition(pages.length, collectedPageBytes(pages), blob.size),
      )
      pages.push(preparedPage)
      preparedPage = null
      clearResults(result)
      renderPages()
      clearCurrentPhoto()
      setStatus(status, english ? 'Page added.' : 'Seite hinzugefügt.')
    } catch (error) {
      if (preparedPage) URL.revokeObjectURL(preparedPage.url)
      if (error instanceof ScanCancelledError || destroyed || currentOperation !== operation) return
      setStatus(status, error instanceof ScanLimitError
        ? scanLimitMessage(error, english)
        : english
          ? 'Error: The page could not be added.'
          : 'Fehler: Die Seite konnte nicht übernommen werden.', true)
    } finally {
      if (activeController === controller) activeController = null
      if (!destroyed && addingToken === currentOperation) {
        addingToken = null
        syncScanBusyControls()
      }
    }
  })

  const sortable = Sortable.create(pagesHolder, {
    animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 120,
    delay: 120,
    delayOnTouchOnly: true,
    filter: '.page-actions button',
    preventOnFilter: false,
    chosenClass: 'dragging',
    onEnd: ({ oldIndex, newIndex }) => {
      if (oldIndex == null || newIndex == null || oldIndex === newIndex || oldIndex >= pages.length || newIndex >= pages.length) return
      const [moved] = pages.splice(oldIndex, 1)
      pages.splice(newIndex, 0, moved)
      clearResults(result)
      renderPages()
    },
  })

  function renderPages(): void {
    pagesHolder.replaceChildren()
    pages.forEach((page, index) => {
      const card = document.createElement('div')
      card.className = 'page-card'
      const image = document.createElement('img')
      image.src = page.url
      image.alt = `${english ? 'Page' : 'Seite'} ${index + 1}`
      const actions = document.createElement('div')
      actions.className = 'page-actions'
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = '×'
      remove.setAttribute('aria-label', english ? `Remove page ${index + 1}` : `Seite ${index + 1} entfernen`)
      remove.addEventListener('click', () => {
        URL.revokeObjectURL(page.url)
        pages.splice(index, 1)
        clearResults(result)
        renderPages()
      })
      actions.appendChild(remove)
      card.append(image, actions)
      pagesHolder.appendChild(card)
    })
    syncScanBusyControls()
  }

  saveButton.addEventListener('click', async () => {
    if (!pages.length || addingToken !== null || savingToken !== null) return
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller
    const currentOperation = ++operation
    savingToken = currentOperation
    const selectedPages = [...pages]
    syncScanBusyControls()
    clearResults(result)
    try {
      const pdf = await PDFDocument.create()
      const margin = 24
      for (let index = 0; index < selectedPages.length; index += 1) {
        assertActiveScanOperation(controller.signal, currentOperation, operation, destroyed)
        setStatus(status, english
          ? `Writing page ${index + 1} of ${selectedPages.length} …`
          : `Schreibe Seite ${index + 1} von ${selectedPages.length} …`)
        const pageBytes = await selectedPages[index].blob.arrayBuffer()
        assertActiveScanOperation(controller.signal, currentOperation, operation, destroyed)
        const embedded = await pdf.embedJpg(pageBytes)
        assertActiveScanOperation(controller.signal, currentOperation, operation, destroyed)
        const page = pdf.addPage(A4)
        const scale = Math.min((A4[0] - margin * 2) / embedded.width, (A4[1] - margin * 2) / embedded.height)
        page.drawImage(embedded, {
          x: (A4[0] - embedded.width * scale) / 2,
          y: (A4[1] - embedded.height * scale) / 2,
          width: embedded.width * scale,
          height: embedded.height * scale,
        })
      }
      const bytes = await pdf.save()
      assertActiveScanOperation(controller.signal, currentOperation, operation, destroyed)
      validateScanOutputBytes(bytes.byteLength)
      const blob = pdfBlob(bytes)
      setStatus(status, '')
      renderResults(result, [{
        blob,
        name: 'scan.pdf',
        description: english
          ? `${selectedPages.length} ${selectedPages.length === 1 ? 'page' : 'pages'} · ${fmtKB(blob.size)}`
          : `${selectedPages.length} Seiten · ${fmtKB(blob.size)}`,
      }])
      localizeDownloadButton(result, english)
    } catch (error) {
      if (error instanceof ScanCancelledError || destroyed || currentOperation !== operation) return
      setStatus(status, error instanceof ScanLimitError
        ? scanLimitMessage(error, english)
        : english
          ? 'Error: The PDF could not be saved.'
          : 'Fehler: Die PDF konnte nicht gespeichert werden.', true)
    } finally {
      if (activeController === controller) activeController = null
      if (!destroyed && savingToken === currentOperation) {
        savingToken = null
        syncScanBusyControls()
      }
    }
  })

  cancelButton.addEventListener('click', () => {
    const wasSaving = savingToken !== null
    const wasAdding = addingToken !== null
    if (!wasSaving && !wasAdding) return
    operation += 1
    addingToken = null
    savingToken = null
    activeController?.abort()
    activeController = null
    if (wasSaving) clearResults(result)
    syncScanBusyControls()
    setStatus(status, wasSaving
      ? english
        ? 'Local PDF creation was cancelled. No result was kept.'
        : 'Die lokale PDF-Erstellung wurde abgebrochen. Es wurde kein Ergebnis behalten.'
      : english
        ? 'Adding the page was cancelled.'
        : 'Das Hinzufügen der Seite wurde abgebrochen.')
  })

  function syncScanBusyControls(): void {
    const busy = addingToken !== null || savingToken !== null
    setBusy(root, saveButton, busy)
    cancelButton.hidden = !busy
    cancelButton.disabled = !busy
    input.disabled = busy || pages.length >= SCAN_MAX_PAGES
    camera.disabled = input.disabled
    cameraButton.disabled = input.disabled
    mode.disabled = busy
    intensity.disabled = busy
    addButton.disabled = busy
    pagesHolder.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      button.disabled = busy
    })
    saveButton.disabled = busy || pages.length === 0
  }

  function clearCurrentPhoto(): void {
    window.clearTimeout(filterTimer)
    editor.setSource(null, null)
    corners = null
    cornerHint.hidden = true
    releaseCanvas(originalCanvas)
    originalCanvas = null
    controls.hidden = true
    addRow.hidden = true
    preview.hidden = true
    releaseCanvas(preview)
  }

  return () => {
    if (destroyed) return
    destroyed = true
    operation += 1
    addingToken = null
    savingToken = null
    activeController?.abort()
    activeController = null
    clearCurrentPhoto()
    editor.destroy()
    sortable.destroy()
    pages.forEach(({ url }) => URL.revokeObjectURL(url))
    pages.length = 0
    clearResults(result)
  }
}

function localizeDownloadButton(result: HTMLElement, english: boolean): void {
  if (english) result.querySelectorAll<HTMLButtonElement>('.btn').forEach((button) => { button.textContent = 'Download' })
}

function collectedPageBytes(pages: ScanPage[]): number {
  return pages.reduce((total, page) => total + page.blob.size, 0)
}

function scanLimitMessage(error: ScanLimitError, english: boolean): string {
  if (error.limit === 'pages') return english
    ? `Error: A scan is limited to ${SCAN_MAX_PAGES} pages.`
    : `Fehler: Ein Scan ist auf ${SCAN_MAX_PAGES} Seiten begrenzt.`
  if (error.limit === 'collected-bytes') return english
    ? 'Error: The collected page images exceed 128 MiB. Remove a page before continuing.'
    : 'Fehler: Die gesammelten Seitenbilder überschreiten 128 MiB. Entferne vor dem Fortfahren eine Seite.'
  return english
    ? 'Error: The resulting PDF exceeds the 150 MiB safety limit.'
    : 'Fehler: Die erzeugte PDF überschreitet die Sicherheitsgrenze von 150 MiB.'
}

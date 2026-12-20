import { OEM, createWorker } from 'tesseract.js'
import type { Worker as TesseractWorker } from 'tesseract.js'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, renderFileList, replaceExtension } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import { buildSearchablePdf, flattenOcrWords } from '../utils/pdfpolish-ocrpdf'
import type { OcrPdfPage, OcrWordBox } from '../utils/pdfpolish-ocrpdf'
import {
  OCR_MAX_OUTPUT_CHARACTERS,
  OCR_MAX_PDF_PAGES,
  OcrLimitError,
  OcrTextAccumulator,
  throwIfOcrAborted,
  validateOcrInput,
  validateOcrPageCount,
} from '../utils/ocr'
import { loadPdf, renderPdfPage } from '../utils/pdfjs'

const OCR_RUNTIME_BASE = '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/'
const OCR_IMAGE_WIDTH = 2_200
const OCR_PDF_PAGE_WIDTH = 1_800

export function mount({ root, locale, route }: ToolContext): () => void {
  const english = locale === 'en'
  const maxInputBytes = route.inputLimits?.max_input_bytes
  if (!maxInputBytes) throw new Error(english ? 'The OCR input limit is missing.' : 'Das OCR-Eingabelimit fehlt.')
  const copy = english ? {
    choose: 'Choose image or PDF',
    recognize: 'Recognize text',
    cancel: 'Cancel',
    cancelling: 'Stopping local recognition …',
    cancelled: 'Text recognition cancelled. No partial result was kept.',
    preparing: 'Preparing the local text engine',
    page: (current: number, total: number) => `Recognizing page ${current} of ${total} …`,
    image: 'Recognizing text …',
    complete: 'Text recognition complete.',
    empty: 'No text recognized.',
    output: 'Recognized text',
    copy: 'Copy',
    save: 'Save as TXT',
    language: 'Language',
    langBoth: 'German + English',
    langDe: 'German',
    langEn: 'English',
    savePdf: 'Save as searchable PDF',
    pdfWorking: 'Creating searchable PDF …',
    pdfReady: 'Searchable PDF created.',
    pdfFailed: 'The searchable PDF could not be created.',
    copied: 'Text copied.',
    selected: 'Text selected. Please copy it.',
    unsupported: 'Choose a supported image or PDF.',
    emptyInput: 'The selected file is empty.',
    tooLarge: 'The selected file exceeds the safe local size limit.',
    tooManyPages: `PDFs are limited to ${OCR_MAX_PDF_PAGES} pages per run.`,
    tooMuchText: `The result exceeds the safe limit of ${OCR_MAX_OUTPUT_CHARACTERS.toLocaleString('en')} characters.`,
    offline: 'The local OCR core or language data is not available offline yet. Open this tool once while online.',
    failed: 'The text could not be recognized locally.',
    limits: `German and English pages are processed one at a time. One PDF may contain up to ${OCR_MAX_PDF_PAGES} pages; output is limited to ${OCR_MAX_OUTPUT_CHARACTERS.toLocaleString('en')} characters.`,
    licence: 'Engine, core and underlying German/English trained data · Apache-2.0. The npm language-package metadata additionally declares MIT.',
  } : {
    choose: 'Bild oder PDF auswählen',
    recognize: 'Text erkennen',
    cancel: 'Abbrechen',
    cancelling: 'Stoppe lokale Texterkennung …',
    cancelled: 'Texterkennung abgebrochen. Es wurde kein Teilergebnis behalten.',
    preparing: 'Bereite lokale Texterkennung vor',
    page: (current: number, total: number) => `Erkenne Seite ${current} von ${total} …`,
    image: 'Erkenne Text …',
    complete: 'Texterkennung abgeschlossen.',
    empty: 'Kein Text erkannt.',
    output: 'Erkannter Text',
    copy: 'Kopieren',
    save: 'Als TXT sichern',
    language: 'Sprache',
    langBoth: 'Deutsch + Englisch',
    langDe: 'Deutsch',
    langEn: 'Englisch',
    savePdf: 'Als durchsuchbare PDF sichern',
    pdfWorking: 'Erstelle durchsuchbare PDF …',
    pdfReady: 'Durchsuchbare PDF erstellt.',
    pdfFailed: 'Die durchsuchbare PDF konnte nicht erstellt werden.',
    copied: 'Text kopiert.',
    selected: 'Text markiert. Bitte kopieren.',
    unsupported: 'Bitte ein unterstütztes Bild oder PDF auswählen.',
    emptyInput: 'Die gewählte Datei ist leer.',
    tooLarge: 'Die gewählte Datei überschreitet das sichere lokale Größenlimit.',
    tooManyPages: `PDFs sind pro Durchlauf auf ${OCR_MAX_PDF_PAGES} Seiten begrenzt.`,
    tooMuchText: `Das Ergebnis überschreitet das sichere Limit von ${OCR_MAX_OUTPUT_CHARACTERS.toLocaleString('de-DE')} Zeichen.`,
    offline: 'OCR-Kern oder Sprachdaten fehlen offline noch. Bitte dieses Werkzeug einmal online öffnen.',
    failed: 'Der Text konnte nicht lokal erkannt werden.',
    limits: `Deutsche und englische Seiten werden nacheinander verarbeitet. Ein PDF darf höchstens ${OCR_MAX_PDF_PAGES} Seiten enthalten; die Ausgabe ist auf ${OCR_MAX_OUTPUT_CHARACTERS.toLocaleString('de-DE')} Zeichen begrenzt.`,
    licence: 'Engine, Kern und zugrunde liegende deutsche/englische Trainingsdaten · Apache-2.0. Die npm-Paketmetadaten nennen zusätzlich MIT.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="ocr-file"><b>${copy.choose}</b>${english ? 'German · English' : 'Deutsch · Englisch'}</label>
    <input class="visually-hidden" id="ocr-file" type="file" accept="image/*,.heic,.heif,application/pdf,.pdf">
    <div class="filelist" id="ocr-list"></div>
    <div class="row">
      <label class="lbl" for="ocr-language">${copy.language}</label>
      <select id="ocr-language">
        <option value="deu+eng" selected>${copy.langBoth}</option>
        <option value="deu">${copy.langDe}</option>
        <option value="eng">${copy.langEn}</option>
      </select>
    </div>
    <div class="btn-row"><button class="btn" id="ocr-go" type="button" disabled>${copy.recognize}</button><button class="btn ghost" id="ocr-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="ocr-status" role="status" aria-live="polite"></div>
    <div id="ocr-output" hidden>
      <div class="frow"><label class="fl" for="ocr-text">${copy.output}</label><textarea id="ocr-text" maxlength="${OCR_MAX_OUTPUT_CHARACTERS}" spellcheck="true"></textarea></div>
      <div class="btn-row" id="ocr-actions"><button class="btn ghost" id="ocr-copy" type="button">${copy.copy}</button><button class="btn ghost" id="ocr-pdf" type="button" disabled>${copy.savePdf}</button></div>
    </div>
    <p class="license-note">${copy.limits}</p>
    <p class="license-note">${copy.licence}</p>
  `)
  const input = required<HTMLInputElement>(root, '#ocr-file')
  const list = required<HTMLElement>(root, '#ocr-list')
  const languageSelect = required<HTMLSelectElement>(root, '#ocr-language')
  const pdfButton = required<HTMLButtonElement>(root, '#ocr-pdf')
  const button = required<HTMLButtonElement>(root, '#ocr-go')
  const cancelButton = required<HTMLButtonElement>(root, '#ocr-cancel')
  const status = required<HTMLElement>(root, '#ocr-status')
  const output = required<HTMLElement>(root, '#ocr-output')
  const text = required<HTMLTextAreaElement>(root, '#ocr-text')
  const copyButton = required<HTMLButtonElement>(root, '#ocr-copy')
  const actions = required<HTMLElement>(root, '#ocr-actions')
  let file: File | null = null
  let resultFilename: string | null = null
  let resultBase = ''
  let ocrPages: OcrPdfPage[] = []
  let activeController: AbortController | null = null
  let activeWorker: TesseractWorker | null = null
  let operation = 0
  let processing = false
  let destroyed = false

  function clearOutput(): void {
    clearResultDownloads(output)
    output.hidden = true
    delete output.dataset.resultReady
    text.value = ''
    resultFilename = null
    ocrPages = []
  }

  function updateDownload(): void {
    clearResultDownloads(output)
    if (!resultFilename || output.hidden) return
    if (text.value.length > OCR_MAX_OUTPUT_CHARACTERS) {
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${copy.tooMuchText}`, true)
      return
    }
    actions.appendChild(createResultDownload(
      output,
      new Blob([text.value], { type: 'text/plain;charset=utf-8' }),
      resultFilename,
      { label: copy.save },
    ))
  }

  function inputError(error: OcrLimitError): string {
    if (error.code === 'empty-input') return copy.emptyInput
    if (error.code === 'input-too-large') return copy.tooLarge
    if (error.code === 'page-limit') return copy.tooManyPages
    if (error.code === 'text-limit') return copy.tooMuchText
    return copy.unsupported
  }

  function updateControls(): void {
    button.disabled = processing || !file
    cancelButton.hidden = !processing
    cancelButton.disabled = !processing || activeController?.signal.aborted === true
    input.disabled = processing
    languageSelect.disabled = processing
    pdfButton.disabled = processing || ocrPages.length === 0
  }

  async function savePdf(): Promise<void> {
    if (!ocrPages.length || processing) return
    pdfButton.disabled = true
    try {
      setStatus(status, copy.pdfWorking)
      const blob = new Blob([await buildSearchablePdf(ocrPages) as BlobPart], { type: 'application/pdf' })
      if (destroyed) return
      const link = createResultDownload(output, blob, replaceExtension(resultBase, english ? '-searchable.pdf' : '-durchsuchbar.pdf'), { label: copy.savePdf })
      link.dataset.ocrPdf = 'true'
      actions.appendChild(link)
      setStatus(status, copy.pdfReady)
    } catch {
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${copy.pdfFailed}`, true)
    } finally {
      updateControls()
    }
  }

  const handleInput = (): void => {
    operation += 1
    const selected = input.files?.[0] ?? null
    file = null
    clearOutput()
    setStatus(status, '')
    if (selected) {
      try {
        validateOcrInput(selected, maxInputBytes)
        file = selected
      } catch (error) {
        input.value = ''
        if (error instanceof OcrLimitError) setStatus(status, `${english ? 'Error' : 'Fehler'}: ${inputError(error)}`, true)
        else setStatus(status, `${english ? 'Error' : 'Fehler'}: ${copy.unsupported}`, true)
      }
    }
    renderFileList(list, file ? [file] : [])
    updateControls()
  }

  const handleCancel = (): void => {
    if (!processing || !activeController || activeController.signal.aborted) return
    activeController.abort()
    cancelButton.disabled = true
    setStatus(status, copy.cancelling)
  }

  const handleRecognition = async (): Promise<void> => {
    if (!file || processing) return
    const source = file
    let kind: ReturnType<typeof validateOcrInput>
    try {
      kind = validateOcrInput(source, maxInputBytes)
    } catch (error) {
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${error instanceof OcrLimitError ? inputError(error) : copy.unsupported}`, true)
      return
    }

    const currentOperation = ++operation
    const controller = new AbortController()
    activeController = controller
    processing = true
    setBusy(root, button, true)
    updateControls()
    clearOutput()
    let worker: TesseractWorker | null = null
    let pdf: PDFDocumentProxy | null = null
    try {
      const base = new URL(OCR_RUNTIME_BASE, window.location.origin)
      if (base.origin !== window.location.origin) throw new Error('Only local OCR assets are allowed.')
      worker = await createWorker(languages(languageSelect.value), OEM.LSTM_ONLY, {
        workerPath: new URL('worker.min.js', base).href,
        workerBlobURL: false,
        corePath: new URL('tesseract-core-lstm.js', base).href,
        langPath: new URL('lang/', base).href,
        cacheMethod: 'none',
        gzip: true,
        logger: ({ progress }) => {
          if (!destroyed && currentOperation === operation && !controller.signal.aborted) {
            setStatus(status, `${copy.preparing} … ${Math.round(progress * 100)} %`)
          }
        },
        errorHandler: () => {},
      })
      activeWorker = worker
      throwIfCurrentOcrStopped(currentOperation, controller.signal, source)

      const recognised = new OcrTextAccumulator(english ? '\n\n--- Page ---\n\n' : '\n\n--- Seite ---\n\n')
      const collected: OcrPdfPage[] = []
      if (kind === 'pdf') {
        const bytes = await source.arrayBuffer()
        throwIfCurrentOcrStopped(currentOperation, controller.signal, source)
        pdf = await loadPdf(bytes)
        validateOcrPageCount(pdf.numPages)
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          throwIfCurrentOcrStopped(currentOperation, controller.signal, source)
          setStatus(status, copy.page(pageNumber, pdf.numPages))
          const page = await pdf.getPage(pageNumber)
          let canvas: HTMLCanvasElement | null = null
          try {
            canvas = await renderPdfPage(page, OCR_PDF_PAGE_WIDTH, controller.signal)
            throwIfCurrentOcrStopped(currentOperation, controller.signal, source)
            const result = await runOcrWorkerJob(worker.recognize(canvas, {}, { blocks: true }), controller.signal)
            throwIfCurrentOcrStopped(currentOperation, controller.signal, source)
            recognised.append(result.data.text)
            const viewport = page.getViewport({ scale: 1 })
            collected.push(await collectOcrPage(canvas, flattenOcrWords(result.data.blocks), viewport.width, viewport.height))
          } finally {
            releaseCanvas(canvas)
            page.cleanup()
          }
        }
      } else {
        setStatus(status, copy.image)
        const image = await decodeImage(source, { signal: controller.signal, maxInputBytes })
        let canvas: HTMLCanvasElement | null = null
        try {
          canvas = toCanvas(image, OCR_IMAGE_WIDTH)
          fillJpegBackground(canvas)
          const result = await runOcrWorkerJob(worker.recognize(canvas, {}, { blocks: true }), controller.signal)
          throwIfCurrentOcrStopped(currentOperation, controller.signal, source)
          recognised.append(result.data.text)
          collected.push(await collectOcrPage(canvas, flattenOcrWords(result.data.blocks), canvas.width * 72 / 150, canvas.height * 72 / 150))
        } finally {
          releaseCanvas(canvas)
          image.dispose()
        }
      }
      throwIfCurrentOcrStopped(currentOperation, controller.signal, source)
      text.value = recognised.toString()
      ocrPages = collected
      resultFilename = replaceExtension(source.name, 'txt')
      resultBase = source.name
      output.hidden = false
      output.dataset.resultReady = 'true'
      updateDownload()
      setStatus(status, text.value ? copy.complete : copy.empty)
    } catch (error) {
      if (destroyed || currentOperation !== operation) return
      if (controller.signal.aborted || isAbortError(error)) setStatus(status, copy.cancelled)
      else if (error instanceof OcrLimitError) setStatus(status, `${english ? 'Error' : 'Fehler'}: ${inputError(error)}`, true)
      else setStatus(status, `${english ? 'Error' : 'Fehler'}: ${navigator.onLine ? copy.failed : copy.offline}`, true)
    } finally {
      if (pdf) await pdf.destroy().catch(() => {})
      if (worker) await worker.terminate().catch(() => {})
      if (activeWorker === worker) activeWorker = null
      if (activeController === controller) activeController = null
      if (!destroyed && currentOperation === operation) {
        processing = false
        setBusy(root, button, false)
        updateControls()
      }
    }
  }

  function throwIfCurrentOcrStopped(currentOperation: number, signal: AbortSignal, source: File): void {
    throwIfOcrAborted(signal)
    if (destroyed || currentOperation !== operation || file !== source) {
      throw new DOMException('Local OCR was cancelled.', 'AbortError')
    }
  }

  const handleCopy = async (): Promise<void> => {
    if (text.value.length > OCR_MAX_OUTPUT_CHARACTERS) {
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${copy.tooMuchText}`, true)
      return
    }
    try {
      await navigator.clipboard.writeText(text.value)
      setStatus(status, copy.copied)
    } catch {
      text.select()
      setStatus(status, copy.selected)
    }
  }

  input.addEventListener('change', handleInput)
  button.addEventListener('click', handleRecognition)
  cancelButton.addEventListener('click', handleCancel)
  copyButton.addEventListener('click', handleCopy)
  pdfButton.addEventListener('click', savePdf)
  text.addEventListener('input', updateDownload)

  return () => {
    if (destroyed) return
    destroyed = true
    operation += 1
    activeController?.abort()
    void activeWorker?.terminate()
    input.removeEventListener('change', handleInput)
    button.removeEventListener('click', handleRecognition)
    cancelButton.removeEventListener('click', handleCancel)
    copyButton.removeEventListener('click', handleCopy)
    pdfButton.removeEventListener('click', savePdf)
    text.removeEventListener('input', updateDownload)
    clearOutput()
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function languages(value: string): string[] {
  return value === 'deu' ? ['deu'] : value === 'eng' ? ['eng'] : ['deu', 'eng']
}

async function collectOcrPage(canvas: HTMLCanvasElement, words: OcrWordBox[], pageWidth: number, pageHeight: number): Promise<OcrPdfPage> {
  const copyCanvas = document.createElement('canvas')
  copyCanvas.width = canvas.width
  copyCanvas.height = canvas.height
  try {
    const context = copyCanvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable.')
    context.drawImage(canvas, 0, 0)
    fillJpegBackground(copyCanvas)
    const blob = await canvasBlob(copyCanvas, 'image/jpeg', .85)
    return {
      jpeg: new Uint8Array(await blob.arrayBuffer()),
      imageWidth: canvas.width,
      imageHeight: canvas.height,
      pageWidth,
      pageHeight,
      words,
    }
  } finally {
    releaseCanvas(copyCanvas)
  }
}

function runOcrWorkerJob<T>(job: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('Local OCR was cancelled.', 'AbortError'))
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      callback()
    }
    const abort = (): void => finish(() => reject(new DOMException('Local OCR was cancelled.', 'AbortError')))
    signal.addEventListener('abort', abort, { once: true })
    void job.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    )
  })
}

import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import {
  normalisePageNumberStart,
} from '../utils/pdf-numbers'
import type { PdfPageNumberPosition, PdfPageNumberStyle } from '../utils/pdf-numbers'
import { pdfBlob } from '../utils/pdf'
import { numberPdf, PolishError } from '../utils/pdfpolish-pdf'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'page numbers are added locally',
    position: 'Position',
    center: 'Bottom centre',
    right: 'Bottom right',
    bottom: 'Bottom',
    top: 'Top',
    centre: 'centre',
    leftPos: 'left',
    rightPos: 'right',
    skip: 'Skip first page',
    start: 'Start number',
    format: 'Format',
    plain: '1, 2, 3',
    detailed: 'Page 1 of N',
    save: 'Add page numbers',
    cancel: 'Cancel',
    cancelled: 'Numbering cancelled.',
    unsupported: 'Choose a PDF file.',
    working: (page: number, total: number) => `Adding number ${page} of ${total} …`,
    ready: (pages: number) => `${pages} ${pages === 1 ? 'page' : 'pages'} numbered locally.`,
    failed: 'The page numbers could not be added.',
  } : {
    choose: 'PDF auswählen',
    drop: 'Seitenzahlen werden lokal eingefügt',
    position: 'Position',
    center: 'unten mittig',
    right: 'unten rechts',
    bottom: 'Unten',
    top: 'Oben',
    centre: 'mittig',
    leftPos: 'links',
    rightPos: 'rechts',
    skip: 'Erste Seite überspringen',
    start: 'Startnummer',
    format: 'Format',
    plain: '1, 2, 3',
    detailed: 'Seite 1 von N',
    save: 'Seitenzahlen einfügen',
    cancel: 'Abbrechen',
    cancelled: 'Nummerierung abgebrochen.',
    unsupported: 'Bitte eine PDF-Datei auswählen.',
    working: (page: number, total: number) => `Füge Zahl ${page} von ${total} ein …`,
    ready: (pages: number) => `${pages} ${pages === 1 ? 'Seite' : 'Seiten'} lokal nummeriert.`,
    failed: 'Die Seitenzahlen konnten nicht eingefügt werden.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfnumbers-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfnumbers-file" type="file" accept="application/pdf,.pdf">
    <details class="adv-options">
      <summary>${english ? 'Advanced options' : 'Erweiterte Optionen'}</summary>
      <div class="adv-options-body">
        <div class="row">
          <label class="lbl" for="pdfnumbers-position">${copy.position}</label>
          <select id="pdfnumbers-position">
            <option value="bottom-center">${copy.bottom} · ${copy.centre}</option>
            <option value="bottom-right">${copy.bottom} · ${copy.rightPos}</option>
            <option value="bottom-left">${copy.bottom} · ${copy.leftPos}</option>
            <option value="top-center">${copy.top} · ${copy.centre}</option>
            <option value="top-right">${copy.top} · ${copy.rightPos}</option>
            <option value="top-left">${copy.top} · ${copy.leftPos}</option>
          </select>
          <label class="lbl" for="pdfnumbers-start">${copy.start}</label>
          <input id="pdfnumbers-start" type="number" min="1" step="1" value="1" inputmode="numeric">
        </div>
        <div class="row">
          <label class="lbl" for="pdfnumbers-format">${copy.format}</label>
          <select id="pdfnumbers-format">
            <option value="plain">${copy.plain}</option>
            <option value="slash-total">1 / N</option>
            <option value="page-of-total">${copy.detailed}</option>
          </select>
          <label class="lbl" for="pdfnumbers-skip">${copy.skip}</label>
          <input id="pdfnumbers-skip" type="checkbox">
        </div>
      </div>
    </details>
    <div class="filelist" id="pdfnumbers-list"></div>
    <div class="btn-row"><button class="btn" id="pdfnumbers-go" type="button" disabled>${copy.save}</button><button class="btn ghost" id="pdfnumbers-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="pdfnumbers-status" role="status" aria-live="polite"></div>
    <div class="result" id="pdfnumbers-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#pdfnumbers-file')
  const position = required<HTMLSelectElement>(root, '#pdfnumbers-position')
  const start = required<HTMLInputElement>(root, '#pdfnumbers-start')
  const format = required<HTMLSelectElement>(root, '#pdfnumbers-format')
  const skip = required<HTMLInputElement>(root, '#pdfnumbers-skip')
  const list = required<HTMLElement>(root, '#pdfnumbers-list')
  const button = required<HTMLButtonElement>(root, '#pdfnumbers-go')
  const cancelButton = required<HTMLButtonElement>(root, '#pdfnumbers-cancel')
  const status = required<HTMLElement>(root, '#pdfnumbers-status')
  const result = required<HTMLElement>(root, '#pdfnumbers-result')

  let file: File | null = null
  let disposed = false
  let operation = 0
  let activeController: AbortController | null = null

  input.addEventListener('change', () => {
    activeController?.abort()
    activeController = null
    const selected = input.files?.[0] ?? null
    file = selected && isPdfFile(selected) ? selected : null
    renderFileList(list, file ? [file] : [])
    clearResults(result)
    button.disabled = !file
    setStatus(status, selected && !file ? copy.unsupported : '')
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
    if (!file || disposed) return
    const source = file
    const selectedPosition = position.value as PdfPageNumberPosition
    const selectedStyle = format.value as PdfPageNumberStyle
    const skipFirst = skip.checked
    const firstNumber = normalisePageNumberStart(start.valueAsNumber)
    start.value = String(firstNumber)
    const currentOperation = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller

    setBusy(root, button, true)
    setControlsDisabled(true)
    cancelButton.hidden = false
    cancelButton.disabled = false
    clearResults(result)

    try {
      const inputBytes = await source.arrayBuffer()
      if (controller.signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
      const output = await numberPdf(inputBytes, {
        position: selectedPosition,
        style: selectedStyle,
        startNumber: firstNumber,
        skipFirst,
        locale,
      }, (completed, total) => {
        if (disposed || currentOperation !== operation || controller.signal.aborted) return
        setStatus(status, copy.working(completed, total))
      }, controller.signal)
      const blob = pdfBlob(output.data)
      if (disposed || currentOperation !== operation || controller.signal.aborted) return
      renderResults(result, [{
        blob,
        name: replaceExtension(source.name, english ? '-numbered.pdf' : '-nummeriert.pdf'),
        description: `${copy.ready(output.pageCount)} · ${fmtKB(blob.size)}`,
      }])
      setStatus(status, copy.ready(output.pageCount))
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        setStatus(status, copy.cancelled)
      } else if (error instanceof PolishError && error.code === 'encrypted') {
        setStatus(status, english ? 'Encrypted PDFs are not supported.' : 'Verschlüsselte PDFs werden nicht unterstützt.', true)
      } else setStatus(status, copy.failed, true)
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed && currentOperation === operation) {
        setBusy(root, button, false)
        setControlsDisabled(false)
        cancelButton.hidden = true
        cancelButton.disabled = false
        button.disabled = !file
      }
    }
  })

  function setControlsDisabled(disabled: boolean): void {
    input.disabled = disabled
    position.disabled = disabled
    start.disabled = disabled
    format.disabled = disabled
    skip.disabled = disabled
  }

  return () => {
    disposed = true
    activeController?.abort()
    activeController = null
    operation += 1
    clearResults(result)
  }
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { createZipBundleResult } from '../utils/zip-bundle'
import type { DownloadResult } from '../utils/files'
import { pdfBlob } from '../utils/pdf'
import { PdfWorkerError, runPdfWorker } from '../utils/pdf-worker'

type SplitMode = 'each' | 'ranges' | 'chunk100'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'One PDF',
    mode: 'Split into',
    each: 'Every page as a separate PDF',
    ranges: 'Selected page ranges',
    chunk100: '100-page chunks (Claude visual-safe)',
    chunk100Hint: 'PDFs over 100 pages lose visual/chart processing in Claude — this splits automatically into 1–100, 101–200, …',
    rangeLabel: 'Pages',
    rangeHint: 'Separate outputs with commas, for example 1-3, 5.',
    action: 'Split PDF',
    reading: 'Reading PDF …',
    writing: 'Creating file',
    done: 'PDF split.',
    page: 'Page',
    pages: 'Pages',
    onePage: '1 page',
    multiplePages: 'pages',
    part: 'part',
    empty: 'Enter at least one page or range.',
    invalidFormat: 'Use page numbers and ranges separated by commas, for example 1-3, 5.',
    invalidPage: 'Page numbers must be whole numbers starting at 1.',
    reversed: 'The first page of a range must not be after its last page.',
    bounds: (count: number) => `This PDF has ${count} ${count === 1 ? 'page' : 'pages'}. Enter pages from 1 to ${count}.`,
    noPages: 'The PDF contains no pages.',
    encrypted: 'Encrypted PDFs are not supported.',
    failed: 'The PDF could not be split. Encrypted PDFs are not supported.',
  } : {
    choose: 'PDF auswählen',
    drop: 'Eine PDF-Datei',
    mode: 'Aufteilen in',
    each: 'Jede Seite als eigene PDF',
    ranges: 'Ausgewählte Seitenbereiche',
    chunk100: '100-Seiten-Blöcke (Claude-visuell-sicher)',
    chunk100Hint: 'Über 100 Seiten ignoriert Claude Grafiken/Diagramme — teilt automatisch in 1–100, 101–200, …',
    rangeLabel: 'Seiten',
    rangeHint: 'Ausgaben mit Kommas trennen, zum Beispiel 1-3, 5.',
    action: 'PDF aufteilen',
    reading: 'Lese PDF …',
    writing: 'Erstelle Datei',
    done: 'PDF aufgeteilt.',
    page: 'Seite',
    pages: 'Seiten',
    onePage: '1 Seite',
    multiplePages: 'Seiten',
    part: 'teil',
    empty: 'Mindestens eine Seite oder einen Bereich eingeben.',
    invalidFormat: 'Seitenzahlen und Bereiche mit Kommas trennen, zum Beispiel 1-3, 5.',
    invalidPage: 'Seitenzahlen müssen ganze Zahlen ab 1 sein.',
    reversed: 'Die erste Seite eines Bereichs darf nicht hinter der letzten liegen.',
    bounds: (count: number) => `Diese PDF hat ${count} ${count === 1 ? 'Seite' : 'Seiten'}. Bitte Seiten von 1 bis ${count} eingeben.`,
    noPages: 'Die PDF enthält keine Seiten.',
    encrypted: 'Verschlüsselte PDFs werden nicht unterstützt.',
    failed: 'Die PDF konnte nicht aufgeteilt werden. Verschlüsselte PDFs werden nicht unterstützt.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfsplit-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfsplit-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfsplit-list"></div>
    <fieldset class="pdfsplit-mode">
      <legend>${copy.mode}</legend>
      <div class="pdfsplit-options">
        <label class="pdfsplit-option"><input id="pdfsplit-each" name="pdfsplit-mode" type="radio" value="each"${params.mode === 'ranges' || params.mode === 'chunk100' ? '' : ' checked'}><span>${copy.each}</span></label>
        <label class="pdfsplit-option"><input id="pdfsplit-ranges" name="pdfsplit-mode" type="radio" value="ranges"${params.mode === 'ranges' ? ' checked' : ''}><span>${copy.ranges}</span></label>
        <label class="pdfsplit-option"><input id="pdfsplit-chunk100" name="pdfsplit-mode" type="radio" value="chunk100"${params.mode === 'chunk100' ? ' checked' : ''}><span>${copy.chunk100}</span></label>
      </div>
      <p class="pdfsplit-hint" id="pdfsplit-chunk100-hint" hidden>${copy.chunk100Hint}</p>
    </fieldset>
    <div class="frow pdfsplit-range" id="pdfsplit-range-row" hidden>
      <label class="fl" for="pdfsplit-range">${copy.rangeLabel}</label>
      <input id="pdfsplit-range" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="1-3, 5" aria-describedby="pdfsplit-range-hint">
      <p class="pdfsplit-hint" id="pdfsplit-range-hint">${copy.rangeHint}</p>
    </div>
    <div class="btn-row"><button class="btn" id="pdfsplit-go" type="button" disabled>${copy.action}</button></div>
    <div class="status" id="pdfsplit-status" role="status"></div>
    <div class="result" id="pdfsplit-result"></div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#pdfsplit-file')
  const fileList = required<HTMLElement>(root, '#pdfsplit-list')
  const eachRadio = required<HTMLInputElement>(root, '#pdfsplit-each')
  const rangesRadio = required<HTMLInputElement>(root, '#pdfsplit-ranges')
  const chunk100Radio = required<HTMLInputElement>(root, '#pdfsplit-chunk100')
  const chunk100Hint = required<HTMLElement>(root, '#pdfsplit-chunk100-hint')
  const rangeRow = required<HTMLElement>(root, '#pdfsplit-range-row')
  const rangeInput = required<HTMLInputElement>(root, '#pdfsplit-range')
  const button = required<HTMLButtonElement>(root, '#pdfsplit-go')
  const status = required<HTMLElement>(root, '#pdfsplit-status')
  const result = required<HTMLElement>(root, '#pdfsplit-result')
  let file: File | null = null
  let busy = false
  let disposed = false
  let operation = 0
  let activeController: AbortController | null = null

  function mode(): SplitMode {
    if (chunk100Radio.checked) return 'chunk100'
    return rangesRadio.checked ? 'ranges' : 'each'
  }

  function updateControls(): void {
    rangeRow.hidden = mode() !== 'ranges'
    chunk100Hint.hidden = mode() !== 'chunk100'
    button.disabled = busy || !file || (mode() === 'ranges' && !rangeInput.value.trim())
  }

  function invalidateResult(): void {
    activeController?.abort()
    activeController = null
    operation += 1
    clearResults(result)
    setStatus(status, '')
    updateControls()
  }

  updateControls()

  fileInput.addEventListener('change', () => {
    file = fileInput.files?.[0] ?? null
    renderFileList(fileList, file ? [file] : [])
    invalidateResult()
  })
  eachRadio.addEventListener('change', invalidateResult)
  rangesRadio.addEventListener('change', invalidateResult)
  chunk100Radio.addEventListener('change', invalidateResult)
  rangeInput.addEventListener('input', invalidateResult)

  button.addEventListener('click', async () => {
    if (!file || busy) return
    const sourceFile = file
    const selectedMode = mode()
    const rangeValue = rangeInput.value
    const currentOperation = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    busy = true
    setBusy(root, button, true)
    fileInput.disabled = true
    eachRadio.disabled = true
    rangesRadio.disabled = true
    chunk100Radio.disabled = true
    rangeInput.disabled = true
    clearResults(result)

    try {
      setStatus(status, copy.reading)
      const input = await sourceFile.arrayBuffer()
      if (controller.signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
      const split = await runPdfWorker({
        operation: 'split',
        input,
        options: { mode: selectedMode, range: rangeValue },
      }, {
        signal: controller.signal,
        onProgress: ({ completed, total }) => {
          if (disposed || currentOperation !== operation || controller.signal.aborted) return
          setStatus(status, `${copy.writing} ${completed} ${english ? 'of' : 'von'} ${total} …`)
        },
      })
      const outputs: DownloadResult[] = []

      for (let index = 0; index < split.outputs.length; index += 1) {
        if (disposed || currentOperation !== operation) return
        const output = split.outputs[index]
        const blob = pdfBlob(new Uint8Array(output.data))
        const pageSpan = output.first === output.last ? String(output.first) : `${output.first}-${output.last}`
        const suffix = selectedMode === 'each'
          ? `-${english ? 'page' : 'seite'}-${pageSpan}.pdf`
          : `-${copy.part}-${index + 1}-${english ? (output.first === output.last ? 'page' : 'pages') : (output.first === output.last ? 'seite' : 'seiten')}-${pageSpan}.pdf`
        outputs.push({
          blob,
          name: replaceExtension(sourceFile.name, suffix),
          description: `${output.first === output.last ? copy.page : copy.pages} ${output.first === output.last ? output.first : `${output.first}–${output.last}`} · ${output.pageCount === 1 ? copy.onePage : `${output.pageCount} ${copy.multiplePages}`} · ${fmtKB(blob.size)}`,
        })
      }

      if (disposed || currentOperation !== operation) return
      const bundle = await createZipBundleResult(
        outputs,
        replaceExtension(sourceFile.name, english ? '-split.zip' : '-geteilt.zip'),
        locale,
        controller.signal,
      )
      if (disposed || currentOperation !== operation) return
      renderResults(result, bundle ? [bundle, ...outputs] : outputs)
      setStatus(status, `${copy.done} ${outputs.length} ${english ? (outputs.length === 1 ? 'file' : 'files') : (outputs.length === 1 ? 'Datei' : 'Dateien')}.`)
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      if (!controller.signal.aborted) setStatus(status, rangeErrorMessage(error, copy), true)
    } finally {
      if (activeController === controller) activeController = null
      busy = false
      if (!disposed) {
        setBusy(root, button, false)
        fileInput.disabled = false
        eachRadio.disabled = false
        rangesRadio.disabled = false
        chunk100Radio.disabled = false
        rangeInput.disabled = false
        updateControls()
      }
    }
  })

  return () => {
    disposed = true
    activeController?.abort()
    activeController = null
    operation += 1
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function rangeErrorMessage(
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

import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderResults } from '../utils/files'
import { createSortableFiles } from '../utils/pdfpolish-files'
import type { PdfMergePageSize } from '../utils/pdf-merge-normalize'
import { pdfBlob } from '../utils/pdf'
import { runPdfWorker } from '../utils/pdf-worker'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  setTrustedMarkup(root, `
    <label class="drop" for="merge-file"><b>${english ? 'Choose PDFs' : 'PDFs auswählen'}</b>${english ? 'At least two files' : 'Mindestens zwei Dateien'}</label>
    <input class="visually-hidden" id="merge-file" type="file" accept="application/pdf,.pdf" multiple>
    <input class="visually-hidden" id="merge-add" type="file" accept="application/pdf,.pdf" multiple>
    <div class="filelist" id="merge-list"></div>
    <p class="license-note" id="merge-hint" hidden>${english ? 'Drag the files to change the order. Pages are automatically matched to the same width and height.' : 'Dateien ziehen, um die Reihenfolge zu ändern. Alle Seiten werden automatisch auf dieselbe Breite und Höhe angepasst.'}</p>
    <details class="adv-options" id="merge-adv">
      <summary>${english ? 'Advanced options' : 'Erweiterte Optionen'}</summary>
      <div class="adv-options-body">
        <div class="frow">
          <label class="fl" for="merge-pagesize">${english ? 'Page size normalization' : 'Seitengröße vereinheitlichen'}</label>
          <select id="merge-pagesize">
            <option value="match-first" selected>${english ? 'Match first page (recommended)' : 'An erste Seite anpassen (empfohlen)'}</option>
            <option value="a4">${english ? 'Uniform A4 (210 × 297 mm)' : 'Einheitlich A4 (210 × 297 mm)'}</option>
            <option value="letter">${english ? 'Uniform US Letter' : 'Einheitlich US Letter'}</option>
            <option value="original">${english ? 'Keep original sizes (preserves links & forms)' : 'Originalgrößen behalten (erhält Links & Formulare)'}</option>
          </select>
          <p class="pdfsplit-hint">${english ? 'Pages that already match the target size stay untouched. Resized pages are rendered as static vector layers (links/form fields on those pages are flattened).' : 'Bereits passende Seiten bleiben unverändert. Skalierte Seiten werden als statische Vektorebene eingebettet (Links/Formularfelder auf diesen Seiten werden abgeflacht).'}</p>
        </div>
      </div>
    </details>
    <div class="btn-row"><button class="btn ghost" id="merge-more" type="button" hidden>${english ? 'Add more files' : 'Weitere Dateien hinzufügen'}</button><button class="btn" id="merge-go" type="button" disabled>${english ? 'Merge PDFs' : 'Zusammenfügen'}</button></div>
    <div class="status" id="merge-status" role="status"></div>
    <div class="result" id="merge-result"></div>
  `)
  const input = required<HTMLInputElement>(root, '#merge-file')
  const addInput = required<HTMLInputElement>(root, '#merge-add')
  const moreButton = required<HTMLButtonElement>(root, '#merge-more')
  const hint = required<HTMLElement>(root, '#merge-hint')
  const pageSizeSelect = required<HTMLSelectElement>(root, '#merge-pagesize')
  const list = required<HTMLElement>(root, '#merge-list')
  const button = required<HTMLButtonElement>(root, '#merge-go')
  const status = required<HTMLElement>(root, '#merge-status')
  const result = required<HTMLElement>(root, '#merge-result')
  let files: File[] = []
  let activeController: AbortController | null = null
  let disposed = false
  const sortable = createSortableFiles(list, (next) => {
    files = next
    button.disabled = files.length < 2
    moreButton.hidden = files.length === 0
    hint.hidden = files.length < 2
  })

  function selectionChanged(): void {
    activeController?.abort()
    activeController = null
    clearResults(result)
    setStatus(status, files.length === 1 ? (english ? 'Please choose at least two PDFs.' : 'Bitte mindestens zwei PDFs wählen.') : '')
  }

  input.addEventListener('change', () => {
    sortable.set(Array.from(input.files ?? []))
    selectionChanged()
  })
  moreButton.addEventListener('click', () => addInput.click())
  addInput.addEventListener('change', () => {
    sortable.add(Array.from(addInput.files ?? []))
    addInput.value = ''
    selectionChanged()
  })

  button.addEventListener('click', async () => {
    if (files.length < 2) return
    const sourceFiles = [...files]
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    setBusy(root, button, true)
    input.disabled = true
    addInput.disabled = true
    moreButton.disabled = true
    pageSizeSelect.disabled = true
    clearResults(result)
    try {
      const inputs: ArrayBuffer[] = []
      for (const file of sourceFiles) {
        setStatus(status, `${english ? 'Reading' : 'Lese'} ${file.name} …`)
        inputs.push(await file.arrayBuffer())
        if (controller.signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
      }
      const pageSize = pageSizeSelect.value as PdfMergePageSize
      const output = await runPdfWorker({ operation: 'merge', inputs, options: { pageSize } }, {
        signal: controller.signal,
        onProgress: ({ completed, total }) => {
          if (controller.signal.aborted || disposed) return
          setStatus(status, `${english ? 'Merging PDF' : 'Verbinde PDF'} ${completed} ${english ? 'of' : 'von'} ${total} …`)
        },
      })
      if (controller.signal.aborted || disposed) return
      const blob = pdfBlob(new Uint8Array(output.data))
      setStatus(status, '')
      const normalizedNote = output.normalizedCount
        ? english
          ? ` · ${output.normalizedCount} ${output.normalizedCount === 1 ? 'page' : 'pages'} resized to match`
          : ` · ${output.normalizedCount} ${output.normalizedCount === 1 ? 'Seite' : 'Seiten'} angepasst`
        : ''
      renderResults(result, [{
        blob,
        name: english ? 'merged.pdf' : 'zusammengefuegt.pdf',
        description: english
          ? `${output.pageCount} ${output.pageCount === 1 ? 'page' : 'pages'}${normalizedNote} · ${fmtKB(blob.size)}`
          : `${output.pageCount} Seiten${normalizedNote} · ${fmtKB(blob.size)}`,
      }])
      localizeDownloadButton(result, english)
    } catch {
      if (!controller.signal.aborted && !disposed) {
        setStatus(status, english
          ? 'Error: The PDFs could not be merged. (encrypted PDFs are not supported)'
          : 'Fehler: PDFs konnten nicht verbunden werden. (verschlüsselte PDFs werden nicht unterstützt)', true)
      }
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed) {
        setBusy(root, button, false)
        input.disabled = false
        addInput.disabled = false
        moreButton.disabled = false
        pageSizeSelect.disabled = false
        button.disabled = files.length < 2
      }
    }
  })

  return () => {
    disposed = true
    sortable.destroy()
    activeController?.abort()
    activeController = null
    files = []
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function localizeDownloadButton(result: HTMLElement, english: boolean): void {
  if (english) result.querySelectorAll<HTMLButtonElement>('.btn').forEach((button) => { button.textContent = 'Download' })
}

import Sortable from 'sortablejs'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import {
  detectTableMergeFileFormat,
  tableMergeOutputName,
  type TableMergeMode,
} from '../utils/table-merge'
import { isOfficeDelimiter, type OfficeDelimiter } from '../utils/office-decode'
import { TABLE_MERGE_LIMITS } from '../utils/table-merge-file'
import {
  TableMergeWorkerClient,
  TableMergeWorkerError,
  type TableMergePreviewData,
  type TableMergeWorkerFile,
} from '../utils/table-merge-worker'

const PREVIEW_ROWS = 6
const PREVIEW_COLUMNS = 10

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const numberFormat = new Intl.NumberFormat(english ? 'en' : 'de-DE')
  const copy = english ? {
    choose: 'Choose CSV or XLSX files',
    drop: 'at least two files · no upload',
    order: 'Files and rows keep their selected order. For XLSX, the first worksheet is used.',
    memory: 'The isolated parser accepts up to 50 MB per file and 150 MB combined. It also rejects oversized ZIP expansion, worksheets above 200,000 rows or 256 columns, more than 4,000,000 cells combined, and results above 128 MB. CSV files may be UTF-8 or Windows-1252.',
    formulaSafety: "For spreadsheet safety, exported cells beginning with =, +, - or @, including after whitespace or control characters, are prefixed with an apostrophe.",
    atLeastTwo: 'Choose at least two CSV or XLSX files.',
    unsupported: (name: string) => `${name} is not a CSV or XLSX file.`,
    reading: (current: number, total: number) => `Reading file ${current} of ${total} locally …`,
    encoding: (name: string) => `${name} is not a valid UTF-8 or Windows-1252 CSV file.`,
    empty: (name: string) => `${name} contains no table with a header row.`,
    unsafeArchive: (name: string) => `${name} exceeds the safe XLSX archive limits or is not a valid XLSX file.`,
    limits: 'The selected tables exceed the safe local row, column, cell, character or memory limits.',
    readError: 'The tables could not be read in the isolated local parser.',
    shared: 'Shared columns',
    sharedHint: 'Available as keys because they occur in every file.',
    noShared: 'No column occurs in every file. Appending is still available.',
    mode: 'Method',
    append: 'Append rows',
    deduplicate: 'Deduplicate by key',
    key: 'Key column',
    deduplicateHint: 'For identical key values, the last row wins. Empty key values also count as identical.',
    preparing: 'Preparing result in the isolated local worker …',
    inputSummary: (files: number, rows: number) => `${files} files · ${numberFormat.format(rows)} input rows`,
    outputSummary: (rows: number, columns: number) => `${numberFormat.format(rows)} result rows · ${numberFormat.format(columns)} columns`,
    preview: 'Preview',
    previewCaption: 'First rows of the merged table',
    previewEmpty: 'The result contains no data rows.',
    previewMore: 'The preview is limited. The CSV export contains the complete result within the stated output limit.',
    export: 'Create file',
    delimiter: 'CSV delimiter',
    auto: 'Auto',
    tab: 'Tab',
    outputFormat: 'Output format',
    dragHint: 'Drag the files to change their order.',
    exporting: 'Creating the complete CSV in the isolated local worker …',
    ready: 'Merged file ready.',
    outputTooLarge: 'The merged CSV would exceed the safe 128 MB output limit.',
    failed: 'The tables could not be merged.',
    rows: 'rows',
    columns: 'columns',
    fallbackHeader: 'Column',
  } : {
    choose: 'CSV- oder XLSX-Dateien auswählen',
    drop: 'mindestens zwei Dateien · kein Upload',
    order: 'Dateien und Zeilen behalten ihre gewählte Reihenfolge. Bei XLSX wird das erste Tabellenblatt verwendet.',
    memory: 'Der isolierte Parser akzeptiert bis zu 50 MB je Datei und 150 MB insgesamt. Außerdem lehnt er übergroße ZIP-Entpackung, Tabellenblätter mit mehr als 200.000 Zeilen oder 256 Spalten, mehr als 4.000.000 Zellen insgesamt und Ergebnisse über 128 MB ab. CSV-Dateien dürfen UTF-8 oder Windows-1252 sein.',
    formulaSafety: "Zum Schutz vor Tabellenformeln erhalten exportierte Zellen, die mit =, +, - oder @ beginnen – auch nach Leer-, Steuer- oder Formatzeichen –, ein vorangestelltes Apostroph.",
    atLeastTwo: 'Bitte mindestens zwei CSV- oder XLSX-Dateien wählen.',
    unsupported: (name: string) => `${name} ist keine CSV- oder XLSX-Datei.`,
    reading: (current: number, total: number) => `Lese Datei ${current} von ${total} lokal …`,
    encoding: (name: string) => `${name} ist keine gültige UTF-8- oder Windows-1252-CSV-Datei.`,
    empty: (name: string) => `${name} enthält keine Tabelle mit Kopfzeile.`,
    unsafeArchive: (name: string) => `${name} überschreitet die sicheren XLSX-Archivgrenzen oder ist keine gültige XLSX-Datei.`,
    limits: 'Die gewählten Tabellen überschreiten die sicheren lokalen Zeilen-, Spalten-, Zellen-, Zeichen- oder Speichergrenzen.',
    readError: 'Die Tabellen konnten im isolierten lokalen Parser nicht gelesen werden.',
    shared: 'Gemeinsame Spalten',
    sharedHint: 'Als Schlüssel wählbar, weil sie in jeder Datei vorkommen.',
    noShared: 'Keine Spalte kommt in jeder Datei vor. Anhängen ist trotzdem möglich.',
    mode: 'Verfahren',
    append: 'Zeilen anhängen',
    deduplicate: 'Nach Schlüssel deduplizieren',
    key: 'Schlüsselspalte',
    deduplicateHint: 'Bei gleichen Schlüsselwerten gewinnt die letzte Zeile. Leere Schlüsselwerte zählen ebenfalls als gleich.',
    preparing: 'Bereite Ergebnis im isolierten lokalen Worker vor …',
    inputSummary: (files: number, rows: number) => `${files} Dateien · ${numberFormat.format(rows)} Eingabezeilen`,
    outputSummary: (rows: number, columns: number) => `${numberFormat.format(rows)} Ergebniszeilen · ${numberFormat.format(columns)} Spalten`,
    preview: 'Vorschau',
    previewCaption: 'Erste Zeilen der zusammengeführten Tabelle',
    previewEmpty: 'Das Ergebnis enthält keine Datenzeilen.',
    previewMore: 'Die Vorschau ist begrenzt. Der CSV-Export enthält das vollständige Ergebnis innerhalb der genannten Ausgabegrenze.',
    export: 'Datei erzeugen',
    delimiter: 'CSV-Trennzeichen',
    auto: 'Automatisch',
    tab: 'Tabulator',
    outputFormat: 'Ausgabeformat',
    dragHint: 'Dateien ziehen, um die Reihenfolge zu ändern.',
    exporting: 'Erstelle vollständige CSV im isolierten lokalen Worker …',
    ready: 'Zusammengeführte Datei ist bereit.',
    outputTooLarge: 'Die zusammengeführte CSV würde die sichere Ausgabegrenze von 128 MB überschreiten.',
    failed: 'Die Tabellen konnten nicht zusammengeführt werden.',
    rows: 'Zeilen',
    columns: 'Spalten',
    fallbackHeader: 'Spalte',
  }

  setTrustedMarkup(root, `
    <label class="drop" id="tablemerge-drop" for="tablemerge-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="tablemerge-file" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple>
    <div class="filelist" id="tablemerge-files"></div>
    <p class="tablemerge-note">${copy.order} ${copy.dragHint}</p>
    <div class="frow"><label class="fl" for="tablemerge-delimiter">${copy.delimiter}</label><select id="tablemerge-delimiter"><option value="auto">${copy.auto}</option><option value=",">,</option><option value=";">;</option><option value="\t">${copy.tab}</option><option value="|">|</option></select></div>
    <p class="tablemerge-note">${copy.memory}</p>
    <p class="tablemerge-note">${copy.formulaSafety}</p>
    <div class="status" id="tablemerge-status" role="status"></div>
    <section class="tablemerge-workspace" id="tablemerge-workspace" hidden>
      <div class="tablemerge-summary"><span id="tablemerge-input-summary"></span><span id="tablemerge-output-summary"></span></div>
      <section class="tablemerge-section" aria-labelledby="tablemerge-shared-title">
        <h3 id="tablemerge-shared-title">${copy.shared}</h3>
        <p class="tablemerge-hint">${copy.sharedHint}</p>
        <div class="tablemerge-column-list" id="tablemerge-common" role="list"></div>
        <p class="tablemerge-no-shared" id="tablemerge-no-common" hidden>${copy.noShared}</p>
      </section>
      <div class="tablemerge-controls">
        <div class="frow">
          <label class="fl" for="tablemerge-mode">${copy.mode}</label>
          <select id="tablemerge-mode">
            <option value="append">${copy.append}</option>
            <option id="tablemerge-deduplicate-option" value="deduplicate">${copy.deduplicate}</option>
          </select>
        </div>
        <div class="frow tablemerge-key-row" id="tablemerge-key-row" hidden>
          <label class="fl" for="tablemerge-key">${copy.key}</label>
          <select id="tablemerge-key"></select>
        </div>
      </div>
      <p class="tablemerge-hint" id="tablemerge-deduplicate-hint" hidden>${copy.deduplicateHint}</p>
      <section class="tablemerge-section" aria-labelledby="tablemerge-preview-title">
        <h3 id="tablemerge-preview-title">${copy.preview}</h3>
        <div class="tablemerge-preview-scroll">
          <table class="tablemerge-preview" id="tablemerge-preview"><caption class="visually-hidden">${copy.previewCaption}</caption></table>
          <p class="tablemerge-preview-empty" id="tablemerge-preview-empty" hidden>${copy.previewEmpty}</p>
        </div>
        <p class="tablemerge-hint" id="tablemerge-preview-note"></p>
      </section>
      <div class="frow"><label class="fl" for="tablemerge-format">${copy.outputFormat}</label><select id="tablemerge-format"><option value="csv">CSV</option><option value="xlsx">XLSX</option></select></div>
      <div class="btn-row"><button class="btn" id="tablemerge-go" type="button">${copy.export}</button></div>
    </section>
    <div class="result" id="tablemerge-result" aria-live="polite"></div>
  `)

  const drop = required<HTMLElement>(root, '#tablemerge-drop')
  const input = required<HTMLInputElement>(root, '#tablemerge-file')
  const filesList = required<HTMLElement>(root, '#tablemerge-files')
  const status = required<HTMLElement>(root, '#tablemerge-status')
  const workspace = required<HTMLElement>(root, '#tablemerge-workspace')
  const inputSummary = required<HTMLElement>(root, '#tablemerge-input-summary')
  const outputSummary = required<HTMLElement>(root, '#tablemerge-output-summary')
  const commonList = required<HTMLElement>(root, '#tablemerge-common')
  const noCommon = required<HTMLElement>(root, '#tablemerge-no-common')
  const mode = required<HTMLSelectElement>(root, '#tablemerge-mode')
  const deduplicateOption = required<HTMLOptionElement>(root, '#tablemerge-deduplicate-option')
  const keyRow = required<HTMLElement>(root, '#tablemerge-key-row')
  const key = required<HTMLSelectElement>(root, '#tablemerge-key')
  const deduplicateHint = required<HTMLElement>(root, '#tablemerge-deduplicate-hint')
  const preview = required<HTMLTableElement>(root, '#tablemerge-preview')
  const previewEmpty = required<HTMLElement>(root, '#tablemerge-preview-empty')
  const previewNote = required<HTMLElement>(root, '#tablemerge-preview-note')
  const delimiterSelect = required<HTMLSelectElement>(root, '#tablemerge-delimiter')
  const formatSelect = required<HTMLSelectElement>(root, '#tablemerge-format')
  const button = required<HTMLButtonElement>(root, '#tablemerge-go')
  const result = required<HTMLElement>(root, '#tablemerge-result')

  let sourceFiles: File[] = []
  let parser: TableMergeWorkerClient | null = null
  let commonColumns: string[] = []
  let activePreview: TableMergePreviewData | null = null
  let busy = false
  let destroyed = false
  let generation = 0
  let dragDepth = 0

  input.addEventListener('change', () => {
    const selected = [...(input.files ?? [])]
    input.value = ''
    if (selected.length) void selectFiles(selected)
  })

  drop.addEventListener('dragenter', (event) => {
    event.preventDefault()
    if (busy) return
    dragDepth += 1
    drop.classList.add('hover')
  })
  drop.addEventListener('dragover', (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = busy ? 'none' : 'copy'
  })
  drop.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1)
    if (!dragDepth) drop.classList.remove('hover')
  })
  drop.addEventListener('drop', (event) => {
    event.preventDefault()
    dragDepth = 0
    drop.classList.remove('hover')
    if (busy) return
    const selected = [...(event.dataTransfer?.files ?? [])]
    if (selected.length) void selectFiles(selected)
  })

  mode.addEventListener('change', () => {
    updateModeVisibility()
    void rebuildPlan()
  })
  key.addEventListener('change', () => void rebuildPlan())
  delimiterSelect.addEventListener('change', () => {
    if (sourceFiles.length >= 2 && !busy) void selectFiles([...sourceFiles])
  })
  const sortable = Sortable.create(filesList, {
    animation: 0,
    delay: 120,
    delayOnTouchOnly: true,
    draggable: '.fitem',
    onEnd: ({ oldIndex, newIndex }) => {
      if (oldIndex == null || newIndex == null || oldIndex === newIndex || busy) return
      const next = [...sourceFiles]
      const [moved] = next.splice(oldIndex, 1)
      next.splice(newIndex, 0, moved)
      void selectFiles(next)
    },
  })

  button.addEventListener('click', async () => {
    const activeParser = parser
    const current = activePreview
    if (!activeParser || !current || busy) return
    setWorking(true)
    clearResults(result)
    setStatus(status, copy.exporting)
    try {
      await nextPaint()
      if (destroyed) return
      const outFormat = formatSelect.value === 'xlsx' ? 'xlsx' : 'csv'
      const bytes = await activeParser.export(outFormat)
      const blob = new Blob([bytes], { type: outFormat === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv;charset=utf-8' })
      if (destroyed) return
      renderResults(result, [{
        blob,
        name: tableMergeOutputName(sourceFiles[0]?.name ?? '', english).replace(/\.csv$/, `.${outFormat}`),
        description: `${numberFormat.format(current.rowCount)} ${copy.rows} · ${numberFormat.format(current.columns.length)} ${copy.columns} · ${fmtKB(blob.size)}`,
      }])
      setStatus(status, copy.ready)
    } catch (error) {
      setStatus(status, errorMessage(error), true)
    } finally {
      if (!destroyed) setWorking(false)
    }
  })

  async function selectFiles(selected: File[]): Promise<void> {
    if (busy || destroyed) return
    const token = ++generation
    sourceFiles = selected
    activePreview = null
    commonColumns = []
    parser?.terminate()
    parser = null
    mode.value = params.mode === 'deduplicate' ? 'deduplicate' : 'append'
    updateModeVisibility()
    workspace.hidden = true
    renderFileList(filesList, selected)
    clearResults(result)
    setStatus(status, '')
    setWorking(true)
    try {
      if (selected.length < 2) throw new TableMergeWorkerError('invalid-input')
      const totalBytes = selected.reduce((total, file) => total + file.size, 0)
      if (
        selected.length > TABLE_MERGE_LIMITS.maxFiles
        || selected.some((file) => file.size > TABLE_MERGE_LIMITS.maxInputBytes)
        || !Number.isSafeInteger(totalBytes)
        || totalBytes > TABLE_MERGE_LIMITS.maxTotalInputBytes
      ) throw new TableMergeWorkerError('limits')

      const payload: TableMergeWorkerFile[] = []
      for (let index = 0; index < selected.length; index += 1) {
        const format = detectTableMergeFileFormat(selected[index].name)
        if (!format) {
          setStatus(status, copy.unsupported(selected[index].name), true)
          return
        }
        setStatus(status, copy.reading(index + 1, selected.length))
        await nextPaint()
        payload.push({ format, bytes: await selected[index].arrayBuffer() })
        if (destroyed || token !== generation) return
      }

      const createdParser = new TableMergeWorkerClient()
      parser = createdParser
      const loaded = await createdParser.load(payload, copy.fallbackHeader, isOfficeDelimiter(delimiterSelect.value) ? delimiterSelect.value as OfficeDelimiter : 'auto')
      if (destroyed || token !== generation) {
        createdParser.terminate()
        return
      }
      commonColumns = loaded.commonColumns
      configureWorkspace(loaded.inputRowCount)
      if (mode.value === 'deduplicate' && !commonColumns.length) mode.value = 'append'
      updateModeVisibility()
      const prepared = await createdParser.plan(selectedMode(), selectedKey())
      if (destroyed || token !== generation) return
      activePreview = prepared
      renderPreview(prepared)
      workspace.hidden = false
      setStatus(status, '')
    } catch (error) {
      if (destroyed || token !== generation) return
      parser?.terminate()
      parser = null
      activePreview = null
      workspace.hidden = true
      setStatus(status, errorMessage(error), true)
    } finally {
      if (!destroyed && token === generation) setWorking(false)
    }
  }

  function configureWorkspace(inputRows: number): void {
    commonList.replaceChildren()
    for (const column of commonColumns) {
      const chip = document.createElement('span')
      chip.className = 'tablemerge-column'
      chip.setAttribute('role', 'listitem')
      chip.textContent = column
      commonList.appendChild(chip)
    }
    noCommon.hidden = commonColumns.length > 0
    deduplicateOption.disabled = commonColumns.length === 0
    key.replaceChildren(...commonColumns.map((column) => new Option(column, column)))
    key.disabled = commonColumns.length === 0
    inputSummary.textContent = copy.inputSummary(sourceFiles.length, inputRows)
  }

  async function rebuildPlan(): Promise<void> {
    const activeParser = parser
    if (!activeParser || busy || destroyed) return
    activePreview = null
    clearResults(result)
    setWorking(true)
    setStatus(status, copy.preparing)
    try {
      await nextPaint()
      if (destroyed) return
      const prepared = await activeParser.plan(selectedMode(), selectedKey())
      if (destroyed) return
      activePreview = prepared
      renderPreview(prepared)
      setStatus(status, '')
    } catch (error) {
      setStatus(status, errorMessage(error), true)
    } finally {
      if (!destroyed) setWorking(false)
    }
  }

  function renderPreview(data: TableMergePreviewData): void {
    outputSummary.textContent = copy.outputSummary(data.rowCount, data.columns.length)
    preview.replaceChildren(createCaption(copy.previewCaption))
    const displayedColumns = data.columns.slice(0, PREVIEW_COLUMNS)
    const head = document.createElement('thead')
    const headerRow = document.createElement('tr')
    for (const column of displayedColumns) {
      const cell = document.createElement('th')
      cell.scope = 'col'
      cell.textContent = column
      headerRow.appendChild(cell)
    }
    head.appendChild(headerRow)
    preview.appendChild(head)

    const body = document.createElement('tbody')
    for (const row of data.rows) {
      const tableRow = document.createElement('tr')
      for (let index = 0; index < displayedColumns.length; index += 1) {
        const cell = document.createElement('td')
        cell.textContent = row[index] ?? ''
        tableRow.appendChild(cell)
      }
      body.appendChild(tableRow)
    }
    preview.appendChild(body)
    previewEmpty.hidden = data.rowCount > 0
    previewNote.textContent = data.rowCount > PREVIEW_ROWS || data.columns.length > PREVIEW_COLUMNS ? copy.previewMore : ''
  }

  function selectedMode(): TableMergeMode {
    return mode.value === 'deduplicate' ? 'deduplicate' : 'append'
  }

  function selectedKey(): string | undefined {
    return selectedMode() === 'deduplicate' ? key.value : undefined
  }

  function updateModeVisibility(): void {
    const deduplicate = mode.value === 'deduplicate'
    keyRow.hidden = !deduplicate
    deduplicateHint.hidden = !deduplicate
  }

  function setWorking(next: boolean): void {
    busy = next
    setBusy(root, button, next)
    input.disabled = next
    delimiterSelect.disabled = next
    formatSelect.disabled = next
    mode.disabled = next
    key.disabled = next || commonColumns.length === 0
    if (!next) button.disabled = activePreview === null
  }

  function errorMessage(error: unknown): string {
    if (isMemoryError(error)) return copy.limits
    if (!(error instanceof TableMergeWorkerError)) return copy.failed
    const fileName = error.fileIndex === undefined ? '' : sourceFiles[error.fileIndex]?.name ?? ''
    if (error.code === 'invalid-input') return copy.atLeastTwo
    if (error.code === 'encoding') return copy.encoding(fileName)
    if (error.code === 'empty') return copy.empty(fileName)
    if (error.code === 'unsafe-archive') return copy.unsafeArchive(fileName)
    if (error.code === 'limits') return copy.limits
    if (error.code === 'export-too-large') return copy.outputTooLarge
    if (error.code === 'worker-failed' || error.code === 'timed-out') return copy.readError
    return copy.failed
  }

  return () => {
    destroyed = true
    sortable.destroy()
    generation += 1
    sourceFiles = []
    commonColumns = []
    activePreview = null
    parser?.terminate()
    parser = null
    root.removeAttribute('aria-busy')
  }
}

function isMemoryError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  return /out of memory|memory allocation|allocation failed|array buffer|invalid array length/i.test(message)
}

function createCaption(text: string): HTMLTableCaptionElement {
  const caption = document.createElement('caption')
  caption.className = 'visually-hidden'
  caption.textContent = text
  return caption
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

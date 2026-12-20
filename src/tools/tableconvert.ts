import { isOfficeDelimiter } from '../utils/office-decode'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import {
  detectTableFileFormat,
  readTableInputBytes,
  tableOutputName,
  TABLE_CONVERT_LIMITS,
  TableConvertCancelledError,
  validateTableInputBytes,
  type TableFileFormat,
} from '../utils/table-convert'
import { TableConvertWorkerClient, TableWorkerError, type TablePreviewData } from '../utils/table-convert-worker'
const FORMATS: readonly TableFileFormat[] = ['csv', 'xlsx', 'json']

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose one table file',
    formats: 'CSV · XLSX · JSON',
    sheet: 'Worksheet',
    delimiter: 'CSV delimiter',
    auto: 'Auto',
    tab: 'Tab',
    output: 'Output format',
    preview: 'Preview',
    previewCaption: 'First rows of the selected table',
    previewMore: 'The preview is limited to the first few rows and columns. The complete worksheet is exported.',
    empty: 'The selected table is empty.',
    convert: 'Convert and download',
    cancel: 'Cancel',
    cancelled: 'Local table processing was cancelled.',
    reading: 'Reading file locally …',
    switching: 'Preparing worksheet …',
    converting: 'Creating file locally …',
    ready: 'File converted.',
    unsupported: 'Choose a CSV, XLSX or JSON file.',
    csvEncoding: 'The CSV file could not be decoded.',
    jsonSyntax: 'The JSON file could not be read.',
    jsonShape: 'JSON must contain an array of objects.',
    workbook: 'The workbook does not contain a readable worksheet.',
    sameFormat: 'Choose an output format different from the source format.',
    loadError: 'The file could not be read.',
    exportError: 'The file could not be converted.',
    memory: `Safe local limits: ${formatMebibytes(TABLE_CONVERT_LIMITS.maxTextInputBytes)} CSV/JSON or ${formatMebibytes(TABLE_CONVERT_LIMITS.maxInputBytes)} XLSX input; ${TABLE_CONVERT_LIMITS.maxSheets} worksheets; ${TABLE_CONVERT_LIMITS.maxRowsPerSheet.toLocaleString('en')} rows and ${TABLE_CONVERT_LIMITS.maxColumnsPerSheet} columns per worksheet; ${TABLE_CONVERT_LIMITS.maxCells.toLocaleString('en')} cells and ${formatMebibytes(TABLE_CONVERT_LIMITS.maxTotalCharacters)} of text across the workbook; ${TABLE_CONVERT_LIMITS.maxCellCharacters.toLocaleString('en')} characters per cell; JSON depth ${TABLE_CONVERT_LIMITS.maxJsonDepth}; ${formatMebibytes(TABLE_CONVERT_LIMITS.maxOutputBytes)} output. The isolated parser still requires enough free device memory.`,
  } : {
    choose: 'Eine Tabellendatei auswählen',
    formats: 'CSV · XLSX · JSON',
    sheet: 'Tabellenblatt',
    delimiter: 'CSV-Trennzeichen',
    auto: 'Automatisch',
    tab: 'Tabulator',
    output: 'Ausgabeformat',
    preview: 'Vorschau',
    previewCaption: 'Erste Zeilen der gewählten Tabelle',
    previewMore: 'Die Vorschau zeigt nur die ersten Zeilen und Spalten. Exportiert wird das vollständige Tabellenblatt.',
    empty: 'Die gewählte Tabelle ist leer.',
    convert: 'Umwandeln und herunterladen',
    cancel: 'Abbrechen',
    cancelled: 'Die lokale Tabellenverarbeitung wurde abgebrochen.',
    reading: 'Lese Datei lokal …',
    switching: 'Bereite Tabellenblatt vor …',
    converting: 'Erstelle Datei lokal …',
    ready: 'Datei umgewandelt.',
    unsupported: 'Bitte eine CSV-, XLSX- oder JSON-Datei wählen.',
    csvEncoding: 'Die CSV-Datei konnte nicht dekodiert werden.',
    jsonSyntax: 'Die JSON-Datei konnte nicht gelesen werden.',
    jsonShape: 'JSON muss ein Array aus Objekten enthalten.',
    workbook: 'Die Arbeitsmappe enthält kein lesbares Tabellenblatt.',
    sameFormat: 'Bitte ein anderes Ausgabeformat als das Quellformat wählen.',
    loadError: 'Die Datei konnte nicht gelesen werden.',
    exportError: 'Die Datei konnte nicht umgewandelt werden.',
    memory: `Sichere lokale Grenzen: ${formatMebibytes(TABLE_CONVERT_LIMITS.maxTextInputBytes)} CSV-/JSON- oder ${formatMebibytes(TABLE_CONVERT_LIMITS.maxInputBytes)} XLSX-Eingabe; ${TABLE_CONVERT_LIMITS.maxSheets} Tabellenblätter; ${TABLE_CONVERT_LIMITS.maxRowsPerSheet.toLocaleString('de-DE')} Zeilen und ${TABLE_CONVERT_LIMITS.maxColumnsPerSheet} Spalten je Blatt; ${TABLE_CONVERT_LIMITS.maxCells.toLocaleString('de-DE')} Zellen und ${formatMebibytes(TABLE_CONVERT_LIMITS.maxTotalCharacters)} Text in der gesamten Arbeitsmappe; ${TABLE_CONVERT_LIMITS.maxCellCharacters.toLocaleString('de-DE')} Zeichen je Zelle; JSON-Tiefe ${TABLE_CONVERT_LIMITS.maxJsonDepth}; ${formatMebibytes(TABLE_CONVERT_LIMITS.maxOutputBytes)} Ausgabe. Der isolierte Parser benötigt trotzdem genug freien Gerätespeicher.`,
  }

  setTrustedMarkup(root, `
    <label class="drop" for="tableconvert-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="tableconvert-file" type="file" accept=".csv,.xlsx,.json,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
    <div class="filelist" id="tableconvert-list"></div>
    <div class="tableconvert-controls" id="tableconvert-controls" hidden>
      <div class="tableconvert-fields">
        <div class="frow tableconvert-sheet-row" id="tableconvert-sheet-row" hidden>
          <label class="fl" for="tableconvert-sheet">${copy.sheet}</label>
          <select id="tableconvert-sheet"></select>
        </div>
        <div class="frow" id="tableconvert-delimiter-row" hidden>
          <label class="fl" for="tableconvert-delimiter">${copy.delimiter}</label>
          <select id="tableconvert-delimiter"><option value="auto">${copy.auto}</option><option value=",">,</option><option value=";">;</option><option value="\t">${copy.tab}</option><option value="|">|</option></select>
        </div>
        <div class="frow">
          <label class="fl" for="tableconvert-output">${copy.output}</label>
          <select id="tableconvert-output">
            <option value="csv">CSV</option>
            <option value="xlsx">XLSX</option>
            <option value="json">JSON</option>
          </select>
        </div>
      </div>
      <section class="tableconvert-preview-section" aria-labelledby="tableconvert-preview-title">
        <h3 id="tableconvert-preview-title">${copy.preview}</h3>
        <div class="tableconvert-preview-scroll">
          <table class="tableconvert-preview" id="tableconvert-preview">
            <caption class="visually-hidden">${copy.previewCaption}</caption>
          </table>
          <p class="tableconvert-preview-empty" id="tableconvert-preview-empty" hidden>${copy.empty}</p>
        </div>
        <p class="tableconvert-preview-note" id="tableconvert-preview-note"></p>
      </section>
      <p class="license-note">${copy.memory}</p>
      <div class="btn-row"><button class="btn" id="tableconvert-go" type="button">${copy.convert}</button></div>
    </div>
    <div class="btn-row"><button class="btn ghost" id="tableconvert-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="tableconvert-status" role="status"></div>
    <div class="result" id="tableconvert-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#tableconvert-file')
  const list = required<HTMLElement>(root, '#tableconvert-list')
  const controls = required<HTMLElement>(root, '#tableconvert-controls')
  const sheetRow = required<HTMLElement>(root, '#tableconvert-sheet-row')
  const sheetSelect = required<HTMLSelectElement>(root, '#tableconvert-sheet')
  const delimiterRow = required<HTMLElement>(root, '#tableconvert-delimiter-row')
  const delimiterSelect = required<HTMLSelectElement>(root, '#tableconvert-delimiter')
  const outputSelect = required<HTMLSelectElement>(root, '#tableconvert-output')
  const preview = required<HTMLTableElement>(root, '#tableconvert-preview')
  const previewEmpty = required<HTMLElement>(root, '#tableconvert-preview-empty')
  const previewNote = required<HTMLElement>(root, '#tableconvert-preview-note')
  const button = required<HTMLButtonElement>(root, '#tableconvert-go')
  const cancelButton = required<HTMLButtonElement>(root, '#tableconvert-cancel')
  const status = required<HTMLElement>(root, '#tableconvert-status')
  const result = required<HTMLElement>(root, '#tableconvert-result')
  const editingControls: Array<HTMLInputElement | HTMLSelectElement> = [input, sheetSelect, outputSelect, delimiterSelect]

  let sourceFile: File | null = null
  let sourceFormat: TableFileFormat | null = null
  let parser: TableConvertWorkerClient | null = null
  let sheetNames: string[] = []
  let operation = 0
  let destroyed = false
  let activeController: AbortController | null = null

  input.addEventListener('change', () => {
    const file = input.files?.[0] ?? null
    input.value = ''
    if (!file) {
      resetState()
      return
    }
    void loadFile(file)
  })

  sheetSelect.addEventListener('change', () => {
    clearResults(result)
    setStatus(status, copy.switching)
    void updatePreview()
  })

  delimiterSelect.addEventListener('change', () => {
    if (sourceFile && sourceFormat === 'csv') void loadFile(sourceFile)
  })

  outputSelect.addEventListener('change', () => {
    clearResults(result)
    setStatus(status, '')
  })

  cancelButton.addEventListener('click', cancelActiveOperation)

  button.addEventListener('click', async () => {
    const file = sourceFile
    const format = sourceFormat
    const activeParser = parser
    if (!file || !format || !activeParser || !sheetNames.length) return
    const outputFormat = outputSelect.value as TableFileFormat
    if (!FORMATS.includes(outputFormat) || outputFormat === format) {
      setStatus(status, copy.sameFormat, true)
      return
    }
    const sheetName = selectedSheetName()
    if (!sheetName) return
    const token = ++operation
    const controller = new AbortController()
    activeController = controller
    setBusy(root, button, true)
    setEditingDisabled(true)
    cancelButton.hidden = false
    cancelButton.disabled = false
    clearResults(result)
    setStatus(status, copy.converting)
    try {
      await nextPaint()
      if (destroyed || token !== operation || controller.signal.aborted) throw new TableConvertCancelledError()
      const exported = await activeParser.export(sheetName, outputFormat, english)
      if (destroyed || token !== operation || controller.signal.aborted) throw new TableConvertCancelledError()
      const blob = new Blob([exported.bytes], { type: exported.type })
      const name = tableOutputName(file.name, outputFormat)
      renderResults(result, [{ blob, name, description: `${outputFormat.toUpperCase()} · ${fmtKB(blob.size)}` }])
      setStatus(status, copy.ready)
    } catch (error) {
      if (!destroyed && token === operation && !(error instanceof TableConvertCancelledError)) {
        setStatus(status, tableWorkerErrorMessage(error, copy.exportError, english), true)
      }
    } finally {
      if (!destroyed && token === operation) {
        activeController = null
        cancelButton.hidden = true
        setBusy(root, button, false)
        setEditingDisabled(false)
      }
    }
  })

  async function loadFile(file: File): Promise<void> {
    const format = detectTableFileFormat(file.name)
    if (!format) {
      resetState()
      renderFileList(list, [file])
      setStatus(status, copy.unsupported, true)
      return
    }
    try {
      validateTableInputBytes(file.size, format)
    } catch {
      resetState()
      renderFileList(list, [file])
      setStatus(status, tableWorkerErrorMessage(new TableWorkerError('limits'), copy.loadError, english), true)
      return
    }

    const token = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    sourceFile = file
    sourceFormat = format
    parser?.terminate()
    parser = null
    sheetNames = []
    controls.hidden = true
    renderFileList(list, [file])
    clearResults(result)
    setStatus(status, copy.reading)
    root.setAttribute('aria-busy', 'true')
    input.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    try {
      const bytes = await readTableInputBytes(file, format, controller.signal)
      if (destroyed || token !== operation || controller.signal.aborted) throw new TableConvertCancelledError()
      const nextParser = new TableConvertWorkerClient()
      parser = nextParser
      const loaded = await nextParser.load(bytes, format, english, isOfficeDelimiter(delimiterSelect.value) ? delimiterSelect.value : 'auto')
      if (destroyed || token !== operation || controller.signal.aborted) throw new TableConvertCancelledError()
      sheetNames = loaded.sheetNames
      fillSheetSelect(sheetNames)
      sheetRow.hidden = format !== 'xlsx'
      delimiterRow.hidden = format !== 'csv'
      configureOutputFormats(format)
      controls.hidden = false
      renderPreview(loaded.preview)
      setStatus(status, '')
    } catch (error) {
      if (!destroyed && token === operation && !(error instanceof TableConvertCancelledError)) {
        parser?.terminate()
        parser = null
        sheetNames = []
        controls.hidden = true
        setStatus(status, tableWorkerErrorMessage(error, copy.loadError, english), true)
      }
    } finally {
      if (!destroyed && token === operation) {
        activeController = null
        cancelButton.hidden = true
        root.setAttribute('aria-busy', 'false')
        input.disabled = false
      }
    }
  }

  function fillSheetSelect(names: string[]): void {
    sheetSelect.replaceChildren()
    for (const name of names) {
      const option = document.createElement('option')
      option.value = name
      option.textContent = name
      sheetSelect.appendChild(option)
    }
    sheetSelect.value = names[0] ?? ''
  }

  function configureOutputFormats(format: TableFileFormat): void {
    const options = [...outputSelect.options]
    options.forEach((option) => { option.disabled = option.value === format })
    outputSelect.value = format === 'csv' ? 'xlsx' : 'csv'
  }

  function selectedSheetName(): string {
    const name = sourceFormat === 'xlsx' ? sheetSelect.value : sheetNames[0]
    return name && sheetNames.includes(name) ? name : ''
  }

  async function updatePreview(): Promise<void> {
    const activeParser = parser
    const sheetName = selectedSheetName()
    if (!activeParser || !sheetName) {
      setStatus(status, copy.workbook, true)
      return
    }
    try {
      renderPreview(await activeParser.preview(sheetName))
      setStatus(status, '')
    } catch (error) {
      setStatus(status, tableWorkerErrorMessage(error, copy.workbook, english), true)
    }
  }

  function renderPreview(data: TablePreviewData): void {
    preview.replaceChildren(createCaption(copy.previewCaption))
    previewEmpty.hidden = true
    previewNote.textContent = ''
    if (!data.rows.length || data.columnCount <= 0) {
      previewEmpty.hidden = false
      return
    }
    const head = document.createElement('thead')
    const headerRow = document.createElement('tr')
    for (let column = 0; column < data.columnCount; column += 1) {
      const cell = document.createElement('th')
      cell.scope = 'col'
      cell.textContent = data.rows[0]?.[column] || `${english ? 'Column' : 'Spalte'} ${column + 1}`
      headerRow.appendChild(cell)
    }
    head.appendChild(headerRow)
    preview.appendChild(head)

    const body = document.createElement('tbody')
    for (const row of data.rows.slice(1)) {
      const tableRow = document.createElement('tr')
      for (let column = 0; column < data.columnCount; column += 1) {
        const cell = document.createElement('td')
        cell.textContent = row[column] ?? ''
        tableRow.appendChild(cell)
      }
      body.appendChild(tableRow)
    }
    preview.appendChild(body)
    previewNote.textContent = data.truncated ? copy.previewMore : ''
  }

  function setEditingDisabled(disabled: boolean): void {
    editingControls.forEach((control) => { control.disabled = disabled })
  }

  function cancelActiveOperation(): void {
    const controller = activeController
    if (!controller || controller.signal.aborted) return
    operation += 1
    controller.abort()
    activeController = null
    parser?.terminate()
    parser = null
    sourceFile = null
    sourceFormat = null
    sheetNames = []
    controls.hidden = true
    sheetRow.hidden = true
    clearResults(result)
    setBusy(root, button, false)
    setEditingDisabled(false)
    cancelButton.disabled = true
    cancelButton.hidden = true
    root.setAttribute('aria-busy', 'false')
    setStatus(status, copy.cancelled)
  }

  function resetState(): void {
    operation += 1
    activeController?.abort()
    activeController = null
    sourceFile = null
    sourceFormat = null
    parser?.terminate()
    parser = null
    sheetNames = []
    controls.hidden = true
    sheetRow.hidden = true
    renderFileList(list, [])
    clearResults(result)
    setStatus(status, '')
    root.setAttribute('aria-busy', 'false')
    input.disabled = false
    cancelButton.hidden = true
  }

  return () => {
    destroyed = true
    operation += 1
    activeController?.abort()
    activeController = null
    parser?.terminate()
    parser = null
    sheetNames = []
    clearResults(result)
  }
}

function createCaption(text: string): HTMLTableCaptionElement {
  const caption = document.createElement('caption')
  caption.className = 'visually-hidden'
  caption.textContent = text
  return caption
}

function tableWorkerErrorMessage(error: unknown, fallback: string, english: boolean): string {
  if (!(error instanceof TableWorkerError)) return fallback
  if (error.code === 'limits') {
    return english
      ? 'The table exceeds the published local worksheet, row, column, cell or text limits.'
      : 'Die Tabelle überschreitet die angegebenen lokalen Blatt-, Zeilen-, Spalten-, Zellen- oder Textgrenzen.'
  }
  if (error.code === 'export-too-large') {
    return english
      ? `The converted file would exceed the local ${formatMebibytes(TABLE_CONVERT_LIMITS.maxOutputBytes)} output limit.`
      : `Die umgewandelte Datei würde die lokale Ausgabegrenze von ${formatMebibytes(TABLE_CONVERT_LIMITS.maxOutputBytes)} überschreiten.`
  }
  if (error.code === 'unsafe-archive') {
    return english
      ? 'The XLSX archive is damaged, encrypted or exceeds the safe expanded-size limits.'
      : 'Das XLSX-Archiv ist beschädigt, verschlüsselt oder überschreitet die sicheren Entpackgrenzen.'
  }
  if (error.code === 'encoding') {
    return english ? 'JSON input must use valid UTF-8.' : 'JSON-Eingaben müssen gültiges UTF-8 verwenden.'
  }
  if (error.code === 'timed-out') {
    return english ? 'Local table processing took too long and was stopped.' : 'Die lokale Tabellenverarbeitung dauerte zu lange und wurde beendet.'
  }
  return fallback
}

function formatMebibytes(bytes: number): string {
  return `${bytes / (1024 * 1024)} MiB`
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

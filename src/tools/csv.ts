import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, sanitizeDownloadFilename } from '../utils/files'
import { isSpreadsheetName } from '../utils/office-csv-xlsx'
import type { OfficeCsvResponse } from '../utils/office-csv-protocol'
import {
  LOCAL_CSV_LIMITS,
  CSV_FILTER_OPS,
  LocalCsvError,
  chartLocalCsv,
  exportLocalCsv,
  filterLocalCsv,
  sortLocalCsv,
  summarizeLocalCsv,
  type CsvChartAggregation,
  type CsvFilterOp,
  type LocalCsvChartPoint,
  type LocalCsvFilter,
  type LocalCsvSort,
  type LocalCsvTable,
} from '../utils/local-csv'

const ROW_HEIGHT = 38
const ROW_OVERSCAN = 8

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose CSV or Excel file',
    drop: 'one CSV/XLSX/XLS · no upload',
    chooseFirst: 'Choose a CSV file first.',
    unsupported: 'Choose a CSV, XLSX or XLS file up to 100 MiB.',
    start: 'Analyse CSV',
    reading: 'Reading CSV locally …',
    cancel: 'Cancel',
    cancelled: 'CSV processing cancelled.',
    loaded: 'CSV analysed locally.',
    local: 'CSV (UTF-8 or Windows-1252), XLSX, XLS (first sheet) · no upload · parsed in a worker · 100 MiB / 200,000 rows / 100 columns / 5 million cells',
    formulaSafety: 'Exports are normalized CSV. Cells beginning with formula-like =, +, - or @ (also after spaces or tabs) receive an apostrophe.',
    rows: 'rows',
    columns: 'columns',
    of: 'of',
    filterColumn: 'Filter column',
    filterValue: 'Value',
    filterOp: 'Operator',
    contains: 'contains',
    downloadChart: 'Download chart PNG',
    chartName: 'chart',
    filterPlaceholder: 'Value',
    addFilter: 'Add filter',
    removeFilter: 'Remove filter',
    clearFilters: 'Clear filters',
    table: 'CSV table',
    sortAsc: 'Sort ascending',
    sortDesc: 'Sort descending',
    clearSort: 'Clear sorting',
    summary: 'Column summary',
    summaryColumn: 'Column',
    showSummary: 'Show summary',
    nonEmpty: 'non-empty',
    numeric: 'numeric',
    minimum: 'min',
    maximum: 'max',
    total: 'sum',
    average: 'average',
    chart: 'Chart',
    group: 'Group by',
    value: 'Value column',
    calculation: 'Calculation',
    count: 'Count',
    sum: 'Sum',
    averageCalculation: 'Average',
    chartType: 'Chart type',
    bars: 'Bars',
    line: 'Line',
    createChart: 'Create chart',
    chartLimit: (count: number) => `The chart shows at most ${count} groups.`,
    chartEmpty: 'The selected chart has no finite values.',
    export: 'Export current CSV',
    exporting: 'Creating normalized CSV locally …',
    exportReady: 'CSV created locally.',
    exportName: 'analysed',
    malformed: 'The CSV quoting or row width is invalid.',
    encoding: 'The file is not valid UTF-8 or Windows-1252 CSV (or readable XLSX/XLS).',
    limits: 'This CSV exceeds the local size, row, column, cell or output limit.',
    error: 'The CSV could not be processed locally.',
    noRows: 'No rows match the current filters.',
  } : {
    choose: 'CSV- oder Excel-Datei auswählen',
    drop: 'eine CSV/XLSX/XLS · kein Upload',
    chooseFirst: 'Bitte zuerst eine CSV-Datei auswählen.',
    unsupported: 'Bitte eine CSV-, XLSX- oder XLS-Datei bis 100 MiB auswählen.',
    start: 'CSV analysieren',
    reading: 'Lese CSV lokal …',
    cancel: 'Abbrechen',
    cancelled: 'CSV-Verarbeitung abgebrochen.',
    loaded: 'CSV lokal analysiert.',
    local: 'CSV (UTF-8 oder Windows-1252), XLSX, XLS (erstes Blatt) · kein Upload · Verarbeitung im Worker · 100 MiB / 200.000 Zeilen / 100 Spalten / 5 Mio. Zellen',
    formulaSafety: 'Der Export ist normalisierte CSV. Zellen, die mit =, +, - oder @ beginnen – auch nach Leerzeichen oder Tabulatoren – erhalten ein Apostroph.',
    rows: 'Zeilen',
    columns: 'Spalten',
    of: 'von',
    filterColumn: 'Spalte filtern',
    filterValue: 'Wert',
    filterOp: 'Operator',
    contains: 'enthält',
    downloadChart: 'Diagramm als PNG laden',
    chartName: 'diagramm',
    filterPlaceholder: 'Wert',
    addFilter: 'Filter hinzufügen',
    removeFilter: 'Filter entfernen',
    clearFilters: 'Filter löschen',
    table: 'CSV-Tabelle',
    sortAsc: 'Aufsteigend sortieren',
    sortDesc: 'Absteigend sortieren',
    clearSort: 'Sortierung aufheben',
    summary: 'Spaltenübersicht',
    summaryColumn: 'Spalte',
    showSummary: 'Übersicht zeigen',
    nonEmpty: 'nicht leer',
    numeric: 'numerisch',
    minimum: 'Minimum',
    maximum: 'Maximum',
    total: 'Summe',
    average: 'Durchschnitt',
    chart: 'Diagramm',
    group: 'Gruppieren nach',
    value: 'Wertespalte',
    calculation: 'Berechnung',
    count: 'Anzahl',
    sum: 'Summe',
    averageCalculation: 'Durchschnitt',
    chartType: 'Diagrammtyp',
    bars: 'Balken',
    line: 'Linie',
    createChart: 'Diagramm erstellen',
    chartLimit: (count: number) => `Das Diagramm zeigt höchstens ${count} Gruppen.`,
    chartEmpty: 'Das gewählte Diagramm enthält keine endlichen Werte.',
    export: 'Aktuelle CSV exportieren',
    exporting: 'Erzeuge normalisierte CSV lokal …',
    exportReady: 'CSV lokal erstellt.',
    exportName: 'analysiert',
    malformed: 'CSV-Anführungszeichen oder Zeilenbreite sind ungültig.',
    encoding: 'Die Datei ist keine gültige UTF-8- oder Windows-1252-CSV (oder lesbare XLSX/XLS-Datei).',
    limits: 'Diese CSV überschreitet die lokale Größen-, Zeilen-, Spalten-, Zellen- oder Ausgabegrenze.',
    error: 'Die CSV konnte nicht lokal verarbeitet werden.',
    noRows: 'Keine Zeilen passen zu den aktuellen Filtern.',
  }
  const numberFormat = new Intl.NumberFormat(english ? 'en' : 'de-DE', { maximumFractionDigits: 2 })
  const initialChartType = params.chart === 'line' ? 'line' : 'bar'

  setTrustedMarkup(root, `
    <label class="drop" id="csv-drop" for="csv-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="csv-file" type="file" accept=".csv,.xlsx,.xls,text/csv">
    <div class="filelist" id="csv-files"></div>
    <p class="csv-memory">${copy.local}</p>
    <p class="csv-memory">${copy.formulaSafety}</p>
    <div class="btn-row"><button class="btn" id="csv-start" type="button" disabled>${copy.start}</button><button class="btn ghost" id="csv-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="csv-status" role="status"></div>
    <section class="csv-workspace" id="csv-workspace" hidden aria-label="${copy.table}">
      <div class="csv-summary"><span id="csv-row-summary"></span><span id="csv-column-summary"></span></div>
      <div class="csv-control-grid">
        <div class="frow"><label class="fl" for="csv-filter-column">${copy.filterColumn}</label><select id="csv-filter-column"></select></div>
        <div class="frow"><label class="fl" for="csv-filter-op">${copy.filterOp}</label><select id="csv-filter-op">${CSV_FILTER_OPS.map((op) => `<option value="${op}">${op === 'contains' ? copy.contains : op}</option>`).join('')}</select></div>
        <div class="frow"><label class="fl" for="csv-filter-value">${copy.filterValue}</label><input id="csv-filter-value" type="text" maxlength="${LOCAL_CSV_LIMITS.maxFilterCharacters}" placeholder="${copy.filterPlaceholder}" autocomplete="off"></div>
        <div class="csv-filter-action"><button class="btn ghost" id="csv-filter-add" type="button">${copy.addFilter}</button></div>
      </div>
      <div class="csv-filter-list" id="csv-filter-list" aria-live="polite"></div>
      <div class="btn-row"><button class="btn ghost" id="csv-filter-clear" type="button">${copy.clearFilters}</button></div>
      <div class="csv-table-shell">
        <div class="csv-viewport" id="csv-viewport" tabindex="0" role="table" aria-label="${copy.table}">
          <div class="csv-grid-header" id="csv-grid-header" role="row"></div>
          <div class="csv-grid-spacer" id="csv-grid-spacer" role="rowgroup"></div>
        </div>
      </div>
      <section class="csv-section" aria-labelledby="csv-summary-title">
        <h3 id="csv-summary-title">${copy.summary}</h3>
        <div class="csv-control-grid"><div class="frow"><label class="fl" for="csv-summary-column">${copy.summaryColumn}</label><select id="csv-summary-column"></select></div><div class="csv-filter-action"><button class="btn ghost" id="csv-summary-run" type="button">${copy.showSummary}</button></div></div>
        <div class="result" id="csv-summary-result" aria-live="polite"></div>
      </section>
      <section class="csv-section" aria-labelledby="csv-chart-title">
        <h3 id="csv-chart-title">${copy.chart}</h3>
        <div class="csv-pivot-controls">
          <div class="frow"><label class="fl" for="csv-chart-group">${copy.group}</label><select id="csv-chart-group"></select></div>
          <div class="frow"><label class="fl" for="csv-chart-value">${copy.value}</label><select id="csv-chart-value"></select></div>
          <div class="frow"><label class="fl" for="csv-chart-aggregate">${copy.calculation}</label><select id="csv-chart-aggregate"><option value="count">${copy.count}</option><option value="sum">${copy.sum}</option><option value="average">${copy.averageCalculation}</option></select></div>
          <div class="frow"><label class="fl" for="csv-chart-type">${copy.chartType}</label><select id="csv-chart-type"><option value="bar">${copy.bars}</option><option value="line">${copy.line}</option></select></div>
        </div>
        <div class="btn-row"><button class="btn" id="csv-chart-run" type="button">${copy.createChart}</button></div>
        <div class="result" id="csv-chart-result" aria-live="polite"></div>
      </section>
      <div class="btn-row"><button class="btn" id="csv-export" type="button">${copy.export}</button></div>
      <div class="result" id="csv-export-result"></div>
    </section>
  `)

  const drop = required<HTMLElement>(root, '#csv-drop')
  const input = required<HTMLInputElement>(root, '#csv-file')
  const fileList = required<HTMLElement>(root, '#csv-files')
  const start = required<HTMLButtonElement>(root, '#csv-start')
  const cancel = required<HTMLButtonElement>(root, '#csv-cancel')
  const status = required<HTMLElement>(root, '#csv-status')
  const workspace = required<HTMLElement>(root, '#csv-workspace')
  const rowSummary = required<HTMLElement>(root, '#csv-row-summary')
  const columnSummary = required<HTMLElement>(root, '#csv-column-summary')
  const filterColumn = required<HTMLSelectElement>(root, '#csv-filter-column')
  const filterOp = required<HTMLSelectElement>(root, '#csv-filter-op')
  const filterValue = required<HTMLInputElement>(root, '#csv-filter-value')
  const filterAdd = required<HTMLButtonElement>(root, '#csv-filter-add')
  const filterList = required<HTMLElement>(root, '#csv-filter-list')
  const filterClear = required<HTMLButtonElement>(root, '#csv-filter-clear')
  const viewport = required<HTMLElement>(root, '#csv-viewport')
  const gridHeader = required<HTMLElement>(root, '#csv-grid-header')
  const gridSpacer = required<HTMLElement>(root, '#csv-grid-spacer')
  const summaryColumn = required<HTMLSelectElement>(root, '#csv-summary-column')
  const summaryRun = required<HTMLButtonElement>(root, '#csv-summary-run')
  const summaryResult = required<HTMLElement>(root, '#csv-summary-result')
  const chartGroup = required<HTMLSelectElement>(root, '#csv-chart-group')
  const chartValue = required<HTMLSelectElement>(root, '#csv-chart-value')
  const chartAggregate = required<HTMLSelectElement>(root, '#csv-chart-aggregate')
  const chartType = required<HTMLSelectElement>(root, '#csv-chart-type')
  const chartRun = required<HTMLButtonElement>(root, '#csv-chart-run')
  const chartResult = required<HTMLElement>(root, '#csv-chart-result')
  const exportButton = required<HTMLButtonElement>(root, '#csv-export')
  const exportResult = required<HTMLElement>(root, '#csv-export-result')
  chartType.value = initialChartType

  let file: File | null = null
  let source: LocalCsvTable | null = null
  let current: LocalCsvTable | null = null
  let filters: LocalCsvFilter[] = []
  let sort: LocalCsvSort | null = null
  let controller: AbortController | null = null
  let destroyed = false
  let dragDepth = 0

  input.addEventListener('change', () => selectFile(input.files?.[0] ?? null))
  start.addEventListener('click', () => void analyse())
  cancel.addEventListener('click', () => controller?.abort())
  filterAdd.addEventListener('click', () => void addFilter())
  filterValue.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      void addFilter()
    }
  })
  filterClear.addEventListener('click', () => {
    filters = []
    sort = null
    void refreshCurrent()
  })
  viewport.addEventListener('scroll', renderVisibleRows, { passive: true })
  summaryRun.addEventListener('click', showSummary)
  chartAggregate.addEventListener('change', () => { chartValue.disabled = chartAggregate.value === 'count' })
  chartRun.addEventListener('click', showChart)
  exportButton.addEventListener('click', exportCsv)

  drop.addEventListener('dragenter', (event) => {
    event.preventDefault()
    dragDepth += 1
    drop.classList.add('hover')
  })
  drop.addEventListener('dragover', (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  })
  drop.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1)
    if (!dragDepth) drop.classList.remove('hover')
  })
  drop.addEventListener('drop', (event) => {
    event.preventDefault()
    dragDepth = 0
    drop.classList.remove('hover')
    selectFile(event.dataTransfer?.files[0] ?? null)
  })

  function selectFile(next: File | null): void {
    if (controller || destroyed) return
    input.value = ''
    file = isCsvFile(next) ? next : null
    renderFileList(fileList, file ? [file] : [])
    source = null
    current = null
    filters = []
    sort = null
    workspace.hidden = true
    clearResults(exportResult)
    clearManualResult(summaryResult)
    clearManualResult(chartResult)
    setStatus(status, next && !file ? copy.unsupported : '')
    start.disabled = !file
  }

  async function analyse(): Promise<void> {
    if (!file) {
      setStatus(status, copy.chooseFirst, true)
      return
    }
    if (file.size > LOCAL_CSV_LIMITS.maxInputBytes) {
      setStatus(status, copy.limits, true)
      return
    }
    controller = new AbortController()
    setBusy(root, start, true)
    input.disabled = true
    cancel.hidden = false
    clearResults(exportResult)
    clearManualResult(summaryResult)
    clearManualResult(chartResult)
    setStatus(status, copy.reading)
    try {
      source = await parseInWorker(file, controller.signal)
      if (destroyed) return
      filters = []
      sort = null
      current = source
      fillColumnControls(source.columns)
      renderFilters()
      renderTable()
      workspace.hidden = false
      setStatus(status, copy.loaded)
    } catch (error) {
      if (!destroyed) showLocalError(error)
    } finally {
      controller = null
      cancel.hidden = true
      input.disabled = false
      setBusy(root, start, false)
    }
  }

  function parseInWorker(target: File, signal: AbortSignal): Promise<LocalCsvTable> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../workers/office-csv.worker.ts', import.meta.url), { type: 'module' })
      const finish = (): void => { signal.removeEventListener('abort', onAbort); worker.terminate() }
      const onAbort = (): void => { finish(); reject(new LocalCsvError('cancelled')) }
      if (signal.aborted) { onAbort(); return }
      signal.addEventListener('abort', onAbort, { once: true })
      worker.addEventListener('message', ({ data }: MessageEvent<OfficeCsvResponse>) => {
        finish()
        if (data.ok) resolve(data.table)
        else reject(data.code === 'error' ? new Error('csv worker') : new LocalCsvError(data.code))
      })
      worker.addEventListener('error', (event) => { event.preventDefault(); finish(); reject(new Error('csv worker')) })
      target.arrayBuffer().then((buffer) => {
        if (signal.aborted) return
        worker.postMessage({ buffer, name: target.name }, [buffer])
      }, (error: unknown) => { finish(); reject(error) })
    })
  }

  async function addFilter(): Promise<void> {
    const value = filterValue.value.trim()
    if (!source || !value || !filterColumn.value || controller) return
    if (filters.length >= LOCAL_CSV_LIMITS.maxFilters) {
      setStatus(status, copy.limits, true)
      return
    }
    filters = [...filters, { column: filterColumn.value, value, op: filterOp.value as CsvFilterOp }]
    filterValue.value = ''
    await refreshCurrent()
  }

  async function refreshCurrent(): Promise<void> {
    if (!source || controller) return
    controller = new AbortController()
    setBusy(root, filterAdd, true)
    start.disabled = true
    input.disabled = true
    cancel.hidden = false
    clearResults(exportResult)
    clearManualResult(summaryResult)
    clearManualResult(chartResult)
    setStatus(status, copy.reading)
    try {
      let next = await filterLocalCsv(source, filters, { signal: controller.signal })
      if (sort) next = sortLocalCsv(next, sort)
      if (destroyed) return
      current = next
      renderFilters()
      renderTable()
      setStatus(status, next.rows.length ? copy.loaded : copy.noRows)
    } catch (error) {
      if (!destroyed) showLocalError(error)
    } finally {
      controller = null
      cancel.hidden = true
      start.disabled = !file
      input.disabled = false
      setBusy(root, filterAdd, false)
    }
  }

  function fillColumnControls(columns: readonly string[]): void {
    for (const select of [filterColumn, summaryColumn, chartGroup, chartValue]) {
      select.replaceChildren()
      for (const column of columns) {
        const option = document.createElement('option')
        option.value = column
        option.textContent = column
        select.appendChild(option)
      }
    }
    chartValue.disabled = chartAggregate.value === 'count'
  }

  function renderFilters(): void {
    filterList.replaceChildren()
    filters.forEach((filter, index) => {
      const chip = document.createElement('span')
      chip.className = 'csv-filter-chip'
      const label = document.createElement('span')
      label.textContent = `${filter.column} ${filter.op ?? 'contains'} ${filter.value}`
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = '×'
      remove.setAttribute('aria-label', `${copy.removeFilter}: ${filter.column} ${filter.value}`)
      remove.addEventListener('click', () => {
        filters = filters.filter((_, currentIndex) => currentIndex !== index)
        void refreshCurrent()
      })
      chip.append(label, remove)
      filterList.appendChild(chip)
    })
    filterClear.disabled = filters.length === 0 && sort === null
  }

  function renderTable(): void {
    if (!current) return
    const columnWidth = 160
    const width = Math.max(720, current.columns.length * columnWidth)
    rowSummary.textContent = filters.length
      ? `${numberFormat.format(current.rows.length)} ${copy.of} ${numberFormat.format(source?.rows.length ?? 0)} ${copy.rows}`
      : `${numberFormat.format(current.rows.length)} ${copy.rows}`
    columnSummary.textContent = `${numberFormat.format(current.columns.length)} ${copy.columns}`
    viewport.setAttribute('aria-rowcount', String(current.rows.length + 1))
    viewport.setAttribute('aria-colcount', String(current.columns.length))
    viewport.style.setProperty('--csv-columns', current.columns.map(() => `minmax(${columnWidth}px, 1fr)`).join(' '))
    viewport.style.setProperty('--csv-width', `${width}px`)
    gridSpacer.style.setProperty('--csv-spacer-height', `${Math.max(1, current.rows.length * ROW_HEIGHT)}px`)
    gridHeader.replaceChildren()
    current.columns.forEach((column) => {
      const cell = document.createElement('div')
      cell.className = 'csv-grid-head'
      cell.setAttribute('role', 'columnheader')
      if (sort?.column === column) cell.setAttribute('aria-sort', sort.direction === 'asc' ? 'ascending' : 'descending')
      const button = document.createElement('button')
      button.type = 'button'
      const action = sort?.column !== column ? copy.sortAsc : sort.direction === 'asc' ? copy.sortDesc : copy.clearSort
      button.setAttribute('aria-label', `${column}: ${action}`)
      const label = document.createElement('span')
      label.textContent = column
      const marker = document.createElement('span')
      marker.className = 'csv-sort-mark'
      marker.setAttribute('aria-hidden', 'true')
      marker.textContent = sort?.column === column ? sort.direction === 'asc' ? '↑' : '↓' : '↕'
      button.append(label, marker)
      button.addEventListener('click', () => {
        sort = sort?.column !== column ? { column, direction: 'asc' } : sort.direction === 'asc' ? { column, direction: 'desc' } : null
        void refreshCurrent()
      })
      cell.appendChild(button)
      gridHeader.appendChild(cell)
    })
    viewport.scrollTop = 0
    renderVisibleRows()
  }

  function renderVisibleRows(): void {
    if (!current) return
    const visible = Math.max(1, Math.ceil(Math.max(1, viewport.clientHeight) / ROW_HEIGHT)) + ROW_OVERSCAN * 2
    const startIndex = Math.max(0, Math.min(current.rows.length, Math.floor(viewport.scrollTop / ROW_HEIGHT) - ROW_OVERSCAN))
    const endIndex = Math.min(current.rows.length, startIndex + visible)
    const fragment = document.createDocumentFragment()
    for (let rowIndex = startIndex; rowIndex < endIndex; rowIndex += 1) {
      const row = current.rows[rowIndex]
      const element = document.createElement('div')
      element.className = 'csv-grid-row'
      element.setAttribute('role', 'row')
      element.setAttribute('aria-rowindex', String(rowIndex + 2))
      element.style.setProperty('--csv-row-top', `${rowIndex * ROW_HEIGHT}px`)
      row.forEach((value) => {
        const cell = document.createElement('div')
        cell.className = 'csv-grid-cell'
        cell.setAttribute('role', 'cell')
        cell.textContent = value
        element.appendChild(cell)
      })
      fragment.appendChild(element)
    }
    gridSpacer.replaceChildren(fragment)
  }

  function showSummary(): void {
    if (!current || !summaryColumn.value) return
    const summary = summarizeLocalCsv(current).find(({ column }) => column === summaryColumn.value)
    if (!summary) return
    const values = [
      `${numberFormat.format(summary.nonEmpty)} ${copy.nonEmpty}`,
      `${numberFormat.format(summary.numeric)} ${copy.numeric}`,
      summary.min === null ? '' : `${copy.minimum}: ${numberFormat.format(summary.min)}`,
      summary.max === null ? '' : `${copy.maximum}: ${numberFormat.format(summary.max)}`,
      summary.sum === null ? '' : `${copy.total}: ${numberFormat.format(summary.sum)}`,
      summary.average === null ? '' : `${copy.average}: ${numberFormat.format(summary.average)}`,
    ].filter(Boolean)
    clearManualResult(summaryResult)
    const title = document.createElement('div')
    title.className = 'rt'
    title.textContent = summary.column
    const detail = document.createElement('div')
    detail.className = 'rd'
    detail.textContent = values.join(' · ')
    summaryResult.append(title, detail)
    showManualResult(summaryResult)
  }

  function showChart(): void {
    if (!current || !chartGroup.value) return
    const aggregation = chartAggregate.value as CsvChartAggregation
    try {
      const chart = chartLocalCsv(current, chartGroup.value, aggregation, aggregation === 'count' ? undefined : chartValue.value)
      clearManualResult(chartResult)
      if (!chart.points.length) {
        chartResult.textContent = copy.chartEmpty
        showManualResult(chartResult)
        return
      }
      const title = document.createElement('div')
      title.className = 'rt'
      title.textContent = chartGroup.value
      const detail = document.createElement('div')
      detail.className = 'rd'
      detail.textContent = chart.omittedGroups ? copy.chartLimit(LOCAL_CSV_LIMITS.maxChartGroups) : `${chart.points.length} ${copy.rows}`
      const canvas = document.createElement('canvas')
      canvas.className = 'csv-chart'
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', `${copy.chart}: ${chart.points.map(({ label, value }) => `${boundedLabel(label)} ${numberFormat.format(value)}`).join(', ')}`)
      chartResult.append(title, detail, canvas)
      showManualResult(chartResult)
      drawChart(canvas, chart.points, chartType.value === 'line')
      const download = document.createElement('button')
      download.type = 'button'
      download.className = 'btn ghost'
      download.textContent = copy.downloadChart
      download.addEventListener('click', () => {
        canvas.toBlob((blob) => {
          if (!blob) return
          const stem = (file?.name ?? 'csv').replace(/\.(csv|xlsx?)$/i, '').trim() || 'csv'
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = sanitizeDownloadFilename(`${stem}-${copy.chartName}.png`)
          document.body.appendChild(link)
          link.click()
          link.remove()
          setTimeout(() => URL.revokeObjectURL(url), 10_000)
        }, 'image/png')
      })
      chartResult.appendChild(download)
    } catch (error) {
      showLocalError(error)
    }
  }

  function exportCsv(): void {
    if (!current || !file) return
    clearResults(exportResult)
    setBusy(root, exportButton, true)
    setStatus(status, copy.exporting)
    try {
      const bytes = exportLocalCsv(current)
      const stem = file.name.replace(/\.(csv|xlsx?)$/i, '').trim() || 'csv'
      renderResults(exportResult, [{
        blob: new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'text/csv;charset=utf-8' }),
        name: sanitizeDownloadFilename(`${stem}-${copy.exportName}.csv`),
        description: fmtKB(bytes.byteLength),
      }])
      setStatus(status, copy.exportReady)
    } catch (error) {
      showLocalError(error)
    } finally {
      setBusy(root, exportButton, false)
    }
  }

  function localErrorMessage(error: unknown): string {
    if (!(error instanceof LocalCsvError)) return copy.error
    if (error.code === 'cancelled') return copy.cancelled
    if (error.code === 'encoding') return copy.encoding
    if (error.code === 'malformed') return copy.malformed
    return copy.limits
  }

  function showLocalError(error: unknown): void {
    const message = localErrorMessage(error)
    setStatus(status, message, !(error instanceof LocalCsvError && error.code === 'cancelled'))
  }

  return () => {
    destroyed = true
    controller?.abort()
    clearResults(exportResult)
  }
}

export function isCsvFile(file: Pick<File, 'name' | 'size'> | null): file is File {
  return Boolean(
    file
    && (/\.csv$/i.test(file.name) || isSpreadsheetName(file.name))
    && Number.isSafeInteger(file.size)
    && file.size >= 0
    && file.size <= LOCAL_CSV_LIMITS.maxInputBytes,
  )
}

function clearManualResult(element: HTMLElement): void {
  element.replaceChildren()
  element.classList.remove('show')
}

function showManualResult(element: HTMLElement): void {
  element.classList.add('show')
  element.tabIndex = -1
  element.focus({ preventScroll: true })
}

function boundedLabel(value: string): string {
  return value.length > 120 ? `${value.slice(0, 119)}…` : value
}

function drawChart(canvas: HTMLCanvasElement, points: readonly LocalCsvChartPoint[], line: boolean): void {
  const cssWidth = Math.max(280, Math.floor(canvas.getBoundingClientRect().width || 500))
  const cssHeight = 260
  const deviceScale = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1))
  canvas.width = Math.round(cssWidth * deviceScale)
  canvas.height = Math.round(cssHeight * deviceScale)
  const context = canvas.getContext('2d')
  if (!context) return
  context.scale(deviceScale, deviceScale)
  context.fillStyle = '#fff'
  context.fillRect(0, 0, cssWidth, cssHeight)
  const area = { left: 44, right: cssWidth - 14, top: 18, bottom: cssHeight - 42 }
  let minimum = 0
  let maximum = 0
  for (const { value } of points) {
    minimum = Math.min(minimum, value)
    maximum = Math.max(maximum, value)
  }
  const range = maximum - minimum || 1
  const y = (value: number): number => area.bottom - ((value - minimum) / range) * (area.bottom - area.top)
  const zero = y(0)

  context.strokeStyle = '#e8e8e8'
  context.lineWidth = 1
  for (let grid = 0; grid <= 4; grid += 1) {
    const gridY = area.top + ((area.bottom - area.top) * grid) / 4
    context.beginPath()
    context.moveTo(area.left, gridY)
    context.lineTo(area.right, gridY)
    context.stroke()
  }
  context.strokeStyle = '#737373'
  context.beginPath()
  context.moveTo(area.left, zero)
  context.lineTo(area.right, zero)
  context.stroke()

  context.fillStyle = '#000'
  context.strokeStyle = '#000'
  context.lineWidth = 1.5
  if (line) {
    const step = points.length > 1 ? (area.right - area.left) / (points.length - 1) : 0
    context.beginPath()
    points.forEach((point, index) => {
      const pointX = points.length > 1 ? area.left + step * index : (area.left + area.right) / 2
      if (index) context.lineTo(pointX, y(point.value))
      else context.moveTo(pointX, y(point.value))
    })
    context.stroke()
  } else {
    const slot = (area.right - area.left) / points.length
    const barWidth = Math.max(1, slot * 0.68)
    points.forEach((point, index) => {
      const pointY = y(point.value)
      context.fillRect(area.left + slot * index + (slot - barWidth) / 2, Math.min(pointY, zero), barWidth, Math.max(1, Math.abs(zero - pointY)))
    })
  }

  context.fillStyle = '#737373'
  context.font = '10px sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'top'
  const every = Math.max(1, Math.ceil(points.length / 8))
  points.forEach((point, index) => {
    if (index % every) return
    const pointX = area.left + ((index + 0.5) / points.length) * (area.right - area.left)
    context.fillText(point.label.length > 10 ? `${point.label.slice(0, 9)}…` : point.label, pointX, area.bottom + 10)
  })
}

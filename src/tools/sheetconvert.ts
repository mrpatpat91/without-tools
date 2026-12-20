import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, fmtKB } from '../utils/files'
import {
  createSampleWorkbookBytes,
  defaultSheetOutputFormat,
  exportWorksheet,
  parseSheetBytes,
  previewWorksheet,
  SheetConvertError,
  sheetOutputFilename,
  sheetOutputMime,
  type ParsedSheetSession,
  type SheetOutputFormat,
} from '../utils/sheet-convert'

const OUTPUT_FORMATS: readonly SheetOutputFormat[] = ['xlsx', 'ods', 'xlsb', 'csv', 'tsv', 'json', 'md', 'html', 'sql']

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    dropTitle: 'Drop any spreadsheet or data table',
    dropHint: 'XLSX · XLS (legacy) · XLSB · ODS (LibreOffice) · FODS · CSV · TSV · XML · HTML · JSON — 100% local',
    sampleBtn: 'Load sample .xlsx',
    clearBtn: 'Clear',
    sheetLabel: 'Worksheet',
    outputLabel: 'Convert to',
    safeFormulaLabel: 'Escape formula prefixes (=, +, -, @) in CSV/TSV',
    convertBtn: 'Convert & download',
    copyBtn: 'Copy output',
    previewTitle: 'Preview',
    truncatedNote: 'Preview shows the first rows & columns. Export writes the full worksheet.',
    statSource: 'Source',
    statRows: 'Rows',
    statCols: 'Columns',
    statSheets: 'Sheets',
    done: (fmt: string, size: string) => `Converted to ${fmt.toUpperCase()} (${size}).`,
    copied: 'Text output copied to clipboard.',
    copyFailed: 'Copy is only available for text formats (CSV, TSV, JSON, MD, HTML, SQL).',
    copyError: 'Could not copy to clipboard in this browser context.',
    errUnsupported: 'Unsupported file format. Drop XLSX, XLS, XLSB, ODS, FODS, CSV, TSV, XML, HTML, or JSON.',
    errUnsafe: 'This archive exceeds safe local decompression limits.',
    errLarge: 'File or worksheet exceeds safe local memory limits.',
    errEmpty: 'This spreadsheet contains no readable rows.',
    errGeneric: 'Could not read this file. Make sure it is unencrypted and valid.',
    note: 'Covers legacy Excel (.xls), LibreOffice (.ods/.fods), binary (.xlsb), Markdown tables, HTML tables & SQL INSERT statements — 0 KB uploaded.',
  } : {
    dropTitle: 'Beliebige Tabelle oder Datendatei ablegen',
    dropHint: 'XLSX · XLS (alt) · XLSB · ODS (LibreOffice) · FODS · CSV · TSV · XML · HTML · JSON — 100 % lokal',
    sampleBtn: 'Beispiel-.xlsx laden',
    clearBtn: 'Leeren',
    sheetLabel: 'Tabellenblatt',
    outputLabel: 'Umwandeln in',
    safeFormulaLabel: 'Formel-Präfixe (=, +, -, @) in CSV/TSV entschärfen',
    convertBtn: 'Umwandeln & herunterladen',
    copyBtn: 'Ausgabe kopieren',
    previewTitle: 'Vorschau',
    truncatedNote: 'Die Vorschau zeigt nur die ersten Zeilen & Spalten. Exportiert wird das gesamte Blatt.',
    statSource: 'Quelle',
    statRows: 'Zeilen',
    statCols: 'Spalten',
    statSheets: 'Blätter',
    done: (fmt: string, size: string) => `In ${fmt.toUpperCase()} umgewandelt (${size}).`,
    copied: 'Textausgabe in die Zwischenablage kopiert.',
    copyFailed: 'Kopieren ist nur für Textformate (CSV, TSV, JSON, MD, HTML, SQL) verfügbar.',
    copyError: 'In die Zwischenablage kopieren ist in diesem Browser-Kontext nicht verfügbar.',
    errUnsupported: 'Nicht unterstütztes Format. Bitte XLSX, XLS, XLSB, ODS, FODS, CSV, TSV, XML, HTML oder JSON ablegen.',
    errUnsafe: 'Dieses Archiv überschreitet die sicheren lokalen Entpackgrenzen.',
    errLarge: 'Datei oder Blatt überschreitet die sicheren lokalen Speichergrenzen.',
    errEmpty: 'Diese Tabelle enthält keine lesbaren Zeilen.',
    errGeneric: 'Datei konnte nicht gelesen werden (bitte prüfen, dass sie nicht verschlüsselt ist).',
    note: 'Unterstützt altes Excel (.xls), LibreOffice (.ods/.fods), binäres (.xlsb), Markdown-Tabellen, HTML-Tabellen & SQL-INSERT-Statements — 0 KB Upload.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="sheetconv-file"><b>${copy.dropTitle}</b>${copy.dropHint}</label>
    <input class="visually-hidden" id="sheetconv-file" type="file" accept=".xlsx,.xlsm,.xls,.xlsb,.ods,.fods,.csv,.tsv,.tab,.xml,.html,.htm,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.oasis.opendocument.spreadsheet,text/csv,text/tab-separated-values,application/xml,text/html,application/json">
    <div class="btn-row">
      <button class="btn ghost small" id="sheetconv-sample" type="button">${copy.sampleBtn}</button>
      <button class="btn ghost small" id="sheetconv-clear" type="button">${copy.clearBtn}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="sheetconv-status" role="status"></div>
    <div class="result" id="sheetconv-result" aria-live="polite" hidden>
      <div class="awm-metrics" id="sheetconv-stats"></div>
      <div class="frow" id="sheetconv-sheet-row" hidden>
        <label class="fl" for="sheetconv-sheet">${copy.sheetLabel}</label>
        <select id="sheetconv-sheet"></select>
      </div>
      <div class="frow">
        <label class="fl" for="sheetconv-format">${copy.outputLabel}</label>
        <select id="sheetconv-format">
          <option value="xlsx">Excel (.xlsx)</option>
          <option value="ods">LibreOffice Calc (.ods)</option>
          <option value="xlsb">Excel Binary (.xlsb)</option>
          <option value="csv">CSV (.csv)</option>
          <option value="tsv">TSV (.tsv)</option>
          <option value="json">JSON (.json)</option>
          <option value="md">Markdown table (.md)</option>
          <option value="html">HTML table (.html)</option>
          <option value="sql">SQL INSERT (.sql)</option>
        </select>
      </div>
      <div class="btn-row">
        <button class="btn primary" id="sheetconv-go" type="button">${copy.convertBtn}</button>
        <button class="btn ghost" id="sheetconv-copy" type="button">${copy.copyBtn}</button>
        <span id="sheetconv-download-slot"></span>
      </div>
      <details class="adv-options">
        <summary>${english ? 'Advanced options & preview' : 'Erweiterte Optionen & Vorschau'}</summary>
        <div class="adv-options-body">
          <div class="btn-row">
            <label><input type="checkbox" id="sheetconv-safe" checked> ${copy.safeFormulaLabel}</label>
          </div>
          <div class="table-wrap">
            <table class="data-table" id="sheetconv-table">
              <caption class="visually-hidden">${copy.previewTitle}</caption>
            </table>
          </div>
          <p class="pdfsplit-hint" id="sheetconv-truncated" hidden>${copy.truncatedNote}</p>
        </div>
      </details>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#sheetconv-file')
  const sampleBtn = required<HTMLButtonElement>(root, '#sheetconv-sample')
  const clearBtn = required<HTMLButtonElement>(root, '#sheetconv-clear')
  const statusEl = required<HTMLDivElement>(root, '#sheetconv-status')
  const resultEl = required<HTMLDivElement>(root, '#sheetconv-result')
  const statsEl = required<HTMLDivElement>(root, '#sheetconv-stats')
  const sheetRow = required<HTMLDivElement>(root, '#sheetconv-sheet-row')
  const sheetSelect = required<HTMLSelectElement>(root, '#sheetconv-sheet')
  const formatSelect = required<HTMLSelectElement>(root, '#sheetconv-format')
  const safeCheck = required<HTMLInputElement>(root, '#sheetconv-safe')
  const convertBtn = required<HTMLButtonElement>(root, '#sheetconv-go')
  const copyBtn = required<HTMLButtonElement>(root, '#sheetconv-copy')
  const downloadSlot = required<HTMLElement>(root, '#sheetconv-download-slot')
  const tableEl = required<HTMLTableElement>(root, '#sheetconv-table')
  const truncatedEl = required<HTMLElement>(root, '#sheetconv-truncated')

  let session: ParsedSheetSession | null = null
  let currentFileName = 'table.xlsx'

  function makeStat(label: string, value: string): HTMLDivElement {
    const card = document.createElement('div')
    card.className = 'awm-metric'
    const l = document.createElement('span')
    l.className = 'awm-metric-label'
    l.textContent = label
    const v = document.createElement('strong')
    v.className = 'awm-metric-val'
    v.textContent = value
    card.append(l, v)
    return card
  }

  function mapError(error: unknown): string {
    if (error instanceof SheetConvertError) {
      switch (error.code) {
        case 'unsupported-format': return copy.errUnsupported
        case 'unsafe-archive': return copy.errUnsafe
        case 'too-large': return copy.errLarge
        case 'empty-sheet': return copy.errEmpty
        default: return copy.errGeneric
      }
    }
    return copy.errGeneric
  }

  function renderPreview(): void {
    tableEl.replaceChildren()
    if (!session) return
    const sheetName = sheetSelect.value || session.sheetNames[0]
    const preview = previewWorksheet(session, sheetName)
    statsEl.replaceChildren(
      makeStat(copy.statSource, session.format.toUpperCase()),
      makeStat(copy.statRows, preview.rowCount.toLocaleString(english ? 'en-US' : 'de-DE')),
      makeStat(copy.statCols, String(preview.colCount)),
      makeStat(copy.statSheets, String(session.sheetNames.length)),
    )
    truncatedEl.hidden = !preview.truncated
    if (!preview.rows.length) return

    const thead = document.createElement('thead')
    const hr = document.createElement('tr')
    for (const cell of preview.rows[0]) {
      const th = document.createElement('th')
      th.textContent = cell
      hr.appendChild(th)
    }
    thead.appendChild(hr)
    const tbody = document.createElement('tbody')
    for (const row of preview.rows.slice(1)) {
      const tr = document.createElement('tr')
      for (const cell of row) {
        const td = document.createElement('td')
        td.textContent = cell
        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }
    tableEl.append(thead, tbody)
  }

  function loadBytes(bytes: Uint8Array, fileName: string): void {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    try {
      session = parseSheetBytes(bytes, fileName)
      currentFileName = fileName
      sheetSelect.replaceChildren()
      for (const name of session.sheetNames) {
        const opt = document.createElement('option')
        opt.value = name
        opt.textContent = name
        sheetSelect.appendChild(opt)
      }
      sheetRow.hidden = session.sheetNames.length <= 1
      formatSelect.value = defaultSheetOutputFormat(session.format)
      renderPreview()
      resultEl.hidden = false
      resultEl.classList.add('show')
      resultEl.dataset.resultReady = 'true'
      setStatus(statusEl, '')
    } catch (error) {
      session = null
      resultEl.hidden = true
      resultEl.classList.remove('show')
      delete resultEl.dataset.resultReady
      setStatus(statusEl, mapError(error), true)
    }
  }

  function buildOutput(): void {
    if (!session) return
    const format = formatSelect.value as SheetOutputFormat
    if (!OUTPUT_FORMATS.includes(format)) return
    setBusy(root, convertBtn, true)
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    try {
      const sheetName = sheetSelect.value || session.sheetNames[0]
      const outBytes = exportWorksheet(session, sheetName, format, { safeCsvFormulas: safeCheck.checked })
      const blob = new Blob([outBytes as BlobPart], { type: sheetOutputMime(format) })
      const outName = sheetOutputFilename(currentFileName, format, session.sheetNames.length > 1 ? sheetName : undefined)
      downloadSlot.replaceChildren(
        createResultDownload(downloadSlot, blob, outName, {
          className: 'btn primary',
          label: `${english ? 'Download' : 'Laden'} ${outName}`,
        }),
      )
      setStatus(statusEl, copy.done(format, fmtKB(blob.size)))
    } catch (error) {
      setStatus(statusEl, mapError(error), true)
    } finally {
      setBusy(root, convertBtn, false)
    }
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    if (!file) return
    fileInput.value = ''
    void file
      .arrayBuffer()
      .then((buf) => loadBytes(new Uint8Array(buf), file.name))
      .catch(() => setStatus(statusEl, copy.errGeneric, true))
  })

  sampleBtn.addEventListener('click', () => {
    loadBytes(createSampleWorkbookBytes(), 'sample-sales.xlsx')
  })

  clearBtn.addEventListener('click', () => {
    session = null
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    tableEl.replaceChildren()
    resultEl.hidden = true
    resultEl.classList.remove('show')
    delete resultEl.dataset.resultReady
    setStatus(statusEl, '')
  })

  sheetSelect.addEventListener('change', () => {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    renderPreview()
  })
  formatSelect.addEventListener('change', () => {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
  })
  convertBtn.addEventListener('click', buildOutput)

  copyBtn.addEventListener('click', () => {
    if (!session) return
    const format = formatSelect.value as SheetOutputFormat
    if (format === 'xlsx' || format === 'ods' || format === 'xlsb') {
      setStatus(statusEl, copy.copyFailed, true)
      return
    }
    try {
      const sheetName = sheetSelect.value || session.sheetNames[0]
      const outBytes = exportWorksheet(session, sheetName, format, { safeCsvFormulas: safeCheck.checked })
      const text = new TextDecoder('utf-8').decode(outBytes)
      if (!window.isSecureContext || !navigator.clipboard?.writeText) {
        setStatus(statusEl, copy.copyError, true)
        return
      }
      navigator.clipboard
        .writeText(text)
        .then(() => setStatus(statusEl, copy.copied))
        .catch(() => setStatus(statusEl, copy.copyError, true))
    } catch (error) {
      setStatus(statusEl, mapError(error), true)
    }
  })

  return () => {
    clearResultDownloads(downloadSlot)
  }
}

export default { mount }

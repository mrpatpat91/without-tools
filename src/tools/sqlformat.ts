import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, fmtKB } from '../utils/files'
import { formatSql, minifySql, type SqlDialect, type SqlIndent, type SqlKeywordCase } from '../utils/sql-format'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    loadFile: 'Load .sql file (optional)',
    inputLabel: 'SQL input',
    placeholder: 'SELECT id, name FROM users WHERE active = 1 ORDER BY created_at DESC;',
    dialectLabel: 'Dialect',
    standard: 'Standard / PostgreSQL',
    mysql: 'MySQL',
    sqlite: 'SQLite',
    bigquery: 'BigQuery',
    caseLabel: 'Keywords',
    caseUpper: 'UPPERCASE',
    caseLower: 'lowercase',
    casePreserve: 'Preserve',
    indentLabel: 'Indent',
    spaces2: '2 spaces',
    spaces4: '4 spaces',
    tabs: 'Tabs',
    format: 'Format SQL',
    minify: 'Minify',
    clear: 'Clear',
    outputLabel: 'Result',
    copy: 'Copy',
    copied: 'SQL copied.',
    copyError: 'Could not copy SQL.',
    save: 'Save .sql',
    empty: 'Please enter SQL first.',
    done: (stmts: number, size: string) => `${stmts} ${stmts === 1 ? 'statement' : 'statements'} · ${size}`,
    fileError: 'The selected file could not be read as UTF-8 text.',
    note: '100% local in this browser. Your SQL queries and schemas never leave your device.',
  } : {
    loadFile: '.sql-Datei laden (optional)',
    inputLabel: 'SQL-Eingabe',
    placeholder: 'SELECT id, name FROM users WHERE active = 1 ORDER BY created_at DESC;',
    dialectLabel: 'Dialekt',
    standard: 'Standard / PostgreSQL',
    mysql: 'MySQL',
    sqlite: 'SQLite',
    bigquery: 'BigQuery',
    caseLabel: 'Schlüsselwörter',
    caseUpper: 'GROSSBUCHSTABEN',
    caseLower: 'kleinbuchstaben',
    casePreserve: 'Beibehalten',
    indentLabel: 'Einrückung',
    spaces2: '2 Leerzeichen',
    spaces4: '4 Leerzeichen',
    tabs: 'Tabulatoren',
    format: 'SQL formatieren',
    minify: 'Minimieren',
    clear: 'Leeren',
    outputLabel: 'Ergebnis',
    copy: 'Kopieren',
    copied: 'SQL kopiert.',
    copyError: 'SQL konnte nicht kopiert werden.',
    save: 'Als .sql sichern',
    empty: 'Bitte zuerst SQL eingeben.',
    done: (stmts: number, size: string) => `${stmts} ${stmts === 1 ? 'Anweisung' : 'Anweisungen'} · ${size}`,
    fileError: 'Die gewählte Datei konnte nicht als UTF-8-Text gelesen werden.',
    note: '100 % lokal in diesem Browser. Deine SQL-Abfragen und Schemas verlassen niemals dein Gerät.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="sqlformat-file"><b>${copy.loadFile}</b>.sql · .txt</label>
    <input class="visually-hidden" id="sqlformat-file" type="file" accept=".sql,.txt,text/plain">
    <div class="frow">
      <label class="fl" for="sqlformat-input">${copy.inputLabel}</label>
      <textarea id="sqlformat-input" rows="10" placeholder="${copy.placeholder}" spellcheck="false" autocomplete="off"></textarea>
    </div>
    <div class="row">
      <label class="lbl" for="sqlformat-dialect">${copy.dialectLabel}</label>
      <select id="sqlformat-dialect">
        <option value="standard" selected>${copy.standard}</option>
        <option value="mysql">${copy.mysql}</option>
        <option value="sqlite">${copy.sqlite}</option>
        <option value="bigquery">${copy.bigquery}</option>
      </select>
      <label class="lbl" for="sqlformat-case">${copy.caseLabel}</label>
      <select id="sqlformat-case">
        <option value="upper" selected>${copy.caseUpper}</option>
        <option value="lower">${copy.caseLower}</option>
        <option value="preserve">${copy.casePreserve}</option>
      </select>
      <label class="lbl" for="sqlformat-indent">${copy.indentLabel}</label>
      <select id="sqlformat-indent">
        <option value="2" selected>${copy.spaces2}</option>
        <option value="4">${copy.spaces4}</option>
        <option value="tab">${copy.tabs}</option>
      </select>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="btn-row">
      <button class="btn" id="sqlformat-go" type="button">${copy.format}</button>
      <button class="btn ghost" id="sqlformat-min" type="button">${copy.minify}</button>
      <button class="btn ghost" id="sqlformat-clear" type="button">${copy.clear}</button>
    </div>
    <div class="status" id="sqlformat-status" role="status"></div>
    <div class="result" id="sqlformat-result" aria-live="polite">
      <div class="frow">
        <label class="fl" for="sqlformat-output">${copy.outputLabel}</label>
        <textarea id="sqlformat-output" rows="12" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row">
        <button class="btn ghost" id="sqlformat-copy" type="button">${copy.copy}</button>
        <span id="sqlformat-download-slot"></span>
      </div>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#sqlformat-file')
  const input = required<HTMLTextAreaElement>(root, '#sqlformat-input')
  const dialectSelect = required<HTMLSelectElement>(root, '#sqlformat-dialect')
  const caseSelect = required<HTMLSelectElement>(root, '#sqlformat-case')
  const indentSelect = required<HTMLSelectElement>(root, '#sqlformat-indent')
  const goButton = required<HTMLButtonElement>(root, '#sqlformat-go')
  const minButton = required<HTMLButtonElement>(root, '#sqlformat-min')
  const clearButton = required<HTMLButtonElement>(root, '#sqlformat-clear')
  const status = required<HTMLElement>(root, '#sqlformat-status')
  const result = required<HTMLElement>(root, '#sqlformat-result')
  const output = required<HTMLTextAreaElement>(root, '#sqlformat-output')
  const copyButton = required<HTMLButtonElement>(root, '#sqlformat-copy')
  const downloadSlot = required<HTMLElement>(root, '#sqlformat-download-slot')
  let sourceName = 'formatted.sql'

  function clearOutput(): void {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    output.value = ''
    result.classList.remove('show')
    delete result.dataset.resultReady
  }

  function selectedIndent(): SqlIndent {
    if (indentSelect.value === '4') return 4
    if (indentSelect.value === 'tab') return '\t'
    return 2
  }

  function run(mode: 'format' | 'minify'): void {
    clearOutput()
    if (!input.value.trim()) {
      setStatus(status, copy.empty, true)
      return
    }
    const dialect = dialectSelect.value as SqlDialect
    const keywordCase = caseSelect.value as SqlKeywordCase
    const res = mode === 'minify'
      ? minifySql(input.value, { dialect, keywordCase })
      : formatSql(input.value, { dialect, keywordCase, indent: selectedIndent() })

    output.value = res.formatted
    const blob = new Blob([res.formatted], { type: 'application/sql;charset=utf-8' })
    downloadSlot.replaceChildren(createResultDownload(downloadSlot, blob, sourceName, {
      className: 'btn',
      label: copy.save,
    }))
    result.classList.add('show')
    result.dataset.resultReady = 'true'
    setStatus(status, copy.done(res.statements, fmtKB(res.bytes)))
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (!file) return
    try {
      input.value = await file.text()
      sourceName = file.name.endsWith('.sql') ? file.name : `${file.name}.sql`
      run('format')
    } catch {
      setStatus(status, copy.fileError, true)
    }
  })

  goButton.addEventListener('click', () => run('format'))
  minButton.addEventListener('click', () => run('minify'))
  dialectSelect.addEventListener('change', () => { if (input.value.trim()) run('format') })
  caseSelect.addEventListener('change', () => { if (input.value.trim()) run('format') })
  indentSelect.addEventListener('change', () => { if (input.value.trim()) run('format') })

  clearButton.addEventListener('click', () => {
    input.value = ''
    fileInput.value = ''
    sourceName = 'formatted.sql'
    clearOutput()
    setStatus(status, '')
  })

  copyButton.addEventListener('click', async () => {
    if (!output.value) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(output.value)
        setStatus(status, copy.copied)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  return () => {
    clearOutput()
  }
}

export default { mount }

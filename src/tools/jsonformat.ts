import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, fmtKB } from '../utils/files'
import { formatJsonText, type JsonFormatOptions } from '../utils/json-format'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    loadFile: 'Load .json file (optional)',
    inputLabel: 'JSON input',
    placeholder: '{"hello": "without.tools", "local": true}',
    indentLabel: 'Indentation',
    spaces2: '2 spaces',
    spaces4: '4 spaces',
    tabs: 'Tabs',
    minify: 'Minify (compact)',
    sortKeys: 'Sort keys alphabetically',
    format: 'Format & validate',
    clear: 'Clear',
    outputLabel: 'Formatted JSON',
    copy: 'Copy',
    copied: 'JSON copied.',
    copyError: 'Could not copy JSON.',
    save: 'Save .json',
    valid: (keys: number, depth: number, size: string) => `Valid JSON · ${keys} keys · depth ${depth} · ${size}`,
    errorAt: (line?: number, col?: number) => line ? ` (line ${line}${col ? `, column ${col}` : ''})` : '',
    fileError: 'The selected file could not be read as UTF-8 text.',
    note: '100% local in this browser. Sensitive API payloads, configs and tokens never leave your device.',
  } : {
    loadFile: '.json-Datei laden (optional)',
    inputLabel: 'JSON-Eingabe',
    placeholder: '{"hallo": "without.tools", "lokal": true}',
    indentLabel: 'Einrückung',
    spaces2: '2 Leerzeichen',
    spaces4: '4 Leerzeichen',
    tabs: 'Tabulatoren',
    minify: 'Minimieren (kompakt)',
    sortKeys: 'Schlüssel alphabetisch sortieren',
    format: 'Formatieren & prüfen',
    clear: 'Leeren',
    outputLabel: 'Formatiertes JSON',
    copy: 'Kopieren',
    copied: 'JSON kopiert.',
    copyError: 'JSON konnte nicht kopiert werden.',
    save: 'Als .json sichern',
    valid: (keys: number, depth: number, size: string) => `Gültiges JSON · ${keys} Schlüssel · Tiefe ${depth} · ${size}`,
    errorAt: (line?: number, col?: number) => line ? ` (Zeile ${line}${col ? `, Spalte ${col}` : ''})` : '',
    fileError: 'Die gewählte Datei konnte nicht als UTF-8-Text gelesen werden.',
    note: '100 % lokal in diesem Browser. Sensible API-Daten, Konfigurationen und Tokens verlassen niemals dein Gerät.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="jsonformat-file"><b>${copy.loadFile}</b>.json · .txt</label>
    <input class="visually-hidden" id="jsonformat-file" type="file" accept=".json,application/json,.txt,text/plain">
    <div class="frow">
      <label class="fl" for="jsonformat-input">${copy.inputLabel}</label>
      <textarea id="jsonformat-input" rows="10" placeholder="${copy.placeholder}" spellcheck="false" autocomplete="off"></textarea>
    </div>
    <div class="row">
      <label class="lbl" for="jsonformat-indent">${copy.indentLabel}</label>
      <select id="jsonformat-indent">
        <option value="2" selected>${copy.spaces2}</option>
        <option value="4">${copy.spaces4}</option>
        <option value="tab">${copy.tabs}</option>
        <option value="0">${copy.minify}</option>
      </select>
      <label class="check-label" for="jsonformat-sort"><input id="jsonformat-sort" type="checkbox"> ${copy.sortKeys}</label>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="btn-row">
      <button class="btn" id="jsonformat-go" type="button">${copy.format}</button>
      <button class="btn ghost" id="jsonformat-clear" type="button">${copy.clear}</button>
    </div>
    <div class="status" id="jsonformat-status" role="status"></div>
    <div class="result" id="jsonformat-result" aria-live="polite">
      <div class="frow">
        <label class="fl" for="jsonformat-output">${copy.outputLabel}</label>
        <textarea id="jsonformat-output" rows="12" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row" id="jsonformat-actions">
        <button class="btn ghost" id="jsonformat-copy" type="button">${copy.copy}</button>
        <span id="jsonformat-download-slot"></span>
      </div>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#jsonformat-file')
  const input = required<HTMLTextAreaElement>(root, '#jsonformat-input')
  const indentSelect = required<HTMLSelectElement>(root, '#jsonformat-indent')
  const sortCheckbox = required<HTMLInputElement>(root, '#jsonformat-sort')
  const goButton = required<HTMLButtonElement>(root, '#jsonformat-go')
  const clearButton = required<HTMLButtonElement>(root, '#jsonformat-clear')
  const status = required<HTMLElement>(root, '#jsonformat-status')
  const result = required<HTMLElement>(root, '#jsonformat-result')
  const output = required<HTMLTextAreaElement>(root, '#jsonformat-output')
  const copyButton = required<HTMLButtonElement>(root, '#jsonformat-copy')
  const downloadSlot = required<HTMLElement>(root, '#jsonformat-download-slot')
  let sourceName = 'formatted.json'

  function clearOutput(): void {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    output.value = ''
    result.classList.remove('show')
    delete result.dataset.resultReady
  }

  function selectedIndent(): JsonFormatOptions['indent'] {
    if (indentSelect.value === '4') return 4
    if (indentSelect.value === 'tab') return '\t'
    if (indentSelect.value === '0') return 0
    return 2
  }

  function run(): void {
    clearOutput()
    const res = formatJsonText(input.value, { indent: selectedIndent(), sortKeys: sortCheckbox.checked })
    if (!res.ok) {
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${res.message}${copy.errorAt(res.line, res.column)}`, true)
      return
    }
    output.value = res.formatted
    const blob = new Blob([res.formatted], { type: 'application/json;charset=utf-8' })
    downloadSlot.replaceChildren(createResultDownload(downloadSlot, blob, sourceName, {
      className: 'btn',
      label: copy.save,
    }))
    result.classList.add('show')
    result.dataset.resultReady = 'true'
    setStatus(status, copy.valid(res.stats.keys, res.stats.depth, fmtKB(res.stats.bytes)))
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (!file) return
    try {
      input.value = await file.text()
      sourceName = file.name.endsWith('.json') ? file.name : `${file.name}.json`
      run()
    } catch {
      setStatus(status, copy.fileError, true)
    }
  })

  goButton.addEventListener('click', run)
  indentSelect.addEventListener('change', () => { if (input.value.trim()) run() })
  sortCheckbox.addEventListener('change', () => { if (input.value.trim()) run() })
  clearButton.addEventListener('click', () => {
    input.value = ''
    fileInput.value = ''
    sourceName = 'formatted.json'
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

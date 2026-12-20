import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, fmtKB } from '../utils/files'
import { convertStructuredData, type DataFormat } from '../utils/yaml-json-toml'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    loadFile: 'Load .yaml / .json / .toml file (optional)',
    inputLabel: 'Input (YAML, JSON, or TOML)',
    placeholder: 'name: without.tools\nlocal: true\ntags:\n  - privacy\n  - fast',
    sourceLabel: 'Input format',
    auto: 'Auto-detect',
    targetLabel: 'Output format',
    convert: 'Convert & validate',
    clear: 'Clear',
    outputLabel: 'Converted output',
    copy: 'Copy',
    copied: 'Output copied.',
    copyError: 'Could not copy output.',
    save: (ext: string) => `Save .${ext}`,
    ok: (from: string, to: string, size: string) => `${from.toUpperCase()} → ${to.toUpperCase()} · ${size}`,
    errorAt: (line?: number) => line ? ` (line ${line})` : '',
    fileError: 'The selected file could not be read as UTF-8 text.',
    note: '100% local in this browser. Config files, secrets and manifests never leave your device.',
  } : {
    loadFile: '.yaml- / .json- / .toml-Datei laden (optional)',
    inputLabel: 'Eingabe (YAML, JSON oder TOML)',
    placeholder: 'name: without.tools\nlokal: true\ntags:\n  - datenschutz\n  - schnell',
    sourceLabel: 'Eingabeformat',
    auto: 'Automatisch erkennen',
    targetLabel: 'Zielformat',
    convert: 'Konvertieren & prüfen',
    clear: 'Leeren',
    outputLabel: 'Konvertiertes Ergebnis',
    copy: 'Kopieren',
    copied: 'Ergebnis kopiert.',
    copyError: 'Ergebnis konnte nicht kopiert werden.',
    save: (ext: string) => `Als .${ext} sichern`,
    ok: (from: string, to: string, size: string) => `${from.toUpperCase()} → ${to.toUpperCase()} · ${size}`,
    errorAt: (line?: number) => line ? ` (Zeile ${line})` : '',
    fileError: 'Die gewählte Datei konnte nicht als UTF-8-Text gelesen werden.',
    note: '100 % lokal in diesem Browser. Konfigurationsdateien, Secrets und Manifeste verlassen niemals dein Gerät.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="yamljson-file"><b>${copy.loadFile}</b>.yaml · .yml · .json · .toml</label>
    <input class="visually-hidden" id="yamljson-file" type="file" accept=".yaml,.yml,.json,.toml,.txt,text/plain,application/json">
    <div class="frow">
      <label class="fl" for="yamljson-input">${copy.inputLabel}</label>
      <textarea id="yamljson-input" rows="10" placeholder="${copy.placeholder}" spellcheck="false" autocomplete="off"></textarea>
    </div>
    <div class="row">
      <label class="lbl" for="yamljson-source">${copy.sourceLabel}</label>
      <select id="yamljson-source">
        <option value="auto" selected>${copy.auto}</option>
        <option value="yaml">YAML</option>
        <option value="json">JSON</option>
        <option value="toml">TOML</option>
      </select>
      <label class="lbl" for="yamljson-target">${copy.targetLabel}</label>
      <select id="yamljson-target">
        <option value="json" selected>JSON</option>
        <option value="yaml">YAML</option>
        <option value="toml">TOML</option>
      </select>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="btn-row">
      <button class="btn" id="yamljson-go" type="button">${copy.convert}</button>
      <button class="btn ghost" id="yamljson-clear" type="button">${copy.clear}</button>
    </div>
    <div class="status" id="yamljson-status" role="status"></div>
    <div class="result" id="yamljson-result" aria-live="polite">
      <div class="frow">
        <label class="fl" for="yamljson-output">${copy.outputLabel}</label>
        <textarea id="yamljson-output" rows="12" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row">
        <button class="btn ghost" id="yamljson-copy" type="button">${copy.copy}</button>
        <span id="yamljson-download-slot"></span>
      </div>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#yamljson-file')
  const input = required<HTMLTextAreaElement>(root, '#yamljson-input')
  const sourceSelect = required<HTMLSelectElement>(root, '#yamljson-source')
  const targetSelect = required<HTMLSelectElement>(root, '#yamljson-target')
  const goButton = required<HTMLButtonElement>(root, '#yamljson-go')
  const clearButton = required<HTMLButtonElement>(root, '#yamljson-clear')
  const status = required<HTMLElement>(root, '#yamljson-status')
  const result = required<HTMLElement>(root, '#yamljson-result')
  const output = required<HTMLTextAreaElement>(root, '#yamljson-output')
  const copyButton = required<HTMLButtonElement>(root, '#yamljson-copy')
  const downloadSlot = required<HTMLElement>(root, '#yamljson-download-slot')
  let baseName = 'converted'

  function clearOutput(): void {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    output.value = ''
    result.classList.remove('show')
    delete result.dataset.resultReady
  }

  function run(): void {
    clearOutput()
    const source = sourceSelect.value as DataFormat | 'auto'
    const target = targetSelect.value as DataFormat
    const res = convertStructuredData(input.value, source, target)
    if (!res.ok) {
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${res.message}${copy.errorAt(res.line)}`, true)
      return
    }

    output.value = res.output
    const ext = target === 'yaml' ? 'yaml' : target
    const mime = target === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8'
    const blob = new Blob([res.output], { type: mime })
    downloadSlot.replaceChildren(createResultDownload(downloadSlot, blob, `${baseName}.${ext}`, {
      className: 'btn',
      label: copy.save(ext),
    }))
    result.classList.add('show')
    result.dataset.resultReady = 'true'
    setStatus(status, copy.ok(res.detected, res.target, fmtKB(res.bytes)))
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (!file) return
    try {
      input.value = await file.text()
      baseName = file.name.replace(/\.[^.]+$/, '') || 'converted'
      run()
    } catch {
      setStatus(status, copy.fileError, true)
    }
  })

  goButton.addEventListener('click', run)
  sourceSelect.addEventListener('change', () => { if (input.value.trim()) run() })
  targetSelect.addEventListener('change', () => { if (input.value.trim()) run() })

  clearButton.addEventListener('click', () => {
    input.value = ''
    fileInput.value = ''
    baseName = 'converted'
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

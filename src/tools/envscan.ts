import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import {
  SAMPLE_LEAKY_ENV,
  generateEnvExample,
  scanTextForSecrets,
  shouldSkipScanPath,
  type SecretFinding,
} from '../utils/env-scan'

interface ScannedSource {
  name: string
  content: string
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    addFiles: 'Scan files',
    addFilesHint: '.env · .json · .yml · .ts · .js · .py · config files',
    addFolder: 'Scan project folder',
    addFolderHint: 'Skips node_modules, .git, dist, lockfiles & binaries',
    pasteLabel: 'Or paste .env, config, or source code',
    pastePlaceholder: 'Paste your .env file or config here to scan for leaked API keys, tokens, and credentials …',
    loadSample: 'Load sample .env with leaks',
    clearBtn: 'Clear',
    note: '100% local in your browser. Your secrets and .env files never leave your device.',
    verdictCritical: (count: number) => `CRITICAL LEAKS FOUND (${count})`,
    verdictHigh: (count: number) => `SECRETS FOUND (${count})`,
    verdictClean: 'CLEAN — No leaks detected',
    colSeverity: 'Severity',
    colProvider: 'Provider',
    colLocation: 'File : Line',
    colPreview: 'Masked Preview',
    sevCritical: 'Critical',
    sevHigh: 'High',
    sevMedium: 'Medium',
    exampleLabel: 'Generated .env.example (safe to commit)',
    copyExample: 'Copy .env.example',
    downloadExample: 'Download .env.example',
    copied: '.env.example copied to clipboard.',
    copyError: 'Could not copy .env.example.',
    scannedFiles: (scanned: number, skipped: number) =>
      skipped > 0
        ? `Scanned ${scanned} file${scanned === 1 ? '' : 's'} (${skipped} skipped).`
        : `Scanned ${scanned} file${scanned === 1 ? '' : 's'}.`,
    noTextFiles: 'No readable text files found in selection.',
    sampleLoaded: 'Loaded sample .env with synthetic leaks.',
  } : {
    addFiles: 'Dateien scannen',
    addFilesHint: '.env · .json · .yml · .ts · .js · .py · Konfigurationsdateien',
    addFolder: 'Projektordner scannen',
    addFolderHint: 'Überspringt node_modules, .git, dist, Lockfiles & Binärdateien',
    pasteLabel: 'Oder .env, Konfiguration oder Quellcode einfügen',
    pastePlaceholder: 'Füge deine .env-Datei oder Konfiguration ein, um geleakte API-Keys, Tokens und Passwörter zu erkennen …',
    loadSample: 'Beispiel-.env mit Leaks laden',
    clearBtn: 'Leeren',
    note: '100 % lokal im Browser. Deine Secrets und .env-Dateien verlassen niemals dein Gerät.',
    verdictCritical: (count: number) => `KRITISCHE LEAKS GEFUNDEN (${count})`,
    verdictHigh: (count: number) => `SECRETS GEFUNDEN (${count})`,
    verdictClean: 'SAUBER — Keine Leaks erkannt',
    colSeverity: 'Schweregrad',
    colProvider: 'Anbieter',
    colLocation: 'Datei : Zeile',
    colPreview: 'Maskierte Vorschau',
    sevCritical: 'Kritisch',
    sevHigh: 'Hoch',
    sevMedium: 'Mittel',
    exampleLabel: 'Generierte .env.example (sicher für Git)',
    copyExample: '.env.example kopieren',
    downloadExample: '.env.example herunterladen',
    copied: '.env.example in die Zwischenablage kopiert.',
    copyError: '.env.example konnte nicht kopiert werden.',
    scannedFiles: (scanned: number, skipped: number) =>
      skipped > 0
        ? `${scanned} Datei${scanned === 1 ? '' : 'en'} gescannt (${skipped} übersprungen).`
        : `${scanned} Datei${scanned === 1 ? '' : 'en'} gescannt.`,
    noTextFiles: 'Keine lesbaren Textdateien in der Auswahl gefunden.',
    sampleLoaded: 'Beispiel-.env mit synthetischen Leaks geladen.',
  }

  setTrustedMarkup(root, `
    <div class="row">
      <label class="drop" for="envscan-files"><b>${copy.addFiles}</b>${copy.addFilesHint}</label>
      <input class="visually-hidden" id="envscan-files" type="file" multiple>
      <label class="drop" for="envscan-folder"><b>${copy.addFolder}</b>${copy.addFolderHint}</label>
      <input class="visually-hidden" id="envscan-folder" type="file" webkitdirectory multiple>
    </div>
    <div class="frow">
      <label class="fl" for="envscan-input">${copy.pasteLabel}</label>
      <textarea id="envscan-input" rows="8" placeholder="${copy.pastePlaceholder}" spellcheck="false" autocomplete="off"></textarea>
    </div>
    <div class="btn-row">
      <button class="btn ghost small" id="envscan-sample" type="button">${copy.loadSample}</button>
      <button class="btn ghost small" id="envscan-clear" type="button">${copy.clearBtn}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="envscan-status" role="status"></div>
    <div class="result" id="envscan-result" aria-live="polite" hidden>
      <div class="status" id="envscan-verdict"></div>
      <div class="table-wrap" id="envscan-table-wrap" hidden>
        <table class="data-table">
          <thead>
            <tr>
              <th>${copy.colSeverity}</th>
              <th>${copy.colProvider}</th>
              <th>${copy.colLocation}</th>
              <th>${copy.colPreview}</th>
            </tr>
          </thead>
          <tbody id="envscan-tbody"></tbody>
        </table>
      </div>
      <div class="frow" id="envscan-example-wrap" hidden>
        <label class="fl" for="envscan-example">${copy.exampleLabel}</label>
        <textarea id="envscan-example" rows="8" readonly spellcheck="false"></textarea>
        <div class="btn-row">
          <button class="btn primary" id="envscan-copy" type="button">${copy.copyExample}</button>
          <div class="btn-row" id="envscan-download-slot"></div>
        </div>
      </div>
    </div>
  `)

  const filesInput = required<HTMLInputElement>(root, '#envscan-files')
  const folderInput = required<HTMLInputElement>(root, '#envscan-folder')
  const inputArea = required<HTMLTextAreaElement>(root, '#envscan-input')
  const sampleBtn = required<HTMLButtonElement>(root, '#envscan-sample')
  const clearBtn = required<HTMLButtonElement>(root, '#envscan-clear')
  const statusEl = required<HTMLDivElement>(root, '#envscan-status')
  const resultEl = required<HTMLDivElement>(root, '#envscan-result')
  const verdictEl = required<HTMLDivElement>(root, '#envscan-verdict')
  const tableWrap = required<HTMLDivElement>(root, '#envscan-table-wrap')
  const tbody = required<HTMLTableSectionElement>(root, '#envscan-tbody')
  const exampleWrap = required<HTMLDivElement>(root, '#envscan-example-wrap')
  const exampleArea = required<HTMLTextAreaElement>(root, '#envscan-example')
  const copyBtn = required<HTMLButtonElement>(root, '#envscan-copy')
  const downloadSlot = required<HTMLDivElement>(root, '#envscan-download-slot')

  let disposed = false
  let uploadedSources: ScannedSource[] = []
  let currentExample = ''

  function severityLabel(severity: SecretFinding['severity']): string {
    if (severity === 'critical') return copy.sevCritical
    if (severity === 'high') return copy.sevHigh
    return copy.sevMedium
  }

  function renderFindings(findings: SecretFinding[], envExampleSource: string): void {
    resultEl.hidden = false
    tbody.replaceChildren()

    const hasCritical = findings.some((f) => f.severity === 'critical')
    if (findings.length === 0) {
      verdictEl.className = 'status'
      setStatus(verdictEl, copy.verdictClean, false)
      tableWrap.hidden = true
    } else {
      verdictEl.className = 'lc-doxx-alert'
      verdictEl.removeAttribute('role')
      verdictEl.textContent = hasCritical
        ? copy.verdictCritical(findings.length)
        : copy.verdictHigh(findings.length)
      tableWrap.hidden = false
      for (const finding of findings) {
        const tr = document.createElement('tr')
        const tdSev = document.createElement('td')
        tdSev.textContent = severityLabel(finding.severity)
        const tdProv = document.createElement('td')
        tdProv.textContent = finding.provider
        const tdLoc = document.createElement('td')
        tdLoc.textContent = `${finding.source}:${finding.line}`
        const tdPrev = document.createElement('td')
        const code = document.createElement('code')
        code.textContent = finding.maskedPreview
        tdPrev.appendChild(code)
        tr.append(tdSev, tdProv, tdLoc, tdPrev)
        tbody.appendChild(tr)
      }
    }

    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    if (envExampleSource.trim().length > 0) {
      currentExample = generateEnvExample(envExampleSource)
      exampleArea.value = currentExample
      exampleWrap.hidden = false
      const blob = new Blob([currentExample], { type: 'text/plain;charset=utf-8' })
      downloadSlot.replaceChildren(
        createResultDownload(downloadSlot, blob, '.env.example', {
          className: 'btn ghost',
          label: copy.downloadExample,
        }),
      )
    } else {
      currentExample = ''
      exampleArea.value = ''
      exampleWrap.hidden = true
    }

    resultEl.dataset.resultReady = 'true'
  }

  function runScan(): void {
    const pasted = inputArea.value
    const sources: ScannedSource[] = []
    if (pasted.trim().length > 0) {
      sources.push({ name: '.env', content: pasted })
    }
    sources.push(...uploadedSources)

    if (sources.length === 0) {
      resultEl.hidden = true
      delete resultEl.dataset.resultReady
      clearResultDownloads(downloadSlot)
      currentExample = ''
      return
    }

    const allFindings: SecretFinding[] = []
    for (const src of sources) {
      allFindings.push(...scanTextForSecrets(src.content, src.name))
    }

    // Use pasted text for .env.example if present, otherwise first .env* uploaded file
    const envSource =
      pasted.trim().length > 0
        ? pasted
        : (uploadedSources.find((s) => /(?:^|\/)\.env(?:\.|$)/i.test(s.name))?.content ??
          uploadedSources[0]?.content ??
          '')

    renderFindings(allFindings, envSource)
  }

  async function ingestFiles(fileList: FileList | null, fromFolder: boolean): Promise<void> {
    if (!fileList || fileList.length === 0) return
    const nextSources: ScannedSource[] = []
    let skipped = 0

    for (const file of Array.from(fileList)) {
      if (disposed) return
      const relPath =
        fromFolder && 'webkitRelativePath' in file && file.webkitRelativePath
          ? file.webkitRelativePath
          : file.name
      if (shouldSkipScanPath(relPath) || file.size > 2 * 1024 * 1024) {
        skipped += 1
        continue
      }
      try {
        const text = await file.text()
        if (disposed) return
        if (text.includes('\u0000')) {
          skipped += 1
          continue
        }
        nextSources.push({ name: relPath, content: text })
      } catch {
        skipped += 1
      }
    }

    if (disposed) return
    uploadedSources = nextSources
    if (nextSources.length > 0) {
      setStatus(statusEl, copy.scannedFiles(nextSources.length, skipped))
    } else {
      setStatus(statusEl, copy.noTextFiles, true)
    }
    runScan()
  }

  inputArea.addEventListener('input', runScan)

  filesInput.addEventListener('change', () => {
    void ingestFiles(filesInput.files, false).finally(() => {
      filesInput.value = ''
    })
  })

  folderInput.addEventListener('change', () => {
    void ingestFiles(folderInput.files, true).finally(() => {
      folderInput.value = ''
    })
  })

  sampleBtn.addEventListener('click', () => {
    uploadedSources = []
    inputArea.value = SAMPLE_LEAKY_ENV
    setStatus(statusEl, copy.sampleLoaded)
    runScan()
  })

  clearBtn.addEventListener('click', () => {
    uploadedSources = []
    inputArea.value = ''
    setStatus(statusEl, '')
    runScan()
  })

  copyBtn.addEventListener('click', async () => {
    if (!currentExample) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(currentExample)
        setStatus(statusEl, copy.copied)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(statusEl, copy.copyError, true)
    }
  })

  return () => {
    disposed = true
    uploadedSources = []
    currentExample = ''
    clearResultDownloads(downloadSlot)
  }
}

export default { mount }

import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import { pdfTextItemsToString } from '../utils/diff-text'
import { formatPdfTextPages } from '../utils/pdf-text'
import { loadPdf } from '../utils/pdfjs'
import {
  buildContextBundle,
  contextWindowFit,
  estimateTokens,
  shouldSkipRepoPath,
  type ContextBundleFormat,
} from '../utils/llm-pack'

interface PackedEntry {
  id: number
  path: string
  content: string
  tokens: number
  selected: boolean
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    addFiles: 'Add files',
    addFilesHint: 'PDF · MD · TXT · Code · CSV · JSON · YAML · HTML · CSS',
    addFolder: 'Add project folder',
    addFolderHint: 'Automatically skips .git, node_modules, dist, lockfiles & binaries',
    formatLabel: 'Output format',
    formatMd: 'Markdown (# File: …)',
    formatXml: 'XML for Claude (<context>)',
    filesHeading: 'Included files',
    clearAll: 'Clear all',
    remove: 'Remove',
    tokensUnit: 'tokens',
    totalTokens: 'Estimated tokens',
    totalChars: 'Characters',
    totalWords: 'Words',
    budgetHeading: 'Context window fit',
    fitOk: 'OK',
    fitTight: 'Tight',
    fitOver: 'Over',
    previewLabel: 'Bundle preview',
    copyAll: 'Copy All',
    downloadMd: 'Download .md',
    downloadXml: 'Download .xml',
    reading: (name: string) => `Reading ${name} …`,
    addedStatus: (added: number, skipped: number) =>
      skipped > 0
        ? `Added ${added} file${added === 1 ? '' : 's'} (${skipped} skipped).`
        : `Added ${added} file${added === 1 ? '' : 's'}.`,
    noSupportedFiles: 'No supported text or PDF files found in selection.',
    copied: 'Context bundle copied.',
    copyError: 'Could not copy context bundle.',
    note: '100% local in this browser. Your source code and PDFs never leave your device.',
  } : {
    addFiles: 'Dateien hinzufügen',
    addFilesHint: 'PDF · MD · TXT · Code · CSV · JSON · YAML · HTML · CSS',
    addFolder: 'Projektordner hinzufügen',
    addFolderHint: 'Überspringt automatisch .git, node_modules, dist, Lockfiles & Binärdateien',
    formatLabel: 'Ausgabeformat',
    formatMd: 'Markdown (# File: …)',
    formatXml: 'XML für Claude (<context>)',
    filesHeading: 'Enthaltene Dateien',
    clearAll: 'Alle entfernen',
    remove: 'Entfernen',
    tokensUnit: 'Tokens',
    totalTokens: 'Geschätzte Tokens',
    totalChars: 'Zeichen',
    totalWords: 'Wörter',
    budgetHeading: 'Kontextfenster-Budget',
    fitOk: 'OK',
    fitTight: 'Knapp',
    fitOver: 'Zu groß',
    previewLabel: 'Vorschau des Pakets',
    copyAll: 'Alles kopieren',
    downloadMd: 'Als .md laden',
    downloadXml: 'Als .xml laden',
    reading: (name: string) => `Lese ${name} …`,
    addedStatus: (added: number, skipped: number) =>
      skipped > 0
        ? `${added} Datei${added === 1 ? '' : 'en'} hinzugefügt (${skipped} übersprungen).`
        : `${added} Datei${added === 1 ? '' : 'en'} hinzugefügt.`,
    noSupportedFiles: 'Keine unterstützten Text- oder PDF-Dateien in der Auswahl gefunden.',
    copied: 'Kontext-Paket kopiert.',
    copyError: 'Kontext-Paket konnte nicht kopiert werden.',
    note: '100 % lokal in diesem Browser. Dein Quellcode und deine PDFs verlassen niemals dein Gerät.',
  }

  setTrustedMarkup(root, `
    <div class="row">
      <label class="drop" for="llmpack-files"><b>${copy.addFiles}</b>${copy.addFilesHint}</label>
      <input class="visually-hidden" id="llmpack-files" type="file" multiple accept=".pdf,.md,.txt,.ts,.tsx,.js,.jsx,.mjs,.cjs,.py,.go,.rs,.java,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.csv,.json,.yaml,.yml,.toml,.xml,.html,.htm,.css,.scss,text/plain,application/pdf,application/json">
      <label class="drop" for="llmpack-folder"><b>${copy.addFolder}</b>${copy.addFolderHint}</label>
      <input class="visually-hidden" id="llmpack-folder" type="file" webkitdirectory multiple>
    </div>
    <div class="row">
      <label class="lbl" for="llmpack-format">${copy.formatLabel}</label>
      <select id="llmpack-format">
        <option value="markdown" selected>${copy.formatMd}</option>
        <option value="xml">${copy.formatXml}</option>
      </select>
      <button class="btn ghost small" id="llmpack-clear" type="button" hidden>${copy.clearAll}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="llmpack-status" role="status"></div>
    <section id="llmpack-files-section" hidden>
      <p class="fl">${copy.filesHeading}</p>
      <div class="filelist" id="llmpack-list"></div>
    </section>
    <div class="result" id="llmpack-result" aria-live="polite">
      <div class="wordcount-metrics">
        <div class="kv"><b>${copy.totalTokens}</b><span id="llmpack-tokens">0</span></div>
        <div class="kv"><b>${copy.totalWords}</b><span id="llmpack-words">0</span></div>
        <div class="kv"><b>${copy.totalChars}</b><span id="llmpack-chars">0</span></div>
      </div>
      <p class="fl">${copy.budgetHeading}</p>
      <div class="btn-row" id="llmpack-pills"></div>
      <div class="frow">
        <label class="fl" for="llmpack-preview">${copy.previewLabel}</label>
        <textarea id="llmpack-preview" rows="10" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row">
        <button class="btn" id="llmpack-copy" type="button">${copy.copyAll}</button>
        <span id="llmpack-download-slot"></span>
      </div>
    </div>
  `)

  const filesInput = required<HTMLInputElement>(root, '#llmpack-files')
  const folderInput = required<HTMLInputElement>(root, '#llmpack-folder')
  const formatSelect = required<HTMLSelectElement>(root, '#llmpack-format')
  const clearBtn = required<HTMLButtonElement>(root, '#llmpack-clear')
  const statusEl = required<HTMLElement>(root, '#llmpack-status')
  const filesSection = required<HTMLElement>(root, '#llmpack-files-section')
  const listEl = required<HTMLElement>(root, '#llmpack-list')
  const resultEl = required<HTMLElement>(root, '#llmpack-result')
  const tokensEl = required<HTMLElement>(root, '#llmpack-tokens')
  const wordsEl = required<HTMLElement>(root, '#llmpack-words')
  const charsEl = required<HTMLElement>(root, '#llmpack-chars')
  const pillsEl = required<HTMLElement>(root, '#llmpack-pills')
  const previewEl = required<HTMLTextAreaElement>(root, '#llmpack-preview')
  const copyBtn = required<HTMLButtonElement>(root, '#llmpack-copy')
  const downloadSlot = required<HTMLElement>(root, '#llmpack-download-slot')

  let entries: PackedEntry[] = []
  let nextId = 1
  let currentBundleContent = ''
  let disposed = false

  async function extractPdfText(file: File): Promise<string> {
    let pdf: PDFDocumentProxy | null = null
    try {
      pdf = await loadPdf(await file.arrayBuffer())
      const pages: string[] = []
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
        if (disposed) return ''
        const page = await pdf.getPage(pageNum)
        try {
          const content = await page.getTextContent()
          pages.push(pdfTextItemsToString(content.items))
        } finally {
          page.cleanup()
        }
      }
      return formatPdfTextPages(pages, locale)
    } finally {
      if (pdf) await pdf.destroy()
    }
  }

  function renderFileItems(): void {
    listEl.replaceChildren()
    filesSection.hidden = entries.length === 0
    clearBtn.hidden = entries.length === 0

    for (const entry of entries) {
      const row = document.createElement('div')
      row.className = 'row'

      const label = document.createElement('label')
      label.className = 'check-label'

      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = entry.selected
      checkbox.addEventListener('change', () => {
        entry.selected = checkbox.checked
        updateBundle()
      })

      const nameSpan = document.createElement('span')
      nameSpan.textContent = ` ${entry.path} (${entry.tokens.toLocaleString(locale)} ${copy.tokensUnit})`

      label.append(checkbox, nameSpan)

      const removeBtn = document.createElement('button')
      removeBtn.type = 'button'
      removeBtn.className = 'btn ghost small'
      removeBtn.textContent = copy.remove
      removeBtn.addEventListener('click', () => {
        entries = entries.filter((item) => item.id !== entry.id)
        renderFileItems()
        updateBundle()
      })

      row.append(label, removeBtn)
      listEl.appendChild(row)
    }
  }

  function updateBundle(): void {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()

    const selected = entries.filter((item) => item.selected)
    if (selected.length === 0) {
      currentBundleContent = ''
      previewEl.value = ''
      resultEl.classList.remove('show')
      delete resultEl.dataset.resultReady
      return
    }

    const format: ContextBundleFormat = formatSelect.value === 'xml' ? 'xml' : 'markdown'
    const bundle = buildContextBundle(
      selected.map((item) => ({ path: item.path, content: item.content })),
      format,
    )

    currentBundleContent = bundle.content
    tokensEl.textContent = bundle.estimatedTokens.toLocaleString(locale)
    wordsEl.textContent = bundle.totalWords.toLocaleString(locale)
    charsEl.textContent = bundle.totalChars.toLocaleString(locale)

    const fits = contextWindowFit(bundle.estimatedTokens)
    pillsEl.replaceChildren()
    for (const fit of fits) {
      const pill = document.createElement('span')
      pill.className = 'btn ghost small'
      const label = fit.status === 'ok' ? copy.fitOk : fit.status === 'tight' ? copy.fitTight : copy.fitOver
      pill.textContent = `${fit.window}: ${fit.percent}% (${label})`
      pillsEl.appendChild(pill)
    }

    const maxPreview = 12_000
    previewEl.value = bundle.content.length > maxPreview
      ? `${bundle.content.slice(0, maxPreview)}\n\n… (${(bundle.content.length - maxPreview).toLocaleString(locale)} more chars)`
      : bundle.content

    const ext = format === 'xml' ? 'xml' : 'md'
    const mime = format === 'xml' ? 'application/xml;charset=utf-8' : 'text/markdown;charset=utf-8'
    const blob = new Blob([bundle.content], { type: mime })
    downloadSlot.replaceChildren(createResultDownload(downloadSlot, blob, `llm-context.${ext}`, {
      className: 'btn ghost',
      label: format === 'xml' ? copy.downloadXml : copy.downloadMd,
    }))

    resultEl.classList.add('show')
    resultEl.dataset.resultReady = 'true'
  }

  async function ingestFiles(fileList: FileList | null, filterRepoPaths: boolean): Promise<void> {
    if (!fileList || fileList.length === 0) return
    let added = 0
    let skipped = 0

    for (const file of Array.from(fileList)) {
      if (disposed) return
      const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
      if (filterRepoPaths && shouldSkipRepoPath(relPath)) {
        skipped += 1
        continue
      }

      try {
        setStatus(statusEl, copy.reading(relPath))
        const isPdf = file.type === 'application/pdf' || relPath.toLowerCase().endsWith('.pdf')
        const content = isPdf ? await extractPdfText(file) : await file.text()
        if (disposed) return
        if (content.includes('\u0000')) {
          skipped += 1
          continue
        }
        entries.push({
          id: nextId++,
          path: relPath,
          content,
          tokens: estimateTokens(content),
          selected: true,
        })
        added += 1
      } catch {
        skipped += 1
      }
    }

    if (disposed) return
    renderFileItems()
    updateBundle()
    if (added > 0) {
      setStatus(statusEl, copy.addedStatus(added, skipped))
    } else {
      setStatus(statusEl, copy.noSupportedFiles, true)
    }
  }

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

  formatSelect.addEventListener('change', updateBundle)

  clearBtn.addEventListener('click', () => {
    entries = []
    renderFileItems()
    updateBundle()
    setStatus(statusEl, '')
  })

  copyBtn.addEventListener('click', async () => {
    if (!currentBundleContent) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(currentBundleContent)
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
    entries = []
    currentBundleContent = ''
    clearResultDownloads(downloadSlot)
  }
}

export default { mount }

import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import { pdfTextItemsToString } from '../utils/diff-text'
import { formatPdfTextPages } from '../utils/pdf-text'
import { loadPdf } from '../utils/pdfjs'
import {
  SAMPLE_ARTICLE_DE,
  SAMPLE_ARTICLE_EN,
  detectBuiltInSummarizerSupport,
  runLocalSummary,
  summarizeExtractive,
  type LocalSummaryResult,
  type SummaryLength,
  type SummaryMode,
} from '../utils/local-summarize'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    loadFile: 'Load .pdf, .txt, or .md file (optional)',
    fileTypes: '.pdf · .txt · .md',
    inputLabel: 'Article, document, or meeting notes',
    inputPlaceholder: 'Paste text or load a PDF/Markdown file to summarize 100% locally …',
    modeLabel: 'Summary mode',
    modeBullets: 'Bullet Points',
    modeTldr: 'TL;DR Paragraph',
    modeActions: 'Action Items',
    modeKeyterms: 'Key Takeaways',
    lengthLabel: 'Length',
    lenShort: 'Short',
    lenMedium: 'Medium',
    lenLong: 'Detailed',
    summarizeBtn: 'Summarize Locally',
    loadSample: 'Load sample article',
    clearBtn: 'Clear',
    note: '100% on-device. No cloud AI, no API calls, and no data leaves your browser.',
    engineBuiltIn: 'Engine: Chrome Built-in On-Device AI (Gemini Nano)',
    engineExtractive: 'Engine: Local Extractive Fallback (TF-IDF sentence scorer) — works in every browser, 0 MB download',
    reductionBadge: (orig: number, sum: number, pct: number) =>
      `Reduced ${orig.toLocaleString('en-US')} → ${sum.toLocaleString('en-US')} words (-${pct}%)`,
    outputLabel: 'Summary',
    copyBtn: 'Copy Summary',
    downloadMd: 'Download .md',
    downloadTxt: 'Download .txt',
    readingFile: (name: string) => `Extracting text from ${name} …`,
    summarizing: 'Summarizing locally …',
    fileError: 'Could not read the selected file.',
    copied: 'Summary copied to clipboard.',
    copyError: 'Could not copy summary.',
    emptyInput: 'Paste text or load a file first.',
  } : {
    loadFile: '.pdf-, .txt- oder .md-Datei laden (optional)',
    fileTypes: '.pdf · .txt · .md',
    inputLabel: 'Artikel, Dokument oder Meeting-Notizen',
    inputPlaceholder: 'Text einfügen oder PDF/Markdown-Datei laden, um 100 % lokal zusammenzufassen …',
    modeLabel: 'Zusammenfassungs-Modus',
    modeBullets: 'Stichpunkte',
    modeTldr: 'TL;DR-Absatz',
    modeActions: 'Aufgaben & Action Items',
    modeKeyterms: 'Kernpunkte & Begriffe',
    lengthLabel: 'Länge',
    lenShort: 'Kurz',
    lenMedium: 'Mittel',
    lenLong: 'Ausführlich',
    summarizeBtn: 'Lokal zusammenfassen',
    loadSample: 'Beispielartikel laden',
    clearBtn: 'Leeren',
    note: '100 % auf dem Gerät. Keine Cloud-KI, keine API-Aufrufe, keine Datenübertragung.',
    engineBuiltIn: 'Engine: Chrome Built-in On-Device AI (Gemini Nano)',
    engineExtractive: 'Engine: Lokaler Extraktions-Fallback (TF-IDF-Satzbewertung) — läuft in jedem Browser, 0 MB Download',
    reductionBadge: (orig: number, sum: number, pct: number) =>
      `Reduziert: ${orig.toLocaleString('de-DE')} → ${sum.toLocaleString('de-DE')} Wörter (-${pct} %)`,
    outputLabel: 'Zusammenfassung',
    copyBtn: 'Zusammenfassung kopieren',
    downloadMd: 'Als .md laden',
    downloadTxt: 'Als .txt laden',
    readingFile: (name: string) => `Extrahiere Text aus ${name} …`,
    summarizing: 'Fasse lokal zusammen …',
    fileError: 'Die gewählte Datei konnte nicht gelesen werden.',
    copied: 'Zusammenfassung kopiert.',
    copyError: 'Zusammenfassung konnte nicht kopiert werden.',
    emptyInput: 'Bitte zuerst Text einfügen oder eine Datei laden.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="lsum-file"><b>${copy.loadFile}</b>${copy.fileTypes}</label>
    <input class="visually-hidden" id="lsum-file" type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown">
    <div class="frow">
      <label class="fl" for="lsum-input">${copy.inputLabel}</label>
      <textarea id="lsum-input" rows="8" placeholder="${copy.inputPlaceholder}" spellcheck="false"></textarea>
    </div>
    <div class="row">
      <label class="lbl" for="lsum-mode">${copy.modeLabel}</label>
      <select id="lsum-mode">
        <option value="bullets" selected>${copy.modeBullets}</option>
        <option value="tldr">${copy.modeTldr}</option>
        <option value="actions">${copy.modeActions}</option>
        <option value="keyterms">${copy.modeKeyterms}</option>
      </select>
      <label class="lbl" for="lsum-length">${copy.lengthLabel}</label>
      <select id="lsum-length">
        <option value="short">${copy.lenShort}</option>
        <option value="medium" selected>${copy.lenMedium}</option>
        <option value="long">${copy.lenLong}</option>
      </select>
    </div>
    <div class="btn-row">
      <button class="btn primary" id="lsum-run" type="button">${copy.summarizeBtn}</button>
      <button class="btn ghost small" id="lsum-sample" type="button">${copy.loadSample}</button>
      <button class="btn ghost small" id="lsum-clear" type="button">${copy.clearBtn}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="lsum-status" role="status"></div>
    <div class="result" id="lsum-result" aria-live="polite" hidden>
      <div class="status" id="lsum-engine"></div>
      <div class="status" id="lsum-reduction"></div>
      <div class="frow">
        <label class="fl" for="lsum-output">${copy.outputLabel}</label>
        <textarea id="lsum-output" rows="8" readonly></textarea>
      </div>
      <div class="btn-row">
        <button class="btn primary" id="lsum-copy" type="button">${copy.copyBtn}</button>
        <div class="btn-row" id="lsum-downloads"></div>
      </div>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#lsum-file')
  const inputArea = required<HTMLTextAreaElement>(root, '#lsum-input')
  const modeSelect = required<HTMLSelectElement>(root, '#lsum-mode')
  const lengthSelect = required<HTMLSelectElement>(root, '#lsum-length')
  const runBtn = required<HTMLButtonElement>(root, '#lsum-run')
  const sampleBtn = required<HTMLButtonElement>(root, '#lsum-sample')
  const clearBtn = required<HTMLButtonElement>(root, '#lsum-clear')
  const statusEl = required<HTMLDivElement>(root, '#lsum-status')
  const resultEl = required<HTMLDivElement>(root, '#lsum-result')
  const engineEl = required<HTMLDivElement>(root, '#lsum-engine')
  const reductionEl = required<HTMLDivElement>(root, '#lsum-reduction')
  const outputArea = required<HTMLTextAreaElement>(root, '#lsum-output')
  const copyBtn = required<HTMLButtonElement>(root, '#lsum-copy')
  const downloadsSlot = required<HTMLDivElement>(root, '#lsum-downloads')

  let disposed = false
  let activeController: AbortController | null = null
  let currentSummary = ''

  async function extractPdfText(file: File, signal: AbortSignal): Promise<string> {
    const buffer = await file.arrayBuffer()
    const pdf: PDFDocumentProxy = await loadPdf(buffer, { signal })
    try {
      const pages: string[] = []
      for (let p = 1; p <= pdf.numPages; p++) {
        if (signal.aborted) break
        const page = await pdf.getPage(p)
        try {
          const content = await page.getTextContent()
          pages.push(pdfTextItemsToString(content.items))
        } finally {
          page.cleanup()
        }
      }
      return formatPdfTextPages(pages, locale)
    } finally {
      await pdf.destroy()
    }
  }

  function renderSummaryResult(res: LocalSummaryResult): void {
    currentSummary = res.summaryText
    outputArea.value = res.summaryText
    setStatus(
      engineEl,
      res.engine === 'chrome-builtin-ai' ? copy.engineBuiltIn : copy.engineExtractive,
    )
    setStatus(
      reductionEl,
      copy.reductionBadge(res.originalWords, res.summaryWords, res.reductionPercent),
    )

    clearResultDownloads(downloadsSlot)
    const mdBlob = new Blob([res.summaryText], { type: 'text/markdown;charset=utf-8' })
    const txtBlob = new Blob([res.summaryText], { type: 'text/plain;charset=utf-8' })
    downloadsSlot.replaceChildren(
      createResultDownload(downloadsSlot, mdBlob, 'summary.md', {
        className: 'btn ghost',
        label: copy.downloadMd,
      }),
      createResultDownload(downloadsSlot, txtBlob, 'summary.txt', {
        className: 'btn ghost',
        label: copy.downloadTxt,
      }),
    )

    resultEl.hidden = false
    resultEl.dataset.resultReady = 'true'
    setStatus(statusEl, '')
  }

  async function executeSummary(): Promise<void> {
    const text = inputArea.value.trim()
    if (!text) {
      resultEl.hidden = true
      delete resultEl.dataset.resultReady
      clearResultDownloads(downloadsSlot)
      currentSummary = ''
      setStatus(statusEl, copy.emptyInput, true)
      return
    }

    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    const mode = modeSelect.value as SummaryMode
    const length = lengthSelect.value as SummaryLength

    // Render instant offline extractive summary synchronously (<2ms)
    const instant = summarizeExtractive(text, { mode, length, locale })
    renderSummaryResult(instant)

    if (!detectBuiltInSummarizerSupport().supported) return

    const res = await runLocalSummary(text, {
      mode,
      length,
      locale,
      signal: controller.signal,
    })

    if (disposed || controller.signal.aborted) return
    if (res.engine === 'chrome-builtin-ai') {
      renderSummaryResult(res)
    }
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    if (!file) return
    fileInput.value = ''
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    setStatus(statusEl, copy.readingFile(file.name))
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    const loader = isPdf ? extractPdfText(file, controller.signal) : file.text()
    void loader
      .then((text) => {
        if (disposed || controller.signal.aborted) return
        inputArea.value = text
        return executeSummary()
      })
      .catch(() => {
        if (disposed || controller.signal.aborted) return
        setStatus(statusEl, copy.fileError, true)
      })
  })

  runBtn.addEventListener('click', () => {
    void executeSummary()
  })

  modeSelect.addEventListener('change', () => {
    if (inputArea.value.trim()) void executeSummary()
  })

  lengthSelect.addEventListener('change', () => {
    if (inputArea.value.trim()) void executeSummary()
  })

  sampleBtn.addEventListener('click', () => {
    inputArea.value = english ? SAMPLE_ARTICLE_EN : SAMPLE_ARTICLE_DE
    void executeSummary()
  })

  clearBtn.addEventListener('click', () => {
    activeController?.abort()
    inputArea.value = ''
    outputArea.value = ''
    currentSummary = ''
    resultEl.hidden = true
    delete resultEl.dataset.resultReady
    clearResultDownloads(downloadsSlot)
    setStatus(statusEl, '')
  })

  copyBtn.addEventListener('click', async () => {
    if (!currentSummary) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(currentSummary)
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
    activeController?.abort()
    activeController = null
    currentSummary = ''
    clearResultDownloads(downloadsSlot)
  }
}

export default { mount }

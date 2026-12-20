import DiffWorker from '../workers/diff.worker?worker&inline'
import type { Change } from 'diff'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, renderFileList } from '../utils/files'
import { DiffTextError, extractDiffText } from '../utils/diff-text'
import type { DiffWorkerErrorCode, DiffWorkerRequest, DiffWorkerResponse } from '../workers/diff.worker'

const ACCEPTED_FILES = '.txt,.text,.md,.markdown,.csv,.tsv,.log,.json,.xml,.html,.htm,.css,.js,.mjs,.ts,text/*,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,application/pdf'
const DIFF_WORKER_TIMEOUT_MS = 120_000

type ViewMode = 'inline' | 'split'
type Side = 0 | 1

class DiffRunError extends Error {
  readonly code: DiffWorkerErrorCode

  constructor(code: DiffWorkerErrorCode) {
    super(code)
    this.name = 'DiffRunError'
    this.code = code
  }
}

export function mount({ root, locale, route, params }: ToolContext): () => void {
  const english = locale === 'en'
  const pdfOnly = route.id === 'pdfcompare'
  const copy = english ? {
    left: 'Version A',
    right: 'Version B',
    choose: pdfOnly ? 'Choose PDF' : 'Choose TXT, DOCX or PDF',
    drop: 'drop here · no upload',
    noticeLead: 'Text only.',
    notice: 'Layout, formatting and images are not compared.',
    limits: 'Up to 100 MB per file and 200 MB combined. Processing stops with a clear message when complexity or the safety timeout is exceeded.',
    compare: 'Compare text',
    cancel: 'Cancel',
    cancelled: 'Comparison cancelled.',
    readingLeft: 'Reading version A locally …',
    readingRight: 'Reading version B locally …',
    comparing: 'Comparing words locally …',
    result: 'Text comparison',
    unchanged: 'No text differences found.',
    changed: (added: number, removed: number) => `${added} added and ${removed} removed change blocks.`,
    inline: 'Inline',
    split: 'Side by side',
    view: 'Comparison view',
    leftOutput: 'Version A · removed text',
    rightOutput: 'Version B · added text',
    selectBoth: 'Choose both versions first.',
    unsupported: pdfOnly ? 'Use a PDF file.' : 'Use a TXT or text file, DOCX or PDF.',
    invalid: 'The file content does not match its file type.',
    binary: 'This file contains binary data and cannot be read as text.',
    unsafeArchive: 'The DOCX uses an unsupported ZIP feature or has an invalid archive structure.',
    resourceFailure: 'The browser could not complete the local comparison. Available device memory or browser resources may be the technical limit.',
    failed: 'The file could not be read or compared locally.',
  } : {
    left: 'Version A',
    right: 'Version B',
    choose: pdfOnly ? 'PDF auswählen' : 'TXT, DOCX oder PDF auswählen',
    drop: 'hier ablegen · kein Upload',
    noticeLead: 'Nur Text.',
    notice: 'Layout, Formatierung und Bilder werden nicht verglichen.',
    limits: 'Bis 100 MB je Datei und 200 MB insgesamt. Die Verarbeitung wird bei zu hoher Komplexität oder nach dem Sicherheitszeitlimit verständlich abgebrochen.',
    compare: 'Text vergleichen',
    cancel: 'Abbrechen',
    cancelled: 'Vergleich abgebrochen.',
    readingLeft: 'Version A wird lokal gelesen …',
    readingRight: 'Version B wird lokal gelesen …',
    comparing: 'Wörter werden lokal verglichen …',
    result: 'Textvergleich',
    unchanged: 'Keine Textunterschiede gefunden.',
    changed: (added: number, removed: number) => `${added} hinzugefügte und ${removed} entfernte Änderungsblöcke.`,
    inline: 'Inline',
    split: 'Nebeneinander',
    view: 'Vergleichsansicht',
    leftOutput: 'Version A · entfernter Text',
    rightOutput: 'Version B · hinzugefügter Text',
    selectBoth: 'Bitte zuerst beide Versionen auswählen.',
    unsupported: pdfOnly ? 'Bitte eine PDF-Datei verwenden.' : 'Bitte eine TXT- oder Textdatei, DOCX oder PDF verwenden.',
    invalid: 'Der Dateiinhalt passt nicht zum Dateityp.',
    binary: 'Diese Datei enthält Binärdaten und kann nicht als Text gelesen werden.',
    unsafeArchive: 'Die DOCX-Datei nutzt eine nicht unterstützte ZIP-Funktion oder hat eine ungültige Archivstruktur.',
    resourceFailure: 'Der Browser konnte den lokalen Vergleich nicht abschließen. Verfügbarer Gerätespeicher oder Browser-Ressourcen können die technische Grenze sein.',
    failed: 'Die Datei konnte lokal nicht gelesen oder verglichen werden.',
  }

  const pasteLabels = english ? {
    sourceFiles: 'Files',
    sourceText: 'Paste text',
    leftPlaceholder: 'Paste original text …',
    rightPlaceholder: 'Paste updated text …',
    enterText: 'Enter text on both sides to compare.',
    copyDiff: 'Copy diff',
    copied: 'Diff report copied.',
    copyError: 'Diff could not be copied.',
    saveTxt: 'Save diff (.txt)',
  } : {
    sourceFiles: 'Dateien',
    sourceText: 'Text einfügen',
    leftPlaceholder: 'Ursprünglichen Text einfügen …',
    rightPlaceholder: 'Geänderten Text einfügen …',
    enterText: 'Bitte auf beiden Seiten Text eingeben.',
    copyDiff: 'Diff kopieren',
    copied: 'Diff-Bericht kopiert.',
    copyError: 'Diff konnte nicht kopiert werden.',
    saveTxt: 'Diff speichern (.txt)',
  }

  setTrustedMarkup(root, `
    ${pdfOnly ? '' : `
      <div class="btn-row" role="group" aria-label="${english ? 'Input source' : 'Eingabequelle'}">
        <button class="btn ghost small" id="diff-mode-files" type="button" aria-pressed="true">${pasteLabels.sourceFiles}</button>
        <button class="btn ghost small" id="diff-mode-text" type="button" aria-pressed="false">${pasteLabels.sourceText}</button>
      </div>
    `}
    <div id="diff-file-pane">
      <label class="drop" id="diff-drop" for="diff-files"><b>${copy.choose}</b>${copy.left} + ${copy.right} · ${copy.drop}</label>
      <input class="visually-hidden" id="diff-files" type="file" accept="${pdfOnly ? '.pdf,application/pdf' : ACCEPTED_FILES}" multiple>
      <div class="diff-inputs" aria-describedby="diff-notice">
        <section class="diff-slot" aria-labelledby="diff-left-title">
          <h2 class="diff-slot-title" id="diff-left-title">${copy.left}</h2>
          <div class="filelist" id="diff-left-files"></div>
        </section>
        <section class="diff-slot" aria-labelledby="diff-right-title">
          <h2 class="diff-slot-title" id="diff-right-title">${copy.right}</h2>
          <div class="filelist" id="diff-right-files"></div>
        </section>
      </div>
    </div>
    ${pdfOnly ? '' : `
      <div class="diff-inputs" id="diff-text-pane" hidden>
        <section class="diff-slot">
          <label class="fl" for="diff-left-text">${copy.left}</label>
          <textarea id="diff-left-text" rows="10" placeholder="${pasteLabels.leftPlaceholder}" spellcheck="false"></textarea>
        </section>
        <section class="diff-slot">
          <label class="fl" for="diff-right-text">${copy.right}</label>
          <textarea id="diff-right-text" rows="10" placeholder="${pasteLabels.rightPlaceholder}" spellcheck="false"></textarea>
        </section>
      </div>
    `}
    <p class="diff-notice" id="diff-notice"><strong>${copy.noticeLead}</strong> ${copy.notice}<span class="diff-limits">${copy.limits}</span></p>
    <div class="btn-row"><button class="btn" id="diff-run" type="button" disabled>${copy.compare}</button><button class="btn ghost" id="diff-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="diff-status" role="status"></div>
    <section class="result" id="diff-result" aria-labelledby="diff-result-title">
      <div class="rt" id="diff-result-title">${copy.result}</div>
      <div class="rd" id="diff-summary"></div>
      <div class="diff-view-switch" role="group" aria-label="${copy.view}">
        <button class="btn ghost small diff-view-button" id="diff-inline-button" type="button" aria-pressed="${params.view === 'split' ? 'false' : 'true'}">${copy.inline}</button>
        <button class="btn ghost small diff-view-button" id="diff-split-button" type="button" aria-pressed="${params.view === 'split' ? 'true' : 'false'}">${copy.split}</button>
        <button class="btn ghost small" id="diff-copy-button" type="button">${pasteLabels.copyDiff}</button>
        <span id="diff-download-slot"></span>
      </div>
      <div class="diff-output" id="diff-output" tabindex="0"></div>
    </section>
  `)

  const filePane = required<HTMLElement>(root, '#diff-file-pane')
  const modeFilesButton = root.querySelector<HTMLButtonElement>('#diff-mode-files')
  const modeTextButton = root.querySelector<HTMLButtonElement>('#diff-mode-text')
  const textPane = root.querySelector<HTMLElement>('#diff-text-pane')
  const leftTextArea = root.querySelector<HTMLTextAreaElement>('#diff-left-text')
  const rightTextArea = root.querySelector<HTMLTextAreaElement>('#diff-right-text')
  const input = required<HTMLInputElement>(root, '#diff-files')
  const drop = required<HTMLElement>(root, '#diff-drop')
  const fileLists: [HTMLElement, HTMLElement] = [
    required(root, '#diff-left-files'),
    required(root, '#diff-right-files'),
  ]
  const runButton = required<HTMLButtonElement>(root, '#diff-run')
  const cancelButton = required<HTMLButtonElement>(root, '#diff-cancel')
  const status = required<HTMLElement>(root, '#diff-status')
  const result = required<HTMLElement>(root, '#diff-result')
  const summary = required<HTMLElement>(root, '#diff-summary')
  const output = required<HTMLElement>(root, '#diff-output')
  const inlineButton = required<HTMLButtonElement>(root, '#diff-inline-button')
  const splitButton = required<HTMLButtonElement>(root, '#diff-split-button')
  const copyDiffButton = required<HTMLButtonElement>(root, '#diff-copy-button')
  const downloadSlot = required<HTMLElement>(root, '#diff-download-slot')

  const selected: [File | null, File | null] = [null, null]
  let inputMode: 'files' | 'text' = 'files'
  let changes: Change[] | null = null
  let view: ViewMode = params.view === 'split' ? 'split' : 'inline'
  let activeWorker: Worker | null = null
  let activeAbort: AbortController | null = null
  let busy = false
  let disposed = false
  let operation = 0

  const canRun = (): boolean => inputMode === 'text'
    ? Boolean(leftTextArea?.value.length || rightTextArea?.value.length)
    : Boolean(selected[0] && selected[1])

  const clearResult = (): void => {
    changes = null
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    output.replaceChildren()
    summary.textContent = ''
    result.classList.remove('show')
    delete result.dataset.resultReady
  }

  const setInputMode = (next: 'files' | 'text'): void => {
    if (pdfOnly || busy) return
    inputMode = next
    filePane.hidden = next === 'text'
    if (textPane) textPane.hidden = next !== 'text'
    modeFilesButton?.setAttribute('aria-pressed', String(next === 'files'))
    modeTextButton?.setAttribute('aria-pressed', String(next === 'text'))
    clearResult()
    setStatus(status, '')
    runButton.disabled = !canRun()
  }

  modeFilesButton?.addEventListener('click', () => setInputMode('files'))
  modeTextButton?.addEventListener('click', () => setInputMode('text'))
  leftTextArea?.addEventListener('input', () => { clearResult(); runButton.disabled = !canRun() })
  rightTextArea?.addEventListener('input', () => { clearResult(); runButton.disabled = !canRun() })

  copyDiffButton.addEventListener('click', async () => {
    if (!changes) return
    try {
      const report = formatDiffReport(changes)
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report)
        setStatus(status, pasteLabels.copied)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(status, pasteLabels.copyError, true)
    }
  })

  const selectFile = (side: Side, file: File): void => {
    if (busy) return
    if (pdfOnly && !(/\.pdf$/i.test(file.name) || file.type === 'application/pdf')) {
      setStatus(status, copy.unsupported, true)
      return
    }
    selected[side] = file
    renderFileList(fileLists[side], [file])
    clearResult()
    setStatus(status, '')
    runButton.disabled = !selected[0] || !selected[1]
  }

  const selectFiles = (files: readonly File[]): void => {
    if (files.length >= 2) {
      selectFile(0, files[0])
      selectFile(1, files[1])
    } else if (files[0]) {
      const side: Side = !selected[0] ? 0 : 1
      selectFile(side, files[0])
    }
    input.value = ''
  }

  input.addEventListener('change', () => selectFiles(Array.from(input.files ?? []).slice(0, 2)))
  drop.addEventListener('dragenter', markDrag)
  drop.addEventListener('dragover', markDrag)
  drop.addEventListener('dragleave', () => drop.classList.remove('hover'))
  drop.addEventListener('drop', (event) => {
    event.preventDefault()
    drop.classList.remove('hover')
    selectFiles(Array.from(event.dataTransfer?.files ?? []).slice(0, 2))
  })

  function markDrag(event: DragEvent): void {
    event.preventDefault()
    if (!busy) drop.classList.add('hover')
  }

  inlineButton.addEventListener('click', () => setView('inline'))
  splitButton.addEventListener('click', () => setView('split'))
  cancelButton.addEventListener('click', cancelComparison)

  function setView(next: ViewMode): void {
    view = next
    inlineButton.setAttribute('aria-pressed', String(view === 'inline'))
    splitButton.setAttribute('aria-pressed', String(view === 'split'))
    if (changes) renderDiff(output, changes, view, copy.leftOutput, copy.rightOutput)
  }

  runButton.addEventListener('click', async () => {
    const isTextMode = inputMode === 'text'
    const leftFile = selected[0]
    const rightFile = selected[1]
    if (!isTextMode && (!leftFile || !rightFile)) {
      setStatus(status, copy.selectBoth, true)
      return
    }
    if (isTextMode && !leftTextArea?.value.length && !rightTextArea?.value.length) {
      setStatus(status, pasteLabels.enterText, true)
      return
    }

    const currentOperation = ++operation
    const controller = new AbortController()
    activeAbort = controller
    clearResult()
    busy = true
    input.disabled = true
    setBusy(root, runButton, true)
    cancelButton.hidden = false

    try {
      let leftText: string
      let rightText: string
      if (isTextMode) {
        leftText = leftTextArea?.value ?? ''
        rightText = rightTextArea?.value ?? ''
      } else {
        setStatus(status, copy.readingLeft)
        const left = await extractDiffText(leftFile!, controller.signal)
        if (disposed || currentOperation !== operation) return

        setStatus(status, copy.readingRight)
        const right = await extractDiffText(rightFile!, controller.signal)
        if (disposed || currentOperation !== operation) return
        leftText = left.text
        rightText = right.text
      }

      setStatus(status, copy.comparing)
      const compared = await compareInWorker(leftText, rightText)
      if (disposed || currentOperation !== operation) return

      changes = compared
      const added = compared.filter((part) => part.added).length
      const removed = compared.filter((part) => part.removed).length
      const hasChanges = added > 0 || removed > 0
      summary.textContent = hasChanges ? copy.changed(added, removed) : copy.unchanged
      renderDiff(output, compared, view, copy.leftOutput, copy.rightOutput)
      const reportBlob = new Blob([formatDiffReport(compared)], { type: 'text/plain;charset=utf-8' })
      downloadSlot.replaceChildren(createResultDownload(downloadSlot, reportBlob, 'diff-report.txt', {
        className: 'btn ghost small',
        label: pasteLabels.saveTxt,
      }))
      result.classList.add('show')
      result.dataset.resultReady = 'true'
      result.tabIndex = -1
      result.focus({ preventScroll: true })
      result.scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'nearest',
      })
      setStatus(status, '')
    } catch (error) {
      if (!disposed && currentOperation === operation) setStatus(status, errorMessage(error), true)
    } finally {
      if (!disposed && currentOperation === operation) {
        busy = false
        input.disabled = false
        setBusy(root, runButton, false)
        activeAbort = null
        cancelButton.hidden = true
        runButton.disabled = !canRun()
      }
    }
  })

  function cancelComparison(): void {
    if (!busy) return
    operation += 1
    activeAbort?.abort()
    activeAbort = null
    stopWorker()
    busy = false
    input.disabled = false
    setBusy(root, runButton, false)
    cancelButton.hidden = true
    runButton.disabled = !selected[0] || !selected[1]
    setStatus(status, copy.cancelled)
  }

  function compareInWorker(left: string, right: string): Promise<Change[]> {
    stopWorker()
    return new Promise((resolve, reject) => {
      const worker = new DiffWorker()
      activeWorker = worker
      let settled = false
      let timeout: ReturnType<typeof setTimeout> | undefined

      const finish = (): void => {
        if (settled) return
        settled = true
        if (timeout !== undefined) clearTimeout(timeout)
        worker.terminate()
        if (activeWorker === worker) activeWorker = null
      }
      worker.addEventListener('message', ({ data }: MessageEvent<DiffWorkerResponse>) => {
        if (settled) return
        finish()
        if (data.ok) resolve(data.changes)
        else reject(new DiffRunError(data.code))
      }, { once: true })
      worker.addEventListener('error', () => {
        if (settled) return
        finish()
        reject(new DiffRunError('worker-error'))
      }, { once: true })
      worker.addEventListener('messageerror', () => {
        if (settled) return
        finish()
        reject(new DiffRunError('worker-error'))
      }, { once: true })
      timeout = setTimeout(() => {
        if (settled) return
        finish()
        reject(new DiffRunError('worker-error'))
      }, DIFF_WORKER_TIMEOUT_MS)
      try {
        worker.postMessage({ left, right } satisfies DiffWorkerRequest)
      } catch (error) {
        finish()
        reject(error)
      }
    })
  }

  function stopWorker(): void {
    activeWorker?.terminate()
    activeWorker = null
  }

  function errorMessage(error: unknown): string {
    if (error instanceof DiffTextError) {
      if (error.code === 'unsupported') return copy.unsupported
      if (error.code === 'invalid-file') return copy.invalid
      if (error.code === 'binary-text') return copy.binary
      if (error.code === 'unsafe-archive') return copy.unsafeArchive
    }
    if (error instanceof DiffRunError || isBrowserResourceError(error)) return copy.resourceFailure
    return copy.failed
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    operation += 1
    activeAbort?.abort()
    activeAbort = null
    stopWorker()
    clearResultDownloads(downloadSlot)
    window.removeEventListener('pagehide', dispose)
  }
  window.addEventListener('pagehide', dispose, { once: true })
  return dispose
}

function formatDiffReport(changes: readonly Change[]): string {
  return changes.map((part) => {
    if (part.added) return `[+${part.value}+]`
    if (part.removed) return `[-${part.value}-]`
    return part.value
  }).join('')
}

function isBrowserResourceError(error: unknown): boolean {
  if (error instanceof RangeError) return true
  const message = error instanceof Error ? error.message : String(error)
  return /memory|allocation|array buffer|array length|out of bounds|resource|data clone|too large/i.test(message)
}

function renderDiff(
  container: HTMLElement,
  changes: readonly Change[],
  view: ViewMode,
  leftLabel: string,
  rightLabel: string,
): void {
  container.replaceChildren()
  if (view === 'inline') {
    const text = document.createElement('div')
    text.className = 'diff-inline-text'
    appendChanges(text, changes, 'inline')
    container.appendChild(text)
    return
  }

  const split = document.createElement('div')
  split.className = 'diff-split'
  const left = createSide(leftLabel)
  const right = createSide(rightLabel)
  appendChanges(left.text, changes, 'left')
  appendChanges(right.text, changes, 'right')
  split.append(left.section, right.section)
  container.appendChild(split)
}

function createSide(label: string): { section: HTMLElement; text: HTMLElement } {
  const section = document.createElement('section')
  section.className = 'diff-side'
  const heading = document.createElement('h3')
  heading.textContent = label
  const text = document.createElement('div')
  text.className = 'diff-side-text'
  section.append(heading, text)
  return { section, text }
}

function appendChanges(
  container: HTMLElement,
  changes: readonly Change[],
  mode: 'inline' | 'left' | 'right',
): void {
  const fragment = document.createDocumentFragment()
  for (const change of changes) {
    if (mode === 'left' && change.added) continue
    if (mode === 'right' && change.removed) continue

    const tag = change.added ? 'ins' : change.removed ? 'del' : 'span'
    const part = document.createElement(tag)
    part.textContent = change.value
    fragment.appendChild(part)
  }
  container.appendChild(fragment)
}

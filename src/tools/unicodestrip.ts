import type { Locale, ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, createResultDownload } from '../utils/files'
import {
  SAMPLE_HIDDEN_UNICODE_TEXT,
  cleanHiddenUnicode,
  inspectHiddenUnicode,
  type CleanOptions,
} from '../utils/unicode-strip'

interface Copy {
  inputLabel: string
  inputPlaceholder: string
  loadFile: string
  loadSample: string
  clear: string
  inspectorTitle: string
  inspectorEmpty: string
  bidiWarning: string
  countTotal: string
  countInvisible: string
  countBidi: string
  countSpace: string
  countTypography: string
  optInvisible: string
  optBidi: string
  optSpace: string
  optTypography: string
  outputTitle: string
  copyClean: string
  copied: string
  copyFailed: string
  downloadTxt: string
  summaryCleaned: (removed: number, replaced: number) => string
}

const COPY: Record<Locale, Copy> = {
  de: {
    inputLabel: 'Text oder Code prüfen',
    inputPlaceholder: 'Text hier einfügen oder Datei (.txt, .md, .js, .ts, .py) laden …',
    loadFile: 'Datei laden',
    loadSample: 'Beispiel mit versteckten Zeichen laden',
    clear: 'Leeren',
    inspectorTitle: 'Visueller Unicode-Inspektor',
    inspectorEmpty: 'Noch kein Text eingegeben.',
    bidiWarning: 'Warnung: Bidirektionale Steuerzeichen erkannt (mögliches Trojan-Source-Risiko in Quellcode).',
    countTotal: 'Gesamt',
    countInvisible: 'Unsichtbar',
    countBidi: 'Bidi-Steuerung',
    countSpace: 'Sonder-Leerzeichen',
    countTypography: 'Typografie',
    optInvisible: 'Unsichtbare & breitenlose Zeichen entfernen (Emoji-ZWJ U+200D bleibt erhalten)',
    optBidi: 'Bidirektionale Steuerzeichen entfernen',
    optSpace: 'Sonder-Leerzeichen durch normale Leerzeichen ersetzen',
    optTypography: 'Typografische Anführungszeichen & Gedankenstriche normalisieren',
    outputTitle: 'Bereinigter Text',
    copyClean: 'Bereinigten Text kopieren',
    copied: 'Bereinigter Text in die Zwischenablage kopiert.',
    copyFailed: 'Kopieren in die Zwischenablage fehlgeschlagen.',
    downloadTxt: 'Als .txt herunterladen',
    summaryCleaned: (removed, replaced) => `${removed} entfernt, ${replaced} ersetzt.`,
  },
  en: {
    inputLabel: 'Inspect text or code',
    inputPlaceholder: 'Paste text here or load a file (.txt, .md, .js, .ts, .py)…',
    loadFile: 'Load file',
    loadSample: 'Load sample with hidden chars',
    clear: 'Clear',
    inspectorTitle: 'Visual Unicode Inspector',
    inspectorEmpty: 'No text entered yet.',
    bidiWarning: 'Warning: Bidirectional control characters detected (potential Trojan Source risk in code).',
    countTotal: 'Total',
    countInvisible: 'Invisible',
    countBidi: 'Bidi controls',
    countSpace: 'Special spaces',
    countTypography: 'Typography',
    optInvisible: 'Remove invisible & zero-width chars (preserves emoji ZWJ U+200D)',
    optBidi: 'Remove bidi control chars',
    optSpace: 'Replace special spaces with regular space',
    optTypography: 'Normalize smart quotes & dashes',
    outputTitle: 'Cleaned output',
    copyClean: 'Copy Clean Text',
    copied: 'Clean text copied to clipboard.',
    copyFailed: 'Could not copy to clipboard.',
    downloadTxt: 'Download .txt',
    summaryCleaned: (removed, replaced) => `${removed} removed, ${replaced} replaced.`,
  },
}

export function mount({ root, locale }: ToolContext): () => void {
  const copy = COPY[locale]

  setTrustedMarkup(
    root,
    `<div class="panel stack">
      <div class="row">
        <input type="file" id="uc-file" accept=".txt,.md,.js,.ts,.py,.json,.csv,.xml,.html,text/plain" hidden>
        <button type="button" class="btn sec" id="uc-load-file">${copy.loadFile}</button>
        <button type="button" class="btn sec" id="uc-sample">${copy.loadSample}</button>
        <button type="button" class="btn sec" id="uc-clear">${copy.clear}</button>
      </div>
      <label class="lbl" for="uc-input">${copy.inputLabel}</label>
      <textarea id="uc-input" rows="6" placeholder="${copy.inputPlaceholder}"></textarea>

      <div id="uc-counts" class="row"></div>
      <div id="uc-bidi-alert" class="status error" hidden></div>

      <div class="lbl">${copy.inspectorTitle}</div>
      <div id="uc-inspector" class="card uc-inspector"></div>

      <div class="stack">
        <label class="row"><input type="checkbox" id="uc-opt-invisible" checked><span>${copy.optInvisible}</span></label>
        <label class="row"><input type="checkbox" id="uc-opt-bidi" checked><span>${copy.optBidi}</span></label>
        <label class="row"><input type="checkbox" id="uc-opt-space" checked><span>${copy.optSpace}</span></label>
        <label class="row"><input type="checkbox" id="uc-opt-typography" checked><span>${copy.optTypography}</span></label>
      </div>

      <label class="lbl" for="uc-output">${copy.outputTitle}</label>
      <textarea id="uc-output" rows="6" readonly></textarea>

      <div class="row">
        <button type="button" class="btn" id="uc-copy">${copy.copyClean}</button>
      </div>
      <div class="status" id="uc-status"></div>
      <div class="results" id="uc-results"></div>
    </div>`,
  )

  const fileInput = required<HTMLInputElement>(root, '#uc-file')
  const loadFileBtn = required<HTMLButtonElement>(root, '#uc-load-file')
  const sampleBtn = required<HTMLButtonElement>(root, '#uc-sample')
  const clearBtn = required<HTMLButtonElement>(root, '#uc-clear')
  const inputEl = required<HTMLTextAreaElement>(root, '#uc-input')
  const countsEl = required<HTMLDivElement>(root, '#uc-counts')
  const bidiAlertEl = required<HTMLDivElement>(root, '#uc-bidi-alert')
  const inspectorEl = required<HTMLDivElement>(root, '#uc-inspector')
  const optInvisible = required<HTMLInputElement>(root, '#uc-opt-invisible')
  const optBidi = required<HTMLInputElement>(root, '#uc-opt-bidi')
  const optSpace = required<HTMLInputElement>(root, '#uc-opt-space')
  const optTypography = required<HTMLInputElement>(root, '#uc-opt-typography')
  const outputEl = required<HTMLTextAreaElement>(root, '#uc-output')
  const copyBtn = required<HTMLButtonElement>(root, '#uc-copy')
  const statusEl = required<HTMLDivElement>(root, '#uc-status')
  const resultsEl = required<HTMLDivElement>(root, '#uc-results')

  let loadedFileName = 'cleaned-text.txt'

  const getOptions = (): CleanOptions => ({
    removeInvisible: optInvisible.checked,
    removeBidi: optBidi.checked,
    replaceSpaces: optSpace.checked,
    normalizeTypography: optTypography.checked,
  })

  const update = (): void => {
    const text = inputEl.value
    clearResults(resultsEl)

    if (!text) {
      countsEl.replaceChildren()
      bidiAlertEl.hidden = true
      bidiAlertEl.textContent = ''
      inspectorEl.replaceChildren(document.createTextNode(copy.inspectorEmpty))
      outputEl.value = ''
      setStatus(statusEl, '')
      return
    }

    const inspection = inspectHiddenUnicode(text)

    // Render summary count pills
    countsEl.replaceChildren()
    const pills: Array<[string, number]> = [
      [copy.countTotal, inspection.total],
      [copy.countInvisible, inspection.counts.invisible],
      [copy.countBidi, inspection.counts.bidi],
      [copy.countSpace, inspection.counts.space],
      [copy.countTypography, inspection.counts.typography],
    ]
    for (const [label, count] of pills) {
      const badge = document.createElement('span')
      badge.className = 'badge'
      badge.textContent = `${label}: ${count}`
      countsEl.appendChild(badge)
    }

    // Bidi warning
    if (inspection.hasBidiWarning) {
      bidiAlertEl.hidden = false
      bidiAlertEl.textContent = copy.bidiWarning
    } else {
      bidiAlertEl.hidden = true
      bidiAlertEl.textContent = ''
    }

    // Visual Inspector via safe DOM nodes (strict CSP)
    const frag = document.createDocumentFragment()
    let cursor = 0
    for (const finding of inspection.findings) {
      if (finding.index > cursor) {
        frag.appendChild(document.createTextNode(text.slice(cursor, finding.index)))
      }
      const mark = document.createElement('mark')
      mark.className = `uc-mark uc-mark--${finding.category}`
      const note = finding.securityNote ? ` — ${finding.securityNote[locale]}` : ''
      mark.title = `${finding.hex}: ${finding.name[locale]}${note}`
      mark.textContent = `[${finding.hex}]`
      frag.appendChild(mark)
      cursor = finding.index + finding.char.length
    }
    if (cursor < text.length) {
      frag.appendChild(document.createTextNode(text.slice(cursor)))
    }
    inspectorEl.replaceChildren(frag)

    // Cleaned output
    const cleaned = cleanHiddenUnicode(text, getOptions())
    outputEl.value = cleaned.cleaned
    setStatus(statusEl, copy.summaryCleaned(cleaned.removedCount, cleaned.replacedCount))

    // Download .txt
    const blob = new Blob([cleaned.cleaned], { type: 'text/plain;charset=utf-8' })
    const anchor = createResultDownload(resultsEl, blob, loadedFileName, {
      index: 0,
      className: 'btn sec',
      label: copy.downloadTxt,
    })
    const item = document.createElement('div')
    item.className = 'result-item'
    item.appendChild(anchor)
    resultsEl.appendChild(item)
    resultsEl.classList.add('show')
    resultsEl.dataset.resultReady = 'true'
  }

  const onLoadFileClick = (): void => {
    fileInput.click()
  }

  const onFileChange = async (): Promise<void> => {
    const file = fileInput.files?.[0]
    if (!file) return
    loadedFileName = file.name.replace(/\.[^.]+$/, '') + '-clean.txt'
    inputEl.value = await file.text()
    fileInput.value = ''
    update()
  }

  const onSampleClick = (): void => {
    loadedFileName = 'sample-clean.txt'
    inputEl.value = SAMPLE_HIDDEN_UNICODE_TEXT
    update()
  }

  const onClearClick = (): void => {
    loadedFileName = 'cleaned-text.txt'
    inputEl.value = ''
    update()
  }

  const onCopyClick = async (): Promise<void> => {
    if (!outputEl.value) return
    try {
      await navigator.clipboard.writeText(outputEl.value)
      setStatus(statusEl, copy.copied)
    } catch {
      setStatus(statusEl, copy.copyFailed, true)
    }
  }

  loadFileBtn.addEventListener('click', onLoadFileClick)
  fileInput.addEventListener('change', onFileChange)
  sampleBtn.addEventListener('click', onSampleClick)
  clearBtn.addEventListener('click', onClearClick)
  inputEl.addEventListener('input', update)
  optInvisible.addEventListener('change', update)
  optBidi.addEventListener('change', update)
  optSpace.addEventListener('change', update)
  optTypography.addEventListener('change', update)
  copyBtn.addEventListener('click', onCopyClick)

  update()

  return () => {
    clearResults(resultsEl)
    loadFileBtn.removeEventListener('click', onLoadFileClick)
    fileInput.removeEventListener('change', onFileChange)
    sampleBtn.removeEventListener('click', onSampleClick)
    clearBtn.removeEventListener('click', onClearClick)
    inputEl.removeEventListener('input', update)
    optInvisible.removeEventListener('change', update)
    optBidi.removeEventListener('change', update)
    optSpace.removeEventListener('change', update)
    optTypography.removeEventListener('change', update)
    copyBtn.removeEventListener('click', onCopyClick)
  }
}

export default { mount }

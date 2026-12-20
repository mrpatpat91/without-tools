import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { analyzeText, transformText, type TextTransform } from '../utils/word-count'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    inputLabel: 'Text',
    placeholder: 'Paste or type text here …',
    words: 'Words',
    chars: 'Characters',
    charsNoSpaces: 'Without spaces',
    sentences: 'Sentences',
    paragraphs: 'Paragraphs',
    lines: 'Lines',
    reading: 'Reading time',
    speaking: 'Speaking time',
    topWords: 'Top words',
    min: (m: number) => m === 0 ? '0 min' : `~${m} min`,
    transforms: 'Case & clean transforms',
    undo: 'Undo last',
    copy: 'Copy text',
    clear: 'Clear',
    copied: 'Text copied.',
    copyError: 'Could not copy text.',
    note: '100% local in this browser. Your draft stays on your device.',
  } : {
    inputLabel: 'Text',
    placeholder: 'Text hier einfügen oder eingeben …',
    words: 'Wörter',
    chars: 'Zeichen',
    charsNoSpaces: 'Ohne Leerzeichen',
    sentences: 'Sätze',
    paragraphs: 'Absätze',
    lines: 'Zeilen',
    reading: 'Lesezeit',
    speaking: 'Sprechzeit',
    topWords: 'Häufigste Wörter',
    min: (m: number) => m === 0 ? '0 Min.' : `~${m} Min.`,
    transforms: 'Schreibweise & Bereinigen',
    undo: 'Rückgängig',
    copy: 'Text kopieren',
    clear: 'Leeren',
    copied: 'Text kopiert.',
    copyError: 'Text konnte nicht kopiert werden.',
    note: '100 % lokal in diesem Browser. Dein Text bleibt auf deinem Gerät.',
  }

  const actions: Array<[TextTransform, string]> = [
    ['upper', 'UPPERCASE'],
    ['lower', 'lowercase'],
    ['title', 'Title Case'],
    ['sentence', english ? 'Sentence case' : 'Satzanfang groß'],
    ['camel', 'camelCase'],
    ['snake', 'snake_case'],
    ['kebab', 'kebab-case'],
    ['trim', english ? 'Trim spaces' : 'Leerzeichen trimmen'],
    ['remove-empty', english ? 'Remove empty lines' : 'Leerzeilen entfernen'],
    ['dedupe-lines', english ? 'Deduplicate lines' : 'Doppelte Zeilen entfernen'],
    ['sort-lines', english ? 'Sort lines A→Z' : 'Zeilen A→Z sortieren'],
  ]

  setTrustedMarkup(root, `
    <div class="frow">
      <label class="fl" for="wordcount-input">${copy.inputLabel}</label>
      <textarea id="wordcount-input" rows="10" placeholder="${copy.placeholder}"></textarea>
    </div>
    <div class="wordcount-metrics" id="wordcount-metrics" aria-live="polite">
      <div class="kv"><b>${copy.words}</b><span id="wc-words">0</span></div>
      <div class="kv"><b>${copy.chars}</b><span id="wc-chars">0</span></div>
      <div class="kv"><b>${copy.charsNoSpaces}</b><span id="wc-chars-ns">0</span></div>
      <div class="kv"><b>${copy.sentences}</b><span id="wc-sentences">0</span></div>
      <div class="kv"><b>${copy.paragraphs}</b><span id="wc-paragraphs">0</span></div>
      <div class="kv"><b>${copy.lines}</b><span id="wc-lines">0</span></div>
      <div class="kv"><b>${copy.reading}</b><span id="wc-reading">0</span></div>
      <div class="kv"><b>${copy.speaking}</b><span id="wc-speaking">0</span></div>
      <div class="kv"><b>${copy.topWords}</b><span id="wc-top">—</span></div>
    </div>
    <p class="fl">${copy.transforms}</p>
    <div class="btn-row" id="wordcount-transforms">
      ${actions.map(([id, label]) => `<button class="btn ghost small" type="button" data-transform="${id}">${label}</button>`).join('')}
    </div>
    <div class="btn-row">
      <button class="btn" id="wordcount-copy" type="button">${copy.copy}</button>
      <button class="btn ghost" id="wordcount-undo" type="button" disabled>${copy.undo}</button>
      <button class="btn ghost" id="wordcount-clear" type="button">${copy.clear}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="wordcount-status" role="status"></div>
  `)

  const input = required<HTMLTextAreaElement>(root, '#wordcount-input')
  const metricsEl = required<HTMLElement>(root, '#wordcount-metrics')
  const wordsEl = required<HTMLElement>(root, '#wc-words')
  const charsEl = required<HTMLElement>(root, '#wc-chars')
  const charsNsEl = required<HTMLElement>(root, '#wc-chars-ns')
  const sentencesEl = required<HTMLElement>(root, '#wc-sentences')
  const paragraphsEl = required<HTMLElement>(root, '#wc-paragraphs')
  const linesEl = required<HTMLElement>(root, '#wc-lines')
  const readingEl = required<HTMLElement>(root, '#wc-reading')
  const speakingEl = required<HTMLElement>(root, '#wc-speaking')
  const topEl = required<HTMLElement>(root, '#wc-top')
  const transforms = required<HTMLElement>(root, '#wordcount-transforms')
  const copyButton = required<HTMLButtonElement>(root, '#wordcount-copy')
  const undoButton = required<HTMLButtonElement>(root, '#wordcount-undo')
  const clearButton = required<HTMLButtonElement>(root, '#wordcount-clear')
  const status = required<HTMLElement>(root, '#wordcount-status')
  let previousText: string | null = null

  function updateMetrics(): void {
    const m = analyzeText(input.value, locale)
    wordsEl.textContent = m.words.toLocaleString(locale)
    charsEl.textContent = m.characters.toLocaleString(locale)
    charsNsEl.textContent = m.charactersNoSpaces.toLocaleString(locale)
    sentencesEl.textContent = m.sentences.toLocaleString(locale)
    paragraphsEl.textContent = m.paragraphs.toLocaleString(locale)
    linesEl.textContent = m.lines.toLocaleString(locale)
    readingEl.textContent = copy.min(m.readingMinutes)
    speakingEl.textContent = copy.min(m.speakingMinutes)
    topEl.textContent = m.topWords.length ? m.topWords.map((item) => `${item.word} (${item.count})`).join(', ') : '—'
    if (input.value.length > 0) metricsEl.dataset.resultReady = 'true'
    else delete metricsEl.dataset.resultReady
  }

  input.addEventListener('input', () => {
    setStatus(status, '')
    updateMetrics()
  })

  transforms.querySelectorAll<HTMLButtonElement>('[data-transform]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.transform as TextTransform
      previousText = input.value
      input.value = transformText(input.value, mode, locale)
      undoButton.disabled = false
      setStatus(status, '')
      updateMetrics()
    })
  })

  undoButton.addEventListener('click', () => {
    if (previousText === null) return
    input.value = previousText
    previousText = null
    undoButton.disabled = true
    updateMetrics()
  })

  clearButton.addEventListener('click', () => {
    previousText = input.value
    input.value = ''
    undoButton.disabled = !previousText
    setStatus(status, '')
    updateMetrics()
  })

  copyButton.addEventListener('click', async () => {
    if (!input.value) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(input.value)
        setStatus(status, copy.copied)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  updateMetrics()
  return () => {
    previousText = null
  }
}

export default { mount }

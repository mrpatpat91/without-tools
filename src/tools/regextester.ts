import RegexWorker from '../workers/regex.worker?worker&inline'
import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import type { RegexExecutionRequest, RegexMatchItem, RegexResponse } from '../utils/regex-tester'

const WORKER_TIMEOUT_MS = 2_000

const PRESETS: ReadonlyArray<{ id: string; labelEn: string; labelDe: string; pattern: string; flags: string }> = [
  { id: 'email', labelEn: 'Email', labelDe: 'E-Mail', pattern: '[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}', flags: 'g' },
  { id: 'url', labelEn: 'URL (https)', labelDe: 'URL (https)', pattern: 'https?:\\/\\/[^\\s"\'<>]+', flags: 'gi' },
  { id: 'date', labelEn: 'ISO date', labelDe: 'ISO-Datum', pattern: '(\\d{4})-(\\d{2})-(\\d{2})', flags: 'g' },
  { id: 'ipv4', labelEn: 'IPv4', labelDe: 'IPv4', pattern: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b', flags: 'g' },
  { id: 'iban', labelEn: 'German IBAN', labelDe: 'Deutsche IBAN', pattern: '\\bDE\\d{2}(?:\\s?\\d{4}){4}\\s?\\d{2}\\b', flags: 'gi' },
  { id: 'plz', labelEn: 'German ZIP (PLZ)', labelDe: 'Deutsche PLZ', pattern: '\\b\\d{5}\\b', flags: 'g' },
]

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    pattern: 'Regular expression',
    flags: 'Flags',
    presets: 'Quick presets',
    testText: 'Test text',
    replaceLabel: 'Replace with (optional, supports $1, $2 …)',
    run: 'Test regex',
    highlights: 'Highlighted matches',
    matchesTitle: 'Matches & capture groups',
    replacedTitle: 'Replace preview',
    copyReplaced: 'Copy replaced text',
    copied: 'Replaced text copied.',
    copyError: 'Could not copy text.',
    timeout: 'Execution stopped after 2 seconds (possible catastrophic backtracking / ReDoS).',
    found: (n: number, truncated: boolean) => `${n} ${n === 1 ? 'match' : 'matches'}${truncated ? ' (capped at 5,000)' : ''}.`,
    none: 'No matches found.',
    note: 'Runs inside an isolated local Web Worker with a 2-second ReDoS timeout. Nothing leaves your browser.',
  } : {
    pattern: 'Regulärer Ausdruck (Regex)',
    flags: 'Flags',
    presets: 'Schnellvorlagen',
    testText: 'Testtext',
    replaceLabel: 'Ersetzen durch (optional, unterstützt $1, $2 …)',
    run: 'Regex testen',
    highlights: 'Markierte Treffer',
    matchesTitle: 'Treffer & Gruppen',
    replacedTitle: 'Ersetzen-Vorschau',
    copyReplaced: 'Ersetzten Text kopieren',
    copied: 'Ersetzter Text kopiert.',
    copyError: 'Text konnte nicht kopiert werden.',
    timeout: 'Ausführung nach 2 Sekunden gestoppt (mögliches katastrophales Backtracking / ReDoS).',
    found: (n: number, truncated: boolean) => `${n} ${n === 1 ? 'Treffer' : 'Treffer'}${truncated ? ' (auf 5.000 begrenzt)' : ''}.`,
    none: 'Keine Treffer gefunden.',
    note: 'Läuft isoliert in einem lokalen Web Worker mit 2-Sekunden-ReDoS-Schutz. Nichts verlässt deinen Browser.',
  }

  setTrustedMarkup(root, `
    <div class="frow">
      <label class="fl" for="regex-pattern">${copy.pattern}</label>
      <input id="regex-pattern" type="text" placeholder="(\\d{4})-(\\d{2})-(\\d{2})" autocomplete="off" spellcheck="false">
    </div>
    <div class="row" role="group" aria-label="${copy.flags}">
      <label class="check-label"><input id="regex-flag-g" type="checkbox" checked> g</label>
      <label class="check-label"><input id="regex-flag-i" type="checkbox"> i</label>
      <label class="check-label"><input id="regex-flag-m" type="checkbox" checked> m</label>
      <label class="check-label"><input id="regex-flag-s" type="checkbox"> s</label>
      <label class="check-label"><input id="regex-flag-u" type="checkbox" checked> u</label>
    </div>
    <div class="btn-row" id="regex-presets" role="group" aria-label="${copy.presets}">
      ${PRESETS.map((p) => `<button class="btn ghost small" type="button" data-preset="${p.id}">${english ? p.labelEn : p.labelDe}</button>`).join('')}
    </div>
    <div class="frow">
      <label class="fl" for="regex-input">${copy.testText}</label>
      <textarea id="regex-input" rows="7" spellcheck="false"></textarea>
    </div>
    <div class="frow">
      <label class="fl" for="regex-replace">${copy.replaceLabel}</label>
      <input id="regex-replace" type="text" autocomplete="off" spellcheck="false">
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="btn-row"><button class="btn" id="regex-go" type="button">${copy.run}</button></div>
    <div class="status" id="regex-status" role="status"></div>
    <div class="result" id="regex-result" aria-live="polite">
      <div class="rt">${copy.highlights}</div>
      <pre id="regex-highlight"></pre>
      <div class="rt">${copy.matchesTitle}</div>
      <div id="regex-matches"></div>
      <div id="regex-replaced-wrap" hidden>
        <div class="frow">
          <label class="fl" for="regex-replaced">${copy.replacedTitle}</label>
          <textarea id="regex-replaced" rows="6" readonly spellcheck="false"></textarea>
        </div>
        <div class="btn-row"><button class="btn ghost small" id="regex-copy-replaced" type="button">${copy.copyReplaced}</button></div>
      </div>
    </div>
  `)

  const patternInput = required<HTMLInputElement>(root, '#regex-pattern')
  const flagInputs = ['g', 'i', 'm', 's', 'u'].map((f) => ({
    flag: f,
    el: required<HTMLInputElement>(root, `#regex-flag-${f}`),
  }))
  const presetsWrap = required<HTMLElement>(root, '#regex-presets')
  const testInput = required<HTMLTextAreaElement>(root, '#regex-input')
  const replaceInput = required<HTMLInputElement>(root, '#regex-replace')
  const runButton = required<HTMLButtonElement>(root, '#regex-go')
  const status = required<HTMLElement>(root, '#regex-status')
  const result = required<HTMLElement>(root, '#regex-result')
  const highlightPre = required<HTMLElement>(root, '#regex-highlight')
  const matchesList = required<HTMLElement>(root, '#regex-matches')
  const replacedWrap = required<HTMLElement>(root, '#regex-replaced-wrap')
  const replacedArea = required<HTMLTextAreaElement>(root, '#regex-replaced')
  const copyReplaced = required<HTMLButtonElement>(root, '#regex-copy-replaced')

  let activeWorker: Worker | null = null
  let activeTimer: ReturnType<typeof setTimeout> | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let operation = 0
  let disposed = false

  function clearDebounce(): void {
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = null
  }

  function stopWorker(): void {
    if (activeTimer !== null) clearTimeout(activeTimer)
    activeTimer = null
    activeWorker?.terminate()
    activeWorker = null
  }

  function currentFlags(): string {
    return flagInputs.filter((item) => item.el.checked).map((item) => item.flag).join('')
  }

  function runInWorker(req: RegexExecutionRequest): Promise<RegexResponse> {
    stopWorker()
    return new Promise((resolve, reject) => {
      const worker = new RegexWorker()
      activeWorker = worker
      activeTimer = setTimeout(() => {
        stopWorker()
        reject(new Error(copy.timeout))
      }, WORKER_TIMEOUT_MS)
      worker.addEventListener('message', (event: MessageEvent<RegexResponse>) => {
        stopWorker()
        resolve(event.data)
      }, { once: true })
      worker.addEventListener('error', () => {
        stopWorker()
        reject(new Error(english ? 'Regex worker failed.' : 'Regex-Worker fehlgeschlagen.'))
      }, { once: true })
      worker.postMessage(req)
    })
  }

  function renderHighlights(source: string, matches: readonly RegexMatchItem[]): void {
    highlightPre.replaceChildren()
    let cursor = 0
    for (const hit of matches.slice(0, 500)) {
      if (hit.index < cursor) continue
      if (hit.index > cursor) highlightPre.appendChild(document.createTextNode(source.slice(cursor, hit.index)))
      const mark = document.createElement('mark')
      mark.textContent = hit.text || '∅'
      highlightPre.appendChild(mark)
      cursor = hit.end
    }
    if (cursor < source.length) highlightPre.appendChild(document.createTextNode(source.slice(cursor)))
  }

  function renderMatchRows(matches: readonly RegexMatchItem[]): void {
    matchesList.replaceChildren()
    for (const [idx, hit] of matches.slice(0, 200).entries()) {
      const row = document.createElement('div')
      row.className = 'kv'
      const label = document.createElement('b')
      label.textContent = `#${idx + 1} [${hit.index}–${hit.end}]`
      const val = document.createElement('span')
      const groupsText = hit.groups.length ? ` · (${hit.groups.map((g, i) => `$${i + 1}=${JSON.stringify(g)}`).join(', ')})` : ''
      val.textContent = `${JSON.stringify(hit.text)}${groupsText}`
      row.append(label, val)
      matchesList.appendChild(row)
    }
  }

  async function execute(): Promise<void> {
    const token = ++operation
    setStatus(status, '')
    if (!patternInput.value) {
      result.classList.remove('show')
      delete result.dataset.resultReady
      return
    }
    try {
      const response = await runInWorker({
        pattern: patternInput.value,
        flags: currentFlags(),
        input: testInput.value,
        replacement: replaceInput.value.length > 0 || document.activeElement === replaceInput
          ? replaceInput.value
          : undefined,
      })
      if (disposed || token !== operation) return
      if (!response.ok) {
        result.classList.remove('show')
        delete result.dataset.resultReady
        setStatus(status, `${english ? 'Error' : 'Fehler'}: ${response.message}`, true)
        return
      }
      renderHighlights(testInput.value, response.matches)
      renderMatchRows(response.matches)
      if (response.replaced !== undefined) {
        replacedArea.value = response.replaced
        replacedWrap.hidden = false
      } else {
        replacedArea.value = ''
        replacedWrap.hidden = true
      }
      result.classList.add('show')
      result.dataset.resultReady = 'true'
      setStatus(status, response.matches.length ? copy.found(response.matches.length, response.truncated) : copy.none)
    } catch (error) {
      if (disposed || token !== operation) return
      result.classList.remove('show')
      delete result.dataset.resultReady
      setStatus(status, error instanceof Error ? error.message : copy.timeout, true)
    }
  }

  presetsWrap.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PRESETS.find((p) => p.id === btn.dataset.preset)
      if (!preset) return
      patternInput.value = preset.pattern
      for (const item of flagInputs) item.el.checked = preset.flags.includes(item.flag)
      void execute()
    })
  })

  function scheduleExecute(): void {
    clearDebounce()
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void execute()
    }, 120)
  }

  runButton.addEventListener('click', () => { clearDebounce(); void execute() })
  patternInput.addEventListener('input', scheduleExecute)
  testInput.addEventListener('input', scheduleExecute)
  replaceInput.addEventListener('input', scheduleExecute)
  for (const item of flagInputs) item.el.addEventListener('change', () => { clearDebounce(); void execute() })

  copyReplaced.addEventListener('click', async () => {
    if (!replacedArea.value) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(replacedArea.value)
        setStatus(status, copy.copied)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  return () => {
    disposed = true
    operation += 1
    clearDebounce()
    stopWorker()
  }
}

export default { mount }

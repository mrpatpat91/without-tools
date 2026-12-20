import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { getNextRuns, parseCron } from '../utils/cron-parse'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    exprLabel: 'Cron expression (5 fields)',
    presets: 'Quick presets',
    minute: 'Minute (0-59)',
    hour: 'Hour (0-23)',
    dom: 'Day of month (1-31)',
    month: 'Month (1-12)',
    dow: 'Weekday (0-6, SUN-SAT)',
    explanation: 'Human-readable schedule',
    nextRuns: 'Next 10 scheduled runs',
    localCol: 'Local time',
    utcCol: 'UTC',
    copy: 'Copy expression',
    copied: 'Cron expression copied.',
    copyError: 'Could not copy expression.',
    note: '100% local in this browser. Standard 5-field POSIX cron syntax.',
  } : {
    exprLabel: 'Cron-Ausdruck (5 Felder)',
    presets: 'Schnellvorlagen',
    minute: 'Minute (0-59)',
    hour: 'Stunde (0-23)',
    dom: 'Tag im Monat (1-31)',
    month: 'Monat (1-12)',
    dow: 'Wochentag (0-6, SUN-SAT)',
    explanation: 'Lesbare Beschreibung',
    nextRuns: 'Nächste 10 Ausführungen',
    localCol: 'Lokale Zeit',
    utcCol: 'UTC',
    copy: 'Ausdruck kopieren',
    copied: 'Cron-Ausdruck kopiert.',
    copyError: 'Ausdruck konnte nicht kopiert werden.',
    note: '100 % lokal in diesem Browser. Standard-POSIX-Cron-Syntax mit 5 Feldern.',
  }

  const presets: Array<[string, string]> = [
    ['*/5 * * * *', english ? 'Every 5 min' : 'Alle 5 Min.'],
    ['0 * * * *', english ? 'Hourly' : 'Stündlich'],
    ['0 9 * * *', english ? 'Daily 09:00' : 'Täglich 09:00'],
    ['30 8 * * 1-5', english ? 'Weekdays 08:30' : 'Werktags 08:30'],
    ['0 9 * * 1', english ? 'Weekly Monday' : 'Montags 09:00'],
    ['0 0 1 * *', english ? 'Monthly 1st' : 'Monatlich 1.'],
  ]

  setTrustedMarkup(root, `
    <div class="frow">
      <label class="fl" for="cron-expr">${copy.exprLabel}</label>
      <input id="cron-expr" type="text" value="30 8 * * 1-5" spellcheck="false" autocomplete="off">
    </div>
    <p class="fl">${copy.presets}</p>
    <div class="btn-row" id="cron-presets">
      ${presets.map(([expr, label]) => `<button class="btn ghost small" type="button" data-cron="${expr}">${label}</button>`).join('')}
    </div>
    <div class="row">
      <label class="lbl" for="cron-min">${copy.minute}</label>
      <input id="cron-min" type="text" value="30" spellcheck="false">
      <label class="lbl" for="cron-hour">${copy.hour}</label>
      <input id="cron-hour" type="text" value="8" spellcheck="false">
      <label class="lbl" for="cron-dom">${copy.dom}</label>
      <input id="cron-dom" type="text" value="*" spellcheck="false">
      <label class="lbl" for="cron-month">${copy.month}</label>
      <input id="cron-month" type="text" value="*" spellcheck="false">
      <label class="lbl" for="cron-dow">${copy.dow}</label>
      <input id="cron-dow" type="text" value="1-5" spellcheck="false">
    </div>
    <div class="btn-row">
      <button class="btn" id="cron-copy" type="button">${copy.copy}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="cron-status" role="status"></div>
    <div class="result" id="cron-result" aria-live="polite">
      <div class="kv"><b>${copy.explanation}</b><span id="cron-summary">—</span></div>
      <div class="frow">
        <p class="fl">${copy.nextRuns}</p>
        <div id="cron-runs"></div>
      </div>
    </div>
  `)

  const exprInput = required<HTMLInputElement>(root, '#cron-expr')
  const presetsEl = required<HTMLElement>(root, '#cron-presets')
  const minInput = required<HTMLInputElement>(root, '#cron-min')
  const hourInput = required<HTMLInputElement>(root, '#cron-hour')
  const domInput = required<HTMLInputElement>(root, '#cron-dom')
  const monthInput = required<HTMLInputElement>(root, '#cron-month')
  const dowInput = required<HTMLInputElement>(root, '#cron-dow')
  const copyButton = required<HTMLButtonElement>(root, '#cron-copy')
  const status = required<HTMLElement>(root, '#cron-status')
  const result = required<HTMLElement>(root, '#cron-result')
  const summaryEl = required<HTMLElement>(root, '#cron-summary')
  const runsEl = required<HTMLElement>(root, '#cron-runs')

  const fieldInputs = [minInput, hourInput, domInput, monthInput, dowInput]

  function render(): void {
    const parsed = parseCron(exprInput.value, locale)
    if (!parsed.ok) {
      result.classList.remove('show')
      delete result.dataset.resultReady
      setStatus(status, parsed.message, true)
      return
    }

    setStatus(status, '')
    summaryEl.textContent = parsed.summary
    const runs = getNextRuns(parsed.cron, 10)
    const list = document.createElement('ol')
    for (const dt of runs) {
      const li = document.createElement('li')
      const localStr = dt.toLocaleString(locale, {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', weekday: 'short',
      })
      const utcStr = dt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
      li.textContent = `${copy.localCol}: ${localStr}  ·  ${copy.utcCol}: ${utcStr}`
      list.appendChild(li)
    }
    runsEl.replaceChildren(list)
    result.classList.add('show')
    result.dataset.resultReady = 'true'
  }

  function syncFieldsFromExpr(): void {
    const parts = exprInput.value.trim().split(/\s+/)
    if (parts.length === 5) {
      parts.forEach((p, idx) => { fieldInputs[idx].value = p })
    }
  }

  function syncExprFromFields(): void {
    exprInput.value = fieldInputs.map((el) => el.value.trim() || '*').join(' ')
    render()
  }

  exprInput.addEventListener('input', () => {
    syncFieldsFromExpr()
    render()
  })

  fieldInputs.forEach((el) => el.addEventListener('input', syncExprFromFields))

  presetsEl.querySelectorAll<HTMLButtonElement>('[data-cron]').forEach((btn) => {
    btn.addEventListener('click', () => {
      exprInput.value = btn.dataset.cron ?? '* * * * *'
      syncFieldsFromExpr()
      render()
    })
  })

  copyButton.addEventListener('click', async () => {
    const text = exprInput.value.trim()
    if (!text) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        setStatus(status, copy.copied)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  render()
  return () => {
    runsEl.replaceChildren()
  }
}

export default { mount }

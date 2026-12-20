import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { convertUnit, formatInTimeZone, formatUnitNumber, listTimeZones, type UnitGroup, zonedLocalToInstant } from '../utils/unit-time'

const UNITS: Record<UnitGroup, readonly string[]> = {
  length: ['mm', 'cm', 'm', 'km', 'in', 'ft'],
  weight: ['g', 'kg', 'oz', 'lb'],
  temperature: ['C', 'F', 'K'],
  data: ['KB', 'MB', 'GB', 'KiB', 'MiB', 'GiB'],
}

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    mode: 'Calculator', units: 'Units', time: 'Time zones', group: 'Type', value: 'Value', from: 'From', to: 'To',
    calculate: 'Convert', swap: 'Swap', copy: 'Copy', copied: 'Result copied.', copyError: 'Could not copy result.',
    dateTime: 'Local date and time', sourceZone: 'Source time zone', targetZone: 'Target time zone',
    result: 'Result', invalid: 'Enter a valid value.', timeInvalid: 'This local time is invalid or does not exist in the selected time zone.',
    browserZone: 'Browser time zone', allZones: 'All time zones',
    groups: { length: 'Length', weight: 'Weight', temperature: 'Temperature', data: 'Data size' },
    note: 'Data units use decimal KB/MB/GB and binary KiB/MiB/GiB. Time-zone rules come from this browser.',
  } : {
    mode: 'Rechner', units: 'Einheiten', time: 'Zeitzonen', group: 'Art', value: 'Wert', from: 'Von', to: 'Nach',
    calculate: 'Umrechnen', swap: 'Tauschen', copy: 'Kopieren', copied: 'Ergebnis kopiert.', copyError: 'Ergebnis konnte nicht kopiert werden.',
    dateTime: 'Lokales Datum und Uhrzeit', sourceZone: 'Ausgangszeitzone', targetZone: 'Zielzeitzone',
    result: 'Ergebnis', invalid: 'Bitte einen gültigen Wert eingeben.', timeInvalid: 'Diese lokale Uhrzeit ist ungültig oder existiert in der gewählten Zeitzone nicht.',
    browserZone: 'Browser-Zeitzone', allZones: 'Alle Zeitzonen',
    groups: { length: 'Länge', weight: 'Gewicht', temperature: 'Temperatur', data: 'Datenmenge' },
    note: 'Bei Daten gelten dezimale KB/MB/GB und binäre KiB/MiB/GiB. Zeitzonenregeln stammen aus diesem Browser.',
  }

  setTrustedMarkup(root, `
    <div class="frow">
      <label class="fl" for="unittime-mode">${copy.mode}</label>
      <select id="unittime-mode"><option value="units"${params.mode === 'time' ? '' : ' selected'}>${copy.units}</option><option value="time"${params.mode === 'time' ? ' selected' : ''}>${copy.time}</option></select>
    </div>
    <section id="unittime-units">
      <div class="frow"><label class="fl" for="unittime-group">${copy.group}</label><select id="unittime-group"></select></div>
      <div class="frow"><label class="fl" for="unittime-value">${copy.value}</label><input id="unittime-value" type="number" inputmode="decimal" step="any" value="1"></div>
      <div class="row">
        <div class="frow unittime-field"><label class="fl" for="unittime-from">${copy.from}</label><select id="unittime-from"></select></div>
        <div class="frow unittime-field"><label class="fl" for="unittime-to">${copy.to}</label><select id="unittime-to"></select></div>
      </div>
    </section>
    <section id="unittime-time" hidden>
      <div class="frow"><label class="fl" for="unittime-datetime">${copy.dateTime}</label><input id="unittime-datetime" type="datetime-local"></div>
      <div class="frow"><label class="fl" for="unittime-source-zone">${copy.sourceZone}</label><select id="unittime-source-zone"></select></div>
      <div class="frow"><label class="fl" for="unittime-target-zone">${copy.targetZone}</label><select id="unittime-target-zone"></select></div>
    </section>
    <p class="license-note">${copy.note}</p>
    <div class="btn-row">
      <button class="btn" id="unittime-go" type="button">${copy.calculate}</button>
      <button class="btn ghost" id="unittime-swap" type="button">⇄ ${copy.swap}</button>
    </div>
    <div class="status" id="unittime-status" role="status"></div>
    <div class="result" id="unittime-result" aria-live="polite">
      <div class="rt">${copy.result}</div>
      <div class="rd" id="unittime-output"></div>
      <div class="btn-row"><button class="btn ghost small" id="unittime-copy" type="button">${copy.copy}</button></div>
    </div>
  `)

  const mode = required<HTMLSelectElement>(root, '#unittime-mode')
  const unitSection = required<HTMLElement>(root, '#unittime-units')
  const timeSection = required<HTMLElement>(root, '#unittime-time')
  const group = required<HTMLSelectElement>(root, '#unittime-group')
  const value = required<HTMLInputElement>(root, '#unittime-value')
  const from = required<HTMLSelectElement>(root, '#unittime-from')
  const to = required<HTMLSelectElement>(root, '#unittime-to')
  const dateTime = required<HTMLInputElement>(root, '#unittime-datetime')
  const sourceZone = required<HTMLSelectElement>(root, '#unittime-source-zone')
  const targetZone = required<HTMLSelectElement>(root, '#unittime-target-zone')
  const button = required<HTMLButtonElement>(root, '#unittime-go')
  const swapButton = required<HTMLButtonElement>(root, '#unittime-swap')
  const copyButton = required<HTMLButtonElement>(root, '#unittime-copy')
  const status = required<HTMLElement>(root, '#unittime-status')
  const result = required<HTMLElement>(root, '#unittime-result')
  const output = required<HTMLElement>(root, '#unittime-output')

  for (const key of Object.keys(UNITS) as UnitGroup[]) {
    group.add(new Option(copy.groups[key], key))
  }

  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const zones = listTimeZones(browserZone)
  populateTimeZones(sourceZone, zones, browserZone, copy.browserZone, copy.allZones)
  populateTimeZones(targetZone, zones, browserZone, copy.browserZone, copy.allZones)
  sourceZone.value = browserZone || zones[0]
  const preferredTarget = sourceZone.value === 'America/New_York' ? 'Europe/Berlin' : 'America/New_York'
  targetZone.value = zones.includes(preferredTarget) ? preferredTarget : zones.find((zone) => zone !== sourceZone.value) ?? sourceZone.value
  dateTime.value = localInputValue(new Date())

  function updateUnits(): void {
    const selected = group.value as UnitGroup
    const previousFrom = from.value
    const previousTo = to.value
    from.replaceChildren(...UNITS[selected].map((unit) => new Option(unitLabel(unit), unit)))
    to.replaceChildren(...UNITS[selected].map((unit) => new Option(unitLabel(unit), unit)))
    from.value = UNITS[selected].includes(previousFrom) ? previousFrom : UNITS[selected][0]
    to.value = UNITS[selected].includes(previousTo) ? previousTo : UNITS[selected][Math.min(1, UNITS[selected].length - 1)]
    compute(false)
  }

  function clearResult(): void {
    result.classList.remove('show')
    output.textContent = ''
    setStatus(status, '')
  }

  function compute(showErrors: boolean): void {
    setStatus(status, '')
    try {
      if (mode.value === 'time') {
        if (!dateTime.value) {
          if (showErrors) setStatus(status, copy.timeInvalid, true)
          else clearResult()
          return
        }
        const instant = zonedLocalToInstant(dateTime.value, sourceZone.value)
        output.textContent = formatInTimeZone(instant, targetZone.value, locale)
      } else {
        if (!value.value.trim()) {
          if (showErrors) setStatus(status, copy.invalid, true)
          else clearResult()
          return
        }
        const numeric = Number(value.value)
        if (!Number.isFinite(numeric)) throw new RangeError(copy.invalid)
        const converted = convertUnit(numeric, group.value as UnitGroup, from.value, to.value)
        output.textContent = `${formatUnitNumber(converted, locale)} ${unitLabel(to.value)}`
      }
      result.classList.add('show')
      result.dataset.resultReady = 'true'
    } catch {
      result.classList.remove('show')
      output.textContent = ''
      delete result.dataset.resultReady
      if (showErrors) setStatus(status, mode.value === 'time' ? copy.timeInvalid : copy.invalid, true)
    }
  }

  group.addEventListener('change', updateUnits)
  mode.addEventListener('change', () => {
    const time = mode.value === 'time'
    unitSection.hidden = time
    timeSection.hidden = !time
    compute(false)
  })
  for (const control of [value, from, to, dateTime, sourceZone, targetZone]) {
    control.addEventListener('input', () => compute(false))
    control.addEventListener('change', () => compute(false))
  }

  swapButton.addEventListener('click', () => {
    if (mode.value === 'time') {
      const prev = sourceZone.value
      sourceZone.value = targetZone.value
      targetZone.value = prev
    } else {
      const prev = from.value
      from.value = to.value
      to.value = prev
    }
    compute(true)
  })

  button.addEventListener('click', () => compute(true))

  copyButton.addEventListener('click', async () => {
    const text = output.textContent?.trim()
    if (!text) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const temp = document.createElement('textarea')
        temp.value = text
        temp.setAttribute('readonly', '')
        temp.className = 'visually-hidden'
        document.body.appendChild(temp)
        temp.select()
        const ok = document.execCommand('copy')
        temp.remove()
        if (!ok) throw new Error('Clipboard unavailable')
      }
      setStatus(status, copy.copied)
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  updateUnits()
  const configuredTimeMode = mode.value === 'time'
  unitSection.hidden = configuredTimeMode
  timeSection.hidden = !configuredTimeMode
  compute(false)

  return () => {
    clearResult()
    delete result.dataset.resultReady
  }
}

function unitLabel(unit: string): string {
  if (unit === 'C' || unit === 'F') return `°${unit}`
  return unit
}

function populateTimeZones(
  select: HTMLSelectElement,
  zones: readonly string[],
  browserTimeZone: string,
  browserLabel: string,
  allLabel: string,
): void {
  if (browserTimeZone) {
    const browser = document.createElement('optgroup')
    browser.label = browserLabel
    browser.append(new Option(browserTimeZone, browserTimeZone))
    select.append(browser)
  }
  const all = document.createElement('optgroup')
  all.label = allLabel
  for (const zone of zones) {
    if (zone !== browserTimeZone) all.append(new Option(zone, zone))
  }
  select.append(all)
}

function localInputValue(date: Date): string {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

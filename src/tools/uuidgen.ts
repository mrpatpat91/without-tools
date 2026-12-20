import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import { generateIds, inspectId, type IdKind } from '../utils/uuid-gen'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    kindLabel: 'ID format',
    countLabel: 'Count (1–1000)',
    nanoLenLabel: 'NanoID length (6–64)',
    uppercase: 'Uppercase',
    hyphens: 'Include hyphens (UUID)',
    generate: 'Generate IDs',
    outputLabel: 'Generated IDs',
    copy: 'Copy all',
    copied: 'IDs copied.',
    copyError: 'Could not copy IDs.',
    saveTxt: 'Save .txt',
    saveCsv: 'Save .csv',
    generated: (n: number, kind: string) => `Generated ${n} ${kind} ${n === 1 ? 'ID' : 'IDs'}.`,
    inspectHeading: 'UUID / ULID Inspector',
    inspectPlaceholder: 'Paste any UUID or ULID to inspect version, variant & timestamp …',
    inspectEmpty: 'Paste a UUID or ULID above to inspect it.',
    inspectInvalid: 'Not a valid UUID or ULID.',
    type: 'Type',
    version: 'Version',
    variant: 'Variant',
    timestamp: 'Timestamp',
    note: '100% local in this browser using Web Crypto API (crypto.getRandomValues).',
  } : {
    kindLabel: 'ID-Format',
    countLabel: 'Anzahl (1–1000)',
    nanoLenLabel: 'NanoID-Länge (6–64)',
    uppercase: 'Großbuchstaben',
    hyphens: 'Mit Bindestrichen (UUID)',
    generate: 'IDs erzeugen',
    outputLabel: 'Erzeugte IDs',
    copy: 'Alle kopieren',
    copied: 'IDs kopiert.',
    copyError: 'IDs konnten nicht kopiert werden.',
    saveTxt: 'Als .txt sichern',
    saveCsv: 'Als .csv sichern',
    generated: (n: number, kind: string) => `${n} ${kind}-${n === 1 ? 'ID' : 'IDs'} erzeugt.`,
    inspectHeading: 'UUID- / ULID-Inspektor',
    inspectPlaceholder: 'UUID oder ULID einfügen, um Version, Variante & Zeitstempel auszulesen …',
    inspectEmpty: 'Füge oben eine UUID oder ULID ein, um sie zu analysieren.',
    inspectInvalid: 'Keine gültige UUID oder ULID.',
    type: 'Typ',
    version: 'Version',
    variant: 'Variante',
    timestamp: 'Zeitstempel',
    note: '100 % lokal in diesem Browser mit Web Crypto API (crypto.getRandomValues).',
  }

  setTrustedMarkup(root, `
    <div class="row">
      <label class="lbl" for="uuid-kind">${copy.kindLabel}</label>
      <select id="uuid-kind">
        <option value="uuid-v7" selected>UUID v7 (timestamp-ordered)</option>
        <option value="uuid-v4">UUID v4 (random)</option>
        <option value="ulid">ULID (Crockford Base32)</option>
        <option value="nanoid">NanoID (URL-safe)</option>
      </select>
      <label class="lbl" for="uuid-count">${copy.countLabel}</label>
      <input id="uuid-count" type="number" min="1" max="1000" value="10">
      <label class="lbl" for="uuid-nanolen">${copy.nanoLenLabel}</label>
      <input id="uuid-nanolen" type="number" min="6" max="64" value="21">
    </div>
    <div class="row">
      <label class="check-label" for="uuid-upper"><input id="uuid-upper" type="checkbox"> ${copy.uppercase}</label>
      <label class="check-label" for="uuid-hyphens"><input id="uuid-hyphens" type="checkbox" checked> ${copy.hyphens}</label>
    </div>
    <div class="btn-row">
      <button class="btn" id="uuid-go" type="button">${copy.generate}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="uuid-status" role="status"></div>
    <div class="result" id="uuid-result" aria-live="polite">
      <div class="frow">
        <label class="fl" for="uuid-output">${copy.outputLabel}</label>
        <textarea id="uuid-output" rows="10" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row">
        <button class="btn ghost" id="uuid-copy" type="button">${copy.copy}</button>
        <span id="uuid-download-txt"></span>
        <span id="uuid-download-csv"></span>
      </div>
    </div>
    <div class="frow">
      <label class="fl" for="uuid-inspect-input">${copy.inspectHeading}</label>
      <input id="uuid-inspect-input" type="text" placeholder="${copy.inspectPlaceholder}" spellcheck="false" autocomplete="off">
      <div id="uuid-inspect-out" aria-live="polite"></div>
    </div>
  `)

  const kindSelect = required<HTMLSelectElement>(root, '#uuid-kind')
  const countInput = required<HTMLInputElement>(root, '#uuid-count')
  const nanoLenInput = required<HTMLInputElement>(root, '#uuid-nanolen')
  const upperCheck = required<HTMLInputElement>(root, '#uuid-upper')
  const hyphensCheck = required<HTMLInputElement>(root, '#uuid-hyphens')
  const goButton = required<HTMLButtonElement>(root, '#uuid-go')
  const status = required<HTMLElement>(root, '#uuid-status')
  const result = required<HTMLElement>(root, '#uuid-result')
  const output = required<HTMLTextAreaElement>(root, '#uuid-output')
  const copyButton = required<HTMLButtonElement>(root, '#uuid-copy')
  const txtSlot = required<HTMLElement>(root, '#uuid-download-txt')
  const csvSlot = required<HTMLElement>(root, '#uuid-download-csv')
  const inspectInput = required<HTMLInputElement>(root, '#uuid-inspect-input')
  const inspectOut = required<HTMLElement>(root, '#uuid-inspect-out')

  function clearDownloads(): void {
    clearResultDownloads(txtSlot)
    clearResultDownloads(csvSlot)
    txtSlot.replaceChildren()
    csvSlot.replaceChildren()
  }

  function runGenerate(): void {
    clearDownloads()
    const kind = kindSelect.value as IdKind
    const count = Math.min(1000, Math.max(1, Number(countInput.value) || 1))
    const nanoLength = Math.min(64, Math.max(6, Number(nanoLenInput.value) || 21))
    countInput.value = String(count)
    nanoLenInput.value = String(nanoLength)

    const ids = generateIds({
      kind,
      count,
      uppercase: upperCheck.checked,
      hyphens: hyphensCheck.checked,
      nanoLength,
    })

    const txt = ids.join('\n')
    const csv = ['id', ...ids].join('\n')
    output.value = txt

    txtSlot.replaceChildren(createResultDownload(
      txtSlot,
      new Blob([txt], { type: 'text/plain;charset=utf-8' }),
      `${kind}.txt`,
      { className: 'btn ghost', label: copy.saveTxt },
    ))
    csvSlot.replaceChildren(createResultDownload(
      csvSlot,
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${kind}.csv`,
      { className: 'btn ghost', label: copy.saveCsv },
    ))

    result.classList.add('show')
    result.dataset.resultReady = 'true'
    setStatus(status, copy.generated(ids.length, kind.toUpperCase()))
  }

  function renderInspect(): void {
    const val = inspectInput.value.trim()
    inspectOut.replaceChildren()
    if (!val) {
      const p = document.createElement('p')
      p.className = 'license-note'
      p.textContent = copy.inspectEmpty
      inspectOut.appendChild(p)
      return
    }
    const info = inspectId(val)
    if (!info.valid) {
      const p = document.createElement('p')
      p.className = 'status err'
      p.textContent = copy.inspectInvalid
      inspectOut.appendChild(p)
      return
    }

    const addKv = (label: string, text: string) => {
      const row = document.createElement('div')
      row.className = 'kv'
      const b = document.createElement('b')
      b.textContent = label
      const span = document.createElement('span')
      span.textContent = text
      row.append(b, span)
      inspectOut.appendChild(row)
    }

    addKv(copy.type, info.kind ?? '—')
    if (info.version !== undefined) addKv(copy.version, `v${info.version}`)
    if (info.variant) addKv(copy.variant, info.variant)
    if (info.iso && info.timestampMs !== undefined) {
      const localStr = new Date(info.timestampMs).toLocaleString(locale)
      addKv(copy.timestamp, `${info.iso} (${localStr})`)
    }
  }

  goButton.addEventListener('click', runGenerate)
  kindSelect.addEventListener('change', runGenerate)
  upperCheck.addEventListener('change', runGenerate)
  hyphensCheck.addEventListener('change', runGenerate)
  inspectInput.addEventListener('input', renderInspect)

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

  runGenerate()
  renderInspect()

  return () => {
    clearDownloads()
  }
}

export default { mount }

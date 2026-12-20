import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { DEMO_DOXX_TEXT, cleanLinksInText } from '../utils/link-clean'

export function mount({ root, locale }: ToolContext): () => void {
  const en = locale === 'en'
  const copy = en
    ? {
        inputLabel: 'Paste URL(s) or full message containing links',
        inputPlaceholder: 'https://www.instagram.com/reel/.../?igsh=... or paste a full WhatsApp/chat message',
        demoBtn: 'Load Instagram/TikTok Doxx Example',
        clearBtn: 'Clear',
        outputLabel: 'Clean link(s)',
        copyBtn: 'Copy Clean Link(s)',
        statUrls: 'Links found',
        statDoxx: 'Profile-revealing IDs',
        statTrackers: 'Ad trackers removed',
        doxxAlert: (count: number) =>
          `Removed ${count} profile-revealing share ID${count === 1 ? '' : 's'} (igsh / _t / si) that can expose your personal account to anyone opening the link!`,
        cleanBadge: 'No profile-revealing share IDs found.',
        strippedHeading: 'Stripped parameters',
        riskDoxx: 'DOXX RISK',
        riskTracker: 'TRACKER',
        copiedStatus: 'Clean link(s) copied to clipboard.',
        copyError: 'Could not copy to clipboard.',
        readyStatus: (urls: number, totalRemoved: number) =>
          totalRemoved > 0
            ? `Cleaned ${urls} link${urls === 1 ? '' : 's'} and stripped ${totalRemoved} parameter${totalRemoved === 1 ? '' : 's'}.`
            : `Checked ${urls} link${urls === 1 ? '' : 's'} — already clean.`,
        noLinksStatus: 'Paste at least one http:// or https:// link to sanitize.',
        note: '100% local in this browser. Your links are never sent to any server.',
      }
    : {
        inputLabel: 'Link(s) oder ganze Nachricht mit Links einfügen',
        inputPlaceholder: 'https://www.instagram.com/reel/.../?igsh=... oder eine ganze Nachricht einfügen',
        demoBtn: 'Instagram/TikTok-Doxx-Beispiel laden',
        clearBtn: 'Leeren',
        outputLabel: 'Bereinigte Link(s)',
        copyBtn: 'Bereinigte Link(s) kopieren',
        statUrls: 'Links erkannt',
        statDoxx: 'Profil-IDs (Doxx)',
        statTrackers: 'Werbe-Tracker entfernt',
        doxxAlert: (count: number) =>
          `${count} profil-verratende Share-ID${count === 1 ? '' : 's'} (igsh / _t / si) entfernt, die beim Öffnen deinen persönlichen Account preisgeben können!`,
        cleanBadge: 'Keine profil-verratenden Share-IDs gefunden.',
        strippedHeading: 'Entfernte Parameter',
        riskDoxx: 'DOXX-RISIKO',
        riskTracker: 'TRACKER',
        copiedStatus: 'Bereinigte Link(s) in die Zwischenablage kopiert.',
        copyError: 'Kopieren in die Zwischenablage fehlgeschlagen.',
        readyStatus: (urls: number, totalRemoved: number) =>
          totalRemoved > 0
            ? `${urls} Link${urls === 1 ? '' : 's'} bereinigt und ${totalRemoved} Parameter entfernt.`
            : `${urls} Link${urls === 1 ? '' : 's'} geprüft — bereits sauber.`,
        noLinksStatus: 'Mindestens einen http://- oder https://-Link zum Bereinigen einfügen.',
        note: '100 % lokal in diesem Browser. Deine Links werden an keinen Server gesendet.',
      }

  setTrustedMarkup(
    root,
    `
    <div class="frow">
      <label class="fl" for="lc-input">${copy.inputLabel}</label>
      <textarea id="lc-input" rows="5" spellcheck="false" autocomplete="off"></textarea>
    </div>
    <div class="btn-row">
      <button class="btn ghost" id="lc-demo" type="button">${copy.demoBtn}</button>
      <button class="btn ghost small" id="lc-clear" type="button">${copy.clearBtn}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="lc-status" role="status"></div>
    <div class="result" id="lc-result" aria-live="polite" hidden>
      <div class="status error" id="lc-doxx-alert" role="alert" hidden></div>
      <div class="wordcount-metrics">
        <div class="kv"><b>${copy.statUrls}</b><span id="lc-stat-urls">0</span></div>
        <div class="kv"><b>${copy.statDoxx}</b><span id="lc-stat-doxx">0</span></div>
        <div class="kv"><b>${copy.statTrackers}</b><span id="lc-stat-trackers">0</span></div>
      </div>
      <div class="frow">
        <label class="fl" for="lc-output">${copy.outputLabel}</label>
        <textarea id="lc-output" rows="5" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row">
        <button class="btn" id="lc-copy" type="button">${copy.copyBtn}</button>
      </div>
      <section id="lc-stripped-section" hidden>
        <p class="fl">${copy.strippedHeading}</p>
        <div class="filelist" id="lc-stripped-list"></div>
      </section>
    </div>
  `,
  )

  const inputEl = required<HTMLTextAreaElement>(root, '#lc-input')
  const demoBtn = required<HTMLButtonElement>(root, '#lc-demo')
  const clearBtn = required<HTMLButtonElement>(root, '#lc-clear')
  const statusEl = required<HTMLElement>(root, '#lc-status')
  const resultEl = required<HTMLElement>(root, '#lc-result')
  const doxxAlertEl = required<HTMLElement>(root, '#lc-doxx-alert')
  const statUrls = required<HTMLElement>(root, '#lc-stat-urls')
  const statDoxx = required<HTMLElement>(root, '#lc-stat-doxx')
  const statTrackers = required<HTMLElement>(root, '#lc-stat-trackers')
  const outputEl = required<HTMLTextAreaElement>(root, '#lc-output')
  const copyBtn = required<HTMLButtonElement>(root, '#lc-copy')
  const strippedSection = required<HTMLElement>(root, '#lc-stripped-section')
  const strippedList = required<HTMLElement>(root, '#lc-stripped-list')

  inputEl.placeholder = copy.inputPlaceholder

  const update = () => {
    const raw = inputEl.value
    if (!raw.trim()) {
      resultEl.hidden = true
      delete resultEl.dataset.resultReady
      setStatus(statusEl, '')
      return
    }

    const res = cleanLinksInText(raw)
    if (res.urlsFound === 0) {
      resultEl.hidden = true
      delete resultEl.dataset.resultReady
      setStatus(statusEl, copy.noLinksStatus)
      return
    }

    statUrls.textContent = String(res.urlsFound)
    statDoxx.textContent = String(res.doxxParamsRemoved.length)
    statTrackers.textContent = String(res.trackerParamsRemoved.length)
    outputEl.value = res.cleanedText

    if (res.doxxParamsRemoved.length > 0) {
      doxxAlertEl.textContent = copy.doxxAlert(res.doxxParamsRemoved.length)
      doxxAlertEl.hidden = false
    } else {
      doxxAlertEl.textContent = ''
      doxxAlertEl.hidden = true
    }

    const allRemoved = [...res.doxxParamsRemoved, ...res.trackerParamsRemoved]
    strippedList.replaceChildren()
    if (allRemoved.length > 0) {
      for (const item of allRemoved) {
        const row = document.createElement('div')
        row.className = 'fitem'

        const nameEl = document.createElement('div')
        nameEl.className = 'fn'
        const badge = item.risk === 'doxx' ? copy.riskDoxx : copy.riskTracker
        nameEl.textContent = `[${badge}] ${item.key} (${item.host})`

        const reasonEl = document.createElement('div')
        reasonEl.className = 'fs'
        reasonEl.textContent = item.reason

        row.append(nameEl, reasonEl)
        strippedList.appendChild(row)
      }
      strippedSection.hidden = false
    } else {
      strippedSection.hidden = true
    }

    resultEl.hidden = false
    resultEl.dataset.resultReady = 'true'
    setStatus(statusEl, copy.readyStatus(res.urlsFound, allRemoved.length))
  }

  const onDemo = () => {
    inputEl.value = DEMO_DOXX_TEXT
    update()
  }

  const onClear = () => {
    inputEl.value = ''
    update()
    inputEl.focus()
  }

  const onCopy = async () => {
    if (!outputEl.value) return
    try {
      await navigator.clipboard.writeText(outputEl.value)
      setStatus(statusEl, copy.copiedStatus)
    } catch {
      setStatus(statusEl, copy.copyError, true)
    }
  }

  inputEl.addEventListener('input', update)
  demoBtn.addEventListener('click', onDemo)
  clearBtn.addEventListener('click', onClear)
  copyBtn.addEventListener('click', onCopy)

  return () => {
    inputEl.removeEventListener('input', update)
    demoBtn.removeEventListener('click', onDemo)
    clearBtn.removeEventListener('click', onClear)
    copyBtn.removeEventListener('click', onCopy)
  }
}

export default { mount }

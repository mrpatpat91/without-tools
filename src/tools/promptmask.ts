import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { anonymizeText, restoreText, type MaskEntityType, type MaskMapping, type MaskOptions } from '../utils/prompt-mask'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    step1Title: '1. Anonymize for ChatGPT / Claude / Gemini',
    loadFile: 'Load text file (optional)',
    fileTypes: '.txt · .md · .json · .log',
    inputLabel: 'Original prompt or document',
    inputPlaceholder: 'Paste text containing emails, IBANs, phone numbers, API keys, or confidential names …',
    customLabel: 'Names, companies, projects to hide (comma or newline separated)',
    customPlaceholder: 'Acme GmbH, Project Apollo, Jane Doe',
    categoriesLabel: 'Categories to anonymize',
    catEmail: 'Emails',
    catIban: 'IBANs',
    catPhone: 'Phone numbers',
    catIp: 'IP addresses',
    catCard: 'Credit cards',
    catSecret: 'API keys & JWTs',
    catVat: 'German VAT IDs',
    outputLabel: 'Anonymized prompt (safe to paste into AI)',
    copyMasked: 'Copy Anonymized Prompt',
    clearMap: 'Clear session map',
    summaryEmpty: 'No sensitive entities detected yet.',
    summaryCount: (total: number, unique: number, details: string) =>
      `${total} replacements (${unique} unique): ${details}`,
    step2Title: '2. Restore LLM Answer',
    replyLabel: 'Paste AI response containing placeholders like [EMAIL_1]',
    replyPlaceholder: 'Paste the reply from ChatGPT / Claude / Gemini here …',
    restoreBtn: 'Restore Original Data',
    restoredLabel: 'Restored text (with original values)',
    copyRestored: 'Copy Restored Text',
    restoredStatus: (count: number) => count > 0
      ? `Restored ${count} placeholder${count === 1 ? '' : 's'} locally.`
      : 'No matching placeholders found in the pasted reply.',
    copiedMasked: 'Anonymized prompt copied.',
    copiedRestored: 'Restored text copied.',
    copyError: 'Could not copy text.',
    cleared: 'Session map and inputs cleared from memory.',
    fileError: 'The selected file could not be read as UTF-8 text.',
    note: '100% local in RAM. Your mapping table is never stored or sent over the network.',
  } : {
    step1Title: '1. Für ChatGPT / Claude / Gemini anonymisieren',
    loadFile: 'Textdatei laden (optional)',
    fileTypes: '.txt · .md · .json · .log',
    inputLabel: 'Original-Prompt oder Dokument',
    inputPlaceholder: 'Text mit E-Mails, IBANs, Telefonnummern, API-Keys oder vertraulichen Namen einfügen …',
    customLabel: 'Namen, Firmen, Projekte verbergen (Komma- oder zeilengetrennt)',
    customPlaceholder: 'Muster GmbH, Projekt Apollo, Erika Mustermann',
    categoriesLabel: 'Zu anonymisierende Kategorien',
    catEmail: 'E-Mails',
    catIban: 'IBANs',
    catPhone: 'Telefonnummern',
    catIp: 'IP-Adressen',
    catCard: 'Kreditkarten',
    catSecret: 'API-Keys & JWTs',
    catVat: 'USt-IdNr. (DE)',
    outputLabel: 'Anonymisierter Prompt (sicher für KI-Chats)',
    copyMasked: 'Anonymisierten Prompt kopieren',
    clearMap: 'Sitzungs-Zuordnung leeren',
    summaryEmpty: 'Noch keine sensiblen Daten erkannt.',
    summaryCount: (total: number, unique: number, details: string) =>
      `${total} Ersetzungen (${unique} eindeutig): ${details}`,
    step2Title: '2. KI-Antwort wiederherstellen',
    replyLabel: 'KI-Antwort mit Platzhaltern wie [EMAIL_1] einfügen',
    replyPlaceholder: 'Antwort von ChatGPT / Claude / Gemini hier einfügen …',
    restoreBtn: 'Originaldaten wiederherstellen',
    restoredLabel: 'Wiederhergestellter Text (mit Originalwerten)',
    copyRestored: 'Wiederhergestellten Text kopieren',
    restoredStatus: (count: number) => count > 0
      ? `${count} Platzhalter lokal wiederhergestellt.`
      : 'Keine passenden Platzhalter in der eingefügten Antwort gefunden.',
    copiedMasked: 'Anonymisierter Prompt kopiert.',
    copiedRestored: 'Wiederhergestellter Text kopiert.',
    copyError: 'Text konnte nicht kopiert werden.',
    cleared: 'Sitzungs-Zuordnung und Eingaben aus dem Speicher gelöscht.',
    fileError: 'Die gewählte Datei konnte nicht als UTF-8-Text gelesen werden.',
    note: '100 % lokal im Arbeitsspeicher. Deine Zuordnung wird niemals gespeichert oder übertragen.',
  }

  const categoryLabels: Record<MaskEntityType, string> = {
    email: copy.catEmail,
    iban: copy.catIban,
    phone: copy.catPhone,
    ip: copy.catIp,
    card: copy.catCard,
    secret: copy.catSecret,
    vat: copy.catVat,
    term: english ? 'Custom terms' : 'Eigene Begriffe',
  }

  setTrustedMarkup(root, `
    <h3>${copy.step1Title}</h3>
    <label class="drop" for="promptmask-file"><b>${copy.loadFile}</b>${copy.fileTypes}</label>
    <input class="visually-hidden" id="promptmask-file" type="file" accept=".txt,.md,.json,.log,text/plain,application/json">
    <div class="frow">
      <label class="fl" for="promptmask-input">${copy.inputLabel}</label>
      <textarea id="promptmask-input" rows="8" placeholder="${copy.inputPlaceholder}" spellcheck="false" autocomplete="off"></textarea>
    </div>
    <div class="frow">
      <label class="fl" for="promptmask-terms">${copy.customLabel}</label>
      <input id="promptmask-terms" type="text" placeholder="${copy.customPlaceholder}" autocomplete="off" spellcheck="false">
    </div>
    <p class="fl">${copy.categoriesLabel}</p>
    <div class="row" id="promptmask-options">
      <label class="check-label" for="pm-email"><input id="pm-email" type="checkbox" checked> ${copy.catEmail}</label>
      <label class="check-label" for="pm-iban"><input id="pm-iban" type="checkbox" checked> ${copy.catIban}</label>
      <label class="check-label" for="pm-phone"><input id="pm-phone" type="checkbox" checked> ${copy.catPhone}</label>
      <label class="check-label" for="pm-ip"><input id="pm-ip" type="checkbox" checked> ${copy.catIp}</label>
      <label class="check-label" for="pm-card"><input id="pm-card" type="checkbox" checked> ${copy.catCard}</label>
      <label class="check-label" for="pm-secret"><input id="pm-secret" type="checkbox" checked> ${copy.catSecret}</label>
      <label class="check-label" for="pm-vat"><input id="pm-vat" type="checkbox" checked> ${copy.catVat}</label>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="result" id="promptmask-result" aria-live="polite">
      <div class="status" id="promptmask-summary"></div>
      <div class="frow">
        <label class="fl" for="promptmask-output">${copy.outputLabel}</label>
        <textarea id="promptmask-output" rows="8" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row">
        <button class="btn" id="promptmask-copy-masked" type="button">${copy.copyMasked}</button>
        <button class="btn ghost" id="promptmask-clear" type="button">${copy.clearMap}</button>
      </div>
    </div>
    <hr>
    <h3>${copy.step2Title}</h3>
    <div class="frow">
      <label class="fl" for="promptmask-reply">${copy.replyLabel}</label>
      <textarea id="promptmask-reply" rows="6" placeholder="${copy.replyPlaceholder}" spellcheck="false" autocomplete="off"></textarea>
    </div>
    <div class="btn-row">
      <button class="btn" id="promptmask-restore" type="button">${copy.restoreBtn}</button>
    </div>
    <div class="result" id="promptmask-restored-box" aria-live="polite">
      <div class="frow">
        <label class="fl" for="promptmask-restored">${copy.restoredLabel}</label>
        <textarea id="promptmask-restored" rows="6" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row">
        <button class="btn ghost" id="promptmask-copy-restored" type="button">${copy.copyRestored}</button>
      </div>
    </div>
    <div class="status" id="promptmask-status" role="status"></div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#promptmask-file')
  const inputEl = required<HTMLTextAreaElement>(root, '#promptmask-input')
  const termsEl = required<HTMLInputElement>(root, '#promptmask-terms')
  const optionsEl = required<HTMLElement>(root, '#promptmask-options')
  const optEmail = required<HTMLInputElement>(root, '#pm-email')
  const optIban = required<HTMLInputElement>(root, '#pm-iban')
  const optPhone = required<HTMLInputElement>(root, '#pm-phone')
  const optIp = required<HTMLInputElement>(root, '#pm-ip')
  const optCard = required<HTMLInputElement>(root, '#pm-card')
  const optSecret = required<HTMLInputElement>(root, '#pm-secret')
  const optVat = required<HTMLInputElement>(root, '#pm-vat')
  const resultBox = required<HTMLElement>(root, '#promptmask-result')
  const summaryEl = required<HTMLElement>(root, '#promptmask-summary')
  const outputEl = required<HTMLTextAreaElement>(root, '#promptmask-output')
  const copyMaskedBtn = required<HTMLButtonElement>(root, '#promptmask-copy-masked')
  const clearBtn = required<HTMLButtonElement>(root, '#promptmask-clear')
  const replyEl = required<HTMLTextAreaElement>(root, '#promptmask-reply')
  const restoreBtn = required<HTMLButtonElement>(root, '#promptmask-restore')
  const restoredBox = required<HTMLElement>(root, '#promptmask-restored-box')
  const restoredEl = required<HTMLTextAreaElement>(root, '#promptmask-restored')
  const copyRestoredBtn = required<HTMLButtonElement>(root, '#promptmask-copy-restored')
  const statusEl = required<HTMLElement>(root, '#promptmask-status')

  let sessionMappings: MaskMapping[] = []

  function currentOptions(): MaskOptions {
    return {
      email: optEmail.checked,
      iban: optIban.checked,
      phone: optPhone.checked,
      ip: optIp.checked,
      card: optCard.checked,
      secret: optSecret.checked,
      vat: optVat.checked,
      customTerms: termsEl.value,
    }
  }

  function runAnonymize(): void {
    const raw = inputEl.value
    if (!raw.trim()) {
      sessionMappings = []
      outputEl.value = ''
      summaryEl.textContent = ''
      resultBox.classList.remove('show')
      delete resultBox.dataset.resultReady
      if (replyEl.value.trim()) runRestore(false)
      return
    }

    const res = anonymizeText(raw, currentOptions())
    sessionMappings = res.mappings
    outputEl.value = res.maskedText
    resultBox.classList.add('show')
    resultBox.dataset.resultReady = 'true'

    const parts: string[] = []
    let total = 0
    for (const [type, count] of Object.entries(res.countsByType) as Array<[MaskEntityType, number]>) {
      if (count > 0) {
        total += count
        parts.push(`${categoryLabels[type]}: ${count}`)
      }
    }
    summaryEl.textContent = total > 0
      ? copy.summaryCount(total, res.mappings.length, parts.join(' · '))
      : copy.summaryEmpty

    if (replyEl.value.trim()) {
      runRestore(false)
    }
  }

  function runRestore(announce: boolean): void {
    const reply = replyEl.value
    if (!reply.trim()) {
      restoredEl.value = ''
      restoredBox.classList.remove('show')
      delete restoredBox.dataset.resultReady
      return
    }
    const res = restoreText(reply, sessionMappings)
    restoredEl.value = res.restoredText
    restoredBox.classList.add('show')
    restoredBox.dataset.resultReady = 'true'
    if (announce) {
      setStatus(statusEl, copy.restoredStatus(res.restoredCount), res.restoredCount === 0)
    }
  }

  async function copyValue(value: string, okMsg: string): Promise<void> {
    if (!value) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
        setStatus(statusEl, okMsg)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(statusEl, copy.copyError, true)
    }
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (!file) return
    try {
      inputEl.value = await file.text()
      setStatus(statusEl, '')
      runAnonymize()
    } catch {
      setStatus(statusEl, copy.fileError, true)
    }
  })

  inputEl.addEventListener('input', () => {
    setStatus(statusEl, '')
    runAnonymize()
  })
  termsEl.addEventListener('input', runAnonymize)
  optionsEl.addEventListener('change', runAnonymize)

  replyEl.addEventListener('input', () => {
    runRestore(false)
  })
  restoreBtn.addEventListener('click', () => {
    runRestore(true)
  })

  copyMaskedBtn.addEventListener('click', () => {
    void copyValue(outputEl.value, copy.copiedMasked)
  })
  copyRestoredBtn.addEventListener('click', () => {
    void copyValue(restoredEl.value, copy.copiedRestored)
  })

  clearBtn.addEventListener('click', () => {
    sessionMappings = []
    fileInput.value = ''
    inputEl.value = ''
    termsEl.value = ''
    outputEl.value = ''
    replyEl.value = ''
    restoredEl.value = ''
    summaryEl.textContent = ''
    resultBox.classList.remove('show')
    delete resultBox.dataset.resultReady
    restoredBox.classList.remove('show')
    delete restoredBox.dataset.resultReady
    setStatus(statusEl, copy.cleared)
  })

  return () => {
    sessionMappings = []
  }
}

export default { mount }

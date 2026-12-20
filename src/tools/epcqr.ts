import QRCode from 'qrcode'
import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import { canvasBlob } from '../utils/image'
import {
  EPC_MAX_REMITTANCE_LENGTH,
  type EpcErrorCode,
  buildEpcQrPayload,
  validateIban,
} from '../utils/epc-qr'

export function mount({ root, locale }: ToolContext): () => void {
  const en = locale === 'en'
  const copy = en ? {
    nameLabel: 'Recipient name (max. 70 chars)',
    namePlaceholder: 'e.g. Acme Studio GmbH',
    ibanLabel: 'IBAN',
    ibanPlaceholder: 'e.g. DE89 3704 0044 0532 0130 00',
    bicLabel: 'BIC / SWIFT (optional)',
    bicPlaceholder: 'e.g. COBADEFFXXX',
    amountLabel: 'Amount in EUR (optional)',
    amountPlaceholder: 'e.g. 49.90',
    remittanceLabel: 'Purpose / Reference (max. 140 chars)',
    remittancePlaceholder: 'e.g. Invoice 2026-0042',
    createBtn: 'Generate GiroCode',
    demoBtn: 'Load demo',
    savePng: 'Download PNG (512×512)',
    saveSvg: 'Download SVG',
    copyPayload: 'Copy EPC payload',
    payloadCopied: 'EPC069-12 payload copied.',
    copyFailed: 'Could not copy payload.',
    ibanEmpty: 'Enter a SEPA IBAN to validate (ISO 13616 MOD-97).',
    ibanValid: (formatted: string) => `✓ Valid IBAN (${formatted})`,
    ibanInvalidLength: (country: string, expected?: number) =>
      expected ? `✗ Invalid length for ${country} (expected ${expected} chars)` : '✗ Invalid IBAN length',
    ibanInvalidChecksum: '✗ Invalid IBAN checksum (MOD-97)',
    ibanInvalidFormat: '✗ Invalid IBAN format',
    captionTitle: 'SEPA GiroCode (EPC069-12)',
    qrAlt: 'SEPA GiroCode payment QR code',
    readyStatus: (bytes: number) => `GiroCode ready (${bytes} / 331 bytes). Scan with any European banking app.`,
    qrError: 'Could not render QR code.',
    errors: {
      MISSING_NAME: 'Please enter a recipient name.',
      NAME_TOO_LONG: 'Recipient name must be at most 70 characters.',
      INVALID_IBAN: 'Please enter a valid SEPA IBAN.',
      INVALID_BIC: 'BIC must be 8 or 11 characters (or left empty).',
      INVALID_AMOUNT: 'Amount must be between 0.01 and 999,999,999.99 EUR.',
      REFERENCE_TOO_LONG: 'Reference must be at most 35 characters.',
      REMITTANCE_TOO_LONG: 'Purpose must be at most 140 characters.',
      BOTH_REF_AND_REMITTANCE: 'Use either reference or purpose, not both.',
      PAYLOAD_TOO_LONG: 'Combined fields exceed the 331-byte EPC QR limit.',
    } satisfies Record<EpcErrorCode, string>,
  } : {
    nameLabel: 'Empfängername (max. 70 Zeichen)',
    namePlaceholder: 'z. B. Musterstudio GmbH',
    ibanLabel: 'IBAN',
    ibanPlaceholder: 'z. B. DE89 3704 0044 0532 0130 00',
    bicLabel: 'BIC / SWIFT (optional)',
    bicPlaceholder: 'z. B. COBADEFFXXX',
    amountLabel: 'Betrag in EUR (optional)',
    amountPlaceholder: 'z. B. 49,90',
    remittanceLabel: 'Verwendungszweck (max. 140 Zeichen)',
    remittancePlaceholder: 'z. B. Rechnung 2026-0042',
    createBtn: 'GiroCode erstellen',
    demoBtn: 'Demo laden',
    savePng: 'PNG laden (512×512)',
    saveSvg: 'SVG laden',
    copyPayload: 'EPC-Payload kopieren',
    payloadCopied: 'EPC069-12-Payload kopiert.',
    copyFailed: 'Kopieren fehlgeschlagen.',
    ibanEmpty: 'SEPA-IBAN eingeben für Live-Prüfung (ISO 13616 MOD-97).',
    ibanValid: (formatted: string) => `✓ Gültige IBAN (${formatted})`,
    ibanInvalidLength: (country: string, expected?: number) =>
      expected ? `✗ Falsche Länge für ${country} (erwartet: ${expected} Zeichen)` : '✗ Ungültige IBAN-Länge',
    ibanInvalidChecksum: '✗ Ungültige IBAN-Prüfziffer (MOD-97)',
    ibanInvalidFormat: '✗ Ungültiges IBAN-Format',
    captionTitle: 'SEPA-GiroCode (EPC069-12)',
    qrAlt: 'SEPA-GiroCode Zahlungs-QR-Code',
    readyStatus: (bytes: number) => `GiroCode bereit (${bytes} / 331 Bytes). Mit jeder Banking-App scanbar.`,
    qrError: 'QR-Code konnte nicht gerendert werden.',
    errors: {
      MISSING_NAME: 'Bitte einen Empfängernamen eingeben.',
      NAME_TOO_LONG: 'Empfängername darf maximal 70 Zeichen lang sein.',
      INVALID_IBAN: 'Bitte eine gültige SEPA-IBAN eingeben.',
      INVALID_BIC: 'BIC muss 8 oder 11 Zeichen haben (oder leer bleiben).',
      INVALID_AMOUNT: 'Betrag muss zwischen 0,01 und 999.999.999,99 EUR liegen.',
      REFERENCE_TOO_LONG: 'Referenz darf maximal 35 Zeichen lang sein.',
      REMITTANCE_TOO_LONG: 'Verwendungszweck darf maximal 140 Zeichen lang sein.',
      BOTH_REF_AND_REMITTANCE: 'Entweder Referenz oder Verwendungszweck angeben.',
      PAYLOAD_TOO_LONG: 'Gesamtlänge überschreitet das 331-Byte-EPC-Limit.',
    } satisfies Record<EpcErrorCode, string>,
  }

  setTrustedMarkup(root, `
    <div class="frow">
      <label class="fl" for="epc-name">${copy.nameLabel}</label>
      <input id="epc-name" type="text" maxlength="70" autocomplete="off">
    </div>
    <div class="frow">
      <label class="fl" for="epc-iban">${copy.ibanLabel}</label>
      <input id="epc-iban" type="text" autocomplete="off" spellcheck="false">
    </div>
    <div class="hint" id="epc-iban-badge" aria-live="polite">${copy.ibanEmpty}</div>
    <div class="row">
      <div class="frow">
        <label class="fl" for="epc-bic">${copy.bicLabel}</label>
        <input id="epc-bic" type="text" maxlength="11" autocomplete="off" spellcheck="false">
      </div>
      <div class="frow">
        <label class="fl" for="epc-amount">${copy.amountLabel}</label>
        <input id="epc-amount" type="text" inputmode="decimal" autocomplete="off">
      </div>
    </div>
    <div class="frow">
      <label class="fl" for="epc-remittance">${copy.remittanceLabel}</label>
      <input id="epc-remittance" type="text" maxlength="140" autocomplete="off">
    </div>
    <div class="hint" id="epc-remittance-count">0 / ${EPC_MAX_REMITTANCE_LENGTH}</div>
    <div class="btn-row">
      <button class="btn" id="epc-go" type="button">${copy.createBtn}</button>
      <button class="btn ghost" id="epc-demo" type="button">${copy.demoBtn}</button>
    </div>
    <div id="epc-output" aria-live="polite"></div>
    <div class="status" id="epc-status" role="status"></div>
  `)

  const nameInput = required<HTMLInputElement>(root, '#epc-name')
  const ibanInput = required<HTMLInputElement>(root, '#epc-iban')
  const ibanBadge = required<HTMLElement>(root, '#epc-iban-badge')
  const bicInput = required<HTMLInputElement>(root, '#epc-bic')
  const amountInput = required<HTMLInputElement>(root, '#epc-amount')
  const remittanceInput = required<HTMLInputElement>(root, '#epc-remittance')
  const remittanceCount = required<HTMLElement>(root, '#epc-remittance-count')
  const goBtn = required<HTMLButtonElement>(root, '#epc-go')
  const demoBtn = required<HTMLButtonElement>(root, '#epc-demo')
  const output = required<HTMLElement>(root, '#epc-output')
  const status = required<HTMLElement>(root, '#epc-status')

  nameInput.placeholder = copy.namePlaceholder
  ibanInput.placeholder = copy.ibanPlaceholder
  bicInput.placeholder = copy.bicPlaceholder
  amountInput.placeholder = copy.amountPlaceholder
  remittanceInput.placeholder = copy.remittancePlaceholder

  let renderToken = 0

  function clearOutput(): void {
    clearResultDownloads(output)
    output.replaceChildren()
    delete output.dataset.resultReady
  }

  function updateIbanBadge(): boolean {
    const raw = ibanInput.value.trim()
    if (!raw) {
      ibanBadge.textContent = copy.ibanEmpty
      ibanBadge.classList.remove('error')
      return false
    }
    const res = validateIban(raw)
    if (res.valid) {
      ibanBadge.textContent = copy.ibanValid(res.formatted)
      ibanBadge.classList.remove('error')
      return true
    }
    ibanBadge.classList.add('error')
    if (res.errorCode === 'LENGTH') {
      ibanBadge.textContent = copy.ibanInvalidLength(res.country, res.expectedLength)
    } else if (res.errorCode === 'CHECKSUM') {
      ibanBadge.textContent = copy.ibanInvalidChecksum
    } else {
      ibanBadge.textContent = copy.ibanInvalidFormat
    }
    return false
  }

  function updateRemittanceCounter(): void {
    remittanceCount.textContent = `${remittanceInput.value.length} / ${EPC_MAX_REMITTANCE_LENGTH}`
  }

  async function renderQr(showErrors: boolean): Promise<void> {
    const token = ++renderToken
    const built = buildEpcQrPayload({
      name: nameInput.value,
      iban: ibanInput.value,
      bic: bicInput.value,
      amountEur: amountInput.value,
      remittance: remittanceInput.value,
    })

    if (!built.ok) {
      clearOutput()
      if (showErrors) {
        setStatus(status, copy.errors[built.errorCode], true)
      } else {
        setStatus(status, '')
      }
      return
    }

    try {
      const canvas = document.createElement('canvas')
      await QRCode.toCanvas(canvas, built.payload, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#FFFFFF' },
      })
      if (token !== renderToken) return

      const pngBlob = await canvasBlob(canvas, 'image/png')
      const svgMarkup = await QRCode.toString(built.payload, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#FFFFFF' },
      })
      if (token !== renderToken) return

      const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' })
      canvas.setAttribute('aria-label', copy.qrAlt)

      clearOutput()

      const card = document.createElement('div')
      card.className = 'card'

      const caption = document.createElement('div')
      caption.className = 'hint'
      const summaryParts = [copy.captionTitle, nameInput.value.trim(), built.formattedIban]
      if (built.formattedAmount) summaryParts.push(built.formattedAmount)
      caption.textContent = summaryParts.join(' · ')

      card.append(canvas, caption)

      const copyBtn = document.createElement('button')
      copyBtn.type = 'button'
      copyBtn.className = 'btn ghost'
      copyBtn.textContent = copy.copyPayload
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(built.payload)
          setStatus(status, copy.payloadCopied)
        } catch {
          setStatus(status, copy.copyFailed, true)
        }
      })

      const actions = document.createElement('div')
      actions.className = 'btn-row'
      actions.append(
        createResultDownload(output, pngBlob, 'girocode.png', { label: copy.savePng, index: 0 }),
        createResultDownload(output, svgBlob, 'girocode.svg', { label: copy.saveSvg, className: 'btn ghost', index: 1 }),
        copyBtn,
      )

      output.append(card, actions)
      output.dataset.resultReady = 'true'
      setStatus(status, copy.readyStatus(built.byteLength))
    } catch {
      if (token !== renderToken) return
      clearOutput()
      setStatus(status, copy.qrError, true)
    }
  }

  ibanInput.addEventListener('input', () => {
    updateIbanBadge()
    void renderQr(false)
  })
  nameInput.addEventListener('input', () => { void renderQr(false) })
  bicInput.addEventListener('input', () => { void renderQr(false) })
  amountInput.addEventListener('input', () => { void renderQr(false) })
  remittanceInput.addEventListener('input', () => {
    updateRemittanceCounter()
    void renderQr(false)
  })

  goBtn.addEventListener('click', () => {
    updateIbanBadge()
    void renderQr(true)
  })

  demoBtn.addEventListener('click', () => {
    nameInput.value = en ? 'Acme Studio GmbH' : 'Musterstudio GmbH'
    ibanInput.value = 'DE89 3704 0044 0532 0130 00'
    bicInput.value = 'COBADEFFXXX'
    amountInput.value = '49.90'
    remittanceInput.value = en ? 'Invoice 2026-0042' : 'Rechnung 2026-0042'
    updateIbanBadge()
    updateRemittanceCounter()
    void renderQr(true)
  })

  return () => {
    renderToken++
    clearOutput()
  }
}

export default { mount }

import QRCode from 'qrcode'
import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import { canvasBlob } from '../utils/image'

const MAX_QR_UTF8_BYTES = 2_048

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    content: 'Content',
    wifi: 'Wi-Fi',
    textLabel: 'Link or text',
    ssid: 'Wi-Fi network name (SSID)',
    security: 'Security',
    wpa: 'WPA / WPA2 / WPA3',
    open: 'Open (no password)',
    password: 'Password',
    showPassword: 'Show password',
    hiddenNet: 'Hidden network',
    size: 'PNG size',
    create: 'Create',
    savePng: 'Save as PNG',
    saveSvg: 'Save as SVG',
    missingSsid: 'Please enter the Wi-Fi network name.',
    missingText: 'Please enter a link or text.',
    tooLong: `Input exceeds the safe QR payload limit (${MAX_QR_UTF8_BYTES} UTF-8 bytes).`,
    failed: 'Error: The QR code could not be created.',
    alt: 'Generated QR code',
  } : {
    content: 'Inhalt',
    wifi: 'WLAN',
    textLabel: 'Link oder Text',
    ssid: 'WLAN-Name (SSID)',
    security: 'Verschlüsselung',
    wpa: 'WPA / WPA2 / WPA3',
    open: 'Offen (ohne Passwort)',
    password: 'Passwort',
    showPassword: 'Passwort anzeigen',
    hiddenNet: 'Verstecktes Netzwerk',
    size: 'PNG-Größe',
    create: 'Erstellen',
    savePng: 'Als PNG sichern',
    saveSvg: 'Als SVG sichern',
    missingSsid: 'Bitte WLAN-Namen eingeben.',
    missingText: 'Bitte Link oder Text eingeben.',
    tooLong: `Eingabe überschreitet die sichere QR-Grenze (${MAX_QR_UTF8_BYTES} UTF-8-Bytes).`,
    failed: 'Fehler: QR-Code konnte nicht erstellt werden.',
    alt: 'Erstellter QR-Code',
  }

  setTrustedMarkup(root, `
    <div class="row">
      <label class="lbl" for="qr-mode">${copy.content}</label>
      <select id="qr-mode"><option value="text"${params.mode === 'wifi' ? '' : ' selected'}>Link / Text</option><option value="wifi"${params.mode === 'wifi' ? ' selected' : ''}>${copy.wifi}</option></select>
      <label class="lbl" for="qr-size">${copy.size}</label>
      <select id="qr-size">
        <option value="280">280 × 280 px</option>
        <option value="512" selected>512 × 512 px</option>
        <option value="1024">1024 × 1024 px</option>
      </select>
    </div>
    <div class="frow" id="qr-text-row"${params.mode === 'wifi' ? ' hidden' : ''}><label class="fl" for="qr-text">${copy.textLabel}</label><input id="qr-text" type="text" placeholder="https://…" autocomplete="off"></div>
    <div id="qr-wifi-rows"${params.mode === 'wifi' ? '' : ' hidden'}>
      <div class="frow"><label class="fl" for="qr-ssid">${copy.ssid}</label><input id="qr-ssid" type="text" autocomplete="off"></div>
      <div class="frow">
        <label class="fl" for="qr-security">${copy.security}</label>
        <select id="qr-security">
          <option value="WPA" selected>${copy.wpa}</option>
          <option value="nopass">${copy.open}</option>
        </select>
      </div>
      <div class="frow" id="qr-password-row">
        <label class="fl" for="qr-password">${copy.password}</label>
        <input id="qr-password" type="password" autocomplete="off" spellcheck="false">
      </div>
      <div class="row">
        <label class="check-label" id="qr-show-wrap" for="qr-show-password"><input id="qr-show-password" type="checkbox"> ${copy.showPassword}</label>
        <label class="check-label" for="qr-hidden"><input id="qr-hidden" type="checkbox"> ${copy.hiddenNet}</label>
      </div>
    </div>
    <div class="btn-row"><button class="btn" id="qr-go" type="button">${copy.create}</button></div>
    <div id="qr-output" aria-live="polite"></div>
    <div class="status" id="qr-status" role="status"></div>
  `)
  const mode = required<HTMLSelectElement>(root, '#qr-mode')
  const sizeSelect = required<HTMLSelectElement>(root, '#qr-size')
  const textRow = required<HTMLElement>(root, '#qr-text-row')
  const wifiRows = required<HTMLElement>(root, '#qr-wifi-rows')
  const text = required<HTMLInputElement>(root, '#qr-text')
  const ssid = required<HTMLInputElement>(root, '#qr-ssid')
  const security = required<HTMLSelectElement>(root, '#qr-security')
  const passwordRow = required<HTMLElement>(root, '#qr-password-row')
  const showWrap = required<HTMLElement>(root, '#qr-show-wrap')
  const password = required<HTMLInputElement>(root, '#qr-password')
  const showPassword = required<HTMLInputElement>(root, '#qr-show-password')
  const hiddenNet = required<HTMLInputElement>(root, '#qr-hidden')
  const createButton = required<HTMLButtonElement>(root, '#qr-go')
  const output = required<HTMLElement>(root, '#qr-output')
  const status = required<HTMLElement>(root, '#qr-status')

  function clearOutput(): void {
    clearResultDownloads(output)
    output.replaceChildren()
    delete output.dataset.resultReady
  }

  function syncSecurityUi(): void {
    const open = security.value === 'nopass'
    passwordRow.hidden = open
    showWrap.hidden = open
    password.disabled = open
  }

  mode.addEventListener('change', () => {
    const wifi = mode.value === 'wifi'
    textRow.hidden = wifi
    wifiRows.hidden = !wifi
  })
  security.addEventListener('change', syncSecurityUi)
  showPassword.addEventListener('change', () => {
    password.type = showPassword.checked ? 'text' : 'password'
  })

  createButton.addEventListener('click', async () => {
    setStatus(status, '')
    clearOutput()
    let content = ''
    if (mode.value === 'wifi') {
      if (!ssid.value) {
        setStatus(status, copy.missingSsid, true)
        return
      }
      const sec = security.value === 'nopass' ? 'nopass' : 'WPA'
      const passPart = sec === 'nopass' ? '' : `P:${wifiEscape(password.value)};`
      const hiddenPart = hiddenNet.checked ? 'H:true;' : ''
      content = `WIFI:T:${sec};S:${wifiEscape(ssid.value)};${passPart}${hiddenPart};`
    } else {
      if (!text.value) {
        setStatus(status, copy.missingText, true)
        return
      }
      content = text.value
    }
    if (new TextEncoder().encode(content).byteLength > MAX_QR_UTF8_BYTES) {
      setStatus(status, copy.tooLong, true)
      return
    }
    try {
      const width = Number.parseInt(sizeSelect.value, 10) || 512
      const canvas = document.createElement('canvas')
      await QRCode.toCanvas(canvas, content, { width, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#FFFFFF' } })
      const blob = await canvasBlob(canvas, 'image/png')
      const svgMarkup = await QRCode.toString(content, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#FFFFFF' } })
      const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' })
      canvas.setAttribute('aria-label', copy.alt)
      const actions = document.createElement('div')
      actions.className = 'btn-row'
      actions.append(
        createResultDownload(output, blob, 'qr-code.png', { label: copy.savePng, index: 0 }),
        createResultDownload(output, svgBlob, 'qr-code.svg', { label: copy.saveSvg, className: 'btn ghost', index: 1 }),
      )
      output.append(canvas, actions)
      output.dataset.resultReady = 'true'
    } catch {
      setStatus(status, copy.failed, true)
    }
  })

  syncSecurityUi()
  return () => {
    password.value = ''
    clearOutput()
  }
}

function wifiEscape(value: string): string {
  return value.replace(/([\\;,:\"])/g, '\\$1')
}

import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { decodeUtf8Base64, encodeUtf8Base64, inspectJwt, parseUrlQueryEntries, verifyJwtHmac } from '../utils/jwt-base64'

type Mode = 'jwt' | 'base64' | 'url'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const initialMode: Mode = params.mode === 'base64' || params.mode === 'url' ? params.mode : 'jwt'
  const copy = english ? {
    mode: 'Tool',
    jwtTab: 'JWT Inspector',
    base64Tab: 'Base64 / Base64URL',
    urlTab: 'URL Encode / Decode',
    jwtInput: 'JWT token (never sent anywhere)',
    jwtSecret: 'Optional HMAC secret (HS256 / HS384 / HS512)',
    verify: 'Verify signature',
    header: 'Header',
    payload: 'Payload',
    claims: 'Timestamps',
    active: 'Token is not expired',
    expired: 'Token is expired',
    sigValid: 'HMAC signature matches.',
    sigInvalid: 'HMAC signature does NOT match.',
    b64Input: 'Text or Base64 input',
    urlSafe: 'URL-safe Base64URL (no +, /, =)',
    encode: 'Encode',
    decode: 'Decode',
    swap: 'Use output as input',
    urlInput: 'Text or URL',
    output: 'Output',
    queryParams: 'Parsed query parameters',
    copy: 'Copy',
    copied: 'Copied to clipboard.',
    copyError: 'Could not copy.',
    note: '100% local in this browser. Never paste production JWTs or secrets into cloud websites.',
  } : {
    mode: 'Modus',
    jwtTab: 'JWT-Inspektor',
    base64Tab: 'Base64 / Base64URL',
    urlTab: 'URL kodieren / dekodieren',
    jwtInput: 'JWT-Token (verlässt niemals dein Gerät)',
    jwtSecret: 'Optionales HMAC-Secret (HS256 / HS384 / HS512)',
    verify: 'Signatur prüfen',
    header: 'Header',
    payload: 'Payload',
    claims: 'Zeitstempel',
    active: 'Token ist nicht abgelaufen',
    expired: 'Token ist abgelaufen',
    sigValid: 'HMAC-Signatur stimmt überein.',
    sigInvalid: 'HMAC-Signatur stimmt NICHT überein.',
    b64Input: 'Text oder Base64-Eingabe',
    urlSafe: 'URL-sicheres Base64URL (ohne +, /, =)',
    encode: 'Kodieren',
    decode: 'Dekodieren',
    swap: 'Ausgabe als Eingabe übernehmen',
    urlInput: 'Text oder URL',
    output: 'Ausgabe',
    queryParams: 'Erkannte Query-Parameter',
    copy: 'Kopieren',
    copied: 'In die Zwischenablage kopiert.',
    copyError: 'Kopieren fehlgeschlagen.',
    note: '100 % lokal in diesem Browser. Produktions-JWTs und Secrets gehören nie in Cloud-Tools.',
  }

  setTrustedMarkup(root, `
    <div class="frow">
      <label class="fl" for="jwtbase64-mode">${copy.mode}</label>
      <select id="jwtbase64-mode">
        <option value="jwt"${initialMode === 'jwt' ? ' selected' : ''}>${copy.jwtTab}</option>
        <option value="base64"${initialMode === 'base64' ? ' selected' : ''}>${copy.base64Tab}</option>
        <option value="url"${initialMode === 'url' ? ' selected' : ''}>${copy.urlTab}</option>
      </select>
    </div>

    <section id="jwtbase64-jwt-pane">
      <div class="frow">
        <label class="fl" for="jwt-input">${copy.jwtInput}</label>
        <textarea id="jwt-input" rows="5" placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." spellcheck="false" autocomplete="off"></textarea>
      </div>
      <div class="frow">
        <label class="fl" for="jwt-secret">${copy.jwtSecret}</label>
        <input id="jwt-secret" type="password" autocomplete="off" spellcheck="false">
      </div>
      <div class="btn-row"><button class="btn ghost small" id="jwt-verify" type="button">${copy.verify}</button></div>
      <div class="result" id="jwt-result" aria-live="polite">
        <div class="rd" id="jwt-summary"></div>
        <div id="jwt-timestamps"></div>
        <div class="frow"><label class="fl" for="jwt-header">${copy.header}</label><textarea id="jwt-header" rows="5" readonly spellcheck="false"></textarea></div>
        <div class="frow"><label class="fl" for="jwt-payload">${copy.payload}</label><textarea id="jwt-payload" rows="8" readonly spellcheck="false"></textarea></div>
        <div class="btn-row"><button class="btn ghost small" id="jwt-copy-payload" type="button">${copy.copy} Payload</button></div>
      </div>
    </section>

    <section id="jwtbase64-b64-pane" hidden>
      <div class="frow"><label class="fl" for="b64-input">${copy.b64Input}</label><textarea id="b64-input" rows="6" spellcheck="false" autocomplete="off"></textarea></div>
      <label class="check-label" for="b64-urlsafe"><input id="b64-urlsafe" type="checkbox"> ${copy.urlSafe}</label>
      <div class="btn-row">
        <button class="btn" id="b64-encode" type="button">${copy.encode}</button>
        <button class="btn ghost" id="b64-decode" type="button">${copy.decode}</button>
        <button class="btn ghost" id="b64-swap" type="button">⇄ ${copy.swap}</button>
      </div>
      <div class="result" id="b64-result" aria-live="polite">
        <div class="frow"><label class="fl" for="b64-output">${copy.output}</label><textarea id="b64-output" rows="6" readonly spellcheck="false"></textarea></div>
        <div class="btn-row"><button class="btn ghost small" id="b64-copy" type="button">${copy.copy}</button></div>
      </div>
    </section>

    <section id="jwtbase64-url-pane" hidden>
      <div class="frow"><label class="fl" for="url-input">${copy.urlInput}</label><textarea id="url-input" rows="5" spellcheck="false" autocomplete="off"></textarea></div>
      <div class="btn-row">
        <button class="btn" id="url-encode" type="button">${copy.encode}</button>
        <button class="btn ghost" id="url-decode" type="button">${copy.decode}</button>
      </div>
      <div class="result" id="url-result" aria-live="polite">
        <div class="frow"><label class="fl" for="url-output">${copy.output}</label><textarea id="url-output" rows="5" readonly spellcheck="false"></textarea></div>
        <div id="url-params"></div>
        <div class="btn-row"><button class="btn ghost small" id="url-copy" type="button">${copy.copy}</button></div>
      </div>
    </section>

    <p class="license-note">${copy.note}</p>
    <div class="status" id="jwtbase64-status" role="status"></div>
  `)

  const modeSelect = required<HTMLSelectElement>(root, '#jwtbase64-mode')
  const jwtPane = required<HTMLElement>(root, '#jwtbase64-jwt-pane')
  const b64Pane = required<HTMLElement>(root, '#jwtbase64-b64-pane')
  const urlPane = required<HTMLElement>(root, '#jwtbase64-url-pane')
  const status = required<HTMLElement>(root, '#jwtbase64-status')

  const jwtInput = required<HTMLTextAreaElement>(root, '#jwt-input')
  const jwtSecret = required<HTMLInputElement>(root, '#jwt-secret')
  const jwtVerifyBtn = required<HTMLButtonElement>(root, '#jwt-verify')
  const jwtResult = required<HTMLElement>(root, '#jwt-result')
  const jwtSummary = required<HTMLElement>(root, '#jwt-summary')
  const jwtTimestamps = required<HTMLElement>(root, '#jwt-timestamps')
  const jwtHeader = required<HTMLTextAreaElement>(root, '#jwt-header')
  const jwtPayload = required<HTMLTextAreaElement>(root, '#jwt-payload')
  const jwtCopyPayload = required<HTMLButtonElement>(root, '#jwt-copy-payload')

  const b64Input = required<HTMLTextAreaElement>(root, '#b64-input')
  const b64UrlSafe = required<HTMLInputElement>(root, '#b64-urlsafe')
  const b64Encode = required<HTMLButtonElement>(root, '#b64-encode')
  const b64Decode = required<HTMLButtonElement>(root, '#b64-decode')
  const b64Swap = required<HTMLButtonElement>(root, '#b64-swap')
  const b64Result = required<HTMLElement>(root, '#b64-result')
  const b64Output = required<HTMLTextAreaElement>(root, '#b64-output')
  const b64Copy = required<HTMLButtonElement>(root, '#b64-copy')

  const urlInput = required<HTMLTextAreaElement>(root, '#url-input')
  const urlEncode = required<HTMLButtonElement>(root, '#url-encode')
  const urlDecode = required<HTMLButtonElement>(root, '#url-decode')
  const urlResult = required<HTMLElement>(root, '#url-result')
  const urlOutput = required<HTMLTextAreaElement>(root, '#url-output')
  const urlParams = required<HTMLElement>(root, '#url-params')
  const urlCopy = required<HTMLButtonElement>(root, '#url-copy')

  function syncMode(): void {
    const mode = modeSelect.value as Mode
    jwtPane.hidden = mode !== 'jwt'
    b64Pane.hidden = mode !== 'base64'
    urlPane.hidden = mode !== 'url'
    setStatus(status, '')
  }

  function decodeJwtLive(): void {
    setStatus(status, '')
    jwtTimestamps.replaceChildren()
    if (!jwtInput.value.trim()) {
      jwtResult.classList.remove('show')
      delete jwtResult.dataset.resultReady
      return
    }
    try {
      const decoded = inspectJwt(jwtInput.value)
      jwtHeader.value = JSON.stringify(decoded.header, null, 2)
      jwtPayload.value = JSON.stringify(decoded.payload, null, 2)
      const expText = decoded.expired === null ? '' : ` · ${decoded.expired ? copy.expired : copy.active}`
      jwtSummary.textContent = `alg: ${decoded.algorithm}${expText}`
      for (const ts of decoded.timestamps) {
        const row = document.createElement('div')
        row.className = 'kv'
        const b = document.createElement('b')
        b.textContent = ts.claim
        const span = document.createElement('span')
        span.textContent = `${new Date(ts.unix * 1000).toLocaleString(locale)} (${ts.iso})`
        row.append(b, span)
        jwtTimestamps.appendChild(row)
      }
      jwtResult.classList.add('show')
      jwtResult.dataset.resultReady = 'true'
    } catch (error) {
      jwtResult.classList.remove('show')
      delete jwtResult.dataset.resultReady
      setStatus(status, error instanceof Error ? error.message : 'Invalid JWT.', true)
    }
  }

  jwtInput.addEventListener('input', decodeJwtLive)
  jwtVerifyBtn.addEventListener('click', async () => {
    try {
      const decoded = inspectJwt(jwtInput.value)
      const ok = await verifyJwtHmac(decoded, jwtSecret.value)
      setStatus(status, ok ? copy.sigValid : copy.sigInvalid, !ok)
    } catch (error) {
      setStatus(status, error instanceof Error ? error.message : 'Verification failed.', true)
    }
  })

  b64Encode.addEventListener('click', () => {
    try {
      b64Output.value = encodeUtf8Base64(b64Input.value, b64UrlSafe.checked)
      b64Result.classList.add('show')
      b64Result.dataset.resultReady = 'true'
      setStatus(status, '')
    } catch (error) {
      setStatus(status, error instanceof Error ? error.message : 'Encode failed.', true)
    }
  })
  b64Decode.addEventListener('click', () => {
    try {
      b64Output.value = decodeUtf8Base64(b64Input.value)
      b64Result.classList.add('show')
      b64Result.dataset.resultReady = 'true'
      setStatus(status, '')
    } catch (error) {
      setStatus(status, error instanceof Error ? error.message : 'Decode failed.', true)
    }
  })
  b64Swap.addEventListener('click', () => {
    if (!b64Output.value) return
    b64Input.value = b64Output.value
    b64Output.value = ''
    b64Result.classList.remove('show')
  })

  const renderUrlParams = (raw: string): void => {
    urlParams.replaceChildren()
    const entries = parseUrlQueryEntries(raw)
    if (!entries.length) return
    const heading = document.createElement('p')
    heading.className = 'lbl'
    heading.textContent = copy.queryParams
    urlParams.appendChild(heading)
    for (const [k, v] of entries) {
      const row = document.createElement('div')
      row.className = 'kv'
      const b = document.createElement('b')
      b.textContent = k
      const s = document.createElement('span')
      s.textContent = v
      row.append(b, s)
      urlParams.appendChild(row)
    }
  }

  urlEncode.addEventListener('click', () => {
    urlOutput.value = encodeURIComponent(urlInput.value)
    renderUrlParams(urlInput.value)
    urlResult.classList.add('show')
    urlResult.dataset.resultReady = 'true'
    setStatus(status, '')
  })
  urlDecode.addEventListener('click', () => {
    try {
      const decoded = decodeURIComponent(urlInput.value)
      urlOutput.value = decoded
      renderUrlParams(decoded)
      urlResult.classList.add('show')
      urlResult.dataset.resultReady = 'true'
      setStatus(status, '')
    } catch {
      setStatus(status, english ? 'Invalid percent-encoded URL sequence.' : 'Ungültige URL-Kodierung.', true)
    }
  })

  const copyValue = async (text: string): Promise<void> => {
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
  }
  jwtCopyPayload.addEventListener('click', () => { void copyValue(jwtPayload.value) })
  b64Copy.addEventListener('click', () => { void copyValue(b64Output.value) })
  urlCopy.addEventListener('click', () => { void copyValue(urlOutput.value) })

  modeSelect.addEventListener('change', syncMode)
  syncMode()

  return () => {
    jwtSecret.value = ''
    jwtInput.value = ''
  }
}

export default { mount }

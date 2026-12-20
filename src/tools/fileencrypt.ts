import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import {
  clearResultDownloads,
  createResultDownload,
  fmtKB,
  sanitizeDownloadFilename,
} from '../utils/files'
import {
  FileEncryptError,
  MAX_ENCRYPT_FILE_BYTES,
  TEXT_ARMOR_PREFIX,
  decryptBytes,
  decryptText,
  encryptBytes,
  encryptText,
  evaluatePasswordStrength,
  generateStrongPassword,
} from '../utils/file-encrypt'

export function mount({ root, locale, params }: ToolContext): () => void {
  const en = locale === 'en'
  const copy = en ? {
    modeLabel: 'Mode',
    modeFile: 'File Vault (.without)',
    modeText: 'Secret Message (WhatsApp / Email)',
    fileLabel: 'Choose a file (max. 100 MiB)',
    fileHint: 'Any file to encrypt, or a .without file to decrypt.',
    fileSelected: (name: string, size: string) => `Selected: ${name} (${size})`,
    textLabel: 'Message or encrypted text',
    textPlaceholder: `Enter a secret message to encrypt, or paste a ${TEXT_ARMOR_PREFIX}… block to decrypt.`,
    passwordLabel: 'Password',
    passwordPlaceholder: 'Enter or generate a strong password',
    showPassword: 'Show',
    hidePassword: 'Hide',
    generatePassword: 'Generate strong password',
    copyPassword: 'Copy password',
    passwordCopied: 'Password copied to clipboard.',
    copyFailed: 'Could not copy to clipboard.',
    strengthPrefix: 'Strength:',
    strength: {
      empty: '—',
      weak: 'Weak (use at least 12 characters)',
      fair: 'Fair',
      good: 'Good',
      strong: 'Strong',
    },
    encryptFileBtn: 'Encrypt file (.without)',
    decryptFileBtn: 'Decrypt .without file',
    encryptTextBtn: 'Encrypt message',
    decryptTextBtn: 'Decrypt message',
    downloadEncrypted: 'Download encrypted .without file',
    downloadDecrypted: (name: string) => `Download ${name}`,
    copyResult: 'Copy result',
    resultCopied: 'Result copied to clipboard.',
    resultLabel: 'Result',
    missingFile: 'Please choose a file first.',
    missingText: 'Please enter text first.',
    missingPassword: 'Please enter a password.',
    tooLarge: 'File exceeds the 100 MiB browser limit.',
    wrongPassword: 'Decryption failed: wrong password or corrupted file.',
    invalidFormat: 'Invalid format. Please select a valid .without file or encrypted message.',
    unsupportedCrypto: 'WebCrypto (AES-256-GCM) is not available in this browser.',
    genericError: 'Local encryption/decryption failed.',
    workingEncrypt: 'Encrypting locally with AES-256-GCM (PBKDF2-SHA256, 600,000 iterations) …',
    workingDecrypt: 'Decrypting locally with AES-256-GCM …',
    doneEncryptFile: (name: string, size: string) => `Encrypted: ${name} (${size}). Original filename & type are encrypted inside.`,
    doneDecryptFile: (name: string, size: string) => `Decrypted: ${name} (${size}).`,
    doneEncryptText: 'Message encrypted. Safe to paste into WhatsApp, Signal, or Email.',
    doneDecryptText: 'Message decrypted locally.',
    note: 'Zero-knowledge AES-256-GCM (PBKDF2-SHA256, 600,000 iterations, authenticated header) with an optional 32-char (~193-bit) generated password. Everything runs 100% locally in your browser. Lost passwords cannot be recovered.',
  } : {
    modeLabel: 'Modus',
    modeFile: 'Datei-Tresor (.without)',
    modeText: 'Geheime Nachricht (WhatsApp / E-Mail)',
    fileLabel: 'Datei auswählen (max. 100 MiB)',
    fileHint: 'Beliebige Datei zum Verschlüsseln oder eine .without-Datei zum Entschlüsseln.',
    fileSelected: (name: string, size: string) => `Ausgewählt: ${name} (${size})`,
    textLabel: 'Nachricht oder verschlüsselter Text',
    textPlaceholder: `Geheime Nachricht eingeben oder ${TEXT_ARMOR_PREFIX}… zum Entschlüsseln einfügen.`,
    passwordLabel: 'Passwort',
    passwordPlaceholder: 'Starkes Passwort eingeben oder erzeugen',
    showPassword: 'Anzeigen',
    hidePassword: 'Verbergen',
    generatePassword: 'Starkes Passwort erzeugen',
    copyPassword: 'Passwort kopieren',
    passwordCopied: 'Passwort in die Zwischenablage kopiert.',
    copyFailed: 'Kopieren in die Zwischenablage fehlgeschlagen.',
    strengthPrefix: 'Stärke:',
    strength: {
      empty: '—',
      weak: 'Schwach (mind. 12 Zeichen empfohlen)',
      fair: 'Mittel',
      good: 'Gut',
      strong: 'Stark',
    },
    encryptFileBtn: 'Datei verschlüsseln (.without)',
    decryptFileBtn: 'Datei entschlüsseln (.without)',
    encryptTextBtn: 'Nachricht verschlüsseln',
    decryptTextBtn: 'Nachricht entschlüsseln',
    downloadEncrypted: 'Verschlüsselte .without-Datei laden',
    downloadDecrypted: (name: string) => `${name} herunterladen`,
    copyResult: 'Ergebnis kopieren',
    resultCopied: 'Ergebnis in die Zwischenablage kopiert.',
    resultLabel: 'Ergebnis',
    missingFile: 'Bitte zuerst eine Datei auswählen.',
    missingText: 'Bitte zuerst einen Text eingeben.',
    missingPassword: 'Bitte ein Passwort eingeben.',
    tooLarge: 'Die Datei überschreitet das Browser-Limit von 100 MiB.',
    wrongPassword: 'Entschlüsselung fehlgeschlagen: falsches Passwort oder beschädigte Datei.',
    invalidFormat: 'Ungültiges Format. Bitte eine gültige .without-Datei oder verschlüsselte Nachricht wählen.',
    unsupportedCrypto: 'WebCrypto (AES-256-GCM) ist in diesem Browser nicht verfügbar.',
    genericError: 'Lokale Ver-/Entschlüsselung fehlgeschlagen.',
    workingEncrypt: 'Verschlüssele lokal mit AES-256-GCM (PBKDF2-SHA256, 600.000 Iterationen) …',
    workingDecrypt: 'Entschlüssele lokal mit AES-256-GCM …',
    doneEncryptFile: (name: string, size: string) => `Verschlüsselt: ${name} (${size}). Original-Dateiname und -Typ sind mitverschlüsselt.`,
    doneDecryptFile: (name: string, size: string) => `Entschlüsselt: ${name} (${size}).`,
    doneEncryptText: 'Nachricht verschlüsselt. Sicher zum Teilen über WhatsApp oder E-Mail.',
    doneDecryptText: 'Nachricht lokal entschlüsselt.',
    note: 'Zero-Knowledge AES-256-GCM (PBKDF2-SHA256, 600.000 Iterationen, authentifizierter Header) mit optionalem 32-Zeichen-(~193-Bit)-Passwortgenerator. Alles läuft 100 % lokal im Browser. Verlorene Passwörter können nicht wiederhergestellt werden.',
  }

  const initialTextMode = params.mode === 'text'

  setTrustedMarkup(root, `
    <div class="row">
      <label class="lbl" for="fe-mode">${copy.modeLabel}</label>
      <select id="fe-mode">
        <option value="file"${initialTextMode ? '' : ' selected'}>${copy.modeFile}</option>
        <option value="text"${initialTextMode ? ' selected' : ''}>${copy.modeText}</option>
      </select>
    </div>

    <div id="fe-file-section"${initialTextMode ? ' hidden' : ''}>
      <div class="frow">
        <label class="fl" for="fe-file">${copy.fileLabel}</label>
        <input id="fe-file" type="file">
      </div>
      <div class="hint" id="fe-file-info">${copy.fileHint}</div>
    </div>

    <div id="fe-text-section"${initialTextMode ? '' : ' hidden'}>
      <div class="frow">
        <label class="fl" for="fe-text">${copy.textLabel}</label>
        <textarea id="fe-text" rows="5" spellcheck="false"></textarea>
      </div>
    </div>

    <div class="frow">
      <label class="fl" for="fe-password">${copy.passwordLabel}</label>
      <input id="fe-password" type="password" autocomplete="new-password" spellcheck="false">
    </div>
    <div class="btn-row">
      <button class="btn ghost" id="fe-toggle-pw" type="button">${copy.showPassword}</button>
      <button class="btn ghost" id="fe-gen-pw" type="button">${copy.generatePassword}</button>
      <button class="btn ghost" id="fe-copy-pw" type="button">${copy.copyPassword}</button>
    </div>
    <div class="hint" id="fe-strength" aria-live="polite"></div>

    <div class="btn-row" id="fe-file-actions"${initialTextMode ? ' hidden' : ''}>
      <button class="btn" id="fe-encrypt-file" type="button">${copy.encryptFileBtn}</button>
      <button class="btn ghost" id="fe-decrypt-file" type="button">${copy.decryptFileBtn}</button>
    </div>

    <div class="btn-row" id="fe-text-actions"${initialTextMode ? '' : ' hidden'}>
      <button class="btn" id="fe-encrypt-text" type="button">${copy.encryptTextBtn}</button>
      <button class="btn ghost" id="fe-decrypt-text" type="button">${copy.decryptTextBtn}</button>
    </div>

    <div id="fe-output" aria-live="polite"></div>
    <div class="status" id="fe-status" role="status"></div>
    <p class="hint">${copy.note}</p>
  `)

  const modeSelect = required<HTMLSelectElement>(root, '#fe-mode')
  const fileSection = required<HTMLElement>(root, '#fe-file-section')
  const textSection = required<HTMLElement>(root, '#fe-text-section')
  const fileInput = required<HTMLInputElement>(root, '#fe-file')
  const fileInfo = required<HTMLElement>(root, '#fe-file-info')
  const textInput = required<HTMLTextAreaElement>(root, '#fe-text')
  const passwordInput = required<HTMLInputElement>(root, '#fe-password')
  const togglePwBtn = required<HTMLButtonElement>(root, '#fe-toggle-pw')
  const genPwBtn = required<HTMLButtonElement>(root, '#fe-gen-pw')
  const copyPwBtn = required<HTMLButtonElement>(root, '#fe-copy-pw')
  const strengthEl = required<HTMLElement>(root, '#fe-strength')
  const fileActions = required<HTMLElement>(root, '#fe-file-actions')
  const textActions = required<HTMLElement>(root, '#fe-text-actions')
  const encryptFileBtn = required<HTMLButtonElement>(root, '#fe-encrypt-file')
  const decryptFileBtn = required<HTMLButtonElement>(root, '#fe-decrypt-file')
  const encryptTextBtn = required<HTMLButtonElement>(root, '#fe-encrypt-text')
  const decryptTextBtn = required<HTMLButtonElement>(root, '#fe-decrypt-text')
  const output = required<HTMLElement>(root, '#fe-output')
  const status = required<HTMLElement>(root, '#fe-status')

  textInput.placeholder = copy.textPlaceholder
  passwordInput.placeholder = copy.passwordPlaceholder

  let selectedFile: File | null = null

  function clearOutput(): void {
    clearResultDownloads(output)
    output.replaceChildren()
    delete output.dataset.resultReady
  }

  function updateStrength(): void {
    const info = evaluatePasswordStrength(passwordInput.value)
    strengthEl.textContent = `${copy.strengthPrefix} ${copy.strength[info.level]}`
  }

  function formatError(err: unknown): string {
    if (err instanceof FileEncryptError) {
      switch (err.code) {
        case 'EMPTY_PASSWORD':
          return copy.missingPassword
        case 'TOO_LARGE':
          return copy.tooLarge
        case 'WRONG_PASSWORD':
          return copy.wrongPassword
        case 'INVALID_FORMAT':
          return copy.invalidFormat
        case 'UNSUPPORTED_CRYPTO':
          return copy.unsupportedCrypto
      }
    }
    return copy.genericError
  }

  modeSelect.addEventListener('change', () => {
    const isText = modeSelect.value === 'text'
    fileSection.hidden = isText
    fileActions.hidden = isText
    textSection.hidden = !isText
    textActions.hidden = !isText
    clearOutput()
    setStatus(status, '')
  })

  fileInput.addEventListener('change', () => {
    selectedFile = fileInput.files?.[0] ?? null
    clearOutput()
    setStatus(status, '')
    if (!selectedFile) {
      fileInfo.textContent = copy.fileHint
      return
    }
    fileInfo.textContent = copy.fileSelected(selectedFile.name, fmtKB(selectedFile.size))
  })

  passwordInput.addEventListener('input', updateStrength)

  togglePwBtn.addEventListener('click', () => {
    const showing = passwordInput.type === 'text'
    passwordInput.type = showing ? 'password' : 'text'
    togglePwBtn.textContent = showing ? copy.showPassword : copy.hidePassword
  })

  genPwBtn.addEventListener('click', () => {
    passwordInput.value = generateStrongPassword(32)
    passwordInput.type = 'text'
    togglePwBtn.textContent = copy.hidePassword
    updateStrength()
    setStatus(status, '')
  })

  copyPwBtn.addEventListener('click', async () => {
    if (!passwordInput.value) {
      setStatus(status, copy.missingPassword, true)
      return
    }
    try {
      await navigator.clipboard.writeText(passwordInput.value)
      setStatus(status, copy.passwordCopied)
    } catch {
      setStatus(status, copy.copyFailed, true)
    }
  })

  encryptFileBtn.addEventListener('click', async () => {
    clearOutput()
    if (!selectedFile) {
      setStatus(status, copy.missingFile, true)
      return
    }
    if (selectedFile.size > MAX_ENCRYPT_FILE_BYTES) {
      setStatus(status, copy.tooLarge, true)
      return
    }
    if (!passwordInput.value) {
      setStatus(status, copy.missingPassword, true)
      return
    }

    setBusy(root, encryptFileBtn, true)
    decryptFileBtn.disabled = true
    setStatus(status, copy.workingEncrypt)
    try {
      const raw = new Uint8Array(await selectedFile.arrayBuffer())
      const encrypted = await encryptBytes(
        raw,
        { name: selectedFile.name, type: selectedFile.type || 'application/octet-stream' },
        passwordInput.value,
      )
      const outName = sanitizeDownloadFilename(`${selectedFile.name}.without`, 'encrypted.without')
      const blob = new Blob([encrypted.buffer as ArrayBuffer], { type: 'application/octet-stream' })
      const actions = document.createElement('div')
      actions.className = 'btn-row'
      actions.append(createResultDownload(output, blob, outName, { label: copy.downloadEncrypted, index: 0 }))
      output.append(actions)
      output.dataset.resultReady = 'true'
      setStatus(status, copy.doneEncryptFile(outName, fmtKB(blob.size)))
    } catch (err) {
      setStatus(status, formatError(err), true)
    } finally {
      setBusy(root, encryptFileBtn, false)
      decryptFileBtn.disabled = false
    }
  })

  decryptFileBtn.addEventListener('click', async () => {
    clearOutput()
    if (!selectedFile) {
      setStatus(status, copy.missingFile, true)
      return
    }
    if (!passwordInput.value) {
      setStatus(status, copy.missingPassword, true)
      return
    }

    setBusy(root, decryptFileBtn, true)
    encryptFileBtn.disabled = true
    setStatus(status, copy.workingDecrypt)
    try {
      const raw = new Uint8Array(await selectedFile.arrayBuffer())
      const decrypted = await decryptBytes(raw, passwordInput.value)
      const safeName = sanitizeDownloadFilename(decrypted.name, 'decrypted-file')
      const blob = new Blob([decrypted.data.buffer as ArrayBuffer], { type: decrypted.type })
      const actions = document.createElement('div')
      actions.className = 'btn-row'
      actions.append(createResultDownload(output, blob, safeName, { label: copy.downloadDecrypted(safeName), index: 0 }))
      output.append(actions)
      output.dataset.resultReady = 'true'
      setStatus(status, copy.doneDecryptFile(safeName, fmtKB(blob.size)))
    } catch (err) {
      setStatus(status, formatError(err), true)
    } finally {
      setBusy(root, decryptFileBtn, false)
      encryptFileBtn.disabled = false
    }
  })

  function renderTextResult(value: string): void {
    const label = document.createElement('label')
    label.className = 'fl'
    label.htmlFor = 'fe-text-result'
    label.textContent = copy.resultLabel

    const area = document.createElement('textarea')
    area.id = 'fe-text-result'
    area.rows = 5
    area.readOnly = true
    area.spellcheck = false
    area.value = value

    const copyBtn = document.createElement('button')
    copyBtn.type = 'button'
    copyBtn.className = 'btn'
    copyBtn.textContent = copy.copyResult
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(value)
        setStatus(status, copy.resultCopied)
      } catch {
        setStatus(status, copy.copyFailed, true)
      }
    })

    const wrap = document.createElement('div')
    wrap.className = 'frow'
    wrap.append(label, area)

    const actions = document.createElement('div')
    actions.className = 'btn-row'
    actions.append(copyBtn)

    output.append(wrap, actions)
    output.dataset.resultReady = 'true'
  }

  encryptTextBtn.addEventListener('click', async () => {
    clearOutput()
    if (!textInput.value) {
      setStatus(status, copy.missingText, true)
      return
    }
    if (!passwordInput.value) {
      setStatus(status, copy.missingPassword, true)
      return
    }

    setBusy(root, encryptTextBtn, true)
    decryptTextBtn.disabled = true
    setStatus(status, copy.workingEncrypt)
    try {
      const armored = await encryptText(textInput.value, passwordInput.value)
      renderTextResult(armored)
      setStatus(status, copy.doneEncryptText)
    } catch (err) {
      setStatus(status, formatError(err), true)
    } finally {
      setBusy(root, encryptTextBtn, false)
      decryptTextBtn.disabled = false
    }
  })

  decryptTextBtn.addEventListener('click', async () => {
    clearOutput()
    if (!textInput.value.trim()) {
      setStatus(status, copy.missingText, true)
      return
    }
    if (!passwordInput.value) {
      setStatus(status, copy.missingPassword, true)
      return
    }

    setBusy(root, decryptTextBtn, true)
    encryptTextBtn.disabled = true
    setStatus(status, copy.workingDecrypt)
    try {
      const plain = await decryptText(textInput.value, passwordInput.value)
      renderTextResult(plain)
      setStatus(status, copy.doneDecryptText)
    } catch (err) {
      setStatus(status, formatError(err), true)
    } finally {
      setBusy(root, decryptTextBtn, false)
      encryptTextBtn.disabled = false
    }
  })

  updateStrength()

  return () => {
    passwordInput.value = ''
    textInput.value = ''
    selectedFile = null
    clearOutput()
  }
}

export default { mount }

import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import {
  PdfPasswordJobError,
  startPdfPasswordJob,
  validateKnownPdfPassword,
  validateNewPdfPassword,
} from '../utils/pdf-password'
import type { PdfPasswordJob, PdfPasswordOperation } from '../utils/pdf-password'
import { pdfBlob } from '../utils/pdf'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'One PDF · no upload',
    mode: 'Action',
    encrypt: 'Set password',
    decrypt: 'Remove password',
    newPassword: 'New password',
    confirmPassword: 'Repeat password',
    currentPassword: 'Known password',
    show: 'Show password',
    encryptAction: 'Protect PDF',
    decryptAction: 'Unlock PDF',
    notice: 'AES-256 with qpdf-WASM. The PDF and password stay in this browser. Large files depend on available device memory. Existing digital signatures may become invalid.',
    licenses: 'Licences and build provenance',
    preparing: 'Preparing PDF …',
    encrypting: 'Protecting PDF …',
    decrypting: 'Unlocking PDF …',
    encrypted: 'Password set.',
    decrypted: 'Password removed.',
    empty: 'Enter a new password.',
    mismatch: 'The passwords do not match.',
    lineBreak: 'The password must not contain a line break.',
    tooLong: 'The password is too long. Use at most 127 UTF-8 bytes.',
    encryptFailed: 'The PDF could not be protected. It may already be encrypted or damaged.',
    decryptFailed: 'The password is incorrect, or this PDF is not password-protected.',
    memory: 'Not enough browser memory. Try a smaller PDF or close other tabs.',
    inputTooLarge: 'Choose a PDF up to 150 MB.',
    outputTooLarge: 'The protected result exceeds the safe 256 MB output limit.',
    unavailable: 'This browser cannot load the local qpdf-WASM module.',
    cancel: 'Cancel',
    cancelled: 'Processing cancelled.',
    failed: 'The PDF could not be processed.',
    protectedSuffix: '-protected.pdf',
    unlockedSuffix: '-unlocked.pdf',
  } : {
    choose: 'PDF auswählen',
    drop: 'Eine PDF-Datei · kein Upload',
    mode: 'Aktion',
    encrypt: 'Passwort setzen',
    decrypt: 'Passwort entfernen',
    newPassword: 'Neues Passwort',
    confirmPassword: 'Passwort wiederholen',
    currentPassword: 'Bekanntes Passwort',
    show: 'Passwort anzeigen',
    encryptAction: 'PDF schützen',
    decryptAction: 'PDF entsperren',
    notice: 'AES-256 mit qpdf-WASM. PDF und Passwort bleiben in diesem Browser. Große Dateien hängen vom freien Gerätespeicher ab. Vorhandene digitale Signaturen können ungültig werden.',
    licenses: 'Lizenzen und Build-Herkunft',
    preparing: 'Bereite PDF vor …',
    encrypting: 'Schütze PDF …',
    decrypting: 'Entsperre PDF …',
    encrypted: 'Passwort gesetzt.',
    decrypted: 'Passwort entfernt.',
    empty: 'Bitte ein neues Passwort eingeben.',
    mismatch: 'Die Passwörter stimmen nicht überein.',
    lineBreak: 'Das Passwort darf keinen Zeilenumbruch enthalten.',
    tooLong: 'Das Passwort ist zu lang. Maximal 127 UTF-8-Bytes verwenden.',
    encryptFailed: 'Die PDF konnte nicht geschützt werden. Sie ist möglicherweise bereits verschlüsselt oder beschädigt.',
    decryptFailed: 'Das Passwort ist falsch oder diese PDF ist nicht passwortgeschützt.',
    memory: 'Der Browser hat nicht genug freien Speicher. Bitte eine kleinere PDF verwenden oder andere Tabs schließen.',
    inputTooLarge: 'Bitte eine PDF bis 150 MB auswählen.',
    outputTooLarge: 'Das geschützte Ergebnis überschreitet die sichere Ausgabegrenze von 256 MB.',
    unavailable: 'Dieser Browser kann das lokale qpdf-WASM-Modul nicht laden.',
    cancel: 'Abbrechen',
    cancelled: 'Verarbeitung abgebrochen.',
    failed: 'Die PDF konnte nicht verarbeitet werden.',
    protectedSuffix: '-geschuetzt.pdf',
    unlockedSuffix: '-entsperrt.pdf',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfpassword-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfpassword-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfpassword-list"></div>
    <fieldset class="pdfpassword-mode">
      <legend>${copy.mode}</legend>
      <div class="pdfpassword-options">
        <label class="pdfpassword-option"><input id="pdfpassword-encrypt" name="pdfpassword-mode" type="radio" value="encrypt"${params.mode === 'decrypt' ? '' : ' checked'}><span>${copy.encrypt}</span></label>
        <label class="pdfpassword-option"><input id="pdfpassword-decrypt" name="pdfpassword-mode" type="radio" value="decrypt"${params.mode === 'decrypt' ? ' checked' : ''}><span>${copy.decrypt}</span></label>
      </div>
    </fieldset>
    <div class="pdfpassword-fields" id="pdfpassword-encrypt-fields">
      <div class="frow"><label class="fl" for="pdfpassword-new">${copy.newPassword}</label><input id="pdfpassword-new" type="password" maxlength="127" autocomplete="new-password" autocapitalize="none" spellcheck="false"></div>
      <div class="frow"><label class="fl" for="pdfpassword-confirm">${copy.confirmPassword}</label><input id="pdfpassword-confirm" type="password" maxlength="127" autocomplete="new-password" autocapitalize="none" spellcheck="false"></div>
    </div>
    <div class="pdfpassword-fields" id="pdfpassword-decrypt-fields" hidden>
      <div class="frow"><label class="fl" for="pdfpassword-current">${copy.currentPassword}</label><input id="pdfpassword-current" type="password" maxlength="127" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
    </div>
    <label class="check-label" for="pdfpassword-show"><input id="pdfpassword-show" type="checkbox">${copy.show}</label>
    <p class="license-note">${copy.notice} <a class="pdfpassword-license" href="/vendor/qpdf/PROVENANCE.txt" target="_blank" rel="license noopener">${copy.licenses}</a></p>
    <div class="btn-row"><button class="btn" id="pdfpassword-go" type="button" disabled>${copy.encryptAction}</button><button class="btn ghost" id="pdfpassword-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="pdfpassword-status" role="status"></div>
    <div class="result" id="pdfpassword-result"></div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#pdfpassword-file')
  const fileList = required<HTMLElement>(root, '#pdfpassword-list')
  const encryptRadio = required<HTMLInputElement>(root, '#pdfpassword-encrypt')
  const decryptRadio = required<HTMLInputElement>(root, '#pdfpassword-decrypt')
  const encryptFields = required<HTMLElement>(root, '#pdfpassword-encrypt-fields')
  const decryptFields = required<HTMLElement>(root, '#pdfpassword-decrypt-fields')
  const newPassword = required<HTMLInputElement>(root, '#pdfpassword-new')
  const confirmPassword = required<HTMLInputElement>(root, '#pdfpassword-confirm')
  const currentPassword = required<HTMLInputElement>(root, '#pdfpassword-current')
  const showPassword = required<HTMLInputElement>(root, '#pdfpassword-show')
  const button = required<HTMLButtonElement>(root, '#pdfpassword-go')
  const cancelButton = required<HTMLButtonElement>(root, '#pdfpassword-cancel')
  const status = required<HTMLElement>(root, '#pdfpassword-status')
  const result = required<HTMLElement>(root, '#pdfpassword-result')
  const passwordInputs = [newPassword, confirmPassword, currentPassword]
  let file: File | null = null
  let busy = false
  let disposed = false
  let operation = 0
  let activeJob: PdfPasswordJob | null = null

  function selectedOperation(): PdfPasswordOperation {
    return decryptRadio.checked ? 'decrypt' : 'encrypt'
  }

  function updateControls(): void {
    const decrypt = selectedOperation() === 'decrypt'
    encryptFields.hidden = decrypt
    decryptFields.hidden = !decrypt
    button.textContent = decrypt ? copy.decryptAction : copy.encryptAction
    const missingPassword = !decrypt && (!newPassword.value || !confirmPassword.value)
    button.disabled = busy || !file || missingPassword
  }

  function invalidateResult(): void {
    operation += 1
    clearResults(result)
    setStatus(status, '')
    updateControls()
  }

  updateControls()

  fileInput.addEventListener('change', () => {
    file = fileInput.files?.[0] ?? null
    renderFileList(fileList, file ? [file] : [])
    invalidateResult()
  })
  encryptRadio.addEventListener('change', invalidateResult)
  decryptRadio.addEventListener('change', invalidateResult)
  passwordInputs.forEach((input) => input.addEventListener('input', invalidateResult))
  showPassword.addEventListener('change', () => {
    passwordInputs.forEach((input) => { input.type = showPassword.checked ? 'text' : 'password' })
  })
  cancelButton.addEventListener('click', () => {
    if (!busy) return
    operation += 1
    activeJob?.cancel()
    activeJob = null
    cancelButton.disabled = true
    setStatus(status, copy.cancelled)
  })

  button.addEventListener('click', async () => {
    if (!file || busy) return
    const selectedFile = file
    const selectedMode = selectedOperation()
    const password = selectedMode === 'encrypt' ? newPassword.value : currentPassword.value
    if (selectedMode === 'encrypt') {
      const validation = validateNewPdfPassword(password, confirmPassword.value)
      if (validation) {
        setStatus(status, validationMessage(validation, copy), true)
        return
      }
    } else {
      const validation = validateKnownPdfPassword(password)
      if (validation) {
        setStatus(status, validationMessage(validation, copy), true)
        return
      }
    }

    const currentOperation = ++operation
    busy = true
    setBusy(root, button, true)
    fileInput.disabled = true
    encryptRadio.disabled = true
    decryptRadio.disabled = true
    passwordInputs.forEach((input) => { input.disabled = true })
    showPassword.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    clearResults(result)

    try {
      setStatus(status, copy.preparing)
      const sourceBuffer = await selectedFile.arrayBuffer()
      if (disposed || currentOperation !== operation) return
      setStatus(status, selectedMode === 'encrypt' ? copy.encrypting : copy.decrypting)
      activeJob = startPdfPasswordJob(sourceBuffer, selectedMode, password)
      const output = await activeJob.promise
      activeJob = null
      if (disposed || currentOperation !== operation) return
      const blob = pdfBlob(output)
      renderResults(result, [{
        blob,
        name: replaceExtension(selectedFile.name, selectedMode === 'encrypt' ? copy.protectedSuffix : copy.unlockedSuffix),
        description: `${selectedMode === 'encrypt' ? 'AES-256 · ' : ''}${fmtKB(blob.size)}`,
      }])
      setStatus(status, selectedMode === 'encrypt' ? copy.encrypted : copy.decrypted)
    } catch (error) {
      activeJob = null
      if (disposed || currentOperation !== operation || (error instanceof PdfPasswordJobError && error.code === 'aborted')) return
      setStatus(status, jobErrorMessage(error, copy), true)
    } finally {
      busy = false
      if (!disposed) {
        setBusy(root, button, false)
        fileInput.disabled = false
        encryptRadio.disabled = false
        decryptRadio.disabled = false
        passwordInputs.forEach((input) => { input.disabled = false })
        showPassword.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        updateControls()
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    activeJob?.cancel()
    activeJob = null
    file = null
    passwordInputs.forEach((input) => { input.value = '' })
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function validationMessage(
  validation: Exclude<ReturnType<typeof validateNewPdfPassword>, null>,
  copy: { empty: string; mismatch: string; lineBreak: string; tooLong: string },
): string {
  if (validation === 'empty') return copy.empty
  if (validation === 'mismatch') return copy.mismatch
  if (validation === 'line-break') return copy.lineBreak
  return copy.tooLong
}

function jobErrorMessage(
  error: unknown,
  copy: {
    decryptFailed: string
    encryptFailed: string
    failed: string
    memory: string
    inputTooLarge: string
    outputTooLarge: string
    unavailable: string
  },
): string {
  if (!(error instanceof PdfPasswordJobError)) return copy.failed
  if (error.code === 'encrypt-failed') return copy.encryptFailed
  if (error.code === 'decrypt-failed') return copy.decryptFailed
  if (error.code === 'out-of-memory') return copy.memory
  if (error.code === 'input-too-large') return copy.inputTooLarge
  if (error.code === 'output-too-large') return copy.outputTooLarge
  if (error.code === 'wasm-unavailable') return copy.unavailable
  return copy.failed
}

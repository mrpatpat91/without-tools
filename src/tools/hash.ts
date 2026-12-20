import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { fmtKB, renderFileList } from '../utils/files'
import { normalizeExpectedHash } from '../../packages/core/hash/index'
import {
  HashWorkerError,
  hashFileInWorker,
  supportsWebHashRuntime,
} from '../adapters/web/hash'

export function mount(context: ToolContext): () => void {
  const { root } = context
  const en = isEnglish(context)
  const text = en ? {
    choose: 'Choose a file',
    local: 'SHA-256 · processed locally',
    expected: 'Expected SHA-256 hash (optional)',
    placeholder: '64 hexadecimal characters',
    calculate: 'Calculate and compare',
    cancel: 'Cancel',
    result: 'Calculated SHA-256 hash',
    copy: 'Copy',
    copied: 'Hash copied.',
    copyError: 'Hash could not be copied.',
    chooseFirst: 'Choose a file first.',
    expectedError: 'The expected hash must contain exactly 64 hexadecimal characters.',
    runtimeError: 'Local streamed SHA-256 is not available in this browser.',
    hashing: 'Calculating SHA-256 …',
    cancelling: 'Stopping local SHA-256 calculation …',
    cancelled: 'SHA-256 calculation was cancelled.',
    match: 'The hashes match.',
    mismatch: 'The hashes do not match.',
    done: 'SHA-256 calculated. No comparison value was entered.',
    error: 'The hash could not be calculated.',
    unsafeSize: 'This browser cannot safely represent the file size.',
    note: 'The file stays on this device. SHA-256 is streamed in small chunks with no product file-size cap; browser, filesystem and runtime limits can still apply.',
  } : {
    choose: 'Datei auswählen',
    local: 'SHA-256 · lokale Verarbeitung',
    expected: 'Erwarteter SHA-256-Hash (optional)',
    placeholder: '64 hexadezimale Zeichen',
    calculate: 'Berechnen und vergleichen',
    cancel: 'Abbrechen',
    result: 'Berechneter SHA-256-Hash',
    copy: 'Kopieren',
    copied: 'Hash kopiert.',
    copyError: 'Hash konnte nicht kopiert werden.',
    chooseFirst: 'Bitte zuerst eine Datei auswählen.',
    expectedError: 'Der erwartete Hash muss genau 64 hexadezimale Zeichen enthalten.',
    runtimeError: 'Lokales gestreamtes SHA-256 ist in diesem Browser nicht verfügbar.',
    hashing: 'Berechne SHA-256 …',
    cancelling: 'Lokale SHA-256-Berechnung wird beendet …',
    cancelled: 'SHA-256-Berechnung wurde abgebrochen.',
    match: 'Die Hashes stimmen überein.',
    mismatch: 'Die Hashes stimmen nicht überein.',
    done: 'SHA-256 berechnet. Es wurde kein Vergleichswert eingegeben.',
    error: 'Der Hash konnte nicht berechnet werden.',
    unsafeSize: 'Dieser Browser kann die Dateigröße nicht sicher darstellen.',
    note: 'Die Datei bleibt auf diesem Gerät. SHA-256 wird in kleinen Blöcken ohne Produkt-Dateigrößengrenze gestreamt; Browser, Dateisystem und Laufzeit können dennoch Grenzen setzen.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="hash-file"><b>${text.choose}</b>${text.local}</label>
    <input class="visually-hidden" id="hash-file" type="file">
    <div class="filelist" id="hash-list"></div>
    <div class="frow"><label class="fl" for="hash-expected">${text.expected}</label><input id="hash-expected" type="text" placeholder="${text.placeholder}" autocomplete="off" spellcheck="false" inputmode="text"></div>
    <p class="license-note">${text.note}</p>
    <div class="btn-row"><button class="btn" id="hash-go" type="button" disabled>${text.calculate}</button><button class="btn ghost" id="hash-cancel" type="button" hidden>${text.cancel}</button></div>
    <div class="status" id="hash-status" role="status"></div>
    <div class="result" id="hash-result" aria-live="polite">
      <div class="rt">${text.result}</div>
      <div class="rd" id="hash-description"></div>
      <div class="frow"><label class="visually-hidden" for="hash-output">${text.result}</label><input id="hash-output" type="text" readonly autocomplete="off" spellcheck="false"></div>
      <div class="btn-row"><button class="btn ghost" id="hash-copy" type="button">${text.copy}</button></div>
    </div>
  `)

  const input = required<HTMLInputElement>(root, '#hash-file')
  const list = required<HTMLElement>(root, '#hash-list')
  const expected = required<HTMLInputElement>(root, '#hash-expected')
  const button = required<HTMLButtonElement>(root, '#hash-go')
  const cancelButton = required<HTMLButtonElement>(root, '#hash-cancel')
  const status = required<HTMLElement>(root, '#hash-status')
  const result = required<HTMLElement>(root, '#hash-result')
  const description = required<HTMLElement>(root, '#hash-description')
  const output = required<HTMLInputElement>(root, '#hash-output')
  const copyButton = required<HTMLButtonElement>(root, '#hash-copy')
  let file: File | null = null
  let activeController: AbortController | null = null
  let disposed = false

  const clearResult = (): void => {
    result.classList.remove('show')
    description.textContent = ''
    output.value = ''
  }
  const restoreControls = (): void => {
    input.disabled = false
    expected.disabled = false
    cancelButton.hidden = true
    cancelButton.disabled = false
    setBusy(root, button, false)
    button.disabled = !file
  }
  const cancelActive = (): void => activeController?.abort()

  input.addEventListener('change', () => {
    cancelActive()
    file = input.files?.[0] ?? null
    renderFileList(list, file ? [file] : [])
    clearResult()
    setStatus(status, '')
    button.disabled = !file
  })

  cancelButton.addEventListener('click', () => {
    if (!activeController) return
    cancelButton.disabled = true
    setStatus(status, text.cancelling)
    cancelActive()
  })

  button.addEventListener('click', async () => {
    clearResult()
    if (!file) {
      setStatus(status, text.chooseFirst, true)
      return
    }
    if (!supportsWebHashRuntime()) {
      setStatus(status, text.runtimeError, true)
      return
    }

    const expectedHash = normalizeExpectedHash(expected.value)
    if (expectedHash && !/^[a-f0-9]{64}$/.test(expectedHash)) {
      setStatus(status, text.expectedError, true)
      return
    }

    const source = file
    const controller = new AbortController()
    activeController = controller
    setBusy(root, button, true)
    input.disabled = true
    expected.disabled = true
    cancelButton.hidden = false
    setStatus(status, text.hashing)
    try {
      const hash = await hashFileInWorker(source, {
        expectedHash,
        signal: controller.signal,
        onProgress: ({ processedBytes, totalBytes }) => {
          if (activeController !== controller || disposed) return
          setStatus(status, `${text.hashing} ${progressPercent(processedBytes, totalBytes)}% · ${fmtKB(processedBytes)} / ${fmtKB(totalBytes)}`)
        },
      })
      if (controller.signal.aborted || disposed || activeController !== controller || file !== source) return
      const actualHash = hash.meta.hex
      output.value = actualHash
      const comparison = hash.meta.matches
      description.textContent = `${source.name} · ${fmtKB(source.size)}${comparison === null ? '' : ` · ${comparison ? text.match : text.mismatch}`}`
      result.classList.add('show')
      result.tabIndex = -1
      result.focus({ preventScroll: true })
      setStatus(status, comparison === null ? text.done : comparison ? text.match : text.mismatch)
    } catch (error) {
      if (disposed || activeController !== controller) return
      if (isAbortError(error)) {
        setStatus(status, text.cancelled)
      } else if (error instanceof HashWorkerError && error.code === 'unsafe-size') {
        setStatus(status, text.unsafeSize, true)
      } else {
        setStatus(status, `${en ? 'Error' : 'Fehler'}: ${error instanceof Error ? error.message : text.error}`, true)
      }
    } finally {
      if (activeController === controller) {
        activeController = null
        restoreControls()
      }
    }
  })

  copyButton.addEventListener('click', async () => {
    if (!output.value) return
    try {
      await copyInputValue(output)
      setStatus(status, text.copied)
    } catch {
      setStatus(status, text.copyError, true)
    }
  })

  return () => {
    disposed = true
    cancelActive()
  }
}

async function copyInputValue(input: HTMLInputElement): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(input.value)
    return
  }
  input.focus()
  input.select()
  if (!document.execCommand('copy')) throw new Error('Copy failed.')
  input.setSelectionRange(0, 0)
}

function progressPercent(processedBytes: number, totalBytes: number): number {
  if (totalBytes === 0) return 100
  return Math.min(100, Math.floor((processedBytes / totalBytes) * 100))
}

function isAbortError(error: unknown): boolean {
  return error instanceof HashWorkerError && error.code === 'aborted'
}

function isEnglish(context: ToolContext): boolean {
  const locale = (context as ToolContext & { locale?: string }).locale
  return locale ? locale.toLowerCase().startsWith('en') : /^\/en(?:\/|$)/.test(window.location.pathname)
}

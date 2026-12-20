import type { Locale, ToolInputLimits, ToolRoute } from '../types'
import { detectTableFileFormat, TABLE_CONVERT_LIMITS } from './table-convert'

const FORM_CONTROLS = 'input, select, textarea'
const INTERACTIVE_CONTROLS = 'button, input, select, textarea'

/**
 * Normalises dynamically-created controls after a tool mounts. IDs are based
 * on the tool id and visible control meaning; no random or hashed identifiers
 * are used. Existing authored IDs and labels always win.
 */
export function prepareAgentControls(root: HTMLElement, route: ToolRoute, locale: Locale): void {
  const usedIds = new Set(Array.from(document.querySelectorAll<HTMLElement>('[id]'), (element) => element.id))
  const counters = new Map<string, number>()

  for (const control of root.querySelectorAll<HTMLElement>(INTERACTIVE_CONTROLS)) {
    if (!control.id) {
      const semantic = semanticControlName(control, locale)
      const base = `${route.id}-${semantic}`
      let sequence = counters.get(base) ?? 0
      let id = base
      while (usedIds.has(id)) {
        sequence += 1
        id = `${base}-${sequence + 1}`
      }
      counters.set(base, sequence)
      control.id = id
      usedIds.add(id)
    }
  }

  for (const control of root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(FORM_CONTROLS)) {
    if (hasRealLabel(root, control)) continue
    const label = document.createElement('label')
    label.className = 'visually-hidden agent-control-label'
    label.htmlFor = control.id
    label.textContent = accessibleControlName(control, locale)
    control.before(label)
  }

  const fileInputs = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="file"]'))
  const primaryFileInput = selectPrimaryFileInput(fileInputs)
  if (primaryFileInput) {
    if (fileInputs.length === 1) {
      if (route.accepts.length && !route.accepts.includes('*/*')) primaryFileInput.accept = route.accepts.join(',')
      else primaryFileInput.removeAttribute('accept')
    } else if (!primaryFileInput.accept && route.accepts.length && !route.accepts.includes('*/*')) {
      primaryFileInput.accept = route.accepts.join(',')
    }
    if (route.inputLimits) {
      primaryFileInput.multiple = route.inputLimits.max_files > 1 && primaryFileInput.multiple
      renderInputPolicy(root, primaryFileInput, route, locale)
    }
  }
}

const SECONDARY_PICKER_PATTERN = /(?:logo|photo|draft|import|json|folder|dir|sig|stamp|overlay|bg)/i

export function selectPrimaryFileInput(fileInputs: readonly HTMLInputElement[]): HTMLInputElement | undefined {
  if (fileInputs.length <= 1) return fileInputs[0]
  return fileInputs.find((input) => {
    const hint = `${input.id} ${input.name} ${input.getAttribute('aria-label') ?? ''}`
    return !SECONDARY_PICKER_PATTERN.test(hint)
  }) ?? fileInputs[0]
}

export function observeAgentControls(root: HTMLElement, route: ToolRoute, locale: Locale): () => void {
  prepareAgentControls(root, route, locale)
  const guardFiles = (files: FileList | null, event: Event): void => {
    if (!files?.length || !route.inputLimits) return
    const message = validateRouteInputFiles(Array.from(files), route, locale)
    const error = root.querySelector<HTMLElement>(`#${route.id}-input-policy-error`)
    if (!message) {
      if (error) {
        error.hidden = true
        error.textContent = ''
      }
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') event.target.value = ''
    if (error) {
      error.textContent = message
      error.hidden = false
      error.focus({ preventScroll: true })
    }
  }
  const handleChange = (event: Event): void => {
    const input = event.target
    if (input instanceof HTMLInputElement && input.type === 'file') guardFiles(input.files, event)
  }
  const handleDrop = (event: DragEvent): void => guardFiles(event.dataTransfer?.files ?? null, event)
  root.addEventListener('change', handleChange, true)
  root.addEventListener('drop', handleDrop, true)
  let queued = false
  const observer = new MutationObserver(() => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      prepareAgentControls(root, route, locale)
    })
  })
  observer.observe(root, { subtree: true, childList: true })
  return () => {
    observer.disconnect()
    root.removeEventListener('change', handleChange, true)
    root.removeEventListener('drop', handleDrop, true)
  }
}

export function validateInputFiles(files: readonly File[], limits: ToolInputLimits, locale: Locale): string | null {
  const english = locale === 'en'
  if (files.length > limits.max_files) {
    return english
      ? `Select no more than ${limits.max_files} ${limits.max_files === 1 ? 'file' : 'files'}.`
      : `Wähle höchstens ${limits.max_files} ${limits.max_files === 1 ? 'Datei' : 'Dateien'}.`
  }
  const unsafeSize = files.find((file) => !Number.isSafeInteger(file.size) || file.size < 0)
  if (unsafeSize) {
    return english
      ? 'This browser cannot safely measure the selected file size.'
      : 'Dieser Browser kann die Größe der ausgewählten Datei nicht sicher messen.'
  }
  const perFileLimit = limits.max_input_bytes
  if (perFileLimit !== null) {
    const oversized = files.find((file) => file.size > perFileLimit)
    if (oversized) {
      return english
        ? `A file exceeds the limit of ${formatBytes(perFileLimit)}.`
        : `Eine Datei überschreitet das Limit von ${formatBytes(perFileLimit)}.`
    }
  }
  const total = files.reduce((sum, file) => sum + file.size, 0)
  if (!Number.isSafeInteger(total)) {
    return english
      ? 'The selected file sizes cannot be added safely by this browser.'
      : 'Dieser Browser kann die Größen der ausgewählten Dateien nicht sicher addieren.'
  }
  if (limits.max_total_bytes !== null && total > limits.max_total_bytes) {
    return english
      ? `The selected files exceed the combined limit of ${formatBytes(limits.max_total_bytes)}.`
      : `Die ausgewählten Dateien überschreiten zusammen das Limit von ${formatBytes(limits.max_total_bytes)}.`
  }
  return null
}

export function validateRouteInputFiles(files: readonly File[], route: ToolRoute, locale: Locale): string | null {
  if (!route.inputLimits) return locale === 'en' ? 'The file limit is missing.' : 'Das Dateilimit fehlt.'
  const generic = validateInputFiles(files, route.inputLimits, locale)
  if (generic || route.id !== 'tableconvert' || files.length !== 1) return generic
  const format = detectTableFileFormat(files[0].name)
  if ((format === 'csv' || format === 'json') && files[0].size > TABLE_CONVERT_LIMITS.maxTextInputBytes) {
    return locale === 'en'
      ? 'CSV and JSON input is limited to 64 MiB; XLSX input is limited to 256 MiB.'
      : 'CSV- und JSON-Eingaben sind auf 64 MiB begrenzt; XLSX-Eingaben auf 256 MiB.'
  }
  return null
}

/**
 * Numeric image/document processors must opt in explicitly: the sole
 * no-product-cap form is reserved for the hash stream and must never cause a
 * decoder to fall back to an implicit byte limit.
 */
export function requireNumericInputByteLimit(limits: ToolInputLimits | undefined): number {
  if (!limits
    || typeof limits.max_input_bytes !== 'number'
    || typeof limits.max_total_bytes !== 'number'
    || !Number.isSafeInteger(limits.max_input_bytes)
    || !Number.isSafeInteger(limits.max_total_bytes)
    || !Number.isSafeInteger(limits.max_files)
    || limits.max_input_bytes < 1
    || limits.max_total_bytes < limits.max_input_bytes
    || limits.max_files < 1) {
    throw new Error('This processor requires numeric file byte limits.')
  }
  return limits.max_input_bytes
}

function renderInputPolicy(root: HTMLElement, input: HTMLInputElement, route: ToolRoute, locale: Locale): void {
  const limits = route.inputLimits
  if (!limits) return
  const noteId = `${route.id}-input-policy`
  let note = root.querySelector<HTMLElement>(`#${noteId}`)
  if (!note) {
    note = document.createElement('p')
    note.id = noteId
    note.className = 'input-policy-note'
    input.after(note)
  }
  const streamed = limits.max_input_bytes === null && limits.max_total_bytes === null && limits.max_files === 1
  const noteText = streamed
    ? locale === 'en'
      ? 'One file · streamed locally with no product byte cap. Browser, filesystem and runtime limits can still apply.'
      : 'Eine Datei · lokal gestreamt ohne Produkt-Bytegrenze. Browser, Dateisystem und Laufzeit können dennoch Grenzen setzen.'
    : route.id === 'tableconvert'
      ? locale === 'en'
        ? 'Format-specific input limit: 64 MiB for CSV/JSON · 256 MiB for XLSX · 1 file.'
        : 'Formatspezifische Eingabegrenze: 64 MiB für CSV/JSON · 256 MiB für XLSX · 1 Datei.'
      : numericPolicyText(limits, locale)
  // The surrounding observer watches child-list changes so dynamically added
  // controls can be normalised. Replacing an unchanged text node here would
  // schedule the observer again forever after any tool result/list mutation.
  if (note.textContent !== noteText) note.textContent = noteText
  const descriptions = new Set((input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean))
  descriptions.add(noteId)
  input.setAttribute('aria-describedby', [...descriptions].join(' '))

  const errorId = `${route.id}-input-policy-error`
  if (!root.querySelector(`#${errorId}`)) {
    const error = document.createElement('p')
    error.id = errorId
    error.className = 'status error input-policy-error'
    error.setAttribute('role', 'alert')
    error.tabIndex = -1
    error.hidden = true
    note.after(error)
  }
}

function numericPolicyText(limits: ToolInputLimits, locale: Locale): string {
  if (limits.max_input_bytes === null || limits.max_total_bytes === null) {
    throw new Error('The file limit contract mixes streamed and numeric byte limits.')
  }
  return locale === 'en'
    ? `Limit: ${formatBytes(limits.max_input_bytes)} per file · ${limits.max_files} ${limits.max_files === 1 ? 'file' : 'files'} · ${formatBytes(limits.max_total_bytes)} combined.`
    : `Limit: ${formatBytes(limits.max_input_bytes)} pro Datei · ${limits.max_files} ${limits.max_files === 1 ? 'Datei' : 'Dateien'} · ${formatBytes(limits.max_total_bytes)} insgesamt.`
}

function formatBytes(value: number): string {
  if (value >= 1024 ** 3) return `${Number((value / 1024 ** 3).toFixed(1))} GiB`
  return `${Number((value / 1024 ** 2).toFixed(1))} MiB`
}

function hasRealLabel(root: ParentNode, control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): boolean {
  if (control.labels && control.labels.length > 0) return true
  return Array.from(root.querySelectorAll<HTMLLabelElement>('label[for]'))
    .some((label) => label.htmlFor === control.id)
}

function semanticControlName(control: HTMLElement, locale: Locale): string {
  const source = control.getAttribute('data-field')
    ?? control.getAttribute('name')
    ?? control.getAttribute('aria-label')
    ?? control.textContent
    ?? (locale === 'en' ? 'control' : 'steuerung')
  const slug = source
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || elementKind(control)
}

function accessibleControlName(
  control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  locale: Locale,
): string {
  return control.getAttribute('aria-label')
    ?? control.getAttribute('placeholder')
    ?? control.getAttribute('name')
    ?? (locale === 'en' ? `${elementKind(control)} setting` : `Einstellung ${elementKind(control)}`)
}

function elementKind(control: HTMLElement): string {
  if (control instanceof HTMLInputElement) return control.type || 'input'
  return control.tagName.toLowerCase()
}

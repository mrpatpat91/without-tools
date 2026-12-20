import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderResults, replaceExtension } from '../utils/files'
import { pdfBlob } from '../utils/pdf'
import { renderPageThumbs } from '../utils/pdfpolish-thumbs'
import type { PageThumbs } from '../utils/pdfpolish-thumbs'
import {
  PdfFormWorkerClient,
  PdfFormWorkerError,
  type PdfFormFieldDescriptor,
  type PdfFormFieldValue,
} from '../utils/pdf-form-worker'

type FieldEntry =
  | { field: Extract<PdfFormFieldDescriptor, { kind: 'text' }>; element: HTMLInputElement }
  | { field: Extract<PdfFormFieldDescriptor, { kind: 'check' }>; element: HTMLInputElement }
  | { field: Extract<PdfFormFieldDescriptor, { kind: 'choice' }>; element: HTMLSelectElement }
  | { field: Extract<PdfFormFieldDescriptor, { kind: 'choice' }>; element: HTMLInputElement[] }

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  setTrustedMarkup(root, `
    <label class="drop" for="form-file"><b>${english ? 'Choose PDF' : 'PDF auswählen'}</b>${english ? 'with fillable fields' : 'mit ausfüllbaren Feldern'}</label>
    <input class="visually-hidden" id="form-file" type="file" accept="application/pdf,.pdf">
    <div id="form-preview" role="group" aria-label="${english ? 'Preview of the first pages' : 'Vorschau der ersten Seiten'}"></div>
    <div id="form-fields"></div>
    <div class="row" id="form-flat-row" hidden>
      <label class="check-label" for="form-flatten"><input id="form-flatten" type="checkbox" checked>${english ? 'Flatten fields (cannot be changed afterwards)' : 'Felder fixieren (nicht mehr änderbar)'}</label>
    </div>
    <div class="btn-row"><button class="btn" id="form-go" type="button" disabled>${english ? 'Save PDF' : 'PDF speichern'}</button></div>
    <div class="status" id="form-status" role="status"></div>
    <div class="result" id="form-result"></div>
  `)
  const input = required<HTMLInputElement>(root, '#form-file')
  const fieldsHolder = required<HTMLElement>(root, '#form-fields')
  const previewHost = required<HTMLElement>(root, '#form-preview')
  let preview: PageThumbs | null = null
  const flattenRow = required<HTMLElement>(root, '#form-flat-row')
  const flatten = required<HTMLInputElement>(root, '#form-flatten')
  const button = required<HTMLButtonElement>(root, '#form-go')
  const status = required<HTMLElement>(root, '#form-status')
  const result = required<HTMLElement>(root, '#form-result')
  let parser: PdfFormWorkerClient | null = null
  let filename = ''
  let entries: FieldEntry[] = []
  let operation = 0
  let disposed = false

  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    fieldsHolder.replaceChildren()
    flattenRow.hidden = true
    button.disabled = true
    entries = []
    parser?.terminate()
    parser = null
    const token = ++operation
    preview?.destroy()
    preview = null
    previewHost.replaceChildren()
    clearResults(result)
    setStatus(status, english ? 'Reading form fields …' : 'Lese Formularfelder …')
    try {
      const nextParser = new PdfFormWorkerClient()
      parser = nextParser
      const fileBytes = await file.arrayBuffer()
      if (disposed || token !== operation) return
      void renderPageThumbs(previewHost, fileBytes, {
        selectable: false,
        maxPages: 3,
        width: 150,
        label: (page) => `${english ? 'Page' : 'Seite'} ${page}`,
        isCancelled: () => disposed || token !== operation,
      }).then((created) => {
        if (disposed || token !== operation) created.destroy()
        else preview = created
      }, () => undefined)
      const loaded = await nextParser.load(fileBytes)
      if (disposed || token !== operation) return
      filename = file.name
      loaded.fields.forEach((field, index) => {
        const fieldId = `pdf-field-${index}`
        const row = documentElement('div', 'frow')
        const label = documentElement('label', 'fl')
        label.htmlFor = fieldId
        label.textContent = field.name
        if (field.kind === 'text') {
          const element = documentElement('input')
          element.id = fieldId
          element.type = 'text'
          element.value = field.value
          row.append(label, element)
          entries.push({ field, element })
        } else if (field.kind === 'check') {
          const element = documentElement('input')
          element.id = fieldId
          element.type = 'checkbox'
          element.checked = field.checked
          label.className = 'check-label'
          label.prepend(element)
          row.append(label)
          entries.push({ field, element })
        } else if (field.radio) {
          const group = documentElement('div', 'frow')
          group.setAttribute('role', 'radiogroup')
          group.setAttribute('aria-label', field.name)
          const radios: HTMLInputElement[] = []
          const name = `${fieldId}-radio`
          for (const option of ['', ...field.options]) {
            const radio = documentElement('input')
            radio.type = 'radio'
            radio.name = name
            radio.value = option
            radio.checked = option === '' ? field.selected.length === 0 : field.selected.includes(option)
            const optionLabel = documentElement('label', 'check-label')
            optionLabel.append(radio, document.createTextNode(option === '' ? (english ? ' None' : ' Keine Auswahl') : ` ${option}`))
            group.append(optionLabel)
            radios.push(radio)
          }
          label.removeAttribute('for')
          row.append(label, group)
          entries.push({ field, element: radios })
        } else {
          const element = documentElement('select')
          element.id = fieldId
          element.multiple = field.multiple
          if (!field.multiple) element.add(new Option('—', ''))
          field.options.forEach((option) => {
            const item = new Option(option, option)
            item.selected = field.selected.includes(option)
            element.add(item)
          })
          if (field.list) element.size = Math.min(Math.max(field.options.length, 2), 8)
          if (field.multiple) {
            const hint = documentElement('p', 'license-note')
            hint.id = `${fieldId}-hint`
            hint.textContent = english
              ? 'Multiple selections are preserved. Use Command/Ctrl or Shift to select several options.'
              : 'Mehrfachauswahl bleibt vollständig erhalten. Mit Command/Strg oder Umschalt mehrere Optionen wählen.'
            element.setAttribute('aria-describedby', hint.id)
            row.append(label, element, hint)
          } else row.append(label, element)
          entries.push({ field, element })
        }
        fieldsHolder.appendChild(row)
      })
      if (!entries.length) {
        setStatus(status, english ? 'This PDF does not contain any fillable form fields.' : 'Dieses PDF enthält keine ausfüllbaren Formularfelder.')
        return
      }
      setStatus(status, english
        ? `${entries.length} ${entries.length === 1 ? 'field' : 'fields'} found${loaded.skipped ? ` (${loaded.skipped} not supported)` : ''}.`
        : `${entries.length} Felder gefunden${loaded.skipped ? ` (${loaded.skipped} nicht unterstützt)` : ''}.`)
      flattenRow.hidden = false
      button.disabled = false
    } catch (error) {
      if (disposed || token !== operation) return
      parser?.terminate()
      parser = null
      const encrypted = error instanceof PdfFormWorkerError && error.code === 'encrypted'
      setStatus(status, encrypted
        ? (english ? 'Encrypted PDFs are not supported.' : 'Verschlüsselte PDFs werden nicht unterstützt.')
        : (english ? 'Error: The form could not be read.' : 'Fehler: Das Formular konnte nicht gelesen werden.'), true)
    }
  })

  button.addEventListener('click', async () => {
    const activeParser = parser
    if (!activeParser) return
    setBusy(root, button, true)
    clearResults(result)
    try {
      const values: PdfFormFieldValue[] = entries.map((entry) => {
        if (entry.field.kind === 'text') return { index: entry.field.index, kind: 'text', value: (entry.element as HTMLInputElement).value }
        if (entry.field.kind === 'check') return {
          index: entry.field.index,
          kind: 'check',
          checked: (entry.element as HTMLInputElement).checked,
        }
        if (Array.isArray(entry.element)) {
          const checked = entry.element.find((radio) => radio.checked)
          return { index: entry.field.index, kind: 'choice', selected: checked && checked.value ? [checked.value] : [] }
        }
        const select = entry.element as HTMLSelectElement
        return {
          index: entry.field.index,
          kind: 'choice',
          selected: Array.from(select.selectedOptions, (option) => option.value).filter(Boolean),
        }
      })
      const blob = pdfBlob(new Uint8Array(await activeParser.save(values, flatten.checked)))
      const name = replaceExtension(filename, english ? '-filled.pdf' : '-ausgefuellt.pdf')
      setStatus(status, '')
      renderResults(result, [{
        blob,
        name,
        description: `${fmtKB(blob.size)}${flatten.checked ? (english ? ' · flattened' : ' · fixiert') : ''}`,
      }])
      localizeDownloadButton(result, english)
    } catch (error) {
      const unsupported = error instanceof PdfFormWorkerError && error.code === 'unsupported-chars'
      setStatus(status, unsupported
        ? (english
          ? 'Error: Standard PDF form fonts do not support some characters (e.g. emoji or Cyrillic).'
          : 'Fehler: Standard-PDF-Formularschriftarten unterstützen einzelne Zeichen nicht (z. B. Emojis oder Kyrillisch).')
        : (english
          ? 'Error: The form could not be saved.'
          : 'Fehler: Das Formular konnte nicht gespeichert werden.'), true)
    } finally {
      setBusy(root, button, false)
    }
  })

  return () => {
    disposed = true
    preview?.destroy()
    preview = null
    operation += 1
    parser?.terminate()
    parser = null
    entries = []
    clearResults(result)
  }
}

function localizeDownloadButton(result: HTMLElement, english: boolean): void {
  if (english) result.querySelectorAll<HTMLButtonElement>('.btn').forEach((button) => { button.textContent = 'Download' })
}

function documentElement<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const element = window.document.createElement(tag)
  if (className) element.className = className
  return element
}

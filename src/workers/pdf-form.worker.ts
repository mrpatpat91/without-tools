/// <reference lib="webworker" />

import { PDFCheckBox, PDFDocument, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField, StandardFonts } from 'pdf-lib'
import type {
  PdfFormFieldDescriptor,
  PdfFormFieldValue,
  PdfFormWorkerRequest,
  PdfFormWorkerResponse,
} from '../utils/pdf-form-worker'

const MAX_FIELDS = 1_000
const MAX_OPTIONS_PER_FIELD = 2_000
const MAX_TOTAL_OPTIONS = 10_000
const MAX_TOTAL_OPTION_CHARACTERS = 2_000_000
const MAX_TEXT_LENGTH = 1_000_000
const MAX_TOTAL_TEXT_CHARACTERS = 4_000_000
const MAX_PDF_INPUT_BYTES = 150 * 1024 * 1024
const MAX_PDF_OUTPUT_BYTES = 150 * 1024 * 1024
const MAX_PDF_PAGE_COUNT = 10_000
const scope = self as DedicatedWorkerGlobalScope
let document: PDFDocument | null = null

scope.addEventListener('message', ({ data }: MessageEvent<PdfFormWorkerRequest>) => {
  void handle(data).then(
    (response) => scope.postMessage(response, response.ok && response.operation === 'save' ? [response.bytes] : []),
    (error) => {
      console.error('Local PDF form worker failed.', error)
      scope.postMessage({
        id: validId(data),
        ok: false,
        code: error instanceof ResourceLimitError
          ? 'resource-limit'
          : (error instanceof EncryptedPdfError || (error instanceof Error && /encrypted/i.test(error.message)))
            ? 'encrypted'
            : 'parse-failed',
      } satisfies PdfFormWorkerResponse)
    },
  )
})

async function handle(request: PdfFormWorkerRequest): Promise<PdfFormWorkerResponse> {
  const id = validId(request)
  if (request.operation === 'load') {
    document = null
    if (
      !(request.bytes instanceof ArrayBuffer)
      || request.bytes.byteLength < 1
      || request.bytes.byteLength > MAX_PDF_INPUT_BYTES
    ) return { id, ok: false, code: request.bytes instanceof ArrayBuffer ? 'resource-limit' : 'invalid-input' }
    const loadedDocument = await PDFDocument.load(request.bytes, { updateMetadata: false })
    if (loadedDocument.isEncrypted) throw new EncryptedPdfError()
    if (loadedDocument.getPageCount() > MAX_PDF_PAGE_COUNT) throw new ResourceLimitError()
    const fields = loadedDocument.getForm().getFields()
    if (fields.length > MAX_FIELDS) return { id, ok: false, code: 'resource-limit' }
    const descriptors: PdfFormFieldDescriptor[] = []
    let skipped = 0
    let totalOptions = 0
    let totalOptionCharacters = 0
    let totalTextCharacters = 0
    fields.forEach((field, index) => {
      const name = boundedText(field.getName(), 512)
      if (field instanceof PDFTextField) {
        const value = boundedText(field.getText() ?? '', MAX_TEXT_LENGTH)
        totalTextCharacters += value.length
        if (totalTextCharacters > MAX_TOTAL_TEXT_CHARACTERS) throw new ResourceLimitError()
        descriptors.push({ index, name, kind: 'text', value })
      } else if (field instanceof PDFCheckBox) {
        descriptors.push({ index, name, kind: 'check', checked: field.isChecked() })
      } else if (field instanceof PDFDropdown || field instanceof PDFOptionList || field instanceof PDFRadioGroup) {
        const options = field.getOptions()
        if (options.length > MAX_OPTIONS_PER_FIELD) throw new ResourceLimitError()
        totalOptions += options.length
        totalOptionCharacters += options.reduce((total, option) => total + option.length, 0)
        if (totalOptions > MAX_TOTAL_OPTIONS || totalOptionCharacters > MAX_TOTAL_OPTION_CHARACTERS) {
          throw new ResourceLimitError()
        }
        const selected = field instanceof PDFRadioGroup
          ? (field.getSelected() ? [field.getSelected() as string] : [])
          : field.getSelected()
        descriptors.push({
          index,
          name,
          kind: 'choice',
          options: options.map((option) => boundedText(option, 10_000)),
          selected: selected.map((option) => boundedText(option, 10_000)),
          multiple: field instanceof PDFRadioGroup ? false : field.isMultiselect(),
          list: field instanceof PDFOptionList,
          radio: field instanceof PDFRadioGroup,
        })
      } else skipped += 1
    })
    document = loadedDocument
    return { id, ok: true, operation: 'load', fields: descriptors, skipped }
  }

  if (request.operation !== 'save' || !document || !Array.isArray(request.values) || typeof request.flatten !== 'boolean') {
    return { id, ok: false, code: 'invalid-input' }
  }
  try {
    await validateTextEncoding(document, request.values)
    applyValues(document, request.values)
    if (request.flatten) document.getForm().flatten()
    const bytes = await document.save({ useObjectStreams: true })
    if (bytes.byteLength > MAX_PDF_OUTPUT_BYTES) throw new ResourceLimitError()
    return { id, ok: true, operation: 'save', bytes: ownedBuffer(bytes) }
  } catch (error) {
    console.error('Local PDF form save failed.', error)
    const code = error instanceof ResourceLimitError
      ? 'resource-limit'
      : (error instanceof UnsupportedCharsError || (error instanceof Error && /winansi cannot encode/i.test(error.message)))
        ? 'unsupported-chars'
        : 'save-failed'
    return { id, ok: false, code }
  }
}

function applyValues(pdf: PDFDocument, values: PdfFormFieldValue[]): void {
  const fields = pdf.getForm().getFields()
  if (values.length > fields.length) throw new ResourceLimitError()
  const seen = new Set<number>()
  let selectedOptionCount = 0
  let selectedOptionCharacters = 0
  let totalTextCharacters = 0
  for (const value of values) {
    if (!value || !Number.isSafeInteger(value.index) || seen.has(value.index)) throw new Error('Invalid field index.')
    seen.add(value.index)
    const field = fields[value.index]
    if (!field) throw new Error('Field is missing.')
    if (value.kind === 'text' && field instanceof PDFTextField) {
      if (typeof value.value !== 'string' || value.value.length > MAX_TEXT_LENGTH) throw new ResourceLimitError()
      totalTextCharacters += value.value.length
      if (totalTextCharacters > MAX_TOTAL_TEXT_CHARACTERS) throw new ResourceLimitError()
      field.setText(value.value)
    } else if (value.kind === 'check' && field instanceof PDFCheckBox) {
      if (typeof value.checked !== 'boolean') throw new Error('Invalid checkbox.')
      value.checked ? field.check() : field.uncheck()
    } else if (value.kind === 'choice' && (field instanceof PDFDropdown || field instanceof PDFOptionList || field instanceof PDFRadioGroup)) {
      if (!Array.isArray(value.selected) || value.selected.some((item) => typeof item !== 'string' || item.length > 10_000)) {
        throw new ResourceLimitError()
      }
      selectedOptionCount += value.selected.length
      selectedOptionCharacters += value.selected.reduce((total, item) => total + item.length, 0)
      if (selectedOptionCount > MAX_TOTAL_OPTIONS || selectedOptionCharacters > MAX_TOTAL_OPTION_CHARACTERS) {
        throw new ResourceLimitError()
      }
      const allowed = new Set(field.getOptions())
      if (value.selected.some((item) => !allowed.has(item))) throw new Error('Invalid selection.')
      if (!value.selected.length) field.clear()
      else if (field instanceof PDFRadioGroup) field.select(value.selected[0])
      else field.select(value.selected)
    } else throw new Error('Field type changed.')
  }
}

function boundedText(value: string, max: number): string {
  if (value.length > max) throw new ResourceLimitError()
  return value
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

function validId(value: unknown): number {
  return value && typeof value === 'object' && 'id' in value && Number.isSafeInteger(value.id) ? Number(value.id) : 0
}

async function validateTextEncoding(pdf: PDFDocument, values: PdfFormFieldValue[]): Promise<void> {
  const hasText = values.some((value) => value?.kind === 'text' && typeof value.value === 'string' && value.value.length > 0)
  if (!hasText) return
  const fields = pdf.getForm().getFields()
  const probeFont = await pdf.embedStandardFont(StandardFonts.Helvetica)
  for (const value of values) {
    if (value?.kind !== 'text' || typeof value.value !== 'string' || !value.value) continue
    if (!(fields[value.index] instanceof PDFTextField)) continue
    try {
      probeFont.encodeText(value.value)
    } catch {
      throw new UnsupportedCharsError()
    }
  }
}

class ResourceLimitError extends Error {}
class EncryptedPdfError extends Error {}
class UnsupportedCharsError extends Error {}

export {}

import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { normalizePdfMetadataFields } from '../utils/pdf-metadata'
import { pdfBlob } from '../utils/pdf'
import { PdfWorkerError, runPdfWorker } from '../utils/pdf-worker'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'Read document metadata',
    title: 'Title',
    author: 'Author',
    subject: 'Subject',
    keywords: 'Keywords',
    keywordHint: 'Separate keywords with commas.',
    remove: 'Remove all document metadata',
    removeHint: 'Also removes creator, producer, creation date and modification date.',
    notice: 'Standard fields are edited and existing XMP metadata is removed. Attachments, comments and hidden content are not cleaned.',
    save: 'Save new PDF',
    reading: 'Reading metadata …',
    loaded: 'Metadata ready to edit.',
    writing: 'Saving PDF …',
    updated: 'Metadata updated.',
    removed: 'Document metadata removed.',
    encrypted: 'Encrypted PDFs are not supported.',
    readFailed: 'The PDF metadata could not be read.',
    saveFailed: 'The PDF metadata could not be saved.',
    suffix: '-metadata.pdf',
  } : {
    choose: 'PDF auswählen',
    drop: 'Dokumentmetadaten lesen',
    title: 'Titel',
    author: 'Autor',
    subject: 'Betreff',
    keywords: 'Schlagwörter',
    keywordHint: 'Schlagwörter mit Kommas trennen.',
    remove: 'Alle Dokumentmetadaten entfernen',
    removeHint: 'Entfernt auch Creator, Producer, Erstellungs- und Änderungsdatum.',
    notice: 'Standardfelder werden bearbeitet und vorhandene XMP-Metadaten entfernt. Anhänge, Kommentare und versteckte Inhalte werden nicht bereinigt.',
    save: 'Neue PDF speichern',
    reading: 'Lese Metadaten …',
    loaded: 'Metadaten können bearbeitet werden.',
    writing: 'Speichere PDF …',
    updated: 'Metadaten aktualisiert.',
    removed: 'Dokumentmetadaten entfernt.',
    encrypted: 'Verschlüsselte PDFs werden nicht unterstützt.',
    readFailed: 'Die PDF-Metadaten konnten nicht gelesen werden.',
    saveFailed: 'Die PDF-Metadaten konnten nicht gespeichert werden.',
    suffix: '-metadaten.pdf',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfmetadata-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfmetadata-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfmetadata-list"></div>
    <div class="frow"><label class="fl" for="pdfmetadata-title">${copy.title}</label><input id="pdfmetadata-title" type="text" autocomplete="off" disabled></div>
    <div class="frow"><label class="fl" for="pdfmetadata-author">${copy.author}</label><input id="pdfmetadata-author" type="text" autocomplete="off" disabled></div>
    <div class="frow"><label class="fl" for="pdfmetadata-subject">${copy.subject}</label><input id="pdfmetadata-subject" type="text" autocomplete="off" disabled></div>
    <div class="frow">
      <label class="fl" for="pdfmetadata-keywords">${copy.keywords}</label>
      <input id="pdfmetadata-keywords" type="text" autocomplete="off" aria-describedby="pdfmetadata-keywords-hint" disabled>
      <p class="pdfmetadata-help" id="pdfmetadata-keywords-hint">${copy.keywordHint}</p>
    </div>
    <div class="pdfmetadata-remove">
      <label class="check-label" for="pdfmetadata-remove"><input id="pdfmetadata-remove" type="checkbox" aria-describedby="pdfmetadata-remove-hint" disabled>${copy.remove}</label>
      <p class="pdfmetadata-help" id="pdfmetadata-remove-hint">${copy.removeHint}</p>
    </div>
    <p class="license-note">${copy.notice}</p>
    <div class="btn-row"><button class="btn" id="pdfmetadata-go" type="button" disabled>${copy.save}</button></div>
    <div class="status" id="pdfmetadata-status" role="status"></div>
    <div class="result" id="pdfmetadata-result"></div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#pdfmetadata-file')
  const fileList = required<HTMLElement>(root, '#pdfmetadata-list')
  const titleInput = required<HTMLInputElement>(root, '#pdfmetadata-title')
  const authorInput = required<HTMLInputElement>(root, '#pdfmetadata-author')
  const subjectInput = required<HTMLInputElement>(root, '#pdfmetadata-subject')
  const keywordsInput = required<HTMLInputElement>(root, '#pdfmetadata-keywords')
  const removeInput = required<HTMLInputElement>(root, '#pdfmetadata-remove')
  const button = required<HTMLButtonElement>(root, '#pdfmetadata-go')
  const status = required<HTMLElement>(root, '#pdfmetadata-status')
  const result = required<HTMLElement>(root, '#pdfmetadata-result')
  const editableInputs = [titleInput, authorInput, subjectInput, keywordsInput]
  let file: File | null = null
  let loaded = false
  let busy = false
  let disposed = false
  let operation = 0
  let activeController: AbortController | null = null

  function updateControls(): void {
    const fieldsDisabled = busy || !loaded || removeInput.checked
    editableInputs.forEach((input) => { input.disabled = fieldsDisabled })
    removeInput.disabled = busy || !loaded
    button.disabled = busy || !file || !loaded
  }

  function clearEditor(): void {
    loaded = false
    titleInput.value = ''
    authorInput.value = ''
    subjectInput.value = ''
    keywordsInput.value = ''
    removeInput.checked = params.remove_all === true
    clearResults(result)
    updateControls()
  }

  function invalidateResult(): void {
    activeController?.abort()
    activeController = null
    operation += 1
    clearResults(result)
    setStatus(status, '')
    updateControls()
  }

  fileInput.addEventListener('change', async () => {
    activeController?.abort()
    activeController = null
    const selectedFile = fileInput.files?.[0] ?? null
    const currentOperation = ++operation
    file = selectedFile
    renderFileList(fileList, selectedFile ? [selectedFile] : [])
    clearEditor()
    setStatus(status, '')
    if (!selectedFile) return
    const controller = new AbortController()
    activeController = controller

    busy = true
    setBusy(root, button, true)
    fileInput.disabled = true
    updateControls()
    try {
      setStatus(status, copy.reading)
      const input = await selectedFile.arrayBuffer()
      if (controller.signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
      const metadata = await runPdfWorker({ operation: 'metadata-read', input }, { signal: controller.signal })
      if (disposed || currentOperation !== operation) return
      titleInput.value = metadata.fields.title
      authorInput.value = metadata.fields.author
      subjectInput.value = metadata.fields.subject
      keywordsInput.value = metadata.fields.keywords
      loaded = true
      setStatus(status, copy.loaded)
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      if (!controller.signal.aborted) {
        setStatus(status, error instanceof PdfWorkerError && error.code === 'encrypted-pdf' ? copy.encrypted : copy.readFailed, true)
      }
    } finally {
      if (activeController === controller) activeController = null
      busy = false
      if (!disposed) {
        setBusy(root, button, false)
        fileInput.disabled = false
        updateControls()
      }
    }
  })

  editableInputs.forEach((input) => input.addEventListener('input', invalidateResult))
  removeInput.addEventListener('change', invalidateResult)

  button.addEventListener('click', async () => {
    if (!file || !loaded || busy) return
    const sourceFile = file
    const removeAll = removeInput.checked
    const fields = normalizePdfMetadataFields({
      title: titleInput.value,
      author: authorInput.value,
      subject: subjectInput.value,
      keywords: keywordsInput.value,
    })
    const currentOperation = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    busy = true
    setBusy(root, button, true)
    fileInput.disabled = true
    updateControls()
    clearResults(result)

    try {
      setStatus(status, copy.writing)
      const input = await sourceFile.arrayBuffer()
      if (controller.signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
      const output = await runPdfWorker({
        operation: 'metadata-write',
        input,
        options: { fields, removeAll },
      }, { signal: controller.signal })
      const blob = pdfBlob(new Uint8Array(output.data))
      if (disposed || currentOperation !== operation) return
      renderResults(result, [{
        blob,
        name: replaceExtension(sourceFile.name, copy.suffix),
        description: `${removeAll ? copy.removed : copy.updated} · ${fmtKB(blob.size)}`,
      }])
      setStatus(status, removeAll ? copy.removed : copy.updated)
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      if (!controller.signal.aborted) {
        setStatus(status, error instanceof PdfWorkerError && error.code === 'encrypted-pdf' ? copy.encrypted : copy.saveFailed, true)
      }
    } finally {
      if (activeController === controller) activeController = null
      busy = false
      if (!disposed) {
        setBusy(root, button, false)
        fileInput.disabled = false
        updateControls()
      }
    }
  })

  return () => {
    disposed = true
    activeController?.abort()
    activeController = null
    operation += 1
    file = null
    clearEditor()
    root.removeAttribute('aria-busy')
  }
}

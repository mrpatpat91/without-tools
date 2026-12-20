import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, renderFileList } from '../utils/files'
import { pdfTextItemsToString } from '../utils/diff-text'
import { loadPdf } from '../utils/pdfjs'
import { formatPdfTextPages, pdfTextFilename } from '../utils/pdf-text'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'Text-based PDF',
    notice: 'Layout and formatting are not preserved. Image-only PDFs need text recognition (OCR).',
    action: 'Extract text',
    reading: 'Reading PDF …',
    page: 'Extracting page',
    ready: 'Text extracted.',
    noText: 'No text found. An image-only PDF needs text recognition (OCR).',
    preview: 'Extracted text',
    copy: 'Copy',
    copied: 'Text copied.',
    selected: 'Text selected. Please copy it.',
    save: 'Save as TXT',
    encrypted: 'The PDF is password-protected. Encrypted PDFs are not supported.',
    failed: 'The PDF could not be read.',
  } : {
    choose: 'PDF auswählen',
    drop: 'PDF mit Text',
    notice: 'Layout und Formatierung bleiben nicht erhalten. Reine Bild-PDFs brauchen die Texterkennung (OCR).',
    action: 'Text extrahieren',
    reading: 'Lese PDF …',
    page: 'Extrahiere Seite',
    ready: 'Text extrahiert.',
    noText: 'Kein Text gefunden. Eine reine Bild-PDF braucht die Texterkennung (OCR).',
    preview: 'Extrahierter Text',
    copy: 'Kopieren',
    copied: 'Text kopiert.',
    selected: 'Text markiert. Bitte kopieren.',
    save: 'Als TXT sichern',
    encrypted: 'Die PDF ist passwortgeschützt. Verschlüsselte PDFs werden nicht unterstützt.',
    failed: 'Die PDF konnte nicht gelesen werden.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdftext-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdftext-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdftext-list"></div>
    <p class="license-note">${copy.notice}</p>
    <div class="btn-row"><button class="btn" id="pdftext-go" type="button" disabled>${copy.action}</button></div>
    <div class="status" id="pdftext-status" role="status"></div>
    <section id="pdftext-output" hidden aria-labelledby="pdftext-output-label">
      <div class="frow">
        <label class="fl" id="pdftext-output-label" for="pdftext-text">${copy.preview}</label>
        <textarea id="pdftext-text" readonly spellcheck="false"></textarea>
      </div>
      <div class="btn-row" id="pdftext-actions">
        <button class="btn ghost" id="pdftext-copy" type="button">${copy.copy}</button>
      </div>
    </section>
  `)

  const fileInput = required<HTMLInputElement>(root, '#pdftext-file')
  const fileList = required<HTMLElement>(root, '#pdftext-list')
  const button = required<HTMLButtonElement>(root, '#pdftext-go')
  const status = required<HTMLElement>(root, '#pdftext-status')
  const output = required<HTMLElement>(root, '#pdftext-output')
  const text = required<HTMLTextAreaElement>(root, '#pdftext-text')
  const copyButton = required<HTMLButtonElement>(root, '#pdftext-copy')
  const actions = required<HTMLElement>(root, '#pdftext-actions')
  let file: File | null = null
  let busy = false
  let disposed = false
  let operation = 0

  function clearOutput(): void {
    clearResultDownloads(output)
    output.hidden = true
    delete output.dataset.resultReady
    text.value = ''
  }

  fileInput.addEventListener('change', () => {
    operation += 1
    file = fileInput.files?.[0] ?? null
    renderFileList(fileList, file ? [file] : [])
    clearOutput()
    setStatus(status, '')
    button.disabled = busy || !file
  })

  button.addEventListener('click', async () => {
    if (!file || busy) return
    const sourceFile = file
    const currentOperation = ++operation
    let pdf: PDFDocumentProxy | null = null
    busy = true
    setBusy(root, button, true)
    fileInput.disabled = true
    clearOutput()

    try {
      setStatus(status, copy.reading)
      pdf = await loadPdf(await sourceFile.arrayBuffer())
      const pages: string[] = []
      let hasText = false

      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        if (disposed || currentOperation !== operation) return
        setStatus(status, `${copy.page} ${pageNumber} ${english ? 'of' : 'von'} ${pdf.numPages} …`)
        const page = await pdf.getPage(pageNumber)
        try {
          const content = await page.getTextContent()
          const pageText = pdfTextItemsToString(content.items)
          pages.push(pageText)
          hasText ||= pageText.trim().length > 0
        } finally {
          page.cleanup()
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }

      if (disposed || currentOperation !== operation) return
      text.value = formatPdfTextPages(pages, locale)
      actions.appendChild(createResultDownload(
        output,
        new Blob([text.value], { type: 'text/plain;charset=utf-8' }),
        pdfTextFilename(sourceFile.name),
        { label: copy.save },
      ))
      output.hidden = false
      output.dataset.resultReady = 'true'
      setStatus(status, hasText ? copy.ready : copy.noText, !hasText)
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      setStatus(status, isPasswordError(error) ? copy.encrypted : copy.failed, true)
    } finally {
      try {
        if (pdf) await pdf.destroy()
      } finally {
        busy = false
        if (!disposed) {
          setBusy(root, button, false)
          fileInput.disabled = false
          button.disabled = !file
        }
      }
    }
  })

  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text.value)
      setStatus(status, copy.copied)
    } catch {
      text.focus()
      text.select()
      setStatus(status, copy.selected)
    }
  })

  return () => {
    disposed = true
    operation += 1
    file = null
    clearOutput()
    root.removeAttribute('aria-busy')
  }
}

function isPasswordError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'PasswordException' || /password/i.test(error.message)
}

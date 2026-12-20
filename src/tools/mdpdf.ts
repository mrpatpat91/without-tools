import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import notoSansBoldUrl from '../vendor/cv/fonts/NotoSans-Bold.ttf?url'
import notoSansRegularUrl from '../vendor/cv/fonts/NotoSans-Regular.ttf?url'
import { renderMarkdownPdf } from '../utils/office-md-pdf'
import { parseMarkdown, renderMarkdownToDom, serializeMarkdownBodyHtml, serializeStandaloneHtml } from '../utils/markdown-render'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    loadFile: 'Load .md file (optional)',
    titleLabel: 'Document title',
    titleDefault: 'Document',
    inputLabel: 'Markdown input',
    placeholder: '# Heading\n\nWrite **bold**, *italic*, lists and `code` locally …',
    previewTitle: 'Live preview',
    copyHtml: 'Copy HTML',
    downloadHtml: 'Save as .html',
    printPdf: 'Print / Save as PDF',
    pdfBtn: 'Download A4 PDF',
    pdfError: 'PDF could not be created.',
    copied: 'Clean HTML copied.',
    copyError: 'Could not copy HTML.',
    fileError: 'The selected file could not be read.',
    note: '100% local in this browser. Rendered safely via DOM nodes — raw HTML tags and unsafe links are neutralized. Use your browser’s Print dialog (“Save as PDF”) for crisp vector PDF output.',
  } : {
    loadFile: '.md-Datei laden (optional)',
    titleLabel: 'Dokumenttitel',
    titleDefault: 'Dokument',
    inputLabel: 'Markdown-Eingabe',
    placeholder: '# Überschrift\n\nSchreibe **fett**, *kursiv*, Listen und `Code` lokal …',
    previewTitle: 'Live-Vorschau',
    copyHtml: 'HTML kopieren',
    downloadHtml: 'Als .html sichern',
    printPdf: 'Drucken / Als PDF sichern',
    pdfBtn: 'A4-PDF herunterladen',
    pdfError: 'PDF konnte nicht erstellt werden.',
    copied: 'Sauberes HTML kopiert.',
    copyError: 'HTML konnte nicht kopiert werden.',
    fileError: 'Die gewählte Datei konnte nicht gelesen werden.',
    note: '100 % lokal in diesem Browser. Sicher über DOM-Knoten gerendert — rohe HTML-Tags und unsichere Links werden neutralisiert. Über den Browser-Druckdialog („Als PDF sichern“) entsteht eine saubere Vektor-PDF.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="mdpdf-file"><b>${copy.loadFile}</b>.md · .markdown · .txt</label>
    <input class="visually-hidden" id="mdpdf-file" type="file" accept=".md,.markdown,.txt,text/markdown,text/plain">
    <div class="frow">
      <label class="fl" for="mdpdf-title">${copy.titleLabel}</label>
      <input id="mdpdf-title" type="text" value="${copy.titleDefault}" autocomplete="off">
    </div>
    <div class="frow">
      <label class="fl" for="mdpdf-input">${copy.inputLabel}</label>
      <textarea id="mdpdf-input" rows="10" placeholder="${copy.placeholder}" spellcheck="true"></textarea>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="btn-row">
      <button class="btn" id="mdpdf-print" type="button">${copy.printPdf}</button>
      <button class="btn" id="mdpdf-pdf" type="button">${copy.pdfBtn}</button>
      <button class="btn ghost" id="mdpdf-copy" type="button">${copy.copyHtml}</button>
      <span id="mdpdf-download-slot"></span>
    </div>
    <div class="status" id="mdpdf-status" role="status"></div>
    <section class="result" id="mdpdf-result" aria-live="polite">
      <div class="rt">${copy.previewTitle}</div>
      <article id="mdpdf-preview"></article>
    </section>
  `)

  const fileInput = required<HTMLInputElement>(root, '#mdpdf-file')
  const titleInput = required<HTMLInputElement>(root, '#mdpdf-title')
  const input = required<HTMLTextAreaElement>(root, '#mdpdf-input')
  const printButton = required<HTMLButtonElement>(root, '#mdpdf-print')
  const pdfButton = required<HTMLButtonElement>(root, '#mdpdf-pdf')
  const copyButton = required<HTMLButtonElement>(root, '#mdpdf-copy')
  const downloadSlot = required<HTMLElement>(root, '#mdpdf-download-slot')
  const status = required<HTMLElement>(root, '#mdpdf-status')
  const result = required<HTMLElement>(root, '#mdpdf-result')
  const preview = required<HTMLElement>(root, '#mdpdf-preview')

  let lastBodyHtml = ''

  function update(): void {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    preview.replaceChildren()
    if (!input.value.trim()) {
      lastBodyHtml = ''
      result.classList.remove('show')
      delete result.dataset.resultReady
      return
    }
    const blocks = parseMarkdown(input.value)
    preview.appendChild(renderMarkdownToDom(blocks))
    lastBodyHtml = serializeMarkdownBodyHtml(blocks)
    const docTitle = titleInput.value.trim() || copy.titleDefault
    const standalone = serializeStandaloneHtml(blocks, docTitle, locale)
    const blob = new Blob([standalone], { type: 'text/html;charset=utf-8' })
    const safeName = `${docTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'document'}.html`
    downloadSlot.replaceChildren(createResultDownload(downloadSlot, blob, safeName, {
      className: 'btn ghost',
      label: copy.downloadHtml,
    }))
    result.classList.add('show')
    result.dataset.resultReady = 'true'
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (!file) return
    try {
      input.value = await file.text()
      const stem = file.name.replace(/\.[^.]+$/, '')
      if (stem) titleInput.value = stem
      setStatus(status, '')
      update()
    } catch {
      setStatus(status, copy.fileError, true)
    }
  })

  input.addEventListener('input', () => { setStatus(status, ''); update() })
  titleInput.addEventListener('input', update)

  copyButton.addEventListener('click', async () => {
    if (!lastBodyHtml) return
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lastBodyHtml)
        setStatus(status, copy.copied)
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  pdfButton.addEventListener('click', async () => {
    if (!input.value.trim()) return
    try {
      const load = async (url: string): Promise<Uint8Array> => {
        const r = await fetch(url, { credentials: 'same-origin' })
        if (!r.ok) throw new Error('font')
        return new Uint8Array(await r.arrayBuffer())
      }
      const docTitle = titleInput.value.trim() || copy.titleDefault
      const bytes = await renderMarkdownPdf(parseMarkdown(input.value), docTitle, { regular: await load(notoSansRegularUrl), bold: await load(notoSansBoldUrl) })
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${docTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'document'}.pdf`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch {
      setStatus(status, copy.pdfError, true)
    }
  })

  printButton.addEventListener('click', () => {
    if (!input.value.trim()) return
    window.print()
  })

  return () => {
    clearResultDownloads(downloadSlot)
    preview.replaceChildren()
  }
}

export default { mount }

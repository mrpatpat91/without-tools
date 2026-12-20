import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload, fmtKB } from '../utils/files'
import {
  createSampleDocxBytes,
  defaultDocOutputFormat,
  DocConvertError,
  docOutputFilename,
  docOutputMime,
  markdownToDocx,
  markdownToHtml,
  markdownToPlainText,
  parseDocumentToMarkdown,
  type DocOutputFormat,
  type ParsedDocument,
} from '../utils/doc-convert'
import { parseMarkdown } from '../utils/markdown-render'
import { renderMarkdownPdf } from '../utils/office-md-pdf'
import notoSansBoldUrl from '../vendor/cv/fonts/NotoSans-Bold.ttf?url'
import notoSansRegularUrl from '../vendor/cv/fonts/NotoSans-Regular.ttf?url'

const OUTPUT_FORMATS: readonly DocOutputFormat[] = ['pdf', 'md', 'docx', 'html', 'txt']

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    dropTitle: 'Drop a document, presentation, or eBook',
    dropHint: 'DOCX · ODT · RTF · PPTX · EPUB · HTML · Markdown · TXT — 100% local, 0 KB uploaded',
    sampleBtn: 'Load sample .docx',
    clearBtn: 'Clear',
    outputLabel: 'Convert to',
    convertBtn: 'Convert & download',
    copyBtn: 'Copy text',
    previewLabel: 'Extracted content preview (Markdown)',
    statSource: 'Source',
    statWords: 'Words',
    statSections: 'Sections',
    statSize: 'Input size',
    optPdf: 'PDF (vector A4)',
    optMd: 'Markdown (.md)',
    optDocx: 'Word (.docx)',
    optHtml: 'HTML (.html)',
    optTxt: 'Plain text (.txt)',
    converting: 'Building output locally …',
    done: (fmt: string, size: string) => `Converted to ${fmt.toUpperCase()} (${size}).`,
    copied: 'Content copied to clipboard.',
    copyFailed: 'Could not copy to clipboard.',
    errLegacy: 'Legacy binary .doc / .ppt files cannot be decoded offline without LibreOffice. Re-save as .docx / .pptx and drop it again.',
    errUnsafe: 'This archive exceeds safe local decompression limits.',
    errUnsupported: 'Unsupported file ending. Drop DOCX, ODT, RTF, PPTX, EPUB, HTML, MD, or TXT.',
    errEmpty: 'No readable text was found in this document.',
    errLarge: 'File exceeds the 64 MiB local limit.',
    errGeneric: 'Could not convert this document. Make sure it is unencrypted and not corrupted.',
    note: 'Preserves headings, bold/italic, links, lists, tables, PPTX speaker notes & EPUB chapter order. Zero uploads, zero external fonts.',
  } : {
    dropTitle: 'Dokument, Präsentation oder E-Book ablegen',
    dropHint: 'DOCX · ODT · RTF · PPTX · EPUB · HTML · Markdown · TXT — 100 % lokal, 0 KB Upload',
    sampleBtn: 'Beispiel-.docx laden',
    clearBtn: 'Leeren',
    outputLabel: 'Umwandeln in',
    convertBtn: 'Umwandeln & herunterladen',
    copyBtn: 'Text kopieren',
    previewLabel: 'Inhaltsvorschau (Markdown)',
    statSource: 'Quelle',
    statWords: 'Wörter',
    statSections: 'Abschnitte',
    statSize: 'Dateigröße',
    optPdf: 'PDF (Vektor-A4)',
    optMd: 'Markdown (.md)',
    optDocx: 'Word (.docx)',
    optHtml: 'HTML (.html)',
    optTxt: 'Klartext (.txt)',
    converting: 'Erstelle Datei lokal …',
    done: (fmt: string, size: string) => `In ${fmt.toUpperCase()} umgewandelt (${size}).`,
    copied: 'Inhalt in die Zwischenablage kopiert.',
    copyFailed: 'Kopieren fehlgeschlagen.',
    errLegacy: 'Alte binäre .doc-/ .ppt-Dateien lassen sich ohne LibreOffice nicht offline lesen. Bitte als .docx / .pptx neu speichern.',
    errUnsafe: 'Dieses Archiv überschreitet die sicheren lokalen Entpackgrenzen.',
    errUnsupported: 'Nicht unterstützte Dateiendung. Bitte DOCX, ODT, RTF, PPTX, EPUB, HTML, MD oder TXT ablegen.',
    errEmpty: 'In diesem Dokument wurde kein lesbarer Text gefunden.',
    errLarge: 'Die Datei überschreitet das lokale Limit von 64 MiB.',
    errGeneric: 'Dokument konnte nicht konvertiert werden. Bitte prüfen, dass es nicht verschlüsselt oder beschädigt ist.',
    note: 'Erhält Überschriften, Fett/Kursiv, Links, Listen, Tabellen, PPTX-Notizen & EPUB-Kapitelreihenfolge. Null Uploads, null externe Schriften.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="docconv-file"><b>${copy.dropTitle}</b>${copy.dropHint}</label>
    <input class="visually-hidden" id="docconv-file" type="file" accept=".docx,.odt,.rtf,.pptx,.epub,.html,.htm,.xhtml,.md,.markdown,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/rtf,text/rtf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/epub+zip,text/html,text/markdown,text/plain">
    <div class="btn-row">
      <button class="btn ghost small" id="docconv-sample" type="button">${copy.sampleBtn}</button>
      <button class="btn ghost small" id="docconv-clear" type="button">${copy.clearBtn}</button>
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="docconv-status" role="status"></div>
    <div class="result" id="docconv-result" aria-live="polite" hidden>
      <div class="awm-metrics" id="docconv-stats"></div>
      <div class="frow">
        <label class="fl" for="docconv-format">${copy.outputLabel}</label>
        <select id="docconv-format">
          <option value="pdf">${copy.optPdf}</option>
          <option value="md">${copy.optMd}</option>
          <option value="docx">${copy.optDocx}</option>
          <option value="html">${copy.optHtml}</option>
          <option value="txt">${copy.optTxt}</option>
        </select>
      </div>
      <div class="btn-row">
        <button class="btn primary" id="docconv-go" type="button">${copy.convertBtn}</button>
        <button class="btn ghost" id="docconv-copy" type="button">${copy.copyBtn}</button>
        <span id="docconv-download-slot"></span>
      </div>
      <details class="adv-options">
        <summary>${english ? 'Preview extracted text (Markdown)' : 'Extrahierten Text anzeigen (Markdown)'}</summary>
        <div class="adv-options-body">
          <div class="frow">
            <label class="fl" for="docconv-preview">${copy.previewLabel}</label>
            <textarea id="docconv-preview" rows="12" readonly spellcheck="false"></textarea>
          </div>
        </div>
      </details>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#docconv-file')
  const sampleBtn = required<HTMLButtonElement>(root, '#docconv-sample')
  const clearBtn = required<HTMLButtonElement>(root, '#docconv-clear')
  const statusEl = required<HTMLDivElement>(root, '#docconv-status')
  const resultEl = required<HTMLDivElement>(root, '#docconv-result')
  const statsEl = required<HTMLDivElement>(root, '#docconv-stats')
  const formatSelect = required<HTMLSelectElement>(root, '#docconv-format')
  const convertBtn = required<HTMLButtonElement>(root, '#docconv-go')
  const copyBtn = required<HTMLButtonElement>(root, '#docconv-copy')
  const downloadSlot = required<HTMLElement>(root, '#docconv-download-slot')
  const previewEl = required<HTMLTextAreaElement>(root, '#docconv-preview')

  let currentDoc: ParsedDocument | null = null
  let currentFileName = 'document.docx'
  let disposed = false

  function makeStat(label: string, value: string): HTMLDivElement {
    const card = document.createElement('div')
    card.className = 'awm-metric'
    const l = document.createElement('span')
    l.className = 'awm-metric-label'
    l.textContent = label
    const v = document.createElement('strong')
    v.className = 'awm-metric-val'
    v.textContent = value
    card.append(l, v)
    return card
  }

  function mapError(error: unknown): string {
    if (error instanceof DocConvertError) {
      switch (error.code) {
        case 'legacy-binary': return copy.errLegacy
        case 'unsafe-archive': return copy.errUnsafe
        case 'unsupported-format': return copy.errUnsupported
        case 'empty-document': return copy.errEmpty
        case 'too-large': return copy.errLarge
        default: return copy.errGeneric
      }
    }
    return copy.errGeneric
  }

  function loadBytes(bytes: Uint8Array, fileName: string): void {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    try {
      const parsed = parseDocumentToMarkdown(bytes, fileName)
      currentDoc = parsed
      currentFileName = fileName
      statsEl.replaceChildren(
        makeStat(copy.statSource, parsed.format.toUpperCase()),
        makeStat(copy.statWords, parsed.wordCount.toLocaleString(english ? 'en-US' : 'de-DE')),
        makeStat(copy.statSections, String(parsed.sections)),
        makeStat(copy.statSize, fmtKB(bytes.byteLength)),
      )
      previewEl.value = parsed.markdown
      formatSelect.value = defaultDocOutputFormat(parsed.format)
      resultEl.hidden = false
      resultEl.classList.add('show')
      resultEl.dataset.resultReady = 'true'
      setStatus(statusEl, '')
    } catch (error) {
      currentDoc = null
      resultEl.hidden = true
      resultEl.classList.remove('show')
      delete resultEl.dataset.resultReady
      setStatus(statusEl, mapError(error), true)
    }
  }

  async function buildOutput(): Promise<void> {
    if (!currentDoc) return
    const format = formatSelect.value as DocOutputFormat
    if (!OUTPUT_FORMATS.includes(format)) return
    setBusy(root, convertBtn, true)
    setStatus(statusEl, copy.converting)
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    try {
      let blob: Blob
      if (format === 'md') {
        blob = new Blob([currentDoc.markdown + '\n'], { type: docOutputMime(format) })
      } else if (format === 'txt') {
        blob = new Blob([markdownToPlainText(currentDoc.markdown)], { type: docOutputMime(format) })
      } else if (format === 'html') {
        blob = new Blob([markdownToHtml(currentDoc.markdown, currentDoc.title, locale)], { type: docOutputMime(format) })
      } else if (format === 'docx') {
        const docxBytes = markdownToDocx(currentDoc.markdown, locale)
        blob = new Blob([docxBytes as BlobPart], { type: docOutputMime(format) })
      } else {
        const loadFont = async (url: string): Promise<Uint8Array> => {
          const response = await fetch(url, { credentials: 'same-origin' })
          if (!response.ok) throw new Error('font-load-failed')
          return new Uint8Array(await response.arrayBuffer())
        }
        const [regular, bold] = await Promise.all([loadFont(notoSansRegularUrl), loadFont(notoSansBoldUrl)])
        const pdfBytes = await renderMarkdownPdf(parseMarkdown(currentDoc.markdown), currentDoc.title, { regular, bold })
        blob = new Blob([pdfBytes as BlobPart], { type: docOutputMime(format) })
      }
      if (disposed) return
      const outName = docOutputFilename(currentFileName, format)
      const link = createResultDownload(downloadSlot, blob, outName, {
        className: 'btn primary',
        label: `${english ? 'Download' : 'Laden'} ${outName}`,
      })
      downloadSlot.replaceChildren(link)
      setStatus(statusEl, copy.done(format, fmtKB(blob.size)))
    } catch (error) {
      if (!disposed) setStatus(statusEl, mapError(error), true)
    } finally {
      if (!disposed) setBusy(root, convertBtn, false)
    }
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    if (!file) return
    fileInput.value = ''
    void file
      .arrayBuffer()
      .then((buf) => loadBytes(new Uint8Array(buf), file.name))
      .catch(() => setStatus(statusEl, copy.errGeneric, true))
  })

  sampleBtn.addEventListener('click', () => {
    loadBytes(createSampleDocxBytes(locale), english ? 'sample-document.docx' : 'beispiel-dokument.docx')
  })

  clearBtn.addEventListener('click', () => {
    currentDoc = null
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
    previewEl.value = ''
    resultEl.hidden = true
    resultEl.classList.remove('show')
    delete resultEl.dataset.resultReady
    setStatus(statusEl, '')
  })

  formatSelect.addEventListener('change', () => {
    clearResultDownloads(downloadSlot)
    downloadSlot.replaceChildren()
  })

  convertBtn.addEventListener('click', () => {
    void buildOutput()
  })

  copyBtn.addEventListener('click', () => {
    if (!previewEl.value) return
    if (!window.isSecureContext || !navigator.clipboard?.writeText) {
      setStatus(statusEl, copy.copyFailed, true)
      return
    }
    navigator.clipboard
      .writeText(previewEl.value)
      .then(() => setStatus(statusEl, copy.copied))
      .catch(() => setStatus(statusEl, copy.copyFailed, true))
  })

  return () => {
    disposed = true
    clearResultDownloads(downloadSlot)
  }
}

export default { mount }

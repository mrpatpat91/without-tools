import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { canvasBlob, releaseCanvas } from '../utils/image'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import { createStructuredDocx, DOCX_MIME, pdfToDocxFilename } from '../utils/pdf-docx'
import { documentLayoutContext, linesToBlocks, buildLines, toTokens } from '../utils/pdf-docx-layout'
import type { DocxBlock } from '../utils/pdf-docx-layout'
import { loadPdf } from '../utils/pdfjs'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'or drop it here · no upload',
    noticeLead: 'Structure is guessed from the text.',
    notice: 'Headings, bold/italic, lists and simple tables are detected heuristically; exact layout, fonts and embedded images are not reproduced. Scanned PDFs need text recognition (OCR) first.',
    images: 'Add a page image after each page’s text (larger file)',
    action: 'Create DOCX',
    opening: 'Opening PDF locally …',
    progress: (page: number, total: number) => `Reading page ${page} of ${total} …`,
    creating: 'Creating DOCX locally …',
    ready: (pages: number) => `${pages} ${pages === 1 ? 'page' : 'pages'} written to one DOCX.`,
    unsupported: 'Choose a PDF file.',
    noText: 'No extractable text was found. A scanned PDF needs text recognition (OCR) first.',
    encrypted: 'The PDF is password-protected. Encrypted PDFs are not supported.',
    memory: 'There is not enough browser memory for this PDF. Close other tabs or split the PDF and try again.',
    failed: 'The PDF could not be converted locally.',
  } : {
    choose: 'PDF auswählen',
    drop: 'oder hier ablegen · kein Upload',
    noticeLead: 'Struktur wird aus dem Text geschätzt.',
    notice: 'Überschriften, Fett/Kursiv, Listen und einfache Tabellen werden heuristisch erkannt; genaues Layout, Schriften und eingebettete Bilder werden nicht übernommen. Gescannte PDFs benötigen zuerst die Texterkennung (OCR).',
    images: 'Nach dem Text jeder Seite ein Seitenbild einfügen (größere Datei)',
    action: 'DOCX erstellen',
    opening: 'PDF wird lokal geöffnet …',
    progress: (page: number, total: number) => `Lese Seite ${page} von ${total} …`,
    creating: 'DOCX wird lokal erstellt …',
    ready: (pages: number) => `${pages} ${pages === 1 ? 'Seite' : 'Seiten'} in eine DOCX geschrieben.`,
    unsupported: 'Bitte eine PDF-Datei auswählen.',
    noText: 'Kein extrahierbarer Text gefunden. Eine gescannte PDF benötigt zuerst die Texterkennung (OCR).',
    encrypted: 'Die PDF ist passwortgeschützt. Verschlüsselte PDFs werden nicht unterstützt.',
    memory: 'Für diese PDF reicht der Browserspeicher nicht aus. Schließe andere Tabs oder teile die PDF und versuche es erneut.',
    failed: 'Die PDF konnte lokal nicht umgewandelt werden.',
  }

  setTrustedMarkup(root, `
    <label class="drop" id="pdfdocx-drop" for="pdfdocx-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfdocx-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfdocx-list"></div>
    <p class="pdfdocx-notice"><strong>${copy.noticeLead}</strong> ${copy.notice}</p>
    <label class="check"><input type="checkbox" id="pdfdocx-images"> ${copy.images}</label>
    <div class="btn-row"><button class="btn" id="pdfdocx-go" type="button" disabled>${copy.action}</button></div>
    <div class="status" id="pdfdocx-status" role="status" aria-live="polite"></div>
    <div class="result" id="pdfdocx-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#pdfdocx-file')
  const drop = required<HTMLElement>(root, '#pdfdocx-drop')
  const list = required<HTMLElement>(root, '#pdfdocx-list')
  const button = required<HTMLButtonElement>(root, '#pdfdocx-go')
  const withImages = required<HTMLInputElement>(root, '#pdfdocx-images')
  const status = required<HTMLElement>(root, '#pdfdocx-status')
  const result = required<HTMLElement>(root, '#pdfdocx-result')

  let file: File | null = null
  let disposed = false
  let busy = false
  let operation = 0

  input.addEventListener('change', () => selectFile(input.files?.[0] ?? null))
  drop.addEventListener('dragenter', markDrag)
  drop.addEventListener('dragover', markDrag)
  drop.addEventListener('dragleave', () => drop.classList.remove('hover'))
  drop.addEventListener('drop', (event) => {
    event.preventDefault()
    drop.classList.remove('hover')
    selectFile(event.dataTransfer?.files[0] ?? null)
  })

  button.addEventListener('click', async () => {
    if (!file || busy || disposed) return
    const source = file
    const currentOperation = ++operation
    let pdf: PDFDocumentProxy | null = null
    busy = true
    setBusy(root, button, true)
    input.disabled = true
    drop.setAttribute('aria-disabled', 'true')
    clearResults(result)

    try {
      setStatus(status, copy.opening)
      pdf = await loadPdf(await source.arrayBuffer())
      const pagesItems: unknown[][] = []
      const pageFonts: Record<string, string>[] = []
      const pageImages: (DocxBlock | null)[] = []
      const addImages = withImages.checked
      let hasText = false

      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        if (disposed || currentOperation !== operation) return
        setStatus(status, copy.progress(pageNumber, pdf.numPages))
        const page = await pdf.getPage(pageNumber)
        try {
          const content = await page.getTextContent()
          const fonts: Record<string, string> = {}
          const fontKeys = new Set<string>()
          for (const raw of content.items) {
            const key = (raw as { fontName?: unknown }).fontName
            if (typeof key === 'string') fontKeys.add(key)
          }
          if (fontKeys.size) {
            try {
              await page.getOperatorList()
              for (const key of fontKeys) {
                const loaded = page.commonObjs.has(key) ? (page.commonObjs.get(key) as { name?: unknown } | null) : null
                if (typeof loaded?.name === 'string') fonts[key] = loaded.name
              }
            } catch {
              // Font names are a hint only.
            }
          }
          pagesItems.push(content.items as unknown[])
          pageFonts.push(fonts)
          hasText ||= content.items.some((item) => typeof (item as { str?: unknown }).str === 'string' && (item as { str: string }).str.trim().length > 0)
          pageImages.push(addImages ? await renderPageImage(page) : null)
        } finally {
          page.cleanup()
        }
        await yieldToBrowser()
      }

      if (disposed || currentOperation !== operation) return
      if (!hasText) {
        setStatus(status, copy.noText, true)
        return
      }

      setStatus(status, copy.creating)
      await yieldToBrowser()
      const allFonts = Object.assign({}, ...pageFonts) as Record<string, string>
      const context = documentLayoutContext(pagesItems, allFonts)
      let numberedList = 1
      const pages = pagesItems.map((items, index) => {
        const blocks = linesToBlocks(buildLines(toTokens(items, pageFonts[index])), context.body, context.headings, { nextListIndex: numberedList })
        for (const block of blocks) if (block.type === 'list' && block.ordered) numberedList = Math.max(numberedList, block.listIndex)
        const image = pageImages[index]
        if (image) blocks.push(image)
        return blocks
      })
      const bytes = createStructuredDocx(pages, locale)
      if (disposed || currentOperation !== operation) return
      const blob = docxBlob(bytes)
      renderResults(result, [{
        blob,
        name: pdfToDocxFilename(source.name),
        description: `${copy.ready(pages.length)} · ${fmtKB(blob.size)}`,
      }])
      setStatus(status, copy.ready(pages.length))
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      const message = isPasswordError(error)
        ? copy.encrypted
        : isMemoryError(error)
          ? copy.memory
          : copy.failed
      setStatus(status, message, true)
    } finally {
      if (pdf) await pdf.destroy().catch(() => undefined)
      busy = false
      if (!disposed && currentOperation === operation) {
        setBusy(root, button, false)
        input.disabled = false
        drop.removeAttribute('aria-disabled')
        button.disabled = !file
      }
    }
  })

  function markDrag(event: DragEvent): void {
    event.preventDefault()
    if (!busy) drop.classList.add('hover')
  }

  function selectFile(selected: File | null): void {
    if (busy) return
    operation += 1
    const supported = selected && isPdfFile(selected) ? selected : null
    file = supported
    renderFileList(list, supported ? [supported] : [])
    clearResults(result)
    setStatus(status, selected && !supported ? copy.unsupported : '')
    button.disabled = !supported
  }

  return () => {
    disposed = true
    operation += 1
    file = null
    drop.classList.remove('hover')
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

async function renderPageImage(page: PDFPageProxy): Promise<DocxBlock | null> {
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(1.5, 1600 / Math.max(base.width, base.height))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) {
    releaseCanvas(canvas)
    return null
  }
  try {
    await page.render({ canvas, canvasContext: context, viewport, background: '#FFFFFF' }).promise
    const blob = await canvasBlob(canvas, 'image/jpeg', 0.8)
    return { type: 'image', data: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg', widthPt: base.width, heightPt: base.height }
  } finally {
    releaseCanvas(canvas)
  }
}

function docxBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Blob([copy.buffer], { type: DOCX_MIME })
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

function isPasswordError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'PasswordException' || /password/i.test(error.message)
}

function isMemoryError(error: unknown): boolean {
  if (error instanceof RangeError) return true
  if (!(error instanceof Error)) return false
  return /out of memory|allocation|array buffer|invalid array length|insufficient memory/i.test(error.message)
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

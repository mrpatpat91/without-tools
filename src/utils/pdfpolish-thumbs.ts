import { loadPdf, renderPdfPage } from './pdfjs'
import { releaseCanvas } from './image'

export interface PageThumbsOptions {
  /** Highest number of pages to render as thumbnails. */
  maxPages?: number
  /** Thumbnail width in CSS pixels. */
  width?: number
  selectable: boolean
  selected?: ReadonlySet<number>
  onToggle?: (page: number) => void
  label: (page: number) => string
  isCancelled: () => boolean
}

export interface PageThumbs {
  pageCount: number
  setSelected(selected: ReadonlySet<number>): void
  destroy(): void
}

const SELECTED_OUTLINE = '3px solid #1a73e8'

/** Renders small PDF.js page previews into `host`. Page numbers are 1-based. */
export async function renderPageThumbs(host: HTMLElement, bytes: ArrayBuffer, options: PageThumbsOptions): Promise<PageThumbs> {
  host.replaceChildren()
  const pdf = await loadPdf(bytes.slice(0))
  const pageCount = pdf.numPages
  const buttons: HTMLElement[] = []
  let selected = new Set(options.selected ?? [])
  let destroyed = false

  function paint(): void {
    buttons.forEach((element, index) => {
      const on = selected.has(index + 1)
      element.style.outline = on ? SELECTED_OUTLINE : '1px solid #c8c8c8'
      element.style.opacity = options.selectable && !on ? '.55' : '1'
      if (element instanceof HTMLButtonElement) element.setAttribute('aria-pressed', String(on))
    })
  }

  const shown = Math.min(pageCount, options.maxPages ?? 200)
  host.style.display = 'flex'
  host.style.flexWrap = 'wrap'
  host.style.gap = '8px'
  for (let page = 1; page <= shown; page += 1) {
    const element = document.createElement(options.selectable ? 'button' : 'div')
    if (element instanceof HTMLButtonElement) {
      element.type = 'button'
      element.addEventListener('click', () => options.onToggle?.(page))
    }
    element.className = 'page-thumb'
    element.style.padding = '2px'
    element.style.background = '#fff'
    element.style.cursor = options.selectable ? 'pointer' : 'default'
    element.style.display = 'flex'
    element.style.flexDirection = 'column'
    element.style.alignItems = 'center'
    const caption = document.createElement('span')
    caption.textContent = options.label(page)
    caption.style.fontSize = '.75rem'
    caption.style.color = '#333'
    element.setAttribute('aria-label', options.label(page))
    element.append(caption)
    host.append(element)
    buttons.push(element)
  }
  paint()

  void (async () => {
    try {
      for (let page = 1; page <= shown; page += 1) {
        if (destroyed || options.isCancelled()) break
        const proxy = await pdf.getPage(page)
        let canvas: HTMLCanvasElement | null = null
        try {
          canvas = await renderPdfPage(proxy, Math.round((options.width ?? 110) * Math.min(2, window.devicePixelRatio || 1)))
          if (destroyed || options.isCancelled()) break
          canvas.style.width = `${options.width ?? 110}px`
          canvas.style.height = 'auto'
          canvas.setAttribute('aria-hidden', 'true')
          buttons[page - 1].prepend(canvas)
          canvas = null
        } finally {
          releaseCanvas(canvas)
          proxy.cleanup()
        }
      }
    } catch {
      // Thumbnails are optional; the controls keep working with page numbers only.
    } finally {
      if (destroyed || options.isCancelled()) void pdf.destroy()
    }
  })()

  return {
    pageCount,
    setSelected(next) { selected = new Set(next); paint() },
    destroy() {
      destroyed = true
      host.replaceChildren()
      void pdf.destroy()
    },
  }
}

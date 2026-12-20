import type { Locale, ToolRoute } from '../types'
import { detectExtensionOrMimeKind, type DropFileKind } from './drop-router'
import { getResultDownloadBlob } from './files'
import { savePendingDrop } from './pending-drop'

export interface ChainSuggestion {
  toolId: string
  kind: DropFileKind
}

export interface AttachToolChainOptions {
  navigate?: (path: string) => void
  limit?: number
}

export interface ToolChainHandle {
  dispose: () => void
  refresh: () => void
}

const CHAIN_MAP: Partial<Record<DropFileKind, readonly string[]>> = {
  image: ['shrink', 'exif', 'aiwatermark', 'shotframe', 'wm', 'social', 'img2pdf', 'upscale', 'background', 'convert', 'fileencrypt'],
  heic: ['convert', 'shrink', 'exif', 'aiwatermark', 'wm', 'social', 'img2pdf', 'fileencrypt'],
  pdf: ['pdfcompress', 'sign', 'pdfpassword', 'redact', 'pdfwatermark', 'pdfnumbers', 'ocr', 'pdfa', 'pdfsplit', 'erechnung', 'localsummarize', 'aiwatermark', 'llmpack', 'fileencrypt'],
  audio: ['audioprocess', 'voice', 'fileencrypt'],
  video: ['videocompress', 'videotrim', 'videoframe', 'videomute', 'videogif', 'videosocial', 'videoaudio', 'fileencrypt'],
  zip: ['zipfiles', 'fileencrypt'],
  encrypted: ['fileencrypt'],
  csv: ['csv', 'tableconvert', 'diff', 'jsonformat'],
  xlsx: ['tableconvert', 'csv', 'diff'],
  json: ['jsonformat', 'yamljson', 'tableconvert', 'diff'],
  xml: ['erechnung', 'diff', 'unicodestrip', 'llmpack'],
  markdown: ['mdpdf', 'localsummarize', 'aiwatermark', 'wordcount', 'promptmask', 'unicodestrip', 'llmpack', 'diff', 'regextester'],
  text: ['localsummarize', 'aiwatermark', 'wordcount', 'promptmask', 'unicodestrip', 'mdpdf', 'diff', 'regextester'],
}

const LABELS: Record<Locale, { heading: string; prefix: string; busy: string }> = {
  en: {
    heading: 'Continue with',
    prefix: 'Continue with →',
    busy: 'Opening…',
  },
  de: {
    heading: 'Weiter mit',
    prefix: 'Weiter mit →',
    busy: 'Wird geöffnet…',
  },
}

export function suggestChainTools(
  currentToolId: string,
  filename: string,
  mime: string,
  availableToolIds: readonly string[],
  limit = 4,
): ChainSuggestion[] {
  const kind = detectExtensionOrMimeKind(filename, mime)
  const candidates = CHAIN_MAP[kind]
  if (!candidates || candidates.length === 0) return []

  const available = new Set(availableToolIds)
  const seen = new Set<string>()
  const results: ChainSuggestion[] = []
  const maxItems = Math.max(0, limit)

  for (const toolId of candidates) {
    if (results.length >= maxItems) break
    if (toolId === currentToolId) continue
    if (seen.has(toolId)) continue
    if (!available.has(toolId)) continue
    seen.add(toolId)
    results.push({ toolId, kind })
  }

  return results
}

function findPrimaryBlobDownloadLink(root: HTMLElement): HTMLAnchorElement | null {
  const selector = 'a[download][href^="blob:"]'
  const insideResult = root.querySelector<HTMLAnchorElement>(`.result ${selector}`)
  if (insideResult) return insideResult
  return root.querySelector<HTMLAnchorElement>(selector)
}

export function attachToolChainBar(
  resultRoot: HTMLElement,
  currentToolId: string,
  locale: Locale,
  routes: readonly ToolRoute[],
  options: AttachToolChainOptions = {},
): ToolChainHandle {
  const readyRoutes = routes.filter((route) => route.status === 'ready')
  const routeMap = new Map(readyRoutes.map((route) => [route.id, route]))
  const availableIds = readyRoutes.map((route) => route.id)
  const copy = LABELS[locale] ?? LABELS.en
  const limit = options.limit ?? 4
  const navigate = options.navigate ?? ((path: string) => {
    if (typeof window !== 'undefined' && window.location) {
      window.location.assign(path)
    }
  })

  let barEl: HTMLElement | null = null
  let lastHref = ''
  let lastDownload = ''
  let disposed = false

  const removeBar = () => {
    if (barEl) {
      barEl.remove()
      barEl = null
    }
    lastHref = ''
    lastDownload = ''
  }

  const renderBar = () => {
    if (disposed) return
    const link = findPrimaryBlobDownloadLink(resultRoot)
    if (!link) {
      removeBar()
      return
    }

    const href = link.getAttribute('href') ?? ''
    const filename = (link.getAttribute('download') ?? '').trim() || 'output'
    const mime = (link.getAttribute('type') ?? '').trim()

    if (!href.startsWith('blob:')) {
      removeBar()
      return
    }

    if (barEl && href === lastHref && filename === lastDownload && resultRoot.contains(barEl)) {
      return
    }

    const suggestions = suggestChainTools(currentToolId, filename, mime, availableIds, limit)
    if (suggestions.length === 0) {
      removeBar()
      return
    }

    removeBar()
    lastHref = href
    lastDownload = filename

    const nav = document.createElement('nav')
    nav.className = 'tool-chain-bar'
    nav.setAttribute('aria-label', copy.heading)

    const label = document.createElement('span')
    label.className = 'tool-chain-label'
    label.textContent = copy.prefix
    nav.appendChild(label)

    const list = document.createElement('div')
    list.className = 'tool-chain-actions'

    for (const suggestion of suggestions) {
      const targetRoute = routeMap.get(suggestion.toolId)
      if (!targetRoute) continue

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tool-chain-btn'
      btn.textContent = targetRoute.label
      btn.setAttribute('data-chain-tool', targetRoute.id)

      btn.addEventListener('click', async () => {
        if (btn.disabled) return
        btn.disabled = true
        const originalText = btn.textContent ?? targetRoute.label
        btn.textContent = copy.busy
        try {
          const registered = getResultDownloadBlob(link)
          if (!registered) {
            btn.disabled = false
            btn.textContent = originalText
            return
          }
          const fileType = registered.blob.type || mime || 'application/octet-stream'
          const file = new File([registered.blob], registered.filename || filename, { type: fileType })
          await savePendingDrop({
            toolId: targetRoute.id,
            files: [file],
          })
          navigate(targetRoute.path)
        } catch {
          btn.disabled = false
          btn.textContent = originalText
        }
      })

      list.appendChild(btn)
    }

    nav.appendChild(list)

    const container = link.closest('.result') ?? resultRoot
    container.appendChild(nav)
    barEl = nav
  }

  let observer: MutationObserver | null = null
  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(() => {
      renderBar()
    })
    observer.observe(resultRoot, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['href', 'download'],
    })
  }

  renderBar()

  return {
    refresh: renderBar,
    dispose: () => {
      disposed = true
      observer?.disconnect()
      observer = null
      removeBar()
    },
  }
}

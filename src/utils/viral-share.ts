import type { Locale, ToolRoute } from '../types'

export type ViralShareRoute = Pick<ToolRoute, 'label' | 'path'> & Partial<Pick<ToolRoute, 'title'>>

export interface ViralShareBarOptions {
  origin?: string
  userAgent?: string
  resetDelayMs?: number
}

export interface ViralShareBarHandle {
  element: HTMLElement
  dispose: () => void
}

const DEFAULT_ORIGIN = 'https://without.tools'
const DEFAULT_RESET_DELAY_MS = 2000

export function buildToolShareUrl(path: string, origin = DEFAULT_ORIGIN): string {
  const cleanOrigin = (origin || DEFAULT_ORIGIN).trim().replace(/\/+$/, '') || DEFAULT_ORIGIN
  const trimmedPath = path.trim()
  const cleanPath = trimmedPath ? (trimmedPath.startsWith('/') ? trimmedPath : `/${trimmedPath}`) : '/'
  return `${cleanOrigin}${cleanPath}`
}

export function buildToolShareCopy(
  route: Pick<ToolRoute, 'label' | 'path'>,
  locale: Locale,
  origin = DEFAULT_ORIGIN,
): string {
  const name = route.label.trim() || 'without.tools'
  const url = buildToolShareUrl(route.path, origin)
  if (locale === 'de') {
    return `Gerade ${name} auf without.tools genutzt — 100 % lokal im Browser, 0 KB Upload, funktioniert offline: ${url}`
  }
  return `I just used ${name} on without.tools — 100% local in the browser, 0 KB uploaded, works offline: ${url}`
}

export function buildXShareUrl(text: string): string {
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`
}

export function buildRedditShareUrl(url: string, title: string): string {
  return `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}`
}

export function buildWhatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`
}

export function bookmarkShortcutLabel(userAgent?: string): '⌘D' | 'Ctrl+D' {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  if (/macintosh|mac os x|macos|iphone|ipad|ipod/i.test(ua)) {
    return '⌘D'
  }
  return 'Ctrl+D'
}

export function attachViralShareBar(
  anchor: HTMLElement,
  route: ViralShareRoute,
  locale: Locale,
  options: ViralShareBarOptions = {},
): ViralShareBarHandle {
  const doc = anchor.ownerDocument ?? document
  const origin = options.origin
    ?? (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : DEFAULT_ORIGIN)
  const shortcut = bookmarkShortcutLabel(options.userAgent)
  const resetDelayMs = options.resetDelayMs ?? DEFAULT_RESET_DELAY_MS
  const shareUrl = buildToolShareUrl(route.path, origin)
  const shareCopy = buildToolShareCopy(route, locale, origin)

  const copyIdleLabel = locale === 'de' ? 'Share-Text kopieren' : 'Copy share text'
  const copyDoneLabel = locale === 'de' ? 'Kopiert!' : 'Copied!'
  const xLabel = locale === 'de' ? 'Auf X teilen ↗' : 'Post on X ↗'
  const redditLabel = locale === 'de' ? 'Auf Reddit teilen ↗' : 'Share on Reddit ↗'
  const shareLabel = locale === 'de' ? 'Teilen' : 'Share'
  const bookmarkText = locale === 'de'
    ? `Jetzt merken (${shortcut}) für später`
    : `Bookmark (${shortcut}) before you need it again`
  const regionLabel = locale === 'de' ? 'Tool merken und teilen' : 'Bookmark and share this tool'

  const bar = doc.createElement('div')
  bar.className = 'viral-share-bar'
  bar.setAttribute('role', 'region')
  bar.setAttribute('aria-label', regionLabel)

  const bookmarkPill = doc.createElement('span')
  bookmarkPill.className = 'viral-share-bookmark'
  bookmarkPill.textContent = bookmarkText

  const actions = doc.createElement('div')
  actions.className = 'viral-share-actions'

  const xLink = doc.createElement('a')
  xLink.className = 'viral-share-btn viral-share-x'
  xLink.textContent = xLabel
  xLink.setAttribute('href', buildXShareUrl(shareCopy))
  xLink.setAttribute('target', '_blank')
  xLink.setAttribute('rel', 'noopener noreferrer')
  actions.appendChild(xLink)

  const redditTitle = route.title || route.label || 'without.tools'
  const redditLink = doc.createElement('a')
  redditLink.className = 'viral-share-btn viral-share-reddit'
  redditLink.textContent = redditLabel
  redditLink.setAttribute('href', buildRedditShareUrl(shareUrl, redditTitle))
  redditLink.setAttribute('target', '_blank')
  redditLink.setAttribute('rel', 'noopener noreferrer')
  actions.appendChild(redditLink)

  const copyButton = doc.createElement('button')
  copyButton.type = 'button'
  copyButton.className = 'viral-share-btn viral-share-copy'
  copyButton.textContent = copyIdleLabel

  let resetTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const clearResetTimer = (): void => {
    if (resetTimer !== null) {
      clearTimeout(resetTimer)
      resetTimer = null
    }
  }

  const onCopyClick = async (): Promise<void> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(shareCopy)
      }
      if (disposed) return
      copyButton.textContent = copyDoneLabel
      copyButton.setAttribute('data-copied', 'true')
      clearResetTimer()
      resetTimer = setTimeout(() => {
        if (disposed) return
        copyButton.textContent = copyIdleLabel
        copyButton.removeAttribute('data-copied')
        resetTimer = null
      }, resetDelayMs)
    } catch {
      // Clipboard write may be denied in restricted contexts; fail silently without throwing.
    }
  }

  copyButton.addEventListener('click', onCopyClick)
  actions.appendChild(copyButton)

  let shareButton: HTMLButtonElement | null = null
  const onNativeShareClick = async (): Promise<void> => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return
    try {
      await navigator.share({
        title: route.title || route.label,
        text: shareCopy,
        url: shareUrl,
      })
    } catch {
      // User cancelled or share sheet unavailable.
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    shareButton = doc.createElement('button')
    shareButton.type = 'button'
    shareButton.className = 'viral-share-btn viral-share-native'
    shareButton.textContent = shareLabel
    shareButton.addEventListener('click', onNativeShareClick)
    actions.appendChild(shareButton)
  }

  bar.appendChild(bookmarkPill)
  bar.appendChild(actions)
  anchor.appendChild(bar)

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    clearResetTimer()
    copyButton.removeEventListener('click', onCopyClick)
    if (shareButton) {
      shareButton.removeEventListener('click', onNativeShareClick)
    }
    bar.remove()
  }

  return { element: bar, dispose }
}

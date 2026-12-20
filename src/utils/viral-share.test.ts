import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  attachViralShareBar,
  bookmarkShortcutLabel,
  buildRedditShareUrl,
  buildToolShareCopy,
  buildToolShareUrl,
  buildWhatsAppShareUrl,
  buildXShareUrl,
} from './viral-share'

interface FakeListenerMap {
  [event: string]: Array<() => void | Promise<void>>
}

class FakeElement {
  readonly tagName: string
  className = ''
  type = ''
  textContent = ''
  children: FakeElement[] = []
  parent: FakeElement | null = null
  attributes = new Map<string, string>()
  listeners: FakeListenerMap = {}
  ownerDocument: FakeDocument

  constructor(tagName: string, doc: FakeDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = doc
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this
    this.children.push(child)
    return child
  }

  remove(): void {
    if (!this.parent) return
    this.parent.children = this.parent.children.filter((node) => node !== this)
    this.parent = null
  }

  addEventListener(event: string, listener: () => void | Promise<void>): void {
    const list = this.listeners[event] ?? []
    list.push(listener)
    this.listeners[event] = list
  }

  removeEventListener(event: string, listener: () => void | Promise<void>): void {
    const list = this.listeners[event]
    if (!list) return
    this.listeners[event] = list.filter((fn) => fn !== listener)
  }

  async click(): Promise<void> {
    for (const listener of [...(this.listeners.click ?? [])]) {
      await listener()
    }
  }

  findByClass(token: string): FakeElement | null {
    if (this.className.split(/\s+/).includes(token)) return this
    for (const child of this.children) {
      const match = child.findByClass(token)
      if (match) return match
    }
    return null
  }
}

class FakeDocument {
  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this)
  }
}

const sampleRoute = {
  label: 'PDF Redact',
  path: '/en/pdf-redact/',
  title: 'PDF Redact — without.tools',
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('buildToolShareUrl', () => {
  it('normalizes origin trailing slashes and missing path leading slashes', () => {
    expect(buildToolShareUrl('en/pdf-redact/', 'https://without.tools/')).toBe('https://without.tools/en/pdf-redact/')
    expect(buildToolShareUrl('/de/pdf-schwaerzen/', 'https://without.tools')).toBe('https://without.tools/de/pdf-schwaerzen/')
  })
})

describe('buildToolShareCopy', () => {
  it('builds punchy EN share copy with tool name and URL', () => {
    const copy = buildToolShareCopy(sampleRoute, 'en', 'https://without.tools')
    expect(copy).toBe(
      'I just used PDF Redact on without.tools — 100% local in the browser, 0 KB uploaded, works offline: https://without.tools/en/pdf-redact/',
    )
  })

  it('builds punchy DE share copy with tool name and URL', () => {
    const copy = buildToolShareCopy(
      { label: 'PDF schwärzen', path: '/de/pdf-schwaerzen/' },
      'de',
      'https://without.tools/',
    )
    expect(copy).toBe(
      'Gerade PDF schwärzen auf without.tools genutzt — 100 % lokal im Browser, 0 KB Upload, funktioniert offline: https://without.tools/de/pdf-schwaerzen/',
    )
  })
})

describe('share intent URL builders', () => {
  it('builds encoded click-only X, Reddit, and WhatsApp share URLs', () => {
    expect(buildXShareUrl('Hello world & friends')).toBe(
      'https://x.com/intent/tweet?text=Hello%20world%20%26%20friends',
    )
    expect(buildRedditShareUrl('https://without.tools/en/pdf-redact/', 'PDF Redact — without.tools')).toBe(
      'https://www.reddit.com/submit?url=https%3A%2F%2Fwithout.tools%2Fen%2Fpdf-redact%2F&title=PDF%20Redact%20%E2%80%94%20without.tools',
    )
    expect(buildWhatsAppShareUrl('Try without.tools!')).toBe(
      'https://wa.me/?text=Try%20without.tools!',
    )
  })
})

describe('bookmarkShortcutLabel', () => {
  it('returns ⌘D on macOS and iOS user agents', () => {
    expect(bookmarkShortcutLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('⌘D')
    expect(bookmarkShortcutLabel('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('⌘D')
  })

  it('returns Ctrl+D on Windows, Linux, and unknown user agents', () => {
    expect(bookmarkShortcutLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Ctrl+D')
    expect(bookmarkShortcutLabel('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Ctrl+D')
    expect(bookmarkShortcutLabel('')).toBe('Ctrl+D')
  })
})

describe('attachViralShareBar', () => {
  it('renders bookmark pill and copy button without native share when navigator.share is absent', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      clipboard: { writeText },
    })

    const doc = new FakeDocument()
    const anchor = doc.createElement('div')
    const handle = attachViralShareBar(anchor as unknown as HTMLElement, sampleRoute, 'en', {
      origin: 'https://without.tools',
    })

    const bar = anchor.findByClass('viral-share-bar')
    expect(bar).not.toBeNull()
    expect(bar?.findByClass('viral-share-bookmark')?.textContent).toBe('Bookmark (⌘D) before you need it again')
    expect(bar?.findByClass('viral-share-native')).toBeNull()

    const xLink = bar?.findByClass('viral-share-x')
    expect(xLink?.tagName).toBe('A')
    expect(xLink?.textContent).toBe('Post on X ↗')
    expect(xLink?.getAttribute('href')).toBe(buildXShareUrl(buildToolShareCopy(sampleRoute, 'en', 'https://without.tools')))
    expect(xLink?.getAttribute('target')).toBe('_blank')
    expect(xLink?.getAttribute('rel')).toBe('noopener noreferrer')

    const redditLink = bar?.findByClass('viral-share-reddit')
    expect(redditLink?.tagName).toBe('A')
    expect(redditLink?.textContent).toBe('Share on Reddit ↗')
    expect(redditLink?.getAttribute('href')).toBe(
      buildRedditShareUrl('https://without.tools/en/pdf-redact/', 'PDF Redact — without.tools'),
    )
    expect(redditLink?.getAttribute('target')).toBe('_blank')
    expect(redditLink?.getAttribute('rel')).toBe('noopener noreferrer')

    const copyBtn = bar?.findByClass('viral-share-copy')
    expect(copyBtn?.textContent).toBe('Copy share text')

    await copyBtn?.click()
    expect(writeText).toHaveBeenCalledWith(buildToolShareCopy(sampleRoute, 'en', 'https://without.tools'))
    expect(copyBtn?.textContent).toBe('Copied!')

    vi.advanceTimersByTime(2000)
    expect(copyBtn?.textContent).toBe('Copy share text')

    handle.dispose()
    expect(anchor.children.length).toBe(0)
  })

  it('renders native Share button in DE when navigator.share is available and cleans up on dispose', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      share,
    })

    const doc = new FakeDocument()
    const anchor = doc.createElement('div')
    const deRoute = { label: 'PDF schwärzen', path: '/de/pdf-schwaerzen/', title: 'PDF schwärzen' }
    const handle = attachViralShareBar(anchor as unknown as HTMLElement, deRoute, 'de', {
      origin: 'https://without.tools',
    })

    const bar = anchor.findByClass('viral-share-bar')
    expect(bar?.findByClass('viral-share-bookmark')?.textContent).toBe('Jetzt merken (Ctrl+D) für später')

    const shareBtn = bar?.findByClass('viral-share-native')
    expect(shareBtn?.textContent).toBe('Teilen')

    await shareBtn?.click()
    expect(share).toHaveBeenCalledWith({
      title: 'PDF schwärzen',
      text: buildToolShareCopy(deRoute, 'de', 'https://without.tools'),
      url: 'https://without.tools/de/pdf-schwaerzen/',
    })

    handle.dispose()
    expect(anchor.children.length).toBe(0)
    expect(shareBtn?.listeners.click?.length ?? 0).toBe(0)
  })
})

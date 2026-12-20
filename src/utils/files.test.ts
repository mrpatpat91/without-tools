import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearResultDownloads, clearResults, createResultDownload, fmtDecimalMB, fmtKB, renderResults, replaceExtension, sanitizeDownloadFilename } from './files'

class FakeClassList {
  private readonly values = new Set<string>()

  add(...values: string[]): void {
    values.forEach((value) => this.values.add(value))
  }

  remove(...values: string[]): void {
    values.forEach((value) => this.values.delete(value))
  }

  contains(value: string): boolean {
    return this.values.has(value)
  }
}

class FakeElement {
  readonly children: FakeElement[] = []
  readonly classList = new FakeClassList()
  readonly dataset: Record<string, string> = {}
  className = ''
  download = ''
  href = ''
  id = ''
  tabIndex = 0
  readonly tagName: string
  textContent = ''
  focused = false
  parent: FakeElement | null = null
  scrolled = false

  constructor(tagName: string) {
    this.tagName = tagName
  }

  append(...children: FakeElement[]): void {
    children.forEach((child) => { child.parent = this })
    this.children.push(...children)
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this
    this.children.push(child)
    return child
  }

  replaceChildren(...children: FakeElement[]): void {
    this.children.forEach((child) => { child.parent = null })
    this.children.splice(0)
    this.append(...children)
  }

  focus(): void {
    this.focused = true
  }

  scrollIntoView(): void {
    this.scrolled = true
  }

  querySelectorAll(_selector: string): FakeElement[] {
    return walk(this).filter((element) => element.dataset.resultDownload === 'true')
  }

  remove(): void {
    if (!this.parent) return
    const index = this.parent.children.indexOf(this)
    if (index >= 0) this.parent.children.splice(index, 1)
    this.parent = null
  }
}

const createdUrls: string[] = []
const revokedUrls: string[] = []
let containers: FakeElement[] = []

beforeEach(() => {
  createdUrls.splice(0)
  revokedUrls.splice(0)
  containers = []
  vi.stubGlobal('document', {
    documentElement: { lang: 'en' },
    createElement: (tagName: string) => new FakeElement(tagName),
  })
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:result-${createdUrls.length + 1}`
    createdUrls.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => { revokedUrls.push(url) })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})

afterEach(() => {
  containers.forEach((container) => clearResults(container as unknown as HTMLElement))
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('renderResults', () => {
  it('adds the primary persistent download anchor only after a result exists', () => {
    const container = createContainer()
    expect(findById(container, 'result-download')).toBeUndefined()

    renderResults(container as unknown as HTMLElement, [{
      blob: new Blob(['result']),
      name: 'result.pdf',
      description: 'PDF · 1 KB',
    }])

    const anchor = findById(container, 'result-download')
    expect(anchor).toMatchObject({
      tagName: 'a',
      href: 'blob:result-1',
      download: 'result.pdf',
      textContent: 'Download',
    })
    expect(container.dataset.resultReady).toBe('true')
    expect(container.classList.contains('show')).toBe(true)
    expect(revokedUrls).toEqual([])
  })

  it('uses deterministic unique IDs for additional results', () => {
    const container = createContainer()
    renderResults(container as unknown as HTMLElement, [
      result('one.txt'),
      result('two.txt'),
      result('three.txt'),
    ])

    expect(allAnchors(container).map(({ id }) => id)).toEqual([
      'result-download',
      'result-download-2',
      'result-download-3',
    ])
    expect(allAnchors(container).map(({ href }) => href)).toEqual([
      'blob:result-1',
      'blob:result-2',
      'blob:result-3',
    ])
  })

  it('preserves the localized button-style link label', () => {
    document.documentElement.lang = 'de'
    const container = createContainer()
    renderResults(container as unknown as HTMLElement, [result('ergebnis.pdf')])

    expect(findById(container, 'result-download')).toMatchObject({
      className: 'btn',
      textContent: 'Herunterladen',
    })
  })

  it('does not expose a download or ready result for an empty result list', () => {
    const container = createContainer()
    renderResults(container as unknown as HTMLElement, [])

    expect(allAnchors(container)).toEqual([])
    expect(container.dataset.resultReady).toBeUndefined()
    expect(container.classList.contains('show')).toBe(false)
    expect(createdUrls).toEqual([])
  })
})

describe('sanitizeDownloadFilename', () => {
  it('removes path separators, controls and directional formatting', () => {
    expect(sanitizeDownloadFilename('../secret\\name\u0000\u202E.pdf')).toBe('secret-name--.pdf')
  })

  it('keeps the extension within the length limit and provides a fallback', () => {
    const name = sanitizeDownloadFilename(`${'a'.repeat(220)}.pdf`)
    expect(Array.from(name)).toHaveLength(180)
    expect(name.endsWith('.pdf')).toBe(true)
    expect(sanitizeDownloadFilename('...')).toBe('download')
  })
})

describe('replaceExtension', () => {
  it('keeps an authored result suffix attached to the source stem', () => {
    expect(replaceExtension('photo.png', '-upscaled.png')).toBe('photo-upscaled.png')
    expect(replaceExtension('without-upscale-input.png', '-upscaled.png')).toBe('without-upscale-input-upscaled.png')
    expect(replaceExtension('photo.png', 'jpg')).toBe('photo.jpg')
  })
})

describe('file size labels', () => {
  it('does not label binary units as decimal KB or MB', () => {
    expect(fmtKB(0)).toBe('0 B')
    expect(fmtKB(1)).toBe('1 B')
    expect(fmtKB(1023)).toBe('1023 B')
    expect(fmtKB(1024)).toBe('1 KiB')
    expect(fmtKB(1536)).toBe('1.5 KiB')
    expect(fmtKB(1_048_576)).toBe('1.00 MiB')
    expect(fmtDecimalMB(25_000_000)).toBe('25.00 MB')
  })
})

describe('clearResults', () => {
  it('revokes all result URLs exactly once and removes the result state', () => {
    const container = createContainer()
    renderResults(container as unknown as HTMLElement, [result('one.txt'), result('two.txt')])

    clearResults(container as unknown as HTMLElement)
    clearResults(container as unknown as HTMLElement)

    expect(revokedUrls).toEqual(['blob:result-1', 'blob:result-2'])
    expect(container.children).toEqual([])
    expect(container.dataset.resultReady).toBeUndefined()
    expect(container.classList.contains('show')).toBe(false)
  })

  it('cleans the previous URLs before replacing a result', () => {
    const container = createContainer()
    renderResults(container as unknown as HTMLElement, [result('old.txt')])
    renderResults(container as unknown as HTMLElement, [result('new.txt')])

    expect(revokedUrls).toEqual(['blob:result-1'])
    expect(findById(container, 'result-download')).toMatchObject({
      href: 'blob:result-2',
      download: 'new.txt',
    })
  })
})

describe('custom result downloads', () => {
  it('clears a registered link and URL without removing unrelated result UI', () => {
    const owner = createContainer()
    const preview = new FakeElement('canvas')
    const anchor = createResultDownload(
      owner as unknown as HTMLElement,
      new Blob(['preview']),
      'preview.png',
      { id: 'preview-download', className: 'btn ghost', label: 'Save PNG' },
    ) as unknown as FakeElement
    owner.append(preview, anchor)

    clearResultDownloads(owner as unknown as HTMLElement)

    expect(owner.children).toEqual([preview])
    expect(revokedUrls).toEqual(['blob:result-1'])
  })
})

function createContainer(): FakeElement {
  const container = new FakeElement('div')
  containers.push(container)
  return container
}

function result(name: string): { blob: Blob; name: string; description: string } {
  return { blob: new Blob([name]), name, description: name }
}

function findById(root: FakeElement, id: string): FakeElement | undefined {
  return walk(root).find((element) => element.id === id)
}

function allAnchors(root: FakeElement): FakeElement[] {
  return walk(root).filter((element) => element.tagName === 'a')
}

function walk(root: FakeElement): FakeElement[] {
  return root.children.flatMap((child) => [child, ...walk(child)])
}

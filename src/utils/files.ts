export interface DownloadResult {
  blob: Blob
  name: string
  description: string
}

export interface ResultDownloadOptions {
  className?: string
  id?: string
  index?: number
  label?: string
}

export interface RegisteredResultBlob {
  blob: Blob
  filename: string
}

const activeUrls = new Set<string>()
const resultUrls = new WeakMap<HTMLElement, Set<string>>()
const resultDownloadBlobs = new WeakMap<HTMLAnchorElement, RegisteredResultBlob>()
const MAX_DOWNLOAD_NAME_LENGTH = 180

export function registerResultDownloadBlob(anchor: HTMLAnchorElement, blob: Blob, filename: string): void {
  resultDownloadBlobs.set(anchor, { blob, filename })
}

export function getResultDownloadBlob(anchor: HTMLAnchorElement): RegisteredResultBlob | undefined {
  return resultDownloadBlobs.get(anchor)
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const url of [...activeUrls]) revokeUrl(url)
  })
}

export function fmtKB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.floor(bytes)} B`
  if (bytes < 1_048_576) return `${Number((bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0))} KiB`
  return `${(bytes / 1_048_576).toFixed(2)} MiB`
}

/** Decimal SI MB is used only for user-authored target_mb parameters. */
export function fmtDecimalMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 MB'
  return `${(bytes / 1_000_000).toFixed(2)} MB`
}

export function replaceExtension(name: string, suffix: string): string {
  const safeSuffix = suffix.startsWith('.') || suffix.startsWith('-') ? suffix : `.${suffix}`
  return sanitizeDownloadFilename(`${name.replace(/\.[^.]+$/, '')}${safeSuffix}`)
}

export function sanitizeDownloadFilename(name: string, fallback = 'download'): string {
  const cleaned = name
    .normalize('NFKC')
    .replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s]+$/g, '')
  const safeFallback = fallback
    .replace(/[\\/\u0000-\u001f\u007f]/g, '-')
    .replace(/^[.\s-]+|[.\s]+$/g, '') || 'download'
  const codePoints = Array.from(cleaned || safeFallback)
  if (codePoints.length <= MAX_DOWNLOAD_NAME_LENGTH) return codePoints.join('')

  const value = codePoints.join('')
  const extensionMatch = value.match(/(\.[A-Za-z0-9]{1,12})$/)
  const extension = extensionMatch?.[1] ?? ''
  const allowedStem = Math.max(1, MAX_DOWNLOAD_NAME_LENGTH - Array.from(extension).length)
  const stem = Array.from(extension ? value.slice(0, -extension.length) : value).slice(0, allowedStem).join('').replace(/[.\s]+$/g, '')
  return `${stem || safeFallback.slice(0, allowedStem)}${extension}`
}

export function renderFileList(container: HTMLElement, files: File[], thumbnails: string[] = []): void {
  container.replaceChildren()
  files.forEach((file, index) => {
    const row = document.createElement('div')
    row.className = 'fitem'
    if (thumbnails[index]) {
      const image = document.createElement('img')
      image.src = thumbnails[index]
      image.alt = ''
      row.appendChild(image)
    }
    const filename = document.createElement('div')
    filename.className = 'fn'
    filename.textContent = file.name
    const filesize = document.createElement('div')
    filesize.className = 'fs'
    filesize.textContent = fmtKB(file.size)
    row.append(filename, filesize)
    container.appendChild(row)
  })
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  activeUrls.add(url)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = sanitizeDownloadFilename(name)
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => revokeUrl(url), 30_000)
}

export function renderResults(container: HTMLElement, items: DownloadResult[]): void {
  clearResults(container)
  if (items.length === 0) return

  for (const [index, item] of items.entries()) {
    const block = document.createElement('div')
    block.className = 'result-item'
    const title = document.createElement('div')
    title.className = 'rt'
    title.textContent = sanitizeDownloadFilename(item.name)
    const description = document.createElement('div')
    description.className = 'rd'
    description.textContent = item.description
    const anchor = createResultDownload(container, item.blob, item.name, { index })
    block.append(title, description, anchor)
    container.appendChild(block)
  }
  container.classList.add('show')
  container.dataset.resultReady = 'true'
  container.tabIndex = -1
  container.focus({ preventScroll: true })
  container.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' })
}

export function clearResults(container: HTMLElement): void {
  clearResultDownloads(container)
  container.replaceChildren()
  container.classList.remove('show')
  delete container.dataset.resultReady
}

export function createResultDownload(
  owner: HTMLElement,
  blob: Blob,
  name: string,
  options: ResultDownloadOptions = {},
): HTMLAnchorElement {
  const anchor = document.createElement('a')
  anchor.className = options.className ?? 'btn'
  anchor.id = options.id ?? resultDownloadId(options.index ?? 0)
  anchor.href = createResultUrl(owner, blob)
  anchor.download = sanitizeDownloadFilename(name)
  anchor.dataset.resultDownload = 'true'
  anchor.textContent = options.label ?? (document.documentElement.lang === 'en' ? 'Download' : 'Herunterladen')
  registerResultDownloadBlob(anchor, blob, anchor.download)
  return anchor
}

export function clearResultDownloads(owner: HTMLElement): void {
  const urls = resultUrls.get(owner)
  if (urls) {
    for (const url of urls) revokeUrl(url)
    resultUrls.delete(owner)
  }
  owner.querySelectorAll<HTMLElement>('[data-result-download="true"]').forEach((anchor) => anchor.remove())
}

function createResultUrl(container: HTMLElement, blob: Blob): string {
  const url = URL.createObjectURL(blob)
  activeUrls.add(url)
  const urls = resultUrls.get(container) ?? new Set<string>()
  urls.add(url)
  resultUrls.set(container, urls)
  return url
}

function resultDownloadId(index: number): string {
  return index <= 0 ? 'result-download' : `result-download-${index + 1}`
}

function revokeUrl(url: string): void {
  if (!activeUrls.delete(url)) return
  URL.revokeObjectURL(url)
}

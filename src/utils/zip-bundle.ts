import { zipSync } from 'fflate'
import type { Locale } from '../types'
import { fmtKB, sanitizeDownloadFilename, type DownloadResult } from './files'
import { normalizeArchiveRelativePath } from './office2-zip-tree'

const MAX_ZIP_BUNDLE_BYTES = 512 * 1024 * 1024

export interface PathZipBundleItem {
  archivePath: string
  blob: Blob
}

/**
 * Bundles multiple output files into a single STORE-level ZIP archive.
 * Returns null if fewer than 2 items are passed or if total size exceeds
 * the safe browser memory cap.
 */
export async function createZipBundleResult(
  items: readonly DownloadResult[],
  archiveName: string,
  locale: Locale,
  signal?: AbortSignal,
): Promise<DownloadResult | null> {
  if (items.length < 2) return null
  const totalBytes = items.reduce((sum, item) => sum + item.blob.size, 0)
  if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_ZIP_BUNDLE_BYTES) return null

  const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>
  const usedNames = new Set<string>()
  for (const item of items) {
    if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
    const uniqueName = deduplicateName(sanitizeDownloadFilename(item.name), usedNames)
    entries[uniqueName] = new Uint8Array(await item.blob.arrayBuffer())
  }
  if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')

  const zipped = zipSync(entries, { level: 0 })
  const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer
  const blob = new Blob([buffer], { type: 'application/zip' })
  const safeArchive = sanitizeDownloadFilename(archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`)
  const description = locale === 'en'
    ? `Download all (${items.length} files in one ZIP) · ${fmtKB(blob.size)}`
    : `Alle herunterladen (${items.length} Dateien als ZIP) · ${fmtKB(blob.size)}`
  return { blob, name: safeArchive, description }
}

/**
 * Bundles selected files into a STORE-level ZIP archive while preserving
 * normalized relative folder paths (e.g. `docs/readme.txt`).
 */
export async function createPathPreservingZipBundle(
  items: readonly PathZipBundleItem[],
  archiveName: string,
  locale: Locale,
  signal?: AbortSignal,
): Promise<DownloadResult | null> {
  if (items.length < 1) return null
  const totalBytes = items.reduce((sum, item) => sum + item.blob.size, 0)
  if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_ZIP_BUNDLE_BYTES) return null

  const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>
  const usedPaths = new Set<string>()
  for (let index = 0; index < items.length; index += 1) {
    if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
    const item = items[index]
    const cleanPath = normalizeArchiveRelativePath(item.archivePath) || `file-${index + 1}`
    const uniquePath = deduplicateRelativePath(cleanPath, usedPaths)
    entries[uniquePath] = new Uint8Array(await item.blob.arrayBuffer())
  }
  if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')

  const zipped = zipSync(entries, { level: 0 })
  const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer
  const blob = new Blob([buffer], { type: 'application/zip' })
  const safeArchive = sanitizeDownloadFilename(archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`)
  const description = locale === 'en'
    ? `${items.length} selected ${items.length === 1 ? 'file' : 'files'} · ${fmtKB(blob.size)}`
    : `${items.length} ausgewählte ${items.length === 1 ? 'Datei' : 'Dateien'} · ${fmtKB(blob.size)}`
  return { blob, name: safeArchive, description }
}

function deduplicateRelativePath(path: string, used: Set<string>): string {
  const normalized = path.toLowerCase()
  if (!used.has(normalized)) {
    used.add(normalized)
    return path
  }
  const slash = path.lastIndexOf('/')
  const dir = slash >= 0 ? path.slice(0, slash + 1) : ''
  const name = slash >= 0 ? path.slice(slash + 1) : path
  const match = name.match(/^(.*?)(\.[A-Za-z0-9]{1,12})$/)
  const stem = match ? match[1] : name
  const ext = match ? match[2] : ''
  let counter = 2
  while (true) {
    const candidate = `${dir}${stem}-${counter}${ext}`
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase())
      return candidate
    }
    counter += 1
  }
}

function deduplicateName(name: string, used: Set<string>): string {
  const normalized = name.toLowerCase()
  if (!used.has(normalized)) {
    used.add(normalized)
    return name
  }
  const match = name.match(/^(.*?)(\.[A-Za-z0-9]{1,12})$/)
  const stem = match ? match[1] : name
  const ext = match ? match[2] : ''
  let counter = 2
  while (true) {
    const candidate = `${stem}-${counter}${ext}`
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase())
      return candidate
    }
    counter += 1
  }
}

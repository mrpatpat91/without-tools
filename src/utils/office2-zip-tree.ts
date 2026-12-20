export interface ZipTreeFile {
  kind: 'file'
  name: string
  path: string
  entryId: number
  size: number
}

export interface ZipTreeFolder {
  kind: 'folder'
  name: string
  path: string
  folders: ZipTreeFolder[]
  files: ZipTreeFile[]
  totalFiles: number
  totalBytes: number
}

export interface ZipTreeEntryInput {
  id: number
  archivePath: string
  size: number
}

const MAX_ARCHIVE_PATH_LENGTH = 1_024

export function normalizeArchiveRelativePath(raw: string): string {
  const segments = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.replace(/[\u0000-\u001f\u007f]/g, '').trim())
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
  return segments.join('/')
}

export function uniqueArchiveRelativePaths(
  files: readonly { name: string; webkitRelativePath?: string }[],
): string[] {
  const used = new Set<string>()
  return files.map((file, index) => {
    const raw = file.webkitRelativePath && file.webkitRelativePath.trim()
      ? file.webkitRelativePath
      : file.name
    const normalized = normalizeArchiveRelativePath(raw) || `datei-${index + 1}`
    return deduplicateArchivePath(clampArchivePath(normalized, MAX_ARCHIVE_PATH_LENGTH), used)
  })
}

export function buildZipTree(entries: readonly ZipTreeEntryInput[]): ZipTreeFolder {
  const root: ZipTreeFolder = {
    kind: 'folder',
    name: '',
    path: '',
    folders: [],
    files: [],
    totalFiles: 0,
    totalBytes: 0,
  }

  for (const entry of entries) {
    const normalized = normalizeArchiveRelativePath(entry.archivePath) || `file-${entry.id + 1}`
    const parts = normalized.split('/')
    const fileName = parts.pop() || `file-${entry.id + 1}`
    let current = root
    let currentPath = ''

    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part
      let next = current.folders.find((folder) => folder.name === part)
      if (!next) {
        next = {
          kind: 'folder',
          name: part,
          path: currentPath,
          folders: [],
          files: [],
          totalFiles: 0,
          totalBytes: 0,
        }
        current.folders.push(next)
      }
      current = next
    }

    const safeSize = Number.isFinite(entry.size) && entry.size >= 0 ? entry.size : 0
    current.files.push({
      kind: 'file',
      name: fileName,
      path: currentPath ? `${currentPath}/${fileName}` : fileName,
      entryId: entry.id,
      size: safeSize,
    })
  }

  finalizeFolder(root)
  return root
}

export function collectFolderEntryIds(folder: ZipTreeFolder): number[] {
  const ids: number[] = []
  for (const child of folder.folders) ids.push(...collectFolderEntryIds(child))
  for (const file of folder.files) ids.push(file.entryId)
  return ids
}

function finalizeFolder(folder: ZipTreeFolder): void {
  folder.folders.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }))
  folder.files.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }))
  let totalFiles = folder.files.length
  let totalBytes = folder.files.reduce((sum, file) => sum + file.size, 0)
  for (const child of folder.folders) {
    finalizeFolder(child)
    totalFiles += child.totalFiles
    totalBytes += child.totalBytes
  }
  folder.totalFiles = totalFiles
  folder.totalBytes = totalBytes
}

function clampArchivePath(path: string, maxLength: number): string {
  if (path.length <= maxLength) return path
  const slash = path.lastIndexOf('/')
  const dir = slash >= 0 ? path.slice(0, slash + 1) : ''
  const file = slash >= 0 ? path.slice(slash + 1) : path
  const extMatch = /(\.[A-Za-z0-9]{1,12})$/.exec(file)
  const ext = extMatch?.[1] ?? ''
  if (dir.length + ext.length + 1 <= maxLength) {
    const allowedStem = Math.max(1, maxLength - dir.length - ext.length)
    const stem = (ext ? file.slice(0, -ext.length) : file).slice(0, allowedStem)
    return `${dir}${stem}${ext}`
  }
  const allowedStem = Math.max(1, maxLength - ext.length)
  return `${file.slice(0, allowedStem)}${ext}`
}

function deduplicateArchivePath(path: string, used: Set<string>): string {
  const key = path.toLocaleLowerCase('en-US')
  if (!used.has(key)) {
    used.add(key)
    return path
  }
  const slash = path.lastIndexOf('/')
  const dir = slash >= 0 ? path.slice(0, slash + 1) : ''
  const filename = slash >= 0 ? path.slice(slash + 1) : path
  const match = /^(.*?)(\.[^.]+)?$/.exec(filename)
  const base = match?.[1] || filename
  const ext = match?.[2] || ''
  let counter = 2
  while (true) {
    const candidate = clampArchivePath(`${dir}${base} (${counter})${ext}`, MAX_ARCHIVE_PATH_LENGTH)
    const candidateKey = candidate.toLocaleLowerCase('en-US')
    if (!used.has(candidateKey)) {
      used.add(candidateKey)
      return candidate
    }
    counter += 1
  }
}

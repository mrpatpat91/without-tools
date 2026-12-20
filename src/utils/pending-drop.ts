export const PENDING_DROP_DB = 'without.pending-drop'
export const PENDING_DROP_STORE = 'drops'
export const PENDING_DROP_KEY = 'latest'
export const PENDING_DROP_TTL_MS = 120_000
const MAX_TEXTAREA_FILE_BYTES = 5 * 1024 * 1024

export interface PendingDropRecord {
  toolId: string
  files: File[]
  text?: string
  createdAt: number
}

export interface SavePendingDropInput {
  toolId: string
  files: readonly File[]
  text?: string
  now?: number
}

export interface PendingDropInjectionResult {
  injectedFiles: number
  injectedText: boolean
  label: string
}

export function isPendingDropExpired(record: Pick<PendingDropRecord, 'createdAt'>, now = Date.now()): boolean {
  return !Number.isFinite(record.createdAt) || now - record.createdAt > PENDING_DROP_TTL_MS || record.createdAt > now + 5_000
}

export async function savePendingDrop(input: SavePendingDropInput): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false
  const record: PendingDropRecord = {
    toolId: input.toolId,
    files: Array.from(input.files),
    ...(input.text !== undefined ? { text: input.text } : {}),
    createdAt: input.now ?? Date.now(),
  }
  let db: IDBDatabase | null = null
  try {
    db = await openPendingDropDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(PENDING_DROP_STORE, 'readwrite')
      tx.objectStore(PENDING_DROP_STORE).put(record, PENDING_DROP_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to write pending drop.'))
      tx.onabort = () => reject(tx.error ?? new Error('Pending drop write aborted.'))
    })
    return true
  } catch {
    return false
  } finally {
    db?.close()
  }
}

export async function consumePendingDrop(expectedToolId: string, now = Date.now()): Promise<PendingDropRecord | null> {
  if (typeof indexedDB === 'undefined') return null
  let db: IDBDatabase | null = null
  try {
    db = await openPendingDropDb()
    const record = await new Promise<PendingDropRecord | undefined>((resolve, reject) => {
      const tx = db!.transaction(PENDING_DROP_STORE, 'readwrite')
      const store = tx.objectStore(PENDING_DROP_STORE)
      const request = store.get(PENDING_DROP_KEY)
      let result: PendingDropRecord | undefined
      request.onsuccess = () => {
        result = request.result as PendingDropRecord | undefined
        store.delete(PENDING_DROP_KEY)
      }
      request.onerror = () => reject(request.error ?? new Error('Failed to read pending drop.'))
      tx.oncomplete = () => resolve(result)
      tx.onerror = () => reject(tx.error ?? new Error('Failed to consume pending drop.'))
      tx.onabort = () => reject(tx.error ?? new Error('Pending drop read aborted.'))
    })
    if (!record || record.toolId !== expectedToolId || isPendingDropExpired(record, now)) {
      return null
    }
    return record
  } catch {
    return null
  } finally {
    db?.close()
  }
}

export async function clearPendingDrop(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  let db: IDBDatabase | null = null
  try {
    db = await openPendingDropDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(PENDING_DROP_STORE, 'readwrite')
      tx.objectStore(PENDING_DROP_STORE).delete(PENDING_DROP_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear pending drop.'))
      tx.onabort = () => reject(tx.error ?? new Error('Pending drop clear aborted.'))
    })
  } catch {
    // Ignore storage unavailability in restrictive browser modes.
  } finally {
    db?.close()
  }
}

export async function injectPendingDrop(root: ParentNode, record: PendingDropRecord): Promise<PendingDropInjectionResult> {
  // 1. Pasted text directed to text-native tools populates the primary text input directly
  if (record.text !== undefined && record.files.length === 0) {
    if (record.toolId === 'jwtbase64') {
      const injected = injectIntoJwtBase64(root, record.text)
      if (injected) return { injectedFiles: 0, injectedText: true, label: '' }
    }
    const textInput = findPrimaryTextInput(root, record.toolId)
    if (textInput && !['diff', 'tableconvert', 'hash', 'zipfiles'].includes(record.toolId)) {
      textInput.value = record.text
      textInput.dispatchEvent(new Event('input', { bubbles: true }))
      textInput.dispatchEvent(new Event('change', { bubbles: true }))
      return { injectedFiles: 0, injectedText: true, label: '' }
    }
  }

  // 2. Files (or pasted text wrapped as a file for file-only tools) populate <input type="file">
  const files = prepareFilesForInjection(record)
  if (files.length > 0) {
    const input = findPrimaryFileInput(root)
    if (input && typeof DataTransfer !== 'undefined') {
      const toAssign = input.multiple ? files : files.slice(0, 1)
      const transfer = new DataTransfer()
      for (const file of toAssign) transfer.items.add(file)
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      const firstName = toAssign[0]?.name ?? ''
      const label = toAssign.length > 1 ? `${firstName} (+${toAssign.length - 1})` : firstName
      return { injectedFiles: toAssign.length, injectedText: false, label }
    }

    // 3. Fallback: dropped text/json/markdown file on a textarea-only tool (wordcount, regextester, jwtbase64)
    const firstFile = files[0]
    const textInput = findPrimaryTextInput(root, record.toolId)
    if (firstFile && textInput && firstFile.size <= MAX_TEXTAREA_FILE_BYTES) {
      try {
        textInput.value = await firstFile.text()
        textInput.dispatchEvent(new Event('input', { bubbles: true }))
        textInput.dispatchEvent(new Event('change', { bubbles: true }))
        return { injectedFiles: 1, injectedText: true, label: firstFile.name }
      } catch {
        // Ignore read error and fall through.
      }
    }
  }

  if (record.text !== undefined) {
    const textInput = findPrimaryTextInput(root, record.toolId)
    if (textInput) {
      textInput.value = record.text
      textInput.dispatchEvent(new Event('input', { bubbles: true }))
      textInput.dispatchEvent(new Event('change', { bubbles: true }))
      return { injectedFiles: 0, injectedText: true, label: '' }
    }
  }

  return { injectedFiles: 0, injectedText: false, label: '' }
}

function prepareFilesForInjection(record: PendingDropRecord): File[] {
  if (record.files.length > 0) return record.files
  if (record.text !== undefined && ['diff', 'tableconvert', 'hash', 'zipfiles'].includes(record.toolId)) {
    const looksJson = record.text.trim().startsWith('{') || record.text.trim().startsWith('[')
    const filename = looksJson ? 'pasted.json' : 'pasted.txt'
    const mime = looksJson ? 'application/json' : 'text/plain'
    return [new File([record.text], filename, { type: mime })]
  }
  return []
}

function injectIntoJwtBase64(root: ParentNode, text: string): boolean {
  const trimmed = text.trim()
  const isJwt = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*$/.test(trimmed)
  const isUrl = /^https?:\/\/\S+$/i.test(trimmed) || /%[0-9a-f]{2}/i.test(trimmed)
  const targetMode = isJwt ? 'jwt' : isUrl ? 'url' : 'base64'
  const targetSelector = targetMode === 'jwt' ? '#jwt-input' : targetMode === 'url' ? '#url-input' : '#b64-input'

  const modeSelect = root.querySelector<HTMLSelectElement>('#jwtbase64-mode')
  if (modeSelect && !modeSelect.disabled) {
    modeSelect.value = targetMode
    modeSelect.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const input = root.querySelector<HTMLTextAreaElement>(targetSelector)
  if (!input || input.disabled) return false
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

function findPrimaryFileInput(root: ParentNode): HTMLInputElement | null {
  const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="file"]'))
  return inputs.find((input) => !input.disabled) ?? null
}

function findPrimaryTextInput(root: ParentNode, toolId?: string): HTMLInputElement | HTMLTextAreaElement | null {
  const byTool: Record<string, string> = {
    qr: '#qr-text',
    jsonformat: '#jsonformat-input',
    jwtbase64: '#jwt-input',
    wordcount: '#wordcount-input',
    regextester: '#regex-input',
    mdpdf: '#mdpdf-input',
  }
  const preferred = toolId ? byTool[toolId] : undefined
  if (preferred) {
    const match = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(preferred)
    if (match && !match.disabled) return match
  }
  const explicit = root.querySelector<HTMLInputElement>('#qr-text')
  if (explicit && !explicit.disabled) return explicit
  const textarea = root.querySelector<HTMLTextAreaElement>('textarea:not([readonly]):not([disabled])')
  if (textarea) return textarea
  return root.querySelector<HTMLInputElement>('input[type="text"]:not([readonly]):not([disabled])')
}

function openPendingDropDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PENDING_DROP_DB, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(PENDING_DROP_STORE)) {
        db.createObjectStore(PENDING_DROP_STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Unable to open pending-drop database.'))
  })
}

import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, download, fmtKB, renderResults } from '../utils/files'
import {
  buildZipTree,
  collectFolderEntryIds,
  normalizeArchiveRelativePath,
  uniqueArchiveRelativePaths,
  type ZipTreeFolder,
} from '../utils/office2-zip-tree'
import { createPathPreservingZipBundle } from '../utils/zip-bundle'
import { isZipHeader, safeArchiveBatchDownloadNames } from '../utils/zip-files'
import { processZipInWorker, ZipWorkerError, type ZipWorkerEntry } from '../utils/zip-worker'

type Mode = 'pack' | 'unpack'

interface UnpackedEntry {
  id: number
  archivePath: string
  downloadName: string
  bytes: Uint8Array
  size: number
  mime: string
}

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    mode: 'Action', pack: 'Create ZIP', unpack: 'Extract ZIP', chooseFiles: 'Choose files', filesHint: 'one or more files',
    chooseFolder: 'Choose folder (keep subfolders)', chooseZip: 'Choose ZIP files', zipHint: 'one or more .zip files',
    actionPack: 'Create ZIP', actionUnpack: 'Extract ZIP', reading: 'Reading file', packing: 'Creating ZIP locally …', unpacking: 'Extracting ZIP locally …',
    donePack: 'ZIP file ready.', doneUnpack: 'Files extracted:', noFiles: 'Choose at least one file.', invalidZip: 'This is not a readable ZIP file.',
    failed: 'The archive could not be processed. It may be damaged, encrypted or larger than the available browser memory.',
    note: 'Archive data stays in this browser. Very large archives require enough free device memory.', archive: 'archive.zip',
    selectedArchive: 'selected-files.zip', selectAll: 'Select all', selectNone: 'Clear selection',
    downloadSelected: 'Download selected', bundling: 'Bundling selected files as ZIP …',
    downloadedSingle: 'Selected file downloaded.', downloadedZip: 'Selected files downloaded as ZIP.',
    nothingSelected: 'Select at least one file.', fileSingular: 'file', filePlural: 'files',
  } : {
    mode: 'Aktion', pack: 'ZIP erstellen', unpack: 'ZIP entpacken', chooseFiles: 'Dateien auswählen', filesHint: 'eine oder mehrere Dateien',
    chooseFolder: 'Ordner auswählen (mit Unterordnern)', chooseZip: 'ZIP-Dateien auswählen', zipHint: 'eine oder mehrere .zip-Dateien',
    actionPack: 'ZIP erstellen', actionUnpack: 'ZIP entpacken', reading: 'Lese Datei', packing: 'Erstelle ZIP lokal …', unpacking: 'Entpacke ZIP lokal …',
    donePack: 'ZIP-Datei ist bereit.', doneUnpack: 'Dateien entpackt:', noFiles: 'Bitte mindestens eine Datei auswählen.', invalidZip: 'Das ist keine lesbare ZIP-Datei.',
    failed: 'Das Archiv konnte nicht verarbeitet werden. Es ist möglicherweise beschädigt, verschlüsselt oder größer als der verfügbare Browser-Speicher.',
    note: 'Archivdaten bleiben in diesem Browser. Sehr große Archive benötigen entsprechend freien Gerätespeicher.', archive: 'archiv.zip',
    selectedArchive: 'auswahl.zip', selectAll: 'Alle auswählen', selectNone: 'Auswahl aufheben',
    downloadSelected: 'Auswahl herunterladen', bundling: 'Packe ausgewählte Dateien als ZIP …',
    downloadedSingle: 'Ausgewählte Datei heruntergeladen.', downloadedZip: 'Ausgewählte Dateien als ZIP heruntergeladen.',
    nothingSelected: 'Bitte mindestens eine Datei auswählen.', fileSingular: 'Datei', filePlural: 'Dateien',
  }

  setTrustedMarkup(root, `
    <div class="frow"><label class="fl" for="zipfiles-mode">${copy.mode}</label><select id="zipfiles-mode"><option value="pack"${params.mode === 'unpack' ? '' : ' selected'}>${copy.pack}</option><option value="unpack"${params.mode === 'unpack' ? ' selected' : ''}>${copy.unpack}</option></select></div>
    <label class="drop" for="zipfiles-input"><b id="zipfiles-choose">${copy.chooseFiles}</b><span id="zipfiles-hint">${copy.filesHint}</span></label>
    <input class="visually-hidden" id="zipfiles-input" type="file" multiple>
    <div class="btn-row" id="zipfiles-folder-row">
      <label class="btn ghost small" for="zipfiles-folder-input">${copy.chooseFolder}</label>
      <input class="visually-hidden" id="zipfiles-folder-input" type="file" webkitdirectory multiple>
    </div>
    <div class="filelist" id="zipfiles-list"></div>
    <p class="license-note">${copy.note}</p>
    <div class="btn-row"><button class="btn" id="zipfiles-go" type="button" disabled>${copy.actionPack}</button></div>
    <div class="status" id="zipfiles-status" role="status"></div>
    <div class="result" id="zipfiles-result"></div>
  `)

  const mode = required<HTMLSelectElement>(root, '#zipfiles-mode')
  const input = required<HTMLInputElement>(root, '#zipfiles-input')
  const folderRow = required<HTMLElement>(root, '#zipfiles-folder-row')
  const folderInput = required<HTMLInputElement>(root, '#zipfiles-folder-input')
  const choose = required<HTMLElement>(root, '#zipfiles-choose')
  const hint = required<HTMLElement>(root, '#zipfiles-hint')
  const list = required<HTMLElement>(root, '#zipfiles-list')
  const button = required<HTMLButtonElement>(root, '#zipfiles-go')
  const status = required<HTMLElement>(root, '#zipfiles-status')
  const result = required<HTMLElement>(root, '#zipfiles-result')
  let files: File[] = []
  let unpackedEntries: UnpackedEntry[] = []
  let busy = false
  let disposed = false
  let operation = 0
  let activeAbort: AbortController | null = null

  function selectedMode(): Mode {
    return mode.value === 'unpack' ? 'unpack' : 'pack'
  }

  function renderSelectedInputFiles(selected: File[]): void {
    list.replaceChildren()
    for (const file of selected) {
      const row = document.createElement('div')
      row.className = 'fitem'
      const nameEl = document.createElement('div')
      nameEl.className = 'fn'
      const relative = file.webkitRelativePath?.trim()
      nameEl.textContent = relative || file.name
      const sizeEl = document.createElement('div')
      sizeEl.className = 'fs'
      sizeEl.textContent = fmtKB(file.size)
      row.append(nameEl, sizeEl)
      list.appendChild(row)
    }
  }

  function clearUnpackedState(): void {
    unpackedEntries = []
    clearResults(result)
  }

  function resetFiles(): void {
    activeAbort?.abort()
    activeAbort = null
    operation += 1
    files = []
    input.value = ''
    folderInput.value = ''
    renderSelectedInputFiles([])
    clearUnpackedState()
    setStatus(status, '')
    const unpacking = selectedMode() === 'unpack'
    input.multiple = true
    input.accept = unpacking ? '.zip,application/zip,application/x-zip-compressed' : ''
    folderRow.hidden = unpacking
    choose.textContent = unpacking ? copy.chooseZip : copy.chooseFiles
    hint.textContent = unpacking ? copy.zipHint : copy.filesHint
    button.textContent = unpacking ? copy.actionUnpack : copy.actionPack
    button.disabled = true
  }

  function applyChosenFiles(chosen: File[]): void {
    files = chosen
    renderSelectedInputFiles(files)
    clearUnpackedState()
    setStatus(status, '')
    button.disabled = busy || files.length === 0
  }

  mode.addEventListener('change', resetFiles)
  input.addEventListener('change', () => {
    folderInput.value = ''
    applyChosenFiles(Array.from(input.files ?? []))
  })
  folderInput.addEventListener('change', () => {
    input.value = ''
    applyChosenFiles(Array.from(folderInput.files ?? []))
  })

  button.addEventListener('click', async () => {
    if (busy || files.length === 0) return
    const current = ++operation
    const sourceFiles = [...files]
    busy = true
    setBusy(root, button, true)
    input.disabled = true
    folderInput.disabled = true
    mode.disabled = true
    clearUnpackedState()
    try {
      activeAbort = new AbortController()
      if (selectedMode() === 'pack') await packFiles(sourceFiles, current, activeAbort.signal)
      else await unpackFiles(sourceFiles, current, activeAbort.signal)
    } catch {
      if (!disposed && current === operation) setStatus(status, copy.failed, true)
    } finally {
      if (!disposed && current === operation) {
        activeAbort = null
        busy = false
        setBusy(root, button, false)
        input.disabled = false
        folderInput.disabled = false
        mode.disabled = false
        button.disabled = files.length === 0
      }
    }
  })

  async function packFiles(sourceFiles: File[], current: number, signal: AbortSignal): Promise<void> {
    if (sourceFiles.length === 0) throw new Error(copy.noFiles)
    const names = uniqueArchiveRelativePaths(sourceFiles)
    const entries: ZipWorkerEntry[] = []
    for (let index = 0; index < sourceFiles.length; index += 1) {
      if (disposed || current !== operation) return
      setStatus(status, `${copy.reading} ${index + 1} ${english ? 'of' : 'von'} ${sourceFiles.length} …`)
      entries.push({ name: names[index], data: await sourceFiles[index].arrayBuffer() })
    }
    setStatus(status, copy.packing)
    const response = await processZipInWorker({ operation: 'pack', entries }, signal)
    if (!response.ok || response.operation !== 'pack') throw new ZipWorkerError(response.ok ? 'processing-failed' : response.code)
    if (disposed || current !== operation) return
    const blob = new Blob([response.archive], { type: 'application/zip' })
    const unit = sourceFiles.length === 1 ? copy.fileSingular : copy.filePlural
    renderResults(result, [{ blob, name: copy.archive, description: `${sourceFiles.length} ${unit} · ${fmtKB(blob.size)}` }])
    setStatus(status, copy.donePack)
  }

  async function unpackFiles(sourceFiles: File[], current: number, signal: AbortSignal): Promise<void> {
    if (sourceFiles.length === 0) throw new Error(copy.noFiles)
    const archiveNames: string[][] = []
    const archiveContents: Uint8Array[][] = []
    const archivePrefixes: string[] = []

    for (let archiveIndex = 0; archiveIndex < sourceFiles.length; archiveIndex += 1) {
      if (disposed || current !== operation) return
      setStatus(status, `${copy.reading} ${archiveIndex + 1} ${english ? 'of' : 'von'} ${sourceFiles.length} …`)
      const archive = await sourceFiles[archiveIndex].arrayBuffer()
      if (!isZipHeader(new Uint8Array(archive, 0, Math.min(archive.byteLength, 4)))) throw new Error(copy.invalidZip)
      setStatus(status, `${copy.unpacking} ${archiveIndex + 1} ${english ? 'of' : 'von'} ${sourceFiles.length}`)
      const response = await processZipInWorker({ operation: 'unpack', archive }, signal)
      if (!response.ok || response.operation !== 'unpack') throw new ZipWorkerError(response.ok ? 'processing-failed' : response.code)
      if (disposed || current !== operation) return
      const sourceNames = response.entries.map(({ name }) => name)
      archiveNames.push(sourceNames)
      archiveContents.push(response.entries.map(({ data }) => new Uint8Array(data)))
      const stem = normalizeArchiveRelativePath(sourceFiles[archiveIndex].name.replace(/\.zip$/i, '')) || `archive-${archiveIndex + 1}`
      archivePrefixes.push(stem)
    }

    const downloadNames = safeArchiveBatchDownloadNames(archiveNames)
    const entries: UnpackedEntry[] = []
    let nextId = 0
    for (let archiveIndex = 0; archiveIndex < archiveNames.length; archiveIndex += 1) {
      const prefix = sourceFiles.length > 1 ? `${archivePrefixes[archiveIndex]}/` : ''
      for (let entryIndex = 0; entryIndex < archiveNames[archiveIndex].length; entryIndex += 1) {
        const rawPath = archiveNames[archiveIndex][entryIndex]
        const downloadName = downloadNames[archiveIndex][entryIndex]
        const bytes = archiveContents[archiveIndex][entryIndex]
        const normalizedPath = normalizeArchiveRelativePath(`${prefix}${rawPath}`) || downloadName
        entries.push({
          id: nextId++,
          archivePath: normalizedPath,
          downloadName,
          bytes,
          size: bytes.byteLength,
          mime: mimeFromName(downloadName),
        })
      }
    }
    if (entries.length === 0) throw new Error(copy.invalidZip)
    unpackedEntries = entries
    renderInteractiveZipTree(entries)
    setStatus(status, `${copy.doneUnpack} ${entries.length}`)
  }

  function renderInteractiveZipTree(entries: readonly UnpackedEntry[]): void {
    clearResults(result)
    const tree = buildZipTree(entries.map(({ id, archivePath, size }) => ({ id, archivePath, size })))
    const selectedIds = new Set<number>(entries.map(({ id }) => id))
    const fileCheckboxes = new Map<number, HTMLInputElement>()
    const folderBindings: Array<{ checkbox: HTMLInputElement; entryIds: number[] }> = []

    const toolbar = document.createElement('div')
    toolbar.className = 'btn-row'
    const selectAllButton = document.createElement('button')
    selectAllButton.className = 'btn ghost small'
    selectAllButton.type = 'button'
    selectAllButton.textContent = copy.selectAll

    const selectNoneButton = document.createElement('button')
    selectNoneButton.className = 'btn ghost small'
    selectNoneButton.type = 'button'
    selectNoneButton.textContent = copy.selectNone

    const downloadButton = document.createElement('button')
    downloadButton.className = 'btn'
    downloadButton.type = 'button'

    toolbar.append(selectAllButton, selectNoneButton, downloadButton)

    const treeContainer = document.createElement('div')
    treeContainer.className = 'filelist'

    function syncTreeState(): void {
      for (const [id, checkbox] of fileCheckboxes) {
        checkbox.checked = selectedIds.has(id)
      }
      for (const { checkbox, entryIds } of folderBindings) {
        let checkedCount = 0
        for (const id of entryIds) {
          if (selectedIds.has(id)) checkedCount += 1
        }
        checkbox.checked = checkedCount > 0 && checkedCount === entryIds.length
        checkbox.indeterminate = checkedCount > 0 && checkedCount < entryIds.length
      }
      const count = selectedIds.size
      downloadButton.disabled = count === 0
      downloadButton.textContent = `${copy.downloadSelected} (${count})`
    }

    function appendFolderContents(folder: ZipTreeFolder, target: HTMLElement): void {
      for (const childFolder of folder.folders) {
        const details = document.createElement('details')
        details.className = 'legal-placeholder'
        details.open = true

        const summary = document.createElement('summary')
        const label = document.createElement('label')
        label.className = 'check-label'
        label.addEventListener('click', (event) => event.stopPropagation())

        const checkbox = document.createElement('input')
        checkbox.type = 'checkbox'
        checkbox.checked = true
        const descendantIds = collectFolderEntryIds(childFolder)
        folderBindings.push({ checkbox, entryIds: descendantIds })

        checkbox.addEventListener('change', () => {
          for (const id of descendantIds) {
            if (checkbox.checked) selectedIds.add(id)
            else selectedIds.delete(id)
          }
          syncTreeState()
        })

        const folderName = document.createElement('strong')
        folderName.textContent = `${childFolder.name}/`
        const folderMeta = document.createElement('span')
        folderMeta.className = 'fs'
        const unit = childFolder.totalFiles === 1 ? copy.fileSingular : copy.filePlural
        folderMeta.textContent = `(${childFolder.totalFiles} ${unit} · ${fmtKB(childFolder.totalBytes)})`

        label.append(checkbox, folderName, folderMeta)
        summary.appendChild(label)
        details.appendChild(summary)

        const nestedList = document.createElement('div')
        nestedList.className = 'filelist'
        appendFolderContents(childFolder, nestedList)
        details.appendChild(nestedList)
        target.appendChild(details)
      }

      for (const file of folder.files) {
        const row = document.createElement('div')
        row.className = 'fitem'

        const label = document.createElement('label')
        label.className = 'check-label'
        const checkbox = document.createElement('input')
        checkbox.type = 'checkbox'
        checkbox.checked = true
        fileCheckboxes.set(file.entryId, checkbox)

        checkbox.addEventListener('change', () => {
          if (checkbox.checked) selectedIds.add(file.entryId)
          else selectedIds.delete(file.entryId)
          syncTreeState()
        })

        const nameSpan = document.createElement('span')
        nameSpan.className = 'fn'
        nameSpan.textContent = file.name
        label.append(checkbox, nameSpan)

        const sizeEl = document.createElement('div')
        sizeEl.className = 'fs'
        sizeEl.textContent = fmtKB(file.size)

        row.append(label, sizeEl)
        target.appendChild(row)
      }
    }

    appendFolderContents(tree, treeContainer)

    selectAllButton.addEventListener('click', () => {
      for (const entry of entries) selectedIds.add(entry.id)
      syncTreeState()
    })

    selectNoneButton.addEventListener('click', () => {
      selectedIds.clear()
      syncTreeState()
    })

    downloadButton.addEventListener('click', async () => {
      const chosen = unpackedEntries.filter((entry) => selectedIds.has(entry.id))
      if (chosen.length === 0) {
        setStatus(status, copy.nothingSelected, true)
        return
      }
      if (chosen.length === 1) {
        const single = chosen[0]
        const blob = new Blob([arrayBufferPart(single.bytes)], { type: single.mime })
        download(blob, single.downloadName)
        setStatus(status, copy.downloadedSingle)
        return
      }
      downloadButton.disabled = true
      setStatus(status, copy.bundling)
      try {
        const bundleItems = chosen.map((entry) => ({
          archivePath: entry.archivePath,
          blob: new Blob([arrayBufferPart(entry.bytes)], { type: entry.mime }),
        }))
        const bundled = await createPathPreservingZipBundle(bundleItems, copy.selectedArchive, locale)
        if (disposed) return
        if (!bundled) {
          setStatus(status, copy.failed, true)
          return
        }
        download(bundled.blob, bundled.name)
        setStatus(status, `${copy.downloadedZip} (${chosen.length})`)
      } catch {
        if (!disposed) setStatus(status, copy.failed, true)
      } finally {
        if (!disposed) syncTreeState()
      }
    })

    syncTreeState()
    result.append(toolbar, treeContainer)
    result.classList.add('show')
    result.dataset.resultReady = 'true'
    result.tabIndex = -1
    result.focus({ preventScroll: true })
  }

  resetFiles()
  return () => {
    disposed = true
    operation += 1
    activeAbort?.abort()
    activeAbort = null
    files = []
    clearUnpackedState()
  }
}

function mimeFromName(name: string): string {
  const extension = name.split('.').pop()?.toLowerCase()
  return ({ txt: 'text/plain;charset=utf-8', csv: 'text/csv;charset=utf-8', json: 'application/json', pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' } as Record<string, string>)[extension ?? ''] ?? 'application/octet-stream'
}

function arrayBufferPart(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

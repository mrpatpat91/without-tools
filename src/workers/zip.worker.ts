/// <reference lib="webworker" />

import { unzip, zip } from 'fflate'
import { inspectZipArchive, UnsafeZipError, verifyStoredZipArchive } from '../utils/zip-files'
import type { ZipWorkerEntry, ZipWorkerPackLimits, ZipWorkerRequest, ZipWorkerResponse } from '../utils/zip-worker'

const scope = self as DedicatedWorkerGlobalScope

scope.addEventListener('message', ({ data }: MessageEvent<ZipWorkerRequest>) => {
  void run(data).then(
    (response) => {
      const transfers = response.ok
        ? response.operation === 'pack'
          ? [response.archive]
          : response.entries.map(({ data }) => data)
        : []
      scope.postMessage(response, transfers)
    },
    (error) => {
      console.error('Local ZIP worker failed.', error)
      scope.postMessage({
        ok: false,
        code: error instanceof UnsafeZipError ? 'unsafe-archive' : 'processing-failed',
      } satisfies ZipWorkerResponse)
    },
  )
})

async function run(request: ZipWorkerRequest): Promise<ZipWorkerResponse> {
  if (!request || typeof request !== 'object') return { ok: false, code: 'invalid-input' }
  if (request.operation === 'pack') {
    if (!Array.isArray(request.entries) || (request.limits && !validPackLimits(request.limits))) {
      return { ok: false, code: 'invalid-input' }
    }
    if (request.limits && (request.entries.length < 1 || request.entries.length > request.limits.maxEntries)) {
      return { ok: false, code: 'unsafe-archive' }
    }
    const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>
    const names = new Set<string>()
    let total = 0
    for (const entry of request.entries ?? []) {
      if (
        !entry
        || typeof entry.name !== 'string'
        || entry.name.length < 1
        || entry.name.length > 1_024
        || names.has(entry.name)
        || !(entry.data instanceof ArrayBuffer)
      ) {
        return { ok: false, code: 'invalid-input' }
      }
      names.add(entry.name)
      total += entry.data.byteLength
      if (
        request.limits
        && (
          entry.data.byteLength > request.limits.maxEntryBytes
          || !Number.isSafeInteger(total)
          || total > request.limits.maxTotalBytes
        )
      ) return { ok: false, code: 'unsafe-archive' }
      entries[entry.name] = new Uint8Array(entry.data)
    }
    const archive = await zipAsync(entries, request.limits?.store === true ? 0 : 6)
    if (request.limits) {
      if (archive.byteLength > request.limits.maxArchiveBytes) return { ok: false, code: 'unsafe-archive' }
      const safetyLimits = {
        maxEntries: request.limits.maxEntries,
        maxEntryBytes: request.limits.maxEntryBytes,
        maxTotalBytes: request.limits.maxTotalBytes,
        maxCompressionRatio: Number.MAX_SAFE_INTEGER,
      }
      const summary = request.limits.store
        ? verifyStoredZipArchive(archive, request.entries.map(({ name, data }) => ({ name, data: new Uint8Array(data) })), safetyLimits)
        : inspectZipArchive(archive, safetyLimits)
      if (summary.entries !== request.entries.length || summary.totalUncompressedBytes !== total) {
        return { ok: false, code: 'unsafe-archive' }
      }
    }
    return { ok: true, operation: 'pack', archive: ownedBuffer(archive) }
  }
  if (request.operation !== 'unpack' || !(request.archive instanceof ArrayBuffer)) {
    return { ok: false, code: 'invalid-input' }
  }
  const bytes = new Uint8Array(request.archive)
  inspectZipArchive(bytes)
  const unpacked = await unzipAsync(bytes)
  const sourceEntries = Object.entries(unpacked)
    .filter(([name]) => !name.endsWith('/'))
  if (sourceEntries.some(([name]) => name.length > 1_024)) throw new UnsafeZipError()
  const entries: ZipWorkerEntry[] = sourceEntries
    .map(([name, data]) => ({ name, data: ownedBuffer(data) }))
  return { ok: true, operation: 'unpack', entries }
}

function validPackLimits(limits: ZipWorkerPackLimits): boolean {
  return Boolean(
    limits
    && Number.isSafeInteger(limits.maxEntries)
    && limits.maxEntries > 0
    && Number.isSafeInteger(limits.maxEntryBytes)
    && limits.maxEntryBytes > 0
    && Number.isSafeInteger(limits.maxTotalBytes)
    && limits.maxTotalBytes > 0
    && Number.isSafeInteger(limits.maxArchiveBytes)
    && limits.maxArchiveBytes > 0,
  )
}

function zipAsync(entries: Record<string, Uint8Array>, level: 0 | 6): Promise<Uint8Array> {
  return new Promise((resolve, reject) => zip(entries, { level }, (error, data) => error ? reject(error) : resolve(data)))
}

function unzipAsync(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => unzip(bytes, (error, data) => error ? reject(error) : resolve(data)))
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export {}

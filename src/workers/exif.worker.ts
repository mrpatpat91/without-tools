import { parseExifSummary } from '../utils/exif-parser'
import type { ExifWorkerRequest, ExifWorkerResponse } from '../utils/exif-metadata'

interface ExifWorkerScope {
  postMessage(message: ExifWorkerResponse): void
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void
  addEventListener(type: 'messageerror', listener: () => void): void
}

const workerScope = globalThis as unknown as ExifWorkerScope

workerScope.addEventListener('message', ({ data }) => {
  void processRequest(data)
})

workerScope.addEventListener('messageerror', () => {
  workerScope.postMessage({ ok: false, code: 'invalid-input' })
})

async function processRequest(value: unknown): Promise<void> {
  if (!isRequest(value)) {
    workerScope.postMessage({ ok: false, code: 'invalid-input' })
    return
  }
  try {
    const summary = await parseExifSummary(value.bytes)
    workerScope.postMessage({ ok: true, summary })
  } catch (error) {
    console.error('[exifview] Local metadata parsing failed.', error)
    workerScope.postMessage({ ok: false, code: 'parse-failed' })
  }
}

function isRequest(value: unknown): value is ExifWorkerRequest {
  return typeof value === 'object'
    && value !== null
    && 'bytes' in value
    && value.bytes instanceof ArrayBuffer
}

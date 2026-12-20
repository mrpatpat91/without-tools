import type { DigitalSourceType } from './xmp'

type XmpWorkerResponse =
  | { ok: true; bytes: ArrayBuffer }
  | { ok: false; code: 'invalid-input' | 'write-failed' }

export function injectXmpInWorker(bytes: Uint8Array, sourceType: DigitalSourceType): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/xmp.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-xmp-parser',
    })
    const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timeout !== undefined) clearTimeout(timeout)
      worker.terminate()
      callback()
    }
    worker.addEventListener('message', ({ data }: MessageEvent<XmpWorkerResponse>) => {
      if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') finish(() => reject(new Error('XMP worker failed.')))
      else if (!data.ok) finish(() => reject(new Error('XMP could not be written.')))
      else if (!(data.bytes instanceof ArrayBuffer)) finish(() => reject(new Error('XMP worker failed.')))
      else finish(() => resolve(new Uint8Array(data.bytes)))
    }, { once: true })
    worker.addEventListener('error', (event) => {
      event.preventDefault()
      finish(() => reject(new Error('XMP worker failed.')))
    }, { once: true })
    worker.addEventListener('messageerror', () => finish(() => reject(new Error('XMP worker failed.'))), { once: true })
    timeout = setTimeout(() => finish(() => reject(new Error('XMP worker timed out.'))), 60_000)
    try { worker.postMessage({ bytes: source, sourceType }, [source]) }
    catch { finish(() => reject(new Error('XMP worker failed.'))) }
  })
}

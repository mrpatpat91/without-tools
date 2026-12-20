import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { processZipInWorker } from './zip-worker'

class FakeWorker extends EventTarget {
  static instances: FakeWorker[] = []
  terminated = false

  constructor() {
    super()
    FakeWorker.instances.push(this)
  }

  postMessage(): void {}

  terminate(): void {
    this.terminated = true
  }
}

describe('bounded ZIP worker client', () => {
  beforeEach(() => {
    FakeWorker.instances = []
    vi.stubGlobal('Worker', FakeWorker)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('rejects an oversized worker archive instead of publishing it', async () => {
    const request = processZipInWorker({
      operation: 'pack',
      entries: [{ name: 'image.png', data: new ArrayBuffer(1) }],
      limits: { maxEntries: 1, maxEntryBytes: 4, maxTotalBytes: 4, maxArchiveBytes: 8, store: true },
    })
    const worker = FakeWorker.instances[0]
    worker.dispatchEvent(new MessageEvent('message', {
      data: { ok: true, operation: 'pack', archive: new ArrayBuffer(9) },
    }))

    await expect(request).rejects.toMatchObject({ name: 'ZipWorkerError', code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
  })

  it('accepts an in-budget archive response and always terminates the worker', async () => {
    const request = processZipInWorker({
      operation: 'pack',
      entries: [{ name: 'image.png', data: new ArrayBuffer(1) }],
      limits: { maxEntries: 1, maxEntryBytes: 4, maxTotalBytes: 4, maxArchiveBytes: 8, store: true },
    })
    const worker = FakeWorker.instances[0]
    worker.dispatchEvent(new MessageEvent('message', {
      data: { ok: true, operation: 'pack', archive: new ArrayBuffer(8) },
    }))

    await expect(request).resolves.toMatchObject({ ok: true, operation: 'pack' })
    expect(worker.terminated).toBe(true)
  })

  it('classifies its fixed worker timeout and terminates the worker', async () => {
    vi.useFakeTimers()
    const request = processZipInWorker({
      operation: 'pack',
      entries: [{ name: 'image.png', data: new ArrayBuffer(1) }],
      limits: { maxEntries: 1, maxEntryBytes: 4, maxTotalBytes: 4, maxArchiveBytes: 8, store: true },
    })
    const worker = FakeWorker.instances[0]
    const rejection = expect(request).rejects.toMatchObject({ name: 'ZipWorkerError', code: 'timed-out' })

    await vi.advanceTimersByTimeAsync(120_000)
    await rejection
    expect(worker.terminated).toBe(true)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfWorkerError, runPdfWorker } from './pdf-worker'
import type { PdfWorkerResponse } from '../workers/pdf-lib-protocol'

class FakeWorker extends EventTarget {
  static instances: FakeWorker[] = []
  posted: { message: unknown; transfer: Transferable[] } | null = null
  terminated = false

  constructor() {
    super()
    FakeWorker.instances.push(this)
  }

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    this.posted = { message, transfer }
  }

  terminate(): void {
    this.terminated = true
  }

  respond(response: PdfWorkerResponse): void {
    this.dispatchEvent(new MessageEvent('message', { data: response }))
  }
}

describe('PDF module worker client', () => {
  beforeEach(() => {
    FakeWorker.instances = []
    vi.stubGlobal('Worker', FakeWorker)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('transfers PDF bytes and terminates after a successful result', async () => {
    const first = new Uint8Array([1, 2]).buffer
    const second = new Uint8Array([3, 4]).buffer
    const pending = runPdfWorker({ operation: 'merge', inputs: [first, second] })
    const worker = FakeWorker.instances[0]

    expect(worker.posted?.transfer).toEqual([first, second])
    const output = new Uint8Array([5, 6]).buffer
    worker.respond({ type: 'result', result: { operation: 'merge', data: output, pageCount: 2 } })

    await expect(pending).resolves.toEqual({ operation: 'merge', data: output, pageCount: 2 })
    expect(worker.terminated).toBe(true)
  })

  it('forwards progress without keeping the worker alive after completion', async () => {
    const progress = vi.fn()
    const input = new Uint8Array([1]).buffer
    const pending = runPdfWorker({ operation: 'extract', input, options: { range: '1' } }, { onProgress: progress })
    const worker = FakeWorker.instances[0]
    worker.respond({ type: 'progress', progress: { completed: 1, total: 2 } })
    const output = new Uint8Array([2]).buffer
    worker.respond({ type: 'result', result: { operation: 'extract', data: output, pageCount: 1 } })

    await pending
    expect(progress).toHaveBeenCalledWith({ completed: 1, total: 2 })
    expect(worker.terminated).toBe(true)
  })

  it('terminates and rejects with a stable code on malformed worker messages', async () => {
    const input = new Uint8Array([1]).buffer
    const pending = runPdfWorker({ operation: 'metadata-read', input })
    const worker = FakeWorker.instances[0]
    worker.dispatchEvent(new MessageEvent('messageerror'))

    await expect(pending).rejects.toMatchObject({ code: 'worker-failed' } satisfies Partial<PdfWorkerError>)
    expect(worker.terminated).toBe(true)
  })

  it('terminates immediately when an active operation is aborted', async () => {
    const controller = new AbortController()
    const input = new Uint8Array([1]).buffer
    const pending = runPdfWorker({ operation: 'metadata-read', input }, { signal: controller.signal })
    const worker = FakeWorker.instances[0]
    controller.abort()

    await expect(pending).rejects.toMatchObject({ code: 'aborted' } satisfies Partial<PdfWorkerError>)
    expect(worker.terminated).toBe(true)
  })

  it('terminates a worker that never answers', async () => {
    vi.useFakeTimers()
    const input = new Uint8Array([1]).buffer
    const pending = runPdfWorker({ operation: 'metadata-read', input }, { timeoutMs: 25 })
    const rejection = expect(pending).rejects.toMatchObject({ code: 'worker-failed' } satisfies Partial<PdfWorkerError>)
    const worker = FakeWorker.instances[0]
    await vi.advanceTimersByTimeAsync(25)

    await rejection
    expect(worker.terminated).toBe(true)
  })
})

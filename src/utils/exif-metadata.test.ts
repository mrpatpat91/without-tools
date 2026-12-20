import { describe, expect, it } from 'vitest'
import {
  ExifReaderError,
  type ExifWorkerPort,
  type ExifWorkerRequest,
  type ExifWorkerResponse,
  readExifSummaryFromBytes,
} from './exif-metadata'

class FakeExifWorker implements ExifWorkerPort {
  onmessage: ((event: MessageEvent<ExifWorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null
  posted: { message: ExifWorkerRequest; transfer: Transferable[] } | null = null
  terminated = false

  postMessage(message: ExifWorkerRequest, transfer: Transferable[]): void {
    this.posted = { message, transfer }
  }

  terminate(): void {
    this.terminated = true
  }

  respond(response: ExifWorkerResponse): void {
    this.onmessage?.(new MessageEvent('message', { data: response }))
  }
}

describe('EXIF worker client', () => {
  it('transfers input bytes and terminates after a valid result', async () => {
    const worker = new FakeExifWorker()
    const bytes = new Uint8Array([1, 2, 3]).buffer
    const promise = readExifSummaryFromBytes(bytes, {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    expect(worker.posted?.message.bytes).toBe(bytes)
    expect(worker.posted?.transfer).toEqual([bytes])
    worker.respond({ ok: true, summary: { hasMetadata: true, camera: 'ACME CAM 1' } })

    await expect(promise).resolves.toEqual({ hasMetadata: true, camera: 'ACME CAM 1' })
    expect(worker.terminated).toBe(true)
    expect(worker.onmessage).toBeNull()
    expect(worker.onerror).toBeNull()
    expect(worker.onmessageerror).toBeNull()
  })

  it('keeps parser details behind a stable error code', async () => {
    const worker = new FakeExifWorker()
    const promise = readExifSummaryFromBytes(new ArrayBuffer(4), {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    worker.respond({ ok: false, code: 'parse-failed' })

    await expect(promise).rejects.toMatchObject({
      name: 'ExifReaderError',
      code: 'parse-failed',
      message: 'EXIF metadata could not be read.',
    })
    expect(worker.terminated).toBe(true)
  })

  it('terminates the worker when reading is cancelled', async () => {
    const worker = new FakeExifWorker()
    const controller = new AbortController()
    const promise = readExifSummaryFromBytes(new ArrayBuffer(4), {
      workerFactory: () => worker,
      signal: controller.signal,
      timeoutMs: 100,
    })

    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(worker.terminated).toBe(true)
  })

  it('rejects malformed worker output and terminates', async () => {
    const worker = new FakeExifWorker()
    const promise = readExifSummaryFromBytes(new ArrayBuffer(4), {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    worker.onmessage?.(new MessageEvent('message', {
      data: { ok: true, summary: { camera: 42 } } as unknown as ExifWorkerResponse,
    }))

    await expect(promise).rejects.toEqual(new ExifReaderError('worker-failed'))
    expect(worker.terminated).toBe(true)
  })
})

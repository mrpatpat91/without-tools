import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ImageDecodeError,
  MAX_IMAGE_INPUT_BYTES,
  type ImageDecodeWorkerPort,
  decodeImage,
  decodeImageFromBytes,
} from './image'
import type { ImageDecodeWorkerRequest, ImageDecodeWorkerResponse } from './image-protocol'

class FakeImageDecodeWorker implements ImageDecodeWorkerPort {
  onmessage: ((event: MessageEvent<ImageDecodeWorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null
  posted: { message: ImageDecodeWorkerRequest; transfer: Transferable[] } | null = null
  terminated = false

  postMessage(message: ImageDecodeWorkerRequest, transfer: Transferable[]): void {
    this.posted = { message, transfer }
  }

  terminate(): void {
    this.terminated = true
  }

  respond(response: ImageDecodeWorkerResponse): void {
    this.onmessage?.(new MessageEvent('message', { data: response }))
  }
}

interface FakeBitmap extends ImageBitmap {
  closed: boolean
}

function fakeBitmap(width = 2, height = 2): FakeBitmap {
  return {
    width,
    height,
    closed: false,
    close() {
      this.closed = true
    },
  } as FakeBitmap
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('image decode worker client', () => {
  it('transfers image bytes and terminates after a valid bitmap result', async () => {
    const worker = new FakeImageDecodeWorker()
    const bytes = new Uint8Array([1, 2, 3]).buffer
    const bitmap = fakeBitmap(3, 1)
    const promise = decodeImageFromBytes(bytes, 'image/png', 'raster', {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    expect(worker.posted?.message).toEqual({
      bytes,
      mimeType: 'image/png',
      format: 'raster',
      oversizePolicy: 'downscale',
    })
    expect(worker.posted?.transfer).toEqual([bytes])
    worker.respond({
      ok: true,
      bitmap,
      width: 3,
      height: 1,
      originalWidth: 3,
      originalHeight: 1,
    })

    const decoded = await promise
    expect(decoded).toMatchObject({
      source: bitmap,
      width: 3,
      height: 1,
      originalWidth: 3,
      originalHeight: 1,
      wasDownscaled: false,
    })
    expect(worker.terminated).toBe(true)
    expect(worker.onmessage).toBeNull()
    expect(worker.onerror).toBeNull()
    expect(worker.onmessageerror).toBeNull()

    decoded.dispose()
    expect(bitmap.closed).toBe(true)
  })

  it('rejects an oversized file before reading or starting a worker', async () => {
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(1))
    const workerFactory = vi.fn(() => new FakeImageDecodeWorker())
    const file = {
      name: 'too-large.png',
      type: 'image/png',
      size: MAX_IMAGE_INPUT_BYTES + 1,
      arrayBuffer,
    } as unknown as File

    await expect(decodeImage(file, { workerFactory })).rejects.toEqual(new ImageDecodeError('input-too-large'))
    expect(arrayBuffer).not.toHaveBeenCalled()
    expect(workerFactory).not.toHaveBeenCalled()
  })

  it('routes HEIC to the worker (local libheif WASM) when the browser has no native HEIC codec', async () => {
    const worker = new FakeImageDecodeWorker()
    const workerFactory = vi.fn(() => worker)
    const bytes = new ArrayBuffer(4)
    const promise = decodeImageFromBytes(bytes, 'image/heic', 'heic', {
      workerFactory,
      timeoutMs: 100,
    })
    expect(workerFactory).toHaveBeenCalledTimes(1)
    expect(worker.posted?.message).toMatchObject({ format: 'heic', mimeType: 'image/heic' })
    worker.respond({ ok: false, code: 'unsupported-codec' })
    await expect(promise).rejects.toMatchObject({ name: 'ImageDecodeError', code: 'unsupported-codec' })
  })

  it('decodes HEIC on the Safari main-thread codec path without starting a worker', async () => {
    stubSafari17Navigator()
    const workerFactory = vi.fn(() => new FakeImageDecodeWorker())
    const bitmap = fakeBitmap(3, 2)
    const createImageBitmapMock = vi.fn(async (..._args: unknown[]) => bitmap)
    vi.stubGlobal('createImageBitmap', createImageBitmapMock)

    const decoded = await decodeImageFromBytes(heicHeaderBytes(3, 2), 'image/heic', 'heic', {
      workerFactory,
      timeoutMs: 100,
    })

    expect(workerFactory).not.toHaveBeenCalled()
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1)
    expect(createImageBitmapMock.mock.calls[0]?.[0]).toBeInstanceOf(Blob)
    expect(createImageBitmapMock.mock.calls[0]?.[1]).toMatchObject({ imageOrientation: 'from-image' })
    expect(decoded).toMatchObject({
      source: bitmap,
      width: 3,
      height: 2,
      originalWidth: 3,
      originalHeight: 2,
      wasDownscaled: false,
    })

    decoded.dispose()
    expect(bitmap.closed).toBe(true)
  })

  it('closes a late Safari HEIC bitmap after the local timeout wins', async () => {
    vi.useFakeTimers()
    stubSafari17Navigator()
    const workerFactory = vi.fn(() => new FakeImageDecodeWorker())
    const bitmap = fakeBitmap(3, 2)
    let resolveBitmap: ((value: ImageBitmap) => void) | undefined
    const createImageBitmapMock = vi.fn((..._args: unknown[]) => new Promise<ImageBitmap>((resolve) => {
      resolveBitmap = resolve
    }))
    vi.stubGlobal('createImageBitmap', createImageBitmapMock)

    const promise = decodeImageFromBytes(heicHeaderBytes(3, 2), 'image/heic', 'heic', {
      workerFactory,
      timeoutMs: 10,
    })
    const rejection = expect(promise).rejects.toMatchObject({ name: 'ImageDecodeError', code: 'timed-out' })

    await vi.advanceTimersByTimeAsync(11)

    await rejection
    expect(workerFactory).not.toHaveBeenCalled()
    resolveBitmap?.(bitmap)
    await Promise.resolve()
    await Promise.resolve()
    expect(bitmap.closed).toBe(true)
  })

  it('does not start the Safari HEIC fallback after a timeout has already settled', async () => {
    vi.useFakeTimers()
    stubSafari17Navigator()
    const workerFactory = vi.fn(() => new FakeImageDecodeWorker())
    let rejectBitmap: ((reason?: unknown) => void) | undefined
    const createImageBitmapMock = vi.fn((..._args: unknown[]) => new Promise<ImageBitmap>((_resolve, reject) => {
      rejectBitmap = reject
    }))
    vi.stubGlobal('createImageBitmap', createImageBitmapMock)

    const promise = decodeImageFromBytes(heicHeaderBytes(3, 2), 'image/heic', 'heic', {
      workerFactory,
      timeoutMs: 10,
    })
    const rejection = expect(promise).rejects.toMatchObject({ name: 'ImageDecodeError', code: 'timed-out' })

    await vi.advanceTimersByTimeAsync(11)

    await rejection
    rejectBitmap?.(new Error('late orientation decode failure'))
    await Promise.resolve()
    await Promise.resolve()
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1)
    expect(workerFactory).not.toHaveBeenCalled()
  })

  it('closes an unsafe bitmap and terminates the worker', async () => {
    const worker = new FakeImageDecodeWorker()
    const bitmap = fakeBitmap(4097, 1)
    const promise = decodeImageFromBytes(new ArrayBuffer(4), 'image/png', 'raster', {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    worker.respond({
      ok: true,
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      originalWidth: bitmap.width,
      originalHeight: bitmap.height,
    })

    await expect(promise).rejects.toMatchObject({ name: 'ImageDecodeError', code: 'working-dimensions' })
    expect(bitmap.closed).toBe(true)
    expect(worker.terminated).toBe(true)
  })

  it('closes a bitmap whose reported source geometry exceeds the anti-bomb boundary', async () => {
    const worker = new FakeImageDecodeWorker()
    const bitmap = fakeBitmap(4096, 1)
    const promise = decodeImageFromBytes(new ArrayBuffer(4), 'image/jpeg', 'raster', {
      oversizePolicy: 'downscale',
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    worker.respond({
      ok: true,
      bitmap,
      width: 4096,
      height: 1,
      originalWidth: 8193,
      originalHeight: 1,
    })

    await expect(promise).rejects.toMatchObject({ name: 'ImageDecodeError', code: 'source-dimensions' })
    expect(bitmap.closed).toBe(true)
    expect(worker.terminated).toBe(true)
  })

  it('keeps worker parser details behind a stable localized error', async () => {
    const worker = new FakeImageDecodeWorker()
    const promise = decodeImageFromBytes(new ArrayBuffer(4), 'image/avif', 'avif', {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    worker.respond({ ok: false, code: 'decode-failed' })

    await expect(promise).rejects.toMatchObject({
      name: 'ImageDecodeError',
      code: 'decode-failed',
      message: 'Das Bild konnte lokal nicht gelesen werden.',
    })
    expect(worker.terminated).toBe(true)
  })

  it('requests bounded-result downscaling and derives disclosure from source metadata', async () => {
    const worker = new FakeImageDecodeWorker()
    const bytes = new Uint8Array([1, 2, 3]).buffer
    const bitmap = fakeBitmap(4096, 2730)
    const promise = decodeImageFromBytes(bytes, 'image/jpeg', 'raster', {
      oversizePolicy: 'downscale',
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    expect(worker.posted?.message.oversizePolicy).toBe('downscale')
    worker.respond({
      ok: true,
      bitmap,
      width: 4096,
      height: 2730,
      originalWidth: 6000,
      originalHeight: 4000,
    })

    await expect(promise).resolves.toMatchObject({
      width: 4096,
      height: 2730,
      originalWidth: 6000,
      originalHeight: 4000,
      wasDownscaled: true,
    })
    expect(worker.terminated).toBe(true)
  })

  it('does not misreport an orientation-only dimension swap as downscaling', async () => {
    const worker = new FakeImageDecodeWorker()
    const bitmap = fakeBitmap(3000, 4000)
    const promise = decodeImageFromBytes(new ArrayBuffer(4), 'image/jpeg', 'raster', {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    worker.respond({
      ok: true,
      bitmap,
      width: 3000,
      height: 4000,
      originalWidth: 4000,
      originalHeight: 3000,
    })

    await expect(promise).resolves.toMatchObject({ wasDownscaled: false })
  })

  it('terminates after an invalid cross-thread message', async () => {
    const worker = new FakeImageDecodeWorker()
    const promise = decodeImageFromBytes(new ArrayBuffer(4), 'image/png', 'raster', {
      workerFactory: () => worker,
      timeoutMs: 100,
    })

    worker.onmessageerror?.({ preventDefault() {} } as MessageEvent<unknown>)

    await expect(promise).rejects.toMatchObject({ name: 'ImageDecodeError', code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
  })

  it('terminates a worker that does not answer before the timeout', async () => {
    vi.useFakeTimers()
    const worker = new FakeImageDecodeWorker()
    const promise = decodeImageFromBytes(new ArrayBuffer(4), 'image/png', 'raster', {
      workerFactory: () => worker,
      timeoutMs: 10,
    })
    const rejection = expect(promise).rejects.toMatchObject({ name: 'ImageDecodeError', code: 'timed-out' })

    await vi.advanceTimersByTimeAsync(11)

    await rejection
    expect(worker.terminated).toBe(true)
  })
})

function stubSafari17Navigator(): void {
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    vendor: 'Apple Computer, Inc.',
  })
}

function heicHeaderBytes(width: number, height: number): ArrayBuffer {
  const bytes = new Uint8Array(36)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 16)
  writeAscii(bytes, 4, 'ftyp')
  writeAscii(bytes, 8, 'heic')
  view.setUint32(16, 20)
  writeAscii(bytes, 20, 'ispe')
  view.setUint32(28, width)
  view.setUint32(32, height)
  return bytes.buffer
}

function writeAscii(bytes: Uint8Array, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    bytes[offset + index] = value.charCodeAt(index)
  }
}

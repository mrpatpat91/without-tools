import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  workerOptions: { workerSrc: '' },
  workers: [] as Array<{ destroy: ReturnType<typeof vi.fn>; port: unknown }>,
  nativeWorkers: [] as Array<{ terminate: ReturnType<typeof vi.fn>; url: string | URL; options?: WorkerOptions }>,
  pdfWorkerConstructorError: undefined as Error | undefined,
}))

vi.mock('pdfjs-dist', () => ({
  getDocument: mocks.getDocument,
  GlobalWorkerOptions: mocks.workerOptions,
  PDFWorker: class {
    static create(options?: { port?: unknown }) {
      return new this(options)
    }

    destroy = vi.fn()
    port: unknown

    constructor(options?: { port?: unknown }) {
      if (mocks.pdfWorkerConstructorError) throw mocks.pdfWorkerConstructorError
      this.port = options?.port
      mocks.workers.push(this)
    }
  },
}))

vi.mock('pdfjs-dist/build/pdf.worker.mjs?url', () => ({ default: '/assets/pdf.worker-fixture.mjs' }))

import { loadPdf } from './pdfjs'

beforeEach(() => {
  mocks.getDocument.mockReset()
  mocks.workers.length = 0
  mocks.nativeWorkers.length = 0
  mocks.pdfWorkerConstructorError = undefined
  vi.stubGlobal('Worker', class {
    terminate = vi.fn()
    url: string | URL
    options?: WorkerOptions

    constructor(url: string | URL, options?: WorkerOptions) {
      this.url = url
      this.options = options
      mocks.nativeWorkers.push(this)
    }
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('loadPdf lifecycle', () => {
  it('destroys the loading task when parsing rejects', async () => {
    const destroy = vi.fn(() => Promise.resolve())
    mocks.getDocument.mockReturnValue({ promise: Promise.reject(new Error('broken fixture')), destroy })

    await expect(loadPdf(pdfBytes())).rejects.toThrow('broken fixture')
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(mocks.workers[0]?.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.nativeWorkers[0]?.terminate).toHaveBeenCalledTimes(1)
  })

  it('destroys a parsed document that exceeds the caller page envelope', async () => {
    const destroyTask = vi.fn(() => Promise.resolve())
    const destroyPdf = vi.fn(() => Promise.resolve())
    mocks.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 3, destroy: destroyPdf }),
      destroy: destroyTask,
    })

    await expect(loadPdf(pdfBytes(), { maxPages: 2 })).rejects.toThrow(/page count exceeds/u)
    expect(destroyPdf).toHaveBeenCalledTimes(1)
    expect(destroyTask).not.toHaveBeenCalled()
    expect(mocks.workers[0]?.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.nativeWorkers[0]?.terminate).toHaveBeenCalledTimes(1)
  })

  it('forwards strict image options and terminates a pending task on abort', async () => {
    const destroy = vi.fn(() => Promise.resolve())
    mocks.getDocument.mockReturnValue({ promise: new Promise(() => {}), destroy })
    const controller = new AbortController()
    const pending = loadPdf(pdfBytes(), {
      signal: controller.signal,
      maxImageSize: 8_000_000,
      stopAtErrors: true,
    })

    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(mocks.workers[0]?.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.nativeWorkers[0]?.terminate).toHaveBeenCalledTimes(1)
    expect(mocks.workers[0]?.port).toBe(mocks.nativeWorkers[0])
    expect(mocks.nativeWorkers[0]).toMatchObject({
      url: '/assets/pdf.worker-fixture.mjs',
      options: { type: 'module' },
    })
    expect(mocks.getDocument).toHaveBeenCalledWith(expect.objectContaining({
      worker: expect.anything(),
      maxImageSize: 8_000_000,
      stopAtErrors: true,
      isEvalSupported: false,
    }))
  })

  it('classifies parser timeout and destroys the pending loading task', async () => {
    vi.useFakeTimers()
    const destroy = vi.fn(() => Promise.resolve())
    mocks.getDocument.mockReturnValue({ promise: new Promise(() => {}), destroy })
    const pending = loadPdf(pdfBytes(), { timeoutMs: 25 })
    const rejection = expect(pending).rejects.toMatchObject({ name: 'PdfLoadTimeoutError' })

    await vi.advanceTimersByTimeAsync(25)
    await rejection
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(mocks.workers[0]?.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.nativeWorkers[0]?.terminate).toHaveBeenCalledTimes(1)
  })

  it('hard-terminates an explicitly managed worker when document teardown never settles', async () => {
    vi.useFakeTimers()
    const destroyPdf = vi.fn(() => new Promise<void>(() => {}))
    mocks.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 1, destroy: destroyPdf }),
      destroy: vi.fn(() => Promise.resolve()),
    })

    const pdf = await loadPdf(pdfBytes())
    const teardown = pdf.destroy()
    const teardownExpectation = expect(teardown).resolves.toBeUndefined()
    await vi.advanceTimersByTimeAsync(10_000)
    await teardownExpectation

    expect(destroyPdf).toHaveBeenCalledTimes(1)
    expect(mocks.workers[0]?.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.nativeWorkers[0]?.terminate).toHaveBeenCalledTimes(1)
  })

  it('terminates the native worker when PDFWorker construction fails before its handshake', () => {
    mocks.pdfWorkerConstructorError = new Error('worker handshake setup failed')

    expect(() => loadPdf(pdfBytes())).toThrow('worker handshake setup failed')
    expect(mocks.nativeWorkers[0]?.terminate).toHaveBeenCalledTimes(1)
    expect(mocks.getDocument).not.toHaveBeenCalled()
  })
})

function pdfBytes(): Uint8Array {
  return new TextEncoder().encode('%PDF-fixture')
}

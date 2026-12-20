import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HashWorkerError,
  hashFileInWorker,
  supportsWebHashRuntime,
  type HashWorkerPort,
} from './hash'
import type { HashWorkerRequest, HashWorkerResponse } from '../../workers/hash-protocol'

class TestFile {
  readonly name = 'fixture.bin'
  readonly size: number

  constructor(size: number) {
    this.size = size
  }
}

class FakeHashWorker implements HashWorkerPort {
  readonly requests: HashWorkerRequest[] = []
  readonly messageListeners = new Set<(event: MessageEvent<unknown>) => void>()
  readonly errorListeners = new Set<(event: Event) => void>()
  readonly messageErrorListeners = new Set<(event: Event) => void>()
  terminated = 0

  addEventListener(type: 'message' | 'error' | 'messageerror', listener: ((event: MessageEvent<unknown>) => void) | ((event: Event) => void)): void {
    if (type === 'message') this.messageListeners.add(listener as (event: MessageEvent<unknown>) => void)
    else if (type === 'error') this.errorListeners.add(listener as (event: Event) => void)
    else this.messageErrorListeners.add(listener as (event: Event) => void)
  }

  removeEventListener(type: 'message' | 'error' | 'messageerror', listener: ((event: MessageEvent<unknown>) => void) | ((event: Event) => void)): void {
    if (type === 'message') this.messageListeners.delete(listener as (event: MessageEvent<unknown>) => void)
    else if (type === 'error') this.errorListeners.delete(listener as (event: Event) => void)
    else this.messageErrorListeners.delete(listener as (event: Event) => void)
  }

  postMessage(message: HashWorkerRequest): void {
    this.requests.push(message)
  }

  terminate(): void {
    this.terminated += 1
  }

  respond(response: HashWorkerResponse): void {
    for (const listener of this.messageListeners) listener({ data: response } as MessageEvent<unknown>)
  }
}

describe('streamed web hash worker adapter', () => {
  beforeEach(() => {
    vi.stubGlobal('File', TestFile)
    vi.stubGlobal('Worker', class {})
  })

  afterEach(() => vi.unstubAllGlobals())

  it('uses the worker runtime instead of Web Crypto', () => {
    expect(supportsWebHashRuntime()).toBe(true)
  })

  it('forwards bounded progress and preserves expected-hash normalization and comparison', async () => {
    const worker = new FakeHashWorker()
    const progress = vi.fn()
    const expected = ' SHA-256: BA78 16BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD '
    const pending = hashFileInWorker(new TestFile(3) as unknown as File, {
      expectedHash: expected,
      onProgress: progress,
      workerFactory: () => worker,
    })

    const request = worker.requests[0]
    expect(request.chunkBytes).toBe(1_048_576)
    worker.respond({ type: 'progress', operationID: request.operationID, processedBytes: 3, totalBytes: 3 })
    worker.respond({
      type: 'result',
      operationID: request.operationID,
      inputBytes: 3,
      digest: bytes('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'),
    })

    await expect(pending).resolves.toMatchObject({
      meta: {
        inputBytes: 3,
        hex: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        matches: true,
      },
    })
    expect(progress).toHaveBeenCalledWith({ processedBytes: 3, totalBytes: 3 })
    expect(worker.terminated).toBe(1)
  })

  it('rejects an invalid expected hash before starting a worker', async () => {
    const workerFactory = vi.fn(() => new FakeHashWorker())
    await expect(hashFileInWorker(new TestFile(1) as unknown as File, {
      expectedHash: 'not-a-sha256-value',
      workerFactory,
    })).rejects.toThrow('exactly 64 hexadecimal characters')
    expect(workerFactory).not.toHaveBeenCalled()
  })

  it('aborts and tears down the worker without leaving listeners behind', async () => {
    const worker = new FakeHashWorker()
    const controller = new AbortController()
    const pending = hashFileInWorker(new TestFile(3) as unknown as File, {
      signal: controller.signal,
      workerFactory: () => worker,
    })

    controller.abort()

    await expect(pending).rejects.toMatchObject({ code: 'aborted' } satisfies Partial<HashWorkerError>)
    expect(worker.terminated).toBe(1)
    expect(worker.messageListeners).toHaveLength(0)
    expect(worker.errorListeners).toHaveLength(0)
    expect(worker.messageErrorListeners).toHaveLength(0)
  })

  it('tears down the worker if a progress callback throws', async () => {
    const worker = new FakeHashWorker()
    const progressFailure = new Error('progress callback failed')
    const pending = hashFileInWorker(new TestFile(3) as unknown as File, {
      onProgress: () => { throw progressFailure },
      workerFactory: () => worker,
    })

    const request = worker.requests[0]
    worker.respond({ type: 'progress', operationID: request.operationID, processedBytes: 3, totalBytes: 3 })

    await expect(pending).rejects.toBe(progressFailure)
    expect(worker.terminated).toBe(1)
    expect(worker.messageListeners).toHaveLength(0)
    expect(worker.errorListeners).toHaveLength(0)
    expect(worker.messageErrorListeners).toHaveLength(0)
  })
})

function bytes(hex: string): ArrayBuffer {
  const output = new Uint8Array(hex.length / 2)
  for (let index = 0; index < output.byteLength; index += 1) {
    output[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return output.buffer
}

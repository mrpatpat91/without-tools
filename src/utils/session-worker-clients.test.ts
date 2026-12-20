import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfFormWorkerClient } from './pdf-form-worker'
import { TABLE_CONVERT_LIMITS } from './table-convert'
import { TableConvertWorkerClient } from './table-convert-worker'
import { TableMergeWorkerClient } from './table-merge-worker'

class FakeWorker extends EventTarget {
  static instances: FakeWorker[] = []
  posted = 0
  terminated = false

  constructor() {
    super()
    FakeWorker.instances.push(this)
  }

  postMessage(): void {
    this.posted += 1
  }

  terminate(): void {
    this.terminated = true
  }
}

describe('stateful parser worker clients', () => {
  beforeEach(() => {
    FakeWorker.instances = []
    vi.stubGlobal('Worker', FakeWorker)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('permanently closes the PDF form client after a fatal worker error', async () => {
    const client = new PdfFormWorkerClient()
    const pending = client.load(new ArrayBuffer(1))
    const worker = FakeWorker.instances[0]

    worker.dispatchEvent(new Event('error', { cancelable: true }))

    await expect(pending).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
    await expect(client.save([], false)).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.posted).toBe(1)
  })

  it('permanently closes the table client after a fatal message decoding error', async () => {
    const client = new TableConvertWorkerClient()
    const pending = client.preview('Sheet1')
    const worker = FakeWorker.instances[0]

    worker.dispatchEvent(new MessageEvent('messageerror'))

    await expect(pending).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
    await expect(client.preview('Sheet1')).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.posted).toBe(1)
  })

  it('rejects an oversized table-convert export response instead of trusting worker bytes', async () => {
    const client = new TableConvertWorkerClient()
    const pending = client.export('Sheet1', 'csv', true)
    const worker = FakeWorker.instances[0]
    const oversized = new ArrayBuffer(1)
    Object.defineProperty(oversized, 'byteLength', { value: TABLE_CONVERT_LIMITS.maxOutputBytes + 1 })

    worker.dispatchEvent(new MessageEvent('message', { data: {
      id: 1,
      ok: true,
      operation: 'export',
      bytes: oversized,
      type: 'text/csv;charset=utf-8',
    } }))

    await expect(pending).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
  })

  it('permanently closes the table-merge client after a worker failure', async () => {
    const client = new TableMergeWorkerClient()
    const pending = client.plan('append')
    const worker = FakeWorker.instances[0]

    worker.dispatchEvent(new Event('error', { cancelable: true }))

    await expect(pending).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
    await expect(client.export()).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.posted).toBe(1)
  })

  it('rejects malformed table-merge output instead of trusting worker data', async () => {
    const client = new TableMergeWorkerClient()
    const pending = client.plan('append')
    const worker = FakeWorker.instances[0]

    worker.dispatchEvent(new MessageEvent('message', { data: {
      id: 1,
      ok: true,
      operation: 'plan',
      preview: { columns: ['id'], rows: [['1']], rowCount: -1 },
    } }))

    await expect(pending).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
  })
})

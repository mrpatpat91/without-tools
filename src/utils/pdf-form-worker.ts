export type PdfFormFieldDescriptor =
  | { index: number; name: string; kind: 'text'; value: string }
  | { index: number; name: string; kind: 'check'; checked: boolean }
  | { index: number; name: string; kind: 'choice'; options: string[]; selected: string[]; multiple: boolean; list: boolean; radio?: boolean }

export type PdfFormFieldValue =
  | { index: number; kind: 'text'; value: string }
  | { index: number; kind: 'check'; checked: boolean }
  | { index: number; kind: 'choice'; selected: string[] }

type PdfFormWorkerRequest =
  | { id: number; operation: 'load'; bytes: ArrayBuffer }
  | { id: number; operation: 'save'; values: PdfFormFieldValue[]; flatten: boolean }

type PdfFormWorkerResponse =
  | { id: number; ok: true; operation: 'load'; fields: PdfFormFieldDescriptor[]; skipped: number }
  | { id: number; ok: true; operation: 'save'; bytes: ArrayBuffer }
  | { id: number; ok: false; code: 'invalid-input' | 'parse-failed' | 'resource-limit' | 'save-failed' | 'encrypted' | 'unsupported-chars' }

export class PdfFormWorkerError extends Error {
  readonly code: string

  constructor(code: string) {
    super('The PDF form could not be processed safely.')
    this.code = code
    this.name = 'PdfFormWorkerError'
  }
}

export class PdfFormWorkerClient {
  private readonly worker: Worker
  private readonly pending = new Map<number, {
    resolve: (response: PdfFormWorkerResponse) => void
    reject: (error: unknown) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private nextId = 1
  private disposed = false

  constructor() {
    this.worker = new Worker(new URL('../workers/pdf-form.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-pdf-form-parser',
    })
    this.worker.addEventListener('message', ({ data }: MessageEvent<PdfFormWorkerResponse>) => this.receive(data))
    this.worker.addEventListener('error', (event) => {
      event.preventDefault()
      this.failFatal()
    })
    this.worker.addEventListener('messageerror', () => this.failFatal())
  }

  async load(bytes: ArrayBuffer): Promise<{ fields: PdfFormFieldDescriptor[]; skipped: number }> {
    const response = await this.send({ operation: 'load', bytes }, [bytes])
    if (!response.ok) throw new PdfFormWorkerError(response.code)
    if (response.operation !== 'load') throw new PdfFormWorkerError('worker-failed')
    return { fields: response.fields, skipped: response.skipped }
  }

  async save(values: PdfFormFieldValue[], flatten: boolean): Promise<ArrayBuffer> {
    const response = await this.send({ operation: 'save', values, flatten })
    if (!response.ok) throw new PdfFormWorkerError(response.code)
    if (response.operation !== 'save') throw new PdfFormWorkerError('worker-failed')
    return response.bytes
  }

  terminate(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker.terminate()
    this.failAll()
  }

  private send(
    request: Omit<Extract<PdfFormWorkerRequest, { operation: 'load' }>, 'id'>
      | Omit<Extract<PdfFormWorkerRequest, { operation: 'save' }>, 'id'>,
    transfers: Transferable[] = [],
  ): Promise<PdfFormWorkerResponse> {
    if (this.disposed) return Promise.reject(new PdfFormWorkerError('worker-failed'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.disposed = true
        this.worker.terminate()
        reject(new PdfFormWorkerError('timed-out'))
        this.failAll()
      }, 90_000)
      this.pending.set(id, { resolve, reject, timer })
      try { this.worker.postMessage({ ...request, id } satisfies PdfFormWorkerRequest, transfers) }
      catch {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new PdfFormWorkerError('worker-failed'))
      }
    })
  }

  private receive(response: PdfFormWorkerResponse): void {
    if (!response || typeof response !== 'object' || !Number.isSafeInteger(response.id)) {
      this.failFatal()
      return
    }
    const pending = this.pending.get(response.id)
    if (!pending) return
    this.pending.delete(response.id)
    clearTimeout(pending.timer)
    pending.resolve(response)
  }

  private failAll(): void {
    const error = new PdfFormWorkerError('worker-failed')
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private failFatal(): void {
    if (!this.disposed) {
      this.disposed = true
      this.worker.terminate()
    }
    this.failAll()
  }
}

export type { PdfFormWorkerRequest, PdfFormWorkerResponse }

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoiceLanguage } from './voice'
import { VOICE_WORKER_TIMEOUT_MS, VoiceWorkerError, transcribeVoicePcm, type VoiceWorkerPort } from './voice-worker'

class FakeVoiceWorker implements VoiceWorkerPort {
  readonly requests: unknown[] = []
  readonly transfers: Transferable[][] = []
  terminated = false
  detachOnPost = false
  private readonly listeners = new Map<string, Set<EventListener>>()

  addEventListener(type: string, listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener)
  }

  postMessage(message: unknown, transfer: Transferable[]): void {
    this.transfers.push(transfer)
    this.requests.push(this.detachOnPost ? structuredClone(message, { transfer }) : message)
  }

  terminate(): void { this.terminated = true }

  respond(message: unknown): void {
    for (const listener of this.listeners.get('message') ?? []) listener(new MessageEvent('message', { data: message }))
  }

  fail(): void {
    for (const listener of this.listeners.get('error') ?? []) listener(new Event('error'))
  }
}

afterEach(() => vi.useRealTimers())

describe('one-job voice worker client', () => {
  it('uses only Tiny, transfers the original PCM allocation without a slice, rejects stale messages, and terminates after a validated result', async () => {
    const worker = new FakeVoiceWorker()
    const pcm = new Float32Array([.25, -.25])
    const originalBuffer = pcm.buffer
    const pending = transcribeVoicePcm(pcm, 'de', { workerFactory: () => worker })
    expect(worker.requests).toEqual([{ id: 1, type: 'transcribe', model: 'tiny', language: 'de', pcm: expect.any(ArrayBuffer) }])
    expect((worker.requests[0] as { pcm: ArrayBuffer }).pcm).toBe(originalBuffer)
    expect(worker.transfers).toEqual([[originalBuffer]])
    worker.respond({ id: 99, type: 'result', result: { language: 'de', segments: [] } })
    await expect(pending).rejects.toMatchObject({ code: 'worker-failed' })
    expect(worker.terminated).toBe(true)
    expect(Array.from(pcm)).toEqual([0, 0])
  })

  it('allows only a whole PCM allocation, transfers/detaches it once, and tolerates detached cleanup', async () => {
    const worker = new FakeVoiceWorker()
    worker.detachOnPost = true
    const pcm = new Float32Array([.25, -.25])
    const originalBuffer = pcm.buffer
    const pending = transcribeVoicePcm(pcm, 'en', { workerFactory: () => worker })
    expect(worker.transfers).toEqual([[originalBuffer]])
    expect(pcm.byteLength).toBe(0)
    worker.respond({ id: 1, type: 'result', result: { language: 'en', segments: [] } })
    await expect(pending).resolves.toEqual({ language: 'en', segments: [] })
    expect(worker.terminated).toBe(true)

    const rejected = new FakeVoiceWorker()
    const backing = new Float32Array([1, .25, -.25, 1])
    await expect(transcribeVoicePcm(backing.subarray(1, 3), 'en', { workerFactory: () => rejected }))
      .rejects.toMatchObject({ code: 'invalid-input' })
    expect(rejected.requests).toEqual([])
  })

  it('accepts progress and closes the model-owning worker before resolving a real result', async () => {
    const worker = new FakeVoiceWorker()
    const progress: string[] = []
    const pending = transcribeVoicePcm(new Float32Array([.25]), 'en', {
      workerFactory: () => worker,
      onProgress: ({ stage }) => progress.push(stage),
    })
    worker.respond({ id: 1, type: 'progress', stage: 'model-download', progress: .5 })
    worker.respond({ id: 1, type: 'result', result: {
      language: 'en', segments: [{ startMs: 0, endMs: 30, text: ' hello ' }],
    } })
    await expect(pending).resolves.toEqual({ language: 'en', segments: [{ startMs: 0, endMs: 30, text: ' hello ' }] })
    expect(progress).toEqual(['model-download'])
    expect(worker.terminated).toBe(true)
  })

  it('accepts all pinned auto-detection result codes but rejects non-concrete/unknown codes and restricted request values', async () => {
    const swedishLanguage = new FakeVoiceWorker()
    const detectedSwedish = transcribeVoicePcm(new Float32Array([.25]), 'auto', { workerFactory: () => swedishLanguage })
    swedishLanguage.respond({ id: 1, type: 'result', result: { language: 'sv', segments: [] } })
    await expect(detectedSwedish).resolves.toEqual({ language: 'sv', segments: [] })

    const unknownLanguage = new FakeVoiceWorker()
    const invalidLanguage = transcribeVoicePcm(new Float32Array([.25]), 'auto', { workerFactory: () => unknownLanguage })
    unknownLanguage.respond({ id: 1, type: 'result', result: { language: 'klingon', segments: [] } })
    await expect(invalidLanguage).rejects.toMatchObject({ code: 'worker-failed' })
    expect(unknownLanguage.terminated).toBe(true)

    const autoLanguage = new FakeVoiceWorker()
    const invalidAuto = transcribeVoicePcm(new Float32Array([.25]), 'auto', { workerFactory: () => autoLanguage })
    autoLanguage.respond({ id: 1, type: 'result', result: { language: 'auto', segments: [] } })
    await expect(invalidAuto).rejects.toMatchObject({ code: 'worker-failed' })
    expect(autoLanguage.terminated).toBe(true)

    const restrictedRequest = new FakeVoiceWorker()
    await expect(transcribeVoicePcm(new Float32Array([.25]), 'sv' as VoiceLanguage, { workerFactory: () => restrictedRequest }))
      .rejects.toMatchObject({ code: 'invalid-input' })
    expect(restrictedRequest.requests).toEqual([])

    const emptyDetectedLanguage = new FakeVoiceWorker()
    const noDetection = transcribeVoicePcm(new Float32Array([.25]), 'auto', { workerFactory: () => emptyDetectedLanguage })
    emptyDetectedLanguage.respond({ id: 1, type: 'result', result: { language: '', segments: [] } })
    await expect(noDetection).resolves.toEqual({ language: '', segments: [] })
  })

  it('terminates if a progress observer throws', async () => {
    const observerFailure = new FakeVoiceWorker()
    const progressFailure = transcribeVoicePcm(new Float32Array([.25]), 'en', {
      workerFactory: () => observerFailure,
      onProgress: () => { throw new Error('UI observer failure') },
    })
    observerFailure.respond({ id: 1, type: 'progress', stage: 'runtime' })
    await expect(progressFailure).rejects.toMatchObject({ code: 'worker-failed' })
    expect(observerFailure.terminated).toBe(true)
  })

  it('terminates immediately on cancellation and never retains a detached PCM copy', async () => {
    const worker = new FakeVoiceWorker()
    const controller = new AbortController()
    const pcm = new Float32Array([.25, -.25])
    const pending = transcribeVoicePcm(pcm, 'auto', { workerFactory: () => worker, signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'aborted' } satisfies Partial<VoiceWorkerError>)
    expect(worker.terminated).toBe(true)
    expect(Array.from(pcm)).toEqual([0, 0])
  })

  it('uses the established ten-minute watchdog and rejects malformed worker output', async () => {
    vi.useFakeTimers()
    const worker = new FakeVoiceWorker()
    const pending = transcribeVoicePcm(new Float32Array([.25]), 'en', { workerFactory: () => worker })
    const expectation = expect(pending).rejects.toMatchObject({ code: 'timed-out' })
    await vi.advanceTimersByTimeAsync(VOICE_WORKER_TIMEOUT_MS)
    await expectation
    expect(worker.terminated).toBe(true)

    const malformed = new FakeVoiceWorker()
    const invalid = transcribeVoicePcm(new Float32Array([.25]), 'en', { workerFactory: () => malformed })
    malformed.respond({ id: 1, type: 'result', result: { language: 'en', segments: [{ startMs: 20, endMs: 1, text: 'bad' }] } })
    await expect(invalid).rejects.toMatchObject({ code: 'worker-failed' })
    expect(malformed.terminated).toBe(true)
  })
})

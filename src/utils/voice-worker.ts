import {
  VOICE_MAX_PCM_SAMPLES,
  isVoiceDetectedLanguage,
  isVoiceLanguage,
  type VoiceDetectedLanguage,
  type VoiceLanguage,
} from './voice'

export const VOICE_RUNTIME_PATH = '/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15'
export const VOICE_WORKER_URL = `${VOICE_RUNTIME_PATH}/voice-worker.js?v=21ce17488766f7c1`
export const VOICE_WORKER_TIMEOUT_MS = 10 * 60 * 1_000

export interface VoiceTranscriptSegment {
  startMs: number
  endMs: number
  text: string
}

export interface VoiceTranscription {
  language: VoiceDetectedLanguage | ''
  segments: VoiceTranscriptSegment[]
}

export type VoiceWorkerProgress =
  | { stage: 'runtime' | 'model-download' | 'model-init' | 'transcribing'; progress?: number }

export interface VoiceWorkerPort {
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: EventListener): void
  removeEventListener(type: 'message' | 'error' | 'messageerror', listener: EventListener): void
  postMessage(message: unknown, transfer: Transferable[]): void
  terminate(): void
}

export interface RunVoiceWorkerOptions {
  signal?: AbortSignal
  onProgress?: (progress: VoiceWorkerProgress) => void
  timeoutMs?: number
  workerFactory?: () => VoiceWorkerPort
}

export type VoiceWorkerErrorCode = 'aborted' | 'invalid-input' | 'worker-unavailable' | 'worker-failed' | 'timed-out' | 'runtime-failed'

export class VoiceWorkerError extends Error {
  readonly code: VoiceWorkerErrorCode

  constructor(code: VoiceWorkerErrorCode) {
    super(code)
    this.name = 'VoiceWorkerError'
    this.code = code
  }
}

export async function transcribeVoicePcm(
  pcm: Float32Array,
  language: VoiceLanguage,
  options: RunVoiceWorkerOptions = {},
): Promise<VoiceTranscription> {
  try {
    if (!(pcm instanceof Float32Array) || pcm.length < 1 || pcm.length > VOICE_MAX_PCM_SAMPLES || !isVoiceLanguage(language)) {
      throw new VoiceWorkerError('invalid-input')
    }
    // The worker receives this exact allocation, not a copy. A subarray would
    // otherwise transfer unrelated bytes or force a second five-minute PCM
    // allocation, so reject it before any worker or model is started.
    if (!(pcm.buffer instanceof ArrayBuffer) || pcm.byteOffset !== 0 || pcm.byteLength !== pcm.buffer.byteLength) {
      throw new VoiceWorkerError('invalid-input')
    }
    if (!finitePcm(pcm)) throw new VoiceWorkerError('invalid-input')
    if (options.signal?.aborted) throw new VoiceWorkerError('aborted')
    return await runWorker(pcm, language, options)
  } finally {
    wipePcm(pcm)
  }
}

async function runWorker(
  pcm: Float32Array,
  language: VoiceLanguage,
  options: RunVoiceWorkerOptions,
): Promise<VoiceTranscription> {
  return new Promise((resolve, reject) => {
    let worker: VoiceWorkerPort
    try {
      worker = options.workerFactory?.() ?? createVoiceWorker()
    } catch {
      wipePcm(pcm)
      reject(new VoiceWorkerError('worker-unavailable'))
      return
    }

    const id = 1
    let settled = false
    const timeoutMs = Number.isSafeInteger(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? options.timeoutMs as number
      : VOICE_WORKER_TIMEOUT_MS
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined

    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timeout !== undefined) globalThis.clearTimeout(timeout)
      options.signal?.removeEventListener('abort', handleAbort)
      worker.removeEventListener('message', handleMessage)
      worker.removeEventListener('error', handleError)
      worker.removeEventListener('messageerror', handleMessageError)
      // A worker is never reused. Termination releases the unmounted model
      // Blob/runtime heap even when an abort interrupts synchronous WASM.
      worker.terminate()
      wipePcm(pcm)
      callback()
    }
    const handleAbort = (): void => finish(() => reject(new VoiceWorkerError('aborted')))
    const handleError = (event: Event): void => {
      event.preventDefault()
      finish(() => reject(new VoiceWorkerError('worker-failed')))
    }
    const handleMessageError = (): void => finish(() => reject(new VoiceWorkerError('worker-failed')))
    const handleMessage = (event: Event): void => {
      const response = (event as MessageEvent<unknown>).data
      if (!isVoiceResponse(response) || response.id !== id) {
        finish(() => reject(new VoiceWorkerError('worker-failed')))
        return
      }
      if (response.type === 'progress') {
        try {
          options.onProgress?.({ stage: response.stage, ...(response.progress === undefined ? {} : { progress: response.progress }) })
        } catch {
          // UI observers are untrusted callbacks. A thrown progress handler
          // must still terminate this dedicated model-owning worker.
          finish(() => reject(new VoiceWorkerError('worker-failed')))
        }
        return
      }
      if (response.type === 'error') {
        finish(() => reject(new VoiceWorkerError('runtime-failed')))
        return
      }
      finish(() => resolve(response.result))
    }

    timeout = globalThis.setTimeout(() => finish(() => reject(new VoiceWorkerError('timed-out'))), timeoutMs)

    options.signal?.addEventListener('abort', handleAbort, { once: true })
    worker.addEventListener('message', handleMessage)
    worker.addEventListener('error', handleError)
    worker.addEventListener('messageerror', handleMessageError)
    // Abort can race with addEventListener. Check again before transferring a
    // five-minute PCM allocation or starting a model-owning worker job.
    if (options.signal?.aborted) {
      handleAbort()
      return
    }
    try {
      const buffer = pcm.buffer as ArrayBuffer
      worker.postMessage({ id, type: 'transcribe', model: 'tiny', language, pcm: buffer }, [buffer])
    } catch {
      finish(() => reject(new VoiceWorkerError('worker-failed')))
    }
  })
}

function createVoiceWorker(): VoiceWorkerPort {
  if (typeof Worker !== 'function' || typeof window === 'undefined') throw new VoiceWorkerError('worker-unavailable')
  const url = new URL(VOICE_WORKER_URL, window.location.origin)
  if (url.origin !== window.location.origin || url.pathname !== `${VOICE_RUNTIME_PATH}/voice-worker.js`) {
    throw new VoiceWorkerError('worker-unavailable')
  }
  return new Worker(url, { type: 'module' }) as unknown as VoiceWorkerPort
}

type VoiceWorkerResponse =
  | { id: number; type: 'progress'; stage: VoiceWorkerProgress['stage']; progress?: number }
  | { id: number; type: 'error'; error: string }
  | { id: number; type: 'result'; result: VoiceTranscription }

function isVoiceResponse(value: unknown): value is VoiceWorkerResponse {
  if (!value || typeof value !== 'object') return false
  const response = value as {
    id?: unknown
    type?: unknown
    stage?: unknown
    progress?: unknown
    error?: unknown
    result?: unknown
  }
  if (!Number.isSafeInteger(response.id)) return false
  if (response.type === 'progress') {
    return (response.stage === 'runtime' || response.stage === 'model-download' || response.stage === 'model-init' || response.stage === 'transcribing')
      && (response.progress === undefined || (typeof response.progress === 'number' && Number.isFinite(response.progress) && response.progress >= 0 && response.progress <= 1))
  }
  if (response.type === 'error') return typeof response.error === 'string' && response.error.length <= 240
  return response.type === 'result' && isVoiceTranscription(response.result)
}

function isVoiceTranscription(value: unknown): value is VoiceTranscription {
  if (!value || typeof value !== 'object') return false
  const transcription = value as { language?: unknown; segments?: unknown }
  if (typeof transcription.language !== 'string'
    || (transcription.language !== '' && !isVoiceDetectedLanguage(transcription.language))
    || !Array.isArray(transcription.segments)
    || transcription.segments.length > 3_000) return false
  let characters = 0
  return transcription.segments.every((segment) => {
    if (!segment || typeof segment !== 'object') return false
    const checked = segment as { startMs?: unknown; endMs?: unknown; text?: unknown }
    if (typeof checked.startMs !== 'number' || !Number.isFinite(checked.startMs)
      || typeof checked.endMs !== 'number' || !Number.isFinite(checked.endMs)
      || checked.startMs < 0 || checked.endMs < checked.startMs
      || checked.endMs > 5 * 60 * 1_000 || typeof checked.text !== 'string') return false
    characters += checked.text.length
    return characters <= 100_000
  })
}

function finitePcm(pcm: Float32Array): boolean {
  for (let index = 0; index < pcm.length; index += 1) {
    if (!Number.isFinite(pcm[index])) return false
  }
  return true
}

function wipePcm(pcm: Float32Array): void {
  try {
    pcm.fill(0)
  } catch {
    // A transferred ArrayBuffer has already detached from this thread.
  }
}

import createWhisperModule from './whisper.js?v=38188f21f9e2a753'

// This worker is deliberately a one-model, one-job runtime. The page creates a
// new worker for every explicit transcription action and terminates it after a
// response or cancellation. That leaves no model context resident between jobs.
const MODEL_DIRECTORY = '/without-model'
const MODEL_FILENAME = 'model.bin'
const MODEL_PATH = `${MODEL_DIRECTORY}/${MODEL_FILENAME}`
const MAX_PCM_SAMPLES = 5 * 60 * 16_000
const MAX_TRANSCRIPT_CHARACTERS = 100_000
const MAX_TRANSCRIPT_SEGMENTS = 3_000
// 100,000 UTF-8 transcript characters plus 3,000 JSON segment envelopes can
// legitimately approach half a MiB. Keep the C-string read bounded at 768 KiB
// rather than letting a missing NUL scan the whole WASM heap.
const MAX_ENCODED_RESULT_BYTES = 768 * 1024
// A fetched model/runtime response is assembled into its one fixed expected
// allocation. A browser cache may legitimately coalesce the complete known
// Tiny model into one chunk, so cap every *copy* block while rejecting any
// chunk larger than the still-expected fixed asset allocation.
const MAX_ASSET_COPY_BLOCK_BYTES = 1 * 1024 * 1024
const SUPPORTED_LANGUAGES = new Set([
  'auto', 'de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'tr', 'uk', 'ru', 'ar', 'zh', 'ja', 'ko',
])
// Keep automatic result validation separate from the intentionally smaller
// request menu. This exact frozen table is whisper.cpp v1.9.2's g_lang map:
// a model result must be one of these codes, never `auto` or a free-form code.
const DETECTED_LANGUAGE_CODES = new Set([
  'en', 'zh', 'de', 'es', 'ru', 'ko', 'fr', 'ja', 'pt', 'tr', 'pl', 'ca', 'nl', 'ar', 'sv', 'it',
  'id', 'hi', 'fi', 'vi', 'he', 'uk', 'el', 'ms', 'cs', 'ro', 'da', 'hu', 'ta', 'no', 'th', 'ur',
  'hr', 'bg', 'lt', 'la', 'mi', 'ml', 'cy', 'sk', 'te', 'fa', 'lv', 'bn', 'sr', 'az', 'sl', 'kn',
  'et', 'mk', 'br', 'eu', 'is', 'hy', 'ne', 'mn', 'bs', 'kk', 'sq', 'sw', 'gl', 'mr', 'pa', 'si',
  'km', 'sn', 'yo', 'so', 'af', 'oc', 'ka', 'be', 'tg', 'sd', 'gu', 'am', 'yi', 'lo', 'uz', 'fo',
  'ht', 'ps', 'tk', 'nn', 'mt', 'sa', 'lb', 'my', 'bo', 'tl', 'mg', 'as', 'tt', 'haw', 'ln', 'ha',
  'ba', 'jw', 'su', 'yue',
])
const LOCAL_ORIGIN = self.location.origin
const RUNTIME_DIRECTORY = '/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15'
const RUNTIME = Object.freeze({
  path: `${RUNTIME_DIRECTORY}/whisper.wasm`,
  url: `${RUNTIME_DIRECTORY}/whisper.wasm?v=64fd3131e04ec153`,
  bytes: 1_224_654,
  sha256: '64fd3131e04ec1536e500a68e5549832e58db4534c7e180d4da94605bf9d3736',
})
const MODEL = Object.freeze({
  path: `${RUNTIME_DIRECTORY}/ggml-tiny-q5_1.bin`,
  url: `${RUNTIME_DIRECTORY}/ggml-tiny-q5_1.bin?v=818710568da3ca15`,
  bytes: 32_152_673,
  sha256: '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7',
})

let modulePromise
let moduleInstance
let contextHandle = 0
let modelBlob
let busy = false

self.addEventListener('message', ({ data }) => {
  if (data?.type !== 'transcribe' || !Number.isSafeInteger(data.id)) return
  void transcribe(data)
})

async function transcribe(request) {
  const id = request.id
  if (busy) {
    postError(id, 'A transcription is already running.')
    return
  }
  busy = true
  let runtime
  let pcm
  let response
  try {
    if (request.model !== 'tiny') throw new VoiceWorkerFailure('Only the local Tiny speech model is available.')
    if (!SUPPORTED_LANGUAGES.has(request.language)) throw new VoiceWorkerFailure('The selected language is not supported.')
    if (!(request.pcm instanceof ArrayBuffer) || request.pcm.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0) {
      throw new VoiceWorkerFailure('The decoded audio buffer is invalid.')
    }

    pcm = new Float32Array(request.pcm)
    if (!pcm.length) throw new VoiceWorkerFailure('The decoded audio buffer is empty.')
    if (pcm.length > MAX_PCM_SAMPLES) throw new VoiceWorkerFailure('The decoded audio exceeds the five-minute limit.')
    if (!allFinite(pcm)) throw new VoiceWorkerFailure('The decoded audio buffer is invalid.')

    postProgress(id, 'runtime')
    runtime = await getRuntime()
    await loadModel(runtime, id)
    postProgress(id, 'transcribing')
    runtime.onProgress = (percent) => postProgress(id, 'transcribing', Math.max(0, Math.min(100, Number(percent))) / 100)
    const encoded = runTranscription(runtime, contextHandle, pcm, request.language)
    response = { id, type: 'result', result: validateResult(encoded) }
  } catch (error) {
    response = { id, type: 'error', error: publicErrorMessage(error) }
  } finally {
    // The transferred input and its temporary WASM allocation are erased before
    // reporting completion. The model filesystem mount and C++ context are
    // released here; the parent then terminates this dedicated worker.
    if (pcm) pcm.fill(0)
    if (runtime) releaseModel(runtime)
    busy = false
  }
  postMessage(response)
}

async function getRuntime() {
  if (!modulePromise) modulePromise = createVerifiedRuntime()
  moduleInstance = await modulePromise
  return moduleInstance
}

async function createVerifiedRuntime() {
  const bytes = await fetchVerifiedAsset(RUNTIME)
  try {
    // The stock Emscripten glue would fetch this file itself. Supplying the
    // instance callback makes that path unreachable: this exact same-origin
    // response is size- and SHA-256-verified before WebAssembly sees it.
    const compiled = new WebAssembly.Module(bytes)
    return await createWhisperModule({
      instantiateWasm: (imports, receiveInstance) => {
        receiveInstance(new WebAssembly.Instance(compiled, imports))
        return {}
      },
      print: () => {},
      printErr: () => {},
    })
  } finally {
    bytes.fill(0)
  }
}

async function loadModel(runtime, id) {
  postProgress(id, 'model-download', 0)
  const bytes = await fetchVerifiedModel(MODEL)
  try {
    // Blob construction copies the verified bytes for WORKERFS. Clear the
    // transient ArrayBuffer immediately; the immutable Blob is unmounted in
    // releaseModel and the dedicated worker is terminated by its caller.
    const blob = new Blob([bytes], { type: 'application/octet-stream' })
    releaseModel(runtime)
    ensureDirectory(runtime)
    runtime.FS.mount(runtime.WORKERFS, { blobs: [{ name: MODEL_FILENAME, data: blob }] }, MODEL_DIRECTORY)
    modelBlob = blob
  } finally {
    bytes.fill(0)
  }
  postProgress(id, 'model-download', 1)
  postProgress(id, 'model-init')
  contextHandle = withCString(runtime, MODEL_PATH, (pathPointer) => Number(runtime._without_whisper_init(pathPointer)))
  if (!Number.isSafeInteger(contextHandle) || contextHandle <= 0) {
    releaseModel(runtime)
    throw new VoiceWorkerFailure('The local speech model could not be initialized.')
  }
}

async function fetchVerifiedModel(model) {
  return fetchVerifiedAsset(model)
}

async function fetchVerifiedAsset(asset) {
  if (!globalThis.crypto?.subtle) throw new VoiceWorkerFailure('This browser cannot verify the local speech asset.')
  const url = localAssetURL(asset.url)
  if (url.pathname !== asset.path) throw new VoiceWorkerFailure('Only the local speech asset may be loaded.')
  const response = await fetch(url, {
    cache: 'force-cache',
    credentials: 'same-origin',
    redirect: 'error',
  })
  if (!response.ok || response.type !== 'basic') throw new VoiceWorkerFailure('The local speech asset is unavailable.')
  const responseURL = new URL(response.url)
  if (responseURL.origin !== LOCAL_ORIGIN || responseURL.pathname !== url.pathname || responseURL.search !== url.search) {
    throw new VoiceWorkerFailure('Only the exact local speech asset may be loaded.')
  }
  const bytes = await readExactAssetResponse(response, asset)
  try {
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
    if (toHex(digest) !== asset.sha256) throw new VoiceWorkerFailure('The local speech asset failed its integrity check.')
    return bytes
  } catch (error) {
    bytes.fill(0)
    throw error
  }
}

async function readExactAssetResponse(response, asset) {
  const contentLength = response.headers.get('content-length')
  if (contentLength !== null && (!/^(?:0|[1-9][0-9]*)$/.test(contentLength) || Number(contentLength) !== asset.bytes)) {
    abandonAssetResponse(response)
    throw new VoiceWorkerFailure('The local speech asset has an unexpected size.')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new VoiceWorkerFailure('The local speech asset is unavailable.')
  const bytes = new Uint8Array(asset.bytes)
  let written = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      const chunk = next.value
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > asset.bytes - written) {
        wipeAssetChunk(chunk)
        throw new VoiceWorkerFailure('The local speech asset has an unexpected size.')
      }
      copyAssetChunk(bytes, chunk, written)
      written += chunk.byteLength
      wipeAssetChunk(chunk)
    }
    if (written !== asset.bytes) throw new VoiceWorkerFailure('The local speech asset has an unexpected size.')
    return bytes
  } catch (error) {
    bytes.fill(0)
    abandonAssetReader(reader)
    throw error
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // Cancellation has already been requested for a failed reader.
    }
  }
}

function copyAssetChunk(target, chunk, offset) {
  for (let start = 0; start < chunk.byteLength; start += MAX_ASSET_COPY_BLOCK_BYTES) {
    const end = Math.min(start + MAX_ASSET_COPY_BLOCK_BYTES, chunk.byteLength)
    target.set(chunk.subarray(start, end), offset + start)
  }
}

function wipeAssetChunk(chunk) {
  try {
    if (chunk instanceof Uint8Array) chunk.fill(0)
  } catch {
    // The stream may already have detached a failed chunk.
  }
}

function abandonAssetResponse(response) {
  try {
    void response.body?.cancel().catch(() => {})
  } catch {
    // This response is rejected regardless.
  }
}

function abandonAssetReader(reader) {
  try {
    void reader.cancel().catch(() => {})
  } catch {
    // This reader is rejected regardless.
  }
}

function localAssetURL(path) {
  const url = new URL(path, LOCAL_ORIGIN)
  if (url.origin !== LOCAL_ORIGIN || !url.pathname.startsWith(`${RUNTIME_DIRECTORY}/`)) {
    throw new VoiceWorkerFailure('Only local speech assets may be loaded.')
  }
  return url
}

function releaseModel(runtime) {
  const handle = contextHandle
  contextHandle = 0
  if (handle > 0) {
    try {
      runtime._without_whisper_free(handle)
    } catch {
      // A failed runtime is still discarded when the dedicated worker exits.
    }
  }
  try {
    runtime.FS.unmount(MODEL_DIRECTORY)
  } catch {
    // No model has been mounted yet.
  }
  modelBlob = undefined
}

function ensureDirectory(runtime) {
  try {
    runtime.FS.mkdir(MODEL_DIRECTORY)
  } catch {
    // The mount directory was created by an earlier job in this worker.
  }
}

function runTranscription(runtime, handle, pcm, requestedLanguage) {
  const audioPointer = runtime._malloc(pcm.byteLength)
  if (!audioPointer) throw new VoiceWorkerFailure('The local speech runtime could not reserve audio memory.')
  const start = audioPointer / Float32Array.BYTES_PER_ELEMENT
  try {
    runtime.HEAPF32.set(pcm, start)
    return withCString(runtime, requestedLanguage, (languagePointer) => {
      const resultPointer = runtime._without_whisper_transcribe(handle, audioPointer, pcm.length, languagePointer)
      if (!resultPointer) throw new VoiceWorkerFailure('The local speech runtime returned no result.')
      return readBoundedTranscriptionResult(runtime, resultPointer)
    })
  } finally {
    runtime.HEAPF32.fill(0, start, start + pcm.length)
    runtime._free(audioPointer)
  }
}

function readBoundedTranscriptionResult(runtime, resultPointer) {
  const encoded = runtime.UTF8ToString(resultPointer, MAX_ENCODED_RESULT_BYTES + 1)
  // The bounded UTF8ToString read cannot scan beyond the ceiling. Re-encoding
  // its at-most-ceiling result makes the comparison byte-accurate for
  // multilingual text and rejects a no-NUL/truncated result at the boundary.
  if (new TextEncoder().encode(encoded).byteLength >= MAX_ENCODED_RESULT_BYTES) {
    throw new VoiceWorkerFailure('The local speech result exceeds its safe limit.')
  }
  return encoded
}

function validateResult(encoded) {
  if (typeof encoded !== 'string') {
    throw new VoiceWorkerFailure('The local speech result exceeds its safe limit.')
  }
  let result
  try {
    result = JSON.parse(encoded)
  } catch {
    throw new VoiceWorkerFailure('The local speech runtime returned an invalid result.')
  }
  if (result?.error) throw new VoiceWorkerFailure('The local speech runtime could not transcribe this audio.')
  if (!Array.isArray(result?.segments) || result.segments.length > MAX_TRANSCRIPT_SEGMENTS) {
    throw new VoiceWorkerFailure('The local speech result exceeds its safe limit.')
  }
  let characters = 0
  const segments = result.segments.map((segment) => {
    if (!segment || typeof segment.text !== 'string'
      || !Number.isFinite(segment.startMs) || !Number.isFinite(segment.endMs)
      || segment.startMs < 0 || segment.endMs < segment.startMs || segment.endMs > 5 * 60 * 1_000) {
      throw new VoiceWorkerFailure('The local speech runtime returned an invalid result.')
    }
    characters += segment.text.length
    if (characters > MAX_TRANSCRIPT_CHARACTERS) {
      throw new VoiceWorkerFailure('The local speech result exceeds its safe limit.')
    }
    return { startMs: Math.round(segment.startMs), endMs: Math.round(segment.endMs), text: segment.text }
  })
  const language = result.language === undefined ? '' : result.language
  if (typeof language !== 'string' || (language !== '' && !DETECTED_LANGUAGE_CODES.has(language))) {
    throw new VoiceWorkerFailure('The local speech runtime returned an invalid result.')
  }
  return { language, segments }
}

function withCString(runtime, value, callback) {
  const encoded = new TextEncoder().encode(`${value}\0`)
  const pointer = runtime._malloc(encoded.byteLength)
  if (!pointer) throw new VoiceWorkerFailure('The local speech runtime could not reserve text memory.')
  try {
    runtime.HEAPU8.set(encoded, pointer)
    return callback(pointer)
  } finally {
    runtime.HEAPU8.fill(0, pointer, pointer + encoded.byteLength)
    runtime._free(pointer)
  }
}

function allFinite(samples) {
  for (let index = 0; index < samples.length; index += 1) {
    if (!Number.isFinite(samples[index])) return false
  }
  return true
}

function toHex(bytes) {
  let value = ''
  for (const byte of bytes) value += byte.toString(16).padStart(2, '0')
  return value
}

function postProgress(id, stage, progress) {
  postMessage({ id, type: 'progress', stage, progress })
}

function postError(id, error) {
  postMessage({ id, type: 'error', error })
}

function publicErrorMessage(error) {
  return error instanceof VoiceWorkerFailure ? error.message : 'Local transcription could not complete.'
}

class VoiceWorkerFailure extends Error {}

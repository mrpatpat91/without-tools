import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { parseVoiceWavHeader } from './voice'

const runtimeDirectory = '../vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15'
const worker = readFileSync(new URL(`${runtimeDirectory}/voice-worker.js`, import.meta.url), 'utf8')
const glue = readFileSync(new URL(`${runtimeDirectory}/whisper.js`, import.meta.url), 'utf8')
const provenance = readFileSync(new URL(`${runtimeDirectory}/PROVENANCE.txt`, import.meta.url), 'utf8')

describe('local Whisper Tiny runtime closure', () => {
  it('ships one pinned multilingual Tiny artifact, no Base artifact, and matching provenance hashes', () => {
    const tiny = readFileSync(new URL(`${runtimeDirectory}/ggml-tiny-q5_1.bin`, import.meta.url))
    expect(hash(tiny)).toBe('818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7')
    expect(tiny.byteLength).toBe(32_152_673)
    expect(worker).toContain("request.model !== 'tiny'")
    expect(worker).toContain("ggml-tiny-q5_1.bin")
    expect(worker).not.toMatch(/ggml-base|base-q5_1|model:\s*['"]base/iu)
    expect(() => readFileSync(new URL(`${runtimeDirectory}/ggml-base-q5_1.bin`, import.meta.url))).toThrow()
    expect(provenance).toContain('5359861c739e955e79d9a303bcbc70fb988958b1')
    expect(provenance).toContain('has NOT independently\nregenerated')
  })

  it('keeps model, runtime and worker requests same-origin and has no dynamic-code or external-url closure', () => {
    expect(worker).toContain("const LOCAL_ORIGIN = self.location.origin")
    expect(worker).toContain("const RUNTIME_DIRECTORY = '/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15'")
    expect(worker).toContain("redirect: 'error'")
    expect(worker).toContain("crypto.subtle.digest('SHA-256'")
    expect(worker).toContain("responseURL.pathname !== url.pathname || responseURL.search !== url.search")
    expect(worker).toContain('instantiateWasm: (imports, receiveInstance)')
    expect(worker).toContain('new WebAssembly.Module(bytes)')
    expect(worker).toContain('const MAX_ENCODED_RESULT_BYTES = 768 * 1024')
    expect(worker).toContain('runtime.UTF8ToString(resultPointer, MAX_ENCODED_RESULT_BYTES + 1)')
    expect(worker).toContain('const DETECTED_LANGUAGE_CODES = new Set([')
    expect(worker).toContain("language !== '' && !DETECTED_LANGUAGE_CODES.has(language)")
    expect(worker).toContain('readExactAssetResponse(response, asset)')
    expect(worker).toContain('const MAX_ASSET_COPY_BLOCK_BYTES = 1 * 1024 * 1024')
    expect(worker).toContain('copyAssetChunk(bytes, chunk, written)')
    expect(worker).toContain('releaseModel(runtime)')
    expect(worker).toContain('pcm.fill(0)')
    expect(worker).not.toMatch(/https?:\/\//iu)
    const client = readFileSync(new URL('./voice-worker.ts', import.meta.url), 'utf8')
    expect(client).toContain("'/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15'")
    for (const source of [worker, glue]) {
      expect(source).not.toMatch(/\beval\s*\(/u)
      expect(source).not.toMatch(/(?:\bnew\s+)?\bFunction\s*\(/u)
      expect(source).not.toMatch(/\bimport\s*\(/u)
      expect(source).not.toMatch(/SharedArrayBuffer|\bAtomics\b|\bpthread/iu)
    }
  })

  it('executes the shipped bounded worker guards: no-NUL result reads stop at the ceiling, exact response streams reject extras, and detected language is concrete', async () => {
    const guards = workerGuards()
    const noNulCalls: number[] = []
    expect(() => guards.readBoundedTranscriptionResult({
      UTF8ToString: (_pointer: number, limit: number) => {
        noNulCalls.push(limit)
        return 'x'.repeat(768 * 1024)
      },
    }, 123)).toThrow(/safe limit/u)
    expect(noNulCalls).toEqual([768 * 1024 + 1])

    const chunk = Uint8Array.from([1, 2, 3, 4])
    const bytes = await guards.readExactAssetResponse(responseWithChunks([chunk]), { bytes: 4 })
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4])
    expect(Array.from(chunk)).toEqual([0, 0, 0, 0])
    const oversized = Uint8Array.from([1, 2, 3, 4, 5])
    await expect(guards.readExactAssetResponse(responseWithChunks([oversized]), { bytes: 4 }))
      .rejects.toThrow(/unexpected size/u)
    expect(Array.from(oversized)).toEqual([0, 0, 0, 0, 0])
    const extra = Uint8Array.from([9])
    await expect(guards.readExactAssetResponse(responseWithChunks([Uint8Array.from([1, 2, 3, 4]), extra]), { bytes: 4 }))
      .rejects.toThrow(/unexpected size/u)
    expect(Array.from(extra)).toEqual([0])

    // A browser HTTP cache is allowed to coalesce the known 30.7 MiB model
    // response into one stream chunk. The reader must still use only its
    // fixed expected allocation and bounded internal copies—not reject the
    // valid cached response or allocate an unbounded aggregate.
    const coalescedModelChunk = readFileSync(new URL(`${runtimeDirectory}/ggml-tiny-q5_1.bin`, import.meta.url))
    const coalescedModel = await guards.readExactAssetResponse(
      responseWithChunks([coalescedModelChunk]),
      { bytes: 32_152_673 },
    )
    expect(hash(coalescedModel)).toBe('818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7')
    expect(hash(coalescedModelChunk)).not.toBe('818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7')
    coalescedModel.fill(0)

    expect(guards.validateResult(JSON.stringify({ language: 'en', segments: [] }))).toEqual({ language: 'en', segments: [] })
    expect(guards.validateResult(JSON.stringify({ language: 'sv', segments: [] }))).toEqual({ language: 'sv', segments: [] })
    expect(guards.validateResult(JSON.stringify({ language: 'yue', segments: [] }))).toEqual({ language: 'yue', segments: [] })
    expect(() => guards.validateResult(JSON.stringify({ language: 'auto', segments: [] }))).toThrow(/invalid result/u)
    expect(() => guards.validateResult(JSON.stringify({ language: 'klingon', segments: [] }))).toThrow(/invalid result/u)
  })

  it('matches the immutable runtime artifacts and declared non-shared 128 MiB-to-1 GiB envelope', () => {
    const wasm = readFileSync(new URL(`${runtimeDirectory}/whisper.wasm`, import.meta.url))
    const runtime = readFileSync(new URL(`${runtimeDirectory}/whisper.js`, import.meta.url))
    expect(hash(runtime)).toBe('38188f21f9e2a753feab252d3027e27c2050e51ad6cb09a282429ab6103bbc14')
    expect(hash(wasm)).toBe('64fd3131e04ec1536e500a68e5549832e58db4534c7e180d4da94605bf9d3736')
    expect(parseMemoryLimits(wasm)).toEqual({ initialPages: 2_048, maximumPages: 16_384, shared: false })
    expect(provenance).toContain('128 MiB initial memory and a declared 1 GiB maximum')
  })

  it('keeps copied assets behind the canonical web-ready gate and verifies every shipped byte', () => {
    const sync = readFileSync(new URL('../../scripts/sync-local-assets.mjs', import.meta.url), 'utf8')
    expect(sync).toContain("if (await catalogToolIsWebReady('voice')) await copyLocalSpeechAssets()")
    expect(sync).toContain("['voice-worker.js', '21ce17488766f7c1708b3f6d363e2476defc229a395e8321aae1678063fe96f1']")
    expect(sync).toContain("['ggml-tiny-q5_1.bin', '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7']")
    expect(sync).toContain("['PROVENANCE.txt', '4cdfa1a01a85bb983af898e63ea1cd91160215dc1a92c10d0639e89aeccb4d59']")
    expect(sync).toContain("['NOTICE.txt', 'e8abca10b4317413688a0d6f415ffd5521ee70bc97705b5d815b15fb6bbfab3a']")
    expect(sync).toContain("tool?.platforms?.web === true")
    expect(sync).toContain("'whisper', 'local-speech'")
    expect(sync).toContain("'vendor', 'local-speech', 'whispercpp-v1.9.2-tiny-818710568da3ca15'")
    expect(sync).not.toContain('ggml-base-q5_1.bin')
  })

  it('keeps productive Voice canonical and requires its exact production closure', () => {
    const canonical = JSON.parse(readFileSync(new URL('../../public/tools.json', import.meta.url), 'utf8'))
    const canonicalVoice = canonical.find((tool: { id?: string }) => tool.id === 'voice')
    expect(canonicalVoice?.status).toBe('ready')
    expect(canonicalVoice?.platforms?.web).toBe(true)
    expect(canonicalVoice?.platforms?.ios).toBe(true)
    const generatedCatalog = JSON.parse(readFileSync(new URL('../generated/tools.json', import.meta.url), 'utf8'))
    expect(generatedCatalog.some((tool: { id?: string }) => tool.id === 'voice')).toBe(true)

    const audit = readFileSync(new URL('../../scripts/audit-runtime.mjs', import.meta.url), 'utf8')
    expect(audit).toContain('const voiceWebReady = catalog.some')
    expect(audit).toContain("tool.platforms?.web === true")
    expect(audit).toContain("'vendor/whisper/'")
    expect(audit).not.toContain('const voiceReady =')

    const serviceWorker = readFileSync(new URL('../sw.ts', import.meta.url), 'utf8')
    expect(serviceWorker).toContain("from './utils/local-speech-cache'")
    expect(serviceWorker).toContain('const LOCAL_SPEECH_RUNTIME_EMITTED = __WITHOUT_VOICE_WEB_READY__')
    expect(serviceWorker).toContain('self.__WB_MANIFEST.filter')
    expect(serviceWorker).toContain('!isLocalSpeechRequest')
    expect(serviceWorker).toContain('isProtectedLocalSpeechRequest')
    expect(serviceWorker).toContain('isStaleLocalSpeechRequest(url)')
    expect(serviceWorker).toContain("allowsRuntimeCacheStorage(response.headers.get('cache-control'))")
    expect(serviceWorker).toContain('background-removal|ffmpeg|whisper')
    const viteConfig = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8')
    expect(viteConfig).toContain('__WITHOUT_VOICE_WEB_READY__')
    expect(viteConfig).toContain('readVoiceWebReady()')
    expect(viteConfig).toContain("media-src 'self' blob:")

    const smoke = readFileSync(new URL('../../scripts/voice-browser-smoke.mjs', import.meta.url), 'utf8')
    expect(smoke).toContain("voice?.status !== 'ready' || voice.platforms?.web !== true || voice.platforms?.ios !== true")
    expect(smoke).toContain('const expectedRuntimeFiles = new Set([')
    expect(smoke).toContain('const emittedRuntimeFiles = new Set(')
  })

  it('carries the exact conservative Emscripten sysroot closure notices and build witness', () => {
    const expected = {
      'LICENSE-LLVM-libcxx-Apache-2.0-with-LLVM-exception.txt': '539dd7aed86e8a4f12cbdd0e6c50c189c7d74847e4fecc64ce2c6ee3a01da38b',
      'CREDITS-LLVM-libcxx.txt': '054e099bf5954c8821b880f5751d2fbf221bf43cf7c57ac1c2c5ff6263d6d9c3',
      'LICENSE-LLVM-libcxxabi-Apache-2.0-with-LLVM-exception.txt': 'e2b35be49f7284a45b7baca8fc7b3ab7440e7902392b2528a457816b5bb2a15c',
      'CREDITS-LLVM-libcxxabi.txt': 'a259fff28a51623f14917dd68f97f3af7804984087ddc1bfd8196d08ebb75b83',
      'LICENSE-LLVM-compiler-rt-Apache-2.0-with-LLVM-exception.txt': '1a8f1058753f1ba890de984e48f0242a3a5c29a6a8f2ed9fd813f36985387e8d',
      'CREDITS-LLVM-compiler-rt.txt': 'a9901f47a089da41e4690682d00ce4cedaa2baf41fedbe79beee366d43ac2461',
      'COPYRIGHT-Emscripten-musl.txt': 'b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b',
    }
    for (const [name, expectedHash] of Object.entries(expected)) {
      const content = readFileSync(new URL(`${runtimeDirectory}/licenses/${name}`, import.meta.url))
      expect(hash(content)).toBe(expectedHash)
    }
    const build = readFileSync(new URL(`${runtimeDirectory}/build/BUILD.md`, import.meta.url), 'utf8')
    expect(build).toContain('ce75e06884093bcefb86a6b8fd56a5d62a4cc245')
    expect(build).toContain('No artifact-level link map was retained to')
    expect(provenance).toContain('system/lib/libcxxabi/src/private_typeinfo.cpp')
    expect(build).toContain('These permissive notices do not create a')
  })

  it('pins the real supported bilingual WAV fixture used by the production browser smoke', () => {
    const fixture = readFileSync(new URL('../../scripts/fixtures/voice-bilingual.wav', import.meta.url))
    expect(fixture.byteLength).toBe(111_834)
    expect(hash(fixture)).toBe('02ead5f373b969721ebda8099b44b0c674e870fbe85fbe77f4b156d7bde3efac')
    expect(parseVoiceWavHeader(fixture, fixture.byteLength)).toMatchObject({
      audioFormat: 1,
      bitsPerSample: 16,
      channels: 1,
      sampleRate: 16_000,
    })
  })

  it('pins the generated compressed browser-decode fixture and keeps fixtures out of release assets', () => {
    const fixture = readFileSync(new URL('../../scripts/fixtures/voice-bilingual.m4a', import.meta.url))
    expect(fixture.byteLength).toBe(15_943)
    expect(hash(fixture)).toBe('4350ce68c95cc7a1de21dcbfd468c8be36529b458f702c0ed06674adf34146b4')
    const fixtureNotes = readFileSync(new URL('../../scripts/fixtures/voice-bilingual.txt', import.meta.url), 'utf8')
    expect(fixtureNotes).toContain('generated test fixture')
    expect(fixtureNotes).toContain('excluded from `public/`')
    expect(fixtureNotes).toMatch(/every production\s+`dist\/` build/u)
    const smoke = readFileSync(new URL('../../scripts/voice-browser-smoke.mjs', import.meta.url), 'utf8')
    expect(smoke).toContain("'voice-bilingual.m4a'")
    expect(smoke).toContain('waitForVoiceResult(output, status')
    expect(smoke).toContain('closeServer(server, serverSockets)')
    expect(smoke).toContain("response.setHeader('Connection', 'close')")
    expect(smoke).toContain("join(distRoot, 'scripts', 'fixtures')")
    expect(smoke).toContain("voice?.status !== 'ready' || voice.platforms?.web !== true || voice.platforms?.ios !== true")
    expect(smoke).toContain('1073741824')
    expect(smoke).toContain('cached same-origin asset retrieval')
  })

  it('keeps the canonical model selector absent and exercises an obsolete Base URL against the production route', () => {
    const tool = readFileSync(new URL('../tools/voice.ts', import.meta.url), 'utf8')
    const smoke = readFileSync(new URL('../../scripts/voice-browser-smoke.mjs', import.meta.url), 'utf8')
    expect(tool).not.toContain('voice-model')
    expect(tool).toContain("params.model === 'base'")
    expect(tool).toContain('voice-legacy-model-note')
    expect(tool).toContain('The Base selection from this old URL is ignored.')
    expect(tool).toContain('VOICE_TINY_MODEL')
    expect(smoke).toContain("voice.params?.some((parameter) => parameter?.name === 'model')")
    expect(smoke).toContain("search: '?model=base'")
    expect(smoke).toContain("root?.querySelector('#voice-model')")
    expect(smoke).toContain('exact Base-to-Tiny migration note')
    expect(smoke).toContain("migrationText: root?.querySelector('#voice-legacy-model-note')")
  })
})

function hash(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function parseMemoryLimits(bytes: Uint8Array): { initialPages: number; maximumPages: number; shared: boolean } {
  let cursor = 8
  while (cursor < bytes.byteLength) {
    const section = bytes[cursor]
    cursor += 1
    const size = readLeb(bytes, cursor)
    cursor = size.next
    const end = cursor + size.value
    if (end > bytes.byteLength) throw new Error('Invalid WASM section.')
    if (section === 5) {
      const count = readLeb(bytes, cursor)
      if (count.value !== 1) throw new Error('Expected one WASM memory.')
      const flags = readLeb(bytes, count.next)
      const initial = readLeb(bytes, flags.next)
      const maximum = flags.value & 1 ? readLeb(bytes, initial.next) : undefined
      if (!maximum) throw new Error('Expected a maximum memory.')
      return { initialPages: initial.value, maximumPages: maximum.value, shared: Boolean(flags.value & 2) }
    }
    cursor = end
  }
  throw new Error('WASM memory section missing.')
}

function readLeb(bytes: Uint8Array, start: number): { value: number; next: number } {
  let value = 0
  let shift = 0
  let cursor = start
  while (cursor < bytes.byteLength && shift < 35) {
    const byte = bytes[cursor]
    cursor += 1
    value |= (byte & 0x7f) << shift
    if (!(byte & 0x80)) return { value, next: cursor }
    shift += 7
  }
  throw new Error('Invalid LEB128 integer.')
}

function workerGuards(): {
  readBoundedTranscriptionResult(runtime: { UTF8ToString(pointer: number, limit: number): string }, pointer: number): string
  readExactAssetResponse(response: unknown, asset: { bytes: number }): Promise<Uint8Array>
  validateResult(encoded: string): { language: string; segments: unknown[] }
} {
  const executable = worker
    .replace(/^import createWhisperModule from .*\n/u, '')
    .concat('\nglobalThis.__voiceWorkerGuards = { readBoundedTranscriptionResult, readExactAssetResponse, validateResult }\n')
  const sandbox: Record<string, unknown> = {
    Uint8Array,
    TextEncoder,
    Error,
    Number,
    JSON,
    Promise,
    URL,
    Blob,
    self: { location: { origin: 'https://without.test' }, addEventListener: () => {} },
  }
  sandbox.globalThis = sandbox
  runInNewContext(executable, sandbox, { filename: 'voice-worker.js' })
  return sandbox.__voiceWorkerGuards as ReturnType<typeof workerGuards>
}

function responseWithChunks(chunks: Uint8Array[]): unknown {
  let index = 0
  return {
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: async () => index < chunks.length ? { done: false, value: chunks[index++] } : { done: true },
        cancel: async () => {},
        releaseLock: () => {},
      }),
    },
  }
}

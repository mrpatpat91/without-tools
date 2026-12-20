import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readAndValidateCatalog, renderLlmsText, renderWebCatalog, validateCatalog, webCatalog } from './generate-catalog-assets.mjs'
import { RESTORED_WEB_TOOL_IDS, legacyOutputError } from './legacy-runtime-policy.mjs'
import { readRouteManifest } from './route-manifest.mjs'
import { sitemapSiteUrl } from './sitemap.mjs'
import { findForbiddenDeliveredMarker, isDeliveredTextPath } from './delivered-marker-scan.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = resolve(process.argv[2] ?? join(projectRoot, 'dist'))
const canonicalCatalog = await readAndValidateCatalog()
const catalog = webCatalog(canonicalCatalog)
const routeManifest = await readRouteManifest()
const sitemapOrigin = sitemapSiteUrl()
const ocrReady = catalog.some((tool) => tool.id === 'ocr' && tool.status === 'ready')
const upscaleReady = catalog.some((tool) => tool.id === 'upscale' && tool.status === 'ready')
// `ready` alone is not enough: every optional web runtime requirement follows
// the same explicit platform gate as catalog generation and asset sync.
const voiceWebReady = catalog.some((tool) => tool.id === 'voice' && tool.status === 'ready' && tool.platforms?.web === true)
const canonicalBackground = canonicalCatalog.find((tool) => tool.id === 'background')
const upscaleRuntimeDirectory = 'vendor/onnxruntime/v1.21.0-jsep-single-thread'
const voiceRuntimeDirectory = 'vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15'
const ethicalAdsEnabled = Boolean(process.env.VITE_EA_PUBLISHER?.trim())
const textExtensions = new Set(['.css', '.html', '.js', '.json', '.mjs', '.svg', '.webmanifest', '.txt', '.md', '.xml', '.py'])
const forbiddenHosts = [
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'unpkg.com',
  'esm.sh',
  'cdn.skypack.dev',
  'staticimgly.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'use.typekit.net',
  'fonts.bunny.net',
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'connect.facebook.net',
  'facebook.com/tr',
  'bat.bing.com',
  'clarity.ms',
  'snap.licdn.com',
  'analytics.tiktok.com',
  'cloud.umami.is',
  'analytics.umami.is',
  'stats.without.tools',
  'plausible.io',
  'matomo.cloud',
  'segment.io',
  'sentry.io',
  'posthog.com',
  'mixpanel.com',
  'amplitude.com',
  'hotjar.com',
  'fullstory.com',
  'static.cloudflareinsights.com',
]
const allowedIntegrationHosts = new Map([
  ['media.ethicalads.io', new Set(['script-src', 'img-src'])],
  ['server.ethicalads.io', new Set(['connect-src'])],
])
const requiredLocalFiles = [
  'asset-manifest.json',
  'tools.json',
  'llms.txt',
  'sitemap.xml',
  'robots.txt',
  'sw.js',
  'THIRD_PARTY_LICENSES.md',
  'THIRD_PARTY_NOTICES.txt',
  'vendor/cv/PROVENANCE.txt',
  'vendor/cv/licenses/LICENSE-Noto-Sans.txt',
  'og-ai-label-de.png',
  'og-ai-label-en.png',
]
if (ocrReady) requiredLocalFiles.push(
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/PROVENANCE.txt',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/licenses/LICENSE-Tesseract-js-Apache-2.0.md',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/licenses/LICENSE-Tesseract-core-Apache-2.0.txt',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/licenses/LICENSE-traineddata-Apache-2.0.md',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/worker.min.js',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.js',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.wasm',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/deu.traineddata.gz',
  'vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/eng.traineddata.gz',
)
if (upscaleReady) requiredLocalFiles.push(
  'vendor/upscale/PROVENANCE.txt',
  'vendor/upscale/MODEL_CARD.md',
  'vendor/upscale/ONNX_RUNNER_REFERENCE.py',
  'vendor/upscale/licenses/LICENSE-AMD-RyzenAI-SESR-Apache-2.0.txt',
  'vendor/upscale/sesr_nchw_fp32.onnx',
  `${upscaleRuntimeDirectory}/PROVENANCE.txt`,
  `${upscaleRuntimeDirectory}/LICENSE.txt`,
  `${upscaleRuntimeDirectory}/THIRD_PARTY_NOTICES.txt`,
  `${upscaleRuntimeDirectory}/ort-wasm-simd.jsep.mjs`,
  `${upscaleRuntimeDirectory}/ort-wasm-simd.jsep.wasm`,
)
if (voiceWebReady) requiredLocalFiles.push(
  `${voiceRuntimeDirectory}/voice-worker.js`,
  `${voiceRuntimeDirectory}/whisper.js`,
  `${voiceRuntimeDirectory}/whisper.wasm`,
  `${voiceRuntimeDirectory}/ggml-tiny-q5_1.bin`,
  `${voiceRuntimeDirectory}/PROVENANCE.txt`,
  `${voiceRuntimeDirectory}/NOTICE.txt`,
  `${voiceRuntimeDirectory}/licenses/LICENSE-whisper.cpp.txt`,
  `${voiceRuntimeDirectory}/licenses/LICENSE-OpenAI-Whisper.txt`,
  `${voiceRuntimeDirectory}/licenses/LICENSE-Emscripten.txt`,
  `${voiceRuntimeDirectory}/licenses/LICENSE-LLVM-libcxx-Apache-2.0-with-LLVM-exception.txt`,
  `${voiceRuntimeDirectory}/licenses/CREDITS-LLVM-libcxx.txt`,
  `${voiceRuntimeDirectory}/licenses/LICENSE-LLVM-libcxxabi-Apache-2.0-with-LLVM-exception.txt`,
  `${voiceRuntimeDirectory}/licenses/CREDITS-LLVM-libcxxabi.txt`,
  `${voiceRuntimeDirectory}/licenses/LICENSE-LLVM-compiler-rt-Apache-2.0-with-LLVM-exception.txt`,
  `${voiceRuntimeDirectory}/licenses/CREDITS-LLVM-compiler-rt.txt`,
  `${voiceRuntimeDirectory}/licenses/COPYRIGHT-Emscripten-musl.txt`,
)
const requiredStaticPages = [
  'index.html',
  'de/index.html',
  'en/index.html',
  'all-tools/index.html',
  'de/alle-tools/index.html',
  'alle-tools/index.html',
  'en/all-tools/index.html',
  'impressum/index.html',
  'datenschutz/index.html',
  'pricing/index.html',
  'de/preise/index.html',
  'preise/index.html',
  'en/imprint/index.html',
  'en/privacy/index.html',
  'en/pricing/index.html',
  'muss-ich-ki-bilder-kennzeichnen/index.html',
  'do-i-need-to-label-ai-images/index.html',
  'wie-claude-wasserzeichen-funktionieren/index.html',
  'how-claude-watermarks-work/index.html',
  'ki-bilder-kennzeichnen/index.html',
]
const telemetrySignatures = [
  'navigator.sendBeacon',
  'gtag(',
  'fbq(',
  'posthog.init',
  'plausible(',
  '_paq.push',
  'analytics.track',
  'tool_used',
  'window.umami',
  'mixpanel.track',
  'Sentry.init',
  'amplitude.init',
]
const prohibitedClaims = [
  /kein(?:e|en)? tracking/i,
  /keine drittanbieter/i,
  /no third-party requests/i,
]
const requiredFooterCopy = {
  de: ethicalAdsEnabled
    ? 'Keine Uploads. Keine Konten. Keine Cookies. Werbung ist kontextbezogen und profiliert dich nicht. Keine Nutzungsanalyse.'
    : 'Keine Uploads. Keine Konten. Keine Cookies. Keine Nutzungsanalyse.',
  en: ethicalAdsEnabled
    ? 'No uploads. No accounts. No cookies. Ads are contextual and do not profile you. No usage analytics.'
    : 'No uploads. No accounts. No cookies. No usage analytics.',
}
const failures = []
const acceptedDependencyDefaults = new Set()
const acceptedIntegrations = new Set()
const deferredRuntimeMarkers = [
  'assets/avif_enc_mt',
  'assets/duckdb-',
  'assets/duckdb-browser-',
  'assets/ort-wasm-simd-threaded',
  'vendor/background-removal/',
  // The retired legacy Whisper namespace remains forbidden even after a future
  // replacement is enabled at the distinct immutable local-speech path.
  'vendor/whisper/',
  ...(upscaleReady ? [] : ['vendor/onnxruntime/']),
  ...(ocrReady ? [] : ['vendor/tesseract/']),
  ...(upscaleReady ? [] : ['vendor/upscale/']),
  ...(voiceWebReady ? [] : [`${voiceRuntimeDirectory}/`]),
]
const forbiddenBundledOnnxRuntimeManifestEntries = new Set([
  'node_modules/onnxruntime-web/dist/ort.bundle.min.mjs',
])
const forbiddenBundledOnnxRuntimeOutputMarkers = [
  'assets/ort.bundle.min-',
  'assets/ort-wasm-simd-threaded',
  'assets/ort-wasm-simd.jsep',
]
const pdfJsModificationNotice = '/*! Modified by WITHOUT. on 2026-08-17: dynamic code generation is disabled and fail-closed operator-list/image-decode safety guards are added. The upstream copyright and Apache-2.0 license notice are retained below. */'
const requiredAssetHashes = new Map()
if (ocrReady) {
  requiredAssetHashes.set('vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/worker.min.js', 'd057159e599d4eec14c1d222bd21d4931fd239a932e8496c784a5020b54a887d')
  requiredAssetHashes.set('vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.js', '48a3ee8e00924cb8c7f0cc0d099b1318fea120af56b3ee8fb3a70dd2311806c2')
  requiredAssetHashes.set('vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.wasm', '0ac16e7963cf8141a517e6e58f84e9b3669d15818ca5a11f8340ee0f9de4cf7c')
  requiredAssetHashes.set('vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/deu.traineddata.gz', '306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b')
  requiredAssetHashes.set('vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/eng.traineddata.gz', '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91')
}
if (upscaleReady) {
  requiredAssetHashes.set('vendor/upscale/sesr_nchw_fp32.onnx', '4b686864a8b17cf9aaad0d787f7b7a133c95317f408cac5204701d7291199711')
  requiredAssetHashes.set(`${upscaleRuntimeDirectory}/ort-wasm-simd.jsep.mjs`, 'b68e0a8aafdca90dbee0fbfecffb75a1386298c4386455577f22a6dfd34cb925')
  requiredAssetHashes.set(`${upscaleRuntimeDirectory}/ort-wasm-simd.jsep.wasm`, 'f553e418d78fde12ca581ef5b5254890beb293f71991af50125987e62246f06a')
}
if (voiceWebReady) {
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/voice-worker.js`, '21ce17488766f7c1708b3f6d363e2476defc229a395e8321aae1678063fe96f1')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/whisper.js`, '38188f21f9e2a753feab252d3027e27c2050e51ad6cb09a282429ab6103bbc14')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/whisper.wasm`, '64fd3131e04ec1536e500a68e5549832e58db4534c7e180d4da94605bf9d3736')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/ggml-tiny-q5_1.bin`, '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/PROVENANCE.txt`, '4cdfa1a01a85bb983af898e63ea1cd91160215dc1a92c10d0639e89aeccb4d59')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/NOTICE.txt`, 'e8abca10b4317413688a0d6f415ffd5521ee70bc97705b5d815b15fb6bbfab3a')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/LICENSE-whisper.cpp.txt`, '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/LICENSE-OpenAI-Whisper.txt`, 'b5d65a59060e68c4ff940e1eddfa6f94b2d68fdf58ed7f4dd57721c997e35e9d')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/LICENSE-Emscripten.txt`, '2fd38dc06e484cdd7a3f1e2f6577f5d53062052a2fd85131b56b89fbd673731c')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/LICENSE-LLVM-libcxx-Apache-2.0-with-LLVM-exception.txt`, '539dd7aed86e8a4f12cbdd0e6c50c189c7d74847e4fecc64ce2c6ee3a01da38b')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/CREDITS-LLVM-libcxx.txt`, '054e099bf5954c8821b880f5751d2fbf221bf43cf7c57ac1c2c5ff6263d6d9c3')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/LICENSE-LLVM-libcxxabi-Apache-2.0-with-LLVM-exception.txt`, 'e2b35be49f7284a45b7baca8fc7b3ab7440e7902392b2528a457816b5bb2a15c')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/CREDITS-LLVM-libcxxabi.txt`, 'a259fff28a51623f14917dd68f97f3af7804984087ddc1bfd8196d08ebb75b83')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/LICENSE-LLVM-compiler-rt-Apache-2.0-with-LLVM-exception.txt`, '1a8f1058753f1ba890de984e48f0242a3a5c29a6a8f2ed9fd813f36985387e8d')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/CREDITS-LLVM-compiler-rt.txt`, 'a9901f47a089da41e4690682d00ce4cedaa2baf41fedbe79beee366d43ac2461')
  requiredAssetHashes.set(`${voiceRuntimeDirectory}/licenses/COPYRIGHT-Emscripten-musl.txt`, 'b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b')
}
const allowedTesseractFiles = new Set(requiredLocalFiles.filter((file) => file.startsWith('vendor/tesseract/')))
const allowedUpscaleFiles = new Set(requiredLocalFiles.filter((file) => file.startsWith('vendor/upscale/') || file.startsWith(`${upscaleRuntimeDirectory}/`)))
const allowedVoiceFiles = new Set(requiredLocalFiles.filter((file) => file.startsWith(`${voiceRuntimeDirectory}/`)))

function normalise(path) {
  return path.split(sep).join('/')
}

function manifestFileBySourceSuffix(manifest, sourceSuffix) {
  const normalizedSuffix = normalise(sourceSuffix)
  const matches = Object.entries(manifest)
    .filter(([key, entry]) => (
      normalise(key).endsWith(normalizedSuffix)
      || (typeof entry?.src === 'string' && normalise(entry.src).endsWith(normalizedSuffix))
    ))
    .map(([, entry]) => entry?.file)
    .filter((file) => typeof file === 'string')
  return matches.length === 1 ? matches[0] : undefined
}

function extension(path) {
  const match = /(?:\.[^./]+)$/.exec(path)
  return match?.[0].toLowerCase() ?? ''
}

async function collectFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return collectFiles(path)
    return entry.isFile() ? [path] : []
  }))
  return nested.flat()
}

async function verifyUnthreadedUpscaleRuntime() {
  const runtimePath = join(distRoot, upscaleRuntimeDirectory, 'ort-wasm-simd.jsep.wasm')
  const bytes = await readFile(runtimePath)
  if (!WebAssembly.validate(bytes)) {
    failures.push('Lokale Hochskalierungs-Runtime ist kein gültiges WebAssembly-Modul.')
    return
  }
  try {
    if (wasmUsesSharedMemory(bytes)) {
      failures.push('Lokale Hochskalierungs-Runtime verwendet Shared WebAssembly Memory.')
    }
  } catch (error) {
    failures.push(`Lokale Hochskalierungs-Runtime konnte nicht auf Memory-Flags geprüft werden: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function verifyLocalVoiceRuntime() {
  const workerPath = join(distRoot, voiceRuntimeDirectory, 'voice-worker.js')
  const gluePath = join(distRoot, voiceRuntimeDirectory, 'whisper.js')
  const wasmPath = join(distRoot, voiceRuntimeDirectory, 'whisper.wasm')
  const provenancePath = join(distRoot, voiceRuntimeDirectory, 'PROVENANCE.txt')
  const [worker, glue, wasm, provenance, licensesSummary] = await Promise.all([
    readFile(workerPath, 'utf8'),
    readFile(gluePath, 'utf8'),
    readFile(wasmPath),
    readFile(provenancePath, 'utf8'),
    readFile(join(distRoot, 'THIRD_PARTY_LICENSES.md'), 'utf8'),
  ])
  for (const [label, source] of [['Voice worker', worker], ['Voice glue', glue]]) {
    if (/https?:\/\//iu.test(source)) failures.push(`${label} enthält eine externe URL.`)
    if (/\beval\s*\(/u.test(source) || /(?:\bnew\s+)?\bFunction\s*\(/u.test(source) || /\bimport\s*\(/u.test(source)) {
      failures.push(`${label} enthält dynamische Codeausführung.`)
    }
    if (/SharedArrayBuffer|\bAtomics\b|\bpthread/iu.test(source)) failures.push(`${label} enthält einen Threading-Pfad.`)
  }
  for (const marker of [
    "responseURL.pathname !== url.pathname || responseURL.search !== url.search",
    "redirect: 'error'",
    "crypto.subtle.digest('SHA-256'",
    'instantiateWasm: (imports, receiveInstance)',
    'new WebAssembly.Module(bytes)',
    'readExactAssetResponse(response, asset)',
    'MAX_ASSET_COPY_BLOCK_BYTES = 1 * 1024 * 1024',
    'MAX_ENCODED_RESULT_BYTES = 768 * 1024',
    'UTF8ToString(resultPointer, MAX_ENCODED_RESULT_BYTES + 1)',
  ]) {
    if (!worker.includes(marker)) failures.push(`Voice worker fehlt die erwartete Integritätskontrolle: ${marker}`)
  }
  if (!WebAssembly.validate(wasm)) {
    failures.push('Lokale Sprachruntime ist kein gültiges WebAssembly-Modul.')
  } else {
    try {
      const memories = wasmMemoryLimits(wasm)
      if (memories.length !== 1 || memories[0].initialPages !== 2_048 || memories[0].maximumPages !== 16_384 || memories[0].shared) {
        failures.push(`Lokale Sprachruntime hat keine erwartete ungeteilte 128-MiB-bis-1-GiB-Memory-Grenze: ${JSON.stringify(memories)}`)
      }
    } catch (error) {
      failures.push(`Lokale Sprachruntime konnte nicht auf Memory-Grenzen geprüft werden: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  for (const marker of [
    'ce75e06884093bcefb86a6b8fd56a5d62a4cc245',
    'COPYRIGHT-Emscripten-musl.txt',
    'compiler-rt',
    'copyleft source-publication obligation',
  ]) {
    if (!provenance.includes(marker)) failures.push(`Voice-Provenance fehlt die erwartete Closure-/Lizenzangabe: ${marker}`)
  }
  for (const marker of [
    'Lokale Sprachlaufzeit',
    'vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15/',
    'Produktive Same-Origin-Dateien',
    'keine Copyleft-Quellveröffentlichungspflicht',
  ]) {
    if (!licensesSummary.includes(marker)) failures.push(`THIRD_PARTY_LICENSES.md fehlt die Voice-Lizenzangabe: ${marker}`)
  }
}

function wasmUsesSharedMemory(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 97 || bytes[2] !== 115 || bytes[3] !== 109) {
    throw new Error('WebAssembly-Kopf fehlt.')
  }
  let cursor = 8
  while (cursor < bytes.length) {
    const sectionId = bytes[cursor]
    cursor += 1
    const sectionLength = readWasmLeb(bytes, cursor)
    cursor = sectionLength.next
    const sectionEnd = cursor + sectionLength.value
    if (sectionEnd > bytes.length) throw new Error('Abschnitt reicht über das Dateiende.')
    if (sectionId === 2) {
      const importCount = readWasmLeb(bytes, cursor)
      cursor = importCount.next
      for (let index = 0; index < importCount.value; index += 1) {
        cursor = skipWasmName(bytes, cursor)
        cursor = skipWasmName(bytes, cursor)
        const kind = bytes[cursor]
        cursor += 1
        if (kind === 0) cursor = readWasmLeb(bytes, cursor).next
        else if (kind === 1) cursor = skipWasmTableType(bytes, cursor)
        else if (kind === 2) {
          const limits = readWasmLimits(bytes, cursor)
          if (limits.shared) return true
          cursor = limits.next
        } else if (kind === 3) cursor = skipWasmGlobalType(bytes, cursor)
        else if (kind === 4) cursor = readWasmLeb(bytes, cursor).next
        else throw new Error('Unbekannter WebAssembly-Importtyp.')
      }
    } else if (sectionId === 5) {
      const memoryCount = readWasmLeb(bytes, cursor)
      cursor = memoryCount.next
      for (let index = 0; index < memoryCount.value; index += 1) {
        const limits = readWasmLimits(bytes, cursor)
        if (limits.shared) return true
        cursor = limits.next
      }
    }
    cursor = sectionEnd
  }
  return false
}

function wasmMemoryLimits(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 97 || bytes[2] !== 115 || bytes[3] !== 109) {
    throw new Error('WebAssembly-Kopf fehlt.')
  }
  const memories = []
  let cursor = 8
  while (cursor < bytes.length) {
    const sectionId = bytes[cursor]
    cursor += 1
    const sectionLength = readWasmLeb(bytes, cursor)
    cursor = sectionLength.next
    const sectionEnd = cursor + sectionLength.value
    if (sectionEnd > bytes.length) throw new Error('Abschnitt reicht über das Dateiende.')
    if (sectionId === 2) {
      const importCount = readWasmLeb(bytes, cursor)
      cursor = importCount.next
      for (let index = 0; index < importCount.value; index += 1) {
        cursor = skipWasmName(bytes, cursor)
        cursor = skipWasmName(bytes, cursor)
        const kind = bytes[cursor]
        cursor += 1
        if (kind === 0) cursor = readWasmLeb(bytes, cursor).next
        else if (kind === 1) cursor = skipWasmTableType(bytes, cursor)
        else if (kind === 2) {
          const limits = readWasmLimits(bytes, cursor)
          memories.push(limits)
          cursor = limits.next
        } else if (kind === 3) cursor = skipWasmGlobalType(bytes, cursor)
        else if (kind === 4) cursor = readWasmLeb(bytes, cursor).next
        else throw new Error('Unbekannter WebAssembly-Importtyp.')
      }
    } else if (sectionId === 5) {
      const memoryCount = readWasmLeb(bytes, cursor)
      cursor = memoryCount.next
      for (let index = 0; index < memoryCount.value; index += 1) {
        const limits = readWasmLimits(bytes, cursor)
        memories.push(limits)
        cursor = limits.next
      }
    }
    cursor = sectionEnd
  }
  return memories
}

function readWasmLimits(bytes, cursor) {
  const flags = readWasmLeb(bytes, cursor)
  const initial = readWasmLeb(bytes, flags.next)
  cursor = initial.next
  let maximumPages
  if (flags.value & 1) {
    const maximum = readWasmLeb(bytes, cursor)
    maximumPages = maximum.value
    cursor = maximum.next
  }
  return { initialPages: initial.value, maximumPages, shared: Boolean(flags.value & 2), next: cursor }
}

function skipWasmName(bytes, cursor) {
  const length = readWasmLeb(bytes, cursor)
  const next = length.next + length.value
  if (next > bytes.length) throw new Error('Ungültiger WebAssembly-Name.')
  return next
}

function skipWasmTableType(bytes, cursor) {
  cursor += 1
  return readWasmLimits(bytes, cursor).next
}

function skipWasmGlobalType(bytes, cursor) {
  if (cursor + 2 > bytes.length) throw new Error('Ungültiger WebAssembly-Globaltyp.')
  return cursor + 2
}

function readWasmLeb(bytes, cursor) {
  let value = 0
  let shift = 0
  for (let index = 0; index < 5; index += 1) {
    if (cursor >= bytes.length) throw new Error('Abgebrochene WebAssembly-Zahl.')
    const byte = bytes[cursor]
    cursor += 1
    value += (byte & 0x7f) * 2 ** shift
    if (!(byte & 0x80)) return { value, next: cursor }
    shift += 7
  }
  throw new Error('Zu lange WebAssembly-Zahl.')
}

async function forEachConcurrent(items, limit, operation) {
  let nextIndex = 0
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      await operation(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

function hasLocalOverride(host, file, content, allText) {
  void host
  void file
  void content
  void allText
  return false
}

function attribute(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag)
  return match?.[2] ?? ''
}

function escapeHtmlForAudit(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character])
}

function escapeRegExpForAudit(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function linkTags(content) {
  return content.match(/<link\b[^>]*>/gi) ?? []
}

function metaContent(content, attributeName, attributeValue) {
  const tags = content.match(/<meta\b[^>]*>/gi) ?? []
  const tag = tags.find((candidate) => attribute(candidate, attributeName) === attributeValue)
  return tag ? attribute(tag, 'content') : ''
}

function alternateLinks(content) {
  const links = new Map()
  for (const tag of linkTags(content)) {
    if (!attribute(tag, 'rel').split(/\s+/).includes('alternate')) continue
    const language = attribute(tag, 'hreflang').toLowerCase()
    const href = attribute(tag, 'href')
    if (language && href) links.set(language, href)
  }
  return links
}

function canonicalHost(content) {
  const canonical = linkTags(content).find((tag) => attribute(tag, 'rel').split(/\s+/).includes('canonical'))
  const href = canonical ? attribute(canonical, 'href') : ''
  if (!/^https?:\/\//i.test(href)) return ''
  try {
    return new URL(href).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function hrefPath(href) {
  try {
    return new URL(href, 'https://runtime-audit.invalid').pathname
  } catch {
    return ''
  }
}

function staticHtmlFile(path) {
  const relativePath = path.replace(/^\/+|\/+$/g, '')
  return relativePath ? `${relativePath}/index.html` : 'index.html'
}

function metaCsp(content) {
  const tags = content.match(/<meta\b[^>]*>/gi) ?? []
  const tag = tags.find((candidate) => attribute(candidate, 'http-equiv').toLowerCase() === 'content-security-policy')
  return tag ? attribute(tag, 'content') : ''
}

function inspectCsp(file, content) {
  if (metaCsp(content)) failures.push(`${file}: CSP darf nicht als abweichendes Meta-Tag eingebettet sein; der Serverheader ist maßgeblich.`)
}

let rootInfo
try {
  rootInfo = await stat(distRoot)
} catch {
  throw new Error(`Produktionsverzeichnis fehlt: ${distRoot}. Zuerst "npm run build" ausführen.`)
}
if (!rootInfo.isDirectory()) throw new Error(`Kein Verzeichnis: ${distRoot}`)

const configuredSiteUrl = process.env.SITE_URL?.trim().replace(/\/+$/, '') ?? ''
const buildManifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
if (catalog.length !== 88) failures.push(`Webkatalog enthält ${catalog.length} Werkzeuge; erwartet 88.`)
if (routeManifest.length !== 95) failures.push(`Routenmanifest enthält ${routeManifest.length} lokalisierte Paare; erwartet 95.`)
if (canonicalBackground?.platforms?.web !== true || canonicalBackground?.platforms?.ios !== true || canonicalBackground.status !== 'ready') {
  failures.push('Hintergrundentfernung ist nicht exakt Web- und iOS-bereit.')
}
if (!catalog.some((tool) => tool.id === 'background')) failures.push('Webkatalog fehlt die aktivierte Personen-Hintergrundentfernung.')
const expectedToolPages = catalog.flatMap((tool) => [
  { file: staticHtmlFile(tool.route.de), tool, locale: 'de' },
  { file: staticHtmlFile(tool.route.en), tool, locale: 'en' },
])
for (const tool of catalog) {
  const builtTool = buildManifest[`src/tools/${tool.id}.ts`]
  if (tool.status === 'ready' && !builtTool) {
    failures.push(`Gebautes Werkzeugmodul fehlt für Route ${tool.id}`)
  }
  if (tool.status !== 'ready' && builtTool && tool.id !== 'background') failures.push(`Zurückgestelltes Werkzeugmodul wurde gebaut: ${tool.id}`)
}

const files = await collectFiles(distRoot)
const relativeFiles = new Set(files.map((file) => normalise(relative(distRoot, file))))
const pdfJsWorkerFile = manifestFileBySourceSuffix(buildManifest, 'node_modules/pdfjs-dist/build/pdf.worker.mjs')
const pdfJsMainFile = manifestFileBySourceSuffix(buildManifest, 'src/utils/pdfjs.ts')
  ?? Object.values(buildManifest).find((entry) => entry?.name === 'pdfjs' && Array.isArray(entry.assets) && entry.assets.includes(pdfJsWorkerFile))?.file
const expectedPdfJsNoticeFiles = new Set([pdfJsMainFile, pdfJsWorkerFile].filter((file) => typeof file === 'string'))
if (expectedPdfJsNoticeFiles.size !== 2) failures.push('Build-Manifest muss genau einen PDF.js-Hauptchunk und einen PDF-Worker ausweisen.')
for (const file of relativeFiles) {
  if (!/\.m?js$/u.test(file)) continue
  const content = await readFile(join(distRoot, file), 'utf8')
  const count = content.split(pdfJsModificationNotice).length - 1
  const expected = expectedPdfJsNoticeFiles.has(file) ? 1 : 0
  if (count !== expected) failures.push(`${file}: PDF.js-Änderungsvermerk ${count}-mal gefunden; erwartet ${expected}.`)
  if (expected === 1) {
    const licenceMarkers = [
      '@licstart The following is the entire license notice',
      'Copyright 2024 Mozilla Foundation',
      'Licensed under the Apache License, Version 2.0',
      '@licend The above is the entire license notice',
    ]
    for (const marker of licenceMarkers) {
      const markerCount = content.split(marker).length - 1
      if (markerCount !== 1) failures.push(`${file}: PDF.js-Lizenzmarker ${JSON.stringify(marker)} ${markerCount}-mal gefunden; erwartet 1.`)
    }
  }
}
const shippedNotices = await readFile(join(distRoot, 'THIRD_PARTY_NOTICES.txt'), 'utf8')
if (!shippedNotices.includes('pdfjs-dist@5.4.149 — Modified by WITHOUT.')) {
  failures.push('THIRD_PARTY_NOTICES.txt enthält den lokalen PDF.js-Änderungsvermerk nicht.')
}
// Unfinished-work/build-placeholder policy is a delivered-text contract.
// Immutable model and WASM payloads are independently pinned by exact hashes
// and may contain coincidental ASCII byte sequences that are not rendered text.
const runtimeFiles = files.filter((file) => isDeliveredTextPath(file))
await forEachConcurrent(runtimeFiles, 8, async (absolutePath) => {
  const file = normalise(relative(distRoot, absolutePath))
  const marker = await findForbiddenDeliveredMarker(absolutePath)
  if (marker) failures.push(`${file}: ausgeliefertes Artefakt enthält den unzulässigen Marker ${marker}.`)
})
for (const file of relativeFiles) {
  const error = legacyOutputError(file)
  if (error) failures.push(error)
}
for (const tool of RESTORED_WEB_TOOL_IDS) {
  const source = `src/tools/${tool}.ts`
  const entry = buildManifest[source]
  if (entry?.src !== source || typeof entry.file !== 'string') failures.push(`Restored web tool is missing from build manifest: ${tool}`)
}
if (!Object.hasOwn(buildManifest, 'src/tools/background.ts')) failures.push('Aktivierte Hintergrund-Fassade fehlt im Build-Manifest.')
for (const entryName of forbiddenBundledOnnxRuntimeManifestEntries) {
  if (Object.hasOwn(buildManifest, entryName)) {
    failures.push(`Unzulässiger ONNX-Runtime-Einstieg wurde in den Produktionsgraph aufgenommen: ${entryName}`)
  }
}
for (const marker of forbiddenBundledOnnxRuntimeOutputMarkers) {
  const matches = [...relativeFiles].filter((file) => file.startsWith(marker))
  if (matches.length) failures.push(`Unzulässiges ONNX-Runtime-Build-Artefakt wurde ausgeliefert (${marker}): ${matches.join(', ')}`)
}
for (const [entryName, entry] of Object.entries(buildManifest)) {
  for (const output of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])].filter(Boolean)) {
    if (!relativeFiles.has(output)) failures.push(`Manifest-Asset fehlt für ${entryName}: ${output}`)
  }
}
for (const file of requiredLocalFiles) {
  if (!relativeFiles.has(file)) failures.push(`Lokales Laufzeit-Asset fehlt: ${file}`)
}
for (const [file, expectedHash] of requiredAssetHashes) {
  if (!relativeFiles.has(file)) continue
  const actualHash = createHash('sha256').update(await readFile(join(distRoot, file))).digest('hex')
  if (actualHash !== expectedHash) failures.push(`Laufzeit-Asset hat unerwarteten SHA-256-Hash (${file}): ${actualHash}`)
}
if (upscaleReady && relativeFiles.has(`${upscaleRuntimeDirectory}/ort-wasm-simd.jsep.wasm`)) {
  await verifyUnthreadedUpscaleRuntime()
}
if (voiceWebReady && relativeFiles.has(`${voiceRuntimeDirectory}/whisper.wasm`)) {
  await verifyLocalVoiceRuntime()
}
for (const file of relativeFiles) {
  if (ocrReady && file.startsWith('vendor/tesseract/') && !allowedTesseractFiles.has(file)) {
    failures.push(`Unerwartetes Tesseract-Asset wurde ausgeliefert: ${file}`)
  }
  if (upscaleReady && (file.startsWith('vendor/upscale/') || file.startsWith(`${upscaleRuntimeDirectory}/`)) && !allowedUpscaleFiles.has(file)) {
    failures.push(`Unerwartetes Hochskalierungs-Asset wurde ausgeliefert: ${file}`)
  }
  if (voiceWebReady && file.startsWith(`${voiceRuntimeDirectory}/`) && !allowedVoiceFiles.has(file)) {
    failures.push(`Unerwartetes Sprachruntime-Asset wurde ausgeliefert: ${file}`)
  }
}
for (const marker of deferredRuntimeMarkers) {
  const matches = [...relativeFiles].filter((file) => file.startsWith(marker))
  if (matches.length) failures.push(`Zurückgestellte Runtime wurde ausgeliefert (${marker}): ${matches.join(', ')}`)
}

const expectedLlms = renderLlmsText(catalog, configuredSiteUrl || 'https://without.tools')
const sourceLlmsText = await readFile(join(projectRoot, 'public', 'llms.txt'), 'utf8')
const siteConfig = JSON.parse(await readFile(join(projectRoot, 'site.config.json'), 'utf8'))
const licenseSurfaces = [
  { locale: 'en', home: 'index.html', pricing: 'pricing/index.html', pricingPath: '/pricing/' },
  { locale: 'de', home: 'de/index.html', pricing: 'de/preise/index.html', pricingPath: '/de/preise/' },
]
if (sourceLlmsText !== expectedLlms) failures.push('public/llms.txt ist gegenüber public/tools.json veraltet.')
if (relativeFiles.has('tools.json')) {
  const builtToolsText = await readFile(join(distRoot, 'tools.json'), 'utf8')
  try {
    validateCatalog(JSON.parse(builtToolsText))
  } catch (error) {
    failures.push(`tools.json im Build ist ungültig: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (builtToolsText !== renderWebCatalog(canonicalCatalog)) failures.push('tools.json im Build stimmt nicht mit dem gefilterten Web-Katalog überein.')
}
if (relativeFiles.has('llms.txt')) {
  const builtLlmsText = await readFile(join(distRoot, 'llms.txt'), 'utf8')
  if (builtLlmsText !== expectedLlms) failures.push('llms.txt im Build ist gegenüber tools.json oder SITE_URL veraltet.')
}
const expectedHashedAssetHashes = new Map([
  ['NotoSans-Regular-', ['.ttf', 'b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5']],
  ['NotoSans-Bold-', ['.ttf', 'c976e4b1b99edc88775377fcc21692ca4bfa46b6d6ca6522bfda505b28ff9d6a']],
  ['avif_dec-', ['.wasm', '5c35dde23dfd862088a49a6b8a9fe81f9f9a1a46aaa27de7efd7baa7611c4b47']],
  ['avif_enc-', ['.wasm', 'd9f2a95164362af48558d176e619becfd49dd97b50b86c679b47100860522b3d']],
  ['qpdf-', ['.wasm', 'fe0a8329471a57f9d15e9ca7cd3da67b776937a0c3bf53b48bf1b4e52a28d67a']],
  ['webp_enc-', ['.wasm', 'b6085bb6702f144e9dc6016d58d230b34a84976bf0d080b7390b4b4b137d6ab7']],
  ['webp_enc_simd-', ['.wasm', '39c279269ec1163b987b6d69749458e3d5b03b9585f58b6ca5455b76b504a305']],
  ['libheif-', ['.wasm', '615bfe847f823d008d4a5bdb3e8286029f72a0f581e120115c2d6478e3c37fb3']],
])
for (const [prefix, [extension, expectedHash]] of expectedHashedAssetHashes) {
  const matches = [...relativeFiles].filter((file) => file.startsWith(`assets/${prefix}`) && file.endsWith(extension))
  if (matches.length !== 1) {
    failures.push(`Genau ein gebautes Asset ${prefix}*${extension} erwartet; gefunden: ${matches.length}`)
    continue
  }
  const [file] = matches
  const actualHash = createHash('sha256').update(await readFile(join(distRoot, file))).digest('hex')
  if (actualHash !== expectedHash) failures.push(`${file}: SHA-256 ${actualHash}; erwartet ${expectedHash}`)
}
for (const file of requiredStaticPages) {
  if (!relativeFiles.has(file)) failures.push(`Statische Seite fehlt: ${file}`)
}

// Intentional product policy: browser agents and crawlers are welcome; robots.txt
// must never introduce bot-specific blocks, crawl delays or non-empty disallows.
if (relativeFiles.has('robots.txt')) {
  const robots = await readFile(join(distRoot, 'robots.txt'), 'utf8')
  const userAgents = [...robots.matchAll(/^\s*user-agent\s*:\s*(.*?)\s*$/gim)].map((match) => match[1])
  const disallows = [...robots.matchAll(/^\s*disallow\s*:\s*(.*?)\s*$/gim)].map((match) => match[1])
  if (!userAgents.includes('*')) failures.push('robots.txt: offene User-agent: *-Gruppe fehlt.')
  if (userAgents.some((agent) => agent !== '*')) failures.push('robots.txt: bot- oder agent-spezifische Gruppe ist nicht zulässig.')
  if (!/^\s*allow\s*:\s*\/\s*$/im.test(robots)) failures.push('robots.txt: Allow: / fehlt.')
  if (disallows.some(Boolean)) failures.push('robots.txt: nicht-leere Disallow-Regel blockiert Agenten oder Crawler.')
  if (/^\s*crawl-delay\s*:/im.test(robots)) failures.push('robots.txt: Crawl-delay ist nicht zulässig.')
  const sitemapDirectives = robots.split(/\r?\n/u).filter((line) => /^\s*sitemap\s*:/iu.test(line))
  const requiredSitemapDirective = 'Sitemap: https://without.tools/sitemap.xml'
  if (sitemapDirectives.length !== 1 || sitemapDirectives[0] !== requiredSitemapDirective) {
    failures.push(`robots.txt: erwartet genau \`${requiredSitemapDirective}\`.`)
  }
}

if (!relativeFiles.has('sitemap.xml')) {
  failures.push('sitemap.xml fehlt.')
} else {
  const sitemap = await readFile(join(distRoot, 'sitemap.xml'), 'utf8')
  const urlBlocks = sitemap.match(/<url>[\s\S]*?<\/url>/g) ?? []
  if (!/^<\?xml\s+version="1\.0"\s+encoding="UTF-8"\?>\s*<urlset\b[^>]*xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/u.test(sitemap)) {
    failures.push('sitemap.xml ist kein valides XML-Sitemap-Dokument mit xhtml-Namespace.')
  }
  if (urlBlocks.length !== routeManifest.length * 2) failures.push(`sitemap.xml enthält ${urlBlocks.length} URLs; erwartet ${routeManifest.length * 2}.`)
  const locations = urlBlocks.map((block) => block.match(/<loc>([^<]+)<\/loc>/)?.[1] ?? '')
  if (new Set(locations).size !== locations.length || locations.some((value) => !value)) failures.push('sitemap.xml enthält fehlende oder doppelte loc-Werte.')
  for (const route of routeManifest) {
    for (const locale of ['de', 'en']) {
      const location = `${sitemapOrigin}${route.paths[locale]}`
      const block = urlBlocks.find((entry) => entry.includes(`<loc>${location}</loc>`))
      if (!block) {
        failures.push(`sitemap.xml: Route fehlt: ${location}`)
        continue
      }
      for (const [language, path] of [['de', route.paths.de], ['en', route.paths.en], ['x-default', route.paths.en]]) {
        if (!block.includes(`hreflang="${language}" href="${sitemapOrigin}${path}"`)) failures.push(`sitemap.xml: ${location} hat kein korrektes hreflang=${language}.`)
      }
      if (!/<lastmod>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z<\/lastmod>/u.test(block)) failures.push(`sitemap.xml: lastmod fehlt oder ist ungültig: ${location}`)
    }
  }
  for (const route of routeManifest.slice(0, 10)) {
    for (const locale of ['de', 'en']) {
      const relativePath = route.paths[locale].replace(/^\/|\/$/g, '')
      const file = relativePath ? `${relativePath}/index.html` : 'index.html'
      if (!relativeFiles.has(file)) failures.push(`Sitemap-Stichprobe ist nicht als Preview-Seite vorhanden: ${route.paths[locale]}`)
    }
  }
  if (sitemap.includes(`${sitemapOrigin}/ki-bilder-kennzeichnen/`)) failures.push('sitemap.xml: nicht indexierbarer KI-Legacy-Alias ist enthalten.')
}

const textFiles = new Map()
await forEachConcurrent(runtimeFiles, 8, async (absolutePath) => {
  const file = normalise(relative(distRoot, absolutePath))
  if (!textExtensions.has(extension(file)) || file.endsWith('.map')) return
  const content = await readFile(absolutePath, 'utf8')
  textFiles.set(file, content)
  const error = legacyOutputError(file, content, { allowServiceWorkerEviction: true })
  if (error) failures.push(error)
})

const htmlFiles = [...textFiles.entries()].filter(([file]) => file.endsWith('.html'))
const footerInternalTargets = new Set()
for (const [file, content] of htmlFiles) {
  const footer = /<nav\b[^>]*\bclass=["']footer-links["'][^>]*>([\s\S]*?)<\/nav>/i.exec(content)?.[1]
  if (!footer) {
    failures.push(`${file}: Footer-Navigation fehlt.`)
    continue
  }
  for (const tag of footer.match(/<a\b[^>]*>/gi) ?? []) {
    const href = attribute(tag, 'href')
    if (!href) {
      failures.push(`${file}: Footer-Link ohne href.`)
      continue
    }
    if (/^https?:\/\//i.test(href)) continue
    if (!href.startsWith('/')) {
      failures.push(`${file}: Footer-Link ist nicht absolut intern oder HTTPS: ${href}`)
      continue
    }
    const path = href.replace(/[?#].*$/u, '')
    const target = path === '/' ? 'index.html' : path.endsWith('/') ? `${path.slice(1)}index.html` : path.slice(1)
    footerInternalTargets.add(path)
    if (!relativeFiles.has(target)) failures.push(`${file}: Footer-Link verweist auf kein ausgeliefertes Ziel: ${href}`)
  }
}
for (const { locale, home, pricing, pricingPath } of licenseSurfaces) {
  const policy = siteConfig.license[locale]
  if (!sourceLlmsText.includes(policy) || !sourceLlmsText.includes(`${configuredSiteUrl || 'https://without.tools'}${pricingPath}`)) {
    failures.push(`llms.txt enthält die kanonische ${locale.toUpperCase()}-Lizenzaussage oder ihren Preislink nicht.`)
  }
  for (const file of [home, pricing]) {
    const content = textFiles.get(file)
    if (!content?.includes(`<a href="${pricingPath}">${escapeHtmlForAudit(policy)}</a>`)) {
      failures.push(`${file}: kanonische ${locale.toUpperCase()}-Lizenzaussage fehlt oder verlinkt nicht auf Preise.`)
    }
  }
}
if (upscaleReady) {
  const runtime = textFiles.get(`${upscaleRuntimeDirectory}/ort-wasm-simd.jsep.mjs`)
  if (!runtime) {
    failures.push('Lokale Hochskalierungs-Runtime ist nicht als JavaScript lesbar.')
  } else {
    for (const marker of ['SharedArrayBuffer', 'Atomics', 'pthread', 'threaded']) {
      if (runtime.includes(marker)) failures.push(`Lokale Hochskalierungs-Runtime enthält den unzulässigen Marker: ${marker}`)
    }
    if (/\b(?:new\s+)?Function\s*\(/u.test(runtime)) {
      failures.push('Lokale Hochskalierungs-Runtime enthält einen dynamischen Function-Konstruktor.')
    }
  }
}
const expectedHtmlPages = expectedToolPages.length + requiredStaticPages.length
if (htmlFiles.length !== expectedHtmlPages) failures.push(`${htmlFiles.length} statische HTML-Seiten gefunden; erwartet sind genau ${expectedHtmlPages}.`)

for (const [file, content] of htmlFiles) {
  const language = /<html\b[^>]*\blang=["']en["']/i.test(content) ? 'en' : 'de'
  if (!content.includes(requiredFooterCopy[language])) failures.push(`${file}: verbindliche ${language.toUpperCase()}-Footer-Zeile fehlt.`)
  for (const script of content.match(/<script\b[^>]*>/gi) ?? []) {
    const source = attribute(script, 'src')
    if (/umami|stats\.without\.tools/i.test(source)) {
      failures.push(`${file}: Umami-/Statistik-Script gefunden: ${source}`)
    }
  }
  if (/<script\b[^>]*\bsrc=["'][^"']*ethicalads\.min\.js/i.test(content)) failures.push(`${file}: EthicalAds wird statisch statt erst nach einem Ergebnis geladen.`)
  if (/\bdata-ea-publisher\s*=/i.test(content)) failures.push(`${file}: statisches EthicalAds-Placement gefunden.`)
}

const isLegalComplete = ['name', 'street', 'zip_city', 'email'].every((field) => {
  const val = typeof siteConfig.legal?.[field] === 'string' ? siteConfig.legal[field].trim() : ''
  return val !== '' && !/^\[\[[^\]]+\]\]$/.test(val)
}) && !/^\[\[[^\]]+\]\]$/.test(typeof siteConfig.legal?.phone === 'string' ? siteConfig.legal.phone.trim() : '')

for (const file of ['impressum/index.html', 'en/imprint/index.html']) {
  const content = textFiles.get(file)
  if (!content) continue
  if (isLegalComplete) {
    if (!content.includes('data-legal-complete="true"')) failures.push(`${file}: vollständiger Rechtsdatenstatus fehlt.`)
    if (/\[\[(?:NAME|STREET|ZIP_CITY|EMAIL|PHONE)\]\]/.test(content)) failures.push(`${file}: unverarbeitete Rechtsplatzhalter gefunden.`)
    if (/Seite im Aufbau|Page under construction/.test(content)) failures.push(`${file}: Aufbauhinweis trotz vollständiger Rechtsdaten aktiv.`)
  } else {
    if (!content.includes('data-legal-complete="false"')) failures.push(`${file}: Platzhalterstatus der Rechtsdaten fehlt.`)
    if (!/\[\[(?:NAME|STREET|ZIP_CITY|EMAIL|PHONE)\]\]/.test(content)) failures.push(`${file}: zentrale Rechtsplatzhalter fehlen.`)
    if (!/Seite im Aufbau|Page under construction/.test(content)) failures.push(`${file}: dezenter Aufbauhinweis fehlt.`)
  }
}
for (const file of ['datenschutz/index.html', 'en/privacy/index.html']) {
  const content = textFiles.get(file)
  if (!content) continue
  if (isLegalComplete) {
    if (/Seite im Aufbau|Page under construction/.test(content)) failures.push(`${file}: Aufbauhinweis trotz vollständiger Rechtsdaten aktiv.`)
    if (!/Verantwortlicher|Controller/.test(content) || /\[\[(?:NAME|STREET|ZIP_CITY|EMAIL|PHONE)\]\]/.test(content)) {
      failures.push(`${file}: verantwortliche Stelle unvollständig oder Platzhalter vorhanden.`)
    }
  } else {
    if (!/Seite im Aufbau|Page under construction/.test(content)) failures.push(`${file}: dezenter Aufbauhinweis fehlt.`)
    if (!/Verantwortlicher|Controller/.test(content) || !/\[\[(?:NAME|STREET|ZIP_CITY|EMAIL|PHONE)\]\]/.test(content)) {
      failures.push(`${file}: verantwortliche Stelle aus der zentralen Rechtskonfiguration fehlt.`)
    }
  }
  if (!/keinen Analysedienst|do not load an analytics service/i.test(content) || !/kein Analytics-Ereignis|no analytics event/i.test(content)) {
    failures.push(`${file}: Aussage zur deaktivierten Nutzungsanalyse fehlt.`)
  }
  if (/stats\.without\.tools|\bumami\b|tool_used/i.test(content)) {
    failures.push(`${file}: entfernte Umami-Integration wird weiterhin beschrieben.`)
  }
  if (ethicalAdsEnabled) {
    if (!/EthicalAds|ethicalads\.io/i.test(content)) failures.push(`${file}: aktivierte Ad-Integration wird nicht im Datenschutz beschrieben.`)
  } else if (/EthicalAds|ethicalads\.io/i.test(content)) {
    failures.push(`${file}: Werbung wird beschrieben, obwohl die Ad-Integration deaktiviert ist.`)
  }
}
if (!ethicalAdsEnabled) {
  const bundled = [...textFiles.values()].join('\n')
  if (/media\.ethicalads\.io|server\.ethicalads\.io|ethicalads\.io\/privacy-policy/i.test(bundled)) {
    failures.push('Standardbuild enthält EthicalAds-Host oder Datenschutz-Link trotz deaktiviertem Publisher.')
  }
  if (htmlFiles.some(([, content]) => /<h2>Werbung<\/h2>|<h2>Advertising<\/h2>|EthicalAds/i.test(content))) {
    failures.push('Standardbuild beschreibt eine nicht aktivierte EthicalAds-Integration.')
  }
}
if (ethicalAdsEnabled) {
  const bundled = [...textFiles.values()].join('\n')
  if (!/media\.ethicalads\.io|ethicalads\.min\.js/i.test(bundled)) {
    failures.push('Werbebuild enthält keinen EthicalAds-Lader.')
  }
}

for (const { file, locale } of [
  { file: 'index.html', locale: 'en' },
  { file: 'de/index.html', locale: 'de' },
]) {
  const content = textFiles.get(file)
  if (!content) continue
  const tiles = content.match(/<a\b[^>]*class="tile(?:\s+soon)?"/gi) ?? []
  if (tiles.length !== catalog.length) failures.push(`${file}: ${tiles.length} sichtbare Werkzeugkacheln; erwartet sind ${catalog.length}.`)
  if (content.includes('data-expand-category')) failures.push(`${file}: Werkzeugkategorie wird weiterhin eingeklappt.`)
  for (const tool of catalog) {
    if (!content.includes(`href="${tool.route[locale]}"`)) failures.push(`${file}: Werkzeugkachel fehlt: ${tool.id}`)
  }
}

const resourceTags = /<(?:script|img|iframe|audio|video|source|link)\b[^>]*>/gi
const remoteResourceAttribute = /\b(?:src|href|poster|srcset)\s*=\s*["']\s*(?:https?:)?\/\//i
const remoteCss = /(?:@import\s+(?:url\()?|url\()\s*["']?\s*https?:\/\//gi

for (const [file, content] of htmlFiles) {
  inspectCsp(file, content)

  const noticesLink = (content.match(/<a\b[^>]*>/gi) ?? [])
    .some((tag) => hrefPath(attribute(tag, 'href')) === '/THIRD_PARTY_NOTICES.txt')
  if (!noticesLink) failures.push(`${file}: Link zu THIRD_PARTY_NOTICES.txt fehlt.`)

  const alternates = alternateLinks(content)
  for (const language of ['de', 'en', 'x-default']) {
    if (!alternates.has(language)) failures.push(`${file}: hreflang=${language} fehlt.`)
  }
  if (alternates.get('de') && alternates.get('de') === alternates.get('en')) {
    failures.push(`${file}: deutsche und englische hreflang-Ziele sind identisch.`)
  }

  const tags = content.match(resourceTags) ?? []
  for (const tag of tags) {
    if (!remoteResourceAttribute.test(tag)) continue
    const isNavigationMetadata = /^<link\b/i.test(tag)
      && ['canonical', 'alternate'].includes(attribute(tag, 'rel').toLowerCase())
    if (!isNavigationMetadata) failures.push(`${file}: direkt extern ladendes HTML-Element: ${tag}`)
  }
}

let staticFaqPages = 0
for (const { file, tool, locale } of expectedToolPages) {
  const content = textFiles.get(file)
  if (!content) {
    failures.push(`Statische Tool-Landingpage fehlt: ${file}`)
    continue
  }
  const expectedHeading = `<h1 class="tool-title">${escapeHtmlForAudit(tool.name[locale])}</h1>`
  if (!content.includes(expectedHeading)) failures.push(`${file}: statische H1 stimmt nicht mit dem Katalog überein.`)
  if (!content.includes('id="static-faq-title"')) failures.push(`${file}: statischer FAQ-Block fehlt.`)
  else staticFaqPages += 1
  const details = content.match(/<details\b/gi) ?? []
  if (details.length !== 3) failures.push(`${file}: ${details.length} statische FAQ-Einträge; erwartet sind 3.`)
  for (const item of tool.seo.faq[locale]) {
    const expectedMarkup = `<details><summary>${escapeHtmlForAudit(item.q)}</summary><p>${escapeHtmlForAudit(item.a)}</p></details>`
    if (!content.includes(expectedMarkup)) failures.push(`${file}: sichtbarer FAQ-Eintrag weicht vom Katalog ab: ${item.q}`)
  }

  const alternates = alternateLinks(content)
  const expectedDe = tool.route.de
  const expectedEn = tool.route.en
  if (hrefPath(alternates.get('de') ?? '') !== expectedDe) {
    failures.push(`${file}: deutsches hreflang-Ziel ist nicht ${expectedDe}`)
  }
  if (hrefPath(alternates.get('en') ?? '') !== expectedEn) {
    failures.push(`${file}: englisches hreflang-Ziel ist nicht ${expectedEn}`)
  }
  if (hrefPath(alternates.get('x-default') ?? '') !== expectedEn) {
    failures.push(`${file}: x-default-Ziel ist nicht ${expectedEn}`)
  }

  const expectedPath = tool.route[locale]
  const canonical = linkTags(content).find((tag) => attribute(tag, 'rel').split(/\s+/).includes('canonical'))
  const canonicalHref = canonical ? attribute(canonical, 'href') : ''
  if (hrefPath(canonicalHref) !== expectedPath) failures.push(`${file}: Canonical ist nicht der Katalogpfad ${expectedPath}`)
  if (configuredSiteUrl && canonicalHref !== `${configuredSiteUrl}${expectedPath}`) failures.push(`${file}: Canonical ist im Produktionsbuild nicht absolut.`)

  if (tool.status === 'ready') {
    const statusTag = (content.match(new RegExp(`<[^>]+\\bid=["']${escapeRegExpForAudit(tool.id)}-processing-status["'][^>]*>`, 'i')) ?? [])[0] ?? ''
    if (!statusTag || attribute(statusTag, 'role') !== 'status' || attribute(statusTag, 'data-state') !== 'ready' || !/\bdata-agent-status(?:\s|=|>)/i.test(statusTag)) {
      failures.push(`${file}: kanonisches Status-Element für bereit/ready fehlt.`)
    }
    const statusText = content.match(new RegExp(`<[^>]+\\bid=["']${escapeRegExpForAudit(tool.id)}-processing-status["'][^>]*>([^<]*)<`, 'i'))?.[1]?.trim()
    if (statusText !== (locale === 'en' ? 'ready' : 'bereit')) failures.push(`${file}: initialer Status ist nicht ${locale === 'en' ? 'ready' : 'bereit'}.`)
  }

  const schemaText = content.match(/<script\b(?=[^>]*type="application\/ld\+json")(?=[^>]*data-tool-schema)[^>]*>([\s\S]*?)<\/script>/i)?.[1]
  if (tool.status === 'soon') {
    if (schemaText) failures.push(`${file}: zurückgestelltes Werkzeug darf nicht als WebApplication beworben werden.`)
    if (metaContent(content, 'name', 'robots') !== 'noindex,follow') {
      failures.push(`${file}: zurückgestelltes Werkzeug ist nicht noindex,follow.`)
    }
  } else if (!schemaText) {
    failures.push(`${file}: WebApplication-/FAQPage-JSON-LD fehlt.`)
  } else {
    try {
      const schema = JSON.parse(schemaText)
      const graph = Array.isArray(schema['@graph']) ? schema['@graph'] : []
      const application = graph.find((entry) => entry['@type'] === 'WebApplication')
      const faq = graph.find((entry) => entry['@type'] === 'FAQPage')
      const expectedUrl = `${sitemapOrigin}${expectedPath}`
      if (
        !application
        || application.name !== tool.name[locale]
        || application.description !== tool.seo.description[locale]
        || application.url !== expectedUrl
        || application.operatingSystem !== 'Any'
        || !application.applicationCategory
      ) {
        failures.push(`${file}: WebApplication-Schema stimmt nicht mit dem Katalog überein.`)
      }
      if ('isAccessibleForFree' in application || 'offers' in application) {
        failures.push(`${file}: WebApplication-Schema enthält eine pauschale Gratis- oder Preisangabe.`)
      }
      const schemaFaq = Array.isArray(faq?.mainEntity)
        ? faq.mainEntity.map((entry) => ({ q: entry.name, a: entry.acceptedAnswer?.text }))
        : []
      const expectedFaq = tool.seo.faq[locale]
      if (
        schemaFaq.length !== expectedFaq.length
        || expectedFaq.some((item, index) => item.q !== schemaFaq[index]?.q || item.a !== schemaFaq[index]?.a)
      ) {
        failures.push(`${file}: FAQPage-Schema stimmt nicht wortgleich mit dem Katalog überein.`)
      }
    } catch {
      failures.push(`${file}: Tool-JSON-LD ist nicht parsebar.`)
    }
  }
}
if (staticFaqPages < expectedToolPages.length) failures.push(`Nur ${staticFaqPages} statische Tool-FAQ-Seiten gefunden; erwartet sind mindestens ${expectedToolPages.length}.`)

const aiGuideSpecs = [
  {
    file: 'muss-ich-ki-bilder-kennzeichnen/index.html',
    locale: 'de',
    h1: 'Muss ich KI-Bilder kennzeichnen?',
    path: '/muss-ich-ki-bilder-kennzeichnen/',
    alternate: '/do-i-need-to-label-ai-images/',
    tool: '/ki-kennzeichnung/',
    image: '/og-ai-label-de.png',
    h2: [
      'Wann gilt ein Bild als Deepfake?',
      'Was zählt als rein technische Bearbeitung?',
      'Was gilt für Werbung, was für künstlerische Werke?',
    ],
    faqCount: 8,
  },
  {
    file: 'do-i-need-to-label-ai-images/index.html',
    locale: 'en',
    h1: 'Do I need to label AI images?',
    path: '/do-i-need-to-label-ai-images/',
    alternate: '/muss-ich-ki-bilder-kennzeichnen/',
    tool: '/en/label-ai-images/',
    image: '/og-ai-label-en.png',
    h2: [
      'When is an image a deepfake?',
      'What counts as purely technical editing?',
      'What applies to advertising and artistic works?',
    ],
    faqCount: 4,
  },
]

for (const spec of aiGuideSpecs) {
  const content = textFiles.get(spec.file)
  if (!content) continue
  const h1Index = content.indexOf(`<h1>${spec.h1}</h1>`)
  const formIndex = content.indexOf('data-ai-guide-form')
  if (h1Index < 0) failures.push(`${spec.file}: erwartete statische H1 fehlt.`)
  if (formIndex < h1Index || formIndex - h1Index > 180) failures.push(`${spec.file}: Selbsteinschätzung steht nicht direkt unter der H1.`)
  const fieldsets = content.match(/<fieldset\b[^>]*class="ki-question"/gi) ?? []
  const radios = content.match(/<input\b(?=[^>]*type="radio")(?=[^>]*data-ai-guide-answer)[^>]*>/gi) ?? []
  if (fieldsets.length !== 3) failures.push(`${spec.file}: ${fieldsets.length} statische Fragen; erwartet sind 3.`)
  if (radios.length !== 8) failures.push(`${spec.file}: ${radios.length} statische Antworten; erwartet sind 8.`)
  if (/<input\b[^>]*type=["']file["']/i.test(content)) failures.push(`${spec.file}: Datei-Upload im Prüfpfad gefunden.`)
  const formEnd = content.indexOf('</form>', formIndex)
  const resultIndex = content.indexOf('data-ai-guide-result', formEnd)
  const ctaIndex = content.indexOf('data-ai-guide-cta', resultIndex)
  if (resultIndex < formEnd || ctaIndex < resultIndex) failures.push(`${spec.file}: Ergebnis und CTA folgen den drei Fragen nicht unmittelbar.`)
  const ctaTag = (content.slice(ctaIndex - 120, ctaIndex + 260).match(/<a\b[^>]*data-ai-guide-cta[^>]*>/i) ?? [])[0] ?? ''
  if (hrefPath(attribute(ctaTag, 'href')) !== spec.tool) failures.push(`${spec.file}: statischer CTA zeigt nicht auf ${spec.tool}`)
  for (const heading of spec.h2) {
    if (!content.includes(`<h2>${heading}</h2>`)) failures.push(`${spec.file}: H2 fehlt: ${heading}`)
  }
  const faqSection = content.match(/<section class="ai-guide-faq"[\s\S]*?<\/section>/i)?.[0] ?? ''
  const normaliseFaqText = (value) => value.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  const visibleFaq = [...faqSection.matchAll(/<article>\s*<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>\s*<\/article>/gi)]
    .map((match) => ({ question: normaliseFaqText(match[1]), answer: normaliseFaqText(match[2]) }))
  if (visibleFaq.length !== spec.faqCount) failures.push(`${spec.file}: ${visibleFaq.length} vollständige FAQ-Einträge; erwartet sind ${spec.faqCount}.`)
  const schemaText = content.match(/<script\b(?=[^>]*type="application\/ld\+json")(?=[^>]*data-ai-guide-schema)[^>]*>([\s\S]*?)<\/script>/i)?.[1]
  if (!schemaText) {
    failures.push(`${spec.file}: Article-/FAQPage-JSON-LD fehlt.`)
  } else {
    try {
      const schema = JSON.parse(schemaText)
      const graph = Array.isArray(schema['@graph']) ? schema['@graph'] : []
      const article = graph.find((entry) => entry['@type'] === 'Article')
      const faq = graph.find((entry) => entry['@type'] === 'FAQPage')
      if (!article || article.datePublished !== '2026-08-08' || article.dateModified !== '2026-08-08') {
        failures.push(`${spec.file}: Article-Schema oder Datumsfelder sind unvollständig.`)
      }
      const schemaFaq = Array.isArray(faq?.mainEntity)
        ? faq.mainEntity.map((entry) => ({
            question: normaliseFaqText(entry.name ?? ''),
            answer: normaliseFaqText(entry.acceptedAnswer?.text ?? ''),
          }))
        : []
      if (
        schemaFaq.length !== visibleFaq.length
        || visibleFaq.some((entry, index) => entry.question !== schemaFaq[index]?.question || entry.answer !== schemaFaq[index]?.answer)
      ) {
        failures.push(`${spec.file}: FAQPage-Schema stimmt nicht wortgleich mit den sichtbaren FAQ-Einträgen überein.`)
      }
      if (configuredSiteUrl) {
        if (article?.mainEntityOfPage?.['@id'] !== `${configuredSiteUrl}${spec.path}`) {
          failures.push(`${spec.file}: Article-@id ist im Produktionsbuild nicht absolut.`)
        }
        if (article?.image !== `${configuredSiteUrl}${spec.image}`) {
          failures.push(`${spec.file}: Article-Bild ist im Produktionsbuild nicht absolut.`)
        }
      }
    } catch {
      failures.push(`${spec.file}: JSON-LD ist nicht parsebar.`)
    }
  }
  const canonical = linkTags(content).find((tag) => attribute(tag, 'rel').split(/\s+/).includes('canonical'))
  const canonicalHref = canonical ? attribute(canonical, 'href') : ''
  if (hrefPath(canonicalHref) !== spec.path) failures.push(`${spec.file}: Canonical ist nicht ${spec.path}`)
  const alternates = alternateLinks(content)
  if (hrefPath(alternates.get(spec.locale) ?? '') !== spec.path || hrefPath(alternates.get(spec.locale === 'de' ? 'en' : 'de') ?? '') !== spec.alternate) {
    failures.push(`${spec.file}: hreflang-Paar der SEO-Seite ist falsch.`)
  }
  const socialImage = metaContent(content, 'property', 'og:image')
  if (hrefPath(socialImage) !== spec.image) failures.push(`${spec.file}: eigenes OG-Bild fehlt.`)
  if (configuredSiteUrl && canonicalHref !== `${configuredSiteUrl}${spec.path}`) failures.push(`${spec.file}: Canonical ist im Produktionsbuild nicht absolut.`)
  if (configuredSiteUrl && socialImage !== `${configuredSiteUrl}${spec.image}`) failures.push(`${spec.file}: OG-Bild ist im Produktionsbuild nicht absolut.`)
  if (metaContent(content, 'property', 'og:type') !== 'article') failures.push(`${spec.file}: og:type=article fehlt.`)
  if ((content.match(/<time\b[^>]*datetime="2026-08-08"/gi) ?? []).length < 3) failures.push(`${spec.file}: sichtbares Änderungs- oder Rechtsstandsdatum fehlt.`)
  for (const source of ['eur-lex.europa.eu/eli/reg/2024/1689', 'eur-lex.europa.eu/eli/reg/2026/1744', 'digital-strategy.ec.europa.eu/en/library/guidelines']) {
    if (!content.includes(source)) failures.push(`${spec.file}: Rechtsquelle oder amtlicher Hinweis fehlt: ${source}`)
  }
  if (!/Selbsteinschätzung|self-assessment/i.test(content) || !/keine Rechtsberatung|not legal advice/i.test(content)) {
    failures.push(`${spec.file}: Haftungshinweis zur Selbsteinschätzung fehlt.`)
  }
  if (/\bBald\b|\bComing soon\b/i.test(content)) failures.push(`${spec.file}: leere Bald-Werkzeuge werden beworben.`)
}

const legacyKiPage = textFiles.get('ki-bilder-kennzeichnen/index.html')
if (legacyKiPage) {
  const canonical = linkTags(legacyKiPage).find((tag) => attribute(tag, 'rel').split(/\s+/).includes('canonical'))
  if (hrefPath(canonical ? attribute(canonical, 'href') : '') !== '/ki-kennzeichnung/') failures.push('KI-Legacy-Seite verweist nicht auf den kanonischen Werkzeugpfad.')
  if (metaContent(legacyKiPage, 'name', 'robots') !== 'noindex,follow') failures.push('KI-Legacy-Seite ist nicht noindex,follow.')
}

for (const [file, content] of textFiles) {
  if (file.endsWith('.css')) {
    const matches = content.match(remoteCss) ?? []
    for (const match of matches) failures.push(`${file}: externe CSS-Ressource: ${match}`)
  }

  for (const host of forbiddenHosts) {
    if (!content.toLowerCase().includes(host)) continue
    if (hasLocalOverride(host, file, content, textFiles)) {
      acceptedDependencyDefaults.add(`${file}: ${host}`)
    } else {
      failures.push(`${file}: verbotenes externes Laufzeitziel ${host}`)
    }
  }

  for (const host of allowedIntegrationHosts.keys()) {
    if (content.toLowerCase().includes(host)) acceptedIntegrations.add(`EthicalAds (${host}, konfigurationsgesteuert)`)
  }

  for (const signature of telemetrySignatures) {
    if (content.includes(signature)) failures.push(`${file}: nicht freigegebene Telemetrie-Signatur ${signature}`)
  }
  for (const claim of prohibitedClaims) {
    if (claim.test(content)) failures.push(`${file}: verbotene Datenschutzformulierung ${claim}`)
  }
}

const serviceWorker = textFiles.get('sw.js')
if (serviceWorker) {
  if (!serviceWorker.includes('self.skipWaiting()')) {
    failures.push('sw.js: Aktivierung einer bestätigten App-Aktualisierung fehlt (skipWaiting).')
  }
  if (!serviceWorker.includes('SKIP_WAITING')) {
    failures.push('sw.js: bestätigungspflichtiger Aktualisierungspfad fehlt (SKIP_WAITING-Nachricht).')
  }
  if (serviceWorker.includes('clientsClaim')) {
    failures.push('sw.js: automatische Übernahme laufender Bearbeitungen ist nicht zulässig (clientsClaim).')
  }
}

const applicationBundles = [...textFiles.entries()]
  .filter(([file]) => /^assets\/index-[^/]+\.js$/.test(file))
  .map(([, content]) => content)
if (applicationBundles.length !== 1) {
  failures.push(`App-Bundle: genau ein Index-Bundle erwartet; gefunden: ${applicationBundles.length}.`)
} else if (/stats\.without\.tools|\bumami\b|tool_used/i.test(applicationBundles[0])) {
  failures.push('App-Bundle: entfernte Umami-/tool_used-Integration ist weiterhin enthalten.')
}

const runtimeCacheNames = new Set()
for (const content of textFiles.values()) {
  for (const match of content.matchAll(/lokal-tools-v\d+/g)) runtimeCacheNames.add(match[0])
}
if (runtimeCacheNames.size !== 1) {
  failures.push(`Werkzeug-Assets verwenden uneinheitliche Laufzeit-Caches: ${[...runtimeCacheNames].join(', ') || 'kein Cache gefunden'}.`)
}

if (failures.length > 0) {
  console.error('Laufzeit-Audit fehlgeschlagen:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
} else {
  console.log(`Laufzeit-Audit bestanden: ${htmlFiles.length} HTML-Seiten, ${textFiles.size} Text-Artefakte.`)
  const readyToolPages = expectedToolPages.filter(({ tool }) => tool.status === 'ready').length
  console.log(`${expectedToolPages.length} lokalisierte Tool-Landingpages enthalten statische H1, je drei FAQs und geprüfte hreflang-Paare; ${readyToolPages} fertige Seiten enthalten zusätzlich Bereitschaftsstatus und WebApplication-/FAQPage-Schema.`)
  console.log('tools.json, llms.txt, Sitemap-Pfade und die bewusst offene robots.txt stimmen mit dem kanonischen Katalog überein.')
  console.log('Es gibt keine direkt extern ladenden HTML-/CSS-Ressourcen, externen Fonts oder Analytics-Trackerziele.')
  console.log('Produktionsseiten laden keine Nutzungsanalyse; EthicalAds bleibt eine ergebnisgebundene, konfigurationsgesteuerte Laufzeitintegration.')
  console.log(`Interne Footer-Ziele geprüft: ${[...footerInternalTargets].sort().join(', ')}.`)
  if (acceptedIntegrations.size > 0) {
    console.log(`Bewusst zugelassene Integrationspfade: ${[...acceptedIntegrations].sort().join('; ')}.`)
  }
  if (acceptedDependencyDefaults.size > 0) {
    console.log(`Inaktive Bibliotheks-Defaults mit geprüfter lokaler Pfadüberschreibung: ${acceptedDependencyDefaults.size}.`)
  }
}

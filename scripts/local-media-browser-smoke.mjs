import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const mediaToolIds = [
  'videocompress', 'videoconvert', 'videoaudio', 'videotrim',
  'videogif', 'videomute', 'videosocial', 'audioprocess',
]
const manifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
const indexEntry = manifest['index.html']?.file
if (manifest['index.html']?.src !== 'index.html' || typeof indexEntry !== 'string' || !await isFile(join(distRoot, indexEntry))) {
  throw new Error('Production manifest has no emitted application entry.')
}
const mediaEntries = {}
for (const id of mediaToolIds) {
  const source = `src/tools/${id}.ts`
  const entry = manifest[source]
  if (entry?.src !== source || typeof entry.file !== 'string' || !await isFile(join(distRoot, entry.file))) {
    throw new Error(`Production manifest has no emitted ${id} route chunk. Build the canonically enabled site first.`)
  }
  mediaEntries[id] = entry.file
}
const legacyRouteChecks = [
  {
    path: '/en/extract-audio-from-video/',
    search: '?bitrate_kbps=192',
    selector: '#videoaudio-platform-note',
    pattern: /obsolete bitrate setting \(192 kb\/s\).*PCM WAV/iu,
  },
  {
    path: '/en/convert-trim-audio/',
    search: '?format=mp3',
    selector: '#audioprocess-platform-note',
    pattern: /obsolete MP3 format setting.*PCM WAV/iu,
  },
]
const allowedStaticPaths = new Set([
  // Each real production route primes the same-origin home shell for offline use.
  '/',
  '/local-media-smoke.html', '/local-media-smoke.js',
  '/local-media-bootstrap.js',
  '/manifest.webmanifest',
  '/manifest.en.webmanifest',
  '/asset-manifest.json',
  '/pwa-192.png',
  '/modules/local-media-policy.js', '/modules/local-media.js', '/modules/local-gif.js', '/modules/local-webm.js',
  ...legacyRouteChecks.map(({ path }) => path),
])
collectManifestPaths(manifest, 'index.html', allowedStaticPaths, new Set())
for (const id of mediaToolIds) collectManifestPaths(manifest, `src/tools/${id}.ts`, allowedStaticPaths, new Set())
const profile = await mkdtemp(join(tmpdir(), 'without-local-media-chrome-'))
const requests = []
const requestDetails = []
const modules = await compiledModules()
const server = createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
    const path = requestUrl.pathname
    requests.push(path)
    requestDetails.push({
      method: request.method ?? 'GET',
      path,
      search: requestUrl.search,
      contentLength: request.headers['content-length'],
      transferEncoding: request.headers['transfer-encoding'],
    })
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; connect-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'")
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    const legacyRoute = legacyRouteChecks.find(({ path: routePath }) => routePath === path)
    if (legacyRoute) {
      // The visible compatibility check uses the exact legacy query. The
      // production offline preparer also fetches the canonical route without
      // a query so it can cache the app shell. No other query is accepted.
      if (requestUrl.search !== '' && requestUrl.search !== legacyRoute.search) {
        return send(response, 400, 'text/plain;charset=utf-8', 'unexpected legacy query')
      }
      return send(response, 200, 'text/html;charset=utf-8', `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"><script src="/local-media-bootstrap.js"></script></head><body><div id="app"></div><script type="module" src="/${indexEntry}"></script></body></html>`)
    }
    if (requestUrl.search) return send(response, 400, 'text/plain;charset=utf-8', 'queries are forbidden')
    if (path === '/local-media-smoke.html') return send(response, 200, 'text/html;charset=utf-8', '<!doctype html><html lang="en"><head><link rel="icon" href="data:,"> <script src="/local-media-bootstrap.js"></script></head><body data-smoke="running"><div id="app"></div><button id="smoke-start" type="button">Start local media smoke</button><main id="host"></main><pre id="smoke">running</pre><script type="module" src="/local-media-smoke.js"></script></body></html>')
    if (path === '/') return send(response, 200, 'text/html;charset=utf-8', await readFile(join(distRoot, 'index.html')))
    if (path === '/local-media-bootstrap.js') return send(response, 200, 'text/javascript;charset=utf-8', `
      // Importing real production route chunks also executes their shared main
      // entry. This ephemeral harness removes only Service Worker discovery so
      // the app shell cannot register/cache unrelated files during the smoke.
      let prototype = navigator
      while (prototype) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'serviceWorker')
        if (descriptor?.configurable) delete prototype.serviceWorker
        prototype = Object.getPrototypeOf(prototype)
      }
    `)
    if (path === '/local-media-smoke.js') return send(response, 200, 'text/javascript;charset=utf-8', browserHarness(mediaEntries))
    if (modules.has(path)) return send(response, 200, 'text/javascript;charset=utf-8', modules.get(path))
    const productionFile = safeDistPath(path)
    if (productionFile && allowedStaticPaths.has(path) && await isFile(productionFile)) return send(response, 200, mimeType(productionFile), await readFile(productionFile))
    return send(response, 404, 'text/plain;charset=utf-8', 'not found')
  } catch (error) {
    return send(response, 500, 'text/plain;charset=utf-8', error instanceof Error ? error.stack || error.message : String(error))
  }
})

try {
  await new Promise((resolveListen, rejectListen) => { server.once('error', rejectListen); server.listen(0, '127.0.0.1', resolveListen) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not resolve local-media browser smoke port.')
  const origin = `http://127.0.0.1:${address.port}`
  const result = await runBrowser(
    process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ['--headless=new', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'],
    origin,
    `${origin}/local-media-smoke.html`,
    180_000,
  )
  if (result.status !== 'ok') throw new Error(`Local media browser smoke failed: ${result.text}\n${result.diagnostics}`)
  if (result.runtimeExceptions.length) throw new Error(`Local media browser smoke observed uncaught runtime exceptions: ${result.runtimeExceptions.join('\n')}`)
  if (result.externalRequests.length) throw new Error(`Local media browser smoke made external requests: ${result.externalRequests.join('\n')}`)
  if (result.cspViolations.length) throw new Error(`Local media browser smoke triggered CSP violations: ${result.cspViolations.join('\n')}`)
  if (result.httpErrors.length) throw new Error(`Local media browser smoke received an HTTP error: ${JSON.stringify(result.httpErrors)}`)
  const unexpectedMethods = requestDetails.filter(({ method }) => method !== 'GET' && method !== 'HEAD')
  if (unexpectedMethods.length) throw new Error(`Local media browser smoke made a body-capable same-origin request: ${JSON.stringify(unexpectedMethods)}`)
  for (const legacyRoute of legacyRouteChecks) {
    if (!requestDetails.some(({ path, search }) => path === legacyRoute.path && search === legacyRoute.search)) {
      throw new Error(`Browser never exercised the production legacy route ${legacyRoute.path}${legacyRoute.search}.`)
    }
    const legacyUrl = `${origin}${legacyRoute.path}${legacyRoute.search}`
    const legacyRequests = result.sameOriginRequests.filter(({ url }) => url === legacyUrl)
    if (legacyRequests.length !== 1 || legacyRequests[0]?.type !== 'Document') {
      throw new Error(`Expected exactly one document-only request to ${legacyUrl}, observed ${JSON.stringify(legacyRequests)}.`)
    }
    const canonicalUrl = `${origin}${legacyRoute.path}`
    const canonicalRequests = result.sameOriginRequests.filter(({ url }) => url === canonicalUrl)
    if (canonicalRequests.length !== 1 || canonicalRequests[0]?.type !== 'Fetch') {
      throw new Error(`The canonical ${legacyRoute.path} request must be exactly one offline-shell Fetch: ${JSON.stringify(canonicalRequests)}.`)
    }
  }
  const harnessDocuments = result.sameOriginRequests.filter(({ type, url: requestedUrl }) => type === 'Document' && requestedUrl === `${origin}/local-media-smoke.html`)
  if (harnessDocuments.length !== 1) throw new Error(`Expected exactly one harness document navigation, observed ${JSON.stringify(harnessDocuments)}.`)
  const requestsWithPayloadChannels = requestDetails.filter(({ path, search, contentLength, transferEncoding }) => {
    const expectedLegacyNavigation = legacyRouteChecks.some((route) => route.path === path && route.search === search)
    return (!expectedLegacyNavigation && search) || contentLength !== undefined || transferEncoding !== undefined
  })
  if (requestsWithPayloadChannels.length) throw new Error(`Local media browser smoke used a query or request-body channel: ${JSON.stringify(requestsWithPayloadChannels)}`)
  const unexpectedPaths = requestDetails.filter(({ path }) => !allowedStaticPaths.has(path))
  if (unexpectedPaths.length) throw new Error(`Local media browser smoke made an unexpected same-origin request: ${JSON.stringify(unexpectedPaths)}`)
  for (const [id, file] of Object.entries(mediaEntries)) {
    if (!requests.includes(`/${file}`)) throw new Error(`Browser never loaded the emitted ${id} route chunk: ${file}`)
  }
  console.log('Local media production-bundle browser smoke passed from a trusted click without an autoplay-policy bypass: real legacy bitrate/format query URLs reached visible migration notes through the emitted app entry; all eight emitted route chunks mounted and produced verified local results; final recorder chunks, decoded A/V trim, retained/non-silent and fail-closed ambiguous trackless audio cases, packet-identical lossless WebM mute without MediaRecorder plus malformed-WebM rejection, repeated WAV/normalisation, cancellation/replacement/dispose cleanup, bounded rendered GIF and standards GIF LZW decoding passed under self-only CSP with only allowlisted static GET/HEAD requests.')
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(profile, { recursive: true, force: true })
}

async function compiledModules() {
  const policy = await compile('src/utils/local-media-policy.ts')
  const media = rewrite(await compile('src/utils/local-media.ts'), {
    './local-media-policy': '/modules/local-media-policy.js',
  })
  const gif = rewrite(await compile('src/utils/local-gif.ts'), {
    './local-media-policy': '/modules/local-media-policy.js',
    './local-media': '/modules/local-media.js',
  })
  const webm = rewrite(await compile('src/utils/local-webm.ts'), {
    './local-media-policy': '/modules/local-media-policy.js',
  })
  return new Map([
    ['/modules/local-media-policy.js', policy],
    ['/modules/local-media.js', media],
    ['/modules/local-gif.js', gif],
    ['/modules/local-webm.js', webm],
  ])
}

async function compile(relative) {
  const source = await readFile(join(projectRoot, relative), 'utf8')
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
    fileName: relative,
  }).outputText
}

function rewrite(source, replacements) {
  let output = source
  for (const [from, to] of Object.entries(replacements)) {
    output = output.replaceAll(`from '${from}'`, `from '${to}'`).replaceAll(`from "${from}"`, `from "${to}"`)
  }
  return output
}

function browserHarness(entries) {
  return `
import {
  WAV_HEADER_BYTES,
  assertWavDataBytes,
  awaitLocalMediaAction,
  loadLocalVideo,
  localMediaStalled,
  observeLocalWavSourceTime,
  renderLocalVideo,
  renderLocalWav,
  resolveLocalSourceAudioCapture,
  validateLocalWavPlaybackTime,
  validateLocalPcmLayout,
  verifyLocalVideoResult,
  verifyLocalWavResult,
} from '/modules/local-media.js'
import { LOCAL_AUDIO_MAX_OUTPUT_BYTES, LOCAL_VIDEO_MAX_INPUT_BYTES } from '/modules/local-media-policy.js'
import { GifWriter, finishGifBlob, inspectGif, renderLocalGif, verifyLocalGifResult } from '/modules/local-gif.js'
import { inspectWebmVideoPackets, stripWebmAudioLosslessly, webmVideoPacketsEqual } from '/modules/local-webm.js'
import { mount as mountCompress } from ${JSON.stringify(`/${entries.videocompress}`)}
import { mount as mountConvert } from ${JSON.stringify(`/${entries.videoconvert}`)}
import { mount as mountVideoAudio } from ${JSON.stringify(`/${entries.videoaudio}`)}
import { mount as mountTrim } from ${JSON.stringify(`/${entries.videotrim}`)}
import { mount as mountGif } from ${JSON.stringify(`/${entries.videogif}`)}
import { mount as mountMute } from ${JSON.stringify(`/${entries.videomute}`)}
import { mount as mountSocial } from ${JSON.stringify(`/${entries.videosocial}`)}
import { mount as mountAudioProcess } from ${JSON.stringify(`/${entries.audioprocess}`)}

const host = document.querySelector('#host')
const smoke = document.querySelector('#smoke')
const unexpectedGlobalErrors = []
window.addEventListener('error', (event) => unexpectedGlobalErrors.push(event.error || event.message || 'window error'))
window.addEventListener('unhandledrejection', (event) => { unexpectedGlobalErrors.push(event.reason || 'unhandled rejection'); event.preventDefault() })
let currentPhase = 'entered'
const phase = (value) => { currentPhase = value; smoke.textContent = value }
phase('entered')
try {
  await new Promise((resolve) => document.querySelector('#smoke-start').addEventListener('click', resolve, { once: true }))
  document.querySelector('#smoke-start').remove()
  phase('trusted-start')
  const required = [HTMLCanvasElement.prototype.captureStream, HTMLVideoElement.prototype.requestVideoFrameCallback, HTMLMediaElement.prototype.captureStream, window.MediaRecorder, window.AudioContext, window.ImageDecoder]
  if (required.some((item) => !item)) throw new Error('Chrome lacks a required local-media browser capability.')
  if (!MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')) throw new Error('Chrome lacks the test WebM A/V recorder profile.')
  phase('capabilities-ready')

  // GIF has its own complete capability contract. Prove the emitted route is
  // still selectable without the MediaRecorder/media-capture path used by
  // MP4/WebM processors.
  const mediaRecorderDescriptor = Object.getOwnPropertyDescriptor(window, 'MediaRecorder')
  const mediaCaptureDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'captureStream')
  const gifCapabilityRoot = document.createElement('section')
  host.appendChild(gifCapabilityRoot)
  let unmountGifCapability
  try {
    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: undefined })
    Object.defineProperty(HTMLMediaElement.prototype, 'captureStream', { configurable: true, value: undefined })
    unmountGifCapability = mountGif({ root: gifCapabilityRoot, route: {}, locale: 'en', params: {} })
    const gifCapabilityInput = gifCapabilityRoot.querySelector('#videogif-file')
    if (!gifCapabilityInput || gifCapabilityInput.disabled) throw new Error('GIF was incorrectly disabled without MediaRecorder/media captureStream.')
  } finally {
    unmountGifCapability?.()
    gifCapabilityRoot.remove()
    if (mediaRecorderDescriptor) Object.defineProperty(window, 'MediaRecorder', mediaRecorderDescriptor)
    else delete window.MediaRecorder
    if (mediaCaptureDescriptor) Object.defineProperty(HTMLMediaElement.prototype, 'captureStream', mediaCaptureDescriptor)
    else delete HTMLMediaElement.prototype.captureStream
  }
  phase('gif-independent-capability-verified')

  const sourceBlob = await makeVideoFixture('audible')
  const sourcePacketSummary = await inspectWebmVideoPackets(sourceBlob)
  if (!sourcePacketSummary.unknownSegment || sourcePacketSummary.unknownClusters < 1) throw new Error('The real MediaRecorder fixture did not exercise unknown-sized WebM Segment and Cluster parsing.')
  let malformedWebmRejected = false
  try { await stripWebmAudioLosslessly(sourceBlob.slice(0, sourceBlob.size - 1)) } catch { malformedWebmRejected = true }
  if (!malformedWebmRejected) throw new Error('The browser lossless-mute parser did not fail closed for a truncated WebM fixture.')
  phase('audible-source-ready-' + sourceBlob.type + '-' + sourceBlob.size + '-' + Array.from(new Uint8Array(await sourceBlob.slice(0, 8).arrayBuffer())).join(','))
  const source = await loadVideo(sourceBlob, 'source-audio.webm')
  phase('source-loaded-' + source.element.duration + '-' + source.element.videoWidth + 'x' + source.element.videoHeight)

  const setupTracks = []
  const nativeMediaCapture = HTMLMediaElement.prototype.captureStream
  const nativeCanvasCapture = HTMLCanvasElement.prototype.captureStream
  const delayedAudioContext = new AudioContext({ sampleRate: 48000 })
  const delayedTrack = delayedAudioContext.createMediaStreamDestination().stream.getAudioTracks()[0]
  const delayedStream = new MediaStream([delayedTrack])
  Object.defineProperty(delayedStream, 'getAudioTracks', { configurable: true, value: () => [] })
  let delayedCaptureStarted = false
  HTMLMediaElement.prototype.captureStream = function () { delayedCaptureStarted = true; setupTracks.push(...delayedStream.getTracks()); return delayedStream }
  HTMLCanvasElement.prototype.captureStream = function (...args) { const stream = nativeCanvasCapture.apply(this, args); setupTracks.push(...stream.getTracks()); return stream }
  try {
    const setupAbort = new AbortController()
    const setupPending = renderLocalVideo(source.element, {
      start: 0, end: 1.2, outputWidth: 160, outputHeight: 90, includeAudio: true, preferredExtension: '.webm', signal: setupAbort.signal,
    })
    await waitFor(() => delayedCaptureStarted, 'Include-audio setup never reached delayed track discovery.')
    setupAbort.abort()
    await rejectsAbort(setupPending, 'Delayed audio-track discovery cancellation did not reject.')
    await sleep(80)
    if (!setupTracks.length || setupTracks.some((track) => track.readyState !== 'ended')) throw new Error('Cancelled audio warm-up retained a captured setup track.')
  } finally {
    HTMLMediaElement.prototype.captureStream = nativeMediaCapture
    HTMLCanvasElement.prototype.captureStream = nativeCanvasCapture
    delayedStream.getTracks().forEach((track) => track.stop())
    await delayedAudioContext.close().catch(() => undefined)
  }
  phase('audio-warmup-cancel-clean')

  const short = await renderLocalVideo(source.element, {
    start: .4, end: .9, outputWidth: 160, outputHeight: 90, includeAudio: true, preferredExtension: '.webm',
  })
  if (short.blob.size < 256 || !short.sourceAudioPresent || !short.includesAudio) throw new Error('Short A/V render discarded its final recorder chunk or source audio.')
  const shortVerified = await verifyLocalVideoResult(short.blob, { width: 160, height: 90, expectedDuration: .5, audio: true })
  if (shortVerified.audioTracks !== 1 || await decodedRms(short.blob) < .004) throw new Error('Requested local output did not retain a non-silent audio track.')
  phase('short-av-verified')

  const sourceFrame = await colourAt(source.element, .5)
  const trimmed = await renderLocalVideo(source.element, {
    start: .5, end: 1.0, outputWidth: 128, outputHeight: 72, includeAudio: true, preferredExtension: '.webm',
  })
  const trimVerified = await verifyLocalVideoResult(trimmed.blob, { width: 128, height: 72, expectedDuration: .5, audio: true })
  if (trimVerified.duration < .4 || trimVerified.duration > .6 || await decodedRms(trimmed.blob, 0, .15) < .004) throw new Error('Trim did not keep A/V duration or audio near the decoded start timestamp.')
  const trimmedLoaded = await loadVideo(trimmed.blob, 'trimmed.webm')
  const trimmedFrame = await colourAt(trimmedLoaded.element, .06)
  if (colourDistance(sourceFrame, trimmedFrame) > 110) throw new Error('Trim video frames do not begin near the requested decoded timestamp.')
  trimmedLoaded.dispose()
  phase('trim-verified')

  const muted = await renderLocalVideo(source.element, {
    start: .05, end: .55, outputWidth: 160, outputHeight: 90, includeAudio: false, preferredExtension: '.webm',
  })
  if (muted.includesAudio) throw new Error('Mute renderer reported an audio track.')
  const mutedVerified = await verifyLocalVideoResult(muted.blob, { width: 160, height: 90, expectedDuration: .5, audio: false })
  if (mutedVerified.audioTracks !== 0) throw new Error('Muted output still exposes an audio track.')
  phase('mute-verified')

  const wavOne = await renderLocalWav(source.element, { start: .5, end: 1.0, normalize: false, requireAudioTrack: true })
  const wavTwo = await renderLocalWav(source.element, { start: .5, end: 1.0, normalize: true, requireAudioTrack: true })
  await verifyLocalWavResult(wavOne.blob, .5)
  await verifyLocalWavResult(wavTwo.blob, .5)
  if (await decodedPeak(wavTwo.blob) < .75 || await decodedPeak(wavTwo.blob) <= await decodedPeak(wavOne.blob)) throw new Error('Repeated WAV execution or peak normalisation failed.')
  if (document.querySelector('video[hidden]')) throw new Error('Video-to-WAV allocated a hidden video decoder instead of its audio-only processing path.')
  phase('wav-repeat-verified')

  const impulseBlob = await makeVideoFixture('impulse')
  const sourceImpulseAt = await firstAudibleTime(impulseBlob)
  const impulse = await loadVideo(impulseBlob, 'source-impulse.webm')
  const impulseStart = .45
  const impulseWav = await renderLocalWav(impulse.element, { start: impulseStart, end: 1.05, normalize: false, requireAudioTrack: true })
  const resultImpulseAt = await firstAudibleTime(impulseWav.blob)
  if (!Number.isFinite(sourceImpulseAt) || !Number.isFinite(resultImpulseAt) || Math.abs(resultImpulseAt - (sourceImpulseAt - impulseStart)) > .09) {
    throw new Error('WAV trim did not start at the requested decoded source timestamp.')
  }
  impulse.dispose()
  phase('wav-impulse-verified')

  const hiddenBefore = document.querySelectorAll('video[hidden],audio[hidden]').length
  const cancel = new AbortController()
  const pending = renderLocalVideo(source.element, { start: 0, end: 1.2, outputWidth: 160, outputHeight: 90, includeAudio: false, preferredExtension: '.webm', signal: cancel.signal })
  setTimeout(() => cancel.abort(), 70)
  await rejectsAbort(pending, 'Cancellation did not reject local video rendering.')
  await sleep(80)
  if (document.querySelectorAll('video[hidden],audio[hidden]').length !== hiddenBefore) throw new Error('Cancelled render kept a hidden processing element.')

  const replacement = new AbortController()
  const stale = loadLocalVideo(new File([sourceBlob], 'stale.webm', { type: sourceBlob.type }), host, LOCAL_VIDEO_MAX_INPUT_BYTES, replacement.signal)
  replacement.abort()
  await rejectsAbort(stale, 'Replaced metadata load did not abort.')
  const replacementLoaded = await loadVideo(sourceBlob, 'replacement.webm')
  replacementLoaded.dispose()

  const silentTrackBlob = await makeVideoFixture('silent-track')
  const silentTrack = await loadVideo(silentTrackBlob, 'source-silent-track.webm')
  const silentPreserved = await renderLocalVideo(silentTrack.element, {
    start: .05, end: .55, outputWidth: 160, outputHeight: 90, includeAudio: true, preferredExtension: '.webm',
  })
  if (!silentPreserved.sourceAudioPresent || !silentPreserved.includesAudio) throw new Error('A real silent source track was not retained.')
  await verifyLocalVideoResult(silentPreserved.blob, { width: 160, height: 90, expectedDuration: .5, audio: true })
  if (await decodedRms(silentPreserved.blob) > .002) throw new Error('Silent source track did not remain silent.')
  silentTrack.dispose()

  const noAudioBlob = await makeVideoFixture('none')
  const noAudio = await loadVideo(noAudioBlob, 'source-silent.webm')
  await rejects(awaitableWav(noAudio.element), 'Video-to-WAV accepted a source with no audio track.')
  await rejects(renderLocalVideo(noAudio.element, { start: .05, end: .55, outputWidth: 160, outputHeight: 90, includeAudio: true, preferredExtension: '.webm' }), 'Ambiguous trackless source was silently accepted by an audio-preserving renderer.')
  await rejects(Promise.resolve().then(() => resolveLocalSourceAudioCapture('present', 0)), 'Known source audio loss was accepted.')
  noAudio.dispose()
  phase('source-track-cases-verified')

  // These are product-level smokes: every productive adapter is mounted, loads
  // a real local fixture through its own selection path, renders a result and
  // exposes a download that is independently reopened below. Helpers above
  // remain useful regression coverage, but are not treated as tool parity.
  const fullDuration = source.element.duration
  const compressed = await mountAndRun(mountCompress, 'videocompress', sourceBlob)
  if (!/audio retained/i.test(compressed.description)) throw new Error('Mounted compressor concealed preserved source audio.')
  const compressedBlob = await mountedBlob(compressed.result)
  if (compressedBlob.size >= sourceBlob.size) throw new Error('Mounted compressor enlarged or failed to shrink its selected source.')
  const compressedVerified = await verifyLocalVideoResult(compressedBlob, { width: 160, height: 90, expectedDuration: fullDuration, audio: true })
  if (compressedVerified.audioTracks !== 1 || await decodedRms(compressedBlob) < .004) throw new Error('Mounted compressor did not produce decodable non-silent A/V output.')
  await unmountAndAssertReleased(compressed, 'compressor')

  const converted = await mountAndRun(mountConvert, 'videoconvert', sourceBlob, { format: 'mov' })
  const convertFormat = converted.root.querySelector('#videoconvert-format')
  const convertLegacy = converted.root.querySelector('#videoconvert-legacy')
  if (!convertFormat || !['mp4', 'webm'].includes(convertFormat.value) || !convertLegacy || convertLegacy.hidden || !/MOV/.test(convertLegacy.textContent)) throw new Error('Mounted converter did not truthfully replace MOV with a supported local container.')
  const convertedBlob = await mountedBlob(converted.result)
  const convertedLink = converted.result.querySelector('[data-result-download]')
  if (!convertedLink || !convertedLink.download.endsWith('.' + convertFormat.value) || !convertedBlob.type.includes(convertFormat.value)) throw new Error('Mounted converter download does not match its selected recorder container.')
  await verifyLocalVideoResult(convertedBlob, { width: 160, height: 90, expectedDuration: fullDuration, audio: true })
  await unmountAndAssertReleased(converted, 'converter')

  const extracted = await mountAndRun(mountVideoAudio, 'videoaudio', sourceBlob, { bitrate_kbps: 192 })
  const extractionNote = extracted.root.querySelector('#videoaudio-platform-note')
  if (!extractionNote || extractionNote.hidden || !/WAV/.test(extractionNote.textContent)) throw new Error('Mounted video-to-audio tool silently ignored its obsolete bitrate parameter.')
  const extractedBlob = await mountedBlob(extracted.result)
  if (!extracted.result.textContent.includes('.wav') || await decodedRms(extractedBlob) < .004) throw new Error('Mounted video-to-audio tool did not expose a non-silent WAV result.')
  await verifyLocalWavResult(extractedBlob, fullDuration)
  await unmountAndAssertReleased(extracted, 'video-to-audio')

  const mountedTrim = await mountAndRun(mountTrim, 'videotrim', sourceBlob, { start: '0.5', end: '1' })
  const mountedTrimBlob = await mountedBlob(mountedTrim.result)
  const mountedTrimVerified = await verifyLocalVideoResult(mountedTrimBlob, { width: 160, height: 90, expectedDuration: .5, audio: true })
  if (mountedTrimVerified.audioTracks !== 1 || await decodedRms(mountedTrimBlob, 0, .15) < .004) throw new Error('Mounted trim did not retain decoded-range audio.')
  await unmountAndAssertReleased(mountedTrim, 'trim')

  const mountedGif = await mountAndRun(mountGif, 'videogif', sourceBlob, { start_seconds: .3, duration_seconds: .5, fps: 8, width: 320 })
  const mountedGifBlob = await mountedBlob(mountedGif.result)
  const mountedGifInfo = inspectGif(new Uint8Array(await mountedGifBlob.arrayBuffer()))
  if (mountedGifBlob.type !== 'image/gif' || mountedGifInfo.frames !== 4 || mountedGifInfo.width !== 160 || mountedGifInfo.height !== 90 || Math.abs(mountedGifInfo.duration - .5) > .005) throw new Error('Mounted GIF adapter did not publish its bounded animated output truthfully.')
  await verifyLocalGifResult(mountedGifBlob, { width: 160, height: 90, frames: 4, duration: .5 })
  await decodeGifExternally(mountedGifBlob, 160, 90, 4)
  await unmountAndAssertReleased(mountedGif, 'GIF')

  const nativeMuteRecorder = window.MediaRecorder
  let mountedMuteRecorderConstructions = 0
  window.MediaRecorder = new Proxy(nativeMuteRecorder, { construct() { mountedMuteRecorderConstructions += 1; throw new Error('Lossless WebM mute constructed MediaRecorder.') } })
  const mountedMuteNormal = await mountAndRun(mountMute, 'videomute', sourceBlob)
  const mountedMuteBlob = await mountedBlob(mountedMuteNormal.result)
  const mountedMuteVerified = await verifyLocalVideoResult(mountedMuteBlob, { width: 160, height: 90, expectedDuration: fullDuration, audio: false })
  if (mountedMuteVerified.audioTracks !== 0) throw new Error('Mounted mute adapter kept an audio track.')
  const mountedMutePackets = await inspectWebmVideoPackets(mountedMuteBlob)
  if (mountedMutePackets.audioTracks !== 0 || mountedMutePackets.audioBlocks !== 0) throw new Error('Lossless mute retained WebM audio structures.')
  if (!await webmVideoPacketsEqual(sourceBlob, mountedMuteBlob)) throw new Error('Lossless mute changed an encoded WebM video packet.')
  if (!/packets preserved exactly/i.test(mountedMuteNormal.description)) throw new Error('Mounted mute concealed its packet-preserving path.')
  await unmountAndAssertReleased(mountedMuteNormal, 'mute')
  if (mountedMuteRecorderConstructions !== 0) throw new Error('Mounted lossless mute constructed a MediaRecorder.')
  window.MediaRecorder = nativeMuteRecorder

  const mountedSocial = await mountAndRun(mountSocial, 'videosocial', sourceBlob, { preset: 'square', fit: 'fit' })
  const mountedSocialBlob = await mountedBlob(mountedSocial.result)
  const mountedSocialVerified = await verifyLocalVideoResult(mountedSocialBlob, { width: 1080, height: 1080, expectedDuration: fullDuration, audio: true })
  if (mountedSocialVerified.audioTracks !== 1 || await decodedRms(mountedSocialBlob) < .004) throw new Error('Mounted social adapter did not retain A/V in its selected layout.')
  await unmountAndAssertReleased(mountedSocial, 'social')

  const audioBlob = await makeAudioFixture()
  const nativeAudioContext = window.AudioContext
  const mountedAudioContexts = []
  window.AudioContext = new Proxy(nativeAudioContext, { construct(target, args) { const context = Reflect.construct(target, args); mountedAudioContexts.push(context); return context } })
  const mountedAudio = await mountAndRun(mountAudioProcess, 'audioprocess', audioBlob, { start: '0.2', end: '0.8', volume: 'normalize', format: 'mp3' })
  const audioNote = mountedAudio.root.querySelector('#audioprocess-platform-note')
  if (!audioNote || audioNote.hidden || !/WAV/.test(audioNote.textContent)) throw new Error('Mounted audio processor silently ignored its obsolete MP3 deep-link parameter.')
  const mountedAudioBlob = await mountedBlob(mountedAudio.result)
  if (!mountedAudio.result.textContent.includes('.wav') || await decodedPeak(mountedAudioBlob) < .75) throw new Error('Mounted audio processor did not produce a normalized WAV.')
  await verifyLocalWavResult(mountedAudioBlob, .6)
  await unmountAndAssertReleased(mountedAudio, 'audio processor')
  if (!mountedAudioContexts.length || !mountedAudioContexts.every((context) => context.state === 'closed')) throw new Error('Mounted audio processor left an AudioContext open.')
  window.AudioContext = nativeAudioContext
  phase('all-eight-mounted-adapters-verified')

  const wavUnhandled = []
  const cancelWavContexts = []
  const onUnhandled = (event) => { wavUnhandled.push(event.reason); event.preventDefault() }
  const wavHiddenBefore = document.querySelectorAll('video[hidden],audio[hidden]').length
  window.AudioContext = new Proxy(nativeAudioContext, { construct(target, args) { const context = Reflect.construct(target, args); cancelWavContexts.push(context); return context } })
  window.addEventListener('unhandledrejection', onUnhandled)
  try {
    const cancelWav = new AbortController()
    const cancelWavPending = renderLocalWav(source.element, { start: 0, end: 1.2, normalize: false, requireAudioTrack: true, signal: cancelWav.signal })
    await waitFor(() => cancelWavContexts.length > 0 && document.querySelectorAll('audio[hidden]').length > 0, 'WAV cancellation never reached the instrumented AudioContext/audio-only setup path.')
    cancelWav.abort()
    await rejectsAbort(cancelWavPending, 'Real WAV cancellation did not reject.')
    await sleep(120)
  } finally {
    window.removeEventListener('unhandledrejection', onUnhandled)
    window.AudioContext = nativeAudioContext
  }
  if (wavUnhandled.length) throw new Error('WAV cancellation created an unhandled rejection.')
  if (document.querySelectorAll('video[hidden],audio[hidden]').length !== wavHiddenBefore) throw new Error('WAV cancellation retained a hidden processor.')
  if (!cancelWavContexts.length || !cancelWavContexts.every((context) => context.state === 'closed')) throw new Error('WAV cancellation retained an AudioContext.')
  phase('wav-cancel-clean')

  // Exercise a mounted adapter as well as shared processors. Replacement
  // waits for a cancelled run to tear down, so an old Blob cannot surface on
  // the newly selected source; disposal likewise aborts the active run.
  const mountedRoot = document.createElement('section')
  host.appendChild(mountedRoot)
  const mountedHiddenBaseline = document.querySelectorAll('video[hidden],audio[hidden]').length
  const unmountMute = mountMute({ root: mountedRoot, route: {}, locale: 'en', params: {} })
  const mountedInput = mountedRoot.querySelector('#videomute-file')
  const mountedAction = mountedRoot.querySelector('#videomute-go')
  const mountedCancel = mountedRoot.querySelector('#videomute-cancel')
  const mountedStatus = mountedRoot.querySelector('#videomute-status')
  const mountedResult = mountedRoot.querySelector('#videomute-result')
  if (!mountedInput || !mountedAction || !mountedCancel || !mountedStatus || !mountedResult) throw new Error('Mounted mute tool controls are missing.')
  await chooseMountedFile(mountedInput, sourceBlob)
  await waitFor(() => !mountedAction.disabled, 'Mounted mute tool did not become ready.')
  mountedAction.click(); await waitFor(() => /Processing locally/.test(mountedStatus.textContent), 'Mounted mute tool did not start.')
  mountedCancel.click(); await waitFor(() => /cancelled/i.test(mountedStatus.textContent), 'Mounted mute cancellation did not finish.')
  if (mountedResult.dataset.resultReady) throw new Error('Mounted cancellation rendered a stale result.')
  await chooseMountedFile(mountedInput, sourceBlob)
  await waitFor(() => !mountedAction.disabled, 'Mounted mute tool did not reload.')
  mountedAction.click(); await waitFor(() => /Processing locally/.test(mountedStatus.textContent), 'Mounted replacement run did not start.')
  await chooseMountedFile(mountedInput, noAudioBlob)
  await waitFor(() => !mountedAction.disabled, 'Mounted replacement did not wait for teardown and reload.')
  await sleep(120)
  if (mountedResult.dataset.resultReady) throw new Error('Mounted replacement rendered a stale result.')
  mountedAction.click(); await waitFor(() => /Processing locally/.test(mountedStatus.textContent), 'Mounted dispose run did not start.')
  unmountMute()
  try {
    await waitFor(() => document.querySelectorAll('video[hidden],audio[hidden]').length === mountedHiddenBaseline
      && !mountedResult.dataset.resultReady
      && mountedResult.querySelectorAll('[data-result-download]').length === 0
      , 'Mounted dispose retained a hidden processor or later result.', 6000)
  } catch {
    throw new Error('Mounted dispose retained a hidden processor or later result (baseline=' + mountedHiddenBaseline + ', hidden=' + document.querySelectorAll('video[hidden],audio[hidden]').length + ', result=' + Boolean(mountedResult.dataset.resultReady) + ', downloads=' + mountedResult.querySelectorAll('[data-result-download]').length + ').')
  }
  await sleep(350)
  if (mountedResult.dataset.resultReady || mountedResult.querySelectorAll('[data-result-download]').length) throw new Error('Mounted dispose published a late Blob result.')
  mountedRoot.remove()
  phase('mounted-adapter-verified')

  if (!localMediaStalled(0, 4001) || localMediaStalled(0, 4000)) throw new Error('PCM stall watchdog did not use callback progress.')
  if (observeLocalWavSourceTime(.5, .5, .5, 1, 4096 / 48000) !== 'repeated') throw new Error('Repeated media clock was not identified.')
  validateLocalWavPlaybackTime(3, 3 + 4096 / 48000, 4096, 48000)
  await rejects(Promise.resolve().then(() => validateLocalWavPlaybackTime(3, 3, 4096, 48000)), 'Repeated PCM playback timeline was accepted.')
  expectThrows(() => validateLocalPcmLayout(1, 48000, 2, 48000), 'WAV channel-layout change was accepted.')
  expectThrows(() => validateLocalPcmLayout(2, 48000, 1, 48000), 'WAV channel-layout change was accepted.')
  expectThrows(() => assertWavDataBytes(LOCAL_AUDIO_MAX_OUTPUT_BYTES - WAV_HEADER_BYTES + 1), 'WAV output cap was accepted.')
  const hung = new AbortController(); const hungAction = awaitLocalMediaAction(() => new Promise(() => {}), hung.signal, 1000); hung.abort(); await rejectsAbort(hungAction, 'Hung media action did not abort.')

  const writer = new GifWriter(128, 128, 7)
  for (let frame = 0; frame < 5; frame += 1) writer.addRgba(entropyFrame(128, 128, frame))
  const rawGif = writer.finish()
  const structured = inspectGif(rawGif)
  if (structured.frames !== 5 || !structured.looped || structured.duration !== .35) throw new Error('GIF writer did not emit its expected multi-frame loop structure/timing.')
  const gifBlob = finishGifBlob(rawGif)
  if (![...rawGif].every((value) => value === 0)) throw new Error('Finished GIF bytes were retained after Blob ownership transfer.')
  await decodeGifExternally(gifBlob, 128, 128, 5)
  await rejects(verifyLocalGifResult(await corruptLaterGif(gifBlob), { width: 128, height: 128, frames: 5, duration: .35 }), 'The production GIF verifier accepted a corrupt later GIF frame.')

  const renderedGif = await renderLocalGif(source.element, { start: .3, duration: .5, fps: 4, width: 80 })
  await verifyLocalGifResult(renderedGif.blob, { width: renderedGif.width, height: renderedGif.height, frames: renderedGif.frames, duration: renderedGif.duration })
  await decodeGifExternally(renderedGif.blob, renderedGif.width, renderedGif.height, renderedGif.frames)
  phase('gif-verified')

  source.dispose()
  await sleep(120)
  if (unexpectedGlobalErrors.length) throw new Error('Local media smoke observed an unexpected window error or unhandled rejection: ' + unexpectedGlobalErrors.map(String).join(' | '))
  document.body.dataset.smoke = 'ok'
  smoke.textContent = 'ok'
} catch (error) {
  document.body.dataset.smoke = 'error'
  smoke.textContent = currentPhase + ': ' + (error instanceof Error ? error.stack || error.message : String(error))
}

async function makeVideoFixture(audioMode) {
  const canvas = document.createElement('canvas')
  canvas.width = 160; canvas.height = 90
  const context = canvas.getContext('2d')
  const videoStream = canvas.captureStream(0)
  const fixtureVideoTrack = videoStream.getVideoTracks()[0]
  if (!fixtureVideoTrack?.requestFrame) throw new Error('Fixture canvas lacks manual frame capture.')
  let audioContext
  let oscillator
  let audioDestination
  const tracks = [...videoStream.getVideoTracks()]
  if (audioMode !== 'none') {
    audioContext = new AudioContext({ sampleRate: 48000 })
    await awaitLocalMediaAction(() => audioContext.resume(), undefined, 5000)
    oscillator = audioContext.createOscillator()
    oscillator.frequency.value = 440
    const gain = audioContext.createGain()
    gain.gain.setValueAtTime(0, audioContext.currentTime)
    if (audioMode === 'audible') gain.gain.setValueAtTime(.18, audioContext.currentTime + .32)
    if (audioMode === 'impulse') {
      gain.gain.setValueAtTime(.4, audioContext.currentTime + .65)
      gain.gain.setValueAtTime(0, audioContext.currentTime + .8)
    }
    audioDestination = audioContext.createMediaStreamDestination()
    oscillator.connect(gain); gain.connect(audioDestination); oscillator.start()
    tracks.push(...audioDestination.stream.getAudioTracks())
  }
  const stream = new MediaStream(tracks)
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 500000, audioBitsPerSecond: 64000 })
  const chunks = []
  recorder.addEventListener('dataavailable', (event) => { if (event.data.size) chunks.push(event.data) })
  const done = new Promise((resolve, reject) => { recorder.addEventListener('stop', resolve, { once: true }); recorder.addEventListener('error', () => reject(new Error('Fixture recorder failed.')), { once: true }) })
  recorder.start(100)
  for (let frame = 0; frame < 42; frame += 1) {
    const phase = Math.floor(frame / 7) % 4
    context.fillStyle = ['#e22', '#2a2', '#26c', '#ca2'][phase]
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#fff'; context.fillRect(phase * 18, 34, 20, 20)
    fixtureVideoTrack.requestFrame()
    await sleep(34)
  }
  recorder.stop(); await done
  oscillator?.stop(); stream.getTracks().forEach((track) => track.stop()); if (audioContext) await awaitLocalMediaAction(() => audioContext.close(), undefined, 5000).catch(() => undefined)
  canvas.width = 0; canvas.height = 0
  const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' })
  if (blob.size < 256) throw new Error('Fixture recorder produced only ' + blob.size + ' bytes (' + blob.type + ').')
  return blob
}

async function makeAudioFixture() {
  const context = new AudioContext({ sampleRate: 48000 })
  const destination = context.createMediaStreamDestination()
  const oscillator = context.createOscillator()
  const gain = context.createGain()
  oscillator.frequency.value = 330
  gain.gain.value = .16
  oscillator.connect(gain); gain.connect(destination)
  await awaitLocalMediaAction(() => context.resume(), undefined, 5000)
  const recorder = new MediaRecorder(destination.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 64000 })
  const chunks = []
  recorder.addEventListener('dataavailable', (event) => { if (event.data.size) chunks.push(event.data) })
  const done = new Promise((resolve, reject) => { recorder.addEventListener('stop', resolve, { once: true }); recorder.addEventListener('error', () => reject(new Error('Audio fixture recorder failed.')), { once: true }) })
  oscillator.start(); recorder.start(100)
  await sleep(1300)
  recorder.stop(); await done
  oscillator.stop(); destination.stream.getTracks().forEach((track) => track.stop())
  await awaitLocalMediaAction(() => context.close(), undefined, 5000).catch(() => undefined)
  const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
  if (blob.size < 128) throw new Error('Audio fixture recorder produced no local data.')
  return blob
}

async function mountAndRun(mount, id, blob, params = {}) {
  const root = document.createElement('section')
  host.appendChild(root)
  const unmount = mount({ root, route: {}, locale: 'en', params })
  const input = root.querySelector('#' + id + '-file')
  const action = root.querySelector('#' + id + '-go')
  const status = root.querySelector('#' + id + '-status')
  const result = root.querySelector('#' + id + '-result')
  if (!input || !action || !status || !result) {
    unmount(); root.remove()
    throw new Error('Mounted ' + id + ' controls are missing.')
  }
  await chooseMountedFile(input, blob)
  await waitFor(() => !action.disabled, 'Mounted ' + id + ' did not become ready.', 20000)
  action.click()
  await waitFor(() => Boolean(result.dataset.resultReady) || /could not|error|fehl/i.test(status.textContent), 'Mounted ' + id + ' did not finish.', 45000)
  if (!result.dataset.resultReady) {
    const message = status.textContent || 'unknown local adapter failure'
    unmount(); root.remove()
    throw new Error('Mounted ' + id + ' failed: ' + message)
  }
  const description = result.querySelector('.rd')?.textContent || ''
  return { root, result, unmount, description }
}

async function mountedBlob(result) {
  const link = result.querySelector('[data-result-download]')
  if (!link || !link.href.startsWith('blob:')) throw new Error('Mounted local result is missing its Blob download.')
  const response = await fetch(link.href)
  if (!response.ok) throw new Error('Mounted local Blob result could not be read.')
  return response.blob()
}

async function unmountAndAssertReleased(mounted, label) {
  const link = mounted.result.querySelector('[data-result-download]')
  const url = link?.href
  if (!url || !url.startsWith('blob:')) throw new Error('Mounted ' + label + ' did not expose a Blob URL to release.')
  mounted.unmount()
  await waitFor(() => !mounted.result.dataset.resultReady && mounted.result.querySelectorAll('[data-result-download]').length === 0, 'Mounted ' + label + ' retained a result after unmount.')
  await rejects(fetch(url), 'Mounted ' + label + ' did not revoke its result Blob URL.')
  mounted.root.remove()
}

async function loadVideo(blob, name) {
  return loadLocalVideo(new File([blob], name, { type: blob.type || 'video/webm' }), host, LOCAL_VIDEO_MAX_INPUT_BYTES)
}

async function awaitableWav(video) { return renderLocalWav(video, { start: 0, end: Math.min(1, video.duration), normalize: false, requireAudioTrack: true }) }
async function rejects(value, message) { try { await value; throw new Error(message) } catch (error) { if (error instanceof Error && error.message === message) throw error } }
async function rejectsAbort(value, message) { try { await value; throw new Error(message) } catch (error) { if (!(error instanceof DOMException) || error.name !== 'AbortError') throw error } }
function expectThrows(action, message) { try { action(); throw new Error(message) } catch (error) { if (error instanceof Error && error.message === message) throw error } }
async function chooseMountedFile(input, blob) { if (!input) throw new Error('Mounted input is missing.'); const file = new File([blob], 'mounted.webm', { type: blob.type || 'video/webm' }); Object.defineProperty(input, 'files', { configurable: true, value: { 0: file, length: 1, item: (index) => index === 0 ? file : null } }); input.dispatchEvent(new Event('change', { bubbles: true })); await sleep(0) }
async function waitFor(predicate, message, timeout = 12000) { const started = performance.now(); while (performance.now() - started < timeout) { if (predicate()) return; await sleep(25) } throw new Error(message) }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

async function decodedRms(blob, start = 0, duration = Infinity) {
  const context = new AudioContext()
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer())
    const from = Math.max(0, Math.floor(start * buffer.sampleRate))
    const to = Math.min(buffer.length, Math.ceil((start + duration) * buffer.sampleRate))
    let sum = 0; let count = 0
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const data = buffer.getChannelData(channel)
      for (let index = from; index < to; index += 1) { sum += data[index] * data[index]; count += 1 }
    }
    return count ? Math.sqrt(sum / count) : 0
  } finally { await context.close() }
}
async function decodedPeak(blob) {
  const context = new AudioContext()
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer())
    let peak = 0
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) for (const sample of buffer.getChannelData(channel)) peak = Math.max(peak, Math.abs(sample))
    return peak
  } finally { await context.close() }
}
async function firstAudibleTime(blob, threshold = .035) {
  const context = new AudioContext()
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer())
    for (let index = 0; index < buffer.length; index += 1) {
      for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
        if (Math.abs(buffer.getChannelData(channel)[index]) >= threshold) return index / buffer.sampleRate
      }
    }
    return NaN
  } finally { await context.close() }
}
async function colourAt(video, time) {
  if (Math.abs(video.currentTime - time) > .001) { video.currentTime = time; await event(video, 'seeked') }
  const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1
  canvas.getContext('2d').drawImage(video, 0, 0, 1, 1)
  const data = [...canvas.getContext('2d').getImageData(0, 0, 1, 1).data]
  canvas.width = 0; canvas.height = 0
  return data
}
function colourDistance(a, b) { return Math.sqrt(a.slice(0, 3).reduce((sum, value, index) => sum + (value - b[index]) ** 2, 0)) }
function event(target, name) { return new Promise((resolve, reject) => { const timer = setTimeout(() => { clean(); reject(new Error('Timed out waiting for '+name)) }, 5000); const ok = () => { clean(); resolve() }; const bad = () => { clean(); reject(new Error('Media event failed: '+name)) }; const clean = () => { clearTimeout(timer); target.removeEventListener(name, ok); target.removeEventListener('error', bad) }; target.addEventListener(name, ok, { once: true }); target.addEventListener('error', bad, { once: true }) }) }
function entropyFrame(width, height, seed) { const bytes = new Uint8ClampedArray(width * height * 4); let state = (seed + 1) * 0x9e3779b1; for (let index = 0; index < bytes.length; index += 4) { state = (state * 1664525 + 1013904223) >>> 0; bytes[index] = state & 255; bytes[index + 1] = state >>> 8 & 255; bytes[index + 2] = state >>> 16 & 255; bytes[index + 3] = 255 } return bytes }
async function decodeGifExternally(blob, width, height, frames) { const bytes = await blob.arrayBuffer(); const decoder = new ImageDecoder({ data: bytes, type: 'image/gif' }); await decoder.tracks.ready; const track = decoder.tracks.selectedTrack; if (!track || track.frameCount !== frames) throw new Error('Standards GIF decoder reported unexpected frame count.'); for (let index = 0; index < frames; index += 1) { const decoded = await decoder.decode({ frameIndex: index }); if (decoded.image.displayWidth !== width || decoded.image.displayHeight !== height) throw new Error('Standards GIF decoder reported unexpected dimensions.'); decoded.image.close() } decoder.close() }
async function corruptLaterGif(blob) { const bytes = new Uint8Array(await blob.arrayBuffer()); const descriptors = gifImageDescriptors(bytes); if (descriptors.length < 2) throw new Error('Could not locate a later GIF image descriptor.'); /* Corrupt the true second image-block marker while preserving all earlier frames. */ bytes[descriptors[1]] = 0; return new Blob([bytes], { type: 'image/gif' }) }
function gifImageDescriptors(bytes) { if (bytes.length < 13 || bytes[0] !== 71 || bytes[1] !== 73 || bytes[2] !== 70) throw new Error('Invalid GIF fixture.'); const descriptors = []; let index = 13 + 3 * (1 << ((bytes[10] & 7) + 1)); const skipBlocks = (offset) => { let cursor = offset; while (cursor < bytes.length) { const length = bytes[cursor++]; if (length === 0) return cursor; cursor += length } throw new Error('Truncated GIF fixture.') }; while (index < bytes.length) { const marker = bytes[index]; if (marker === 0x3b) return descriptors; if (marker === 0x21) { index = skipBlocks(index + 2); continue } if (marker === 0x2c) { descriptors.push(index); const packed = bytes[index + 9]; index += 10 + (packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0); index = skipBlocks(index + 1); continue } throw new Error('Invalid GIF fixture block.') } throw new Error('Missing GIF fixture trailer.') }
`
}

function collectManifestPaths(manifest, key, paths, visited) {
  if (visited.has(key)) return
  visited.add(key)
  const entry = manifest[key]
  if (!entry) throw new Error(`Production manifest closure is missing ${key}.`)
  for (const file of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) {
    if (typeof file === 'string') paths.add(`/${file}`)
  }
  for (const dependency of entry.imports ?? []) collectManifestPaths(manifest, dependency, paths, visited)
  if (key !== 'index.html') {
    for (const dependency of entry.dynamicImports ?? []) collectManifestPaths(manifest, dependency, paths, visited)
  }
}

function send(response, status, type, body) {
  response.statusCode = status
  response.setHeader('Content-Type', type)
  response.end(body)
}

function safeDistPath(pathname) {
  const relativePath = decodeURIComponent(pathname).replace(/^\/+/, '')
  if (!relativePath) return null
  const path = resolve(distRoot, relativePath)
  return path.startsWith(`${distRoot}${sep}`) ? path : null
}

function mimeType(path) {
  const extension = extname(path).toLowerCase()
  if (extension === '.js' || extension === '.mjs') return 'text/javascript;charset=utf-8'
  if (extension === '.css') return 'text/css;charset=utf-8'
  if (extension === '.json' || extension === '.webmanifest') return 'application/json;charset=utf-8'
  if (extension === '.wasm') return 'application/wasm'
  return 'application/octet-stream'
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile()
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function runBrowser(command, args, origin, url, timeoutMs) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  let diagnostics = ''
  let resolveDebugger
  let rejectDebugger
  const debuggerURL = new Promise((resolveDebuggerURL, rejectDebuggerURL) => { resolveDebugger = resolveDebuggerURL; rejectDebugger = rejectDebuggerURL })
  const record = (chunk) => { diagnostics = `${diagnostics}${chunk}`.slice(-8000); const match = diagnostics.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) resolveDebugger(match[1]) }
  child.stdout.on('data', record); child.stderr.on('data', record); child.once('error', rejectDebugger); child.once('close', (code) => rejectDebugger(new Error(`Chrome exited early (${code}).\n${diagnostics}`)))
  let socket
  const externalRequests = []
  const sameOriginRequests = []
  const cspViolations = []
  const runtimeExceptions = []
  const httpErrors = []
  try {
    const browserURL = await withTimeout(debuggerURL, 10000, 'Chrome did not expose DevTools.')
    const target = await waitForTarget(new URL(browserURL).port, timeoutMs)
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await withTimeout(new Promise((resolveOpen, rejectOpen) => { socket.addEventListener('open', resolveOpen, { once: true }); socket.addEventListener('error', () => rejectOpen(new Error('Could not connect to Chrome.')), { once: true }) }), 10000, 'Could not connect to Chrome.')
    const cdp = createCdpClient(socket, (event) => {
      if (event.method === 'Runtime.exceptionThrown') {
        const details = event.params?.exceptionDetails
        const exception = details?.exception?.description || details?.exception?.value || details?.text || 'browser exception'
        runtimeExceptions.push(exception)
        diagnostics = `${diagnostics}\n${exception}`
      }
      if (event.method === 'Runtime.consoleAPICalled') diagnostics = `${diagnostics}\nconsole: ${event.params?.args?.map((item) => item.value ?? item.description ?? '').join(' ') || ''}`
      if (event.method === 'Log.entryAdded') {
        const entry = event.params?.entry
        diagnostics = `${diagnostics}\n${entry?.text || ''}`.slice(-8000)
        if (entry?.source === 'security') cspViolations.push(entry.text)
      }
      if (event.method === 'Network.requestWillBeSent') {
        const requested = event.params?.request?.url
        if (typeof requested === 'string' && /^https?:/u.test(requested)) {
          if (new URL(requested).origin !== origin) externalRequests.push(requested)
          else sameOriginRequests.push({
            url: requested,
            type: event.params?.type || 'Other',
            documentUrl: event.params?.documentURL || '',
          })
        }
      }
      if (event.method === 'Network.responseReceived' && event.params?.response?.status >= 400) {
        const response = event.params.response
        httpErrors.push({ status: response.status, url: response.url })
        diagnostics = `${diagnostics}\nHTTP ${response.status}: ${response.url}`
      }
    })
    await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Network.enable'); await cdp('Page.enable')
    const navigateAndSettle = async (targetUrl, label) => {
      const navigation = await cdp('Page.navigate', { url: targetUrl })
      if (navigation?.result?.errorText) throw new Error(`${label} navigation failed: ${navigation.result.errorText}`)
      const started = Date.now()
      let state
      while (Date.now() - started < 10_000) {
        try {
          const evaluated = await cdp('Runtime.evaluate', {
            expression: `({ href: location.href, ready: document.readyState })`,
            returnByValue: true,
          })
          state = evaluated?.result?.result?.value
          if (state?.href === targetUrl && state.ready === 'complete') return
        } catch {
          // The execution context is briefly unavailable while the document
          // navigation commits. Only the bounded loop may absorb that race.
        }
        await sleep(25)
      }
      throw new Error(`${label} navigation did not settle at its exact URL: ${JSON.stringify(state)}.`)
    }
    for (const check of legacyRouteChecks) {
      const targetUrl = `${origin}${check.path}${check.search}`
      await navigateAndSettle(targetUrl, `Production legacy route ${check.path}${check.search}`)
      const started = Date.now()
      let state
      while (Date.now() - started < 10_000) {
        const evaluated = await cdp('Runtime.evaluate', {
          expression: `(() => { const element = document.querySelector(${JSON.stringify(check.selector)}); const offline = document.querySelector('#offline-status'); return { href: location.href, text: element?.textContent || '', hidden: element?.hidden ?? true, ready: document.readyState, offline: offline?.textContent || '' }; })()`,
          returnByValue: true,
        })
        state = evaluated?.result?.result?.value
        if (state?.href !== targetUrl) throw new Error(`Production legacy route left its exact URL: ${JSON.stringify(state)}.`)
        if (state && !state.hidden && check.pattern.test(state.text) && state.offline === 'Ready offline.') break
        await sleep(25)
      }
      if (!state || state.hidden || !check.pattern.test(state.text) || state.offline !== 'Ready offline.') {
        throw new Error(`Production legacy route ${check.path}${check.search} did not expose its migration note and complete offline shell preparation: ${JSON.stringify(state)}.`)
      }
    }
    await navigateAndSettle(url, 'Local media harness')
    const clickStarted = Date.now()
    let startPoint
    let startState
    while (Date.now() - clickStarted < 10_000) {
      const evaluated = await cdp('Runtime.evaluate', {
        expression: `(() => { const button = document.querySelector('#smoke-start'); const smoke = document.querySelector('#smoke'); if (!button || smoke?.textContent !== 'entered') return { ready: false, href: location.href, documentReady: document.readyState, smoke: smoke?.textContent || '', body: document.body?.dataset.smoke || '' }; const rect = button.getBoundingClientRect(); return { ready: true, href: location.href, documentReady: document.readyState, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()`,
        returnByValue: true,
      })
      startState = evaluated?.result?.result?.value
      if (startState?.href !== url) throw new Error(`Local media harness left its exact URL before the trusted click: ${JSON.stringify(startState)}.`)
      if (startState?.ready) { startPoint = startState; break }
      await sleep(25)
    }
    if (!startPoint) throw new Error(`Local media browser smoke never exposed its trusted-start control: ${JSON.stringify(startState)}. Requests: ${requests.join(', ')}.\n${diagnostics}`)
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: startPoint.x, y: startPoint.y, button: 'left', clickCount: 1 })
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: startPoint.x, y: startPoint.y, button: 'left', clickCount: 1 })
    const started = Date.now()
    let lastState
    while (Date.now() - started < timeoutMs) {
      const evaluated = await cdp('Runtime.evaluate', { expression: `({ href: location.href, ready: document.readyState, status: document.body?.dataset.smoke || 'loading', text: document.querySelector('#smoke')?.textContent || '' })`, returnByValue: true })
      const state = evaluated?.result?.result?.value
      lastState = state
      if (state?.href !== url) throw new Error(`Local media harness left its exact URL during processing: ${JSON.stringify(state)}.`)
      if (state?.status === 'ok' || state?.status === 'error') {
        return { ...state, diagnostics, externalRequests, sameOriginRequests, cspViolations, runtimeExceptions, httpErrors }
      }
      await sleep(150)
    }
    throw new Error(`Local media browser smoke exceeded ${timeoutMs} ms at ${JSON.stringify(lastState)}. Requests: ${requests.join(', ')}.\n${diagnostics}`)
  } finally {
    if (socket?.readyState === WebSocket.OPEN) socket.close()
    child.kill('SIGTERM')
    await waitForChildClose(child)
  }
}

async function waitForTarget(port, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < Math.min(timeoutMs, 10000)) {
    try { const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json()); const target = targets.find((candidate) => candidate.type === 'page'); if (target) return target } catch {}
    await sleep(100)
  }
  throw new Error('Chrome did not expose a page target.')
}

function createCdpClient(socket, onEvent) {
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => { const message = JSON.parse(String(event.data)); if (!message.id) return onEvent(message); const request = pending.get(message.id); if (!request) return; pending.delete(message.id); message.error ? request.reject(new Error(message.error.message)) : request.resolve(message) })
  return (method, params = {}) => new Promise((resolveRequest, rejectRequest) => { const id = ++nextId; pending.set(id, { resolve: resolveRequest, reject: rejectRequest }); socket.send(JSON.stringify({ id, method, params })) })
}

function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolveValue, rejectValue) => { const timer = setTimeout(() => rejectValue(new Error(message)), timeoutMs); void promise.then((value) => { clearTimeout(timer); resolveValue(value) }, (error) => { clearTimeout(timer); rejectValue(error) }) })
}

function sleep(milliseconds) { return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds)) }
function waitForChildClose(child) { if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(); return new Promise((resolveClose) => { const timer = setTimeout(() => child.kill('SIGKILL'), 2000); child.once('close', () => { clearTimeout(timer); resolveClose() }) }) }

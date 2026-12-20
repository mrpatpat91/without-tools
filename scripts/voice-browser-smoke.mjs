import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const runtimeDirectory = '/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15'
const fixturePath = join(projectRoot, 'scripts', 'fixtures', 'voice-bilingual.wav')
const compressedFixturePath = join(projectRoot, 'scripts', 'fixtures', 'voice-bilingual.m4a')
const canonical = JSON.parse(await readFile(join(projectRoot, 'public', 'tools.json'), 'utf8'))
const generatedWeb = JSON.parse(await readFile(join(projectRoot, 'src', 'generated', 'tools.json'), 'utf8'))
const voice = canonical.find((tool) => tool?.id === 'voice')
if (voice?.status !== 'ready' || voice.platforms?.web !== true || voice.platforms?.ios !== true) {
  throw new Error('Voice must be canonically ready on web and iOS before its production-bundle smoke runs.')
}
if (!generatedWeb.some((tool) => tool?.id === 'voice')) throw new Error('Generated web catalog is missing canonical Voice.')
if (voice.params?.some((parameter) => parameter?.name === 'model')) {
  throw new Error('Canonical Voice still advertises a model selector even though the web runtime is Tiny-only.')
}
const manifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
const indexEntry = manifest['index.html']?.file
if (manifest['index.html']?.src !== 'index.html' || typeof indexEntry !== 'string' || !await exists(join(distRoot, indexEntry))) {
  throw new Error('Production manifest has no emitted application entry.')
}
const voiceEntry = manifest['src/tools/voice.ts']?.file
if (manifest['src/tools/voice.ts']?.src !== 'src/tools/voice.ts' || typeof voiceEntry !== 'string' || !await exists(join(distRoot, voiceEntry))) {
  throw new Error('Canonical production manifest did not emit the Voice route chunk. Build the site first.')
}
await assertProductionVoiceClosure()

const fixture = await readFile(fixturePath)
const compressedFixture = await readFile(compressedFixturePath)
const profile = await mkdtemp(join(tmpdir(), 'without-voice-chrome-'))
const requests = []
const legacyVoiceRoute = { path: '/en/voice-memo-to-text/', search: '?model=base' }
let modelMode = 'normal'
let modelNetworkRequests = 0
const delayedModelReleases = []
let explicitActionAllowed = false
let runtimeRequestedBeforeExplicitAction = false
const serverSockets = new Set()
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(`${url.pathname}${url.search}`)
    applySecurityHeaders(response)
    if (url.pathname === legacyVoiceRoute.path) {
      if (url.search !== '' && url.search !== legacyVoiceRoute.search) {
        send(response, 400, 'text/plain;charset=utf-8', 'unexpected legacy query')
        return
      }
      send(response, 200, 'text/html;charset=utf-8', `<!doctype html><html lang="en"><head><meta charset="utf-8"><script src="/voice-route-bootstrap.js"></script></head><body><div id="app"></div><script type="module" src="/${indexEntry}"></script></body></html>`)
      return
    }
    if (url.pathname === '/voice-route-bootstrap.js') {
      send(response, 200, 'text/javascript;charset=utf-8', `
        let prototype = navigator
        while (prototype) {
          const descriptor = Object.getOwnPropertyDescriptor(prototype, 'serviceWorker')
          if (descriptor?.configurable) delete prototype.serviceWorker
          prototype = Object.getPrototypeOf(prototype)
        }
      `)
      return
    }
    if (url.pathname === '/voice-smoke.html') {
      send(response, 200, 'text/html;charset=utf-8', '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Voice smoke</title></head><body data-smoke="running"><div id="app"></div><main id="tool-root"></main><pre id="smoke">running</pre><script type="module" src="/voice-smoke.js"></script></body></html>')
      return
    }
    if (url.pathname === '/voice-smoke.js') {
      send(response, 200, 'text/javascript;charset=utf-8', browserHarness(voiceEntry))
      return
    }
    if (url.pathname === '/voice-smoke-fixture.wav') {
      send(response, 200, 'audio/wav', fixture)
      return
    }
    if (url.pathname === '/voice-smoke-fixture.m4a') {
      send(response, 200, 'audio/mp4', compressedFixture)
      return
    }
    if (url.pathname === '/voice-control') {
      const mode = url.searchParams.get('mode')
      if (url.searchParams.get('explicit-action') === '1') explicitActionAllowed = true
      if (mode === 'normal' || mode === 'delay' || mode === 'offline' || mode === 'redirect') {
        modelMode = mode
        if (mode !== 'delay') releaseDelayedModelRequests()
      }
      sendJson(response, 200, { modelMode, modelNetworkRequests, runtimeRequestedBeforeExplicitAction })
      return
    }
    if (url.pathname === `${runtimeDirectory}/ggml-tiny-q5_1.bin`) {
      const requestMode = modelMode
      if (!explicitActionAllowed) runtimeRequestedBeforeExplicitAction = true
      modelNetworkRequests += 1
      if (requestMode === 'delay') await new Promise((resolveRelease) => delayedModelReleases.push(resolveRelease))
      if (requestMode === 'redirect') {
        response.statusCode = 302
        response.setHeader('Location', `${runtimeDirectory}/not-the-model.bin?wrong=1`)
        response.setHeader('Cache-Control', 'no-store')
        response.end()
        return
      }
      if (requestMode === 'offline') {
        send(response, 503, 'text/plain;charset=utf-8', 'intentionally unavailable after cache warm-up')
        return
      }
      // Even if the browser completes a response after Worker termination,
      // a deliberately cancelled model fetch can never warm the smoke cache.
      response.setHeader('Cache-Control', requestMode === 'delay' ? 'no-store' : 'public, max-age=3600, immutable')
    }
    if (url.pathname.startsWith(`${runtimeDirectory}/`) && !explicitActionAllowed) runtimeRequestedBeforeExplicitAction = true
    const source = safeDistPath(url.pathname)
    if (!source || !await exists(source)) {
      send(response, 404, 'text/plain;charset=utf-8', 'not found')
      return
    }
    send(response, 200, mimeType(source), await readFile(source))
  } catch (error) {
    send(response, 500, 'text/plain;charset=utf-8', error instanceof Error ? error.message : String(error))
  }
})
server.on('connection', (socket) => {
  serverSockets.add(socket)
  socket.once('close', () => serverSockets.delete(socket))
})

try {
  await listen(server)
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not resolve the browser smoke-test port.')
  const origin = `http://127.0.0.1:${address.port}`
  const result = await runBrowser(
    process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--metrics-recording-only',
      '--no-default-browser-check',
      '--no-first-run',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    9 * 60 * 1_000,
    origin,
    `${origin}/voice-smoke.html`,
  )
  if (result.status !== 'ok') {
    throw new Error(`Voice browser smoke failed: ${result.text}\nPhase: ${result.phase}\nRequests:\n${requests.join('\n')}\n${result.diagnostics}`)
  }
  if (result.externalRequests.length) throw new Error(`Voice made external browser requests:\n${result.externalRequests.join('\n')}`)
  if (result.cspViolations.length) throw new Error(`Voice triggered CSP violations:\n${result.cspViolations.join('\n')}`)
  if (runtimeRequestedBeforeExplicitAction) throw new Error('Voice requested its runtime before the explicit Transcribe action.')
  for (const requiredPath of [
    `${runtimeDirectory}/voice-worker.js`,
    `${runtimeDirectory}/whisper.js`,
    `${runtimeDirectory}/whisper.wasm`,
    `${runtimeDirectory}/ggml-tiny-q5_1.bin`,
  ]) {
    if (!requests.some((requestPath) => requestPath.startsWith(requiredPath))) {
      throw new Error(`Voice did not request the expected local runtime asset: ${requiredPath}`)
    }
  }
  if (modelNetworkRequests !== 3) {
    throw new Error(`Expected one rejected redirect, one intentionally cancelled and one cache-warming model network request; got ${modelNetworkRequests}.`)
  }
  if (!requests.includes(`${legacyVoiceRoute.path}${legacyVoiceRoute.search}`)) {
    throw new Error('Browser never exercised the real production Voice legacy query route.')
  }
  if (!requests.includes(`/${voiceEntry}`)) throw new Error(`Browser never loaded the emitted Voice route chunk: ${voiceEntry}`)
  console.log(`Voice canonical production-bundle browser smoke passed under strict self-only CSP; the real ?model=base route rendered the exact ignored-Base/local-Tiny migration note without a model selector; auto language: ${result.language}; browser JS heap after completion (JS-only, excludes WASM/worker/native peak): ${result.jsHeapUsedSize ?? 'unavailable'} bytes. The offline phase proves cached same-origin asset retrieval for this smoke only; it does not claim general Service Worker offline support.`)
} finally {
  releaseDelayedModelRequests()
  await closeServer(server, serverSockets)
  await rm(profile, { recursive: true, force: true })
}

function releaseDelayedModelRequests() {
  while (delayedModelReleases.length) delayedModelReleases.shift()()
}

async function assertProductionVoiceClosure() {
  for (const forbiddenPath of [
    join(distRoot, 'vendor', 'whisper'),
    join(distRoot, 'vendor', 'local-speech', 'whispercpp-v1.9.2-tiny-818710568da3ca15', 'build'),
    join(distRoot, 'scripts', 'fixtures'),
  ]) {
    if (await pathExists(forbiddenPath)) throw new Error(`Production output leaked a non-runtime Voice source path: ${forbiddenPath}`)
  }
  const runtimeRoot = join(distRoot, ...runtimeDirectory.split('/').filter(Boolean))
  const expectedRuntimeFiles = new Set([
    'voice-worker.js', 'whisper.js', 'whisper.wasm', 'ggml-tiny-q5_1.bin', 'PROVENANCE.txt', 'NOTICE.txt',
    'licenses/LICENSE-whisper.cpp.txt', 'licenses/LICENSE-OpenAI-Whisper.txt', 'licenses/LICENSE-Emscripten.txt',
    'licenses/LICENSE-LLVM-libcxx-Apache-2.0-with-LLVM-exception.txt', 'licenses/CREDITS-LLVM-libcxx.txt',
    'licenses/LICENSE-LLVM-libcxxabi-Apache-2.0-with-LLVM-exception.txt', 'licenses/CREDITS-LLVM-libcxxabi.txt',
    'licenses/LICENSE-LLVM-compiler-rt-Apache-2.0-with-LLVM-exception.txt', 'licenses/CREDITS-LLVM-compiler-rt.txt',
    'licenses/COPYRIGHT-Emscripten-musl.txt',
  ])
  const emittedRuntimeFiles = new Set((await collectRelativeFiles(runtimeRoot)).map((file) => file.split(sep).join('/')))
  if (emittedRuntimeFiles.size !== expectedRuntimeFiles.size
    || [...emittedRuntimeFiles].some((file) => !expectedRuntimeFiles.has(file))) {
    throw new Error(`Production output has an unexpected local-speech closure: ${[...emittedRuntimeFiles].join(', ')}`)
  }
}

function browserHarness(entry) {
  return `
import { mount } from ${JSON.stringify(`/${entry}`)}

const root = document.querySelector('#tool-root')
const smoke = document.querySelector('#smoke')
const route = {
  id: 'voice', slug: 'voice-memo-to-text', path: '/en/voice-memo-to-text/', categoryId: 'video_audio', category: 'Video & Audio',
  label: 'Voice memo to text', synonyms: [], description: '', accepts: ['audio/wav', '.wav'], produces: ['text/plain'],
  params: [], inputLimits: { max_input_bytes: 1073741824, max_files: 1, max_total_bytes: 1073741824 },
  localProcessing: true, title: '', meta: '', note: '', status: 'ready', faq: [],
}
let dispose
try {
  dispose = mount({ root, route, locale: 'en', params: { language: 'auto' } })
  const input = root.querySelector('#voice-file')
  const button = root.querySelector('#voice-go')
  const cancel = root.querySelector('#voice-cancel')
  const status = root.querySelector('#voice-status')
  const output = root.querySelector('#voice-output')
  const fixture = await fetch('/voice-smoke-fixture.wav').then((response) => response.blob())
  // Exercise the compiled UI's actual 1 GiB selection envelope without
  // allocating a 1 GiB fixture; input parsing is separately tested with real
  // sparse RIFF headers in the focused suite.
  const exactCap = declaredSizeFile(fixture, 'exact-cap.wav', 'audio/wav', 1073741824)
  choose(input, exactCap)
  await waitFor(() => !button.disabled, 5000)
  const overCap = declaredSizeFile(fixture, 'over-cap.wav', 'audio/wav', 1073741825)
  choose(input, overCap)
  await waitFor(() => button.disabled && /1 GiB/i.test(status.textContent || ''), 5000)
  choose(input, new File([fixture], 'voice-bilingual.wav', { type: 'audio/wav' }))
  await waitFor(() => !button.disabled, 5000)
  if (output.dataset.resultReady === 'true') throw new Error('Voice processing began before the explicit action.')
  if ((await control()).runtimeRequestedBeforeExplicitAction) throw new Error('Voice fetched a runtime before the explicit action.')

  document.body.dataset.phase = 'reject-redirect'
  await control('redirect')
  await control(undefined, true)
  button.click()
  await waitFor(() => /error/i.test(status.textContent || ''), 30_000)
  if (output.dataset.resultReady === 'true') throw new Error('Redirected local model response kept a transcript.')

  document.body.dataset.phase = 'cancel-model-load'
  await control('delay')
  button.click()
  await waitFor(async () => (await control()).modelNetworkRequests >= 2, 15000)
  cancel.click()
  await waitFor(() => /cancelled/i.test(status.textContent || ''), 15000)
  if (output.dataset.resultReady === 'true') throw new Error('Cancelled model load kept a partial transcript.')
  await control('normal')

  document.body.dataset.phase = 'transcribe-auto'
  button.click()
  await waitForVoiceResult(output, status, 7 * 60 * 1_000)
  const transcript = root.querySelector('#voice-text').value
  const lower = transcript.toLowerCase()
  if (!/(hallo|hello)/u.test(lower) || !/(welt|world)/u.test(lower) || !/(local|test)/u.test(lower)) {
    throw new Error('Tiny multilingual transcript missed expected bilingual fixture tokens: ' + transcript.slice(0, 300))
  }
  const language = root.querySelector('#voice-meta').textContent || ''
  if (!/^Detected language: (?!auto$)[a-z]{2,3}$/u.test(language.trim())) {
    throw new Error('Auto language did not return a concrete detected language: ' + language)
  }
  const download = root.querySelector('#voice-actions a[download]')
  if (!download || download.download !== 'voice-bilingual-transcript.txt' || !download.href.startsWith('blob:')) {
    throw new Error('Voice did not expose the expected local TXT export.')
  }

  document.body.dataset.phase = 'transcribe-compressed'
  await control('normal')
  const compressed = await fetch('/voice-smoke-fixture.m4a').then((response) => response.blob())
  choose(input, new File([compressed], 'voice-bilingual.m4a', { type: 'audio/mp4' }))
  await waitFor(() => !button.disabled, 5000)
  button.click()
  await waitForVoiceResult(output, status, 7 * 60 * 1_000)
  const compressedTranscript = root.querySelector('#voice-text').value.toLowerCase()
  if (!/(hallo|hello)/u.test(compressedTranscript) || !/(local|test)/u.test(compressedTranscript)) {
    throw new Error('Browser-decoded compressed fixture missed expected tokens: ' + compressedTranscript.slice(0, 300))
  }

  choose(input, new File([fixture], 'voice-bilingual.wav', { type: 'audio/wav' }))
  await waitFor(() => !button.disabled, 5000)

  document.body.dataset.phase = 'cancel-wasm'
  button.click()
  await waitFor(() => /Transcribing locally/i.test(status.textContent || ''), 90_000)
  cancel.click()
  await waitFor(() => /cancelled/i.test(status.textContent || ''), 30_000)
  if (output.dataset.resultReady === 'true') throw new Error('Cancelled WASM transcription kept a partial transcript.')

  document.body.dataset.phase = 'cached-offline-model'
  await control('offline')
  button.click()
  await waitForVoiceResult(output, status, 7 * 60 * 1_000)
  const cachedTranscript = root.querySelector('#voice-text').value.toLowerCase()
  if (!/(hallo|hello)/u.test(cachedTranscript) || !/(local|test)/u.test(cachedTranscript)) {
    throw new Error('Cached local model did not transcribe the fixture: ' + cachedTranscript.slice(0, 300))
  }
  document.body.dataset.smoke = 'ok'
  document.body.dataset.language = language.replace(/^Detected language:\\s*/u, '')
  document.body.dataset.jsHeapUsedSize = String(performance.memory?.usedJSHeapSize || '')
  smoke.textContent = transcript
} catch (error) {
  document.body.dataset.smoke = 'error'
  smoke.textContent = error instanceof Error ? error.stack || error.message : String(error)
} finally {
  dispose?.()
}

function choose(input, file) {
  const transfer = new DataTransfer()
  transfer.items.add(file)
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}
async function control(mode, explicitAction) {
  const parameters = new URLSearchParams()
  if (mode) parameters.set('mode', mode)
  if (explicitAction) parameters.set('explicit-action', '1')
  const response = await fetch('/voice-control' + (parameters.size ? '?' + parameters : ''))
  if (!response.ok) throw new Error('Voice smoke control endpoint failed.')
  return response.json()
}
function declaredSizeFile(blob, name, type, size) {
  const file = new File([blob], name, { type })
  Object.defineProperty(file, 'size', { configurable: true, value: size })
  return file
}
async function waitForVoiceResult(output, status, timeout) {
  await waitFor(() => {
    if (output.dataset.resultReady === 'true') return true
    const message = status.textContent?.trim() || ''
    if (status.classList.contains('error') || /^Error:/iu.test(message)) {
      throw new Error('Voice UI failed before a result: ' + message)
    }
    return false
  }, timeout)
}
async function waitFor(predicate, timeout) {
  const started = performance.now()
  while (performance.now() - started < timeout) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('Timed out waiting for voice processing.')
}
`
}

function applySecurityHeaders(response) {
  response.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "connect-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "style-src 'self'",
    "font-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; '))
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('X-Content-Type-Options', 'nosniff')
}

function safeDistPath(pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'
  const source = resolve(distRoot, relative)
  return source === distRoot || source.startsWith(`${distRoot}${sep}`) ? source : null
}

function send(response, status, type, body) {
  response.statusCode = status
  // Keep the smoke runner's server teardown deterministic even when Chrome or
  // its Service Worker exits between a response and the normal keep-alive
  // cleanup. This affects only the ephemeral localhost test server.
  response.setHeader('Connection', 'close')
  response.setHeader('Content-Type', type)
  response.setHeader('Content-Length', Buffer.byteLength(body))
  response.end(body)
}

function sendJson(response, status, body) {
  send(response, status, 'application/json;charset=utf-8', JSON.stringify(body))
}

function mimeType(path) {
  const extension = extname(path).toLowerCase()
  if (extension === '.html') return 'text/html;charset=utf-8'
  if (extension === '.js' || extension === '.mjs') return 'text/javascript;charset=utf-8'
  if (extension === '.css') return 'text/css;charset=utf-8'
  if (extension === '.json' || extension === '.webmanifest') return 'application/json;charset=utf-8'
  if (extension === '.wasm') return 'application/wasm'
  if (extension === '.wav') return 'audio/wav'
  if (extension === '.m4a') return 'audio/mp4'
  return 'application/octet-stream'
}

async function exists(path) {
  try {
    return (await stat(path)).isFile()
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function collectRelativeFiles(directory, relativePath = '') {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const childRelativePath = relativePath ? join(relativePath, entry.name) : entry.name
    if (entry.isDirectory()) files.push(...await collectRelativeFiles(join(directory, entry.name), childRelativePath))
    else if (entry.isFile()) files.push(childRelativePath)
  }
  return files
}

function listen(server) {
  return new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
}

function closeServer(server, sockets) {
  return new Promise((resolveClose) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(forceClose)
      resolveClose()
    }
    const forceClose = setTimeout(() => {
      server.closeAllConnections?.()
      for (const socket of sockets) socket.destroy()
      finish()
    }, 2_000)
    try {
      server.close(finish)
    } catch {
      finish()
    }
  })
}

async function runBrowser(command, args, timeoutMs, expectedOrigin, pageURL) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  let diagnostics = ''
  let resolveDebugger
  let rejectDebugger
  const debuggerURL = new Promise((resolveURL, rejectURL) => {
    resolveDebugger = resolveURL
    rejectDebugger = rejectURL
  })
  const record = (chunk) => {
    diagnostics = `${diagnostics}${chunk}`.slice(-8_000)
    const match = diagnostics.match(/DevTools listening on (ws:\/\/[^\s]+)/)
    if (match) resolveDebugger(match[1])
  }
  child.stdout.on('data', record)
  child.stderr.on('data', record)
  child.once('error', rejectDebugger)
  child.once('close', (code) => rejectDebugger(new Error(`Chrome exited early (${code}).\n${diagnostics}`)))
  // A CDP command otherwise remains pending forever if Chrome exits after the
  // websocket has opened. Resolve rather than reject this sentinel so normal
  // cleanup does not create an unhandled rejected promise.
  const childClosed = new Promise((resolveClosed) => {
    child.once('close', (code, signal) => {
      resolveClosed(new Error(`Chrome exited early (${code ?? signal ?? 'unknown'}).\n${diagnostics}`))
    })
  })

  let socket
  const externalRequests = []
  const cspViolations = []
  try {
    const browserURL = await withTimeout(debuggerURL, 10_000, 'Chrome did not expose DevTools.')
    const port = new URL(browserURL).port
    const target = await waitForTarget(port, timeoutMs)
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await withTimeout(new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', resolveOpen, { once: true })
      socket.addEventListener('error', () => rejectOpen(new Error('Could not connect to Chrome.')), { once: true })
    }), 10_000, 'Could not connect to Chrome.')
    const cdp = createCdpClient(socket, (event) => {
      if (event.method === 'Runtime.exceptionThrown') {
        diagnostics = `${diagnostics}\n${event.params?.exceptionDetails?.exception?.description || event.params?.exceptionDetails?.text || 'browser exception'}`.slice(-8_000)
      }
      if (event.method === 'Log.entryAdded') {
        const entry = event.params?.entry
        diagnostics = `${diagnostics}\n${entry?.text || ''}`.slice(-8_000)
        if (entry?.source === 'security') cspViolations.push(entry.text)
      }
      if (event.method === 'Network.requestWillBeSent') {
        const url = event.params?.request?.url
        if (typeof url === 'string' && /^https?:/u.test(url) && new URL(url).origin !== expectedOrigin) externalRequests.push(url)
      }
    })
    const commandCdp = (method, params) => raceBrowserExit(cdp(method, params), childClosed)
    await commandCdp('Runtime.enable')
    await commandCdp('Log.enable')
    await commandCdp('Network.enable')
    await commandCdp('Page.enable')
    await commandCdp('Page.navigate', { url: `${expectedOrigin}${legacyVoiceRoute.path}${legacyVoiceRoute.search}` })
    const legacyStarted = Date.now()
    let legacyState
    while (Date.now() - legacyStarted < 10_000) {
      const evaluated = await commandCdp('Runtime.evaluate', {
        expression: `(() => { const root = document.querySelector('#tool-root'); return { href: location.href, text: root?.textContent || '', migrationText: root?.querySelector('#voice-legacy-model-note')?.textContent || '', hasModelSelector: Boolean(root?.querySelector('#voice-model')), ready: document.readyState }; })()`,
        returnByValue: true,
      })
      legacyState = evaluated?.result?.result?.value
      if (legacyState?.ready === 'complete' && legacyState?.migrationText) break
      await delay(25)
    }
    const legacyUrl = `${expectedOrigin}${legacyVoiceRoute.path}${legacyVoiceRoute.search}`
    if (legacyState?.href !== legacyUrl
      || legacyState?.hasModelSelector
      || legacyState?.migrationText !== 'The Base selection from this old URL is ignored. This tool always uses the local Tiny model.') {
      throw new Error(`Production Voice legacy route did not render its exact Base-to-Tiny migration note: ${JSON.stringify(legacyState)}.`)
    }
    await commandCdp('Page.navigate', { url: pageURL })
    await commandCdp('Page.bringToFront')
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const evaluated = await commandCdp('Runtime.evaluate', {
        expression: `({ status: document.body?.dataset.smoke || 'loading', phase: document.body?.dataset.phase || '', text: document.querySelector('#smoke')?.textContent || '', language: document.body?.dataset.language || '', jsHeapUsedSize: document.body?.dataset.jsHeapUsedSize || '' })`,
        returnByValue: true,
      })
      const state = evaluated?.result?.result?.value
      if (state?.status === 'ok' || state?.status === 'error') return { ...state, diagnostics, externalRequests, cspViolations }
      await delay(250)
    }
    throw new Error(`Voice browser smoke exceeded ${timeoutMs} ms.\n${diagnostics}`)
  } finally {
    if (socket?.readyState === WebSocket.OPEN) socket.close()
    child.kill('SIGTERM')
    await waitForChildClose(child)
  }
}

async function waitForTarget(port, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < Math.min(timeoutMs, 10_000)) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      const target = targets.find((candidate) => candidate.type === 'page')
      if (target) return target
    } catch {
      // Chrome may advertise DevTools before the endpoint is available.
    }
    await delay(100)
  }
  throw new Error('Chrome did not expose a page target.')
}

function createCdpClient(socket, onEvent) {
  let nextId = 0
  const pending = new Map()
  let closedError
  const failPending = (error) => {
    if (closedError) return
    closedError = error
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (!message.id) {
      onEvent(message)
      return
    }
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message)
  })
  socket.addEventListener('error', () => failPending(new Error('Chrome DevTools connection failed.')), { once: true })
  socket.addEventListener('close', () => failPending(new Error('Chrome DevTools connection closed.')), { once: true })
  return (method, params = {}) => new Promise((resolveRequest, rejectRequest) => {
    if (closedError || socket.readyState !== WebSocket.OPEN) {
      rejectRequest(closedError || new Error('Chrome DevTools connection is not open.'))
      return
    }
    const id = ++nextId
    pending.set(id, { resolve: resolveRequest, reject: rejectRequest })
    try {
      socket.send(JSON.stringify({ id, method, params }))
    } catch (error) {
      pending.delete(id)
      rejectRequest(error)
    }
  })
}

async function raceBrowserExit(command, childClosed) {
  const outcome = await Promise.race([
    command.then((value) => ({ value }), (error) => ({ error })),
    childClosed.then((error) => ({ error })),
  ])
  if (outcome.error) throw outcome.error
  return outcome.value
}

function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolveValue, rejectValue) => {
    const timer = setTimeout(() => rejectValue(new Error(message)), timeoutMs)
    void promise.then((value) => {
      clearTimeout(timer)
      resolveValue(value)
    }, (error) => {
      clearTimeout(timer)
      rejectValue(error)
    })
  })
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds))
}

function waitForChildClose(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolveClose) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 2_000)
    child.once('close', () => {
      clearTimeout(timer)
      resolveClose()
    })
  })
}

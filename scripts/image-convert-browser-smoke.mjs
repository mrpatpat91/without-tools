import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const manifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
const convertEntry = manifest['src/tools/convert.ts']?.file
if (typeof convertEntry !== 'string' || !await isFile(join(distRoot, convertEntry))) {
  throw new Error('The production image-convert entry is missing. Build the site first.')
}
const allowedPaths = new Set(['/image-convert-smoke.html', '/image-convert-smoke.js', '/image-convert-bootstrap.js', '/manifest.webmanifest', `/${convertEntry}`])
collectManifestPaths(manifest, 'src/tools/convert.ts', allowedPaths, new Set())
const imageWorkerPath = await collectReferencedImageWorker(allowedPaths)
const heicFixture = await createHeicFixture()
if (heicFixture) allowedPaths.add('/fixture.heic')
for (const icon of JSON.parse(await readFile(join(distRoot, 'manifest.webmanifest'), 'utf8')).icons ?? []) {
  if (typeof icon?.src === 'string' && icon.src.startsWith('/')) allowedPaths.add(icon.src)
}
const profile = await mkdtemp(join(tmpdir(), 'without-image-convert-chrome-'))
const requests = []
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push({ method: request.method ?? 'GET', path: url.pathname, search: url.search })
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'")
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (url.search) return send(response, 400, 'text/plain;charset=utf-8', 'queries are forbidden')
    if (url.pathname === '/image-convert-smoke.html') {
      return send(response, 200, 'text/html;charset=utf-8', '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"> <script src="/image-convert-bootstrap.js"></script></head><body data-smoke="running"><div id="app"></div><main id="tool-root"></main><pre id="smoke">running</pre><script type="module" src="/image-convert-smoke.js"></script></body></html>')
    }
    if (url.pathname === '/image-convert-bootstrap.js') {
      return send(response, 200, 'text/javascript;charset=utf-8', `
        const nativeCreateObjectURL = URL.createObjectURL.bind(URL)
        const nativeRevokeObjectURL = URL.revokeObjectURL.bind(URL)
        const smokeBlobs = new Map()
        URL.createObjectURL = (value) => {
          const href = nativeCreateObjectURL(value)
          if (value instanceof Blob) smokeBlobs.set(href, value)
          return href
        }
        URL.revokeObjectURL = (href) => {
          smokeBlobs.delete(String(href))
          nativeRevokeObjectURL(href)
        }
        window.__withoutSmokeBlobs = smokeBlobs
        let prototype = navigator
        while (prototype) {
          const descriptor = Object.getOwnPropertyDescriptor(prototype, 'serviceWorker')
          if (descriptor?.configurable) delete prototype.serviceWorker
          prototype = Object.getPrototypeOf(prototype)
        }
      `)
    }
    if (url.pathname === '/image-convert-smoke.js') {
      return send(response, 200, 'text/javascript;charset=utf-8', browserHarness(convertEntry, Boolean(heicFixture)))
    }
    if (url.pathname === '/fixture.heic' && heicFixture) return send(response, 200, 'image/heic', heicFixture.bytes)
    const source = safeDistPath(url.pathname)
    const isHeicLazyAsset = Boolean(heicFixture) && (url.pathname.startsWith('/vendor/libheif/') || url.pathname.startsWith('/assets/'))
    if (!source || (!allowedPaths.has(url.pathname) && !isHeicLazyAsset) || !await isFile(source)) return send(response, 404, 'text/plain;charset=utf-8', 'not found')
    return send(response, 200, mimeType(source), await readFile(source))
  } catch (error) {
    return send(response, 500, 'text/plain;charset=utf-8', error instanceof Error ? error.stack || error.message : String(error))
  }
})
try {
  await new Promise((resolveListen, rejectListen) => { server.once('error', rejectListen); server.listen(0, '127.0.0.1', resolveListen) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not resolve the image-convert browser-smoke port.')
  const origin = `http://127.0.0.1:${address.port}`
  const result = await runBrowser(
    process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ['--headless=new', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'],
    origin,
    `${origin}/image-convert-smoke.html`,
    30_000,
  )
  if (result.status !== 'ok') throw new Error(`Image-convert browser smoke failed: ${result.text}\nRequests: ${JSON.stringify(requests)}\n${result.diagnostics}`)
  if (result.runtimeExceptions.length) throw new Error(`Image-convert browser smoke observed runtime exceptions: ${result.runtimeExceptions.join('\n')}`)
  if (result.externalRequests.length) throw new Error(`Image-convert browser smoke made external requests: ${result.externalRequests.join('\n')}`)
  if (result.cspViolations.length) throw new Error(`Image-convert browser smoke triggered CSP violations: ${result.cspViolations.join('\n')}`)
  if (result.httpErrors.length) throw new Error(`Image-convert browser smoke received HTTP errors: ${JSON.stringify(result.httpErrors)}`)
  if (!/^[a-f0-9]{64}$/u.test(result.sha256 ?? '') || !Number.isSafeInteger(result.outputBytes) || result.outputBytes < 1) {
    throw new Error(`Image-convert browser smoke did not return a bounded output identity: ${JSON.stringify({ sha256: result.sha256, outputBytes: result.outputBytes })}`)
  }
  const unexpectedRequests = requests.filter(({ method, path, search }) => {
    if (!['GET', 'HEAD'].includes(method) || search) return true
    if (allowedPaths.has(path)) return false
    if (heicFixture && (path.startsWith('/vendor/libheif/') || path.startsWith('/assets/'))) return false
    return true
  })
  if (unexpectedRequests.length) throw new Error(`Image-convert browser smoke made an unexpected same-origin request: ${JSON.stringify(unexpectedRequests)}`)
  if (!requests.some(({ path }) => path === `/${convertEntry}`)) throw new Error('Browser never loaded the emitted image-convert route chunk.')
  const imageWorkerRequests = requests.filter(({ method, path, search }) => method === 'GET' && path === imageWorkerPath && search === '')
  if (imageWorkerRequests.length < 1) throw new Error(`Expected at least one emitted image-decode worker request, observed ${JSON.stringify(imageWorkerRequests)}.`)
  if (heicFixture && result.heicConverted !== 'true') throw new Error(`Image-convert browser smoke did not exercise HEIC WASM conversion: ${JSON.stringify(result)}`)
  console.log(`Image-convert production-bundle browser smoke passed: emitted route chunk produced and independently decoded an exact 3x2 PNG (${result.outputBytes} bytes, SHA-256 ${result.sha256})${heicFixture ? ' and decoded a real HEIC fixture locally in Chrome via libheif-js WASM' : ''} under self-only CSP with only ${requests.length} same-origin static GET/HEAD requests.`)
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(profile, { recursive: true, force: true })
  if (heicFixture) await rm(heicFixture.dir, { recursive: true, force: true })
}

function browserHarness(convertEntry, hasHeicFixture) {
  return `
const root = document.querySelector('#tool-root')
const smoke = document.querySelector('#smoke')
let dispose
try {
  const { mount } = await import(${JSON.stringify(`/${convertEntry}`)})
  dispose = mount({ root, route: {}, locale: 'en', params: { to: 'png' } })
  const source = document.createElement('canvas')
  source.width = 3; source.height = 2
  const context = source.getContext('2d')
  context.fillStyle = '#e12d39'; context.fillRect(0, 0, 1, 2)
  context.fillStyle = '#1a9b55'; context.fillRect(1, 0, 1, 2)
  context.fillStyle = '#2864d7'; context.fillRect(2, 0, 1, 2)
  const sourceBlob = await new Promise((resolve, reject) => source.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Fixture PNG export failed.')), 'image/png'))
  const sourceCheck = await createImageBitmap(sourceBlob)
  if (sourceCheck.width !== 3 || sourceCheck.height !== 2) throw new Error('Fixture PNG did not decode before selection.')
  sourceCheck.close()
  source.width = 0; source.height = 0
  const input = root.querySelector('#conv-file')
  const action = root.querySelector('#conv-go')
  const result = root.querySelector('#conv-result')
  const transfer = new DataTransfer()
  transfer.items.add(new File([sourceBlob], 'fixture.png', { type: 'image/png' }))
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  if (action.disabled) throw new Error('Image converter did not accept the real PNG fixture.')
  action.click()
  await waitFor(() => Boolean(result.dataset.resultReady) || /error|failed/i.test(root.querySelector('#conv-status')?.textContent || ''), 15_000)
  const link = result.querySelector('[data-result-download]')
  if (!link?.href.startsWith('blob:') || link.download !== 'fixture.png') throw new Error('Image converter did not publish the expected PNG result: ' + JSON.stringify({ resultText: result.textContent || '', status: root.querySelector('#conv-status')?.textContent || '', downloads: result.querySelectorAll('[data-result-download]').length, download: link?.download || '', href: link?.href || '' }))
  const output = window.__withoutSmokeBlobs?.get(link.href)
  if (!(output instanceof Blob)) throw new Error('Image converter output Blob was not observable before revocation.')
  if (output.type !== 'image/png' || output.size < 1) throw new Error('Image converter published an empty or mistyped result.')
  const decoded = await createImageBitmap(output)
  try {
    if (decoded.width !== 3 || decoded.height !== 2) throw new Error('Image converter output geometry did not survive independent decoding.')
    const check = document.createElement('canvas')
    check.width = decoded.width; check.height = decoded.height
    check.getContext('2d').drawImage(decoded, 0, 0)
    const pixels = check.getContext('2d').getImageData(0, 0, 3, 2).data
    const expected = [[225,45,57],[26,155,85],[40,100,215]]
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 3; x += 1) {
        const offset = (y * 3 + x) * 4
        if (expected[x].some((value, channel) => Math.abs(pixels[offset + channel] - value) > 2) || pixels[offset + 3] !== 255) {
          throw new Error('Image converter output pixels did not survive PNG round-trip.')
        }
      }
    }
    check.width = 0; check.height = 0
  } finally { decoded.close() }
  const digest = await crypto.subtle.digest('SHA-256', await output.arrayBuffer())
  document.body.dataset.outputSha256 = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
  document.body.dataset.outputBytes = String(output.size)
  if (${JSON.stringify(hasHeicFixture)}) {
    const heicResponse = await fetch('/fixture.heic')
    if (!heicResponse.ok) throw new Error('HEIC fixture was not served to the browser.')
    const heicBlob = await heicResponse.blob()
    const heicTransfer = new DataTransfer()
    heicTransfer.items.add(new File([heicBlob], 'macbook.heic', { type: 'image/heic' }))
    input.files = heicTransfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => !action.disabled, 5_000)
    action.click()
    await waitFor(() => result.dataset.resultReady === 'true' && Boolean(result.querySelector('[data-result-download]')), 20_000)
    const heicDownload = result.querySelector('[data-result-download]')
    const heicOut = window.__withoutSmokeBlobs.get(heicDownload?.getAttribute('href') || '')
    if (!(heicOut instanceof Blob) || heicOut.size < 10) {
      throw new Error('HEIC WASM conversion did not produce a valid output blob.')
    }
    document.body.dataset.heicConverted = 'true'
  }
  document.body.dataset.smoke = 'ok'; smoke.textContent = 'ok'
} catch (error) {
  document.body.dataset.smoke = 'error'; smoke.textContent = error instanceof Error ? error.stack || error.message : String(error)
} finally { dispose?.() }
function waitFor(predicate, timeout) { const started = performance.now(); return new Promise((resolve, reject) => { const check = () => predicate() ? resolve() : performance.now() - started >= timeout ? reject(new Error('Timed out waiting for image converter output.')) : setTimeout(check, 25); check() }) }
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

async function collectReferencedImageWorker(paths) {
  const matches = new Set()
  for (const path of paths) {
    if (!path.endsWith('.js')) continue
    const source = safeDistPath(path)
    if (!source || !await isFile(source)) continue
    for (const match of (await readFile(source, 'utf8')).matchAll(/\/assets\/image-decode\.worker-[A-Za-z0-9_-]+\.js/gu)) {
      matches.add(match[0])
    }
  }
  if (matches.size !== 1) throw new Error(`Expected one emitted image-decode worker, found ${matches.size}.`)
  const [match] = matches
  paths.add(match)
  return match
}

async function createHeicFixture() {
  const fixtureDir = await mkdtemp(join(tmpdir(), 'without-heic-fixture-'))
  const output = join(fixtureDir, 'fixture.heic')
  const result = spawnSync('/usr/bin/sips', [
    '-s',
    'format',
    'heic',
    join(projectRoot, 'public', 'pwa-192.png'),
    '--out',
    output,
  ], { encoding: 'utf8' })
  if (result.status !== 0) {
    await rm(fixtureDir, { recursive: true, force: true })
    console.warn(`Skipping HEIC Chrome-rejection subcase because /usr/bin/sips could not create a fixture: ${result.stderr || result.stdout || result.error?.message || 'unknown error'}`)
    return null
  }
  const bytes = await readFile(output)
  if (bytes.byteLength < 1) {
    await rm(fixtureDir, { recursive: true, force: true })
    throw new Error('sips created an empty HEIC fixture.')
  }
  return { bytes, dir: fixtureDir }
}

function send(response, status, type, body) {
  response.statusCode = status
  response.setHeader('Content-Type', type)
  response.end(body)
}

function safeDistPath(pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '')
  if (!relative) return null
  const source = resolve(distRoot, relative)
  return source.startsWith(`${distRoot}${sep}`) ? source : null
}

function mimeType(path) {
  const extension = extname(path).toLowerCase()
  if (extension === '.js' || extension === '.mjs') return 'text/javascript;charset=utf-8'
  if (extension === '.css') return 'text/css;charset=utf-8'
  if (extension === '.wasm') return 'application/wasm'
  if (extension === '.json' || extension === '.webmanifest') return 'application/json;charset=utf-8'
  return 'application/octet-stream'
}

async function isFile(path) {
  try { return (await stat(path)).isFile() } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

async function runBrowser(command, args, origin, url, timeoutMs) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  let diagnostics = ''
  let resolveDebugger
  let rejectDebugger
  const debuggerURL = new Promise((resolveURL, rejectURL) => { resolveDebugger = resolveURL; rejectDebugger = rejectURL })
  const record = (chunk) => { diagnostics = `${diagnostics}${chunk}`.slice(-8_000); const match = diagnostics.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) resolveDebugger(match[1]) }
  child.stdout.on('data', record); child.stderr.on('data', record); child.once('error', rejectDebugger); child.once('close', (code) => rejectDebugger(new Error(`Chrome exited early (${code}).\n${diagnostics}`)))
  let socket
  const externalRequests = []
  const cspViolations = []
  const runtimeExceptions = []
  const httpErrors = []
  try {
    const browserURL = await withTimeout(debuggerURL, 10_000, 'Chrome did not expose DevTools.')
    const target = await waitForTarget(new URL(browserURL).port, timeoutMs)
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await withTimeout(new Promise((resolveOpen, rejectOpen) => { socket.addEventListener('open', resolveOpen, { once: true }); socket.addEventListener('error', () => rejectOpen(new Error('Could not connect to Chrome.')), { once: true }) }), 10_000, 'Could not connect to Chrome.')
    const cdp = createCdpClient(socket, (event) => {
      if (event.method === 'Runtime.exceptionThrown') {
        const message = event.params?.exceptionDetails?.exception?.description || event.params?.exceptionDetails?.text || 'browser exception'
        runtimeExceptions.push(message); diagnostics = `${diagnostics}\n${message}`.slice(-8_000)
      }
      if (event.method === 'Runtime.consoleAPICalled') diagnostics = `${diagnostics}\nconsole: ${event.params?.args?.map((item) => item.value ?? item.description ?? '').join(' ') || ''}`.slice(-8_000)
      if (event.method === 'Log.entryAdded') {
        diagnostics = `${diagnostics}\n${event.params?.entry?.text || ''}`.slice(-8_000)
        if (event.params?.entry?.source === 'security') cspViolations.push(event.params.entry.text)
      }
      if (event.method === 'Network.requestWillBeSent') { const requested = event.params?.request?.url; if (typeof requested === 'string' && /^https?:/u.test(requested) && new URL(requested).origin !== origin) externalRequests.push(requested) }
      if (event.method === 'Network.responseReceived' && event.params?.response?.status >= 400) httpErrors.push({ status: event.params.response.status, url: event.params.response.url })
    })
    await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Network.enable'); await cdp('Page.enable')
    const navigation = await cdp('Page.navigate', { url })
    if (navigation?.result?.errorText) throw new Error(`Image-convert harness navigation failed: ${navigation.result.errorText}`)
    const started = Date.now()
    let lastState
    while (Date.now() - started < timeoutMs) {
      const evaluated = await cdp('Runtime.evaluate', { expression: `({ href: location.href, ready: document.readyState, status: document.body?.dataset.smoke || 'loading', text: document.querySelector('#smoke')?.textContent || '', sha256: document.body?.dataset.outputSha256 || '', outputBytes: Number(document.body?.dataset.outputBytes || 0), heicConverted: document.body?.dataset.heicConverted || '' })`, returnByValue: true })
      lastState = evaluated?.result?.result?.value
      if (lastState?.href !== url) throw new Error(`Image-convert harness left its exact URL: ${JSON.stringify(lastState)}.`)
      if (lastState?.status === 'ok' || lastState?.status === 'error') return { ...lastState, diagnostics, externalRequests, cspViolations, runtimeExceptions, httpErrors }
      await sleep(50)
    }
    throw new Error(`Image-convert browser smoke exceeded ${timeoutMs} ms at ${JSON.stringify(lastState)}.\n${diagnostics}`)
  } finally {
    if (socket?.readyState === WebSocket.OPEN) socket.close()
    child.kill('SIGTERM')
    await waitForChildClose(child)
  }
}

async function waitForTarget(port, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < Math.min(timeoutMs, 10_000)) {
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

async function waitForChildClose(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise((resolveClose) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolveClose() }, 2_000); child.once('close', () => { clearTimeout(timer); resolveClose() }) })
}

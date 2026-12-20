import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const manifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
const ocrEntry = manifest['src/tools/ocr.ts']?.file
if (!ocrEntry) throw new Error('The production manifest does not contain the OCR route. Build the site first.')
const pdfFixture = await createPdfFixture()

const profile = await mkdtemp(join(tmpdir(), 'without-ocr-chrome-'))
const requests = []
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(url.pathname)
    response.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "connect-src 'self'",
      "img-src 'self' data: blob:",
      "style-src 'self'",
      "worker-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; '))
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')

    if (url.pathname === '/ocr-smoke.html') {
      send(response, 200, 'text/html;charset=utf-8', '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OCR smoke</title></head><body data-smoke="running"><div id="app"></div><main id="tool-root"></main><pre id="smoke">running</pre><script type="module" src="/ocr-smoke.js"></script></body></html>')
      return
    }
    if (url.pathname === '/ocr-smoke.js') {
      send(response, 200, 'text/javascript;charset=utf-8', browserHarness(ocrEntry))
      return
    }
    if (url.pathname === '/ocr-smoke-fixture.pdf') {
      send(response, 200, 'application/pdf', pdfFixture)
      return
    }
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

try {
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not resolve the browser smoke-test port.')
  const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const origin = `http://127.0.0.1:${address.port}`
  const pageURL = `${origin}/ocr-smoke.html`
  const result = await runBrowser(chrome, [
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
  ], 180_000, origin, pageURL)
  if (result.status !== 'ok') {
    throw new Error(`OCR browser smoke test failed: ${result.text}\nRoute status: ${result.routeStatus}\nRequests:\n${requests.join('\n')}\n${result.diagnostics}`)
  }
  if (result.externalRequests.length) throw new Error(`OCR made external browser requests:\n${result.externalRequests.join('\n')}`)
  if (result.cspViolations.length) throw new Error(`OCR triggered CSP violations:\n${result.cspViolations.join('\n')}`)
  const forbiddenRequests = requests.filter((path) => path.startsWith('//') || /(?:cdn|tessdata|jsdelivr)/i.test(path))
  if (forbiddenRequests.length) throw new Error(`Unexpected OCR request paths: ${forbiddenRequests.join(', ')}`)
  for (const requiredRuntimeRequest of [
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/worker.min.js',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.js',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.wasm',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/deu.traineddata.gz',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/eng.traineddata.gz',
  ]) {
    if (!requests.includes(requiredRuntimeRequest)) {
      throw new Error(`OCR did not request the production runtime asset: ${requiredRuntimeRequest}`)
    }
  }
  console.log('OCR browser smoke test passed under the strict self-only runtime CSP.')
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(profile, { recursive: true, force: true })
}

function browserHarness(entry) {
  return `
import { mount } from ${JSON.stringify(`/${entry}`)}

const root = document.querySelector('#tool-root')
const smoke = document.querySelector('#smoke')
const route = {
  id: 'ocr', slug: 'text-recognition', path: '/en/text-recognition/', categoryId: 'pdf', category: 'PDF',
  label: 'Text recognition', synonyms: [], description: '', accepts: ['image/png', '.png', 'application/pdf', '.pdf'],
  produces: ['text/plain'], params: [], inputLimits: { max_input_bytes: 157286400, max_files: 1, max_total_bytes: 157286400 },
  localProcessing: true, title: '', meta: '', note: '', status: 'ready', faq: [],
}

let dispose
try {
  dispose = mount({ root, route, locale: 'en', params: {} })
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 260
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#000'
  context.font = '700 96px Arial, sans-serif'
  context.fillText('WITHOUT OCR 2026', 55, 165)
  const blob = await new Promise((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error('PNG fixture failed.')), 'image/png'))
  const transfer = new DataTransfer()
  transfer.items.add(new File([blob], 'without-ocr.png', { type: 'image/png' }))
  const input = root.querySelector('#ocr-file')
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  const button = root.querySelector('#ocr-go')
  await waitFor(() => !button.disabled, 5000)
  await new Promise((resolve) => setTimeout(resolve, 100))
  if (root.querySelector('#ocr-output')?.dataset.resultReady === 'true') throw new Error('OCR started without an explicit action.')
  button.click()
  await waitFor(() => root.querySelector('#ocr-output')?.dataset.resultReady === 'true', 110000)
  const textarea = root.querySelector('#ocr-text')
  const recognisedText = textarea.value
  if (!/WITHOUT/i.test(recognisedText) || !/2026/.test(recognisedText)) throw new Error('Unexpected OCR output: ' + recognisedText.slice(0, 200))
  const firstDownload = root.querySelector('#ocr-actions a[download]')
  if (!firstDownload || firstDownload.download !== 'without-ocr.txt' || !firstDownload.href.startsWith('blob:')) {
    throw new Error('OCR did not expose the expected local TXT export.')
  }
  const firstDownloadURL = firstDownload.href
  textarea.value += '\\nEDITED LOCALLY'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  const editedDownload = root.querySelector('#ocr-actions a[download]')
  if (!editedDownload || editedDownload.href === firstDownloadURL || editedDownload.download !== 'without-ocr.txt') {
    throw new Error('Editing the OCR result did not refresh its local TXT export.')
  }
  textarea.value = 'x'.repeat(textarea.maxLength + 1)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  if (root.querySelector('#ocr-actions a[download]')) throw new Error('Oversized edited OCR text kept an export.')
  if (!/2,000,000/.test(root.querySelector('#ocr-status')?.textContent || '')) {
    throw new Error('Oversized edited OCR text did not report its explicit limit.')
  }

  const pdfBlob = await fetch('/ocr-smoke-fixture.pdf').then((response) => response.blob())
  const pdfTransfer = new DataTransfer()
  pdfTransfer.items.add(new File([pdfBlob], 'without-ocr.pdf', { type: 'application/pdf' }))
  input.files = pdfTransfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await waitFor(() => !button.disabled, 5000)
  if (root.querySelector('#ocr-output')?.dataset.resultReady === 'true') throw new Error('PDF OCR started without an explicit action.')
  button.click()
  await waitFor(() => root.querySelector('#ocr-output')?.dataset.resultReady === 'true', 110000)
  const pdfText = textarea.value
  if (!/WITHOUT/i.test(pdfText) || !/PDF/i.test(pdfText) || !/OCR/i.test(pdfText)) {
    throw new Error('Unexpected PDF OCR output: ' + pdfText.slice(0, 200))
  }
  const pdfDownload = root.querySelector('#ocr-actions a[download]')
  if (!pdfDownload || pdfDownload.download !== 'without-ocr.txt' || !pdfDownload.href.startsWith('blob:')) {
    throw new Error('PDF OCR did not expose the expected local TXT export.')
  }

  await waitFor(() => !button.disabled, 10000)
  button.click()
  const cancelButton = root.querySelector('#ocr-cancel')
  await waitFor(() => !cancelButton.hidden, 5000)
  cancelButton.click()
  await waitFor(() => /cancelled/i.test(root.querySelector('#ocr-status')?.textContent || ''), 60000)
  if (root.querySelector('#ocr-output')?.dataset.resultReady === 'true') throw new Error('Cancelled OCR kept a partial result.')
  document.body.dataset.smoke = 'ok'
  smoke.textContent = recognisedText + '\\n' + pdfText
} catch (error) {
  document.body.dataset.smoke = 'error'
  smoke.textContent = error instanceof Error ? error.stack || error.message : String(error)
} finally {
  dispose?.()
}

function waitFor(predicate, timeout) {
  const started = performance.now()
  return new Promise((resolve, reject) => {
    const check = () => {
      if (predicate()) resolve()
      else if (performance.now() - started >= timeout) reject(new Error('Timed out waiting for OCR.'))
      else setTimeout(check, 50)
    }
    check()
  })
}
`
}

async function createPdfFixture() {
  const document = await PDFDocument.create()
  const page = document.addPage([720, 320])
  const font = await document.embedFont(StandardFonts.HelveticaBold)
  page.drawText('WITHOUT PDF OCR 2026', {
    x: 44,
    y: 126,
    size: 64,
    font,
    color: rgb(0, 0, 0),
  })
  return document.save({ useObjectStreams: false })
}

function safeDistPath(pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'
  const source = resolve(distRoot, relative)
  return source === distRoot || source.startsWith(`${distRoot}${sep}`) ? source : null
}

function send(response, status, type, body) {
  response.statusCode = status
  response.setHeader('Content-Type', type)
  response.end(body)
}

function mimeType(path) {
  const extension = extname(path).toLowerCase()
  if (extension === '.html') return 'text/html;charset=utf-8'
  if (extension === '.js' || extension === '.mjs') return 'text/javascript;charset=utf-8'
  if (extension === '.css') return 'text/css;charset=utf-8'
  if (extension === '.json' || extension === '.webmanifest') return 'application/json;charset=utf-8'
  if (extension === '.wasm') return 'application/wasm'
  if (extension === '.gz') return 'application/gzip'
  if (extension === '.png') return 'image/png'
  if (extension === '.svg') return 'image/svg+xml'
  if (extension === '.ttf') return 'font/ttf'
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
  child.once('close', (code) => rejectDebugger(new Error(`Chrome exited before the smoke test completed (${code}).\n${diagnostics}`)))

  let socket
  const externalRequests = []
  const cspViolations = []
  try {
    const browserURL = await withTimeout(debuggerURL, 10_000, 'Chrome did not expose a DevTools endpoint.')
    const port = new URL(browserURL).port
    const target = await waitForTarget(port, timeoutMs)
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await withTimeout(new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', resolveOpen, { once: true })
      socket.addEventListener('error', () => rejectOpen(new Error('Could not connect to the Chrome page target.')), { once: true })
    }), 10_000, 'Could not connect to the Chrome page target.')

    const cdp = createCdpClient(socket, (event) => {
      if (event.method === 'Runtime.exceptionThrown') {
        const description = event.params?.exceptionDetails?.exception?.description
          || event.params?.exceptionDetails?.text
          || 'Uncaught browser exception'
        diagnostics = `${diagnostics}\n${description}`.slice(-8_000)
      }
      if (event.method === 'Log.entryAdded') {
        const entry = event.params?.entry
        const message = entry?.text || ''
        diagnostics = `${diagnostics}\n${message}`.slice(-8_000)
        if (entry?.source === 'security') cspViolations.push(message)
      }
      if (event.method === 'Network.requestWillBeSent') {
        const url = event.params?.request?.url
        if (typeof url === 'string' && /^https?:/u.test(url) && new URL(url).origin !== expectedOrigin) {
          externalRequests.push(url)
        }
      }
    })
    await cdp('Runtime.enable')
    await cdp('Log.enable')
    await cdp('Network.enable')
    await cdp('Page.enable')
    await cdp('Page.navigate', { url: pageURL })

    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const evaluated = await cdp('Runtime.evaluate', {
        expression: `({ status: document.body?.dataset.smoke || 'loading', text: document.querySelector('#smoke')?.textContent || '', routeStatus: document.querySelector('#ocr-status')?.textContent || '' })`,
        returnByValue: true,
      })
      const state = evaluated?.result?.result?.value
      if (state?.status === 'ok' || state?.status === 'error') {
        return { ...state, diagnostics, externalRequests, cspViolations }
      }
      await delay(250)
    }
    const evaluated = await cdp('Runtime.evaluate', {
      expression: `({ status: document.body?.dataset.smoke || 'loading', text: document.querySelector('#smoke')?.textContent || '', html: document.documentElement.outerHTML })`,
      returnByValue: true,
    })
    const state = evaluated?.result?.result?.value || {}
    throw new Error(`Browser smoke test exceeded ${timeoutMs} ms while status was ${state.status || 'unknown'}.\n${state.text || ''}\n${state.html || ''}\n${diagnostics}`)
  } finally {
    if (socket?.readyState === WebSocket.OPEN) socket.close()
    child.kill('SIGTERM')
    await waitForChildClose(child)
  }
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

async function waitForTarget(port, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < Math.min(timeoutMs, 10_000)) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      const target = targets.find((candidate) => candidate.type === 'page')
      if (target) return target
    } catch {
      // Chrome may advertise DevTools just before the HTTP endpoint is ready.
    }
    await delay(100)
  }
  throw new Error('Chrome did not expose the OCR page target.')
}

function createCdpClient(socket, onEvent) {
  let nextId = 0
  const pending = new Map()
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
  return (method, params = {}) => new Promise((resolveRequest, rejectRequest) => {
    const id = ++nextId
    pending.set(id, { resolve: resolveRequest, reject: rejectRequest })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolveValue, rejectValue) => {
    const timer = setTimeout(() => rejectValue(new Error(message)), timeoutMs)
    void promise.then(
      (value) => {
        clearTimeout(timer)
        resolveValue(value)
      },
      (error) => {
        clearTimeout(timer)
        rejectValue(error)
      },
    )
  })
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds))
}

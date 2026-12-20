import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { degrees, PDFDocument, rgb } from 'pdf-lib'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const manifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
const redactEntry = manifest['src/tools/redact.ts']?.file
const pdfjsEntry = manifest['src/utils/pdfjs.ts']?.file
const cssEntry = manifest['index.html']?.css?.[0]
if (!redactEntry || !pdfjsEntry || !cssEntry) throw new Error('The production redact/PDF.js/CSS entries are missing. Build the site first.')
const fixture = await createFixture()
const staleFixture = await createStaleFixture()
const profile = await mkdtemp(join(tmpdir(), 'without-redact-chrome-'))
const requests = []
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(url.pathname)
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'")
    if (url.pathname === '/pdf-redact-smoke.html') return send(response, 200, 'text/html;charset=utf-8', `<!doctype html><html><head><link rel="stylesheet" href="/${cssEntry}"></head><body data-smoke="running"><div id="app"></div><main id="tool-root"></main><pre id="smoke">running</pre><script type="module" src="/pdf-redact-smoke.js"></script></body></html>`)
    if (url.pathname === '/pdf-redact-smoke.js') return send(response, 200, 'text/javascript;charset=utf-8', browserHarness(redactEntry, pdfjsEntry))
    if (url.pathname === '/pdf-redact-fixture.pdf') return send(response, 200, 'application/pdf', fixture)
    if (url.pathname === '/pdf-redact-stale-fixture.pdf') return send(response, 200, 'application/pdf', staleFixture)
    const source = safeDistPath(url.pathname)
    if (!source || !await exists(source)) return send(response, 404, 'text/plain;charset=utf-8', 'not found')
    return send(response, 200, mimeType(source), await readFile(source))
  } catch (error) { send(response, 500, 'text/plain;charset=utf-8', error instanceof Error ? error.message : String(error)) }
})

try {
  await new Promise((resolveListen, rejectListen) => { server.once('error', rejectListen); server.listen(0, '127.0.0.1', resolveListen) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not resolve the browser smoke-test port.')
  const origin = `http://127.0.0.1:${address.port}`
  const result = await withTimeout(runBrowser(
    process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ['--headless=new', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'],
    60_000,
    origin,
    `${origin}/pdf-redact-smoke.html`,
  ), 65_000, 'PDF-redact browser smoke exceeded its outer hard timeout.')
  if (result.status !== 'ok') throw new Error(`PDF-redact browser smoke failed: ${result.text}\nRequests: ${requests.join(', ')}\n${result.diagnostics}`)
  if (result.externalRequests.length) throw new Error(`PDF redaction made external requests: ${result.externalRequests.join('\n')}`)
  if (result.cspViolations.length) throw new Error(`PDF redaction triggered CSP violations: ${result.cspViolations.join('\n')}`)
  console.log('PDF-redact browser smoke passed: replaced-file race, production CSS, trusted create/move/touch-resize, tiny overlapping area, rapid page switch and exact raster output on 90/180/270-degree offset CropBoxes.')
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(profile, { recursive: true, force: true })
}

function browserHarness(redactEntry, pdfjsEntry) {
  return `
const root = document.querySelector('#tool-root')
const smoke = document.querySelector('#smoke')
const resultBlobs = new Map()
const createObjectURL = URL.createObjectURL.bind(URL)
const revokeObjectURL = URL.revokeObjectURL.bind(URL)
URL.createObjectURL = (blob) => { const url = createObjectURL(blob); resultBlobs.set(url, blob); return url }
URL.revokeObjectURL = (url) => { resultBlobs.delete(url); revokeObjectURL(url) }
let dispose
try {
  document.body.dataset.phase = 'mounting'
  const { mount } = await import(${JSON.stringify(`/${redactEntry}`)})
  const { loadPdf, renderPdfPage } = await import(${JSON.stringify(`/${pdfjsEntry}`)})
  dispose = mount({ root, locale: 'en', params: {} })
  const fixture = await fetch('/pdf-redact-fixture.pdf').then((response) => response.blob())
  const staleFixture = await fetch('/pdf-redact-stale-fixture.pdf').then((response) => response.blob())
  const staleErrors = []
  const staleProgress = []
  const status = root.querySelector('#redact-status')
  let replacementStarted = false
  const statusObserver = new MutationObserver(() => {
    if (!replacementStarted && /of 9\\b/.test(status.textContent || '')) {
      replacementStarted = true
      choose(root.querySelector('#redact-file'), new File(['not a PDF'], 'replaced-invalid.pdf', { type: 'application/pdf' }))
      choose(root.querySelector('#redact-file'), new File([fixture], 'rotated-offset-crop.pdf', { type: 'application/pdf' }))
      return
    }
    if (status.classList.contains('error')) staleErrors.push(status.textContent)
    if (replacementStarted && /of 9\\b/.test(status.textContent || '')) staleProgress.push(status.textContent)
  })
  statusObserver.observe(status, { attributes: true, childList: true, subtree: true })
  choose(root.querySelector('#redact-file'), new File([staleFixture], 'replaced-nine-pages.pdf', { type: 'application/pdf' }))
  await waitFor(() => replacementStarted, 10000)
  await waitFor(() => root.querySelectorAll('.redaction-crop-selection').length === 0 && validViewport(), 20000)
  statusObserver.disconnect()
  if (staleErrors.length) throw new Error('A replaced file published a stale load error: ' + JSON.stringify(staleErrors))
  if (staleProgress.length) throw new Error('A replaced PDF continued publishing stale progress: ' + JSON.stringify(staleProgress))
  document.body.dataset.phase = 'initial-create'
  document.body.dataset.pointerReady = 'create'
  await waitFor(() => document.body.dataset.pointerDone === 'create', 10000)
  const first = stateOf(root.querySelector('.redaction-crop-selection.is-selected'))
  if (!first || first.id === '') throw new Error('Initial redaction did not receive a stable identity.')
  document.body.dataset.phase = 'rapid-page-switch'
  root.querySelector('#redact-next').click(); root.querySelector('#redact-next').click()
  await waitFor(() => root.querySelector('#redact-page-label').textContent === 'Page 3 of 3' && validViewport(), 20000)
  root.querySelector('#redact-prev').click(); root.querySelector('#redact-prev').click()
  await waitFor(() => root.querySelector('#redact-page-label').textContent === 'Page 1 of 3' && root.querySelectorAll('.redaction-crop-selection').length === 1 && validViewport(), 20000)
  const restored = stateOf(root.querySelector('.redaction-crop-selection'))
  assertRectNear(restored, first, 1.5, 'Page-local selection geometry/identity was not restored exactly.')
  document.body.dataset.phase = 'move-resize'
  document.body.dataset.pointerReady = 'edit'
  await waitFor(() => document.body.dataset.pointerDone === 'edit', 10000)
  const edited = stateOf(root.querySelector('.redaction-crop-selection.is-selected'))
  if (!edited || Math.abs(edited.left - restored.left) < 6 || edited.width <= restored.width + 4) throw new Error('Trusted move/touch-resize did not change the selected rectangle.')
  document.body.dataset.phase = 'overlapping-create'
  root.querySelector('#redaction-crop-new').click()
  document.body.dataset.pointerReady = 'tiny'
  await waitFor(() => document.body.dataset.pointerDone === 'tiny', 10000)
  if (root.querySelectorAll('.redaction-crop-selection').length !== 2) throw new Error('Explicit New area did not create an overlapping rectangle.')
  const tiny = stateOf(root.querySelector('.redaction-crop-selection.is-selected'))
  if (!tiny || tiny.width >= 45 || tiny.height >= 45) throw new Error('Trusted tiny-area fixture was not small enough to exercise overlapping 44 px handles.')
  const other = [...root.querySelectorAll('.redaction-crop-selection')].find((element) => !element.classList.contains('is-selected'))
  const keyboardBefore = stateOf(other)
  document.body.dataset.pointerReady = 'keyboard'
  await waitFor(() => document.body.dataset.pointerDone === 'keyboard', 10000)
  const keyboardAfter = stateOf(root.querySelector('.redaction-crop-selection.is-selected'))
  if (!keyboardAfter || keyboardAfter.left <= keyboardBefore.left) throw new Error('Keyboard did not move the selected area.')
  root.querySelector('#redaction-crop-deselect').click()
  document.body.dataset.pointerReady = 'tap-select'
  await waitFor(() => document.body.dataset.pointerDone === 'tap-select', 10000)
  if (!root.querySelector('.redaction-crop-selection.is-selected')) throw new Error('Trusted tap did not retain selection of an existing area.')
  const expectedByPage = { 1: currentNormalisedAreas() }
  for (const pageNumber of [2, 3]) {
    root.querySelector('#redact-next').click()
    await waitFor(() => root.querySelector('#redact-page-label').textContent === 'Page ' + pageNumber + ' of 3' && validViewport(), 20000)
    document.body.dataset.pointerReady = 'page-' + pageNumber
    await waitFor(() => document.body.dataset.pointerDone === 'page-' + pageNumber, 10000)
    expectedByPage[pageNumber] = currentNormalisedAreas()
    if (expectedByPage[pageNumber].length !== 1) throw new Error('Trusted interaction did not create and edit the area on page ' + pageNumber + '.')
  }
  document.body.dataset.phase = 'export'
  root.querySelector('#redact-go').click()
  await waitFor(() => root.querySelector('#result-download'), 30000)
  const outputBlob = resultBlobs.get(root.querySelector('#result-download').href)
  if (!outputBlob) throw new Error('The exported PDF blob was revoked before verification.')
  const output = await loadPdf(await outputBlob.arrayBuffer())
  for (const pageNumber of [1, 2, 3]) {
    const page = await output.getPage(pageNumber)
    const canvas = await renderPdfPage(page, 900)
    const black = blackBounds(canvas)
    {
      const expected = expectedByPage[pageNumber].map((area) => ({
        left: area.left * canvas.width,
        top: area.top * canvas.height,
        right: area.right * canvas.width,
        bottom: area.bottom * canvas.height,
      }))
      if (!black || !blackMatchesUnion(canvas, expected, black)) throw new Error('Exported black pixels do not match the final normalised visible rectangles on page ' + pageNumber + ': ' + JSON.stringify({ black, expected }))
    }
    canvas.width = 0; canvas.height = 0; page.cleanup()
  }
  await output.destroy()
  document.body.dataset.smoke = 'ok'; document.body.dataset.phase = 'complete'; smoke.textContent = 'ok'
} catch (error) {
  document.body.dataset.smoke = 'error'; document.body.dataset.phase = 'error'; smoke.textContent = error instanceof Error ? error.stack || error.message : String(error)
} finally { dispose?.(); URL.createObjectURL = createObjectURL; URL.revokeObjectURL = revokeObjectURL }

function choose(input, file) { const transfer = new DataTransfer(); transfer.items.add(file); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })) }
function waitFor(predicate, timeout) { const started = performance.now(); return new Promise((resolve, reject) => { const check = () => predicate() ? resolve() : performance.now() - started >= timeout ? reject(new Error('Timed out waiting for PDF redaction UI: '+JSON.stringify({phase:document.body.dataset.phase,label:root.querySelector('#redact-page-label')?.textContent,ready:document.body.dataset.pointerReady,done:document.body.dataset.pointerDone,areas:root.querySelectorAll('.redaction-crop-selection').length}))) : setTimeout(check, 40); check() }) }
function validViewport() { const viewport = root.querySelector('.redaction-crop-viewport')?.getBoundingClientRect(); return viewport && viewport.width > 80 && viewport.height > 80 }
function stateOf(element) { if (!element) return null; const box = element.getBoundingClientRect(); return { id: element.dataset.redactionId || '', className: element.className, left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height } }
function currentNormalisedAreas() { const viewport=root.querySelector('.redaction-crop-viewport').getBoundingClientRect(); return [...root.querySelectorAll('.redaction-crop-selection')].map((element)=>{const area=stateOf(element);return{id:area.id,left:(area.left-viewport.left)/viewport.width,top:(area.top-viewport.top)/viewport.height,right:(area.right-viewport.left)/viewport.width,bottom:(area.bottom-viewport.top)/viewport.height}}) }
function assertRectNear(actual, expected, tolerance, message) { if (!actual || actual.id !== expected.id || ['left','top','width','height'].some((key) => Math.abs(actual[key] - expected[key]) > tolerance)) throw new Error(message + ' ' + JSON.stringify({ actual, expected })) }
function blackBounds(canvas) { const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data; let left=canvas.width,top=canvas.height,right=-1,bottom=-1,count=0; for(let i=0;i<pixels.length;i+=4){if(pixels[i]<28&&pixels[i+1]<28&&pixels[i+2]<28){const x=(i/4)%canvas.width,y=Math.floor(i/4/canvas.width);left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);count++}} return count?{left,top,right,bottom,count}:null }
function blackMatchesUnion(canvas, rects, black) { const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data; const isBlack=(rawX,rawY)=>{const x=Math.max(0,Math.min(canvas.width-1,Math.round(rawX))),y=Math.max(0,Math.min(canvas.height-1,Math.round(rawY))),i=(y*canvas.width+x)*4;return pixels[i]<35&&pixels[i+1]<35&&pixels[i+2]<35}; const inside=rects.flatMap((rect)=>[[rect.left+3,rect.top+3],[rect.right-3,rect.top+3],[rect.left+3,rect.bottom-3],[rect.right-3,rect.bottom-3],[(rect.left+rect.right)/2,(rect.top+rect.bottom)/2]]); const outside=rects.flatMap((rect)=>[[rect.left-5,(rect.top+rect.bottom)/2],[rect.right+5,(rect.top+rect.bottom)/2],[(rect.left+rect.right)/2,rect.top-5],[(rect.left+rect.right)/2,rect.bottom+5]]).filter(([x,y])=>!rects.some((rect)=>x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom)); const union={left:Math.min(...rects.map((rect)=>rect.left)),top:Math.min(...rects.map((rect)=>rect.top)),right:Math.max(...rects.map((rect)=>rect.right)),bottom:Math.max(...rects.map((rect)=>rect.bottom))}; const tolerance=Math.max(5,canvas.width*.012); const boundsMatch=Math.abs(black.left-union.left)<=tolerance&&Math.abs(black.top-union.top)<=tolerance&&Math.abs(black.right-union.right)<=tolerance&&Math.abs(black.bottom-union.bottom)<=tolerance; return boundsMatch&&inside.every(([x,y])=>isBlack(x,y))&&outside.every(([x,y])=>!isBlack(x,y)) }
`
}

async function createFixture() {
  const pdf = await PDFDocument.create()
  for (const rotation of [90, 180, 270]) {
    const page = pdf.addPage([700, 900])
    page.setCropBox(100, 150, 400, 500)
    page.setRotation(degrees(rotation))
    page.drawRectangle({ x: 115, y: 165, width: 370, height: 470, color: rgb(.96, .96, .96) })
    page.drawRectangle({ x: 150, y: 200, width: 80, height: 30, color: rgb(.8, .1, .1) })
  }
  return pdf.save({ useObjectStreams: false })
}

async function createStaleFixture() {
  const pdf = await PDFDocument.create()
  for (let pageNumber = 0; pageNumber < 9; pageNumber += 1) pdf.addPage([595, 842])
  return pdf.save({ useObjectStreams: false })
}

function safeDistPath(pathname) { const relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'; const source = resolve(distRoot, relative); return source === distRoot || source.startsWith(`${distRoot}${sep}`) ? source : null }
function send(response, status, type, body) { response.statusCode = status; response.setHeader('Content-Type', type); response.end(body) }
function mimeType(path) { const extension = extname(path).toLowerCase(); if (extension === '.html') return 'text/html;charset=utf-8'; if (extension === '.js' || extension === '.mjs') return 'text/javascript;charset=utf-8'; if (extension === '.css') return 'text/css;charset=utf-8'; if (extension === '.wasm') return 'application/wasm'; return 'application/octet-stream' }
async function exists(path) { try { return (await stat(path)).isFile() } catch (error) { if (error?.code === 'ENOENT') return false; throw error } }

async function runBrowser(command, args, timeoutMs, expectedOrigin, pageURL) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] }); child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  let diagnostics = ''; let resolveDebugger; let rejectDebugger
  const debuggerURL = new Promise((resolveURL, rejectURL) => { resolveDebugger = resolveURL; rejectDebugger = rejectURL })
  const record = (chunk) => { diagnostics = `${diagnostics}${chunk}`.slice(-8000); const match = diagnostics.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) resolveDebugger(match[1]) }
  child.stdout.on('data', record); child.stderr.on('data', record); child.once('error', rejectDebugger); child.once('close', (code) => rejectDebugger(new Error(`Chrome exited early (${code}).\n${diagnostics}`)))
  let socket; const externalRequests = []; const cspViolations = []
  try {
    const browserURL = await withTimeout(debuggerURL, 10000, 'Chrome did not expose DevTools.'); const port = new URL(browserURL).port; const target = await waitForTarget(port, timeoutMs); socket = new WebSocket(target.webSocketDebuggerUrl)
    await withTimeout(new Promise((resolveOpen, rejectOpen) => { socket.addEventListener('open', resolveOpen, { once: true }); socket.addEventListener('error', () => rejectOpen(new Error('Could not connect to Chrome.')), { once: true }) }), 10000, 'Could not connect to Chrome.')
    const cdp = createCdpClient(socket, (event) => { if (event.method === 'Runtime.exceptionThrown') diagnostics = `${diagnostics}\n${event.params?.exceptionDetails?.text || 'browser exception'}`; if (event.method === 'Log.entryAdded' && event.params?.entry?.source === 'security') cspViolations.push(event.params.entry.text); if (event.method === 'Network.requestWillBeSent') { const url = event.params?.request?.url; if (typeof url === 'string' && /^https?:/u.test(url) && new URL(url).origin !== expectedOrigin) externalRequests.push(url) } })
    await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Network.enable'); await cdp('Page.enable'); await cdp('Page.navigate', { url: pageURL }); await cdp('Page.bringToFront')
    let injected = ''; const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const evaluated = await cdp('Runtime.evaluate', { expression: `({ status: document.body?.dataset.smoke || 'loading', phase: document.body?.dataset.phase || '', text: document.querySelector('#smoke')?.textContent || '', ready: document.body?.dataset.pointerReady || '', done: document.body?.dataset.pointerDone || '' })`, returnByValue: true })
      const state = evaluated?.result?.result?.value
      if (state?.ready && state.ready !== injected && state.done !== state.ready) { await injectTrustedPointer(cdp, state.ready); injected = state.ready }
      if (state?.status === 'ok' || state?.status === 'error') return { ...state, diagnostics, externalRequests, cspViolations }
      await delay(150)
    }
    throw new Error(`Browser smoke exceeded ${timeoutMs} ms.\n${diagnostics}`)
  } finally { if (socket?.readyState === WebSocket.OPEN) socket.close(); child.kill('SIGTERM'); await waitForChildClose(child) }
}

async function injectTrustedPointer(cdp, mode) {
  const evaluate = (expression) => cdp('Runtime.evaluate', { expression, returnByValue: true })
  await cdp('Page.bringToFront'); await evaluate("window.focus(); document.querySelector('.redaction-crop-stage').scrollIntoView({block:'center'})"); await delay(80)
  const state = (await evaluate(`(() => { const box=(element)=>{const {left,top,width,height}=element.getBoundingClientRect();return{left,top,width,height}};return{viewport:box(document.querySelector('.redaction-crop-viewport')),selection:document.querySelector('.redaction-crop-selection.is-selected')?box(document.querySelector('.redaction-crop-selection.is-selected')):null}})()`)).result.result.value
  const mouseDrag = async (start, end) => { await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:start.x,y:start.y,button:'left',buttons:1,clickCount:1,pointerType:'mouse'}); await delay(35); await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:end.x,y:end.y,button:'none',buttons:1,pointerType:'mouse'}); await delay(35); await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:end.x,y:end.y,button:'left',buttons:0,clickCount:1,pointerType:'mouse'}); await delay(80) }
  if (mode === 'create') {
    const v=state.viewport; await mouseDrag({x:v.left+v.width*.18,y:v.top+v.height*.22},{x:v.left+v.width*.46,y:v.top+v.height*.36})
  } else if (mode === 'edit') {
    const s=state.selection; await mouseDrag({x:s.left+s.width/2,y:s.top+s.height/2},{x:s.left+s.width/2+28,y:s.top+s.height/2+18})
    const next=(await evaluate(`(()=>{const {left,top,width,height}=document.querySelector('.redaction-crop-selection.is-selected').getBoundingClientRect();return{left,top,width,height}})()`)).result.result.value
    const start={x:next.left+next.width,y:next.top+next.height}; const touch=(x,y)=>({x,y,radiusX:1,radiusY:1,rotationAngle:0,force:1,id:1}); await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touch(start.x,start.y)]}); await delay(35); await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[touch(start.x+35,start.y+22)]}); await delay(35); await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await delay(80)
  } else if (mode === 'tiny') {
    const existing=(await evaluate(`(()=>{const {left,top,width,height}=document.querySelector('.redaction-crop-selection').getBoundingClientRect();return{left,top,width,height}})()`)).result.result.value
    const start={x:existing.left+existing.width*.62,y:existing.top+existing.height*.58}; await mouseDrag(start,{x:start.x+18,y:start.y+14})
  } else if (mode === 'keyboard') {
    await evaluate(`document.querySelector('.redaction-crop-selection:not(.is-selected)').focus()`); await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13}); await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13}); await delay(60); await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39,nativeVirtualKeyCode:39}); await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39,nativeVirtualKeyCode:39}); await delay(80)
  } else if (mode === 'tap-select') {
    const area=(await evaluate(`(()=>{const {left,top,width,height}=document.querySelector('.redaction-crop-selection').getBoundingClientRect();return{left,top,width,height}})()`)).result.result.value; const point={x:area.left+area.width/2,y:area.top+area.height/2}; await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',buttons:1,clickCount:1,pointerType:'mouse'}); await delay(35); await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',buttons:0,clickCount:1,pointerType:'mouse'}); await delay(80)
  } else if (mode === 'page-2' || mode === 'page-3') {
    const v=state.viewport; const offset=mode==='page-2'?.31:.47; await mouseDrag({x:v.left+v.width*offset,y:v.top+v.height*.28},{x:v.left+v.width*(offset+.22),y:v.top+v.height*.42}); let selected=(await evaluate(`(()=>{const {left,top,width,height}=document.querySelector('.redaction-crop-selection.is-selected').getBoundingClientRect();return{left,top,width,height}})()`)).result.result.value; await mouseDrag({x:selected.left+selected.width/2,y:selected.top+selected.height/2},{x:selected.left+selected.width/2+16,y:selected.top+selected.height/2+12}); selected=(await evaluate(`(()=>{const {left,top,width,height}=document.querySelector('.redaction-crop-selection.is-selected').getBoundingClientRect();return{left,top,width,height}})()`)).result.result.value; await mouseDrag({x:selected.left+selected.width,y:selected.top+selected.height},{x:selected.left+selected.width+24,y:selected.top+selected.height+18})
  }
  await evaluate(`document.body.dataset.pointerDone=${JSON.stringify(mode)}`)
}

async function waitForTarget(port, timeoutMs) { const started = Date.now(); while (Date.now() - started < Math.min(timeoutMs, 10000)) { try { const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json()); const target = targets.find((candidate) => candidate.type === 'page'); if (target) return target } catch {} await delay(100) } throw new Error('Chrome did not expose a page target.') }
function createCdpClient(socket, onEvent) { let nextId=0; const pending=new Map(); socket.addEventListener('message',(event)=>{const message=JSON.parse(String(event.data));if(!message.id)return onEvent(message);const request=pending.get(message.id);if(!request)return;pending.delete(message.id);message.error?request.reject(new Error(message.error.message)):request.resolve(message)});return(method,params={})=>new Promise((resolveRequest,rejectRequest)=>{const id=++nextId;pending.set(id,{resolve:resolveRequest,reject:rejectRequest});socket.send(JSON.stringify({id,method,params}))}) }
function withTimeout(promise, timeoutMs, message) { return new Promise((resolveValue,rejectValue)=>{const timer=setTimeout(()=>rejectValue(new Error(message)),timeoutMs);void promise.then((value)=>{clearTimeout(timer);resolveValue(value)},(error)=>{clearTimeout(timer);rejectValue(error)})}) }
function delay(milliseconds) { return new Promise((resolveDelay)=>setTimeout(resolveDelay,milliseconds)) }
function waitForChildClose(child) { if(child.exitCode!==null||child.signalCode!==null)return Promise.resolve();return new Promise((resolveClose)=>{const timer=setTimeout(()=>child.kill('SIGKILL'),2000);child.once('close',()=>{clearTimeout(timer);resolveClose()})}) }

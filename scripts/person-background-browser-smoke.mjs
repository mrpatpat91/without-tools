import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformWithEsbuild } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await readFile(join(root, 'dist', 'asset-manifest.json'), 'utf8'))
const catalog = JSON.parse(await readFile(join(root, 'public', 'tools.json'), 'utf8'))
const canonicalBackground = catalog.filter((tool) => tool?.id === 'background')
if (canonicalBackground.length !== 1) throw new Error('Canonical catalog must contain exactly one native background entry.')
if (canonicalBackground[0]?.platforms?.web !== true) {
  await assertDisabledWebOutput(manifest)
  console.log('Person-background withdrawal smoke passed: Web catalog, routes, facade, TFJS closure and fixed model assets are absent; native catalog entry remains available.')
  process.exit(0)
}

const profile = await mkdtemp(join(tmpdir(), 'without-person-background-chrome-'))
const requests = []
const background = manifest['src/tools/background.ts']
if (background?.src !== 'src/tools/background.ts' || !background.file) throw new Error('Production manifest has no exact enabled background entry.')
const smokeSource = (await readFile(join(root, 'src/deferred/person-background-smoke-client.ts'), 'utf8'))
  .replace("import { mount } from './person-background'", `import { mount } from '/${background.file}'`)
  .replace("import type { ToolRoute } from '../types'\n", '')
  .replace("import { hasLocalWebGlSupport } from '../utils/person-background'\n", '')
  .replace("const route = {", "const route = {")
  .replace("} as unknown as ToolRoute", "}")
  .replace(/for \(let attempt[\s\S]*?\}\nconst dispose/u, 'const dispose')
const smokeClient = (await transformWithEsbuild(`window.__personSmokeRequests=[];window.__personSmokeBlobs=new Map();const __personSmokeFetch=window.fetch.bind(window);window.fetch=(...args)=>{window.__personSmokeRequests.push(String(args[0]));return __personSmokeFetch(...args)};const __personSmokeCreateObjectURL=URL.createObjectURL.bind(URL);URL.createObjectURL=(blob)=>{const url=__personSmokeCreateObjectURL(blob);window.__personSmokeBlobs.set(url,blob);return url};\n${smokeSource}`, 'person-background-smoke-client.ts', { loader: 'ts', format: 'esm', target: 'es2022' })).code
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  requests.push(url.pathname)
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'")
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  const local = new Map([
    ['/person-background-smoke.html', ['text/html;charset=utf-8', smokeHtml()]],
    ['/person-background-bootstrap.js', ['text/javascript;charset=utf-8', `
      let prototype = navigator
      while (prototype) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'serviceWorker')
        if (descriptor?.configurable) delete prototype.serviceWorker
        prototype = Object.getPrototypeOf(prototype)
      }
    `]],
    ['/person-background-smoke-client.js', ['text/javascript;charset=utf-8', smokeClient]],
    ['/fixtures/person-walking.jpg', ['image/jpeg', join(root, 'src/fixtures/person-background/person-walking.jpg')]],
    ['/fixtures/landscape.jpg', ['image/jpeg', join(root, 'src/fixtures/person-background/landscape.jpg')]],
  ])
  const item = local.get(url.pathname)
  if (item) {
    response.statusCode = 200
    response.setHeader('Content-Type', item[0])
    response.end(item[0].startsWith('text/') ? item[1] : await readFile(item[1]))
    return
  }
  if (url.pathname.endsWith('/model.json') || url.pathname.endsWith('/group1-shard1of1.bin')) {
    // Deterministic cancellation/replacement point before GraphModel gets the
    // immutable local response. This affects the test server only.
    await new Promise((resolve) => setTimeout(resolve, 750))
  }
  const candidate = join(root, 'dist', url.pathname.replace(/^\/+/, ''))
  try {
    if (!candidate.startsWith(join(root, 'dist')) || !(await stat(candidate)).isFile()) throw new Error('not found')
    response.statusCode = 200
    response.setHeader('Content-Type', mimeType(candidate))
    response.end(await readFile(candidate))
  } catch { response.statusCode = 404; response.end('not found') }
})

try {
  await new Promise((resolveListen, rejectListen) => { server.once('error', rejectListen); server.listen(0, '127.0.0.1', resolveListen) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not open the local person-background smoke server.')
  const origin = `http://127.0.0.1:${address.port}`
  const result = await runBrowser(origin, `${origin}/person-background-smoke.html`)
  if (result.status !== 'ok') throw new Error(`Person-background browser smoke failed: ${result.text}\n${result.diagnostics}`)
  if (result.externalRequests.length) throw new Error(`Person-background made external requests: ${result.externalRequests.join(', ')}`)
  if (result.cspViolations.length) throw new Error(`Person-background triggered CSP violations: ${result.cspViolations.join(', ')}`)
  if (!requests.includes(`/${background.file}`)) throw new Error(`Browser never loaded the emitted background route chunk: ${background.file}`)
  const required = ['/vendor/person-background/general-a5d7ce9e/model.json', '/vendor/person-background/general-a5d7ce9e/group1-shard1of1.bin', '/fixtures/person-walking.jpg', '/fixtures/landscape.jpg']
  for (const path of required) if (!requests.includes(path)) throw new Error(`Person-background did not read required local byte: ${path}`)
  console.log(`Person-background browser smoke passed under self-only CSP with SwiftShader WebGL: ${result.text}`)
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(profile, { recursive: true, force: true })
}

function smokeHtml() { return '<!doctype html><meta charset="utf-8"><script src="/person-background-bootstrap.js"></script><body data-smoke="running"><div id="app"></div><main id="tool-root"></main><pre id="smoke">running</pre><script type="module" src="/person-background-smoke-client.js"></script>' }
function mimeType(path) { const extension=extname(path).toLowerCase(); if(extension==='.js'||extension==='.mjs')return'text/javascript;charset=utf-8';if(extension==='.json'||extension==='.webmanifest')return'application/json;charset=utf-8';if(extension==='.wasm')return'application/wasm';if(extension==='.css')return'text/css;charset=utf-8';return'application/octet-stream' }

async function runBrowser(origin, pageURL) {
  const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const child = spawn(chrome, ['--headless=new', '--use-angle=swiftshader', '--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let diagnostics = ''
  const record = (chunk) => { diagnostics = `${diagnostics}${chunk}`.slice(-8000) }
  child.stdout.on('data', record); child.stderr.on('data', record)
  let socket; const externalRequests=[]; const cspViolations=[]
  try {
    const targets = await waitForTarget(profile)
    socket = new WebSocket(targets.webSocketDebuggerUrl)
    await timeout(new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})}),10_000,'Chrome websocket failed.')
    const cdp = client(socket, (event) => { if(event.method==='Network.requestWillBeSent'){const url=event.params?.request?.url;if(typeof url==='string'&&/^https?:/u.test(url)&&new URL(url).origin!==origin)externalRequests.push(url)} if(event.method==='Log.entryAdded'&&event.params?.entry?.source==='security')cspViolations.push(event.params.entry.text); if(event.method==='Runtime.exceptionThrown')diagnostics+=`\n${event.params.exceptionDetails?.text||'Browser exception'}` })
    await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Network.enable'); await cdp('Page.enable'); await cdp('Page.navigate',{url:pageURL})
    // The client deliberately runs three real, serial model phases (negative,
    // cancellation/replacement, positive alpha output), each with its own
    // bounded 90-second wait. The outer browser deadline must cover their sum.
    for(let waited=0;waited<720;waited+=1){const value=(await cdp('Runtime.evaluate',{expression:"({status:document.body?.dataset.smoke,text:document.querySelector('#smoke')?.textContent||''})",returnByValue:true})).result.result.value;if(value?.status==='ok'||value?.status==='error')return {...value, diagnostics, externalRequests, cspViolations};await delay(500)}
    throw new Error(`Browser smoke timed out. ${diagnostics}`)
  } finally { if(socket?.readyState===WebSocket.OPEN)socket.close(); if(child.exitCode===null){child.kill('SIGTERM');await new Promise((resolve)=>child.once('exit',resolve))} }
}
async function waitForTarget(profile){for(let i=0;i<100;i+=1){try{const [port]=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).trim().split('\n');const targets=await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json());const target=targets.find(x=>x.type==='page');if(target)return target}catch{}await delay(100)}throw new Error('No Chrome page target.')}
function client(socket,onEvent){let id=0;const pending=new Map();socket.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(!message.id)return onEvent(message);const request=pending.get(message.id);if(!request)return;pending.delete(message.id);message.error?request.reject(new Error(message.error.message)):request.resolve(message)});return(method,params={})=>new Promise((resolve,reject)=>{const next=++id;pending.set(next,{resolve,reject});socket.send(JSON.stringify({id:next,method,params}))})}
function timeout(promise,ms,message){return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(message)),ms);promise.then(value=>{clearTimeout(timer);resolve(value)},error=>{clearTimeout(timer);reject(error)})})}
function delay(ms){return new Promise(resolve=>setTimeout(resolve,ms))}

async function assertDisabledWebOutput(buildManifest) {
  if (Object.hasOwn(buildManifest, 'src/tools/background.ts') || Object.values(buildManifest).some((entry) => entry?.src === 'src/tools/background.ts')) {
    throw new Error('Disabled person-background facade remains in the production manifest.')
  }
  const manifestText = JSON.stringify(buildManifest)
  if (/person-background|@tensorflow|tfjs/iu.test(manifestText)) {
    throw new Error('Disabled person-background or TFJS closure remains in the production manifest.')
  }

  const distRoot = join(root, 'dist')
  const files = (await readdir(distRoot, { recursive: true })).map((path) => String(path).replace(/\\/gu, '/'))
  const forbidden = files.filter((path) => (
    path === 'hintergrund-entfernen/index.html'
    || path === 'en/remove-background/index.html'
    || path.startsWith('vendor/person-background/')
    || /^assets\/background-[^/]+\.js$/u.test(path)
  ))
  if (forbidden.length) throw new Error(`Disabled person-background files remain in production output: ${forbidden.join(', ')}`)

  const webCatalog = JSON.parse(await readFile(join(distRoot, 'tools.json'), 'utf8'))
  if (webCatalog.some((tool) => tool?.id === 'background')) throw new Error('Disabled background entry remains in the emitted Web catalog.')
  const [llms, sitemap] = await Promise.all([
    readFile(join(distRoot, 'llms.txt'), 'utf8'),
    readFile(join(distRoot, 'sitemap.xml'), 'utf8'),
  ])
  for (const route of ['/hintergrund-entfernen/', '/en/remove-background/']) {
    if (llms.includes(route) || sitemap.includes(route)) throw new Error(`Disabled background route remains in emitted discovery output: ${route}`)
  }
}

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const stressMode = process.argv.includes('--stress')
const expectedProduction = Object.freeze({
  tool: { path: 'assets/pdfembeddedimages-Q58BAvxm.js', bytes: 13_648, sha256: '07f86356a18aa73c92f08f91c6b1d4db378356ed97b0211e1f54c7e9f29a04cd' },
  pdfMain: { path: 'assets/pdfjs-Bek-fdyw.js', bytes: 400_085, sha256: 'c49ffc87cebf01c7225be2284e0e70f4bbab346c5c853b9b577fb3ecb390f966' },
  pdfWorker: { path: '/assets/pdf.worker-CwQXBW1h.mjs', bytes: 1_893_051, sha256: '6f4b8192404f63dc3da8ade365863a098f7ab563671ad33ada38268bef6f66df' },
  zipWorker: { path: '/assets/zip.worker-Ch8-fYFf.js', bytes: 22_193, sha256: '1333235bfa2cfe9de398c8d73bdefddb8edb0e5854e9e8d1d2f6930f91525b18' },
})
const manifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
const toolEntry = manifest['src/tools/pdfembeddedimages.ts']?.file
const pdfMainEntry = manifest['src/utils/pdfjs.ts']?.file
if (typeof toolEntry !== 'string' || !await isFile(join(distRoot, toolEntry))) {
  throw new Error('The production PDF embedded-images entry is missing. Build the site first.')
}
if (toolEntry !== expectedProduction.tool.path) {
  throw new Error(`Refusing to smoke an unreviewed PDF embedded-images entry: ${toolEntry}. Expected ${expectedProduction.tool.path}.`)
}
if (pdfMainEntry !== expectedProduction.pdfMain.path || !await isFile(join(distRoot, pdfMainEntry))) {
  throw new Error(`Refusing to smoke an unreviewed PDF.js main chunk: ${pdfMainEntry}. Expected ${expectedProduction.pdfMain.path}.`)
}

const fixtures = createFixtures(stressMode)
const fixturePaths = new Set(fixtures.keys())
const allowedPaths = new Set([
  '/pdf-embedded-images-smoke.html',
  '/pdf-embedded-images-smoke.js',
  '/pdf-embedded-images-bootstrap.js',
  '/manifest.webmanifest',
  `/${toolEntry}`,
  ...fixturePaths,
])
collectManifestPaths(manifest, 'src/tools/pdfembeddedimages.ts', allowedPaths, new Set())
for (const icon of JSON.parse(await readFile(join(distRoot, 'manifest.webmanifest'), 'utf8')).icons ?? []) {
  if (typeof icon?.src === 'string' && icon.src.startsWith('/')) allowedPaths.add(icon.src)
}
const pdfWorkerPath = await findEmittedWorker(allowedPaths, manifest, 'pdf.worker', /\/?assets\/pdf\.worker-[A-Za-z0-9_-]+\.mjs/gu)
const zipWorkerPath = await findEmittedWorker(allowedPaths, manifest, 'zip.worker', /\/?assets\/zip\.worker-[A-Za-z0-9_-]+\.js/gu)
if (pdfWorkerPath !== expectedProduction.pdfWorker.path || zipWorkerPath !== expectedProduction.zipWorker.path) {
  throw new Error(`Refusing to smoke unreviewed workers: ${JSON.stringify({ pdfWorkerPath, zipWorkerPath })}.`)
}
const productionAssets = {
  tool: await fileIdentity(join(distRoot, toolEntry)),
  pdfMain: await fileIdentity(join(distRoot, pdfMainEntry)),
  pdfWorker: await fileIdentity(safeDistPath(pdfWorkerPath)),
  zipWorker: await fileIdentity(safeDistPath(zipWorkerPath)),
}
for (const key of ['tool', 'pdfMain', 'pdfWorker', 'zipWorker']) {
  const expected = expectedProduction[key]
  const actual = productionAssets[key]
  if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
    throw new Error(`Refusing to smoke an unreviewed ${key} payload: ${JSON.stringify(actual)}.`)
  }
}

const profile = await mkdtemp(join(tmpdir(), 'without-pdf-embedded-images-chrome-'))
const requests = []
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push({ method: request.method ?? 'GET', path: url.pathname, search: url.search, destination: request.headers['sec-fetch-dest'] ?? '' })
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'")
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (url.search) return send(response, 400, 'text/plain;charset=utf-8', 'queries are forbidden')
    if (url.pathname === '/pdf-embedded-images-smoke.html') {
      return send(response, 200, 'text/html;charset=utf-8', '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:"><script src="/pdf-embedded-images-bootstrap.js"></script></head><body data-smoke="running"><div id="app"></div><main id="tool-root"></main><pre id="smoke">running</pre><script type="module" src="/pdf-embedded-images-smoke.js"></script></body></html>')
    }
    if (url.pathname === '/pdf-embedded-images-bootstrap.js') {
      return send(response, 200, 'text/javascript;charset=utf-8', bootstrapHarness())
    }
    if (url.pathname === '/pdf-embedded-images-smoke.js') {
      return send(response, 200, 'text/javascript;charset=utf-8', browserHarness(toolEntry, stressMode, pdfWorkerPath, zipWorkerPath))
    }
    const fixture = fixtures.get(url.pathname)
    if (fixture) return send(response, 200, 'application/pdf', fixture)
    const source = safeDistPath(url.pathname)
    if (!source || !allowedPaths.has(url.pathname) || !await isFile(source)) return send(response, 404, 'text/plain;charset=utf-8', 'not found')
    return send(response, 200, mimeType(source), await readFile(source))
  } catch (error) {
    return send(response, 500, 'text/plain;charset=utf-8', error instanceof Error ? error.stack || error.message : String(error))
  }
})

try {
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not resolve the PDF embedded-images browser-smoke port.')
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
      '--enable-precise-memory-info',
      '--no-first-run',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    origin,
    `${origin}/pdf-embedded-images-smoke.html`,
    stressMode ? 15 * 60_000 : 3 * 60_000,
  )
  if (result.status !== 'ok') {
    throw new Error(`PDF embedded-images browser smoke failed: ${result.text}\nRequests: ${JSON.stringify(requests)}\n${result.diagnostics}`)
  }
  if (result.runtimeExceptions.length) throw new Error(`PDF embedded-images browser smoke observed runtime exceptions: ${result.runtimeExceptions.join('\n')}`)
  if (result.externalRequests.length) throw new Error(`PDF embedded-images browser smoke made external requests: ${result.externalRequests.join('\n')}`)
  if (result.cspViolations.length) throw new Error(`PDF embedded-images browser smoke triggered CSP violations: ${result.cspViolations.join('\n')}`)
  if (result.httpErrors.length) throw new Error(`PDF embedded-images browser smoke received HTTP errors: ${JSON.stringify(result.httpErrors)}`)
  const requestIdentity = requests.map(({ method, path, search }) => `${method} ${path}${search}`)
  const browserRequestIdentity = result.sameOriginRequests.map(({ method, path, search }) => `${method} ${path}${search}`)
  const requestCounts = countIdentities(requestIdentity)
  const browserRequestCounts = countIdentities(browserRequestIdentity)
  if (JSON.stringify(requestCounts) !== JSON.stringify(browserRequestCounts)) {
    throw new Error(`Server/CDP request identities differ. Server=${JSON.stringify(requestCounts)} CDP=${JSON.stringify(browserRequestCounts)}`)
  }
  const workerConstructions = result.artifacts?.workers
  if (!Array.isArray(workerConstructions) || workerConstructions.length < 2) throw new Error('Browser omitted exact Worker-construction evidence.')
  for (const worker of workerConstructions) {
    if (worker?.constructed !== true || worker.origin !== origin || worker.search !== '' || ![pdfWorkerPath, zipWorkerPath].includes(worker.path) || worker.type !== 'module') {
      throw new Error(`Browser constructed an unexpected worker: ${JSON.stringify(worker)}.`)
    }
  }
  const workerConstructionCounts = countIdentities(workerConstructions.map((worker) => worker.path))
  for (const expectedPath of [pdfWorkerPath, zipWorkerPath]) {
    if (!workerConstructionCounts[expectedPath]) throw new Error(`Browser never constructed ${expectedPath} as a module Worker.`)
  }
  if (!Array.isArray(result.workerInstrumentations) || result.workerInstrumentations.length !== workerConstructions.length) {
    throw new Error(`CDP did not instrument every constructed worker before startup: constructors=${workerConstructions.length} instrumentations=${JSON.stringify(result.workerInstrumentations)}.`)
  }
  for (const instrumentation of result.workerInstrumentations) {
    const workerUrl = new URL(instrumentation.url)
    if (workerUrl.origin !== origin || workerUrl.search || ![pdfWorkerPath, zipWorkerPath].includes(workerUrl.pathname)) {
      throw new Error(`CDP instrumented an unexpected worker target: ${JSON.stringify(instrumentation)}.`)
    }
  }
  const pageBudgetWorkerScenario = 'page-decode-partial.pdf'
  if (!result.workerInstrumentations.some((item) => item.scenario === pageBudgetWorkerScenario && new URL(item.url).pathname === pdfWorkerPath)) {
    throw new Error(`CDP did not instrument the PDF worker for ${pageBudgetWorkerScenario}.`)
  }
  const pageBudgetCanvasCreates = result.workerCanvasEvents.filter((item) => item.scenario === pageBudgetWorkerScenario && item.event === 'create')
  if (pageBudgetCanvasCreates.length !== 6 || pageBudgetCanvasCreates.some((item) => item.width !== 2000 || item.height !== 2000)) {
    throw new Error(`The 7x4MP PDF worker did not stop before decoding the seventh image: ${JSON.stringify(pageBudgetCanvasCreates)}.`)
  }
  const noWorkerCanvasScenarios = ['pixels.pdf', 'negative-width.pdf']
  for (const scenario of noWorkerCanvasScenarios) {
    if (!result.workerInstrumentations.some((item) => item.scenario === scenario && new URL(item.url).pathname === pdfWorkerPath)) {
      throw new Error(`CDP did not instrument the PDF worker for ${scenario}.`)
    }
    const allocations = result.workerCanvasEvents.filter((item) => item.scenario === scenario && ['create', 'assign'].includes(item.event))
    if (allocations.length) throw new Error(`PDF worker allocated OffscreenCanvas state before rejecting ${scenario}: ${JSON.stringify(allocations)}.`)
  }
  const persistedArtifacts = await verifyAndPersistArtifacts(result.artifacts, fixtures, stressMode)

  const unexpectedRequests = requests.filter(({ method, path, search }) => !['GET', 'HEAD'].includes(method) || search || !allowedPaths.has(path))
  if (unexpectedRequests.length) throw new Error(`PDF embedded-images browser smoke made an unexpected same-origin request: ${JSON.stringify(unexpectedRequests)}`)
  const routeRequests = requests.filter(({ method, path, search }) => method === 'GET' && path === `/${toolEntry}` && search === '')
  if (routeRequests.length !== 1) throw new Error(`Expected exactly one emitted PDF embedded-images route request, observed ${routeRequests.length}.`)
  const pdfMainRequests = requests.filter(({ method, path, search }) => method === 'GET' && path === `/${pdfMainEntry}` && search === '')
  if (pdfMainRequests.length !== 1) throw new Error(`Expected exactly one reviewed PDF.js main-chunk request, observed ${pdfMainRequests.length}.`)
  const observedWorkerPaths = new Set(requests.filter(({ path }) => path === pdfWorkerPath || path === zipWorkerPath).map(({ path }) => path))
  const expectedWorkerPaths = new Set([pdfWorkerPath, zipWorkerPath])
  if (observedWorkerPaths.size !== expectedWorkerPaths.size || [...observedWorkerPaths].some((path) => !expectedWorkerPaths.has(path))) {
    throw new Error(`Expected only the emitted PDF and ZIP workers, observed ${JSON.stringify([...observedWorkerPaths])}.`)
  }
  const pdfWorkerRequests = requests.filter(({ method, path, search }) => method === 'GET' && path === pdfWorkerPath && search === '')
  const zipWorkerRequests = requests.filter(({ method, path, search }) => method === 'GET' && path === zipWorkerPath && search === '')
  if (pdfWorkerRequests.length < 1) throw new Error('Browser never loaded the exact emitted PDF worker.')
  if (zipWorkerRequests.length < 1) throw new Error('Browser never loaded the exact emitted ZIP worker.')
  if (pdfWorkerRequests.some(({ destination }) => destination !== 'worker') || zipWorkerRequests.some(({ destination }) => destination !== 'worker')) {
    throw new Error(`A reviewed worker asset was fetched outside a native Worker context: ${JSON.stringify([...pdfWorkerRequests, ...zipWorkerRequests])}.`)
  }
  if (pdfWorkerRequests.length !== workerConstructionCounts[pdfWorkerPath] || zipWorkerRequests.length !== workerConstructionCounts[zipWorkerPath]) {
    throw new Error(`Worker construction/request counts differ: constructors=${JSON.stringify(workerConstructionCounts)} requests=${JSON.stringify({ [pdfWorkerPath]: pdfWorkerRequests.length, [zipWorkerPath]: zipWorkerRequests.length })}.`)
  }
  for (const fixturePath of fixturePaths) {
    const count = requests.filter(({ method, path, search }) => method === 'GET' && path === fixturePath && search === '').length
    if (count !== 1) throw new Error(`Expected exactly one request for deterministic fixture ${fixturePath}, observed ${count}.`)
  }

  const fixtureIdentities = Object.fromEntries([...fixtures].map(([path, bytes]) => [path, { bytes: bytes.length, sha256: sha256(bytes) }]))
  console.log(JSON.stringify({
    status: 'passed',
    mode: stressMode ? 'functional+5-run-stress' : 'functional',
    productionEntry: toolEntry,
    productionAssets,
    workers: { pdf: { path: pdfWorkerPath, requests: pdfWorkerRequests.length, destination: 'worker' }, zip: { path: zipWorkerPath, requests: zipWorkerRequests.length, destination: 'worker' } },
    requests: requests.length,
    fixtures: fixtureIdentities,
    outputs: result.artifacts.identities,
    partialChunk: result.artifacts.partialChunk,
    commonObjs: result.artifacts.commonObjs,
    workerConstructions,
    workerCanvas: {
      instrumented: result.workerInstrumentations.length,
      eventCountsByScenario: countIdentities(result.workerCanvasEvents.map((item) => `${item.scenario}:${item.event}`)),
      pageBudgetDecodedBeforeLimit: { scenario: pageBudgetWorkerScenario, canvases: pageBudgetCanvasCreates.length, width: 2000, height: 2000 },
      strictNoAllocationScenarios: noWorkerCanvasScenarios,
    },
    stress: result.artifacts.stress,
    persistedArtifacts,
    memory: result.memory,
  }, null, 2))
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(profile, { recursive: true, force: true })
}

function createFixtures(includeStress) {
  const colors3x2 = Buffer.from([
    255, 0, 0, 0, 255, 0, 0, 0, 255,
    255, 255, 0, 0, 255, 255, 255, 0, 255,
  ])
  const rgbaLikeRgb2x2 = Buffer.from([
    16, 32, 48, 64, 80, 96,
    112, 128, 144, 160, 176, 192,
  ])
  const single = rawPdf({
    images: { I0: { width: 3, height: 2, colorSpace: 'DeviceRGB', bits: 8, data: colors3x2 } },
    pages: [{ xObjects: { Im0: 'I0' }, content: ascii('q 30 0 0 20 0 0 cm /Im0 Do Q\nq 15 0 0 10 40 0 cm /Im0 Do Q\n') }],
  })
  const inline = Buffer.concat([
    ascii('q 20 0 0 20 0 0 cm BI /W 2 /H 2 /BPC 8 /CS /RGB ID\n'),
    rgbaLikeRgb2x2,
    ascii('\nEI Q\n'),
  ])
  const multi = rawPdf({
    images: {
      I0: { width: 3, height: 2, colorSpace: 'DeviceRGB', bits: 8, data: colors3x2 },
      I1: { width: 8, height: 1, colorSpace: 'DeviceGray', bits: 1, data: Buffer.from([0b10110010]) },
    },
    pages: [
      { xObjects: { Im0: 'I0' }, content: Buffer.concat([ascii('q 30 0 0 20 0 0 cm /Im0 Do Q\n'), inline]) },
      { xObjects: { Im1: 'I1' }, content: ascii('q 80 0 0 10 0 0 cm /Im1 Do Q\n') },
    ],
  })
  const shared = rawPdf({
    images: { Shared: { width: 3, height: 2, colorSpace: 'DeviceRGB', bits: 8, data: colors3x2 } },
    pages: [0, 1, 2].map(() => ({ xObjects: { SharedImage: 'Shared' }, content: ascii('q 30 0 0 20 0 0 cm /SharedImage Do Q\n') })),
  })
  const mask = rawPdf({
    images: { Mask: { width: 8, height: 1, imageMask: true, bits: 1, data: Buffer.from([0b10101010]) } },
    pages: [{ xObjects: { Mask0: 'Mask' }, content: ascii('q 0 0 0 rg 80 0 0 10 0 0 cm /Mask0 Do Q\n0 0 10 10 re f\n') }],
  })
  const edge = rawPdf({
    images: { Edge: { width: 4097, height: 1, colorSpace: 'DeviceGray', bits: 1, data: Buffer.alloc(Math.ceil(4097 / 8), 0xa5) } },
    pages: [{ xObjects: { Edge0: 'Edge' }, content: ascii('q 100 0 0 10 0 0 cm /Edge0 Do Q\n') }],
  })
  const countImages = {}
  const countObjects = {}
  const countCommands = []
  for (let index = 0; index < 101; index += 1) {
    const key = `I${index}`
    const name = `Im${index}`
    countImages[key] = { width: 1, height: 1, colorSpace: 'DeviceRGB', bits: 8, data: Buffer.from([index, 255 - index, (index * 37) & 255]) }
    countObjects[name] = key
    countCommands.push(`q 1 0 0 1 ${index % 50} ${Math.floor(index / 50)} cm /${name} Do Q\n`)
  }
  const count = rawPdf({ images: countImages, pages: [{ xObjects: countObjects, content: ascii(countCommands.join('')) }] })
  const result = new Map([
    ['/fixtures/single-3x2.pdf', single],
    ['/fixtures/multi-images.pdf', multi],
    ['/fixtures/shared-three-pages.pdf', shared],
    ['/fixtures/mask-only.pdf', mask],
    ['/fixtures/edge-4097.pdf', edge],
    ['/fixtures/count-101.pdf', count],
    ['/fixtures/page-decode-6x4mp.pdf', createPageDecodeFixture(6)],
    ['/fixtures/page-decode-7x4mp-partial.pdf', createPageDecodeFixture(7, { partialBeforeLast: true })],
    ['/fixtures/pixels-4000x2000.pdf', createPixelPassFixture()],
  ])
  result.set('/fixtures/pixels-4000x2001.pdf', createPixelLimitFixture())
  if (includeStress) result.set('/fixtures/stress-rgb-4000x2000.pdf', createStressFixture())
  result.set('/fixtures/malformed-negative-width.pdf', createNegativeWidthFixture())
  return result
}

function createStressFixture() {
  const width = 4000
  const height = 2000
  const data = Buffer.allocUnsafe(width * height * 3)
  for (let index = 0; index < width * height; index += 1) {
    const x = index % width
    const y = Math.floor(index / width)
    const offset = index * 3
    data[offset] = (x * 17 + y * 31 + ((x * y) >>> 3)) & 255
    data[offset + 1] = (x * 43 + y * 13 + (x ^ y)) & 255
    data[offset + 2] = (x * 7 + y * 53 + ((x + y) * 19)) & 255
  }
  return rawPdf({
    images: { Stress: { width, height, colorSpace: 'DeviceRGB', bits: 8, data } },
    pages: [{ xObjects: { Stress0: 'Stress' }, content: ascii('q 400 0 0 300 0 0 cm /Stress0 Do Q\n') }],
  })
}

function createPixelLimitFixture() {
  const width = 4000
  const height = 2001
  const pixels = width * height
  const data = Buffer.allocUnsafe(pixels * 3)
  for (let offset = 0; offset < data.length; offset += 3) {
    data[offset] = 19
    data[offset + 1] = 83
    data[offset + 2] = 151
  }
  return rawPdf({
    images: { PixelLimit: { width, height, colorSpace: 'DeviceRGB', bits: 8, filter: 'FlateDecode', data: deflateSync(data, { level: 9 }) } },
    pages: [{ xObjects: { PixelLimit0: 'PixelLimit' }, content: ascii('q 400 0 0 200 0 0 cm /PixelLimit0 Do Q\n') }],
  })
}

function createPixelPassFixture() {
  const width = 4000
  const height = 2000
  const pixels = width * height
  const data = Buffer.allocUnsafe(pixels * 3)
  for (let offset = 0; offset < data.length; offset += 3) {
    data[offset] = 37
    data[offset + 1] = 109
    data[offset + 2] = 211
  }
  return rawPdf({
    images: { PixelPass: { width, height, colorSpace: 'DeviceRGB', bits: 8, filter: 'FlateDecode', data: deflateSync(data, { level: 9 }) } },
    pages: [{ xObjects: { PixelPass0: 'PixelPass' }, content: ascii('q 400 0 0 200 0 0 cm /PixelPass0 Do Q\n') }],
  })
}

function createNegativeWidthFixture() {
  const images = {
    Negative: { width: -1_000_000_000, height: 1, colorSpace: 'DeviceRGB', bits: 8, data: Buffer.from([1, 2, 3]) },
  }
  const xObjects = { Negative0: 'Negative' }
  const commands = ['q 10 0 0 10 0 0 cm /Negative0 Do Q\n']
  // Two later 4 MP images stay below the 24 MP page budget. Therefore only
  // the malformed negative dimension can make this fixture hit a limit.
  for (let index = 0; index < 2; index += 1) {
    const key = `Valid${index}`
    const name = `ValidImage${index}`
    const pixels = 2000 * 2000
    const data = Buffer.alloc(pixels * 3, (index * 29 + 11) & 255)
    images[key] = { width: 2000, height: 2000, colorSpace: 'DeviceRGB', bits: 8, filter: 'FlateDecode', data: deflateSync(data, { level: 9 }) }
    xObjects[name] = key
    commands.push(`q 20 0 0 20 ${index * 22} 0 cm /${name} Do Q\n`)
  }
  return rawPdf({ images, pages: [{ xObjects, content: ascii(commands.join('')) }] })
}

function createPageDecodeFixture(count, { partialBeforeLast = false } = {}) {
  const images = {}
  const xObjects = {}
  const commands = []
  const pixels = 2000 * 2000
  for (let index = 0; index < count; index += 1) {
    const key = `PageDecode${index}`
    const name = `Decode${index}`
    const red = (index * 31 + 17) & 255
    const green = (index * 47 + 29) & 255
    const blue = (index * 61 + 43) & 255
    const data = Buffer.allocUnsafe(pixels * 3)
    for (let offset = 0; offset < data.length; offset += 3) {
      data[offset] = red
      data[offset + 1] = green
      data[offset + 2] = blue
    }
    images[key] = { width: 2000, height: 2000, colorSpace: 'DeviceRGB', bits: 8, filter: 'FlateDecode', data: deflateSync(data, { level: 9 }) }
    xObjects[name] = key
  }
  for (let index = 0; index < count; index += 1) {
    const name = `Decode${index}`
    if (partialBeforeLast && index === count - 1) {
      for (let operation = 0; operation < 1_200; operation += 1) commands.push('q Q\n')
    }
    commands.push(`q 20 0 0 20 ${index * 22} 0 cm /${name} Do Q\n`)
  }
  return rawPdf({ images, pages: [{ xObjects, content: ascii(commands.join('')) }] })
}

function rawPdf({ images, pages }) {
  const catalogId = 1
  const pagesId = 2
  const pageIds = pages.map((_, index) => 3 + index)
  const contentIds = pages.map((_, index) => 3 + pages.length + index)
  const imageIds = new Map(Object.keys(images).map((key, index) => [key, 3 + pages.length * 2 + index]))
  const objects = new Map()
  objects.set(catalogId, ascii(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`))
  objects.set(pagesId, ascii(`<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`))
  pages.forEach((page, index) => {
    const xObjects = Object.entries(page.xObjects ?? {}).map(([name, key]) => `/${name} ${imageIds.get(key)} 0 R`).join(' ')
    objects.set(pageIds[index], ascii(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /XObject << ${xObjects} >> >> /Contents ${contentIds[index]} 0 R >>`))
    objects.set(contentIds[index], streamObject('', page.content))
  })
  for (const [key, image] of Object.entries(images)) {
    const filter = image.filter ? ` /Filter /${image.filter}` : ''
    const dictionary = image.imageMask
      ? `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ImageMask true /BitsPerComponent ${image.bits}`
      : `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /${image.colorSpace} /BitsPerComponent ${image.bits}${filter}`
    objects.set(imageIds.get(key), streamObject(dictionary, image.data))
  }
  return serializePdf(objects, catalogId)
}

function streamObject(dictionary, data) {
  return Buffer.concat([ascii(`<< ${dictionary} /Length ${data.length} >>\nstream\n`), data, ascii('\nendstream')])
}

function serializePdf(objects, rootId) {
  const maximumId = Math.max(...objects.keys())
  const chunks = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')]
  const offsets = Array(maximumId + 1).fill(0)
  let length = chunks[0].length
  for (let id = 1; id <= maximumId; id += 1) {
    const body = objects.get(id)
    if (!body) throw new Error(`Raw PDF builder omitted object ${id}.`)
    offsets[id] = length
    const object = Buffer.concat([ascii(`${id} 0 obj\n`), body, ascii('\nendobj\n')])
    chunks.push(object)
    length += object.length
  }
  const xrefOffset = length
  const xref = [`xref\n0 ${maximumId + 1}\n`, '0000000000 65535 f \n']
  for (let id = 1; id <= maximumId; id += 1) xref.push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  xref.push(`trailer\n<< /Size ${maximumId + 1} /Root ${rootId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)
  chunks.push(ascii(xref.join('')))
  return Buffer.concat(chunks)
}

function ascii(value) { return Buffer.from(value, 'latin1') }

function bootstrapHarness() {
  return `
const nativeCreateObjectURL = URL.createObjectURL.bind(URL)
const nativeRevokeObjectURL = URL.revokeObjectURL.bind(URL)
const smokeBlobs = new Map()
const smokeUrls = { created: [], revoked: [] }
URL.createObjectURL = (value) => {
  const href = nativeCreateObjectURL(value)
  if (value instanceof Blob) smokeBlobs.set(href, value)
  smokeUrls.created.push(href)
  return href
}
URL.revokeObjectURL = (href) => {
  smokeBlobs.delete(String(href))
  smokeUrls.revoked.push(String(href))
  nativeRevokeObjectURL(href)
}
window.__withoutSmokeBlobs = smokeBlobs
window.__withoutSmokeUrls = smokeUrls
window.__withoutOperatorListChunks = []
window.__withoutDeferredReadEvents = []
window.__withoutWorkerConstructions = []
const NativeWorker = globalThis.Worker
globalThis.Worker = class SmokeObservedWorker extends NativeWorker {
  constructor(url, options) {
    const parsed = new URL(String(url), location.href)
    super(url, options)
    window.__withoutWorkerConstructions.push({
      href: parsed.href,
      origin: parsed.origin,
      path: parsed.pathname,
      search: parsed.search,
      type: options?.type || 'classic',
      name: options?.name || '',
      constructed: true,
    })
  }
}
window.__withoutCommonObjGets = []
const wrappedCommonObjs = new WeakSet()
function summarizeCommonObject(value) {
  if (!value || typeof value !== 'object') return { kind: typeof value }
  return {
    kind: value.constructor?.name || 'object',
    width: Number.isFinite(Number(value.width)) ? Number(value.width) : null,
    height: Number.isFinite(Number(value.height)) ? Number(value.height) : null,
  }
}
function wrapCommonObjs(value) {
  if (!value || typeof value !== 'object' || wrappedCommonObjs.has(value) || typeof value.get !== 'function') return
  wrappedCommonObjs.add(value)
  const nativeGet = value.get
  value.get = function (reference, callback) {
    if (typeof reference !== 'string' || !reference.startsWith('g_')) return nativeGet.call(this, reference, callback)
    const event = { reference, callback: typeof callback === 'function', resolved: false, value: null }
    window.__withoutCommonObjGets.push(event)
    if (typeof callback === 'function') {
      return nativeGet.call(this, reference, (result) => {
        event.resolved = true
        event.value = summarizeCommonObject(result)
        callback(result)
      })
    }
    const result = nativeGet.call(this, reference)
    event.resolved = true
    event.value = summarizeCommonObject(result)
    return result
  }
}
Object.defineProperty(Object.prototype, 'commonObjs', {
  configurable: true,
  get() { return undefined },
  set(value) {
    Object.defineProperty(this, 'commonObjs', { configurable: true, enumerable: true, writable: true, value })
    wrapCommonObjs(value)
  },
})
const deferredReads = new Map()
const deferredStreams = new WeakMap()
const nativeFileStream = File.prototype.stream
File.prototype.stream = function (...args) {
  const stream = nativeFileStream.apply(this, args)
  const deferred = deferredReads.get(this.name)
  if (deferred) {
    deferredStreams.set(stream, deferred)
    window.__withoutDeferredReadEvents.push({ name: deferred.name, event: 'stream' })
  }
  return stream
}
const nativeGetReader = ReadableStream.prototype.getReader
ReadableStream.prototype.getReader = function (...args) {
  const deferred = deferredStreams.get(this)
  const reader = nativeGetReader.apply(this, args)
  const nativeRead = reader.read.bind(reader)
  const nativeCancel = reader.cancel.bind(reader)
  reader.read = async (...readArgs) => {
    if (deferred) {
      if (!deferred.readStarted) {
        deferred.readStarted = true
        window.__withoutDeferredReadEvents.push({ name: deferred.name, event: 'blocked-read' })
      }
      await deferred.promise
    }
    const result = await nativeRead(...readArgs)
    const value = result?.value
    if (value && Array.isArray(value.fnArray) && Array.isArray(value.argsArray)) {
      const globalRefs = []
      collectGlobalRefs(value.argsArray, globalRefs)
      window.__withoutOperatorListChunks.push({ length: value.fnArray.length, lastChunk: value.lastChunk === true, globalRefs: [...new Set(globalRefs)] })
    }
    return result
  }
  reader.cancel = async (...cancelArgs) => {
    if (deferred) window.__withoutDeferredReadEvents.push({ name: deferred.name, event: 'cancel' })
    try {
      const result = await nativeCancel(...cancelArgs)
      if (deferred) window.__withoutDeferredReadEvents.push({ name: deferred.name, event: 'cancel-fulfilled' })
      return result
    } catch (error) {
      if (deferred) window.__withoutDeferredReadEvents.push({ name: deferred.name, event: 'cancel-rejected' })
      throw error
    }
  }
  return reader
}
function collectGlobalRefs(value, output) {
  if (typeof value === 'string') {
    if (value.startsWith('g_')) output.push(value)
    return
  }
  if (!Array.isArray(value)) return
  for (const item of value) collectGlobalRefs(item, output)
}
window.__withoutDeferFileRead = (name) => {
  if (deferredReads.has(name)) throw new Error('Duplicate deferred file name: ' + name)
  let release
  const promise = new Promise((resolve) => { release = resolve })
  const deferred = { name, promise, readStarted: false, released: false }
  deferredReads.set(name, deferred)
  return () => {
    if (deferred.released) return
    deferred.released = true
    deferredReads.delete(name)
    window.__withoutDeferredReadEvents.push({ name, event: 'release' })
    release()
  }
}
window.__withoutCanvasAssignments = []
const nativeCreateElement = Document.prototype.createElement
Document.prototype.createElement = function (localName, ...args) {
  const element = nativeCreateElement.call(this, localName, ...args)
  if (String(localName).toLowerCase() === 'canvas') window.__withoutCanvasAssignments.push({ event: 'create' })
  return element
}
const nativeCreateElementNS = Document.prototype.createElementNS
Document.prototype.createElementNS = function (namespace, qualifiedName, ...args) {
  const element = nativeCreateElementNS.call(this, namespace, qualifiedName, ...args)
  if (String(qualifiedName).toLowerCase() === 'canvas') window.__withoutCanvasAssignments.push({ event: 'create-ns' })
  return element
}
if (typeof globalThis.OffscreenCanvas === 'function') {
  const NativeOffscreenCanvas = globalThis.OffscreenCanvas
  globalThis.OffscreenCanvas = new Proxy(NativeOffscreenCanvas, {
    construct(target, args) {
      window.__withoutCanvasAssignments.push({ event: 'create-offscreen', width: Number(args[0]), height: Number(args[1]) })
      return Reflect.construct(target, args, target)
    },
  })
}
for (const property of ['width', 'height']) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, property)
  if (!descriptor?.get || !descriptor?.set || !descriptor.configurable) throw new Error('Canvas instrumentation could not wrap ' + property + '.')
  Object.defineProperty(HTMLCanvasElement.prototype, property, {
    configurable: true,
    enumerable: descriptor.enumerable,
    get: descriptor.get,
    set(value) {
      window.__withoutCanvasAssignments.push({ event: 'assign', property, value: Number(value) })
      return descriptor.set.call(this, value)
    },
  })
}
let prototype = navigator
while (prototype) {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'serviceWorker')
  if (descriptor?.configurable) delete prototype.serviceWorker
  prototype = Object.getPrototypeOf(prototype)
}
`
}

function browserHarness(entry, includeStress, expectedPdfWorkerPath, expectedZipWorkerPath) {
  const functionalPaths = [
    '/fixtures/single-3x2.pdf',
    '/fixtures/multi-images.pdf',
    '/fixtures/shared-three-pages.pdf',
    '/fixtures/mask-only.pdf',
    '/fixtures/edge-4097.pdf',
    '/fixtures/count-101.pdf',
    '/fixtures/page-decode-6x4mp.pdf',
    '/fixtures/page-decode-7x4mp-partial.pdf',
    '/fixtures/pixels-4000x2000.pdf',
    '/fixtures/pixels-4000x2001.pdf',
    '/fixtures/malformed-negative-width.pdf',
  ]
  if (includeStress) functionalPaths.push('/fixtures/stress-rgb-4000x2000.pdf')
  return `
const root = document.querySelector('#tool-root')
const smoke = document.querySelector('#smoke')
const fixturePaths = ${JSON.stringify(functionalPaths)}
const expectedWorkerPaths = ${JSON.stringify([expectedPdfWorkerPath, expectedZipWorkerPath])}
const fixtureBytes = new Map()
let dispose
try {
  for (const path of fixturePaths) {
    const response = await fetch(path)
    if (!response.ok) throw new Error('Fixture request failed: ' + path + ' (' + response.status + ').')
    fixtureBytes.set(path, await response.arrayBuffer())
  }
  const { mount } = await import(${JSON.stringify(`/${entry}`)})
  dispose = mount({ root, route: {}, locale: 'en', params: {} })
  const elements = controls()
  const identities = []
  window.__pdfEmbeddedSmokePhase = 'functional'

  const singleRun = await runSuccess(file('/fixtures/single-3x2.pdf', 'single.pdf'), 1)
  const single = await pngArtifact(singleRun.anchors[0], 'seite-0001-bild-001.png', validateThreeByTwo, true)
  identities.push(identity('single', single))
  const singleUrls = singleRun.urls

  const multiRun = await runSuccess(file('/fixtures/multi-images.pdf', 'mixed.pdf'), 4)
  assertRevoked(singleUrls, 'single-to-multi replacement')
  const zip = await binaryArtifact(multiRun.anchors[0], 'mixed-bilder.zip', true)
  const multiPngs = [
    await pngArtifact(multiRun.anchors[1], 'seite-0001-bild-001.png', validateThreeByTwo, true),
    await pngArtifact(multiRun.anchors[2], 'seite-0001-bild-002.png', validateTwoByTwo, true),
    await pngArtifact(multiRun.anchors[3], 'seite-0002-bild-001.png', validateBitonal, true),
  ]
  identities.push(identity('multi-zip', zip), ...multiPngs.map((item, index) => identity('multi-png-' + (index + 1), item)))
  const multiUrls = multiRun.urls

  window.__withoutOperatorListChunks.length = 0
  window.__withoutCommonObjGets.length = 0
  const sharedRun = await runSuccess(file('/fixtures/shared-three-pages.pdf', 'shared.pdf'), 1)
  assertRevoked(multiUrls, 'multi-to-shared replacement')
  const sharedGlobalRefs = [...new Set(window.__withoutOperatorListChunks.flatMap((chunk) => chunk.globalRefs || []))]
  if (!sharedGlobalRefs.some((reference) => reference.startsWith('g_'))) throw new Error('The shared-page fixture did not exercise a PDF.js commonObjs global reference.')
  const sharedCommonGets = window.__withoutCommonObjGets.filter((event) => event.resolved && event.value?.width === 3 && event.value?.height === 2)
  if (!sharedCommonGets.length) throw new Error('The shared-page fixture did not resolve its 3x2 raster through page.commonObjs.get().')
  const shared = await pngArtifact(sharedRun.anchors[0], 'seite-0001-bild-001.png', validateThreeByTwo, true)
  identities.push(identity('shared', shared))
  const sharedUrls = sharedRun.urls

  const pageBudgetRun = await runSuccess(file('/fixtures/page-decode-6x4mp.pdf', 'page-budget-pass.pdf'), 7, 240_000)
  assertRevoked(sharedUrls, 'shared-to-6x4MP replacement')
  const pageBudgetZip = await binaryArtifact(pageBudgetRun.anchors[0], 'page-budget-pass-bilder.zip', true)
  const pageBudgetPngs = []
  for (let index = 0; index < 6; index += 1) {
    const color = [(index * 31 + 17) & 255, (index * 47 + 29) & 255, (index * 61 + 43) & 255]
    pageBudgetPngs.push(await pngArtifact(
      pageBudgetRun.anchors[index + 1],
      'seite-0001-bild-' + String(index + 1).padStart(3, '0') + '.png',
      (pixels, width, height) => validateSolidRgb(pixels, width, height, 2000, 2000, color),
      true,
    ))
  }
  identities.push(identity('6x4MP-zip', pageBudgetZip), ...pageBudgetPngs.map((item, index) => identity('6x4MP-png-' + (index + 1), item)))
  const pageBudgetUrls = pageBudgetRun.urls

  const pixelPassRun = await runSuccess(file('/fixtures/pixels-4000x2000.pdf', 'pixel-cap-pass.pdf'), 1, 240_000)
  assertRevoked(pageBudgetUrls, '6x4MP-to-8MP replacement')
  const pixelPass = await pngArtifact(
    pixelPassRun.anchors[0],
    'seite-0001-bild-001.png',
    (pixels, width, height) => validateSolidRgb(pixels, width, height, 4000, 2000, [37, 109, 211]),
    true,
  )
  identities.push(identity('8MP-pass', pixelPass))
  const pixelPassUrls = pixelPassRun.urls

  window.__withoutCanvasAssignments.length = 0
  await runFailure(file('/fixtures/mask-only.pdf', 'mask.pdf'), /No standalone raster image/u)
  assertNoCanvas('mask-only')
  assertRevoked(pixelPassUrls, '8MP-to-mask replacement')
  window.__withoutCanvasAssignments.length = 0
  await runFailure(file('/fixtures/edge-4097.pdf', 'edge.pdf'), /safe local image, pixel or output limits/u)
  assertNoCanvas('4097 px edge')
  window.__withoutCanvasAssignments.length = 0
  await runFailure(file('/fixtures/count-101.pdf', 'count.pdf'), /safe local image, pixel or output limits/u)
  window.__withoutCanvasAssignments.length = 0
  window.__withoutOperatorListChunks.length = 0
  await runFailure(file('/fixtures/page-decode-7x4mp-partial.pdf', 'page-decode-partial.pdf'), /safe local image, pixel or output limits/u)
  const partialChunks = window.__withoutOperatorListChunks.slice()
  const partialOperatorCount = partialChunks.reduce((sum, chunk) => sum + chunk.length, 0)
  if (partialOperatorCount <= 1_000 || !partialChunks.some((chunk) => chunk.length > 0 && !chunk.lastChunk) || partialChunks.some((chunk) => chunk.lastChunk)) {
    throw new Error('The 7x4MP failure did not prove a real non-final partial operator-list chunk: ' + JSON.stringify(partialChunks))
  }
  assertNoCanvas('7x4MP page-decode')
  window.__withoutCanvasAssignments.length = 0
  await runFailure(file('/fixtures/pixels-4000x2001.pdf', 'pixels.pdf'), /safe local image, pixel or output limits/u)
  assertNoCanvas('8,004,000 px')
  window.__withoutCanvasAssignments.length = 0
  await runFailure(file('/fixtures/malformed-negative-width.pdf', 'negative-width.pdf'), /safe local image, pixel or output limits/u)
  assertNoCanvas('negative-width bypass')

  const replacement = deferredFile('/fixtures/count-101.pdf', 'stale.pdf')
  select(replacement.file)
  elements.action.click()
  await waitFor(() => root.getAttribute('aria-busy') === 'true' && !elements.cancel.hidden, 2_000, 'replacement source to enter busy state')
  await waitFor(() => hasDeferredEvent('stale.pdf', 'blocked-read'), 2_000, 'replacement source to block its production stream read')
  select(file('/fixtures/single-3x2.pdf', 'replacement.pdf'))
  await waitFor(() => hasDeferredEvent('stale.pdf', 'cancel'), 2_000, 'replacement source reader cancellation')
  await waitFor(() => hasDeferredEvent('stale.pdf', 'cancel-fulfilled'), 2_000, 'replacement source fulfilled reader cancellation')
  replacement.release()
  await waitFor(() => root.getAttribute('aria-busy') !== 'true', 2_000, 'replaced source to settle')
  if (elements.status.textContent || outputAnchors().length) throw new Error('A replaced operation published stale status or output.')
  const replacementRun = await runSelectedSuccess(1)
  const replacementPng = await pngArtifact(replacementRun.anchors[0], 'seite-0001-bild-001.png', validateThreeByTwo, false)
  identities.push(identity('replacement', replacementPng))
  const replacementUrls = replacementRun.urls

  const cancellation = deferredFile('/fixtures/count-101.pdf', 'cancel.pdf')
  select(cancellation.file)
  assertRevoked(replacementUrls, 'replacement-to-cancel selection')
  elements.action.click()
  await waitFor(() => root.getAttribute('aria-busy') === 'true' && !elements.cancel.hidden, 2_000, 'cancel source to enter busy state')
  await waitFor(() => hasDeferredEvent('cancel.pdf', 'blocked-read'), 2_000, 'cancel source to block its production stream read')
  elements.cancel.click()
  await waitFor(() => root.getAttribute('aria-busy') !== 'true', 2_000, 'cancelled source to settle')
  if (!hasDeferredEvent('cancel.pdf', 'cancel-fulfilled')) throw new Error('Cancellation did not fulfill cancellation of the blocked production stream reader.')
  if (!/Extraction cancelled/u.test(elements.status.textContent || '') || outputAnchors().length) throw new Error('Cancellation did not fail closed.')
  const cancelledStatus = elements.status.textContent
  cancellation.release()
  await delay(100)
  if (elements.status.textContent !== cancelledStatus || outputAnchors().length) throw new Error('Cancelled work published a late result.')

  const disposeSuccess = await runSuccess(file('/fixtures/single-3x2.pdf', 'dispose-output.pdf'), 1)
  const disposeUrls = disposeSuccess.urls
  dispose()
  dispose = undefined
  assertRevoked(disposeUrls, 'dispose after output')
  if (outputAnchors().length || root.hasAttribute('aria-busy')) throw new Error('Dispose did not clear output and busy state.')

  dispose = mount({ root, route: {}, locale: 'en', params: {} })
  const disposal = deferredFile('/fixtures/count-101.pdf', 'dispose-active.pdf')
  select(disposal.file)
  controls().action.click()
  await waitFor(() => root.getAttribute('aria-busy') === 'true', 2_000, 'dispose source to enter busy state')
  await waitFor(() => hasDeferredEvent('dispose-active.pdf', 'blocked-read'), 2_000, 'dispose source to block its production stream read')
  const statusBeforeDispose = controls().status.textContent
  dispose()
  dispose = undefined
  await waitFor(() => hasDeferredEvent('dispose-active.pdf', 'cancel'), 2_000, 'disposed source reader cancellation')
  await waitFor(() => hasDeferredEvent('dispose-active.pdf', 'cancel-fulfilled'), 2_000, 'disposed source fulfilled reader cancellation')
  disposal.release()
  await delay(100)
  if (outputAnchors().length || root.hasAttribute('aria-busy') || controls().status.textContent !== statusBeforeDispose) throw new Error('Disposed work published a late mutation.')

  const stress = []
  ${includeStress ? `
  dispose = mount({ root, route: {}, locale: 'en', params: {} })
  let previousStressUrls = []
  let stableStressPixelSha = ''
  for (let run = 1; run <= 5; run += 1) {
    window.__pdfEmbeddedSmokePhase = 'stress-' + run
    const stressRun = await runSuccess(file('/fixtures/stress-rgb-4000x2000.pdf', 'stress-' + run + '.pdf'), 1, 240_000)
    assertRevoked(previousStressUrls, 'stress replacement ' + run)
    const artifact = await pngArtifact(stressRun.anchors[0], 'seite-0001-bild-001.png', validateStress, false)
    if (stableStressPixelSha && artifact.pixelSha256 !== stableStressPixelSha) throw new Error('Stress output pixel identity changed between serial runs.')
    stableStressPixelSha = artifact.pixelSha256
    stress.push({ run, encodedBytes: artifact.bytes, encodedSha256: artifact.sha256, pixelSha256: artifact.pixelSha256 })
    previousStressUrls = stressRun.urls
  }
  window.__pdfEmbeddedSmokePhase = 'stress-cleanup'
  select(file('/fixtures/single-3x2.pdf', 'stress-cleanup.pdf'))
  assertRevoked(previousStressUrls, 'final stress cleanup/replace')
  dispose()
  dispose = undefined
  ` : ''}

  window.__pdfEmbeddedSmokeResult = {
    identities,
    single,
    multi: { zip, pngs: multiPngs },
    shared,
    pageBudget: { zip: pageBudgetZip, pngs: pageBudgetPngs },
    pixelPass,
    partialChunk: { chunks: partialChunks, operatorCount: partialOperatorCount },
    commonObjs: { globalRefs: sharedGlobalRefs, gets: sharedCommonGets },
    stress,
    lifecycle: { cancel: true, replace: true, dispose: true, deferredEvents: window.__withoutDeferredReadEvents.slice() },
    workers: window.__withoutWorkerConstructions.slice(),
  }
  document.body.dataset.smoke = 'ok'
  smoke.textContent = 'ok'
} catch (error) {
  document.body.dataset.smoke = 'error'
  smoke.textContent = error instanceof Error ? error.stack || error.message : String(error)
} finally {
  dispose?.()
}
${browserHelperSource()}
`
}

async function verifyAndPersistArtifacts(artifacts, fixtureMap, includeStress) {
  if (!artifacts?.lifecycle?.cancel || !artifacts.lifecycle.replace || !artifacts.lifecycle.dispose) throw new Error('Browser did not prove cancel/replace/dispose lifecycle behavior.')
  const deferredEvents = artifacts.lifecycle.deferredEvents
  if (!Array.isArray(deferredEvents)) throw new Error('Browser omitted controlled production-stream lifecycle evidence.')
  for (const name of ['stale.pdf', 'cancel.pdf', 'dispose-active.pdf']) {
    for (const event of ['stream', 'blocked-read', 'cancel', 'cancel-fulfilled', 'release']) {
      if (!deferredEvents.some((item) => item?.name === name && item?.event === event)) throw new Error(`Browser omitted ${event} evidence for ${name}.`)
    }
    if (deferredEvents.some((item) => item?.name === name && item?.event === 'cancel-rejected')) throw new Error(`Browser observed a rejected production-stream cancellation for ${name}.`)
  }
  if (!Array.isArray(artifacts.commonObjs?.globalRefs) || !artifacts.commonObjs.globalRefs.some((reference) => typeof reference === 'string' && reference.startsWith('g_'))) {
    throw new Error(`Browser did not prove a production commonObjs reference: ${JSON.stringify(artifacts.commonObjs)}.`)
  }
  if (!Array.isArray(artifacts.commonObjs.gets) || !artifacts.commonObjs.gets.some((event) => event?.resolved && event.value?.width === 3 && event.value?.height === 2)) {
    throw new Error(`Browser did not prove a resolved page.commonObjs.get() raster: ${JSON.stringify(artifacts.commonObjs)}.`)
  }
  const decoded = new Map()
  for (const [scenario, artifact] of [
    ['single', artifacts.single],
    ['shared', artifacts.shared],
    ['multi-zip', artifacts.multi?.zip],
    ...((artifacts.multi?.pngs ?? []).map((artifact, index) => [`multi-png-${index + 1}`, artifact])),
    ['6x4MP-zip', artifacts.pageBudget?.zip],
    ...((artifacts.pageBudget?.pngs ?? []).map((artifact, index) => [`6x4MP-png-${index + 1}`, artifact])),
    ['8MP-pass', artifacts.pixelPass],
  ]) {
    if (!artifact || !/^[a-f0-9]{64}$/u.test(artifact.sha256) || typeof artifact.base64 !== 'string' || !artifact.base64) throw new Error(`Browser omitted bounded artifact evidence for ${scenario}.`)
    const bytes = Buffer.from(artifact.base64, 'base64')
    if (bytes.length !== artifact.bytes || sha256(bytes) !== artifact.sha256) throw new Error(`Browser artifact identity changed across CDP transfer for ${scenario}.`)
    decoded.set(scenario, { artifact, bytes })
  }
  const expectedPngNames = ['seite-0001-bild-001.png', 'seite-0001-bild-002.png', 'seite-0002-bild-001.png']
  for (let index = 0; index < expectedPngNames.length; index += 1) {
    const current = decoded.get(`multi-png-${index + 1}`)
    if (current.artifact.name !== expectedPngNames[index]) throw new Error(`Unexpected multi-image output name ${current.artifact.name}.`)
    verifyPngEnvelope(current.bytes, current.artifact.width, current.artifact.height)
  }
  for (const scenario of ['single', 'shared']) {
    const current = decoded.get(scenario)
    if (current.artifact.name !== 'seite-0001-bild-001.png') throw new Error(`Unexpected ${scenario} output name ${current.artifact.name}.`)
    verifyPngEnvelope(current.bytes, 3, 2)
  }
  const zip = decoded.get('multi-zip')
  if (zip.artifact.name !== 'mixed-bilder.zip' || zip.artifact.type !== 'application/zip') throw new Error('ZIP output name or MIME type changed.')
  const expectedZipEntries = new Map(expectedPngNames.map((name, index) => [name, decoded.get(`multi-png-${index + 1}`).bytes]))
  verifyZipArchive(zip.bytes, expectedZipEntries)
  const pageBudgetNames = Array.from({ length: 6 }, (_, index) => `seite-0001-bild-${String(index + 1).padStart(3, '0')}.png`)
  for (let index = 0; index < pageBudgetNames.length; index += 1) {
    const current = decoded.get(`6x4MP-png-${index + 1}`)
    if (current.artifact.name !== pageBudgetNames[index]) throw new Error(`Unexpected 6x4MP output name ${current.artifact.name}.`)
    verifyPngEnvelope(current.bytes, 2000, 2000)
  }
  const pageBudgetZip = decoded.get('6x4MP-zip')
  if (pageBudgetZip.artifact.name !== 'page-budget-pass-bilder.zip' || pageBudgetZip.artifact.type !== 'application/zip') throw new Error('6x4MP ZIP output name or MIME type changed.')
  verifyZipArchive(pageBudgetZip.bytes, new Map(pageBudgetNames.map((name, index) => [name, decoded.get(`6x4MP-png-${index + 1}`).bytes])))
  const pixelPass = decoded.get('8MP-pass')
  if (pixelPass.artifact.name !== 'seite-0001-bild-001.png') throw new Error(`Unexpected 8MP output name ${pixelPass.artifact.name}.`)
  verifyPngEnvelope(pixelPass.bytes, 4000, 2000)
  if (
    !Number.isSafeInteger(artifacts.partialChunk?.operatorCount)
    || artifacts.partialChunk.operatorCount <= 1_000
    || !Array.isArray(artifacts.partialChunk.chunks)
    || !artifacts.partialChunk.chunks.some((chunk) => chunk.length > 0 && chunk.lastChunk === false)
    || artifacts.partialChunk.chunks.some((chunk) => chunk.lastChunk === true)
  ) throw new Error(`Browser omitted strict partial-chunk failure evidence: ${JSON.stringify(artifacts.partialChunk)}`)
  if (includeStress) {
    if (!Array.isArray(artifacts.stress) || artifacts.stress.length !== 5) throw new Error('Stress mode did not complete exactly five serial runs.')
    const first = artifacts.stress[0]
    for (const run of artifacts.stress) {
      if (!Number.isSafeInteger(run.encodedBytes) || run.encodedBytes < 1 || !/^[a-f0-9]{64}$/u.test(run.encodedSha256) || !/^[a-f0-9]{64}$/u.test(run.pixelSha256)) throw new Error(`Stress run ${run.run} omitted output identity.`)
      if (run.encodedSha256 !== first.encodedSha256 || run.pixelSha256 !== first.pixelSha256 || run.encodedBytes !== first.encodedBytes) throw new Error('Serial stress outputs were not byte- and pixel-deterministic.')
    }
  }

  const outputDirectory = join(projectRoot, 'tmp', 'audits', '2026-08-13', 'pdfembeddedimages')
  await mkdir(outputDirectory, { recursive: true })
  const files = new Map([
    ['single-3x2.pdf', fixtureMap.get('/fixtures/single-3x2.pdf')],
    ['mixed-images.pdf', fixtureMap.get('/fixtures/multi-images.pdf')],
    ['shared-three-pages.pdf', fixtureMap.get('/fixtures/shared-three-pages.pdf')],
    ['page-decode-6x4mp.pdf', fixtureMap.get('/fixtures/page-decode-6x4mp.pdf')],
    ['pixels-4000x2000.pdf', fixtureMap.get('/fixtures/pixels-4000x2000.pdf')],
    ['single-seite-0001-bild-001.png', decoded.get('single').bytes],
    ['mixed-bilder.zip', zip.bytes],
    ['mixed-seite-0001-bild-001.png', decoded.get('multi-png-1').bytes],
    ['mixed-seite-0001-bild-002.png', decoded.get('multi-png-2').bytes],
    ['mixed-seite-0002-bild-001.png', decoded.get('multi-png-3').bytes],
    ['shared-seite-0001-bild-001.png', decoded.get('shared').bytes],
    ['page-budget-pass-bilder.zip', pageBudgetZip.bytes],
    ...pageBudgetNames.map((name, index) => [`page-budget-pass-${name}`, decoded.get(`6x4MP-png-${index + 1}`).bytes]),
    ['pixel-cap-pass-seite-0001-bild-001.png', pixelPass.bytes],
  ])
  const identities = {}
  for (const [name, bytes] of files) {
    if (!Buffer.isBuffer(bytes)) throw new Error(`Persisted evidence source is missing: ${name}.`)
    await writeFile(join(outputDirectory, name), bytes)
    identities[name] = { bytes: bytes.length, sha256: sha256(bytes) }
  }
  const register = {
    auditDate: '2026-08-13',
    generator: 'scripts/pdf-embedded-images-browser-smoke.mjs',
    mode: includeStress ? 'functional+5-run-stress' : 'functional',
    files: identities,
  }
  await writeFile(join(outputDirectory, 'sha256.json'), `${JSON.stringify(register, null, 2)}\n`, 'utf8')
  return { directory: outputDirectory, files: identities }
}

function verifyPngEnvelope(bytes, expectedWidth, expectedHeight) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(signature)) throw new Error('Output is not a structurally valid PNG.')
  let offset = 8
  let sawHeader = false
  let sawData = false
  let sawEnd = false
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) throw new Error('PNG chunk header is truncated.')
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > bytes.length) throw new Error(`PNG ${type} chunk is truncated.`)
    const expectedCrc = bytes.readUInt32BE(dataEnd)
    const actualCrc = crc32(bytes.subarray(offset + 4, dataEnd))
    if (expectedCrc !== actualCrc) throw new Error(`PNG ${type} CRC mismatch.`)
    if (type === 'IHDR') {
      if (sawHeader || length !== 13 || bytes.readUInt32BE(dataStart) !== expectedWidth || bytes.readUInt32BE(dataStart + 4) !== expectedHeight) throw new Error('PNG IHDR geometry changed.')
      sawHeader = true
    } else if (type === 'IDAT') sawData = true
    else if (type === 'IEND') {
      if (length !== 0 || dataEnd + 4 !== bytes.length) throw new Error('PNG IEND is malformed or followed by trailing bytes.')
      sawEnd = true
    }
    offset = dataEnd + 4
  }
  if (!sawHeader || !sawData || !sawEnd) throw new Error('PNG is missing IHDR, IDAT or IEND.')
}

function verifyZipArchive(bytes, expectedEntries) {
  let eocd = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break }
  }
  if (eocd < 0 || eocd + 22 > bytes.length) throw new Error('ZIP EOCD is missing or truncated.')
  if (bytes.readUInt16LE(eocd + 4) !== 0 || bytes.readUInt16LE(eocd + 6) !== 0) throw new Error('Multi-disk ZIP output is forbidden.')
  const entryCount = bytes.readUInt16LE(eocd + 10)
  const centralSize = bytes.readUInt32LE(eocd + 12)
  const centralOffset = bytes.readUInt32LE(eocd + 16)
  const commentLength = bytes.readUInt16LE(eocd + 20)
  if (entryCount !== expectedEntries.size || centralOffset + centralSize !== eocd || eocd + 22 + commentLength !== bytes.length) throw new Error('ZIP central-directory bounds or entry count changed.')
  const observed = new Map()
  let offset = centralOffset
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > eocd || bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error('ZIP central-directory entry is malformed.')
    const flags = bytes.readUInt16LE(offset + 8)
    const method = bytes.readUInt16LE(offset + 10)
    const expectedCrc = bytes.readUInt32LE(offset + 16)
    const compressedSize = bytes.readUInt32LE(offset + 20)
    const uncompressedSize = bytes.readUInt32LE(offset + 24)
    const nameLength = bytes.readUInt16LE(offset + 28)
    const extraLength = bytes.readUInt16LE(offset + 30)
    const entryCommentLength = bytes.readUInt16LE(offset + 32)
    const localOffset = bytes.readUInt32LE(offset + 42)
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength)
    if ((flags & 1) !== 0 || method !== 0 || !expectedEntries.has(name) || observed.has(name) || name.includes('/') || name.includes('\\')) throw new Error(`ZIP entry is unsafe, compressed or unexpected: ${name}.`)
    if (localOffset + 30 > centralOffset || bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`ZIP local header is malformed for ${name}.`)
    const localNameLength = bytes.readUInt16LE(localOffset + 26)
    const localExtraLength = bytes.readUInt16LE(localOffset + 28)
    const localName = bytes.toString('utf8', localOffset + 30, localOffset + 30 + localNameLength)
    if (localName !== name) throw new Error(`ZIP local and central names differ for ${name}.`)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const dataEnd = dataStart + compressedSize
    if (dataEnd > centralOffset) throw new Error(`ZIP compressed data exceeds archive bounds for ${name}.`)
    const compressed = bytes.subarray(dataStart, dataEnd)
    const uncompressed = compressed
    const expected = expectedEntries.get(name)
    if (uncompressed.length !== uncompressedSize || crc32(uncompressed) !== expectedCrc || !uncompressed.equals(expected)) throw new Error(`ZIP entry bytes, CRC or size changed for ${name}.`)
    observed.set(name, uncompressed)
    offset += 46 + nameLength + extraLength + entryCommentLength
  }
  if (offset !== eocd || observed.size !== expectedEntries.size) throw new Error('ZIP central directory was not consumed exactly.')
}

function createCrcTable() {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
}

function crc32(bytes) {
  const table = createCrcTable()
  let value = 0xffffffff
  for (const byte of bytes) value = table[(value ^ byte) & 255] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex') }

async function fileIdentity(path) {
  const bytes = await readFile(path)
  return { bytes: bytes.length, sha256: sha256(bytes) }
}

function countIdentities(identities) {
  const counts = new Map()
  for (const identity of identities) counts.set(identity, (counts.get(identity) ?? 0) + 1)
  return Object.fromEntries([...counts].sort(([left], [right]) => left.localeCompare(right)))
}

function collectManifestPaths(currentManifest, key, paths, visited) {
  if (visited.has(key)) return
  visited.add(key)
  const entry = currentManifest[key]
  if (!entry) throw new Error(`Production manifest closure is missing ${key}.`)
  for (const file of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) {
    if (typeof file === 'string') paths.add(`/${file}`)
  }
  for (const dependency of entry.imports ?? []) collectManifestPaths(currentManifest, dependency, paths, visited)
  if (key !== 'index.html') {
    for (const dependency of entry.dynamicImports ?? []) collectManifestPaths(currentManifest, dependency, paths, visited)
  }
}

async function findEmittedWorker(paths, currentManifest, label, pattern) {
  const matches = new Set()
  for (const [key, entry] of Object.entries(currentManifest)) {
    if (!key.includes(label)) continue
    for (const file of [entry?.file, ...(entry?.assets ?? [])]) {
      if (typeof file === 'string' && file.includes(label)) matches.add(file.startsWith('/') ? file : `/${file}`)
    }
  }
  for (const pathname of paths) {
    if (!/\.(?:js|mjs)$/u.test(pathname)) continue
    const source = safeDistPath(pathname)
    if (!source || !await isFile(source)) continue
    const text = await readFile(source, 'utf8')
    for (const match of text.matchAll(pattern)) matches.add(match[0].startsWith('/') ? match[0] : `/${match[0]}`)
  }
  const existing = []
  for (const pathname of matches) {
    const source = safeDistPath(pathname)
    if (source && await isFile(source)) existing.push(pathname)
  }
  if (existing.length !== 1) throw new Error(`Expected exactly one emitted ${label} asset in the current production bundle, found ${JSON.stringify(existing)}. Build the current source tree first.`)
  paths.add(existing[0])
  return existing[0]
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
  if (extension === '.woff2') return 'font/woff2'
  if (extension === '.png') return 'image/png'
  if (extension === '.svg') return 'image/svg+xml'
  return 'application/octet-stream'
}

async function isFile(path) {
  try { return (await stat(path)).isFile() } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

async function runBrowser(command, args, origin, url, timeoutMs) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  let diagnostics = ''
  let resolveDebugger
  let rejectDebugger
  const debuggerURL = new Promise((resolveURL, rejectURL) => { resolveDebugger = resolveURL; rejectDebugger = rejectURL })
  const record = (chunk) => {
    diagnostics = `${diagnostics}${chunk}`.slice(-12_000)
    const match = diagnostics.match(/DevTools listening on (ws:\/\/[^\s]+)/u)
    if (match) resolveDebugger(match[1])
  }
  child.stdout.on('data', record)
  child.stderr.on('data', record)
  child.once('error', rejectDebugger)
  child.once('close', (code) => rejectDebugger(new Error(`Chrome exited early (${code}).\n${diagnostics}`)))
  let socket
  const externalRequests = []
  const cspViolations = []
  const runtimeExceptions = []
  const httpErrors = []
  const sameOriginRequests = []
  const processPeaks = new Map()
  const phasePeaks = new Map()
  const rendererPids = new Set()
  const workerTargets = new Set()
  const webWorkerUrls = new Set()
  const workerCanvasEvents = []
  const workerInstrumentations = []
  const workerInitializationTasks = []
  const workerInstrumentationErrors = []
  let baselineRss = null
  let peakRss = 0
  let peakV8Used = 0
  let peakV8Total = 0
  try {
    const browserURL = await withTimeout(debuggerURL, 10_000, 'Chrome did not expose DevTools.')
    const target = await waitForTarget(new URL(browserURL).port, timeoutMs)
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await withTimeout(new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', resolveOpen, { once: true })
      socket.addEventListener('error', () => rejectOpen(new Error('Could not connect to Chrome.')), { once: true })
    }), 10_000, 'Could not connect to Chrome.')
    let cdp
    cdp = createCdpClient(socket, (event) => {
      if (event.method === 'Runtime.exceptionThrown') {
        const message = event.params?.exceptionDetails?.exception?.description || event.params?.exceptionDetails?.text || 'browser exception'
        runtimeExceptions.push(message)
        diagnostics = `${diagnostics}\n${message}`.slice(-12_000)
      }
      if (event.method === 'Runtime.consoleAPICalled') {
        const message = event.params?.args?.[0]?.value
        if (typeof message === 'string' && message.startsWith('__WITHOUT_WORKER_CANVAS__')) {
          try { workerCanvasEvents.push(JSON.parse(message.slice('__WITHOUT_WORKER_CANVAS__'.length))) } catch (error) { workerInstrumentationErrors.push(`Invalid worker canvas event: ${error}`) }
        } else diagnostics = `${diagnostics}\nconsole: ${event.params?.args?.map((item) => item.value ?? item.description ?? '').join(' ') || ''}`.slice(-12_000)
      }
      if (event.method === 'Log.entryAdded') {
        diagnostics = `${diagnostics}\n${event.params?.entry?.text || ''}`.slice(-12_000)
        if (event.params?.entry?.source === 'security') cspViolations.push(event.params.entry.text)
      }
      if (event.method === 'Network.requestWillBeSent') {
        const requested = event.params?.request?.url
        if (typeof requested === 'string' && /^https?:/u.test(requested) && new URL(requested).origin !== origin) externalRequests.push(requested)
        else if (typeof requested === 'string' && /^https?:/u.test(requested)) {
          const parsed = new URL(requested)
          sameOriginRequests.push({ method: event.params?.request?.method ?? 'GET', path: parsed.pathname, search: parsed.search, type: event.params?.type ?? '' })
        }
      }
      if (event.method === 'Network.responseReceived' && event.params?.response?.status >= 400) httpErrors.push({ status: event.params.response.status, url: event.params.response.url })
      if (event.method === 'Network.requestWillBeSent' && event.params?.type === 'Worker') {
        const requested = event.params?.request?.url
        if (typeof requested === 'string') webWorkerUrls.add(requested)
      }
      if (event.method === 'Target.targetCreated' && ['worker', 'shared_worker', 'service_worker'].includes(event.params?.targetInfo?.type)) {
        workerTargets.add(`${event.params.targetInfo.type}:${event.params.targetInfo.url || '(pending URL)'}`)
      }
      if (event.method === 'Target.attachedToTarget' && event.params?.targetInfo?.type === 'worker' && typeof event.params?.sessionId === 'string') {
        const sessionId = event.params.sessionId
        const targetUrl = event.params.targetInfo.url || ''
        const task = (async () => {
          let scenario = 'unknown'
          try {
            const evaluated = await cdp('Runtime.evaluate', { expression: `globalThis.__pdfEmbeddedSmokeScenario || 'unknown'`, returnByValue: true })
            scenario = evaluated?.result?.result?.value || 'unknown'
            await cdp('Runtime.enable', {}, sessionId)
            await cdp('Runtime.evaluate', { expression: workerCanvasBootstrap(scenario) }, sessionId)
            workerInstrumentations.push({ scenario, url: targetUrl, sessionId })
          } finally {
            await cdp('Runtime.runIfWaitingForDebugger', {}, sessionId)
          }
        })()
        workerInitializationTasks.push(task.catch((error) => { workerInstrumentationErrors.push(error instanceof Error ? error.message : String(error)) }))
      }
    })
    await cdp('Runtime.enable')
    await cdp('Log.enable')
    await cdp('Network.enable')
    await cdp('Page.enable')
    await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
    await cdp('Target.setDiscoverTargets', { discover: true })
    const firstSnapshot = await sampleChromeProcesses(child.pid)
    baselineRss = firstSnapshot.reduce((sum, item) => sum + item.rssBytes, 0)
    recordProcessSnapshot(firstSnapshot, 'startup', processPeaks, phasePeaks)
    peakRss = baselineRss
    const navigation = await cdp('Page.navigate', { url })
    if (navigation?.result?.errorText) throw new Error(`PDF embedded-images harness navigation failed: ${navigation.result.errorText}`)
    const started = Date.now()
    let lastState
    let polls = 0
    while (Date.now() - started < timeoutMs) {
      const evaluated = await cdp('Runtime.evaluate', {
        expression: `({ href: location.href, status: document.body?.dataset.smoke || 'loading', text: document.querySelector('#smoke')?.textContent || '', phase: globalThis.__pdfEmbeddedSmokePhase || 'functional', artifacts: globalThis.__pdfEmbeddedSmokeResult || null })`,
        returnByValue: true,
      })
      lastState = evaluated?.result?.result?.value
      if (lastState?.href !== url) throw new Error(`PDF embedded-images harness left its exact URL: ${JSON.stringify(lastState)}.`)
      if (polls % 2 === 0) {
        const [snapshot, heap] = await Promise.all([
          sampleChromeProcesses(child.pid),
          cdp('Runtime.getHeapUsage').catch(() => null),
        ])
        const phase = lastState?.phase || 'functional'
        const total = snapshot.reduce((sum, item) => sum + item.rssBytes, 0)
        for (const item of snapshot) if (item.type.startsWith('renderer')) rendererPids.add(item.pid)
        peakRss = Math.max(peakRss, total)
        recordProcessSnapshot(snapshot, phase, processPeaks, phasePeaks)
        peakV8Used = Math.max(peakV8Used, Number(heap?.result?.usedSize ?? 0))
        peakV8Total = Math.max(peakV8Total, Number(heap?.result?.totalSize ?? 0))
      }
      polls += 1
      if (lastState?.status === 'ok' || lastState?.status === 'error') {
        await Promise.all(workerInitializationTasks)
        if (workerInstrumentationErrors.length) throw new Error(`Worker canvas instrumentation failed: ${workerInstrumentationErrors.join('; ')}`)
        const finalSnapshot = await sampleChromeProcesses(child.pid)
        const finalTotal = finalSnapshot.reduce((sum, item) => sum + item.rssBytes, 0)
        peakRss = Math.max(peakRss, finalTotal)
        recordProcessSnapshot(finalSnapshot, lastState?.phase || 'final', processPeaks, phasePeaks)
        return {
          ...lastState,
          diagnostics,
          externalRequests,
          cspViolations,
          runtimeExceptions,
          httpErrors,
          sameOriginRequests,
          workerCanvasEvents,
          workerInstrumentations,
          memory: {
            measurement: 'host ps RSS for the Chrome process tree; renderer RSS includes dedicated web-worker threads; report-only, no release threshold',
            hostRssBaselineBytes: baselineRss,
            hostRssPeakBytes: peakRss,
            hostRssDeltaBytes: baselineRss === null ? null : Math.max(0, peakRss - baselineRss),
            hostRssPeakByPhase: Object.fromEntries([...phasePeaks].sort(([left], [right]) => left.localeCompare(right))),
            hostRssPeakByProcess: [...processPeaks.values()].sort((left, right) => left.pid - right.pid),
            rendererProcessIds: [...rendererPids].sort((left, right) => left - right),
            observedWorkerTargets: [...workerTargets].sort(),
            observedWorkerRequestUrls: [...webWorkerUrls].sort(),
            workerRssAttribution: 'Dedicated workers execute as threads inside renderer processes in this Chrome build; host ps does not expose per-worker-thread RSS.',
            rendererV8HeapPeakUsedBytes: peakV8Used,
            rendererV8HeapPeakTotalBytes: peakV8Total,
          },
        }
      }
      await sleep(100)
    }
    throw new Error(`PDF embedded-images browser smoke exceeded ${timeoutMs} ms at ${JSON.stringify(lastState)}.\n${diagnostics}`)
  } finally {
    if (socket?.readyState === WebSocket.OPEN) socket.close()
    child.kill('SIGTERM')
    await waitForChildClose(child)
  }
}

function recordProcessSnapshot(snapshot, phase, processPeaks, phasePeaks) {
  const total = snapshot.reduce((sum, item) => sum + item.rssBytes, 0)
  phasePeaks.set(phase, Math.max(phasePeaks.get(phase) ?? 0, total))
  for (const item of snapshot) {
    const existing = processPeaks.get(item.pid)
    if (!existing) {
      processPeaks.set(item.pid, { pid: item.pid, type: item.type, peakRssBytes: item.rssBytes, peakByPhase: { [phase]: item.rssBytes } })
      continue
    }
    existing.peakRssBytes = Math.max(existing.peakRssBytes, item.rssBytes)
    existing.peakByPhase[phase] = Math.max(existing.peakByPhase[phase] ?? 0, item.rssBytes)
  }
}

async function sampleChromeProcesses(rootPid) {
  if (!Number.isSafeInteger(rootPid)) throw new Error(`Cannot sample Chrome RSS for invalid root PID ${rootPid}.`)
  const output = await processOutput('ps', ['-axo', 'pid=,ppid=,rss=,command='])
  const processes = []
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u)
    if (!match) continue
    processes.push({ pid: Number(match[1]), ppid: Number(match[2]), rssBytes: Number(match[3]) * 1024, command: match[4] })
  }
  const descendants = new Set([rootPid])
  let changed = true
  while (changed) {
    changed = false
    for (const process of processes) {
      if (descendants.has(process.ppid) && !descendants.has(process.pid)) { descendants.add(process.pid); changed = true }
    }
  }
  const snapshot = processes.filter((process) => descendants.has(process.pid)).map((process) => ({
    pid: process.pid,
    rssBytes: process.rssBytes,
    type: chromeProcessType(process.command, process.pid === rootPid),
  }))
  if (!snapshot.length || !snapshot.some((process) => process.pid === rootPid) || !snapshot.some((process) => process.type.startsWith('renderer')) || snapshot.some((process) => !Number.isSafeInteger(process.rssBytes) || process.rssBytes <= 0)) {
    throw new Error(`Chrome RSS sampling returned an invalid process tree for PID ${rootPid}.`)
  }
  return snapshot
}

function chromeProcessType(command, root) {
  if (root) return 'browser'
  const match = command.match(/--type=([^\s]+)/u)
  if (!match) return 'child'
  if (match[1] === 'renderer') return 'renderer (includes web-worker threads)'
  if (match[1] === 'utility') {
    const subtype = command.match(/--utility-sub-type=([^\s]+)/u)?.[1]
    return subtype ? `utility:${subtype}` : 'utility'
  }
  return match[1]
}

function processOutput(command, args) {
  return new Promise((resolveOutput, rejectOutput) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.once('error', rejectOutput)
    child.once('close', (code) => code === 0 ? resolveOutput(stdout) : rejectOutput(new Error(`${command} failed (${code}): ${stderr}`)))
  })
}

async function waitForTarget(port, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < Math.min(timeoutMs, 10_000)) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      const target = targets.find((candidate) => candidate.type === 'page')
      if (target) return target
    } catch {}
    await sleep(100)
  }
  throw new Error('Chrome did not expose a page target.')
}

function createCdpClient(socket, onEvent) {
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (!message.id) return onEvent(message)
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    message.error ? request.reject(new Error(message.error.message)) : request.resolve(message)
  })
  return (method, params = {}, sessionId = '') => new Promise((resolveRequest, rejectRequest) => {
    const id = ++nextId
    pending.set(id, { resolve: resolveRequest, reject: rejectRequest })
    socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
  })
}

function workerCanvasBootstrap(scenario) {
  return `
(() => {
  const marker = '__WITHOUT_WORKER_CANVAS__'
  const scenario = ${JSON.stringify(scenario)}
  const report = (event) => console.log(marker + JSON.stringify({ scenario, ...event }))
  const NativeOffscreenCanvas = globalThis.OffscreenCanvas
  if (typeof NativeOffscreenCanvas !== 'function') {
    report({ event: 'unavailable' })
    return
  }
  globalThis.OffscreenCanvas = new Proxy(NativeOffscreenCanvas, {
    construct(target, args) {
      report({ event: 'create', width: Number(args[0]), height: Number(args[1]) })
      return Reflect.construct(target, args, target)
    },
  })
  for (const property of ['width', 'height']) {
    const descriptor = Object.getOwnPropertyDescriptor(NativeOffscreenCanvas.prototype, property)
    if (!descriptor?.get || !descriptor?.set || !descriptor.configurable) continue
    Object.defineProperty(NativeOffscreenCanvas.prototype, property, {
      configurable: true,
      enumerable: descriptor.enumerable,
      get: descriptor.get,
      set(value) {
        report({ event: 'assign', property, value: Number(value) })
        return descriptor.set.call(this, value)
      },
    })
  }
  report({ event: 'instrumented' })
})()
`
}

function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolveValue, rejectValue) => {
    const timer = setTimeout(() => rejectValue(new Error(message)), timeoutMs)
    void promise.then((value) => { clearTimeout(timer); resolveValue(value) }, (error) => { clearTimeout(timer); rejectValue(error) })
  })
}

function sleep(milliseconds) { return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds)) }

async function waitForChildClose(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise((resolveClose) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolveClose() }, 2_000)
    child.once('close', () => { clearTimeout(timer); resolveClose() })
  })
}

function browserHelperSource() {
  return `
function controls() {
  const input = root.querySelector('#pdfembedded-file')
  const action = root.querySelector('#pdfembedded-go')
  const cancel = root.querySelector('#pdfembedded-cancel')
  const status = root.querySelector('#pdfembedded-status')
  const result = root.querySelector('#pdfembedded-result')
  if (!input || !action || !cancel || !status || !result) throw new Error('PDF embedded-images controls are missing exact production IDs.')
  return { input, action, cancel, status, result }
}

function hasDeferredEvent(name, event) {
  return window.__withoutDeferredReadEvents.some((item) => item.name === name && item.event === event)
}

function assertNoCanvas(stage) {
  if (window.__withoutCanvasAssignments.length) throw new Error(stage + ' reached a product/PDF.js canvas before failing: ' + JSON.stringify(window.__withoutCanvasAssignments))
}

function file(path, name) { return new File([fixtureBytes.get(path)], name, { type: 'application/pdf' }) }

function deferredFile(path, name) {
  const bytes = fixtureBytes.get(path)
  const value = new File([bytes], name, { type: 'application/pdf' })
  return { file: value, release: window.__withoutDeferFileRead(name) }
}

function select(value) {
  const input = controls().input
  window.__pdfEmbeddedSmokeScenario = value.name
  const transfer = new DataTransfer()
  transfer.items.add(value)
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  if (controls().action.disabled) throw new Error('PDF embedded-images tool rejected a real PDF fixture.')
}

async function runSuccess(value, expectedOutputs, timeout = 120_000) {
  select(value)
  return runSelectedSuccess(expectedOutputs, timeout)
}

async function runSelectedSuccess(expectedOutputs, timeout = 120_000) {
  const elements = controls()
  elements.action.click()
  await waitFor(() => elements.result.dataset.resultReady === 'true' || elements.status.classList.contains('error'), timeout, 'successful extraction')
  if (elements.status.classList.contains('error')) throw new Error('Expected extraction success, received: ' + elements.status.textContent)
  const anchors = outputAnchors()
  if (anchors.length !== expectedOutputs) throw new Error('Expected ' + expectedOutputs + ' outputs, received ' + anchors.length + '.')
  if (root.getAttribute('aria-busy') === 'true') await waitFor(() => root.getAttribute('aria-busy') !== 'true', 2_000, 'successful extraction cleanup')
  return { anchors, urls: anchors.map((anchor) => anchor.href) }
}

async function runFailure(value, expectedStatus) {
  const createdUrlCount = window.__withoutSmokeUrls.created.length
  select(value)
  controls().action.click()
  await waitFor(() => controls().status.classList.contains('error') && root.getAttribute('aria-busy') !== 'true', 120_000, 'fail-closed extraction')
  if (!expectedStatus.test(controls().status.textContent || '')) throw new Error('Unexpected fail-closed status: ' + controls().status.textContent)
  if (outputAnchors().length || controls().result.dataset.resultReady) throw new Error('Fail-closed extraction published partial output.')
  const createdUrls = window.__withoutSmokeUrls.created.slice(createdUrlCount)
  if (createdUrls.length) throw new Error('Fail-closed extraction created transient output Blob URL(s): ' + JSON.stringify(createdUrls))
}

function outputAnchors() { return [...root.querySelectorAll('.result a[download]')] }

function assertRevoked(urls, stage) {
  const live = urls.filter((url) => window.__withoutSmokeBlobs.has(url))
  if (live.length) throw new Error(stage + ' did not revoke ' + live.length + ' prior output URL(s).')
}

async function binaryArtifact(anchor, expectedName, includeBytes) {
  if (anchor.download !== expectedName || !anchor.href.startsWith('blob:')) throw new Error('Unexpected output link: ' + JSON.stringify({ expectedName, name: anchor.download, href: anchor.href }))
  const blob = window.__withoutSmokeBlobs.get(anchor.href)
  if (!(blob instanceof Blob) || blob.size < 1) throw new Error('Output Blob is missing or empty: ' + expectedName)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  return { name: expectedName, type: blob.type, bytes: bytes.length, sha256: await digest(bytes), base64: includeBytes ? toBase64(bytes) : '' }
}

async function pngArtifact(anchor, expectedName, validator, includeBytes) {
  const artifact = await binaryArtifact(anchor, expectedName, includeBytes)
  const blob = window.__withoutSmokeBlobs.get(anchor.href)
  if (blob.type !== 'image/png') throw new Error('PNG output has unexpected MIME type: ' + blob.type)
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  try {
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(bitmap, 0, 0)
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data
    validator(pixels, bitmap.width, bitmap.height)
    return { ...artifact, width: bitmap.width, height: bitmap.height, pixelSha256: await digest(pixels) }
  } finally {
    bitmap.close()
    canvas.width = 0
    canvas.height = 0
  }
}

function validateThreeByTwo(pixels, width, height) {
  const expected = [255,0,0, 0,255,0, 0,0,255, 255,255,0, 0,255,255, 255,0,255]
  validateRgb(pixels, width, height, 3, 2, (index, channel) => expected[index * 3 + channel])
}

function validateTwoByTwo(pixels, width, height) {
  const expected = [16,32,48, 64,80,96, 112,128,144, 160,176,192]
  validateRgb(pixels, width, height, 2, 2, (index, channel) => expected[index * 3 + channel])
}

function validateBitonal(pixels, width, height) {
  const bits = [1,0,1,1,0,0,1,0]
  validateRgb(pixels, width, height, 8, 1, (index) => bits[index] ? 255 : 0)
}

function validateSolidRgb(pixels, width, height, expectedWidth, expectedHeight, color) {
  validateRgb(pixels, width, height, expectedWidth, expectedHeight, (_index, channel) => color[channel])
}

function validateStress(pixels, width, height) {
  validateRgb(pixels, width, height, 4000, 2000, (index, channel) => {
    const x = index % 4000
    const y = Math.floor(index / 4000)
    if (channel === 0) return (x * 17 + y * 31 + ((x * y) >>> 3)) & 255
    if (channel === 1) return (x * 43 + y * 13 + (x ^ y)) & 255
    return (x * 7 + y * 53 + ((x + y) * 19)) & 255
  })
}

function validateRgb(pixels, width, height, expectedWidth, expectedHeight, expectedChannel) {
  if (width !== expectedWidth || height !== expectedHeight || pixels.length !== width * height * 4) throw new Error('Decoded PNG geometry changed: ' + width + 'x' + height + '.')
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4
    for (let channel = 0; channel < 3; channel += 1) {
      if (pixels[offset + channel] !== expectedChannel(index, channel)) throw new Error('Decoded PNG pixel mismatch at pixel ' + index + ', channel ' + channel + '.')
    }
    if (pixels[offset + 3] !== 255) throw new Error('Decoded PNG alpha mismatch at pixel ' + index + '.')
  }
}

function identity(scenario, artifact) { return { scenario, name: artifact.name, bytes: artifact.bytes, sha256: artifact.sha256, pixelSha256: artifact.pixelSha256 || '' } }

async function digest(bytes) {
  const result = await crypto.subtle.digest('SHA-256', bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  return Array.from(new Uint8Array(result), (value) => value.toString(16).padStart(2, '0')).join('')
}

function toBase64(bytes) {
  let result = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) result += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(result)
}

function waitFor(predicate, timeout, stage) {
  const started = performance.now()
  return new Promise((resolve, reject) => {
    const check = () => {
      if (predicate()) return resolve()
      if (performance.now() - started >= timeout) return reject(new Error('Timed out waiting for ' + stage + '.'))
      setTimeout(check, 25)
    }
    check()
  })
}

function delay(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)) }
`
}

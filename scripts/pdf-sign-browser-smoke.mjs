import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { degrees, PDFDocument } from 'pdf-lib'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const manifest = JSON.parse(await readFile(join(distRoot, 'asset-manifest.json'), 'utf8'))
const signEntry = manifest['src/tools/sign.ts']?.file
const pdfjsEntry = manifest['src/utils/pdfjs.ts']?.file
const cssEntry = manifest['index.html']?.css?.[0]
if (!signEntry || !pdfjsEntry || !cssEntry) throw new Error('The production sign/PDF.js/CSS entries are missing. Build the site first.')
const fixture = await createFixture()
const visualPdfDirectory = join(projectRoot, 'tmp', 'pdfs', 'accepted-roboto')
const visualPngDirectory = join(projectRoot, 'tmp', 'pdfs', 'accepted-baseline-final')
const profile = await mkdtemp(join(tmpdir(), 'without-sign-chrome-'))
const requests = []
let popplerGeometry = []
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(url.pathname)
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'")
    if (url.pathname === '/pdf-sign-smoke.html') return send(response, 200, 'text/html;charset=utf-8', `<!doctype html><html><head><link rel="stylesheet" href="/${cssEntry}"></head><body data-smoke="running"><div id="app"></div><main id="tool-root"></main><pre id="smoke">running</pre><script type="module" src="/pdf-sign-smoke.js"></script></body></html>`)
    if (url.pathname === '/pdf-sign-smoke.js') return send(response, 200, 'text/javascript;charset=utf-8', browserHarness(signEntry, pdfjsEntry))
    if (url.pathname === '/pdf-sign-poppler.html') return send(response, 200, 'text/html;charset=utf-8', '<!doctype html><html><body data-smoke="running"><pre id="smoke">running</pre><script type="module" src="/pdf-sign-poppler.js"></script></body></html>')
    if (url.pathname === '/pdf-sign-poppler.js') return send(response, 200, 'text/javascript;charset=utf-8', browserPopplerHarness(popplerGeometry))
    const popplerMatch = /^\/pdf-sign-poppler\/(rotate-(?:0|90|180|270)-page-[1-4]\.png)$/u.exec(url.pathname)
    if (popplerMatch) return send(response, 200, 'image/png', await readFile(join(visualPngDirectory, popplerMatch[1])))
    if (url.pathname === '/pdf-sign-fixture.pdf') return send(response, 200, 'application/pdf', fixture)
    const source = safeDistPath(url.pathname)
    if (!source || !await exists(source)) return send(response, 404, 'text/plain;charset=utf-8', 'not found')
    return send(response, 200, mimeType(source), await readFile(source))
  } catch (error) {
    send(response, 500, 'text/plain;charset=utf-8', error instanceof Error ? error.message : String(error))
  }
})

try {
  await new Promise((resolveListen, rejectListen) => { server.once('error', rejectListen); server.listen(0, '127.0.0.1', resolveListen) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not resolve the browser smoke-test port.')
  const origin = `http://127.0.0.1:${address.port}`
  const result = await runBrowser(
    process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ['--headless=new', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'],
    45_000,
    origin,
    `${origin}/pdf-sign-smoke.html`,
  )
  if (result.status !== 'ok') throw new Error(`PDF-sign browser smoke failed: ${result.text}\nRequests: ${requests.join(', ')}\n${result.diagnostics}`)
  if (result.externalRequests.length) throw new Error(`PDF signing made external requests: ${result.externalRequests.join('\n')}`)
  if (result.cspViolations.length) throw new Error(`PDF signing triggered CSP violations: ${result.cspViolations.join('\n')}`)
  if (!Array.isArray(result.outputBase64s) || result.outputBase64s.length !== 4 || result.outputBase64s.some((value) => !value)) {
    throw new Error('All four signed PDFs were not retained for visual verification.')
  }
  await mkdir(visualPdfDirectory, { recursive: true })
  const rotations = [0, 90, 180, 270]
  const visualPdfPaths = []
  for (let index = 0; index < result.outputBase64s.length; index += 1) {
    const path = join(visualPdfDirectory, `pdf-sign-date-location-rotate-${rotations[index]}.pdf`)
    await writeFile(path, Buffer.from(result.outputBase64s[index], 'base64'))
    visualPdfPaths.push(path)
  }
  await mkdir(visualPngDirectory, { recursive: true })
  for (let index = 0; index < rotations.length; index += 1) {
    const page = index + 1
    await runCommand(process.env.PDFTOPPM_BIN || 'pdftoppm', [
      '-f', String(page), '-l', String(page), '-cropbox', '-r', '200', '-png', '-singlefile',
      visualPdfPaths[index], join(visualPngDirectory, `rotate-${rotations[index]}-page-${page}`),
    ])
  }
  popplerGeometry = result.geometry
  const popplerResult = await runBrowser(
    process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ['--headless=new', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'],
    20_000,
    origin,
    `${origin}/pdf-sign-poppler.html`,
  )
  if (popplerResult.status !== 'ok') throw new Error(`Poppler glyph-parity smoke failed: ${popplerResult.text}\n${popplerResult.diagnostics}`)
  if (popplerResult.externalRequests.length || popplerResult.cspViolations.length) throw new Error('Poppler verification browser violated the local-only/CSP contract.')
  console.log('PDF-sign browser smoke passed: exact inline preview font/baseline, roving layer focus, signature plus optional date/location content, preview-to-export glyph-pixel parity and upright asymmetric mark on 0/90/180/270 fractional offset CropBox pages, plus narrow-CropBox fail-closed validation.')
  console.log(`Geometry evidence: ${JSON.stringify(result.geometry)}`)
  for (const path of visualPdfPaths) console.log(`Visual verification PDF: ${path}`)
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
  await rm(profile, { recursive: true, force: true })
}

function browserPopplerHarness(geometry) {
  return `
const smoke = document.querySelector('#smoke')
const geometry = ${JSON.stringify(geometry)}
try {
  for (const evidence of geometry) {
    const image = new Image()
    image.src = '/pdf-sign-poppler/rotate-' + evidence.rotation + '-page-' + evidence.pageNumber + '.png'
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
    canvas.getContext('2d').drawImage(image, 0, 0)
    for (const label of ['date', 'location']) {
      const preview = evidence[label + 'PreviewInk']
      const poppler = inkNear(canvas, preview)
      if (!poppler) throw new Error('Poppler rendered no ' + label + ' glyph pixels on rotation ' + evidence.rotation)
      const toleranceX = Math.max(.006, 4 / canvas.width)
      const toleranceY = Math.max(.008, 4 / canvas.height)
      const delta = { left: Math.abs(preview.left - poppler.left), top: Math.abs(preview.top - poppler.top), right: Math.abs(preview.right - poppler.right), bottom: Math.abs(preview.bottom - poppler.bottom) }
      if (delta.left > toleranceX || delta.right > toleranceX || delta.top > toleranceY || delta.bottom > toleranceY) throw new Error('Preview/Poppler glyph-pixel baseline geometry diverged: ' + JSON.stringify({ label, rotation: evidence.rotation, preview, poppler, delta, toleranceX, toleranceY }))
    }
  }
  document.body.dataset.smoke = 'ok'; smoke.textContent = 'ok'
} catch (error) { document.body.dataset.smoke = 'error'; smoke.textContent = error instanceof Error ? error.stack || error.message : String(error) }
function inkNear(canvas, expected) { const margin = .012; const left = Math.max(0, Math.floor((expected.left - margin) * canvas.width)); const top = Math.max(0, Math.floor((expected.top - margin) * canvas.height)); const right = Math.min(canvas.width, Math.ceil((expected.right + margin) * canvas.width)); const bottom = Math.min(canvas.height, Math.ceil((expected.bottom + margin) * canvas.height)); const image = canvas.getContext('2d').getImageData(left, top, right - left, bottom - top); let count = 0, minX = right, minY = bottom, maxX = left - 1, maxY = top - 1; for (let index = 0; index < image.data.length; index += 4) { if (!(image.data[index + 3] > 80 && image.data[index] < 150 && image.data[index + 1] < 150 && image.data[index + 2] < 150)) continue; const x = left + (index / 4) % image.width; const y = top + Math.floor(index / 4 / image.width); count++; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); } return count ? { count, left: minX / canvas.width, top: minY / canvas.height, right: (maxX + 1) / canvas.width, bottom: (maxY + 1) / canvas.height } : null }
`
}

function browserHarness(signEntry, pdfjsEntry) {
  return `
const root = document.querySelector('#tool-root')
const smoke = document.querySelector('#smoke')
let dispose
let pointerNonce = 0
const pointerTrace = []
const resultBlobs = new Map()
const createObjectURL = URL.createObjectURL.bind(URL)
const revokeObjectURL = URL.revokeObjectURL.bind(URL)
URL.createObjectURL = (blob) => { const url = createObjectURL(blob); resultBlobs.set(url, blob); return url }
URL.revokeObjectURL = (url) => { resultBlobs.delete(url); revokeObjectURL(url) }
try {
  document.body.dataset.phase = 'mounting'
  const { mount } = await import(${JSON.stringify(`/${signEntry}`)})
  const { loadPdf, renderPdfPage } = await import(${JSON.stringify(`/${pdfjsEntry}`)})
  globalThis.__smokeOutputBase64s = []
  globalThis.__smokeGeometry = []
  dispose = mount({ root, locale: 'en', params: {} })
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend']) root.addEventListener(type, (event) => {
    pointerTrace.push({ type, target: event.target?.id || event.target?.tagName || '', primary: event.isPrimary, x: event.clientX, y: event.clientY })
  }, true)
  document.body.dataset.phase = 'signature-input'
  const signature = await asymmetricSignature()
  root.querySelector('#sign-image-drop').click()
  choose(root.querySelector('#sign-file'), new File([signature], 'asymmetric-signature.png', { type: 'image/png' }))
  await waitFor(() => root.querySelector('#sign-pdf-image').getAttribute('src'), 10000)
  document.body.dataset.phase = 'pdf-input'
  const pdf = await fetch('/pdf-sign-fixture.pdf').then((response) => response.blob())
  root.querySelector('#sign-pdf-pick').click()
  choose(root.querySelector('#sign-file'), new File([pdf], 'rotated-crop.pdf', { type: 'application/pdf' }))
  await waitFor(() => root.querySelector('#sign-pdf-stage').getAttribute('aria-busy') === 'false', 15000)
  await waitFor(() => placementReady(root), 10000)
  await waitFor(() => !root.querySelector('#sign-date-enabled').disabled && document.fonts.check('16px "WITHOUT PDF Sign Roboto"', 'Köln 12.08.2026'), 10000)
  const previewFontFamily = getComputedStyle(root.querySelector('#sign-date-overlay')).fontFamily
  if (!previewFontFamily.includes('WITHOUT PDF Sign Roboto')) throw new Error('Preview did not select the exact unique local PDF font family: ' + previewFontFamily)
  if (!root.querySelector('#sign-date-overlay').hidden || !root.querySelector('#sign-location-overlay').hidden) throw new Error('Optional text was placed before explicit opt-in.')
  root.querySelector('#sign-date-enabled').click()
  const date = root.querySelector('#sign-date')
  date.value = 'AVAVAVAVAV'
  date.dispatchEvent(new Event('input', { bubbles: true }))
  root.querySelector('#sign-location-enabled').click()
  const location = root.querySelector('#sign-location')
  location.value = 'Berlin 😀'
  location.dispatchEvent(new Event('input', { bubbles: true }))
  if (!location.validationMessage) throw new Error('Unsupported PDF-font characters were not explained before export.')
  root.querySelector('#sign-go').click()
  await new Promise((resolve) => setTimeout(resolve, 100))
  if (root.querySelector('#sign-result #result-download')) throw new Error('Unsupported PDF-font characters unexpectedly produced a PDF export.')
  location.value = 'jülich q\u0307'
  location.dispatchEvent(new Event('input', { bubbles: true }))
  if (location.validationMessage) throw new Error('Supported German PDF text remained invalid: ' + location.validationMessage)
  await waitFor(() => !root.querySelector('#sign-date-overlay').hidden && !root.querySelector('#sign-location-overlay').hidden, 5000)
  assertExactPreviewFont(root.querySelector('#sign-date-overlay'), 'AVAVAVAVAV')
  assertExactPreviewFont(root.querySelector('#sign-location-overlay'), 'jülich q\u0307')
  root.querySelector('#sign-select-date').click()
  assertRovingLayer(root, 'date')
  const dateBeforePointer = root.querySelector('#sign-date-overlay').getBoundingClientRect()
  const dateLeftBeforePointer = normalizedLeft(root.querySelector('#sign-date-overlay'), '--sign-text-left')
  await trustedPointer('date')
  const dateAfterPointer = root.querySelector('#sign-date-overlay').getBoundingClientRect()
  const dateLeftAfterPointer = normalizedLeft(root.querySelector('#sign-date-overlay'), '--sign-text-left')
  if (dateLeftAfterPointer > dateLeftBeforePointer + .01 || dateAfterPointer.height <= dateBeforePointer.height) throw new Error('Date pointer drag/resize did not change its independent overlay: ' + JSON.stringify({ dateLeftBeforePointer, dateLeftAfterPointer, before: { left: dateBeforePointer.left, top: dateBeforePointer.top, width: dateBeforePointer.width, height: dateBeforePointer.height }, after: { left: dateAfterPointer.left, top: dateAfterPointer.top, width: dateAfterPointer.width, height: dateAfterPointer.height }, pointerTrace }))
  root.querySelector('#sign-select-location').click()
  assertRovingLayer(root, 'location')
  root.querySelector('#sign-pdf-overlay').focus()
  assertRovingLayer(root, 'signature')
  root.querySelector('#sign-select-location').click()
  assertRovingLayer(root, 'location')
  const locationBeforePointer = root.querySelector('#sign-location-overlay').getBoundingClientRect()
  const locationLeftBeforePointer = normalizedLeft(root.querySelector('#sign-location-overlay'), '--sign-text-left')
  await trustedPointer('location')
  const locationAfterPointer = root.querySelector('#sign-location-overlay').getBoundingClientRect()
  const locationLeftAfterPointer = normalizedLeft(root.querySelector('#sign-location-overlay'), '--sign-text-left')
  if (locationLeftAfterPointer > locationLeftBeforePointer + .01 || locationAfterPointer.height <= locationBeforePointer.height) throw new Error('Location pointer drag/resize did not change its independent overlay.')
  const locationBefore = root.querySelector('#sign-location-overlay').getBoundingClientRect()
  const signatureBeforeLocationKey = root.querySelector('#sign-pdf-overlay').getBoundingClientRect()
  root.querySelector('#sign-location-overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  root.querySelector('#sign-location-overlay').dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }))
  const locationAfter = root.querySelector('#sign-location-overlay').getBoundingClientRect()
  if (locationAfter.left <= locationBefore.left || locationAfter.height <= locationBefore.height) throw new Error('Location keyboard move/resize did not change the independent overlay.')
  const signatureAfterLocationKey = root.querySelector('#sign-pdf-overlay').getBoundingClientRect()
  if (Math.abs(signatureAfterLocationKey.left - signatureBeforeLocationKey.left) > .1 || Math.abs(signatureAfterLocationKey.width - signatureBeforeLocationKey.width) > .1) throw new Error('A location keyboard action mutated the unselected signature.')
  const rapidPage = root.querySelector('#sign-page')
  rapidPage.value = '3'
  rapidPage.dispatchEvent(new Event('change', { bubbles: true }))
  rapidPage.value = '4'
  rapidPage.dispatchEvent(new Event('change', { bubbles: true }))
  await waitFor(() => root.querySelector('#sign-pdf-stage').getAttribute('aria-busy') === 'false', 15000)
  if (root.querySelector('#sign-pdf-canvas').width <= root.querySelector('#sign-pdf-canvas').height) throw new Error('Rapid page changes retained a stale portrait preview instead of the final rotated landscape page.')
  document.body.dataset.phase = 'pointer-input'
  const pointerBaseline = root.querySelector('#sign-pdf-overlay').getBoundingClientRect()
  root.querySelector('#sign-select-signature').click()
  assertRovingLayer(root, 'signature')
  await trustedPointer('signature')
  await new Promise((resolve) => setTimeout(resolve, 150))
  const pointerChanged = root.querySelector('#sign-pdf-overlay').getBoundingClientRect()
  if (Math.abs(pointerChanged.left - pointerBaseline.left) < 2 || pointerChanged.width <= pointerBaseline.width) {
    throw new Error('Trusted pointer drag/resize did not move and scale the signature overlay: ' + JSON.stringify({ before: { left: pointerBaseline.left, width: pointerBaseline.width }, after: { left: pointerChanged.left, width: pointerChanged.width }, pointerTrace }))
  }
  document.body.dataset.pointerUsed = 'true'
  root.querySelector('#sign-select-date').click()
  pressMany(root.querySelector('#sign-date-overlay'), 'ArrowRight', 30, true)
  pressMany(root.querySelector('#sign-date-overlay'), 'ArrowUp', 4, true)
  root.querySelector('#sign-select-location').click()
  pressMany(root.querySelector('#sign-location-overlay'), 'ArrowLeft', 30, true)
  const edgeStage = root.querySelector('#sign-pdf-stage').getBoundingClientRect()
  const edgeDate = root.querySelector('#sign-date-overlay').getBoundingClientRect()
  const edgeLocation = root.querySelector('#sign-location-overlay').getBoundingClientRect()
  if (Math.abs(edgeDate.right - edgeStage.right) > 2 || Math.abs(edgeLocation.left - edgeStage.left) > 2) throw new Error('Exact glyph boxes did not clamp to the requested right/left CropBox edges: ' + JSON.stringify({ edgeStage, edgeDate, edgeLocation }))
  document.body.dataset.phase = 'page-loop'

  for (const pageNumber of [1, 2, 3, 4]) {
    document.body.dataset.page = String(pageNumber)
    const page = root.querySelector('#sign-page')
    page.value = String(pageNumber)
    page.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => root.querySelector('#sign-pdf-stage').getAttribute('aria-busy') === 'false', 15000)
    const overlay = root.querySelector('#sign-pdf-overlay')
    overlay.focus()
    overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    overlay.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }))
    root.querySelector('#sign-select-date').click()
    pressMany(root.querySelector('#sign-date-overlay'), 'ArrowRight', 30, true)
    root.querySelector('#sign-select-location').click()
    pressMany(root.querySelector('#sign-location-overlay'), 'ArrowLeft', 30, true)
    const stage = root.querySelector('#sign-pdf-stage').getBoundingClientRect()
    const expected = root.querySelector('#sign-pdf-overlay').getBoundingClientRect()
    const expectedDate = root.querySelector('#sign-date-overlay').getBoundingClientRect()
    const expectedLocation = root.querySelector('#sign-location-overlay').getBoundingClientRect()
    const previewDateInk = previewGlyphInk(root.querySelector('#sign-date-value'), stage)
    const previewLocationInk = previewGlyphInk(root.querySelector('#sign-location-value'), stage)
    if (!previewDateInk || !previewLocationInk) throw new Error('Preview canvas did not contain visible date/location glyph pixels.')
    document.body.dataset.phase = 'signing'
    root.querySelector('#sign-go').click()
    await waitFor(() => root.querySelector('#result-download'), 30000)
    const outputUrl = root.querySelector('#result-download').href
    const outputBlob = resultBlobs.get(outputUrl)
    if (!outputBlob) throw new Error('The signed-PDF download URL was unexpectedly revoked before verification.')
    const output = await outputBlob.arrayBuffer()
    globalThis.__smokeOutputBase64s[pageNumber - 1] = await blobBase64(outputBlob)
    document.body.dataset.phase = 'render-output'
    const outputDocument = await loadPdf(output)
    const outputPage = await outputDocument.getPage(pageNumber)
    const expectedRotation = [0, 90, 180, 270][pageNumber - 1]
    const expectedView = [100.25, 150.5, 500.75, 650.75]
    if (outputPage.rotate !== expectedRotation || outputPage.view.some((value, index) => Math.abs(value - expectedView[index]) > 1e-6)) {
      throw new Error('Export changed the selected page rotation or fractional CropBox: ' + JSON.stringify({ pageNumber, rotate: outputPage.rotate, view: outputPage.view }))
    }
    const content = await outputPage.getTextContent()
    const strings = content.items.map((item) => 'str' in item ? item.str : '').join(' ')
    if (!strings.includes('AVAVAVAVAV') || !strings.includes('jülich') || !strings.includes('q')) throw new Error('Exported PDF text content is missing the kerning/bearing/combining test strings: ' + strings)
    const canvas = await renderPdfPage(outputPage, 900)
    const marker = redMarker(canvas)
    const expectedX = ((expected.left - stage.left) + expected.width * (14 / 160)) / stage.width * canvas.width
    const expectedY = ((expected.top - stage.top) + expected.height * (14 / 80)) / stage.height * canvas.height
    const tolerance = Math.max(8, canvas.width * .015)
    if (!marker || Math.abs(marker.x - expectedX) > tolerance || Math.abs(marker.y - expectedY) > tolerance) {
      throw new Error('Asymmetric signature marker is not upright at the exact visible placement for rotated page ' + pageNumber + ': ' + JSON.stringify({ marker, expectedX, expectedY, tolerance }))
    }
    if (![expectedDate, expectedLocation].every((box) => box.left >= stage.left - 1 && box.top >= stage.top - 1 && box.right <= stage.right + 1 && box.bottom <= stage.bottom + 1)) {
      throw new Error('A date/location overlay escaped the upright preview CropBox.')
    }
    const textInk = [
      ['date', expectedDate, previewDateInk, darkInkInPreviewBox(canvas, stage, expectedDate)],
      ['location', expectedLocation, previewLocationInk, darkInkInPreviewBox(canvas, stage, expectedLocation)],
    ]
    for (const [label, box, previewInk, ink] of textInk) {
      if (!ink || ink.count < 8) throw new Error('Rendered ' + label + ' text has no visible dark glyph pixels at its preview-mapped PDF coordinates on page ' + pageNumber + ': ' + JSON.stringify({ box, ink }))
      assertGlyphParity(label, previewInk, ink, pageNumber, canvas)
    }
    if (previewDateInk.right < .995 || textInk[0][3].right < .995 || previewLocationInk.left > .005 || textInk[1][3].left > .005) throw new Error('A bearing-sensitive edge glyph was clipped or shifted away from its exact CropBox edge on page ' + pageNumber + ': ' + JSON.stringify({ previewDateInk, datePdfInk: textInk[0][3], previewLocationInk, locationPdfInk: textInk[1][3] }))
    globalThis.__smokeGeometry.push({ pageNumber, rotation: expectedRotation, cropBox: outputPage.view, canvas: [canvas.width, canvas.height], datePreviewInk: previewDateInk, datePdfInk: textInk[0][3], locationPreviewInk: previewLocationInk, locationPdfInk: textInk[1][3] })
    canvas.width = 0; canvas.height = 0
    await outputDocument.destroy()
    document.body.dataset.phase = 'preview-rebuild'
    await waitFor(() => root.querySelector('#sign-pdf-stage').getAttribute('aria-busy') === 'false', 15000)
  }
  document.body.dataset.phase = 'narrow-crop-validation'
  const narrowPage = root.querySelector('#sign-page')
  narrowPage.value = '5'
  narrowPage.dispatchEvent(new Event('change', { bubbles: true }))
  await waitFor(() => root.querySelector('#sign-pdf-stage').getAttribute('aria-busy') === 'false', 15000)
  location.value = 'W'.repeat(120)
  location.dispatchEvent(new Event('input', { bubbles: true }))
  if (!location.validationMessage.includes('does not fit') || !root.querySelector('#sign-go').disabled) {
    throw new Error('A valid 120-character location on a narrow fractional CropBox did not fail closed with the specific fit message: ' + location.validationMessage)
  }
  document.body.dataset.smoke = 'ok'
  document.body.dataset.phase = 'complete'
  smoke.textContent = 'ok'
} catch (error) {
  document.body.dataset.smoke = 'error'
  document.body.dataset.phase = 'error'
  smoke.textContent = error instanceof Error ? error.stack || error.message : String(error)
} finally { dispose?.(); URL.createObjectURL = createObjectURL; URL.revokeObjectURL = revokeObjectURL }

function choose(input, file) { const transfer = new DataTransfer(); transfer.items.add(file); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })) }
function blobBase64(blob) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(reader.error || new Error('Could not retain smoke output.')); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.readAsDataURL(blob) }) }
function waitFor(predicate, timeout) { const started = performance.now(); return new Promise((resolve, reject) => { const check = () => predicate() ? resolve() : performance.now() - started >= timeout ? reject(new Error('Timed out waiting for PDF signing UI.')) : setTimeout(check, 40); check() }) }
async function trustedPointer(target) { const nonce = String(++pointerNonce); document.body.dataset.pointerTarget = target; document.body.dataset.pointerNonce = nonce; await waitFor(() => document.body.dataset.pointerInjectedNonce === nonce, 10000) }
function assertExactPreviewFont(element, text) { const style = getComputedStyle(element); if (!style.fontFamily.includes('WITHOUT PDF Sign Roboto') || !document.fonts.check('16px "WITHOUT PDF Sign Roboto"', text)) throw new Error('Exact PDF preview font is not active for ' + text); const canvas = element.querySelector('canvas'); const context = canvas?.getContext('2d'); const originX = Number(canvas?.dataset.originX); const baseline = Number(canvas?.dataset.baseline); if (!canvas || !context || context.fontKerning !== 'none' || !Number.isFinite(originX) || !(baseline > 0 && baseline <= canvas.getBoundingClientRect().height + 2)) throw new Error('Preview path box does not use the exact unkerned PDF glyph origin/baseline: ' + JSON.stringify({ text, originX, baseline, height: canvas?.getBoundingClientRect().height, fontKerning: context?.fontKerning })) }
function assertRovingLayer(root, selected) { const layers = { signature: root.querySelector('#sign-pdf-overlay'), date: root.querySelector('#sign-date-overlay'), location: root.querySelector('#sign-location-overlay') }; const buttons = { signature: root.querySelector('#sign-select-signature'), date: root.querySelector('#sign-select-date'), location: root.querySelector('#sign-select-location') }; for (const name of Object.keys(layers)) { const active = name === selected; if (layers[name].tabIndex !== (active ? 0 : -1) || layers[name].dataset.selected !== String(active) || buttons[name].getAttribute('aria-pressed') !== String(active)) throw new Error('Roving focus/selection state diverged: ' + JSON.stringify({ selected, name, tabIndex: layers[name].tabIndex, visual: layers[name].dataset.selected, pressed: buttons[name].getAttribute('aria-pressed') })); } if (document.activeElement !== layers[selected]) throw new Error('Selected layer did not receive focus: ' + selected) }
function normalizedLeft(element, property) { const value = Number.parseFloat(element.style.getPropertyValue(property)); if (!Number.isFinite(value)) throw new Error('Missing normalized placement style: ' + property); return value }
function pressMany(element, key, count, shiftKey = false) { for (let index = 0; index < count; index++) element.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })) }
function placementReady(root) { const stage = root.querySelector('#sign-pdf-stage'); const overlay = root.querySelector('#sign-pdf-overlay'); const go = root.querySelector('#sign-go'); const style = getComputedStyle(overlay); const stageStyle = getComputedStyle(stage); const stageBox = stage.getBoundingClientRect(); const overlayBox = overlay.getBoundingClientRect(); return !go.disabled && stageStyle.touchAction === 'pan-y' && style.getPropertyValue('--sign-width').trim() !== '' && style.getPropertyValue('--sign-left').trim() !== '' && Number.isFinite(overlayBox.left) && Number.isFinite(overlayBox.top) && Number.isFinite(overlayBox.width) && overlayBox.width > 0 && overlayBox.width < stageBox.width && overlayBox.height > 0 && overlayBox.bottom <= stageBox.bottom + 1 && overlayBox.right <= stageBox.right + 1 }
async function asymmetricSignature() { const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 80; const context = canvas.getContext('2d'); context.fillStyle = '#d00'; context.fillRect(3, 3, 22, 22); context.fillStyle = '#000'; context.fillRect(35, 48, 115, 18); return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not make asymmetric PNG.')), 'image/png')) }
function redMarker(canvas) { const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; let x = 0, y = 0, count = 0; for (let index = 0; index < pixels.length; index += 4) if (pixels[index] > 140 && pixels[index + 1] < 110 && pixels[index + 2] < 110) { x += (index / 4) % canvas.width; y += Math.floor(index / 4 / canvas.width); count++ } return count ? { x: x / count, y: y / count } : null }
function previewGlyphInk(canvas, stage) { const ink = darkInkBounds(canvas, 0, 0, canvas.width, canvas.height, true); if (!ink) return null; const box = canvas.getBoundingClientRect(); return { count: ink.count, left: (box.left + ink.left / canvas.width * box.width - stage.left) / stage.width, top: (box.top + ink.top / canvas.height * box.height - stage.top) / stage.height, right: (box.left + ink.right / canvas.width * box.width - stage.left) / stage.width, bottom: (box.top + ink.bottom / canvas.height * box.height - stage.top) / stage.height } }
function darkInkInPreviewBox(canvas, stage, box) { const margin = Math.max(4, Math.round(canvas.width * .006)); const left = Math.max(0, Math.floor((box.left - stage.left) / stage.width * canvas.width) - margin); const top = Math.max(0, Math.floor((box.top - stage.top) / stage.height * canvas.height) - margin); const right = Math.min(canvas.width, Math.ceil((box.right - stage.left) / stage.width * canvas.width) + margin); const bottom = Math.min(canvas.height, Math.ceil((box.bottom - stage.top) / stage.height * canvas.height) + margin); const ink = darkInkBounds(canvas, left, top, right, bottom, false); return ink ? { count: ink.count, left: ink.left / canvas.width, top: ink.top / canvas.height, right: ink.right / canvas.width, bottom: ink.bottom / canvas.height } : null }
function darkInkBounds(canvas, left, top, right, bottom, transparent) { if (right <= left || bottom <= top) return null; const image = canvas.getContext('2d').getImageData(left, top, right - left, bottom - top); let count = 0, minX = right, minY = bottom, maxX = left - 1, maxY = top - 1; for (let index = 0; index < image.data.length; index += 4) { const dark = transparent ? image.data[index + 3] > 45 : image.data[index + 3] > 80 && image.data[index] < 150 && image.data[index + 1] < 150 && image.data[index + 2] < 150; if (!dark) continue; const x = left + (index / 4) % image.width; const y = top + Math.floor(index / 4 / image.width); count++; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); } return count ? { count, left: minX, top: minY, right: maxX + 1, bottom: maxY + 1 } : null }
function assertGlyphParity(label, preview, pdf, pageNumber, canvas) { const toleranceX = Math.max(.006, 4 / canvas.width); const toleranceY = Math.max(.008, 4 / canvas.height); const delta = { left: Math.abs(preview.left - pdf.left), top: Math.abs(preview.top - pdf.top), right: Math.abs(preview.right - pdf.right), bottom: Math.abs(preview.bottom - pdf.bottom) }; if (delta.left > toleranceX || delta.right > toleranceX || delta.top > toleranceY || delta.bottom > toleranceY) throw new Error('Preview/PDF glyph-pixel baseline geometry diverged for ' + label + ' on page ' + pageNumber + ': ' + JSON.stringify({ preview, pdf, delta, toleranceX, toleranceY })) }
`
}

async function createFixture() {
  const pdf = await PDFDocument.create()
  for (const rotation of [0, 90, 180, 270]) {
    const page = pdf.addPage([600, 800])
    page.setCropBox(100.25, 150.5, 400.5, 500.25)
    page.setRotation(degrees(rotation))
  }
  const narrow = pdf.addPage([600, 800])
  narrow.setCropBox(200.125, 100.375, 48.25, 500.75)
  return pdf.save({ useObjectStreams: false })
}

function safeDistPath(pathname) { const relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'; const source = resolve(distRoot, relative); return source === distRoot || source.startsWith(`${distRoot}${sep}`) ? source : null }
function send(response, status, type, body) { response.statusCode = status; response.setHeader('Content-Type', type); response.end(body) }
function mimeType(path) { const extension = extname(path).toLowerCase(); if (extension === '.html') return 'text/html;charset=utf-8'; if (extension === '.js' || extension === '.mjs') return 'text/javascript;charset=utf-8'; if (extension === '.css') return 'text/css;charset=utf-8'; if (extension === '.wasm') return 'application/wasm'; if (extension === '.png') return 'image/png'; return 'application/octet-stream' }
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
    await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Network.enable'); await cdp('Page.enable'); await cdp('Page.navigate', { url: pageURL }); await cdp('Page.bringToFront'); await cdp('Runtime.evaluate', { expression: 'window.focus()' })
    const injectedPointerNonces = new Set()
    const started = Date.now(); while (Date.now() - started < timeoutMs) {
      const evaluated = await cdp('Runtime.evaluate', { expression: `(() => { const box = (element) => element ? (() => { const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height } })() : null; const overlay = document.querySelector('#sign-pdf-overlay'); const stage = document.querySelector('#sign-pdf-stage'); const style = overlay ? getComputedStyle(overlay) : null; return { status: document.body?.dataset.smoke || 'loading', phase: document.body?.dataset.phase || 'none', page: document.body?.dataset.page || '', text: document.querySelector('#smoke')?.textContent || '', outputBase64s: globalThis.__smokeOutputBase64s || [], geometry: globalThis.__smokeGeometry || [], pointerTarget: document.body?.dataset.pointerTarget || '', pointerNonce: document.body?.dataset.pointerNonce || '', pointerInjectedNonce: document.body?.dataset.pointerInjectedNonce || '', placement: { overlay: box(overlay), stage: box(stage), left: style?.getPropertyValue('--sign-left').trim() || '', top: style?.getPropertyValue('--sign-top').trim() || '', width: style?.getPropertyValue('--sign-width').trim() || '', aspect: style?.getPropertyValue('--sign-aspect').trim() || '', goDisabled: document.querySelector('#sign-go')?.disabled ?? null } } })()`, returnByValue: true })
      const state = evaluated?.result?.result?.value
      if (state?.pointerNonce && state.pointerNonce !== state.pointerInjectedNonce && !injectedPointerNonces.has(state.pointerNonce)) {
        injectedPointerNonces.add(state.pointerNonce)
        await injectTrustedPointer(cdp, state.pointerTarget, state.pointerNonce)
      }
      if (state?.status === 'ok' || state?.status === 'error') return { ...state, diagnostics, externalRequests, cspViolations }
      await delay(200)
    }
    const finalState = await cdp('Runtime.evaluate', { expression: `({ phase: document.body?.dataset.phase || 'none', page: document.body?.dataset.page || '', text: document.querySelector('#smoke')?.textContent || '', html: document.documentElement.outerHTML })`, returnByValue: true })
    throw new Error(`Browser smoke exceeded ${timeoutMs} ms.\n${JSON.stringify(finalState?.result?.result?.value)}\nRequests: ${requests.join(', ')}\n${diagnostics}`)
  } finally { if (socket?.readyState === WebSocket.OPEN) socket.close(); child.kill('SIGTERM'); await waitForChildClose(child) }
}
async function waitForTarget(port, timeoutMs) { const started = Date.now(); while (Date.now() - started < Math.min(timeoutMs, 10000)) { try { const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json()); const target = targets.find((candidate) => candidate.type === 'page'); if (target) return target } catch {} await delay(100) } throw new Error('Chrome did not expose a page target.') }
function createCdpClient(socket, onEvent) { let nextId = 0; const pending = new Map(); socket.addEventListener('message', (event) => { const message = JSON.parse(String(event.data)); if (!message.id) return onEvent(message); const request = pending.get(message.id); if (!request) return; pending.delete(message.id); message.error ? request.reject(new Error(message.error.message)) : request.resolve(message) }); return (method, params = {}) => new Promise((resolveRequest, rejectRequest) => { const id = ++nextId; pending.set(id, { resolve: resolveRequest, reject: rejectRequest }); socket.send(JSON.stringify({ id, method, params })) }) }
function withTimeout(promise, timeoutMs, message) { return new Promise((resolveValue, rejectValue) => { const timer = setTimeout(() => rejectValue(new Error(message)), timeoutMs); void promise.then((value) => { clearTimeout(timer); resolveValue(value) }, (error) => { clearTimeout(timer); rejectValue(error) }) }) }
function delay(milliseconds) { return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds)) }
function waitForChildClose(child) { if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(); return new Promise((resolveClose) => { const timer = setTimeout(() => child.kill('SIGKILL'), 2000); child.once('close', () => { clearTimeout(timer); resolveClose() }) }) }
function runCommand(command, args) { return new Promise((resolveCommand, rejectCommand) => { const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] }); let error = ''; child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk) => { error = `${error}${chunk}`.slice(-8000) }); child.once('error', rejectCommand); child.once('close', (code) => code === 0 ? resolveCommand() : rejectCommand(new Error(`${command} failed (${code}): ${error}`))) }) }

async function injectTrustedPointer(cdp, target, nonce) {
  const command = async (method, params) => {
    try { return await cdp(method, params) }
    catch (error) { throw new Error(`${method}: ${error instanceof Error ? error.message : error}`) }
  }
  await command('Page.bringToFront')
  const selectors = target === 'date'
    ? { overlay: '#sign-date-overlay', resize: '#sign-date-resize' }
    : target === 'location'
      ? { overlay: '#sign-location-overlay', resize: '#sign-location-resize' }
      : target === 'signature'
        ? { overlay: '#sign-pdf-overlay', resize: '#sign-pdf-resize' }
        : null
  if (!selectors) throw new Error(`Unknown trusted-pointer target: ${target}`)
  await command('Runtime.evaluate', { expression: `window.focus(); document.querySelector(${JSON.stringify(selectors.overlay)}).scrollIntoView({ block: 'center', inline: 'nearest' })` })
  await delay(100)
  const evaluated = await command('Runtime.evaluate', { expression: `(() => { const box = (element) => { const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height } }; return { overlay: box(document.querySelector(${JSON.stringify(selectors.overlay)})) } })()`, returnByValue: true })
  const { overlay } = evaluated.result.result.value
  if (![overlay.left, overlay.top, overlay.width, overlay.height].every(Number.isFinite) || overlay.width <= 0 || overlay.height <= 0) throw new Error(`Invalid overlay bounds for trusted pointer input: ${JSON.stringify(overlay)}`)
  const moveStart = { x: overlay.left + overlay.width / 2, y: overlay.top + overlay.height / 2 }
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: moveStart.x, y: moveStart.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
  await delay(40)
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: moveStart.x - 24, y: moveStart.y - 18, button: 'none', buttons: 1, pointerType: 'mouse' })
  await delay(40)
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: moveStart.x - 24, y: moveStart.y - 18, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
  await delay(80)
  const resized = await command('Runtime.evaluate', { expression: `(() => { const { left, top, width, height } = document.querySelector(${JSON.stringify(selectors.resize)}).getBoundingClientRect(); return { left, top, width, height } })()`, returnByValue: true })
  const handle = resized.result.result.value
  const resizeStart = { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2 }
  const touch = (x, y) => ({ x, y, radiusX: 1, radiusY: 1, rotationAngle: 0, force: 1, id: 1 })
  await command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(resizeStart.x, resizeStart.y)] })
  await delay(40)
  await command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touch(resizeStart.x + 36, resizeStart.y + 24)] })
  await delay(40)
  await command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await command('Runtime.evaluate', { expression: `document.body.dataset.pointerInjectedNonce = ${JSON.stringify(nonce)}` })
}

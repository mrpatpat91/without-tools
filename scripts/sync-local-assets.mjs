import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { deflateSync } from 'node:zlib'

const projectRoot = new URL('../', import.meta.url).pathname
const publicDir = join(projectRoot, 'public')

await mkdir(publicDir, { recursive: true })
await removeDeferredRuntimeAssets()
await createIcons()
await copyQpdfNotices()
await copyIccNotices()
await copyCvNotices()
await copyPdfJsAssets()
if (await catalogToolIsReady('ocr')) await copyTesseractAssets()
if (await catalogToolIsReady('upscale')) await copyUpscaleAssets()
if (await catalogToolIsWebReady('background')) await copyPersonBackgroundAssets()
// The productive Voice runtime is copied only while the canonical web gate is
// explicitly ready; a future catalog disable removes it during the same sync.
if (await catalogToolIsWebReady('voice')) await copyLocalSpeechAssets()

async function removeDeferredRuntimeAssets() {
  const vendorRoot = join(publicDir, 'vendor')
  for (const name of ['background-removal', 'person-background', 'ffmpeg', 'onnxruntime', 'tesseract', 'upscale', 'whisper', 'local-speech']) {
    await rm(join(vendorRoot, name), { recursive: true, force: true })
  }
}

async function copyTesseractAssets() {
  const target = join(publicDir, 'vendor', 'tesseract', 'v6.0.1-csp-d057159e-note-0ac16e79')
  const coreWasmSource = join(projectRoot, 'node_modules', 'tesseract.js-core', 'tesseract-core-lstm.wasm')
  const checkedFiles = [
    ['worker.min.js', join(projectRoot, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js'), 'd057159e599d4eec14c1d222bd21d4931fd239a932e8496c784a5020b54a887d'],
    ['tesseract-core-lstm.js', join(projectRoot, 'node_modules', 'tesseract.js-core', 'tesseract-core-lstm.js'), '48a3ee8e00924cb8c7f0cc0d099b1318fea120af56b3ee8fb3a70dd2311806c2'],
    ['lang/deu.traineddata.gz', join(projectRoot, 'node_modules', '@tesseract.js-data', 'deu', '4.0.0_best_int', 'deu.traineddata.gz'), '306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b'],
    ['lang/eng.traineddata.gz', join(projectRoot, 'node_modules', '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91'],
  ]
  for (const [name, source, expectedHash] of checkedFiles) {
    const data = await readFile(source)
    const actualHash = sha256(data)
    if (actualHash !== expectedHash) throw new Error(`Tesseract-Asset ${name} hat einen unerwarteten SHA-256-Hash: ${actualHash}`)
    await copyFileIfChanged(source, join(target, name))
  }
  const coreWasm = patchTesseractDiagnosticMarker(await readFile(coreWasmSource))
  await writeDataIfChanged(coreWasm, join(target, 'tesseract-core-lstm.wasm'))
  await copyFileIfChanged(join(projectRoot, 'src', 'vendor', 'tesseract', 'PROVENANCE.txt'), join(target, 'PROVENANCE.txt'))
  await copyFileIfChanged(
    join(projectRoot, 'node_modules', 'tesseract.js', 'LICENSE.md'),
    join(target, 'licenses', 'LICENSE-Tesseract-js-Apache-2.0.md'),
  )
  await copyFileIfChanged(
    join(projectRoot, 'node_modules', 'tesseract.js-core', 'LICENSE'),
    join(target, 'licenses', 'LICENSE-Tesseract-core-Apache-2.0.txt'),
  )
  await copyFileIfChanged(
    join(projectRoot, 'node_modules', 'tesseract.js', 'LICENSE.md'),
    join(target, 'licenses', 'LICENSE-traineddata-Apache-2.0.md'),
  )
}

function patchTesseractDiagnosticMarker(source) {
  const upstreamHash = '220e2e87551edccb85519796a170469f8ab2a8055216789e3b8b1ada18b7bc2b'
  const shippedHash = '0ac16e7963cf8141a517e6e58f84e9b3669d15818ca5a11f8340ee0f9de4cf7c'
  const needle = Buffer.from('TODO: Please report image which triggers the noise case.', 'ascii')
  const expectedOffset = 2586152
  if (source.length !== 2871085 || sha256(source) !== upstreamHash) {
    throw new Error(`Tesseract core WASM hat unerwartete Upstream-Bytes: ${sha256(source)}`)
  }
  const offset = source.indexOf(needle)
  if (offset !== expectedOffset || source.indexOf(needle, offset + 1) !== -1) {
    throw new Error(`Tesseract core WASM enthält den erwarteten Diagnosemarker nicht genau einmal bei Offset ${expectedOffset}.`)
  }
  const patched = Buffer.from(source)
  patched.write('NOTE', offset, 4, 'ascii')
  if (patched.length !== source.length || sha256(patched) !== shippedHash || !WebAssembly.validate(patched)) {
    throw new Error('Tesseract core WASM-Diagnosepatch ist nicht bytegleich erwartet oder kein gültiges WebAssembly.')
  }
  return patched
}

async function copyUpscaleAssets() {
  const modelSource = join(projectRoot, 'src', 'vendor', 'upscale')
  const runtimeSource = join(projectRoot, 'src', 'vendor', 'onnxruntime', 'v1.21.0-jsep-single-thread')
  const modelTarget = join(publicDir, 'vendor', 'upscale')
  const runtimeTarget = join(publicDir, 'vendor', 'onnxruntime', 'v1.21.0-jsep-single-thread')
  const checkedFiles = [
    [join(modelSource, 'sesr_nchw_fp32.onnx'), '4b686864a8b17cf9aaad0d787f7b7a133c95317f408cac5204701d7291199711'],
    [join(runtimeSource, 'ort-wasm-simd.jsep.mjs'), 'b68e0a8aafdca90dbee0fbfecffb75a1386298c4386455577f22a6dfd34cb925'],
    [join(runtimeSource, 'ort-wasm-simd.jsep.wasm'), 'f553e418d78fde12ca581ef5b5254890beb293f71991af50125987e62246f06a'],
  ]
  for (const [source, expectedHash] of checkedFiles) {
    const data = await readFile(source)
    const actualHash = sha256(data)
    if (actualHash !== expectedHash) throw new Error(`Lokales Hochskalierungs-Asset hat einen unerwarteten SHA-256-Hash: ${source}`)
  }
  await copyFileIfChanged(join(modelSource, 'sesr_nchw_fp32.onnx'), join(modelTarget, 'sesr_nchw_fp32.onnx'))
  await copyFileIfChanged(join(modelSource, 'PROVENANCE.txt'), join(modelTarget, 'PROVENANCE.txt'))
  await copyFileIfChanged(join(modelSource, 'MODEL_CARD.md'), join(modelTarget, 'MODEL_CARD.md'))
  await copyFileIfChanged(join(modelSource, 'ONNX_RUNNER_REFERENCE.py'), join(modelTarget, 'ONNX_RUNNER_REFERENCE.py'))
  await copyFileIfChanged(
    join(modelSource, 'licenses', 'LICENSE-AMD-RyzenAI-SESR-Apache-2.0.txt'),
    join(modelTarget, 'licenses', 'LICENSE-AMD-RyzenAI-SESR-Apache-2.0.txt'),
  )
  for (const name of ['ort-wasm-simd.jsep.mjs', 'ort-wasm-simd.jsep.wasm', 'PROVENANCE.txt', 'LICENSE.txt', 'THIRD_PARTY_NOTICES.txt']) {
    await copyFileIfChanged(join(runtimeSource, name), join(runtimeTarget, name))
  }
}

async function copyLocalSpeechAssets() {
  const source = join(projectRoot, 'src', 'vendor', 'local-speech', 'whispercpp-v1.9.2-tiny-818710568da3ca15')
  const target = join(publicDir, 'vendor', 'local-speech', 'whispercpp-v1.9.2-tiny-818710568da3ca15')
  const checkedFiles = [
    ['voice-worker.js', '21ce17488766f7c1708b3f6d363e2476defc229a395e8321aae1678063fe96f1'],
    ['whisper.js', '38188f21f9e2a753feab252d3027e27c2050e51ad6cb09a282429ab6103bbc14'],
    ['whisper.wasm', '64fd3131e04ec1536e500a68e5549832e58db4534c7e180d4da94605bf9d3736'],
    ['ggml-tiny-q5_1.bin', '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7'],
    ['PROVENANCE.txt', '4cdfa1a01a85bb983af898e63ea1cd91160215dc1a92c10d0639e89aeccb4d59'],
    ['NOTICE.txt', 'e8abca10b4317413688a0d6f415ffd5521ee70bc97705b5d815b15fb6bbfab3a'],
  ]
  const checkedNoticeFiles = [
    ['LICENSE-whisper.cpp.txt', '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d'],
    ['LICENSE-OpenAI-Whisper.txt', 'b5d65a59060e68c4ff940e1eddfa6f94b2d68fdf58ed7f4dd57721c997e35e9d'],
    ['LICENSE-Emscripten.txt', '2fd38dc06e484cdd7a3f1e2f6577f5d53062052a2fd85131b56b89fbd673731c'],
    ['LICENSE-LLVM-libcxx-Apache-2.0-with-LLVM-exception.txt', '539dd7aed86e8a4f12cbdd0e6c50c189c7d74847e4fecc64ce2c6ee3a01da38b'],
    ['CREDITS-LLVM-libcxx.txt', '054e099bf5954c8821b880f5751d2fbf221bf43cf7c57ac1c2c5ff6263d6d9c3'],
    ['LICENSE-LLVM-libcxxabi-Apache-2.0-with-LLVM-exception.txt', 'e2b35be49f7284a45b7baca8fc7b3ab7440e7902392b2528a457816b5bb2a15c'],
    ['CREDITS-LLVM-libcxxabi.txt', 'a259fff28a51623f14917dd68f97f3af7804984087ddc1bfd8196d08ebb75b83'],
    ['LICENSE-LLVM-compiler-rt-Apache-2.0-with-LLVM-exception.txt', '1a8f1058753f1ba890de984e48f0242a3a5c29a6a8f2ed9fd813f36985387e8d'],
    ['CREDITS-LLVM-compiler-rt.txt', 'a9901f47a089da41e4690682d00ce4cedaa2baf41fedbe79beee366d43ac2461'],
    ['COPYRIGHT-Emscripten-musl.txt', 'b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b'],
  ]
  for (const [name, expectedHash] of checkedFiles) {
    const sourcePath = join(source, name)
    const actualHash = sha256(await readFile(sourcePath))
    if (actualHash !== expectedHash) throw new Error(`Lokales Sprach-Asset ${name} hat einen unerwarteten SHA-256-Hash.`)
    await copyFileIfChanged(sourcePath, join(target, name))
  }
  for (const [name, expectedHash] of checkedNoticeFiles) {
    const sourcePath = join(source, 'licenses', name)
    const actualHash = sha256(await readFile(sourcePath))
    if (actualHash !== expectedHash) throw new Error(`Lokaler Sprach-Lizenzhinweis ${name} hat einen unerwarteten SHA-256-Hash.`)
    await copyFileIfChanged(sourcePath, join(target, 'licenses', name))
  }
}

async function catalogToolIsReady(id) {
  const catalog = JSON.parse(await readFile(join(publicDir, 'tools.json'), 'utf8'))
  return Array.isArray(catalog) && catalog.some((tool) => tool?.id === id && tool?.status === 'ready')
}

async function catalogToolIsWebReady(id) {
  const catalog = JSON.parse(await readFile(join(publicDir, 'tools.json'), 'utf8'))
  return Array.isArray(catalog) && catalog.some((tool) => tool?.id === id && tool?.status === 'ready' && tool?.platforms?.web === true)
}

async function copyPersonBackgroundAssets() {
  const source = join(projectRoot, 'src', 'vendor', 'person-background')
  const target = join(publicDir, 'vendor', 'person-background', 'general-a5d7ce9e')
  const checkedFiles = [
    ['models/general/model.json', '5e565b8b98f68cbab0a2647dee1141a9f6d6c2216800888bda1ff84e8e29bcc6'],
    ['models/general/group1-shard1of1.bin', 'a20335f8a7fc4aa51d4911252611344c4c240dfd10a3ea2a99e1285e27b338cb'],
    ['MODEL_CARD.pdf', 'ef2e8d350891ba71699ac1e079658e697fc8d48c0f9253922990e907ecdade60'],
    ['PROVENANCE.txt', 'de317973bfec60c3785ff00de25e98f62746c960e2af1e9b7b92aa7d9196aca2'],
    ['licenses/LICENSE-TensorFlow-Apache-2.0.txt', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
  ]
  for (const [relative, expectedHash] of checkedFiles) {
    const data = await readFile(join(source, relative))
    if (sha256(data) !== expectedHash) throw new Error(`Personenmodell hat unerwartete Bytes: ${relative}`)
    // MODEL_CARD is repository-only evidence. Every emitted file is copied
    // only after its source bytes match the fixed manifest above.
    if (relative !== 'MODEL_CARD.pdf') {
      const destination = join(target, relative.replace('models/general/', ''))
      await copyFileIfChanged(join(source, relative), destination)
      if (sha256(await readFile(destination)) !== expectedHash) throw new Error(`Kopiertes Personenmodell-Asset hat unerwartete Bytes: ${relative}`)
    }
  }
}
async function copyQpdfNotices() {
  const source = join(projectRoot, 'src', 'vendor', 'qpdf')
  const target = join(publicDir, 'vendor', 'qpdf')
  await copyFileIfChanged(join(source, 'PROVENANCE.txt'), join(target, 'PROVENANCE.txt'))
  await copyDirectory(join(source, 'licenses'), join(target, 'licenses'))
}

async function copyIccNotices() {
  const source = join(projectRoot, 'src', 'vendor', 'icc')
  const target = join(publicDir, 'vendor', 'icc')
  await copyFileIfChanged(join(source, 'PROVENANCE.txt'), join(target, 'PROVENANCE.txt'))
  await copyDirectory(join(source, 'licenses'), join(target, 'licenses'))
}

async function copyCvNotices() {
  const source = join(projectRoot, 'src', 'vendor', 'cv')
  const target = join(publicDir, 'vendor', 'cv')
  await copyFileIfChanged(join(source, 'PROVENANCE.txt'), join(target, 'PROVENANCE.txt'))
  await copyDirectory(join(source, 'licenses'), join(target, 'licenses'))
}

async function copyDirectory(source, target) {
  await mkdir(target, { recursive: true })
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const sourcePath = join(source, entry.name)
    const targetPath = join(target, entry.name)
    if (entry.isDirectory()) await copyDirectory(sourcePath, targetPath)
    else if (entry.isFile()) await copyFileIfChanged(sourcePath, targetPath)
  }
}

async function copyFileIfChanged(source, destination) {
  const sourceStat = await stat(source)
  try {
    const targetStat = await stat(destination)
    if (
      sourceStat.size === targetStat.size
      && sha256(await readFile(source)) === sha256(await readFile(destination))
    ) return
  } catch {}
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(source, destination)
}

async function writeDataIfChanged(data, destination) {
  try {
    if (sha256(data) === sha256(await readFile(destination))) return
  } catch {}
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, data)
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

async function createIcons() {
  const definitions = [
    ['apple-touch-icon.png', 180, false],
    ['pwa-192.png', 192, false],
    ['pwa-512.png', 512, false],
    ['pwa-512-maskable.png', 512, true],
  ]
  for (const [name, size, maskable] of definitions) {
    const destination = join(publicDir, name)
    await writeFile(destination, pngIcon(size, maskable))
  }
}

function pngIcon(size, maskable) {
  const pixels = Buffer.alloc(size * size * 4, 255)
  // Top acid caution strip (#d4ff00) + crisp 1px-scaled black rule matching 04 Shipping Manifest
  const stripHeight = Math.max(4, Math.round(size * (maskable ? .10 : .145)))
  const ruleHeight = Math.max(2, Math.round(size * .025))
  fillRect(pixels, size, 0, 0, size, stripHeight, [212, 255, 0])
  fillRect(pixels, size, 0, stripHeight, size, ruleHeight, [0, 0, 0])

  const paddingX = Math.round(size * (maskable ? .26 : .17))
  const top = Math.round(size * (maskable ? .29 : .30))
  const bottom = Math.round(size * (maskable ? .75 : .80))
  const left = paddingX
  const right = size - paddingX
  const stroke = Math.max(6, Math.round(size * .09))
  const quarter = left + (right - left) * .22
  const middle = left + (right - left) * .5
  const threeQuarter = left + (right - left) * .78
  // Stark black W (#000000)
  const ink = [0, 0, 0]
  fillThickLine(pixels, size, left, top, quarter, bottom, stroke, ink)
  fillThickLine(pixels, size, quarter, bottom, middle, top + (bottom - top) * .32, stroke, ink)
  fillThickLine(pixels, size, middle, top + (bottom - top) * .32, threeQuarter, bottom, stroke, ink)
  fillThickLine(pixels, size, threeQuarter, bottom, right, top, stroke, ink)
  // Acid square dot (#d4ff00) with crisp black border
  const dot = Math.max(8, Math.round(size * .14))
  const dotBorder = Math.max(2, Math.round(size * .022))
  const dotX = Math.min(size - dot - Math.round(size * .07), right - Math.round(dot * .25))
  const dotY = Math.min(size - dot - Math.round(size * .07), bottom - Math.round(dot * .65))
  fillRect(pixels, size, dotX, dotY, dot, dot, [0, 0, 0])
  fillRect(pixels, size, dotX + dotBorder, dotY + dotBorder, dot - dotBorder * 2, dot - dotBorder * 2, [212, 255, 0])

  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    pixels.copy(raw, row + 1, y * size * 4, (y + 1) * size * 4)
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))])
}

function fillThickLine(pixels, size, x1, y1, x2, y2, width, rgb) {
  const radius = width / 2
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - radius))
  const maxX = Math.min(size - 1, Math.ceil(Math.max(x1, x2) + radius))
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - radius))
  const maxY = Math.min(size - 1, Math.ceil(Math.max(y1, y2) + radius))
  const dx = x2 - x1
  const dy = y2 - y1
  const lengthSquared = dx * dx + dy * dy
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const projection = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lengthSquared))
      const nearestX = x1 + projection * dx
      const nearestY = y1 + projection * dy
      if ((x - nearestX) ** 2 + (y - nearestY) ** 2 <= radius ** 2) {
        fillRect(pixels, size, x, y, 1, 1, rgb)
      }
    }
  }
}

async function copyPdfJsAssets() {
  const sourceRoot = join(projectRoot, 'node_modules', 'pdfjs-dist')
  const targetRoot = join(publicDir, 'vendor', 'pdfjs')
  for (const dirName of ['cmaps', 'standard_fonts', 'iccs']) {
    const srcDir = join(sourceRoot, dirName)
    const entries = await readdir(srcDir)
    for (const entry of entries) {
      const src = join(srcDir, entry)
      if ((await stat(src)).isFile()) {
        await copyFileIfChanged(src, join(targetRoot, dirName, entry))
      }
    }
  }
  const wasmDir = join(sourceRoot, 'wasm')
  for (const entry of await readdir(wasmDir)) {
    // Ship real WASM decoders + licenses only (skip unused 462 KB JS fallback).
    if (entry.endsWith('_nowasm_fallback.js')) continue
    const src = join(wasmDir, entry)
    if ((await stat(src)).isFile()) {
      await copyFileIfChanged(src, join(targetRoot, 'wasm', entry))
    }
  }
}

function fillRect(pixels, size, x, y, width, height, rgb) {
  const [r, g, b] = Array.isArray(rgb) ? rgb : [rgb, rgb, rgb]
  const yStart = Math.max(0, Math.floor(y))
  const yEnd = Math.min(size, Math.ceil(y + height))
  const xStart = Math.max(0, Math.floor(x))
  const xEnd = Math.min(size, Math.ceil(x + width))
  for (let yy = yStart; yy < yEnd; yy += 1) {
    for (let xx = xStart; xx < xEnd; xx += 1) {
      const offset = (yy * size + xx) * 4
      pixels[offset] = r
      pixels[offset + 1] = g
      pixels[offset + 2] = b
      pixels[offset + 3] = 255
    }
  }
}

function pngChunk(type, data) {
  const name = Buffer.from(type)
  const output = Buffer.alloc(data.length + 12)
  output.writeUInt32BE(data.length, 0)
  name.copy(output, 4)
  data.copy(output, 8)
  output.writeUInt32BE(crc32(Buffer.concat([name, data])), data.length + 8)
  return output
}

function crc32(data) {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

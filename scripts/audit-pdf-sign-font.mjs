import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const sourceOnly = process.argv.includes('--source')
const failures = []
const expected = new Map([
  ['src/vendor/pdf-sign/Roboto-Regular.ttf', { bytes: 515100, sha256: '56a45233d29f11b4dfb86d248e921939d115778f87325e7ae8cc108383d6664d' }],
  ['src/vendor/pdf-sign/LICENSE-Roboto-Apache-2.0.txt', { bytes: 11357, sha256: 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4' }],
])

const loaded = new Map()
for (const [path, pin] of expected) {
  const bytes = await readFile(join(projectRoot, path)).catch(() => null)
  if (!bytes) {
    failures.push(`${path} fehlt.`)
    continue
  }
  loaded.set(path, bytes)
  const hash = sha256(bytes)
  if (bytes.byteLength !== pin.bytes || hash !== pin.sha256) {
    failures.push(`${path} weicht vom Pin ab (Bytes ${bytes.byteLength}, SHA-256 ${hash}).`)
  }
}

const font = loaded.get('src/vendor/pdf-sign/Roboto-Regular.ttf')
const license = loaded.get('src/vendor/pdf-sign/LICENSE-Roboto-Apache-2.0.txt')
if (font && !font.subarray(0, 4).equals(Buffer.from([0, 1, 0, 0]))) failures.push('Roboto-Regular.ttf ist kein erwarteter TrueType-Sfnt.')
if (license) {
  const text = license.toString('utf8')
  for (const marker of ['Apache License', 'Version 2.0, January 2004', 'END OF TERMS AND CONDITIONS']) {
    if (!text.includes(marker)) failures.push(`Roboto-Lizenz enthält die erwartete Apache-2.0-Evidenz nicht: ${marker}`)
  }
  if (/SIL OPEN FONT LICENSE|OFL-1\.1/iu.test(text)) failures.push('Roboto-Lizenz enthält unerwartete OFL-Evidenz.')
}

const provenance = await textFile('src/vendor/pdf-sign/PROVENANCE.txt')
for (const marker of [
  '38062f4b4a0be4346d07a928408da21602545e9e',
  'ddee473e02035bfce6244746d5d2a281616f7ff8',
  '56a45233d29f11b4dfb86d248e921939d115778f87325e7ae8cc108383d6664d',
  'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4',
  'License: Apache License 2.0',
  'no font request is made at runtime',
]) if (!provenance.includes(marker)) failures.push(`Roboto-Provenienz fehlt: ${marker}`)

const signTextSource = await textFile('src/utils/pdf-sign-text.ts')
const signWorkerSource = await textFile('src/workers/pdf-sign.worker.ts')
if (!signTextSource.includes("import robotoRegularDataUrl from '../vendor/pdf-sign/Roboto-Regular.ttf?inline'")) {
  failures.push('PDF-Signaturfont wird nicht über den exakten Inline-Import geladen.')
}
if (!signTextSource.includes('fontkit.create(PDF_SIGN_FONT_BYTES)') || !signTextSource.includes('PDF_SIGN_FONT.hasGlyphForCodePoint')) {
  failures.push('PDF-Signaturtext nutzt nicht die exakten lokalen Fontkit-Metriken und Glyph-Gates.')
}
const signToolSource = await textFile('src/tools/sign.ts')
const signCssSource = await textFile('src/style.css')
for (const marker of [
  'new FontFace(PDF_SIGN_PREVIEW_FONT_FAMILY, pdfSignFontArrayBuffer()',
  'document.fonts.add(textPreviewFont)',
  'document.fonts.delete(textPreviewFont)',
]) if (!signToolSource.includes(marker)) failures.push(`PDF-Signaturvorschau fehlt die exakte lokale Font-Lifecycle-Garantie: ${marker}`)
if (!signCssSource.includes('font-family: "WITHOUT PDF Sign Roboto"')) failures.push('PDF-Signaturvorschau verwendet nicht den eindeutigen lokalen Font-Familiennamen.')
for (const marker of ['pdf.registerFontkit(fontkit)', 'pdf.embedFont(pdfSignFontBytes(), { subset: true })']) {
  if (!signWorkerSource.includes(marker)) failures.push(`PDF-Signaturworker fehlt die lokale Subset-Einbettung: ${marker}`)
}
if (/NotoSans|StandardFonts\.Helvetica/u.test(`${signTextSource}\n${signWorkerSource}`)) {
  failures.push('PDF-Signaturtext greift auf einen nicht freigegebenen Font-Fallback zurück.')
}
if (/\bfetch\s*\(/u.test(`${signTextSource}\n${signWorkerSource}`)) {
  failures.push('PDF-Signaturfont darf keinen Runtime-Fetch ausführen.')
}

const packageManifest = JSON.parse(await textFile('package.json'))
if (packageManifest.dependencies?.['@pdf-lib/fontkit'] !== '1.1.1') failures.push('@pdf-lib/fontkit ist nicht exakt auf die geprüfte MIT-Version 1.1.1 gepinnt.')
for (const [path, marker] of [
  ['THIRD_PARTY_LICENSES.md', '| Roboto Regular |'],
  ['docs/vendored.md', '`56a45233d29f11b4dfb86d248e921939d115778f87325e7ae8cc108383d6664d`'],
  ['scripts/generate-third-party-notices.mjs', "src/vendor/pdf-sign/LICENSE-Roboto-Apache-2.0.txt"],
]) if (!(await textFile(path)).includes(marker)) failures.push(`${path} fehlt die Roboto-Lizenz-/Hash-Evidenz.`)

if (!sourceOnly) await auditDistribution()

if (failures.length) {
  console.error(`PDF-Signaturfont-Audit fehlgeschlagen (${failures.length}):`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
} else {
  console.log(`PDF-Signaturfont-Audit bestanden: Roboto Regular ist exakt gepinnt, Apache-2.0 dokumentiert und ${sourceOnly ? 'für den Inline-Build freigegeben' : 'ausschließlich inline in den Signierkontexten enthalten'}.`)
}

async function auditDistribution() {
  if (!await exists(distRoot)) {
    failures.push('dist fehlt; Produktionsbuild vor dem Font-Runtime-Audit erzeugen.')
    return
  }
  const files = await walk(distRoot)
  const fontBase64 = font?.toString('base64') ?? ''
  const carriers = []
  let inlineCount = 0
  for (const path of files) {
    const bytes = await readFile(path)
    const relativePath = relative(distRoot, path)
    if (sha256(bytes) === expected.get('src/vendor/pdf-sign/Roboto-Regular.ttf').sha256) {
      failures.push(`Roboto wurde unerwartet als rohe Runtime-Datei ausgeliefert: ${relativePath}`)
    }
    if (/Roboto-Regular\.ttf|vendor\/pdf-sign/iu.test(relativePath)) failures.push(`Roboto hat einen unerwarteten öffentlichen Pfad: ${relativePath}`)
    if (extname(path) !== '.js' || !fontBase64) continue
    const text = bytes.toString('utf8')
    const count = occurrences(text, fontBase64)
    if (count) carriers.push(relativePath)
    inlineCount += count
  }
  if (inlineCount !== 2 || carriers.length !== 2) {
    failures.push(`Roboto muss genau einmal im lazy Signiermodul und einmal im Worker inline sein; gefunden: ${inlineCount} Vorkommen in ${carriers.join(', ') || 'keiner Datei'}.`)
  }
  const notices = await textFile('dist/THIRD_PARTY_NOTICES.txt')
  const summary = await textFile('dist/THIRD_PARTY_LICENSES.md')
  if (!notices.includes('Roboto Regular for PDF date/location overlays') || !notices.includes(license?.toString('utf8').trim() ?? '\0')) {
    failures.push('THIRD_PARTY_NOTICES.txt enthält nicht die vollständige Roboto-Provenienz und Apache-2.0-Lizenz.')
  }
  if (!summary.includes('| Roboto Regular |')) failures.push('Ausgelieferte THIRD_PARTY_LICENSES.md nennt Roboto nicht.')
}

async function textFile(path) {
  return readFile(join(projectRoot, path), 'utf8').catch(() => '')
}

async function walk(root) {
  const output = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) output.push(...await walk(path))
    else if (entry.isFile()) output.push(path)
  }
  return output
}

function occurrences(haystack, needle) {
  let count = 0
  let offset = 0
  while (needle && (offset = haystack.indexOf(needle, offset)) >= 0) {
    count += 1
    offset += needle.length
  }
  return count
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function exists(path) {
  try { return (await stat(path)).isDirectory() }
  catch (error) { if (error?.code === 'ENOENT') return false; throw error }
}

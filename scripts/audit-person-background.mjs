import { createHash } from 'node:crypto'
import { access, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PERSON_BACKGROUND_FORBIDDEN, assertSafePersonBackgroundClosure, collectLockedPersonRuntimeClosure, findPersonBackgroundEntry } from './person-background-audit-lib.mjs'

const root = new URL('../', import.meta.url).pathname
const source = join(root, 'src', 'vendor', 'person-background')
const expectedAssets = new Map([
  ['models/general/model.json', '5e565b8b98f68cbab0a2647dee1141a9f6d6c2216800888bda1ff84e8e29bcc6'],
  ['models/general/group1-shard1of1.bin', 'a20335f8a7fc4aa51d4911252611344c4c240dfd10a3ea2a99e1285e27b338cb'],
])
const expectedEvidence = new Map([
  ['MODEL_CARD.pdf', 'ef2e8d350891ba71699ac1e079658e697fc8d48c0f9253922990e907ecdade60'],
  ['PROVENANCE.txt', 'de317973bfec60c3785ff00de25e98f62746c960e2af1e9b7b92aa7d9196aca2'],
  ['licenses/LICENSE-TensorFlow-Apache-2.0.txt', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
])
const expectedFixtures = new Map([
  ['person-walking.jpg', 'a06c82ae9f1292ea6d7339249442dde255a8bec3b8969ce1c0c2da00d9e058fb'],
  ['landscape.jpg', 'fd589149cddb338e271619656eaf3833b992c8ce3df8f94eb05ef3ebfc1e0fa4'],
])
const forbidden = PERSON_BACKGROUND_FORBIDDEN
// SHA-256 of each package-local LICENSE/NOTICE when provided; packages that
// publish no such file use their immutable package.json licence declaration.
const expectedLicenseEvidence = new Map([
  ['node_modules/@tensorflow/tfjs-backend-cpu', { version: '4.22.0', license: 'Apache-2.0', evidence: '9400f1a4ea5f144646b62c8b393f54ed53b3446a2827321ba6b462ac220f0859' }],
  ['node_modules/@tensorflow/tfjs-backend-webgl', { version: '4.22.0', license: 'Apache-2.0', evidence: '286282c479b83d0b00d71d4ec40071c76244ad6da85441e0efc7a1b51456bf2f' }],
  ['node_modules/@tensorflow/tfjs-converter', { version: '4.22.0', license: 'Apache-2.0', evidence: 'b6a4f89058a5f4a5fdfb7fe0fe4cf3181023bdedcc80a374e0349c002ab068b5' }],
  ['node_modules/@tensorflow/tfjs-core', { version: '4.22.0', license: 'Apache-2.0', evidence: 'd4b3c3f337f7ea6de582ac1320b7521abe970a9b11f4d486e6929b29ccdbd283' }],
  ['node_modules/@tensorflow/tfjs-core/node_modules/@types/offscreencanvas', { version: '2019.7.3', license: 'MIT', evidence: 'c2cfccb812fe482101a8f04597dfc5a9991a6b2748266c47ac91b6a5aae15383' }],
  ['node_modules/@tensorflow/tfjs-core/node_modules/long', { version: '4.0.0', license: 'Apache-2.0', evidence: '3ddf9be5c28fe27dad143a5dc76eea25222ad1dd68934a047064e56ed2fa40c5' }],
  ['node_modules/@tensorflow/tfjs-core/node_modules/node-fetch', { version: '2.6.13', license: 'MIT', evidence: '84eaa985e1ef71b8c630e8aba73404c219ff425c6fdb45c62e998b58d4fbdc8e' }],
  ['node_modules/@types/long', { version: '4.0.2', license: 'MIT', evidence: 'c2cfccb812fe482101a8f04597dfc5a9991a6b2748266c47ac91b6a5aae15383' }],
  ['node_modules/@types/offscreencanvas', { version: '2019.3.0', license: 'MIT', evidence: 'dea9265341829002e2c23a7372393eb2ed6e26085fb623f38a4ba0af833f30a6' }],
  ['node_modules/@types/seedrandom', { version: '2.4.34', license: 'MIT', evidence: 'c2cfccb812fe482101a8f04597dfc5a9991a6b2748266c47ac91b6a5aae15383' }],
  ['node_modules/@webgpu/types', { version: '0.1.38', license: 'BSD-3-Clause', evidence: 'ad88400fc55c2871ba2ed33930dc13001ef01907c2ddcbfa3caa8656e9142f05' }],
  ['node_modules/seedrandom', { version: '3.0.5', license: 'MIT', evidence: 'f93348642af783cca495e5a31a22df5613ccf24ca167c9c4347416627a015a09' }],
  ['node_modules/tr46', { version: '0.0.3', license: 'MIT', evidence: '615087f58ee138fd35c2b414c355b72e36e5919725b8aecc1c34f6a5585b9779' }],
  ['node_modules/webidl-conversions', { version: '3.0.1', license: 'BSD-2-Clause', evidence: 'a889cc4dbee2ae172c179856b25d75b0b7a5a136e1b97109b9b590b2ff1a879c' }],
  ['node_modules/whatwg-url', { version: '5.0.0', license: 'MIT', evidence: '6b7a1792144374d84dc5ed3655b8bbe2754d06f4f1f64a9fb8b9de2d6f448b85' }],
])
const expectedLicenseFiles = new Map([
  ['node_modules/@tensorflow/tfjs-backend-cpu', 'package.json'], ['node_modules/@tensorflow/tfjs-backend-webgl', 'package.json'], ['node_modules/@tensorflow/tfjs-converter', 'package.json'], ['node_modules/@tensorflow/tfjs-core', 'package.json'],
  ['node_modules/@tensorflow/tfjs-core/node_modules/@types/offscreencanvas', 'LICENSE'], ['node_modules/@tensorflow/tfjs-core/node_modules/long', 'LICENSE'], ['node_modules/@tensorflow/tfjs-core/node_modules/node-fetch', 'LICENSE.md'],
  ['node_modules/@types/long', 'LICENSE'], ['node_modules/@types/offscreencanvas', 'LICENSE'], ['node_modules/@types/seedrandom', 'LICENSE'], ['node_modules/@webgpu/types', 'LICENSE'], ['node_modules/seedrandom', 'package.json'], ['node_modules/tr46', 'package.json'], ['node_modules/webidl-conversions', 'LICENSE.md'], ['node_modules/whatwg-url', 'LICENSE.txt'],
])

for (const [relative, expectedHash] of expectedAssets) {
  const bytes = await readFile(join(source, relative))
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (hash !== expectedHash) throw new Error(`Unexpected prominent-person asset bytes: ${relative}`)
}
for (const [relative, expectedHash] of expectedEvidence) {
  const bytes = await readFile(join(source, relative))
  if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) throw new Error(`Unexpected prominent-person evidence bytes: ${relative}`)
}
for (const [relative, expectedHash] of expectedFixtures) {
  const bytes = await readFile(join(root, 'src', 'fixtures', 'person-background', relative))
  if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) throw new Error(`Unexpected person-background fixture bytes: ${relative}`)
}

const runtime = await readFile(join(root, 'src', 'utils', 'person-background-runtime.ts'), 'utf8')
if (forbidden.test(runtime)) throw new Error('Person-background runtime contains a forbidden dependency, remote URL, or dynamic execution marker.')
if (!runtime.includes('fetchFixedLocalModelAsset(input, init, loading.signal)') || !runtime.includes("contextCanvas.addEventListener('webglcontextlost'")) {
  throw new Error('Person-background runtime is missing its fixed fetch gate or real WebGL context-loss listener.')
}

const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
const direct = lock.packages?.['']?.dependencies ?? {}
for (const name of ['@tensorflow/tfjs-core', '@tensorflow/tfjs-converter', '@tensorflow/tfjs-backend-webgl']) {
  if (direct[name] !== '4.22.0') throw new Error(`Expected exact direct TFJS package ${name}@4.22.0.`)
}
const packages = lock.packages ?? {}
const visited = collectLockedPersonRuntimeClosure(packages)
if (visited.size !== 15) throw new Error(`Unexpected TFJS person-runtime closure size: ${visited.size}`)
if (visited.size !== expectedLicenseEvidence.size || [...visited].some((path) => !expectedLicenseEvidence.has(path))) {
  throw new Error('The locked TFJS person-runtime closure differs from its reviewed 15-package licence BOM.')
}
for (const [path, expected] of expectedLicenseEvidence) {
  const entry = packages[path]
  if (entry?.version !== expected.version || entry.license !== expected.license) throw new Error(`Unexpected locked licence metadata: ${path}`)
  const directory = join(root, path)
  const evidenceFile = expectedLicenseFiles.get(path)
  if (!evidenceFile) throw new Error(`No deterministic licence evidence filename is pinned: ${path}`)
  const evidencePath = join(directory, evidenceFile)
  const evidence = createHash('sha256').update(await readFile(evidencePath)).digest('hex')
  if (evidence !== expected.evidence) throw new Error(`Unexpected package-local licence evidence: ${path}`)
}

const catalog = JSON.parse(await readFile(join(root, 'public', 'tools.json'), 'utf8'))
const background = catalog.find((tool) => tool?.id === 'background')
if (background?.platforms?.web !== true) {
  try {
    await access(join(root, 'public', 'vendor', 'person-background'))
    throw new Error('Person-background assets must not be present in public while the web catalog is disabled.')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const dist = join(root, 'dist')
  try {
    const emitted = await readTree(dist)
    const manifest = JSON.parse(await readFile(join(dist, 'asset-manifest.json'), 'utf8'))
    const backgroundEntries = Object.entries(manifest).filter(([, entry]) => entry?.src === 'src/tools/background.ts')
    if (backgroundEntries.length || Object.hasOwn(manifest, 'src/tools/background.ts')) {
      throw new Error('Disabled person-background facade appeared in the production manifest.')
    }
    const relativePaths = emitted.map(({ path }) => path.replace(`${dist}/`, ''))
    if (relativePaths.some((path) => [
      'hintergrund-entfernen/index.html',
      'en/remove-background/index.html',
    ].includes(path))) {
      throw new Error('Disabled person-background route appeared in the production output.')
    }
    if (relativePaths.some((path) => path.startsWith('vendor/person-background/') || /^assets\/background-[^/]+\.js$/u.test(path))) {
      throw new Error('Disabled person-background facade or runtime asset appeared in the production output.')
    }
    if (emitted.some(({ path, text }) => !/THIRD_PARTY_(?:LICENSES|NOTICES)\.(?:md|txt)$/u.test(path) && text.includes('person-background'))) {
      const nonEvictionLeak = emitted.some(({ path, text }) => !path.endsWith('/sw.js') && !/THIRD_PARTY_(?:LICENSES|NOTICES)\.(?:md|txt)$/u.test(path) && text.includes('person-background'))
      if (nonEvictionLeak) throw new Error('Disabled person-background code or assets appeared in the production output.')
    }
    if (emitted.some(({ path }) => /person-smoke|person-background\/models/u.test(path))) {
      throw new Error('A person-background smoke fixture or model asset appeared in production output.')
    }
    if (emitted.some(({ path }) => /person-walking|landscape\.jpg|fixtures\/person-background/u.test(path))) {
      throw new Error('A person-background test fixture appeared in production output.')
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
} else {
  const manifest = JSON.parse(await readFile(join(root, 'dist', 'asset-manifest.json'), 'utf8'))
  const entry = findPersonBackgroundEntry(manifest)
  if (!entry) throw new Error('Enabled person-background route has no production manifest entry.')
  const { closure, background } = await assertSafePersonBackgroundClosure(manifest, entry, async (file) => readFile(join(root, 'dist', file), 'utf8'))
  if (!closure.size || !background.size) throw new Error('Enabled person-background route has no emitted dependency closure.')
  for (const [relative, expectedHash] of expectedAssets) {
    const bytes = await readFile(join(root, 'dist', 'vendor', 'person-background', 'general-a5d7ce9e', relative.replace('models/general/', '')))
    if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) {
      throw new Error(`Enabled person-background output has unexpected asset bytes: ${relative}`)
    }
  }
  for (const [relative, expectedHash] of expectedEvidence) {
    if (relative === 'MODEL_CARD.pdf') continue
    const bytes = await readFile(join(root, 'dist', 'vendor', 'person-background', 'general-a5d7ce9e', relative))
    if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) {
      throw new Error(`Enabled person-background output has unexpected evidence bytes: ${relative}`)
    }
  }
  const vendorFiles = (await readTree(join(root, 'dist', 'vendor', 'person-background')))
    .map(({ path }) => path.replace(`${join(root, 'dist', 'vendor', 'person-background')}/`, ''))
    .sort()
  const expectedVendorFiles = [
    'general-a5d7ce9e/model.json',
    'general-a5d7ce9e/group1-shard1of1.bin',
    'general-a5d7ce9e/PROVENANCE.txt',
    'general-a5d7ce9e/licenses/LICENSE-TensorFlow-Apache-2.0.txt',
  ].sort()
  if (vendorFiles.join('\n') !== expectedVendorFiles.join('\n')) throw new Error('Enabled person-background vendor tree is not the reviewed exact four-file set.')
}

console.log(background?.platforms?.web === true
  ? `Person-background audit passed: ${expectedAssets.size} fixed assets and complete emitted dependency closure.`
  : `Person-background audit passed: ${expectedAssets.size} fixed general-model assets; disabled web output is absent.`)

async function readTree(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? readTree(path) : [{ path, text: (await readFile(path)).toString('utf8') }]
  }))
  return nested.flat()
}

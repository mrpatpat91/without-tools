import assert from 'node:assert/strict'
import test from 'node:test'
import { assertSafePersonBackgroundClosure, classifyPersonBackgroundClosure, collectLockedPersonRuntimeClosure, collectManifestClosure, findPersonBackgroundEntry } from './person-background-audit-lib.mjs'

test('person-background emitted audit follows every static and dynamic manifest edge', async () => {
  const manifest = {
    'index.html': { file: 'assets/index.js', src: 'index.html' },
    'src/tools/background.ts': { file: 'assets/background.js', imports: ['index.html', '_tfjs.js'], dynamicImports: ['_mask.js'] },
    '_tfjs.js': { file: 'assets/tfjs.js', imports: ['_shared.js'] },
    '_mask.js': { file: 'assets/mask.js' },
    '_shared.js': { file: 'assets/shared.js' },
  }
  assert.deepEqual([...collectManifestClosure(manifest, 'src/tools/background.ts')].sort(), ['_mask.js', '_shared.js', '_tfjs.js', 'index.html', 'src/tools/background.ts'])
  await assertSafePersonBackgroundClosure(manifest, 'src/tools/background.ts', async () => 'safe code')
})

test('person-background closure includes the shared shell but never sibling route choices', async () => {
  const manifest = {
    'index.html': { file: 'assets/index.js', src: 'index.html', dynamicImports: ['src/tools/background.ts', 'src/tools/sibling.ts'] },
    'src/tools/background.ts': { file: 'assets/background.js', imports: ['index.html', '_static.js'], dynamicImports: ['_dynamic.js'] },
    '_static.js': { file: 'assets/static.js', dynamicImports: ['_static-descendant.js'] },
    '_dynamic.js': { file: 'assets/dynamic.js', imports: ['_dynamic-descendant.js'] },
    '_static-descendant.js': { file: 'assets/static-descendant.js' },
    '_dynamic-descendant.js': { file: 'assets/dynamic-descendant.js' },
    'src/tools/sibling.ts': { file: 'assets/sibling.js' },
  }
  const closure = collectManifestClosure(manifest, 'src/tools/background.ts')
  assert.deepEqual([...closure].sort(), ['_dynamic-descendant.js', '_dynamic.js', '_static-descendant.js', '_static.js', 'index.html', 'src/tools/background.ts'])
  await assertSafePersonBackgroundClosure(manifest, 'src/tools/background.ts', async (file) => file.endsWith('sibling.js') ? 'https://executable.invalid' : 'safe code')
})

test('person-background shell permits baseline links but rejects runtime sinks; route chunks permit neither', async () => {
  const manifest = {
    'index.html': { file: 'assets/index.js', src: 'index.html' },
    'src/tools/background.ts': { file: 'assets/background.js', imports: ['index.html', '_child.js'] },
    '_child.js': { file: 'assets/child.js' },
  }
  const roles = classifyPersonBackgroundClosure(manifest, 'src/tools/background.ts')
  assert.deepEqual([...roles.shell], ['index.html'])
  assert.deepEqual([...roles.background].sort(), ['_child.js', 'src/tools/background.ts'])
  await assertSafePersonBackgroundClosure(manifest, 'src/tools/background.ts', async (file) => file.endsWith('index.js') ? 'const donation = "https://www.paypal.com/paypalme/example"; const schema = "https://schema.org"' : 'safe code')
  await assert.rejects(assertSafePersonBackgroundClosure(manifest, 'src/tools/background.ts', async (file) => file.endsWith('index.js') ? 'fetch("https://telemetry.invalid")' : 'safe code'), /forbidden marker/u)
  await assert.rejects(assertSafePersonBackgroundClosure(manifest, 'src/tools/background.ts', async (file) => file.endsWith('child.js') ? 'https://www.paypal.com/paypalme/example' : 'safe code'), /forbidden marker/u)
})

test('person-background closure fails closed for missing or ambiguous entries and handles cycles', () => {
  assert.throws(() => findPersonBackgroundEntry({}), /exactly one/u)
  assert.throws(() => findPersonBackgroundEntry({ a: { src: 'src/tools/background.ts' }, b: { src: 'src/tools/background.ts' } }), /exactly one/u)
  const cyclic = { 'src/tools/background.ts': { file: 'assets/background.js', imports: ['_a.js'] }, '_a.js': { file: 'assets/a.js', dynamicImports: ['src/tools/background.ts'] } }
  assert.deepEqual([...collectManifestClosure(cyclic, 'src/tools/background.ts')].sort(), ['_a.js', 'src/tools/background.ts'])
})

test('person-background emitted audit rejects a malicious split TFJS chunk', async () => {
  const manifest = {
    'index.html': { file: 'assets/index.js', src: 'index.html' },
    'src/tools/background.ts': { file: 'assets/background.js', imports: ['index.html', '_tfjs.js'] },
    '_tfjs.js': { file: 'assets/tfjs.js' },
  }
  await assert.rejects(
    assertSafePersonBackgroundClosure(manifest, 'src/tools/background.ts', async (file) => file.endsWith('tfjs.js') ? ['new', 'Function("return 1")'].join(' ') : 'safe code'),
    /forbidden marker/u,
  )
})

test('person-background emitted audit rejects a CSS-side marker and binary asset', async () => {
  const manifest = {
    'index.html': { file: 'assets/index.js', src: 'index.html' },
    'src/tools/background.ts': { file: 'assets/background.js', imports: ['index.html'], css: ['assets/background.css'], assets: ['assets/runtime.wasm'] },
  }
  await assert.rejects(
    assertSafePersonBackgroundClosure(manifest, 'src/tools/background.ts', async (file) => file.endsWith('.css') ? 'background: url(https://example.invalid/x)' : 'safe code'),
    /forbidden marker|forbidden binary/u,
  )
})

test('person-background emitted audit rejects a missing nested manifest dependency', () => {
  const manifest = {
    'src/tools/background.ts': { file: 'assets/background.js', imports: ['_tfjs.js'] },
    '_tfjs.js': { file: 'assets/tfjs.js', imports: ['_missing.js'] },
  }
  assert.throws(() => collectManifestClosure(manifest, 'src/tools/background.ts'), /dependency is missing/u)
})

test('person-background lock audit rejects a missing nested package', () => {
  const packages = {
    'node_modules/@tensorflow/tfjs-core': { license: 'Apache-2.0', dependencies: { nested: '1.0.0' } },
    'node_modules/@tensorflow/tfjs-converter': { license: 'Apache-2.0' },
    'node_modules/@tensorflow/tfjs-backend-webgl': { license: 'Apache-2.0' },
  }
  assert.throws(() => collectLockedPersonRuntimeClosure(packages), /Missing nested locked/u)
})

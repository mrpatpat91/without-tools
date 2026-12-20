import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const excluded = new Set(['.git', '.build', 'node_modules', 'dist', 'copyleft', 'vendor', 'Generated'])
const roots = ['src', 'scripts', 'public', 'README.md', '.env.example', 'docs', 'ios']

test('first-party product copy has one centralized AGPL-3.0 dual-licensing policy', async () => {
  const config = JSON.parse(await readFile(join(root, 'site.config.json'), 'utf8'))
  assert.equal(config.license.de, 'Open Source unter AGPL-3.0. Proprietäre / White-Label-Nutzung: kommerzielle Lizenz — siehe Preise.')
  assert.equal(config.license.en, 'Open source under AGPL-3.0. Proprietary / white-label use: commercial license — see pricing.')

  const files = (await Promise.all(roots.map(collect))).flat()
    .filter((file) => !/THIRD_PARTY|\.wasm$|\.onnx$|\.ttf$|\.png$|\.gz$|\.a$|\.o$|\.dylib$/i.test(file))
  const sources = await Promise.all(files.map(async (file) => [file, await readFile(join(root, file), 'utf8')]))
  const combined = sources.map(([, content]) => content).join('\n')
  assert.doesNotMatch(combined, /VITE_(?:CONTACT_EMAIL|OPERATOR_STREET)/u)
  for (const words of [
    ['kostenlos', 'für', 'alle'],
    ['free', 'for', 'everyone'],
    ['auch', 'für', 'organisationen'],
    ['commercial', 'use'],
    ['organisational', 'and', 'commercial', 'use'],
    ['organisatorische', 'und', 'gewerbliche', 'nutzung'],
    ['wirklich', 'kostenlos'],
    ['genuinely', 'free'],
    ['without', 'payment'],
    ['ohne', 'bezahlen'],
    ['no', 'paywall'],
    ['ohne', 'konto', 'und', 'zahlung'],
  ]) assert.doesNotMatch(combined, new RegExp(words.join('\\s+'), 'iu'))
  assert.doesNotMatch(combined, /\bkostenlos\.(?!\w)/iu)
  for (const [file, content] of sources) {
    if (file === 'public/llms.txt' || file === 'scripts/audit-product-copy.node.mjs') continue
    assert.doesNotMatch(content, new RegExp(['private', '(?:Nutzung|use)\\b'].join('\\s+'), 'iu'), `${file} adds a second private-use policy`)
    assert.doesNotMatch(content, new RegExp(['(?:Unternehmen', '&', 'Organisationen|Companies', '&', 'organizations)\\b'].join('\\s+'), 'iu'), `${file} adds a second organisation policy`)
  }
})

async function collect(path) {
  const absolute = join(root, path)
  if ((await stat(absolute)).isFile()) return [path]
  const entries = await readdir(absolute, { withFileTypes: true })
  return (await Promise.all(entries.map(async (entry) => {
    const entryPath = join(path, entry.name)
    if (entry.isDirectory()) return excluded.has(entry.name) ? [] : collect(entryPath)
    return entry.isFile() ? [entryPath] : []
  }))).flat()
}

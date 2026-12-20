import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { findForbiddenDeliveredMarker, findForbiddenMarkerInChunks, isDeliveredTextPath } from './delivered-marker-scan.mjs'

test('delivered marker policy covers CSS/XML and all shipped text types, not pinned binary payloads', () => {
  for (const path of ['asset.css', 'sitemap.xml', 'page.html', 'route.js', 'catalog.json', 'icon.svg', 'manifest.webmanifest', 'notice.txt', 'license.md', 'helper.py']) {
    assert.equal(isDeliveredTextPath(path), true, path)
  }
  for (const path of ['model.bin', 'runtime.wasm', 'image.png', 'font.ttf']) {
    assert.equal(isDeliveredTextPath(path), false, path)
  }
})

test('delivered marker scan keeps TODO and FIXME ASCII-word boundaries', () => {
  for (const harmless of ['ToDOM', 'todoItem', '_FIXME_']) {
    assert.equal(findForbiddenMarkerInChunks([Buffer.from(harmless)]), null, harmless)
  }
  assert.equal(findForbiddenMarkerInChunks([Buffer.from('TODO:')]), 'todo')
  assert.equal(findForbiddenMarkerInChunks([Buffer.from('(fixme)')]), 'fixme')
})

test('delivered marker scan finds a TODO marker split across chunks', () => {
  assert.equal(findForbiddenMarkerInChunks([Buffer.from('before TO'), Buffer.from('DO: after')]), 'todo')
})

test('delivered marker scan preserves boundaries across its 64 KiB file chunks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'without-marker-scan-'))
  const path = join(directory, 'fixture.css')
  try {
    for (const offset of [65515, 65516, 65517]) {
      const bytes = Buffer.alloc(65537)
      bytes.write('TODO:', offset, 'ascii')
      await writeFile(path, bytes)
      assert.equal(await findForbiddenDeliveredMarker(path), 'todo', `marker at ${offset}`)
    }
    const precedingWord = Buffer.alloc(65537)
    precedingWord.write('xTODO:', 65517, 'ascii')
    await writeFile(path, precedingWord)
    assert.equal(await findForbiddenDeliveredMarker(path), null)
    const followingWord = Buffer.alloc(65537)
    followingWord.write('TODO', 65532, 'ascii')
    followingWord.write('I', 65536, 'ascii')
    await writeFile(path, followingWord)
    assert.equal(await findForbiddenDeliveredMarker(path), null)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

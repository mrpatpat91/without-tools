import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { createPathPreservingZipBundle, createZipBundleResult } from './zip-bundle'

describe('createZipBundleResult', () => {
  it('returns null for fewer than two outputs', async () => {
    const one = [{ blob: new Blob(['a']), name: 'a.txt', description: '1 B' }]
    expect(await createZipBundleResult(one, 'bundle.zip', 'en')).toBeNull()
  })

  it('bundles multiple outputs into a valid ZIP and deduplicates colliding filenames', async () => {
    const items = [
      { blob: new Blob(['first']), name: 'page.pdf', description: '5 B' },
      { blob: new Blob(['second']), name: 'page.pdf', description: '6 B' },
    ]
    const result = await createZipBundleResult(items, 'split-pages.zip', 'en')
    expect(result).not.toBeNull()
    expect(result?.name).toBe('split-pages.zip')
    expect(result?.description).toContain('Download all (2 files in one ZIP)')
    const bytes = new Uint8Array(await result!.blob.arrayBuffer())
    const extracted = unzipSync(bytes)
    expect(Object.keys(extracted).sort()).toEqual(['page-2.pdf', 'page.pdf'])
    expect(new TextDecoder().decode(extracted['page.pdf'])).toBe('first')
    expect(new TextDecoder().decode(extracted['page-2.pdf'])).toBe('second')
  })
})

describe('createPathPreservingZipBundle', () => {
  it('preserves relative subfolder paths, strips traversal segments, and deduplicates colliding entries', async () => {
    const items = [
      { archivePath: 'docs/readme.txt', blob: new Blob(['hello']) },
      { archivePath: '../docs/readme.txt', blob: new Blob(['second']) },
      { archivePath: 'assets/logo.png', blob: new Blob(['png']) },
    ]
    const result = await createPathPreservingZipBundle(items, 'selected.zip', 'en')
    expect(result).not.toBeNull()
    const bytes = new Uint8Array(await result!.blob.arrayBuffer())
    const extracted = unzipSync(bytes)
    expect(Object.keys(extracted).sort()).toEqual([
      'assets/logo.png',
      'docs/readme-2.txt',
      'docs/readme.txt',
    ])
    expect(new TextDecoder().decode(extracted['docs/readme.txt'])).toBe('hello')
    expect(new TextDecoder().decode(extracted['docs/readme-2.txt'])).toBe('second')
  })
})

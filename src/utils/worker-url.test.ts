import { describe, expect, it } from 'vitest'
import { sameOriginWorkerURL } from './worker-url'

describe('same-origin worker URLs', () => {
  it('resolves a root-relative asset from an inline Blob worker origin', () => {
    expect(sameOriginWorkerURL('/assets/runtime.wasm', {
      href: 'blob:https://without.tools/a0fcb916-5414-4a5e-9ab7-71da35b79e67',
      origin: 'https://without.tools',
    })).toBe('https://without.tools/assets/runtime.wasm')
  })

  it('keeps an absolute same-origin asset URL', () => {
    expect(sameOriginWorkerURL('https://without.tools/assets/runtime.js', {
      href: 'https://without.tools/assets/worker.js',
      origin: 'https://without.tools',
    })).toBe('https://without.tools/assets/runtime.js')
  })

  it('rejects cross-origin and opaque-origin assets', () => {
    expect(() => sameOriginWorkerURL('https://example.com/runtime.wasm', {
      href: 'blob:https://without.tools/id',
      origin: 'https://without.tools',
    })).toThrow('same origin')
    expect(() => sameOriginWorkerURL('/runtime.wasm', {
      href: 'data:text/javascript,worker',
      origin: 'null',
    })).toThrow('HTTP(S) application origin')
  })
})

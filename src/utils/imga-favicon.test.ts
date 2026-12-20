import { describe, expect, it } from 'vitest'
import { buildIco, faviconHtmlSnippet, faviconManifest } from './imga-favicon'

describe('favicon helpers', () => {
  it('writes a valid ICO directory', () => {
    const ico = buildIco([{ size: 16, bytes: new Uint8Array([1, 2]) }, { size: 32, bytes: new Uint8Array([3]) }])
    const view = new DataView(ico.buffer)
    expect(view.getUint16(2, true)).toBe(1)
    expect(view.getUint16(4, true)).toBe(2)
    expect(ico[6]).toBe(16)
    expect(view.getUint32(6 + 12, true)).toBe(38)
    expect(view.getUint32(22 + 12, true)).toBe(40)
    expect(ico.length).toBe(41)
  })
  it('creates manifest and snippet', () => {
    expect(JSON.parse(faviconManifest()).icons).toHaveLength(2)
    expect(faviconHtmlSnippet()).toContain('apple-touch-icon')
  })
})

import { describe, expect, it } from 'vitest'
import { probeImageHeaderDimensions } from './image-header'

describe('image header dimension probe', () => {
  it('reads PNG dimensions before the browser decoder allocates pixels', () => {
    const bytes = new Uint8Array(24)
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    bytes.set([0x49, 0x48, 0x44, 0x52], 12)
    new DataView(bytes.buffer).setUint32(16, 6000)
    new DataView(bytes.buffer).setUint32(20, 4000)

    expect(probeImageHeaderDimensions(bytes, 'image/png', 'raster')).toEqual({ width: 6000, height: 4000 })
  })

  it('reads JPEG start-of-frame dimensions with bounded segment walking', () => {
    const bytes = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x0b, 0xb8, 0x0f, 0xa0, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xd9,
    ])

    expect(probeImageHeaderDimensions(bytes, 'image/jpeg', 'raster')).toEqual({ width: 4000, height: 3000 })
  })

  it('reads ISO-BMFF ispe dimensions for AVIF before the WASM fallback', () => {
    const bytes = new Uint8Array(48)
    bytes.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])
    bytes.set([0x00, 0x00, 0x00, 0x14, 0x69, 0x73, 0x70, 0x65], 24)
    const view = new DataView(bytes.buffer)
    view.setUint32(36, 4096)
    view.setUint32(40, 2160)

    expect(probeImageHeaderDimensions(bytes, 'image/avif', 'avif')).toEqual({ width: 4096, height: 2160 })
  })

  it('uses the largest ISO-BMFF image envelope instead of trusting a small first ispe box', () => {
    const bytes = new Uint8Array(80)
    bytes.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])
    const view = new DataView(bytes.buffer)
    bytes.set([0x00, 0x00, 0x00, 0x14, 0x69, 0x73, 0x70, 0x65], 20)
    view.setUint32(32, 320)
    view.setUint32(36, 240)
    bytes.set([0x00, 0x00, 0x00, 0x14, 0x69, 0x73, 0x70, 0x65], 48)
    view.setUint32(60, 8064)
    view.setUint32(64, 6048)

    expect(probeImageHeaderDimensions(bytes, 'image/heic', 'heic')).toEqual({ width: 8064, height: 6048 })
  })

  it('returns null for truncated or unrelated input', () => {
    expect(probeImageHeaderDimensions(Uint8Array.from([0x89, 0x50]), 'image/png', 'raster')).toBeNull()
    expect(probeImageHeaderDimensions(new Uint8Array(64), 'application/octet-stream', 'raster')).toBeNull()
  })
})

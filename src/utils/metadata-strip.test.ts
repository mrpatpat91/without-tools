import { describe, expect, it } from 'vitest'
import { buildOrientationExif, detectFormat, stripMetadata } from './metadata-strip'

const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]
const str = (s: string) => Array.from(s).map((c) => c.charCodeAt(0))

describe('metadata-strip jpeg', () => {
  const app0 = seg(0xe0, [...str('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])
  const icc = seg(0xe2, [...str('ICC_PROFILE'), 0, 1, 1, 2, 3])
  const tail = [...seg(0xdb, [0, 1, 2, 3]), ...seg(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), 0xff, 0xda, 0, 4, 1, 2, 0xff, 0x00, 0xaa, 0xff, 0xd9]
  const build = (extra: number[]) => new Uint8Array([0xff, 0xd8, ...app0, ...extra, ...icc, ...tail])

  it('drops EXIF/XMP/IPTC/COM but keeps ICC and image data', () => {
    const exif = seg(0xe1, [...str('Exif'), 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0])
    const xmp = seg(0xe1, str('http://ns.adobe.com/xap/1.0/\0<x/>'))
    const iptc = seg(0xed, str('Photoshop 3.0\0'))
    const com = seg(0xfe, str('hello'))
    const input = build([...exif, ...xmp, ...iptc, ...com])
    const r = stripMetadata(input)!
    expect(r.format).toBe('jpeg')
    expect(r.orientation).toBe(1)
    expect(Array.from(r.bytes)).toEqual(Array.from(build([])))
    expect(r.removedBytes).toBe(input.length - build([]).length)
  })

  it('keeps a minimal orientation EXIF', () => {
    const t = [...str('Exif'), 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]
    const r = stripMetadata(build(seg(0xe1, t)))!
    expect(r.orientation).toBe(6)
    const o = buildOrientationExif(6)
    const hay = Array.from(r.bytes).join(',')
    expect(hay).toContain(Array.from(o).join(','))
  })

  it('rejects truncated data', () => {
    expect(stripMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]))).toBeNull()
  })
})

describe('metadata-strip png', () => {
  const chunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...str(type), ...data, 1, 2, 3, 4]
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  it('drops text/exif/time chunks only', () => {
    const base = [...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]), ...chunk('iCCP', [1, 2]), ...chunk('IDAT', [9, 9]), ...chunk('IEND', [])]
    const dirty = [...sig, ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]), ...chunk('tEXt', str('a\0b')), ...chunk('eXIf', [1]), ...chunk('tIME', [1, 2, 3, 4, 5, 6, 7]), ...chunk('iTXt', [1]), ...chunk('zTXt', [1]), ...chunk('iCCP', [1, 2]), ...chunk('IDAT', [9, 9]), ...chunk('IEND', [])]
    const r = stripMetadata(new Uint8Array(dirty))!
    expect(r.format).toBe('png')
    expect(Array.from(r.bytes)).toEqual([...sig, ...base])
  })
})

describe('metadata-strip webp', () => {
  const chunk = (type: string, data: number[]) => [...str(type), data.length & 0xff, 0, 0, 0, ...data, ...(data.length & 1 ? [0] : [])]
  const riff = (body: number[]) => new Uint8Array([...str('RIFF'), (body.length + 4) & 0xff, ((body.length + 4) >> 8) & 0xff, 0, 0, ...str('WEBP'), ...body])
  it('drops EXIF/XMP and clears VP8X flags', () => {
    const vp8x = (flags: number) => chunk('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    const src = riff([...vp8x(0x2c), ...chunk('VP8 ', [1, 2, 3, 4]), ...chunk('EXIF', [1, 2, 3]), ...chunk('XMP ', [5, 6])])
    const r = stripMetadata(src)!
    expect(r.format).toBe('webp')
    expect(Array.from(r.bytes)).toEqual(Array.from(riff([...vp8x(0x20), ...chunk('VP8 ', [1, 2, 3, 4])])))
  })
  it('detects formats', () => {
    expect(detectFormat(new Uint8Array([1, 2, 3, 4]))).toBeNull()
  })
})

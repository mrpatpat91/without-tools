import { describe, expect, it } from 'vitest'
import { parseExifSummary } from './exif-parser'

const jpegWithExif = '/9j/4AAQSkZJRgABAQAAAQABAAD/4QCkRXhpZgAATU0AKgAAAAgABgEPAAIAAAAUAAAAVgEQAAIAAAANAAAAaoKaAAwAAAABAAAAeIKdAAwAAAABAAAAgIgnAAMAAAABAMgAAJADAAIAAAAUAAAAiAAAAABXSVRIT1VUIFRlc3QgQ2FtZXJhAEVYSUYgRml4dHVyZQAAP4BiTdLxqfxABmZmZmZmZjIwMjY6MDg6MDkgMTk6MzU6NDYA/9sAQwADAgIDAgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/9sAQwEDBAQFBAUJBQUJFA0LDRQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU/8AAEQgAGAAgAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8A/VOiiigAooooAKKKKACiiigD/9k='
const jpegWithoutExif = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8A/VOiiigA/9k='

describe('EXIF parser', () => {
  it('reads metadata from a JPEG inside the worker parser', async () => {
    const summary = await parseExifSummary(decodeBase64(jpegWithExif).buffer)

    expect(summary.hasMetadata).toBe(true)
    expect(summary.camera).toBe('WITHOUT Test Camera EXIF Fixture')
  })

  it('returns an empty summary for images without EXIF metadata', async () => {
    const jpegSummary = await parseExifSummary(decodeBase64(jpegWithoutExif).buffer)
    const pngSummary = await parseExifSummary(decodeBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=').buffer)

    expect(jpegSummary.hasMetadata).toBe(false)
    expect(pngSummary.hasMetadata).toBe(false)
  })

  it('reports damaged EXIF data as an error', async () => {
    const damagedExif = decodeBase64(jpegWithExif).slice(0, 160)

    await expect(parseExifSummary(damagedExif.buffer)).rejects.toBeInstanceOf(Error)
  })

  it('reads common metadata from transferred TIFF bytes', async () => {
    const summary = await parseExifSummary(createTiffFixture())

    expect(summary).toMatchObject({
      hasMetadata: true,
      camera: 'ACME CAM 1',
      dimensions: '4032 × 3024',
    })
  })

  it('does not expose control or bidi override characters', async () => {
    const summary = await parseExifSummary(createTiffFixture('ACME\u202e\u0000'))

    expect(summary.camera).toBe('ACME CAM 1')
  })
})

function createTiffFixture(make = 'ACME\u0000'): ArrayBuffer {
  const makeBytes = new TextEncoder().encode(make)
  const modelBytes = new TextEncoder().encode('CAM 1\u0000')
  const entryCount = 4
  const dataOffset = 8 + 2 + entryCount * 12 + 4
  const modelOffset = dataOffset + makeBytes.byteLength
  const bytes = new ArrayBuffer(modelOffset + modelBytes.byteLength)
  const view = new DataView(bytes)
  const data = new Uint8Array(bytes)

  data.set([0x49, 0x49, 0x2a, 0x00])
  view.setUint32(4, 8, true)
  view.setUint16(8, entryCount, true)
  writeEntry(view, 10, 0x010f, 2, makeBytes.byteLength, dataOffset)
  writeEntry(view, 22, 0x0110, 2, modelBytes.byteLength, modelOffset)
  writeEntry(view, 34, 0x0100, 4, 1, 4032)
  writeEntry(view, 46, 0x0101, 4, 1, 3024)
  view.setUint32(58, 0, true)
  data.set(makeBytes, dataOffset)
  data.set(modelBytes, modelOffset)
  return bytes
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function writeEntry(
  view: DataView,
  offset: number,
  tag: number,
  type: number,
  count: number,
  value: number,
): void {
  view.setUint16(offset, tag, true)
  view.setUint16(offset + 2, type, true)
  view.setUint32(offset + 4, count, true)
  view.setUint32(offset + 8, value, true)
}

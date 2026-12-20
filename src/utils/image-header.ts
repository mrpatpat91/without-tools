import type { ImageInputFormat } from './image-protocol'

export interface ImageHeaderDimensions {
  width: number
  height: number
}

/**
 * Reads only fixed-size image headers. It never allocates from dimensions and
 * runs exclusively inside the image worker in production.
 */
export function probeImageHeaderDimensions(
  bytes: Uint8Array,
  mimeType: string,
  format: ImageInputFormat,
): ImageHeaderDimensions | null {
  if (isPng(bytes)) return pngDimensions(bytes)
  if (isGif(bytes)) return gifDimensions(bytes)
  if (isBmp(bytes)) return bmpDimensions(bytes)
  if (isJpeg(bytes)) return jpegDimensions(bytes)
  if (isWebp(bytes)) return webpDimensions(bytes)
  if ((format === 'avif' || format === 'heic') && isIsoBaseMedia(bytes)) return ispeDimensions(bytes)
  if (mimeType === 'image/png') return pngDimensions(bytes)
  if (mimeType === 'image/jpeg') return jpegDimensions(bytes)
  if (mimeType === 'image/webp') return webpDimensions(bytes)
  return null
}

function pngDimensions(bytes: Uint8Array): ImageHeaderDimensions | null {
  if (bytes.length < 24 || !asciiEquals(bytes, 12, 'IHDR')) return null
  return positiveDimensions(readUint32Be(bytes, 16), readUint32Be(bytes, 20))
}

function gifDimensions(bytes: Uint8Array): ImageHeaderDimensions | null {
  if (bytes.length < 10) return null
  return positiveDimensions(readUint16Le(bytes, 6), readUint16Le(bytes, 8))
}

function bmpDimensions(bytes: Uint8Array): ImageHeaderDimensions | null {
  if (bytes.length < 26) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const dibSize = view.getUint32(14, true)
  if (dibSize < 12) return null
  if (dibSize === 12) return positiveDimensions(view.getUint16(18, true), view.getUint16(20, true))
  if (bytes.length < 26) return null
  return positiveDimensions(Math.abs(view.getInt32(18, true)), Math.abs(view.getInt32(22, true)))
}

function jpegDimensions(bytes: Uint8Array): ImageHeaderDimensions | null {
  let offset = 2
  let swapAxes = false
  while (offset + 4 < bytes.length) {
    while (offset < bytes.length && bytes[offset] !== 0xff) offset += 1
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) return null
    const marker = bytes[offset]
    offset += 1
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) return null
    const segmentLength = readUint16Be(bytes, offset)
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null
    if (marker === 0xe1 && segmentLength >= 16 && asciiEquals(bytes, offset + 2, 'Exif\0\0')) {
      const orientation = readExifOrientation(bytes, offset + 8, offset + segmentLength)
      if (orientation >= 5 && orientation <= 8) swapAxes = true
    }
    if (isStartOfFrame(marker) && segmentLength >= 7) {
      const w = readUint16Be(bytes, offset + 5)
      const h = readUint16Be(bytes, offset + 3)
      return swapAxes ? positiveDimensions(h, w) : positiveDimensions(w, h)
    }
    if (marker === 0xda) return null
    offset += segmentLength
  }
  return null
}

function readExifOrientation(bytes: Uint8Array, tiffStart: number, limit: number): number {
  if (tiffStart + 8 > limit) return 1
  const le = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49
  const be = bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d
  if (!le && !be) return 1
  const u16 = (o: number) => (le ? bytes[tiffStart + o] | (bytes[tiffStart + o + 1] << 8) : (bytes[tiffStart + o] << 8) | bytes[tiffStart + o + 1])
  const u32 = (o: number) => (le
    ? (bytes[tiffStart + o] | (bytes[tiffStart + o + 1] << 8) | (bytes[tiffStart + o + 2] << 16) | (bytes[tiffStart + o + 3] << 24)) >>> 0
    : ((bytes[tiffStart + o] << 24) | (bytes[tiffStart + o + 1] << 16) | (bytes[tiffStart + o + 2] << 8) | bytes[tiffStart + o + 3]) >>> 0)
  const ifd = u32(4)
  if (tiffStart + ifd + 2 > limit) return 1
  const count = u16(ifd)
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12
    if (tiffStart + entry + 12 > limit) return 1
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8)
      return value >= 1 && value <= 8 ? value : 1
    }
  }
  return 1
}

function webpDimensions(bytes: Uint8Array): ImageHeaderDimensions | null {
  if (bytes.length < 30) return null
  if (asciiEquals(bytes, 12, 'VP8X')) {
    return positiveDimensions(readUint24Le(bytes, 24) + 1, readUint24Le(bytes, 27) + 1)
  }
  if (asciiEquals(bytes, 12, 'VP8L') && bytes[20] === 0x2f) {
    const width = 1 + bytes[21] + ((bytes[22] & 0x3f) << 8)
    const height = 1 + ((bytes[22] & 0xc0) >> 6) + (bytes[23] << 2) + ((bytes[24] & 0x0f) << 10)
    return positiveDimensions(width, height)
  }
  if (asciiEquals(bytes, 12, 'VP8 ') && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return positiveDimensions(readUint16Le(bytes, 26) & 0x3fff, readUint16Le(bytes, 28) & 0x3fff)
  }
  return null
}

function ispeDimensions(bytes: Uint8Array): ImageHeaderDimensions | null {
  const scanLimit = Math.min(bytes.length - 16, 8 * 1024 * 1024)
  let largest: ImageHeaderDimensions | null = null
  let swapAxes = false
  for (let typeOffset = 4; typeOffset <= scanLimit; typeOffset += 1) {
    if (asciiEquals(bytes, typeOffset, 'irot')) {
      const boxOffset = typeOffset - 4
      const boxSize = readUint32Be(bytes, boxOffset)
      if (boxSize === 9 && boxOffset + 9 <= bytes.length && bytes[typeOffset + 4] <= 3) {
        const angle = bytes[typeOffset + 4] & 0x03
        if (angle === 1 || angle === 3) swapAxes = true
      }
      continue
    }
    if (!asciiEquals(bytes, typeOffset, 'ispe')) continue
    const boxOffset = typeOffset - 4
    const boxSize = readUint32Be(bytes, boxOffset)
    if (boxSize < 20 || boxSize > bytes.length - boxOffset) continue
    const dimensions = positiveDimensions(readUint32Be(bytes, typeOffset + 8), readUint32Be(bytes, typeOffset + 12))
    if (!dimensions) continue
    if (!largest || compareDimensionEnvelope(dimensions, largest) > 0) largest = dimensions
  }
  if (largest && swapAxes) return { width: largest.height, height: largest.width }
  return largest
}

function compareDimensionEnvelope(first: ImageHeaderDimensions, second: ImageHeaderDimensions): number {
  const firstPixels = BigInt(first.width) * BigInt(first.height)
  const secondPixels = BigInt(second.width) * BigInt(second.height)
  if (firstPixels !== secondPixels) return firstPixels > secondPixels ? 1 : -1
  return Math.max(first.width, first.height) - Math.max(second.width, second.height)
}

function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0
    && marker <= 0xcf
    && marker !== 0xc4
    && marker !== 0xc8
    && marker !== 0xcc
}

function positiveDimensions(width: number, height: number): ImageHeaderDimensions | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null
  return { width, height }
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 24
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a
}

function isGif(bytes: Uint8Array): boolean {
  return bytes.length >= 10 && (asciiEquals(bytes, 0, 'GIF87a') || asciiEquals(bytes, 0, 'GIF89a'))
}

function isBmp(bytes: Uint8Array): boolean {
  return bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

function isWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 30 && asciiEquals(bytes, 0, 'RIFF') && asciiEquals(bytes, 8, 'WEBP')
}

function isIsoBaseMedia(bytes: Uint8Array): boolean {
  return bytes.length >= 20 && asciiEquals(bytes, 4, 'ftyp')
}

function asciiEquals(bytes: Uint8Array, offset: number, expected: string): boolean {
  if (offset < 0 || offset + expected.length > bytes.length) return false
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected.charCodeAt(index)) return false
  }
  return true
}

function readUint16Be(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1]
}

function readUint16Le(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUint24Le(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
}

function readUint32Be(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] * 0x1000000)
    + (bytes[offset + 1] << 16)
    + (bytes[offset + 2] << 8)
    + bytes[offset + 3]
}

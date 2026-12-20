/** Lossless, pure-TS metadata stripper for JPEG, PNG and WebP. */

export type StripFormat = 'jpeg' | 'png' | 'webp'

export interface StripResult {
  bytes: Uint8Array
  format: StripFormat
  /** EXIF orientation found in the source (1 when absent). Preserved for JPEG. */
  orientation: number
  removedBytes: number
}

export function detectFormat(b: Uint8Array): StripFormat | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp'
  return null
}

/** Returns null when the format is unsupported or the data is malformed. */
export function stripMetadata(input: Uint8Array): StripResult | null {
  const format = detectFormat(input)
  try {
    let out: { bytes: Uint8Array; orientation: number } | null = null
    if (format === 'jpeg') out = stripJpeg(input)
    else if (format === 'png') out = stripPng(input)
    else if (format === 'webp') out = stripWebp(input)
    if (!out || !format) return null
    return { bytes: out.bytes, format, orientation: out.orientation, removedBytes: input.length - out.bytes.length }
  } catch {
    return null
  }
}

function ascii(b: Uint8Array, s: number, e: number): string {
  let r = ''
  for (let i = s; i < e; i += 1) r += String.fromCharCode(b[i])
  return r
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

function readTiffOrientation(seg: Uint8Array, t: number): number {
  if (seg.length < t + 8) return 1
  const le = seg[t] === 0x49 && seg[t + 1] === 0x49
  const be = seg[t] === 0x4d && seg[t + 1] === 0x4d
  if (!le && !be) return 1
  const u16 = (o: number) => (le ? seg[t + o] | (seg[t + o + 1] << 8) : (seg[t + o] << 8) | seg[t + o + 1])
  const u32 = (o: number) => (le
    ? (seg[t + o] | (seg[t + o + 1] << 8) | (seg[t + o + 2] << 16) | seg[t + o + 3] << 24) >>> 0
    : ((seg[t + o] << 24) | (seg[t + o + 1] << 16) | (seg[t + o + 2] << 8) | seg[t + o + 3]) >>> 0)
  const ifd = u32(4)
  if (ifd + 2 > seg.length - t) return 1
  const n = u16(ifd)
  for (let i = 0; i < n; i += 1) {
    const e = ifd + 2 + i * 12
    if (e + 12 > seg.length - t) return 1
    if (u16(e) === 0x0112) {
      const v = u16(e + 8)
      return v >= 1 && v <= 8 ? v : 1
    }
  }
  return 1
}

function readOrientation(seg: Uint8Array): number {
  // seg = payload after the segment length, starting with "Exif\0\0"
  if (seg.length < 14 || ascii(seg, 0, 4) !== 'Exif') return 1
  return readTiffOrientation(seg, 6)
}

/** Minimal big-endian EXIF APP1 holding only Orientation. */
export function buildOrientationExif(orientation: number): Uint8Array {
  const body = [
    0x45, 0x78, 0x69, 0x66, 0, 0, // Exif\0\0
    0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, // TIFF header, IFD0 at 8
    0, 1, // one entry
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, // Orientation SHORT
    0, 0, 0, 0, // next IFD
  ]
  const len = body.length + 2
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...body])
}

function stripJpeg(b: Uint8Array): { bytes: Uint8Array; orientation: number } | null {
  const parts: Uint8Array[] = [b.subarray(0, 2)]
  let orientation = 1
  let i = 2
  while (i < b.length) {
    if (b[i] !== 0xff) return null
    while (b[i + 1] === 0xff) i += 1
    const marker = b[i + 1]
    if (marker === undefined) return null
    // standalone markers
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(b.subarray(i, i + 2)); i += 2; continue
    }
    if (marker === 0xd9) { parts.push(b.subarray(i, b.length)); i = b.length; break }
    if (marker === 0xda) { parts.push(b.subarray(i)); i = b.length; break } // SOS + entropy data + EOI verbatim
    const len = (b[i + 2] << 8) | b[i + 3]
    if (len < 2 || i + 2 + len > b.length) return null
    const end = i + 2 + len
    const payload = b.subarray(i + 4, end)
    let keep = true
    if (marker === 0xe1) {
      if (ascii(payload, 0, 4) === 'Exif') {
        const found = readOrientation(payload)
        if (found !== 1) orientation = found
      }
      keep = false
    } else if (marker === 0xe2) {
      keep = ascii(payload, 0, 11) === 'ICC_PROFILE'
    } else if (marker === 0xee) {
      // Preserve Adobe APP14 marker (ColorTransform for CMYK/YCCK/RGB JPEGs).
      keep = true
    } else if ((marker >= 0xe3 && marker <= 0xef) || marker === 0xfe) {
      keep = false
    }
    if (keep) parts.push(b.subarray(i, end))
    i = end
  }
  if (orientation !== 1) {
    // insert minimal orientation-only EXIF right after SOI (and after JFIF APP0 if present)
    const exif = buildOrientationExif(orientation)
    let at = 1
    if (parts[1] && parts[1][1] === 0xe0) at = 2
    parts.splice(at, 0, exif)
  }
  return { bytes: concat(parts), orientation }
}

const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'caBX'])

function stripPng(b: Uint8Array): { bytes: Uint8Array; orientation: number } | null {
  const parts: Uint8Array[] = [b.subarray(0, 8)]
  let i = 8
  let sawEnd = false
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
    const type = ascii(b, i + 4, i + 8)
    const end = i + 12 + len
    if (end > b.length) return null
    // Returning null when Orientation != 1 lets exif.ts re-encode upright cleanly.
    if (type === 'eXIf' && readTiffOrientation(b.subarray(i + 8, i + 8 + len), 0) !== 1) return null
    if (!PNG_DROP.has(type)) parts.push(b.subarray(i, end))
    i = end
    if (type === 'IEND') { sawEnd = true; break }
  }
  if (!sawEnd) return null
  return { bytes: concat(parts), orientation: 1 }
}

function stripWebp(b: Uint8Array): { bytes: Uint8Array; orientation: number } | null {
  const parts: Uint8Array[] = []
  let i = 12
  while (i + 8 <= b.length) {
    const type = ascii(b, i, i + 4)
    const len = (b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)) >>> 0
    const end = Math.min(i + 8 + len + (len & 1), b.length)
    if (i + 8 + len > b.length) return null
    if (type === 'EXIF') {
      const payload = b.subarray(i + 8, i + 8 + len)
      const orient = ascii(payload, 0, 4) === 'Exif' ? readOrientation(payload) : readTiffOrientation(payload, 0)
      if (orient !== 1) return null
      i = end
      continue
    }
    if (type === 'XMP ' || type === 'C2PA' || type === 'JUMB') { i = end; continue }
    let chunk = b.subarray(i, end)
    if (type === 'VP8X') {
      chunk = chunk.slice()
      chunk[8] &= ~(0x08 | 0x04) // clear EXIF (0x08) and XMP (0x04) flags
    }
    parts.push(chunk)
    i = end
  }
  const body = concat(parts)
  const out = new Uint8Array(12 + body.length)
  out.set(b.subarray(0, 12))
  out.set(body, 12)
  const size = out.length - 8
  out[4] = size & 0xff; out[5] = (size >> 8) & 0xff; out[6] = (size >> 16) & 0xff; out[7] = (size >>> 24) & 0xff
  return { bytes: out, orientation: 1 }
}

import exifr from 'exifr/dist/full.esm.mjs'
import type { ExifSummary } from './exif-metadata'

type ExifTags = Record<string, unknown>

const parseOptions = {
  reviveValues: false,
  makerNote: false,
  userComment: false,
  ihdr: false,
  silentErrors: false,
}

const MAX_TEXT_LENGTH = 512
const MAX_ARRAY_VALUES = 32

function normalizeExifrInput(bytes: ArrayBuffer): ArrayBuffer {
  const view = new Uint8Array(bytes)
  // exifr 7.1.3 rejects modern iPhone HDR HEIF containers whose ftyp brand is
  // heix/hevc/hevx/mif1/msf1/miaf without 'heic'. Copy just the ftyp brand slot
  // as 'heic' so exifr reads the standard Exif box.
  if (view.byteLength >= 16 && view[4] === 0x66 && view[5] === 0x74 && view[6] === 0x79 && view[7] === 0x70) {
    const ftypSize = ((view[0] << 24) | (view[1] << 16) | (view[2] << 8) | view[3]) >>> 0
    if (ftypSize >= 16 && ftypSize <= view.byteLength && ftypSize <= 256) {
      const ascii = (o: number) => String.fromCharCode(view[o], view[o + 1], view[o + 2], view[o + 3])
      const brands: string[] = [ascii(8)]
      for (let off = 16; off + 4 <= ftypSize; off += 4) brands.push(ascii(off))
      const hasNative = brands.includes('heic') || brands.includes('avif') || brands.includes('avis')
      const isHeif = brands.some((b) => b === 'heix' || b === 'hevc' || b === 'hevx' || b === 'mif1' || b === 'msf1' || b === 'miaf')
      if (!hasNative && isHeif) {
        const copy = bytes.slice(0)
        const out = new Uint8Array(copy)
        out[8] = 0x68; out[9] = 0x65; out[10] = 0x69; out[11] = 0x63 // 'heic'
        return copy
      }
    }
  }
  return bytes
}

export async function parseExifSummary(bytes: ArrayBuffer): Promise<ExifSummary> {
  const normalized = normalizeExifrInput(bytes)
  const [parsed, gps] = await Promise.all([
    exifr.parse(normalized, parseOptions),
    exifr.gps(normalized).catch(() => undefined),
  ])
  const tags = isRecord(parsed) ? parsed : {}
  const make = firstText(tags, ['Make'])
  const model = firstText(tags, ['Model'])
  const width = firstNumber(tags, ['ExifImageWidth', 'ImageWidth', 'PixelXDimension'])
  const height = firstNumber(tags, ['ExifImageHeight', 'ImageHeight', 'PixelYDimension'])
  const latitude = finiteNumber(gps?.latitude) ?? coordinate(tags.GPSLatitude, tags.GPSLatitudeRef)
  const longitude = finiteNumber(gps?.longitude) ?? coordinate(tags.GPSLongitude, tags.GPSLongitudeRef)

  return {
    hasMetadata: Object.keys(tags).length > 0,
    captured: firstText(tags, ['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized']),
    modified: firstText(tags, ['ModifyDate']),
    camera: joinUnique(make, model),
    lens: firstText(tags, ['LensModel', 'LensInfo']),
    aperture: prefixedNumber(firstNumber(tags, ['FNumber']), 'f/'),
    exposure: exposureTime(firstNumber(tags, ['ExposureTime'])),
    iso: firstText(tags, ['ISO', 'ISOSpeedRatings', 'PhotographicSensitivity']),
    focalLength: suffixedNumber(firstNumber(tags, ['FocalLength']), ' mm'),
    dimensions: width !== undefined && height !== undefined
      ? `${formatNumber(width)} × ${formatNumber(height)}`
      : undefined,
    software: firstText(tags, ['Software', 'ProcessingSoftware']),
    author: firstText(tags, ['Artist', 'Creator']),
    copyright: firstText(tags, ['Copyright']),
    location: latitude !== undefined && longitude !== undefined
      ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
      : undefined,
  }
}

function isRecord(value: unknown): value is ExifTags {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function firstText(tags: ExifTags, keys: string[]): string | undefined {
  for (const key of keys) {
    const text = textValue(tags[key])
    if (text) return text
  }
  return undefined
}

function firstNumber(tags: ExifTags, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = finiteNumber(tags[key])
    if (value !== undefined) return value
  }
  return undefined
}

function textValue(value: unknown): string | undefined {
  if (typeof value === 'string') return cleanText(value)
  if (typeof value === 'number' && Number.isFinite(value)) return formatNumber(value)
  if (Array.isArray(value)) {
    const text = value.slice(0, MAX_ARRAY_VALUES).map(textValue).filter(Boolean).join(', ')
    return cleanText(text)
  }
  return undefined
}

function cleanText(value: string): string | undefined {
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  return cleaned ? [...cleaned].slice(0, MAX_TEXT_LENGTH).join('') : undefined
}

function finiteNumber(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(number) ? number : undefined
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)))
}

function prefixedNumber(value: number | undefined, prefix: string): string | undefined {
  return value === undefined ? undefined : `${prefix}${formatNumber(value)}`
}

function suffixedNumber(value: number | undefined, suffix: string): string | undefined {
  return value === undefined ? undefined : `${formatNumber(value)}${suffix}`
}

function exposureTime(value: number | undefined): string | undefined {
  if (value === undefined || value <= 0) return undefined
  if (value < 1) return `1/${Math.max(1, Math.round(1 / value))} s`
  return `${formatNumber(value)} s`
}

function joinUnique(...values: Array<string | undefined>): string | undefined {
  const unique = [...new Set(values.filter((value): value is string => Boolean(value)))]
  return unique.length ? cleanText(unique.join(' ')) : undefined
}

function coordinate(parts: unknown, reference: unknown): number | undefined {
  if (!Array.isArray(parts) || parts.length < 3) return undefined
  const degrees = finiteNumber(parts[0])
  const minutes = finiteNumber(parts[1])
  const seconds = finiteNumber(parts[2])
  if (degrees === undefined || minutes === undefined || seconds === undefined) return undefined
  const sign = reference === 'S' || reference === 'W' ? -1 : 1
  return sign * (degrees + minutes / 60 + seconds / 3600)
}

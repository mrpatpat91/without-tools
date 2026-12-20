import { Inflate } from 'fflate'

export function uniqueArchiveEntryNames(files: readonly Pick<File, 'name'>[]): string[] {
  const used = new Set<string>()
  return files.map(({ name }, index) => uniqueName(cleanPackName(name) || `datei-${index + 1}`, used))
}

export function safeArchiveDownloadNames(entries: readonly string[]): string[] {
  return safeArchiveBatchDownloadNames([entries])[0] ?? []
}

export function safeArchiveBatchDownloadNames(archives: readonly (readonly string[])[]): string[][] {
  const used = new Set<string>()
  let entryNumber = 0
  return archives.map((entries) => entries.map((entry) => {
    entryNumber += 1
    const cleaned = cleanExtractName(entry)
    return uniqueName(cleaned || `datei-${entryNumber}`, used)
  }))
}

export function isZipHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 4
    && bytes[0] === 0x50
    && bytes[1] === 0x4b
    && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06) || (bytes[2] === 0x07 && bytes[3] === 0x08))
}

export interface ZipSafetyLimits {
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
  maxCompressionRatio: number
}

export interface ZipArchiveSummary {
  entries: number
  totalCompressedBytes: number
  totalUncompressedBytes: number
}

export interface StoredZipExpectedEntry {
  name: string
  data: Uint8Array
}

export const DEFAULT_ZIP_SAFETY_LIMITS: ZipSafetyLimits = {
  maxEntries: 1_000,
  maxEntryBytes: 100 * 1024 * 1024,
  maxTotalBytes: 500 * 1024 * 1024,
  maxCompressionRatio: 200,
}

export class UnsafeZipError extends Error {
  constructor() {
    super('ZIP archive exceeds the safe local processing limits.')
    this.name = 'UnsafeZipError'
  }
}

/** Validates ZIP directory claims plus streamed payload size/CRC before a downstream parser runs. */
export function inspectZipArchive(
  bytes: Uint8Array,
  limits: ZipSafetyLimits = DEFAULT_ZIP_SAFETY_LIMITS,
): ZipArchiveSummary {
  if (!isZipHeader(bytes) || bytes.length < 22) throw new UnsafeZipError()
  const eocd = findEndOfCentralDirectory(bytes)
  if (eocd < 0) throw new UnsafeZipError()
  const disk = readUint16(bytes, eocd + 4)
  const directoryDisk = readUint16(bytes, eocd + 6)
  const entriesOnDisk = readUint16(bytes, eocd + 8)
  const entries = readUint16(bytes, eocd + 10)
  const directorySize = readUint32(bytes, eocd + 12)
  const directoryOffset = readUint32(bytes, eocd + 16)
  if (
    disk !== 0
    || directoryDisk !== 0
    || entriesOnDisk !== entries
    || entries === 0
    || entries === 0xffff
    || entries > limits.maxEntries
    || directorySize === 0xffffffff
    || directoryOffset === 0xffffffff
    || directoryOffset + directorySize !== eocd
  ) throw new UnsafeZipError()

  let cursor = directoryOffset
  let total = 0
  const localRanges: Array<{ start: number; end: number }> = []
  let totalCompressed = 0
  for (let index = 0; index < entries; index += 1) {
    if (cursor + 46 > eocd || readUint32(bytes, cursor) !== 0x02014b50) throw new UnsafeZipError()
    const flags = readUint16(bytes, cursor + 8)
    const method = readUint16(bytes, cursor + 10)
    const compressed = readUint32(bytes, cursor + 20)
    const uncompressed = readUint32(bytes, cursor + 24)
    const nameLength = readUint16(bytes, cursor + 28)
    const extraLength = readUint16(bytes, cursor + 30)
    const commentLength = readUint16(bytes, cursor + 32)
    const localOffset = readUint32(bytes, cursor + 42)
    const next = cursor + 46 + nameLength + extraLength + commentLength
    if (
      (flags & 0x2041) !== 0
      || (flags & 0x0008) !== 0
      || (method !== 0 && method !== 8)
      || compressed === 0xffffffff
      || uncompressed === 0xffffffff
      || localOffset === 0xffffffff
      || next > eocd
    ) throw new UnsafeZipError()
    const localNameLength = readUint16(bytes, localOffset + 26)
    const localExtraLength = readUint16(bytes, localOffset + 28)
    const localFlags = readUint16(bytes, localOffset + 6)
    const localMethod = readUint16(bytes, localOffset + 8)
    const localCRC = readUint32(bytes, localOffset + 14)
    const localCompressed = readUint32(bytes, localOffset + 18)
    const localUncompressed = readUint32(bytes, localOffset + 22)
    const centralCRC = readUint32(bytes, cursor + 16)
    const centralExtraOffset = cursor + 46 + nameLength
    const localExtraOffset = localOffset + 30 + localNameLength
    const localDataOffset = localOffset + 30 + localNameLength + localExtraLength
    const localEnd = localDataOffset + compressed
    if (
      localOffset + 30 > directoryOffset
      || readUint32(bytes, localOffset) !== 0x04034b50
      || localFlags !== flags
      || localMethod !== method
      || localNameLength !== nameLength
      || !hasOnlyBoundedZipExtras(bytes, centralExtraOffset, extraLength)
      || !hasOnlyBoundedZipExtras(bytes, localExtraOffset, localExtraLength)
      || localDataOffset > directoryOffset
      || !Number.isSafeInteger(localEnd)
      || localEnd > directoryOffset
      || localCRC !== centralCRC
      || localCompressed !== compressed
      || localUncompressed !== uncompressed
      || !equalByteRange(bytes, localOffset + 30, cursor + 46, nameLength)
    ) throw new UnsafeZipError()
    localRanges.push({ start: localOffset, end: localEnd })
    total += uncompressed
    totalCompressed += compressed
    const ratio = compressed === 0 ? (uncompressed === 0 ? 1 : Number.POSITIVE_INFINITY) : uncompressed / compressed
    if (
      !Number.isSafeInteger(total)
      || !Number.isSafeInteger(totalCompressed)
      || uncompressed > limits.maxEntryBytes
      || total > limits.maxTotalBytes
      || ratio > limits.maxCompressionRatio
    ) throw new UnsafeZipError()
    validateZipPayload(
      bytes.subarray(localDataOffset, localEnd),
      method,
      uncompressed,
      centralCRC,
    )
    cursor = next
  }
  if (cursor !== eocd) throw new UnsafeZipError()
  localRanges.sort((left, right) => left.start - right.start)
  for (let index = 1; index < localRanges.length; index += 1) {
    if (localRanges[index].start < localRanges[index - 1].end) throw new UnsafeZipError()
  }
  return { entries, totalCompressedBytes: totalCompressed, totalUncompressedBytes: total }
}

const CRC32_TABLE = new Uint32Array(256)
for (let index = 0; index < CRC32_TABLE.length; index += 1) {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  CRC32_TABLE[index] = value >>> 0
}

/** Verifies the payload rather than trusting duplicated ZIP header claims. Deflate
 * is fed in small chunks and output is only counted/hashed, never retained. A
 * lying stream can exceed its declared size by at most one bounded callback
 * before the archive is rejected. */
function validateZipPayload(
  compressed: Uint8Array,
  method: number,
  expectedBytes: number,
  expectedCRC: number,
): void {
  let actualBytes = 0
  let crc = 0xffffffff
  const consume = (chunk: Uint8Array): void => {
    actualBytes += chunk.byteLength
    if (!Number.isSafeInteger(actualBytes) || actualBytes > expectedBytes) throw new UnsafeZipError()
    for (let index = 0; index < chunk.length; index += 1) {
      crc = CRC32_TABLE[(crc ^ chunk[index]) & 0xff] ^ (crc >>> 8)
    }
  }

  try {
    if (method === 0) {
      consume(compressed)
    } else {
      let ended = false
      const inflater = new Inflate((chunk, final) => {
        consume(chunk)
        ended = final
      })
      const chunkBytes = 8 * 1024
      if (compressed.length === 0) inflater.push(compressed, true)
      for (let offset = 0; offset < compressed.length; offset += chunkBytes) {
        const end = Math.min(compressed.length, offset + chunkBytes)
        inflater.push(compressed.subarray(offset, end), end === compressed.length)
      }
      if (!ended) throw new UnsafeZipError()
    }
  } catch (error) {
    if (error instanceof UnsafeZipError) throw error
    throw new UnsafeZipError()
  }

  if (actualBytes !== expectedBytes || ((crc ^ 0xffffffff) >>> 0) !== expectedCRC) {
    throw new UnsafeZipError()
  }
}

/** ZIP64 can replace the already-checked 32-bit sizes after this preflight. This
 * product deliberately excludes ZIP64 and data-descriptor archives, so reject
 * the extra field anywhere and reject malformed framing rather than letting a
 * downstream parser reinterpret expansion claims after preflight. */
function hasOnlyBoundedZipExtras(bytes: Uint8Array, offset: number, length: number): boolean {
  if (offset < 0 || length < 0 || offset + length > bytes.length) return false
  const end = offset + length
  let cursor = offset
  while (cursor < end) {
    if (cursor + 4 > end) return false
    const identifier = readUint16(bytes, cursor)
    const dataLength = readUint16(bytes, cursor + 2)
    cursor += 4
    if (identifier === 0x0001 || dataLength < 0 || cursor + dataLength > end) return false
    cursor += dataLength
  }
  return cursor === end
}

/** Reopens a bounded STORE archive and proves names, payloads, local/central headers and CRCs. */
export function verifyStoredZipArchive(
  bytes: Uint8Array,
  expectedEntries: readonly StoredZipExpectedEntry[],
  limits: ZipSafetyLimits,
): ZipArchiveSummary {
  const summary = inspectZipArchive(bytes, limits)
  if (summary.entries !== expectedEntries.length) throw new UnsafeZipError()
  const eocd = findEndOfCentralDirectory(bytes)
  let cursor = readUint32(bytes, eocd + 16)
  const expectedNames = new Set<string>()
  for (const expected of expectedEntries) {
    if (!expected.name || expectedNames.has(expected.name)) throw new UnsafeZipError()
    expectedNames.add(expected.name)
    if (cursor + 46 > eocd || readUint32(bytes, cursor) !== 0x02014b50) throw new UnsafeZipError()
    const flags = readUint16(bytes, cursor + 8)
    const method = readUint16(bytes, cursor + 10)
    const crc = readUint32(bytes, cursor + 16)
    const compressed = readUint32(bytes, cursor + 20)
    const uncompressed = readUint32(bytes, cursor + 24)
    const nameLength = readUint16(bytes, cursor + 28)
    const extraLength = readUint16(bytes, cursor + 30)
    const commentLength = readUint16(bytes, cursor + 32)
    const localOffset = readUint32(bytes, cursor + 42)
    const centralName = decodeZipName(bytes, cursor + 46, nameLength)
    if (
      flags !== 0
      || method !== 0
      || centralName !== expected.name
      || compressed !== expected.data.byteLength
      || uncompressed !== expected.data.byteLength
      || localOffset + 30 > cursor
      || readUint32(bytes, localOffset) !== 0x04034b50
      || readUint16(bytes, localOffset + 6) !== flags
      || readUint16(bytes, localOffset + 8) !== method
      || readUint32(bytes, localOffset + 14) !== crc
      || readUint32(bytes, localOffset + 18) !== compressed
      || readUint32(bytes, localOffset + 22) !== uncompressed
    ) throw new UnsafeZipError()
    const localNameLength = readUint16(bytes, localOffset + 26)
    const localExtraLength = readUint16(bytes, localOffset + 28)
    if (decodeZipName(bytes, localOffset + 30, localNameLength) !== expected.name) throw new UnsafeZipError()
    const payloadStart = localOffset + 30 + localNameLength + localExtraLength
    const payloadEnd = payloadStart + compressed
    if (payloadEnd > cursor) throw new UnsafeZipError()
    const payload = bytes.subarray(payloadStart, payloadEnd)
    if (crc32(payload) !== crc || !equalBytes(payload, expected.data)) throw new UnsafeZipError()
    cursor += 46 + nameLength + extraLength + commentLength
  }
  if (cursor !== eocd) throw new UnsafeZipError()
  return summary
}

function cleanPackName(value: string): string {
  return value.replace(/[\\/]+/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim()
}

function cleanExtractName(value: string): string {
  const parts = value.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.' && part !== '..')
  return parts.join('__').replace(/[\u0000-\u001f\u007f]/g, '').trim()
}

function uniqueName(value: string, used: Set<string>): string {
  const key = value.toLocaleLowerCase('en-US')
  if (!used.has(key)) {
    used.add(key)
    return value
  }
  const match = /^(.*?)(\.[^.]+)?$/.exec(value)
  const base = match?.[1] || value
  const extension = match?.[2] || ''
  let number = 2
  while (used.has(`${base} (${number})${extension}`.toLocaleLowerCase('en-US'))) number += 1
  const result = `${base} (${number})${extension}`
  used.add(result.toLocaleLowerCase('en-US'))
  return result
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const minimum = Math.max(0, bytes.length - 22 - 0xffff)
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (readUint32(bytes, offset) !== 0x06054b50) continue
    if (offset + 22 + readUint16(bytes, offset + 20) === bytes.length) return offset
  }
  return -1
}

function readUint16(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.length) return -1
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUint32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) return -1
  return bytes[offset]
    + bytes[offset + 1] * 0x100
    + bytes[offset + 2] * 0x10000
    + bytes[offset + 3] * 0x1000000
}

function equalByteRange(bytes: Uint8Array, left: number, right: number, length: number): boolean {
  if (left < 0 || right < 0 || length < 0 || left + length > bytes.length || right + length > bytes.length) return false
  for (let index = 0; index < length; index += 1) if (bytes[left + index] !== bytes[right + index]) return false
  return true
}

function decodeZipName(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || length < 1 || offset + length > bytes.length) throw new UnsafeZipError()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset, offset + length))
  } catch {
    throw new UnsafeZipError()
  }
}

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff
  for (const byte of bytes) value = CRC32_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false
  for (let index = 0; index < left.byteLength; index += 1) if (left[index] !== right[index]) return false
  return true
}

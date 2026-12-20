import { describe, expect, it } from 'vitest'
import { deflateSync, zipSync } from 'fflate'
import {
  inspectZipArchive,
  isZipHeader,
  safeArchiveBatchDownloadNames,
  safeArchiveDownloadNames,
  uniqueArchiveEntryNames,
  verifyStoredZipArchive,
} from './zip-files'

describe('zip file names', () => {
  it('removes local paths and resolves duplicate packed names', () => {
    expect(uniqueArchiveEntryNames([
      { name: 'ordner/datei.txt' },
      { name: 'datei.txt' },
      { name: 'DATEI.TXT' },
    ] as File[])).toEqual(['ordner_datei.txt', 'datei.txt', 'DATEI (2).TXT'])
  })

  it('flattens unsafe archive paths and keeps every extracted file', () => {
    expect(safeArchiveDownloadNames([
      '../../secret.txt',
      'folder/secret.txt',
      'folder\\note.txt',
      '../folder/note.txt',
    ])).toEqual(['secret.txt', 'folder__secret.txt', 'folder__note.txt', 'folder__note (2).txt'])
    expect(safeArchiveDownloadNames(['datei-1', ''])).toEqual(['datei-1', 'datei-2'])
  })

  it('keeps every name across multiple archives and resolves collisions deterministically', () => {
    expect(safeArchiveBatchDownloadNames([
      ['folder/report.txt', 'photo.JPG', ''],
      ['folder\\report.txt', 'PHOTO.jpg', '', 'report.txt'],
      ['folder/report.txt'],
    ])).toEqual([
      ['folder__report.txt', 'photo.JPG', 'datei-3'],
      ['folder__report (2).txt', 'PHOTO (2).jpg', 'datei-6', 'report.txt'],
      ['folder__report (3).txt'],
    ])
  })

  it('does not cap the number of archives or colliding output names', () => {
    const names = safeArchiveBatchDownloadNames(Array.from({ length: 257 }, () => ['same.txt']))
    expect(names).toHaveLength(257)
    expect(names[0]).toEqual(['same.txt'])
    expect(names[256]).toEqual(['same (257).txt'])
  })
})

describe('zip header', () => {
  it('recognises regular, empty and spanning ZIP signatures', () => {
    expect(isZipHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(true)
    expect(isZipHeader(new Uint8Array([0x50, 0x4b, 0x05, 0x06]))).toBe(true)
    expect(isZipHeader(new Uint8Array([0x50, 0x4b, 0x07, 0x08]))).toBe(true)
    expect(isZipHeader(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]))).toBe(false)
  })

  it('rejects excessive expansion before decompression', () => {
    const safe = makeZipDirectory(10, 10)
    const bomb = makeZipDirectory(1, 10_000)
    expect(inspectZipArchive(safe, {
      maxEntries: 10,
      maxEntryBytes: 1_000,
      maxTotalBytes: 1_000,
      maxCompressionRatio: 200,
    })).toEqual({ entries: 1, totalCompressedBytes: 10, totalUncompressedBytes: 10 })
    expect(() => inspectZipArchive(bomb, {
      maxEntries: 10,
      maxEntryBytes: 20_000,
      maxTotalBytes: 20_000,
      maxCompressionRatio: 200,
    })).toThrow()
  })

  it('rejects a forged local-header expansion claim even when the central directory is safe', () => {
    const forged = makeZipDirectory(10, 100)
    write32(forged, 22, 65 * 1024 * 1024)
    expect(() => inspectZipArchive(forged, {
      maxEntries: 10,
      maxEntryBytes: 1_000,
      maxTotalBytes: 1_000,
      maxCompressionRatio: 200,
    })).toThrow()
  })

  it('rejects ZIP64 extra fields before a downstream parser can replace bounded sizes', () => {
    const zip64Size = new Uint8Array(12)
    write16(zip64Size, 0, 0x0001)
    write16(zip64Size, 2, 8)
    write32(zip64Size, 4, 5_000)
    write32(zip64Size, 8, 0)
    const limits = {
      maxEntries: 10,
      maxEntryBytes: 1_000,
      maxTotalBytes: 1_000,
      maxCompressionRatio: 200,
    }
    expect(() => inspectZipArchive(makeZipDirectory(10, 100, zip64Size), limits)).toThrow()
    expect(() => inspectZipArchive(makeZipDirectory(10, 100, new Uint8Array(), zip64Size), limits)).toThrow()
  })

  it('rejects deferred data-descriptor sizes before decompression', () => {
    const deferred = makeZipDirectory(10, 100, new Uint8Array(), new Uint8Array(), 0x0008)
    write32(deferred, 14, 0)
    write32(deferred, 18, 0)
    write32(deferred, 22, 0)
    expect(() => inspectZipArchive(deferred, {
      maxEntries: 10,
      maxEntryBytes: 1_000,
      maxTotalBytes: 1_000,
      maxCompressionRatio: 200,
    })).toThrow()
  })

  it('counts actual Deflate output and rejects identical lying local and central sizes', () => {
    const payload = new Uint8Array(5 * 1024 * 1024)
    const compressed = deflateSync(payload, { level: 9 })
    const declaredBytes = compressed.length
    const forged = makeZipPayload(compressed, 8, declaredBytes, crc32(payload))
    expect(() => inspectZipArchive(forged, {
      maxEntries: 10,
      maxEntryBytes: 100_000,
      maxTotalBytes: 100_000,
      maxCompressionRatio: 200,
    })).toThrow()
  })

  it('accepts a valid Deflate payload only when size and CRC match decoded bytes', () => {
    const payload = new TextEncoder().encode('bounded payload')
    const compressed = deflateSync(payload)
    expect(() => inspectZipArchive(makeZipPayload(
      compressed,
      8,
      payload.length,
      crc32(payload),
    ))).not.toThrow()
  })

  it('reopens STORE archives and proves local/central names, payloads and CRCs', () => {
    const first = new Uint8Array([1, 2, 3, 4])
    const second = new Uint8Array([9, 8, 7])
    const archive = zipSync({ 'one.png': first, 'two.png': second }, { level: 0 })
    const limits = { maxEntries: 2, maxEntryBytes: 4, maxTotalBytes: 7, maxCompressionRatio: 1 }
    expect(verifyStoredZipArchive(archive, [
      { name: 'one.png', data: first },
      { name: 'two.png', data: second },
    ], limits)).toEqual({ entries: 2, totalCompressedBytes: 7, totalUncompressedBytes: 7 })

    const corrupted = archive.slice()
    const firstPayload = 30 + 'one.png'.length
    corrupted[firstPayload] ^= 0xff
    expect(() => verifyStoredZipArchive(corrupted, [
      { name: 'one.png', data: first },
      { name: 'two.png', data: second },
    ], limits)).toThrow()
  })
})

function makeZipDirectory(
  compressed: number,
  uncompressed: number,
  centralExtra = new Uint8Array(),
  localExtra = centralExtra,
  flags = 0,
): Uint8Array {
  const name = new TextEncoder().encode('file.txt')
  const local = new Uint8Array(30 + name.length + localExtra.length + compressed)
  write32(local, 0, 0x04034b50)
  write16(local, 6, flags)
  write32(local, 18, compressed)
  write32(local, 22, uncompressed)
  write16(local, 26, name.length)
  write16(local, 28, localExtra.length)
  local.set(name, 30)
  local.set(localExtra, 30 + name.length)
  const storedPayload = local.subarray(30 + name.length + localExtra.length)
  const checksum = crc32(storedPayload)
  write32(local, 14, checksum)
  const central = new Uint8Array(46 + name.length + centralExtra.length)
  write32(central, 0, 0x02014b50)
  write16(central, 8, flags)
  write32(central, 20, compressed)
  write32(central, 24, uncompressed)
  write16(central, 28, name.length)
  write16(central, 30, centralExtra.length)
  write32(central, 16, checksum)
  central.set(name, 46)
  central.set(centralExtra, 46 + name.length)
  const result = new Uint8Array(local.length + central.length + 22)
  result.set(local)
  result.set(central, local.length)
  const eocd = local.length + central.length
  write32(result, eocd, 0x06054b50)
  write16(result, eocd + 8, 1)
  write16(result, eocd + 10, 1)
  write32(result, eocd + 12, central.length)
  write32(result, eocd + 16, local.length)
  return result
}

function makeZipPayload(
  payload: Uint8Array,
  method: number,
  uncompressed: number,
  checksum: number,
): Uint8Array {
  const name = new TextEncoder().encode('file.txt')
  const local = new Uint8Array(30 + name.length + payload.length)
  write32(local, 0, 0x04034b50)
  write16(local, 8, method)
  write32(local, 14, checksum)
  write32(local, 18, payload.length)
  write32(local, 22, uncompressed)
  write16(local, 26, name.length)
  local.set(name, 30)
  local.set(payload, 30 + name.length)
  const central = new Uint8Array(46 + name.length)
  write32(central, 0, 0x02014b50)
  write16(central, 10, method)
  write32(central, 16, checksum)
  write32(central, 20, payload.length)
  write32(central, 24, uncompressed)
  write16(central, 28, name.length)
  central.set(name, 46)
  const result = new Uint8Array(local.length + central.length + 22)
  result.set(local)
  result.set(central, local.length)
  const eocd = local.length + central.length
  write32(result, eocd, 0x06054b50)
  write16(result, eocd + 8, 1)
  write16(result, eocd + 10, 1)
  write32(result, eocd + 12, central.length)
  write32(result, eocd + 16, local.length)
  return result
}

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff
  for (const byte of bytes) {
    value = TEST_CRC32_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8)
  }
  return (value ^ 0xffffffff) >>> 0
}

const TEST_CRC32_TABLE = new Uint32Array(256)
for (let index = 0; index < TEST_CRC32_TABLE.length; index += 1) {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  TEST_CRC32_TABLE[index] = value >>> 0
}

function write16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
}

function write32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
  bytes[offset + 2] = (value >>> 16) & 0xff
  bytes[offset + 3] = (value >>> 24) & 0xff
}

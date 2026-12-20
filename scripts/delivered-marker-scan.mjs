import { open } from 'node:fs/promises'

const markers = [
  { bytes: Buffer.from('todo', 'ascii'), wordBounded: true },
  { bytes: Buffer.from('fixme', 'ascii'), wordBounded: true },
  { bytes: Buffer.from('vervollständigen', 'utf8'), wordBounded: false },
]
const chunkSize = 64 * 1024
const carryLength = Math.max(...markers.map(({ bytes }) => bytes.length)) + 1
const deliveredTextExtensions = new Set(['.css', '.html', '.js', '.json', '.mjs', '.svg', '.webmanifest', '.txt', '.md', '.xml', '.py'])

export function isDeliveredTextPath(path) {
  const match = /(?:\.[^./]+)$/u.exec(path)
  return deliveredTextExtensions.has(match?.[0].toLowerCase() ?? '')
}

function isAsciiWordByte(byte) {
  return (byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122) || byte === 95
}

function foldedEquals(bytes, offset, marker) {
  for (let index = 0; index < marker.length; index += 1) {
    let actual = bytes[offset + index]
    const expected = marker[index]
    if (actual >= 65 && actual <= 90) actual += 32
    const uppercaseUmlaut = expected === 0xa4 && actual === 0x84 && index > 0 && marker[index - 1] === 0xc3 && bytes[offset + index - 1] === 0xc3
    if (actual !== expected && !uppercaseUmlaut) return false
  }
  return true
}

function findMarker(bytes, final, previousCarryLength = 0) {
  for (const { bytes: marker, wordBounded } of markers) {
    const minimumOffset = previousCarryLength === 0 ? 0 : Math.max(0, previousCarryLength - marker.length)
    for (let offset = minimumOffset; offset + marker.length <= bytes.length; offset += 1) {
      if (!foldedEquals(bytes, offset, marker)) continue
      if (wordBounded) {
        const before = offset > 0 ? bytes[offset - 1] : undefined
        const after = offset + marker.length < bytes.length ? bytes[offset + marker.length] : undefined
        if (isAsciiWordByte(before) || isAsciiWordByte(after)) continue
        if (!final && after === undefined) continue
      }
      return marker.toString('utf8')
    }
  }
  return null
}

export function findForbiddenMarkerInChunks(chunks) {
  let carry = Buffer.alloc(0)
  for (let index = 0; index < chunks.length; index += 1) {
    const final = index === chunks.length - 1
    const previousCarryLength = carry.length
    const window = carry.length ? Buffer.concat([carry, chunks[index]]) : Buffer.from(chunks[index])
    const marker = findMarker(window, final, previousCarryLength)
    if (marker) return marker
    carry = Buffer.from(window.subarray(Math.max(0, window.length - carryLength)))
  }
  return null
}

export async function findForbiddenDeliveredMarker(path) {
  const handle = await open(path, 'r')
  const chunk = Buffer.allocUnsafe(chunkSize)
  let carry = Buffer.alloc(0)
  try {
    while (true) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
      if (bytesRead === 0) return findMarker(carry, true, carry.length)
      const current = Buffer.from(chunk.subarray(0, bytesRead))
      const previousCarryLength = carry.length
      const window = carry.length ? Buffer.concat([carry, current]) : current
      const marker = findMarker(window, false, previousCarryLength)
      if (marker) return marker
      carry = Buffer.from(window.subarray(Math.max(0, window.length - carryLength)))
    }
  } finally {
    await handle.close()
  }
}

import { describe, expect, it } from 'vitest'
import {
  MalformedWebmError,
  inspectWebmVideoPackets,
  stripWebmAudioLosslessly,
  webmVideoPacketsEqual,
} from './local-webm'

const ID = {
  block: 0xA1,
  blockGroup: 0xA0,
  cluster: 0x1F43B675,
  codecId: 0x86,
  docType: 0x4282,
  duration: 0x4489,
  ebml: 0x1A45DFA3,
  info: 0x1549A966,
  segment: 0x18538067,
  simpleBlock: 0xA3,
  timestamp: 0xE7,
  timestampScale: 0x2AD7B1,
  trackEntry: 0xAE,
  trackNumber: 0xD7,
  tracks: 0x1654AE6B,
  trackType: 0x83,
  video: 0xE0,
} as const

describe('first-party lossless WebM mute', () => {
  it('removes audio Tracks and Blocks while keeping every encoded video packet exactly equal', async () => {
    const source = fixture({
      videoPackets: [bytes(1, 2, 3, 4), bytes(9, 8, 7), entropy(70_000)],
      audioPackets: [bytes(21, 22), bytes(23, 24, 25)],
    })
    const result = await stripWebmAudioLosslessly(source)
    expect(result).not.toBeNull()
    expect(result).toMatchObject({ removedAudioTracks: 1, removedAudioBlocks: 2, videoBlocks: 3, videoPayloadBytes: 70_007 })
    expect(result!.blob.type).toBe('video/webm')
    expect(result!.blob.size).toBeLessThan(source.size)
    expect(await webmVideoPacketsEqual(source, result!.blob)).toBe(true)
    expect(await inspectWebmVideoPackets(result!.blob)).toMatchObject({ audioTracks: 0, audioBlocks: 0, videoBlocks: 3, videoPayloadBytes: 70_007 })

    const changed = fixture({ videoPackets: [bytes(1, 2, 3, 5), bytes(9, 8, 7), entropy(70_000)], audioPackets: [] })
    expect(await webmVideoPacketsEqual(source, changed)).toBe(false)
  })

  it('accepts MediaRecorder-style unknown-sized Segment and Clusters', async () => {
    const source = fixture({
      unknownSegment: true,
      unknownClusters: true,
      clusters: 2,
      videoPackets: [bytes(3, 1, 4), bytes(1, 5, 9)],
      audioPackets: [bytes(2, 6), bytes(5, 3)],
    })
    const result = await stripWebmAudioLosslessly(source)
    expect(result).not.toBeNull()
    expect(await webmVideoPacketsEqual(source, result!.blob)).toBe(true)
    expect(await inspectWebmVideoPackets(result!.blob)).toMatchObject({ audioTracks: 0, audioBlocks: 0, videoBlocks: 2 })
  })

  it('returns a byte-identical WebM result when the source is authoritatively trackless', async () => {
    const source = fixture({ videoPackets: [bytes(10, 11, 12)], audioPackets: [] })
    const result = await stripWebmAudioLosslessly(source)
    expect(result).not.toBeNull()
    expect(result!.removedAudioTracks).toBe(0)
    expect(result!.removedAudioBlocks).toBe(0)
    expect(new Uint8Array(await result!.blob.arrayBuffer())).toEqual(new Uint8Array(await source.arrayBuffer()))
  })

  it('uses the existing renderer fallback for non-WebM and valid features outside the narrow profile', async () => {
    expect(await stripWebmAudioLosslessly(blob(bytes(1, 2, 3), 'video/mp4'))).toBeNull()
    const subtitleTrack = fixture({ videoPackets: [bytes(1)], audioPackets: [bytes(2)], extraTrackType: 17 })
    expect(await stripWebmAudioLosslessly(subtitleTrack)).toBeNull()
    const lacedVideo = fixture({ videoPackets: [bytes(1, 2)], audioPackets: [bytes(3)], lacedVideo: true })
    expect(await stripWebmAudioLosslessly(lacedVideo)).toBeNull()
    const alternateOrdering = fixture({ videoPackets: [bytes(1, 2)], audioPackets: [bytes(3)], tracksBeforeInfo: true })
    expect(await stripWebmAudioLosslessly(alternateOrdering)).toBeNull()
  })

  it('falls back instead of retaining a Segment Duration that can be driven by a longer removed audio track', async () => {
    const longerAudio = fixture({
      infoDuration: 3_000,
      clusters: 3,
      videoPackets: [bytes(1, 2, 3)],
      audioPackets: [bytes(4), bytes(5), bytes(6)],
    })
    expect(await stripWebmAudioLosslessly(longerAudio)).toBeNull()
  })

  it('falls back for an unrecognized direct BlockGroup child instead of copying unknown semantics', async () => {
    const unsafeGroup = fixture({
      audioPackets: [bytes(4)],
      blockGroupUnknownChild: true,
      videoPackets: [bytes(1, 2, 3)],
    })
    expect(await stripWebmAudioLosslessly(unsafeGroup)).toBeNull()
  })

  it('fails closed when an unknown-sized Cluster has an ambiguous Segment-level boundary', async () => {
    const ambiguousBoundary = fixture({
      ambiguousUnknownClusterBoundary: true,
      audioPackets: [bytes(4)],
      unknownClusters: true,
      unknownSegment: true,
      videoPackets: [bytes(1, 2, 3)],
    })
    await expect(stripWebmAudioLosslessly(ambiguousBoundary)).rejects.toBeInstanceOf(MalformedWebmError)
  })

  it('fails closed for malformed WebM boundaries and undeclared block tracks', async () => {
    const truncated = fixture({ videoPackets: [bytes(1, 2, 3)], audioPackets: [bytes(4)] })
    await expect(stripWebmAudioLosslessly(truncated.slice(0, truncated.size - 1))).rejects.toBeInstanceOf(MalformedWebmError)
    const undeclared = fixture({ videoPackets: [bytes(1)], audioPackets: [], blockTrack: 7 })
    await expect(stripWebmAudioLosslessly(undeclared)).rejects.toThrow(/undeclared track/i)
  })

  it('honours cancellation before parsing and during exact packet comparison', async () => {
    const source = fixture({ videoPackets: [entropy(70_000)], audioPackets: [bytes(1)] })
    const already = new AbortController()
    already.abort()
    await expect(stripWebmAudioLosslessly(source, { signal: already.signal })).rejects.toMatchObject({ name: 'AbortError' })
    const result = await stripWebmAudioLosslessly(source)
    const comparing = new AbortController()
    comparing.abort()
    await expect(webmVideoPacketsEqual(source, result!.blob, comparing.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

interface FixtureOptions {
  ambiguousUnknownClusterBoundary?: boolean
  audioPackets: Uint8Array[]
  blockGroupUnknownChild?: boolean
  blockTrack?: number
  clusters?: number
  extraTrackType?: number
  infoDuration?: number
  lacedVideo?: boolean
  tracksBeforeInfo?: boolean
  unknownClusters?: boolean
  unknownSegment?: boolean
  videoPackets: Uint8Array[]
}

function fixture(options: FixtureOptions): Blob {
  const header = element(ID.ebml, [
    element(ID.docType, [new TextEncoder().encode('webm')]),
  ])
  const info = element(ID.info, [
    element(ID.timestampScale, [unsigned(1_000_000)]),
    ...(options.infoDuration === undefined ? [] : [element(ID.duration, [float64(options.infoDuration)])]),
  ])
  const entries = [track(1, 1, 'V_VP8')]
  if (options.audioPackets.length) entries.push(track(2, 2, 'A_OPUS'))
  if (options.extraTrackType) entries.push(track(3, options.extraTrackType, 'S_TEXT/WEBVTT'))
  const tracks = element(ID.tracks, entries)
  const clusterCount = options.clusters ?? 1
  const clusters: Uint8Array[] = []
  for (let clusterIndex = 0; clusterIndex < clusterCount; clusterIndex += 1) {
    const body = [element(ID.timestamp, [unsigned(clusterIndex * 1000)])]
    const video = options.videoPackets[clusterIndex] ?? (clusterIndex === 0 ? options.videoPackets[0] : undefined)
    if (video) body.push(options.blockGroupUnknownChild
      ? blockGroup(options.blockTrack ?? 1, video, options.lacedVideo ? 0x82 : 0x80, true)
      : simpleBlock(options.blockTrack ?? 1, video, options.lacedVideo ? 0x82 : 0x80))
    const audio = options.audioPackets[clusterIndex]
    if (audio) body.push(simpleBlock(2, audio, 0x80))
    if (options.ambiguousUnknownClusterBoundary) {
      body.push(element(ID.info, [element(ID.timestampScale, [unsigned(1_000_000)])]))
    }
    clusters.push(element(ID.cluster, body, options.unknownClusters))
  }
  // Put any packets beyond the requested cluster count into the last Cluster.
  if (options.videoPackets.length > clusterCount || options.audioPackets.length > clusterCount) {
    const lastBody = [element(ID.timestamp, [unsigned((clusterCount - 1) * 1000)])]
    for (let index = clusterCount - 1; index < options.videoPackets.length; index += 1) lastBody.push(simpleBlock(options.blockTrack ?? 1, options.videoPackets[index], options.lacedVideo ? 0x82 : 0x80))
    for (let index = clusterCount - 1; index < options.audioPackets.length; index += 1) lastBody.push(simpleBlock(2, options.audioPackets[index], 0x80))
    clusters[clusterCount - 1] = element(ID.cluster, lastBody, options.unknownClusters)
  }
  const segment = element(ID.segment, options.tracksBeforeInfo ? [tracks, info, ...clusters] : [info, tracks, ...clusters], options.unknownSegment)
  return new Blob([arrayBuffer(header), arrayBuffer(segment)], { type: 'video/webm' })
}

function track(number: number, type: number, codec: string): Uint8Array {
  return element(ID.trackEntry, [
    element(ID.trackNumber, [unsigned(number)]),
    element(ID.trackType, [unsigned(type)]),
    element(ID.codecId, [new TextEncoder().encode(codec)]),
  ])
}

function simpleBlock(trackNumber: number, packet: Uint8Array, flags: number): Uint8Array {
  if (trackNumber < 1 || trackNumber > 126) throw new RangeError('Fixture track number must fit one EBML VINT byte.')
  return element(ID.simpleBlock, [bytes(0x80 | trackNumber, 0, 0, flags), packet])
}

function blockGroup(trackNumber: number, packet: Uint8Array, flags: number, unknownChild: boolean): Uint8Array {
  const block = element(ID.block, [blockPayload(trackNumber, packet, flags)])
  return element(ID.blockGroup, unknownChild ? [block, element(ID.video, [bytes(1)])] : [block])
}

function blockPayload(trackNumber: number, packet: Uint8Array, flags: number): Uint8Array {
  if (trackNumber < 1 || trackNumber > 126) throw new RangeError('Fixture track number must fit one EBML VINT byte.')
  return join(bytes(0x80 | trackNumber, 0, 0, flags), packet)
}

function element(id: number, body: Uint8Array[], unknown = false): Uint8Array {
  const payload = join(...body)
  return join(encodeId(id), unknown ? bytes(0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF) : encodeSize(payload.byteLength), payload)
}

function encodeId(id: number): Uint8Array {
  const length = id > 0xFF_FFFF ? 4 : id > 0xFFFF ? 3 : id > 0xFF ? 2 : 1
  const output = new Uint8Array(length)
  for (let index = length - 1, value = id; index >= 0; index -= 1) {
    output[index] = value & 255
    value >>>= 8
  }
  return output
}

function encodeSize(size: number): Uint8Array {
  for (let length = 1; length <= 8; length += 1) {
    if (BigInt(size) > (1n << BigInt(length * 7)) - 2n) continue
    let value = BigInt(size) | (1n << BigInt(length * 7))
    const output = new Uint8Array(length)
    for (let index = length - 1; index >= 0; index -= 1) {
      output[index] = Number(value & 255n)
      value >>= 8n
    }
    return output
  }
  throw new RangeError('Fixture size is too large.')
}

function unsigned(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid fixture unsigned integer.')
  const output: number[] = []
  do {
    output.unshift(value & 255)
    value = Math.floor(value / 256)
  } while (value > 0)
  return new Uint8Array(output)
}

function float64(value: number): Uint8Array {
  const output = new Uint8Array(8)
  new DataView(output.buffer).setFloat64(0, value)
  return output
}

function join(...parts: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.byteLength
  }
  return output
}

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array(values)
}

function blob(value: Uint8Array, type: string): Blob {
  return new Blob([arrayBuffer(value)], { type })
}

function arrayBuffer(value: Uint8Array): ArrayBuffer {
  return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer
}

function entropy(length: number): Uint8Array {
  const output = new Uint8Array(length)
  let state = 0x1234_5678
  for (let index = 0; index < length; index += 1) {
    state = (state * 1664525 + 1013904223) >>> 0
    output[index] = state & 255
  }
  return output
}

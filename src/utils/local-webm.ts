import {
  LOCAL_VIDEO_MAX_FRAMES,
  LOCAL_VIDEO_MAX_INPUT_BYTES,
  LOCAL_VIDEO_MAX_OUTPUT_BYTES,
} from './local-media-policy'

/**
 * First-party, deliberately narrow WebM parser/remuxer.
 *
 * The productive path never decodes or encodes a video frame. It rebuilds
 * only the EBML container hierarchy and keeps each accepted video Block byte
 * range as a Blob slice of the selected source. Unsupported, but otherwise
 * valid, WebM structures return `null` so the existing browser renderer can
 * remain the fallback. A structurally malformed WebM fails closed instead.
 */

export interface LosslessWebmMuteOptions {
  signal?: AbortSignal
  onProgress?: (progress: number, videoBlocks: number) => void
}

export interface LosslessWebmMuteResult {
  blob: Blob
  videoTrackNumber: number
  videoBlocks: number
  videoPayloadBytes: number
  removedAudioTracks: number
  removedAudioBlocks: number
}

export interface WebmVideoPacketSummary {
  videoTrackNumber: number
  videoBlocks: number
  videoPayloadBytes: number
  audioTracks: number
  audioBlocks: number
  unknownClusters: number
  unknownSegment: boolean
}

export class MalformedWebmError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MalformedWebmError'
  }
}

class UnsupportedWebmError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsupportedWebmError'
  }
}

interface ElementHeader {
  id: number
  start: number
  dataOffset: number
  dataSize: number | null
  end: number | null
}

interface BuiltElement {
  blob: Blob
  bytes: number
}

interface TrackLayout {
  audioTrackNumbers: Set<number>
  tracksElement: BuiltElement
  videoTrackNumber: number
}

interface ScanState {
  audioBlocks: number
  audioTrackNumbers: Set<number>
  buildOutput: boolean
  clusters: number
  infoHasDuration: boolean
  unknownClusters: number
  packetRanges: PacketRange[]
  onProgress?: (progress: number, videoBlocks: number) => void
  outputTopLevel: Blob[]
  outputTopLevelBytes: number
  signal?: AbortSignal
  videoBlocks: number
  videoPayloadBytes: number
  videoTrackNumber: number
  unknownSegment: boolean
}

interface ScanResult {
  audioBlocks: number
  audioTracks: number
  blob?: Blob
  packetRanges: PacketRange[]
  videoBlocks: number
  videoPayloadBytes: number
  videoTrackNumber: number
  unknownClusters: number
  unknownSegment: boolean
}

interface PacketRange {
  offset: number
  size: number
}

const ID = {
  attachments: 0x1941A469,
  block: 0xA1,
  blockAdditions: 0x75A1,
  blockDuration: 0x9B,
  blockGroup: 0xA0,
  chapters: 0x1043A770,
  cluster: 0x1F43B675,
  crc32: 0xBF,
  cues: 0x1C53BB6B,
  docType: 0x4282,
  docTypeReadVersion: 0x4285,
  duration: 0x4489,
  ebml: 0x1A45DFA3,
  ebmlMaxIdLength: 0x42F2,
  ebmlMaxSizeLength: 0x42F3,
  encryptedBlock: 0xAF,
  codecState: 0xA4,
  discardPadding: 0x75A2,
  info: 0x1549A966,
  position: 0xA7,
  prevSize: 0xAB,
  referenceBlock: 0xFB,
  referencePriority: 0xFA,
  seekHead: 0x114D9B74,
  segment: 0x18538067,
  silentTracks: 0x5854,
  slices: 0x8E,
  simpleBlock: 0xA3,
  tags: 0x1254C367,
  timestamp: 0xE7,
  trackEntry: 0xAE,
  trackNumber: 0xD7,
  trackOperation: 0xE2,
  trackOverlay: 0x6FAB,
  tracks: 0x1654AE6B,
  trackType: 0x83,
  void: 0xEC,
} as const

const SEGMENT_CHILD_IDS = new Set<number>([
  ID.attachments,
  ID.chapters,
  ID.cluster,
  ID.cues,
  ID.info,
  ID.seekHead,
  ID.tags,
  ID.tracks,
])
const DROPPED_SEGMENT_CHILD_IDS = new Set<number>([
  ID.attachments,
  ID.chapters,
  ID.crc32,
  ID.cues,
  ID.seekHead,
  ID.tags,
  ID.void,
])
const MAX_EBML_ELEMENTS = 150_000
const MAX_CLUSTERS = 10_000
const MAX_METADATA_BYTES = 1024 * 1024
const READ_WINDOW_BYTES = 64 * 1024
const SAFE_BLOCK_GROUP_CHILD_IDS = new Set<number>([
  ID.block,
  ID.blockAdditions,
  ID.blockDuration,
  ID.codecState,
  ID.crc32,
  ID.discardPadding,
  ID.referenceBlock,
  ID.referencePriority,
  ID.slices,
  ID.void,
])

/**
 * Removes all audio tracks from a bounded, ordinary WebM file without
 * re-encoding video. Returns `null` for a non-WebM source or a valid WebM
 * feature outside this intentionally small profile.
 */
export async function stripWebmAudioLosslessly(source: Blob, options: LosslessWebmMuteOptions = {}): Promise<LosslessWebmMuteResult | null> {
  if (!Number.isSafeInteger(source.size) || source.size < 1 || source.size > LOCAL_VIDEO_MAX_INPUT_BYTES) return null
  throwIfAborted(options.signal)
  const reader = new BlobWindowReader(source, options.signal)
  if (!await reader.startsWithEbml()) return null
  try {
    const scanned = await scanWebm(reader, {
      buildOutput: true,
      onProgress: options.onProgress,
      signal: options.signal,
    })
    if (!scanned.blob) throw new MalformedWebmError('The WebM remuxer produced no result.')
    return {
      blob: scanned.blob,
      videoTrackNumber: scanned.videoTrackNumber,
      videoBlocks: scanned.videoBlocks,
      videoPayloadBytes: scanned.videoPayloadBytes,
      removedAudioTracks: scanned.audioTracks,
      removedAudioBlocks: scanned.audioBlocks,
    }
  } catch (error) {
    if (error instanceof UnsupportedWebmError) return null
    throw error
  }
}

/** Bounded structural inspection used by tests and result verification. */
export async function inspectWebmVideoPackets(source: Blob, signal?: AbortSignal): Promise<WebmVideoPacketSummary> {
  if (!Number.isSafeInteger(source.size) || source.size < 1 || source.size > LOCAL_VIDEO_MAX_INPUT_BYTES) {
    throw new RangeError('WebM inspection input exceeds the local video envelope.')
  }
  const reader = new BlobWindowReader(source, signal)
  if (!await reader.startsWithEbml()) throw new MalformedWebmError('The selected file is not an EBML document.')
  const scanned = await scanWebm(reader, { buildOutput: false, signal })
  return {
    videoTrackNumber: scanned.videoTrackNumber,
    videoBlocks: scanned.videoBlocks,
    videoPayloadBytes: scanned.videoPayloadBytes,
    audioTracks: scanned.audioTracks,
    audioBlocks: scanned.audioBlocks,
    unknownClusters: scanned.unknownClusters,
    unknownSegment: scanned.unknownSegment,
  }
}

/**
 * Compares every encoded video packet byte-for-byte in bounded windows.
 * Unlike a checksum this is an exact identity test, while still avoiding one
 * contiguous allocation for a potentially large compressed video stream.
 */
export async function webmVideoPacketsEqual(left: Blob, right: Blob, signal?: AbortSignal): Promise<boolean> {
  if (left.size > LOCAL_VIDEO_MAX_INPUT_BYTES || right.size > LOCAL_VIDEO_MAX_INPUT_BYTES) {
    throw new RangeError('WebM comparison input exceeds the local video envelope.')
  }
  const leftReader = new BlobWindowReader(left, signal)
  const rightReader = new BlobWindowReader(right, signal)
  const [leftScan, rightScan] = await Promise.all([
    scanWebm(leftReader, { buildOutput: false, signal }),
    scanWebm(rightReader, { buildOutput: false, signal }),
  ])
  if (leftScan.videoBlocks !== rightScan.videoBlocks || leftScan.videoPayloadBytes !== rightScan.videoPayloadBytes) return false
  for (let index = 0; index < leftScan.packetRanges.length; index += 1) {
    const leftPacket = leftScan.packetRanges[index]
    const rightPacket = rightScan.packetRanges[index]
    if (!rightPacket || leftPacket.size !== rightPacket.size) return false
    let compared = 0
    while (compared < leftPacket.size) {
      throwIfAborted(signal)
      const length = Math.min(READ_WINDOW_BYTES, leftPacket.size - compared)
      const [leftBytes, rightBytes] = await Promise.all([
        leftReader.bytes(leftPacket.offset + compared, length),
        rightReader.bytes(rightPacket.offset + compared, length),
      ])
      for (let byte = 0; byte < length; byte += 1) if (leftBytes[byte] !== rightBytes[byte]) return false
      compared += length
    }
  }
  return true
}

async function scanWebm(
  reader: BlobWindowReader,
  options: Pick<ScanState, 'buildOutput' | 'onProgress' | 'signal'>,
): Promise<ScanResult> {
  let elements = 0
  const countElement = (): void => {
    elements += 1
    if (elements > MAX_EBML_ELEMENTS) throw new UnsupportedWebmError('WebM contains too many EBML elements for the local remux envelope.')
    if ((elements & 255) === 0) throwIfAborted(options.signal)
  }

  const ebml = await reader.element(0, reader.size)
  countElement()
  if (ebml.id !== ID.ebml) throw new MalformedWebmError('The WebM EBML header is missing.')
  if (ebml.end === null || ebml.dataSize === null) throw new MalformedWebmError('The WebM EBML header must have a finite size.')
  if (ebml.end > MAX_METADATA_BYTES) throw new UnsupportedWebmError('The WebM EBML header exceeds the local metadata envelope.')
  await validateEbmlHeader(reader, ebml, countElement)

  const segment = await reader.element(ebml.end, reader.size)
  countElement()
  if (segment.id !== ID.segment) throw new UnsupportedWebmError('This EBML document does not use the supported WebM Segment layout.')
  const segmentEnd = segment.end ?? reader.size
  if (segmentEnd !== reader.size) throw new UnsupportedWebmError('A linked or trailing WebM document is outside the local remux profile.')

  const state: ScanState = {
    audioBlocks: 0,
    audioTrackNumbers: new Set(),
    buildOutput: options.buildOutput,
    clusters: 0,
    infoHasDuration: false,
    unknownClusters: 0,
    packetRanges: [],
    onProgress: options.onProgress,
    outputTopLevel: [],
    outputTopLevelBytes: 0,
    signal: options.signal,
    videoBlocks: 0,
    videoPayloadBytes: 0,
    videoTrackNumber: 0,
    unknownSegment: segment.end === null,
  }
  let cursor = segment.dataOffset
  let infoSeen = false
  let tracksSeen = false
  while (cursor < segmentEnd) {
    const child = await reader.element(cursor, segmentEnd)
    countElement()
    if (child.id === ID.info) {
      if (infoSeen) throw new MalformedWebmError('WebM Info must not be duplicated.')
      if (tracksSeen || state.clusters) throw new UnsupportedWebmError('WebM Info after Tracks or Clusters is outside the local remux profile.')
      requireFiniteMetadata(child, 'Info')
      state.infoHasDuration = await infoHasDuration(reader, child, countElement)
      infoSeen = true
      if (state.buildOutput) retainTopLevel(state, reader.slice(child.start, requireEnd(child)))
      cursor = requireEnd(child)
      continue
    }
    if (child.id === ID.tracks) {
      if (tracksSeen) throw new MalformedWebmError('WebM Tracks must not be duplicated.')
      if (!infoSeen || state.clusters) throw new UnsupportedWebmError('WebM Tracks before Info or after Clusters are outside the local remux profile.')
      const layout = await parseTracks(reader, child, countElement)
      tracksSeen = true
      state.videoTrackNumber = layout.videoTrackNumber
      state.audioTrackNumbers = layout.audioTrackNumbers
      if (state.buildOutput) retainTopLevel(state, layout.tracksElement.blob)
      cursor = requireEnd(child)
      continue
    }
    if (child.id === ID.cluster) {
      if (!infoSeen || !tracksSeen) throw new UnsupportedWebmError('WebM Clusters before Info/Tracks are outside the local remux profile.')
      state.clusters += 1
      if (child.end === null) state.unknownClusters += 1
      if (state.clusters > MAX_CLUSTERS) throw new UnsupportedWebmError('WebM contains too many Clusters for the local remux envelope.')
      const transformed = await parseCluster(reader, child, segmentEnd, state, countElement)
      if (state.buildOutput && transformed.built) retainTopLevel(state, transformed.built.blob)
      cursor = transformed.end
      options.onProgress?.(Math.min(.99, cursor / reader.size), state.videoBlocks)
      continue
    }
    if (DROPPED_SEGMENT_CHILD_IDS.has(child.id)) {
      if (child.end === null) throw new UnsupportedWebmError('An unknown-sized WebM metadata element is outside the local remux profile.')
      cursor = child.end
      continue
    }
    throw new UnsupportedWebmError('This WebM contains an unsupported Segment element.')
  }

  if (!infoSeen || !tracksSeen || state.clusters < 1 || state.videoBlocks < 1) {
    throw new MalformedWebmError('The WebM is missing required video container elements.')
  }
  let output: Blob | undefined
  if (state.buildOutput) {
    const noOp = state.audioTrackNumbers.size === 0
    if (!noOp && state.infoHasDuration) {
      // Segment Duration describes the longest retained or removed track. It
      // cannot be rewritten from an unlaced SimpleBlock's last timestamp
      // without guessing that frame's duration, so this case uses the
      // existing decoded renderer rather than publishing a stale audio tail.
      throw new UnsupportedWebmError('WebM Segment Duration cannot be retained safely after removing audio.')
    }
    const segmentElement = noOp ? undefined : buildElement(ID.segment, state.outputTopLevel, state.outputTopLevelBytes)
    const ebmlBlob = reader.slice(ebml.start, ebml.end)
    const outputBytes = noOp ? reader.size : ebmlBlob.size + (segmentElement?.bytes ?? 0)
    if (outputBytes < 1 || outputBytes > LOCAL_VIDEO_MAX_OUTPUT_BYTES) {
      throw new UnsupportedWebmError('The lossless WebM result exceeds the local output envelope.')
    }
    output = noOp
      ? new Blob([reader.slice(0, reader.size)], { type: 'video/webm' })
      : new Blob([ebmlBlob, segmentElement!.blob], { type: 'video/webm' })
    if (output.size !== outputBytes) throw new MalformedWebmError('The browser did not assemble the expected WebM byte length.')
    options.onProgress?.(1, state.videoBlocks)
  }
  return {
    audioBlocks: state.audioBlocks,
    audioTracks: state.audioTrackNumbers.size,
    blob: output,
    packetRanges: state.packetRanges,
    videoBlocks: state.videoBlocks,
    videoPayloadBytes: state.videoPayloadBytes,
    videoTrackNumber: state.videoTrackNumber,
    unknownClusters: state.unknownClusters,
    unknownSegment: state.unknownSegment,
  }
}

async function validateEbmlHeader(reader: BlobWindowReader, header: ElementHeader, countElement: () => void): Promise<void> {
  let cursor = header.dataOffset
  let docType: string | undefined
  while (cursor < requireEnd(header)) {
    const child = await reader.element(cursor, requireEnd(header))
    countElement()
    if (child.end === null || child.dataSize === null) throw new MalformedWebmError('The EBML header contains an unknown-sized value.')
    if (child.id === ID.docType) {
      if (docType !== undefined) throw new MalformedWebmError('The EBML DocType is duplicated.')
      docType = await reader.ascii(child, 16)
    } else if (child.id === ID.ebmlMaxIdLength && await reader.unsigned(child) > 4) {
      throw new UnsupportedWebmError('The WebM uses EBML IDs longer than four bytes.')
    } else if (child.id === ID.ebmlMaxSizeLength && await reader.unsigned(child) > 8) {
      throw new UnsupportedWebmError('The WebM uses EBML sizes longer than eight bytes.')
    } else if (child.id === ID.docTypeReadVersion && await reader.unsigned(child) > 4) {
      throw new UnsupportedWebmError('The WebM DocType read version is outside the local remux profile.')
    }
    cursor = child.end
  }
  if (cursor !== requireEnd(header) || docType === undefined) throw new MalformedWebmError('The EBML header is incomplete.')
  if (docType !== 'webm') throw new UnsupportedWebmError('Only the WebM DocType uses the lossless mute path.')
}

async function infoHasDuration(reader: BlobWindowReader, info: ElementHeader, countElement: () => void): Promise<boolean> {
  let cursor = info.dataOffset
  let durationSeen = false
  while (cursor < requireEnd(info)) {
    const child = await reader.element(cursor, requireEnd(info))
    countElement()
    if (child.end === null || child.dataSize === null) {
      throw new UnsupportedWebmError('Unknown-sized Info data is outside the local remux profile.')
    }
    if (child.id === ID.duration) {
      if (durationSeen) throw new MalformedWebmError('WebM Info Duration is duplicated.')
      durationSeen = true
    }
    cursor = child.end
  }
  if (cursor !== requireEnd(info)) throw new MalformedWebmError('WebM Info did not end at its declared boundary.')
  return durationSeen
}

async function parseTracks(reader: BlobWindowReader, tracks: ElementHeader, countElement: () => void): Promise<TrackLayout> {
  requireFiniteMetadata(tracks, 'Tracks')
  let cursor = tracks.dataOffset
  const entries: Array<{ blob: Blob, number: number, type: number }> = []
  const numbers = new Set<number>()
  while (cursor < requireEnd(tracks)) {
    const child = await reader.element(cursor, requireEnd(tracks))
    countElement()
    if (child.id === ID.void || child.id === ID.crc32) {
      if (child.end === null) throw new UnsupportedWebmError('Unknown-sized Tracks metadata is outside the local remux profile.')
      cursor = child.end
      continue
    }
    if (child.id !== ID.trackEntry || child.end === null || child.dataSize === null) {
      throw new UnsupportedWebmError('This WebM Tracks layout is outside the local remux profile.')
    }
    if (child.dataSize > MAX_METADATA_BYTES) throw new UnsupportedWebmError('A WebM TrackEntry exceeds the local metadata envelope.')
    let entryCursor = child.dataOffset
    let trackNumber: number | undefined
    let trackType: number | undefined
    while (entryCursor < child.end) {
      const field = await reader.element(entryCursor, child.end)
      countElement()
      if (field.end === null || field.dataSize === null) throw new UnsupportedWebmError('Unknown-sized TrackEntry data is outside the local remux profile.')
      if (field.id === ID.trackNumber) {
        if (trackNumber !== undefined) throw new MalformedWebmError('A WebM TrackNumber is duplicated.')
        trackNumber = await reader.unsigned(field)
      } else if (field.id === ID.trackType) {
        if (trackType !== undefined) throw new MalformedWebmError('A WebM TrackType is duplicated.')
        trackType = await reader.unsigned(field)
      } else if (field.id === ID.trackOperation || field.id === ID.trackOverlay) {
        throw new UnsupportedWebmError('Dependent WebM tracks are outside the lossless mute profile.')
      }
      entryCursor = field.end
    }
    if (!trackNumber || !trackType) throw new MalformedWebmError('A WebM TrackEntry is missing TrackNumber or TrackType.')
    if (numbers.has(trackNumber)) throw new MalformedWebmError('WebM TrackNumbers must be unique.')
    numbers.add(trackNumber)
    entries.push({ blob: reader.slice(child.start, child.end), number: trackNumber, type: trackType })
    cursor = child.end
  }
  const video = entries.filter(({ type }) => type === 1)
  const audio = entries.filter(({ type }) => type === 2)
  if (video.length !== 1 || entries.some(({ type }) => type !== 1 && type !== 2)) {
    throw new UnsupportedWebmError('Lossless WebM mute requires exactly one video track and only optional audio tracks.')
  }
  const videoEntry = video[0]
  const tracksElement = buildElement(ID.tracks, [videoEntry.blob], videoEntry.blob.size)
  return {
    audioTrackNumbers: new Set(audio.map(({ number }) => number)),
    tracksElement,
    videoTrackNumber: videoEntry.number,
  }
}

async function parseCluster(
  reader: BlobWindowReader,
  cluster: ElementHeader,
  segmentEnd: number,
  state: ScanState,
  countElement: () => void,
): Promise<{ built?: BuiltElement, end: number }> {
  let cursor = cluster.dataOffset
  const finiteEnd = cluster.end
  const boundary = finiteEnd ?? segmentEnd
  const retained: Blob[] = []
  let retainedBytes = 0
  let timestampSeen = false
  let retainedVideoBlocks = 0

  while (cursor < boundary) {
    const child = await reader.element(cursor, boundary)
    if (finiteEnd === null && SEGMENT_CHILD_IDS.has(child.id)) break
    countElement()
    if (child.end === null || child.dataSize === null) {
      throw new UnsupportedWebmError('Nested unknown-sized Cluster data is outside the local remux profile.')
    }
    if (child.id === ID.timestamp) {
      if (timestampSeen) throw new MalformedWebmError('A WebM Cluster Timestamp is duplicated.')
      await reader.unsigned(child)
      timestampSeen = true
      if (state.buildOutput) {
        const part = reader.slice(child.start, child.end)
        retained.push(part)
        retainedBytes += part.size
      }
    } else if (child.id === ID.simpleBlock) {
      const block = await inspectBlock(reader, child)
      if (block.trackNumber === state.videoTrackNumber) {
        await retainVideoBlock(reader, child, block, state)
        retainedVideoBlocks += 1
        if (state.buildOutput) {
          const part = reader.slice(child.start, child.end)
          retained.push(part)
          retainedBytes += part.size
        }
      } else if (state.audioTrackNumbers.has(block.trackNumber)) {
        state.audioBlocks += 1
      } else throw new MalformedWebmError('A WebM Block references an undeclared track.')
    } else if (child.id === ID.blockGroup) {
      const block = await blockGroupBlock(reader, child, countElement)
      const inspected = await inspectBlock(reader, block)
      if (inspected.trackNumber === state.videoTrackNumber) {
        await retainVideoBlock(reader, block, inspected, state)
        retainedVideoBlocks += 1
        if (state.buildOutput) {
          const part = reader.slice(child.start, child.end)
          retained.push(part)
          retainedBytes += part.size
        }
      } else if (state.audioTrackNumbers.has(inspected.trackNumber)) {
        state.audioBlocks += 1
      } else throw new MalformedWebmError('A WebM BlockGroup references an undeclared track.')
    } else if (child.id === ID.encryptedBlock) {
      throw new UnsupportedWebmError('Encrypted WebM Blocks are outside the lossless mute profile.')
    } else if (child.id === ID.position || child.id === ID.prevSize || child.id === ID.silentTracks || child.id === ID.void || child.id === ID.crc32) {
      // Position, PrevSize and CRC become stale when Cluster sizes change;
      // SilentTracks can refer to the removed audio tracks. All are optional.
    } else {
      throw new UnsupportedWebmError('This WebM Cluster layout is outside the local remux profile.')
    }
    cursor = child.end
  }
  if (!timestampSeen) throw new MalformedWebmError('A WebM Cluster is missing its Timestamp.')
  if (finiteEnd !== null && cursor !== finiteEnd) throw new MalformedWebmError('A finite WebM Cluster did not end at its declared boundary.')
  if (finiteEnd === null && cursor === cluster.dataOffset) throw new MalformedWebmError('An unknown-sized WebM Cluster is empty.')

  const end = finiteEnd ?? cursor
  const built = state.buildOutput && retainedVideoBlocks > 0
    ? buildElement(ID.cluster, retained, retainedBytes)
    : undefined
  return { built, end }
}

async function blockGroupBlock(reader: BlobWindowReader, group: ElementHeader, countElement: () => void): Promise<ElementHeader> {
  if (group.end === null || group.dataSize === null) throw new UnsupportedWebmError('Unknown-sized BlockGroups are outside the local remux profile.')
  let cursor = group.dataOffset
  let block: ElementHeader | undefined
  while (cursor < group.end) {
    const child = await reader.element(cursor, group.end)
    countElement()
    if (child.end === null || child.dataSize === null) throw new UnsupportedWebmError('Unknown-sized BlockGroup data is outside the local remux profile.')
    if (child.id === ID.block) {
      if (block) throw new MalformedWebmError('A WebM BlockGroup contains more than one Block.')
      block = child
    } else if (!SAFE_BLOCK_GROUP_CHILD_IDS.has(child.id)) {
      throw new UnsupportedWebmError('This WebM BlockGroup layout is outside the lossless mute profile.')
    }
    cursor = child.end
  }
  if (!block) throw new MalformedWebmError('A WebM BlockGroup is missing its Block.')
  return block
}

async function inspectBlock(reader: BlobWindowReader, block: ElementHeader): Promise<{ packetOffset: number, packetSize: number, trackNumber: number }> {
  if (block.dataSize === null || block.end === null || block.dataSize < 5) throw new MalformedWebmError('A WebM Block is truncated.')
  const track = await reader.dataVint(block.dataOffset, block.end)
  if (track.unknown || track.value < 1) throw new MalformedWebmError('A WebM Block has an invalid track number.')
  const flagsOffset = block.dataOffset + track.length + 2
  if (flagsOffset >= block.end) throw new MalformedWebmError('A WebM Block header is truncated.')
  const flags = (await reader.bytes(flagsOffset, 1))[0]
  const packetOffset = flagsOffset + 1
  const packetSize = block.end - packetOffset
  if (packetSize < 1) throw new MalformedWebmError('A WebM Block contains no encoded packet.')
  if ((flags & 0x06) !== 0 && track.value > 0) {
    // Audio lacing can be discarded without interpretation. Video lacing is
    // rejected by retainVideoBlock, where its packet boundaries would matter.
  }
  return { packetOffset, packetSize, trackNumber: track.value }
}

async function retainVideoBlock(
  reader: BlobWindowReader,
  block: ElementHeader,
  inspected: { packetOffset: number, packetSize: number },
  state: ScanState,
): Promise<void> {
  const track = await reader.dataVint(block.dataOffset, requireEnd(block))
  const flagsOffset = block.dataOffset + track.length + 2
  const flags = (await reader.bytes(flagsOffset, 1))[0]
  if ((flags & 0x06) !== 0) throw new UnsupportedWebmError('Laced video Blocks are outside the lossless mute profile.')
  state.videoBlocks += 1
  if (state.videoBlocks > LOCAL_VIDEO_MAX_FRAMES) throw new UnsupportedWebmError('WebM video packet count exceeds the local frame envelope.')
  state.videoPayloadBytes = safeAdd(state.videoPayloadBytes, inspected.packetSize, 'video packet byte count')
  state.packetRanges.push({ offset: inspected.packetOffset, size: inspected.packetSize })
}

function retainTopLevel(state: ScanState, blob: Blob): void {
  state.outputTopLevelBytes = safeAdd(state.outputTopLevelBytes, blob.size, 'WebM output byte count')
  if (state.outputTopLevelBytes > LOCAL_VIDEO_MAX_OUTPUT_BYTES) {
    throw new UnsupportedWebmError('The lossless WebM result exceeds the local output envelope.')
  }
  state.outputTopLevel.push(blob)
}

function requireFiniteMetadata(element: ElementHeader, name: string): void {
  if (element.end === null || element.dataSize === null) throw new UnsupportedWebmError(`Unknown-sized WebM ${name} is outside the local remux profile.`)
  if (element.dataSize > MAX_METADATA_BYTES) throw new UnsupportedWebmError(`WebM ${name} exceeds the local metadata envelope.`)
}

function requireEnd(element: ElementHeader): number {
  if (element.end === null) throw new MalformedWebmError('A finite EBML element boundary was required.')
  return element.end
}

function buildElement(id: number, body: BlobPart[], bodyBytes: number): BuiltElement {
  if (!Number.isSafeInteger(bodyBytes) || bodyBytes < 0) throw new MalformedWebmError('Invalid EBML body byte length.')
  const header = concatBytes(encodeId(id), encodeSize(bodyBytes))
  const bytes = safeAdd(header.byteLength, bodyBytes, 'EBML element byte count')
  const blob = new Blob([header.buffer as ArrayBuffer, ...body])
  if (blob.size !== bytes) throw new MalformedWebmError('The browser did not assemble an expected EBML element length.')
  return { blob, bytes }
}

function encodeId(id: number): Uint8Array {
  if (!Number.isSafeInteger(id) || id < 0x80 || id > 0xFFFF_FFFF) throw new RangeError('Invalid EBML element ID.')
  const length = id > 0xFF_FFFF ? 4 : id > 0xFFFF ? 3 : id > 0xFF ? 2 : 1
  const output = new Uint8Array(length)
  let value = id
  for (let index = length - 1; index >= 0; index -= 1) {
    output[index] = value % 256
    value = Math.floor(value / 256)
  }
  return output
}

function encodeSize(size: number): Uint8Array {
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError('Invalid EBML element size.')
  const value = BigInt(size)
  for (let length = 1; length <= 8; length += 1) {
    const maximumKnown = (1n << BigInt(length * 7)) - 2n
    if (value > maximumKnown) continue
    let encoded = value | (1n << BigInt(length * 7))
    const output = new Uint8Array(length)
    for (let index = length - 1; index >= 0; index -= 1) {
      output[index] = Number(encoded & 0xFFn)
      encoded >>= 8n
    }
    return output
  }
  throw new RangeError('EBML element size exceeds eight bytes.')
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const bytes = parts.reduce((sum, part) => safeAdd(sum, part.byteLength, 'byte array length'), 0)
  const output = new Uint8Array(bytes)
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.byteLength
  }
  return output
}

function safeAdd(left: number, right: number, label: string): number {
  const sum = left + right
  if (!Number.isSafeInteger(sum) || sum < 0) throw new MalformedWebmError(`${label} cannot be represented safely.`)
  return sum
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('The local WebM operation was cancelled.', 'AbortError')
}

class BlobWindowReader {
  readonly size: number
  private readonly signal?: AbortSignal
  private readonly source: Blob
  private window = new Uint8Array()
  private windowOffset = -1

  constructor(source: Blob, signal?: AbortSignal) {
    this.source = source
    this.signal = signal
    this.size = source.size
  }

  slice(start: number, end: number): Blob {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > this.size) {
      throw new MalformedWebmError('Invalid WebM source slice.')
    }
    return this.source.slice(start, end)
  }

  async startsWithEbml(): Promise<boolean> {
    if (this.size < 4) return false
    const prefix = await this.bytes(0, 4)
    return prefix[0] === 0x1A && prefix[1] === 0x45 && prefix[2] === 0xDF && prefix[3] === 0xA3
  }

  async element(offset: number, boundary: number): Promise<ElementHeader> {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(boundary) || offset < 0 || boundary > this.size || offset >= boundary) {
      throw new MalformedWebmError('Invalid EBML element boundary.')
    }
    const id = await this.idVint(offset, boundary)
    const sizeOffset = offset + id.length
    const size = await this.dataVint(sizeOffset, boundary)
    const dataOffset = sizeOffset + size.length
    const end = size.unknown ? null : safeAdd(dataOffset, size.value, 'EBML element boundary')
    if (end !== null && end > boundary) throw new MalformedWebmError('An EBML element exceeds its parent boundary.')
    return { id: id.value, start: offset, dataOffset, dataSize: size.unknown ? null : size.value, end }
  }

  async dataVint(offset: number, boundary: number): Promise<{ length: number, unknown: boolean, value: number }> {
    const first = (await this.bytesWithin(offset, 1, boundary))[0]
    let marker = 0x80
    let length = 1
    while (length <= 8 && (first & marker) === 0) {
      marker >>= 1
      length += 1
    }
    if (length > 8 || marker === 0) throw new MalformedWebmError('Invalid EBML variable-length integer.')
    const raw = await this.bytesWithin(offset, length, boundary)
    let value = BigInt(first & (marker - 1))
    for (let index = 1; index < raw.length; index += 1) value = value << 8n | BigInt(raw[index])
    const unknown = value === (1n << BigInt(length * 7)) - 1n
    if (!unknown && value > BigInt(Number.MAX_SAFE_INTEGER)) throw new UnsupportedWebmError('An EBML value exceeds the safe integer envelope.')
    return { length, unknown, value: unknown ? 0 : Number(value) }
  }

  async bytes(offset: number, length: number): Promise<Uint8Array> {
    return this.bytesWithin(offset, length, this.size)
  }

  async unsigned(element: ElementHeader): Promise<number> {
    if (element.dataSize === null || element.end === null || element.dataSize < 1 || element.dataSize > 8) {
      throw new MalformedWebmError('Invalid EBML unsigned integer.')
    }
    const bytes = await this.bytes(element.dataOffset, element.dataSize)
    let value = 0n
    for (const byte of bytes) value = value << 8n | BigInt(byte)
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new UnsupportedWebmError('An EBML integer exceeds the safe integer envelope.')
    return Number(value)
  }

  async ascii(element: ElementHeader, maximumBytes: number): Promise<string> {
    if (element.dataSize === null || element.end === null || element.dataSize < 1 || element.dataSize > maximumBytes) {
      throw new MalformedWebmError('Invalid bounded EBML string.')
    }
    const bytes = await this.bytes(element.dataOffset, element.dataSize)
    if (bytes.some((byte) => byte < 0x20 || byte > 0x7E)) throw new MalformedWebmError('Invalid EBML ASCII string.')
    return String.fromCharCode(...bytes)
  }

  private async idVint(offset: number, boundary: number): Promise<{ length: number, value: number }> {
    const first = (await this.bytesWithin(offset, 1, boundary))[0]
    let marker = 0x80
    let length = 1
    while (length <= 4 && (first & marker) === 0) {
      marker >>= 1
      length += 1
    }
    if (length > 4 || marker === 0) throw new MalformedWebmError('Invalid or oversized EBML element ID.')
    const bytes = await this.bytesWithin(offset, length, boundary)
    let value = 0
    for (const byte of bytes) value = value * 256 + byte
    if (!Number.isSafeInteger(value)) throw new MalformedWebmError('Invalid EBML element ID.')
    return { length, value }
  }

  private async bytesWithin(offset: number, length: number, boundary: number): Promise<Uint8Array> {
    throwIfAborted(this.signal)
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length < 1 || offset < 0 || boundary > this.size
      || offset >= boundary || length > boundary - offset) {
      throw new MalformedWebmError('The EBML document is truncated.')
    }
    if (offset >= this.windowOffset && offset + length <= this.windowOffset + this.window.byteLength) {
      return this.window.subarray(offset - this.windowOffset, offset - this.windowOffset + length)
    }
    const windowEnd = Math.min(this.size, Math.max(offset + length, offset + READ_WINDOW_BYTES))
    this.windowOffset = offset
    this.window = new Uint8Array(await this.source.slice(offset, windowEnd).arrayBuffer())
    throwIfAborted(this.signal)
    if (this.window.byteLength < length) throw new MalformedWebmError('The EBML document is truncated.')
    return this.window.subarray(0, length)
  }
}

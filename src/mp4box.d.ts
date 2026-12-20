declare module 'mp4box' {
  export interface Mp4BoxTrackInfo {
    id: number
    codec: string
    timescale: number
    duration: number
    nb_samples: number
    matrix?: ArrayLike<number>
    track_width?: number
    track_height?: number
    video?: { width: number, height: number }
    audio?: { sample_rate: number, channel_count: number, sample_size?: number }
  }

  export interface Mp4BoxInfo {
    duration: number
    timescale: number
    isFragmented?: boolean
    tracks: Mp4BoxTrackInfo[]
    videoTracks: Mp4BoxTrackInfo[]
    audioTracks: Mp4BoxTrackInfo[]
    otherTracks?: Mp4BoxTrackInfo[]
  }

  export interface Mp4BoxSample {
    number: number
    track_id: number
    timescale: number
    data: Uint8Array
    size: number
    duration: number
    cts: number
    dts: number
    is_sync: boolean
  }

  export interface Mp4BoxBuffer extends ArrayBuffer {
    fileStart: number
  }

  export interface Mp4BoxFile {
    onReady?: (info: Mp4BoxInfo) => void
    onError?: (error: string) => void
    onSamples?: (trackId: number, user: unknown, samples: Mp4BoxSample[]) => void
    appendBuffer(buffer: Mp4BoxBuffer): number
    flush(): void
    start(): void
    stop(): void
    setExtractionOptions(trackId: number, user?: unknown, options?: { nbSamples?: number, rapAlignement?: boolean }): void
    releaseUsedSamples(trackId: number, sampleNumber: number): void
    getTrackById(trackId: number): unknown
  }

  export interface DataStreamInstance {
    buffer: ArrayBuffer
  }

  export const DataStream: {
    new(buffer?: ArrayBuffer, byteOffset?: number, endianness?: boolean): DataStreamInstance
    BIG_ENDIAN: boolean
  }

  export function createFile(keepMdatData?: boolean): Mp4BoxFile
}

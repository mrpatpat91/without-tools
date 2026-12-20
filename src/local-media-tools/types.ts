import type { ToolContext } from '../types'
import type { LocalAudioMetadata, LocalVideoMetadata } from '../utils/local-media-policy'
import type { VerifyVideoOptions } from '../utils/local-media'

export type LocalMediaReplacementId =
  | 'videocompress'
  | 'videoconvert'
  | 'videoaudio'
  | 'videotrim'
  | 'videogif'
  | 'videomute'
  | 'videosocial'
  | 'audioprocess'

export interface VideoToolCopy {
  choose: string
  formats: string
  loading: string
  loadFailed: string
  process: string
  processing: string
  cancel: string
  cancelled: string
  ready: string
  failed: string
  unsupported: string
  localNote: string
  frames: string
}

export interface VideoToolRunContext {
  root: HTMLElement
  video: HTMLVideoElement
  file: File
  metadata: LocalVideoMetadata
  signal: AbortSignal
  english: boolean
  onProgress: (progress: number, observedFrames: number) => void
}

export interface VideoToolOutput {
  blob: Blob
  name: string
  description: string
  verification: LocalMediaOutputVerification
}

export type LocalMediaOutputVerification =
  | { kind: 'video', options: VerifyVideoOptions }
  | { kind: 'video-lossless', width: number, height: number, expectedDuration: number, durationTolerance?: number }
  | { kind: 'gif', width: number, height: number, frames: number, duration: number }

export interface VideoSourceLoadedHandle {
  file: File
  video: HTMLVideoElement
  signal: AbortSignal
}

export interface AudioSourceLoadedHandle {
  file: File
  audio: HTMLAudioElement
  signal: AbortSignal
}

export interface BoundedVideoToolDefinition {
  id: LocalMediaReplacementId
  /** Static browser prerequisite checked before a local source is accepted. */
  capability?: () => { supported: boolean, reason?: string }
  controls: (prefix: string, english: boolean) => string
  initializeControls?: (root: HTMLElement, prefix: string, context: ToolContext, invalidate: () => void) => void
  onSourceLoaded?: (root: HTMLElement, prefix: string, metadata: LocalVideoMetadata, invalidate: () => void, handle?: VideoSourceLoadedHandle) => void
  /** Keeps Process disabled while source-specific controls are invalid. */
  canRun?: (root: HTMLElement, prefix: string, metadata: LocalVideoMetadata, file: File) => boolean
  /** Optional precise source/control validation shown while Process is disabled. */
  validationError?: (root: HTMLElement, prefix: string, metadata: LocalVideoMetadata, file: File, english: boolean) => string | undefined
  run: (context: VideoToolRunContext) => Promise<VideoToolOutput>
}

export interface AudioToolCopy {
  choose: string
  formats: string
  loading: string
  loadFailed: string
  process: string
  processing: string
  cancel: string
  cancelled: string
  ready: string
  failed: string
  unsupported: string
  localNote: string
}

export interface AudioToolRunContext {
  root: HTMLElement
  audio: HTMLAudioElement
  file: File
  signal: AbortSignal
  english: boolean
  onProgress: (progress: number) => void
}

export interface AudioToolOutput {
  blob: Blob
  name: string
  description: string
  expectedDuration: number
  format?: 'wav' | 'm4a'
  channels?: number
  sampleRate?: number
}

export interface BoundedAudioToolDefinition {
  id: Extract<LocalMediaReplacementId, 'audioprocess'>
  capability?: () => { supported: boolean, reason?: string }
  controls: (prefix: string, english: boolean) => string
  initializeControls?: (root: HTMLElement, prefix: string, context: ToolContext, invalidate: () => void) => void
  onSourceLoaded?: (root: HTMLElement, prefix: string, metadata: LocalAudioMetadata, invalidate: () => void, handle?: AudioSourceLoadedHandle) => void
  canRun?: (root: HTMLElement, prefix: string, metadata: LocalAudioMetadata) => boolean
  validationError?: (root: HTMLElement, prefix: string, metadata: LocalAudioMetadata, english: boolean) => string | undefined
  run: (context: AudioToolRunContext) => Promise<AudioToolOutput>
}

export interface VideoAudioToolRunContext {
  root: HTMLElement
  video: HTMLVideoElement
  file: File
  metadata: LocalVideoMetadata
  signal: AbortSignal
  english: boolean
  onProgress: (progress: number) => void
}

export interface BoundedVideoAudioToolDefinition {
  id: Extract<LocalMediaReplacementId, 'videoaudio'>
  capability?: () => { supported: boolean, reason?: string }
  controls: (prefix: string, english: boolean) => string
  initializeControls?: (root: HTMLElement, prefix: string, context: ToolContext, invalidate: () => void) => void
  onSourceLoaded?: (root: HTMLElement, prefix: string, metadata: LocalVideoMetadata, invalidate: () => void, handle?: VideoSourceLoadedHandle) => void
  canRun?: (root: HTMLElement, prefix: string, metadata: LocalVideoMetadata, file: File) => boolean
  validationError?: (root: HTMLElement, prefix: string, metadata: LocalVideoMetadata, file: File, english: boolean) => string | undefined
  run: (context: VideoAudioToolRunContext) => Promise<AudioToolOutput>
}

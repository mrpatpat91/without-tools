import {
  LOCAL_AUDIO_MAX_OUTPUT_BYTES,
  LOCAL_GIF_MAX_OUTPUT_BYTES,
  LOCAL_VIDEO_MAX_OUTPUT_BYTES,
  LOCAL_VIDEO_TIMESLICE_MS,
  assertLocalAudioMetadata,
  assertLocalVideoOutputSize,
  assertLocalVideoMetadata,
  assertStableLocalVideoGeometry,
  chooseVideoRecorderFormat,
  nextObservedFrameCount,
  wouldExceedOutputBytes,
  type LocalAudioMetadata,
  type LocalVideoGeometry,
  type LocalVideoMetadata,
} from './local-media-policy'

export class LocalMediaCapabilityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalMediaCapabilityError'
  }
}

export interface LoadedLocalMedia<
  T extends HTMLMediaElement = HTMLMediaElement,
  M = T extends HTMLVideoElement ? LocalVideoMetadata : LocalAudioMetadata,
> {
  element: T
  metadata: M
  dispose: () => void
}

export interface LocalVideoRenderOptions {
  start: number
  end: number
  outputWidth: number
  outputHeight: number
  /** Source audio is retained only when the browser exposes a live source track. */
  includeAudio: boolean
  /** A conversion request is strict; an unavailable requested container never silently changes it. */
  preferredExtension?: '.mp4' | '.webm'
  videoBitsPerSecond?: number
  audioBitsPerSecond?: number
  draw?: (context: CanvasRenderingContext2D, video: HTMLVideoElement, width: number, height: number) => void
  signal?: AbortSignal
  onProgress?: (progress: number, observedFrames: number) => void
}

export interface LocalVideoRenderResult {
  blob: Blob
  mime: string
  extension: '.mp4' | '.webm'
  width: number
  height: number
  duration: number
  observedFrames: number
  /** Whether the browser exposed a source audio track before recording. */
  sourceAudioPresent: boolean
  includesAudio: boolean
}

export interface VerifyVideoOptions {
  width: number
  height: number
  expectedDuration: number
  /** A packet-preserving remux may retain source dimensions above the re-encoder output envelope. */
  allowSourceDimensions?: boolean
  /** Recording timestamps are real-time; a short muxer tail is tolerated, a wrong range is not. */
  durationTolerance?: number
  audio: boolean
  signal?: AbortSignal
}

export interface LocalWavOptions {
  start: number
  end: number
  normalize: boolean
  /** Video→audio uses this to reject a source that exposes no audio track. */
  requireAudioTrack?: boolean
  signal?: AbortSignal
  onProgress?: (progress: number) => void
}

export interface LocalWavResult {
  blob: Blob
  duration: number
  channels: number
  sampleRate: number
  samples: number
  normalized: boolean
}

export type LocalSourceAudioEvidence = 'present' | 'absent' | 'unknown'

type VideoFrameCallbackElement = HTMLVideoElement & {
  captureStream?: () => MediaStream
}

interface CanvasCaptureTrack extends MediaStreamTrack {
  requestFrame?: () => void
}

type CaptureCanvas = HTMLCanvasElement & {
  captureStream?: (frameRate?: number) => MediaStream
}

interface MediaRecorderConstructor {
  isTypeSupported?: (mimeType: string) => boolean
}

interface AudioContextConstructor {
  new(options?: AudioContextOptions): AudioContext
  readonly prototype: AudioContext
}

const MEDIA_EVENT_TIMEOUT_MS = 15_000
const OUTPUT_DURATION_TOLERANCE_SECONDS = .75
export const LOCAL_MEDIA_STALL_TIMEOUT_MS = 4_000
export const LOCAL_AUDIO_TRACK_PROBE_TIMEOUT_MS = 1_000
export const WAV_HEADER_BYTES = 44
export const LOCAL_MEDIA_ACTION_TIMEOUT_MS = 10_000
/** A recorder that never emits its final stop event must not retain streams. */
export const LOCAL_RECORDER_STOP_TIMEOUT_MS = 4_000
const LOCAL_WAV_TIME_TOLERANCE_SECONDS = .02
const LOCAL_WAV_CALLBACK_TOLERANCE_SECONDS = .1

export function localVideoCapabilities(): { supported: boolean, reason?: string } {
  const canvas = document.createElement('canvas') as CaptureCanvas
  const video = document.createElement('video') as VideoFrameCallbackElement
  if (!canvas.captureStream) return { supported: false, reason: 'Canvas capture is not available in this browser.' }
  if (!video.requestVideoFrameCallback) return { supported: false, reason: 'Decoded video-frame callbacks are not available in this browser.' }
  if (!video.captureStream) return { supported: false, reason: 'Local video track capture is not available in this browser.' }
  if (typeof MediaRecorder === 'undefined') return { supported: false, reason: 'Local video recording is not available in this browser.' }
  return { supported: true }
}

export function localAudioCapabilities(): { supported: boolean, reason?: string } {
  const constructor = audioContextConstructor()
  if (!constructor) return { supported: false, reason: 'Local audio decoding is not available in this browser.' }
  // Do not allocate or wake an AudioContext just to paint a mounted tool UI.
  // Context construction happens only after the user presses Process.
  return typeof constructor.prototype.createScriptProcessor === 'function'
    ? { supported: true }
    : { supported: false, reason: 'Streaming PCM capture is not available in this browser.' }
}

/** Video→WAV additionally needs captureStream() to prove source-track presence. */
export function localVideoAudioCapabilities(): { supported: boolean, reason?: string } {
  const audio = localAudioCapabilities()
  if (!audio.supported) return audio
  // The extractor intentionally decodes the selected video container through
  // an audio-only element, so its capability gate must test that exact path.
  const element = document.createElement('audio') as VideoFrameCallbackElement
  if (!element.captureStream) return { supported: false, reason: 'This browser cannot establish a local container audio track safely.' }
  return { supported: true }
}

/**
 * A source file remains an object URL. Its bytes are decoded by the browser
 * incrementally; this deliberately does not call File.arrayBuffer().
 */
export async function loadLocalVideo(file: File, host: HTMLElement, maxInputBytes: number, signal?: AbortSignal): Promise<LoadedLocalMedia<HTMLVideoElement, LocalVideoMetadata>> {
  const video = document.createElement('video') as VideoFrameCallbackElement
  video.preload = 'metadata'
  video.playsInline = true
  video.muted = true
  video.controls = true
  video.className = 'local-media-preview'
  return loadLocalElement(file, host, video, maxInputBytes, signal, (element) => {
    const metadata = { duration: element.duration, width: element.videoWidth, height: element.videoHeight }
    assertLocalVideoMetadata(metadata)
    return metadata
  })
}

export async function loadLocalAudio(file: File, host: HTMLElement, maxInputBytes: number, signal?: AbortSignal): Promise<LoadedLocalMedia<HTMLAudioElement, LocalAudioMetadata>> {
  const audio = document.createElement('audio')
  audio.preload = 'metadata'
  audio.controls = true
  audio.className = 'local-media-preview'
  return loadLocalElement(file, host, audio, maxInputBytes, signal, (element) => {
    // Audio buffers are PCM Float32 while decoding; this estimate is enforced
    // before the processing graph is allowed to retain any PCM sample blocks.
    const channels = 2
    const sampleRate = 48_000
    const decodedBytes = Math.ceil(element.duration * channels * sampleRate * 4)
    const metadata = { duration: element.duration, channels, sampleRate, decodedBytes }
    assertLocalAudioMetadata(metadata)
    return metadata
  })
}

export async function renderLocalVideo(video: HTMLVideoElement, options: LocalVideoRenderOptions): Promise<LocalVideoRenderResult> {
  const capability = localVideoCapabilities()
  if (!capability.supported) throw new LocalMediaCapabilityError(capability.reason ?? 'Local video processing is unavailable.')
  validateVideoRenderOptions(video, options)
  throwIfAborted(options.signal)
  // A fresh hidden element avoids sharing decoder and AudioContext state with
  // the editable preview. In particular, repeated runs never try to attach a
  // MediaElementAudioSourceNode to the same element twice.
  const processing = await cloneLocalVideoForProcessing(video, options.signal)
  const input = processing.element
  let canvas: CaptureCanvas | null = null
  let canvasStream: MediaStream | null = null
  let sourceStream: MediaStream | null = null
  let audioTracks: MediaStreamTrack[] = []
  let outputStream: MediaStream | null = null
  try {
    validateVideoRenderOptions(input, options)
    const captureCanvas = document.createElement('canvas') as CaptureCanvas
    canvas = captureCanvas
    captureCanvas.width = options.outputWidth
    captureCanvas.height = options.outputHeight
    const context = captureCanvas.getContext('2d', { alpha: false })
    if (!context) throw new LocalMediaCapabilityError('The browser could not create a local video canvas.')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'

    canvasStream = captureCanvas.captureStream?.(0) ?? null
    const canvasTrack = canvasStream?.getVideoTracks()[0] as CanvasCaptureTrack | undefined
    if (!canvasStream || !canvasTrack?.requestFrame) {
      stopTracks(canvasStream)
      throw new LocalMediaCapabilityError('This browser cannot capture individual decoded video frames safely.')
    }

    let sourceAudioPresent = false
    if (options.includeAudio) {
      sourceStream = input.captureStream?.() ?? null
      if (!sourceStream) {
        stopTracks(canvasStream)
        throw new LocalMediaCapabilityError('This browser cannot expose a source audio track for local video processing.')
      }
      // Media capture tracks are often populated only after the element has
      // begun playback. Warm it briefly with volume zero, then seek back to
      // the exact range start before recording. The captured media remains
      // pre-volume; the browser smoke verifies non-silent output separately.
      await seekMedia(input, options.start, options.signal)
      await awaitLocalMediaAction(() => input.play(), options.signal)
      await waitForAudioTracks(sourceStream, options.signal)
      input.pause()
      await seekMedia(input, options.start, options.signal)
      const sourceAudioEvidence = observeLocalSourceAudioEvidence(input)
      const capturedAudioTracks = sourceStream.getAudioTracks()
      // Chromium does not consistently expose HTMLMediaElement.audioTracks.
      // A positive decoded-audio counter proves even a silent track exists,
      // but a zero/delayed counter never proves absence. Without a captured
      // track or authoritative inventory, preservation fails closed.
      try {
        sourceAudioPresent = resolveLocalSourceAudioCapture(sourceAudioEvidence, capturedAudioTracks.length)
      } catch (error) {
        stopTracks(canvasStream)
        stopTracks(sourceStream)
        throw error
      }
      audioTracks = capturedAudioTracks.map((track) => track.clone())
    }
    outputStream = new MediaStream([canvasTrack, ...audioTracks])
    const supports = (mime: string): boolean => Boolean((MediaRecorder as unknown as MediaRecorderConstructor).isTypeSupported?.(mime))
    const format = chooseVideoRecorderFormat(supports, { audio: audioTracks.length > 0, preferredExtension: options.preferredExtension })
    if (!format || (options.preferredExtension && format.extension !== options.preferredExtension)) {
      closeVideoStreams(canvasStream, sourceStream, audioTracks, outputStream)
      throw new LocalMediaCapabilityError('The requested local output container is not available in this browser.')
    }

    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(outputStream, recorderOptions(format.mime, options))
    } catch {
      closeVideoStreams(canvasStream, sourceStream, audioTracks, outputStream)
      throw new LocalMediaCapabilityError('The browser rejected the requested local recorder configuration.')
    }
    const chunks: Blob[] = []
    let chunkBytes = 0
    let observedFrames = 0
    let callbackHandle: number | undefined
    let monitor: ReturnType<typeof setInterval> | undefined
    let stopFinalizationTimer: ReturnType<typeof setTimeout> | undefined
    let stopping = false
    let finalized = false
    let failure: unknown | undefined
    let lastFrameAt = performance.now()
    let recorderStarted = false
    let lastOutputMediaTime = Number.NEGATIVE_INFINITY
    const sourceGeometry: LocalVideoGeometry = { width: input.videoWidth, height: input.videoHeight }
    let decodedGeometry: LocalVideoGeometry | undefined
    const validateFrameGeometry = (frame?: Pick<VideoFrameCallbackMetadata, 'width' | 'height'>): void => {
      const currentElementGeometry = { width: input.videoWidth, height: input.videoHeight }
      assertStableLocalVideoGeometry(sourceGeometry, currentElementGeometry)
      if (!frame) return
      decodedGeometry = assertLocalVideoCallbackGeometry(sourceGeometry, currentElementGeometry, decodedGeometry, frame)
    }
    let settle: ((value: Blob) => void) | undefined
    let reject: ((reason: unknown) => void) | undefined
    const done = new Promise<Blob>((resolve, rejectPromise) => { settle = resolve; reject = rejectPromise })
    // A stalled browser play() can delay the awaited consumer; keep the
    // rejection observed so cancellation/stall cannot create an unhandled
    // promise rejection before that consumer resumes.
    void done.catch(() => undefined)

    const finalize = (): void => {
      if (finalized) return
      finalized = true
      if (stopFinalizationTimer !== undefined) clearTimeout(stopFinalizationTimer)
      stopFinalizationTimer = undefined
      closeVideoStreams(canvasStream, sourceStream, audioTracks, outputStream)
      if (failure !== undefined) {
        chunks.splice(0)
        reject?.(failure)
        return
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || format.mime })
      chunks.splice(0)
      if (blob.size < 1 || observedFrames < 1) {
        reject?.(new Error('The browser produced an empty local video result.'))
        return
      }
      settle?.(blob)
    }
    const stop = (reason?: unknown): void => {
      if (reason !== undefined) failure = reason
      if (stopping) return
      stopping = true
      if (callbackHandle !== undefined) input.cancelVideoFrameCallback?.(callbackHandle)
      callbackHandle = undefined
      if (monitor !== undefined) clearInterval(monitor)
      monitor = undefined
      input.pause()
      if (recorder.state !== 'inactive') {
        // Short local clips often end before the one-second bounded timeslice.
        // Ask the recorder to flush a final chunk while its tracks are still
        // live; `stop` remains the definitive completion signal.
        if (failure === undefined) {
          try {
            recorder.requestData()
          } catch (error) {
            if (failure === undefined) failure = error
          }
        }
        try {
          recorder.stop()
          // `stop` normally supplies the final dataavailable event. If a
          // browser never completes that event sequence, fail closed and tear
          // down tracks rather than leaving an aborted/replaced pipeline live.
          if (!finalized) {
            stopFinalizationTimer = setTimeout(() => {
              if (finalized) return
              if (failure === undefined) failure = new Error('The browser did not finish local video recording in time.')
              finalize()
            }, LOCAL_RECORDER_STOP_TIMEOUT_MS)
          }
        } catch (error) {
          if (failure === undefined) failure = error
          finalize()
        }
      } else finalize()
    }
    const abort = (): void => stop(abortError())
    const onData = (event: BlobEvent): void => {
      // `MediaRecorder.stop()` normally emits its final chunk afterwards. A
      // normal stop must retain that chunk; cancellation/error/cap stops must
      // discard it, so the failure flag is the authority, not `stopping`.
      if (failure !== undefined || !event.data.size) return
      try {
        // With manual canvas capture Chromium can queue the first data event
        // before its `start` event (and final data after `stop` changes state
        // back to inactive). A non-empty recorder chunk itself is definitive
        // evidence of a started recorder, so promote it before retaining it.
        if (!recorderStarted) {
          recorderStarted = true
        }
        if (wouldExceedOutputBytes(chunkBytes, event.data.size, LOCAL_VIDEO_MAX_OUTPUT_BYTES)) {
          stop(new RangeError('The local video output reached its safe size limit.'))
          return
        }
        chunks.push(event.data)
        chunkBytes += event.data.size
      } catch (error) {
        stop(error)
      }
    }
    const onRecorderStart = (): void => {
      recorderStarted = true
    }
    const onError = (): void => stop(new Error('The browser stopped local video recording.'))
    const onEnded = (): void => stop()
    const requestNextFrame = (): void => {
      if (stopping) return
      callbackHandle = input.requestVideoFrameCallback?.((_now, frame) => {
        callbackHandle = undefined
        if (stopping) return
        try {
          // Geometry and timestamp validity apply to every decoded callback,
          // including pre-start/range-end/duplicate callbacks that will not be
          // drawn. A changing coded frame must never evade the envelope by
          // repeatedly presenting a timestamp we otherwise ignore.
          validateFrameGeometry(frame)
          if (!Number.isFinite(frame.mediaTime)) throw new RangeError('The browser supplied an invalid decoded video timestamp.')
          // A paused seek can present one frame before MediaRecorder has
          // transitioned to recording. It must neither count toward the
          // output nor be requested into a non-recording stream. Keep the
          // decoded-frame callback armed; the first post-start frame begins
          // the bounded output timeline.
          if (!recorderStarted) {
            requestNextFrame()
            return
          }
          const timestamp = classifyLocalVideoCallbackTimestamp(frame.mediaTime, options.start, lastOutputMediaTime)
          if (timestamp === 'before-range') {
            requestNextFrame()
            return
          }
          if (frame.mediaTime >= options.end + .001) {
            stop()
            return
          }
          // The synchronously rendered range-start frame below has already
          // entered the manual canvas capture stream. Do not count or encode
          // it a second time when the first playback callback reports that
          // same decoded timestamp.
          if (timestamp === 'duplicate') {
            requestNextFrame()
            return
          }
          lastFrameAt = performance.now()
          observedFrames = nextObservedFrameCount(observedFrames)
          if (options.draw) options.draw(context, input, options.outputWidth, options.outputHeight)
          else drawVideoFit(context, input, options.outputWidth, options.outputHeight)
          canvasTrack.requestFrame?.()
          lastOutputMediaTime = frame.mediaTime
          options.onProgress?.(clamp((frame.mediaTime - options.start) / (options.end - options.start), 0, 1), observedFrames)
          requestNextFrame()
        } catch (error) {
          stop(error)
        }
      })
      if (callbackHandle === undefined) stop(new LocalMediaCapabilityError('Decoded video-frame callbacks stopped unexpectedly.'))
    }

    recorder.addEventListener('dataavailable', onData)
    recorder.addEventListener('start', onRecorderStart, { once: true })
    recorder.addEventListener('error', onError, { once: true })
    recorder.addEventListener('stop', finalize, { once: true })
    options.signal?.addEventListener('abort', abort, { once: true })
    input.addEventListener('ended', onEnded, { once: true })
    try {
      await seekMedia(input, options.start, options.signal)
      throwIfAborted(options.signal)
      // Start the frame watchdog after the final range seek, not after an
      // earlier audio-track warm-up or a slow but valid metadata seek.
      lastFrameAt = performance.now()
      recorder.start(LOCAL_VIDEO_TIMESLICE_MS)
      // Manual canvas capture does not advance until a frame is explicitly
      // requested. Draw the already-seeked range-start frame and request it
      // immediately after start() to unblock the recorder's start event. It
      // is intentionally not counted as a decoded export callback; the
      // callback pipeline below owns counted frames and range progress.
      validateFrameGeometry()
      if (options.draw) options.draw(context, input, options.outputWidth, options.outputHeight)
      else drawVideoFit(context, input, options.outputWidth, options.outputHeight)
      // This is a validated decoded frame at the explicit range start, not a
      // guessed nominal FPS estimate. Count it before requesting it so the
      // 36,000-frame envelope covers every canvas frame sent to the recorder.
      observedFrames = nextObservedFrameCount(observedFrames)
      lastOutputMediaTime = options.start
      canvasTrack.requestFrame?.()
      requestNextFrame()
      monitor = setInterval(() => {
        if (stopping) return
        if (input.currentTime >= options.end || input.ended) {
          stop()
          return
        }
        if (performance.now() - lastFrameAt > 4_000) stop(new Error('Local video decoding stalled before export completed.'))
      }, 25)
      await awaitLocalMediaAction(() => input.play(), options.signal)
      const blob = await done
      return {
        blob,
        mime: blob.type || format.mime,
        extension: format.extension,
        width: options.outputWidth,
        height: options.outputHeight,
        duration: Math.max(0, options.end - options.start),
        observedFrames,
        sourceAudioPresent,
        includesAudio: audioTracks.length > 0,
      }
    } catch (error) {
      stop(error)
      await done.catch(() => undefined)
      throw error
    } finally {
      options.signal?.removeEventListener('abort', abort)
      input.removeEventListener('ended', onEnded)
      recorder.removeEventListener('dataavailable', onData)
      recorder.removeEventListener('start', onRecorderStart)
      recorder.removeEventListener('error', onError)
      if (!stopping) stop()
      input.pause()
      captureCanvas.width = 0
      captureCanvas.height = 0
    }
  } finally {
    // Setup can be cancelled while playback, seeking or delayed audio-track
    // discovery is still pending, before the recorder-level finalizer exists.
    // Keep ownership at function scope so every exit stops every captured or
    // cloned track. MediaStreamTrack.stop() is idempotent, so the normal
    // recorder finalizer may have already performed the same teardown.
    closeVideoStreams(canvasStream, sourceStream, audioTracks, outputStream)
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    processing.dispose()
  }
}

/** Fresh browser decode is required: recorder capability flags alone are not a result validation. */
export async function verifyLocalVideoResult(blob: Blob, options: VerifyVideoOptions): Promise<LocalVideoMetadata & { audioTracks: number }> {
  if (blob.size < 1 || blob.size > LOCAL_VIDEO_MAX_OUTPUT_BYTES) throw new RangeError('Local video result exceeds its safe output limit.')
  assertLocalVideoVerificationOptions(options)
  const host = document.createElement('div')
  host.hidden = true
  document.body.appendChild(host)
  let loaded: LoadedLocalMedia<HTMLVideoElement> | undefined
  try {
    const file = new File([blob], 'local-result', { type: blob.type || 'video/webm' })
    loaded = await loadLocalVideo(file, host, LOCAL_VIDEO_MAX_OUTPUT_BYTES, options.signal)
    const metadata = loaded.metadata
    if (metadata.width !== options.width || metadata.height !== options.height) throw new Error('The local result dimensions do not match the requested output.')
    const tolerance = options.durationTolerance ?? Math.min(
      OUTPUT_DURATION_TOLERANCE_SECONDS,
      Math.max(.1, options.expectedDuration * .12),
    )
    if (Math.abs(metadata.duration - options.expectedDuration) > tolerance) throw new Error('The local result duration does not match the requested range.')
    const output = loaded.element as VideoFrameCallbackElement
    // The visible preview is muted, but result inspection must prove the
    // captured source itself carries audio. Volume zero avoids audible test
    // playback without changing the captured media track.
    output.muted = false
    output.volume = 0
    const stream = output.captureStream?.()
    if (!stream) throw new LocalMediaCapabilityError('This browser cannot inspect the local result media tracks.')
    try {
      await awaitLocalMediaAction(() => output.play(), options.signal)
      await waitForAudioTracks(stream, options.signal)
      const audioTracks = stream.getAudioTracks().length
      if (options.audio !== (audioTracks > 0)) throw new Error(options.audio
        ? 'The local result lost its source audio track.'
        : 'The local mute result still contains an audio track.')
      return { ...metadata, audioTracks }
    } finally {
      output.pause()
      stopTracks(stream)
    }
  } finally {
    loaded?.dispose()
    host.remove()
  }
}

/** Validates expected result metadata before a browser decoder sees the Blob. */
export function assertLocalVideoVerificationOptions(options: Omit<VerifyVideoOptions, 'signal'>): void {
  if (options.allowSourceDimensions === true) {
    assertLocalVideoMetadata({ duration: options.expectedDuration, width: options.width, height: options.height })
  } else {
    assertLocalVideoOutputSize(options.width, options.height)
  }
  if (!Number.isFinite(options.expectedDuration) || options.expectedDuration <= 0 || options.expectedDuration > 600
    || typeof options.audio !== 'boolean'
    || (options.allowSourceDimensions !== undefined && typeof options.allowSourceDimensions !== 'boolean')
    || (options.durationTolerance !== undefined && (!Number.isFinite(options.durationTolerance) || options.durationTolerance <= 0 || options.durationTolerance > 5))) {
    throw new RangeError('Invalid local video verification settings.')
  }
}

/** Reopens a generated WAV locally; header bytes and browser duration must agree. */
export async function verifyLocalWavResult(blob: Blob, expectedDuration: number, signal?: AbortSignal): Promise<LocalAudioMetadata & { channels: number, sampleRate: number, dataBytes: number }> {
  if (!Number.isFinite(expectedDuration) || expectedDuration <= 0) throw new RangeError('Invalid expected WAV duration.')
  if (blob.size < 45 || blob.size > LOCAL_AUDIO_MAX_OUTPUT_BYTES) throw new RangeError('Local WAV result exceeds its safe output limit.')
  const header = inspectWavHeader(await blob.slice(0, 44).arrayBuffer(), blob.size)
  if (header.dataBytes !== blob.size - 44) throw new Error('The local WAV result has unexpected trailing data.')
  const host = document.createElement('div')
  host.hidden = true
  document.body.appendChild(host)
  let loaded: LoadedLocalMedia<HTMLAudioElement, LocalAudioMetadata> | undefined
  try {
    const file = new File([blob], 'local-result.wav', { type: 'audio/wav' })
    loaded = await loadLocalAudio(file, host, LOCAL_AUDIO_MAX_OUTPUT_BYTES, signal)
    const tolerance = Math.min(.1, Math.max(.01, expectedDuration * .03))
    if (Math.abs(loaded.metadata.duration - expectedDuration) > tolerance) {
      throw new Error('The local WAV result duration does not match the requested range.')
    }
    return { ...loaded.metadata, channels: header.channels, sampleRate: header.sampleRate, dataBytes: header.dataBytes }
  } finally {
    loaded?.dispose()
    host.remove()
  }
}

/**
 * Captures PCM as it is decoded, never creates an input ArrayBuffer, and
 * writes a first-party 16-bit WAV. ScriptProcessor is used deliberately here:
 * its block callback is supported by Safari and lets us stop before retaining
 * an oversized PCM block. It is a local processing fallback, not a network or
 * background worker.
 */
export async function renderLocalWav(media: HTMLMediaElement, options: LocalWavOptions): Promise<LocalWavResult> {
  const capability = localAudioCapabilities()
  if (!capability.supported) throw new LocalMediaCapabilityError(capability.reason ?? 'Local audio processing is unavailable.')
  if (![options.start, options.end].every(Number.isFinite) || options.start < 0 || options.end <= options.start || options.end > media.duration + .001) {
    throw new RangeError('Invalid local audio range.')
  }
  throwIfAborted(options.signal)
  // A MediaElementAudioSourceNode is single-use for a given media element in
  // several browsers. Decode every explicit run from a fresh hidden clone so
  // retrying/normalising the same preview cannot fail on a stale graph.
  // The graph below routes the clone through a zero-gain node before it can
  // reach speakers, so keep its element volume intact for decoder fidelity.
  // WAV extraction never needs a decoded video frame. Always use a fresh
  // audio-only element, even when the selected container was previewed in a
  // <video>. This keeps resolution switches and malicious video-frame geometry
  // entirely outside the PCM path while preserving the same bounded Blob URL.
  const processing = await cloneMediaForProcessing(media, options.signal, { volume: 1, audioOnly: true })
  const input = processing.element
  const Constructor = audioContextConstructor()
  if (!Constructor) {
    processing.dispose()
    throw new LocalMediaCapabilityError('Local audio decoding is not available in this browser.')
  }
  let context: AudioContext
  try {
    context = new Constructor({ sampleRate: 48_000 })
  } catch {
    processing.dispose()
    throw new LocalMediaCapabilityError('The browser could not start local audio decoding.')
  }
  let source: MediaElementAudioSourceNode | undefined
  let processor: ScriptProcessorNode | undefined
  let silence: GainNode | undefined
  let monitor: ReturnType<typeof setInterval> | undefined
  let completed = false
  let stopped = false
  let channels: number | undefined
  let layoutSampleRate: number | undefined
  let samples = 0
  let peak = 0
  let playbackStarted = false
  let lastAcceptedPcmAt = performance.now()
  let lastSourceProgressAt = performance.now()
  let lastObservedSourceTime = options.start
  let lastPcmPlaybackTime: number | undefined
  const chunks: Int16Array[] = []
  const targetSamples = Math.ceil((options.end - options.start) * context.sampleRate)
  let resolve: ((value: void) => void) | undefined
  let reject: ((reason: unknown) => void) | undefined
  const done = new Promise<void>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise })
  // Abort/error may reject `done` while seek/resume/play is still the awaited
  // operation. Observe that early rejection now; the definitive `await done`
  // below still propagates it once setup reaches that point.
  void done.catch(() => undefined)

  const stop = (reason?: unknown): void => {
    if (stopped) return
    stopped = true
    if (monitor !== undefined) clearInterval(monitor)
    monitor = undefined
    input.pause()
    if (reason) reject?.(reason)
    else resolve?.()
  }
  const abort = (): void => stop(abortError())
  try {
    if (context.sampleRate > 48_000) throw new LocalMediaCapabilityError('This browser selected an audio sample rate above the local limit.')
    source = context.createMediaElementSource(input)
    processor = context.createScriptProcessor(4096, 2, 2)
    silence = context.createGain()
    silence.gain.value = 0
    source.connect(processor)
    processor.connect(silence)
    silence.connect(context.destination)
    // The graph is already muted at this point, so probing never plays user
    // audio through speakers while it establishes real track presence.
    if (options.requireAudioTrack) await requireCapturedAudioTrack(input, options.start, options.signal)
    processor.onaudioprocess = (event) => {
      if (stopped) return
      try {
        // A ScriptProcessor can emit zero-filled callbacks while the element
        // is paused or being seeked. They are not source samples and must
        // never consume the requested WAV range.
        if (!playbackStarted) return
        if (input.paused) throw new Error('The local audio source paused before the requested range completed.')
        const now = performance.now()
        const pcm = event.inputBuffer
        const availableChannels = pcm.numberOfChannels
        const layout = validateLocalPcmLayout(channels, layoutSampleRate, availableChannels, pcm.sampleRate)
        if (layout.sampleRate !== context.sampleRate) {
          throw new LocalMediaCapabilityError('The browser changed the local PCM sample rate during decoding.')
        }
        channels = layout.channels
        layoutSampleRate = layout.sampleRate
        const callbackSeconds = pcm.length / layout.sampleRate
        const sourceProgress = observeLocalWavSourceTime(lastObservedSourceTime, input.currentTime, options.start, options.end, callbackSeconds)
        if (sourceProgress === 'advanced') {
          lastObservedSourceTime = input.currentTime
          lastSourceProgressAt = now
        }
        // `currentTime` is a UI/media clock and may remain unchanged across
        // several real 4096-sample callbacks. AudioProcessingEvent's context
        // timeline is the per-block proof: once play() and the range seek are
        // confirmed, every retained callback must advance by its PCM span.
        lastPcmPlaybackTime = validateLocalWavPlaybackTime(lastPcmPlaybackTime, event.playbackTime, pcm.length, layout.sampleRate)
        const remaining = targetSamples - samples
        if (remaining <= 0) {
          completed = true
          stop()
          return
        }
        const count = Math.min(pcm.length, remaining)
        const encodedBytes = count * layout.channels * 2
        const currentBytes = samples * layout.channels * 2
        if (wouldExceedOutputBytes(currentBytes, encodedBytes, LOCAL_AUDIO_MAX_OUTPUT_BYTES - WAV_HEADER_BYTES)) {
          throw new RangeError('The local WAV output reached its safe size limit.')
        }
        const interleaved = new Int16Array(count * layout.channels)
        for (let frame = 0; frame < count; frame += 1) {
          for (let channel = 0; channel < layout.channels; channel += 1) {
            const sample = clamp(pcm.getChannelData(channel)[frame], -1, 1)
            peak = Math.max(peak, Math.abs(sample))
            interleaved[frame * layout.channels + channel] = floatToInt16(sample)
          }
        }
        chunks.push(interleaved)
        samples += count
        lastAcceptedPcmAt = now
        options.onProgress?.(clamp(samples / targetSamples, 0, 1))
        if (samples >= targetSamples) {
          // A full PCM count alone is insufficient: callbacks from a stale
          // graph could otherwise make a WAV that starts before the seek.
          if (input.currentTime + callbackSeconds < options.end - LOCAL_WAV_TIME_TOLERANCE_SECONDS) {
            throw new Error('The local audio PCM advanced before the requested source range completed.')
          }
          completed = true
          stop()
        }
      } catch (error) {
        stop(error)
      }
    }
    options.signal?.addEventListener('abort', abort, { once: true })
    await seekMedia(input, options.start, options.signal)
    throwIfAborted(options.signal)
    await awaitLocalMediaAction(() => context.resume(), options.signal)
    await awaitLocalMediaAction(() => input.play(), options.signal)
    // Capture starts only after the seeked source has actually entered the
    // playback state. Keep source-time and PCM-time watchdogs separate: a
    // repeating silent callback cannot pretend that decoding is progressing.
    playbackStarted = true
    lastObservedSourceTime = input.currentTime
    if (lastObservedSourceTime + LOCAL_WAV_TIME_TOLERANCE_SECONDS < options.start || lastObservedSourceTime > options.end + LOCAL_WAV_CALLBACK_TOLERANCE_SECONDS) {
      throw new Error('The local audio source did not start at the requested range.')
    }
    lastAcceptedPcmAt = performance.now()
    lastSourceProgressAt = lastAcceptedPcmAt
    monitor = setInterval(() => {
      if (stopped) return
      try {
        const now = performance.now()
        const progress = observeLocalWavSourceTime(lastObservedSourceTime, input.currentTime, options.start, options.end, 0)
        if (progress === 'advanced') {
          lastObservedSourceTime = input.currentTime
          lastSourceProgressAt = now
        }
        if (localMediaStalled(lastAcceptedPcmAt, now)) {
          stop(new Error('Local audio PCM callbacks stalled before export completed.'))
          return
        }
        if (localMediaStalled(lastSourceProgressAt, now)) {
          stop(new Error('Local audio source time stalled before export completed.'))
          return
        }
      } catch (error) {
        stop(error)
        return
      }
      if (input.ended && samples < targetSamples) stop(new Error('The local audio source ended before the requested range.'))
      else if (input.currentTime > options.end + LOCAL_WAV_CALLBACK_TOLERANCE_SECONDS && samples < targetSamples) stop(new Error('The browser could not decode the requested local audio range.'))
    }, 25)
    await done
    if (!completed || samples !== targetSamples) throw new Error('The local WAV result did not contain the requested number of samples.')
    if (channels === undefined || layoutSampleRate === undefined) throw new Error('The browser did not provide a stable local PCM layout.')
    const metadata: LocalAudioMetadata = {
      duration: samples / layoutSampleRate,
      channels,
      sampleRate: layoutSampleRate,
      decodedBytes: samples * channels * 4,
    }
    assertLocalAudioMetadata(metadata)
    if (options.normalize) normalizePcmChunks(chunks, peak)
    const blob = wavBlob(chunks, channels, layoutSampleRate)
    if (blob.size > LOCAL_AUDIO_MAX_OUTPUT_BYTES) throw new RangeError('The local WAV output exceeds its safe size limit.')
    // Blob construction copies its parts. Wipe retained PCM immediately so a
    // completed result has no second in-memory sample copy in this session.
    wipeLocalPcmChunks(chunks)
    return { blob, duration: metadata.duration, channels, sampleRate: layoutSampleRate, samples, normalized: options.normalize && peak > 0 }
  } finally {
    options.signal?.removeEventListener('abort', abort)
    if (monitor !== undefined) clearInterval(monitor)
    input.pause()
    processor && (processor.onaudioprocess = null)
    try { source?.disconnect() } catch { /* already disconnected */ }
    try { processor?.disconnect() } catch { /* already disconnected */ }
    try { silence?.disconnect() } catch { /* already disconnected */ }
    // Browser teardown is also an asynchronous media action. Do not let a
    // broken decoder keep an abort/error cleanup pending forever.
    await awaitLocalMediaAction(() => context.close(), undefined).catch(() => undefined)
    wipeLocalPcmChunks(chunks)
    chunks.splice(0)
    processing.dispose()
  }
}

export function drawVideoFit(context: CanvasRenderingContext2D, video: HTMLVideoElement, width: number, height: number): void {
  context.fillStyle = '#000'
  context.fillRect(0, 0, width, height)
  const scale = Math.min(width / video.videoWidth, height / video.videoHeight)
  const drawWidth = Math.max(1, Math.round(video.videoWidth * scale))
  const drawHeight = Math.max(1, Math.round(video.videoHeight * scale))
  context.drawImage(video, Math.floor((width - drawWidth) / 2), Math.floor((height - drawHeight) / 2), drawWidth, drawHeight)
}

export function drawVideoSocial(context: CanvasRenderingContext2D, video: HTMLVideoElement, width: number, height: number, mode: 'fill' | 'fit'): void {
  context.fillStyle = '#000'
  context.fillRect(0, 0, width, height)
  if (mode === 'fill') {
    const sourceAspect = video.videoWidth / video.videoHeight
    const targetAspect = width / height
    const sourceWidth = sourceAspect > targetAspect ? Math.max(1, Math.floor(video.videoHeight * targetAspect)) : video.videoWidth
    const sourceHeight = sourceAspect > targetAspect ? video.videoHeight : Math.max(1, Math.floor(video.videoWidth / targetAspect))
    const sourceX = Math.floor((video.videoWidth - sourceWidth) / 2)
    const sourceY = Math.floor((video.videoHeight - sourceHeight) / 2)
    context.drawImage(video, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, width, height)
    return
  }
  const scale = Math.min(width / video.videoWidth, height / video.videoHeight)
  const scaledWidth = video.videoWidth * scale
  const scaledHeight = video.videoHeight * scale
  if (scaledWidth < 1 || scaledHeight < 1) throw new RangeError('Video aspect ratio cannot be represented safely in the selected social layout.')
  const drawWidth = Math.floor(scaledWidth)
  const drawHeight = Math.floor(scaledHeight)
  context.drawImage(video, Math.floor((width - drawWidth) / 2), Math.floor((height - drawHeight) / 2), drawWidth, drawHeight)
}

/** Duplicate callbacks consume no watchdog/frame progress; backwards time fails closed. */
export function classifyLocalVideoFrameTimestamp(mediaTime: number, lastOutputMediaTime: number): 'accept' | 'duplicate' {
  if (!Number.isFinite(mediaTime) || (lastOutputMediaTime !== Number.NEGATIVE_INFINITY && !Number.isFinite(lastOutputMediaTime))) {
    throw new RangeError('The browser supplied an invalid decoded video timestamp.')
  }
  if (mediaTime + .001 < lastOutputMediaTime) throw new Error('Decoded video timestamps moved backwards during local export.')
  return mediaTime <= lastOutputMediaTime + .0005 ? 'duplicate' : 'accept'
}

export function classifyLocalVideoCallbackTimestamp(
  mediaTime: number,
  rangeStart: number,
  lastOutputMediaTime: number,
): 'before-range' | 'accept' | 'duplicate' {
  if (!Number.isFinite(mediaTime) || !Number.isFinite(rangeStart) || rangeStart < 0) {
    throw new RangeError('The browser supplied an invalid decoded video timestamp.')
  }
  if (mediaTime + .001 < rangeStart) {
    if (lastOutputMediaTime > rangeStart + .0005) throw new Error('Decoded video timestamps moved backwards during local export.')
    return 'before-range'
  }
  return classifyLocalVideoFrameTimestamp(mediaTime, lastOutputMediaTime)
}

/**
 * Validates intrinsic and callback-coded geometry independently. They may
 * differ for anamorphic/SAR media, but neither may change or cross the decoded
 * envelope during any callback, including callbacks later ignored by time.
 */
export function assertLocalVideoCallbackGeometry(
  sourceGeometry: LocalVideoGeometry,
  currentElementGeometry: LocalVideoGeometry,
  expectedCallbackGeometry: LocalVideoGeometry | undefined,
  frame: Pick<VideoFrameCallbackMetadata, 'width' | 'height'>,
): LocalVideoGeometry {
  assertStableLocalVideoGeometry(sourceGeometry, currentElementGeometry)
  const callbackGeometry = { width: frame.width, height: frame.height }
  assertStableLocalVideoGeometry(expectedCallbackGeometry ?? callbackGeometry, callbackGeometry)
  return expectedCallbackGeometry ?? callbackGeometry
}

export function assertGifOutputBytes(current: number, next: number): void {
  if (wouldExceedOutputBytes(current, next, LOCAL_GIF_MAX_OUTPUT_BYTES)) throw new RangeError('The local GIF output reached its safe size limit.')
}

export function wavBlob(chunks: readonly Int16Array[], channels: number, sampleRate: number): Blob {
  if (!Number.isSafeInteger(channels) || channels < 1 || channels > 2 || !Number.isSafeInteger(sampleRate) || sampleRate < 1 || sampleRate > 48_000) {
    throw new RangeError('Invalid WAV format.')
  }
  let samples = 0
  const parts: BlobPart[] = []
  for (const chunk of chunks) {
    if (!(chunk instanceof Int16Array)
      || chunk.length % channels
      || !(chunk.buffer instanceof ArrayBuffer)
      || chunk.byteOffset !== 0
      || chunk.byteLength !== chunk.buffer.byteLength) {
      throw new RangeError('Invalid PCM data.')
    }
    samples += chunk.length / channels
    if (!Number.isSafeInteger(samples)) throw new RangeError('WAV sample count is too large.')
    parts.push(chunk.buffer)
  }
  const bytes = samples * channels * 2
  assertWavDataBytes(bytes)
  const header = new ArrayBuffer(44)
  const view = new DataView(header)
  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + bytes, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, bytes, true)
  return new Blob([header, ...parts], { type: 'audio/wav' })
}

/** Exposed separately so boundary tests do not need to allocate a huge PCM buffer. */
export function assertWavDataBytes(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > LOCAL_AUDIO_MAX_OUTPUT_BYTES - WAV_HEADER_BYTES) {
    throw new RangeError('WAV data exceeds the local output limit.')
  }
}

/**
 * The WAV header cannot change halfway through a stream. Keep the decoder
 * layout fixed at the first callback and reject a later channel/rate switch
 * before any mixed-layout PCM is retained or written.
 */
export function validateLocalPcmLayout(
  previousChannels: number | undefined,
  previousSampleRate: number | undefined,
  nextChannels: number,
  nextSampleRate: number,
): { channels: number, sampleRate: number } {
  if (!Number.isSafeInteger(nextChannels) || nextChannels < 1 || nextChannels > 2
    || !Number.isSafeInteger(nextSampleRate) || nextSampleRate < 1 || nextSampleRate > 48_000) {
    throw new RangeError('The browser supplied an unsafe local PCM layout.')
  }
  if ((previousChannels === undefined) !== (previousSampleRate === undefined)) {
    throw new RangeError('The local PCM layout state is invalid.')
  }
  if (previousChannels !== undefined && (previousChannels !== nextChannels || previousSampleRate !== nextSampleRate)) {
    throw new LocalMediaCapabilityError('The browser changed the local PCM layout during decoding.')
  }
  return { channels: nextChannels, sampleRate: nextSampleRate }
}

export function inspectWavHeader(bytes: ArrayBuffer, totalBytes = bytes.byteLength): { channels: number, sampleRate: number, dataBytes: number, duration: number } {
  if (bytes.byteLength < 44) throw new RangeError('WAV is too short.')
  if (!Number.isSafeInteger(totalBytes) || totalBytes < bytes.byteLength) throw new RangeError('WAV byte length is invalid.')
  const view = new DataView(bytes)
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE' || readAscii(view, 12, 4) !== 'fmt ' || readAscii(view, 36, 4) !== 'data') {
    throw new RangeError('WAV header is invalid.')
  }
  if (view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1 || view.getUint16(34, true) !== 16) throw new RangeError('WAV PCM format is unsupported.')
  const channels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const byteRate = view.getUint32(28, true)
  const blockAlign = view.getUint16(32, true)
  const dataBytes = view.getUint32(40, true)
  if (view.getUint32(4, true) !== 36 + dataBytes
    || channels < 1
    || channels > 2
    || sampleRate < 1
    || sampleRate > 48_000
    || blockAlign !== channels * 2
    || byteRate !== sampleRate * blockAlign
    || dataBytes > totalBytes - 44
    || dataBytes % blockAlign) {
    throw new RangeError('WAV data is invalid.')
  }
  return { channels, sampleRate, dataBytes, duration: dataBytes / byteRate }
}

async function loadLocalElement<T extends HTMLMediaElement, M>(
  file: File,
  host: HTMLElement,
  element: T,
  maxInputBytes: number,
  signal: AbortSignal | undefined,
  metadata: (element: T) => M,
): Promise<LoadedLocalMedia<T, M>> {
  if (!(file instanceof File)
    || !Number.isSafeInteger(file.size)
    || file.size < 1
    || !Number.isSafeInteger(maxInputBytes)
    || maxInputBytes < 1) {
    throw new RangeError('Select one safely-sized local media file.')
  }
  if (file.size > maxInputBytes) throw new RangeError('The local media file exceeds its raw input limit.')
  throwIfAborted(signal)
  const url = URL.createObjectURL(file)
  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    element.pause()
    element.removeAttribute('src')
    element.load()
    element.remove()
    URL.revokeObjectURL(url)
  }
  try {
    element.src = url
    host.replaceChildren(element)
    await waitForMediaEvent(element, 'loadedmetadata', signal)
    await resolveFiniteLocalDuration(element, signal)
    const value = metadata(element)
    return { element, metadata: value, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

export interface LocalProcessingMedia<T extends HTMLMediaElement> {
  element: T
  dispose: () => void
}

/** Creates an independent decoder element for one explicit processing run. */
async function cloneMediaForProcessing<T extends HTMLMediaElement>(
  media: T,
  signal?: AbortSignal,
  options: { volume?: number, audioOnly?: boolean } = {},
): Promise<LocalProcessingMedia<T>> {
  const source = media.currentSrc || media.src
  if (!source || !source.startsWith('blob:')) throw new LocalMediaCapabilityError('The local source is no longer available for processing.')
  const element = (options.audioOnly || !(media instanceof HTMLVideoElement) ? document.createElement('audio') : document.createElement('video')) as T
  element.preload = 'auto'
  element.volume = options.volume ?? 0
  element.muted = false
  if (element instanceof HTMLVideoElement) element.playsInline = true
  element.hidden = true
  document.body.appendChild(element)
  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    element.pause()
    element.removeAttribute('src')
    element.load()
    element.remove()
  }
  try {
    element.src = source
    await waitForMediaEvent(element, 'loadedmetadata', signal)
    await resolveFiniteLocalDuration(element, signal)
    return { element, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

export async function cloneLocalVideoForProcessing(video: HTMLVideoElement, signal?: AbortSignal): Promise<LocalProcessingMedia<VideoFrameCallbackElement>> {
  return cloneMediaForProcessing(video as VideoFrameCallbackElement, signal)
}

/**
 * Media capture tracks can appear only after play() on Chromium. Waiting is
 * bounded. An empty stream is interpreted only by callers that can establish
 * source-track absence independently; otherwise preservation fails closed.
 */
function waitForAudioTracks(stream: MediaStream, signal?: AbortSignal): Promise<void> {
  if (stream.getAudioTracks().length) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); resolve() }, LOCAL_AUDIO_TRACK_PROBE_TIMEOUT_MS)
    const added = (event: MediaStreamTrackEvent): void => {
      if (event.track.kind === 'audio') { cleanup(); resolve() }
    }
    const abort = (): void => { cleanup(); reject(abortError()) }
    const cleanup = (): void => {
      clearTimeout(timer)
      stream.removeEventListener('addtrack', added)
      signal?.removeEventListener('abort', abort)
    }
    stream.addEventListener('addtrack', added)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  })
}

/**
 * The video-to-WAV path refuses to invent a silent track. A browser-exposed
 * track is required; real silent samples within such a track remain valid.
 */
async function requireCapturedAudioTrack(media: HTMLMediaElement, start: number, signal?: AbortSignal): Promise<void> {
  const stream = (media as VideoFrameCallbackElement).captureStream?.()
  if (!stream) throw new LocalMediaCapabilityError('This browser cannot inspect a local source audio track.')
  try {
    await seekMedia(media, start, signal)
    await awaitLocalMediaAction(() => media.play(), signal)
    await waitForAudioTracks(stream, signal)
    media.pause()
    await seekMedia(media, start, signal)
    const sourceAudioPresent = resolveLocalSourceAudioCapture(observeLocalSourceAudioEvidence(media), stream.getAudioTracks().length)
    if (sourceAudioPresent) return
    throw new LocalMediaCapabilityError('The selected local video does not expose an audio track for WAV extraction.')
  } finally {
    media.pause()
    stopTracks(stream)
  }
}

function observableAudioTrackCount(media: HTMLMediaElement): number | undefined {
  const tracks = (media as HTMLMediaElement & { audioTracks?: { length?: unknown } }).audioTracks
  return typeof tracks?.length === 'number' && Number.isSafeInteger(tracks.length) && tracks.length >= 0
    ? tracks.length
    : undefined
}

/**
 * Establishes track presence after bounded playback has decoded the local
 * source. `audioTracks` is authoritative where exposed. A positive decoded
 * audio byte counter also proves a track exists even when every sample is
 * silent. A zero counter is not absence evidence: audio decoding can be
 * delayed or the counter can be unsupported, so that case remains unknown.
 */
export function observeLocalSourceAudioEvidence(media: HTMLMediaElement): LocalSourceAudioEvidence {
  const declared = observableAudioTrackCount(media)
  if (declared !== undefined) return declared > 0 ? 'present' : 'absent'
  const counters = media as HTMLMediaElement & {
    webkitAudioDecodedByteCount?: unknown
    webkitVideoDecodedByteCount?: unknown
  }
  const audioBytes = counters.webkitAudioDecodedByteCount
  if (typeof audioBytes === 'number' && Number.isSafeInteger(audioBytes) && audioBytes > 0) return 'present'
  return 'unknown'
}

/**
 * Combines post-warm-decode source evidence with the live capture result.
 * A track known to exist must be captured; only an authoritative track
 * inventory may prove a source trackless. An empty capture without either
 * proof is deliberately rejected.
 */
export function resolveLocalSourceAudioCapture(evidence: LocalSourceAudioEvidence, capturedTracks: number): boolean {
  if (!Number.isSafeInteger(capturedTracks) || capturedTracks < 0) throw new RangeError('Invalid local captured audio track count.')
  if (evidence === 'unknown') {
    if (capturedTracks > 0) return true
    throw new LocalMediaCapabilityError('This browser cannot establish whether the local source has an audio track.')
  }
  const sourceAudioPresent = evidence === 'present'
  if (sourceAudioPresent !== (capturedTracks > 0)) {
    throw new LocalMediaCapabilityError('The browser could not preserve the source audio track during local capture.')
  }
  return sourceAudioPresent
}

function validateVideoRenderOptions(video: HTMLVideoElement, options: LocalVideoRenderOptions): void {
  assertLocalVideoMetadata({ duration: video.duration, width: video.videoWidth, height: video.videoHeight })
  if (![options.start, options.end, options.outputWidth, options.outputHeight].every(Number.isFinite)
    || options.start < 0
    || options.end <= options.start
    || options.end > video.duration + .001
    || !Number.isSafeInteger(options.outputWidth)
    || !Number.isSafeInteger(options.outputHeight)
    || options.outputWidth < 2
    || options.outputHeight < 2) {
    throw new RangeError('Invalid local video render settings.')
  }
  // This is deliberately repeated at the runtime boundary, not entrusted to
  // UI presets or fitVideoOutput callers.
  assertLocalVideoOutputSize(options.outputWidth, options.outputHeight)
}

function recorderOptions(mimeType: string, options: LocalVideoRenderOptions): MediaRecorderOptions {
  const result: MediaRecorderOptions = { mimeType }
  if (options.videoBitsPerSecond && Number.isSafeInteger(options.videoBitsPerSecond) && options.videoBitsPerSecond > 0) result.videoBitsPerSecond = options.videoBitsPerSecond
  if (options.audioBitsPerSecond && Number.isSafeInteger(options.audioBitsPerSecond) && options.audioBitsPerSecond > 0) result.audioBitsPerSecond = options.audioBitsPerSecond
  return result
}

function closeVideoStreams(canvas: MediaStream | null, source: MediaStream | null, audioTracks: readonly MediaStreamTrack[], output: MediaStream | null): void {
  stopTracks(canvas)
  stopTracks(source)
  audioTracks.forEach((track) => track.stop())
  stopTracks(output)
}

function stopTracks(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop())
}

async function seekMedia(media: HTMLMediaElement, time: number, signal?: AbortSignal): Promise<void> {
  if (!Number.isFinite(time) || time < 0 || time > media.duration + .001) throw new RangeError('Invalid local media seek position.')
  if (Math.abs(media.currentTime - time) < .001) return
  media.currentTime = time
  await waitForMediaEvent(media, 'seeked', signal)
}

async function waitForMediaEvent(media: HTMLMediaElement, success: 'loadedmetadata' | 'seeked', signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (): void => {
      media.removeEventListener(success, complete)
      media.removeEventListener('error', fail)
      signal?.removeEventListener('abort', abort)
      if (timer !== undefined) clearTimeout(timer)
    }
    const complete = (): void => { cleanup(); resolve() }
    const fail = (): void => { cleanup(); reject(new Error('The browser could not decode this local media file.')) }
    const abort = (): void => { cleanup(); reject(abortError()) }
    media.addEventListener(success, complete, { once: true })
    media.addEventListener('error', fail, { once: true })
    signal?.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => { cleanup(); reject(new Error('Timed out while decoding local media metadata.')) }, MEDIA_EVENT_TIMEOUT_MS)
    if (signal?.aborted) abort()
  })
}

/**
 * Chromium commonly reports duration=Infinity at loadedmetadata for a local
 * MediaRecorder WebM, then resolves it only after a bounded seek. A local
 * result must still have a finite duration before it enters any processor;
 * this is not a license to accept unknown-length media.
 */
async function resolveFiniteLocalDuration(media: HTMLMediaElement, signal?: AbortSignal): Promise<void> {
  if (Number.isFinite(media.duration)) return
  if (media.duration !== Infinity) return
  throwIfAborted(signal)
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (): void => {
      clearTimeout(timer)
      media.removeEventListener('durationchange', changed)
      media.removeEventListener('seeked', changed)
      media.removeEventListener('error', failed)
      signal?.removeEventListener('abort', aborted)
    }
    const complete = (): void => { cleanup(); resolve() }
    const changed = (): void => {
      if (Number.isFinite(media.duration) && media.duration > 0) complete()
    }
    const failed = (): void => { cleanup(); reject(new Error('The browser could not determine the local media duration.')) }
    const aborted = (): void => { cleanup(); reject(abortError()) }
    media.addEventListener('durationchange', changed)
    media.addEventListener('seeked', changed)
    media.addEventListener('error', failed, { once: true })
    signal?.addEventListener('abort', aborted, { once: true })
    timer = setTimeout(() => { cleanup(); reject(new Error('Timed out while determining local media duration.')) }, MEDIA_EVENT_TIMEOUT_MS)
    try {
      // The browser clamps this probe to the final decoded timestamp and emits
      // durationchange/seeked once it has parsed the recording tail.
      media.currentTime = Number.MAX_SAFE_INTEGER
    } catch {
      cleanup()
      reject(new Error('The browser could not determine the local media duration.'))
      return
    }
    changed()
    if (signal?.aborted) aborted()
  })
  if (media.currentTime > .001) {
    media.currentTime = 0
    await waitForMediaEvent(media, 'seeked', signal)
  }
}

function normalizePcmChunks(chunks: readonly Int16Array[], peak: number): void {
  if (!Number.isFinite(peak) || peak <= 0) return
  const gain = .8912509381337456 / peak // -1 dBFS, never clipping
  for (const chunk of chunks) {
    for (let index = 0; index < chunk.length; index += 1) {
      chunk[index] = Math.round(clamp(chunk[index] * gain, -32_768, 32_767))
    }
  }
}

/** Clears retained PCM on success, cancellation and every error path. */
export function wipeLocalPcmChunks(chunks: readonly Int16Array[]): void {
  for (const chunk of chunks) chunk.fill(0)
}

/** A PCM callback must advance regularly; playback time alone is not proof of decoding. */
export function localMediaStalled(lastProgressAt: number, now: number, maximumDelayMs = LOCAL_MEDIA_STALL_TIMEOUT_MS): boolean {
  if (![lastProgressAt, now, maximumDelayMs].every(Number.isFinite)
    || lastProgressAt < 0
    || now < lastProgressAt
    || !Number.isSafeInteger(maximumDelayMs)
    || maximumDelayMs < 1) {
    throw new RangeError('Invalid local media watchdog time.')
  }
  return now - lastProgressAt > maximumDelayMs
}

/**
 * `currentTime` is used only as a monotonic range/stall guard. It can repeat
 * across several real audio callbacks because the media/UI clock is coarser
 * than a 4096-sample PCM block. Playback-time validation below owns actual
 * per-block retention.
 */
export function observeLocalWavSourceTime(
  previousTime: number,
  currentTime: number,
  start: number,
  end: number,
  callbackSeconds: number,
): 'advanced' | 'repeated' {
  if (![previousTime, currentTime, start, end, callbackSeconds].every(Number.isFinite)
    || previousTime < 0
    || currentTime < 0
    || start < 0
    || end <= start
    || callbackSeconds < 0) {
    throw new RangeError('Invalid local WAV source time.')
  }
  if (currentTime + LOCAL_WAV_TIME_TOLERANCE_SECONDS < start) {
    throw new Error('The local WAV callback arrived before the requested source range.')
  }
  if (currentTime + LOCAL_WAV_TIME_TOLERANCE_SECONDS < previousTime) {
    throw new Error('The local WAV source time moved backwards during decoding.')
  }
  if (currentTime > end + callbackSeconds + LOCAL_WAV_CALLBACK_TOLERANCE_SECONDS) {
    throw new Error('The local WAV callback arrived outside the requested source range.')
  }
  return currentTime > previousTime + .0005 ? 'advanced' : 'repeated'
}

/**
 * AudioProcessingEvent.playbackTime is the AudioContext timeline for this
 * actual PCM block. Once a user-requested seek and play() have completed, it
 * must move forward by one input-buffer duration. This rejects a stale graph,
 * duplicate callback or clock reset without discarding valid blocks whose
 * HTMLMediaElement.currentTime simply has not repainted yet.
 */
export function validateLocalWavPlaybackTime(
  previousTime: number | undefined,
  currentTime: number,
  frames: number,
  sampleRate: number,
): number {
  if (!Number.isFinite(currentTime) || currentTime < 0
    || !Number.isSafeInteger(frames) || frames < 1
    || !Number.isSafeInteger(sampleRate) || sampleRate < 1) {
    throw new RangeError('Invalid local WAV playback time.')
  }
  if (previousTime === undefined) return currentTime
  if (!Number.isFinite(previousTime) || previousTime < 0) throw new RangeError('Invalid previous local WAV playback time.')
  const expected = frames / sampleRate
  const delta = currentTime - previousTime
  // Allow scheduling jitter and a browser that batches a neighbouring block,
  // but never a duplicate/backwards timestamp or a skipped unbounded range.
  const tolerance = Math.max(.012, expected * .35)
  if (delta <= .0005 || Math.abs(delta - expected) > tolerance) {
    throw new Error('The local WAV PCM playback timeline is not continuous.')
  }
  return currentTime
}

/**
 * Browser media actions sometimes stay pending indefinitely (for example
 * while a decoder is stalled or a playback policy changes). Race every such
 * action against the caller's cancellation signal and a finite watchdog. The
 * original promise remains observed after the race so a late rejection cannot
 * escape as an unhandled browser promise.
 */
export async function awaitLocalMediaAction<T>(
  action: () => Promise<T> | T,
  signal?: AbortSignal,
  timeoutMs = LOCAL_MEDIA_ACTION_TIMEOUT_MS,
): Promise<T> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new RangeError('Invalid local media action timeout.')
  throwIfAborted(signal)
  let pending: Promise<T>
  try {
    pending = Promise.resolve(action())
  } catch (error) {
    throw error
  }
  // The race below intentionally may settle first. Keep `pending` observed
  // for its entire lifetime so late play()/resume() rejections remain local.
  void pending.catch(() => undefined)
  return await new Promise<T>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const finish = (complete: () => void): void => {
      if (settled) return
      settled = true
      cleanup()
      complete()
    }
    const abort = (): void => finish(() => reject(abortError()))
    pending.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    )
    timer = setTimeout(() => {
      finish(() => reject(new LocalMediaCapabilityError('The browser did not begin local media processing in time.')))
    }, timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  })
}

function audioContextConstructor(): AudioContextConstructor | undefined {
  const candidate = globalThis as unknown as { AudioContext?: AudioContextConstructor, webkitAudioContext?: AudioContextConstructor }
  return candidate.AudioContext ?? candidate.webkitAudioContext
}

function floatToInt16(value: number): number {
  return value < 0 ? Math.round(value * 32_768) : Math.round(value * 32_767)
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index))
}

function readAscii(view: DataView, offset: number, length: number): string {
  return Array.from({ length }, (_value, index) => String.fromCharCode(view.getUint8(offset + index))).join('')
}

function abortError(): DOMException {
  return new DOMException('Local processing was cancelled.', 'AbortError')
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError()
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

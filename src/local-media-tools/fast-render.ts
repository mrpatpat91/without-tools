import { LocalMediaCapabilityError, localVideoCapabilities, renderLocalVideo, type LocalVideoRenderOptions, type LocalVideoRenderResult } from '../utils/local-media'
import { isLikelyMp4, transcodeVideoWithWebCodecs, webCodecsVideoSupported, type DrawSourceContext } from '../utils/webcodecs-media'

export interface FastVideoRenderOptions extends LocalVideoRenderOptions {
  /** WebCodecs drawing hook (display-oriented frame source). */
  drawSource?: (input: DrawSourceContext) => void
  maxFrameRate?: number
  english?: boolean
}

export interface FastVideoRenderResult extends LocalVideoRenderResult {
  engine: 'webcodecs' | 'realtime'
}

/**
 * Prefer the faster-than-real-time WebCodecs engine (Chrome, Edge, Safari
 * 16.4+, Firefox 130+) for MP4/MOV sources; fall back to the bounded
 * real-time recorder for other sources where the browser supports it.
 */
export async function renderVideoFast(file: File, video: HTMLVideoElement, options: FastVideoRenderOptions): Promise<FastVideoRenderResult> {
  if (webCodecsVideoSupported() && isLikelyMp4(file)) {
    const fast = await transcodeVideoWithWebCodecs(file, {
      start: options.start,
      end: options.end,
      outputWidth: options.outputWidth,
      outputHeight: options.outputHeight,
      includeAudio: options.includeAudio,
      preferredExtension: options.preferredExtension,
      videoBitsPerSecond: options.videoBitsPerSecond,
      audioBitsPerSecond: options.audioBitsPerSecond,
      maxFrameRate: options.maxFrameRate,
      draw: options.drawSource,
      signal: options.signal,
      onProgress: options.onProgress,
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      console.warn('[local-media] WebCodecs path failed; using the real-time fallback.', error)
      return null
    })
    if (fast) return { ...fast, engine: 'webcodecs' }
  }
  if (!localVideoCapabilities().supported) {
    const isEnglish = options.english ?? (typeof document !== 'undefined' ? document.documentElement.lang === 'en' : true)
    throw new LocalMediaCapabilityError(
      isEnglish
        ? 'This browser can process MP4/MOV videos locally with WebCodecs, but this source format needs Chrome, Edge or Firefox.'
        : 'Dieser Browser kann MP4/MOV-Videos lokal per WebCodecs verarbeiten, aber dieses Quellformat erfordert Chrome, Edge oder Firefox.',
    )
  }
  const rendered = await renderLocalVideo(video, options)
  return { ...rendered, engine: 'realtime' }
}

/** Video tools are usable when either engine exists. */
export function anyLocalVideoCapabilities(): { supported: boolean, reason?: string } {
  if (webCodecsVideoSupported()) return { supported: true }
  return localVideoCapabilities()
}

export function engineSummary(result: Pick<FastVideoRenderResult, 'engine'>, english: boolean): string {
  return result.engine === 'webcodecs'
    ? (english ? 'fast WebCodecs engine' : 'schnelle WebCodecs-Engine')
    : (english ? 'real-time fallback' : 'Echtzeit-Rückfall')
}

export const RESTORED_WEB_TOOL_IDS = Object.freeze([
  'videocompress', 'videoconvert', 'videoaudio', 'videotrim',
  'videogif', 'videomute', 'videosocial', 'audioprocess', 'voice', 'background',
])

export const LEGACY_IMPLEMENTATION_PATHS = Object.freeze([
  'src/utils/audio-process.ts',
  'src/utils/background-processing.ts',
  'src/utils/ffmpeg-assets.ts',
  'src/utils/ffmpeg.ts',
  'src/utils/video-audio.ts',
  'src/utils/video-convert.ts',
  'src/utils/video-gif.ts',
  'src/utils/video-mute.ts',
  'src/utils/video-social.ts',
  'src/utils/video-trim.ts',
  'src/workers/ffmpeg.worker.ts',
  'src/vendor/background-removal',
  'src/vendor/ffmpeg',
  'src/vendor/whisper',
])

export const forbiddenLegacyRuntimeBytes = [
  /@imgly\/background-removal/u,
  /background-removal/u,
  /@ffmpeg\//u,
  /vendor\/(?:background-removal|ffmpeg|whisper)\//u,
  /ffmpeg-core(?:\.js|\.wasm|-)/u,
  /(?:^|\/)source-offer\//u,
  /without-web-source(?:\.tar\.gz)?/u,
  /(?:^|\/)quellcode(?:\/|$)/u,
  /(?:^|\/)en\/source(?:\/|$)/u,
]

const serviceWorkerEvictionMarkers = [
  String.raw`/\/vendor\/(?:background-removal|ffmpeg|whisper)\//u`,
  String.raw`/ffmpeg-core-/u`,
]

export function legacyOutputError(name, content, { allowServiceWorkerEviction = false } = {}) {
  if (name.endsWith('.map')) return `Production source map emitted: ${name}`
  if (name.startsWith('source-offer/') || ['quellcode/index.html', 'en/source/index.html'].includes(name)) {
    return `Retired source-offer output emitted: ${name}`
  }
  const auditedContent = allowServiceWorkerEviction && name === 'sw.js'
    ? serviceWorkerEvictionMarkers.reduce((value, marker) => value.replaceAll(marker, ''), content ?? '')
    : content
  if (auditedContent && forbiddenLegacyRuntimeBytes.some((pattern) => pattern.test(auditedContent))) {
    return `Retired runtime or source-offer bytes emitted: ${name}`
  }
  return null
}

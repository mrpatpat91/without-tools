import type { ToolContext } from '../types'
import { replaceExtension } from '../utils/files'
import { remuxMp4Lossless } from '../utils/webcodecs-media'
import { renderVideoFast } from './fast-render'
import { fitVideoOutput, type LocalVideoMetadata } from '../utils/local-media-policy'
import { stripWebmAudioLosslessly } from '../utils/local-webm'
import { mountBoundedVideoTool } from './mount'
import type { VideoToolOutput } from './types'

export interface MutedVideoPlan {
  outputWidth: number
  outputHeight: number
}

export function planMutedVideo(metadata: LocalVideoMetadata): MutedVideoPlan {
  const output = fitVideoOutput(metadata.width, metadata.height)
  return { outputWidth: output.width, outputHeight: output.height }
}

export function mount(context: ToolContext): () => void {
  return mountBoundedVideoTool(context, {
    id: 'videomute',
    // MP4/MOV and WebM are remuxed packet-for-packet without any codec, so
    // muting works in every browser (Safari, Firefox, Chrome, iOS).
    capability: () => ({ supported: true }),
    controls: (_prefix, english) => `<p class="videomute-note">${english ? 'For MP4, MOV and WebM files, encoded video packets and source resolution are preserved exactly while audio is removed — instantly and in every browser. Other sources use the local re-rendering fallback. Every result is reopened and rejected if the browser still sees audio.' : 'Bei MP4-, MOV- und WebM-Dateien bleiben codierte Videopakete und Quellauflösung beim Entfernen des Tons exakt erhalten – sofort und in jedem Browser. Andere Quellen nutzen das lokale Neurendering als Rückfall. Jedes Ergebnis wird erneut geöffnet und verworfen, wenn der Browser noch Audio erkennt.'}</p>`,
    run: async ({ video, file, metadata, signal, english, onProgress }): Promise<VideoToolOutput> => {
      const mp4 = await remuxMp4Lossless(file, { dropAudio: true, signal, onProgress })
      if (mp4) {
        return {
          blob: mp4.blob,
          name: replaceExtension(file.name, english ? '-muted.mp4' : '-stumm.mp4'),
          description: mp4.removedAudioTracks > 0
            ? (english ? 'audio removed instantly; encoded video packets preserved exactly' : 'Ton sofort entfernt; codierte Videopakete exakt erhalten')
            : (english ? 'source had no audio; video packets preserved' : 'Quelle hatte keinen Ton; Videopakete erhalten'),
          verification: {
            kind: 'video',
            options: {
              width: metadata.width,
              height: metadata.height,
              expectedDuration: metadata.duration,
              audio: false,
              allowSourceDimensions: true,
            },
          },
        }
      }
      const lossless = await stripWebmAudioLosslessly(file, { signal, onProgress })
      if (lossless) {
        return {
          blob: lossless.blob,
          name: replaceExtension(file.name, english ? '-muted.webm' : '-stumm.webm'),
          description: lossless.removedAudioTracks > 0
            ? (english ? 'audio removed; encoded video packets preserved exactly' : 'Ton entfernt; codierte Videopakete exakt erhalten')
            : (english ? 'source already had no audio; WebM bytes preserved' : 'Quelle hatte bereits keinen Ton; WebM-Bytes erhalten'),
          verification: {
            kind: 'video',
            options: {
              width: metadata.width,
              height: metadata.height,
              expectedDuration: metadata.duration,
              audio: false,
              allowSourceDimensions: true,
            },
          },
        }
      }
      const plan = planMutedVideo(metadata)
      const rendered = await renderVideoFast(file, video, {
        start: 0,
        end: metadata.duration,
        outputWidth: plan.outputWidth,
        outputHeight: plan.outputHeight,
        includeAudio: false,
        signal,
        onProgress,
        english,
      })
      if (rendered.includesAudio) throw new Error('The local mute renderer retained an audio track.')
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, english ? `-muted${rendered.extension}` : `-stumm${rendered.extension}`),
        description: english ? 'audio removed with the local re-rendering fallback' : 'Ton mit lokalem Neurendering entfernt',
        verification: { kind: 'video', options: { width: rendered.width, height: rendered.height, expectedDuration: rendered.duration, audio: false } },
      }
    },
  })
}

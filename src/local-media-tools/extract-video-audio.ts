import type { ToolContext } from '../types'
import { required } from '../utils/dom'
import { fmtKB, replaceExtension } from '../utils/files'
import {
  LOCAL_AUDIO_MAX_DURATION_SECONDS,
  LOCAL_VIDEO_MAX_INPUT_BYTES,
  type LocalVideoMetadata,
} from '../utils/local-media-policy'
import {
  extractLosslessMp4Audio,
  instantAudioCapabilities,
  processAudioInstant,
} from '../utils/media-ui-audio'
import { mountBoundedVideoAudioTool } from './mount'
import type { AudioToolOutput } from './types'

export type VideoAudioOutputChoice = 'auto' | 'wav'

export interface VideoAudioExtractionPlan {
  start: number
  end: number
}

export function planVideoAudioExtraction(metadata: LocalVideoMetadata): VideoAudioExtractionPlan {
  if (metadata.duration > LOCAL_AUDIO_MAX_DURATION_SECONDS) {
    throw new RangeError(`Local audio extraction is limited to ${LOCAL_AUDIO_MAX_DURATION_SECONDS} seconds. Trim the video to a shorter range first.`)
  }
  return { start: 0, end: metadata.duration }
}

/** Old links may still contain the removed bitrate_kbps parameter. */
export function videoAudioPlatformNote(value: unknown, english: boolean): string | undefined {
  if (value === undefined) return undefined
  const rendered = typeof value === 'number' || typeof value === 'string' ? String(value) : ''
  return english
    ? `The obsolete bitrate setting${rendered ? ` (${rendered} kb/s)` : ''} is ignored. MP4/MOV AAC audio is copied losslessly to M4A; other sources decode offline to M4A or 16-bit PCM WAV.`
    : `Die veraltete Bitrate-Einstellung${rendered ? ` (${rendered} kbit/s)` : ''} wird ignoriert. MP4/MOV-AAC wird verlustfrei als M4A kopiert; andere Quellen werden offline zu M4A oder 16-Bit-PCM-WAV dekodiert.`
}

export function videoAudioValidationMessage(metadata: LocalVideoMetadata, english: boolean): string | undefined {
  if (metadata.duration <= LOCAL_AUDIO_MAX_DURATION_SECONDS) return undefined
  return english
    ? `This video is longer than the ${LOCAL_AUDIO_MAX_DURATION_SECONDS}-second browser-local extraction limit. Trim it first.`
    : `Dieses Video ist länger als die browserlokale Extraktionsgrenze von ${LOCAL_AUDIO_MAX_DURATION_SECONDS} Sekunden. Kürze es zuerst.`
}

export function mount(context: ToolContext): () => void {
  return mountBoundedVideoAudioTool(context, {
    id: 'videoaudio',
    capability: instantAudioCapabilities,
    controls: (prefix, english) => `
      <label class="frow">
        <span class="fl">${english ? 'Output format' : 'Ausgabeformat'}</span>
        <select class="videoaudio-select" id="${prefix}-format">
          <option value="auto" selected>${english ? 'M4A (lossless for MP4/MOV AAC; else M4A / WAV)' : 'M4A (verlustfrei bei MP4/MOV-AAC; sonst M4A / WAV)'}</option>
          <option value="wav">${english ? 'WAV (16-bit PCM, uncompressed)' : 'WAV (16-Bit-PCM, unkomprimiert)'}</option>
        </select>
      </label>
      <p class="videoaudio-note">${english ? 'For MP4/MOV videos with AAC audio, raw packets are copied instantly into an M4A container with zero re-encoding. Other containers decode offline to M4A or 16-bit PCM WAV.' : 'Bei MP4/MOV-Videos mit AAC-Ton werden die Pakete sofort und ohne Neucodierung in einen M4A-Container kopiert. Andere Container werden offline zu M4A oder 16-Bit-PCM-WAV dekodiert.'}</p>
      <p class="videoaudio-note" id="${prefix}-platform-note" hidden></p>
    `,
    initializeControls: (root, prefix, { params, locale }, invalidate) => {
      const format = required<HTMLSelectElement>(root, `#${prefix}-format`)
      if (params.format === 'wav') format.value = 'wav'
      format.addEventListener('change', invalidate)
      const note = root.querySelector<HTMLElement>(`#${prefix}-platform-note`)
      const message = videoAudioPlatformNote(params.bitrate_kbps, locale === 'en')
      if (note && message) {
        note.hidden = false
        note.textContent = message
      }
    },
    canRun: (_root, _prefix, metadata) => {
      try {
        planVideoAudioExtraction(metadata)
        return true
      } catch {
        return false
      }
    },
    validationError: (_root, _prefix, metadata, _file, english) => videoAudioValidationMessage(metadata, english),
    run: async ({ root, file, metadata, signal, english, onProgress }): Promise<AudioToolOutput> => {
      const plan = planVideoAudioExtraction(metadata)
      const choice: VideoAudioOutputChoice = required<HTMLSelectElement>(root, '#videoaudio-format').value === 'wav' ? 'wav' : 'auto'

      if (choice === 'auto') {
        const lossless = await extractLosslessMp4Audio(file, signal, onProgress)
        if (lossless) {
          return {
            blob: lossless.blob,
            name: replaceExtension(file.name, english ? '-audio.m4a' : '-ton.m4a'),
            description: `${english ? 'lossless AAC M4A (no re-encoding)' : 'verlustfreies AAC-M4A (ohne Neucodierung)'} · ${fmtKB(file.size)}`,
            expectedDuration: lossless.duration,
            format: 'm4a',
            channels: lossless.channels,
            sampleRate: lossless.sampleRate,
          }
        }
      }

      const rendered = await processAudioInstant(
        file,
        {
          start: plan.start,
          end: plan.end,
          gainDb: 0,
          fadeIn: 0,
          fadeOut: 0,
          normalize: false,
          format: choice === 'auto' ? 'm4a' : 'wav',
          signal,
          onProgress,
        },
        null,
        LOCAL_VIDEO_MAX_INPUT_BYTES,
      )
      const ext = rendered.format === 'm4a' ? '.m4a' : '.wav'
      const label = rendered.format === 'm4a'
        ? (english ? `decoded M4A (${(rendered.codec ?? 'aac').toUpperCase()})` : `dekodiertes M4A (${(rendered.codec ?? 'aac').toUpperCase()})`)
        : rendered.fellBackToWav
          ? (english ? 'decoded 16-bit WAV (M4A encoding unavailable)' : 'dekodiertes 16-Bit-WAV (M4A-Encoding nicht verfügbar)')
          : (english ? 'decoded 16-bit WAV' : 'dekodiertes 16-Bit-WAV')
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, `${english ? '-audio' : '-ton'}${ext}`),
        description: `${label} · ${fmtKB(file.size)}`,
        expectedDuration: rendered.duration,
        format: rendered.format,
        channels: rendered.channels,
        sampleRate: rendered.sampleRate,
      }
    },
  })
}

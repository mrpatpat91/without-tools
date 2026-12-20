import type { ToolContext } from '../types'
import { required } from '../utils/dom'
import { replaceExtension } from '../utils/files'
import { webCodecsVideoSupported } from '../utils/webcodecs-media'
import { chooseVideoRecorderFormat, fitVideoOutput, type LocalVideoMetadata } from '../utils/local-media-policy'
import { engineSummary, renderVideoFast } from './fast-render'
import { mountBoundedVideoTool } from './mount'
import type { VideoToolOutput } from './types'

export type BrowserVideoContainer = 'mp4' | 'webm'

export interface VideoConversionPlan {
  extension: '.mp4' | '.webm'
  outputWidth: number
  outputHeight: number
}

export function planVideoConversion(metadata: LocalVideoMetadata, target: BrowserVideoContainer): VideoConversionPlan {
  if (target !== 'mp4' && target !== 'webm') throw new RangeError('Choose MP4 or WebM for local conversion.')
  const output = fitVideoOutput(metadata.width, metadata.height)
  return { extension: `.${target}`, outputWidth: output.width, outputHeight: output.height }
}

/**
 * A target is shown only when it can record both a preserved-audio source and
 * a trackless source. Source track exposure is browser-dependent, so this
 * avoids offering a profile that becomes invalid after the user selects a
 * genuine silent/trackless local file.
 */
export function availableBrowserVideoContainers(supports: (mime: string) => boolean): BrowserVideoContainer[] {
  return (['mp4', 'webm'] as const).filter((target) => {
    const withAudio = chooseVideoRecorderFormat(supports, { audio: true, preferredExtension: `.${target}` })
    const withoutAudio = chooseVideoRecorderFormat(supports, { audio: false, preferredExtension: `.${target}` })
    return withAudio?.extension === `.${target}` && withoutAudio?.extension === `.${target}`
  })
}

export function mount(context: ToolContext): () => void {
  return mountBoundedVideoTool(context, {
    id: 'videoconvert',
    controls: (prefix, english) => `
      <label class="frow videoconvert-format"><span class="fl">${english ? 'Output container' : 'Ausgabecontainer'}</span>
        <select id="${prefix}-format"><option value="mp4">MP4</option><option value="webm">WebM</option></select>
      </label>
      <p class="videoconvert-note">${english ? 'Only MP4 or WebM is offered. The list contains only audio-preserving recorder profiles available in this browser. The finished file must decode again locally; no filename-only conversion is performed.' : 'Es werden nur MP4 oder WebM angeboten. Die Liste enthält nur audioerhaltende Recorder-Profile dieses Browsers. Die fertige Datei muss sich lokal erneut dekodieren lassen; eine reine Umbenennung findet nicht statt.'}</p>
      <p class="videoconvert-note" id="${prefix}-legacy" hidden></p>
    `,
    initializeControls: (root, prefix, { params }, invalidate) => {
      const format = required<HTMLSelectElement>(root, `#${prefix}-format`)
      const legacy = required<HTMLElement>(root, `#${prefix}-legacy`)
      const supports = (mime: string): boolean => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)
      const available: BrowserVideoContainer[] = webCodecsVideoSupported() ? ['mp4', 'webm'] : availableBrowserVideoContainers(supports)
      for (const option of [...format.options]) {
        if (!available.includes(option.value as BrowserVideoContainer)) option.remove()
      }
      const requested = typeof params.format === 'string' ? params.format : ''
      if (requested === 'mov') {
        legacy.hidden = false
        legacy.textContent = document.documentElement.lang === 'en'
          ? 'MOV is not a browser-local output option. Choose one of the listed MP4/WebM recorder profiles.'
          : 'MOV ist keine browserlokale Ausgabeoption. Bitte eines der aufgeführten MP4/WebM-Recorder-Profile wählen.'
      }
      if (!available.length) {
        format.add(new Option(document.documentElement.lang === 'en' ? 'No local audio-preserving container available' : 'Kein lokaler audioerhaltender Container verfügbar', ''))
        format.disabled = true
        legacy.hidden = false
        legacy.textContent = document.documentElement.lang === 'en'
          ? 'This browser has no local MP4/WebM recorder profile that can preserve source audio.'
          : 'Dieser Browser hat kein lokales MP4/WebM-Recorder-Profil, das Quellton erhalten kann.'
      } else {
        format.value = requested === 'webm' && available.includes('webm') ? 'webm' : available[0]
      }
      format.addEventListener('change', invalidate)
    },
    canRun: (root, prefix, metadata) => {
      const format = required<HTMLSelectElement>(root, `#${prefix}-format`)
      if (format.disabled || (format.value !== 'mp4' && format.value !== 'webm')) return false
      try {
        planVideoConversion(metadata, format.value)
        return true
      } catch {
        return false
      }
    },
    run: async ({ root, video, file, metadata, signal, english, onProgress }): Promise<VideoToolOutput> => {
      const format = required<HTMLSelectElement>(root, '#videoconvert-format')
      if (format.disabled || !format.value) throw new Error('No local audio-preserving output container is available in this browser.')
      const target: BrowserVideoContainer = format.value === 'webm' ? 'webm' : 'mp4'
      const plan = planVideoConversion(metadata, target)
      const rendered = await renderVideoFast(file, video, {
        start: 0,
        end: metadata.duration,
        outputWidth: plan.outputWidth,
        outputHeight: plan.outputHeight,
        includeAudio: true,
        preferredExtension: plan.extension,
        signal,
        onProgress,
        english,
      })
      if (rendered.extension !== plan.extension) throw new Error('The browser did not produce the requested local container.')
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, english ? `-converted${rendered.extension}` : `-konvertiert${rendered.extension}`),
        description: `${english ? `${target.toUpperCase()} decoded again locally` : `${target.toUpperCase()} lokal erneut dekodiert`} · ${audioSummary(rendered.sourceAudioPresent, rendered.includesAudio, english)} · ${engineSummary(rendered, english)}`,
        verification: { kind: 'video', options: { width: rendered.width, height: rendered.height, expectedDuration: rendered.duration, audio: rendered.includesAudio } },
      }
    },
  })
}

function audioSummary(sourcePresent: boolean, retained: boolean, english: boolean): string {
  if (retained) return english ? 'audio retained' : 'Audio beibehalten'
  if (sourcePresent) return english ? 'audio could not be copied locally' : 'Tonspur konnte lokal nicht übernommen werden'
  return english ? 'source has no audio track' : 'Quelle hat keine Tonspur'
}

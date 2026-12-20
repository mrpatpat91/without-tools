import { describe, expect, it } from 'vitest'
import { planVideoCompression } from './compress-video'
import { availableBrowserVideoContainers, planVideoConversion } from './convert-video'
import { planVideoAudioExtraction, videoAudioPlatformNote, videoAudioValidationMessage } from './extract-video-audio'
import { planMutedVideo } from './mute-video'
import { localizedRangeError, videoAudioCopy } from './mount'
import { audioProcessPlatformNote, planAudioProcess } from './process-audio'
import { parseSocialPreset, planSocialVideo } from './social-video'
import { planVideoTrim } from './trim-video'
import { planVideoGif } from './video-to-gif'

const clip = { duration: 12, width: 1920, height: 1080 }

describe('bounded local media replacement plans', () => {
  it('keeps decimal target_mb semantics for the video-compression replacement', () => {
    const plan = planVideoCompression(clip, 25, 40_000_000)
    expect(plan.requestedTargetBytes).toBe(25_000_000)
    expect(plan.targetBytes).toBe(25_000_000)
    expect(plan.outputWidth).toBe(1920)
    expect(plan.outputHeight).toBe(1080)
    const smallSource = planVideoCompression(clip, 25, 1_000_000)
    expect(smallSource.targetBytes).toBe(900_000)
    expect(smallSource.targetBytes).toBeLessThan(1_000_000)
    expect(() => planVideoCompression(clip, 269, 40_000_000)).toThrow(/envelope/i)
    expect(localizedRangeError('The compression result would not be smaller than the selected source.', true)).toBe('The browser could not create a smaller local result.')
    expect(localizedRangeError('The compression result would not be smaller than the selected source.', false)).toBe('Der Browser konnte kein kleineres lokales Ergebnis erstellen.')
  })

  it('offers only truthful MP4/WebM recorder containers and never MOV', () => {
    const webmOnly = (mime: string): boolean => mime === 'video/webm;codecs=vp8,opus' || mime === 'video/webm;codecs=vp8'
    expect(availableBrowserVideoContainers(webmOnly)).toEqual(['webm'])
    expect(planVideoConversion(clip, 'webm')).toMatchObject({ extension: '.webm' })
    expect(() => planVideoConversion(clip, 'mov' as never)).toThrow(/MP4|WebM/i)
  })

  it('builds a decoded-timestamp trim plan with a real end boundary', () => {
    expect(planVideoTrim(clip, '0:01.25', '0:03.5')).toMatchObject({ start: 1.25, end: 3.5 })
    expect(() => planVideoTrim(clip, '8', '7')).toThrow(/valid start and end/i)
  })

  it('keeps GIF, mute and social tools as distinct bounded processors', () => {
    expect(planVideoGif(clip, 0, 4, 12, 480)).toEqual({ start: 0, duration: 4, fps: 12, width: 480 })
    expect(() => planVideoGif(clip, 0, 31, 12, 480)).toThrow(/valid local GIF/i)
    expect(planMutedVideo(clip)).toEqual({ outputWidth: 1920, outputHeight: 1080 })
    expect(planSocialVideo(clip, 'vertical', 'fill')).toEqual({ width: 1080, height: 1920, mode: 'fill' })
    expect(planSocialVideo(clip, 'portrait', 'fill')).toEqual({ width: 1080, height: 1350, mode: 'fill' })
    expect(planSocialVideo(clip, 'square', 'fit')).toEqual({ width: 1080, height: 1080, mode: 'fit' })
    expect(planSocialVideo(clip, 'landscape', 'fill')).toEqual({ width: 1920, height: 1080, mode: 'fill' })
    expect(parseSocialPreset('4:5')).toBe('portrait')
    expect(parseSocialPreset('16:9')).toBe('landscape')
    expect(parseSocialPreset('1:1')).toBe('square')
    expect(parseSocialPreset('unknown')).toBe('vertical')
    expect(planSocialVideo({ duration: 1, width: 1, height: 4096 }, 'square', 'fill')).toEqual({ width: 1080, height: 1080, mode: 'fill' })
    expect(() => planSocialVideo({ duration: 1, width: 1, height: 4096 }, 'square', 'fit')).toThrow(/aspect ratio/i)
    expect(() => planSocialVideo({ duration: 1, width: 4096, height: 1 }, 'vertical', 'fit')).toThrow(/aspect ratio/i)
  })

  it('keeps video-audio extraction and audio-process behavior explicit', () => {
    expect(planVideoAudioExtraction(clip)).toEqual({ start: 0, end: 12 })
    expect(() => planVideoAudioExtraction({ ...clip, duration: 300.001 })).toThrow(/300 seconds/i)
    expect(videoAudioValidationMessage({ ...clip, duration: 301 }, true)).toContain('300-second')
    expect(videoAudioValidationMessage({ ...clip, duration: 300 }, true)).toBeUndefined()
    expect(videoAudioCopy(true).localNote).toContain('Raw video: 512 MiB')
    expect(videoAudioCopy(true).localNote).toContain('≤300 s')
    expect(videoAudioCopy(true).localNote).toContain('≤115 MiB')
    expect(videoAudioCopy(true).localNote).toContain('≤128 MiB')
    expect(videoAudioCopy(false).localNote).toContain('Rohvideo: 512 MiB')
    expect(planAudioProcess(12, '', '', false)).toEqual({ start: 0, end: 12, normalize: false, gainDb: 0, fadeIn: 0, fadeOut: 0, format: 'wav' })
    expect(planAudioProcess(12, '1', '2.5', true, { gainDb: 3.5, fadeIn: 0.5, fadeOut: 0.25, format: 'm4a' })).toEqual({
      start: 1,
      end: 2.5,
      normalize: true,
      gainDb: 3.5,
      fadeIn: 0.5,
      fadeOut: 0.25,
      format: 'm4a',
    })
    expect(() => planAudioProcess(12, '8', '7', false)).toThrow(/range/i)
    expect(() => planAudioProcess(12, '0', '5', false, { gainDb: 30 })).toThrow(/gain/i)
    expect(() => planAudioProcess(12, '0', '5', false, { fadeIn: -1 })).toThrow(/fade/i)
  })

  it('handles obsolete deep-link format parameters truthfully', () => {
    expect(videoAudioPlatformNote(192, true)).toContain('16-bit PCM WAV')
    expect(videoAudioPlatformNote(undefined, true)).toBeUndefined()
    expect(audioProcessPlatformNote('mp3', true)).toContain('WAV')
    expect(audioProcessPlatformNote('m4a', false)).toBeUndefined()
    expect(audioProcessPlatformNote('wav', true)).toBeUndefined()
  })
})

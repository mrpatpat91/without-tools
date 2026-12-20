import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  avcCodecString,
  defaultBitrate,
  demuxMp4,
  estimateFrameRate,
  isLikelyMp4,
  losslessCutWindow,
  mp4MuxerAudioCodec,
  mp4MuxerVideoCodec,
  remuxMp4Lossless,
  rotationFromMatrix,
  videoSampleWindow,
} from './webcodecs-media'

const fixture = readFileSync(new URL('../fixtures/media/tiny-h264-aac.mp4', import.meta.url))

function fixtureFile(): File {
  return new File([fixture], 'tiny.mp4', { type: 'video/mp4' })
}

function samples(times: number[], syncEvery: number) {
  return times.map((time, index) => ({ cts: time * 1000, dts: time * 1000, timescale: 1000, duration: 100, is_sync: index % syncEvery === 0 }))
}

describe('webcodecs media helpers', () => {
  it('derives clockwise rotation from ISO-BMFF matrices', () => {
    expect(rotationFromMatrix([65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824])).toBe(0)
    expect(rotationFromMatrix([0, 65536, 0, -65536, 0, 0, 0, 0, 1073741824])).toBe(90)
    expect(rotationFromMatrix([-65536, 0, 0, 0, -65536, 0, 0, 0, 1073741824])).toBe(180)
    expect(rotationFromMatrix([0, -65536, 0, 65536, 0, 0, 0, 0, 1073741824])).toBe(270)
    expect(rotationFromMatrix(undefined)).toBe(0)
  })

  it('selects a B-frame-safe decode window from the previous keyframe', () => {
    const list = samples([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], 3)
    expect(videoSampleWindow(list, 0.35, 0.65)).toEqual([3, 9])
    expect(videoSampleWindow(list, 0, 10)).toEqual([0, 10])
    expect(videoSampleWindow([], 0, 1)).toEqual([0, 0])
  })

  it('aligns lossless cuts to the keyframe at or before the start', () => {
    const list = samples([0, 0.1, 0.2, 0.3, 0.4, 0.5], 2)
    const cut = losslessCutWindow(list, 0.25, 0.45)
    expect(cut).toMatchObject({ from: 2, to: 5, actualStart: 0.2 })
    expect(cut?.actualEnd).toBeCloseTo(0.45)
  })

  it('maps codec strings to muxer codecs and recognises MP4 sources', () => {
    expect(mp4MuxerVideoCodec('avc1.64001f')).toBe('avc')
    expect(mp4MuxerVideoCodec('hvc1.1.6.L93.B0')).toBe('hevc')
    expect(mp4MuxerVideoCodec('vp09.00.10.08')).toBe('vp9')
    expect(mp4MuxerVideoCodec('mp4v.20.9')).toBeNull()
    expect(mp4MuxerAudioCodec('mp4a.40.2')).toBe('aac')
    expect(mp4MuxerAudioCodec('opus')).toBe('opus')
    expect(mp4MuxerAudioCodec('ac-3')).toBeNull()
    expect(isLikelyMp4({ name: 'clip.MOV', type: '' })).toBe(true)
    expect(isLikelyMp4({ name: 'clip.webm', type: 'video/webm' })).toBe(false)
  })

  it('picks H.264 levels and bounded bitrates by output size', () => {
    expect(avcCodecString(1920, 1080)).toBe('avc1.640028')
    expect(avcCodecString(3840, 2160)).toBe('avc1.640033')
    expect(defaultBitrate(16, 16, 1)).toBe(500_000)
    expect(defaultBitrate(7680, 4320, 60)).toBe(40_000_000)
  })

  it('demuxes a real H.264/AAC MP4 including its display rotation', async () => {
    const demuxed = await demuxMp4(fixtureFile())
    expect(demuxed).not.toBeNull()
    expect(demuxed?.rotation).toBe(90)
    expect(demuxed?.video?.info.codec).toMatch(/^avc1\./)
    expect(demuxed?.video?.description?.byteLength).toBeGreaterThan(8)
    expect(demuxed?.video?.samples.length).toBe(20)
    expect(estimateFrameRate(demuxed!.video!)).toBeCloseTo(10, 0)
    expect(demuxed?.audio?.info.codec).toMatch(/^mp4a\.40\./)
    expect(demuxed?.audio?.description?.byteLength).toBeGreaterThan(0)
  })

  it('removes audio losslessly and keeps every encoded video packet', async () => {
    const source = await demuxMp4(fixtureFile())
    const result = await remuxMp4Lossless(fixtureFile(), { dropAudio: true })
    expect(result?.removedAudioTracks).toBe(1)
    expect(result).toMatchObject({ width: 48, height: 64 })
    const output = await demuxMp4(new File([result!.blob], 'muted.mp4', { type: 'video/mp4' }))
    expect(output?.audio).toBeUndefined()
    expect(output?.rotation).toBe(90)
    expect(output?.video?.samples.length).toBe(source?.video?.samples.length)
    const before = source!.video!.samples.map((sample) => Buffer.from(sample.data).toString('hex'))
    const after = output!.video!.samples.map((sample) => Buffer.from(sample.data).toString('hex'))
    expect(after).toEqual(before)
  })

  it('cuts losslessly on keyframes and keeps the audio packets in range', async () => {
    const result = await remuxMp4Lossless(fixtureFile(), { dropAudio: false, start: 0.6, end: 1.4 })
    expect(result).not.toBeNull()
    expect(result!.actualStart).toBeCloseTo(0.5, 5)
    const output = await demuxMp4(new File([result!.blob], 'cut.mp4', { type: 'video/mp4' }))
    expect(output?.video?.samples[0].is_sync).toBe(true)
    expect(output?.video?.samples.length).toBeGreaterThanOrEqual(9)
    expect(output?.video?.samples.length).toBeLessThan(20)
    expect(output?.audio?.samples.length).toBeGreaterThan(0)
  })
})

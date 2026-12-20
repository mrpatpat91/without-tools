import { describe, expect, it } from 'vitest'
import { LOCAL_GIF_MAX_OUTPUT_BYTES } from './local-media-policy'
import { GifWriter, assertLocalGifBlobEnvelope, assertLocalGifVerificationOptions, finishGifBlob, inspectGif, planGifFrameDelays, verifyLocalGifResult } from './local-gif'

describe('first-party bounded GIF writer', () => {
  it('writes an animated GIF89a with a deterministic global palette', () => {
    const writer = new GifWriter(2, 1, 8)
    writer.addRgba(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]))
    writer.addRgba(new Uint8ClampedArray([0, 0, 255, 255, 255, 255, 255, 255]))
    const bytes = writer.finish()
    expect(inspectGif(bytes)).toEqual({ width: 2, height: 1, frames: 2, looped: true, delaysCentiseconds: [8, 8], duration: .16 })
    expect(String.fromCharCode(...bytes.subarray(0, 6))).toBe('GIF89a')
    expect(bytes.at(-1)).toBe(0x3b)
  })

  it('rejects source pixels that do not match the bounded canvas', () => {
    const writer = new GifWriter(2, 2, 10)
    expect(() => writer.addRgba(new Uint8ClampedArray(3))).toThrow(/pixels/i)
  })

  it('copies the result into Blob ownership before wiping the finished byte buffer', async () => {
    const writer = new GifWriter(1, 1, 10)
    writer.addRgba(new Uint8ClampedArray([255, 0, 0, 255]))
    const bytes = writer.finish()
    const blob = finishGifBlob(bytes)
    expect([...bytes].every((value) => value === 0)).toBe(true)
    expect(inspectGif(new Uint8Array(await blob.arrayBuffer()))).toMatchObject({ width: 1, height: 1, frames: 1 })
  })

  it('distributes centisecond delays so requested GIF duration is truthful', () => {
    const delays = planGifFrameDelays(.5, 6)
    expect(delays).toEqual([8, 8, 9, 8, 8, 9])
    expect(delays.reduce((total, delay) => total + delay, 0)).toBe(50)
    expect(() => planGifFrameDelays(.001, 1)).toThrow(/timing/i)
  })

  it('rejects an oversized verification Blob before allocating its bytes', () => {
    const oversized = { type: 'image/gif', size: LOCAL_GIF_MAX_OUTPUT_BYTES + 1 }
    expect(() => assertLocalGifBlobEnvelope(oversized)).toThrow(/size limit/i)
    expect(() => assertLocalGifBlobEnvelope({ type: 'image/png', size: 20 })).toThrow(/invalid/i)
  })

  it('rejects verifier decode bombs before ImageDecoder can allocate them', () => {
    expect(() => assertLocalGifVerificationOptions({ width: 640, height: 640, frames: 450, duration: 30 })).not.toThrow()
    expect(() => assertLocalGifVerificationOptions({ width: 65_535, height: 65_535, frames: 1, duration: 1 })).toThrow(/envelope/i)
    expect(() => assertLocalGifVerificationOptions({ width: 640, height: 640, frames: 451, duration: 1 })).toThrow(/envelope/i)
    expect(() => assertLocalGifVerificationOptions({ width: 640, height: 640, frames: 1, duration: 30.001 })).toThrow(/envelope/i)
  })

  it('verifies valid GIF89a structurally when ImageDecoder is absent (Safari/Firefox fallback)', async () => {
    const writer = new GifWriter(2, 1, 10)
    writer.addRgba(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]))
    writer.addRgba(new Uint8ClampedArray([0, 0, 255, 255, 255, 255, 255, 255]))
    const blob = finishGifBlob(writer.finish())
    const verified = await verifyLocalGifResult(blob, { width: 2, height: 1, frames: 2, duration: .2 })
    expect(verified).toEqual({ width: 2, height: 1, frames: 2 })
    await expect(verifyLocalGifResult(blob, { width: 2, height: 1, frames: 3, duration: .2 })).rejects.toThrow(/structure/i)
  })
})

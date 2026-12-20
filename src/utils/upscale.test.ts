import { describe, expect, it } from 'vitest'
import {
  applyDetailBoost,
  createUpscaleTilePlan,
  fitUpscaleWorkingSize,
  imageDataToNchw,
  reflectIndex,
  SESR_INPUT_EDGE,
  SESR_OUTPUT_EDGE,
  tileSourceRegion,
  tensorToRgbaCore,
  UPSCALE_TILE_CORE,
  UPSCALE_TILE_PAD,
  upscaleDimensions,
} from './upscale'
import { readFileSync } from 'node:fs'
import { readBoundedResponse } from '../tools/upscale'

describe('AMD SESR tile preparation', () => {
  it('covers every source pixel once with fixed model input dimensions', () => {
    const tiles = createUpscaleTilePlan(257, 129)
    expect(tiles).toHaveLength(2)
    expect(UPSCALE_TILE_CORE).toBe(240)
    expect(UPSCALE_TILE_PAD).toBe(8)
    expect(new Set(tiles.map(({ inputWidth, inputHeight }) => `${inputWidth}x${inputHeight}`))).toEqual(new Set(['256x256']))

    const coverage = new Uint8Array(257 * 129)
    for (const tile of tiles) {
      for (let y = tile.y; y < tile.y + tile.height; y += 1) {
        for (let x = tile.x; x < tile.x + tile.width; x += 1) coverage[y * 257 + x] += 1
      }
    }
    expect([...coverage].every((count) => count === 1)).toBe(true)
  })

  it('reflect-pads tiles instead of introducing transparent borders', () => {
    const source = new Uint8ClampedArray([
      10, 20, 30, 255,
      40, 50, 60, 128,
    ])
    const tile = createUpscaleTilePlan(2, 1)[0]
    const region = tileSourceRegion(tile, 2, 1, 1)
    const tensor = imageDataToNchw(source, region, tile, 1)
    const plane = tile.inputWidth * tile.inputHeight
    const expectedRed = [
      40 * (128 / 255) + 255 * (127 / 255),
      10,
      40 * (128 / 255) + 255 * (127 / 255),
      10,
    ]
    expectedRed.forEach((expected, index) => expect(tensor[index]).toBeCloseTo(expected))
    expect(tensor[plane]).toBeCloseTo(50 * (128 / 255) + 255 * (127 / 255))
    expect(tensor[plane * 2]).toBeCloseTo(60 * (128 / 255) + 255 * (127 / 255))
    expect([-3, -2, -1, 0, 1, 2, 3, 4, 5].map((index) => reflectIndex(index, 3))).toEqual([1, 2, 1, 0, 1, 2, 1, 0, 1])
  })

  it('extracts only the padded model core and preserves source alpha', () => {
    const tile = createUpscaleTilePlan(1, 1)[0]
    const width = SESR_OUTPUT_EDGE
    const height = SESR_OUTPUT_EDGE
    const plane = width * height
    const tensor = new Float32Array(plane * 3)
    const coreOffset = UPSCALE_TILE_PAD * 2 * SESR_OUTPUT_EDGE + UPSCALE_TILE_PAD * 2
    tensor[coreOffset] = 64
    tensor[plane + coreOffset] = 128
    tensor[plane * 2 + coreOffset] = 300
    const rgba = tensorToRgbaCore(tensor, width, height, new Uint8ClampedArray([0, 0, 0, 77]), tile)

    expect([rgba.width, rgba.height]).toEqual([2, 2])
    expect([...rgba.data.slice(0, 4)]).toEqual([64, 128, 255, 77])
    expect([...rgba.data].filter((_value, index) => index % 4 === 3).every((alpha) => alpha === 77)).toBe(true)
  })

  it('reads only the small source region needed for each padded tile', () => {
    const first = createUpscaleTilePlan(1000, 700)[0]
    const middle = createUpscaleTilePlan(1000, 700).find(({ x, y }) => x === 240 && y === 240)
    expect(tileSourceRegion(first, 1000, 700)).toEqual({ x: 0, y: 0, width: 248, height: 248, imageWidth: 1000, imageHeight: 700 })
    expect(tileSourceRegion(middle!, 1000, 700)).toEqual({ x: 232, y: 232, width: 256, height: 256, imageWidth: 1000, imageHeight: 700 })
  })

  it('reports exact 2x and 4x export dimensions and refuses unsupported scales', () => {
    expect(upscaleDimensions(333, 222, 2)).toEqual({ width: 666, height: 444, pixels: 295_704 })
    expect(upscaleDimensions(333, 222, 4)).toEqual({ width: 1332, height: 888, pixels: 1_182_816 })
    expect(() => upscaleDimensions(10, 10, 3)).toThrow('Unsupported scale')
    expect(() => upscaleDimensions(10, 10, 8)).toThrow('Unsupported scale')
  })

  it('auto-fits working source dimensions so 2x and 4x stay within 8192 px / 64 MP limits', () => {
    expect(fitUpscaleWorkingSize(1200, 800, 2)).toEqual({ width: 1200, height: 800, wasFitted: false })
    expect(fitUpscaleWorkingSize(1200, 800, 4)).toEqual({ width: 1200, height: 800, wasFitted: false })
    const fitted4x = fitUpscaleWorkingSize(4000, 2000, 4)
    expect(fitted4x.wasFitted).toBe(true)
    expect(fitted4x.width).toBeLessThanOrEqual(2048)
    expect(fitted4x.height).toBeLessThanOrEqual(2048)
    expect(fitted4x.width * 4).toBeLessThanOrEqual(8192)
    expect(fitted4x.width * fitted4x.height * 16).toBeLessThanOrEqual(64_000_000)
  })

  it('applies edge-preserving detail boost while preserving alpha and flat regions', () => {
    const flat = new Uint8ClampedArray(3 * 3 * 4)
    for (let i = 0; i < 9; i += 1) {
      flat[i * 4] = 120
      flat[i * 4 + 1] = 120
      flat[i * 4 + 2] = 120
      flat[i * 4 + 3] = 200
    }
    const flatCopy = new Uint8ClampedArray(flat)
    applyDetailBoost(flatCopy, 3, 3, 'crisp')
    expect([...flatCopy]).toEqual([...flat])

    const edge = new Uint8ClampedArray(flat)
    // Bright center pixel creates an edge above threshold
    edge[4 * 4] = 200
    edge[4 * 4 + 1] = 200
    edge[4 * 4 + 2] = 200
    edge[4 * 4 + 3] = 180
    applyDetailBoost(edge, 3, 3, 'strong')
    expect(edge[4 * 4]).toBeGreaterThan(200)
    expect(edge[4 * 4 + 3]).toBe(180)
  })

  it('runs the pinned single-thread JSEP runtime and bounded SESR model inside a dedicated WebGPU+WASM worker', () => {
    const tool = readFileSync(new URL('../tools/upscale.ts', import.meta.url), 'utf8')
    const worker = readFileSync(new URL('../workers/upscale.worker.ts', import.meta.url), 'utf8')
    const protocol = readFileSync(new URL('./upscale-worker-protocol.ts', import.meta.url), 'utf8')

    expect(tool).toContain("new URL('../workers/upscale.worker.ts', import.meta.url)")
    expect(tool).toContain('function selectedScale(): UpscaleScale')
    expect(protocol).toContain("export const UPSCALE_ORT_RUNTIME_BASE = '/vendor/onnxruntime/v1.21.0-jsep-single-thread/'")
    expect(protocol).toContain("export const UPSCALE_MODEL_URL = '/vendor/upscale/sesr_nchw_fp32.onnx'")
    expect(protocol).toContain('export const MAX_UPSCALE_INPUT_BYTES = 50 * 1024 * 1024')
    expect(protocol).toContain('export const MAX_UPSCALE_MODEL_BYTES = 512 * 1024')
    expect(worker).toContain('ort-wasm-simd.jsep.wasm')
    expect(worker).toContain('ort-wasm-simd.jsep.mjs')
    expect(worker).toContain('ort.env.wasm.numThreads = 1')
    expect(worker).toContain('ort.env.wasm.proxy = false')
    expect(worker).toContain("await import('onnxruntime-web/webgpu')")
    expect(worker).toContain("await import('onnxruntime-web/wasm')")
    expect(worker).toContain("executionProviders: ['webgpu']")
    expect(worker).toContain("executionProviders: ['wasm']")
    expect(worker).toContain('tensorWidth !== SESR_OUTPUT_EDGE')
    expect(worker).not.toContain('ort-wasm-simd-threaded')
  })

  it('keeps literal 0…255 RGB values in the model tensor', () => {
    const tile = createUpscaleTilePlan(1, 1)[0]
    const region = tileSourceRegion(tile, 1, 1)
    const tensor = imageDataToNchw(new Uint8ClampedArray([12, 34, 56, 255]), region, tile)
    const plane = SESR_INPUT_EDGE * SESR_INPUT_EDGE
    expect(tensor[0]).toBe(12)
    expect(tensor[plane]).toBe(34)
    expect(tensor[plane * 2]).toBe(56)
  })

  it('accepts a chunked local model response without Content-Length but rejects declared oversize assets', async () => {
    await expect(readBoundedResponse(new Response(new Uint8Array([1, 2, 3])), 3)).resolves.toEqual(new Uint8Array([1, 2, 3]))
    await expect(readBoundedResponse(new Response(new Uint8Array([1]), { headers: { 'content-length': '4' } }), 3)).rejects.toThrow('safe size limit')
  })
})

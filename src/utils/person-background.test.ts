import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  MAX_PERSON_BACKGROUND_INPUT_BYTES,
  MAX_PERSON_BACKGROUND_OUTPUT_BYTES,
  MAX_PERSON_BACKGROUND_WORKING_BYTES,
  NoProminentPersonError,
  createPersonAlphaMask,
  createPersonBackgroundPlan,
  modelCanvasSourceCoordinate,
  multiplySourceAlpha,
  personMaskAlpha,
} from './person-background'
import { isFixedLocalModelUrl, isTrustedFixedModelResponse, readBoundedMaskData, verifyFixedLocalModelBytes } from './person-background-runtime'

class TestImageData {
  readonly data: Uint8ClampedArray
  readonly width: number
  readonly height: number

  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data
    this.width = width
    this.height = height
  }
}

describe('local prominent-person background envelope', () => {
  it('keeps a 50 MP source-derived 16 MP working image inside the explicit plan and rejects bombs', () => {
    expect(MAX_PERSON_BACKGROUND_INPUT_BYTES).toBe(50 * 1024 * 1024)
    expect(MAX_PERSON_BACKGROUND_OUTPUT_BYTES).toBe(64 * 1024 * 1024)
    expect(createPersonBackgroundPlan(4096, 3072)).toMatchObject({ pixels: 12_582_912 })
    expect(createPersonBackgroundPlan(4096, 3906).estimatedWorkingBytes).toBeLessThan(MAX_PERSON_BACKGROUND_WORKING_BYTES)
    expect(createPersonBackgroundPlan(4000, 4000).estimatedWorkingBytes).toBeLessThan(MAX_PERSON_BACKGROUND_WORKING_BYTES)
    expect(createPersonBackgroundPlan(4000, 4000).estimatedWorkingBytes).toBeLessThan(208 * 1024 * 1024)
    expect(() => createPersonBackgroundPlan(4097, 1)).toThrow(RangeError)
    expect(() => createPersonBackgroundPlan(4096, 4097)).toThrow(RangeError)
    expect(() => createPersonBackgroundPlan(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError)
    expect(modelCanvasSourceCoordinate(0, 0, 4000, 3000)).toEqual({ x: 0, y: 0 })
    expect(modelCanvasSourceCoordinate(256, 256, 4000, 3000)).toEqual({ x: 4000, y: 3000 })
    expect(modelCanvasSourceCoordinate(128, 64, 4000, 3000)).toEqual({ x: 2000, y: 750 })
  })

  it('creates a tiny soft alpha plane, preserves source transparency, and rejects no-person masks', () => {
    const original = globalThis.ImageData
    Object.assign(globalThis, { ImageData: TestImageData })
    try {
      const mask = createPersonAlphaMask(new Float32Array(20).fill(0.7), 5, 4)
      expect(Array.from(mask.data.slice(0, 16))).toEqual([
        255, 255, 255, 236,
        255, 255, 255, 236,
        255, 255, 255, 236,
        255, 255, 255, 236,
      ])
      expect(multiplySourceAlpha(255, personMaskAlpha(0.7))).toBe(236)
      expect(multiplySourceAlpha(128, personMaskAlpha(0.7))).toBe(118)
      expect(personMaskAlpha(0.9)).toBe(255)
      expect(multiplySourceAlpha(0, personMaskAlpha(1))).toBe(0)
      expect(() => createPersonAlphaMask(new Float32Array(20), 5, 4)).toThrow(NoProminentPersonError)
      expect(() => createPersonAlphaMask(Float32Array.from({ length: 20 }, (_, index) => index === 0 ? Number.NaN : 0.7), 5, 4)).toThrow(RangeError)
      expect(() => createPersonAlphaMask(Float32Array.from({ length: 20 }, (_, index) => index === 0 ? Number.POSITIVE_INFINITY : 0.7), 5, 4)).toThrow(RangeError)
      expect(() => createPersonAlphaMask(new Float32Array(19).fill(0.7), 5, 4)).toThrow(RangeError)
      expect(() => createPersonAlphaMask(new Float32Array(20).fill(0.7), 5, 4, 1)).toThrow(RangeError)
    } finally {
      Object.assign(globalThis, { ImageData: original })
    }
  })

  it('wipes a late mask readback after timeout or cancellation', async () => {
    let resolveTimeout: (value: Float32Array) => void = () => undefined
    const afterTimeout = new Promise<Float32Array>((resolve) => { resolveTimeout = resolve })
    await expect(readBoundedMaskData(afterTimeout, undefined, 1)).rejects.toMatchObject({ name: 'LocalPersonTimeoutError' })
    const timeoutValues = new Float32Array([0.2, 0.8])
    resolveTimeout(timeoutValues)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(Array.from(timeoutValues)).toEqual([0, 0])

    const controller = new AbortController()
    let resolveAbort: (value: Float32Array) => void = () => undefined
    const afterAbort = new Promise<Float32Array>((resolve) => { resolveAbort = resolve })
    const aborted = readBoundedMaskData(afterAbort, controller.signal, 1000)
    controller.abort()
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' })
    const abortValues = new Float32Array([0.4, 0.6])
    resolveAbort(abortValues)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(Array.from(abortValues)).toEqual([0, 0])
  })

  it('pins only the reviewed TFJS path and same-origin model URLs', () => {
    const runtime = readFileSync(new URL('./person-background-runtime.ts', import.meta.url), 'utf8')
    const tool = readFileSync(new URL('../deferred/person-background.ts', import.meta.url), 'utf8')
    expect(runtime).toContain("const GENERAL_MODEL_URL = '/vendor/person-background/general-a5d7ce9e/model.json'")
    expect(runtime).toContain("import('@tensorflow/tfjs-core')")
    expect(runtime).toContain("import('@tensorflow/tfjs-converter')")
    expect(runtime).toContain("import('@tensorflow/tfjs-backend-webgl')")
    expect(runtime).not.toMatch(/@mediapipe|selfie_segmentation|https?:\/\/|\.wasm|new\s+Function|\beval\s*\(/iu)
    expect(tool).toContain("oversizePolicy: 'downscale'")
    expect(runtime).toContain("contextCanvas.addEventListener('webglcontextlost'")
    expect(runtime).toContain("typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas")
    expect(runtime).toContain('mask?.dispose()')
    expect(runtime).toContain('assertNotAborted(operationSignal)')
    expect(runtime).not.toContain('tf.disposeVariables()')
    expect(runtime).toContain("tf.getBackend() !== 'webgl'")
    expect(runtime).toContain("tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', 0)")
    expect(runtime).toContain("tf.env().getNumber('WEBGL_DELETE_TEXTURE_THRESHOLD') !== 0")
    expect(runtime).not.toContain('resizeBilinear(foreground')
    expect(runtime).not.toContain('tf.browser.fromPixels(source')
    expect(runtime).toContain('tf.browser.fromPixels(modelCanvas, 3)')
    expect(runtime).toContain('context.drawImage(source, 0, 0, PERSON_BACKGROUND_MODEL_EDGE, PERSON_BACKGROUND_MODEL_EDGE)')
    expect(runtime).not.toContain('tf.image.transform(')
    expect(runtime).toContain('width: PERSON_BACKGROUND_MODEL_EDGE')
    expect(runtime).toContain('credentials: \'same-origin\'')
    expect(runtime).toContain("redirect: 'error'")
    expect(runtime).toContain("response.type === 'basic'")
    expect(runtime).toContain('fetchFixedLocalModelAsset(input, init, loading.signal)')
    expect(runtime).toContain('MODEL_LOAD_TIMEOUT_MS')
    expect(runtime).toContain('MASK_READBACK_TIMEOUT_MS')
    expect(runtime).toContain('readBoundedMaskData(mask.data(), operationSignal')
    expect(tool).toContain('controller?.abort()')
    expect(tool).toContain('segmenter?.dispose()')
    expect(tool).toContain('assertCurrent(current, currentController.signal)')
    expect(tool).toContain("maxInputBytes: MAX_PERSON_BACKGROUND_INPUT_BYTES")
    expect(tool).toContain("oversizePolicy: 'downscale'")
    expect(tool).toContain("globalCompositeOperation = 'destination-in'")
    expect(tool).not.toContain('getImageData(')
    expect(tool).toContain('releaseCanvas(alphaMask)')
    expect(tool).toContain('decoded.dispose()')
    expect(tool).toContain('decoded = null')
    expect(tool).toContain('boundedPngBlob(output, currentController.signal)')
    expect(tool).not.toContain('canvasBlob(')
    expect(tool).not.toContain('toDataURL(')
    expect(tool).toContain('50 MiB')
    expect(tool).toContain('small or distant people can be rejected')
    expect(tool).not.toContain('50 MB')
  })

  it('allows GraphModel to fetch only the two fixed same-origin model bytes', () => {
    const base = 'https://without.tools'
    expect(isFixedLocalModelUrl('/vendor/person-background/general-a5d7ce9e/model.json', base)).toBe(true)
    expect(isFixedLocalModelUrl('/vendor/person-background/general-a5d7ce9e/group1-shard1of1.bin', base)).toBe(true)
    expect(isFixedLocalModelUrl('https://without.tools/vendor/person-background/general-a5d7ce9e/model.json', base)).toBe(true)
    expect(isFixedLocalModelUrl('https://tfhub.dev/model.json', base)).toBe(false)
    expect(isFixedLocalModelUrl('/vendor/person-background/general-a5d7ce9e/model.json?cache=1', base)).toBe(false)
    expect(isFixedLocalModelUrl('/vendor/person-background/models/landscape/model.json', base)).toBe(false)
    expect(isTrustedFixedModelResponse({ ok: true, type: 'basic', url: `${base}/vendor/person-background/general-a5d7ce9e/model.json` }, base)).toBe(true)
    expect(isTrustedFixedModelResponse({ ok: true, type: 'cors', url: `${base}/vendor/person-background/general-a5d7ce9e/model.json` }, base)).toBe(false)
    expect(isTrustedFixedModelResponse({ ok: false, type: 'basic', url: `${base}/vendor/person-background/general-a5d7ce9e/model.json` }, base)).toBe(false)
    expect(isTrustedFixedModelResponse({ ok: true, type: 'basic', url: 'https://tfhub.dev/model.json' }, base)).toBe(false)
  })

  it('verifies the reviewed general model bytes and exact two-channel signature', () => {
    const expected = new Map([
      ['../vendor/person-background/models/general/model.json', '5e565b8b98f68cbab0a2647dee1141a9f6d6c2216800888bda1ff84e8e29bcc6'],
      ['../vendor/person-background/models/general/group1-shard1of1.bin', 'a20335f8a7fc4aa51d4911252611344c4c240dfd10a3ea2a99e1285e27b338cb'],
    ])
    for (const [relative, hash] of expected) {
      expect(createHash('sha256').update(readFileSync(new URL(relative, import.meta.url))).digest('hex')).toBe(hash)
    }
    const model = JSON.parse(readFileSync(new URL('../vendor/person-background/models/general/model.json', import.meta.url), 'utf8'))
    expect(model.signature.inputs.input_1.tensorShape.dim.map((dimension: { size: string }) => Number(dimension.size))).toEqual([-1, 256, 256, 3])
    expect(model.signature.outputs['tf.concat'].tensorShape.dim.map((dimension: { size: string }) => Number(dimension.size))).toEqual([-1, 256, 256, 2])
    expect(model.weightsManifest[0].paths).toEqual(['group1-shard1of1.bin'])
  })

  it('rejects altered, wrong-sized, and cancelled model bytes before GraphModel can read them', async () => {
    const base = 'https://without.tools'
    const url = `${base}/vendor/person-background/general-a5d7ce9e/model.json`
    const good = readFileSync(new URL('../vendor/person-background/models/general/model.json', import.meta.url))
    await expect(verifyFixedLocalModelBytes(url, good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength), undefined, base)).resolves.toBeUndefined()
    await expect(verifyFixedLocalModelBytes(url, good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength - 1), undefined, base)).rejects.toThrow(/byte length/u)
    const altered = Uint8Array.from(good)
    altered[0] ^= 1
    await expect(verifyFixedLocalModelBytes(url, altered.buffer, undefined, base)).rejects.toThrow(/hash/u)
    const controller = new AbortController()
    controller.abort()
    await expect(verifyFixedLocalModelBytes(url, good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength), controller.signal, base)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

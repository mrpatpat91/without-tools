import { afterEach, describe, expect, it, vi } from 'vitest'
import { canvasBlob, dataUrlToBlob } from './image'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('canvas export fallback', () => {
  it('turns base64 and URL-encoded local canvas data into blobs', async () => {
    const base64 = dataUrlToBlob('data:image/png;base64,AQID')
    const plain = dataUrlToBlob('data:text/plain,Gr%C3%BC%C3%9Fe')

    expect(base64.type).toBe('image/png')
    expect(Array.from(new Uint8Array(await base64.arrayBuffer()))).toEqual([1, 2, 3])
    expect(await plain.text()).toBe('Grüße')
  })

  it('accepts an immediate toBlob result and clears its watchdog', async () => {
    vi.useFakeTimers()
    stubTimerWindow()
    const expected = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
    const canvas = {
      toBlob: vi.fn((callback: BlobCallback) => { callback(expected) }),
      toDataURL: vi.fn(),
    } as unknown as HTMLCanvasElement

    await expect(canvasBlob(canvas, 'image/png')).resolves.toBe(expected)
    expect(canvas.toBlob).toHaveBeenCalledOnce()
    expect(canvas.toDataURL).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('recovers after the watchdog through one valid data URL fallback', async () => {
    vi.useFakeTimers()
    stubTimerWindow()
    let lateCallback: BlobCallback | undefined
    const canvas = {
      toBlob: vi.fn((callback: BlobCallback) => { lateCallback = callback }),
      toDataURL: vi.fn(() => 'data:image/png;base64,AQID'),
    } as unknown as HTMLCanvasElement

    const pending = canvasBlob(canvas, 'image/png')
    await vi.advanceTimersByTimeAsync(30_000)

    const recovered = await pending
    expect(recovered.type).toBe('image/png')
    expect(Array.from(new Uint8Array(await recovered.arrayBuffer()))).toEqual([1, 2, 3])
    expect(canvas.toDataURL).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)

    lateCallback?.(new Blob([new Uint8Array([9])], { type: 'image/png' }))
    expect(Array.from(new Uint8Array(await recovered.arrayBuffer()))).toEqual([1, 2, 3])
    expect(canvas.toDataURL).toHaveBeenCalledOnce()
  })

  it('rejects after the watchdog when both canvas export paths fail', async () => {
    vi.useFakeTimers()
    stubTimerWindow()
    let lateCallback: BlobCallback | undefined
    const canvas = {
      toBlob: vi.fn((callback: BlobCallback) => { lateCallback = callback }),
      toDataURL: vi.fn(() => { throw new Error('synchronous canvas export failed') }),
    } as unknown as HTMLCanvasElement

    const pending = canvasBlob(canvas, 'image/png')
    const rejection = expect(pending).rejects.toThrow('Bild konnte nicht exportiert werden.')

    await vi.advanceTimersByTimeAsync(30_000)

    await rejection
    expect(canvas.toBlob).toHaveBeenCalledOnce()
    expect(canvas.toDataURL).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)

    lateCallback?.(new Blob([new Uint8Array([1])], { type: 'image/png' }))
    expect(canvas.toDataURL).toHaveBeenCalledOnce()
  })
})

function stubTimerWindow(): void {
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  })
}

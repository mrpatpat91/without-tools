/// <reference lib="webworker" />

import { injectXmp, xmpPacket, type DigitalSourceType } from '../utils/xmp'

type XmpWorkerRequest = { bytes: ArrayBuffer; sourceType: DigitalSourceType }
type XmpWorkerResponse = { ok: true; bytes: ArrayBuffer } | { ok: false; code: 'invalid-input' | 'write-failed' }
const scope = self as DedicatedWorkerGlobalScope

scope.addEventListener('message', ({ data }: MessageEvent<XmpWorkerRequest>) => {
  if (!validRequest(data)) {
    scope.postMessage({ ok: false, code: 'invalid-input' } satisfies XmpWorkerResponse)
    return
  }
  try {
    const output = injectXmp(new Uint8Array(data.bytes), xmpPacket(data.sourceType))
    const bytes = output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength) as ArrayBuffer
    scope.postMessage({ ok: true, bytes } satisfies XmpWorkerResponse, [bytes])
  } catch (error) {
    console.error('Local XMP worker failed.', error)
    scope.postMessage({ ok: false, code: 'write-failed' } satisfies XmpWorkerResponse)
  }
})

function validRequest(value: XmpWorkerRequest): boolean {
  return Boolean(
    value
    && value.bytes instanceof ArrayBuffer
    && value.bytes.byteLength >= 2
    && value.bytes.byteLength <= 200 * 1024 * 1024
    && value.sourceType
    && typeof value.sourceType.uri === 'string'
    && value.sourceType.uri.length <= 2_048
    && typeof value.sourceType.description === 'string'
    && value.sourceType.description.length <= 10_000,
  )
}

export {}

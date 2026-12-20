import type { CoreResult, CoreRuntimeDependencies, CoreTool } from '../shared/contracts'

export { IncrementalSha256 } from './incremental'
export {
  HashStreamError,
  hashChunkSource,
} from './streaming'
export type {
  HashChunkSource,
  IncrementalHash,
  StreamHashOptions,
} from './streaming'

export interface HashOptions {
  expectedHash?: string
}

export interface HashMetadata {
  algorithm: 'SHA-256'
  inputBytes: number
  hex: string
  matches: boolean | null
}

export interface HashRuntimeDependencies extends CoreRuntimeDependencies {
  digestSha256(input: Uint8Array): Promise<Uint8Array>
}

export class InvalidExpectedHashError extends Error {
  constructor() {
    super('Expected SHA-256 hash must contain exactly 64 hexadecimal characters.')
    this.name = 'InvalidExpectedHashError'
  }
}

export async function runHash(
  input: Uint8Array,
  options: Readonly<HashOptions>,
  runtime: HashRuntimeDependencies,
): Promise<CoreResult<HashMetadata>> {
  if (!(input instanceof Uint8Array)) throw new TypeError('Hash input must be a Uint8Array.')
  if (typeof runtime?.digestSha256 !== 'function') throw new TypeError('A SHA-256 runtime is required.')

  const expectedHash = normalizeExpectedHash(options.expectedHash ?? '')
  if (expectedHash && !/^[a-f0-9]{64}$/.test(expectedHash)) throw new InvalidExpectedHashError()

  runtime.cancellation?.throwIfAborted()
  const digest = await runtime.digestSha256(input)
  runtime.cancellation?.throwIfAborted()
  if (!(digest instanceof Uint8Array) || digest.byteLength !== 32) {
    throw new Error('SHA-256 runtime returned an invalid digest.')
  }

  const data = digest.slice()
  const hex = bytesToHex(data)
  return {
    data,
    meta: {
      algorithm: 'SHA-256',
      inputBytes: input.byteLength,
      hex,
      matches: expectedHash ? constantTimeishEqual(hex, expectedHash) : null,
    },
  }
}

export const hashCore: CoreTool<
  'hash',
  'single',
  'single',
  HashOptions,
  HashMetadata,
  HashRuntimeDependencies
> = {
  id: 'hash',
  inputCardinality: 'single',
  outputCardinality: 'single',
  run: runHash,
}

export function normalizeExpectedHash(value: string): string {
  return value.trim().replace(/^sha-?256\s*:\s*/i, '').replace(/\s+/g, '').toLowerCase()
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function constantTimeishEqual(left: string, right: string): boolean {
  let difference = left.length ^ right.length
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0)
  }
  return difference === 0
}

export function isHashMemoryError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return error instanceof RangeError || /memory|allocation|array buffer|array length|out of bounds/i.test(message)
}

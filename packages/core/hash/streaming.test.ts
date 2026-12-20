import { describe, expect, it } from 'vitest'
import {
  HashStreamError,
  hashChunkSource,
  type HashChunkSource,
  type IncrementalHash,
} from './index'

const MEBIBYTE = 1_048_576
const OLD_HASH_CAP_PLUS_ONE = 512 * MEBIBYTE + 1

class SparseZeroSource implements HashChunkSource {
  readonly size = OLD_HASH_CAP_PLUS_ONE
  readonly chunk = new Uint8Array(MEBIBYTE)
  reads = 0
  largestRead = 0

  async read(start: number, end: number): Promise<Uint8Array> {
    this.reads += 1
    this.largestRead = Math.max(this.largestRead, end - start)
    return this.chunk.subarray(0, end - start)
  }
}

class RecordingHasher implements IncrementalHash {
  bytes = 0
  largestChunk = 0

  update(input: Uint8Array): void {
    this.bytes += input.byteLength
    this.largestChunk = Math.max(this.largestChunk, input.byteLength)
  }

  digest(): Uint8Array {
    return new Uint8Array(32)
  }
}

describe('streamed hash source', () => {
  it('accepts a sparse 512 MiB + 1 file through fixed 1 MiB buffers without a full allocation', async () => {
    const source = new SparseZeroSource()
    const hasher = new RecordingHasher()
    const progress: number[] = []

    const result = await hashChunkSource(source, hasher, {
      chunkBytes: MEBIBYTE,
      onProgress: (processedBytes) => progress.push(processedBytes),
    })

    expect(result.inputBytes).toBe(OLD_HASH_CAP_PLUS_ONE)
    expect(source.reads).toBe(513)
    expect(source.largestRead).toBe(MEBIBYTE)
    expect(hasher.bytes).toBe(OLD_HASH_CAP_PLUS_ONE)
    expect(hasher.largestChunk).toBe(MEBIBYTE)
    expect(progress.at(-1)).toBe(OLD_HASH_CAP_PLUS_ONE)
  })

  it('fails before reading an unsafe source size', async () => {
    let read = false
    const source: HashChunkSource = {
      size: Number.MAX_SAFE_INTEGER + 1,
      async read() {
        read = true
        return new Uint8Array()
      },
    }

    await expect(hashChunkSource(source, new RecordingHasher(), { chunkBytes: 1 }))
      .rejects.toMatchObject({ code: 'unsafe-size' } satisfies Partial<HashStreamError>)
    expect(read).toBe(false)
  })
})

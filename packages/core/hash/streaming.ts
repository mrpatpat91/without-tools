export interface HashChunkSource {
  readonly size: number
  read(start: number, end: number): Promise<Uint8Array>
}

export interface IncrementalHash {
  update(input: Uint8Array): void
  digest(): Uint8Array
}

export interface StreamHashOptions {
  chunkBytes: number
  onProgress?: (processedBytes: number, totalBytes: number) => void
  throwIfCancelled?: () => void
}

export class HashStreamError extends Error {
  readonly code: 'invalid-chunk' | 'unsafe-size'

  constructor(code: 'invalid-chunk' | 'unsafe-size') {
    super(code === 'unsafe-size'
      ? 'The input size cannot be represented safely.'
      : 'The input stream returned an invalid chunk.')
    this.name = 'HashStreamError'
    this.code = code
  }
}

/**
 * Hashes a byte source one bounded chunk at a time. The caller supplies the
 * reader so this remains free of browser or filesystem APIs.
 */
export async function hashChunkSource(
  source: HashChunkSource,
  hasher: IncrementalHash,
  options: StreamHashOptions,
): Promise<{ digest: Uint8Array; inputBytes: number }> {
  if (!Number.isSafeInteger(source.size) || source.size < 0) throw new HashStreamError('unsafe-size')
  if (!Number.isSafeInteger(options.chunkBytes) || options.chunkBytes < 1) {
    throw new RangeError('The SHA-256 chunk size must be a positive safe integer.')
  }

  let processedBytes = 0
  while (processedBytes < source.size) {
    options.throwIfCancelled?.()
    const end = Math.min(source.size, processedBytes + options.chunkBytes)
    const chunk = await source.read(processedBytes, end)
    options.throwIfCancelled?.()
    if (!(chunk instanceof Uint8Array) || chunk.byteLength !== end - processedBytes) {
      throw new HashStreamError('invalid-chunk')
    }
    hasher.update(chunk)
    processedBytes = end
    options.onProgress?.(processedBytes, source.size)
  }
  options.throwIfCancelled?.()
  return { digest: hasher.digest(), inputBytes: processedBytes }
}

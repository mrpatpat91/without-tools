import { describe, expect, it } from 'vitest'
import { bytesToHex, IncrementalSha256 } from './index'

const SEQUENCE_0_TO_255_SHA256 = '40aff2e9d2d8922e47afd4648e6967497158785fbd1da870e7110266bf944880'
const ONE_MILLION_A_SHA256 = 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'

describe('incremental SHA-256', () => {
  it('matches known vectors across awkward block and caller chunk boundaries', () => {
    const input = Uint8Array.from({ length: 256 }, (_, index) => index)
    for (const chunkBytes of [1, 2, 3, 55, 56, 57, 63, 64, 65, 127]) {
      const hasher = new IncrementalSha256()
      for (let offset = 0; offset < input.byteLength; offset += chunkBytes) {
        hasher.update(input.subarray(offset, Math.min(input.byteLength, offset + chunkBytes)))
      }
      expect(bytesToHex(hasher.digest())).toBe(SEQUENCE_0_TO_255_SHA256)
    }
  })

  it('handles empty input, returns an owned digest, and rejects updates after finalization', () => {
    const hasher = new IncrementalSha256()
    const first = hasher.digest()
    expect(bytesToHex(first)).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    first[0] = 0
    expect(bytesToHex(hasher.digest())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(() => hasher.update(Uint8Array.of(1))).toThrow('finalized')
  })

  it('matches the standard one-million-a vector across nontrivial updates', () => {
    const input = new Uint8Array(1_000_000).fill(0x61)
    const chunkWidths = [17, 8_191, 65_537, 63]
    const hasher = new IncrementalSha256()
    let offset = 0
    let chunkIndex = 0
    while (offset < input.byteLength) {
      const width = chunkWidths[chunkIndex % chunkWidths.length]
      hasher.update(input.subarray(offset, Math.min(input.byteLength, offset + width)))
      offset += width
      chunkIndex += 1
    }

    expect(bytesToHex(hasher.digest())).toBe(ONE_MILLION_A_SHA256)
  })
})

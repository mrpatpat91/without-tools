import { describe, expect, it } from 'vitest'
import {
  assertActiveScanOperation,
  prepareActiveScanPage,
  SCAN_MAX_COLLECTED_BYTES,
  SCAN_MAX_OUTPUT_BYTES,
  SCAN_MAX_PAGES,
  validateScanOutputBytes,
  validateScanPageAddition,
} from '../tools/scan'

describe('bounded web scan collection', () => {
  it('accepts the final bounded page and rejects a twenty-first page', () => {
    expect(() => validateScanPageAddition(SCAN_MAX_PAGES - 1, 0, 1)).not.toThrow()
    expect(() => validateScanPageAddition(SCAN_MAX_PAGES, 0, 1)).toThrow(/pages/i)
  })

  it('rejects collected-byte overflow without unsafe addition arithmetic', () => {
    expect(() => validateScanPageAddition(0, SCAN_MAX_COLLECTED_BYTES - 1, 1)).not.toThrow()
    expect(() => validateScanPageAddition(0, SCAN_MAX_COLLECTED_BYTES, 1)).toThrow(/collected-bytes/i)
    expect(() => validateScanPageAddition(0, 0, Number.MAX_SAFE_INTEGER)).toThrow(/collected-bytes/i)
  })

  it('requires a nonempty PDF within the output ceiling', () => {
    expect(() => validateScanOutputBytes(SCAN_MAX_OUTPUT_BYTES)).not.toThrow()
    expect(() => validateScanOutputBytes(0)).toThrow(/output-bytes/i)
    expect(() => validateScanOutputBytes(SCAN_MAX_OUTPUT_BYTES + 1)).toThrow(/output-bytes/i)
  })

  it('rejects aborted, stale and unmounted PDF or page-encoding work before a result can escape', () => {
    const active = new AbortController()
    expect(() => assertActiveScanOperation(active.signal, 4, 4, false)).not.toThrow()
    expect(() => assertActiveScanOperation(active.signal, 4, 5, false)).toThrow(/cancelled/i)
    expect(() => assertActiveScanOperation(active.signal, 4, 4, true)).toThrow(/cancelled/i)
    active.abort()
    expect(() => assertActiveScanOperation(active.signal, 4, 4, false)).toThrow(/cancelled/i)
  })

  it('does not create an object URL when a page encode finishes after unmount', async () => {
    let finishEncode: ((blob: Blob) => void) | undefined
    const encoded = new Promise<Blob>((resolve) => { finishEncode = resolve })
    let destroyed = false
    let created = 0
    const prepared = prepareActiveScanPage(
      encoded,
      new AbortController().signal,
      1,
      () => 1,
      () => destroyed,
      () => undefined,
      {
        createObjectURL: () => { created += 1; return 'blob:late-page' },
        revokeObjectURL: () => undefined,
      },
    )
    destroyed = true
    finishEncode?.(new Blob(['page'], { type: 'image/jpeg' }))
    await expect(prepared).rejects.toThrow(/cancelled/i)
    expect(created).toBe(0)
  })

  it('revokes a page URL if the operation becomes stale while the URL is created', async () => {
    let operation = 2
    const revoked: string[] = []
    const prepared = prepareActiveScanPage(
      Promise.resolve(new Blob(['page'], { type: 'image/jpeg' })),
      new AbortController().signal,
      2,
      () => operation,
      () => false,
      () => undefined,
      {
        createObjectURL: () => {
          operation = 3
          return 'blob:stale-page'
        },
        revokeObjectURL: (url) => { revoked.push(url) },
      },
    )
    await expect(prepared).rejects.toThrow(/cancelled/i)
    expect(revoked).toEqual(['blob:stale-page'])
  })
})

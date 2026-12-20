import { describe, expect, it } from 'vitest'
import { HASH_PROGRESS_REPORT_BYTES, shouldReportHashProgress } from './hash-progress'

describe('SHA-256 worker progress cadence', () => {
  it('reports at fixed byte intervals and always reports completion', () => {
    const totalBytes = HASH_PROGRESS_REPORT_BYTES * 2 + 7

    expect(shouldReportHashProgress(0, HASH_PROGRESS_REPORT_BYTES - 1, totalBytes)).toBe(false)
    expect(shouldReportHashProgress(0, HASH_PROGRESS_REPORT_BYTES, totalBytes)).toBe(true)
    expect(shouldReportHashProgress(HASH_PROGRESS_REPORT_BYTES, HASH_PROGRESS_REPORT_BYTES * 2 - 1, totalBytes)).toBe(false)
    expect(shouldReportHashProgress(HASH_PROGRESS_REPORT_BYTES, totalBytes, totalBytes)).toBe(true)
    expect(shouldReportHashProgress(0, 0, 0)).toBe(true)
  })
})

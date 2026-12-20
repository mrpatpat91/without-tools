import { describe, expect, it } from 'vitest'
import { isCsvFile } from '../tools/csv'
import { LOCAL_CSV_LIMITS } from './local-csv'

describe('CSV selected-file admission', () => {
  const selected = (size: number, name = 'records.csv') => ({ name, size })

  it('accepts exactly 32 MiB and rejects the next byte before processing', () => {
    expect(isCsvFile(selected(LOCAL_CSV_LIMITS.maxInputBytes))).toBe(true)
    expect(isCsvFile(selected(LOCAL_CSV_LIMITS.maxInputBytes + 1))).toBe(false)
  })

  it('rejects unsafe file-size metadata and non-CSV names', () => {
    expect(isCsvFile(selected(Number.MAX_SAFE_INTEGER + 1))).toBe(false)
    expect(isCsvFile(selected(Number.NaN))).toBe(false)
    expect(isCsvFile(selected(-1))).toBe(false)
    expect(isCsvFile(selected(12, 'records.txt'))).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { TRIM_MIN_GAP_SECONDS, clampTrimRange, formatTrimSeconds } from './media-ui-trim'

describe('trim scrubber range helpers', () => {
  it('enforces start < end with minimum gap inside clip duration', () => {
    expect(clampTrimRange(1, 5, 10, 'start')).toEqual({ start: 1, end: 5 })
    // Pushing start past end moves end forward to keep min gap
    expect(clampTrimRange(6, 5, 10, 'start')).toEqual({ start: 6, end: 6 + TRIM_MIN_GAP_SECONDS })
    // Pushing end before start moves start backward
    expect(clampTrimRange(6, 4, 10, 'end')).toEqual({ start: 4 - TRIM_MIN_GAP_SECONDS, end: 4 })
    // Clamps to [0, duration]
    expect(clampTrimRange(-2, 15, 10, 'start')).toEqual({ start: 0, end: 10 })
  })

  it('formats seconds cleanly without trailing zeros', () => {
    expect(formatTrimSeconds(0)).toBe('0')
    expect(formatTrimSeconds(-1)).toBe('0')
    expect(formatTrimSeconds(1.5)).toBe('1.5')
    expect(formatTrimSeconds(2.125)).toBe('2.125')
  })
})

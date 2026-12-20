import { describe, expect, it } from 'vitest'
import { getNextRuns, parseCron } from './cron-parse'

describe('cron-parse', () => {
  it('parses standard expressions with steps, ranges, and names', () => {
    const res = parseCron('*/15 9-17 * JAN-MAR MON-FRI', 'en')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.cron.minutes).toEqual([0, 15, 30, 45])
    expect(res.cron.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17])
    expect(res.cron.months).toEqual([1, 2, 3])
    expect(res.cron.dow).toEqual([1, 2, 3, 4, 5])
  })

  it('produces human-readable explanations in EN and DE', () => {
    const en = parseCron('30 8 * * 1-5', 'en')
    const de = parseCron('30 8 * * 1-5', 'de')
    expect(en.ok && en.summary).toContain('08:30')
    expect(en.ok && en.summary).toContain('Monday through Friday')
    expect(de.ok && de.summary).toContain('08:30')
    expect(de.ok && de.summary).toContain('Montag bis Freitag')
  })

  it('computes the next 10 scheduled runs accurately', () => {
    const parsed = parseCron('*/5 * * * *', 'en')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const base = new Date(2026, 0, 1, 10, 2, 0)
    const runs = getNextRuns(parsed.cron, 10, base)
    expect(runs).toHaveLength(10)
    expect(runs[0].getMinutes()).toBe(5)
    expect(runs[1].getMinutes()).toBe(10)
    expect(runs[9].getMinutes()).toBe(50)
  })

  it('rejects invalid field counts and out-of-range values', () => {
    expect(parseCron('* * *', 'en').ok).toBe(false)
    expect(parseCron('60 * * * *', 'en').ok).toBe(false)
    expect(parseCron('* 25 * * *', 'en').ok).toBe(false)
  })
})

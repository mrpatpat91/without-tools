import { describe, expect, it } from 'vitest'
import { convertUnit, formatInTimeZone, formatUnitNumber, listTimeZones, parseLocalDateTime, zonedLocalToInstant } from './unit-time'

describe('unit conversion', () => {
  it('converts linear length, weight and data units without IEEE-754 noise', () => {
    expect(convertUnit(1, 'length', 'm', 'cm')).toBe(100)
    expect(convertUnit(3, 'length', 'in', 'cm')).toBe(7.62)
    expect(convertUnit(0.1, 'length', 'ft', 'm')).toBe(0.03048)
    expect(convertUnit(1, 'weight', 'kg', 'lb')).toBeCloseTo(2.2046226218)
    expect(convertUnit(1, 'data', 'MiB', 'KB')).toBe(1048.576)
  })

  it('converts temperatures', () => {
    expect(convertUnit(0, 'temperature', 'C', 'F')).toBe(32)
    expect(convertUnit(32, 'temperature', 'F', 'C')).toBe(0)
    expect(convertUnit(0, 'temperature', 'C', 'K')).toBe(273.15)
  })

  it('rejects unknown units and non-finite values', () => {
    expect(() => convertUnit(Number.NaN, 'length', 'm', 'cm')).toThrow(RangeError)
    expect(() => convertUnit(1, 'length', 'm', 'unknown')).toThrow(RangeError)
  })

  it('formats the complete JavaScript Number value without a significant-digit cap', () => {
    expect(formatUnitNumber(1.2345678901234567, 'en')).toBe('1.2345678901234567')
    expect(formatUnitNumber(1.2345678901234567, 'de')).toBe('1,2345678901234567')
    expect(formatUnitNumber(5e-324, 'en')).toBe('5e-324')
    expect(() => formatUnitNumber(Number.POSITIVE_INFINITY, 'de')).toThrow(RangeError)
  })
})

describe('time-zone conversion', () => {
  it('parses valid local date-times and rejects impossible dates', () => {
    expect(parseLocalDateTime('2026-08-08T14:30')).toEqual({ year: 2026, month: 8, day: 8, hour: 14, minute: 30 })
    expect(() => parseLocalDateTime('2026-02-30T10:00')).toThrow(RangeError)
  })

  it('turns a Berlin wall-clock time into an instant and formats another zone', () => {
    const instant = zonedLocalToInstant('2026-01-15T12:00', 'Europe/Berlin')
    expect(instant.toISOString()).toBe('2026-01-15T11:00:00.000Z')
    expect(formatInTimeZone(instant, 'America/New_York', 'en')).toContain('06:00')
  })

  it('rejects a time skipped by daylight saving', () => {
    expect(() => zonedLocalToInstant('2026-03-29T02:30', 'Europe/Berlin')).toThrow(RangeError)
  })

  it('pins the browser zone while keeping every dynamically supported time zone', () => {
    const zones = listTimeZones('Europe/Berlin', (key) => {
      expect(key).toBe('timeZone')
      return ['Africa/Abidjan', 'Europe/Berlin', 'Pacific/Auckland']
    })
    expect(zones).toEqual(['Europe/Berlin', 'UTC', 'Africa/Abidjan', 'Pacific/Auckland'])
  })

  it('uses the local common-zone fallback when supportedValuesOf is unavailable', () => {
    const zones = listTimeZones('Asia/Seoul', null)
    expect(zones[0]).toBe('Asia/Seoul')
    expect(zones).toEqual(expect.arrayContaining(['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo']))
  })
})

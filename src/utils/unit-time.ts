export type UnitGroup = 'length' | 'weight' | 'temperature' | 'data'
type DateParts = Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>
type SupportedTimeZoneValues = ((key: 'timeZone') => readonly string[]) | null

const FALLBACK_TIME_ZONES = [
  'Europe/Berlin',
  'Europe/London',
  'Europe/Paris',
  'Europe/Istanbul',
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
] as const

const LINEAR_UNITS: Record<Exclude<UnitGroup, 'temperature'>, Readonly<Record<string, number>>> = {
  length: { mm: .001, cm: .01, m: 1, km: 1_000, in: .0254, ft: .3048 },
  weight: { g: .001, kg: 1, oz: .028349523125, lb: .45359237 },
  data: { KB: 1_000, MB: 1_000_000, GB: 1_000_000_000, KiB: 1_024, MiB: 1_048_576, GiB: 1_073_741_824 },
}

export function convertUnit(value: number, group: UnitGroup, from: string, to: string): number {
  if (!Number.isFinite(value)) throw new RangeError('Value must be finite.')
  if (group === 'temperature') return cleanUnitFloat(convertTemperature(value, from, to))
  const factors = LINEAR_UNITS[group]
  const fromFactor = factors[from]
  const toFactor = factors[to]
  if (!fromFactor || !toFactor) throw new RangeError('Unknown unit.')
  return cleanUnitFloat(value * fromFactor / toFactor)
}

function cleanUnitFloat(value: number): number {
  if (!Number.isFinite(value) || value === 0) return value
  const cleaned = Number(value.toPrecision(15))
  return Object.is(cleaned, -0) ? 0 : cleaned
}

export function formatUnitNumber(value: number, locale: 'de' | 'en'): string {
  if (!Number.isFinite(value)) throw new RangeError('Value must be finite.')
  const exactNumber = String(value)
  return locale === 'de' ? exactNumber.replace('.', ',') : exactNumber
}

export function listTimeZones(
  browserTimeZone: string,
  supportedValuesOf: SupportedTimeZoneValues = typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf
    : null,
): string[] {
  let supported: readonly string[] = []
  try {
    supported = supportedValuesOf?.('timeZone') ?? []
  } catch {}
  const available = supported.length ? supported : FALLBACK_TIME_ZONES
  return [...new Set([browserTimeZone, 'UTC', ...available].map((zone) => zone.trim()).filter(Boolean))]
}

export function parseLocalDateTime(value: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) throw new RangeError('Invalid local date and time.')
  const [, year, month, day, hour, minute] = match.map(Number)
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute))
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() !== month - 1
    || check.getUTCDate() !== day
    || check.getUTCHours() !== hour
    || check.getUTCMinutes() !== minute
  ) throw new RangeError('Invalid local date and time.')
  return { year, month, day, hour, minute }
}

export function zonedLocalToInstant(value: string, timeZone: string): Date {
  const parts = parseLocalDateTime(value)
  assertTimeZone(timeZone)
  const wallClockUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
  let instant = wallClockUtc
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const offset = timeZoneOffsetMilliseconds(new Date(instant), timeZone)
    const next = wallClockUtc - offset
    if (next === instant) break
    instant = next
  }
  const result = new Date(instant)
  const roundTrip = dateParts(result, timeZone)
  if (
    roundTrip.year !== parts.year
    || roundTrip.month !== parts.month
    || roundTrip.day !== parts.day
    || roundTrip.hour !== parts.hour
    || roundTrip.minute !== parts.minute
  ) throw new RangeError('This local time does not exist in the selected time zone.')
  return result
}

export function formatInTimeZone(date: Date, timeZone: string, locale: 'de' | 'en'): string {
  if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid date.')
  assertTimeZone(timeZone)
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'de-DE', {
    timeZone,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(date)
}

function convertTemperature(value: number, from: string, to: string): number {
  const celsius = from === 'C' ? value : from === 'F' ? (value - 32) * 5 / 9 : from === 'K' ? value - 273.15 : NaN
  if (!Number.isFinite(celsius)) throw new RangeError('Unknown unit.')
  if (to === 'C') return celsius
  if (to === 'F') return celsius * 9 / 5 + 32
  if (to === 'K') return celsius + 273.15
  throw new RangeError('Unknown unit.')
}

function timeZoneOffsetMilliseconds(date: Date, timeZone: string): number {
  const parts = dateParts(date, timeZone)
  const representedAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return representedAsUtc - Math.floor(date.getTime() / 1_000) * 1_000
}

function dateParts(date: Date, timeZone: string): DateParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  })
  const values = Object.fromEntries(
    formatter.formatToParts(date)
      .filter(({ type }) => ['year', 'month', 'day', 'hour', 'minute', 'second'].includes(type))
      .map(({ type, value }) => [type, Number(value)]),
  )
  return values as DateParts
}

function assertTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(0)
  } catch {
    throw new RangeError('Unknown time zone.')
  }
}

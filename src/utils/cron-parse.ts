import type { Locale } from '../types'

export interface ParsedCron {
  expression: string
  minutes: number[]
  hours: number[]
  dom: number[]
  months: number[]
  dow: number[]
  domWildcard: boolean
  dowWildcard: boolean
  raw: {
    minute: string
    hour: string
    dom: string
    month: string
    dow: string
  }
}

export type CronParseResult =
  | { ok: true; cron: ParsedCron; summary: string }
  | { ok: false; message: string }

const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
}

const DOW_NAMES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
}

const MONTH_LABELS: Record<Locale, string[]> = {
  en: ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  de: ['', 'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
}

const DOW_LABELS: Record<Locale, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  de: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
}

function replaceNames(token: string, map: Record<string, number>): string {
  return token.toUpperCase().replace(/[A-Z]{3}/g, (m) => (m in map ? String(map[m]) : m))
}

function parseField(
  raw: string,
  min: number,
  max: number,
  nameMap?: Record<string, number>,
  normalizeSevenToZero = false,
): number[] {
  const cleaned = nameMap ? replaceNames(raw.trim(), nameMap) : raw.trim()
  if (!cleaned) throw new Error('Empty cron field')

  const values = new Set<number>()
  for (const part of cleaned.split(',')) {
    const [rangePart, stepPart, extra] = part.split('/')
    if (extra !== undefined) throw new Error(`Invalid step syntax: "${part}"`)

    const step = stepPart !== undefined ? Number(stepPart) : 1
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid step "${stepPart}" in "${part}"`)
    }

    let start: number
    let end: number

    if (rangePart === '*') {
      start = min
      end = max
    } else if (rangePart.includes('-')) {
      const [aStr, bStr, more] = rangePart.split('-')
      if (more !== undefined || !aStr || !bStr) throw new Error(`Invalid range: "${part}"`)
      start = Number(aStr)
      end = Number(bStr)
      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        throw new Error(`Invalid range numbers in "${part}"`)
      }
      if (normalizeSevenToZero && end === 7 && start <= 6) {
        // e.g. 5-7 -> Fri, Sat, Sun; stepped ranges like 6-7/2 include 0 only if 7 is hit.
        for (let v = start; v <= 6; v += step) values.add(v)
        if ((7 - start) % step === 0) values.add(0)
        continue
      }
      if (normalizeSevenToZero && start === 7) start = 0
      if (normalizeSevenToZero && end === 7) end = 0
      if (start < min || end > max || start > end) {
        throw new Error(`Range out of bounds (${min}-${max}): "${part}"`)
      }
    } else {
      const single = Number(rangePart)
      if (!Number.isInteger(single)) throw new Error(`Invalid value: "${part}"`)
      const normalized = normalizeSevenToZero && single === 7 ? 0 : single
      if (normalized < min || normalized > max) {
        throw new Error(`Value out of bounds (${min}-${max}): "${part}"`)
      }
      start = normalized
      end = stepPart !== undefined ? max : normalized
    }

    for (let v = start; v <= end; v += step) {
      values.add(normalizeSevenToZero && v === 7 ? 0 : v)
    }
  }

  return Array.from(values).sort((a, b) => a - b)
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function describeCron(cron: ParsedCron, locale: Locale): string {
  const en = locale === 'en'
  const { minute, hour, dom, month, dow } = cron.raw
  const parts: string[] = []

  // Time part
  if (minute === '*' && hour === '*') {
    parts.push(en ? 'Every minute' : 'Jede Minute')
  } else if (/^\*\/\d+$/.test(minute) && hour === '*') {
    const n = minute.slice(2)
    parts.push(en ? `Every ${n} minutes` : `Alle ${n} Minuten`)
  } else if (/^\d+$/.test(minute) && hour === '*') {
    parts.push(en ? `At minute ${pad2(Number(minute))} of every hour` : `Zur Minute ${pad2(Number(minute))} jeder Stunde`)
  } else if (/^\d+$/.test(minute) && /^\*\/\d+$/.test(hour)) {
    const n = hour.slice(2)
    parts.push(en ? `At minute ${pad2(Number(minute))}, every ${n} hours` : `Zur Minute ${pad2(Number(minute))}, alle ${n} Stunden`)
  } else if (/^\d+$/.test(minute) && /^\d+$/.test(hour)) {
    const t = `${pad2(Number(hour))}:${pad2(Number(minute))}`
    parts.push(en ? `At ${t}` : `Um ${t} Uhr`)
  } else {
    parts.push(
      en
        ? `At minute ${minute}, hour ${hour}`
        : `Minute ${minute}, Stunde ${hour}`,
    )
  }

  // Day of month
  if (dom !== '*') {
    parts.push(en ? `on day ${dom} of the month` : `am ${dom}. Tag des Monats`)
  }

  // Month
  if (month !== '*') {
    const names = cron.months.length <= 4
      ? cron.months.map((m) => MONTH_LABELS[locale][m]).join(', ')
      : month
    parts.push(en ? `in ${names}` : `im ${names}`)
  }

  // Day of week
  if (dow !== '*') {
    if (cron.dow.length === 5 && cron.dow.join(',') === '1,2,3,4,5') {
      parts.push(en ? 'Monday through Friday' : 'Montag bis Freitag')
    } else {
      const names = cron.dow.map((d) => DOW_LABELS[locale][d]).join(', ')
      parts.push(en ? `on ${names}` : `am ${names}`)
    }
  } else if (dom === '*' && month === '*') {
    if (hour !== '*' && !/^\*\/\d+$/.test(hour)) {
      parts.push(en ? 'every day' : 'täglich')
    }
  }

  return parts.join(', ')
}

export function parseCron(expression: string, locale: Locale = 'en'): CronParseResult {
  const trimmed = expression.trim()
  const fields = trimmed.split(/\s+/)
  if (fields.length !== 5) {
    return {
      ok: false,
      message: locale === 'en'
        ? `Expected 5 space-separated fields (minute hour dom month dow), got ${fields.length}.`
        : `Es werden 5 durch Leerzeichen getrennte Felder erwartet (Minute Stunde Tag Monat Wochentag), erhalten: ${fields.length}.`,
    }
  }

  const [minute, hour, dom, month, dow] = fields
  try {
    const cron: ParsedCron = {
      expression: fields.join(' '),
      minutes: parseField(minute, 0, 59),
      hours: parseField(hour, 0, 23),
      dom: parseField(dom, 1, 31),
      months: parseField(month, 1, 12, MONTH_NAMES),
      dow: parseField(dow, 0, 6, DOW_NAMES, true),
      domWildcard: dom === '*',
      dowWildcard: dow === '*',
      raw: { minute, hour, dom, month, dow },
    }
    return { ok: true, cron, summary: describeCron(cron, locale) }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Invalid cron expression',
    }
  }
}

export function getNextRuns(cron: ParsedCron, count = 10, from: Date = new Date()): Date[] {
  const results: Date[] = []
  const minSet = new Set(cron.minutes)
  const hourSet = new Set(cron.hours)
  const domSet = new Set(cron.dom)
  const monthSet = new Set(cron.months)
  const dowSet = new Set(cron.dow)

  const cursor = new Date(from.getTime())
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)

  const maxIterations = 60 * 24 * 366 * 4 // up to 4 years
  let iterations = 0

  while (results.length < count && iterations < maxIterations) {
    iterations++

    const month = cursor.getMonth() + 1
    if (!monthSet.has(month)) {
      cursor.setMonth(cursor.getMonth() + 1, 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    const domMatch = domSet.has(cursor.getDate())
    const dowMatch = dowSet.has(cursor.getDay())
    const dayMatches =
      cron.domWildcard && cron.dowWildcard
        ? true
        : cron.domWildcard
          ? dowMatch
          : cron.dowWildcard
            ? domMatch
            : domMatch || dowMatch

    if (!dayMatches) {
      cursor.setDate(cursor.getDate() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    if (!hourSet.has(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
      continue
    }

    if (!minSet.has(cursor.getMinutes())) {
      cursor.setMinutes(cursor.getMinutes() + 1, 0, 0)
      continue
    }

    results.push(new Date(cursor.getTime()))
    cursor.setMinutes(cursor.getMinutes() + 1, 0, 0)
  }

  return results
}

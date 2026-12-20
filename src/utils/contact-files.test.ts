import { describe, expect, it } from 'vitest'
import { foldContentLine, safeContactFileName, serializeCalendarEvent, serializeVCard, uuidFromRandomBytes } from './contact-files'

describe('RFC 5545 calendar serialization', () => {
  it('writes a complete floating-time event with a UTC stamp and CRLF ending', () => {
    expect(serializeCalendarEvent({
      title: 'Besprechung',
      start: '2026-08-08T10:15',
      end: '2026-08-08T11:45',
      location: 'Büro',
      note: 'Unterlagen mitbringen',
      uid: '123e4567-e89b-42d3-a456-426614174000',
      stamp: new Date('2026-08-01T12:34:56.789Z'),
    })).toBe([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//LOKAL.//Local tools//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:123e4567-e89b-42d3-a456-426614174000',
      'DTSTAMP:20260801T123456Z',
      'DTSTART:20260808T101500',
      'DTEND:20260808T114500',
      'SUMMARY:Besprechung',
      'LOCATION:Büro',
      'DESCRIPTION:Unterlagen mitbringen',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n'))
  })

  it('escapes text separators, backslashes and line breaks', () => {
    const calendar = serializeCalendarEvent({
      title: 'Plan, Teil; A\\B',
      start: '2026-12-31T23:00:05',
      end: '2027-01-01T00:00:05',
      note: 'Zeile 1\r\nZeile 2',
      uid: 'local-id',
      stamp: new Date('2026-01-01T00:00:00Z'),
    })
    expect(calendar).toContain('SUMMARY:Plan\\, Teil\\; A\\\\B\r\n')
    expect(calendar).toContain('DESCRIPTION:Zeile 1\\nZeile 2\r\n')
    expect(calendar).toContain('DTSTART:20261231T230005\r\n')
  })

  it('rejects missing values, invalid calendar dates and non-positive durations', () => {
    const base = {
      title: 'Termin',
      start: '2026-08-08T10:00',
      end: '2026-08-08T11:00',
      uid: 'id',
      stamp: new Date('2026-01-01T00:00:00Z'),
    }
    expect(() => serializeCalendarEvent({ ...base, title: ' ' })).toThrow(TypeError)
    expect(() => serializeCalendarEvent({ ...base, uid: '' })).toThrow(TypeError)
    expect(() => serializeCalendarEvent({ ...base, start: '2026-02-30T10:00' })).toThrow(RangeError)
    expect(() => serializeCalendarEvent({ ...base, end: base.start })).toThrow(RangeError)
    expect(() => serializeCalendarEvent({ ...base, stamp: new Date(Number.NaN) })).toThrow(RangeError)
  })
})

describe('vCard 4.0 serialization', () => {
  it('writes the required full name and optional contact fields', () => {
    expect(serializeVCard({
      name: 'Ada Lovelace',
      phone: '+49 30 123456',
      email: 'ada@example.test',
      organization: 'Analytical Engines',
    })).toBe([
      'BEGIN:VCARD',
      'VERSION:4.0',
      'FN:Ada Lovelace',
      'TEL;VALUE=text:+49 30 123456',
      'EMAIL:ada@example.test',
      'ORG:Analytical Engines',
      'END:VCARD',
      '',
    ].join('\r\n'))
  })

  it('escapes contact text and omits blank optional properties', () => {
    const card = serializeVCard({ name: 'Muster, Max; Team\\A', phone: ' ', organization: 'Zeile 1\nZeile 2' })
    expect(card).toContain('FN:Muster\\, Max\\; Team\\\\A\r\n')
    expect(card).toContain('ORG:Zeile 1\\nZeile 2\r\n')
    expect(card).not.toContain('TEL')
    expect(card).not.toContain('EMAIL')
    expect(() => serializeVCard({ name: '' })).toThrow(TypeError)
  })
})

describe('content-line folding', () => {
  it('folds UTF-8 content at 75 octets without splitting characters', () => {
    const folded = foldContentLine(`DESCRIPTION:${'ä'.repeat(50)}${'🙂'.repeat(10)}`)
    const physicalLines = folded.split('\r\n')
    expect(physicalLines.length).toBeGreaterThan(1)
    expect(physicalLines.slice(1).every((line) => line.startsWith(' '))).toBe(true)
    expect(physicalLines.every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true)
    expect(folded.replace(/\r\n /g, '')).toBe(`DESCRIPTION:${'ä'.repeat(50)}${'🙂'.repeat(10)}`)
  })

  it('rejects raw line breaks before folding', () => {
    expect(() => foldContentLine('A\nB')).toThrow()
  })
})

describe('local identifiers and filenames', () => {
  it('creates a UUID v4 from fallback random bytes without mutating the input', () => {
    const input = new Uint8Array(16).map((_, index) => index)
    const before = new Uint8Array(input)
    expect(uuidFromRandomBytes(input)).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f')
    expect(input).toEqual(before)
    expect(() => uuidFromRandomBytes(new Uint8Array(15))).toThrow(RangeError)
  })

  it('removes filesystem separators and provides a fallback filename stem', () => {
    expect(safeContactFileName('  Planung: Team/A  ', 'termin')).toBe('Planung- Team-A')
    expect(safeContactFileName('... ', 'kontakt')).toBe('kontakt')
  })
})

export interface CalendarEventData {
  title: string
  start: string
  end: string
  location?: string
  note?: string
  uid: string
  stamp: Date
}

export interface VCardData {
  name: string
  phone?: string
  email?: string
  organization?: string
}

const encoder = new TextEncoder()

export function serializeCalendarEvent(data: CalendarEventData): string {
  const title = requiredText(data.title, 'Event title')
  const uid = requiredText(data.uid, 'Event UID')
  const start = parseLocalDateTime(data.start)
  const end = parseLocalDateTime(data.end)
  if (end.order <= start.order) throw new RangeError('Event end must be after its start.')
  const stamp = formatUtcDateTime(data.stamp)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LOKAL.//Local tools//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${escapeText(uid)}`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${start.serialized}`,
    `DTEND:${end.serialized}`,
    `SUMMARY:${escapeText(title)}`,
  ]
  const location = data.location?.trim()
  const note = data.note?.trim()
  if (location) lines.push(`LOCATION:${escapeText(location)}`)
  if (note) lines.push(`DESCRIPTION:${escapeText(note)}`)
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return contentLines(lines)
}

export function serializeVCard(data: VCardData): string {
  const name = requiredText(data.name, 'Contact name')
  const lines = [
    'BEGIN:VCARD',
    'VERSION:4.0',
    `FN:${escapeText(name)}`,
  ]
  const phone = data.phone?.trim()
  const email = data.email?.trim()
  const organization = data.organization?.trim()
  if (phone) lines.push(`TEL;VALUE=text:${escapeText(phone)}`)
  if (email) lines.push(`EMAIL:${escapeText(email)}`)
  if (organization) lines.push(`ORG:${escapeText(organization)}`)
  lines.push('END:VCARD')
  return contentLines(lines)
}

export function uuidFromRandomBytes(input: Uint8Array): string {
  if (input.length !== 16) throw new RangeError('A UUID requires exactly 16 random bytes.')
  const bytes = new Uint8Array(input)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function safeContactFileName(value: string, fallback: string): string {
  const normalized = value
    .trim()
    .replace(/[\\/:*?"<>|%]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
  return [...(normalized || fallback)].slice(0, 80).join('').trim() || fallback
}

export function foldContentLine(line: string): string {
  if (/\r|\n/.test(line)) throw new Error('Content lines must not contain raw line breaks.')
  const parts: string[] = []
  let current = ''
  let bytes = 0
  let limit = 75
  for (const character of line) {
    const size = encoder.encode(character).length
    if (current && bytes + size > limit) {
      parts.push(current)
      current = character
      bytes = size
      limit = 74
    } else {
      current += character
      bytes += size
    }
  }
  parts.push(current)
  return parts.join('\r\n ')
}

function parseLocalDateTime(value: string): { order: number; serialized: string } {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (!match) throw new RangeError('Invalid local date and time.')
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0))
  if (year < 1000 || year > 9999) throw new RangeError('Invalid local date and time.')
  const order = Date.UTC(year, month - 1, day, hour, minute, second)
  const check = new Date(order)
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() !== month - 1
    || check.getUTCDate() !== day
    || check.getUTCHours() !== hour
    || check.getUTCMinutes() !== minute
    || check.getUTCSeconds() !== second
  ) throw new RangeError('Invalid local date and time.')
  return {
    order,
    serialized: `${digits(year, 4)}${digits(month, 2)}${digits(day, 2)}T${digits(hour, 2)}${digits(minute, 2)}${digits(second, 2)}`,
  }
}

function formatUtcDateTime(value: Date): string {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new RangeError('Invalid event timestamp.')
  return value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function contentLines(lines: string[]): string {
  return `${lines.map(foldContentLine).join('\r\n')}\r\n`
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
}

function requiredText(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new TypeError(`${label} is required.`)
  return trimmed
}

function digits(value: number, length: number): string {
  return String(value).padStart(length, '0')
}

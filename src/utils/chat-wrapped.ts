import { unzipSync } from 'fflate'

export interface ParsedChatMessage {
  timestamp: Date
  sender: string
  text: string
  isMedia: boolean
}

export interface ParticipantStats {
  name: string
  displayName: string
  messages: number
  sharePercent: number
  words: number
  avgWords: number
  mediaCount: number
  medianReplyMinutes: number | null
  nightOwlCount: number
  doubleTextBursts: number
}

export interface ChatWrappedAwards {
  topChatter: { name: string; displayName: string; messages: number; sharePercent: number } | null
  fastestReplier: { name: string; displayName: string; medianReplyMinutes: number } | null
  nightOwl: { name: string; displayName: string; nightOwlCount: number } | null
  doubleTexter: { name: string; displayName: string; doubleTextBursts: number } | null
  longestStreakDays: number
}

export interface EmojiCount {
  emoji: string
  count: number
}

export interface ChatWrappedOptions {
  year?: number | 'all'
  anonymizeNames?: boolean
}

export interface ChatWrappedReport {
  totalMessages: number
  totalWords: number
  mediaCount: number
  activeDays: number
  dateRange: { start: Date | null; end: Date | null }
  availableYears: number[]
  participants: ParticipantStats[]
  awards: ChatWrappedAwards
  topEmojis: EmojiCount[]
  hourlyCounts: number[]
  peakHour: number
}

const LEADING_BIDI_RE = /^[\uFEFF\u200E\u200F\u202A-\u202E\u2066-\u2069]+/
const ANY_BIDI_RE = /[\uFEFF\u200E\u200F\u202A-\u202E\u2066-\u2069]/g

// iOS bracket format: [06.12.26, 14:22:10] Name: text  or  [12/6/26, 2:22:10 PM] Name: text
const IOS_LINE_RE =
  /^\[(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u00A0\u202F]*[APap]\.?[Mm]\.?)?)\]\s+(.+)$/

// Android dash format: 06.12.26, 14:22 - Name: text  or  12/06/2026, 2:22 pm - Name: text
const ANDROID_LINE_RE =
  /^(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u00A0\u202F]*[APap]\.?[Mm]\.?)?)\s+-\s+(.+)$/

const SYSTEM_NOTICE_PATTERNS: RegExp[] = [
  /messages and calls are end-to-end encrypted/i,
  /ende-zu-ende-verschl[uü]sselt/i,
  /your security code with .+ changed/i,
  /sicherheitsnummer .+ ge[aä]ndert/i,
  /this message was deleted/i,
  /diese nachricht wurde gel[oö]scht/i,
  /you deleted this message/i,
  /du hast diese nachricht gel[oö]scht/i,
]

const MEDIA_PLACEHOLDER_PATTERNS: RegExp[] = [
  /^<media omitted>$/i,
  /^<medien ausgeschlossen>$/i,
  /^(?:image|video|audio|sticker|gif|document|contact card)\s+omitted$/i,
  /^(?:bild|video|audio|sticker|gif|dokument|kontaktkarte)\s+(?:weggelassen|ausgeschlossen)$/i,
  /^<attached:\s*.+>$/i,
  /^<angeh[aä]ngt:\s*.+>$/i,
]

const EMOJI_RE = /\p{Extended_Pictographic}/u

/**
 * Extracts `_chat.txt` or the largest `.txt` file from a WhatsApp `.zip` export.
 */
export function extractChatTextFromZip(zipBytes: Uint8Array): string {
  const entries = unzipSync(zipBytes)
  const txtEntries: Array<{ name: string; bytes: Uint8Array }> = []

  for (const [name, bytes] of Object.entries(entries)) {
    if (name.startsWith('__MACOSX/') || name.endsWith('/')) continue
    if (name.toLowerCase().endsWith('.txt')) {
      txtEntries.push({ name, bytes })
    }
  }

  if (txtEntries.length === 0) {
    throw new Error('No .txt chat export found inside the ZIP archive.')
  }

  const exactChat = txtEntries.find((entry) => {
    const base = entry.name.split('/').pop()?.toLowerCase() ?? ''
    return base === '_chat.txt'
  })

  const chosen =
    exactChat ??
    txtEntries.reduce((largest, current) =>
      current.bytes.byteLength > largest.bytes.byteLength ? current : largest,
    )

  return new TextDecoder('utf-8').decode(chosen.bytes).replace(/^\uFEFF/, '')
}

function parseDateTime(dateStr: string, timeStr: string, slashMonthFirst?: boolean): Date | null {
  const cleanTime = timeStr.replace(/[\u00A0\u202F]/g, ' ').trim()
  const ampmMatch = cleanTime.match(/([APap])\.?[Mm]\.?$/)
  const hasAmPm = Boolean(ampmMatch)
  const timeCore = cleanTime.replace(/\s*[APap]\.?[Mm]\.?$/, '').trim()
  const timeParts = timeCore.split(':').map((n) => Number.parseInt(n, 10))
  if (timeParts.length < 2 || timeParts.some((n) => !Number.isFinite(n))) return null

  let hours = timeParts[0]
  const minutes = timeParts[1]
  const seconds = timeParts[2] ?? 0

  if (hasAmPm && ampmMatch) {
    const isPm = ampmMatch[1].toLowerCase() === 'p'
    if (hours === 12) {
      hours = isPm ? 12 : 0
    } else if (isPm) {
      hours += 12
    }
  }

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
    return null
  }

  let year: number
  let month: number
  let day: number

  if (dateStr.includes('.')) {
    const parts = dateStr.split('.').map((n) => Number.parseInt(n, 10))
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null
    day = parts[0]
    month = parts[1]
    year = parts[2]
  } else if (dateStr.includes('-')) {
    const parts = dateStr.split('-').map((n) => Number.parseInt(n, 10))
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null
    if (parts[0] >= 1000) {
      year = parts[0]
      month = parts[1]
      day = parts[2]
    } else {
      day = parts[0]
      month = parts[1]
      year = parts[2]
    }
  } else if (dateStr.includes('/')) {
    const parts = dateStr.split('/').map((n) => Number.parseInt(n, 10))
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null
    const [a, b, c] = parts
    year = c
    if (a > 12) {
      day = a
      month = b
    } else if (b > 12) {
      month = a
      day = b
    } else if (slashMonthFirst !== undefined) {
      month = slashMonthFirst ? a : b
      day = slashMonthFirst ? b : a
    } else if (hasAmPm) {
      month = a
      day = b
    } else {
      day = a
      month = b
    }
  } else {
    return null
  }

  if (year < 100) year += 2000
  if (month < 1 || month > 12 || day < 1 || day > 31) return null

  const parsed = new Date(year, month - 1, day, hours, minutes, seconds, 0)
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null
  }
  return parsed
}

function isSystemNotice(text: string): boolean {
  const cleaned = text.replace(ANY_BIDI_RE, '').trim()
  return SYSTEM_NOTICE_PATTERNS.some((pattern) => pattern.test(cleaned))
}

function isMediaPlaceholder(text: string): boolean {
  const cleaned = text.replace(ANY_BIDI_RE, '').trim()
  return MEDIA_PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(cleaned))
}

/**
 * Parses iOS and Android WhatsApp chat export text into structured messages.
 */
export function parseWhatsAppChat(rawText: string): ParsedChatMessage[] {
  const normalized = rawText.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const messages: ParsedChatMessage[] = []

  // Pre-scan slash dates so DD/MM vs MM/DD stays consistent across the entire chat.
  let slashMonthFirst: boolean | undefined
  let dayFirstVotes = 0
  let monthFirstVotes = 0
  for (const rawLine of lines) {
    const line = rawLine.replace(LEADING_BIDI_RE, '')
    const match = line.match(IOS_LINE_RE) ?? line.match(ANDROID_LINE_RE)
    if (!match || !match[1].includes('/')) continue
    const parts = match[1].split('/').map((n) => Number.parseInt(n, 10))
    if (parts.length !== 3) continue
    if (parts[0] > 12 && parts[1] <= 12) dayFirstVotes += 1
    else if (parts[1] > 12 && parts[0] <= 12) monthFirstVotes += 1
  }
  if (monthFirstVotes > dayFirstVotes) slashMonthFirst = true
  else if (dayFirstVotes > monthFirstVotes) slashMonthFirst = false

  for (const rawLine of lines) {
    const line = rawLine.replace(LEADING_BIDI_RE, '')
    const match = line.match(IOS_LINE_RE) ?? line.match(ANDROID_LINE_RE)

    if (match) {
      const [, dateStr, timeStr, rest] = match
      const timestamp = parseDateTime(dateStr, timeStr, slashMonthFirst)
      if (!timestamp) continue

      const colonIdx = rest.indexOf(': ')
      if (colonIdx <= 0) {
        // System event line without "Sender: message"
        continue
      }

      const sender = rest.slice(0, colonIdx).replace(ANY_BIDI_RE, '').trim()
      const text = rest.slice(colonIdx + 2).replace(ANY_BIDI_RE, '').trim()
      if (!sender) continue
      if (isSystemNotice(text)) continue

      messages.push({
        timestamp,
        sender,
        text,
        isMedia: isMediaPlaceholder(text),
      })
    } else if (messages.length > 0 && line.trim().length > 0) {
      const prev = messages[messages.length - 1]
      const cleanedContinuation = line.replace(ANY_BIDI_RE, '')
      if (!prev.isMedia) {
        prev.text = `${prev.text}\n${cleanedContinuation}`
      }
    }
  }

  return messages
}

function anonymizeName(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0)
  if (parts.length === 0) return '?'
  const firstChar = Array.from(parts[0])[0] ?? '?'
  return `${firstChar.toUpperCase()}.`
}

function countWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

function extractEmojis(text: string): string[] {
  const results: string[] = []
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { segment } of segmenter.segment(text)) {
      if (EMOJI_RE.test(segment)) {
        results.push(segment)
      }
    }
  } else {
    for (const ch of Array.from(text)) {
      if (EMOJI_RE.test(ch)) results.push(ch)
    }
  }
  return results
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const med = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
  return Math.round(med * 10) / 10
}

function dayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function computeLongestStreak(dayKeys: Set<string>): number {
  if (dayKeys.size === 0) return 0
  const sortedDays = Array.from(dayKeys)
    .sort()
    .map((key) => {
      const [y, m, d] = key.split('-').map((n) => Number.parseInt(n, 10))
      return Date.UTC(y, m - 1, d)
    })

  const ONE_DAY_MS = 86_400_000
  let longest = 1
  let current = 1

  for (let i = 1; i < sortedDays.length; i++) {
    const diff = Math.round((sortedDays[i] - sortedDays[i - 1]) / ONE_DAY_MS)
    if (diff === 1) {
      current += 1
      if (current > longest) longest = current
    } else if (diff > 1) {
      current = 1
    }
  }
  return longest
}

/**
 * Computes Wrapped statistics, awards, emoji rankings, and hourly activity.
 */
export function computeChatWrapped(
  messages: ParsedChatMessage[],
  options: ChatWrappedOptions = {},
): ChatWrappedReport {
  const { year = 'all', anonymizeNames = false } = options

  const yearSet = new Set<number>()
  for (const msg of messages) {
    yearSet.add(msg.timestamp.getFullYear())
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a)

  const filtered =
    typeof year === 'number'
      ? messages.filter((msg) => msg.timestamp.getFullYear() === year)
      : [...messages]

  filtered.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())

  const hourlyCounts = Array.from({ length: 24 }, () => 0)
  const activeDaySet = new Set<string>()
  const emojiCounts = new Map<string, number>()

  interface Acc {
    messages: number
    words: number
    mediaCount: number
    replyMinutes: number[]
    nightOwlCount: number
    doubleTextBursts: number
  }

  const bySender = new Map<string, Acc>()
  const getAcc = (sender: string): Acc => {
    let acc = bySender.get(sender)
    if (!acc) {
      acc = {
        messages: 0,
        words: 0,
        mediaCount: 0,
        replyMinutes: [],
        nightOwlCount: 0,
        doubleTextBursts: 0,
      }
      bySender.set(sender, acc)
    }
    return acc
  }

  let totalWords = 0
  let mediaCount = 0

  let streakSender: string | null = null
  let streakLen = 0
  let prevMsg: ParsedChatMessage | null = null

  for (const msg of filtered) {
    const acc = getAcc(msg.sender)
    acc.messages += 1

    const hour = msg.timestamp.getHours()
    hourlyCounts[hour] += 1
    if (hour >= 0 && hour <= 4) {
      acc.nightOwlCount += 1
    }

    activeDaySet.add(dayKey(msg.timestamp))

    if (msg.isMedia) {
      mediaCount += 1
      acc.mediaCount += 1
    } else {
      const wc = countWords(msg.text)
      totalWords += wc
      acc.words += wc
      for (const emoji of extractEmojis(msg.text)) {
        emojiCounts.set(emoji, (emojiCounts.get(emoji) ?? 0) + 1)
      }
    }

    if (prevMsg && prevMsg.sender !== msg.sender) {
      const gapMinutes = (msg.timestamp.getTime() - prevMsg.timestamp.getTime()) / 60_000
      if (gapMinutes > 0 && gapMinutes <= 1440) {
        acc.replyMinutes.push(gapMinutes)
      }
    }

    if (msg.sender === streakSender) {
      streakLen += 1
      if (streakLen === 3) {
        acc.doubleTextBursts += 1
      }
    } else {
      streakSender = msg.sender
      streakLen = 1
    }

    prevMsg = msg
  }

  const totalMessages = filtered.length
  const participants: ParticipantStats[] = Array.from(bySender.entries())
    .map(([name, acc]) => {
      const textMsgs = Math.max(1, acc.messages - acc.mediaCount)
      return {
        name,
        displayName: anonymizeNames ? anonymizeName(name) : name,
        messages: acc.messages,
        sharePercent: totalMessages > 0 ? Math.round((acc.messages / totalMessages) * 1000) / 10 : 0,
        words: acc.words,
        avgWords: acc.messages - acc.mediaCount > 0 ? Math.round((acc.words / textMsgs) * 10) / 10 : 0,
        mediaCount: acc.mediaCount,
        medianReplyMinutes: median(acc.replyMinutes),
        nightOwlCount: acc.nightOwlCount,
        doubleTextBursts: acc.doubleTextBursts,
      }
    })
    .sort((a, b) => b.messages - a.messages || a.name.localeCompare(b.name))

  const topChatter =
    participants.length > 0
      ? {
          name: participants[0].name,
          displayName: participants[0].displayName,
          messages: participants[0].messages,
          sharePercent: participants[0].sharePercent,
        }
      : null

  const withReply = participants.filter((p) => p.medianReplyMinutes !== null)
  withReply.sort((a, b) => (a.medianReplyMinutes ?? Infinity) - (b.medianReplyMinutes ?? Infinity))
  const fastestReplier =
    withReply.length > 0 && withReply[0].medianReplyMinutes !== null
      ? {
          name: withReply[0].name,
          displayName: withReply[0].displayName,
          medianReplyMinutes: withReply[0].medianReplyMinutes,
        }
      : null

  const nightOwls = participants
    .filter((p) => p.nightOwlCount > 0)
    .sort((a, b) => b.nightOwlCount - a.nightOwlCount)
  const nightOwl =
    nightOwls.length > 0
      ? {
          name: nightOwls[0].name,
          displayName: nightOwls[0].displayName,
          nightOwlCount: nightOwls[0].nightOwlCount,
        }
      : null

  const doubleTexters = participants
    .filter((p) => p.doubleTextBursts > 0)
    .sort((a, b) => b.doubleTextBursts - a.doubleTextBursts)
  const doubleTexter =
    doubleTexters.length > 0
      ? {
          name: doubleTexters[0].name,
          displayName: doubleTexters[0].displayName,
          doubleTextBursts: doubleTexters[0].doubleTextBursts,
        }
      : null

  const topEmojis: EmojiCount[] = Array.from(emojiCounts.entries())
    .map(([emoji, count]) => ({ emoji, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)

  let peakHour = 0
  for (let h = 1; h < 24; h++) {
    if (hourlyCounts[h] > hourlyCounts[peakHour]) {
      peakHour = h
    }
  }

  return {
    totalMessages,
    totalWords,
    mediaCount,
    activeDays: activeDaySet.size,
    dateRange: {
      start: filtered.length > 0 ? filtered[0].timestamp : null,
      end: filtered.length > 0 ? filtered[filtered.length - 1].timestamp : null,
    },
    availableYears,
    participants,
    awards: {
      topChatter,
      fastestReplier,
      nightOwl,
      doubleTexter,
      longestStreakDays: computeLongestStreak(activeDaySet),
    },
    topEmojis,
    hourlyCounts,
    peakHour,
  }
}

export const DEMO_WHATSAPP_CHAT = `[01.02.26, 09:14:02] Lena: Guten Morgen! Bist du schon wach? ☕️✨
[01.02.26, 09:16:30] Jonas: Halbwegs 😂 Kaffee läuft gerade durch ☕️
[01.02.26, 09:17:05] Lena: Perfekt! Sollen wir heute Abend Pizza holen? 🍕🔥
[01.02.26, 09:18:12] Jonas: Safe, 100%! 🍕
[02.02.26, 21:40:10] Lena: Schau dir mal das Foto vom Sonnenuntergang an 😍
[02.02.26, 21:40:25] Lena: <Medien ausgeschlossen>
[02.02.26, 21:41:00] Lena: Und noch eins haha 📸
[02.02.26, 21:43:15] Jonas: Wow, richtig schön! 🔥✨
[03.02.26, 01:12:44] Jonas: Random 1am thought: wir sollten dieses Jahr nach Lissabon fliegen ✈️🇵🇹
[03.02.26, 01:14:10] Lena: Haha du bist noch wach?? 😂 Bin sofort dabei! ✈️✨
[03.02.26, 01:15:22] Jonas: Hab schon Flüge geschaut 👀
[04.02.26, 18:30:00] Lena: Bin gleich am Bahnhof 🚆
[04.02.26, 18:32:10] Jonas: Stehe schon am Ausgang mit zwei Matcha 🍵✨
[05.02.26, 22:05:19] Lena: Hast du die neue Folge schon gesehen?! 😱
[05.02.26, 22:05:40] Lena: Kein Spoiler aber das Ende!!
[05.02.26, 22:06:02] Lena: Ich bin komplett sprachlos 😂🔥
[05.02.26, 22:09:30] Jonas: Okay ich starte sie jetzt sofort! 🍿
[14.06.26, 15:20:00] Lena: Sommer-Vibes im Park heute ☀️😎
[14.06.26, 15:22:18] Jonas: Bringe Erdbeeren und kalte Limo mit 🍓🧊
[14.06.26, 15:23:05] Lena: Bester Mensch ❤️✨
[22.09.26, 02:18:11] Jonas: Kann nicht schlafen, höre alte Playlists 🎧🌙
[22.09.26, 02:21:45] Lena: Schick mir den Link! 🎧🔥
[22.09.26, 02:22:30] Jonas: Kommt sofort ✨
[15.11.26, 19:45:00] Lena: Glühwein-Saison startet bald 🍷❄️
[15.11.26, 19:47:12] Jonas: Endlich!! Freitag Weihnachtsmarkt? 🎄✨
[15.11.26, 19:48:00] Lena: Gebucht! 😂🎄
[05.12.26, 20:10:00] Lena: Krass wie schnell 2026 vergangen ist 🤯✨
[05.12.26, 20:11:30] Jonas: Echt so! Lass mal unser Chat Wrapped anschauen 😂🔥
[06.12.26, 11:05:12] Lena: 100% offline ohne Upload, liebs ❤️☕️
[06.12.26, 11:06:40] Jonas: Beste Idee des Jahres ✨🔥`

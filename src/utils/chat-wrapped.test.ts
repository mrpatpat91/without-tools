import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import {
  DEMO_WHATSAPP_CHAT,
  computeChatWrapped,
  extractChatTextFromZip,
  parseWhatsAppChat,
} from './chat-wrapped'

describe('extractChatTextFromZip', () => {
  it('prefers _chat.txt over other txt files in a WhatsApp ZIP', () => {
    const zip = zipSync({
      'notes.txt': strToU8('A very long unrelated text file that should not be chosen over _chat.txt'),
      'WhatsApp Chat/_chat.txt': strToU8('[06.12.26, 14:22:10] Anna: Hallo!'),
      '__MACOSX/_chat.txt': strToU8('macOS resource fork junk'),
    })
    expect(extractChatTextFromZip(zip)).toBe('[06.12.26, 14:22:10] Anna: Hallo!')
  })

  it('falls back to the largest .txt file when _chat.txt is absent', () => {
    const zip = zipSync({
      'small.txt': strToU8('hi'),
      'WhatsApp Chat with Alex.txt': strToU8('06.12.26, 14:22 - Alex: Longer chat export here!'),
    })
    expect(extractChatTextFromZip(zip)).toContain('Alex: Longer chat export here!')
  })

  it('throws when no .txt file exists in the ZIP', () => {
    const zip = zipSync({
      'photo.jpg': new Uint8Array([1, 2, 3]),
    })
    expect(() => extractChatTextFromZip(zip)).toThrow(/No \.txt/i)
  })
})

describe('parseWhatsAppChat', () => {
  it('parses iOS bracket format (DE 24h and EN 12h AM/PM), multiline, LRM, encryption notices, and media', () => {
    const raw = [
      '\u200E[06.12.26, 14:22:10] System: Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt.',
      '\u200E[06.12.26, 14:22:15] Anna: Hallo Welt!',
      'Das ist eine zweite Zeile',
      '[12/6/26, 2:25:10 PM] Ben: Hey! 😊',
      '[12/6/26, 2:26:00 PM] Anna: <Media omitted>',
    ].join('\n')

    const parsed = parseWhatsAppChat(raw)
    expect(parsed).toHaveLength(3)
    expect(parsed[0].sender).toBe('Anna')
    expect(parsed[0].text).toBe('Hallo Welt!\nDas ist eine zweite Zeile')
    expect(parsed[0].timestamp.getFullYear()).toBe(2026)
    expect(parsed[0].timestamp.getMonth()).toBe(11)
    expect(parsed[0].timestamp.getDate()).toBe(6)
    expect(parsed[0].timestamp.getHours()).toBe(14)

    expect(parsed[1].sender).toBe('Ben')
    expect(parsed[1].timestamp.getHours()).toBe(14)
    expect(parsed[1].timestamp.getMinutes()).toBe(25)

    expect(parsed[2].isMedia).toBe(true)
  })

  it('parses Android dash format (24h and 12h)', () => {
    const raw = [
      '06.12.26, 14:22 - Messages and calls are end-to-end encrypted.',
      '06.12.26, 14:23 - Clara: Moin!',
      '12/06/2026, 2:25 pm - David: Servus!',
      '12/06/2026, 2:26 pm - Clara: <Medien ausgeschlossen>',
    ].join('\n')

    const parsed = parseWhatsAppChat(raw)
    expect(parsed).toHaveLength(3)
    expect(parsed[0].sender).toBe('Clara')
    expect(parsed[1].sender).toBe('David')
    expect(parsed[1].timestamp.getHours()).toBe(14)
    expect(parsed[2].isMedia).toBe(true)
  })
})

describe('computeChatWrapped', () => {
  it('computes stats, awards, emojis, streaks, hourly counts, and anonymization', () => {
    const messages = parseWhatsAppChat(DEMO_WHATSAPP_CHAT)
    expect(messages.length).toBeGreaterThanOrEqual(25)

    const report = computeChatWrapped(messages, { year: 2026, anonymizeNames: false })
    expect(report.totalMessages).toBe(messages.length)
    expect(report.mediaCount).toBe(1)
    expect(report.totalWords).toBeGreaterThan(50)
    expect(report.activeDays).toBeGreaterThanOrEqual(5)
    expect(report.availableYears).toEqual([2026])
    expect(report.participants).toHaveLength(2)
    expect(report.awards.topChatter).not.toBeNull()
    expect(report.awards.fastestReplier).not.toBeNull()
    expect(report.awards.nightOwl).not.toBeNull()
    expect(report.awards.doubleTexter).not.toBeNull()
    expect(report.awards.longestStreakDays).toBe(5)
    expect(report.topEmojis.length).toBeGreaterThan(0)
    expect(report.hourlyCounts).toHaveLength(24)

    const anon = computeChatWrapped(messages, { year: 'all', anonymizeNames: true })
    expect(anon.participants.map((p) => p.displayName)).toEqual(
      expect.arrayContaining(['L.', 'J.']),
    )
  })

  it('filters by year accurately', () => {
    const messages = parseWhatsAppChat(DEMO_WHATSAPP_CHAT)
    const empty2025 = computeChatWrapped(messages, { year: 2025 })
    expect(empty2025.totalMessages).toBe(0)
    expect(empty2025.availableYears).toEqual([2026])
  })
})

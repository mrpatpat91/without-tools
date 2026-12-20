import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import { canvasBlob } from '../utils/image'
import {
  DEMO_WHATSAPP_CHAT,
  type ChatWrappedReport,
  type ParsedChatMessage,
  computeChatWrapped,
  extractChatTextFromZip,
  parseWhatsAppChat,
} from '../utils/chat-wrapped'

type CardThemeId = 'emerald' | 'sunset' | 'violet' | 'alabaster'
type CardFormatId = 'story' | 'feed'

interface CardTheme {
  bgTop: string
  bgBottom: string
  glow: string
  cardBg: string
  cardBorder: string
  text: string
  muted: string
  accent: string
  accentSoft: string
  barBg: string
}

const THEMES: Record<CardThemeId, CardTheme> = {
  emerald: {
    bgTop: '#062c22',
    bgBottom: '#0b1514',
    glow: 'rgba(16, 185, 129, 0.24)',
    cardBg: 'rgba(255, 255, 255, 0.07)',
    cardBorder: 'rgba(255, 255, 255, 0.14)',
    text: '#f4fbf8',
    muted: '#9ec5b8',
    accent: '#34d399',
    accentSoft: 'rgba(52, 211, 153, 0.22)',
    barBg: 'rgba(255, 255, 255, 0.12)',
  },
  sunset: {
    bgTop: '#3b1025',
    bgBottom: '#160d18',
    glow: 'rgba(251, 146, 60, 0.28)',
    cardBg: 'rgba(255, 255, 255, 0.08)',
    cardBorder: 'rgba(255, 255, 255, 0.16)',
    text: '#fff7f2',
    muted: '#f3b7a6',
    accent: '#fb923c',
    accentSoft: 'rgba(251, 146, 60, 0.24)',
    barBg: 'rgba(255, 255, 255, 0.14)',
  },
  violet: {
    bgTop: '#1e1042',
    bgBottom: '#0d0b1e',
    glow: 'rgba(167, 139, 250, 0.28)',
    cardBg: 'rgba(255, 255, 255, 0.07)',
    cardBorder: 'rgba(255, 255, 255, 0.15)',
    text: '#f5f3ff',
    muted: '#c4b5fd',
    accent: '#a78bfa',
    accentSoft: 'rgba(167, 139, 250, 0.24)',
    barBg: 'rgba(255, 255, 255, 0.13)',
  },
  alabaster: {
    bgTop: '#f8f6f1',
    bgBottom: '#ece7dc',
    glow: 'rgba(15, 118, 110, 0.10)',
    cardBg: 'rgba(255, 255, 255, 0.82)',
    cardBorder: 'rgba(15, 23, 42, 0.10)',
    text: '#111827',
    muted: '#4b5563',
    accent: '#0f766e',
    accentSoft: 'rgba(15, 118, 110, 0.14)',
    barBg: 'rgba(15, 23, 42, 0.09)',
  },
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function formatShortNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value)
}

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

function renderStoryCard(
  canvas: HTMLCanvasElement,
  report: ChatWrappedReport,
  options: {
    theme: CardThemeId
    format: CardFormatId
    yearLabel: string
    en: boolean
  },
): void {
  const width = 1080
  const height = options.format === 'story' ? 1920 : 1350
  canvas.width = width
  canvas.height = height

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const theme = THEMES[options.theme]
  const localeStr = options.en ? 'en-US' : 'de-DE'
  const compact = options.format === 'feed'
  const pad = 64

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, width, height)
  grad.addColorStop(0, theme.bgTop)
  grad.addColorStop(1, theme.bgBottom)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, width, height)

  // Soft decorative glow
  const glow = ctx.createRadialGradient(width * 0.8, height * 0.16, 40, width * 0.8, height * 0.16, 620)
  glow.addColorStop(0, theme.glow)
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  const fontStack = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'

  // Header pill
  let y = compact ? 58 : 88
  ctx.font = `700 28px ${fontStack}`
  const pillText = `CHAT WRAPPED · ${options.yearLabel.toUpperCase()}`
  const pillWidth = ctx.measureText(pillText).width + 52
  drawRoundedRect(ctx, pad, y, pillWidth, 54, 27)
  ctx.fillStyle = theme.accentSoft
  ctx.fill()
  ctx.fillStyle = theme.accent
  ctx.fillText(pillText, pad + 26, y + 37)

  y += compact ? 86 : 112

  // Hero stat: total messages
  ctx.fillStyle = theme.text
  ctx.font = `800 ${compact ? 112 : 136}px ${fontStack}`
  ctx.fillText(formatShortNumber(report.totalMessages, localeStr), pad, y + (compact ? 92 : 112))
  y += compact ? 116 : 146

  ctx.fillStyle = theme.muted
  ctx.font = `600 34px ${fontStack}`
  const subtitle = options.en
    ? `messages · ${formatShortNumber(report.totalWords, localeStr)} words · ${report.activeDays} active days`
    : `Nachrichten · ${formatShortNumber(report.totalWords, localeStr)} Wörter · ${report.activeDays} aktive Tage`
  ctx.fillText(subtitle, pad, y)

  y += compact ? 42 : 60

  // Top participants card
  const partCount = Math.min(report.participants.length, 3)
  const partCardH = compact ? 64 + partCount * 54 : 84 + partCount * 66
  drawRoundedRect(ctx, pad, y, width - pad * 2, partCardH, 28)
  ctx.fillStyle = theme.cardBg
  ctx.fill()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 2
  ctx.stroke()

  ctx.fillStyle = theme.muted
  ctx.font = `700 24px ${fontStack}`
  ctx.fillText(options.en ? 'MESSAGE SHARE' : 'NACHRICHTEN-ANTEIL', pad + 32, y + 44)

  let py = y + (compact ? 80 : 96)
  for (const participant of report.participants.slice(0, 3)) {
    ctx.fillStyle = theme.text
    ctx.font = `700 30px ${fontStack}`
    const label = `${participant.displayName}`
    ctx.fillText(label, pad + 32, py)

    const pctText = `${participant.sharePercent}% (${formatShortNumber(participant.messages, localeStr)})`
    ctx.fillStyle = theme.muted
    ctx.font = `600 26px ${fontStack}`
    const pctWidth = ctx.measureText(pctText).width
    ctx.fillText(pctText, width - pad - 32 - pctWidth, py)

    // Progress bar
    const barY = py + 12
    const barW = width - pad * 2 - 64
    drawRoundedRect(ctx, pad + 32, barY, barW, 12, 6)
    ctx.fillStyle = theme.barBg
    ctx.fill()
    drawRoundedRect(ctx, pad + 32, barY, Math.max(12, (barW * participant.sharePercent) / 100), 12, 6)
    ctx.fillStyle = theme.accent
    ctx.fill()

    py += compact ? 54 : 66
  }

  y += partCardH + (compact ? 28 : 40)

  // Awards 2x2 grid
  const awards: Array<{ label: string; value: string; detail: string }> = [
    {
      label: options.en ? 'TOP CHATTER' : 'MEISTE NACHRICHTEN',
      value: report.awards.topChatter?.displayName ?? '—',
      detail: report.awards.topChatter ? `${report.awards.topChatter.sharePercent}%` : '',
    },
    {
      label: options.en ? 'FASTEST REPLIER' : 'SCHNELLSTE ANTWORT',
      value: report.awards.fastestReplier?.displayName ?? '—',
      detail: report.awards.fastestReplier
        ? `${report.awards.fastestReplier.medianReplyMinutes} min`
        : '',
    },
    {
      label: options.en ? 'NIGHT OWL (00–05h)' : 'NACHTEULE (00–05 Uhr)',
      value: report.awards.nightOwl?.displayName ?? '—',
      detail: report.awards.nightOwl
        ? `${report.awards.nightOwl.nightOwlCount}×`
        : options.en
          ? 'Early birds'
          : 'Frühschläfer',
    },
    {
      label: options.en ? 'LONGEST STREAK' : 'LÄNGSTE SERIE',
      value: `${report.awards.longestStreakDays} ${options.en ? 'days' : 'Tage'}`,
      detail: report.awards.doubleTexter
        ? `${options.en ? 'Double-text' : 'Doppeltext'}: ${report.awards.doubleTexter.displayName}`
        : `${report.mediaCount} ${options.en ? 'media' : 'Medien'}`,
    },
  ]

  const gap = 24
  const tileW = (width - pad * 2 - gap) / 2
  const tileH = compact ? 154 : 188

  awards.forEach((award, idx) => {
    const col = idx % 2
    const row = Math.floor(idx / 2)
    const tx = pad + col * (tileW + gap)
    const ty = y + row * (tileH + gap)

    drawRoundedRect(ctx, tx, ty, tileW, tileH, 24)
    ctx.fillStyle = theme.cardBg
    ctx.fill()
    ctx.strokeStyle = theme.cardBorder
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.fillStyle = theme.muted
    ctx.font = `700 22px ${fontStack}`
    ctx.fillText(award.label, tx + 28, ty + 46)

    ctx.fillStyle = theme.text
    ctx.font = `800 ${compact ? 38 : 44}px ${fontStack}`
    const truncated = award.value.length > 16 ? `${award.value.slice(0, 15)}…` : award.value
    ctx.fillText(truncated, tx + 28, ty + (compact ? 102 : 114))

    ctx.fillStyle = theme.accent
    ctx.font = `600 26px ${fontStack}`
    ctx.fillText(award.detail, tx + 28, ty + (compact ? 138 : 158))
  })

  y += tileH * 2 + gap + (compact ? 28 : 40)

  // Top Emojis & Peak Hour card
  const bottomCardH = compact ? 190 : 280
  drawRoundedRect(ctx, pad, y, width - pad * 2, bottomCardH, 28)
  ctx.fillStyle = theme.cardBg
  ctx.fill()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 2
  ctx.stroke()

  ctx.fillStyle = theme.muted
  ctx.font = `700 24px ${fontStack}`
  const peakLabel = options.en
    ? `TOP EMOJIS · PEAK HOUR ${formatHour(report.peakHour)}`
    : `TOP-EMOJIS · PEAK-STUNDE ${formatHour(report.peakHour)}`
  ctx.fillText(peakLabel, pad + 32, y + 46)

  if (report.topEmojis.length > 0) {
    let ex = pad + 32
    const ey = y + (compact ? 116 : 128)
    for (const item of report.topEmojis) {
      ctx.font = `400 ${compact ? 48 : 56}px ${fontStack}`
      ctx.fillText(item.emoji, ex, ey)
      ctx.fillStyle = theme.muted
      ctx.font = `700 24px ${fontStack}`
      ctx.fillText(`${item.count}`, ex + (compact ? 58 : 66), ey - 6)
      ex += compact ? 172 : 178
    }
  } else {
    ctx.fillStyle = theme.muted
    ctx.font = `600 28px ${fontStack}`
    ctx.fillText(options.en ? 'No emojis found' : 'Keine Emojis gefunden', pad + 32, y + 112)
  }

  // Mini 24h bar chart inside bottom card (for story format or compact strip)
  const chartX = pad + 32
  const chartW = width - pad * 2 - 64
  const chartH = compact ? 36 : 92
  const chartBottomY = y + bottomCardH - 26
  const maxHour = Math.max(1, ...report.hourlyCounts)
  const barSlot = chartW / 24
  for (let h = 0; h < 24; h++) {
    const val = report.hourlyCounts[h]
    const bh = Math.max(4, (val / maxHour) * chartH)
    ctx.fillStyle = h === report.peakHour ? theme.accent : theme.barBg
    drawRoundedRect(ctx, chartX + h * barSlot + 3, chartBottomY - bh, barSlot - 6, bh, 4)
    ctx.fill()
  }

  // Footer badge
  ctx.fillStyle = theme.muted
  ctx.font = `600 24px ${fontStack}`
  const footer = '100% offline · 0 KB uploaded · without.tools'
  const footerW = ctx.measureText(footer).width
  ctx.fillText(footer, (width - footerW) / 2, height - (compact ? 30 : 48))
}

export function mount({ root, locale }: ToolContext): () => void {
  const en = locale === 'en'
  const copy = en
    ? {
        dropTitle: 'Drop WhatsApp export (.zip or .txt)',
        dropHint: 'iOS & Android exports · 100% local in your browser · 0 KB uploaded',
        demoBtn: 'Load Demo Chat',
        themeLabel: 'Card theme',
        themeEmerald: 'Emerald Night',
        themeSunset: 'Sunset Glow',
        themeViolet: 'Midnight Violet',
        themeAlabaster: 'Alabaster Light',
        formatLabel: 'Card format',
        formatStory: '9:16 Story (1080×1920)',
        formatFeed: '4:5 Feed (1080×1350)',
        yearLabel: 'Year',
        yearAll: 'All time',
        anonLabel: 'Initials only (hide full names)',
        copyPng: 'Copy Card PNG',
        downloadPng: 'Download Story PNG',
        statMessages: 'Messages',
        statWords: 'Words',
        statDays: 'Active days',
        statMedia: 'Media items',
        statPeak: 'Peak hour',
        statStreak: 'Longest streak',
        awardsHeading: 'Chat Awards',
        topChatter: 'Top chatter',
        fastestReplier: 'Fastest replier',
        nightOwl: 'Night owl (00–05h)',
        doubleTexter: 'Double-texter (3+ in a row)',
        topEmojis: 'Top emojis',
        loadedStatus: (count: number) => `Parsed ${count} messages locally. Story card ready.`,
        demoStatus: 'Demo chat loaded. Customize theme, format, or privacy initials below.',
        emptyError: 'No WhatsApp messages could be parsed from this file.',
        zipError: 'Could not read ZIP archive. Please export as WhatsApp .zip or .txt.',
        txtError: 'Could not read text file. Please provide a valid UTF-8 WhatsApp .txt export.',
        copiedPng: 'Story card PNG copied to clipboard.',
        copyPngError: 'Clipboard image copy is not supported in this browser. Use Download PNG instead.',
        note: '100% offline · Your WhatsApp chat never leaves your device.',
      }
    : {
        dropTitle: 'WhatsApp-Export ablegen (.zip oder .txt)',
        dropHint: 'iOS- & Android-Exporte · 100 % lokal im Browser · 0 KB Upload',
        demoBtn: 'Demo-Chat laden',
        themeLabel: 'Karten-Design',
        themeEmerald: 'Smaragd-Nacht',
        themeSunset: 'Sonnenuntergang',
        themeViolet: 'Mitternachts-Violett',
        themeAlabaster: 'Alabaster Hell',
        formatLabel: 'Karten-Format',
        formatStory: '9:16 Story (1080×1920)',
        formatFeed: '4:5 Feed (1080×1350)',
        yearLabel: 'Jahr',
        yearAll: 'Gesamter Zeitraum',
        anonLabel: 'Nur Initialen (volle Namen ausblenden)',
        copyPng: 'Karte als PNG kopieren',
        downloadPng: 'Story-PNG laden',
        statMessages: 'Nachrichten',
        statWords: 'Wörter',
        statDays: 'Aktive Tage',
        statMedia: 'Medien',
        statPeak: 'Peak-Stunde',
        statStreak: 'Längste Serie',
        awardsHeading: 'Chat-Awards',
        topChatter: 'Meiste Nachrichten',
        fastestReplier: 'Schnellste Antwort',
        nightOwl: 'Nachteule (00–05 Uhr)',
        doubleTexter: 'Doppeltexter (3+ am Stück)',
        topEmojis: 'Top-Emojis',
        loadedStatus: (count: number) => `${count} Nachrichten lokal ausgewertet. Story-Karte bereit.`,
        demoStatus: 'Demo-Chat geladen. Design, Format oder Initialen-Modus unten anpassen.',
        emptyError: 'In dieser Datei wurden keine WhatsApp-Nachrichten erkannt.',
        zipError: 'ZIP-Archiv konnte nicht gelesen werden. Bitte WhatsApp-.zip oder .txt verwenden.',
        txtError: 'Textdatei konnte nicht gelesen werden. Bitte einen gültigen UTF-8 WhatsApp-.txt-Export verwenden.',
        copiedPng: 'Story-Karte als PNG in die Zwischenablage kopiert.',
        copyPngError: 'Bild-Kopieren wird in diesem Browser nicht unterstützt. Bitte PNG laden nutzen.',
        note: '100 % offline · Dein WhatsApp-Chat verlässt niemals dein Gerät.',
      }

  setTrustedMarkup(
    root,
    `
    <label class="drop" id="cw-drop" for="cw-file">
      <b>${copy.dropTitle}</b>
      ${copy.dropHint}
    </label>
    <input class="visually-hidden" id="cw-file" type="file" accept=".zip,.txt,text/plain,application/zip">
    <div class="btn-row">
      <button class="btn ghost" id="cw-demo" type="button">${copy.demoBtn}</button>
    </div>
    <div class="row">
      <div class="frow">
        <label class="fl" for="cw-theme">${copy.themeLabel}</label>
        <select id="cw-theme">
          <option value="emerald" selected>${copy.themeEmerald}</option>
          <option value="sunset">${copy.themeSunset}</option>
          <option value="violet">${copy.themeViolet}</option>
          <option value="alabaster">${copy.themeAlabaster}</option>
        </select>
      </div>
      <div class="frow">
        <label class="fl" for="cw-format">${copy.formatLabel}</label>
        <select id="cw-format">
          <option value="story" selected>${copy.formatStory}</option>
          <option value="feed">${copy.formatFeed}</option>
        </select>
      </div>
      <div class="frow">
        <label class="fl" for="cw-year">${copy.yearLabel}</label>
        <select id="cw-year">
          <option value="all" selected>${copy.yearAll}</option>
        </select>
      </div>
    </div>
    <label class="check">
      <input id="cw-anon" type="checkbox">
      <span>${copy.anonLabel}</span>
    </label>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="cw-status" role="status"></div>
    <div class="result" id="cw-result" aria-live="polite" hidden>
      <div class="wordcount-metrics">
        <div class="kv"><b>${copy.statMessages}</b><span id="cw-stat-msgs">0</span></div>
        <div class="kv"><b>${copy.statWords}</b><span id="cw-stat-words">0</span></div>
        <div class="kv"><b>${copy.statDays}</b><span id="cw-stat-days">0</span></div>
        <div class="kv"><b>${copy.statMedia}</b><span id="cw-stat-media">0</span></div>
        <div class="kv"><b>${copy.statPeak}</b><span id="cw-stat-peak">00:00</span></div>
        <div class="kv"><b>${copy.statStreak}</b><span id="cw-stat-streak">0</span></div>
      </div>
      <div class="wordcount-metrics" id="cw-awards"></div>
      <div class="preview">
        <canvas id="cw-canvas"></canvas>
      </div>
      <div class="btn-row" id="cw-actions">
        <button class="btn ghost" id="cw-copy-png" type="button">${copy.copyPng}</button>
        <span id="cw-download-slot"></span>
      </div>
    </div>
  `,
  )

  const dropLabel = required<HTMLLabelElement>(root, '#cw-drop')
  const fileInput = required<HTMLInputElement>(root, '#cw-file')
  const demoBtn = required<HTMLButtonElement>(root, '#cw-demo')
  const themeSelect = required<HTMLSelectElement>(root, '#cw-theme')
  const formatSelect = required<HTMLSelectElement>(root, '#cw-format')
  const yearSelect = required<HTMLSelectElement>(root, '#cw-year')
  const anonCheck = required<HTMLInputElement>(root, '#cw-anon')
  const statusEl = required<HTMLElement>(root, '#cw-status')
  const resultEl = required<HTMLElement>(root, '#cw-result')
  const statMsgs = required<HTMLElement>(root, '#cw-stat-msgs')
  const statWords = required<HTMLElement>(root, '#cw-stat-words')
  const statDays = required<HTMLElement>(root, '#cw-stat-days')
  const statMedia = required<HTMLElement>(root, '#cw-stat-media')
  const statPeak = required<HTMLElement>(root, '#cw-stat-peak')
  const statStreak = required<HTMLElement>(root, '#cw-stat-streak')
  const awardsEl = required<HTMLElement>(root, '#cw-awards')
  const canvas = required<HTMLCanvasElement>(root, '#cw-canvas')
  const copyPngBtn = required<HTMLButtonElement>(root, '#cw-copy-png')
  const downloadSlot = required<HTMLElement>(root, '#cw-download-slot')

  let parsedMessages: ParsedChatMessage[] = []
  let currentBlob: Blob | null = null
  let renderSeq = 0
  let disposed = false

  const populateYears = (years: number[]) => {
    const prev = yearSelect.value
    yearSelect.replaceChildren()
    const allOpt = document.createElement('option')
    allOpt.value = 'all'
    allOpt.textContent = copy.yearAll
    yearSelect.appendChild(allOpt)

    for (const y of years) {
      const opt = document.createElement('option')
      opt.value = String(y)
      opt.textContent = String(y)
      yearSelect.appendChild(opt)
    }

    if (prev && Array.from(yearSelect.options).some((o) => o.value === prev)) {
      yearSelect.value = prev
    } else if (years.length > 0) {
      yearSelect.value = String(years[0])
    } else {
      yearSelect.value = 'all'
    }
  }

  const updateView = async () => {
    if (parsedMessages.length === 0) return
    const seq = ++renderSeq
    const yearVal = yearSelect.value === 'all' ? 'all' : Number.parseInt(yearSelect.value, 10)
    const report = computeChatWrapped(parsedMessages, {
      year: yearVal,
      anonymizeNames: anonCheck.checked,
    })

    const localeStr = en ? 'en-US' : 'de-DE'
    statMsgs.textContent = formatShortNumber(report.totalMessages, localeStr)
    statWords.textContent = formatShortNumber(report.totalWords, localeStr)
    statDays.textContent = String(report.activeDays)
    statMedia.textContent = String(report.mediaCount)
    statPeak.textContent = formatHour(report.peakHour)
    statStreak.textContent = `${report.awards.longestStreakDays} ${en ? 'd' : 'T'}`

    awardsEl.replaceChildren()
    const awardRows: Array<[string, string]> = [
      [
        copy.topChatter,
        report.awards.topChatter
          ? `${report.awards.topChatter.displayName} (${report.awards.topChatter.sharePercent}%)`
          : '—',
      ],
      [
        copy.fastestReplier,
        report.awards.fastestReplier
          ? `${report.awards.fastestReplier.displayName} (${report.awards.fastestReplier.medianReplyMinutes} min)`
          : '—',
      ],
      [
        copy.nightOwl,
        report.awards.nightOwl
          ? `${report.awards.nightOwl.displayName} (${report.awards.nightOwl.nightOwlCount}×)`
          : '—',
      ],
      [
        copy.doubleTexter,
        report.awards.doubleTexter
          ? `${report.awards.doubleTexter.displayName} (${report.awards.doubleTexter.doubleTextBursts}×)`
          : '—',
      ],
      [
        copy.topEmojis,
        report.topEmojis.length > 0
          ? report.topEmojis.map((e) => `${e.emoji} ${e.count}`).join('  ')
          : '—',
      ],
    ]

    for (const [label, value] of awardRows) {
      const kv = document.createElement('div')
      kv.className = 'kv'
      const b = document.createElement('b')
      b.textContent = label
      const span = document.createElement('span')
      span.textContent = value
      kv.append(b, span)
      awardsEl.appendChild(kv)
    }

    const theme = (themeSelect.value as CardThemeId) || 'emerald'
    const format = (formatSelect.value as CardFormatId) || 'story'
    const yearLabel = yearVal === 'all' ? copy.yearAll : String(yearVal)

    renderStoryCard(canvas, report, { theme, format, yearLabel, en })

    const blob = await canvasBlob(canvas, 'image/png', 1)
    if (disposed || seq !== renderSeq) return

    currentBlob = blob
    clearResultDownloads(downloadSlot)
    const filename = `chat-wrapped-${yearVal === 'all' ? 'all' : yearVal}-${format}.png`
    const dl = createResultDownload(downloadSlot, blob, filename, {
      label: copy.downloadPng,
      className: 'btn',
    })
    downloadSlot.replaceChildren(dl)

    resultEl.hidden = false
    resultEl.dataset.resultReady = 'true'
  }

  const loadRawChat = async (rawText: string, isDemo = false) => {
    const messages = parseWhatsAppChat(rawText)
    if (messages.length === 0) {
      parsedMessages = []
      resultEl.hidden = true
      delete resultEl.dataset.resultReady
      setStatus(statusEl, copy.emptyError, true)
      return
    }
    parsedMessages = messages
    const initial = computeChatWrapped(messages)
    populateYears(initial.availableYears)
    setStatus(statusEl, isDemo ? copy.demoStatus : copy.loadedStatus(messages.length))
    await updateView()
  }

  const handleFile = async (file: File) => {
    const lower = file.name.toLowerCase()
    const isZip = lower.endsWith('.zip') || file.type === 'application/zip'
    try {
      if (isZip) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const text = extractChatTextFromZip(bytes)
        await loadRawChat(text)
      } else {
        const text = await file.text()
        await loadRawChat(text)
      }
    } catch {
      setStatus(statusEl, isZip ? copy.zipError : copy.txtError, true)
    }
  }

  const onFileChange = () => {
    const file = fileInput.files?.[0]
    if (file) void handleFile(file)
    fileInput.value = ''
  }

  const onDragOver = (event: DragEvent) => {
    event.preventDefault()
    dropLabel.classList.add('over')
  }

  const onDragLeave = () => {
    dropLabel.classList.remove('over')
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    dropLabel.classList.remove('over')
    const file = event.dataTransfer?.files?.[0]
    if (file) void handleFile(file)
  }

  const onDemoClick = () => {
    void loadRawChat(DEMO_WHATSAPP_CHAT, true)
  }

  const onControlChange = () => {
    void updateView()
  }

  const onCopyPng = async () => {
    if (!currentBlob) return
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        setStatus(statusEl, copy.copyPngError, true)
        return
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': currentBlob })])
      setStatus(statusEl, copy.copiedPng)
    } catch {
      setStatus(statusEl, copy.copyPngError, true)
    }
  }

  fileInput.addEventListener('change', onFileChange)
  dropLabel.addEventListener('dragover', onDragOver)
  dropLabel.addEventListener('dragleave', onDragLeave)
  dropLabel.addEventListener('drop', onDrop)
  demoBtn.addEventListener('click', onDemoClick)
  themeSelect.addEventListener('change', onControlChange)
  formatSelect.addEventListener('change', onControlChange)
  yearSelect.addEventListener('change', onControlChange)
  anonCheck.addEventListener('change', onControlChange)
  copyPngBtn.addEventListener('click', onCopyPng)

  return () => {
    disposed = true
    fileInput.removeEventListener('change', onFileChange)
    dropLabel.removeEventListener('dragover', onDragOver)
    dropLabel.removeEventListener('dragleave', onDragLeave)
    dropLabel.removeEventListener('drop', onDrop)
    demoBtn.removeEventListener('click', onDemoClick)
    themeSelect.removeEventListener('change', onControlChange)
    formatSelect.removeEventListener('change', onControlChange)
    yearSelect.removeEventListener('change', onControlChange)
    anonCheck.removeEventListener('change', onControlChange)
    copyPngBtn.removeEventListener('click', onCopyPng)
    clearResultDownloads(downloadSlot)
  }
}

export default { mount }

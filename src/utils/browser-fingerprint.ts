export interface BrowserSignals {
  screenResolution: string
  viewport: string
  devicePixelRatio: number | null
  colorDepth: number | null
  hardwareConcurrency: number | null
  deviceMemoryGb: number | null
  timezone: string
  utcOffsetMinutes: number
  languages: string[]
  platform: string
  userAgent: string
  maxTouchPoints: number | null
  cookiesEnabled: boolean | null
  doNotTrack: string | null
  globalPrivacyControl: boolean | null
  webglVendor: string | null
  webglRenderer: string | null
  canvasHash: string | null
  collectedAt: string
}

export type UniquenessLevel = 'High' | 'Medium' | 'Low'

export interface UniquenessAssessment {
  level: UniquenessLevel
  score: number
  maxScore: number
  labelDe: string
  labelEn: string
  explanationDe: string
  explanationEn: string
  contributingSignals: string[]
}

interface NavigatorWithExtras extends Navigator {
  deviceMemory?: number
  globalPrivacyControl?: boolean
}

function bytesToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function collectWebGLInfo(): { vendor: string | null; renderer: string | null } {
  if (typeof document === 'undefined') return { vendor: null, renderer: null }
  let canvas: HTMLCanvasElement | null = null
  try {
    canvas = document.createElement('canvas')
    const gl = (canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null
    if (!gl) return { vendor: null, renderer: null }

    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
    const vendor = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) ?? '')
      : String(gl.getParameter(gl.VENDOR) ?? '')
    const renderer = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '')
      : String(gl.getParameter(gl.RENDERER) ?? '')

    const loseContext = gl.getExtension('WEBGL_lose_context')
    loseContext?.loseContext()

    return {
      vendor: vendor.trim() || null,
      renderer: renderer.trim() || null,
    }
  } catch {
    return { vendor: null, renderer: null }
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

async function computeCanvasFingerprintHash(): Promise<string | null> {
  if (typeof document === 'undefined' || typeof crypto === 'undefined' || !crypto.subtle) {
    return null
  }
  let canvas: HTMLCanvasElement | null = null
  try {
    canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 60
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    ctx.textBaseline = 'top'
    ctx.fillStyle = '#f8fafc'
    ctx.fillRect(0, 0, 240, 60)

    ctx.fillStyle = '#0f172a'
    ctx.font = '15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.fillText('without.tools · 0 KB · Cwm fjord', 8, 8)

    ctx.fillStyle = 'rgba(14, 165, 233, 0.72)'
    ctx.beginPath()
    ctx.arc(196, 32, 18, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = '#e11d48'
    ctx.lineWidth = 2
    ctx.strokeRect(6, 30, 140, 20)

    const dataUrl = canvas.toDataURL('image/png')
    const encoded = new TextEncoder().encode(dataUrl)
    const digest = await crypto.subtle.digest('SHA-256', encoded)
    return bytesToHex(digest)
  } catch {
    return null
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

export async function collectBrowserSignals(): Promise<BrowserSignals> {
  const nav = (typeof navigator !== 'undefined' ? navigator : undefined) as NavigatorWithExtras | undefined
  const win = typeof window !== 'undefined' ? window : undefined
  const scr = typeof screen !== 'undefined' ? screen : undefined

  let timezone = 'Unknown'
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown'
  } catch {
    timezone = 'Unknown'
  }

  const languages = nav?.languages && nav.languages.length > 0
    ? Array.from(nav.languages)
    : nav?.language
      ? [nav.language]
      : []

  const webgl = collectWebGLInfo()
  const canvasHash = await computeCanvasFingerprintHash()

  return {
    screenResolution: scr ? `${scr.width} × ${scr.height}` : 'Unknown',
    viewport: win ? `${win.innerWidth} × ${win.innerHeight}` : 'Unknown',
    devicePixelRatio: win && Number.isFinite(win.devicePixelRatio) ? Number(win.devicePixelRatio.toFixed(2)) : null,
    colorDepth: scr && Number.isFinite(scr.colorDepth) ? scr.colorDepth : null,
    hardwareConcurrency: nav && typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemoryGb: nav && typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    timezone,
    utcOffsetMinutes: new Date().getTimezoneOffset(),
    languages,
    platform: nav?.platform || 'Unknown',
    userAgent: nav?.userAgent || 'Unknown',
    maxTouchPoints: nav && typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : null,
    cookiesEnabled: nav && typeof nav.cookieEnabled === 'boolean' ? nav.cookieEnabled : null,
    doNotTrack: nav?.doNotTrack ?? null,
    globalPrivacyControl: nav && typeof nav.globalPrivacyControl === 'boolean' ? nav.globalPrivacyControl : null,
    webglVendor: webgl.vendor,
    webglRenderer: webgl.renderer,
    canvasHash,
    collectedAt: new Date().toISOString(),
  }
}

export function calculateUniquenessScore(signals: BrowserSignals): UniquenessAssessment {
  let score = 0
  const maxScore = 100
  const contributingSignals: string[] = []

  if (signals.canvasHash) {
    score += 24
    contributingSignals.push('Canvas 2D hash')
  }
  if (signals.webglRenderer && !/generic|swiftshader|basic/i.test(signals.webglRenderer)) {
    score += 22
    contributingSignals.push('WebGL GPU renderer')
  } else if (signals.webglRenderer) {
    score += 8
    contributingSignals.push('WebGL renderer')
  }
  if (signals.screenResolution && signals.screenResolution !== 'Unknown') {
    score += 10
    contributingSignals.push('Screen resolution')
  }
  if (signals.devicePixelRatio !== null && signals.devicePixelRatio !== 1) {
    score += 6
    contributingSignals.push('Device pixel ratio')
  }
  if (signals.hardwareConcurrency !== null) {
    score += 8
    contributingSignals.push('CPU core count')
  }
  if (signals.deviceMemoryGb !== null) {
    score += 6
    contributingSignals.push('Device memory')
  }
  if (signals.timezone && signals.timezone !== 'Unknown') {
    score += 8
    contributingSignals.push('Timezone')
  }
  if (signals.languages.length > 1) {
    score += 8
    contributingSignals.push('Language preference list')
  } else if (signals.languages.length === 1) {
    score += 4
    contributingSignals.push('Browser language')
  }
  if (signals.userAgent && signals.userAgent !== 'Unknown') {
    score += 8
    contributingSignals.push('User-Agent & platform')
  }

  score = Math.min(maxScore, score)

  const level: UniquenessLevel = score >= 68 ? 'High' : score >= 40 ? 'Medium' : 'Low'

  if (level === 'High') {
    return {
      level,
      score,
      maxScore,
      labelDe: 'Hohe Wiedererkennbarkeit',
      labelEn: 'High entropy estimate',
      explanationDe: 'In Kombination ergeben GPU-Renderer, Canvas-Hash, Bildschirmauflösung, Zeitzone und Sprachliste oft eine nahezu eindeutige Browser-Signatur — ganz ohne Cookies.',
      explanationEn: 'Combined together, your GPU renderer, Canvas hash, screen metrics, timezone, and language list often form a highly distinctive browser signature — even without cookies.',
      contributingSignals,
    }
  }

  if (level === 'Medium') {
    return {
      level,
      score,
      maxScore,
      labelDe: 'Mittlere Wiedererkennbarkeit',
      labelEn: 'Medium entropy estimate',
      explanationDe: 'Einige Signale sind reduziert oder blockiert, aber die Kombination aus Display-, System- und Zeitzonen-Daten grenzt deinen Browser dennoch spürbar ein.',
      explanationEn: 'Some signals are reduced or unavailable, yet combining display, system, and timezone attributes still narrows down your browser noticeably.',
      contributingSignals,
    }
  }

  return {
    level,
    score,
    maxScore,
    labelDe: 'Niedrige Wiedererkennbarkeit',
    labelEn: 'Low entropy estimate',
    explanationDe: 'Nur wenige identifizierende Signale sind auslesbar. Dein Browser reduziert oder schützt typische Fingerprinting-Merkmale.',
    explanationEn: 'Only a few identifying signals are exposed. Your browser appears to limit or protect common fingerprinting attributes.',
    contributingSignals,
  }
}

export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes <= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hours = String(Math.floor(abs / 60)).padStart(2, '0')
  const minutes = String(abs % 60).padStart(2, '0')
  return `UTC${sign}${hours}:${minutes}`
}

export function formatPrivacyReportText(
  signals: BrowserSignals,
  assessment: UniquenessAssessment,
  locale: 'de' | 'en',
): string {
  const en = locale === 'en'
  const lines = [
    en ? '=== Local Browser Privacy Audit (without.tools) ===' : '=== Lokaler Browser-Datenschutz-Check (without.tools) ===',
    en ? '0 cookies · 0 external requests · 0 KB uploaded' : '0 Cookies · 0 externe Anfragen · 0 KB hochgeladen',
    `${en ? 'Entropy Estimate' : 'Wiedererkennbarkeit'}: ${assessment.level} (${assessment.score}/${assessment.maxScore})`,
    `${en ? 'Collected At' : 'Erstellt am'}: ${signals.collectedAt}`,
    '',
    en ? '[Hardware & GPU]' : '[Hardware & GPU]',
    `CPU Cores: ${signals.hardwareConcurrency ?? 'N/A'}`,
    `Device Memory: ${signals.deviceMemoryGb !== null ? `${signals.deviceMemoryGb} GB` : 'N/A'}`,
    `WebGL Vendor: ${signals.webglVendor ?? 'N/A'}`,
    `WebGL Renderer: ${signals.webglRenderer ?? 'N/A'}`,
    '',
    en ? '[Display]' : '[Display]',
    `Screen: ${signals.screenResolution}`,
    `Viewport: ${signals.viewport}`,
    `DPR: ${signals.devicePixelRatio ?? 'N/A'}`,
    `Color Depth: ${signals.colorDepth !== null ? `${signals.colorDepth}-bit` : 'N/A'}`,
    '',
    en ? '[Locale & Timezone]' : '[Sprache & Zeitzone]',
    `Timezone: ${signals.timezone}`,
    `UTC Offset: ${formatUtcOffset(signals.utcOffsetMinutes)}`,
    `Languages: ${signals.languages.join(', ') || 'N/A'}`,
    '',
    en ? '[Tracking & System Signals]' : '[Tracking- & Systemsignale]',
    `Platform: ${signals.platform}`,
    `User-Agent: ${signals.userAgent}`,
    `Touch Points: ${signals.maxTouchPoints ?? 'N/A'}`,
    `Cookies Enabled: ${signals.cookiesEnabled === null ? 'N/A' : String(signals.cookiesEnabled)}`,
    `Do Not Track: ${signals.doNotTrack ?? 'N/A'}`,
    `Global Privacy Control: ${signals.globalPrivacyControl === null ? 'N/A' : String(signals.globalPrivacyControl)}`,
    '',
    '[Canvas 2D SHA-256]',
    signals.canvasHash ?? 'N/A',
  ]
  return lines.join('\n')
}

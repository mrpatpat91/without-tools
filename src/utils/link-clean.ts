export type ParamRisk = 'doxx' | 'tracker'

export interface RemovedParam {
  key: string
  value: string
  risk: ParamRisk
  host: string
  reason: string
}

export interface CleanUrlResult {
  originalUrl: string
  cleanedUrl: string
  changed: boolean
  doxxParamsRemoved: RemovedParam[]
  trackerParamsRemoved: RemovedParam[]
}

export interface CleanLinksTextResult {
  cleanedText: string
  urlsFound: number
  doxxParamsRemoved: RemovedParam[]
  trackerParamsRemoved: RemovedParam[]
}

const GLOBAL_DOXX_PARAMS: Record<string, string> = {
  igsh: 'Instagram share ID (can reveal sharer profile)',
  igshid: 'Instagram share ID (can reveal sharer profile)',
  _t: 'TikTok share timestamp/session ID (can link to sharer account)',
  _r: 'TikTok referral/sharer token',
  checksum: 'TikTok share checksum',
  sec_uid: 'TikTok encrypted user ID',
  u_code: 'TikTok sharer account code',
  share_app_id: 'TikTok share app identifier',
  share_link_id: 'TikTok share link identifier',
  share_item_id: 'TikTok share item identifier',
  si: 'Share identifier (YouTube / Spotify account-linked share ID)',
  mibextid: 'Meta / Facebook / Threads share identifier',
}

const GLOBAL_TRACKER_PARAMS = new Set<string>([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'twclid',
  'ttclid',
  'li_fat_id',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'yclid',
  'mkt_tok',
  'oly_enc_id',
  'oly_anon_id',
  'vero_id',
  'spm',
  'scm',
  'trk',
  'rcm',
])

const AMAZON_NOISY_PARAMS = new Set<string>([
  'tag',
  'linkcode',
  'qid',
  'sr',
  'psc',
  'dib',
  'dib_tag',
  'keywords',
  'crid',
  'sprefix',
  'ref',
  'ref_',
])

function isYouTubeHost(host: string): boolean {
  return host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be'
}

function isXTwitterHost(host: string): boolean {
  return (
    host === 'x.com' ||
    host.endsWith('.x.com') ||
    host === 'twitter.com' ||
    host.endsWith('.twitter.com')
  )
}

function isAmazonHost(host: string): boolean {
  return /(?:^|\.)amazon\.[a-z.]{2,}$/i.test(host)
}

function classifyParam(
  rawKey: string,
  host: string,
): { risk: ParamRisk; reason: string } | null {
  const key = rawKey.toLowerCase()

  if (key in GLOBAL_DOXX_PARAMS) {
    return { risk: 'doxx', reason: GLOBAL_DOXX_PARAMS[key] }
  }

  if (key === 'feature' && isYouTubeHost(host)) {
    return { risk: 'doxx', reason: 'YouTube share source parameter' }
  }

  if ((key === 's' || key === 't') && isXTwitterHost(host)) {
    return { risk: 'doxx', reason: 'X / Twitter share tracking token' }
  }

  if (key.startsWith('utm_')) {
    return { risk: 'tracker', reason: 'UTM campaign tracking parameter' }
  }

  if (GLOBAL_TRACKER_PARAMS.has(key)) {
    return { risk: 'tracker', reason: 'Ad / analytics click tracker' }
  }

  if (isAmazonHost(host)) {
    if (
      AMAZON_NOISY_PARAMS.has(key) ||
      key.startsWith('pd_rd_') ||
      key.startsWith('pf_rd_')
    ) {
      return { risk: 'tracker', reason: 'Amazon referral / session parameter' }
    }
  }

  return null
}

/**
 * Strips identity-revealing share IDs, ad trackers, and Amazon referral clutter from a single URL.
 */
export function cleanUrl(rawUrl: string): CleanUrlResult {
  const trimmed = rawUrl.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      originalUrl: rawUrl,
      cleanedUrl: rawUrl,
      changed: false,
      doxxParamsRemoved: [],
      trackerParamsRemoved: [],
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      originalUrl: rawUrl,
      cleanedUrl: rawUrl,
      changed: false,
      doxxParamsRemoved: [],
      trackerParamsRemoved: [],
    }
  }

  const host = parsed.hostname.toLowerCase()
  const doxxParamsRemoved: RemovedParam[] = []
  const trackerParamsRemoved: RemovedParam[] = []

  // Clean Amazon product paths down to /dp/{ASIN} and strip /ref=...
  if (isAmazonHost(host)) {
    const asinMatch = parsed.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i)
    if (asinMatch) {
      const cleanPath = `/dp/${asinMatch[1].toUpperCase()}`
      if (parsed.pathname !== cleanPath) {
        if (/\/ref=/i.test(parsed.pathname)) {
          trackerParamsRemoved.push({
            key: 'ref',
            value: parsed.pathname.split(/\/ref=/i)[1] ?? '',
            risk: 'tracker',
            host,
            reason: 'Amazon path referral suffix',
          })
        }
        parsed.pathname = cleanPath
      }
    } else if (/\/ref=[^/]+/i.test(parsed.pathname)) {
      const refPart = parsed.pathname.match(/\/ref=([^/]+)/i)?.[1] ?? ''
      trackerParamsRemoved.push({
        key: 'ref',
        value: refPart,
        risk: 'tracker',
        host,
        reason: 'Amazon path referral suffix',
      })
      parsed.pathname = parsed.pathname.replace(/\/ref=[^/]+.*$/i, '') || '/'
    }
  }

  const keptParams: Array<[string, string]> = []
  for (const [key, value] of parsed.searchParams.entries()) {
    const classification = classifyParam(key, host)
    if (classification) {
      const entry: RemovedParam = {
        key,
        value,
        risk: classification.risk,
        host,
        reason: classification.reason,
      }
      if (classification.risk === 'doxx') {
        doxxParamsRemoved.push(entry)
      } else {
        trackerParamsRemoved.push(entry)
      }
    } else {
      keptParams.push([key, value])
    }
  }

  const nextSearch = new URLSearchParams()
  for (const [key, value] of keptParams) {
    nextSearch.append(key, value)
  }
  const searchStr = nextSearch.toString()
  parsed.search = searchStr ? `?${searchStr}` : ''

  const cleanedUrl = parsed.toString()
  return {
    originalUrl: rawUrl,
    cleanedUrl,
    changed: cleanedUrl !== trimmed,
    doxxParamsRemoved,
    trackerParamsRemoved,
  }
}

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi
const TRAILING_PUNCT_RE = /[.,!?;:)\]]+$/

/**
 * Finds and cleans all HTTP(S) URLs inside arbitrary text, returning cleaned text and removed params.
 */
export function cleanLinksInText(input: string): CleanLinksTextResult {
  let urlsFound = 0
  const doxxParamsRemoved: RemovedParam[] = []
  const trackerParamsRemoved: RemovedParam[] = []

  const cleanedText = input.replace(URL_IN_TEXT_RE, (rawMatch) => {
    let urlPart = rawMatch
    let trailing = ''

    const punctMatch = urlPart.match(TRAILING_PUNCT_RE)
    if (punctMatch) {
      let candidateTrailing = punctMatch[0]
      let candidateUrl = urlPart.slice(0, -candidateTrailing.length)
      // Preserve balanced closing parentheses inside URLs (e.g. Wikipedia .../Foo_(bar))
      while (candidateTrailing.startsWith(')')) {
        const opens = (candidateUrl.match(/\(/g) ?? []).length
        const closes = (candidateUrl.match(/\)/g) ?? []).length
        if (opens > closes) {
          candidateUrl += ')'
          candidateTrailing = candidateTrailing.slice(1)
        } else {
          break
        }
      }
      trailing = candidateTrailing
      urlPart = candidateUrl
    }

    const result = cleanUrl(urlPart)
    urlsFound += 1
    doxxParamsRemoved.push(...result.doxxParamsRemoved)
    trackerParamsRemoved.push(...result.trackerParamsRemoved)
    return `${result.cleanedUrl}${trailing}`
  })

  return {
    cleanedText,
    urlsFound,
    doxxParamsRemoved,
    trackerParamsRemoved,
  }
}

export const DEMO_DOXX_TEXT = `Schau dir das Reel an: https://www.instagram.com/reel/C8xYz12AbCd/?igsh=MW9kZ3h2bW5xZzB1ZQ==&utm_source=ig_web_copy_link
Und dieses TikTok: https://www.tiktok.com/@creator/video/7392817263541234567?_t=8nX9aBcDeFg&_r=1&sec_uid=MS4wLjABAAAA12345
Video dazu (mit Zeitstempel!): https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=AbCdEf1234567890&feature=shared
Produktlink: https://www.amazon.de/Apple-AirTag-4er-Pack/dp/B0935DN1BN/ref=sr_1_1?crid=2X9K1&dib=eyJ2IjoiMSJ9&keywords=airtag&qid=1733480000&sprefix=airtag&sr=8-1&tag=aff-21`

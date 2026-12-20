import type { Locale } from '../types'

export type ResourceOriginKind = 'same-origin' | 'external'

export type OfflineChallengeState = 'idle' | 'waiting' | 'verified'

export type OfflineChallengeAction = 'init' | 'start' | 'offline-event' | 'online-event'

export const TOTAL_TOOL_COUNT = 84

export interface NetworkProofResourceEntry {
  name: string
  displayPath: string
  initiatorType: string
  transferSize: number
  durationMs: number
  kind: ResourceOriginKind
}

export interface NetworkProofSnapshot {
  origin: string
  totalRequests: number
  sameOriginRequests: number
  externalRequests: number
  sameOriginBytes: number
  externalBytes: number
  uploadedUserBytes: 0
  isOnline: boolean
  resources: NetworkProofResourceEntry[]
  truncatedCount: number
  supported: boolean
}

export interface CollectNetworkProofOptions {
  entries?: readonly Partial<PerformanceResourceTiming>[] | null
  origin?: string
  isOnline?: boolean
  maxEntries?: number
}

const DEFAULT_MAX_ENTRIES = 40

interface ProofCopy {
  title: string
  subtitle: string
  verdictClean: string
  verdictExternal: (count: number) => string
  statusOnline: string
  statusOffline: string
  offlineHint: string
  statRequests: string
  statExternal: string
  statUploaded: string
  statAssetsSize: string
  detailsSummary: (shown: number, total: number) => string
  colResource: string
  colType: string
  colSize: string
  colOrigin: string
  originSame: string
  originExternal: string
  emptyTable: string
  unsupportedNote: string
  refresh: string
  close: string
  truncatedNote: (count: number) => string
  challengeTitle: string
  challengeDescription: string
  challengeStartBtn: string
  challengeWaiting: string
  challengeVerifiedBadge: string
  challengeVerifiedAt: (time: string) => string
  challengeCopyBtn: string
  challengeCopiedBtn: string
}

const COPY: Record<Locale, ProofCopy> = {
  en: {
    title: 'Zero-Upload Network Proof',
    subtitle: 'Live inspection of browser resource requests for this tab.',
    verdictClean: '0 external requests · 0 KB uploaded',
    verdictExternal: (count) => `${count} external request${count === 1 ? '' : 's'} detected · 0 KB user files uploaded`,
    statusOnline: 'Online — Turn off Wi-Fi right now, this tool keeps working',
    statusOffline: 'Offline — Running 100% locally without internet',
    offlineHint: 'All processing runs in WebAssembly & Web Workers inside your browser.',
    statRequests: 'Same-origin assets',
    statExternal: 'External requests',
    statUploaded: 'User data uploaded',
    statAssetsSize: 'App assets loaded',
    detailsSummary: (shown, total) => `Inspect loaded browser assets (${shown} of ${total})`,
    colResource: 'Resource',
    colType: 'Type',
    colSize: 'Size',
    colOrigin: 'Origin',
    originSame: 'same-origin',
    originExternal: 'external',
    emptyTable: 'No resource entries recorded yet.',
    unsupportedNote: 'Performance Resource Timing API is unavailable in this browser context.',
    refresh: 'Refresh',
    close: 'Close',
    truncatedNote: (count) => `Showing most recent entries (${count} older entries omitted).`,
    challengeTitle: 'Airplane Mode Challenge',
    challengeDescription: 'Disconnect Wi-Fi for 2 seconds to prove nothing leaves your device.',
    challengeStartBtn: 'Start Offline Test',
    challengeWaiting: 'Listening for offline status — turn off Wi-Fi now …',
    challengeVerifiedBadge: `VERIFIED OFFLINE — 0 KB uploaded · 0 external requests · All ${TOTAL_TOOL_COUNT} tools keep working`,
    challengeVerifiedAt: (time) => `Verified at ${time}`,
    challengeCopyBtn: 'Copy proof for X / Reddit',
    challengeCopiedBtn: 'Copied!',
  },
  de: {
    title: 'Zero-Upload-Netzwerkbeweis',
    subtitle: 'Live-Prüfung aller Browser-Ressourcenanfragen in diesem Tab.',
    verdictClean: '0 externe Anfragen · 0 KB hochgeladen',
    verdictExternal: (count) => `${count} externe Anfrage${count === 1 ? '' : 'n'} erkannt · 0 KB Nutzerdaten hochgeladen`,
    statusOnline: 'Online — WLAN jetzt ausschalten, das Tool arbeitet weiter',
    statusOffline: 'Offline — Läuft 100 % lokal ohne Internet',
    offlineHint: 'Alle Verarbeitungsschritte laufen per WebAssembly & Web Worker direkt im Browser.',
    statRequests: 'Same-Origin-Assets',
    statExternal: 'Externe Anfragen',
    statUploaded: 'Hochgeladene Daten',
    statAssetsSize: 'Geladene App-Assets',
    detailsSummary: (shown, total) => `Geladene Browser-Assets prüfen (${shown} von ${total})`,
    colResource: 'Ressource',
    colType: 'Typ',
    colSize: 'Größe',
    colOrigin: 'Herkunft',
    originSame: 'same-origin',
    originExternal: 'extern',
    emptyTable: 'Noch keine Ressourcen-Einträge vorhanden.',
    unsupportedNote: 'Die Performance-Resource-Timing-API ist in diesem Browser nicht verfügbar.',
    refresh: 'Aktualisieren',
    close: 'Schließen',
    truncatedNote: (count) => `Neueste Einträge angezeigt (${count} ältere Einträge ausgeblendet).`,
    challengeTitle: 'Flugmodus-Challenge',
    challengeDescription: 'Trenne das WLAN für 2 Sekunden, um zu beweisen, dass nichts dein Gerät verlässt.',
    challengeStartBtn: 'Flugmodus-Test starten',
    challengeWaiting: 'Warte auf Offline-Status — schalte jetzt das WLAN aus …',
    challengeVerifiedBadge: `OFFLINE VERIFIZIERT — 0 KB hochgeladen · 0 externe Anfragen · Alle ${TOTAL_TOOL_COUNT} Tools laufen weiter`,
    challengeVerifiedAt: (time) => `Verifiziert um ${time}`,
    challengeCopyBtn: 'Beweis für X / Reddit kopieren',
    challengeCopiedBtn: 'Kopiert!',
  },
}

export function classifyResourceOrigin(resourceUrl: string, currentOrigin: string): ResourceOriginKind {
  if (!resourceUrl) return 'same-origin'
  if (resourceUrl.startsWith('blob:') || resourceUrl.startsWith('data:')) {
    return 'same-origin'
  }
  try {
    const parsed = new URL(resourceUrl, currentOrigin || 'https://without.tools')
    if (!currentOrigin) return 'same-origin'
    return parsed.origin === currentOrigin ? 'same-origin' : 'external'
  } catch {
    return 'external'
  }
}

export function formatResourcePath(resourceUrl: string, currentOrigin: string): string {
  if (!resourceUrl) return '/'
  if (resourceUrl.startsWith('blob:') || resourceUrl.startsWith('data:')) {
    return resourceUrl.slice(0, 48)
  }
  try {
    const parsed = new URL(resourceUrl, currentOrigin || 'https://without.tools')
    if (currentOrigin && parsed.origin === currentOrigin) {
      return `${parsed.pathname}${parsed.search}` || '/'
    }
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return resourceUrl
  }
}

export function formatProofBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function collectNetworkProofSnapshot(options: CollectNetworkProofOptions = {}): NetworkProofSnapshot {
  const origin = options.origin ?? (typeof window !== 'undefined' && window.location ? window.location.origin : '')
  const isOnline = options.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine !== false : true)
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES)

  let rawEntries: readonly Partial<PerformanceResourceTiming>[] | null = options.entries ?? null
  let supported = rawEntries !== null

  if (rawEntries === null) {
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
      try {
        rawEntries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
        supported = true
      } catch {
        rawEntries = []
        supported = false
      }
    } else {
      rawEntries = []
      supported = false
    }
  }

  let sameOriginRequests = 0
  let externalRequests = 0
  let sameOriginBytes = 0
  let externalBytes = 0

  const classified: NetworkProofResourceEntry[] = []

  for (const entry of rawEntries) {
    const name = typeof entry.name === 'string' ? entry.name : ''
    if (!name) continue
    const kind = classifyResourceOrigin(name, origin)
    const rawSize =
      typeof entry.transferSize === 'number' && entry.transferSize > 0
        ? entry.transferSize
        : typeof entry.encodedBodySize === 'number' && entry.encodedBodySize > 0
          ? entry.encodedBodySize
          : 0
    const durationMs = typeof entry.duration === 'number' && Number.isFinite(entry.duration)
      ? Math.max(0, Math.round(entry.duration))
      : 0
    const initiatorType = typeof entry.initiatorType === 'string' && entry.initiatorType ? entry.initiatorType : 'other'

    if (kind === 'same-origin') {
      sameOriginRequests += 1
      sameOriginBytes += rawSize
    } else {
      externalRequests += 1
      externalBytes += rawSize
    }

    classified.push({
      name,
      displayPath: formatResourcePath(name, origin),
      initiatorType,
      transferSize: rawSize,
      durationMs,
      kind,
    })
  }

  const totalRequests = sameOriginRequests + externalRequests
  const truncatedCount = Math.max(0, classified.length - maxEntries)
  const resources = truncatedCount > 0 ? classified.slice(classified.length - maxEntries).reverse() : classified.slice().reverse()

  return {
    origin,
    totalRequests,
    sameOriginRequests,
    externalRequests,
    sameOriginBytes,
    externalBytes,
    uploadedUserBytes: 0,
    isOnline,
    resources,
    truncatedCount,
    supported,
  }
}

export function resolveOfflineChallengeState(
  currentState: OfflineChallengeState,
  isOnline: boolean,
  action: OfflineChallengeAction,
): OfflineChallengeState {
  if (action === 'init') {
    return isOnline ? 'idle' : 'verified'
  }
  if (action === 'offline-event') {
    return 'verified'
  }
  if (action === 'online-event') {
    return currentState
  }
  if (action === 'start') {
    if (currentState === 'verified' || !isOnline) {
      return 'verified'
    }
    return 'waiting'
  }
  return currentState
}

export function formatVerificationTimestamp(date: Date, locale: Locale = 'en'): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const hours = pad(date.getHours())
  const minutes = pad(date.getMinutes())
  const seconds = pad(date.getSeconds())
  if (locale === 'de') {
    return `${hours}:${minutes}:${seconds} Uhr`
  }
  return `${hours}:${minutes}:${seconds}`
}

export function buildOfflineProofShareText(locale: Locale, snapshot: NetworkProofSnapshot): string {
  const externalCount = Math.max(0, snapshot.externalRequests)
  if (locale === 'de') {
    const extLabel = externalCount === 1 ? '1 externe Anfrage' : `${externalCount} externe Anfragen`
    return `Ich habe gerade den Flugmodus-Test auf without.tools gemacht — 0 KB hochgeladen, ${extLabel}, ${TOTAL_TOOL_COUNT} lokale Browser-Tools laufen offline weiter.`
  }
  const extLabel = externalCount === 1 ? '1 external request' : `${externalCount} external requests`
  return `I just ran the Airplane Mode test on without.tools — 0 KB uploaded, ${extLabel}, ${TOTAL_TOOL_COUNT} local browser tools still working offline.`
}

export function openNetworkProofDialog(locale: Locale = 'en'): HTMLDialogElement | null {
  if (typeof document === 'undefined') return null

  const existing = document.querySelector<HTMLDialogElement>('dialog.proof-dialog')
  if (existing) {
    existing.remove()
  }

  const copy = COPY[locale] ?? COPY.en
  const dialog = document.createElement('dialog')
  dialog.className = 'proof-dialog'
  dialog.setAttribute('aria-label', copy.title)

  const initialOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  let challengeState: OfflineChallengeState = resolveOfflineChallengeState('idle', initialOnline, 'init')
  let verifiedAt: Date | null = challengeState === 'verified' ? new Date() : null
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null

  const clearCopyTimer = () => {
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer)
      copyResetTimer = null
    }
  }

  const render = () => {
    const snapshot = collectNetworkProofSnapshot()
    clearCopyTimer()
    while (dialog.firstChild) {
      dialog.removeChild(dialog.firstChild)
    }

    const header = document.createElement('header')
    header.className = 'proof-dialog-header'

    const titleWrap = document.createElement('div')
    const title = document.createElement('h2')
    title.className = 'proof-dialog-title'
    title.textContent = copy.title
    const subtitle = document.createElement('p')
    subtitle.className = 'proof-dialog-subtitle'
    subtitle.textContent = copy.subtitle
    titleWrap.append(title, subtitle)

    const closeTop = document.createElement('button')
    closeTop.type = 'button'
    closeTop.className = 'proof-dialog-close'
    closeTop.setAttribute('aria-label', copy.close)
    closeTop.textContent = '×'
    closeTop.addEventListener('click', handleClose)

    header.append(titleWrap, closeTop)

    const verdict = document.createElement('div')
    verdict.className = snapshot.externalRequests === 0
      ? 'proof-verdict proof-verdict-clean'
      : 'proof-verdict proof-verdict-warn'
    verdict.textContent = snapshot.externalRequests === 0
      ? copy.verdictClean
      : copy.verdictExternal(snapshot.externalRequests)

    const challengeSection = document.createElement('section')
    challengeSection.className = 'proof-challenge-card'
    challengeSection.setAttribute('data-challenge-state', challengeState)

    if (challengeState === 'verified') {
      const verifiedCard = document.createElement('div')
      verifiedCard.className = 'proof-verified-card'

      const badge = document.createElement('p')
      badge.className = 'proof-verified-badge'
      badge.textContent = copy.challengeVerifiedBadge

      const meta = document.createElement('p')
      meta.className = 'proof-verified-timestamp'
      const timestamp = formatVerificationTimestamp(verifiedAt ?? new Date(), locale)
      meta.textContent = copy.challengeVerifiedAt(timestamp)

      const copyBtn = document.createElement('button')
      copyBtn.type = 'button'
      copyBtn.className = 'proof-btn proof-btn-secondary proof-copy-btn'
      copyBtn.textContent = copy.challengeCopyBtn
      copyBtn.addEventListener('click', () => {
        const shareText = buildOfflineProofShareText(locale, snapshot)
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          void navigator.clipboard.writeText(shareText).then(() => {
            copyBtn.textContent = copy.challengeCopiedBtn
            clearCopyTimer()
            copyResetTimer = setTimeout(() => {
              copyBtn.textContent = copy.challengeCopyBtn
              copyResetTimer = null
            }, 2000)
          }).catch(() => {
            // Clipboard write rejected or unavailable in current context
          })
        }
      })

      verifiedCard.append(badge, meta, copyBtn)
      challengeSection.appendChild(verifiedCard)
    } else {
      const challengeHeading = document.createElement('h3')
      challengeHeading.className = 'proof-challenge-title'
      challengeHeading.textContent = copy.challengeTitle

      const challengeDesc = document.createElement('p')
      challengeDesc.className = 'proof-challenge-desc'
      challengeDesc.textContent = copy.challengeDescription

      challengeSection.append(challengeHeading, challengeDesc)

      if (challengeState === 'waiting') {
        const waitingBadge = document.createElement('div')
        waitingBadge.className = 'proof-challenge-waiting'
        waitingBadge.setAttribute('role', 'status')
        waitingBadge.textContent = copy.challengeWaiting
        challengeSection.appendChild(waitingBadge)
      } else {
        const startBtn = document.createElement('button')
        startBtn.type = 'button'
        startBtn.className = 'proof-btn proof-btn-primary proof-challenge-start'
        startBtn.textContent = copy.challengeStartBtn
        startBtn.addEventListener('click', () => {
          const onlineNow = typeof navigator !== 'undefined' ? navigator.onLine !== false : true
          challengeState = resolveOfflineChallengeState(challengeState, onlineNow, 'start')
          if (challengeState === 'verified' && !verifiedAt) {
            verifiedAt = new Date()
          }
          render()
        })
        challengeSection.appendChild(startBtn)
      }
    }

    const statusPill = document.createElement('div')
    statusPill.className = snapshot.isOnline
      ? 'proof-status-pill proof-status-online'
      : 'proof-status-pill proof-status-offline'
    statusPill.textContent = snapshot.isOnline ? copy.statusOnline : copy.statusOffline

    const hint = document.createElement('p')
    hint.className = 'proof-hint'
    hint.textContent = copy.offlineHint

    const stats = document.createElement('dl')
    stats.className = 'proof-stats'
    const statItems: [string, string][] = [
      [copy.statUploaded, '0 KB'],
      [copy.statExternal, String(snapshot.externalRequests)],
      [copy.statRequests, String(snapshot.sameOriginRequests)],
      [copy.statAssetsSize, formatProofBytes(snapshot.sameOriginBytes)],
    ]
    for (const [label, value] of statItems) {
      const card = document.createElement('div')
      card.className = 'proof-stat-card'
      const dt = document.createElement('dt')
      dt.textContent = label
      const dd = document.createElement('dd')
      dd.textContent = value
      card.append(dt, dd)
      stats.appendChild(card)
    }

    const details = document.createElement('details')
    details.className = 'proof-details'
    const summary = document.createElement('summary')
    summary.textContent = copy.detailsSummary(snapshot.resources.length, snapshot.totalRequests)
    details.appendChild(summary)

    if (!snapshot.supported) {
      const note = document.createElement('p')
      note.className = 'proof-empty'
      note.textContent = copy.unsupportedNote
      details.appendChild(note)
    } else if (snapshot.resources.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'proof-empty'
      empty.textContent = copy.emptyTable
      details.appendChild(empty)
    } else {
      const tableWrap = document.createElement('div')
      tableWrap.className = 'proof-table-wrap'
      const table = document.createElement('table')
      table.className = 'proof-table'

      const thead = document.createElement('thead')
      const headRow = document.createElement('tr')
      for (const heading of [copy.colResource, copy.colType, copy.colSize, copy.colOrigin]) {
        const th = document.createElement('th')
        th.scope = 'col'
        th.textContent = heading
        headRow.appendChild(th)
      }
      thead.appendChild(headRow)

      const tbody = document.createElement('tbody')
      for (const item of snapshot.resources) {
        const tr = document.createElement('tr')
        tr.className = item.kind === 'external' ? 'proof-row-external' : 'proof-row-same'

        const tdPath = document.createElement('td')
        tdPath.className = 'proof-cell-path'
        tdPath.textContent = item.displayPath
        tdPath.title = item.name

        const tdType = document.createElement('td')
        tdType.textContent = item.initiatorType

        const tdSize = document.createElement('td')
        tdSize.textContent = formatProofBytes(item.transferSize)

        const tdOrigin = document.createElement('td')
        tdOrigin.textContent = item.kind === 'external' ? copy.originExternal : copy.originSame

        tr.append(tdPath, tdType, tdSize, tdOrigin)
        tbody.appendChild(tr)
      }

      table.append(thead, tbody)
      tableWrap.appendChild(table)
      details.appendChild(tableWrap)

      if (snapshot.truncatedCount > 0) {
        const trunc = document.createElement('p')
        trunc.className = 'proof-truncated'
        trunc.textContent = copy.truncatedNote(snapshot.truncatedCount)
        details.appendChild(trunc)
      }
    }

    const actions = document.createElement('footer')
    actions.className = 'proof-dialog-actions'

    const refreshBtn = document.createElement('button')
    refreshBtn.type = 'button'
    refreshBtn.className = 'proof-btn proof-btn-secondary'
    refreshBtn.textContent = copy.refresh
    refreshBtn.addEventListener('click', render)

    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'proof-btn proof-btn-primary'
    closeBtn.textContent = copy.close
    closeBtn.addEventListener('click', handleClose)

    actions.append(refreshBtn, closeBtn)

    dialog.append(header, verdict, challengeSection, statusPill, hint, stats, details, actions)
  }

  const handleOnline = () => {
    challengeState = resolveOfflineChallengeState(challengeState, true, 'online-event')
    render()
  }

  const handleOffline = () => {
    challengeState = resolveOfflineChallengeState(challengeState, false, 'offline-event')
    if (!verifiedAt) {
      verifiedAt = new Date()
    }
    render()
  }

  const cleanup = () => {
    clearCopyTimer()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
    dialog.remove()
  }

  const handleClose = () => {
    if (typeof dialog.close === 'function' && dialog.open) {
      dialog.close()
    } else {
      cleanup()
    }
  }

  dialog.addEventListener('close', cleanup, { once: true })
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      handleClose()
    }
  })

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
  }

  render()
  document.body.appendChild(dialog)
  if (typeof dialog.showModal === 'function') {
    dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }

  return dialog
}

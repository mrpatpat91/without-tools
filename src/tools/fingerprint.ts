import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import {
  calculateUniquenessScore,
  collectBrowserSignals,
  formatPrivacyReportText,
  formatUtcOffset,
  type BrowserSignals,
  type UniquenessAssessment,
} from '../utils/browser-fingerprint'

interface SignalRow {
  label: string
  value: string
}

interface SignalGroup {
  title: string
  rows: SignalRow[]
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    bannerTitle: 'Websites can read these signals silently — without.tools stores 0 of them.',
    bannerSub: '0 cookies · 0 external requests · 0 KB uploaded.',
    rescan: 'Re-scan',
    copyTxt: 'Copy Privacy Report (.txt)',
    downloadJson: 'Download JSON Report',
    scanning: 'Reading local browser signals …',
    copied: 'Privacy report copied to clipboard.',
    copyError: 'Could not copy report to clipboard.',
    notAvailable: 'Not exposed',
    yes: 'Yes',
    no: 'No',
    groupHardware: 'Hardware & GPU',
    groupDisplay: 'Display',
    groupLocale: 'Locale & Timezone',
    groupTracking: 'Tracking & System Signals',
    groupCanvas: 'Canvas 2D Hash (SHA-256)',
    cpuCores: 'CPU logical cores',
    deviceMemory: 'Device memory',
    webglVendor: 'WebGL vendor',
    webglRenderer: 'WebGL renderer',
    screenRes: 'Screen resolution',
    viewport: 'Available viewport',
    dpr: 'Device pixel ratio (DPR)',
    colorDepth: 'Color depth',
    timezone: 'Timezone',
    utcOffset: 'UTC offset',
    languages: 'Languages',
    platform: 'Platform',
    userAgent: 'User-Agent',
    touchPoints: 'Max touch points',
    cookies: 'Cookies enabled',
    dnt: 'Do Not Track (DNT)',
    gpc: 'Global Privacy Control (GPC)',
    canvasHash: 'Local Canvas 2D SHA-256',
    entropyTitle: (label: string, score: number, max: number) => `${label} (${score}/${max})`,
  } : {
    bannerTitle: 'Websites können diese Signale still auslesen — without.tools speichert 0 davon.',
    bannerSub: '0 Cookies · 0 externe Anfragen · 0 KB hochgeladen.',
    rescan: 'Neu scannen',
    copyTxt: 'Datenschutz-Bericht kopieren (.txt)',
    downloadJson: 'JSON-Bericht herunterladen',
    scanning: 'Lese lokale Browser-Signale …',
    copied: 'Datenschutz-Bericht in die Zwischenablage kopiert.',
    copyError: 'Bericht konnte nicht kopiert werden.',
    notAvailable: 'Nicht freigegeben',
    yes: 'Ja',
    no: 'Nein',
    groupHardware: 'Hardware & GPU',
    groupDisplay: 'Display',
    groupLocale: 'Sprache & Zeitzone',
    groupTracking: 'Tracking- & Systemsignale',
    groupCanvas: 'Canvas-2D-Hash (SHA-256)',
    cpuCores: 'Logische CPU-Kerne',
    deviceMemory: 'Gerätespeicher',
    webglVendor: 'WebGL-Hersteller',
    webglRenderer: 'WebGL-Renderer',
    screenRes: 'Bildschirmauflösung',
    viewport: 'Verfügbarer Viewport',
    dpr: 'Pixelverhältnis (DPR)',
    colorDepth: 'Farbtiefe',
    timezone: 'Zeitzone',
    utcOffset: 'UTC-Versatz',
    languages: 'Sprachen',
    platform: 'Plattform',
    userAgent: 'User-Agent',
    touchPoints: 'Touch-Punkte',
    cookies: 'Cookies aktiviert',
    dnt: 'Do Not Track (DNT)',
    gpc: 'Global Privacy Control (GPC)',
    canvasHash: 'Lokaler Canvas-2D-SHA-256',
    entropyTitle: (label: string, score: number, max: number) => `${label} (${score}/${max})`,
  }

  setTrustedMarkup(root, `
    <div class="fingerprint-banner" role="note">
      <strong>${copy.bannerTitle}</strong>
      <p>${copy.bannerSub}</p>
    </div>
    <div class="btn-row">
      <button class="btn" id="fp-rescan" type="button">${copy.rescan}</button>
      <button class="btn ghost" id="fp-copy" type="button" disabled>${copy.copyTxt}</button>
    </div>
    <div class="status" id="fp-status" role="status"></div>
    <div class="result" id="fp-result" aria-live="polite">
      <div class="result-item" id="fp-score-box">
        <div class="rt" id="fp-score-title"></div>
        <div class="rd" id="fp-score-desc"></div>
      </div>
      <div id="fp-groups"></div>
      <div class="btn-row" id="fp-actions"></div>
    </div>
  `)

  const rescanButton = required<HTMLButtonElement>(root, '#fp-rescan')
  const copyButton = required<HTMLButtonElement>(root, '#fp-copy')
  const status = required<HTMLElement>(root, '#fp-status')
  const result = required<HTMLElement>(root, '#fp-result')
  const scoreTitle = required<HTMLElement>(root, '#fp-score-title')
  const scoreDesc = required<HTMLElement>(root, '#fp-score-desc')
  const groupsContainer = required<HTMLElement>(root, '#fp-groups')
  const actions = required<HTMLElement>(root, '#fp-actions')

  let disposed = false
  let scanToken = 0
  let latestSignals: BrowserSignals | null = null
  let latestAssessment: UniquenessAssessment | null = null

  function formatBool(value: boolean | null): string {
    if (value === null) return copy.notAvailable
    return value ? copy.yes : copy.no
  }

  function buildGroups(signals: BrowserSignals): SignalGroup[] {
    return [
      {
        title: copy.groupHardware,
        rows: [
          {
            label: copy.cpuCores,
            value: signals.hardwareConcurrency !== null ? String(signals.hardwareConcurrency) : copy.notAvailable,
          },
          {
            label: copy.deviceMemory,
            value: signals.deviceMemoryGb !== null ? `${signals.deviceMemoryGb} GB` : copy.notAvailable,
          },
          { label: copy.webglVendor, value: signals.webglVendor ?? copy.notAvailable },
          { label: copy.webglRenderer, value: signals.webglRenderer ?? copy.notAvailable },
        ],
      },
      {
        title: copy.groupDisplay,
        rows: [
          { label: copy.screenRes, value: signals.screenResolution },
          { label: copy.viewport, value: signals.viewport },
          {
            label: copy.dpr,
            value: signals.devicePixelRatio !== null ? String(signals.devicePixelRatio) : copy.notAvailable,
          },
          {
            label: copy.colorDepth,
            value: signals.colorDepth !== null ? `${signals.colorDepth}-bit` : copy.notAvailable,
          },
        ],
      },
      {
        title: copy.groupLocale,
        rows: [
          { label: copy.timezone, value: signals.timezone },
          { label: copy.utcOffset, value: formatUtcOffset(signals.utcOffsetMinutes) },
          {
            label: copy.languages,
            value: signals.languages.length > 0 ? signals.languages.join(', ') : copy.notAvailable,
          },
        ],
      },
      {
        title: copy.groupTracking,
        rows: [
          { label: copy.platform, value: signals.platform },
          { label: copy.userAgent, value: signals.userAgent },
          {
            label: copy.touchPoints,
            value: signals.maxTouchPoints !== null ? String(signals.maxTouchPoints) : copy.notAvailable,
          },
          { label: copy.cookies, value: formatBool(signals.cookiesEnabled) },
          { label: copy.dnt, value: signals.doNotTrack ?? copy.notAvailable },
          { label: copy.gpc, value: formatBool(signals.globalPrivacyControl) },
        ],
      },
      {
        title: copy.groupCanvas,
        rows: [
          { label: copy.canvasHash, value: signals.canvasHash ?? copy.notAvailable },
        ],
      },
    ]
  }

  function renderTables(signals: BrowserSignals, assessment: UniquenessAssessment): void {
    scoreTitle.textContent = copy.entropyTitle(
      english ? assessment.labelEn : assessment.labelDe,
      assessment.score,
      assessment.maxScore,
    )
    scoreDesc.textContent = english ? assessment.explanationEn : assessment.explanationDe

    groupsContainer.replaceChildren()
    for (const group of buildGroups(signals)) {
      const section = document.createElement('section')
      section.className = 'fingerprint-group'

      const heading = document.createElement('h3')
      heading.textContent = group.title
      section.appendChild(heading)

      const table = document.createElement('table')
      table.className = 'fingerprint-table'
      const tbody = document.createElement('tbody')

      for (const row of group.rows) {
        const tr = document.createElement('tr')
        const th = document.createElement('th')
        th.scope = 'row'
        th.textContent = row.label
        const td = document.createElement('td')
        td.textContent = row.value
        tr.append(th, td)
        tbody.appendChild(tr)
      }

      table.appendChild(tbody)
      section.appendChild(table)
      groupsContainer.appendChild(section)
    }

    clearResultDownloads(actions)
    const payload = JSON.stringify({ signals, assessment }, null, 2)
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
    const downloadLink = createResultDownload(actions, blob, 'browser-privacy-audit.json', {
      label: copy.downloadJson,
    })
    actions.appendChild(downloadLink)

    copyButton.disabled = false
    result.classList.add('show')
    result.dataset.resultReady = 'true'
  }

  async function runScan(): Promise<void> {
    if (disposed) return
    const token = ++scanToken
    rescanButton.disabled = true
    setStatus(status, copy.scanning)
    try {
      const signals = await collectBrowserSignals()
      if (disposed || token !== scanToken) return
      const assessment = calculateUniquenessScore(signals)
      latestSignals = signals
      latestAssessment = assessment
      renderTables(signals, assessment)
      setStatus(status, '')
    } finally {
      if (!disposed && token === scanToken) {
        rescanButton.disabled = false
      }
    }
  }

  const onRescan = () => {
    void runScan()
  }

  const onCopy = async () => {
    if (!latestSignals || !latestAssessment) return
    const report = formatPrivacyReportText(latestSignals, latestAssessment, english ? 'en' : 'de')
    try {
      await navigator.clipboard.writeText(report)
      setStatus(status, copy.copied)
    } catch {
      setStatus(status, copy.copyError, true)
    }
  }

  rescanButton.addEventListener('click', onRescan)
  copyButton.addEventListener('click', onCopy)

  void runScan()

  return () => {
    disposed = true
    scanToken += 1
    clearResultDownloads(actions)
  }
}

export default { mount }

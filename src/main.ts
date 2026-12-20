import siteConfig from '../site.config.json'
import { registerSW } from 'virtual:pwa-register'
import { categoriesByLocale, routesByLocale } from './catalog'
import { backIcon, icon, localIcon } from './icons'
import { loadTool } from './tool-loader'
import type { Category, FaqItem, Locale, ToolRoute } from './types'
import { observeAgentControls } from './utils/agent-controls'
import { agentStatusText, observeAgentStatus, setAgentStatus, setTrustedMarkup } from './utils/dom'
import {
  dropKindLabel,
  inspectDroppedFiles,
  inspectPastedText,
  routeToolsForDrop,
  type DropInspection,
  type DropSuggestion,
} from './utils/drop-router'
import { fmtKB, sanitizeDownloadFilename } from './utils/files'
import { openNetworkProofDialog } from './utils/network-proof'
import { defersRuntimeAssetsUntilAction, prepareToolOffline } from './utils/offline'
import { consumePendingDrop, injectPendingDrop, savePendingDrop } from './utils/pending-drop'
import { resolveMetadataUrl } from './utils/seo'
import {
  isB2BHighIntentTool,
  renderB2BToolCallout,
  renderSponsorRailMarkup,
} from './utils/sponsors'
import {
  PERSONA_PACKS,
  filterRoutesByPack,
  getPackById,
  parsePackParam,
  type PackId,
} from './utils/packs'
import {
  buildShieldShareIntentUrl,
  formatShieldSummary,
  readShieldStats,
} from './utils/local-shield-stats'
import {
  copyCurrentToolLink,
  donationHref,
  isToolPinned,
  observeResultScreens,
  readPinnedToolIds,
  togglePinnedToolId,
} from './utils/support'
import { attachToolChainBar } from './utils/tool-chain'
import { attachViralShareBar } from './utils/viral-share'
import { applyToolParameters, parseRouteToolParameters } from './utils/tool-params'
import {
  AI_LABEL_GUIDE_METADATA,
  AI_LABEL_GUIDE_PATHS,
  aiLabelGuideLocale,
} from './ai-label-guide-config'
import {
  addRecentToolId,
  filterCatalogEntries,
  validateRecentToolIds,
} from './utils/catalog'

interface PagePaths {
  de: string
  en: string
}

interface MetadataOptions {
  socialImagePath?: string
  socialImageAlt?: string
  ogType?: 'website' | 'article'
  datePublished?: string
  dateModified?: string
}

interface ResolvedRoute {
  locale: Locale
  path: string
  guideLocale?: Locale
}

const recentStorageKey = 'without.recent-tools'
const themeStorageKey = 'without.theme'
const recentToolLimit = 6
const FEATURED_TOOL_IDS = ['aiwatermark', 'redact', 'idcopy', 'ocr', 'voice', 'upscale'] as const

const FEATURED_COPY: Record<Locale, Record<(typeof FEATURED_TOOL_IDS)[number], { badge: string; pitch: string }>> = {
  en: {
    aiwatermark: { badge: 'AI Watermark', pitch: 'Break Claude 4-gram chains & strip C2PA' },
    redact: { badge: 'Privacy', pitch: 'Black out PDFs & remove text layer' },
    idcopy: { badge: 'ID Safe', pitch: 'Mask sensitive fields on ID photos' },
    ocr: { badge: 'Local OCR', pitch: 'Extract text from images & PDFs' },
    voice: { badge: 'Whisper', pitch: 'Offline speech-to-text in browser' },
    upscale: { badge: 'Local AI', pitch: '2× & 4× neural image upscaling' },
  },
  de: {
    aiwatermark: { badge: 'KI-Watermark', pitch: 'Claude-4-Gramm-Ketten & C2PA brechen' },
    redact: { badge: 'Schutz', pitch: 'PDFs schwärzen & Textebene entfernen' },
    idcopy: { badge: 'Ausweis', pitch: 'Sensible Felder auf Ausweisen abdecken' },
    ocr: { badge: 'Lokal-OCR', pitch: 'Text aus Bildern & PDFs erkennen' },
    voice: { badge: 'Whisper', pitch: 'Sprachmemos offline transkribieren' },
    upscale: { badge: 'Lokal-KI', pitch: '2× & 4× KI-Bild-Hochskalierung' },
  },
}

const app = document.querySelector<HTMLDivElement>('#app') as HTMLDivElement
if (!app) throw new Error('App container is missing.')

initialiseTheme()

const rawPath = normalisePath(window.location.pathname)
const resolved = resolveLocaleAndPath(rawPath)
const locale: Locale = resolved.locale
const path = resolved.path
const guideLocale = resolved.guideLocale
const routes = routesByLocale[locale]
const route = routes.find((entry) => entry.slug === path)
  ?? (locale === 'de' && path === 'ki-bilder-kennzeichnen' ? routes.find((entry) => entry.id === 'ki') : undefined)
document.documentElement.lang = locale

const updateServiceWorker = registerSW({
  immediate: true,
  onNeedRefresh: () => showUpdateNotice(updateServiceWorker),
})

if (guideLocale) {
  void renderAiLabelGuidePage()
} else if (!path) {
  const metadata = locale === 'en'
    ? {
        title: 'WITHOUT. — 60+ local browser tools. 0 KB uploaded.',
        description: '60+ local browser tools for PDFs, images, video, audio and everyday files. 100% free, no login, 0 KB uploaded, works offline.',
      }
    : {
        title: 'WITHOUT. — 60+ lokale Browser-Werkzeuge. 0 KB Upload.',
        description: '60+ lokale Browser-Werkzeuge für PDFs, Bilder, Video, Audio und Alltagsdateien. 100 % kostenlos, kein Konto, 0 KB Upload, offline nutzbar.',
      }
  setMetadata(metadata.title, metadata.description, homePaths())
  renderHome()
} else if (route) {
  const paths = toolPaths(route.id)
  setMetadata(route.title, route.meta, paths)
  if (route.status === 'ready') setToolStructuredData(route, paths)
  void renderTool(route, paths)
} else if (isLegalPath(path, locale)) {
  const kind = legalKind(path, locale)
  renderLegal(kind)
} else if (path === (locale === 'en' ? 'pricing' : 'preise')) {
  renderPricing()
} else if (path === (locale === 'en' ? 'all-tools' : 'alle-tools')) {
  const paths = allToolsPaths()
  setMetadata(
    locale === 'en' ? 'All tools | WITHOUT.' : 'Alle Werkzeuge | WITHOUT.',
    locale === 'en'
      ? `All ${routes.length} local browser tools for images, PDFs, video, audio, data and everyday files in one list.`
      : `Alle ${routes.length} lokalen Browser-Werkzeuge für Bilder, PDFs, Video, Audio, Daten und Alltagsdateien in einer Liste.`,
    paths,
  )
  renderAllTools(paths)
} else {
  renderNotFound()
}

function resolveLocaleAndPath(value: string): ResolvedRoute {
  const guide = aiLabelGuideLocale(value)
  if (guide) return { locale: guide, path: value, guideLocale: guide }
  if (value === '' || value === 'en') return { locale: 'en', path: '' }
  if (value === 'de') return { locale: 'de', path: '' }
  if (value.startsWith('de/')) return { locale: 'de', path: value.slice(3) }
  if (value.startsWith('en/')) return { locale: 'en', path: value.slice(3) }
  if (value === 'pricing' || value === 'all-tools' || value === 'imprint' || value === 'privacy') {
    return { locale: 'en', path: value }
  }
  if (value === 'preise' || value === 'alle-tools' || value === 'impressum' || value === 'datenschutz') {
    return { locale: 'de', path: value }
  }
  if (value === 'ki-bilder-kennzeichnen' || routesByLocale.de.some((entry) => entry.slug === value)) {
    return { locale: 'de', path: value }
  }
  return { locale: 'en', path: value }
}

function normalisePath(value: string): string {
  try {
    return decodeURIComponent(value)
      .replace(/^\/+|\/+$/g, '')
      .replace(/(?:^|\/)index\.html$/i, '')
      .replace(/\/+$/g, '')
  } catch {
    return value.replace(/^\/+|\/+$/g, '')
  }
}

function initialiseTheme(): void {
  try {
    const saved = window.localStorage.getItem(themeStorageKey)
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.dataset.theme = saved
      syncThemeColorMeta(saved)
    }
  } catch {
    // Ignore storage access errors in restrictive environments.
  }
}

function currentEffectiveTheme(): 'light' | 'dark' {
  const explicit = document.documentElement.dataset.theme
  if (explicit === 'dark' || explicit === 'light') return explicit
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function toggleTheme(): 'light' | 'dark' {
  const next: 'light' | 'dark' = currentEffectiveTheme() === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  syncThemeColorMeta(next)
  try {
    window.localStorage.setItem(themeStorageKey, next)
  } catch {
    // Ignore storage access errors.
  }
  return next
}

function syncThemeColorMeta(theme: 'light' | 'dark'): void {
  setMetaContent('meta[name="theme-color"]', theme === 'dark' ? '#0E1014' : '#F7F6F2')
}

function showUpdateNotice(update: (reloadPage?: boolean) => Promise<void>): void {
  if (document.querySelector('.update-notice')) return
  const english = locale === 'en'
  const notice = document.createElement('aside')
  notice.className = 'update-notice'
  notice.setAttribute('role', 'region')
  notice.setAttribute('aria-label', english ? 'Website update' : 'Website-Aktualisierung')
  notice.setAttribute('aria-live', 'polite')
  notice.setAttribute('aria-atomic', 'true')

  const text = document.createElement('span')
  text.textContent = english ? 'A new version is ready.' : 'Eine neue Version ist bereit.'
  const button = document.createElement('button')
  button.className = 'btn small'
  button.type = 'button'
  button.textContent = english ? 'Reload' : 'Neu laden'
  button.addEventListener('click', () => {
    button.disabled = true
    button.textContent = english ? 'Reloading …' : 'Wird geladen …'
    void activateUpdateAndReload(update).catch(() => window.location.reload())
  })
  notice.append(text, button)
  document.body.appendChild(notice)
}

async function activateUpdateAndReload(update: (reloadPage?: boolean) => Promise<void>): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration()
  const activation = waitForWorkerActivation(registration?.waiting)
  await update(false)
  await activation
  window.location.reload()
}

function waitForWorkerActivation(worker: ServiceWorker | null | undefined): Promise<void> {
  if (!worker || worker.state === 'activated' || worker.state === 'redundant') return Promise.resolve()
  return new Promise((resolve) => {
    const finish = (): void => {
      window.clearTimeout(timeout)
      worker.removeEventListener('statechange', handleStateChange)
      resolve()
    }
    const handleStateChange = (): void => {
      if (worker.state === 'activated' || worker.state === 'redundant') finish()
    }
    const timeout = window.setTimeout(finish, 3_000)
    worker.addEventListener('statechange', handleStateChange)
  })
}

function setMetadata(title: string, description: string, paths: PagePaths, options: MetadataOptions = {}): void {
  document.title = title
  const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
  if (meta) meta.content = description
  setMetaContent('meta[property="og:title"]', title)
  setMetaContent('meta[property="og:description"]', description)
  setMetaContent('meta[property="og:locale"]', locale === 'en' ? 'en_US' : 'de_DE')
  setMetaContent('meta[property="og:type"]', options.ogType ?? 'website')
  setMetaContent('meta[name="twitter:title"]', title)
  setMetaContent('meta[name="twitter:description"]', description)

  const currentPath = locale === 'en' ? paths.en : paths.de
  const staticCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href')
  const metadataUrl = (value: string): string => resolveMetadataUrl(value, staticCanonical, window.location.origin)
  const canonicalUrl = metadataUrl(currentPath)
  setLink('canonical', canonicalUrl)
  setLink('manifest', locale === 'en' ? '/manifest.webmanifest' : '/manifest.de.webmanifest')
  setAlternate('de', metadataUrl(paths.de))
  setAlternate('en', metadataUrl(paths.en))
  setAlternate('x-default', metadataUrl(paths.en))
  setMetaContent('meta[property="og:url"]', canonicalUrl)
  const socialImagePath = options.socialImagePath ?? (locale === 'en' ? '/og-en.png' : '/og.png')
  const socialImage = metadataUrl(socialImagePath)
  setMetaContent('meta[property="og:image"]', socialImage)
  setMetaContent('meta[property="og:image:alt"]', options.socialImageAlt ?? (locale === 'en'
    ? 'WITHOUT. 60+ Local Browser Tools. Drop Anything. 0 KB Uploaded. Works Offline.'
    : 'WITHOUT. 60+ lokale Browser-Werkzeuge. Datei ablegen. 0 KB hochgeladen. Offline nutzbar.'))
  setMetaContent('meta[name="twitter:image"]', socialImage)
  if (options.datePublished) setMetaAttribute('property', 'article:published_time', options.datePublished)
  if (options.dateModified) setMetaAttribute('property', 'article:modified_time', options.dateModified)
}

function setMetaContent(selector: string, value: string): void {
  const element = document.querySelector<HTMLMetaElement>(selector)
  if (element) element.content = value
}

function setMetaAttribute(attribute: 'name' | 'property', key: string, value: string): void {
  let element = document.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`)
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attribute, key)
    document.head.appendChild(element)
  }
  element.content = value
}

function setLink(rel: string, href: string): void {
  let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)
  if (!link) {
    link = document.createElement('link')
    link.rel = rel
    document.head.appendChild(link)
  }
  link.href = href
}

function setAlternate(language: string, href: string): void {
  let link = document.querySelector<HTMLLinkElement>(`link[rel="alternate"][hreflang="${language}"]`)
  if (!link) {
    link = document.createElement('link')
    link.rel = 'alternate'
    link.hreflang = language
    document.head.appendChild(link)
  }
  link.href = href
}

function setToolStructuredData(route: ToolRoute, paths: PagePaths): void {
  const currentPath = locale === 'en' ? paths.en : paths.de
  const staticCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href')
  const url = resolveMetadataUrl(currentPath, staticCanonical, window.location.origin)
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': `${url}#application`,
        name: route.label,
        description: route.meta,
        url,
        inLanguage: locale,
        applicationCategory: route.categoryId === 'images' || route.categoryId === 'video_audio'
          ? 'MultimediaApplication'
          : 'UtilitiesApplication',
        applicationSubCategory: route.category,
        operatingSystem: 'Any',
        browserRequirements: locale === 'en' ? 'Requires a modern web browser.' : 'Benötigt einen modernen Webbrowser.',
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        inLanguage: locale,
        mainEntity: route.faq.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
    ],
  }
  let script = document.querySelector<HTMLScriptElement>('#tool-structured-data, script[data-tool-schema]')
  if (!script) {
    script = document.createElement('script')
    script.type = 'application/ld+json'
    document.head.appendChild(script)
  }
  script.id = 'tool-structured-data'
  script.dataset.toolSchema = ''
  script.textContent = JSON.stringify(data).replace(/</g, '\\u003c')
}

function header(paths: PagePaths): string {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  const pricing = english ? '/pricing/' : '/de/preise/'
  const brandLabel = english ? 'WITHOUT. home' : 'WITHOUT. Startseite'
  const searchIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>'
  const themeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"></circle><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path></svg>'
  return `
    <header class="site-header">
      <div class="header-left">
        <a class="brand" href="${home}" aria-label="${brandLabel}">WITHOUT<span>.</span></a>
        <button type="button" class="header-zero" id="header-zero-proof" title="${english ? 'Inspect 0 KB network proof' : '0 KB Netzwerkbeweis prüfen'}" aria-label="${english ? 'Inspect 0 KB network proof' : '0 KB Netzwerkbeweis prüfen'}">0 KB</button>
      </div>
      <div class="header-controls">
        <button type="button" class="header-search-btn" id="header-search-trigger" aria-label="${english ? 'Search tools (Cmd+K or /)' : 'Werkzeuge suchen (Cmd+K oder /)'}">
          ${searchIcon}
          <span class="header-search-text">${english ? 'Search tools…' : 'Werkzeuge suchen…'}</span>
          <kbd class="kbd">⌘K</kbd>
        </button>
        <a class="header-link" href="${pricing}">${english ? 'Pricing' : 'Preise'}</a>
        <nav class="lang-switch" aria-label="${english ? 'Language' : 'Sprache'}">
          <a class="lang-opt${english ? ' is-active' : ''}" href="${escapeHtml(paths.en)}" lang="en" hreflang="en"${english ? ' aria-current="page"' : ''}>EN</a>
          <a class="lang-opt${!english ? ' is-active' : ''}" href="${escapeHtml(paths.de)}" lang="de" hreflang="de"${!english ? ' aria-current="page"' : ''}>DE</a>
        </nav>
        <button type="button" class="theme-toggle" id="theme-toggle" aria-label="${english ? 'Switch light or dark theme' : 'Helles oder dunkles Design umschalten'}" aria-pressed="false">
          ${themeIcon}
        </button>
      </div>
    </header>
  `
}

function initialiseHeaderControls(): void {
  const proofBtn = document.querySelector<HTMLButtonElement>('#header-zero-proof')
  proofBtn?.addEventListener('click', () => {
    openNetworkProofDialog(locale)
  })

  const themeBtn = document.querySelector<HTMLButtonElement>('#theme-toggle')
  if (themeBtn) {
    const syncButton = (): void => {
      const dark = currentEffectiveTheme() === 'dark'
      themeBtn.setAttribute('aria-pressed', String(dark))
      themeBtn.title = locale === 'en'
        ? (dark ? 'Switch to light mode' : 'Switch to dark mode')
        : (dark ? 'Zum hellen Design wechseln' : 'Zum dunklen Design wechseln')
    }
    syncButton()
    themeBtn.addEventListener('click', () => {
      toggleTheme()
      syncButton()
    })
  }

  const trigger = document.querySelector<HTMLButtonElement>('#header-search-trigger')
  const openSearch = (): void => {
    const inlineSearch = document.querySelector<HTMLInputElement>('#tool-search')
    if (inlineSearch) {
      inlineSearch.scrollIntoView({ behavior: 'smooth', block: 'center' })
      inlineSearch.focus()
      inlineSearch.select()
      return
    }
    openQuickSwitcher()
  }

  trigger?.addEventListener('click', openSearch)

  window.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null
    const typing = Boolean(
      target
      && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable),
    )
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      openSearch()
      return
    }
    if (!typing && event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      openSearch()
    }
  })
}

function openQuickSwitcher(): void {
  const english = locale === 'en'
  let dialog = document.querySelector<HTMLDialogElement>('#quick-switcher')
  if (!dialog) {
    dialog = document.createElement('dialog')
    dialog.id = 'quick-switcher'
    dialog.className = 'quick-switcher'
    dialog.setAttribute('aria-label', english ? 'Quick tool search' : 'Schnellsuche für Werkzeuge')
    setTrustedMarkup(dialog, `
      <div class="qs-box">
        <div class="qs-head">
          <input id="qs-input" type="search" autocomplete="off" placeholder="${english ? `Jump to any of ${routes.length} local tools…` : `Zu einem der ${routes.length} lokalen Werkzeuge springen…`}">
          <button type="button" class="btn ghost small" id="qs-close">${english ? 'Esc' : 'Esc'}</button>
        </div>
        <div class="qs-list" id="qs-list"></div>
      </div>
    `)
    document.body.appendChild(dialog)
    const closeBtn = dialog.querySelector<HTMLButtonElement>('#qs-close')
    closeBtn?.addEventListener('click', () => dialog?.close())
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog?.close()
    })
  }

  const input = dialog.querySelector<HTMLInputElement>('#qs-input')
  const list = dialog.querySelector<HTMLElement>('#qs-list')
  if (!input || !list) return

  const renderMatches = (): void => {
    const matches = filterCatalogEntries(routes, input.value.trim()).slice(0, 12)
    if (!matches.length) {
      setTrustedMarkup(list, `<p class="qs-empty">${english ? 'No matching tool.' : 'Kein passendes Werkzeug.'}</p>`)
      return
    }
    setTrustedMarkup(
      list,
      matches.map((entry) => `
        <a class="qs-item" href="${escapeHtml(entry.path)}">
          <span class="qs-icon">${icon(entry.id)}</span>
          <span class="qs-meta">
            <strong>${escapeHtml(entry.label)}</strong>
            <span>${escapeHtml(entry.category)} · ${escapeHtml(entry.sublabel ?? entry.description)}</span>
          </span>
        </a>
      `).join(''),
    )
  }

  input.oninput = renderMatches
  input.value = ''
  renderMatches()
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }
  input.focus()
}

function footer(paths: PagePaths): string {
  const english = locale === 'en'
  const legal = english
    ? { imprint: '/en/imprint/', privacy: '/en/privacy/', pricing: '/pricing/', allTools: '/all-tools/' }
    : { imprint: '/impressum/', privacy: '/datenschutz/', pricing: '/de/preise/', allTools: '/de/alle-tools/' }
  const donation = donationHref(locale)
  const alternate = english ? paths.de : paths.en
  const donationExternal = externalAttributes(donation)
  const providerParts = [siteConfig.legal.name, siteConfig.legal.street, siteConfig.legal.zip_city, siteConfig.legal.email, siteConfig.legal.phone]
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean)
    .map((value) => escapeHtml(value))
  const provider = legalComplete()
    ? `<div class="footer-provider">${providerParts.join(' · ')}</div>`
    : ''
  return `
    <footer>
      <div>${footerPrivacy()}</div>
      <div class="footer-license"><a href="${legal.pricing}">${escapeHtml(siteConfig.license[locale])}</a></div>
      ${provider}
      <nav class="footer-links" aria-label="${english ? 'Information and language' : 'Informationen und Sprache'}">
        <a href="${legal.allTools}">${english ? 'All tools' : 'Alle Werkzeuge'}</a><span aria-hidden="true">·</span>
        <a href="${legal.imprint}">${english ? 'Imprint' : 'Impressum'}</a><span aria-hidden="true">·</span>
        <a href="${legal.privacy}">${english ? 'Privacy' : 'Datenschutz'}</a><span aria-hidden="true">·</span>
        <a href="/THIRD_PARTY_NOTICES.txt">${english ? 'Licences' : 'Lizenzen'}</a><span aria-hidden="true">·</span>
        <a href="${legal.pricing}">${english ? 'Pricing' : 'Preise'}</a><span aria-hidden="true">·</span>
        <a href="${escapeHtml(donation)}"${donationExternal}>${english ? 'Support' : 'Unterstützen'}</a><span aria-hidden="true">·</span>
        <a href="${alternate}" lang="${english ? 'de' : 'en'}" hreflang="${english ? 'de' : 'en'}">${english ? 'Deutsch' : 'English'}</a>
      </nav>
    </footer>
  `
}

async function renderAiLabelGuidePage(): Promise<void> {
  const { enhanceAiLabelGuide, renderAiLabelGuideMarkup } = await import('./ai-label-guide')
  const metadata = AI_LABEL_GUIDE_METADATA[locale]
  const paths = aiLabelGuidePaths()
  setMetadata(metadata.title, metadata.description, paths, {
    socialImagePath: metadata.socialImagePath,
    socialImageAlt: metadata.socialImageAlt,
    ogType: 'article',
    datePublished: '2026-08-08',
    dateModified: '2026-08-08',
  })

  if (!app.querySelector('[data-ai-guide]')) {
    const staticCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href')
    const metadataUrl = (value: string): string => resolveMetadataUrl(value, staticCanonical, window.location.origin)
    const markup = renderAiLabelGuideMarkup(locale, {
      canonical: metadataUrl(paths[locale]),
      image: metadataUrl(metadata.socialImagePath),
      imprint: metadataUrl(locale === 'en' ? '/en/imprint/' : '/impressum/'),
    })
    setTrustedMarkup(app, `<div class="wrap">${header(paths)}<main class="ai-guide-view">${markup}</main>${footer(paths)}</div>`)
  }
  initialiseHeaderControls()
  enhanceAiLabelGuide(app, locale)
}

function renderHome(): void {
  const english = locale === 'en'
  const paths = homePaths()
  const pricingPath = english ? '/pricing/' : '/de/preise/'

  setTrustedMarkup(app, `
    <div class="wrap wrap-wide">
      ${header(paths)}
      <div class="workspace-shell">
        <aside class="workspace-sidebar" aria-label="${english ? 'Tool categories' : 'Werkzeugkategorien'}">
          <div class="sidebar-group">
            <div class="sidebar-heading">${english ? 'Workspace' : 'Arbeitsbereich'}</div>
            <button type="button" class="sidebar-item is-active" data-filter-category="">
              <span>${english ? 'All tools' : 'Alle Werkzeuge'}</span>
              <span class="sidebar-count">${routes.length}</span>
            </button>
            <button type="button" class="sidebar-item" data-filter-view="pinned" id="sidebar-pinned-btn">
              <span>${english ? 'Pinned ★' : 'Favoriten ★'}</span>
              <span class="sidebar-count" id="sidebar-pinned-count">0</span>
            </button>
            <button type="button" class="sidebar-item" data-filter-view="recent" id="sidebar-recent-btn">
              <span>${english ? 'Recent' : 'Zuletzt'}</span>
              <span class="sidebar-count" id="sidebar-recent-count">0</span>
            </button>
          </div>
          <div class="sidebar-group">
            <div class="sidebar-heading">${english ? 'Categories' : 'Kategorien'}</div>
            ${renderSidebarCategories()}
          </div>
          <div class="sidebar-group sidebar-links-group">
            <div class="sidebar-heading">${english ? 'Deploy & Mobile' : 'Betrieb & Mobil'}</div>
            <a class="sidebar-link" href="${pricingPath}#enterprise">${english ? 'Self-Host (Docker)' : 'Self-Hosting (Docker)'}</a>
            <a class="sidebar-link" href="${pricingPath}#ios">${english ? 'iOS Offline App' : 'iOS Offline-App'}</a>
          </div>
        </aside>

        <main class="workspace-main">
          <section class="hero-compact">
            <div class="hero-badges">
              <span class="zero-pill">${english ? 'Uploaded' : 'Hochgeladen'} <b>0 KB</b></span>
              <span class="wifi-badge" id="wifi-verify-badge">${english ? 'Verify it: turn off Wi-Fi' : 'Prüf es selbst: WLAN ausschalten'}</span>
            </div>
            <h1 class="hero-title">${english
              ? 'Drop any file. Zero uploads.'
              : 'Datei ablegen. Null Uploads.'}</h1>
            <p class="hero-prop">${english
              ? '100% free · No login · 0 KB uploaded · Works offline'
              : '100 % kostenlos · Kein Konto · 0 KB Upload · Offline nutzbar'}</p>
          </section>

          <section class="drop-anything-card" id="drop-anything" aria-label="${english ? 'Drop Anything universal file router' : 'Drop Anything universeller Datei-Router'}">
            <div class="drop-anything-zone" id="drop-anything-zone">
              <div class="drop-anything-icon" aria-hidden="true">
                <svg viewBox="0 0 32 32"><path d="M16 21V8M10 14l6-6 6 6"/><path d="M6 21v3a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-3"/></svg>
              </div>
              <div class="drop-anything-copy">
                <strong>${english ? 'Drop Anything' : 'Drop Anything'}</strong>
                <p>${english
                  ? 'Drag & drop any file here, choose from your device, or paste (⌘V / Ctrl+V) — instant local tool suggestions with zero re-selecting.'
                  : 'Beliebige Datei hier ablegen, vom Gerät wählen oder einfügen (⌘V / Strg+V) — sofortige Werkzeug-Vorschläge ohne erneutes Auswählen.'}</p>
              </div>
              <div class="drop-anything-actions">
                <label class="btn" for="drop-anything-input">${english ? 'Choose file' : 'Datei wählen'}</label>
                <input class="visually-hidden" id="drop-anything-input" type="file" multiple>
                <button type="button" class="btn ghost" id="drop-anything-paste">${english ? 'Paste (⌘V)' : 'Einfügen (⌘V)'}</button>
              </div>
              <div class="drop-anything-formats" aria-hidden="true">
                <span>PDF</span><span>HEIC / JPG / PNG</span><span>MP4 / MOV</span><span>MP3 / WAV</span><span>CSV / XLSX / JSON</span><span>ZIP</span>
              </div>
            </div>
            <div class="drop-anything-results" id="drop-anything-results" hidden></div>
          </section>

          <section class="tools" aria-label="${english ? 'Tools' : 'Werkzeuge'}">
            ${renderPackBar()}
            <div class="pack-banner" id="pack-banner" hidden></div>
            ${renderCatalogSearch()}
            ${renderFeaturedStrip()}
            <div id="catalog-results"></div>
          </section>

          ${renderFaq(english ? [
            { q: 'Are my files uploaded?', a: 'No. Every file is processed locally on your device in WebAssembly and browser APIs. Uploaded: 0 KB.' },
            { q: 'Does WITHOUT. work offline?', a: 'Yes, after the first complete visit. Large AI models (OCR, Whisper, Upscale) download once when started and stay cached locally.' },
            { q: 'Do I need an app or account?', a: 'No. A modern browser is enough — and a native iOS app and self-hosted Docker package are available too.' },
            { q: 'Does the site use cookies?', a: 'No. The site sets no cookies and loads no usage analytics.' },
          ] : [
            { q: 'Werden meine Dateien hochgeladen?', a: 'Nein. Jede Datei wird lokal auf deinem Gerät per WebAssembly und Browser-APIs verarbeitet. Hochgeladen: 0 KB.' },
            { q: 'Funktioniert WITHOUT. offline?', a: 'Ja, nach dem ersten vollständigen Besuch. Große KI-Modelle (OCR, Whisper, Hochskalieren) laden erst nach Start und bleiben lokal im Cache.' },
            { q: 'Brauche ich eine App oder ein Konto?', a: 'Nein. Ein moderner Browser reicht — zusätzlich gibt es die native iOS-App und das Self-Hosted-Docker-Paket.' },
            { q: 'Setzt die Seite Cookies?', a: 'Nein. Die Seite setzt keine Cookies und lädt keine Nutzungsanalyse.' },
          ])}
        </main>

        <div class="workspace-rail">
          ${renderShieldStatsCard()}
          ${renderSponsorRailMarkup(locale)}
          ${renderRailDonationCard()}
        </div>
      </div>
      ${footer(paths)}
    </div>
  `)

  initialiseHeaderControls()
  initialiseWifiVerifyBadge()
  initialiseDropAnything()
  initialiseCatalog({ showRecent: true, enableSidebar: true })
}

function renderSidebarCategories(): string {
  return categoriesByLocale[locale].map((category) => {
    const count = routes.filter((entry) => entry.category === category).length
    return `
      <button type="button" class="sidebar-item" data-filter-category="${escapeHtml(category)}">
        <span>${escapeHtml(category)}</span>
        <span class="sidebar-count">${count}</span>
      </button>
    `
  }).join('')
}

function renderFeaturedStrip(): string {
  const english = locale === 'en'
  const items = FEATURED_TOOL_IDS
    .map((id) => routes.find((entry) => entry.id === id))
    .filter((entry): entry is ToolRoute => Boolean(entry))

  const cards = items.map((entry) => {
    const copy = FEATURED_COPY[locale][entry.id as (typeof FEATURED_TOOL_IDS)[number]]
    return `
      <a class="featured-card" href="${escapeHtml(entry.path)}">
        <div class="featured-head">
          <span class="featured-icon">${icon(entry.id)}</span>
          <span class="featured-badge">${escapeHtml(copy.badge)}</span>
        </div>
        <strong class="featured-name">${escapeHtml(entry.label)}</strong>
        <span class="featured-pitch">${escapeHtml(copy.pitch)}</span>
      </a>
    `
  }).join('')

  return `
    <section class="featured-strip" id="featured-strip" aria-labelledby="featured-strip-title">
      <div class="section-head">
        <h2 class="cat" id="featured-strip-title">${english ? 'Featured local power tools' : 'Beliebte Profi-Werkzeuge'}</h2>
      </div>
      <div class="featured-grid">${cards}</div>
    </section>
  `
}

function initialiseWifiVerifyBadge(): void {
  const badge = document.querySelector<HTMLElement>('#wifi-verify-badge')
  if (!badge) return
  const english = locale === 'en'
  const sync = (): void => {
    const offline = navigator.onLine === false
    badge.classList.toggle('is-offline', offline)
    badge.textContent = offline
      ? (english ? 'Offline mode active — still working' : 'Offline-Modus aktiv — läuft weiter')
      : (english ? 'Verify it: turn off Wi-Fi' : 'Prüf es selbst: WLAN ausschalten')
  }
  sync()
  window.addEventListener('online', sync)
  window.addEventListener('offline', sync)
}

function initialiseDropAnything(): void {
  const card = document.querySelector<HTMLElement>('#drop-anything')
  const zone = document.querySelector<HTMLElement>('#drop-anything-zone')
  const fileInput = document.querySelector<HTMLInputElement>('#drop-anything-input')
  const pasteBtn = document.querySelector<HTMLButtonElement>('#drop-anything-paste')
  const resultsEl = document.querySelector<HTMLElement>('#drop-anything-results')
  if (!card || !zone || !fileInput || !pasteBtn || !resultsEl) return

  const english = locale === 'en'
  let activeInspection: DropInspection | null = null

  const renderInspection = (inspection: DropInspection): void => {
    activeInspection = inspection
    const routed = routeToolsForDrop(inspection, routes, locale, 6)
    const { suggestions, moreSuggestions } = routed
    const kindLabel = dropKindLabel(inspection.kind, locale)
    const summaryText = inspection.files.length > 0
      ? (inspection.files.length === 1
          ? `${inspection.files[0].file.name} · ${fmtKB(inspection.totalBytes)}`
          : (english
              ? `${inspection.files.length} files · ${fmtKB(inspection.totalBytes)}`
              : `${inspection.files.length} Dateien · ${fmtKB(inspection.totalBytes)}`))
      : (english
          ? `Pasted text · ${inspection.text?.length ?? 0} chars`
          : `Eingefügter Text · ${inspection.text?.length ?? 0} Zeichen`)

    const headerRow = document.createElement('div')
    headerRow.className = 'drop-results-head'

    const fileMeta = document.createElement('div')
    fileMeta.className = 'drop-results-meta'

    const kindBadge = document.createElement('span')
    kindBadge.className = 'drop-kind-badge'
    kindBadge.textContent = kindLabel

    const fileNameEl = document.createElement('span')
    fileNameEl.className = 'drop-results-file'
    fileNameEl.textContent = summaryText

    fileMeta.append(kindBadge, fileNameEl)

    const clearBtn = document.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'btn ghost small'
    clearBtn.textContent = english ? 'Clear' : 'Leeren'
    clearBtn.addEventListener('click', () => {
      activeInspection = null
      fileInput.value = ''
      resultsEl.hidden = true
      resultsEl.replaceChildren()
    })

    headerRow.append(fileMeta, clearBtn)

    const promptEl = document.createElement('p')
    promptEl.className = 'drop-results-prompt'
    promptEl.textContent = english
      ? 'Pick an action — your file loads automatically in the tool:'
      : 'Aktion wählen — deine Datei wird direkt im Werkzeug geladen:'

    const topLabel = document.createElement('p')
    topLabel.className = 'drop-top-label'
    topLabel.textContent = english ? 'Top recommendations' : 'Top-Vorschläge'

    const openSuggestion = (suggestion: DropSuggestion): void => {
      if (!activeInspection) return
      const filesToStore = activeInspection.files.map((item) => item.file)
      const textToStore = activeInspection.text
      void savePendingDrop({
        toolId: suggestion.route.id,
        files: filesToStore,
        ...(textToStore !== undefined ? { text: textToStore } : {}),
      }).finally(() => {
        window.location.assign(suggestion.route.path)
      })
    }

    const grid = document.createElement('div')
    grid.className = 'drop-suggestions-grid'

    for (const suggestion of suggestions) {
      const action = document.createElement('a')
      action.className = 'drop-suggestion-card'
      action.href = suggestion.route.path
      setTrustedMarkup(action, `
        <span class="drop-suggestion-icon">${icon(suggestion.route.id)}</span>
        <span class="drop-suggestion-body">
          <strong>${escapeHtml(suggestion.route.label)}</strong>
          <span>${escapeHtml(suggestion.reason)}</span>
        </span>
        <span class="drop-suggestion-arrow" aria-hidden="true">→</span>
      `)
      action.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !activeInspection) return
        event.preventDefault()
        openSuggestion(suggestion)
      })
      grid.appendChild(action)
    }

    const nodes: HTMLElement[] = [headerRow, promptEl, topLabel, grid]

    if (moreSuggestions.length > 0) {
      const moreWrap = document.createElement('div')
      moreWrap.className = 'drop-more-wrap'

      const moreLabel = document.createElement('p')
      moreLabel.className = 'drop-more-label'
      moreLabel.textContent = english
        ? `All compatible tools (${moreSuggestions.length})`
        : `Alle weiteren passenden Tools (${moreSuggestions.length})`

      const chips = document.createElement('div')
      chips.className = 'drop-more-chips'

      for (const suggestion of moreSuggestions) {
        const chip = document.createElement('button')
        chip.type = 'button'
        chip.className = 'drop-chip'
        chip.title = suggestion.reason
        setTrustedMarkup(chip, `
          <span class="drop-chip-icon" aria-hidden="true">${icon(suggestion.route.id)}</span>
          <span class="drop-chip-label">${escapeHtml(suggestion.route.label)}</span>
        `)
        chip.addEventListener('click', () => {
          openSuggestion(suggestion)
        })
        chips.appendChild(chip)
      }

      moreWrap.append(moreLabel, chips)
      nodes.push(moreWrap)
    }

    resultsEl.replaceChildren(...nodes)
    resultsEl.hidden = false
  }

  const handleFiles = (files: FileList | File[]): void => {
    const list = Array.from(files)
    if (!list.length) return
    void inspectDroppedFiles(list).then(renderInspection)
  }

  fileInput.addEventListener('change', () => {
    if (fileInput.files?.length) handleFiles(fileInput.files)
  })

  let dragDepth = 0
  const setHover = (active: boolean): void => {
    card.classList.toggle('is-dragging', active)
  }

  const onDragOver = (event: DragEvent): void => {
    if (!event.dataTransfer?.types?.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  window.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return
    dragDepth += 1
    setHover(true)
  })
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) setHover(false)
  })
  window.addEventListener('dragover', onDragOver)
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer?.files?.length) return
    event.preventDefault()
    dragDepth = 0
    setHover(false)
    handleFiles(event.dataTransfer.files)
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  })

  const handleClipboardData = (clipboard: DataTransfer | null): boolean => {
    if (!clipboard) return false
    if (clipboard.files && clipboard.files.length > 0) {
      handleFiles(clipboard.files)
      return true
    }
    const text = clipboard.getData('text/plain')?.trim()
    if (text) {
      renderInspection(inspectPastedText(text))
      return true
    }
    return false
  }

  window.addEventListener('paste', (event) => {
    const target = event.target as HTMLElement | null
    const typing = Boolean(
      target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable),
    )
    if (typing) return
    if (handleClipboardData(event.clipboardData)) {
      event.preventDefault()
    }
  })

  pasteBtn.addEventListener('click', () => {
    if (!navigator.clipboard) {
      pasteBtn.textContent = english ? 'Press ⌘V / Ctrl+V' : 'Drücke ⌘V / Strg+V'
      return
    }
    void readFromAsyncClipboard().then((handled) => {
      if (!handled) {
        pasteBtn.textContent = english ? 'Press ⌘V / Ctrl+V' : 'Drücke ⌘V / Strg+V'
        window.setTimeout(() => {
          pasteBtn.textContent = english ? 'Paste (⌘V)' : 'Einfügen (⌘V)'
        }, 2_200)
      }
    })
  })

  async function readFromAsyncClipboard(): Promise<boolean> {
    try {
      if (typeof navigator.clipboard.read === 'function') {
        const items = await navigator.clipboard.read()
        const files: File[] = []
        for (const item of items) {
          const mediaType = item.types.find((type) => type.startsWith('image/') || type === 'application/pdf')
          if (mediaType) {
            const blob = await item.getType(mediaType)
            const ext = mediaType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'bin'
            files.push(new File([blob], `pasted.${ext}`, { type: mediaType }))
          }
        }
        if (files.length > 0) {
          handleFiles(files)
          return true
        }
      }
      if (typeof navigator.clipboard.readText === 'function') {
        const text = (await navigator.clipboard.readText()).trim()
        if (text) {
          renderInspection(inspectPastedText(text))
          return true
        }
      }
    } catch {
      return false
    }
    return false
  }
}

function renderAllTools(paths: PagePaths): void {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  setTrustedMarkup(app, `
    <div class="wrap">
      ${header(paths)}
      <main class="tool-view catalog-page">
        <div class="topbar"><a class="back" href="${home}">${backIcon}${english ? 'Back' : 'Zurück'}</a></div>
        <h1 class="tool-title">${english ? 'All tools' : 'Alle Werkzeuge'}</h1>
        <p class="note">${english ? `The complete list of ${routes.length} tools. Every file tool runs locally in your browser.` : `Die vollständige Liste aller ${routes.length} Werkzeuge. Jedes Dateiwerkzeug läuft lokal in deinem Browser.`}</p>
        <section class="tools all-tools" aria-label="${english ? 'All tools' : 'Alle Werkzeuge'}">
          ${renderCatalogSearch()}
          <div id="catalog-results"></div>
        </section>
      </main>
      ${footer(paths)}
    </div>
  `)

  initialiseHeaderControls()
  initialiseCatalog({ showRecent: false, enableSidebar: false })
}

function renderPackBar(): string {
  const english = locale === 'en'
  const pills = PERSONA_PACKS.map((pack) => {
    const label = pack.id === 'all'
      ? (english ? `All ${routes.length}` : `Alle ${routes.length}`)
      : pack.label[locale]
    const active = pack.id === 'all'
    return `<button type="button" class="pack-pill${active ? ' is-active' : ''}" data-pack-id="${pack.id}" aria-pressed="${active}">${escapeHtml(label)}</button>`
  }).join('')
  return `<div class="pack-bar" role="group" aria-label="${english ? 'Curated tool packs' : 'Kuratierte Tool-Pakete'}">${pills}</div>`
}

function renderShieldStatsCard(): string {
  const english = locale === 'en'
  const stats = readShieldStats()
  const summary = formatShieldSummary(stats, locale)
  const shareHtml = stats.tasksCompleted >= 1
    ? `<a class="btn ghost small shield-share-link" href="${escapeHtml(buildShieldShareIntentUrl(stats, locale))}" target="_blank" rel="noopener noreferrer">${english ? 'Share on X ↗' : 'Auf X teilen ↗'}</a>`
    : ''
  return `
    <section class="shield-stats-card" aria-label="${english ? 'Local Privacy Shield' : 'Lokaler Datenschutz-Schild'}">
      <div class="shield-stats-head">
        <span class="shield-stats-badge">${english ? 'Privacy Shield' : 'Datenschutz-Schild'}</span>
        <span class="shield-stats-local">${english ? '100% local' : '100 % lokal'}</span>
      </div>
      <p class="shield-stats-summary">${escapeHtml(summary)}</p>
      ${shareHtml}
    </section>
  `
}

function renderRailDonationCard(): string {
  const english = locale === 'en'
  const href = donationHref(locale)
  return `
    <div class="rail-donation-card">
      <a class="btn ghost small rail-donation-btn" href="${escapeHtml(href)}"${externalAttributes(href)}>${english ? 'Support indie dev (PayPal)' : 'Indie-Dev unterstützen (PayPal)'}</a>
    </div>
  `
}

function renderCatalogSearch(): string {
  const english = locale === 'en'
  return `
    <div class="catalog-search">
      <div class="catalog-search-head">
        <label for="tool-search">${english ? 'What do you want to do?' : 'Was willst du machen?'}</label>
        <span class="catalog-search-hint" id="catalog-match-count">${routes.length} ${english ? 'local tools' : 'lokale Werkzeuge'}</span>
      </div>
      <div class="catalog-search-box">
        <input id="tool-search" type="search" inputmode="search" autocomplete="off" placeholder="${english ? 'e.g. compress PDF, iPhone HEIC photo, redact ID, whisper audio…' : 'z. B. PDF verkleinern, iPhone-HEIC-Foto, Ausweis schwärzen, Sprache…'}">
        <kbd class="kbd search-kbd">/</kbd>
      </div>
    </div>
  `
}

function initialiseCatalog(options: { showRecent: boolean; enableSidebar: boolean }): void {
  const input = document.querySelector<HTMLInputElement>('#tool-search')
  const results = document.querySelector<HTMLElement>('#catalog-results')
  const matchCount = document.querySelector<HTMLElement>('#catalog-match-count')
  const featured = document.querySelector<HTMLElement>('#featured-strip')
  if (!input || !results) return

  const english = locale === 'en'
  let activeCategory: Category | '' = ''
  let activeView: 'all' | 'pinned' | 'recent' = 'all'
  let activePack: PackId = parsePackParam(window.location.search) ?? 'all'
  const packBanner = document.querySelector<HTMLElement>('#pack-banner')
  const packButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.pack-pill'))

  const syncPackUi = (): void => {
    for (const btn of packButtons) {
      const isSelected = (btn.dataset.packId ?? 'all') === activePack
      btn.classList.toggle('is-active', isSelected)
      btn.setAttribute('aria-pressed', String(isSelected))
    }
    if (!packBanner) return
    const pack = getPackById(activePack)
    if (!pack || pack.id === 'all') {
      packBanner.hidden = true
      packBanner.replaceChildren()
      return
    }
    packBanner.hidden = false
    const copyIdle = english ? 'Copy pack link' : 'Paket-Link kopieren'
    const copyDone = english ? 'Link copied!' : 'Link kopiert!'
    setTrustedMarkup(packBanner, `
      <div class="pack-banner-copy">
        <strong class="pack-banner-title">${escapeHtml(pack.label[locale])}</strong>
        <p class="pack-banner-tagline">${escapeHtml(pack.tagline[locale])}</p>
      </div>
      <button type="button" class="btn ghost small pack-copy-btn">${copyIdle}</button>
    `)
    const copyBtn = packBanner.querySelector<HTMLButtonElement>('.pack-copy-btn')
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        void copyCurrentToolLink().then((ok) => {
          if (!ok) return
          copyBtn.textContent = copyDone
          window.setTimeout(() => {
            copyBtn.textContent = copyIdle
          }, 2_000)
        })
      })
    }
  }

  const syncSidebarBadges = (): void => {
    const pinnedCount = document.querySelector<HTMLElement>('#sidebar-pinned-count')
    const recentCount = document.querySelector<HTMLElement>('#sidebar-recent-count')
    if (pinnedCount) pinnedCount.textContent = String(pinnedRoutes().length)
    if (recentCount) recentCount.textContent = String(recentRoutes().length)
  }

  const update = (): void => {
    const query = input.value.trim()
    let pool = routes
    if (activeView === 'pinned') pool = pinnedRoutes()
    else if (activeView === 'recent') pool = recentRoutes()
    else if (activeCategory) pool = routes.filter((entry) => entry.category === activeCategory)
    else if (activePack !== 'all') pool = filterRoutesByPack(routes, activePack)

    const matches = filterCatalogEntries(pool, query)
    if (featured) featured.hidden = Boolean(query || activeCategory || activeView !== 'all' || activePack !== 'all')
    if (matchCount) {
      matchCount.textContent = `${matches.length} ${english ? (matches.length === 1 ? 'tool' : 'tools') : (matches.length === 1 ? 'Werkzeug' : 'Werkzeuge')}`
    }

    setTrustedMarkup(results, renderCatalogResults(matches, {
      query,
      showRecent: options.showRecent && activeView === 'all' && !activeCategory && activePack === 'all',
      activeView,
    }))
    bindTilePins(results, () => {
      syncSidebarBadges()
      update()
    })
    syncSidebarBadges()
    syncPackUi()
  }

  for (const btn of packButtons) {
    btn.addEventListener('click', () => {
      const nextPack = (btn.dataset.packId ?? 'all') as PackId
      activePack = nextPack
      activeView = 'all'
      activeCategory = ''
      const nextUrl = new URL(window.location.href)
      if (nextPack === 'all') {
        nextUrl.searchParams.delete('pack')
      } else {
        nextUrl.searchParams.set('pack', nextPack)
      }
      window.history.replaceState(null, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`)
      update()
    })
  }

  if (options.enableSidebar) {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.sidebar-item'))
    const setActiveButton = (active: HTMLButtonElement): void => {
      for (const btn of buttons) btn.classList.toggle('is-active', btn === active)
    }
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const view = button.dataset.filterView
        activePack = 'all'
        if (view === 'pinned' || view === 'recent') {
          activeView = view
          activeCategory = ''
        } else {
          activeView = 'all'
          activeCategory = (button.dataset.filterCategory ?? '') as Category | ''
        }
        setActiveButton(button)
        update()
      })
    }
  }

  input.addEventListener('input', update)
  window.addEventListener('without:pins-changed', () => {
    syncSidebarBadges()
    update()
  })
  update()
}

function bindTilePins(container: HTMLElement, onChanged: () => void): void {
  const validIds = routes.map((entry) => entry.id)
  for (const button of container.querySelectorAll<HTMLButtonElement>('[data-pin-tool]')) {
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const id = button.dataset.pinTool
      if (!id) return
      togglePinnedToolId(id, validIds)
      onChanged()
    })
  }
}

function renderCatalogResults(
  matches: ToolRoute[],
  options: { query: string; showRecent: boolean; activeView: 'all' | 'pinned' | 'recent' },
): string {
  const english = locale === 'en'
  const hasQuery = options.query.length > 0

  if (options.activeView === 'pinned') {
    if (!matches.length) {
      return `<p class="catalog-empty" role="status">${english ? 'No pinned tools yet. Click the ★ icon on any tool to pin it here.' : 'Noch keine Favoriten angeheftet. Klicke auf das ★-Symbol an einem Werkzeug.'}</p>`
    }
    return `<section class="catalog-section"><h2 class="cat">${english ? 'Pinned tools' : 'Angeheftete Favoriten'}</h2><div class="grid">${matches.map(renderTileWithPin).join('')}</div></section>`
  }

  if (options.activeView === 'recent') {
    if (!matches.length) {
      return `<p class="catalog-empty" role="status">${english ? 'No recently used tools yet.' : 'Noch keine zuletzt genutzten Werkzeuge.'}</p>`
    }
    return `<section class="catalog-section"><h2 class="cat">${english ? 'Recently used' : 'Zuletzt genutzt'}</h2><div class="grid">${matches.map(renderTileWithPin).join('')}</div></section>`
  }

  const pinned = hasQuery || !options.showRecent ? [] : pinnedRoutes()
  const pinnedMarkup = pinned.length > 0
    ? `<section class="catalog-section pinned-tools" aria-labelledby="pinned-tools-title"><h2 class="cat" id="pinned-tools-title">${english ? 'Pinned favorites' : 'Angeheftete Favoriten'}</h2><div class="grid">${pinned.map(renderTileWithPin).join('')}</div></section>`
    : ''

  const recent = hasQuery || !options.showRecent ? [] : recentRoutes()
  const recentMarkup = recent.length > 0
    ? `<section class="catalog-section recent-tools" aria-labelledby="recent-tools-title"><h2 class="cat" id="recent-tools-title">${english ? 'Recently used' : 'Zuletzt genutzt'}</h2><div class="grid">${recent.map(renderTileWithPin).join('')}</div></section>`
    : ''

  const sections = categoriesByLocale[locale].map((category) => {
    const categoryEntries = matches.filter((entry) => entry.category === category)
    if (categoryEntries.length === 0) return ''
    return `<section class="catalog-section" data-category-section="${escapeHtml(category)}"><h2 class="cat">${escapeHtml(category)} <span class="cat-count">${categoryEntries.length}</span></h2><div class="grid">${categoryEntries.map(renderTileWithPin).join('')}</div></section>`
  }).join('')

  if (!sections) {
    return `<p class="catalog-empty" role="status">${english ? 'No matching tool.' : 'Kein passendes Werkzeug.'}</p>`
  }
  return pinnedMarkup + recentMarkup + sections
}

function pinnedRoutes(): ToolRoute[] {
  const validIds = routes.map(({ id }) => id)
  return readPinnedToolIds(validIds)
    .map((id) => routes.find((entry) => entry.id === id && entry.status === 'ready'))
    .filter((entry): entry is ToolRoute => Boolean(entry))
}

function recentRoutes(): ToolRoute[] {
  const ids = readRecentToolIds()
  return ids
    .map((id) => routes.find((entry) => entry.id === id && entry.status === 'ready'))
    .filter((entry): entry is ToolRoute => Boolean(entry))
}

function readRecentToolIds(): string[] {
  try {
    const stored = JSON.parse(window.localStorage.getItem(recentStorageKey) ?? '[]') as unknown
    return validateRecentToolIds(stored, routes.map(({ id }) => id), recentToolLimit)
  } catch {
    return []
  }
}

function rememberRecentTool(id: string): void {
  try {
    const recent = addRecentToolId(readRecentToolIds(), id, routes.map((entry) => entry.id), recentToolLimit)
    window.localStorage.setItem(recentStorageKey, JSON.stringify(recent))
  } catch {
    // Private browsing or a restrictive browser may disable localStorage.
  }
}

function renderTileWithPin(entry: ToolRoute): string {
  const english = locale === 'en'
  const pinned = isToolPinned(entry.id)
  const pinLabel = pinned
    ? (english ? `Unpin ${entry.label}` : `${entry.label} lösen`)
    : (english ? `Pin ${entry.label}` : `${entry.label} anheften`)
  return `<div class="tile-wrap">${renderTile(entry)}<button type="button" class="tile-pin${pinned ? ' is-pinned' : ''}" data-pin-tool="${escapeHtml(entry.id)}" aria-label="${escapeHtml(pinLabel)}" aria-pressed="${pinned}">★</button></div>`
}

function renderTile(entry: ToolRoute): string {
  const english = locale === 'en'
  const content = `${icon(entry.id)}<span class="tl">${escapeHtml(entry.label)}</span>${entry.sublabel ? `<span class="tile-sub">${escapeHtml(entry.sublabel)}</span>` : ''}${entry.status === 'soon' ? `<span class="tag">${english ? 'Soon' : 'Bald'}</span>` : ''}`
  const soon = entry.status === 'soon' ? ' soon' : ''
  const label = entry.status === 'soon' ? `${entry.label} — ${english ? 'coming soon' : 'bald verfügbar'}` : entry.label
  return `<a class="tile${soon}" href="${escapeHtml(entry.path)}" aria-label="${escapeHtml(label)}">${content}</a>`
}

async function renderTool(entry: ToolRoute, paths: PagePaths): Promise<void> {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  const pinned = isToolPinned(entry.id)
  setTrustedMarkup(app, `
    <div class="wrap">
      ${header(paths)}
      <main class="tool-view">
        <div class="narrow">
          <div class="topbar">
            <a class="back" href="${home}">${backIcon}${english ? 'All tools' : 'Alle Werkzeuge'}</a>
            <div class="topbar-actions">
              <button type="button" class="btn ghost small" id="tool-copy-link">${english ? 'Copy link' : 'Link kopieren'}</button>
              <button type="button" class="btn ghost small" id="tool-pin-btn" aria-pressed="${pinned}">${pinned ? (english ? 'Pinned ★' : 'Angeheftet ★') : (english ? 'Pin ☆' : 'Merken ☆')}</button>
            </div>
          </div>
          <h1 class="tool-title">${escapeHtml(entry.label)}</h1>
          <p class="note">${escapeHtml(entry.note)}</p>
          <p class="pending-drop-banner" id="pending-drop-banner" role="status" hidden></p>
          <p class="status agent-processing-status" id="${entry.id}-processing-status" data-agent-status data-state="ready" role="status" aria-live="polite">${agentStatusText('ready', locale)}</p>
          <div id="tool-root"><p class="status" role="status">${english ? 'Loading tool …' : 'Werkzeug wird geladen …'}</p></div>
          <div id="result-support" hidden></div>
          <div class="local-line">${localIcon}${english ? 'Processing runs on your device.' : 'Verarbeitung läuft auf deinem Gerät.'}</div>
          ${isB2BHighIntentTool(entry.id) ? renderB2BToolCallout(locale) : ''}
          <p class="offline-status" id="offline-status" role="status"></p>
          ${renderFaq(entry.faq)}
        </div>
      </main>
      ${footer(paths)}
    </div>
  `)

  initialiseHeaderControls()
  initialiseToolTopbarActions(entry)

  const root = document.querySelector<HTMLElement>('#tool-root')
  const support = document.querySelector<HTMLElement>('#result-support')
  const banner = document.querySelector<HTMLElement>('#pending-drop-banner')
  if (!root || !support) return
  try {
    const params = parseRouteToolParameters(entry.id, entry.params, new URLSearchParams(window.location.search))
    const tool = await loadTool(entry.id, entry.status)
    root.replaceChildren()
    const disposeTool = await tool.mount({ root, route: entry, locale, params })
    applyToolParameters(root, entry.params, params)
    const pending = await consumePendingDrop(entry.id)
    let pendingBannerUrl: string | null = null
    if (pending) {
      const injected = await injectPendingDrop(root, pending)
      if (banner && (injected.injectedFiles > 0 || injected.injectedText)) {
        const message = injected.injectedFiles > 0
          ? (english
              ? `Loaded ${injected.label} automatically from Drop Anything.`
              : `${injected.label} automatisch aus Drop Anything geladen.`)
          : (english
              ? 'Loaded pasted text automatically from Drop Anything.'
              : 'Eingefügten Text automatisch aus Drop Anything geladen.')
        const labelEl = document.createElement('span')
        labelEl.textContent = message
        if (injected.injectedFiles > 0 && pending.files[0]) {
          pendingBannerUrl = URL.createObjectURL(pending.files[0])
          const dlLink = document.createElement('a')
          dlLink.className = 'btn ghost small'
          dlLink.download = sanitizeDownloadFilename(pending.files[0].name || 'file')
          dlLink.href = pendingBannerUrl
          dlLink.textContent = english ? 'Download file' : 'Datei speichern'
          banner.replaceChildren(labelEl, dlLink)
        } else {
          banner.replaceChildren(labelEl)
        }
        banner.hidden = false
      }
    }
    const disposeControls = observeAgentControls(root, entry, locale)
    const disposeStatus = observeAgentStatus(root)
    if (entry.status === 'ready') rememberRecentTool(entry.id)
    const disposeSupport = observeResultScreens(root, support, locale, entry)
    const toolChain = attachToolChainBar(root, entry.id, locale, routes)
    const viralShareHost = document.createElement('div')
    viralShareHost.className = 'viral-share-slot'
    support.insertAdjacentElement('afterend', viralShareHost)
    const viralShare = attachViralShareBar(viralShareHost, entry, locale)
    window.addEventListener('pagehide', () => {
      if (pendingBannerUrl) {
        URL.revokeObjectURL(pendingBannerUrl)
        pendingBannerUrl = null
      }
      viralShare.dispose()
      viralShareHost.remove()
      toolChain.dispose()
      disposeSupport()
      disposeControls()
      disposeStatus()
      if (typeof disposeTool === 'function') disposeTool()
    }, { once: true })
    if (import.meta.env.PROD && entry.status === 'ready') void prepareOffline(entry, params)
  } catch (error) {
    const message = error instanceof Error ? error.message : english ? 'Unknown error.' : 'Unbekannter Fehler.'
    setAgentStatus(root, 'error', message)
    setTrustedMarkup(root, `<p class="status error" role="alert">${english ? 'The tool could not be loaded' : 'Werkzeug konnte nicht geladen werden'}: ${escapeHtml(message)}</p>`)
  }
}

function initialiseToolTopbarActions(entry: ToolRoute): void {
  const english = locale === 'en'
  const copyBtn = document.querySelector<HTMLButtonElement>('#tool-copy-link')
  const pinBtn = document.querySelector<HTMLButtonElement>('#tool-pin-btn')

  if (copyBtn) {
    let timer: number | undefined
    copyBtn.addEventListener('click', () => {
      void copyCurrentToolLink().then((ok) => {
        if (!ok) return
        copyBtn.textContent = english ? 'Copied!' : 'Kopiert!'
        window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          copyBtn.textContent = english ? 'Copy link' : 'Link kopieren'
        }, 2_000)
      })
    })
  }

  if (pinBtn) {
    const sync = (): void => {
      const pinned = isToolPinned(entry.id)
      pinBtn.setAttribute('aria-pressed', String(pinned))
      pinBtn.textContent = pinned
        ? (english ? 'Pinned ★' : 'Angeheftet ★')
        : (english ? 'Pin ☆' : 'Merken ☆')
    }
    pinBtn.addEventListener('click', () => {
      togglePinnedToolId(entry.id, routes.map((r) => r.id))
      sync()
    })
    window.addEventListener('without:pins-changed', sync)
  }
}

async function prepareOffline(entry: ToolRoute, params: Readonly<Record<string, unknown>>): Promise<void> {
  const english = locale === 'en'
  const status = document.querySelector<HTMLElement>('#offline-status')
  if (!status) return
  const defersRuntime = defersRuntimeAssetsUntilAction(entry.id)
  status.textContent = english ? 'Preparing offline files …' : 'Offline-Dateien werden vorbereitet …'
  try {
    const slug = entry.path.replace(/^\/+|\/+$/g, '')
    await prepareToolOffline(entry.id, slug, (done, total) => {
      status.textContent = done === total
        ? defersRuntime
          ? english
            ? 'Tool shell ready. The local model downloads only after you start.'
            : 'Werkzeugoberfläche bereit. Das lokale Modell wird erst nach dem Start geladen.'
          : english ? 'Ready offline.' : 'Offline bereit.'
        : english ? `Offline files ${done} of ${total} …` : `Offline-Dateien ${done} von ${total} …`
    }, params, { includeRuntimeAssets: !defersRuntime })
  } catch {
    status.textContent = navigator.onLine
      ? english ? 'Offline files could not yet be stored completely.' : 'Offline-Dateien konnten noch nicht vollständig gespeichert werden.'
      : english ? 'Offline files are still missing. Open this tool once while online.' : 'Offline-Dateien fehlen noch. Dieses Werkzeug einmal online öffnen.'
  }
}

function renderFaq(items: FaqItem[]): string {
  const title = locale === 'en' ? 'Frequently asked questions' : 'Häufige Fragen'
  return `
    <section class="faq" aria-labelledby="faq-title">
      <h2 id="faq-title">${title}</h2>
      ${items.map((item) => `<details><summary>${escapeHtml(item.q)}</summary><p>${escapeHtml(item.a)}</p></details>`).join('')}
    </section>
  `
}

function renderLegal(kind: 'imprint' | 'privacy'): void {
  const english = locale === 'en'
  const privacy = kind === 'privacy'
  const adsEnabled = Boolean(import.meta.env.VITE_EA_PUBLISHER?.trim())
  const paths = privacy ? privacyPaths() : imprintPaths()
  const title = privacy ? (english ? 'Privacy' : 'Datenschutz') : (english ? 'Imprint' : 'Impressum')
  const meta = privacy
    ? english
      ? `How WITHOUT. processes files locally without cookies or usage analytics${adsEnabled ? ' and how result-only EthicalAds requests are configured' : ''}.`
      : adsEnabled
        ? 'Wie WITHOUT. Dateien lokal ohne Cookies oder Nutzungsanalyse verarbeitet und wie EthicalAds-Anfragen nach Ergebnissen konfiguriert werden.'
        : 'Wie WITHOUT. Dateien lokal ohne Cookies oder Nutzungsanalyse verarbeitet.'
    : english
      ? 'Provider identification and contact details for WITHOUT.'
      : 'Anbieterkennzeichnung und Kontaktangaben von WITHOUT.'
  setMetadata(`${title} | WITHOUT.`, meta, paths)

  const note = privacy
    ? english
      ? 'User files are processed only on this device. No cookies or usage analytics are used.'
      : 'Nutzdateien werden nur auf diesem Gerät verarbeitet. Es werden keine Cookies oder Nutzungsanalysen eingesetzt.'
    : english
      ? 'Information pursuant to section 5 of the German Digital Services Act (DDG).'
      : 'Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG).'
  const home = english ? '/' : '/de/'
  setTrustedMarkup(app, `
    <div class="wrap">
      ${header(paths)}
      <main class="tool-view"><div class="narrow">
        <div class="topbar"><a class="back" href="${home}">${backIcon}${english ? 'Back' : 'Zurück'}</a></div>
        <h1 class="tool-title">${title}</h1>
        <p class="note">${note}</p>
        ${privacy ? renderPrivacyDetails() : renderImprintDetails()}
      </div></main>
      ${footer(paths)}
    </div>
  `)
  initialiseHeaderControls()
}

function renderImprintDetails(): string {
  const english = locale === 'en'
  const legal = siteConfig.legal
  const country = english ? 'Germany' : 'Deutschland'
  const emailVal = legal.email.trim()
  const emailMarkup = emailVal && !/^\[\[[^\]]+\]\]$/.test(emailVal) && emailVal.includes('@')
    ? `<a href="mailto:${escapeHtml(emailVal)}">${escapeHtml(emailVal)}</a>`
    : escapeHtml(legal.email)
  return `
    <div class="legal-placeholder imprint-details" data-legal-complete="${legalComplete()}">
      ${legalConstructionNotice()}
      <section>
        <h2>${english ? 'Information pursuant to section 5 DDG' : 'Angaben gemäß § 5 DDG'}</h2>
        <address>
          <strong>${escapeHtml(legal.name)}</strong><br>
          ${escapeHtml(legal.street)}<br>
          ${escapeHtml(legal.zip_city)}<br>
          ${country}
        </address>
      </section>
      <section>
        <h2>${english ? 'Contact' : 'Kontakt'}</h2>
        <p>${english ? 'Email' : 'E-Mail'}: ${emailMarkup}${legal.phone.trim() ? `<br>${english ? 'Phone' : 'Telefon'}: ${escapeHtml(legal.phone.trim())}` : ''}</p>
      </section>
      <section>
        <h2>${english ? 'Editorial responsibility (§ 18(2) MStV)' : 'Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV'}</h2>
        <address>
          ${escapeHtml(legal.name)}<br>
          ${escapeHtml(legal.street)}<br>
          ${escapeHtml(legal.zip_city)}
        </address>
      </section>
      <section>
        <h2>${english ? 'Consumer dispute resolution (§ 36 VSBG)' : 'Verbraucherstreitbeilegung (§ 36 VSBG)'}</h2>
        <p>${english
          ? 'We are neither willing nor obliged to participate in dispute resolution proceedings before a consumer arbitration board.'
          : 'Wir sind nicht bereit oder verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.'}</p>
      </section>
    </div>
  `
}

function renderPrivacyDetails(): string {
  const english = locale === 'en'
  const adsEnabled = Boolean(import.meta.env.VITE_EA_PUBLISHER?.trim())
  const ethicalAdsPrivacy = 'https://www.ethicalads.io/privacy-policy/'
  return `
    <div class="legal-placeholder privacy-details">
      ${legalConstructionNotice()}
      ${renderControllerDetails()}
      <section>
        <h2>${english ? 'Local file processing & browser storage' : 'Lokale Dateiverarbeitung & lokaler Browserspeicher'}</h2>
        <p>${english
          ? 'Selected files are processed on this device and are not uploaded. File names, document text, OCR results and form contents are not used as advertising keywords. Purely local interface preferences (such as light/dark theme, pinned tools and temporary drag-and-drop handoff buffers) are stored only inside your own browser (localStorage / IndexedDB) pursuant to section 25(2) no. 2 TDDDG and never transmitted to a server.'
          : 'Ausgewählte Dateien werden auf diesem Gerät verarbeitet und nicht hochgeladen. Dateinamen, Dokumenttexte, OCR-Ergebnisse und Formularinhalte werden nicht als Werbe-Keywords verwendet. Rein lokale Oberflächeneinstellungen (wie Hell-/Dunkel-Design, angeheftete Werkzeuge und kurzzeitige Datei-Übergabepuffer zwischen Werkzeugen) verbleiben ausschließlich in deinem eigenen Browser (localStorage / IndexedDB, § 25 Abs. 2 Nr. 2 TDDDG) und werden nie an einen Server übertragen.'}</p>
      </section>
      <section>
        <h2>${english ? 'Hosting & IT security (Frankfurt, EU)' : 'Hosting & IT-Sicherheit (Rechenzentrum Frankfurt am Main)'}</h2>
        <p>${english
          ? 'Static web assets are served via Google Cloud EMEA Limited (Frankfurt am Main, Germany — europe-west3). For normal page requests (HTTP 2xx/3xx), full visitor IP addresses are not stored; the last IPv4 octet (or IPv6 host portion) is masked immediately in memory. Exclusively for malformed or abusive requests (HTTP 4xx/5xx, such as automated vulnerability scans), the connecting IP address is processed for at most 24 hours by Fail2ban to detect and block attacks (legal basis: Art. 6(1)(f) GDPR — legitimate interest in service security and availability).'
          : 'Die Auslieferung der statischen Webseiten erfolgt über Google Cloud EMEA Limited im Rechenzentrum Frankfurt am Main (Deutschland, Region europe-west3). Bei regulären Seitenaufrufen (HTTP 2xx/3xx) werden keine vollständigen IP-Adressen gespeichert; das letzte IPv4-Oktett (bzw. das IPv6-Suffix) wird unmittelbar anonymisiert. Ausschließlich bei fehlerhaften oder missbräuchlichen Zugriffen (HTTP 4xx/5xx, etwa automatisierten Schwachstellen-Scans) wird die IP-Adresse für maximal 24 Stunden durch Fail2ban zur Angriffserkennung und Sperrung verarbeitet und danach automatisch gelöscht (Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO — berechtigtes Interesse an der Sicherheit und Verfügbarkeit des Dienstes).'}</p>
      </section>
      <section>
        <h2>${english ? 'Statistics' : 'Statistik'}</h2>
        <p>${english
          ? 'The production pages do not load an analytics service and send no analytics event after a tool is used. No cookies, tracking pixels or device fingerprints are set.'
          : 'Die Produktionsseiten laden keinen Analysedienst und senden nach der Nutzung eines Werkzeugs kein Analytics-Ereignis. Es werden keine Cookies, Tracking-Pixel oder Geräte-Fingerprints eingesetzt.'}</p>
      </section>
      <section>
        <h2>${english ? 'Contact & external links' : 'Kontaktaufnahme & externe Links'}</h2>
        <p>${english
          ? 'If you contact us by email, your message and sender details are processed solely to handle your inquiry (Art. 6(1)(b) and (f) GDPR) and deleted once no longer required. External support links (such as PayPal) open only when actively clicked by you.'
          : 'Wenn du uns per E-Mail kontaktierst, werden deine Angaben ausschließlich zur Bearbeitung deiner Anfrage verarbeitet (Art. 6 Abs. 1 lit. b bzw. lit. f DSGVO) und gelöscht, sobald keine gesetzlichen Aufbewahrungspflichten mehr bestehen. Externe Unterstützungs-Links (z. B. PayPal) werden erst aufgerufen, wenn du sie aktiv anklickst.'}</p>
      </section>
      <section>
        <h2>${english ? 'Your data protection rights (Art. 15–21, 77 GDPR)' : 'Deine Rechte als betroffene Person (Art. 15–21, 77 DSGVO)'}</h2>
        <p>${english
          ? 'Under the GDPR you have the right of access (Art. 15), rectification (Art. 16), erasure (Art. 17), restriction of processing (Art. 18), data portability (Art. 20) and objection (Art. 21), as well as the right to lodge a complaint with a supervisory authority (Art. 77 GDPR), in particular Der Landesbeauftragte für den Datenschutz und die Informationsfreiheit Baden-Württemberg (LfDI BW), Lautenschlagerstraße 20, 70173 Stuttgart, Germany.'
          : 'Du hast nach der DSGVO jederzeit das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) sowie Widerspruch gegen Verarbeitungen nach Art. 6 Abs. 1 lit. f DSGVO (Art. 21). Zudem besteht ein Beschwerderecht bei einer Datenschutz-Aufsichtsbehörde (Art. 77 DSGVO), zuständig ist insbesondere Der Landesbeauftragte für den Datenschutz und die Informationsfreiheit Baden-Württemberg (LfDI BW), Lautenschlagerstraße 20, 70173 Stuttgart.'}</p>
      </section>
      ${adsEnabled ? `<section>
        <h2>${english ? 'Advertising' : 'Werbung'}</h2>
        <p>${english
          ? 'After a result appears, EthicalAds receives a contextual, cookieless ad request.'
          : 'Nachdem ein Ergebnis erscheint, erhält EthicalAds eine kontextbezogene, cookielose Werbeanfrage.'}</p>
        <p><a href="${ethicalAdsPrivacy}" target="_blank" rel="noopener noreferrer">${english ? 'EthicalAds privacy policy' : 'Datenschutzerklärung von EthicalAds'}</a></p>
      </section>` : ''}
    </div>
  `
}

function renderPricing(): void {
  const english = locale === 'en'
  const paths = pricingPaths()
  const pricingPath = paths[locale]
  const home = english ? '/' : '/de/'
  const imprint = english ? '/en/imprint/' : '/impressum/'
  const title = english ? 'Pricing & Self-Hosting | WITHOUT.' : 'Preise & Self-Hosting | WITHOUT.'
  const meta = english
    ? 'Free web toolbox, one-time native iOS app, turnkey self-hosted Docker compliance package and static zero-cookie sponsorships.'
    : 'Kostenlose Web-Werkzeuge, native iOS-App als Einmalkauf, Self-Hosted-Docker-Paket für Teams sowie statische Sponsorenplätze.'
  setMetadata(title, meta, paths)
  const support = donationHref(locale)
  const contactHref = contactEmailHref(english ? 'WITHOUT. License / Sponsorship' : 'WITHOUT. Lizenz / Sponsoring', imprint)
  const b2bActionHref = (typeof siteConfig.b2bInquiryUrl === 'string' && siteConfig.b2bInquiryUrl.trim()) || contactHref
  const sponsorActionHref = (typeof siteConfig.sponsorBookingUrl === 'string' && siteConfig.sponsorBookingUrl.trim()) || contactHref

  setTrustedMarkup(app, `
    <div class="wrap">
      ${header(paths)}
      <main class="tool-view pricing-page">
        <div class="topbar"><a class="back" href="${home}">${backIcon}${english ? 'Back' : 'Zurück'}</a></div>
        <div class="pricing-hero">
          <span class="eyebrow">${english ? 'Simple & transparent' : 'Klar & transparent'}</span>
          <h1 class="tool-title">${english ? 'Pricing & Deployment' : 'Preise & Einsatz'}</h1>
          <p class="pricing-lead"><a href="${pricingPath}">${escapeHtml(siteConfig.license[locale])}</a></p>
        </div>

        <section class="pricing-grid" aria-label="${english ? 'Editions' : 'Editionen'}">
          <article class="pricing-tier">
            <span class="tier-badge">${english ? 'Browser' : 'Browser'}</span>
            <h2>${english ? 'Web Toolbox' : 'Web-Werkzeuge'}</h2>
            <div class="tier-price"><strong>${english ? '$0 / €0' : '0 €'}</strong><span>${english ? 'Free forever' : 'Dauerhaft kostenfrei'}</span></div>
            <p class="tier-desc">${english
              ? `All ${routes.length} browser tools for personal & everyday work directly on your device.`
              : `Alle ${routes.length} Browser-Werkzeuge für persönliche & tägliche Aufgaben direkt auf deinem Gerät.`}</p>
            <ul class="tier-list">
              <li>${english ? `${routes.length} local PDF, image, video, audio, dev & data tools` : `${routes.length} lokale PDF-, Bild-, Video-, Audio-, Dev- & Daten-Tools`}</li>
              <li>${english ? 'No login, no cookies, 0 KB uploaded' : 'Kein Konto, keine Cookies, 0 KB Upload'}</li>
              <li>${english ? 'Works offline as an installable PWA' : 'Offline nutzbar als installierbare PWA'}</li>
              <li>${english ? 'Universal Drop Anything instant router' : 'Universeller Drop-Anything-Sofortrouter'}</li>
            </ul>
            <a class="btn ghost tier-cta" href="${home}">${english ? 'Open web tools' : 'Werkzeuge öffnen'}</a>
          </article>

          <article class="pricing-tier" id="ios">
            <span class="tier-badge">${english ? 'Native App' : 'Native App'}</span>
            <h2>${english ? 'WITHOUT. for iOS' : 'WITHOUT. für iOS'}</h2>
            <div class="tier-price"><strong>${english ? 'One-time' : 'Einmalkauf'}</strong><span>${english ? 'No subscription' : 'Kein Abo'}</span></div>
            <p class="tier-desc">${english
              ? 'Native offline Swift toolbox built for iPhone & iPad with full Apple ecosystem integration.'
              : 'Native Offline-Swift-App für iPhone & iPad mit voller Integration ins Apple-System.'}</p>
            <ul class="tier-list">
              <li>${english ? '58+ native offline tools on device' : '58+ native Offline-Werkzeuge auf dem Gerät'}</li>
              <li>${english ? 'Apple Vision Neural Engine background removal' : 'Apple-Vision-Freistellung über Neural Engine'}</li>
              <li>${english ? 'iOS Share Sheet & Apple Shortcuts actions' : 'iOS-Teilen-Menü & Apple-Kurzbefehle'}</li>
              <li>${english ? 'Works in Airplane Mode from day one' : 'Vom ersten Tag an im Flugmodus nutzbar'}</li>
            </ul>
            <a class="btn ghost tier-cta" href="${escapeHtml(contactHref)}">${english ? 'Join iOS launch waitlist' : 'Auf iOS-Warteliste setzen'}</a>
          </article>

          <article class="pricing-tier pricing-tier--featured" id="enterprise">
            <span class="tier-badge tier-badge--accent">${english ? 'Teams & Compliance' : 'Teams & Compliance'}</span>
            <h2>${english ? 'Self-Hosted License' : 'Self-Hosted-Lizenz'}</h2>
            <div class="tier-price"><strong>${english ? '€490' : '490 €'}</strong><span>${english ? 'per year / org' : 'pro Jahr / Organisation'}</span></div>
            <p class="tier-desc">${english
              ? 'Deploy WITHOUT. inside your own intranet for law firms, agencies, schools & regulated teams.'
              : 'Betreibe WITHOUT. im eigenen Intranet — für Kanzleien, Agenturen, Schulen & regulierte Teams.'}</p>
            <ul class="tier-list">
              <li>${english ? 'Turnkey Docker image & static dist/ bundle' : 'Fertiges Docker-Paket & statisches dist/-Bundle'}</li>
              <li>${english ? '0 external requests — air-gapped & GDPR/DSGVO ready' : '0 externe Anfragen — Air-Gapped & DSGVO-konform'}</li>
              <li>${english ? 'Hardened strict CSP & immutable asset nginx config' : 'Gehärtete CSP & Immutable-Cache-Nginx-Konfiguration'}</li>
              <li>${english ? 'Optional white-label branding & email support' : 'Optionales White-Label-Branding & E-Mail-Support'}</li>
            </ul>
            <a class="btn tier-cta" href="${escapeHtml(b2bActionHref)}"${externalAttributes(b2bActionHref)}>${english ? 'Request team license' : 'Team-Lizenz anfragen'}</a>
          </article>
        </section>

        <section class="pricing-panel" id="self-host">
          <h2>${english ? 'Self-Host in 60 seconds' : 'Self-Hosting in 60 Sekunden'}</h2>
          <p>${english
            ? 'The repository ships with a multi-stage Dockerfile, hardened nginx.conf (exact strict CSP & MIME types) and docker-compose.yml ready for your intranet.'
            : 'Das Repository enthält ein Multi-Stage-Dockerfile, eine gehärtete nginx.conf (strenge CSP & MIME-Typen) und eine docker-compose.yml für dein Intranet.'}</p>
          <pre class="code-snippet"><code>docker compose up -d --build
# Serving all ${routes.length} local tools on http://localhost:8080</code></pre>
        </section>

        <section class="pricing-panel" id="sponsor">
          <h2>${english ? 'Static Native Sponsorships' : 'Statische Sponsorenplätze'}</h2>
          <p>${english
            ? 'Reach privacy-conscious developers, designers and operations teams without cookies, external scripts or ad networks. 100% static local SVG, 0% adblock loss.'
            : 'Erreiche datenschutzbewusste Entwickler, Designer und Teams ohne Cookies, externe Skripte oder Werbenetzwerke. 100 % statisches lokales SVG, 0 % Adblock-Verlust.'}</p>
          <ul class="tier-list">
            <li><strong>${english ? 'Founding Sidebar Slot (€99/mo)' : 'Founding-Sidebar-Platz (99 €/Monat)'}</strong> — ${english ? 'Homepage right-rail static SVG card, 0% adblock loss' : 'Statische SVG-Karte in der Startseiten-Spalte, 0 % Adblock-Verlust'}</li>
            <li><strong>${english ? 'Featured Ecosystem Slot (€249/mo)' : 'Featured-Ökosystem-Platz (249 €/Monat)'}</strong> — ${english ? 'Top sidebar placement + post-result static card across tools' : 'Top-Platzierung in der Sidebar + statische Karte nach Tool-Ergebnissen'}</li>
          </ul>
          <a class="btn ghost" href="${escapeHtml(sponsorActionHref)}"${externalAttributes(sponsorActionHref)}>${english ? 'Reserve a sponsor slot' : 'Sponsorenplatz anfragen'}</a>
        </section>

        <section class="pricing-panel" id="${english ? 'support' : 'unterstuetzen'}">
          <h2>${english ? 'Voluntary Support' : 'Freiwillige Unterstützung'}</h2>
          <p>${english
            ? 'Voluntary contributions help cover hosting, browser testing and maintenance; they never gate or unlock tool features.'
            : 'Freiwillige Beiträge helfen bei Hosting, Browser-Tests und Pflege; sie sperren oder entsperren keine Funktionen.'}</p>
          <a class="btn ghost" href="${escapeHtml(support)}"${externalAttributes(support)}>${english ? 'Buy me a coffee' : 'Projekt unterstützen'}</a>
        </section>
      </main>
      ${footer(paths)}
    </div>
  `)
  initialiseHeaderControls()
}

function contactEmailHref(subject: string, fallbackPath: string): string {
  const email = typeof siteConfig.legal.email === 'string' ? siteConfig.legal.email.trim() : ''
  if (email && !/^\[\[[^\]]+\]\]$/.test(email) && email.includes('@')) {
    return `mailto:${email}?subject=${encodeURIComponent(subject)}`
  }
  return fallbackPath
}

function legalComplete(): boolean {
  const required = ['name', 'street', 'zip_city', 'email'] as const
  const requiredOk = required.every((field) => {
    const value = siteConfig.legal[field]
    const trimmed = typeof value === 'string' ? value.trim() : ''
    return trimmed !== '' && !/^\[\[[^\]]+\]\]$/.test(trimmed)
  })
  if (!requiredOk) return false
  const phone = typeof siteConfig.legal.phone === 'string' ? siteConfig.legal.phone.trim() : ''
  return !/^\[\[[^\]]+\]\]$/.test(phone)
}

function renderControllerDetails(): string {
  const english = locale === 'en'
  const legal = siteConfig.legal
  const emailVal = legal.email.trim()
  const emailMarkup = emailVal && !/^\[\[[^\]]+\]\]$/.test(emailVal) && emailVal.includes('@')
    ? `<a href="mailto:${escapeHtml(emailVal)}">${escapeHtml(emailVal)}</a>`
    : escapeHtml(legal.email)
  const phoneVal = legal.phone.trim()
  const phoneLine = phoneVal ? `<br>${english ? 'Phone' : 'Telefon'}: ${escapeHtml(phoneVal)}` : ''
  return `<section class="legal-controller"><h2>${english ? 'Controller' : 'Verantwortlicher'}</h2><address><strong>${escapeHtml(legal.name)}</strong><br>${escapeHtml(legal.street)}<br>${escapeHtml(legal.zip_city)}</address><p>${english ? 'Email' : 'E-Mail'}: ${emailMarkup}${phoneLine}</p></section>`
}

function legalConstructionNotice(): string {
  if (legalComplete()) return ''
  return `<p class="legal-construction" role="status">${locale === 'en' ? 'Page under construction.' : 'Seite im Aufbau.'}</p>`
}

function footerPrivacy(): string {
  const adsEnabled = Boolean(import.meta.env.VITE_EA_PUBLISHER?.trim())
  if (adsEnabled) return locale === 'en'
    ? 'No uploads. No accounts. No cookies. Ads are contextual and do not profile you. No usage analytics.'
    : 'Keine Uploads. Keine Konten. Keine Cookies. Werbung ist kontextbezogen und profiliert dich nicht. Keine Nutzungsanalyse.'
  return locale === 'en'
    ? 'No uploads. No accounts. No cookies. No usage analytics.'
    : 'Keine Uploads. Keine Konten. Keine Cookies. Keine Nutzungsanalyse.'
}

function renderNotFound(): void {
  const english = locale === 'en'
  const paths = homePaths()
  setMetadata(english ? 'Page not found | WITHOUT.' : 'Seite nicht gefunden | WITHOUT.', english ? 'The requested page was not found.' : 'Die angeforderte Seite wurde nicht gefunden.', paths)
  const home = english ? '/' : '/de/'
  setTrustedMarkup(app, `
    <div class="wrap">${header(paths)}<main class="tool-view"><div class="narrow"><h1 class="tool-title">${english ? 'Not found.' : 'Nicht gefunden.'}</h1><p class="note">${english ? 'This page does not exist.' : 'Diese Seite gibt es nicht.'}</p><a class="btn" href="${home}">${english ? 'Go to home' : 'Zur Startseite'}</a></div></main>${footer(paths)}</div>
  `)
  initialiseHeaderControls()
}

function toolPaths(id: string): PagePaths {
  const de = routesByLocale.de.find((entry) => entry.id === id)
  const en = routesByLocale.en.find((entry) => entry.id === id)
  if (!de || !en) throw new Error(`Localized route is missing: ${id}`)
  return { de: de.path, en: en.path }
}

function homePaths(): PagePaths {
  return { de: '/de/', en: '/' }
}

function imprintPaths(): PagePaths {
  return { de: '/impressum/', en: '/en/imprint/' }
}

function privacyPaths(): PagePaths {
  return { de: '/datenschutz/', en: '/en/privacy/' }
}

function pricingPaths(): PagePaths {
  return { de: '/de/preise/', en: '/pricing/' }
}

function allToolsPaths(): PagePaths {
  return { de: '/de/alle-tools/', en: '/all-tools/' }
}

function aiLabelGuidePaths(): PagePaths {
  return { de: AI_LABEL_GUIDE_PATHS.de, en: AI_LABEL_GUIDE_PATHS.en }
}

function isLegalPath(value: string, language: Locale): boolean {
  return language === 'en' ? value === 'imprint' || value === 'privacy' : value === 'impressum' || value === 'datenschutz'
}

function legalKind(value: string, language: Locale): 'imprint' | 'privacy' {
  return language === 'en' ? (value === 'privacy' ? 'privacy' : 'imprint') : (value === 'datenschutz' ? 'privacy' : 'imprint')
}

function externalAttributes(value: string): string {
  try {
    const target = new URL(value, window.location.origin)
    return target.origin === window.location.origin ? '' : ' target="_blank" rel="noopener noreferrer"'
  } catch {
    return ''
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ?? character)
}

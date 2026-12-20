import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { renderWebCatalog } from './generate-catalog-assets.mjs'
import { readRouteManifest } from './route-manifest.mjs'
import { renderSitemap, sitemapBuildTimestamp, sitemapSiteUrl } from './sitemap.mjs'
import { legalComplete as hasCompleteLegalData, renderFooterProvider, renderLegalContact } from './legal-config.mjs'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))
const dist = join(projectRoot, 'dist')
const siteConfig = JSON.parse(await readFile(join(projectRoot, 'site.config.json'), 'utf8'))
const template = await readFile(join(dist, 'index.html'), 'utf8')
if (!template.includes('<div id="app"></div>')) {
  throw new Error('dist/index.html is not a fresh Vite shell. Run vite build before generating static pages.')
}
const routeManifest = await readRouteManifest()
const toolCatalog = routeManifest.filter((route) => route.kind === 'tool').map((route) => route.tool)
await writeFile(join(dist, 'tools.json'), renderWebCatalog(toolCatalog))
const routesByLocale = {
  de: toolCatalog.map((tool) => projectTool(tool, 'de')),
  en: toolCatalog.map((tool) => projectTool(tool, 'en')),
}
const aiLabelGuideMarkup = {
  de: await readFile(join(projectRoot, 'src', 'content', 'ai-label-guide.de.html'), 'utf8'),
  en: await readFile(join(projectRoot, 'src', 'content', 'ai-label-guide.en.html'), 'utf8'),
}
const aiWatermarkGuideMarkup = {
  de: await readFile(join(projectRoot, 'src', 'content', 'ai-watermark-guide.de.html'), 'utf8'),
  en: await readFile(join(projectRoot, 'src', 'content', 'ai-watermark-guide.en.html'), 'utf8'),
}

const RELATED_TOOL_CLUSTERS = {
  aiwatermark: ['unicodestrip', 'exif', 'pdfmetadata', 'promptmask', 'aichatexport', 'ki'],
  unicodestrip: ['aiwatermark', 'promptmask', 'localsummarize', 'wordcount', 'diff', 'envscan'],
  aichatexport: ['aiwatermark', 'promptmask', 'llmpack', 'localsummarize', 'pdfsplit', 'docconvert'],
  promptmask: ['aiwatermark', 'envscan', 'unicodestrip', 'llmpack', 'aichatexport', 'redact'],
  ki: ['aiwatermark', 'exif', 'exifview', 'wm', 'convert', 'idcopy'],
  exif: ['aiwatermark', 'exifview', 'pdfmetadata', 'convert', 'shrink', 'redact'],
  pdfmetadata: ['aiwatermark', 'redact', 'pdfcompress', 'merge', 'pdfsplit', 'pdfa'],
  docconvert: ['sheetconvert', 'mdpdf', 'pdfdocx', 'pdftext', 'merge', 'pdfcompress'],
  sheetconvert: ['tableconvert', 'tablemerge', 'csv', 'pdfxlsx', 'docconvert', 'jsonformat'],
  merge: ['pdfsplit', 'pdfcompress', 'pdfpages', 'img2pdf', 'pdfnumbers', 'pdfwatermark'],
  pdfsplit: ['merge', 'pdfextract', 'pdfcompress', 'aichatexport', 'pdftext', 'pdfpages'],
}
const siteUrl = sitemapSiteUrl()
const loadedEnv = loadEnv('production', projectRoot, 'VITE_')
const viteEnv = { ...loadedEnv, ...viteProcessEnv() }
const runtimeConfig = {
  donationUrl: viteEnv.VITE_DONATION_URL?.trim() || siteConfig.donationUrl,
  ethicalAds: Boolean(viteEnv.VITE_EA_PUBLISHER?.trim()),
}

const FEATURED_TOOL_IDS = ['aiwatermark', 'redact', 'idcopy', 'ocr', 'voice', 'upscale']
const FEATURED_COPY = {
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

const pagePairs = routeManifest.map(pagePair)

for (const pair of pagePairs) {
  for (const locale of ['de', 'en']) {
    const page = pair[locale]
    const path = pair.paths[locale]
    const html = renderHtmlDocument(page, locale, pair.paths, path)
    await writePage(path, html)
  }
}

await writeLegacyAliasPages()
await writeSitemap(routeManifest)

function renderHtmlDocument(page, locale, paths, currentPath, { noindex = false } = {}) {
  const content = renderPage(page, locale, paths)
  let html = applyMetadata(template, {
    locale,
    title: page.title,
    description: page.meta,
    currentPath,
    paths,
    socialImagePath: page.socialImagePath,
    socialImageAlt: page.socialImageAlt,
    ogType: page.ogType,
    datePublished: page.datePublished,
    dateModified: page.dateModified,
  }).replace('<div id="app"></div>', `<div id="app">${content}</div>`)
  if (page.kind === 'tool' && page.route.status === 'ready') html = insertToolStructuredData(html, page.tool, locale)
  if (page.kind === 'ai-watermark-guide') html = insertWatermarkGuideStructuredData(html, locale, paths)
  if (noindex || (page.kind === 'tool' && page.route.status === 'soon')) {
    html = setMeta(html, 'name', 'robots', 'noindex,follow')
  }
  return html
}

async function writeLegacyAliasPages() {
  const home = pagePairs.find((pair) => pair.paths.en === '/')
  const pricing = pagePairs.find((pair) => pair.paths.en === '/pricing/')
  const allTools = pagePairs.find((pair) => pair.paths.en === '/all-tools/')

  if (home) {
    await writePage('/en/', renderHtmlDocument(home.en, 'en', home.paths, home.paths.en, { noindex: true }))
  }
  if (pricing) {
    await writePage('/en/pricing/', renderHtmlDocument(pricing.en, 'en', pricing.paths, pricing.paths.en, { noindex: true }))
    await writePage('/preise/', renderHtmlDocument(pricing.de, 'de', pricing.paths, pricing.paths.de, { noindex: true }))
  }
  if (allTools) {
    await writePage('/en/all-tools/', renderHtmlDocument(allTools.en, 'en', allTools.paths, allTools.paths.en, { noindex: true }))
    await writePage('/alle-tools/', renderHtmlDocument(allTools.de, 'de', allTools.paths, allTools.paths.de, { noindex: true }))
  }
  await writeLegacyKiPage()
}

function allToolsPair(paths) {
  const count = toolCatalog.length
  return {
    paths,
    de: {
      kind: 'all-tools',
      title: 'Alle Werkzeuge | WITHOUT.',
      meta: `Alle ${count} lokalen Browser-Werkzeuge für Bilder, PDFs, Video, Audio, Daten und Alltagsdateien in einer Liste.`,
    },
    en: {
      kind: 'all-tools',
      title: 'All tools | WITHOUT.',
      meta: `All ${count} local browser tools for images, PDFs, video, audio, data and everyday files in one list.`,
    },
  }
}

function aiLabelGuidePair(paths) {
  return {
    paths,
    de: {
      kind: 'ai-label-guide',
      title: 'Muss ich KI-Bilder kennzeichnen? Selbsteinschätzung | WITHOUT.',
      meta: 'Drei Fragen zur Kennzeichnung von KI-Bildern nach Art. 50 KI-VO. Sofortige Selbsteinschätzung, Quellen und Übergabe an das lokale Werkzeug.',
      socialImagePath: '/og-ai-label-de.png',
      socialImageAlt: 'WITHOUT. Muss ich KI-Bilder kennzeichnen?',
      ogType: 'article',
      datePublished: '2026-08-08',
      dateModified: '2026-08-08',
    },
    en: {
      kind: 'ai-label-guide',
      title: 'Do I need to label AI images? Self-assessment | WITHOUT.',
      meta: 'Three questions about AI image disclosure under Article 50 of the EU AI Act, with an immediate self-assessment, official sources and a local tool.',
      socialImagePath: '/og-ai-label-en.png',
      socialImageAlt: 'WITHOUT. Do I need to label AI images?',
      ogType: 'article',
      datePublished: '2026-08-08',
      dateModified: '2026-08-08',
    },
  }
}

function aiWatermarkGuidePair(paths) {
  return {
    paths,
    de: {
      kind: 'ai-watermark-guide',
      title: 'Wie Claude- & KI-Wasserzeichen funktionieren (C2PA, SynthID, Unicode) | WITHOUT.',
      meta: 'Ehrliche Technik-Referenz: Wie Claude Text- und Bild-Wasserzeichen (C2PA in PNG/JPG/WebP/SVG/PDF, Token-Biasing, Unicode) nutzt — und was offline entfernbar ist.',
      ogType: 'article',
      datePublished: '2026-12-20',
      dateModified: '2026-12-20',
    },
    en: {
      kind: 'ai-watermark-guide',
      title: 'How Claude & AI Watermarks Work (C2PA, SynthID, Unicode) | WITHOUT.',
      meta: 'Plain-English technical guide to Claude & AI text watermarks, C2PA Content Credentials in PNG, JPG, WebP, SVG & PDF, and what can actually be stripped offline.',
      ogType: 'article',
      datePublished: '2026-12-20',
      dateModified: '2026-12-20',
    },
  }
}

function pagePair(route) {
  if (route.kind === 'home') return homePair(route.paths)
  if (route.kind === 'all-tools') return allToolsPair(route.paths)
  if (route.kind === 'ai-label-guide') return aiLabelGuidePair(route.paths)
  if (route.kind === 'ai-watermark-guide') return aiWatermarkGuidePair(route.paths)
  if (route.kind === 'tool') return toolPair(route.tool)
  if (route.kind === 'pricing') return pricingPair(route.paths)
  if (route.kind === 'privacy') return legalPair('privacy', route.paths)
  return legalPair('imprint', route.paths)
}

function homePair(paths) {
  const count = toolCatalog.length
  return {
    paths,
    de: {
      kind: 'home',
      title: `WITHOUT. — ${count} lokale Browser-Werkzeuge. 0 KB Upload.`,
      meta: `${count} lokale Browser-Werkzeuge für PDFs, Bilder, Dokumente, Video, Audio & KI-Datenschutz. 100 % kostenlos, kein Konto, 0 KB Upload, offline nutzbar.`,
    },
    en: {
      kind: 'home',
      title: `WITHOUT. — ${count} local browser tools. 0 KB uploaded.`,
      meta: `${count} local browser tools for PDFs, images, documents, video, audio & AI privacy. 100% free, no login, 0 KB uploaded, works offline.`,
    },
  }
}

function toolPair(tool) {
  const de = projectTool(tool, 'de')
  const en = projectTool(tool, 'en')
  return {
    paths: tool.route,
    de: { kind: 'tool', title: de.title, meta: de.meta, route: de, tool },
    en: { kind: 'tool', title: en.title, meta: en.meta, route: en, tool },
  }
}

function projectTool(tool, locale) {
  return {
    id: tool.id,
    path: tool.route[locale],
    category: categoryLabel(tool.category, locale),
    label: tool.name[locale],
    sublabel: tool.ui.sublabel?.[locale],
    title: tool.seo.title[locale],
    meta: tool.seo.description[locale],
    note: tool.ui.note[locale],
    status: tool.status,
    faq: tool.seo.faq[locale],
  }
}

function categoryLabel(category, locale) {
  const labels = {
    images: { de: 'Bilder', en: 'Images' },
    pdf: { de: 'PDF', en: 'PDF' },
    video_audio: { de: 'Video & Audio', en: 'Video & Audio' },
    data_office: { de: 'Daten & Büro', en: 'Data & Office' },
    everyday_tech: { de: 'Alltag & Technik', en: 'Everyday & Tech' },
  }
  return labels[category][locale]
}

function legalPair(type, paths) {
  const privacy = type === 'privacy'
  if (privacy) {
    return {
      paths,
      de: {
        kind: 'privacy',
        title: 'Datenschutz | WITHOUT.',
        meta: privacyCopy('de').meta,
        label: 'Datenschutz',
        note: privacyCopy('de').note,
      },
      en: {
        kind: 'privacy',
        title: 'Privacy | WITHOUT.',
        meta: privacyCopy('en').meta,
        label: 'Privacy',
        note: privacyCopy('en').note,
      },
    }
  }
  return {
    paths,
    de: {
      kind: 'legal',
      title: 'Impressum | WITHOUT.',
      meta: 'Anbieterkennzeichnung und Kontaktangaben von WITHOUT.',
      label: 'Impressum',
      note: 'Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG).',
    },
    en: {
      kind: 'legal',
      title: 'Imprint | WITHOUT.',
      meta: 'Provider identification and contact details for WITHOUT.',
      label: 'Imprint',
      note: 'Information pursuant to section 5 of the German Digital Services Act (DDG).',
    },
  }
}

function pricingPair(paths) {
  return {
    paths,
    de: {
      kind: 'pricing',
      title: 'Preise & Self-Hosting | WITHOUT.',
      meta: 'Kostenlose Web-Werkzeuge, native iOS-App als Einmalkauf, Self-Hosted-Docker-Paket für Teams sowie statische Sponsorenplätze.',
      label: 'Preise & Einsatz',
      note: siteConfig.license.de,
    },
    en: {
      kind: 'pricing',
      title: 'Pricing & Self-Hosting | WITHOUT.',
      meta: 'Free web toolbox, one-time native iOS app, turnkey self-hosted Docker compliance package and static zero-cookie sponsorships.',
      label: 'Pricing & Deployment',
      note: siteConfig.license.en,
    },
  }
}

function renderPage(page, locale, paths) {
  if (page.kind === 'home') return renderHome(locale, paths)
  if (page.kind === 'all-tools') return renderAllTools(locale, paths)
  if (page.kind === 'ai-label-guide') return renderAiLabelGuide(locale, paths, page)
  if (page.kind === 'ai-watermark-guide') return renderAiWatermarkGuide(locale, paths)
  if (page.kind === 'tool') return renderTool(page.route, locale, paths)
  if (page.kind === 'pricing') return renderPricing(page, locale, paths)
  return renderLegal(page, locale, paths)
}

function renderAiLabelGuide(locale, paths, page) {
  const markup = aiLabelGuideMarkup[locale]
    .replaceAll('__CANONICAL_URL__', absoluteUrl(paths[locale]))
    .replaceAll('__OG_IMAGE_URL__', absoluteUrl(page.socialImagePath))
    .replaceAll('__IMPRINT_URL__', absoluteUrl(locale === 'en' ? '/en/imprint/' : '/impressum/'))
  return `<div class="wrap">${renderHeader(locale, paths)}<main class="ai-guide-view">${markup}</main>${renderFooter(locale, paths)}</div>`
}

function renderAiWatermarkGuide(locale, paths) {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  return `<div class="wrap">${renderHeader(locale, paths)}<main class="ai-guide-view"><div class="topbar"><a class="back" href="${home}">← ${english ? 'All tools' : 'Alle Werkzeuge'}</a></div>${aiWatermarkGuideMarkup[locale]}</main>${renderFooter(locale, paths)}</div>`
}

function renderHome(locale, paths) {
  const english = locale === 'en'
  const routes = routesByLocale[locale]
  const grids = renderCatalogGroups(routes, locale)
  const pricingPath = english ? '/pricing/' : '/de/preise/'
  const faq = english ? [
    { q: 'Are my files uploaded?', a: 'No. Every file is processed locally on your device in WebAssembly and browser APIs. Uploaded: 0 KB.' },
    { q: 'Does WITHOUT. work offline?', a: 'Yes, after the first complete visit. Large AI models (OCR, Whisper, Upscale) download once when started and stay cached locally.' },
    { q: 'Do I need an app or account?', a: 'No. A modern browser is enough — and a native iOS app and self-hosted Docker package are available too.' },
    { q: 'Does the site use cookies?', a: privacySummary('en') },
  ] : [
    { q: 'Werden meine Dateien hochgeladen?', a: 'Nein. Jede Datei wird lokal auf deinem Gerät per WebAssembly und Browser-APIs verarbeitet. Hochgeladen: 0 KB.' },
    { q: 'Funktioniert WITHOUT. offline?', a: 'Ja, nach dem ersten vollständigen Besuch. Große KI-Modelle (OCR, Whisper, Hochskalieren) laden erst nach Start und bleiben lokal im Cache.' },
    { q: 'Brauche ich eine App oder ein Konto?', a: 'Nein. Ein moderner Browser reicht — zusätzlich gibt es die native iOS-App und das Self-Hosted-Docker-Paket.' },
    { q: 'Setzt die Seite Cookies?', a: privacySummary('de') },
  ]

  const categories = english
    ? ['Images', 'PDF', 'Video & Audio', 'Data & Office', 'Everyday & Tech']
    : ['Bilder', 'PDF', 'Video & Audio', 'Daten & Büro', 'Alltag & Technik']
  const sidebarCats = categories.map((category) => {
    const count = routes.filter((entry) => entry.category === category).length
    return `<button type="button" class="sidebar-item" data-filter-category="${escapeHtml(category)}"><span>${escapeHtml(category)}</span><span class="sidebar-count">${count}</span></button>`
  }).join('')

  return `<div class="wrap wrap-wide">${renderHeader(locale, paths)}<div class="workspace-shell"><aside class="workspace-sidebar" aria-label="${english ? 'Tool categories' : 'Werkzeugkategorien'}"><div class="sidebar-group"><div class="sidebar-heading">${english ? 'Workspace' : 'Arbeitsbereich'}</div><button type="button" class="sidebar-item is-active" data-filter-category=""><span>${english ? 'All tools' : 'Alle Werkzeuge'}</span><span class="sidebar-count">${routes.length}</span></button><button type="button" class="sidebar-item" data-filter-view="pinned" id="sidebar-pinned-btn"><span>${english ? 'Pinned ★' : 'Favoriten ★'}</span><span class="sidebar-count" id="sidebar-pinned-count">0</span></button><button type="button" class="sidebar-item" data-filter-view="recent" id="sidebar-recent-btn"><span>${english ? 'Recent' : 'Zuletzt'}</span><span class="sidebar-count" id="sidebar-recent-count">0</span></button></div><div class="sidebar-group"><div class="sidebar-heading">${english ? 'Categories' : 'Kategorien'}</div>${sidebarCats}</div><div class="sidebar-group sidebar-links-group"><div class="sidebar-heading">${english ? 'Deploy & Mobile' : 'Betrieb & Mobil'}</div><a class="sidebar-link" href="${pricingPath}#enterprise">${english ? 'Self-Host (Docker)' : 'Self-Hosting (Docker)'}</a><a class="sidebar-link" href="${pricingPath}#ios">${english ? 'iOS Offline App' : 'iOS Offline-App'}</a></div></aside><main class="workspace-main"><section class="hero-compact"><div class="hero-badges"><span class="zero-pill">${english ? 'Uploaded' : 'Hochgeladen'} <b>0 KB</b></span><span class="wifi-badge" id="wifi-verify-badge">${english ? 'Verify it: turn off Wi-Fi' : 'Prüf es selbst: WLAN ausschalten'}</span></div><h1 class="hero-title">${english ? 'Drop any file. Zero uploads.' : 'Datei ablegen. Null Uploads.'}</h1><p class="hero-prop">${english ? '100% free · No login · 0 KB uploaded · Works offline' : '100 % kostenlos · Kein Konto · 0 KB Upload · Offline nutzbar'}</p></section><section class="drop-anything-card" id="drop-anything" aria-label="${english ? 'Drop Anything universal file router' : 'Drop Anything universeller Datei-Router'}"><div class="drop-anything-zone" id="drop-anything-zone"><div class="drop-anything-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M16 21V8M10 14l6-6 6 6"/><path d="M6 21v3a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-3"/></svg></div><div class="drop-anything-copy"><strong>Drop Anything</strong><p>${english ? 'Drag & drop any file here, choose from your device, or paste (⌘V / Ctrl+V) — instant local tool suggestions with zero re-selecting.' : 'Beliebige Datei hier ablegen, vom Gerät wählen oder einfügen (⌘V / Strg+V) — sofortige Werkzeug-Vorschläge ohne erneutes Auswählen.'}</p></div><div class="drop-anything-actions"><label class="btn" for="drop-anything-input">${english ? 'Choose file' : 'Datei wählen'}</label><input class="visually-hidden" id="drop-anything-input" type="file" multiple><button type="button" class="btn ghost" id="drop-anything-paste">${english ? 'Paste (⌘V)' : 'Einfügen (⌘V)'}</button></div><div class="drop-anything-formats" aria-hidden="true"><span>PDF</span><span>HEIC / JPG / PNG</span><span>MP4 / MOV</span><span>MP3 / WAV</span><span>CSV / XLSX / JSON</span><span>ZIP</span></div></div><div class="drop-anything-results" id="drop-anything-results" hidden></div></section><section class="tools" aria-label="${english ? 'Tools' : 'Werkzeuge'}">${renderPackBar(locale, routes.length)}<div class="pack-banner" id="pack-banner" hidden></div>${renderCatalogSearch(locale, routes.length)}${renderFeaturedStrip(routes, locale)}<div id="catalog-results">${grids}</div></section>${renderFaq(faq, locale)}</main><div class="workspace-rail">${renderShieldStatsCard(locale)}${renderSponsorRail(locale)}${renderRailDonationCard(locale)}</div></div>${renderFooter(locale, paths)}</div>`
}

function renderFeaturedStrip(routes, locale) {
  const english = locale === 'en'
  const genericIcon = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="6" y="5" width="20" height="22" rx="3"></rect><path d="M11 12h10M11 17h10M11 22h7"></path></svg>'
  const cards = FEATURED_TOOL_IDS.map((id) => {
    const entry = routes.find((route) => route.id === id)
    if (!entry) return ''
    const copy = FEATURED_COPY[locale][id]
    return `<a class="featured-card" href="${escapeHtml(entry.path)}"><div class="featured-head"><span class="featured-icon">${genericIcon}</span><span class="featured-badge">${escapeHtml(copy.badge)}</span></div><strong class="featured-name">${escapeHtml(entry.label)}</strong><span class="featured-pitch">${escapeHtml(copy.pitch)}</span></a>`
  }).join('')
  return `<section class="featured-strip" id="featured-strip" aria-labelledby="featured-strip-title"><div class="section-head"><h2 class="cat" id="featured-strip-title">${english ? 'Featured local power tools' : 'Beliebte Profi-Werkzeuge'}</h2></div><div class="featured-grid">${cards}</div></section>`
}

function renderPackBar(locale, count) {
  const english = locale === 'en'
  const packs = [
    { id: 'all', label: english ? `All ${count}` : `Alle ${count}` },
    { id: 'claude', label: english ? 'Claude Toolkit' : 'Claude-Toolkit' },
    { id: 'students', label: english ? 'Students' : 'Studium & Schule' },
    { id: 'privacy', label: english ? 'Privacy & Safety' : 'Datenschutz & Schutz' },
    { id: 'freelancer', label: english ? 'Freelancer & B2B' : 'Selbstständige & Büro' },
    { id: 'dev', label: english ? 'Developers' : 'Entwickler' },
    { id: 'creator', label: english ? 'Creators & Media' : 'Creator & Medien' },
  ]
  const pills = packs.map((pack) => {
    const active = pack.id === 'all'
    return `<button type="button" class="pack-pill${active ? ' is-active' : ''}" data-pack-id="${pack.id}" aria-pressed="${active}">${escapeHtml(pack.label)}</button>`
  }).join('')
  return `<div class="pack-bar" role="group" aria-label="${english ? 'Curated tool packs' : 'Kuratierte Tool-Pakete'}">${pills}</div>`
}

function renderShieldStatsCard(locale) {
  const english = locale === 'en'
  const summary = english ? '0 tasks run locally · 0 KB uploaded' : '0 Aufgaben lokal erledigt · 0 KB hochgeladen'
  return `<section class="shield-stats-card" aria-label="${english ? 'Local Privacy Shield' : 'Lokaler Datenschutz-Schild'}"><div class="shield-stats-head"><span class="shield-stats-badge">${english ? 'Privacy Shield' : 'Datenschutz-Schild'}</span><span class="shield-stats-local">${english ? '100% local' : '100 % lokal'}</span></div><p class="shield-stats-summary">${escapeHtml(summary)}</p></section>`
}

function renderRailDonationCard(locale) {
  const english = locale === 'en'
  const href = siteConfig.donationUrl || (english ? '/pricing/#support' : '/de/preise/#unterstuetzen')
  return `<div class="rail-donation-card"><a class="btn ghost small rail-donation-btn" href="${escapeHtml(href)}"${externalAttributes(href)}>${english ? 'Support indie dev (PayPal)' : 'Indie-Dev unterstützen (PayPal)'}</a></div>`
}

function renderSponsorRail(locale) {
  const english = locale === 'en'
  const base = english ? '/pricing/' : '/de/preise/'
  const b2bHref = (typeof siteConfig.b2bInquiryUrl === 'string' && siteConfig.b2bInquiryUrl.trim()) || `${base}#enterprise`
  const sponsorHref = (typeof siteConfig.sponsorBookingUrl === 'string' && siteConfig.sponsorBookingUrl.trim()) || `${base}#sponsor`
  const icons = {
    'ios-app': '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="3"></rect><path d="M10.5 5.5h3M12 18.2h.01"></path></svg>',
    'enterprise-docker': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5h16M6 12.5V8.5h4v4M10 12.5V8.5h4v4M14 12.5V8.5h4v4M10 8.5V5h4v3.5"></path><path d="M4 12.5c0 4 2.8 6.5 7.5 6.5 5.2 0 8.5-2.7 9-6.5"></path></svg>',
    'founding-sponsor-1': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 16.5l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z"></path></svg>',
    'founding-sponsor-2': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"></path></svg>',
  }
  const slots = english ? [
    { id: 'ios-app', tone: 'accent', badge: 'Featured · iOS', title: 'WITHOUT. for iOS', desc: '58 native offline tools + Apple Vision cutout, Share Sheet & Shortcuts.', cta: 'See iOS edition', href: `${base}#ios` },
    { id: 'enterprise-docker', tone: 'neutral', badge: 'B2B · €490/yr', title: 'B2B Intranet Edition', desc: 'For companies, law firms & tax advisors — self-hosted Docker, 0 external calls, GDPR-safe.', cta: 'Team & firm license', href: b2bHref },
    { id: 'founding-sponsor-1', tone: 'dashed', badge: 'Open · €99/mo', title: 'Founding Sponsor Slot #1', desc: 'Reach devs, students & privacy-conscious pros · 100% static SVG · 0% adblock loss.', cta: 'Claim slot', href: sponsorHref },
    { id: 'founding-sponsor-2', tone: 'dashed', badge: 'Open · €99/mo', title: 'Founding Sponsor Slot #2', desc: 'Put your dev tool or AI startup in front of daily repeat users.', cta: 'Claim slot', href: sponsorHref },
  ] : [
    { id: 'ios-app', tone: 'accent', badge: 'Empfohlen · iOS', title: 'WITHOUT. für iOS', desc: '58 native Offline-Tools + Apple-Vision-Freistellung, Teilen-Menü & Kurzbefehle.', cta: 'iOS-Version ansehen', href: `${base}#ios` },
    { id: 'enterprise-docker', tone: 'neutral', badge: 'B2B · 490 €/Jahr', title: 'B2B-Intranet-Edition', desc: 'Für Firmen, Kanzleien & Steuerberater — Self-Hosted Docker, 0 externe Aufrufe, DSGVO-sicher.', cta: 'Firmen- & Kanzleilizenz', href: b2bHref },
    { id: 'founding-sponsor-1', tone: 'dashed', badge: 'Frei · 99 €/Monat', title: 'Founding-Sponsor-Platz #1', desc: 'Erreiche Devs, Studierende & Datenschutz-Profis · 100 % statisches SVG · 0 % Adblock-Verlust.', cta: 'Platz sichern', href: sponsorHref },
    { id: 'founding-sponsor-2', tone: 'dashed', badge: 'Frei · 99 €/Monat', title: 'Founding-Sponsor-Platz #2', desc: 'Zeige dein Dev-Tool oder KI-Startup täglich wiederkehrenden Nutzern.', cta: 'Platz sichern', href: sponsorHref },
  ]
  const heading = english ? 'Ecosystem & Sponsors' : 'Ökosystem & Sponsoren'
  const sub = english ? 'Static · 0 cookies · 0% adblock loss' : 'Statisch · 0 Cookies · 0 % Adblock-Verlust'
  const cards = slots.map((slot) => `<a class="sponsor-card sponsor-card--${slot.tone}" href="${escapeHtml(slot.href)}" data-sponsor-slot="${slot.id}"${externalAttributes(slot.href)}><div class="sponsor-head"><span class="sponsor-icon">${icons[slot.id]}</span><span class="sponsor-badge">${escapeHtml(slot.badge)}</span></div><strong class="sponsor-title">${escapeHtml(slot.title)}</strong><p class="sponsor-desc">${escapeHtml(slot.desc)}</p><span class="sponsor-cta">${escapeHtml(slot.cta)} →</span></a>`).join('')
  return `<aside class="sponsor-rail" aria-label="${escapeHtml(heading)}"><div class="rail-header"><h2 class="rail-title">${escapeHtml(heading)}</h2><span class="rail-sub">${escapeHtml(sub)}</span></div><div class="sponsor-stack">${cards}</div></aside>`
}

function renderAllTools(locale, paths) {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  const routes = routesByLocale[locale]
  const grids = renderCatalogGroups(routes, locale)
  return `<div class="wrap">${renderHeader(locale, paths)}<main class="tool-view catalog-page"><div class="topbar"><a class="back" href="${home}">← ${english ? 'Back' : 'Zurück'}</a></div><h1 class="tool-title">${english ? 'All tools' : 'Alle Werkzeuge'}</h1><p class="note">${english ? `The complete list of ${routes.length} tools. Every file tool runs locally in your browser.` : `Die vollständige Liste aller ${routes.length} Werkzeuge. Jedes Dateiwerkzeug läuft lokal in deinem Browser.`}</p><section class="tools all-tools" aria-label="${english ? 'All tools' : 'Alle Werkzeuge'}">${renderCatalogSearch(locale, routes.length)}<div id="catalog-results">${grids}</div></section></main>${renderFooter(locale, paths)}</div>`
}

function renderCatalogSearch(locale, count) {
  const english = locale === 'en'
  return `<div class="catalog-search"><div class="catalog-search-head"><label for="tool-search">${english ? 'What do you want to do?' : 'Was willst du machen?'}</label><span class="catalog-search-hint" id="catalog-match-count">${count} ${english ? 'local tools' : 'lokale Werkzeuge'}</span></div><div class="catalog-search-box"><input id="tool-search" type="search" inputmode="search" autocomplete="off" placeholder="${english ? 'e.g. compress PDF, iPhone HEIC photo, redact ID, whisper audio…' : 'z. B. PDF verkleinern, iPhone-HEIC-Foto, Ausweis schwärzen, Sprache…'}"><kbd class="kbd search-kbd">/</kbd></div></div>`
}

function renderCatalogGroups(routes, locale) {
  const english = locale === 'en'
  const categories = english
    ? ['Images', 'PDF', 'Video & Audio', 'Data & Office', 'Everyday & Tech']
    : ['Bilder', 'PDF', 'Video & Audio', 'Daten & Büro', 'Alltag & Technik']
  return categories.map((category) => {
    const entries = routes.filter((entry) => entry.category === category)
    if (entries.length === 0) return ''
    return `<section class="catalog-section" data-category-section="${escapeHtml(category)}"><h2 class="cat">${escapeHtml(category)} <span class="cat-count">${entries.length}</span></h2><div class="grid">${entries.map((entry) => renderTile(entry, locale)).join('')}</div></section>`
  }).join('')
}

function renderTile(entry, locale) {
  const english = locale === 'en'
  const soon = entry.status === 'soon'
  const ariaLabel = soon ? `${entry.label} — ${english ? 'coming soon' : 'bald verfügbar'}` : entry.label
  const genericIcon = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="6" y="5" width="20" height="22" rx="3"></rect><path d="M11 12h10M11 17h10M11 22h7"></path></svg>'
  return `<div class="tile-wrap"><a class="tile${soon ? ' soon' : ''}" href="${escapeHtml(entry.path)}" aria-label="${escapeHtml(ariaLabel)}">${genericIcon}<span class="tl">${escapeHtml(entry.label)}</span>${entry.sublabel ? `<span class="tile-sub">${escapeHtml(entry.sublabel)}</span>` : ''}${soon ? `<span class="tag">${english ? 'Soon' : 'Bald'}</span>` : ''}</a></div>`
}

function renderTool(route, locale, paths) {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  const availability = route.status === 'soon'
    ? `<p class="status" id="${escapeHtml(route.id)}-availability-status" role="status" aria-live="polite"><strong>${english ? 'Coming soon.' : 'Bald verfügbar.'}</strong></p>`
    : `<p class="status agent-processing-status" id="${escapeHtml(route.id)}-processing-status" data-agent-status data-state="ready" role="status" aria-live="polite">${english ? 'ready' : 'bereit'}</p>`
  return `<div class="wrap">${renderHeader(locale, paths)}<main class="tool-view"><div class="narrow"><div class="topbar"><a class="back" href="${home}">← ${english ? 'All tools' : 'Alle Werkzeuge'}</a></div><h1 class="tool-title">${escapeHtml(route.label)}</h1><p class="note">${escapeHtml(route.note)}</p>${availability}<p class="local-line">${english ? 'Processing runs on your device.' : 'Verarbeitung läuft auf deinem Gerät.'}</p>${renderFaq(route.faq, locale)}${renderRelatedTools(route, locale)}</div></main>${renderFooter(locale, paths)}</div>`
}

function renderRelatedTools(route, locale) {
  const english = locale === 'en'
  const routes = routesByLocale[locale]
  const byId = new Map(routes.map((entry) => [entry.id, entry]))
  const cluster = RELATED_TOOL_CLUSTERS[route.id]
  const siblings = cluster
    ? cluster.map((id) => byId.get(id)).filter(Boolean)
    : routes.filter((entry) => entry.category === route.category && entry.id !== route.id).slice(0, 6)
  if (!siblings.length) return ''
  const guideLink = route.id === 'aiwatermark' || route.id === 'unicodestrip' || route.id === 'ki'
    ? `<p class="related-guide-link"><a href="${english ? '/how-claude-watermarks-work/' : '/wie-claude-wasserzeichen-funktionieren/'}">${english ? 'Guide: How Claude & AI watermarks work (C2PA, SynthID, Unicode) →' : 'Ratgeber: Wie Claude- & KI-Wasserzeichen funktionieren (C2PA, SynthID, Unicode) →'}</a></p>`
    : ''
  const items = siblings.map((entry) => `<li><a href="${escapeHtml(entry.path)}"><strong>${escapeHtml(entry.label)}</strong>${entry.sublabel ? `<span>${escapeHtml(entry.sublabel)}</span>` : ''}</a></li>`).join('')
  return `<section class="related-tools" aria-labelledby="related-tools-title"><h2 id="related-tools-title">${english ? 'Related local tools' : 'Verwandte lokale Werkzeuge'}</h2><ul class="related-tools-grid">${items}</ul>${guideLink}</section>`
}

function renderLegal(page, locale, paths) {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  const content = page.kind === 'privacy'
    ? renderPrivacyDetails(locale)
    : renderImprintDetails(locale)
  return `<div class="wrap">${renderHeader(locale, paths)}<main class="tool-view"><div class="narrow"><div class="topbar"><a class="back" href="${home}">← ${english ? 'Back' : 'Zurück'}</a></div><h1 class="tool-title">${escapeHtml(page.label)}</h1><p class="note">${escapeHtml(page.note)}</p>${content}</div></main>${renderFooter(locale, paths)}</div>`
}

function renderImprintDetails(locale) {
  const english = locale === 'en'
  const legal = siteConfig.legal
  const editorial = `<section><h2>${english ? 'Editorial responsibility (§ 18(2) MStV)' : 'Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV'}</h2><address>${escapeHtml(legal.name)}<br>${escapeHtml(legal.street)}<br>${escapeHtml(legal.zip_city)}</address></section>`
  const dispute = `<section><h2>${english ? 'Consumer dispute resolution (§ 36 VSBG)' : 'Verbraucherstreitbeilegung (§ 36 VSBG)'}</h2><p>${english ? 'We are neither willing nor obliged to participate in dispute resolution proceedings before a consumer arbitration board.' : 'Wir sind nicht bereit oder verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.'}</p></section>`
  return `<div class="legal-placeholder imprint-details" data-legal-complete="${legalComplete()}">${legalConstructionNotice(locale)}${renderLegalContact(legal, locale, escapeHtml, english ? 'Information pursuant to section 5 DDG' : 'Angaben gemäß § 5 DDG')}${editorial}${dispute}</div>`
}

function renderPrivacyDetails(locale) {
  const english = locale === 'en'
  const copy = privacyCopy(locale)
  const storageExtra = english
    ? ' Purely local interface preferences (such as light/dark theme, pinned tools and temporary drag-and-drop handoff buffers) are stored only inside your own browser (localStorage / IndexedDB) pursuant to section 25(2) no. 2 TDDDG and never transmitted to a server.'
    : ' Rein lokale Oberflächeneinstellungen (wie Hell-/Dunkel-Design, angeheftete Werkzeuge und kurzzeitige Datei-Übergabepuffer zwischen Werkzeugen) verbleiben ausschließlich in deinem eigenen Browser (localStorage / IndexedDB, § 25 Abs. 2 Nr. 2 TDDDG) und werden nie an einen Server übertragen.'
  const hosting = english
    ? `<section><h2>Hosting &amp; IT security (Frankfurt, EU)</h2><p>Static web assets are served via Google Cloud EMEA Limited (Frankfurt am Main, Germany — europe-west3). For normal page requests (HTTP 2xx/3xx), full visitor IP addresses are not stored; the last IPv4 octet (or IPv6 host portion) is masked immediately in memory. Exclusively for malformed or abusive requests (HTTP 4xx/5xx, such as automated vulnerability scans), the connecting IP address is processed for at most 24 hours by Fail2ban to detect and block attacks (legal basis: Art. 6(1)(f) GDPR — legitimate interest in service security and availability).</p></section>`
    : `<section><h2>Hosting &amp; IT-Sicherheit (Rechenzentrum Frankfurt am Main)</h2><p>Die Auslieferung der statischen Webseiten erfolgt über Google Cloud EMEA Limited im Rechenzentrum Frankfurt am Main (Deutschland, Region europe-west3). Bei regulären Seitenaufrufen (HTTP 2xx/3xx) werden keine vollständigen IP-Adressen gespeichert; das letzte IPv4-Oktett (bzw. das IPv6-Suffix) wird unmittelbar anonymisiert. Ausschließlich bei fehlerhaften oder missbräuchlichen Zugriffen (HTTP 4xx/5xx, etwa automatisierten Schwachstellen-Scans) wird die IP-Adresse für maximal 24 Stunden durch Fail2ban zur Angriffserkennung und Sperrung verarbeitet und danach automatisch gelöscht (Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO — berechtigtes Interesse an der Sicherheit und Verfügbarkeit des Dienstes).</p></section>`
  const contactAndLinks = english
    ? `<section><h2>Contact &amp; external links</h2><p>If you contact us by email, your message and sender details are processed solely to handle your inquiry (Art. 6(1)(b) and (f) GDPR) and deleted once no longer required. External support links (such as PayPal) open only when actively clicked by you.</p></section>`
    : `<section><h2>Kontaktaufnahme &amp; externe Links</h2><p>Wenn du uns per E-Mail kontaktierst, werden deine Angaben ausschließlich zur Bearbeitung deiner Anfrage verarbeitet (Art. 6 Abs. 1 lit. b bzw. lit. f DSGVO) und gelöscht, sobald keine gesetzlichen Aufbewahrungspflichten mehr bestehen. Externe Unterstützungs-Links (z. B. PayPal) werden erst aufgerufen, wenn du sie aktiv anklickst.</p></section>`
  const rights = english
    ? `<section><h2>Your data protection rights (Art. 15–21, 77 GDPR)</h2><p>Under the GDPR you have the right of access (Art. 15), rectification (Art. 16), erasure (Art. 17), restriction of processing (Art. 18), data portability (Art. 20) and objection (Art. 21), as well as the right to lodge a complaint with a supervisory authority (Art. 77 GDPR), in particular Der Landesbeauftragte für den Datenschutz und die Informationsfreiheit Baden-Württemberg (LfDI BW), Lautenschlagerstraße 20, 70173 Stuttgart, Germany.</p></section>`
    : `<section><h2>Deine Rechte als betroffene Person (Art. 15–21, 77 DSGVO)</h2><p>Du hast nach der DSGVO jederzeit das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) sowie Widerspruch gegen Verarbeitungen nach Art. 6 Abs. 1 lit. f DSGVO (Art. 21). Zudem besteht ein Beschwerderecht bei einer Datenschutz-Aufsichtsbehörde (Art. 77 DSGVO), zuständig ist insbesondere Der Landesbeauftragte für den Datenschutz und die Informationsfreiheit Baden-Württemberg (LfDI BW), Lautenschlagerstraße 20, 70173 Stuttgart.</p></section>`
  const advertising = runtimeConfig.ethicalAds ? `<section><h2>${english ? 'Advertising' : 'Werbung'}</h2><p>${escapeHtml(copy.ads)}</p><p><a href="https://www.ethicalads.io/privacy-policy/" target="_blank" rel="noopener noreferrer">${english ? 'EthicalAds privacy policy' : 'Datenschutzerklärung von EthicalAds'}</a></p></section>` : ''
  return `<div class="legal-placeholder privacy-details">${legalConstructionNotice(locale)}${renderControllerDetails(locale)}<section><h2>${english ? 'Local file processing &amp; browser storage' : 'Lokale Dateiverarbeitung &amp; lokaler Browserspeicher'}</h2><p>${escapeHtml(copy.files + storageExtra)}</p></section>${hosting}<section><h2>${english ? 'Statistics' : 'Statistik'}</h2><p>${escapeHtml(copy.statistics)}</p></section>${contactAndLinks}${rights}${advertising}</div>`
}

function renderPricing(page, locale, paths) {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  const pricingPath = english ? '/pricing/' : '/de/preise/'
  const imprint = english ? '/en/imprint/' : '/impressum/'
  const support = donationHref(locale)
  const contactHref = contactEmailHref(english ? 'WITHOUT. License / Sponsorship' : 'WITHOUT. Lizenz / Sponsoring', imprint)
  const count = toolCatalog.length
  return `<div class="wrap">${renderHeader(locale, paths)}<main class="tool-view pricing-page"><div class="topbar"><a class="back" href="${home}">← ${english ? 'Back' : 'Zurück'}</a></div><div class="pricing-hero"><span class="eyebrow">${english ? 'Simple & transparent' : 'Klar & transparent'}</span><h1 class="tool-title">${escapeHtml(page.label)}</h1><p class="pricing-lead"><a href="${pricingPath}">${escapeHtml(page.note)}</a></p></div><section class="pricing-grid" aria-label="${english ? 'Editions' : 'Editionen'}"><article class="pricing-tier"><span class="tier-badge">Browser</span><h2>${english ? 'Web Toolbox' : 'Web-Werkzeuge'}</h2><div class="tier-price"><strong>${english ? '$0 / €0' : '0 €'}</strong><span>${english ? 'Free forever' : 'Dauerhaft kostenfrei'}</span></div><p class="tier-desc">${english ? `All ${count} browser tools for personal & everyday work directly on your device.` : `Alle ${count} Browser-Werkzeuge für persönliche & tägliche Aufgaben direkt auf deinem Gerät.`}</p><ul class="tier-list"><li>${english ? `${count} local PDF, image, video, audio, dev & data tools` : `${count} lokale PDF-, Bild-, Video-, Audio-, Dev- & Daten-Tools`}</li><li>${english ? 'No login, no cookies, 0 KB uploaded' : 'Kein Konto, keine Cookies, 0 KB Upload'}</li><li>${english ? 'Works offline as an installable PWA' : 'Offline nutzbar als installierbare PWA'}</li><li>${english ? 'Universal Drop Anything instant router' : 'Universeller Drop-Anything-Sofortrouter'}</li></ul><a class="btn ghost tier-cta" href="${home}">${english ? 'Open web tools' : 'Werkzeuge öffnen'}</a></article><article class="pricing-tier" id="ios"><span class="tier-badge">Native App</span><h2>${english ? 'WITHOUT. for iOS' : 'WITHOUT. für iOS'}</h2><div class="tier-price"><strong>${english ? 'One-time' : 'Einmalkauf'}</strong><span>${english ? 'No subscription' : 'Kein Abo'}</span></div><p class="tier-desc">${english ? 'Native offline Swift toolbox built for iPhone & iPad with full Apple ecosystem integration.' : 'Native Offline-Swift-App für iPhone & iPad mit voller Integration ins Apple-System.'}</p><ul class="tier-list"><li>${english ? '58+ native offline tools on device' : '58+ native Offline-Werkzeuge auf dem Gerät'}</li><li>${english ? 'Apple Vision Neural Engine background removal' : 'Apple-Vision-Freistellung über Neural Engine'}</li><li>${english ? 'iOS Share Sheet & Apple Shortcuts actions' : 'iOS-Teilen-Menü & Apple-Kurzbefehle'}</li><li>${english ? 'Works in Airplane Mode from day one' : 'Vom ersten Tag an im Flugmodus nutzbar'}</li></ul><a class="btn ghost tier-cta" href="${escapeHtml(contactHref)}">${english ? 'Join iOS launch waitlist' : 'Auf iOS-Warteliste setzen'}</a></article><article class="pricing-tier pricing-tier--featured" id="enterprise"><span class="tier-badge tier-badge--accent">${english ? 'Teams & Compliance' : 'Teams & Compliance'}</span><h2>${english ? 'Self-Hosted License' : 'Self-Hosted-Lizenz'}</h2><div class="tier-price"><strong>${english ? '€490' : '490 €'}</strong><span>${english ? 'per year / org' : 'pro Jahr / Organisation'}</span></div><p class="tier-desc">${english ? 'Deploy WITHOUT. inside your own intranet for law firms, agencies, schools & regulated teams.' : 'Betreibe WITHOUT. im eigenen Intranet — für Kanzleien, Agenturen, Schulen & regulierte Teams.'}</p><ul class="tier-list"><li>${english ? 'Turnkey Docker image & static dist/ bundle' : 'Fertiges Docker-Paket & statisches dist/-Bundle'}</li><li>${english ? '0 external requests — air-gapped & GDPR/DSGVO ready' : '0 externe Anfragen — Air-Gapped & DSGVO-konform'}</li><li>${english ? 'Hardened strict CSP & immutable asset nginx config' : 'Gehärtete CSP & Immutable-Cache-Nginx-Konfiguration'}</li><li>${english ? 'Optional white-label branding & email support' : 'Optionales White-Label-Branding & E-Mail-Support'}</li></ul><a class="btn tier-cta" href="${escapeHtml(contactHref)}">${english ? 'Request team license' : 'Team-Lizenz anfragen'}</a></article></section><section class="pricing-panel" id="self-host"><h2>${english ? 'Self-Host in 60 seconds' : 'Self-Hosting in 60 Sekunden'}</h2><p>${english ? 'The repository ships with a multi-stage Dockerfile, hardened nginx.conf (exact strict CSP & MIME types) and docker-compose.yml ready for your intranet.' : 'Das Repository enthält ein Multi-Stage-Dockerfile, eine gehärtete nginx.conf (strenge CSP & MIME-Typen) und eine docker-compose.yml für dein Intranet.'}</p><pre class="code-snippet"><code>docker compose up -d --build
# Serving all ${count} local tools on http://localhost:8080</code></pre></section><section class="pricing-panel" id="sponsor"><h2>${english ? 'Static Native Sponsorships' : 'Statische Sponsorenplätze'}</h2><p>${english ? 'Reach privacy-conscious developers, designers and operations teams without cookies, external scripts or ad networks. 100% static local SVG, 0% adblock loss.' : 'Erreiche datenschutzbewusste Entwickler, Designer und Teams ohne Cookies, externe Skripte oder Werbenetzwerke. 100 % statisches lokales SVG, 0 % Adblock-Verlust.'}</p><ul class="tier-list"><li><strong>${english ? 'Founding Sidebar Slot (€99/mo)' : 'Founding-Sidebar-Platz (99 €/Monat)'}</strong> — ${english ? 'Homepage right-rail static SVG card, 0% adblock loss' : 'Statische SVG-Karte in der Startseiten-Spalte, 0 % Adblock-Verlust'}</li><li><strong>${english ? 'Featured Ecosystem Slot (€249/mo)' : 'Featured-Ökosystem-Platz (249 €/Monat)'}</strong> — ${english ? 'Top sidebar placement + post-result static card across tools' : 'Top-Platzierung in der Sidebar + statische Karte nach Tool-Ergebnissen'}</li></ul><a class="btn ghost" href="${escapeHtml((typeof siteConfig.sponsorBookingUrl === 'string' && siteConfig.sponsorBookingUrl.trim()) || contactHref)}"${externalAttributes((typeof siteConfig.sponsorBookingUrl === 'string' && siteConfig.sponsorBookingUrl.trim()) || contactHref)}>${english ? 'Reserve a sponsor slot' : 'Sponsorenplatz anfragen'}</a></section><section class="pricing-panel" id="${english ? 'support' : 'unterstuetzen'}"><h2>${english ? 'Voluntary Support' : 'Freiwillige Unterstützung'}</h2><p>${english ? 'Voluntary contributions help cover hosting, browser testing and maintenance; they never gate or unlock tool features.' : 'Freiwillige Beiträge helfen bei Hosting, Browser-Tests und Pflege; sie sperren oder entsperren keine Funktionen.'}</p><a class="btn ghost" href="${escapeHtml(support)}"${externalAttributes(support)}>${english ? 'Buy me a coffee' : 'Projekt unterstützen'}</a></section></main>${renderFooter(locale, paths)}</div>`
}

function contactEmailHref(subject, fallbackPath) {
  const email = typeof siteConfig.legal.email === 'string' ? siteConfig.legal.email.trim() : ''
  if (email && !/^\[\[[^\]]+\]\]$/.test(email) && email.includes('@')) {
    return `mailto:${email}?subject=${encodeURIComponent(subject)}`
  }
  return fallbackPath
}

function renderHeader(locale, paths) {
  const english = locale === 'en'
  const home = english ? '/' : '/de/'
  const pricing = english ? '/pricing/' : '/de/preise/'
  const searchIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>'
  const themeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"></circle><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path></svg>'
  return `<header class="site-header"><div class="header-left"><a class="brand" href="${home}" aria-label="${english ? 'WITHOUT. home' : 'WITHOUT. Startseite'}">WITHOUT<span>.</span></a><button type="button" class="header-zero" id="header-zero-proof" title="${english ? 'Inspect 0 KB network proof' : '0 KB Netzwerkbeweis prüfen'}" aria-label="${english ? 'Inspect 0 KB network proof' : '0 KB Netzwerkbeweis prüfen'}">0 KB</button></div><div class="header-controls"><button type="button" class="header-search-btn" id="header-search-trigger" aria-label="${english ? 'Search tools (Cmd+K or /)' : 'Werkzeuge suchen (Cmd+K oder /)'}">${searchIcon}<span class="header-search-text">${english ? 'Search tools…' : 'Werkzeuge suchen…'}</span><kbd class="kbd">⌘K</kbd></button><a class="header-link" href="${pricing}">${english ? 'Pricing' : 'Preise'}</a><nav class="lang-switch" aria-label="${english ? 'Language' : 'Sprache'}"><a class="lang-opt${english ? ' is-active' : ''}" href="${escapeHtml(paths.en)}" lang="en" hreflang="en"${english ? ' aria-current="page"' : ''}>EN</a><a class="lang-opt${!english ? ' is-active' : ''}" href="${escapeHtml(paths.de)}" lang="de" hreflang="de"${!english ? ' aria-current="page"' : ''}>DE</a></nav><button type="button" class="theme-toggle" id="theme-toggle" aria-label="${english ? 'Switch light or dark theme' : 'Helles oder dunkles Design umschalten'}" aria-pressed="false">${themeIcon}</button></div></header>`
}

function renderFooter(locale, paths) {
  const english = locale === 'en'
  const legal = english
    ? { imprint: '/en/imprint/', privacy: '/en/privacy/', pricing: '/pricing/', allTools: '/all-tools/' }
    : { imprint: '/impressum/', privacy: '/datenschutz/', pricing: '/de/preise/', allTools: '/de/alle-tools/' }
  const support = donationHref(locale)
  const alternate = english ? paths.de : paths.en
  const privacy = footerPrivacy(locale)
  const provider = renderFooterProvider(siteConfig.legal, escapeHtml)
  return `<footer><div>${escapeHtml(privacy)}</div><div class="footer-license">${licensePolicyLink(locale)}</div>${provider}<nav class="footer-links" aria-label="${english ? 'Information and language' : 'Informationen und Sprache'}"><a href="${legal.allTools}">${english ? 'All tools' : 'Alle Werkzeuge'}</a><span aria-hidden="true">·</span><a href="${legal.imprint}">${english ? 'Imprint' : 'Impressum'}</a><span aria-hidden="true">·</span><a href="${legal.privacy}">${english ? 'Privacy' : 'Datenschutz'}</a><span aria-hidden="true">·</span><a href="/THIRD_PARTY_NOTICES.txt">${english ? 'Licences' : 'Lizenzen'}</a><span aria-hidden="true">·</span><a href="${legal.pricing}">${english ? 'Pricing' : 'Preise'}</a><span aria-hidden="true">·</span><a href="${escapeHtml(support)}"${externalAttributes(support)}>${english ? 'Support' : 'Unterstützen'}</a><span aria-hidden="true">·</span><a href="${escapeHtml(alternate)}" lang="${english ? 'de' : 'en'}" hreflang="${english ? 'de' : 'en'}">${english ? 'Deutsch' : 'English'}</a></nav></footer>`
}

function renderFaq(items, locale) {
  if (!items?.length) return ''
  const english = locale === 'en'
  return `<section class="faq" aria-labelledby="static-faq-title"><h2 id="static-faq-title">${english ? 'Frequently asked questions' : 'Häufige Fragen'}</h2>${items.map((item) => `<details><summary>${escapeHtml(item.q)}</summary><p>${escapeHtml(item.a)}</p></details>`).join('')}</section>`
}

function insertToolStructuredData(html, tool, locale) {
  const canonical = absoluteUrl(tool.route[locale])
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': `${canonical}#application`,
        name: tool.name[locale],
        description: tool.seo.description[locale],
        url: canonical,
        inLanguage: locale,
        applicationCategory: applicationCategory(tool.category),
        applicationSubCategory: categoryLabel(tool.category, locale),
        operatingSystem: 'Any',
        browserRequirements: locale === 'en' ? 'Requires a modern web browser.' : 'Benötigt einen modernen Webbrowser.',
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonical}#faq`,
        inLanguage: locale,
        mainEntity: tool.seo.faq[locale].map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${canonical}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'WITHOUT.',
            item: absoluteUrl(locale === 'en' ? '/' : '/de/'),
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: categoryLabel(tool.category, locale),
            item: absoluteUrl(locale === 'en' ? '/all-tools/' : '/de/alle-tools/'),
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: tool.name[locale],
            item: canonical,
          },
        ],
      },
    ],
  }
  const script = `<script type="application/ld+json" data-tool-schema>${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>`
  return html.replace(/<\/head>/i, `  ${script}\n</head>`)
}

function insertWatermarkGuideStructuredData(html, locale, paths) {
  const english = locale === 'en'
  const canonical = absoluteUrl(paths[locale])
  const faqs = english ? [
    {
      q: 'Does Claude put invisible Unicode characters in text?',
      a: 'No. Statistical watermarks operate on token choices across sliding n-gram windows, not zero-width characters. Stray zero-width spaces from chats or PDFs can be cleaned with the Hidden Unicode Cleaner.',
    },
    {
      q: 'Does removing C2PA reduce image or SVG quality?',
      a: 'No. Stripping caBX, APP11, XMP, and SVG metadata removes only metadata containers and leaves the pixel stream or vector geometry untouched.',
    },
    {
      q: 'Is EU AI Act Article 50 relevant for labeling AI images?',
      a: 'Yes — Article 50 introduces transparency and machine-readable provenance obligations for AI providers and certain public deployers.',
    },
  ] : [
    {
      q: 'Fügt Claude unsichtbare Unicode-Zeichen in Texte ein?',
      a: 'Nein. Statistische Wasserzeichen arbeiten über die Wortwahl in gleitenden n-Gramm-Fenstern, nicht über versteckte Zeichen.',
    },
    {
      q: 'Sinkt die Bild- oder SVG-Qualität beim Entfernen von C2PA?',
      a: 'Nein. Das Entfernen von caBX, APP11, XMP und SVG-Metadaten löscht ausschließlich Metadaten-Container und lässt Pixel und Vektorpfade unverändert.',
    },
    {
      q: 'Wann gilt die Kennzeichnungspflicht nach Art. 50 KI-VO?',
      a: 'Artikel 50 der EU-KI-Verordnung regelt Transparenz- und maschinenlesbare Herkunftspflichten.',
    },
  ]
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        '@id': `${canonical}#article`,
        headline: english
          ? 'How Claude & AI Watermarks Work (and How to Inspect or Strip C2PA)'
          : 'Wie Claude- & KI-Wasserzeichen funktionieren (und wie du C2PA lokal prüfst oder entfernst)',
        url: canonical,
        inLanguage: locale,
        datePublished: '2026-12-20',
        dateModified: '2026-12-20',
        author: { '@type': 'Organization', name: 'WITHOUT.' },
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonical}#faq`,
        inLanguage: locale,
        mainEntity: faqs.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${canonical}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'WITHOUT.', item: absoluteUrl(english ? '/' : '/de/') },
          { '@type': 'ListItem', position: 2, name: english ? 'How Claude Watermarks Work' : 'Wie Claude-Wasserzeichen funktionieren', item: canonical },
        ],
      },
    ],
  }
  const script = `<script type="application/ld+json" data-guide-schema>${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>`
  return html.replace(/<\/head>/i, `  ${script}\n</head>`)
}

function applicationCategory(category) {
  return ['images', 'video_audio'].includes(category) ? 'MultimediaApplication' : 'UtilitiesApplication'
}

function privacyCopy(locale) {
  const english = locale === 'en'
  const files = english
    ? 'Selected files are processed on this device and are not uploaded. File names, document text, OCR results and form contents are not used as advertising keywords.'
    : 'Ausgewählte Dateien werden auf diesem Gerät verarbeitet und nicht hochgeladen. Dateinamen, Dokumenttexte, OCR-Ergebnisse und Formularinhalte werden nicht als Werbe-Keywords verwendet.'
  const statistics = english
    ? 'The production pages do not load an analytics service and send no analytics event after a tool is used.'
    : 'Die Produktionsseiten laden keinen Analysedienst und senden nach der Nutzung eines Werkzeugs kein Analytics-Ereignis.'
  const ads = runtimeConfig.ethicalAds
    ? english
      ? 'After a result appears, EthicalAds receives a contextual, cookieless ad request.'
      : 'Nachdem ein Ergebnis erscheint, erhält EthicalAds eine kontextbezogene, cookielose Werbeanfrage.'
    : ''
  return {
    files,
    statistics,
    ads,
    note: `${files} ${statistics} ${ads}`,
    meta: english
      ? `How WITHOUT. processes files locally without cookies or usage analytics${runtimeConfig.ethicalAds ? ' and how result-only EthicalAds requests are configured' : ''}.`
      : runtimeConfig.ethicalAds
        ? 'Wie WITHOUT. Dateien lokal ohne Cookies oder Nutzungsanalyse verarbeitet und wie EthicalAds-Anfragen nach Ergebnissen konfiguriert werden.'
        : 'Wie WITHOUT. Dateien lokal ohne Cookies oder Nutzungsanalyse verarbeitet.',
  }
}

function privacySummary(locale) {
  const english = locale === 'en'
  if (english) return `No. The site sets no cookies and loads no usage analytics.${runtimeConfig.ethicalAds ? ' EthicalAds loads only after a result.' : ''}`
  return `Nein. Die Seite setzt keine Cookies und lädt keine Nutzungsanalyse.${runtimeConfig.ethicalAds ? ' EthicalAds lädt erst nach einem Ergebnis.' : ''}`
}

function footerPrivacy(locale) {
  const english = locale === 'en'
  if (runtimeConfig.ethicalAds) return english
    ? 'No uploads. No accounts. No cookies. Ads are contextual and do not profile you. No usage analytics.'
    : 'Keine Uploads. Keine Konten. Keine Cookies. Werbung ist kontextbezogen und profiliert dich nicht. Keine Nutzungsanalyse.'
  return english
    ? 'No uploads. No accounts. No cookies. No usage analytics.'
    : 'Keine Uploads. Keine Konten. Keine Cookies. Keine Nutzungsanalyse.'
}

function donationHref(_locale) {
  return runtimeConfig.donationUrl
}

function applyMetadata(source, metadata) {
  const canonical = absoluteUrl(metadata.currentPath)
  const german = absoluteUrl(metadata.paths.de)
  const english = absoluteUrl(metadata.paths.en)
  const socialImage = absoluteUrl(metadata.socialImagePath || (metadata.locale === 'en' ? '/og-en.png' : '/og.png'))
  const count = toolCatalog.length
  const imageAlt = metadata.socialImageAlt || (metadata.locale === 'en'
    ? `WITHOUT. ${count} Local Browser Tools. Drop Anything. 0 KB Uploaded. Works Offline.`
    : `WITHOUT. ${count} lokale Browser-Werkzeuge. Datei ablegen. 0 KB hochgeladen. Offline nutzbar.`)
  let html = setHtmlLanguage(source, metadata.locale)
  html = html.replace(/<title>.*?<\/title>/is, `<title>${escapeHtml(metadata.title)}</title>`)
  html = setMeta(html, 'name', 'description', metadata.description)
  html = setMeta(html, 'property', 'og:locale', metadata.locale === 'en' ? 'en_US' : 'de_DE')
  html = setMeta(html, 'property', 'og:type', metadata.ogType || 'website')
  html = setMeta(html, 'property', 'og:title', metadata.title)
  html = setMeta(html, 'property', 'og:description', metadata.description)
  html = setMeta(html, 'property', 'og:image', socialImage)
  html = setMeta(html, 'property', 'og:image:alt', imageAlt)
  html = setMeta(html, 'property', 'og:url', canonical)
  html = setMeta(html, 'name', 'twitter:title', metadata.title)
  html = setMeta(html, 'name', 'twitter:description', metadata.description)
  html = setMeta(html, 'name', 'twitter:image', socialImage)
  html = setLink(html, 'canonical', canonical)
  html = setLink(html, 'manifest', metadata.locale === 'en' ? '/manifest.webmanifest' : '/manifest.de.webmanifest')
  html = setAlternate(html, 'de', german)
  html = setAlternate(html, 'en', english)
  html = setAlternate(html, 'x-default', english)
  if (metadata.datePublished) html = setMeta(html, 'property', 'article:published_time', metadata.datePublished)
  if (metadata.dateModified) html = setMeta(html, 'property', 'article:modified_time', metadata.dateModified)
  return html
}

async function writeLegacyKiPage() {
  const tool = toolCatalog.find((entry) => entry.id === 'ki')
  if (!tool) throw new Error('KI tool route is missing.')
  const routeDe = projectTool(tool, 'de')
  const paths = tool.route
  const page = { kind: 'tool', title: routeDe.title, meta: routeDe.meta, route: routeDe, tool }
  const html = renderHtmlDocument(page, 'de', paths, paths.de, { noindex: true })
  await writePage('/ki-bilder-kennzeichnen/', html)
}

function setHtmlLanguage(html, locale) {
  return html.replace(/<html\b[^>]*>/i, (tag) => {
    if (/\blang=["'][^"']*["']/i.test(tag)) return tag.replace(/\blang=["'][^"']*["']/i, `lang="${locale}"`)
    return tag.replace(/>$/, ` lang="${locale}">`)
  })
}

function setMeta(html, selectorAttribute, selectorValue, content) {
  const pattern = new RegExp(`<meta\\b(?=[^>]*\\b${selectorAttribute}=["']${escapeRegExp(selectorValue)}["'])[^>]*>`, 'i')
  const tag = `<meta ${selectorAttribute}="${escapeHtml(selectorValue)}" content="${escapeHtml(content)}" />`
  return replaceOrInsertHeadTag(html, pattern, tag)
}

function setLink(html, rel, href) {
  const pattern = new RegExp(`<link\\b(?=[^>]*\\brel=["']${escapeRegExp(rel)}["'])[^>]*>`, 'i')
  return replaceOrInsertHeadTag(html, pattern, `<link rel="${escapeHtml(rel)}" href="${escapeHtml(href)}" />`)
}

function setAlternate(html, language, href) {
  const pattern = new RegExp(`<link\\b(?=[^>]*\\brel=["']alternate["'])(?=[^>]*\\bhreflang=["']${escapeRegExp(language)}["'])[^>]*>`, 'i')
  const tag = `<link rel="alternate" hreflang="${escapeHtml(language)}" href="${escapeHtml(href)}" />`
  return replaceOrInsertHeadTag(html, pattern, tag)
}

function replaceOrInsertHeadTag(html, pattern, tag) {
  if (pattern.test(html)) return html.replace(pattern, tag)
  return html.replace(/<\/head>/i, `  ${tag}\n</head>`)
}

async function writePage(path, html) {
  const relative = path.replace(/^\/+|\/+$/g, '')
  const output = relative ? join(dist, relative, 'index.html') : join(dist, 'index.html')
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, html)
}

function licensePolicyLink(locale) {
  const pricing = locale === 'en' ? '/pricing/' : '/de/preise/'
  return `<a href="${pricing}">${escapeHtml(siteConfig.license[locale])}</a>`
}

function legalComplete() {
  return hasCompleteLegalData(siteConfig.legal)
}

function renderControllerDetails(locale) {
  const english = locale === 'en'
  return `<div class="legal-controller">${renderLegalContact(siteConfig.legal, locale, escapeHtml, english ? 'Controller' : 'Verantwortlicher')}</div>`
}

function legalConstructionNotice(locale) {
  if (legalComplete()) return ''
  return `<p class="legal-construction" role="status">${locale === 'en' ? 'Page under construction.' : 'Seite im Aufbau.'}</p>`
}

async function writeSitemap(manifest) {
  await writeFile(join(dist, 'sitemap.xml'), renderSitemap(manifest, {
    siteUrl,
    lastmod: sitemapBuildTimestamp(),
  }))
}

function viteProcessEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([key, value]) => key.startsWith('VITE_') && typeof value === 'string'))
}

function absoluteUrl(path) {
  return siteUrl ? `${siteUrl}${path}` : path
}

function externalAttributes(value) {
  return /^https?:\/\//i.test(value) ? ' target="_blank" rel="noopener noreferrer"' : ''
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character])
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

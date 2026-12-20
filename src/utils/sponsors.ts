import type { Locale, ToolRoute } from '../types'
import siteConfig from '../../site.config.json'

export type SponsorSlotId = 'open-source' | 'enterprise-docker' | 'founding-sponsor-1' | 'founding-sponsor-2'

export interface SponsorSlot {
  id: SponsorSlotId
  tone: 'accent' | 'neutral' | 'dashed'
  badge: string
  title: string
  description: string
  cta: string
  href: string
  iconSvg: string
}

const B2B_HIGH_INTENT_TOOLS = new Set([
  'erechnung',
  'invoice',
  'epcqr',
  'redact',
  'idcopy',
  'pdfa',
  'promptmask',
  'ki',
  'sign',
  'pdfpassword',
  'csv',
  'tablemerge',
])

const ICONS: Record<SponsorSlotId, string> = {
  'open-source': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9l-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12"></path></svg>',
  'enterprise-docker': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5h16M6 12.5V8.5h4v4M10 12.5V8.5h4v4M14 12.5V8.5h4v4M10 8.5V5h4v3.5"></path><path d="M4 12.5c0 4 2.8 6.5 7.5 6.5 5.2 0 8.5-2.7 9-6.5"></path></svg>',
  'founding-sponsor-1': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 16.5l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z"></path></svg>',
  'founding-sponsor-2': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"></path></svg>',
}

export function pricingBasePath(locale: Locale): string {
  return locale === 'en' ? '/pricing/' : '/de/preise/'
}

export function sponsorBookingHref(locale: Locale): string {
  const configured = typeof siteConfig.sponsorBookingUrl === 'string' ? siteConfig.sponsorBookingUrl.trim() : ''
  return configured || `${pricingBasePath(locale)}#sponsor`
}

export function b2bInquiryHref(locale: Locale): string {
  const configured = typeof siteConfig.b2bInquiryUrl === 'string' ? siteConfig.b2bInquiryUrl.trim() : ''
  return configured || `${pricingBasePath(locale)}#enterprise`
}

export function isB2BHighIntentTool(toolId: string): boolean {
  return B2B_HIGH_INTENT_TOOLS.has(toolId)
}

export function getSponsorSlots(locale: Locale): SponsorSlot[] {
  const base = pricingBasePath(locale)
  const b2bHref = b2bInquiryHref(locale)
  const sponsorHref = sponsorBookingHref(locale)

  if (locale === 'en') {
    return [
      {
        id: 'open-source',
        tone: 'accent',
        badge: 'Open Source · AGPL-3.0',
        title: 'Self-Host & Source Code',
        description: 'AGPL-3.0 source, Dockerfile & hardened nginx config — run all 88 tools offline or on your own server.',
        cta: 'Self-host & license',
        href: `${base}#self-host`,
        iconSvg: ICONS['open-source'],
      },
      {
        id: 'enterprise-docker',
        tone: 'neutral',
        badge: 'B2B · €490/yr',
        title: 'B2B Intranet Edition',
        description: 'For companies, law firms & tax advisors — self-hosted Docker, 0 external calls, GDPR-safe.',
        cta: 'Team & firm license',
        href: b2bHref,
        iconSvg: ICONS['enterprise-docker'],
      },
      {
        id: 'founding-sponsor-1',
        tone: 'dashed',
        badge: 'Open · €99/mo',
        title: 'Founding Sponsor Slot #1',
        description: 'Reach devs, students & privacy-conscious pros · 100% static SVG · 0% adblock loss.',
        cta: 'Claim slot',
        href: sponsorHref,
        iconSvg: ICONS['founding-sponsor-1'],
      },
      {
        id: 'founding-sponsor-2',
        tone: 'dashed',
        badge: 'Open · €99/mo',
        title: 'Founding Sponsor Slot #2',
        description: 'Show your dev tool or privacy product as a 100% static SVG card — zero cookies, zero adblock loss.',
        cta: 'Claim slot',
        href: sponsorHref,
        iconSvg: ICONS['founding-sponsor-2'],
      },
    ]
  }

  return [
    {
      id: 'open-source',
      tone: 'accent',
      badge: 'Open Source · AGPL-3.0',
      title: 'Self-Hosting & Quellcode',
      description: 'AGPL-3.0-Quellcode, Dockerfile & gehärtete nginx-Konfiguration — alle 88 Tools offline oder im eigenen Netz.',
      cta: 'Self-Hosting & Lizenz',
      href: `${base}#self-host`,
      iconSvg: ICONS['open-source'],
    },
    {
      id: 'enterprise-docker',
      tone: 'neutral',
      badge: 'B2B · 490 €/Jahr',
      title: 'B2B-Intranet-Edition',
      description: 'Für Firmen, Kanzleien & Steuerberater — Self-Hosted Docker, 0 externe Aufrufe, DSGVO-sicher.',
      cta: 'Firmen- & Kanzleilizenz',
      href: b2bHref,
      iconSvg: ICONS['enterprise-docker'],
    },
    {
      id: 'founding-sponsor-1',
      tone: 'dashed',
      badge: 'Frei · 99 €/Monat',
      title: 'Founding-Sponsor-Platz #1',
      description: 'Erreiche Devs, Studierende & Datenschutz-Profis · 100 % statisches SVG · 0 % Adblock-Verlust.',
      cta: 'Platz sichern',
      href: sponsorHref,
      iconSvg: ICONS['founding-sponsor-1'],
    },
    {
      id: 'founding-sponsor-2',
      tone: 'dashed',
      badge: 'Frei · 99 €/Monat',
      title: 'Founding-Sponsor-Platz #2',
      description: 'Zeige dein Dev-Tool oder Datenschutz-Produkt als 100 % statisches SVG — ohne Cookies, ohne Adblock-Verlust.',
      cta: 'Platz sichern',
      href: sponsorHref,
      iconSvg: ICONS['founding-sponsor-2'],
    },
  ]
}

export function getHomeSponsors(locale: Locale): SponsorSlot[] {
  return getSponsorSlots(locale)
}

export function pickResultSponsor(route: Pick<ToolRoute, 'id' | 'category'>, locale: Locale): SponsorSlot {
  const slots = getSponsorSlots(locale)
  const [openSource, enterprise] = slots
  if (isB2BHighIntentTool(route.id)) {
    return enterprise
  }
  if (
    route.category === 'Images'
    || route.category === 'Bilder'
    || route.category === 'Video & Audio'
    || route.id === 'convert'
  ) {
    return openSource
  }
  return enterprise
}

export function renderB2BToolCallout(locale: Locale): string {
  const href = b2bInquiryHref(locale)
  const copy = locale === 'en'
    ? 'Using this at work or in a firm? Self-host all 88 tools on your company intranet (Docker, €490/yr) →'
    : 'Im Unternehmen oder in der Kanzlei im Einsatz? Alle 88 Tools im eigenen Intranet hosten (Docker, 490 €/Jahr) →'
  const externalAttrs = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : ''
  return `<a class="b2b-tool-callout" href="${escapeAttr(href)}" data-b2b-callout="true"${externalAttrs}>${escapeText(copy)}</a>`
}

export function renderSponsorRailMarkup(locale: Locale): string {
  const english = locale === 'en'
  const slots = getHomeSponsors(locale)
  const heading = english ? 'Ecosystem & Sponsors' : 'Ökosystem & Sponsoren'
  const sub = english ? 'Static · 0 cookies · 0% adblock loss' : 'Statisch · 0 Cookies · 0 % Adblock-Verlust'
  const cards = slots.map((slot) => {
    const externalAttrs = /^https?:\/\//i.test(slot.href) ? ' target="_blank" rel="noopener noreferrer"' : ''
    return `
    <a class="sponsor-card sponsor-card--${slot.tone}" href="${escapeAttr(slot.href)}" data-sponsor-slot="${slot.id}"${externalAttrs}>
      <div class="sponsor-head">
        <span class="sponsor-icon">${slot.iconSvg}</span>
        <span class="sponsor-badge">${escapeText(slot.badge)}</span>
      </div>
      <strong class="sponsor-title">${escapeText(slot.title)}</strong>
      <p class="sponsor-desc">${escapeText(slot.description)}</p>
      <span class="sponsor-cta">${escapeText(slot.cta)} →</span>
    </a>
  `
  }).join('')

  return `
    <aside class="sponsor-rail" aria-label="${escapeAttr(heading)}">
      <div class="rail-header">
        <h2 class="rail-title">${escapeText(heading)}</h2>
        <span class="rail-sub">${escapeText(sub)}</span>
      </div>
      <div class="sponsor-stack">${cards}</div>
    </aside>
  `
}

export function createSponsorCardElement(slot: SponsorSlot): HTMLAnchorElement {
  const link = document.createElement('a')
  link.className = `house-ad sponsor-result-card sponsor-card--${slot.tone}`
  link.href = slot.href
  link.dataset.sponsorSlot = slot.id
  if (/^https?:\/\//i.test(slot.href)) {
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }

  const head = document.createElement('div')
  head.className = 'sponsor-result-head'

  const badge = document.createElement('span')
  badge.className = 'sponsor-badge'
  badge.textContent = slot.badge

  const title = document.createElement('strong')
  title.className = 'sponsor-result-title'
  title.textContent = slot.title

  head.append(badge, title)

  const desc = document.createElement('span')
  desc.className = 'sponsor-result-desc'
  desc.textContent = slot.description

  const cta = document.createElement('span')
  cta.className = 'sponsor-cta'
  cta.textContent = `${slot.cta} →`

  link.append(head, desc, cta)
  return link
}

function escapeText(value: string): string {
  return value.replace(/[&<>'"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[ch] ?? ch)
}

function escapeAttr(value: string): string {
  return escapeText(value)
}

import type { Locale, ToolRoute } from '../types'
import siteConfig from '../../site.config.json'
import { createSponsorCardElement, isB2BHighIntentTool, pickResultSponsor } from './sponsors'
import { recordLocalTaskCompleted } from './local-shield-stats'

const READY_RESULT_SELECTOR = '.result.show, [data-result-ready="true"]'
const PINNED_STORAGE_KEY = 'without.pinned-tools'
const PINNED_LIMIT = 12
const ethicalAdsPublisher = import.meta.env.VITE_EA_PUBLISHER?.trim()

interface ResultSupportController {
  showForResult: () => void
  dispose: () => void
}

export function donationHref(_locale: Locale): string {
  return import.meta.env.VITE_DONATION_URL?.trim() || siteConfig.donationUrl
}

export function readPinnedToolIds(validToolIds?: Iterable<string>): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(PINNED_STORAGE_KEY) ?? '[]') as unknown
    if (!Array.isArray(raw)) return []
    const valid = validToolIds ? new Set(validToolIds) : null
    const seen = new Set<string>()
    const result: string[] = []
    for (const item of raw) {
      if (typeof item !== 'string' || !item || seen.has(item)) continue
      if (valid && !valid.has(item)) continue
      seen.add(item)
      result.push(item)
      if (result.length >= PINNED_LIMIT) break
    }
    return result
  } catch {
    return []
  }
}

export function isToolPinned(toolId: string): boolean {
  return readPinnedToolIds().includes(toolId)
}

export function togglePinnedToolId(toolId: string, validToolIds?: Iterable<string>): boolean {
  const current = readPinnedToolIds(validToolIds)
  const exists = current.includes(toolId)
  const next = exists
    ? current.filter((id) => id !== toolId)
    : [toolId, ...current].slice(0, PINNED_LIMIT)
  try {
    window.localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Private browsing or restrictive browser settings may disable localStorage.
  }
  window.dispatchEvent(new CustomEvent('without:pins-changed', { detail: { toolId, pinned: !exists } }))
  return !exists
}

export async function copyCurrentToolLink(): Promise<boolean> {
  const url = window.location.href
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      return true
    }
  } catch {
    // Fall back to execCommand copy below.
  }
  try {
    const proxy = document.createElement('textarea')
    proxy.className = 'clipboard-proxy'
    proxy.value = url
    proxy.setAttribute('readonly', '')
    document.body.appendChild(proxy)
    proxy.select()
    const ok = document.execCommand('copy')
    proxy.remove()
    return ok
  } catch {
    return false
  }
}

export function adKeywordsForTool(route: Pick<ToolRoute, 'id' | 'category'>): string {
  if (route.id === 'csv') return 'csv,data,sql'
  if (['password', 'hash', 'pdfpassword'].includes(route.id)) return 'security,cryptography,privacy'
  if (['ki', 'background', 'upscale', 'ocr'].includes(route.id)) return 'ai,computer-vision,privacy'
  if (route.id === 'qr') return 'qr,web,privacy'
  if (route.id === 'devicecheck') return 'hardware,testing,privacy'
  if (route.id === 'contactfiles') return 'calendar,productivity,privacy'
  if (['cv', 'invoice'].includes(route.id)) return 'documents,productivity,privacy'

  switch (route.category) {
    case 'PDF':
      return 'pdf,documents,privacy'
    case 'Bilder':
    case 'Images':
      return 'images,photography,webp'
    case 'Video & Audio':
      return 'video,audio,privacy'
    case 'Daten & Büro':
    case 'Data & Office':
      return 'data,documents,productivity'
    case 'Alltag & Technik':
    case 'Everyday & Tech':
      return 'utilities,technology,privacy'
  }
}

export function observeResultScreens(
  root: HTMLElement,
  anchor: HTMLElement,
  locale: Locale,
  route: Pick<ToolRoute, 'id' | 'category'>,
  onResult?: () => void,
): () => void {
  let support: ResultSupportController | null = null
  let wasVisible = false

  const update = (records: MutationRecord[] = []): void => {
    const visible = Boolean(root.querySelector(READY_RESULT_SELECTOR))
    const resultChanged = records.some(mutationCompletesResult)

    if (visible) {
      if (!support) support = renderResultSupport(anchor, locale, route)
      anchor.hidden = false
      if (!wasVisible || resultChanged) {
        recordLocalTaskCompleted()
        support.showForResult()
        onResult?.()
      }
    } else {
      anchor.hidden = true
    }
    wasVisible = visible
  }

  const observer = new MutationObserver(update)
  observer.observe(root, {
    attributes: true,
    attributeFilter: ['class', 'hidden', 'data-result-ready'],
    childList: true,
    subtree: true,
  })
  update()
  return () => {
    observer.disconnect()
    support?.dispose()
  }
}

function mutationCompletesResult(record: MutationRecord): boolean {
  if (record.type === 'attributes') {
    const target = record.target instanceof Element ? record.target : null
    return Boolean(target?.matches(READY_RESULT_SELECTOR))
  }

  return [...record.addedNodes].some((node) => {
    if (!(node instanceof Element)) return false
    return node.matches(READY_RESULT_SELECTOR) || Boolean(node.querySelector(READY_RESULT_SELECTOR))
  })
}

function renderResultSupport(
  anchor: HTMLElement,
  locale: Locale,
  route: Pick<ToolRoute, 'id' | 'category'>,
): ResultSupportController {
  const english = locale === 'en'
  const section = document.createElement('aside')
  section.className = 'result-support'
  section.setAttribute('aria-label', english ? 'Share, pin and sponsor' : 'Teilen, anheften und Sponsor')

  const actionBar = document.createElement('div')
  actionBar.className = 'result-actions-bar'

  const offlineBadge = document.createElement('span')
  offlineBadge.className = 'result-offline-badge'
  offlineBadge.textContent = english ? 'Runs 100% offline' : 'Läuft 100 % offline'

  const actionsGroup = document.createElement('div')
  actionsGroup.className = 'result-actions-group'

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'btn ghost small result-action-btn'
  copyBtn.textContent = english ? 'Copy tool link' : 'Tool-Link kopieren'
  let copyTimer: number | undefined
  copyBtn.addEventListener('click', () => {
    void copyCurrentToolLink().then((copied) => {
      if (!copied) return
      copyBtn.textContent = english ? 'Link copied' : 'Link kopiert'
      window.clearTimeout(copyTimer)
      copyTimer = window.setTimeout(() => {
        copyBtn.textContent = english ? 'Copy tool link' : 'Tool-Link kopieren'
      }, 2_000)
    })
  })

  const pinBtn = document.createElement('button')
  pinBtn.type = 'button'
  pinBtn.className = 'btn ghost small result-action-btn'
  const syncPinState = (): void => {
    const pinned = isToolPinned(route.id)
    pinBtn.setAttribute('aria-pressed', String(pinned))
    pinBtn.textContent = pinned
      ? (english ? 'Pinned ★' : 'Angeheftet ★')
      : (english ? 'Pin to favorites' : 'Als Favorit anheften')
  }
  syncPinState()
  pinBtn.addEventListener('click', () => {
    togglePinnedToolId(route.id)
    syncPinState()
  })
  const handleExternalPinSync = (): void => syncPinState()
  window.addEventListener('without:pins-changed', handleExternalPinSync)

  actionsGroup.append(copyBtn, pinBtn)
  actionBar.append(offlineBadge, actionsGroup)

  const ad = document.createElement('div')
  ad.className = 'ad-block'
  const label = document.createElement('div')
  label.className = 'ad-label'
  const isB2B = isB2BHighIntentTool(route.id)
  label.textContent = isB2B
    ? (english ? 'B2B Intranet · Self-Hosted Docker (€490/yr)' : 'B2B-Intranet · Self-Hosted Docker (490 €/Jahr)')
    : (english ? 'WITHOUT. Ecosystem · Static Slot' : 'WITHOUT.-Ökosystem · Statischer Platz')
  const slot = document.createElement('div')
  slot.className = 'ad-slot'
  slot.dataset.adState = 'house'
  const sponsor = pickResultSponsor(route, locale)
  const house = createSponsorCardElement(sponsor)
  slot.appendChild(house)
  ad.append(label, slot)

  const donation = document.createElement('a')
  donation.className = 'support-link'
  donation.href = donationHref(locale)
  donation.textContent = english
    ? 'Saved you a subscription today? Built solo with 0 tracking — buy Patrick a coffee via PayPal'
    : 'Hat dir das heute ein Abo erspart? Solo gebaut ohne Tracking — spendier Patrick einen Kaffee (PayPal)'
  if (/^https?:\/\//i.test(donation.href) && new URL(donation.href).origin !== window.location.origin) {
    donation.target = '_blank'
    donation.rel = 'noopener noreferrer'
  }

  section.append(actionBar, ad, donation)
  anchor.replaceChildren(section)

  if (!ethicalAdsPublisher) {
    return {
      showForResult: () => {},
      dispose: () => {
        window.clearTimeout(copyTimer)
        window.removeEventListener('without:pins-changed', handleExternalPinSync)
      },
    }
  }

  let delegate: ResultSupportController | null = null
  let showRequested = false
  let disposed = false
  void import('./ethical-ads').then(({ createEthicalAdsSupport }) => {
    if (disposed) return
    delegate = createEthicalAdsSupport(slot, house, locale, route, ethicalAdsPublisher)
    if (showRequested) delegate.showForResult()
  }).catch(() => undefined)

  return {
    showForResult: () => {
      showRequested = true
      delegate?.showForResult()
    },
    dispose: () => {
      disposed = true
      window.clearTimeout(copyTimer)
      window.removeEventListener('without:pins-changed', handleExternalPinSync)
      delegate?.dispose()
    },
  }
}

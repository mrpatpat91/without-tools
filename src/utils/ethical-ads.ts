import type { Locale, ToolRoute } from '../types'
import { adKeywordsForTool } from './support'

const ETHICAL_ADS_SCRIPT = 'https://media.ethicalads.io/media/client/ethicalads.min.js'
const HOUSE_AD_DELAY_MS = 1_500

export interface EthicalAdsSupport {
  showForResult: () => void
  dispose: () => void
}

let ethicalAdsPromise: Promise<void> | null = null

export function createEthicalAdsSupport(
  slot: HTMLElement,
  house: HTMLAnchorElement,
  locale: Locale,
  route: Pick<ToolRoute, 'id' | 'category'>,
  publisher: string,
): EthicalAdsSupport {
  const english = locale === 'en'
  const placement = document.createElement('div')
  placement.id = `without-result-ad-${route.id}`
  placement.className = 'ethical-ads-placement'
  placement.dataset.eaPublisher = publisher
  placement.dataset.eaType = 'text'
  placement.dataset.eaManual = 'true'
  placement.dataset.eaPriority = '1'
  placement.dataset.eaCampaignTypes = 'paid'
  placement.dataset.eaVerbosity = 'quiet'
  placement.dataset.eaKeywords = adKeywordsForTool(route)
  slot.prepend(placement)

  const loading = document.createElement('div')
  loading.className = 'ad-loading'
  loading.textContent = english ? 'Loading ad …' : 'Anzeige wird geladen …'
  loading.setAttribute('role', 'status')
  loading.setAttribute('aria-live', 'polite')
  slot.appendChild(loading)
  house.hidden = true

  let fallbackTimer = 0
  let disposed = false
  let requestGeneration = 0
  let activeRequestGeneration = 0
  let requestQueue: Promise<void> = Promise.resolve()
  const showHouseAd = (): void => {
    if (disposed) return
    if (activeRequestGeneration === requestGeneration && hasLoadedAd(placement)) {
      updatePlacement()
      return
    }
    loading.hidden = true
    house.hidden = false
    slot.dataset.adState = 'house'
  }
  const updatePlacement = (generation = activeRequestGeneration): void => {
    if (generation !== requestGeneration || !hasLoadedAd(placement)) return
    window.clearTimeout(fallbackTimer)
    loading.hidden = true
    house.hidden = true
    slot.dataset.adState = 'ethicalads'
  }
  const placementObserver = new MutationObserver(() => updatePlacement())
  placementObserver.observe(placement, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true })

  return {
    showForResult: () => {
      const generation = ++requestGeneration
      window.clearTimeout(fallbackTimer)
      house.hidden = true
      loading.hidden = false
      slot.dataset.adState = 'loading'
      fallbackTimer = window.setTimeout(showHouseAd, HOUSE_AD_DELAY_MS)
      requestQueue = requestQueue.catch(() => undefined).then(async () => {
        await loadEthicalAds()
        if (disposed) return
        const ethicalAds = window.ethicalads
        if (!ethicalAds || !disableAutomaticKeywordDetection(ethicalAds)) return
        activeRequestGeneration = generation
        ethicalAds.unload_placements?.()
        const request = ethicalAds.load_placements?.(true)
        if (request) await request
        else ethicalAds.load?.()
        updatePlacement(generation)
      }).catch(() => undefined)
    },
    dispose: () => {
      disposed = true
      window.clearTimeout(fallbackTimer)
      placementObserver.disconnect()
    },
  }
}

function hasLoadedAd(placement: HTMLElement): boolean {
  return placement.classList.contains('loaded') && placement.hasChildNodes()
}

function loadEthicalAds(): Promise<void> {
  if (ethicalAdsPromise) return ethicalAdsPromise
  ethicalAdsPromise = new Promise((resolve, reject) => {
    if (window.ethicalads) return resolve()
    const script = document.createElement('script')
    script.async = true
    script.src = ETHICAL_ADS_SCRIPT
    script.referrerPolicy = 'no-referrer'
    script.dataset.withoutEthicalAds = 'true'
    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener('error', () => reject(new Error('EthicalAds could not be loaded.')), { once: true })
    document.head.appendChild(script)
  })
  return ethicalAdsPromise
}

function disableAutomaticKeywordDetection(ethicalAds: EthicalAdsClient): boolean {
  const prototype = ethicalAds.Placement?.prototype
  if (!prototype?.detectKeywords) return false
  prototype.detectKeywords = () => []
  return true
}

interface EthicalAdsClient {
  Placement?: { prototype?: { detectKeywords?: () => string[] } }
  load?: () => void
  load_placements?: (manual?: boolean) => Promise<unknown[]>
  unload_placements?: () => void
}

declare global {
  interface Window { ethicalads?: EthicalAdsClient }
}

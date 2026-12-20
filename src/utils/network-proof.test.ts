import { describe, expect, it } from 'vitest'
import {
  buildOfflineProofShareText,
  classifyResourceOrigin,
  collectNetworkProofSnapshot,
  formatProofBytes,
  formatResourcePath,
  formatVerificationTimestamp,
  resolveOfflineChallengeState,
} from './network-proof'

describe('network-proof', () => {
  it('classifies same-origin, blob, data, and external URLs accurately', () => {
    const origin = 'https://without.tools'
    expect(classifyResourceOrigin('https://without.tools/assets/app.js', origin)).toBe('same-origin')
    expect(classifyResourceOrigin('/assets/worker.wasm', origin)).toBe('same-origin')
    expect(classifyResourceOrigin('blob:https://without.tools/1234', origin)).toBe('same-origin')
    expect(classifyResourceOrigin('data:image/png;base64,AAAA', origin)).toBe('same-origin')
    expect(classifyResourceOrigin('https://analytics.example.com/pixel.js', origin)).toBe('external')
    expect(classifyResourceOrigin('http://without.tools/assets/app.js', origin)).toBe('external')
  })

  it('formats resource paths relative to current origin', () => {
    const origin = 'https://without.tools'
    expect(formatResourcePath('https://without.tools/assets/main.js?v=1', origin)).toBe('/assets/main.js?v=1')
    expect(formatResourcePath('https://cdn.example.com/lib.js', origin)).toBe('https://cdn.example.com/lib.js')
  })

  it('formats byte sizes cleanly', () => {
    expect(formatProofBytes(0)).toBe('0 KB')
    expect(formatProofBytes(512)).toBe('512 B')
    expect(formatProofBytes(2048)).toBe('2.0 KB')
    expect(formatProofBytes(1024 * 1024 * 1.5)).toBe('1.50 MB')
  })

  it('collects snapshot metrics with 0 external requests and 0 uploaded user bytes', () => {
    const snapshot = collectNetworkProofSnapshot({
      origin: 'https://without.tools',
      isOnline: false,
      entries: [
        {
          name: 'https://without.tools/assets/index.js',
          initiatorType: 'script',
          transferSize: 120_000,
          duration: 14.2,
        },
        {
          name: 'https://without.tools/assets/qpdf.wasm',
          initiatorType: 'fetch',
          transferSize: 0,
          encodedBodySize: 800_000,
          duration: 42.7,
        },
      ],
    })

    expect(snapshot.supported).toBe(true)
    expect(snapshot.isOnline).toBe(false)
    expect(snapshot.totalRequests).toBe(2)
    expect(snapshot.sameOriginRequests).toBe(2)
    expect(snapshot.externalRequests).toBe(0)
    expect(snapshot.sameOriginBytes).toBe(920_000)
    expect(snapshot.uploadedUserBytes).toBe(0)
    expect(snapshot.truncatedCount).toBe(0)
    expect(snapshot.resources).toHaveLength(2)
    expect(snapshot.resources[0].displayPath).toBe('/assets/qpdf.wasm')
  })

  it('flags external requests when present', () => {
    const snapshot = collectNetworkProofSnapshot({
      origin: 'https://without.tools',
      isOnline: true,
      entries: [
        { name: 'https://without.tools/app.css', initiatorType: 'link', transferSize: 10_000 },
        { name: 'https://thirdparty.invalid/tracker.js', initiatorType: 'script', transferSize: 4_000 },
      ],
    })

    expect(snapshot.totalRequests).toBe(2)
    expect(snapshot.sameOriginRequests).toBe(1)
    expect(snapshot.externalRequests).toBe(1)
    expect(snapshot.externalBytes).toBe(4_000)
    expect(snapshot.uploadedUserBytes).toBe(0)
    expect(snapshot.resources.find((item) => item.kind === 'external')?.name).toBe('https://thirdparty.invalid/tracker.js')
  })

  it('caps recent resources at 40 entries and reports truncatedCount', () => {
    const entries = Array.from({ length: 55 }, (_, i) => ({
      name: `https://without.tools/assets/chunk-${i}.js`,
      initiatorType: 'script',
      transferSize: 1024,
      duration: 5,
    }))

    const snapshot = collectNetworkProofSnapshot({
      origin: 'https://without.tools',
      entries,
    })

    expect(snapshot.totalRequests).toBe(55)
    expect(snapshot.resources).toHaveLength(40)
    expect(snapshot.truncatedCount).toBe(15)
    expect(snapshot.resources[0].displayPath).toBe('/assets/chunk-54.js')
    expect(snapshot.resources[39].displayPath).toBe('/assets/chunk-15.js')
  })

  it('builds localized offline proof share text for X / Reddit', () => {
    const cleanSnapshot = collectNetworkProofSnapshot({
      origin: 'https://without.tools',
      isOnline: false,
      entries: [{ name: 'https://without.tools/assets/app.js', initiatorType: 'script', transferSize: 1024 }],
    })

    expect(buildOfflineProofShareText('en', cleanSnapshot)).toBe(
      'I just ran the Airplane Mode test on without.tools — 0 KB uploaded, 0 external requests, 84 local browser tools still working offline.',
    )
    expect(buildOfflineProofShareText('de', cleanSnapshot)).toBe(
      'Ich habe gerade den Flugmodus-Test auf without.tools gemacht — 0 KB hochgeladen, 0 externe Anfragen, 84 lokale Browser-Tools laufen offline weiter.',
    )

    const externalSnapshot = collectNetworkProofSnapshot({
      origin: 'https://without.tools',
      isOnline: false,
      entries: [{ name: 'https://thirdparty.invalid/pixel.js', initiatorType: 'script', transferSize: 512 }],
    })

    expect(buildOfflineProofShareText('en', externalSnapshot)).toContain('1 external request')
    expect(buildOfflineProofShareText('de', externalSnapshot)).toContain('1 externe Anfrage')
  })

  it('handles Airplane Mode Challenge state transitions accurately', () => {
    // Starts idle when online, immediately verified when already offline
    expect(resolveOfflineChallengeState('idle', true, 'init')).toBe('idle')
    expect(resolveOfflineChallengeState('idle', false, 'init')).toBe('verified')

    // Clicking start while online enters waiting; clicking start while offline verifies immediately
    expect(resolveOfflineChallengeState('idle', true, 'start')).toBe('waiting')
    expect(resolveOfflineChallengeState('idle', false, 'start')).toBe('verified')

    // Real window offline event verifies from waiting or idle
    expect(resolveOfflineChallengeState('waiting', false, 'offline-event')).toBe('verified')
    expect(resolveOfflineChallengeState('idle', false, 'offline-event')).toBe('verified')

    // Reconnecting online preserves verified badge so users can share proof
    expect(resolveOfflineChallengeState('verified', true, 'online-event')).toBe('verified')
    expect(resolveOfflineChallengeState('waiting', true, 'online-event')).toBe('waiting')
  })

  it('formats verification timestamps for EN and DE locales', () => {
    const sampleDate = new Date(2026, 11, 5, 9, 4, 7)
    expect(formatVerificationTimestamp(sampleDate, 'en')).toBe('09:04:07')
    expect(formatVerificationTimestamp(sampleDate, 'de')).toBe('09:04:07 Uhr')
  })
})

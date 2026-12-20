import { describe, expect, it } from 'vitest'
import { PDF_JS_BUNDLE_BANNER, PDF_JS_MODIFICATION_NOTICE, PDF_JS_UPSTREAM_LICENSE_NOTICE, assertMainBackgroundFacade, createSecurityHeaders, neutralizeDeliveredMarkers, neutralizeTfjsInertSourceUrls, pdfJsModificationBanner, TFJS_INERT_SOURCE_URLS } from '../vite.config'

describe('EthicalAds CSP gate', () => {
  it('does not permit EthicalAds origins without the publisher flag', () => {
    const csp = createSecurityHeaders(false)['Content-Security-Policy']
    const directives = csp.split('; ')
    expect(csp).not.toContain('ethicalads.io')
    expect(csp).not.toMatch(/stats\.without\.tools|umami/i)
    expect(directives).toContain("script-src 'self' 'wasm-unsafe-eval'")
    expect(directives).toContain("connect-src 'self'")
    expect(csp).toContain("media-src 'self' blob:")
  })

  it('neutralizes only the seven reviewed inert runtime references before hashing', () => {
    const source = TFJS_INERT_SOURCE_URLS.join('\n')
    const result = neutralizeTfjsInertSourceUrls(source)
    expect(result.counts).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(result.code).not.toMatch(/https?:\/\//u)
    expect(neutralizeTfjsInertSourceUrls('fetch("https://example.invalid/model")').code).toContain('https://example.invalid/model')
    expect(neutralizeTfjsInertSourceUrls('https://github.com/tensorflow/tfjs/issues/17350').counts).toEqual([0, 0, 0, 0, 0, 0, 0])
    expect(neutralizeTfjsInertSourceUrls(`${TFJS_INERT_SOURCE_URLS[0]},${TFJS_INERT_SOURCE_URLS[0]}`).counts).toEqual([2, 0, 0, 0, 0, 0, 0])
    expect(neutralizeTfjsInertSourceUrls(TFJS_INERT_SOURCE_URLS.slice(1).join(' ')).counts).toEqual([0, 1, 1, 1, 1, 1, 1])
  })

  it('scopes the background facade gate to the main index bundle and fails closed when disabled', () => {
    const cwd = '/work'
    expect(assertMainBackgroundFacade([], cwd, false)).toBe(false)
    expect(assertMainBackgroundFacade([{ facadeModuleId: '/work/index.html' }], cwd, false)).toBe(true)
    expect(() => assertMainBackgroundFacade([{ facadeModuleId: '/work/index.html' }, { facadeModuleId: '/work/src/tools/background.ts' }], cwd, false)).toThrow(/Disabled.*found 1/u)
    expect(() => assertMainBackgroundFacade([{ facadeModuleId: '/work/index.html' }], cwd, true)).toThrow(/Enabled.*found 0/u)
    expect(assertMainBackgroundFacade([{ facadeModuleId: '/work/index.html?main' }, { facadeModuleId: '/work/src/tools/background.ts?route' }], cwd, true)).toBe(true)
    expect(() => assertMainBackgroundFacade([{ facadeModuleId: '/work/index.html' }, { facadeModuleId: '/work/src/tools/background.ts' }, { facadeModuleId: '/work/src/tools/background.ts?duplicate' }], cwd, true)).toThrow(/Enabled.*found 2/u)
  })

  it('permits precisely the required EthicalAds origins with the publisher flag', () => {
    const csp = createSecurityHeaders(true)['Content-Security-Policy']
    const directives = csp.split('; ')
    expect(csp).not.toMatch(/stats\.without\.tools|umami/i)
    expect(directives).toContain("script-src 'self' 'wasm-unsafe-eval' https://media.ethicalads.io")
    expect(directives).toContain("connect-src 'self' https://server.ethicalads.io")
    expect(csp).toContain("img-src 'self' data: blob: https://media.ethicalads.io")
    expect(csp).toContain("media-src 'self' blob:")
  })
})

describe('delivered marker neutralization', () => {
  it('rewrites only exact diagnostic markers without changing their surrounding sentinel text', () => {
    expect(neutralizeDeliveredMarkers('throw Error(`TODO: cmap format 8`)')).toBe('throw Error(`UNSUPPORTED: cmap format 8`)')
    expect(neutralizeDeliveredMarkers('TODO: Support non-isolated groups.')).toBe('UNSUPPORTED: Support non-isolated groups.')
    expect(neutralizeDeliveredMarkers('FIXME; Rechtliche Kontaktdaten vervollständigen')).toBe('UNSUPPORTED; Rechtliche Kontaktdaten abschließen')
  })

  it('adds the prominent local-change banner only to the PDF.js main closure', () => {
    const cwd = '/work'
    expect(pdfJsModificationBanner(['/work/node_modules/pdfjs-dist/build/pdf.mjs?module'], cwd)).toBe(PDF_JS_BUNDLE_BANNER)
    expect(PDF_JS_BUNDLE_BANNER).toContain(PDF_JS_MODIFICATION_NOTICE)
    expect(PDF_JS_BUNDLE_BANNER).toContain(PDF_JS_UPSTREAM_LICENSE_NOTICE)
    expect(PDF_JS_BUNDLE_BANNER).toContain('Copyright 2024 Mozilla Foundation')
    expect(PDF_JS_BUNDLE_BANNER).toContain('Licensed under the Apache License, Version 2.0')
    expect(pdfJsModificationBanner(['/work/src/tools/pdftext.ts'], cwd)).toBe('')
  })
})

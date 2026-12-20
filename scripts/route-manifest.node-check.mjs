import assert from 'node:assert/strict'
import test from 'node:test'
import { readRouteManifest } from './route-manifest.mjs'
import { renderSitemap } from './sitemap.mjs'

test('the sitemap is generated from the complete localized route manifest', async () => {
  const routes = await readRouteManifest()
  assert.equal(routes.length, 95)
  assert.deepEqual(routes.find(({ id }) => id === 'home')?.paths, { de: '/de/', en: '/' })
  assert.deepEqual(routes.find(({ id }) => id === 'pricing')?.paths, { de: '/de/preise/', en: '/pricing/' })
  assert.deepEqual(routes.find(({ id }) => id === 'all-tools')?.paths, { de: '/de/alle-tools/', en: '/all-tools/' })
  assert.ok(routes.some(({ paths }) => paths.de === '/hintergrund-entfernen/' && paths.en === '/en/remove-background/'))
  const sitemap = renderSitemap(routes, {
    siteUrl: 'https://without.tools',
    lastmod: '2026-08-12T00:00:00.000Z',
  })
  const urlBlocks = sitemap.match(/<url>[\s\S]*?<\/url>/g) ?? []
  assert.equal(urlBlocks.length, 190)
  assert.equal(urlBlocks.length, routes.length * 2)
  assert.equal(new Set(urlBlocks.map((block) => block.match(/<loc>([^<]+)<\/loc>/)?.[1])).size, urlBlocks.length)
  assert.match(sitemap, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/)
  for (const route of routes) {
    for (const locale of ['de', 'en']) {
      const location = `https://without.tools${route.paths[locale]}`
      const block = urlBlocks.find((entry) => entry.includes(`<loc>${location}</loc>`))
      assert.ok(block, `missing ${location}`)
      assert.match(block, new RegExp(`hreflang="de" href="https://without\\.tools${route.paths.de}"`))
      assert.match(block, new RegExp(`hreflang="en" href="https://without\\.tools${route.paths.en}"`))
      assert.match(block, new RegExp(`hreflang="x-default" href="https://without\\.tools${route.paths.en}"`))
      assert.match(block, /<lastmod>2026-08-12T00:00:00\.000Z<\/lastmod>/)
    }
  }
})

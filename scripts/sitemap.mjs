const DEFAULT_SITE_URL = 'https://without.tools'

export function sitemapBuildTimestamp(value = process.env.SOURCE_DATE_EPOCH) {
  if (value !== undefined && value !== '') {
    const seconds = Number(value)
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('SOURCE_DATE_EPOCH must be a non-negative integer.')
    return new Date(seconds * 1000).toISOString()
  }
  return new Date().toISOString()
}

export function sitemapSiteUrl(value = process.env.SITE_URL || DEFAULT_SITE_URL) {
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('SITE_URL must use http or https.')
  return url.href.replace(/\/+$/, '')
}

export function renderSitemap(routeManifest, { siteUrl = sitemapSiteUrl(), lastmod = sitemapBuildTimestamp() } = {}) {
  const absolute = (path) => `${siteUrl}${path}`
  const urls = routeManifest.flatMap(({ paths }) => ['de', 'en'].map((locale) => {
    const location = absolute(paths[locale])
    const german = absolute(paths.de)
    const english = absolute(paths.en)
    return `  <url>\n    <loc>${escapeXml(location)}</loc>\n    <lastmod>${escapeXml(lastmod)}</lastmod>\n    <xhtml:link rel="alternate" hreflang="de" href="${escapeXml(german)}" />\n    <xhtml:link rel="alternate" hreflang="en" href="${escapeXml(english)}" />\n    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(english)}" />\n  </url>`
  })).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`
}

function escapeXml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&apos;', '"': '&quot;' })[character])
}

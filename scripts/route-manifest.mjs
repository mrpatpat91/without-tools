import { readAndValidateCatalog, webCatalog } from './generate-catalog-assets.mjs'

// This is the one route inventory for every indexable static page. Tool routes
// always come from the canonical public catalog; static routes live beside them
// so page generation and sitemap generation cannot drift apart.
const staticRoutes = [
  { id: 'home', kind: 'home', paths: { de: '/de/', en: '/' } },
  { id: 'all-tools', kind: 'all-tools', paths: { de: '/de/alle-tools/', en: '/all-tools/' } },
  { id: 'ai-label-guide', kind: 'ai-label-guide', paths: { de: '/muss-ich-ki-bilder-kennzeichnen/', en: '/do-i-need-to-label-ai-images/' } },
  { id: 'ai-watermark-guide', kind: 'ai-watermark-guide', paths: { de: '/wie-claude-wasserzeichen-funktionieren/', en: '/how-claude-watermarks-work/' } },
  { id: 'imprint', kind: 'legal', legalType: 'imprint', paths: { de: '/impressum/', en: '/en/imprint/' } },
  { id: 'privacy', kind: 'privacy', paths: { de: '/datenschutz/', en: '/en/privacy/' } },
  { id: 'pricing', kind: 'pricing', paths: { de: '/de/preise/', en: '/pricing/' } },
]

export async function readRouteManifest() {
  const tools = webCatalog(await readAndValidateCatalog())
  return [
    ...staticRoutes,
    ...tools.map((tool) => ({ id: `tool:${tool.id}`, kind: 'tool', tool, paths: tool.route })),
  ]
}

export { staticRoutes }

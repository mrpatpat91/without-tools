// Generated from public/tools.json. Never edit the generated file directly.
import catalogData from './generated/tools.json'
import type {
  Category,
  Locale,
  ToolCatalogEntry,
  ToolRoute,
} from './types'

const catalog = catalogData as ToolCatalogEntry[]

const CATEGORY_LABELS: Record<Locale, Record<ToolCatalogEntry['category'], Category>> = {
  de: {
    images: 'Bilder',
    pdf: 'PDF',
    video_audio: 'Video & Audio',
    data_office: 'Daten & Büro',
    everyday_tech: 'Alltag & Technik',
  },
  en: {
    images: 'Images',
    pdf: 'PDF',
    video_audio: 'Video & Audio',
    data_office: 'Data & Office',
    everyday_tech: 'Everyday & Tech',
  },
}

export const toolCatalog: readonly ToolCatalogEntry[] = Object.freeze(catalog)

export const categoriesByLocale: Record<Locale, Category[]> = {
  de: ['Bilder', 'PDF', 'Video & Audio', 'Daten & Büro', 'Alltag & Technik'],
  en: ['Images', 'PDF', 'Video & Audio', 'Data & Office', 'Everyday & Tech'],
}

export const routesByLocale: Record<Locale, ToolRoute[]> = {
  de: catalog.map((entry) => localiseTool(entry, 'de')),
  en: catalog.map((entry) => localiseTool(entry, 'en')),
}

export function routeForTool(id: string, locale: Locale): ToolRoute | undefined {
  return routesByLocale[locale].find((entry) => entry.id === id)
}

function localiseTool(entry: ToolCatalogEntry, locale: Locale): ToolRoute {
  const path = normaliseRoutePath(entry.route[locale])
  return {
    id: entry.id,
    slug: slugFromPath(path, locale),
    path,
    categoryId: entry.category,
    category: CATEGORY_LABELS[locale][entry.category],
    label: entry.name[locale],
    sublabel: entry.ui.sublabel?.[locale],
    synonyms: entry.synonyms[locale],
    description: entry.description[locale],
    accepts: entry.accepts,
    produces: entry.produces,
    params: entry.params,
    inputLimits: entry.input_limits,
    localProcessing: entry.local_processing,
    title: entry.seo.title[locale],
    meta: entry.seo.description[locale],
    note: entry.ui.note[locale],
    status: entry.status,
    faq: entry.seo.faq[locale],
  }
}

function normaliseRoutePath(value: string): string {
  const path = `/${value.replace(/^\/+|\/+$/g, '')}/`
  if (path.split('/').some((part) => part === '.' || part === '..')) {
    throw new Error(`Unsafe tool route: ${value}`)
  }
  return path
}

function slugFromPath(path: string, locale: Locale): string {
  const withoutSlashes = path.replace(/^\/+|\/+$/g, '')
  return locale === 'en' ? withoutSlashes.replace(/^en\//, '') : withoutSlashes
}

export type Locale = 'de' | 'en'

export type ToolCategoryId =
  | 'images'
  | 'pdf'
  | 'video_audio'
  | 'data_office'
  | 'everyday_tech'

export type Category =
  | 'Bilder'
  | 'PDF'
  | 'Video & Audio'
  | 'Daten & Büro'
  | 'Alltag & Technik'
  | 'Images'
  | 'Data & Office'
  | 'Everyday & Tech'

export interface FaqItem {
  q: string
  a: string
}

export interface LocalizedText {
  de: string
  en: string
}

export interface LocalizedStringList {
  de: string[]
  en: string[]
}

export type ToolParameterType = 'string' | 'integer' | 'number' | 'boolean' | 'enum'

export interface ToolParameterDefinition {
  name: string
  type: ToolParameterType
  min?: number
  max?: number
  max_length?: number
  pattern?: string
  values?: string[]
  control_id?: string
}

export interface ToolInputLimits {
  /** Null only for one streamed input with no product raw-byte cap. */
  max_input_bytes: number | null
  max_files: number
  /** Null only alongside max_input_bytes for the streamed single-file form. */
  max_total_bytes: number | null
}

export interface ToolCatalogEntry {
  id: string
  category: ToolCategoryId
  name: LocalizedText
  route: LocalizedText
  description: LocalizedText
  synonyms: LocalizedStringList
  accepts: string[]
  produces: string[]
  params: ToolParameterDefinition[]
  input_limits?: ToolInputLimits
  local_processing: true
  status: 'ready' | 'soon'
  ui: {
    sublabel?: LocalizedText
    note: LocalizedText
  }
  seo: {
    title: LocalizedText
    description: LocalizedText
    faq: Record<Locale, FaqItem[]>
  }
}

export type ToolParameterValue = string | number | boolean
export type ToolParameterValues = Readonly<Record<string, ToolParameterValue>>

export interface ToolRoute {
  id: string
  slug: string
  path: string
  categoryId: ToolCategoryId
  category: Category
  label: string
  sublabel?: string
  synonyms: string[]
  description: string
  accepts: string[]
  produces: string[]
  params: ToolParameterDefinition[]
  inputLimits?: ToolInputLimits
  localProcessing: true
  title: string
  meta: string
  note: string
  status: 'ready' | 'soon'
  faq: FaqItem[]
}

export interface ToolContext {
  root: HTMLElement
  route: ToolRoute
  locale: Locale
  params: ToolParameterValues
}

export interface ToolModule {
  mount: (context: ToolContext) => void | (() => void) | Promise<void | (() => void)>
}

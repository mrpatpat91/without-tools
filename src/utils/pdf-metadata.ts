export interface PdfMetadataFields {
  title: string
  author: string
  subject: string
  keywords: string
}

export interface NormalizedPdfMetadataFields {
  title: string
  author: string
  subject: string
  keywords: string[]
}

export function normalizePdfMetadataFields(fields: PdfMetadataFields): NormalizedPdfMetadataFields {
  const keywords: string[] = []
  const seen = new Set<string>()
  for (const value of fields.keywords.split(/[,;\n]+/u)) {
    const keyword = normalizeMetadataText(value)
    const key = keyword.toLowerCase()
    if (!keyword || seen.has(key)) continue
    seen.add(key)
    keywords.push(keyword)
  }

  return {
    title: normalizeMetadataText(fields.title),
    author: normalizeMetadataText(fields.author),
    subject: normalizeMetadataText(fields.subject),
    keywords,
  }
}

function normalizeMetadataText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
}

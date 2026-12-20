import { unzipSync, zipSync } from 'fflate'

export type ExportProvider = 'claude' | 'chatgpt' | 'unknown'

export interface NormalizedMessage {
  role: 'user' | 'assistant' | 'system' | 'tool'
  text: string
  timestamp: string | null
  thinking?: string
}

export interface NormalizedConversation {
  id: string
  title: string
  provider: 'claude' | 'chatgpt'
  createdAt: string | null
  updatedAt: string | null
  messages: NormalizedMessage[]
  wordCount: number
}

export interface ParsedChatExport {
  provider: 'claude' | 'chatgpt'
  conversations: NormalizedConversation[]
  totalMessages: number
  totalWords: number
  dateFrom: string | null
  dateTo: string | null
}

export interface MarkdownExportOptions {
  includeTimestamps: boolean
  includeThinking: boolean
  includeFrontmatter: boolean
}

function asIso(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) {
    const t = Date.parse(value)
    return Number.isFinite(t) ? new Date(t).toISOString() : null
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000
    return new Date(ms).toISOString()
  }
  return null
}

function countWords(text: string): number {
  const m = text.trim().match(/\S+/g)
  return m ? m.length : 0
}

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return base || 'conversation'
}

function formatShortDate(iso: string | null): string {
  if (!iso) return 'undated'
  return iso.slice(0, 10)
}

function yamlEscape(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`
}

function extractClaudeMessageParts(raw: Record<string, unknown>): { text: string; thinking?: string } {
  const textChunks: string[] = []
  const thinkingChunks: string[] = []

  if (Array.isArray(raw.content)) {
    for (const item of raw.content) {
      if (typeof item === 'string') {
        if (item.trim()) textChunks.push(item)
        continue
      }
      if (!item || typeof item !== 'object') continue
      const block = item as Record<string, unknown>
      const type = String(block.type ?? '')
      if (type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        textChunks.push(block.text)
      } else if (type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
        thinkingChunks.push(block.thinking.trim())
      } else if (type === 'tool_use') {
        const name = String(block.name ?? 'tool')
        const input = block.input && typeof block.input === 'object' ? (block.input as Record<string, unknown>) : null
        // Preserve Claude Artifacts cleanly as fenced code/content blocks
        if (name === 'artifacts' && input && typeof input.content === 'string') {
          const title = typeof input.title === 'string' ? input.title : 'Artifact'
          const lang = typeof input.language === 'string' ? input.language : ''
          textChunks.push(`\n**Artifact: ${title}**\n\`\`\`${lang}\n${input.content}\n\`\`\``)
        } else {
          thinkingChunks.push(`[tool_use: ${name}]`)
        }
      } else if (type === 'tool_result') {
        const inner = typeof block.content === 'string' ? block.content.trim() : ''
        if (inner) thinkingChunks.push(`[tool_result] ${inner.slice(0, 600)}`)
      }
    }
  }

  if (textChunks.length === 0 && typeof raw.text === 'string' && raw.text.trim()) {
    textChunks.push(raw.text)
  }

  if (Array.isArray(raw.attachments)) {
    for (const att of raw.attachments) {
      if (!att || typeof att !== 'object') continue
      const rec = att as Record<string, unknown>
      const name = typeof rec.file_name === 'string' ? rec.file_name : 'attachment'
      if (typeof rec.extracted_content === 'string' && rec.extracted_content.trim()) {
        const quoted = rec.extracted_content.trim().split('\n').map((line) => `> ${line}`).join('\n')
        textChunks.push(`\n> Attachment: **${name}**\n>\n${quoted}\n`)
      } else {
        textChunks.push(`\n> Attachment: **${name}**`)
      }
    }
  }

  return {
    text: textChunks.join('\n\n').trim(),
    thinking: thinkingChunks.length > 0 ? thinkingChunks.join('\n\n') : undefined,
  }
}

function parseClaudeArray(rawList: unknown[]): NormalizedConversation[] {
  const out: NormalizedConversation[] = []
  for (let i = 0; i < rawList.length; i++) {
    const entry = rawList[i]
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    if (!Array.isArray(rec.chat_messages)) continue

    const messages: NormalizedMessage[] = []
    let words = 0
    for (const m of rec.chat_messages) {
      if (!m || typeof m !== 'object') continue
      const msg = m as Record<string, unknown>
      const sender = String(msg.sender ?? '').toLowerCase()
      const role: NormalizedMessage['role'] =
        sender === 'human' || sender === 'user' ? 'user' : sender === 'assistant' ? 'assistant' : 'system'
      const { text, thinking } = extractClaudeMessageParts(msg)
      if (!text && !thinking) continue
      words += countWords(text)
      messages.push({
        role,
        text,
        timestamp: asIso(msg.created_at) ?? asIso(msg.updated_at),
        thinking,
      })
    }

    if (messages.length === 0) continue
    const title = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : `Claude Chat ${i + 1}`
    out.push({
      id: typeof rec.uuid === 'string' ? rec.uuid : `claude-${i + 1}`,
      title,
      provider: 'claude',
      createdAt: asIso(rec.created_at) ?? messages[0]?.timestamp ?? null,
      updatedAt: asIso(rec.updated_at) ?? messages[messages.length - 1]?.timestamp ?? null,
      messages,
      wordCount: words,
    })
  }
  return out
}

function parseChatGptArray(rawList: unknown[]): NormalizedConversation[] {
  const out: NormalizedConversation[] = []
  for (let i = 0; i < rawList.length; i++) {
    const entry = rawList[i]
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const mapping = rec.mapping
    if (!mapping || typeof mapping !== 'object') continue
    const nodes = mapping as Record<string, Record<string, unknown>>

    // Walk active branch backwards from current_node (fallback: last node)
    const keys = Object.keys(nodes)
    let cursor = typeof rec.current_node === 'string' && nodes[rec.current_node] ? rec.current_node : keys[keys.length - 1]
    const visited = new Set<string>()
    const chain: Record<string, unknown>[] = []
    while (cursor && nodes[cursor] && !visited.has(cursor)) {
      visited.add(cursor)
      const node = nodes[cursor]
      if (node.message && typeof node.message === 'object') {
        chain.push(node.message as Record<string, unknown>)
      }
      cursor = typeof node.parent === 'string' ? node.parent : ''
    }
    chain.reverse()

    const messages: NormalizedMessage[] = []
    let words = 0
    for (const msg of chain) {
      const author = msg.author && typeof msg.author === 'object' ? (msg.author as Record<string, unknown>) : {}
      const rawRole = String(author.role ?? '').toLowerCase()
      if (rawRole === 'system') continue
      const role: NormalizedMessage['role'] =
        rawRole === 'user' ? 'user' : rawRole === 'assistant' ? 'assistant' : 'tool'

      const content = msg.content && typeof msg.content === 'object' ? (msg.content as Record<string, unknown>) : {}
      const contentType = String(content.content_type ?? '')
      let text = ''
      let thinking: string | undefined

      if (contentType === 'thoughts' && Array.isArray(content.thoughts)) {
        const thoughtsText = content.thoughts
          .map((th) => (th && typeof th === 'object' ? String((th as Record<string, unknown>).content ?? '') : ''))
          .filter(Boolean)
          .join('\n')
        if (thoughtsText) thinking = thoughtsText
      } else if (Array.isArray(content.parts)) {
        const parts: string[] = []
        for (const p of content.parts) {
          if (typeof p === 'string' && p.trim()) {
            parts.push(p)
          } else if (p && typeof p === 'object') {
            const pRec = p as Record<string, unknown>
            if (typeof pRec.text === 'string' && pRec.text.trim()) {
              parts.push(pRec.text)
            } else if (pRec.content_type === 'image_asset_pointer') {
              parts.push('[image attachment]')
            }
          }
        }
        text = parts.join('\n\n').trim()
      } else if (typeof content.text === 'string' && content.text.trim()) {
        text = content.text.trim()
      }

      if (!text && !thinking) continue
      words += countWords(text)
      messages.push({
        role,
        text,
        timestamp: asIso(msg.create_time),
        thinking,
      })
    }

    if (messages.length === 0) continue
    const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : `ChatGPT Chat ${i + 1}`
    out.push({
      id: typeof rec.id === 'string' ? rec.id : `chatgpt-${i + 1}`,
      title,
      provider: 'chatgpt',
      createdAt: asIso(rec.create_time) ?? messages[0]?.timestamp ?? null,
      updatedAt: asIso(rec.update_time) ?? messages[messages.length - 1]?.timestamp ?? null,
      messages,
      wordCount: words,
    })
  }
  return out
}

export function extractConversationsJsonBytes(bytes: Uint8Array, fileName: string): Uint8Array {
  const lower = fileName.toLowerCase()
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  if (!isZip && !lower.endsWith('.zip')) return bytes

  const entries = unzipSync(bytes, {
    filter: (file) => {
      const n = file.name.toLowerCase()
      if (n.includes('__macosx')) return false
      if (!n.endsWith('.json')) return false
      return file.originalSize <= 250 * 1024 * 1024
    },
  })
  const keys = Object.keys(entries)
  const match =
    keys.find((k) => /(?:^|\/)conversations\.json$/i.test(k)) ??
    keys.find((k) => k.toLowerCase().endsWith('.json') && !k.toLowerCase().includes('__macosx'))
  if (!match) {
    throw new Error('no-conversations-json')
  }
  return entries[match]
}

export function parseAiChatExport(rawInput: string | Uint8Array, fileName = 'conversations.json'): ParsedChatExport {
  const bytes =
    typeof rawInput === 'string' ? new TextEncoder().encode(rawInput) : extractConversationsJsonBytes(rawInput, fileName)
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^\uFEFF/, '')
  const parsed: unknown = JSON.parse(text)

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? [parsed]
      : null
  if (!list || list.length === 0) {
    throw new Error('empty-export')
  }

  const firstObj = list.find((item) => {
    if (!item || typeof item !== 'object') return false
    const rec = item as Record<string, unknown>
    return Array.isArray(rec.chat_messages) || (Boolean(rec.mapping) && typeof rec.mapping === 'object')
  }) as Record<string, unknown> | undefined
  if (!firstObj) {
    throw new Error('unsupported-format')
  }

  let provider: 'claude' | 'chatgpt'
  let conversations: NormalizedConversation[]
  if (Array.isArray(firstObj.chat_messages)) {
    provider = 'claude'
    conversations = parseClaudeArray(list)
  } else if (firstObj.mapping && typeof firstObj.mapping === 'object') {
    provider = 'chatgpt'
    conversations = parseChatGptArray(list)
  } else {
    throw new Error('unsupported-format')
  }

  if (conversations.length === 0) {
    throw new Error('empty-export')
  }

  conversations.sort((a, b) => {
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : a.createdAt ? Date.parse(a.createdAt) : 0
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : b.createdAt ? Date.parse(b.createdAt) : 0
    return tb - ta
  })

  let totalMessages = 0
  let totalWords = 0
  let minTs: number | null = null
  let maxTs: number | null = null

  for (const c of conversations) {
    totalMessages += c.messages.length
    totalWords += c.wordCount
    for (const candidate of [c.createdAt, c.updatedAt]) {
      if (!candidate) continue
      const ms = Date.parse(candidate)
      if (!Number.isFinite(ms)) continue
      if (minTs === null || ms < minTs) minTs = ms
      if (maxTs === null || ms > maxTs) maxTs = ms
    }
  }

  return {
    provider,
    conversations,
    totalMessages,
    totalWords,
    dateFrom: minTs !== null ? new Date(minTs).toISOString() : null,
    dateTo: maxTs !== null ? new Date(maxTs).toISOString() : null,
  }
}

export function renderConversationMarkdown(
  conv: NormalizedConversation,
  options: MarkdownExportOptions = {
    includeTimestamps: true,
    includeThinking: false,
    includeFrontmatter: true,
  },
): string {
  const lines: string[] = []
  if (options.includeFrontmatter) {
    lines.push('---')
    lines.push(`title: ${yamlEscape(conv.title)}`)
    lines.push(`source: ${conv.provider}`)
    if (conv.createdAt) lines.push(`created: ${conv.createdAt}`)
    if (conv.updatedAt) lines.push(`updated: ${conv.updatedAt}`)
    lines.push(`messages: ${conv.messages.length}`)
    lines.push(`words: ${conv.wordCount}`)
    lines.push('---')
    lines.push('')
  }

  lines.push(`# ${conv.title}`)
  lines.push('')

  for (const msg of conv.messages) {
    const label =
      msg.role === 'user'
        ? 'You'
        : msg.role === 'assistant'
          ? conv.provider === 'claude'
            ? 'Claude'
            : 'ChatGPT'
          : msg.role === 'tool'
            ? 'Tool'
            : 'System'
    const ts = options.includeTimestamps && msg.timestamp ? ` (${msg.timestamp.replace('T', ' ').slice(0, 16)} UTC)` : ''
    lines.push(`## ${label}${ts}`)
    lines.push('')
    if (options.includeThinking && msg.thinking) {
      lines.push('> *Thinking / tool trace:*')
      lines.push('> ' + msg.thinking.split('\n').join('\n> '))
      lines.push('')
    }
    if (msg.text) {
      lines.push(msg.text)
      lines.push('')
    }
  }

  return lines.join('\n').trim() + '\n'
}

export function buildMarkdownZipArchive(
  parsed: ParsedChatExport,
  options: MarkdownExportOptions,
): Uint8Array {
  const encoder = new TextEncoder()
  const files: Record<string, Uint8Array> = {}
  const usedNames = new Set<string>()
  const indexLines: string[] = [
    `# ${parsed.provider === 'claude' ? 'Claude' : 'ChatGPT'} Export Index`,
    '',
    `- Conversations: **${parsed.conversations.length}**`,
    `- Messages: **${parsed.totalMessages}**`,
    `- Words: **${parsed.totalWords.toLocaleString('en-US')}**`,
    '',
    '| Date | Title | Messages | Words | File |',
    '|---|---|---:|---:|---|',
  ]

  for (const conv of parsed.conversations) {
    const datePrefix = formatShortDate(conv.createdAt ?? conv.updatedAt)
    const base = `${datePrefix}-${slugify(conv.title)}`
    let fileName = `${base}.md`
    let suffix = 2
    while (usedNames.has(fileName)) {
      fileName = `${base}-${suffix}.md`
      suffix += 1
    }
    usedNames.add(fileName)
    files[fileName] = encoder.encode(renderConversationMarkdown(conv, options))
    const safeTitle = conv.title.replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|')
    indexLines.push(`| ${datePrefix} | ${safeTitle} | ${conv.messages.length} | ${conv.wordCount} | [${fileName}](./${fileName}) |`)
  }

  files['INDEX.md'] = encoder.encode(indexLines.join('\n') + '\n')
  return zipSync(files, { level: 6 })
}

export function createSampleClaudeExportJson(): string {
  return JSON.stringify(
    [
      {
        uuid: 'demo-claude-1',
        name: 'Zero-Upload PDF Redaction Architecture',
        created_at: '2026-11-12T14:20:00Z',
        updated_at: '2026-11-12T14:28:00Z',
        chat_messages: [
          {
            sender: 'human',
            created_at: '2026-11-12T14:20:00Z',
            text: 'Why do black rectangles in PDFs fail to redact text?',
          },
          {
            sender: 'assistant',
            created_at: '2026-11-12T14:21:00Z',
            content: [
              { type: 'thinking', thinking: 'Explain drawing a box over a PDF text layer vs rasterizing.' },
              {
                type: 'text',
                text: 'A black rectangle only hides text visually. The underlying PDF text stream stays intact and copyable. True redaction rasterizes redacted pages into pixels and strips Info/XMP metadata.',
              },
              {
                type: 'tool_use',
                name: 'artifacts',
                input: {
                  title: 'safe-redact-checklist.md',
                  language: 'markdown',
                  content: '- Rasterize affected pages\n- Strip /Info and XMP metadata\n- Verify copy/paste returns nothing',
                },
              },
            ],
          },
        ],
      },
      {
        uuid: 'demo-claude-2',
        name: 'Split 240-page Annual Report for Claude Projects',
        created_at: '2026-12-03T09:10:00Z',
        updated_at: '2026-12-03T09:15:00Z',
        chat_messages: [
          {
            sender: 'human',
            created_at: '2026-12-03T09:10:00Z',
            text: 'My 240-page report misses every chart when uploaded. Why?',
          },
          {
            sender: 'assistant',
            created_at: '2026-12-03T09:11:00Z',
            text: 'PDFs over 100 pages drop visual processing and are read mostly as text. Split the PDF into chunks of <= 100 pages (and <= 30 MB for Projects) so every chart stays readable.',
          },
        ],
      },
    ],
    null,
    2,
  )
}

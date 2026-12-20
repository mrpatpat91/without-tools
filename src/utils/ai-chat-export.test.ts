import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  buildMarkdownZipArchive,
  createSampleClaudeExportJson,
  extractConversationsJsonBytes,
  parseAiChatExport,
  renderConversationMarkdown,
} from './ai-chat-export'

describe('parseAiChatExport', () => {
  it('parses Claude export JSON with Artifacts and thinking blocks', () => {
    const parsed = parseAiChatExport(createSampleClaudeExportJson(), 'conversations.json')
    expect(parsed.provider).toBe('claude')
    expect(parsed.conversations).toHaveLength(2)
    expect(parsed.totalMessages).toBe(4)
    expect(parsed.totalWords).toBeGreaterThan(20)
    // Sorted newest first
    expect(parsed.conversations[0].id).toBe('demo-claude-2')
    expect(parsed.conversations[1].id).toBe('demo-claude-1')
    expect(parsed.conversations[1].messages[1].text).toContain('**Artifact: safe-redact-checklist.md**')
    expect(parsed.conversations[1].messages[1].text).toContain('```markdown')
    expect(parsed.conversations[1].messages[1].thinking).toContain('rasterizing')
  })

  it('walks the active current_node branch in ChatGPT exports and skips abandoned branches', () => {
    const chatgptExport = JSON.stringify([
      {
        id: 'cgpt-1',
        title: 'Branch Test',
        create_time: 1760000000,
        update_time: 1760000100,
        current_node: 'node-active',
        mapping: {
          root: { id: 'root', parent: null, message: null },
          sys: {
            id: 'sys',
            parent: 'root',
            message: { author: { role: 'system' }, content: { parts: ['Hidden system prompt'] } },
          },
          user1: {
            id: 'user1',
            parent: 'sys',
            message: {
              author: { role: 'user' },
              create_time: 1760000010,
              content: { parts: ['Hello world'] },
            },
          },
          abandoned: {
            id: 'abandoned',
            parent: 'user1',
            message: {
              author: { role: 'assistant' },
              create_time: 1760000020,
              content: { parts: ['Old ignored reply'] },
            },
          },
          'node-thought': {
            id: 'node-thought',
            parent: 'user1',
            message: {
              author: { role: 'assistant' },
              create_time: 1760000030,
              content: { content_type: 'thoughts', thoughts: [{ content: 'Reasoning step' }] },
            },
          },
          'node-active': {
            id: 'node-active',
            parent: 'node-thought',
            message: {
              author: { role: 'assistant' },
              create_time: 1760000040,
              content: { parts: ['Active answer', { content_type: 'image_asset_pointer' }] },
            },
          },
        },
      },
    ])

    const parsed = parseAiChatExport(chatgptExport, 'conversations.json')
    expect(parsed.provider).toBe('chatgpt')
    expect(parsed.conversations).toHaveLength(1)
    const msgs = parsed.conversations[0].messages
    expect(msgs.some((m) => m.text.includes('Hidden system prompt'))).toBe(false)
    expect(msgs.some((m) => m.text.includes('Old ignored reply'))).toBe(false)
    expect(msgs.some((m) => m.thinking === 'Reasoning step')).toBe(true)
    expect(msgs[msgs.length - 1].text).toContain('Active answer')
    expect(msgs[msgs.length - 1].text).toContain('[image attachment]')
  })

  it('extracts conversations.json from a nested ZIP export archive', () => {
    const encoder = new TextEncoder()
    const zipBytes = zipSync({
      'export/metadata.txt': encoder.encode('meta'),
      'export/conversations.json': encoder.encode(createSampleClaudeExportJson()),
    })

    const extracted = extractConversationsJsonBytes(zipBytes, 'claude-export.zip')
    expect(new TextDecoder().decode(extracted)).toContain('demo-claude-1')

    const parsed = parseAiChatExport(zipBytes, 'claude-export.zip')
    expect(parsed.provider).toBe('claude')
    expect(parsed.conversations).toHaveLength(2)
  })

  it('renders Markdown with frontmatter, timestamps, and optional thinking toggle', () => {
    const parsed = parseAiChatExport(createSampleClaudeExportJson())
    const conv = parsed.conversations[1]

    const withoutThinking = renderConversationMarkdown(conv, {
      includeTimestamps: true,
      includeThinking: false,
      includeFrontmatter: true,
    })
    expect(withoutThinking).toContain('---\ntitle: "Zero-Upload PDF Redaction Architecture"')
    expect(withoutThinking).toContain('source: claude')
    expect(withoutThinking).toContain('UTC)')
    expect(withoutThinking).not.toContain('Thinking / tool trace:')

    const withThinking = renderConversationMarkdown(conv, {
      includeTimestamps: false,
      includeThinking: true,
      includeFrontmatter: false,
    })
    expect(withThinking).not.toContain('---')
    expect(withThinking).not.toContain('UTC)')
    expect(withThinking).toContain('> *Thinking / tool trace:*')
    expect(withThinking).toContain('rasterizing')
  })

  it('builds a bulk Markdown ZIP archive with INDEX.md and deduplicated filenames', () => {
    const duplicateJson = JSON.stringify([
      {
        uuid: 'a',
        name: 'Same Title',
        created_at: '2026-12-01T10:00:00Z',
        chat_messages: [{ sender: 'human', text: 'First' }],
      },
      {
        uuid: 'b',
        name: 'Same Title',
        created_at: '2026-12-01T11:00:00Z',
        chat_messages: [{ sender: 'human', text: 'Second' }],
      },
    ])
    const parsed = parseAiChatExport(duplicateJson)
    const archive = buildMarkdownZipArchive(parsed, {
      includeTimestamps: true,
      includeThinking: false,
      includeFrontmatter: true,
    })
    const entries = unzipSync(archive)
    const names = Object.keys(entries).sort()
    expect(names).toEqual([
      '2026-12-01-same-title-2.md',
      '2026-12-01-same-title.md',
      'INDEX.md',
    ])
    const indexMd = new TextDecoder().decode(entries['INDEX.md'])
    expect(indexMd).toContain('# Claude Export Index')
    expect(indexMd).toContain('[2026-12-01-same-title.md](./2026-12-01-same-title.md)')
    expect(indexMd).toContain('[2026-12-01-same-title-2.md](./2026-12-01-same-title-2.md)')
  })

  it('throws specific error codes for missing JSON, unsupported formats, and empty exports', () => {
    const emptyZip = zipSync({ 'readme.txt': new TextEncoder().encode('no json here') })
    expect(() => parseAiChatExport(emptyZip, 'bad.zip')).toThrow('no-conversations-json')
    expect(() => parseAiChatExport('[]')).toThrow('empty-export')
    expect(() => parseAiChatExport('[{"foo":"bar"}]')).toThrow('unsupported-format')
    expect(() => parseAiChatExport('[{"chat_messages":[]}]')).toThrow('empty-export')
  })
})

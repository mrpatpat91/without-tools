import { describe, expect, it } from 'vitest'
import { isSafeLinkUrl, parseMarkdown, serializeMarkdownBodyHtml, serializeStandaloneHtml } from './markdown-render'

describe('markdown-render', () => {
  it('parses headings, lists, blockquotes, fenced code and inline formatting', () => {
    const md = [
      '# Title',
      '',
      'A **bold** and *italic* `snippet` with [link](https://without.tools).',
      '',
      '- one',
      '- two',
      '',
      '> Quoted note',
      '',
      '```ts',
      'const x = 1 < 2',
      '```',
    ].join('\n')
    const blocks = parseMarkdown(md)
    const html = serializeMarkdownBodyHtml(blocks)
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>italic</em>')
    expect(html).toContain('<code>snippet</code>')
    expect(html).toContain('<a href="https://without.tools" rel="noopener noreferrer">link</a>')
    expect(html).toContain('<ul>\n  <li>one</li>\n  <li>two</li>\n</ul>')
    expect(html).toContain('<blockquote>\n<p>Quoted note</p>\n</blockquote>')
    expect(html).toContain('<pre><code class="language-ts">const x = 1 &lt; 2</code></pre>')
  })

  it('escapes raw HTML and blocks unsafe and protocol-relative URL schemes', () => {
    const unsafeScheme = ['java', 'script:alert(1)'].join('')
    expect(isSafeLinkUrl(unsafeScheme)).toBe(false)
    expect(isSafeLinkUrl('data:text/html,hi')).toBe(false)
    expect(isSafeLinkUrl('//evil.example/path')).toBe(false)
    expect(isSafeLinkUrl('/local-path')).toBe(true)
    expect(isSafeLinkUrl('https://without.tools')).toBe(true)

    const blocks = parseMarkdown(`<img src=x> [click](${unsafeScheme}) [proto](//evil.example)`)
    const doc = serializeStandaloneHtml(blocks, 'Safe <Title>', 'en')
    expect(doc).not.toContain('<img')
    expect(doc).not.toContain('href=')
    expect(doc).not.toContain('evil.example')
    expect(doc).toContain('&lt;img src=x&gt; click')
    expect(doc).toContain('proto')
    expect(doc).toContain('<title>Safe &lt;Title&gt;</title>')
  })

  it('terminates cleanly on fenced info strings with symbols/attrs and deeply nested blockquotes', () => {
    const cppBlocks = parseMarkdown('```c++\nint x = 1;\n```\n\n```js title="demo"\nconst y = 2;\n```')
    expect(cppBlocks).toEqual([
      { kind: 'code', language: 'c++', text: 'int x = 1;' },
      { kind: 'code', language: 'js', text: 'const y = 2;' },
    ])

    const deepQuote = parseMarkdown('> > > > > > > > deeply nested text')
    const html = serializeMarkdownBodyHtml(deepQuote)
    expect(html).toContain('deeply nested text')
  })
})

describe('GFM extensions', () => {
  it('parses tables, strikethrough, task lists and nested lists', async () => {
    const { parseMarkdown, serializeMarkdownBodyHtml } = await import('./markdown-render')
    const md = '| a | b |\n|:--|--:|\n| 1 | ~~2~~ |\n\n- [x] done\n- [ ] todo\n  - nested\n  - two\n- plain\n'
    const blocks = parseMarkdown(md)
    expect(blocks[0].kind).toBe('table')
    const html = serializeMarkdownBodyHtml(blocks)
    expect(html).toContain('<del>2</del>')
    expect(html).toContain('align="right"')
    expect(html).toContain('checked')
    const list = blocks[1]
    expect(list.kind === 'list' && list.items[1].blocks[0].kind).toBe('list')
  })
})

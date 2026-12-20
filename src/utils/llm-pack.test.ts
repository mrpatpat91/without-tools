import { describe, expect, it } from 'vitest'
import { buildContextBundle, contextWindowFit, estimateTokens, shouldSkipRepoPath } from './llm-pack'

describe('llm-pack', () => {
  it('skips build/vcs/lock/binary paths and keeps source/text/pdf files', () => {
    expect(shouldSkipRepoPath('.git/config')).toBe(true)
    expect(shouldSkipRepoPath('node_modules/pkg/index.js')).toBe(true)
    expect(shouldSkipRepoPath('dist/bundle.js')).toBe(true)
    expect(shouldSkipRepoPath('build/output.txt')).toBe(true)
    expect(shouldSkipRepoPath('.next/cache/data.json')).toBe(true)
    expect(shouldSkipRepoPath('vendor/lib/a.php')).toBe(true)
    expect(shouldSkipRepoPath('src/__pycache__/a.pyc')).toBe(true)
    expect(shouldSkipRepoPath('.DS_Store')).toBe(true)
    expect(shouldSkipRepoPath('package-lock.json')).toBe(true)
    expect(shouldSkipRepoPath('yarn.lock')).toBe(true)
    expect(shouldSkipRepoPath('pnpm-lock.yaml')).toBe(true)
    expect(shouldSkipRepoPath('assets/logo.png')).toBe(true)
    expect(shouldSkipRepoPath('fonts/inter.woff2')).toBe(true)
    expect(shouldSkipRepoPath('bin/app.wasm')).toBe(true)
    expect(shouldSkipRepoPath('archive.zip')).toBe(true)

    expect(shouldSkipRepoPath('src/index.ts')).toBe(false)
    expect(shouldSkipRepoPath('README.md')).toBe(false)
    expect(shouldSkipRepoPath('docs/spec.pdf')).toBe(false)
    expect(shouldSkipRepoPath('data/table.csv')).toBe(false)
  })

  it('estimates tokens deterministically for English, German, and code', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('   ')).toBe(0)

    const en = estimateTokens('The quick brown fox jumps over the lazy dog.')
    expect(en).toBeGreaterThanOrEqual(8)
    expect(en).toBeLessThanOrEqual(16)

    const de = estimateTokens('Datenschutzgrundverordnung und lokale Verarbeitung im Browser.')
    expect(de).toBeGreaterThanOrEqual(10)
    expect(de).toBeLessThanOrEqual(24)

    const code = estimateTokens('export function add(a: number, b: number): number { return a + b }')
    expect(code).toBeGreaterThanOrEqual(14)
    expect(code).toBeLessThanOrEqual(30)
  })

  it('builds Markdown bundles with safe code fences', () => {
    const res = buildContextBundle([
      { path: 'src/a.ts', content: 'const x = 1' },
      { path: 'docs/note.md', content: 'Example:\n```js\nalert(1)\n```' },
    ], 'markdown')

    expect(res.content).toContain('# File: src/a.ts\n```ts\nconst x = 1\n```')
    expect(res.content).toContain('# File: docs/note.md\n````markdown\nExample:\n```js\nalert(1)\n```\n````')
    expect(res.totalChars).toBe(res.content.length)
    expect(res.totalWords).toBeGreaterThan(0)
    expect(res.estimatedTokens).toBeGreaterThan(0)
  })

  it('builds properly escaped XML bundles for Claude', () => {
    const res = buildContextBundle([
      { path: 'src/a&b<"c">.ts', content: 'if (a < b && c > d) {}' },
    ], 'xml')

    expect(res.content).toContain('<context>')
    expect(res.content).toContain('path="src/a&amp;b&lt;&quot;c&quot;&gt;.ts"')
    expect(res.content).toContain('if (a &lt; b &amp;&amp; c &gt; d) {}')
    expect(res.content).toContain('</context>')
  })

  it('computes context window fit statuses for 32k, 128k, 200k, and 1M', () => {
    const fits = contextWindowFit(30_000)
    expect(fits.map((f) => [f.window, f.status])).toEqual([
      ['32k', 'tight'],
      ['128k', 'ok'],
      ['200k', 'ok'],
      ['1M', 'ok'],
    ])

    const large = contextWindowFit(250_000)
    expect(large.map((f) => [f.window, f.status])).toEqual([
      ['32k', 'over'],
      ['128k', 'over'],
      ['200k', 'over'],
      ['1M', 'ok'],
    ])
  })
})

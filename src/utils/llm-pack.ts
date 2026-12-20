export interface ContextItem {
  path: string
  content: string
}

export type ContextBundleFormat = 'markdown' | 'xml'

export interface ContextBundleResult {
  content: string
  totalChars: number
  totalWords: number
  estimatedTokens: number
}

export type ContextWindowStatus = 'ok' | 'tight' | 'over'

export interface ContextWindowFit {
  window: '32k' | '128k' | '200k' | '1M'
  limit: number
  status: ContextWindowStatus
  percent: number
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.cache',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  'coverage',
  '.idea',
  '.vscode',
])

const SKIP_FILES = new Set([
  '.ds_store',
  'thumbs.db',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'cargo.lock',
  'composer.lock',
  'gemfile.lock',
  'poetry.lock',
])

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif',
  '.mp4', '.mov', '.avi', '.mkv', '.webm', '.mp3', '.wav', '.ogg', '.flac',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.wasm', '.zip', '.tar', '.gz', '.bz2', '.xz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.class', '.jar', '.pyc', '.o', '.a',
  '.sqlite', '.db',
])

const LANG_BY_EXT: Record<string, string> = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.jsx': 'jsx',
  '.mjs': 'js',
  '.cjs': 'js',
  '.json': 'json',
  '.md': 'markdown',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.scss': 'scss',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.c': 'c',
  '.cpp': 'cpp',
  '.h': 'c',
  '.sh': 'bash',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
  '.xml': 'xml',
  '.sql': 'sql',
  '.csv': 'csv',
}

export function shouldSkipRepoPath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized) return true

  const parts = normalized.split('/').filter(Boolean)
  if (parts.length === 0) return true

  for (let i = 0; i < parts.length - 1; i += 1) {
    if (SKIP_DIRS.has(parts[i])) return true
  }

  const fileName = parts[parts.length - 1]
  if (SKIP_DIRS.has(fileName)) return true
  const lowerName = fileName.toLowerCase()
  if (SKIP_FILES.has(lowerName)) return true

  const dotIndex = lowerName.lastIndexOf('.')
  if (dotIndex > 0) {
    const ext = lowerName.slice(dotIndex)
    if (BINARY_EXTENSIONS.has(ext)) return true
  }

  return false
}

export function estimateTokens(text: string): number {
  if (!text) return 0
  let tokens = 0
  const pieces = text.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+|\n+/gu)
  if (!pieces) return 0

  for (const piece of pieces) {
    if (piece[0] === '\n') {
      tokens += Math.ceil(piece.length / 2)
    } else if (/^[\p{L}\p{N}_]+$/u.test(piece)) {
      if (piece.length <= 4) {
        tokens += 1
      } else {
        tokens += Math.ceil(piece.length / 4)
      }
    } else {
      tokens += Math.ceil(piece.length / 2)
    }
  }

  return tokens
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function fenceForContent(content: string): string {
  let fence = '```'
  while (content.includes(fence)) {
    fence += '`'
  }
  return fence
}

function languageHint(path: string): string {
  const lower = path.toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot < 0) return ''
  return LANG_BY_EXT[lower.slice(dot)] ?? ''
}

function countWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).length
}

export function buildContextBundle(
  items: readonly ContextItem[],
  format: ContextBundleFormat,
): ContextBundleResult {
  if (items.length === 0) {
    return { content: '', totalChars: 0, totalWords: 0, estimatedTokens: 0 }
  }

  let content: string
  if (format === 'xml') {
    const blocks = items.map((item) => {
      const safePath = escapeXmlAttr(item.path)
      const safeBody = escapeXmlText(item.content)
      return `  <file path="${safePath}">\n${safeBody}\n  </file>`
    })
    content = `<context>\n${blocks.join('\n')}\n</context>`
  } else {
    const blocks = items.map((item) => {
      const fence = fenceForContent(item.content)
      const lang = languageHint(item.path)
      return `# File: ${item.path}\n${fence}${lang}\n${item.content}\n${fence}`
    })
    content = blocks.join('\n\n')
  }

  return {
    content,
    totalChars: content.length,
    totalWords: countWords(content),
    estimatedTokens: estimateTokens(content),
  }
}

export function contextWindowFit(tokens: number): ContextWindowFit[] {
  const windows: Array<{ window: ContextWindowFit['window']; limit: number }> = [
    { window: '32k', limit: 32_000 },
    { window: '128k', limit: 128_000 },
    { window: '200k', limit: 200_000 },
    { window: '1M', limit: 1_000_000 },
  ]

  return windows.map(({ window, limit }) => {
    const status: ContextWindowStatus = tokens > limit
      ? 'over'
      : tokens >= limit * 0.8
        ? 'tight'
        : 'ok'
    const percent = Math.min(999, Math.round((tokens / limit) * 100))
    return { window, limit, status, percent }
  })
}

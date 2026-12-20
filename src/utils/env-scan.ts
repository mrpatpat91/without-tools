export type SecretSeverity = 'critical' | 'high' | 'medium'

export interface SecretFinding {
  ruleId: string
  provider: string
  severity: SecretSeverity
  source: string
  line: number
  maskedPreview: string
  keyName?: string
}

interface SecretRule {
  id: string
  provider: string
  severity: SecretSeverity
  pattern: RegExp
}

const SECRET_RULES: readonly SecretRule[] = [
  {
    id: 'private-key',
    provider: 'Private Key',
    severity: 'critical',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    id: 'openai-proj',
    provider: 'OpenAI Project Key',
    severity: 'critical',
    pattern: /\bsk-proj-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'openai-service',
    provider: 'OpenAI API Key',
    severity: 'critical',
    pattern: /\bsk-(?:svcacct|admin)-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'openai-legacy',
    provider: 'OpenAI API Key',
    severity: 'critical',
    pattern: /\bsk-[A-Za-z0-9]{20,}T3BlbkFJ[A-Za-z0-9]{20,}\b/g,
  },
  {
    id: 'anthropic',
    provider: 'Anthropic API Key',
    severity: 'critical',
    pattern: /\bsk-ant-(?:api03|admin01)-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'google-api',
    provider: 'Google / Gemini API Key',
    severity: 'critical',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    id: 'aws-access-key',
    provider: 'AWS Access Key ID',
    severity: 'critical',
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    id: 'aws-temp-key',
    provider: 'AWS Temporary Access Key',
    severity: 'high',
    pattern: /\bASIA[0-9A-Z]{16}\b/g,
  },
  {
    id: 'stripe-live-secret',
    provider: 'Stripe Live Secret Key',
    severity: 'critical',
    pattern: /\bsk_live_[0-9A-Za-z]{16,}\b/g,
  },
  {
    id: 'stripe-live-restricted',
    provider: 'Stripe Restricted Key',
    severity: 'critical',
    pattern: /\brk_live_[0-9A-Za-z]{16,}\b/g,
  },
  {
    id: 'stripe-webhook',
    provider: 'Stripe Webhook Secret',
    severity: 'high',
    pattern: /\bwhsec_[0-9A-Za-z]{20,}\b/g,
  },
  {
    id: 'github-pat',
    provider: 'GitHub Personal Access Token',
    severity: 'critical',
    pattern: /\bghp_[0-9A-Za-z]{36}\b/g,
  },
  {
    id: 'github-oauth',
    provider: 'GitHub OAuth Token',
    severity: 'critical',
    pattern: /\bgho_[0-9A-Za-z]{36}\b/g,
  },
  {
    id: 'github-fine-grained',
    provider: 'GitHub Fine-Grained PAT',
    severity: 'critical',
    pattern: /\bgithub_pat_[0-9A-Za-z_]{22,}\b/g,
  },
  {
    id: 'github-app-token',
    provider: 'GitHub App Token',
    severity: 'high',
    pattern: /\bgh[us]_[0-9A-Za-z]{36}\b/g,
  },
  {
    id: 'gitlab-pat',
    provider: 'GitLab Personal Access Token',
    severity: 'critical',
    pattern: /\bglpat-[0-9A-Za-z_-]{20,}\b/g,
  },
  {
    id: 'slack-token',
    provider: 'Slack Token',
    severity: 'critical',
    pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  },
  {
    id: 'slack-webhook',
    provider: 'Slack Webhook URL',
    severity: 'high',
    pattern: /https:\/\/hooks\.slack\.com\/services\/T[0-9A-Z]+\/B[0-9A-Z]+\/[0-9A-Za-z]+/g,
  },
  {
    id: 'discord-bot',
    provider: 'Discord Bot Token',
    severity: 'critical',
    pattern: /\b[MN][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,38}\b/g,
  },
  {
    id: 'telegram-bot',
    provider: 'Telegram Bot Token',
    severity: 'critical',
    pattern: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g,
  },
  {
    id: 'supabase-token',
    provider: 'Supabase Access Token',
    severity: 'critical',
    pattern: /\bsbp_[0-9a-f]{40}\b/g,
  },
  {
    id: 'npm-token',
    provider: 'NPM Access Token',
    severity: 'critical',
    pattern: /\bnpm_[0-9A-Za-z]{36}\b/g,
  },
  {
    id: 'sendgrid-key',
    provider: 'SendGrid API Key',
    severity: 'critical',
    pattern: /\bSG\.[0-9A-Za-z_-]{22}\.[0-9A-Za-z_-]{43}\b/g,
  },
  {
    id: 'twilio-key',
    provider: 'Twilio API Key',
    severity: 'high',
    pattern: /\bSK[0-9a-f]{32}\b/g,
  },
  {
    id: 'mailgun-key',
    provider: 'Mailgun API Key',
    severity: 'high',
    pattern: /(?<![A-Za-z0-9_-])key-[0-9a-f]{32}\b/g,
  },
  {
    id: 'huggingface-token',
    provider: 'Hugging Face Token',
    severity: 'high',
    pattern: /\bhf_[0-9A-Za-z]{30,}\b/g,
  },
  {
    id: 'groq-key',
    provider: 'Groq API Key',
    severity: 'critical',
    pattern: /\bgsk_[0-9A-Za-z]{40,}\b/g,
  },
  {
    id: 'perplexity-key',
    provider: 'Perplexity API Key',
    severity: 'critical',
    pattern: /\bpplx-[0-9A-Za-z]{40,}\b/g,
  },
  {
    id: 'linear-key',
    provider: 'Linear API Key',
    severity: 'high',
    pattern: /\blin_api_[0-9A-Za-z]{30,}\b/g,
  },
  {
    id: 'postgres-url',
    provider: 'PostgreSQL Credentials URL',
    severity: 'critical',
    pattern: /\bpostgres(?:ql)?:\/\/[^:\s/@'"]+:[^@\s'"]+@[^\s'"]+/gi,
  },
  {
    id: 'mongodb-url',
    provider: 'MongoDB Credentials URL',
    severity: 'critical',
    pattern: /\bmongodb(?:\+srv)?:\/\/[^:\s/@'"]+:[^@\s'"]+@[^\s'"]+/gi,
  },
  {
    id: 'redis-url',
    provider: 'Redis Credentials URL',
    severity: 'critical',
    pattern: /\brediss?:\/\/[^:\s/@'"]*:[^@\s'"]+@[^\s'"]+/gi,
  },
  {
    id: 'mysql-url',
    provider: 'MySQL Credentials URL',
    severity: 'critical',
    pattern: /\bmysql:\/\/[^:\s/@'"]+:[^@\s'"]+@[^\s'"]+/gi,
  },
  {
    id: 'jwt',
    provider: 'JSON Web Token (JWT)',
    severity: 'medium',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
]

const SENSITIVE_KEY_PATTERN =
  /(?:^|_)(?:SECRET|TOKEN|KEY|PASSWORD|PASSWD|PASS|CREDENTIAL|AUTH|DSN|PRIVATE|APIKEY|WEBHOOK|SIGNING|SALT|ENCRYPTION)(?:$|_)/i

const ENV_ASSIGNMENT_PATTERN = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(.*)$/

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^your[_-]/i,
  /^<[^>]+>$/,
  /^\$\{[^}]+\}$/,
  /^change[_-]?me$/i,
  /^replace[_-]?me$/i,
  /^placeholder$/i,
  /^example/i,
  /^sample/i,
  /^dummy/i,
  /^test(?:[_-]?key|[_-]?secret|[_-]?token)?$/i,
  /^x{3,}$/i,
  /^\*{3,}$/,
  /^localhost(?::\d+)?$/i,
  /^127\.0\.0\.1(?::\d+)?$/,
  /^(?:true|false|yes|no|on|off|null|none|undefined)$/i,
  /^-?\d+(?:\.\d+)?$/,
]

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  'vendor',
])

const SKIP_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp',
  '.pdf', '.zip', '.tar', '.gz', '.tgz', '.7z', '.rar',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp4', '.webm', '.mov', '.mp3', '.wav', '.ogg', '.flac',
  '.wasm', '.exe', '.dll', '.so', '.dylib', '.class', '.pyc', '.o', '.a',
  '.sqlite', '.db', '.lock',
])

export function shannonEntropy(value: string): number {
  if (!value) return 0
  const counts = new Map<string, number>()
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  const len = value.length
  let entropy = 0
  for (const count of counts.values()) {
    const p = count / len
    entropy -= p * Math.log2(p)
  }
  return entropy
}

export function maskSecret(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length <= 8) return '****'
  if (trimmed.startsWith('-----BEGIN')) {
    return `${trimmed.slice(0, 26)}...****`
  }
  const prefixLen = Math.min(8, Math.max(3, Math.floor(trimmed.length * 0.2)))
  const suffixLen = 4
  if (prefixLen + suffixLen >= trimmed.length) {
    return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`
  }
  return `${trimmed.slice(0, prefixLen)}****...${trimmed.slice(-suffixLen)}`
}

export function isObviousPlaceholder(value: string): boolean {
  const cleaned = unquoteEnvValue(value).trim()
  if (!cleaned) return true
  if (PLACEHOLDER_PATTERNS.some((re) => re.test(cleaned))) return true
  if (/your_[a-z0-9_]+_here/i.test(cleaned)) return true
  return false
}

function unquoteEnvValue(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1)
  }
  // Strip trailing inline comment for unquoted values
  const commentIdx = trimmed.indexOf(' #')
  return commentIdx >= 0 ? trimmed.slice(0, commentIdx).trim() : trimmed
}

export function shouldSkipScanPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').toLowerCase()
  const segments = normalized.split('/').filter(Boolean)
  for (const seg of segments.slice(0, -1)) {
    if (SKIP_DIRS.has(seg)) return true
  }
  const fileName = segments[segments.length - 1] ?? ''
  if (fileName === 'package-lock.json' || fileName === 'pnpm-lock.yaml' || fileName === 'yarn.lock') {
    return true
  }
  const dotIdx = fileName.lastIndexOf('.')
  if (dotIdx > 0) {
    const ext = fileName.slice(dotIdx)
    if (SKIP_EXTENSIONS.has(ext)) return true
  }
  return false
}

export function scanTextForSecrets(content: string, sourceName = '.env'): SecretFinding[] {
  const findings: SecretFinding[] = []
  const lines = content.split(/\r?\n/)

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i]
    const lineNum = i + 1
    const trimmed = lineText.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const envMatch = ENV_ASSIGNMENT_PATTERN.exec(lineText)
    const keyName = envMatch ? envMatch[2] : undefined
    const matchedSpans: Array<[number, number]> = []

    for (const rule of SECRET_RULES) {
      rule.pattern.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = rule.pattern.exec(lineText)) !== null) {
        const rawMatch = match[0]
        if (isObviousPlaceholder(rawMatch)) continue
        const start = match.index
        const end = start + rawMatch.length
        const overlaps = matchedSpans.some(([s, e]) => start < e && end > s)
        if (overlaps) continue
        matchedSpans.push([start, end])
        findings.push({
          ruleId: rule.id,
          provider: rule.provider,
          severity: rule.severity,
          source: sourceName,
          line: lineNum,
          maskedPreview: maskSecret(rawMatch),
          ...(keyName ? { keyName } : {}),
        })
      }
    }

    // Generic high-entropy secret assignment check if no explicit provider matched this line
    if (matchedSpans.length === 0 && envMatch) {
      const key = envMatch[2]
      const value = unquoteEnvValue(envMatch[4])
      if (
        SENSITIVE_KEY_PATTERN.test(key) &&
        value.length >= 16 &&
        !isObviousPlaceholder(value) &&
        !/^https?:\/\/localhost/i.test(value) &&
        shannonEntropy(value) >= 4.1
      ) {
        findings.push({
          ruleId: 'high-entropy-secret',
          provider: 'High-Entropy Secret',
          severity: 'high',
          source: sourceName,
          line: lineNum,
          maskedPreview: maskSecret(value),
          keyName: key,
        })
      }
    }
  }

  return findings
}

export function generateEnvExample(envText: string): string {
  const lines = envText.split(/\r?\n/)
  const output: string[] = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      output.push(line)
      continue
    }

    const match = ENV_ASSIGNMENT_PATTERN.exec(line)
    if (!match) {
      output.push(line)
      continue
    }

    const [, prefix, key, eq, rawValue] = match
    const unquoted = unquoteEnvValue(rawValue)
    const lineFindings = scanTextForSecrets(line, '.env')
    const isSensitive =
      lineFindings.length > 0 ||
      (SENSITIVE_KEY_PATTERN.test(key) && unquoted.length > 0 && !isObviousPlaceholder(unquoted))

    if (isSensitive) {
      const placeholder = `your_${key.toLowerCase()}_here`
      output.push(`${prefix}${key}${eq}${placeholder}`)
    } else {
      output.push(line)
    }
  }

  return output.join('\n')
}

export const SAMPLE_LEAKY_ENV = `# Application config (safe to keep)
NODE_ENV=development
PORT=3000
APP_NAME=without-tools-demo

# API keys & credentials (synthetic demo leaks!)
OPENAI_API_KEY=${['sk', 'proj', '9xK2mP7qR4tV8wZ1bN5cM3dF6gH0jL2kQ9a2f'].join('-')}
ANTHROPIC_API_KEY=${['sk', 'ant', 'api03', 'Zx9Qv7Lm2Np4Kr8Ts1Wy6Bc3Df5Gh0Jk8m4e'].join('-')}
STRIPE_SECRET_KEY=${['sk', 'live', '51Nx9Qv7Lm2Np4Kr8Ts1Wy6Bc3Df5Gh0Jk8m4e'].join('_')}
GITHUB_TOKEN=${'ghp_' + '1234567890abcdef1234567890abcdef9a2f'}
DATABASE_URL=postgresql://admin:Sup3rS3cr3tPass!@db.example.internal:5432/prod
JWT_SIGNING_SECRET=9f8e7d6c5b4a39281726354453627180a9b8c7d6e5f4
`

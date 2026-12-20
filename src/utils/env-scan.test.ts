import { describe, expect, it } from 'vitest'
import {
  SAMPLE_LEAKY_ENV,
  generateEnvExample,
  maskSecret,
  scanTextForSecrets,
  shannonEntropy,
  shouldSkipScanPath,
} from './env-scan'

describe('shannonEntropy', () => {
  it('returns 0 for empty or single-char strings', () => {
    expect(shannonEntropy('')).toBe(0)
    expect(shannonEntropy('aaaaaa')).toBe(0)
  })

  it('scores high-entropy secrets above 4.1', () => {
    expect(shannonEntropy('9xK2mP7qR4tV8wZ1bN5cM3dF6gH0jL2k')).toBeGreaterThan(4.1)
    expect(shannonEntropy('password')).toBeLessThan(3.5)
  })
})

describe('maskSecret', () => {
  it('masks middle of secrets while keeping short prefix and last 4 chars', () => {
    expect(maskSecret('sk-proj-9xK2mP7qR4tV8wZ1bN5cM3dF6gH0jL2kQ9a2f')).toBe('sk-proj-****...9a2f')
    expect(maskSecret('short')).toBe('****')
  })
})

describe('shouldSkipScanPath', () => {
  it('skips node_modules, .git, dist, lockfiles, and binaries', () => {
    expect(shouldSkipScanPath('node_modules/pkg/index.js')).toBe(true)
    expect(shouldSkipScanPath('.git/config')).toBe(true)
    expect(shouldSkipScanPath('dist/bundle.js')).toBe(true)
    expect(shouldSkipScanPath('package-lock.json')).toBe(true)
    expect(shouldSkipScanPath('assets/logo.png')).toBe(true)
  })

  it('allows .env and source files', () => {
    expect(shouldSkipScanPath('.env')).toBe(false)
    expect(shouldSkipScanPath('.env.local')).toBe(false)
    expect(shouldSkipScanPath('src/config.ts')).toBe(false)
  })
})

describe('scanTextForSecrets', () => {
  it('detects major provider keys, DB URLs, and private keys with masked previews', () => {
    const sample = [
      'OPENAI_API_KEY=' + ['sk', 'proj', '9xK2mP7qR4tV8wZ1bN5cM3dF6gH0jL2kQ9a2f'].join('-'),
      'ANTHROPIC_API_KEY=' + ['sk', 'ant', 'api03', 'Zx9Qv7Lm2Np4Kr8Ts1Wy6Bc3Df5Gh0Jk8m4e'].join('-'),
      'GEMINI_API_KEY=' + 'AIza' + 'SyD4xK2mP7qR4tV8wZ1bN5cM3dF6gH0jL2k',
      'AWS_ACCESS_KEY_ID=' + 'AKIA' + 'IOSFODNN7EXAMPLE',
      'STRIPE_KEY=' + ['sk', 'live', '51Nx9Qv7Lm2Np4Kr8Ts1Wy6Bc3Df5Gh0Jk'].join('_'),
      'GH_TOKEN=' + 'ghp_' + '1234567890abcdef1234567890abcdef9a2f',
      'SLACK_TOKEN=' + ['xoxb', '123456789012', '123456789012', 'aBcDeFgHiJkLmNoPqRsTuVwX'].join('-'),
      'DATABASE_URL=postgres://user:Secr3tPass@db.host:5432/app',
      '-----BEGIN OPENSSH PRIVATE KEY-----',
    ].join('\n')

    const findings = scanTextForSecrets(sample, '.env.production')
    expect(findings.length).toBe(9)
    expect(findings.map((f) => f.ruleId)).toEqual([
      'openai-proj',
      'anthropic',
      'google-api',
      'aws-access-key',
      'stripe-live-secret',
      'github-pat',
      'slack-token',
      'postgres-url',
      'private-key',
    ])
    expect(findings[0].source).toBe('.env.production')
    expect(findings[0].line).toBe(1)
    expect(findings[0].maskedPreview).toBe('sk-proj-****...9a2f')
    expect(findings[0].severity).toBe('critical')
  })

  it('detects generic high-entropy secret env assignments and ignores placeholders', () => {
    const content = [
      'APP_SECRET=9xK2mP7qR4tV8wZ1bN5cM3dF6gH0jL2k',
      'API_KEY=your_api_key_here',
      'DB_PASSWORD=changeme',
      'PORT=3000',
      'DEBUG=true',
      'HOST=localhost',
    ].join('\n')

    const findings = scanTextForSecrets(content, '.env')
    expect(findings).toHaveLength(1)
    expect(findings[0].ruleId).toBe('high-entropy-secret')
    expect(findings[0].keyName).toBe('APP_SECRET')
  })

  it('detects leaks in SAMPLE_LEAKY_ENV', () => {
    const findings = scanTextForSecrets(SAMPLE_LEAKY_ENV, '.env')
    expect(findings.length).toBeGreaterThanOrEqual(5)
  })
})

describe('generateEnvExample', () => {
  it('preserves comments, blank lines, and non-sensitive config while sanitizing secrets', () => {
    const result = generateEnvExample(SAMPLE_LEAKY_ENV)
    expect(result).toContain('# Application config (safe to keep)')
    expect(result).toContain('NODE_ENV=development')
    expect(result).toContain('PORT=3000')
    expect(result).toContain('OPENAI_API_KEY=your_openai_api_key_here')
    expect(result).toContain('ANTHROPIC_API_KEY=your_anthropic_api_key_here')
    expect(result).toContain('STRIPE_SECRET_KEY=your_stripe_secret_key_here')
    expect(result).toContain('GITHUB_TOKEN=your_github_token_here')
    expect(result).toContain('DATABASE_URL=your_database_url_here')
    expect(result).toContain('JWT_SIGNING_SECRET=your_jwt_signing_secret_here')
    expect(result).not.toContain('sk-proj-')
    expect(result).not.toContain('Sup3rS3cr3tPass')
  })
})

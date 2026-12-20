import { describe, expect, it } from 'vitest'
import { agentStatusText, safeUiErrorMessage } from './dom'

describe('agent-readable processing states', () => {
  it('uses the canonical German state words', () => {
    expect(agentStatusText('ready', 'de')).toBe('bereit')
    expect(agentStatusText('working', 'de')).toBe('arbeitet')
    expect(agentStatusText('done', 'de')).toBe('fertig')
    expect(agentStatusText('error', 'de', 'Datei unlesbar')).toBe('Fehler: Datei unlesbar')
  })

  it('uses equivalent English states', () => {
    expect(agentStatusText('ready', 'en')).toBe('ready')
    expect(agentStatusText('working', 'en')).toBe('working')
    expect(agentStatusText('done', 'en')).toBe('done')
    expect(agentStatusText('error', 'en', 'Unreadable file')).toBe('Error: Unreadable file')
  })
})

describe('UI error hygiene', () => {
  it('does not expose local paths or stack fragments', () => {
    expect(safeUiErrorMessage('Parser failed at /Users/name/project/parser.ts')).toBe('Fehler: Die lokale Verarbeitung ist fehlgeschlagen.')
  })

  it('keeps concise user-facing errors', () => {
    expect(safeUiErrorMessage('Fehler: Diese PDF ist beschädigt.')).toBe('Fehler: Diese PDF ist beschädigt.')
  })
})

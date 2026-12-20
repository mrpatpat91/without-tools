import { describe, expect, it } from 'vitest'
import {
  PENDING_DROP_TTL_MS,
  consumePendingDrop,
  injectPendingDrop,
  isPendingDropExpired,
  savePendingDrop,
} from './pending-drop'

describe('pending-drop expiration and safe fallback', () => {
  it('expires records strictly after the 2-minute TTL', () => {
    const now = 1_700_000_000_000
    expect(isPendingDropExpired({ createdAt: now }, now)).toBe(false)
    expect(isPendingDropExpired({ createdAt: now - PENDING_DROP_TTL_MS }, now)).toBe(false)
    expect(isPendingDropExpired({ createdAt: now - PENDING_DROP_TTL_MS - 1 }, now)).toBe(true)
    expect(isPendingDropExpired({ createdAt: Number.NaN }, now)).toBe(true)
  })

  it('returns false/null gracefully when IndexedDB is unavailable', async () => {
    const file = new File(['hello'], 'note.txt', { type: 'text/plain' })
    expect(await savePendingDrop({ toolId: 'diff', files: [file] })).toBe(false)
    expect(await consumePendingDrop('diff')).toBeNull()
  })

  it('injects pasted text into a text input and fires input/change events', async () => {
    const events: string[] = []
    const fakeInput = {
      value: '',
      disabled: false,
      dispatchEvent(event: Event) {
        events.push(event.type)
        return true
      },
    }
    const fakeRoot = {
      querySelectorAll: () => [],
      querySelector: (selector: string) => (selector === '#qr-text' ? fakeInput : null),
    } as unknown as ParentNode

    const result = await injectPendingDrop(fakeRoot, {
      toolId: 'qr',
      files: [],
      text: 'https://without.tools',
      createdAt: Date.now(),
    })

    expect(result.injectedText).toBe(true)
    expect(result.injectedFiles).toBe(0)
    expect(fakeInput.value).toBe('https://without.tools')
    expect(events).toEqual(['input', 'change'])
  })

  it('reads a dropped text/markdown file directly into a textarea when no file input exists', async () => {
    const events: string[] = []
    const fakeTextarea = {
      value: '',
      disabled: false,
      dispatchEvent(event: Event) {
        events.push(event.type)
        return true
      },
    }
    const fakeRoot = {
      querySelectorAll: () => [],
      querySelector: (selector: string) => (selector === '#wordcount-input' ? fakeTextarea : null),
    } as unknown as ParentNode

    const file = new File(['Hello local world'], 'draft.txt', { type: 'text/plain' })
    const result = await injectPendingDrop(fakeRoot, {
      toolId: 'wordcount',
      files: [file],
      createdAt: Date.now(),
    })

    expect(result.injectedFiles).toBe(1)
    expect(result.injectedText).toBe(true)
    expect(result.label).toBe('draft.txt')
    expect(fakeTextarea.value).toBe('Hello local world')
    expect(events).toEqual(['input', 'change'])
  })

  it('switches jwtbase64 to url mode and targets #url-input when a URL is pasted', async () => {
    const modeEvents: string[] = []
    const urlEvents: string[] = []
    const fakeMode = {
      value: 'jwt',
      disabled: false,
      dispatchEvent(event: Event) {
        modeEvents.push(event.type)
        return true
      },
    }
    const fakeUrlInput = {
      value: '',
      disabled: false,
      dispatchEvent(event: Event) {
        urlEvents.push(event.type)
        return true
      },
    }
    const fakeRoot = {
      querySelectorAll: () => [],
      querySelector: (selector: string) => {
        if (selector === '#jwtbase64-mode') return fakeMode
        if (selector === '#url-input') return fakeUrlInput
        return null
      },
    } as unknown as ParentNode

    const result = await injectPendingDrop(fakeRoot, {
      toolId: 'jwtbase64',
      files: [],
      text: 'https://without.tools/?a=1&b=hello%20world',
      createdAt: Date.now(),
    })

    expect(result.injectedText).toBe(true)
    expect(fakeMode.value).toBe('url')
    expect(modeEvents).toEqual(['change'])
    expect(fakeUrlInput.value).toBe('https://without.tools/?a=1&b=hello%20world')
    expect(urlEvents).toEqual(['input', 'change'])
  })
})

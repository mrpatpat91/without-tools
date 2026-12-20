import { describe, expect, it } from 'vitest'
import pageTemplate from '../index.html?raw'

describe('analytics-free production template', () => {
  it('does not load Umami or expose its former website identifier', () => {
    expect(pageTemplate).not.toMatch(/stats\.without\.tools|umami|data-website-id/i)
    expect(pageTemplate).not.toMatch(/<script\b[^>]*\bsrc=["']https?:\/\//i)
  })
})

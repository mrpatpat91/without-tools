import { describe, expect, it } from 'vitest'
import { DEMO_DOXX_TEXT, cleanLinksInText, cleanUrl } from './link-clean'

describe('cleanUrl', () => {
  it('strips Instagram igsh and utm trackers while classifying igsh as doxx', () => {
    const res = cleanUrl(
      'https://www.instagram.com/reel/C8xYz12AbCd/?igsh=MW9kZ3h2bW5xZzB1ZQ==&utm_source=ig_web_copy_link',
    )
    expect(res.cleanedUrl).toBe('https://www.instagram.com/reel/C8xYz12AbCd/')
    expect(res.doxxParamsRemoved.map((p) => p.key)).toEqual(['igsh'])
    expect(res.trackerParamsRemoved.map((p) => p.key)).toEqual(['utm_source'])
  })

  it('strips TikTok doxx params (_t, _r, sec_uid, checksum, share_*)', () => {
    const res = cleanUrl(
      'https://www.tiktok.com/@user/video/123456?_t=8nX9&_r=1&sec_uid=abc&checksum=xyz&share_app_id=1233',
    )
    expect(res.cleanedUrl).toBe('https://www.tiktok.com/@user/video/123456')
    expect(res.doxxParamsRemoved).toHaveLength(5)
  })

  it('strips YouTube si and feature while preserving v and t', () => {
    const res = cleanUrl(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=AbCdEf12345&feature=shared',
    )
    expect(res.cleanedUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')
    expect(res.doxxParamsRemoved.map((p) => p.key)).toEqual(['si', 'feature'])
  })

  it('strips X/Twitter s and t params as doxx', () => {
    const res = cleanUrl('https://x.com/user/status/123456789?s=20&t=AbCdEf')
    expect(res.cleanedUrl).toBe('https://x.com/user/status/123456789')
    expect(res.doxxParamsRemoved.map((p) => p.key)).toEqual(['s', 't'])
  })

  it('cleans Amazon product URLs down to /dp/{ASIN} and strips referral params', () => {
    const res = cleanUrl(
      'https://www.amazon.de/Apple-AirTag-4er-Pack/dp/B0935DN1BN/ref=sr_1_1?crid=2X9K1&dib=eyJ2IjoiMSJ9&keywords=airtag&qid=1733480000&sprefix=airtag&sr=8-1&tag=aff-21',
    )
    expect(res.cleanedUrl).toBe('https://www.amazon.de/dp/B0935DN1BN')
    expect(res.trackerParamsRemoved.length).toBeGreaterThanOrEqual(7)
  })

  it('preserves functional query params on Google and GitHub', () => {
    expect(cleanUrl('https://www.google.com/search?q=without+tools&gclid=123').cleanedUrl).toBe(
      'https://www.google.com/search?q=without+tools',
    )
    expect(cleanUrl('https://github.com/org/repo?tab=readme-ov-file&page=2&utm_medium=social').cleanedUrl).toBe(
      'https://github.com/org/repo?tab=readme-ov-file&page=2',
    )
  })
})

describe('cleanLinksInText', () => {
  it('cleans multiple links inside a message and preserves surrounding text', () => {
    const res = cleanLinksInText(DEMO_DOXX_TEXT)
    expect(res.urlsFound).toBe(4)
    expect(res.doxxParamsRemoved.length).toBeGreaterThanOrEqual(6)
    expect(res.trackerParamsRemoved.length).toBeGreaterThanOrEqual(8)
    expect(res.cleanedText).toContain('https://www.instagram.com/reel/C8xYz12AbCd/')
    expect(res.cleanedText).toContain('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')
    expect(res.cleanedText).toContain('https://www.amazon.de/dp/B0935DN1BN')
    expect(res.cleanedText).not.toContain('igsh=')
    expect(res.cleanedText).not.toContain('sec_uid=')
  })
})

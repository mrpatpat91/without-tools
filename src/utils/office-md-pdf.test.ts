import { describe, expect, it } from 'vitest'
import { wrapText } from './office-md-pdf'

describe('wrapText', () => {
  const m = (s: string): number => s.length
  it('wraps at width and hard-breaks long words', () => {
    expect(wrapText('aaa bbb ccc', m, 7)).toEqual(['aaa bbb', 'ccc'])
    expect(wrapText('abcdefghij', m, 4).join('')).toBe('abcdefghij')
  })
})

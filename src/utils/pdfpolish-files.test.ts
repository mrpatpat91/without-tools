import { describe, expect, it } from 'vitest'
import { moveItem } from './pdfpolish-files'

describe('moveItem', () => {
  it('moves forward and backward', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
  })
  it('ignores invalid indexes without mutating', () => {
    const source = ['a', 'b']
    expect(moveItem(source, 0, 5)).toEqual(['a', 'b'])
    expect(source).toEqual(['a', 'b'])
  })
})

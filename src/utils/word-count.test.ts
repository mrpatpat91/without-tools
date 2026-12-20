import { describe, expect, it } from 'vitest'
import { analyzeText, transformText } from './word-count'

describe('word-count and text transforms', () => {
  it('accurately counts words, characters, sentences, paragraphs and top words', () => {
    const metrics = analyzeText('Hello world! Hello again.\n\nSecond paragraph here.', 'en')
    expect(metrics.words).toBe(7)
    expect(metrics.sentences).toBe(3)
    expect(metrics.paragraphs).toBe(2)
    expect(metrics.lines).toBe(3)
    expect(metrics.topWords[0]).toEqual({ word: 'hello', count: 2 })
  })

  it('converts cases and cleans lines deterministically', () => {
    expect(transformText('hello world_example', 'camel', 'en')).toBe('helloWorldExample')
    expect(transformText('helloWorld Example', 'snake', 'en')).toBe('hello_world_example')
    expect(transformText('helloWorld Example', 'kebab', 'en')).toBe('hello-world-example')
    expect(transformText('b\na\nb\n\nc', 'remove-empty', 'en')).toBe('b\na\nb\nc')
    expect(transformText('b\na\nb', 'dedupe-lines', 'en')).toBe('b\na')
    expect(transformText('b\nc\na', 'sort-lines', 'en')).toBe('a\nb\nc')
  })
})

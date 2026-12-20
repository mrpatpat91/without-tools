import { expect, it } from 'vitest'
import { decodeTextWithFallback, detectDelimiter } from './office-decode'

it('falls back to windows-1252', () => {
  expect(decodeTextWithFallback(new Uint8Array([0x4d, 0xfc, 0x6c])).text).toBe('Mül')
  expect(decodeTextWithFallback(new TextEncoder().encode('Mül')).encoding).toBe('utf-8')
})
it('detects delimiters', () => {
  expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';')
  expect(detectDelimiter('abc')).toBe(',')
})

import { decodeCsvBytes } from './office-decode'
it('pins delimiter via sep= directive', () => {
  expect(decodeCsvBytes(new TextEncoder().encode('a;b\n1;2'))).toBe('sep=;\na;b\n1;2')
  expect(decodeCsvBytes(new TextEncoder().encode('a;b'), '|')).toBe('sep=|\na;b')
  expect(decodeCsvBytes(new TextEncoder().encode('sep=;\na;b'))).toBe('sep=;\na;b')
})

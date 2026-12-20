import { describe, expect, it } from 'vitest'
import { generateIds, generateNanoId, generateUlid, generateUuidV4, generateUuidV7, inspectId } from './uuid-gen'

describe('uuid-gen', () => {
  it('generates valid UUID v4 with and without hyphens', () => {
    const id = generateUuidV4()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    const compact = generateUuidV4({ hyphens: false, uppercase: true })
    expect(compact).toMatch(/^[0-9A-F]{32}$/)
    expect(inspectId(id)).toMatchObject({ valid: true, kind: 'UUID', version: 4 })
  })

  it('generates timestamp-ordered UUID v7 and inspects exact timestamp', () => {
    const ts = 1735689600123
    const id = generateUuidV7({ nowMs: ts })
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    const inspected = inspectId(id)
    expect(inspected.valid).toBe(true)
    expect(inspected.version).toBe(7)
    expect(inspected.timestampMs).toBe(ts)
    expect(inspected.iso).toBe(new Date(ts).toISOString())
  })

  it('generates valid ULID and extracts timestamp', () => {
    const ts = 1735689600456
    const id = generateUlid({ nowMs: ts })
    expect(id).toHaveLength(26)
    const inspected = inspectId(id)
    expect(inspected.valid).toBe(true)
    expect(inspected.kind).toBe('ULID')
    expect(inspected.timestampMs).toBe(ts)
  })

  it('generates NanoID with configured length and bulk batches', () => {
    expect(generateNanoId(12)).toMatch(/^[A-Za-z0-9_-]{12}$/)
    const batch = generateIds({ kind: 'uuid-v7', count: 25 })
    expect(batch).toHaveLength(25)
    expect(new Set(batch).size).toBe(25)
  })
})

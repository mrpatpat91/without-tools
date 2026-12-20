import type {
  ToolParameterDefinition,
  ToolParameterValue,
  ToolParameterValues,
} from '../types'

/**
 * Removed catalog parameters that can still occur in previously shared URLs.
 * They are accepted only for the original tool, with their exact former enum
 * values, so the tool can explain that the setting is no longer implemented.
 * They are not re-published as supported parameters or applied to controls.
 */
const legacyToolParameterDefinitions: Readonly<Record<string, readonly ToolParameterDefinition[]>> = {
  voice: [{ name: 'model', type: 'enum', values: ['tiny', 'base'] }],
  videoaudio: [{ name: 'bitrate_kbps', type: 'enum', values: ['96', '192', '320'] }],
  audioprocess: [{ name: 'format', type: 'enum', values: ['mp3', 'wav', 'm4a'] }],
}

/**
 * Reads only declared, single-value query parameters. Invalid, duplicated and
 * unknown values are intentionally ignored so a shared URL can never put a
 * tool into an error state or start processing on its own.
 */
export function parseToolParameters(
  definitions: readonly ToolParameterDefinition[],
  searchParams: URLSearchParams,
): ToolParameterValues {
  const parsed: Record<string, ToolParameterValue> = {}
  for (const definition of definitions) {
    const values = searchParams.getAll(definition.name)
    if (values.length !== 1) continue
    const value = parseToolParameter(definition, values[0])
    if (value !== undefined) parsed[definition.name] = value
  }
  return Object.freeze(parsed)
}

/**
 * Parses the current route contract plus a tightly bounded compatibility
 * allowlist for removed values that need an explicit, visible migration note.
 * Current definitions win if a name is ever reintroduced.
 */
export function parseRouteToolParameters(
  toolId: string,
  definitions: readonly ToolParameterDefinition[],
  searchParams: URLSearchParams,
): ToolParameterValues {
  const currentNames = new Set(definitions.map((definition) => definition.name))
  const legacyDefinitions = (legacyToolParameterDefinitions[toolId] ?? [])
    .filter((definition) => !currentNames.has(definition.name))
  return Object.freeze({
    ...parseToolParameters(legacyDefinitions, searchParams),
    ...parseToolParameters(definitions, searchParams),
  })
}

export function parseToolParameter(
  definition: ToolParameterDefinition,
  rawValue: string,
): ToolParameterValue | undefined {
  if (definition.type === 'enum') {
    return definition.values?.includes(rawValue) ? rawValue : undefined
  }
  if (definition.type === 'boolean') {
    if (rawValue === 'true' || rawValue === '1') return true
    if (rawValue === 'false' || rawValue === '0') return false
    return undefined
  }
  if (definition.type === 'string') {
    if (definition.max_length === undefined || rawValue.length > definition.max_length) return undefined
    if (definition.pattern !== undefined) {
      try {
        if (!new RegExp(definition.pattern, 'u').test(rawValue)) return undefined
      } catch {
        return undefined
      }
    }
    return rawValue
  }

  if (definition.type === 'integer' && !/^-?\d+$/.test(rawValue)) return undefined
  if (definition.type === 'number' && rawValue.trim() === '') return undefined
  const value = Number(rawValue)
  if (!Number.isFinite(value)) return undefined
  if (definition.type === 'integer' && !Number.isSafeInteger(value)) return undefined
  if (definition.min !== undefined && value < definition.min) return undefined
  if (definition.max !== undefined && value > definition.max) return undefined
  return value
}

/**
 * Applies validated defaults without dispatching input/change events. This is
 * deliberate: deep links configure visible controls but never trigger work.
 */
export function applyToolParameters(
  root: ParentNode,
  definitions: readonly ToolParameterDefinition[],
  values: ToolParameterValues,
): string[] {
  const applied: string[] = []
  const controls = Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    'input[id], select[id], textarea[id]',
  ))

  for (const definition of definitions) {
    const value = values[definition.name]
    if (value === undefined || !definition.control_id) continue
    const control = controls.find((candidate) => candidate.id === definition.control_id)
    if (!control) continue

    if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      if (typeof value !== 'boolean') continue
      control.checked = value
    } else if (control instanceof HTMLInputElement && control.type === 'radio') {
      const radios = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'))
        .filter((candidate) => candidate.name === control.name)
      const selected = radios.find((candidate) => candidate.value === String(value))
      if (!selected) continue
      radios.forEach((candidate) => { candidate.checked = candidate === selected })
      selected.dataset.queryDefault = 'true'
      applied.push(definition.name)
      continue
    } else {
      const queryValues = control.dataset.queryValues?.split(',').map((candidate) => candidate.trim()) ?? []
      const mappedIndex = queryValues.indexOf(String(value))
      const next = mappedIndex >= 0 ? String(mappedIndex) : String(value)
      if (control instanceof HTMLSelectElement && !Array.from(control.options).some((option) => option.value === next)) continue
      control.value = next
    }

    control.dataset.queryDefault = 'true'
    applied.push(definition.name)
  }
  return applied
}

import type { ToolModule, ToolRoute } from './types'

const modules = import.meta.glob<ToolModule>([
  './tools/*.ts',
])

export async function loadTool(id: string, status: ToolRoute['status']): Promise<ToolModule> {
  const comingSoon = modules['./tools/coming-soon.ts']
  const loader = status === 'soon' ? comingSoon : modules[`./tools/${id}.ts`] ?? comingSoon
  if (!loader) throw new Error('Werkzeugmodul fehlt.')
  return loader()
}

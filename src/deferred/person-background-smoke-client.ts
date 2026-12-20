import { mount } from './person-background'
import type { ToolRoute } from '../types'
import { hasLocalWebGlSupport } from '../utils/person-background'

const root = document.querySelector<HTMLElement>('#tool-root')
const report = document.querySelector<HTMLElement>('#smoke')
if (!root || !report) throw new Error('Person-background smoke page is incomplete.')
const mountRoot = root

const route = {
  id: 'background', slug: 'remove-background',
  inputLimits: { max_input_bytes: 52_428_800, max_files: 1, max_total_bytes: 52_428_800 },
  accepts: ['image/jpeg'], produces: ['image/png'], params: [], status: 'ready', localProcessing: true,
} as unknown as ToolRoute
for (let attempt = 0; attempt < 100 && !hasLocalWebGlSupport(); attempt += 1) {
  await new Promise((resolve) => window.setTimeout(resolve, 50))
}
const dispose = mount({ root: mountRoot, route, locale: 'en', params: {} })

const phaseSnapshot = (): string => {
  const status = mountRoot.querySelector('#background-status')?.textContent?.trim() || '<empty>'
  const result = mountRoot.querySelector('#background-result a[download]') ? 'download-present' : 'no-download'
  const requests = (window as unknown as { __personSmokeRequests?: string[] }).__personSmokeRequests?.filter((path) => /person-background\/.*(?:model\.json|shard)/u.test(path)).length ?? 0
  return `status=${JSON.stringify(status)}; result=${result}; model-requests=${requests}`
}

const waitFor = async (predicate: () => boolean, timeout = 60_000, phase = 'person-background UI'): Promise<void> => {
  const start = performance.now()
  while (!predicate()) {
    if (performance.now() - start > timeout) throw new Error(`Timed out waiting for ${phase}; ${phaseSnapshot()}`)
    await new Promise((resolve) => window.setTimeout(resolve, 50))
  }
}

async function select(path: string, name: string, declaredSize?: number): Promise<void> {
  const blob = await fetch(path).then((response) => response.blob())
  const transfer = new DataTransfer()
  const file = new File([blob], name, { type: 'image/jpeg' })
  if (declaredSize !== undefined) Object.defineProperty(file, 'size', { value: declaredSize, configurable: true })
  transfer.items.add(file)
  const input = mountRoot.querySelector<HTMLInputElement>('#background-file')
  if (!input) throw new Error('Person-background input is missing.')
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  if (declaredSize === undefined || declaredSize === 50 * 1024 * 1024) await waitFor(() => !mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled, 5_000)
}

async function verifyAlpha(): Promise<void> {
  const link = mountRoot.querySelector<HTMLAnchorElement>('#background-result a[download]')
  if (!link?.href.startsWith('blob:') || !link.download.endsWith('-person.png')) throw new Error('Missing local transparent PNG.')
  const blob = (window as unknown as { __personSmokeBlobs?: Map<string, Blob> }).__personSmokeBlobs?.get(link.href)
  if (!blob) throw new Error('The emitted result URL is not backed by the locally produced Blob.')
  if (!blob.size || blob.size > 64 * 1024 * 1024) throw new Error('PNG output is missing or exceeds its bound.')
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Unable to inspect local PNG alpha.')
  context.drawImage(bitmap, 0, 0)
  const alpha = context.getImageData(0, 0, canvas.width, canvas.height).data
  let transparent = 0
  let opaque = 0
  let opaqueWithSourceColor = 0
  for (let index = 3; index < alpha.length; index += 4) {
    if (alpha[index] === 0) transparent += 1
    if (alpha[index] > 0) {
      opaque += 1
      if (alpha[index - 3] > 0 || alpha[index - 2] > 0 || alpha[index - 1] > 0) opaqueWithSourceColor += 1
    }
  }
  bitmap.close()
  if (!transparent || !opaque || !opaqueWithSourceColor) throw new Error('PNG alpha or retained source color is trivial.')
  // The reviewed fixture has a person in its right/lower quadrant and open
  // background in each corner. Source-coordinate samples catch a shifted or
  // opaque matte without assuming the subject is centered.
  const sample = (x: number, y: number) => Array.from(alpha.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 4))
  const corner = sample(0, 0)
  const subject = sample(Math.floor(canvas.width * 0.76), Math.floor(canvas.height * 0.64))
  if (corner[3] !== 0 || subject[3] < 200) throw new Error(`PNG subject/background coordinate alpha is implausible: corner=${corner.join(',')}; subject=${subject.join(',')}.`)
}

try {
  if (mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled !== true) throw new Error('Start control must be disabled before a valid explicit selection.')
  const modelRequests = () => (window as unknown as { __personSmokeRequests?: string[] }).__personSmokeRequests?.filter((path) => /person-background\/.*(?:model\.json|shard)/u.test(path)).length ?? 0
  await select('/fixtures/person-walking.jpg', 'exact-boundary.jpg', 50 * 1024 * 1024)
  if (mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled) throw new Error('Exact 50 MiB declared size was rejected.')
  await select('/fixtures/person-walking.jpg', 'over.jpg', 50 * 1024 * 1024 + 1)
  if (!mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled || modelRequests() !== 0) throw new Error('Over-cap declared size reached the model gate.')
  await select('/fixtures/person-walking.jpg', 'zero.jpg', 0)
  if (!mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled || modelRequests() !== 0) throw new Error('Zero declared size reached the model gate.')
  await select('/fixtures/person-walking.jpg', 'unsafe.jpg', Number.MAX_SAFE_INTEGER)
  if (!mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled || modelRequests() !== 0) throw new Error('Unsafe declared size reached the model gate.')
  await select('/fixtures/person-walking.jpg', 'person.jpg')
  mountRoot.querySelector<HTMLButtonElement>('#background-go')?.click()
  await waitFor(() => (window as unknown as { __personSmokeRequests?: string[] }).__personSmokeRequests?.some((path) => path.endsWith('/model.json')) === true, 30_000)
  // Selecting another file while its delayed fixed-model response is pending
  // must serialize the old teardown and leave exactly the new selection ready.
  await select('/fixtures/landscape.jpg', 'landscape.jpg')
  await waitFor(() => !mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled, 30_000)
  if (mountRoot.querySelector('#background-result a[download]')) throw new Error('Replacement retained a stale output.')
  mountRoot.querySelector<HTMLButtonElement>('#background-go')?.click()
  await waitFor(() => !mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled && mountRoot.querySelector<HTMLButtonElement>('#background-cancel')?.hidden === true, 180_000, 'negative fixture inference completion')
  if (!/no prominent person/iu.test(mountRoot.querySelector('#background-status')?.textContent ?? '')) throw new Error(`Negative fixture did not reach the explicit no-person result; ${phaseSnapshot()}`)
  if (mountRoot.querySelector('#background-result a[download]')) throw new Error('Negative fixture produced misleading output.')

  await select('/fixtures/person-walking.jpg', 'person.jpg')
  mountRoot.querySelector<HTMLButtonElement>('#background-go')?.click()
  await waitFor(() => /separating prominent people/iu.test(mountRoot.querySelector('#background-status')?.textContent ?? ''), 30_000)
  // This is after the real emitted runtime has loaded its model and entered
  // segmentation, unlike the earlier delayed-fetch replacement. Readback
  // itself is intentionally not hooked; the runtime's unit test owns its
  // deterministic late-TypedArray wipe proof.
  await select('/fixtures/landscape.jpg', 'during-processing.jpg')
  await waitFor(() => !mountRoot.querySelector<HTMLButtonElement>('#background-go')?.disabled, 30_000)
  if (mountRoot.querySelector('#background-result a[download]') || /transparent PNG is ready/iu.test(mountRoot.querySelector('#background-status')?.textContent ?? '')) throw new Error('Processing replacement published a stale result or status.')

  await select('/fixtures/person-walking.jpg', 'person.jpg')
  mountRoot.querySelector<HTMLButtonElement>('#background-go')?.click()
  await waitFor(() => Boolean(mountRoot.querySelector('#background-result a[download]')), 90_000)
  await verifyAlpha()

  document.body.dataset.smoke = 'ok'
  report.textContent = 'delayed-model replacement; positive transparent PNG; negative rejected'
} catch (error) {
  document.body.dataset.smoke = 'error'
  report.textContent = error instanceof Error ? error.stack ?? error.message : String(error)
} finally {
  dispose()
}

import type { InferenceSession, Tensor as OrtTensor } from 'onnxruntime-web'
import { SESR_INPUT_EDGE, SESR_OUTPUT_EDGE } from '../utils/upscale'
import {
  MAX_UPSCALE_MODEL_BYTES,
  UPSCALE_MODEL_URL,
  UPSCALE_ORT_RUNTIME_BASE,
  readBoundedResponse,
  type UpscaleExecutionProvider,
  type UpscaleWorkerRequest,
  type UpscaleWorkerResponse,
} from '../utils/upscale-worker-protocol'
import { sameOriginWorkerURL } from '../utils/worker-url'

interface UpscaleWorkerScope {
  location: { href: string; origin: string }
  postMessage(message: UpscaleWorkerResponse, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent<UpscaleWorkerRequest>) => void): void
}

interface WorkerRuntime {
  ort: { Tensor: typeof import('onnxruntime-web').Tensor }
  session: InferenceSession
  provider: UpscaleExecutionProvider
}

const workerScope = globalThis as unknown as UpscaleWorkerScope
let runtime: WorkerRuntime | null = null

workerScope.addEventListener('message', ({ data }) => {
  void handleMessage(data)
})

async function handleMessage(request: UpscaleWorkerRequest): Promise<void> {
  if (!request || typeof request !== 'object') return
  if (request.kind === 'init') {
    try {
      const initialized = await ensureRuntime(request.preferWebGpu)
      workerScope.postMessage({ ok: true, kind: 'init', provider: initialized.provider })
    } catch (error) {
      workerScope.postMessage({
        ok: false,
        kind: 'init',
        message: error instanceof Error ? error.message : 'Local AI runtime could not start.',
      })
    }
    return
  }

  if (request.kind === 'tile') {
    let inputTensor: OrtTensor | null = null
    let outputTensor: OrtTensor | null = null
    try {
      const active = runtime ?? await ensureRuntime(true)
      if (request.inputWidth !== SESR_INPUT_EDGE || request.inputHeight !== SESR_INPUT_EDGE) {
        throw new Error('Unexpected tile input dimensions.')
      }
      const inputData = new Float32Array(request.input)
      inputTensor = new active.ort.Tensor('float32', inputData, [1, 3, request.inputHeight, request.inputWidth])
      const outputs = await active.session.run({ [active.session.inputNames[0]]: inputTensor })
      outputTensor = outputs[active.session.outputNames[0]] ?? null
      if (!outputTensor) throw new Error('Model output is missing.')
      const outputData = await outputTensor.getData()
      if (!(outputData instanceof Float32Array)) throw new Error('Unexpected model output.')
      const [, channels, tensorHeight, tensorWidth] = outputTensor.dims
      if (channels !== 3 || tensorWidth !== SESR_OUTPUT_EDGE || tensorHeight !== SESR_OUTPUT_EDGE) {
        throw new Error('Unexpected model output dimensions.')
      }
      const owned = new Float32Array(outputData)
      workerScope.postMessage(
        { ok: true, kind: 'tile', id: request.id, output: owned.buffer, width: tensorWidth, height: tensorHeight },
        [owned.buffer],
      )
    } catch (error) {
      workerScope.postMessage({
        ok: false,
        kind: 'tile',
        id: request.id,
        message: error instanceof Error ? error.message : 'Tile inference failed.',
      })
    } finally {
      outputTensor?.dispose()
      inputTensor?.dispose()
    }
  }
}

async function ensureRuntime(preferWebGpu: boolean): Promise<WorkerRuntime> {
  if (runtime) return runtime
  const runtimeBase = sameOriginWorkerURL(UPSCALE_ORT_RUNTIME_BASE, workerScope.location)
  const wasmUrl = sameOriginWorkerURL(`${UPSCALE_ORT_RUNTIME_BASE}ort-wasm-simd.jsep.wasm`, workerScope.location)
  const mjsUrl = sameOriginWorkerURL(`${UPSCALE_ORT_RUNTIME_BASE}ort-wasm-simd.jsep.mjs`, workerScope.location)
  const modelUrl = sameOriginWorkerURL(UPSCALE_MODEL_URL, workerScope.location)
  if (!runtimeBase) throw new Error('Only local runtime files are allowed.')

  const response = await fetch(modelUrl, { credentials: 'same-origin' })
  if (!response.ok) throw new Error('Local model is unavailable.')
  const model = await readBoundedResponse(response, MAX_UPSCALE_MODEL_BYTES)

  const canTryWebGpu = preferWebGpu && await hasUsableWebGpu()
  if (canTryWebGpu) {
    try {
      const ort = await import('onnxruntime-web/webgpu')
      configureSingleThreadOrt(ort, wasmUrl, mjsUrl)
      const session = await ort.InferenceSession.create(model, {
        executionProviders: ['webgpu'],
        graphOptimizationLevel: 'all',
      })
      runtime = { ort, session, provider: 'webgpu' }
      return runtime
    } catch {
      // Fall back transparently to the pinned single-thread WASM CPU provider.
    }
  }

  const ort = await import('onnxruntime-web/wasm')
  configureSingleThreadOrt(ort, wasmUrl, mjsUrl)
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    executionMode: 'sequential',
    graphOptimizationLevel: 'all',
  })
  runtime = { ort, session, provider: 'wasm' }
  return runtime
}

function configureSingleThreadOrt(
  ort: typeof import('onnxruntime-web/wasm') | typeof import('onnxruntime-web/webgpu'),
  wasmUrl: string,
  mjsUrl: string,
): void {
  ort.env.logLevel = 'error'
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl }
}

async function hasUsableWebGpu(): Promise<boolean> {
  const nav = globalThis.navigator as (Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } }) | undefined
  if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') return false
  try {
    return Boolean(await nav.gpu.requestAdapter())
  } catch {
    return false
  }
}

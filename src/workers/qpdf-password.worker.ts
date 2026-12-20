import createQpdfModule from '../vendor/qpdf/qpdf.js'
import {
  MAX_PDF_PASSWORD_INPUT_BYTES,
  MAX_PDF_PASSWORD_OUTPUT_BYTES,
  createEncryptionResponseFile,
  createOwnerPassword,
  createPasswordFile,
  isPlausiblePDF,
} from '../utils/pdf-password-core'
import type {
  PdfPasswordWorkerErrorCode,
  PdfPasswordWorkerRequest,
  PdfPasswordWorkerResponse,
} from '../utils/pdf-password-core'
import { sameOriginWorkerURL } from '../utils/worker-url'

interface DedicatedWorkerLike {
  onmessage: ((event: MessageEvent<PdfPasswordWorkerRequest>) => void) | null
  postMessage(message: PdfPasswordWorkerResponse, transfer?: Transferable[]): void
}

const workerScope = globalThis as unknown as DedicatedWorkerLike

workerScope.onmessage = ({ data }) => {
  void processRequest(data)
}

async function processRequest(request: PdfPasswordWorkerRequest): Promise<void> {
  let inputBytes: Uint8Array | null = null
  try {
    if (!(request.input instanceof ArrayBuffer) || request.input.byteLength < 8) {
      postError('processing-failed')
      return
    }
    if (request.input.byteLength > MAX_PDF_PASSWORD_INPUT_BYTES) {
      postError('input-too-large')
      return
    }
    inputBytes = new Uint8Array(request.input)
    if (!isPlausiblePDF(inputBytes)) {
      postError('processing-failed')
      return
    }
    const wasmURL = sameOriginWorkerURL(request.wasmUrl, globalThis.location)
    const qpdf = await createQpdfModule({
      locateFile: (filename) => filename.endsWith('.wasm') ? wasmURL : filename,
    })
    const fileSystem = qpdf.FS
    fileSystem.writeFile('/input.pdf', inputBytes)

    let args: string[]
    if (request.operation === 'encrypt') {
      const random = new Uint8Array(32)
      crypto.getRandomValues(random)
      fileSystem.writeFile('/options.txt', createEncryptionResponseFile(request.password, createOwnerPassword(random)))
      random.fill(0)
      args = ['@/options.txt']
    } else {
      fileSystem.writeFile('/password.txt', createPasswordFile(request.password))
      args = ['--password-file=/password.txt', '--decrypt', '/input.pdf', '/output.pdf']
    }

    const exitCode = qpdf.callMain(args)
    if (exitCode !== 0 && exitCode !== 3) {
      postError(request.operation === 'encrypt' ? 'encrypt-failed' : 'decrypt-failed')
      return
    }

    let outputView: Uint8Array
    try {
      outputView = fileSystem.readFile('/output.pdf')
    } catch {
      postError('processing-failed')
      return
    }
    if (outputView.byteLength < 8 || outputView.byteLength > MAX_PDF_PASSWORD_OUTPUT_BYTES) {
      postError('output-too-large')
      return
    }
    if (!isPlausiblePDF(outputView)) {
      postError('processing-failed')
      return
    }
    const output = new Uint8Array(outputView.byteLength)
    output.set(outputView)
    safeUnlink(fileSystem, '/options.txt')
    safeUnlink(fileSystem, '/password.txt')
    safeUnlink(fileSystem, '/input.pdf')
    safeUnlink(fileSystem, '/output.pdf')
    inputBytes.fill(0)
    inputBytes = null
    workerScope.postMessage({ ok: true, output: output.buffer }, [output.buffer])
  } catch (error) {
    postError(isMemoryError(error) ? 'out-of-memory' : isWasmError(error) ? 'wasm-unavailable' : 'processing-failed')
  } finally {
    inputBytes?.fill(0)
  }
}

function safeUnlink(fileSystem: { unlink(path: string): void }, path: string): void {
  try {
    fileSystem.unlink(path)
  } catch {
    // A failed qpdf run may not have created every temporary file.
  }
}

function postError(code: PdfPasswordWorkerErrorCode): void {
  workerScope.postMessage({ ok: false, code })
}

function isMemoryError(error: unknown): boolean {
  return error instanceof RangeError
    || (error instanceof Error && /(?:memory|allocation|out of bounds)/i.test(error.message))
}

function isWasmError(error: unknown): boolean {
  return error instanceof WebAssembly.CompileError
    || error instanceof WebAssembly.LinkError
}

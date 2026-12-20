/// <reference lib="webworker" />

import { extractDocxTextFromBytes } from '../utils/docx-text'

interface DiffParseWorkerRequest {
  kind: 'text' | 'docx'
  bytes: ArrayBuffer
}

type DiffParseWorkerResponse =
  | { ok: true; text: string }
  | { ok: false; code: 'invalid-file' | 'binary-text' | 'parse-failed' }

type PlainTextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be'

const scope = self as DedicatedWorkerGlobalScope

scope.addEventListener('message', (event: MessageEvent<DiffParseWorkerRequest>) => {
  void parse(event.data).then(
    (text) => scope.postMessage({ ok: true, text } satisfies DiffParseWorkerResponse),
    (error) => {
      console.error('Local diff parser failed.', error)
      scope.postMessage({
        ok: false,
        code: error instanceof BinaryTextError ? 'binary-text' : error instanceof InvalidFileError ? 'invalid-file' : 'parse-failed',
      } satisfies DiffParseWorkerResponse)
    },
  )
})

async function parse(request: DiffParseWorkerRequest): Promise<string> {
  if (!request || !(request.bytes instanceof ArrayBuffer) || (request.kind !== 'text' && request.kind !== 'docx')) {
    throw new InvalidFileError()
  }
  if (request.kind === 'text') return decodePlainText(new Uint8Array(request.bytes))

  return extractDocxTextFromBytes(new Uint8Array(request.bytes))
}

function decodePlainText(bytes: Uint8Array): string {
  const sample = bytes.subarray(0, 16_384)
  if (isLikelyBinaryText(sample)) throw new BinaryTextError()
  const encoding = detectPlainTextEncoding(sample)
  let text: string
  try {
    text = new TextDecoder(encoding, { fatal: encoding !== 'utf-8' }).decode(bytes)
  } catch {
    throw new BinaryTextError()
  }
  if (isLikelyBinaryDecodedText(text.slice(0, 16_384))) throw new BinaryTextError()
  return text
}

function isLikelyBinaryText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false
  const encoding = detectUtf16Encoding(bytes)
  if (encoding) {
    const completeLength = bytes.length - (bytes.length % 2)
    return isLikelyBinaryDecodedText(new TextDecoder(encoding).decode(bytes.subarray(0, completeLength)))
  }
  let controls = 0
  for (const byte of bytes) {
    if (byte === 0) return true
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13) controls += 1
  }
  return controls > 8 && controls / bytes.length > 0.02
}

function detectPlainTextEncoding(bytes: Uint8Array): PlainTextEncoding {
  return detectUtf16Encoding(bytes) ?? 'utf-8'
}

function detectUtf16Encoding(bytes: Uint8Array): Exclude<PlainTextEncoding, 'utf-8'> | null {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  }
  const pairs = Math.min(Math.floor(bytes.length / 2), 2_048)
  if (pairs < 2) return null
  let even = 0
  let odd = 0
  for (let index = 0; index < pairs; index += 1) {
    if (bytes[index * 2] === 0) even += 1
    if (bytes[index * 2 + 1] === 0) odd += 1
  }
  const candidate = odd / pairs >= 0.6 && even / pairs <= 0.2
    ? 'utf-16le'
    : even / pairs >= 0.6 && odd / pairs <= 0.2
      ? 'utf-16be'
      : null
  if (!candidate) return null
  const decoded = new TextDecoder(candidate).decode(bytes.subarray(0, pairs * 2))
  return isLikelyBinaryDecodedText(decoded) ? null : candidate
}

function isLikelyBinaryDecodedText(text: string): boolean {
  if (!text) return false
  let controls = 0
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (code === 0) return true
    if ((code < 32 || (code >= 0x7f && code <= 0x9f)) && ![9, 10, 12, 13].includes(code)) controls += 1
  }
  return controls > 8 && controls / text.length > 0.02
}

class BinaryTextError extends Error {}
class InvalidFileError extends Error {}

export {}

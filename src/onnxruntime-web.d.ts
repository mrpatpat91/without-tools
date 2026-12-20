// ONNX Runtime Web 1.21 ships these declarations, but its package `exports`
// map does not expose the declared type entry to TypeScript bundler resolution.
declare module 'onnxruntime-web' {
  export * from 'onnxruntime-common'
}

declare module 'onnxruntime-web/webgpu' {
  export * from 'onnxruntime-common'
}

declare module 'onnxruntime-web/wasm' {
  export * from 'onnxruntime-common'
}

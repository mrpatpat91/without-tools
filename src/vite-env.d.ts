/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_EA_PUBLISHER?: string
  readonly VITE_DONATION_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '../vendor/libheif/libheif.js' {
  const factory: (options: Record<string, unknown>) => unknown
  export default factory
}

declare module 'libheif-js/libheif-wasm/libheif.js' {
  const factory: (options: Record<string, unknown>) => unknown
  export default factory
}

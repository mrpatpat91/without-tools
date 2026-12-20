declare module 'exifr/dist/full.esm.mjs' {
  type ExifInput = Blob | ArrayBuffer | Uint8Array

  interface ExifOptions {
    reviveValues?: boolean
    makerNote?: boolean
    userComment?: boolean
    ihdr?: boolean
    silentErrors?: boolean
  }

  interface GpsOutput {
    latitude: number
    longitude: number
  }

  const exifr: {
    parse: (input: ExifInput, options?: ExifOptions) => Promise<Record<string, unknown> | undefined>
    gps: (input: ExifInput) => Promise<GpsOutput | undefined>
  }

  export default exifr
}

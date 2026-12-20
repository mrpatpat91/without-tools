export interface QpdfFileSystem {
  readFile(path: string): Uint8Array
  unlink(path: string): void
  writeFile(path: string, data: string | Uint8Array): void
}

export interface QpdfModule {
  callMain(args: string[]): number
  FS: QpdfFileSystem
}

export interface QpdfModuleOptions {
  locateFile?: (filename: string, prefix: string) => string
}

export default function createQpdfModule(options?: QpdfModuleOptions): Promise<QpdfModule>

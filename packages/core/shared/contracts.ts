/** Binary inputs are absent for generators, singular for normal tools and arrays for multi-file tools. */
export type CoreInputCardinality = 'generator' | 'single' | 'multiple'

/** Multi-output tools keep the same data/meta envelope, with one byte array per result. */
export type CoreOutputCardinality = 'single' | 'multiple'

export type CoreInput<Cardinality extends CoreInputCardinality> =
  Cardinality extends 'generator'
    ? undefined
    : Cardinality extends 'single'
      ? Uint8Array
      : readonly Uint8Array[]

export type CoreOutputData<Cardinality extends CoreOutputCardinality> =
  Cardinality extends 'single' ? Uint8Array : readonly Uint8Array[]

export interface CoreResult<
  Metadata,
  Cardinality extends CoreOutputCardinality = 'single',
> {
  data: CoreOutputData<Cardinality>
  meta: Metadata
}

export type CoreAssetKind =
  | 'wasm'
  | 'model'
  | 'font'
  | 'language-data'
  | 'color-profile'
  | 'other'

/**
 * Asset locations come from the caller. A core may request bytes through the
 * injected loader, but it never resolves a site path or performs network I/O.
 */
export interface CoreAssetReference {
  id: string
  kind: CoreAssetKind
  location?: string
  sha256?: string
}

export interface CoreAssetLoader {
  load(reference: Readonly<CoreAssetReference>): Promise<Uint8Array>
}

export interface CoreCancellation {
  readonly aborted: boolean
  throwIfAborted(): void
}

export interface CoreClock {
  now(): Date
}

export interface CoreEntropy {
  fill(target: Uint8Array): void
}

/** Optional cross-runtime capabilities. Tool-specific runtimes extend this interface. */
export interface CoreRuntimeDependencies {
  readonly assets?: CoreAssetLoader
  readonly cancellation?: CoreCancellation
  readonly clock?: CoreClock
  readonly entropy?: CoreEntropy
}

export interface CoreTool<
  Id extends string,
  InputCardinality extends CoreInputCardinality,
  OutputCardinality extends CoreOutputCardinality,
  Options,
  Metadata,
  Runtime extends CoreRuntimeDependencies,
> {
  readonly id: Id
  readonly inputCardinality: InputCardinality
  readonly outputCardinality: OutputCardinality
  run(
    input: CoreInput<InputCardinality>,
    options: Readonly<Options>,
    runtime: Runtime,
  ): Promise<CoreResult<Metadata, OutputCardinality>>
}

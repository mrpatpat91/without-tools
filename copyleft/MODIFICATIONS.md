# Modifications to shipped copyleft components

Release date: 11 August 2026

WITHOUT. uses `@imgly/background-removal` 1.7.0 under AGPL-3.0-only. The
preferred form of every first-party change and the complete unmodified
upstream source/npm archives are included in this release's source offer.

The deterministic patch at `scripts/patch-csp-dependencies.mjs` (SHA-256
`2713e8bbb15942d43eb0888fd17449abcdba7de47b89b990d2e4a28d2c2aa610`)
changes the package's `dist/index.mjs` as follows:

- replaces ndarray 1.0.19's runtime-generated view constructors with the
  bounded static view API needed by this package, retaining the ndarray MIT
  notice;
- replaces the legacy dynamic global lookup with `globalThis`;
- fixes the thread count to one and forces the CPU `onnxruntime-web/wasm`
  provider instead of WebGPU or threaded/JSEP variants;
- replaces the IMG.LY CDN base with the same-origin
  `/vendor/background-removal/` path;
- uses the reviewed same-origin `ort-wasm-simd.mjs` and sibling `.wasm`
  files instead of a CSP-blocked blob-module URL; and
- removes obsolete cross-origin-isolation/shared-memory guidance.

The accepted upstream bundle SHA-256 values are recorded in that patch. The
resulting bundle SHA-256 is
`9e262f6c7a24414eaf0c96570b3383ae6b43e3e5df036e762e80bdce07e3b771`.

The production ONNX Runtime is separately built from pinned MIT/MPL/NCSA
sources as a CPU/SIMD single-thread configuration with threads, JSEP and
WebGPU disabled. Its exact build inputs, patches, commands and output hashes
are in `src/vendor/background-removal/PROVENANCE.txt` and the shipped build
record in `copyleft/SOURCE_OFFER.json`.

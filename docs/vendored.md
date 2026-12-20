# Vendored assets and binaries

Stand: 16. August 2026. `package-lock.json` is the canonical dependency lock. Installations use `npm ci`; `.npmrc` disables lifecycle scripts. Hashes below are SHA-256 over the exact file bytes.

## Productive runtime assets

Only the following binary runtimes are intended to be emitted by a production build. All are loaded from the website origin, either when their tool is opened or after the explicit start action documented for that tool.

| Asset | Source and exact version | Bytes | SHA-256 | Threading / use |
| --- | --- | ---: | --- | --- |
| `avif_dec.wasm` | [`@jsquash/avif` 2.1.1](https://github.com/jamsinclair/jSquash) | 1,170,930 | `5c35dde23dfd862088a49a6b8a9fe81f9f9a1a46aaa27de7efd7baa7611c4b47` | Single-thread AVIF decoder. |
| `avif_enc.wasm` | [`@jsquash/avif` 2.1.1](https://github.com/jamsinclair/jSquash) | 3,485,872 | `d9f2a95164362af48558d176e619becfd49dd97b50b86c679b47100860522b3d` | Single-thread AVIF encoder imported directly. `avif_enc_mt.wasm` is not part of the build. |
| `webp_enc.wasm` / `webp_enc_simd.wasm` | [`@jsquash/webp` 1.5.0](https://github.com/jamsinclair/jSquash) | 281,261 / 345,584 | `b6085bb6702f144e9dc6016d58d230b34a84976bf0d080b7390b4b4b137d6ab7` / `39c279269ec1163b987b6d69749458e3d5b03b9585f58b6ca5455b76b504a305` | Single-thread WebP encoder in the dedicated image-encode worker; SIMD build first, plain build as fallback. Used for Safari WebP output. |
| `libheif.wasm` (+ `libheif.js` glue) | [`libheif-js` 1.19.8](https://github.com/catdad-experiments/libheif-js) (libheif 1.19.8 + libde265, LGPL-3.0) | 1,034,305 / 81,490 | `615bfe847f823d008d4a5bdb3e8286029f72a0f581e120115c2d6478e3c37fb3` / `fdc7bcb67bedccc5a7cdd8064a627b389d1c1a93d985b55bd741e1cadd2a34f8` | Unmodified single-thread HEIC decoder, lazily imported inside the image-decode worker only when the browser has no native HEIC codec. The glue contains no `new Function`/`eval`/SharedArrayBuffer. Kept as a separate, user-replaceable asset (LGPL-3.0 §4). |
| `qpdf.wasm` | [`qpdf-wasm` commit `2632f44facb835e199600b22f7b10818cb8b63b8`](https://github.com/le0pard/qpdf-wasm/commit/2632f44facb835e199600b22f7b10818cb8b63b8), qpdf 12.3.2, Emscripten 5.0.6 | 1,467,620 | `fe0a8329471a57f9d15e9ca7cd3da67b776937a0c3bf53b48bf1b4e52a28d67a` | Dedicated single-thread worker for PDF passwords. Full provenance: `src/vendor/qpdf/PROVENANCE.txt`. |
| `worker.min.js` | [`tesseract.js` 6.0.1](https://github.com/naptha/tesseract.js/tree/v6.0.1) | 110,677 | `d057159e599d4eec14c1d222bd21d4931fd239a932e8496c784a5020b54a887d` | Dedicated same-origin OCR worker after the exact CSP patch documented below. |
| `tesseract-core-lstm.js` | `tesseract.js-core` 6.1.2 | 124,747 | `48a3ee8e00924cb8c7f0cc0d099b1318fea120af56b3ee8fb3a70dd2311806c2` | Unmodified glue for the explicitly selected non-SIMD LSTM core. |
| `tesseract-core-lstm.wasm` | `tesseract.js-core` 6.1.2 | 2,871,085 | `0ac16e7963cf8141a517e6e58f84e9b3669d15818ca5a11f8340ee0f9de4cf7c` | Single-thread internal memory; no SharedArrayBuffer/pthread runtime. One same-length diagnostic-marker patch is detailed below. |
| `lang/deu.traineddata.gz` | `@tesseract.js-data/deu` 1.0.0, `4.0.0_best_int` | 1,333,102 | `306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b` | German LSTM language data, loaded only from the website origin. Its npm package metadata says MIT; the underlying trained-data repository is Apache-2.0. |
| `lang/eng.traineddata.gz` | `@tesseract.js-data/eng` 1.0.0, `4.0.0_best_int` | 2,952,873 | `45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91` | English LSTM language data, loaded only from the website origin. Its npm package metadata says MIT; the underlying trained-data repository is Apache-2.0. |
| `sesr_nchw_fp32.onnx` | [AMD RyzenAI SESR `bad8fad…`](https://huggingface.co/amd/ryzenai-sesr/tree/bad8fad865bfb9cc88f72818c7079c6667de4d51) | 93,732 | `4b686864a8b17cf9aaad0d787f7b7a133c95317f408cac5204701d7291199711` | Apache-2.0 model, declared in the exact vendored AMD model card. Fixed float32 RGB NCHW 256×256 → 512×512 CPU inference, loaded only after the explicit action. |
| `ort-wasm-simd.jsep.mjs` / `.wasm` | ONNX Runtime v1.21.0, custom pinned JSEP build | 28,439 / 18,151,971 | `b68e0a8aafdca90dbee0fbfecffb75a1386298c4386455577f22a6dfd34cb925` / `f553e418d78fde12ca581ef5b5254890beb293f71991af50125987e62246f06a` | Same-origin CPU-only, SIMD single-thread runtime for AMD SESR; no SharedArrayBuffer/pthread, loaded only after the explicit action. |

`pdfjs-dist` 5.4.149 contains optional `openjpeg.wasm` and `qcms_bg.wasm` files in its npm package. The current application imports the PDF.js worker bundle and does not copy or address those optional package files directly. If a later build emits them, this table and the runtime audit must be extended before release.

## Productive local-speech runtime

The canonical web catalog enables `voice.platforms.web`. The following fixed
runtime is emitted from the website origin after an explicit transcription
start. It contains only the Tiny Q5_1 model; Base is not a web capability.

| Asset | Frozen source | Bytes | SHA-256 | Activation envelope |
| --- | --- | ---: | --- | --- |
| `voice-worker.js` | First-party immutable worker wrapper for whisper.cpp v1.9.2 | see provenance | `21ce17488766f7c1708b3f6d363e2476defc229a395e8321aae1678063fe96f1` | Same-origin, exact path/query, fixed-allocation, byte-bounded SHA-256 verification of runtime and model; dedicated one-job worker. |
| `whisper.js` / `whisper.wasm` | `ggml-org/whisper.cpp` v1.9.2 commit [`306c88f…`](https://github.com/ggml-org/whisper.cpp/commit/306c88f4d1286aec1bf96e544632897886af5501), Emscripten 6.0.6 witness |  — / 1,224,654 | `38188f21f9e2a753feab252d3027e27c2050e51ad6cb09a282429ab6103bbc14` / `64fd3131e04ec1536e500a68e5549832e58db4534c7e180d4da94605bf9d3736` | Single-thread SIMD; one non-shared WASM memory, 128 MiB initial and 1 GiB declared maximum. |
| `ggml-tiny-q5_1.bin` | Frozen `ggerganov/whisper.cpp` model revision `5359861c739e955e79d9a303bcbc70fb988958b1`; OpenAI Whisper → whisper.cpp conversion lineage | 32,152,673 | `818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7` | One multilingual Tiny Q5_1 model only; no Base model or fallback. Fetched only after the explicit action. |

The productive directory is
`src/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15/`. Its
`PROVENANCE.txt`, `NOTICE.txt` and exact license/credit texts cover MIT
whisper.cpp/OpenAI Whisper, Emscripten, LLVM libc++/libc++abi/compiler-rt
(Apache-2.0 with LLVM exception) and musl. The permissive closure does not
create a copyleft source-publication duty. The recorded frozen model conversion
has not been independently regenerated bit-for-bit.

The productive PDF.js entry files are reproducibly CSP-patched before development and production builds. Each patched entry starts with a prominent dated `Modified by WITHOUT.` notice while retaining the complete upstream licence header; the generated `dist/THIRD_PARTY_NOTICES.txt` repeats the exact local-change notice. `scripts/patch-csp-dependencies.mjs` accepts only these exact hashes and refuses unknown bytes:

| File | Upstream SHA-256 | Patched SHA-256 | Audited change |
| --- | --- | --- | --- |
| `pdfjs-dist/build/pdf.mjs` | `588869338954ac10ea65ee2347697f1199628178ea7c8ffd9ce0e1344323c47f` | `9ce2325f76f5546fe14faa11ae40279c070131b843a29ac83d907673e3af292a` | Add the dated local-modification notice; replace the dynamic-evaluation feature probe with constant `false`; reject a failed `getOperatorList()` stream before its partial-list completion callback while leaving the render-only ordering unchanged. |
| `pdfjs-dist/build/pdf.worker.mjs` | `26c0b99111410388f0698d542b132a3f96b49c47e54b378c822cb10e0cd7f41a` | `6f4b8192404f63dc3da8ade365863a098f7ab563671ad33ada38268bef6f66df` | Add the dated local-modification notice; replace the feature probe and remove the optional PostScript JIT branch; the interpreter fallback remains. When a caller explicitly supplies `maxImageSize`, reject invalid dimensions before decode and share a cumulative three-image-equivalent pixel budget across root and Type3-clone evaluators; tolerant callers retain the upstream warn-and-skip behavior. |

SheetJS 0.20.3 is also reproducibly patched. The application does not import arbitrary HTML tables, so its optional DOM-table branch is restricted to plain text and does not carry hyperlinks into a workbook. XLSX, CSV and JSON parsing/writing are unchanged.

| File | Upstream SHA-256 | Patched SHA-256 | Audited change |
| --- | --- | --- | --- |
| `xlsx/xlsx.mjs` | `1a0fb062ee9781b13f6687371b202aaefc53b6ce55b530c027e01f9c087b77db` | `c04e610ae8042ec4368d6039662024fff03e0c8a7ab768afd81bf1b7273de7c5` | Replace markup extraction with `textContent`; omit HTML hyperlinks. |
| `xlsx/xlsx.js` | `fd159f1e2d694e12cd0709c1ec1b63c6e1f045d2c4ce857a346f9b965798cbfa` | `e309db742c6c2915f413ed80db04ba09bfd34802d0f72e0b26074cad05d8ed03` | Same patch for the CommonJS entry. |

Tesseract is reproducibly constrained to the fixed same-origin, single-thread route. The build rejects any upstream byte drift before applying these exact compatibility-path removals; `src/vendor/tesseract/PROVENANCE.txt` records package tarballs, lockfile integrity and the shipped asset hashes.

| File | Upstream SHA-256 | Patched SHA-256 | Audited change |
| --- | --- | --- | --- |
| `tesseract.js/dist/worker.min.js` | `38645599043239c0eb6db08a6504a92dcdc292200535f3e9339cd77c4443b842` | `d057159e599d4eec14c1d222bd21d4931fd239a932e8496c784a5020b54a887d` | Remove legacy dynamic-global fallbacks, the SharedArrayBuffer feature/Buffer branches and both jsDelivr fallbacks; fail if dynamic Function, SharedArrayBuffer, Atomics, pthread or remote URLs remain. |
| `tesseract.js-core/tesseract-core-lstm.wasm` | `220e2e87551edccb85519796a170469f8ab2a8055216789e3b8b1ada18b7bc2b` | `0ac16e7963cf8141a517e6e58f84e9b3669d15818ca5a11f8340ee0f9de4cf7c` | At byte offset 2,586,152, replace only the four ASCII diagnostic bytes `TODO` with `NOTE` in the one exact upstream string. Length and WASM section offsets are unchanged; the patched bytes must validate as WebAssembly. |
| `tesseract.js/src/worker/browser/defaultOptions.js` | `66a296b99446fdf1bc80004f601e17c2d1f77861874091923eb3d92c079c082f` | `1ebd2f00ff5535a6de6c11537cf4d6b5dfafd6b2c309318990dabc5f732206de` | Remove the unused CDN worker default; the app supplies one immutable same-origin URL. |
| `regenerator-runtime/runtime.js` | `e4fa2bcc7507e23fb226bad104bd3c526149ebc9891afbc4bb3a4a0c88afded3` | `c7e6b75393230b3c53cfd1701ae855ce0067b08a2dcdacd6a23e08bb6729c5f3` | Remove the legacy global Function fallback from the OCR route bundle. |

Tesseract’s own IndexedDB language cache is disabled with `cacheMethod: 'none'`; repeat/offline loading uses only the application service-worker and normal HTTP caches over the shipped hash-verified files. The strict-CSP browser smoke test serves those files from the finished `dist/` directory, performs image and PDF OCR, refreshes an edited bounded TXT export, cancels a repeat run and rejects external requests or CSP violations.

## Other productive vendored files

| Asset | Source | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `sRGB2014.icc` | International Color Consortium profile from Qt 6.8.3, Git blob `49afbfef10f22a1832590b68369d2f248ea553b9` | 3,024 | `384b832de3412066743b52a75ee906b6fb9fb8d9e09e936fc2c43223815c6e0a` |
| `NotoSans-Regular.ttf` | Noto fonts commit `c971829a87e7920f960e7277c3dafd9bedd3c601` | 569,208 | `b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5` |
| `NotoSans-Bold.ttf` | Noto fonts commit `c971829a87e7920f960e7277c3dafd9bedd3c601` | 575,740 | `c976e4b1b99edc88775377fcc21692ca4bfa46b6d6ca6522bfda505b28ff9d6a` |
| `Roboto-Regular.ttf` | official archived `googlefonts/roboto-2` commit [`38062f4b…`](https://github.com/googlefonts/roboto-2/commit/38062f4b4a0be4346d07a928408da21602545e9e), Git blob `ddee473e02035bfce6244746d5d2a281616f7ff8` | 515,100 | `56a45233d29f11b4dfb86d248e921939d115778f87325e7ae8cc108383d6664d` |

The corresponding provenance and license files under `src/vendor/` are copied with the build except for the PDF-signing font: its exact bytes are intentionally inline in the two lazy signing JavaScript contexts, while its provenance and Apache-2.0 license are appended to `dist/THIRD_PARTY_NOTICES.txt`. The font is not emitted as a public file and has no runtime fetch. Package license notices are generated from the locked production dependency tree as `dist/THIRD_PARTY_NOTICES.txt`.

The retired FFmpeg and IMG.LY web assets are not productive assets of the current web build. The local-speech runtime listed above is productive and separately licensed under its recorded permissive notices.

## Disabled web person-background model

The repository retains the reviewed person-only background-removal source and
test evidence under `src/vendor/person-background/`, but the canonical catalog
sets `background.platforms.web` to `false`. The web build therefore purges and
does not emit its facade, routes, runtime or model assets. The native iOS Vision
implementation remains independently available. A future reviewed Web release
would copy its bounded same-origin assets only through the hash-verified sync
path.
Its reviewed 15-package locked closure is Apache-2.0 `@tensorflow/tfjs-core`,
`@tensorflow/tfjs-converter`, `@tensorflow/tfjs-backend-webgl`,
`@tensorflow/tfjs-backend-cpu` and nested `long@4`; MIT `@types/long`, both
`@types/offscreencanvas` versions, `@types/seedrandom`, `seedrandom`, nested
`node-fetch@2.6.13`, `whatwg-url` and `tr46`; BSD-3-Clause `@webgpu/types`; and
BSD-2-Clause `webidl-conversions`. The audit pins package-local licence evidence
or (only where a package ships no separate notice) its immutable package.json.

| Asset | Bytes | SHA-256 |
| --- | ---: | --- |
| `general-a5d7ce9e/model.json` | 119,532 | `5e565b8b98f68cbab0a2647dee1141a9f6d6c2216800888bda1ff84e8e29bcc6` |
| `general-a5d7ce9e/group1-shard1of1.bin` | 212,900 | `a20335f8a7fc4aa51d4911252611344c4c240dfd10a3ea2a99e1285e27b338cb` |

The activation regression fixtures live separately at
`src/fixtures/person-background/`, never in `public/`: `person-walking.jpg`
(Keith Vaughton, CC BY 2.0, required attribution retained beside the fixture;
SHA-256 `a06c82ae9f1292ea6d7339249442dde255a8bec3b8969ce1c0c2da00d9e058fb`)
and `landscape.jpg` (Michae2109 public-domain release; SHA-256
`fd589149cddb338e271619656eaf3833b992c8ce3df8f94eb05ef3ebfc1e0fa4`).

## Reviewed but deferred runtimes

These files document previous prototypes or installed packages. They are not approved for a productive route, are not copied to `public/vendor/`, and must not appear in `dist/`. The reason is CSP incompatibility, required shared memory, or both.

| Runtime / asset | Exact source | Bytes | SHA-256 | Reason for deferral |
| --- | --- | ---: | --- | --- |
| `ort-wasm-simd-threaded.jsep.wasm` | `onnxruntime-web` 1.21.0 | 23,914,392 | `0663b902fb3937883a34375926bdfe3e1c86cd4c99cbc04c06a7cdf46c78bdde` | Threaded/shared-memory build. |
| `realesr-general-x4v3.onnx` | [Real-ESRGAN architecture commit `fa4c8a03…`](https://github.com/xinntao/Real-ESRGAN/commit/fa4c8a03ae3dbc9ea6ed471a6ab5da94ac15c2ea), upstream v0.2.5.0 checkpoint, ONNX opset 17 | 4,874,358 | `1a6c36ff6ffe84532e6cfb26405b14d1f137bbf3ba8e1dfc0e32d4433239eaaa` | Historical prepared artifact, removed from the release source tree and excluded from `dist/`: the repository code is BSD-3-Clause, while the separately uploaded checkpoint has no independent redistribution/commercial-use grant. |
| `duckdb-eh.wasm` | `@duckdb/duckdb-wasm` 1.32.0 | 34,242,586 | `4c221bfa59c11f24dbd750e70c90b9252eca6eec5633936e6a2ec766e55fd879` | Examined browser worker uses dynamic evaluation. The released CSV analysis uses a bounded first-party UTF-8 parser instead; no productive route imports this runtime. |
| `duckdb-mvp.wasm` | `@duckdb/duckdb-wasm` 1.32.0 | 39,362,651 | `45d72a81fba8e57693d890da837c7041310e385e75619a8559839b15388dfe97` | Examined browser worker uses dynamic evaluation. The released CSV analysis uses a bounded first-party UTF-8 parser instead; no productive route imports this runtime. |

Two further reviewed JavaScript bundles have no separate WASM file and were removed from the dependency tree:

- `@techstark/opencv-js` 5.0.0-release.1, `dist/opencv.js`, 13,298,869 bytes, SHA-256 `b873c8211421da7b9bf41ae157a923f05a46a0b8d3e5904c44c6f3ad6d39a1bd` (dynamic code generation);
- `heic2any` 0.0.4, `dist/heic2any.js`, 1,361,547 bytes, SHA-256 `86e257d8b2c87030a9ed23068f8423a87451e5784e0697b3bbb8929df2f86abe` (dynamic code generation).


## Verification process

1. Install exactly the lockfile with `npm ci`. Lifecycle scripts stay disabled by `.npmrc`.
2. Run `npm run build`; the asset sync compares file content by SHA-256, not only by size.
3. Run `npm run audit:security` and `npm run audit:runtime`. The finished `dist/` must contain every productive runtime above and none of the deferred runtimes.
4. Run `npm audit --audit-level=critical`. At this document's timestamp, npm reported **0 vulnerabilities** for the generated lockfile.
5. When any runtime version or byte changes, update the exact version, source, byte count and SHA-256 here in the same change.

No package with a lifecycle script is allowed to run that script implicitly. If a future dependency genuinely needs one, review the exact pinned script, document its purpose and outputs here, and run it only as a deliberate separate build step.

## Lifecycle-script review

`package-lock.json` currently marks four packages with an install hook. `.npmrc` sets `ignore-scripts=true`, so `npm ci` executes none of them:

| Package | Locked version | Declared/implicit hook | Review outcome |
| --- | --- | --- | --- |
| `esbuild` | 0.28.2 | `node install.js` | Version/platform validation and download fallback. Blocked; npm's locked optional platform package supplies the binary. |
| `fsevents` | 2.3.3 | implicit native `node-gyp rebuild` | Optional macOS watcher. Blocked; Vite can fall back to non-native file watching. |
| `protobufjs` | 7.6.5 | `node scripts/postinstall` | Emits only a version-scheme compatibility warning after reading package metadata. Blocked; no runtime artifact is generated. |
| `tesseract.js` | 6.0.1 | `opencollective-postinstall || true` | Funding message only. The hook remains blocked; the reviewed runtime is copied independently by the deterministic asset sync. |

The clean-install test succeeded with all hooks disabled. A future update must repeat this review before the lockfile changes.

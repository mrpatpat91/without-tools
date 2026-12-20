# WITHOUT. whisper.cpp single-thread browser runtime

## Pinned runtime inputs

- whisper.cpp `v1.9.2`, commit `306c88f4d1286aec1bf96e544632897886af5501`
- Emscripten `6.0.6`, official image `emscripten/emsdk:6.0.6`
- Image digest `sha256:be96eff5810e42c632f3f8b795388a6b596e4fb21ec28b9e1fb1bc49bb3b1eef`
- Compiler commit reported by `emcc --version`: `ce75e06884093bcefb86a6b8fd56a5d62a4cc245`

The Emscripten `6.0.6` tag resolves to that same frozen commit. The SHA-256
toolchain image digest and tag/commit are the build witness for the runtime
closure notices below; this repository has not recreated a historical link map.

The tracked adapter and target CMake file replace upstream
`examples/whisper.wasm/emscripten.cpp` and
`examples/whisper.wasm/CMakeLists.txt`. The tracked patch removes upstream's
unconditional Emscripten pthread flags and thread-library links. This produces
non-shared WebAssembly memory; choosing one inference thread at runtime alone
would not make a pthread binary single-threaded.

## Runtime build recipe

Run from this repository root. Set `WHISPER_BUILD_ROOT` to a new, empty,
absolute temporary directory outside the repository.

```sh
WHISPER_BUILD_ROOT=/absolute/path/to/empty/whisper-build
git clone --filter=blob:none https://github.com/ggml-org/whisper.cpp.git "$WHISPER_BUILD_ROOT/source"
git -C "$WHISPER_BUILD_ROOT/source" checkout 306c88f4d1286aec1bf96e544632897886af5501
git -C "$WHISPER_BUILD_ROOT/source" apply --unidiff-zero "$PWD/src/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15/build/single-thread-upstream.patch"

cp src/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15/build/whisper-adapter.cpp "$WHISPER_BUILD_ROOT/source/examples/whisper.wasm/emscripten.cpp"
cp src/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15/build/CMakeLists.txt "$WHISPER_BUILD_ROOT/source/examples/whisper.wasm/CMakeLists.txt"

docker run --rm -v "$WHISPER_BUILD_ROOT:/work" -w /work \
  emscripten/emsdk@sha256:be96eff5810e42c632f3f8b795388a6b596e4fb21ec28b9e1fb1bc49bb3b1eef \
  emcmake cmake -S source -B build -DCMAKE_BUILD_TYPE=Release \
    -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON \
    -DWHISPER_BUILD_SERVER=OFF -DWHISPER_WASM_SINGLE_FILE=OFF \
    -DGGML_WASM_SINGLE_FILE=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
    -DGGML_BLAS=OFF -DWHISPER_CURL=OFF

docker run --rm -v "$WHISPER_BUILD_ROOT:/work" -w /work \
  emscripten/emsdk@sha256:be96eff5810e42c632f3f8b795388a6b596e4fb21ec28b9e1fb1bc49bb3b1eef \
  cmake --build build --target whisper-runtime --parallel 4
```

Generated files are `$WHISPER_BUILD_ROOT/artifacts/whisper.js` and
`$WHISPER_BUILD_ROOT/artifacts/whisper.wasm`. Their expected tracked hashes are
listed below. This recipe identifies all known inputs, but this repository does
not claim independently reproduced byte-identical historical output.

## Model lineage and caveat

Only `ggml-tiny-q5_1.bin` is shipped. It is the multilingual Tiny Q5_1 file
selected by upstream v1.9.2's `models/download-ggml-model.sh`, from
`ggerganov/whisper.cpp` revision `5359861c739e955e79d9a303bcbc70fb988958b1`.
The source lineage is OpenAI Whisper MIT checkpoint/assets through upstream
`convert-pt-to-ggml.py` to the frozen, quantized artifact. Verify the exact
file, revision, size and SHA-256 from `../PROVENANCE.txt`; do not state that a
fresh conversion is bit-reproducible unless it has actually been demonstrated.

## Runtime contract and bounds

The worker accepts only Tiny, a 16 kHz mono Float32 PCM ArrayBuffer of at most
4,800,000 samples, and one of the 16 product-selected request languages. Its
automatic result validator separately permits the complete 100-code `g_lang`
table frozen in whisper.cpp v1.9.2; it never accepts `auto` or a free-form
result code. It mounts a verified same-origin model through WORKERFS, frees the
C++ context and unmounts it before posting a response. The page terminates the
one-job worker on completion, error, timeout or cancellation. Before passing a
response to the page, the JavaScript worker rejects more than 3,000 segments or
100,000 text characters. Those are bridge-side bounds; do not claim that the
pinned historical C++ WASM binary itself enforces them unless a rebuilt,
hash-verified binary demonstrates that behavior.

Build settings are WebAssembly SIMD; 128 MiB initial non-shared memory;
growth up to a declared 1 GiB ceiling; `DYNAMIC_EXECUTION=0`; no pthreads;
no Embind; ES-module factory; separate WASM. The declared maximum is a hard
runtime ceiling, not a product memory claim. Measure actual Tiny peak memory
in the release browser smoke before publishing a peak-memory figure. The page
transfers its original 19,200,000-byte PCM allocation to the worker; inference
temporarily copies it into WASM, and model fetch/Blob/WORKERFS plus compiled
WASM add browser-managed memory. The smoke test's performance.memory reading is
JavaScript-only and cannot establish a total peak.

The streamed RIFF/WAV raw-file envelope is 1 GiB. It is not a retained
input-buffer allocation: parsing precedes stream decoding, and valid input is
also limited to five minutes, 8–192 kHz, mono/stereo and a 19,200,000-byte mono
16 kHz output. The largest accepted 192 kHz stereo Float32 source is
460,800,000 bytes (about 439.5 MiB) over five minutes. Compressed browser
decode remains separately capped at 32 MiB because Web Audio must materialize
it; metadata has a 15-second watchdog and decode a 90-second watchdog.

## Linked runtime notices

This build uses the Emscripten 6.0.6 sysroot. The generated WASM contains
`/emsdk/emscripten/system/lib/libcxxabi/src/private_typeinfo.cpp`, and this C++
adapter uses the standard library. No artifact-level link map was retained to
prove compiler-rt absent, so notice coverage is deliberately conservative:

- `system/lib/libcxx/LICENSE.TXT` and `CREDITS.TXT`
- `system/lib/libcxxabi/LICENSE.TXT` and `CREDITS.TXT`
- `system/lib/compiler-rt/LICENSE.TXT` and `CREDITS.TXT`
- `system/lib/libc/musl/COPYRIGHT` (also explicitly referenced by the
  Emscripten umbrella LICENSE)

The exact 6.0.6 source files are copied under `../licenses/` with hashes and
source mapping in `../PROVENANCE.txt`. LLVM components are Apache-2.0 with the
LLVM exception; musl is MIT. These permissive notices do not create a
copyleft source-publication obligation.

## Runtime integrity at use time

The immutable source hashes in this repository and the sync script prevent an
unexpected checked-in artifact from reaching `public/`. At runtime that alone
would not authenticate a server response, so `voice-worker.js` fetches both
`whisper.wasm` and the Tiny model with exact same-origin pathname/query,
`redirect: 'error'`, byte-length and SHA-256 checks. It instantiates the
verified WASM through Emscripten's `instantiateWasm` hook, rather than allowing
the generated glue's fallback fetch path to run. Do not describe the binary as
"live-verified" if this hook is removed or changed.

## Verification targets

1. Hash-check the runtime and Tiny artifact.
2. Confirm one WASM memory: initial 128 MiB, maximum 1 GiB, not shared.
3. Confirm worker/glue has no remote URL, eval, Function constructor, dynamic
   import, pthread, SharedArrayBuffer or Atomics path; confirm the worker's
   verified-WASM hook and exact model/runtime response checks remain present.
4. Run the actual local Tiny model under the canonical catalog-enabled
   production build and strict CSP using checked-in WAV and compressed fixtures;
   verify expected tokens, auto language, cancellation during model load and
   transcription, local cache/offline behavior, wrong-path/redirect rejection,
   and worker cleanup. Chromium evidence does not verify Safari/iOS behavior.

## Runtime SHA-256

```text
21ce17488766f7c1708b3f6d363e2476defc229a395e8321aae1678063fe96f1  voice-worker.js
38188f21f9e2a753feab252d3027e27c2050e51ad6cb09a282429ab6103bbc14  whisper.js
64fd3131e04ec1536e500a68e5549832e58db4534c7e180d4da94605bf9d3736  whisper.wasm
818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7  ggml-tiny-q5_1.bin
```

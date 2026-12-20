# Controlled FFmpeg replacement build

This is a standalone, controlled replacement build for the single-thread
FFmpeg WASM runtime. Its active stages are exactly FFmpeg, x264, libvpx, LAME,
Opus, and zlib; there are no SDL, x265, or other unused-codec stages.

The `src/bind/` wrapper and the `src/fftools/` command sources are byte-for-byte
copies from [`ffmpeg.wasm` commit `71aa99d37c02a7b4c435275ca9ef50e612f6efa1`](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/71aa99d37c02a7b4c435275ca9ef50e612f6efa1).
`vendored-sources.sha256` pins those copies, and `make verify-sources` verifies
them before building.

No source archives are currently checked into this small build context. The
archive records in `../SOURCE_OFFER.json` are therefore the release-source
offer, while the Dockerfile downloads the same immutable codeload URLs using
Docker `ADD --checksum`. The exact archive SHA-256 values are repeated below
and are enforced at build time:

| Component | Commit | SHA-256 |
| --- | --- | --- |
| ffmpeg.wasm recipe | `71aa99d37c02a7b4c435275ca9ef50e612f6efa1` | `53c5842f160cece0e39345876f9483b56aa84b966637ff6f624353a0fa884219` |
| FFmpeg | `4729204c17f756e186d622060088371d10b34f7e` | `0d7ad57d4dd851d577fc6c19e5cec5b6e5faaeb2dbd52ab76127e3c3763fec6d` |
| x264 | `33cac6b77d5b9259c552156013a817ab23119612` | `75434a5a1f2d7d4314821c6054dd300731d69e2fa73314ba4a5ec9df38d4ec80` |
| libvpx | `10b9492dcf05b652e2e4b370e205bd605d421972` | `12181ed27342415e8b01bf09abfbf1dfa27a6a32f302fb78b48bd70efe50f702` |
| LAME | `2badea1974ae36cb8312afe99cff1e6b3b5decee` | `0d97ba0776988f5730e0ce1fa936e7c5d6836c757993ba55073513fe89cf410a` |
| Opus | `e85ed7726db5d677c9c0677298ea0cb9c65bdd23` | `c6d574b17d70b8c289d997a8ac81314cf1fd8c52237c421b2ee34e69cea85bf8` |
| zlib | `cacf7f1d4e3d44d871b605da3b647f07d718623f` | `6d4d6640ca3121620995ee255945161821218752b551a1a180f4215f7d124d45` |
| Emscripten | `5c27e79dd0a9c4e27ef2326841698cdd4f6b5784` (3.1.40) | `3eb9ea2d69052a491296eb466dbcda5fbc1c0fed4e475c58545a83558fb47d10` |

Run `make build` from this directory. It builds the pinned `linux/amd64` emsdk
image with `FFMPEG_ST=yes`, writes a
timestamped export under `artifacts/`, captures BuildKit's configure/build
stream under `logs/`, and exports `dist/`, Docker-side `logs/`, and
`provenance/`. The latter contains `runtime.assets.sha256` for a
`runtime.assets[]` witness, the canonical `build-inputs.sha256` inventory,
the deterministic configuration record, and the explicit local-patch state.
`source-archives.txt` is the machine-readable URL/checksum mapping copied to
that same directory. `make verify-sources` verifies both source copies and the
complete build-input inventory. Each compiler stage is deliberately limited to
two parallel jobs so the emulated `linux/amd64` build stays within a bounded
Docker Desktop memory envelope.
`logs/` contains every active dependency's build stream, the FFmpeg
`config.log`, and both link logs. Supply `OUTPUT_DIR=/path` to choose the
export directory. The completed release witness identifies this output as a
replacement, not as a byte-equivalent rebuild of the historical npm artifact.
Because Debian packages installed inside the pinned base image were not also
resolved through a dated package snapshot, describe it as controlled and
byte-witnessed rather than universally reproducible.

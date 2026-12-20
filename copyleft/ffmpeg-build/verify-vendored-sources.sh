#!/usr/bin/env bash

# The manifest is intentionally small and captures only sources copied from
# ffmpeg.wasm, not FFmpeg proper (which Docker downloads with ADD --checksum).
set -Eeuo pipefail

build_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$build_root"

sha256sum --check --strict vendored-sources.sha256

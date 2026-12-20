#!/usr/bin/env bash

# Build the controlled single-thread replacement and preserve client-visible
# BuildKit output. The exported artifact also includes /logs from Docker.
set -Eeuo pipefail

if (( $# > 1 )); then
  echo "usage: $0 [output-directory]" >&2
  exit 64
fi

build_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
output_dir="${1:-"$build_root/artifacts/$stamp"}"
log_dir="${BUILD_LOG_DIR:-"$build_root/logs"}"
log_file="$log_dir/ffmpeg-build-$stamp.log"

mkdir -p "$output_dir" "$log_dir"

{
  printf 'Started: %s\\n' "$stamp"
  printf 'Output: %s\\n' "$output_dir"
  docker buildx build \
    --progress=plain \
    --platform linux/amd64 \
    --target exportor \
    --build-arg FFMPEG_BUILD_PLATFORM=linux/amd64 \
    --build-arg FFMPEG_ST=yes \
    --output "type=local,dest=$output_dir" \
    "$build_root"
} 2>&1 | tee "$log_file"

printf 'BuildKit log: %s\\nExported build/configure logs: %s/logs\\nRuntime asset and input inventories: %s/provenance\\n' \
  "$log_file" "$output_dir" "$output_dir"

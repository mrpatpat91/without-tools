#!/usr/bin/env bash

# Verifies the patch/configuration/recipe inventory exported with each build.
set -Eeuo pipefail

build_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$build_root"

sha256sum --check --strict build-inputs.sha256

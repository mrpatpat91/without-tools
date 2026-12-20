.DEFAULT_GOAL := build

.PHONY: build verify-sources

# Produces a timestamped runtime-and-evidence directory under artifacts/ unless
# OUTPUT_DIR is supplied, for example: make build OUTPUT_DIR=/tmp/ffmpeg-core
build:
	./build-release.sh $(if $(OUTPUT_DIR),$(OUTPUT_DIR))

# Validates the committed pinned wrapper/tool sources against their manifest.
verify-sources:
	./verify-vendored-sources.sh
	./verify-build-inputs.sh

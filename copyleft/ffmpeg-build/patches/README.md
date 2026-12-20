# Local patch inventory

No local patch is applied to FFmpeg, x264, libvpx, LAME, Opus, zlib, or the
vendored `ffmpeg.wasm` wrapper/tool sources. The only recipe choices are the
checked-in build scripts, exact source copies recorded in
`vendored-sources.sha256`, and the deterministic configuration record.

If a patch becomes necessary, add it in this directory, record it in
`build-inputs.sha256`, and update the release witness before distributing the
resulting runtime.

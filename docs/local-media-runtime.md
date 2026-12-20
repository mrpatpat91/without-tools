# Productive browser-local media runtime

This document describes the bounded, browser-local implementation used by the
eight active web media tool IDs. The canonical catalog, route generator and
tool loader activate these first-party adapters through the production manifest.

## License and provenance

The runtime is first-party TypeScript under `src/utils/local-media*.ts`,
`src/utils/local-gif.ts`, and `src/local-media-tools/`. It vendors no package
and adds no production dependency, model, codec binary, worker download or
remote service. In particular it contains no FFmpeg, Mediabunny, x264, LAME,
or GPL, LGPL, AGPL or MPL code. Therefore no added third-party notice or
copyleft source-publication duty is created by this productive runtime.

All selected files remain browser object URLs. Processing begins only after
the user presses the local Process action; the implementation has no upload,
account, cookie, telemetry, content logging or external request path.

## Truthful browser behavior

Video processors that change pixels use the browser's decoder,
`requestVideoFrameCallback`, a manual `canvas.captureStream(0)` and
`MediaRecorder`. They render in real time. Mute has an additional first-party,
strictly bounded WebM path: it rebuilds only the EBML container, removes audio
TrackEntry/Block data and preserves each encoded video packet as an unchanged
Blob slice. Unsupported WebM structures and other containers retain the
existing renderer fallback. A requested MP4 or
WebM is shown only when the browser reports and successfully constructs that
exact recorder profile; output is reopened and decoded before a download is
shown. MOV, AVI, FLV, WMV, MTS and codec-name promises are intentionally not
offered.

Preserve-audio video operations distinguish three cases after a bounded warm
decode:

- A present track must appear in the captured stream or the operation fails.
- A trackless source may produce a verified video-only result only when the
  browser exposes an authoritative zero-length track inventory.
- Unknown track presence with no captured track fails closed.

This prevents an audio-capture limitation from being described as a silent
source. Video-to-WAV requires a proven captured audio track and rejects a
trackless video. Its fresh hidden processing element is always audio-only, even
for a video container, so the WAV path never allocates or decodes video frames.
Audio tools write first-party 16-bit PCM WAV only; native
MP3/M4A/bitrate parameters are displayed as non-applicable rather than
silently applied.

GIF is an in-tree GIF89a writer with a deterministic 3-3-2 palette. It has no
audio. Before rendering it verifies that the browser can independently decode
every frame of a tiny animated GIF, and it independently decodes every output
frame before publication. Engines without animated `ImageDecoder` support are
disabled rather than receiving an unverified GIF.

Runtime availability is capability-based, not user-agent based. A browser
without the necessary local decoder, Canvas capture, decoded-video callback,
MediaRecorder, source capture stream, ScriptProcessor or animated GIF decoder
is kept disabled with a local unavailable message. Production-bundle evidence
currently covers Chrome with a real trusted click and without an autoplay-policy
bypass. Safari/WebKit remains a genuine device-validation gap; capability gates
must not be described as verified Safari support. No server or WebView fallback
exists.

## Envelopes

Raw compressed input is kept separate from decoded work:

| Envelope | Limit | Reason |
| --- | ---: | --- |
| Video raw file | 512 MiB | Existing local file admission cap |
| Video duration | 600 s | Real-time browser recording/runtime bound |
| Video decoded input | 4,096 px per edge; 8,847,360 pixels | Decoder/canvas memory bound |
| Video output | 1,920 px per edge; 2,073,600 pixels; 256 MiB | Canvas/encoder/output-memory bound |
| Video callbacks | 36,000 actual decoded frames | Observed cap; allows ten minutes at 60 fps, five at 120 fps |
| GIF | 30 s; 450 frames; 640 px per edge; 64 MiB | Pixel, CPU, LZW/output envelope |
| Audio raw file | 256 MiB | Existing local file admission cap |
| Audio decoded range | 300 s; 2 channels; 48 kHz; 115 MiB PCM estimate | AudioContext/retained-PCM bound |
| WAV result | 128 MiB including the 44-byte header | Bounded result allocation |

Output chunks are checked before retaining them. Video tracks, recorder
streams, hidden media elements, AudioContexts, object URLs and retained PCM
are closed or wiped on success, cancellation, errors, replacement and
unmount. WAV uses a fresh hidden element per run because a
`MediaElementAudioSourceNode` is single-use in several browsers. PCM channel
count and sample rate are fixed at the first callback; a later layout change
fails and wipes retained PCM.

Video dimensions are proportionally fitted to an even encoder frame. An
extreme valid metadata aspect ratio that would shrink either fitted edge below
2 pixels is rejected rather than silently stretching that edge to 2 pixels.

For WAV trimming, the explicit seek and `play()` must complete before audio is
retained. `HTMLMediaElement.currentTime` remains a range/stall guard, while
the `AudioProcessingEvent.playbackTime` sequence validates each real PCM
block. This avoids both leading paused silence and discarding valid blocks
when the browser's displayed media clock repeats between callbacks.

## Productive tool mapping

| Tool ID | Browser-local result |
| --- | --- |
| `videocompress` | Re-rendered MP4/WebM only when the selected recorder profile is available; the decimal `target_mb` budget is capped below the source and a non-smaller result is rejected |
| `videoconvert` | Re-rendered verified MP4/WebM; no MOV promise |
| `videoaudio` | 16-bit PCM WAV from a proven video audio track |
| `videotrim` | Decoded-timestamp re-render with bounded A/V range |
| `videogif` | Verified animated GIF89a, no audio |
| `videomute` | Packet-preserving lossless WebM audio removal when the strict container profile matches; otherwise re-rendered video; always zero verified output audio tracks |
| `videosocial` | Re-rendered 9:16 or 1:1 fit/fill canvas result |
| `audioprocess` | Trimmed and optionally peak-normalized 16-bit PCM WAV |

## Verification

`scripts/local-media-browser-smoke.mjs` reads the finished production asset
manifest and imports the actual emitted route chunk for each of the eight
tools in a real headless Chrome browser. It selects small local WebM fixtures, runs each
adapter and reopens every produced download. It also covers final recorder
data, decoded trim boundaries, audible and silent tracks, fail-closed ambiguous
track inventory, authoritative zero-track handling, WAV replay/normalization/channel-layout
and trim checks, cancellation/replacement/unmount cleanup, GIF timing/LZW
code-width growth/reset and independent decoding of later frames. The harness
rejects body-capable or unexpected same-origin requests as well as every
external request.

Run it with the repository's already-installed dependency tree; it does not
install packages or create a production cache:

```sh
/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node scripts/local-media-browser-smoke.mjs
```

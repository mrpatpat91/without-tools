# WITHOUT. iOS

Native-first SwiftUI application for iPhone and iPad. The checked-in Xcode project is generated from `project.yml`; the local Swift package keeps processors and App Intents independently buildable.

## Reproducible commands

From `ios/`:

```sh
swift run catalog-generator ../public/tools.json \
  Sources/WithoutCore/Generated/ToolCatalog.generated.swift \
  Sources/WithoutIntents/Generated/AppShortcuts.generated.swift
swift run catalog-generator --check ../public/tools.json \
  Sources/WithoutCore/Generated/ToolCatalog.generated.swift \
  Sources/WithoutIntents/Generated/AppShortcuts.generated.swift
swift run core-checks
swift run ios-audit .
swift build --target WithoutAppTypecheck
./scripts/test-with-command-line-tools.sh
xcodegen generate --spec project.yml
```

The test wrapper supplies the Testing framework paths shipped inside current Apple Command Line Tools. Full Xcode and an iOS SDK are still required for the `WITHOUT` Xcode scheme, simulator/device execution, XCTest UI coverage, signing and archive validation.

The native SwiftUI app supports iOS 17 and later. App Intents, App Shortcuts and Spotlight entities currently require iOS 18 or later because their typed file/entity APIs are gated there; all tools remain available through the app on iOS 17.

The in-app PDF signature tool lets a person draw a signature or prepare a selected PNG, JPEG or WebP locally, then drag and proportionally resize it on an explicit PDF page preview. Optional date and location text fields can be enabled separately, edited, selected, moved and resized independently on that same page; the date is formatted once from the user's local calendar, locale and timezone, while location starts blank and never uses Location Services. All three coordinates are normalized to the upright crop box and are converted only during export, so offset crop boxes and page rotation do not move a mark outside the visible page. Raw PDF and image inputs are each capped at 150 MiB; the freshly encoded sRGB PNG without copied source metadata or profiles is capped at 20 MiB and four million pixels. The app always keeps each mark within the crop box. These are static visible appearances, not a cryptographic, certificate-backed or qualified signature. The existing App Intent deliberately retains its backward-compatible typed-name/position/width parameters: App Intents cannot expose an interactive canvas or page-placement surface, so custom placement and optional metadata text are available in the app after explicit preview loading.

The generated catalog preserves all 61 canonical entries and their order. Native readiness is separate from web readiness: background removal has `webStatus == .unavailable` while its native Vision processor remains ready. Fifty-eight processors are enabled; each has an explicit native screen and local result behavior. Native `upscale`, `screenrecord` and `pdfpassword` remain Soon for distinct engineering reasons: AMD's pinned Apache-2.0 SESR model still needs a reproducible Core ML conversion plus parity, bounded-tiling, memory, performance and real-device tests; ReplayKit still needs a directly and continuously bounded capture-to-file implementation proven on devices; and the password tool still needs a reproducible native qpdf build with AES, memory, notice and export-compliance verification. The full enabled-tool list, honest native subsets and exact gates are maintained in `docs/ios-native-coverage.md`. None of these gates assumes a paid licence or service. The website's media and Tiny speech replacements remain separate from the native Apple-framework processors; the disabled web background source is retained only for review and tests, and neither its runtime nor the old IMG.LY/FFmpeg binaries are linked into the native app.

`tools.without.app` is a provisional bundle identifier. Confirm it before creating the App Store Connect record. Do not add a development team or signing secret to source control.

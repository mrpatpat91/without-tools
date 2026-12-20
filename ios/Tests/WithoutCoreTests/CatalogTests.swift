import Foundation
import Testing
@testable import WithoutCore

struct CatalogTests {
    @Test
    func canonicalCatalogIsCompleteAndOrdered() {
        #expect(GeneratedToolCatalog.all.count == 61)
        #expect(GeneratedToolCatalog.all.first?.id == .convert)
        #expect(GeneratedToolCatalog.all.last?.id == .audioprocess)
        #expect(Set(GeneratedToolCatalog.all.map(\.id)).count == 61)
        #expect(GeneratedToolCatalog.all.allSatisfy { $0.isLocalProcessing })
    }

    @Test
    func webAndNativeStatusesStaySeparate() {
        #expect(GeneratedToolCatalog.all.filter { $0.webStatus == .ready }.count == 60)
        #expect(GeneratedToolCatalog.all.filter { $0.webStatus == .unavailable }.map(\.id) == [.background])
        #expect(GeneratedToolCatalog.all.filter { $0.webStatus == .soon }.count == 0)
        #expect(
            NativeCapabilityRegistry.readyToolIDs
                == [
                    .convert, .imageedit, .imageresize,
                    .shrink, .ki, .background, .ocr, .wm, .social, .imagecollage, .imagecolors, .exif, .exifview,
                    .img2pdf, .scan, .merge, .pdfsplit, .pdfextract, .pdfimages, .pdftext,
                    .pdfcompare, .form, .pdfpages, .pdfwatermark, .pdfnumbers, .pdfmetadata, .pdfcompress,
                    .invoice, .passport, .cv, .pdfxlsx, .pdfdocx, .pdfembeddedimages,
                    .videotrim, .videogif, .videomute, .videosocial, .videocompress, .videoconvert, .videoaudio,
                    .favicon,
                    .qr, .password, .hash, .unittime, .devicecheck, .contactfiles, .zipfiles, .audioprocess, .voice, .csv, .tableconvert, .tablemerge, .diff, .idcopy,
                    .redact,
                    .sign,
                    .pdfa,
                ]
        )
        #expect(NativeCapabilityRegistry.availability(for: .convert) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .imageedit) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .imageresize) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .ki) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .background) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .videotrim) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .videocompress) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .videoconvert) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .videoaudio) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .audioprocess) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .voice) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .csv) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .tableconvert) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .tablemerge) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .diff) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .idcopy) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .scan) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .form) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .devicecheck) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .pdfcompress) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .redact) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .zipfiles) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .sign) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .pdfa) == .ready)
        #expect(NativeCapabilityRegistry.availability(for: .pdfembeddedimages) == .ready)
    }

    @Test
    func unknownParametersAreSilentlyDiscarded() {
        let result = GeneratedToolCatalog.filteredParameters(
            for: .shrink,
            from: ["target_kb": "500", "unknown": "ignored"]
        )
        #expect(result == ["target_kb": "500"])
        #expect(GeneratedToolCatalog.filteredParameters(for: .hash, from: ["unexpected": "value"]) == [:])
        #expect(GeneratedToolCatalog.filteredParameters(for: .shrink, from: ["target_kb": "nan"]) == [:])
        #expect(GeneratedToolCatalog.filteredParameters(for: .qr, from: ["mode": "script"]) == [:])
        #expect(GeneratedToolCatalog.filteredParameters(for: .qr, from: ["mode": "wifi"]) == ["mode": "wifi"])
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .imageedit,
                from: ["crop": "3:2", "orientation": "portrait", "unknown": "ignored"]
            ) == ["crop": "3:2", "orientation": "portrait"]
        )
        #expect(
            GeneratedToolCatalog.filteredParameters(for: .imageedit, from: ["orientation": "diagonal"])
                == [:]
        )
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .convert,
                from: ["to": "png", "from": "auto", "execute": "true"]
            ) == ["to": "png"]
        )
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .imageresize,
                from: ["width": "nan", "height": "1080", "format": "tiff"]
            ) == ["height": "1080"]
        )
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .scan,
                from: ["mode": "gray", "intensity": "30", "unknown": "ignored"]
            ) == ["mode": "gray", "intensity": "30"]
        )
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .scan,
                from: ["mode": "camera", "intensity": "31"]
            ).isEmpty
        )
        #expect(GeneratedToolCatalog.filteredParameters(for: .devicecheck, from: ["execute": "true"]) == [:])
        #expect(GeneratedToolCatalog.filteredParameters(for: .voice, from: ["model": "base"]) == [:])
        #expect(GeneratedToolCatalog.filteredParameters(for: .videoaudio, from: ["bitrate_kbps": "192"]) == [:])
        #expect(GeneratedToolCatalog.filteredParameters(for: .audioprocess, from: ["format": "mp3"]) == [:])
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .upscale,
                from: ["scale": "4", "format": "png"]
            ) == ["format": "png"]
        )
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .pdfembeddedimages,
                from: ["execute": "true", "format": "jpg"]
            ) == [:]
        )
        #expect(
            GeneratedToolCatalog.filteredParameters(
                for: .ki,
                from: [
                    "real": "unklar",
                    "edit": "nein",
                    "kontext": "werbung",
                    "visible_label": "true",
                    "style": "neon",
                    "unknown": "ignored",
                ]
            ) == [
                "real": "unklar",
                "edit": "nein",
                "kontext": "werbung",
                "visible_label": "true",
            ]
        )
    }

    @Test
    func hashCatalogUsesTheOnlyUnboundedStreamedFileForm() throws {
        let limits = try #require(GeneratedToolCatalog.byID[.hash]?.inputLimits)
        #expect(limits.maximumFiles == 1)
        #expect(limits.maximumInputBytes == nil)
        #expect(limits.maximumTotalBytes == nil)

        let imageLimits = try #require(GeneratedToolCatalog.byID[.convert]?.inputLimits)
        #expect(imageLimits.maximumInputBytes == 52_428_800)
        #expect(imageLimits.maximumTotalBytes == 314_572_800)
    }

    @Test
    func generatedMediaLimitCopyMatchesTheNativeInputEnvelopes() throws {
        let sign = try #require(GeneratedToolCatalog.byID[.sign])
        let signLimits = try #require(sign.inputLimits)
        #expect(signLimits.maximumInputBytes == Int64(NativePDFLimits.maximumInputBytes))
        #expect(signLimits.maximumTotalBytes == Int64(NativePDFLimits.maximumInputBytes))
        #expect(sign.description.de.contains("Web: Unterschrift zeichnen"))
        #expect(sign.description.de.contains("iOS: zeichnen oder importieren"))
        #expect(sign.description.en.contains("Web: draw or import"))
        #expect(sign.description.en.contains("iOS: draw or import"))
        #expect(sign.description.en.contains("preserve the existing background/transparency"))

        let audio = try #require(GeneratedToolCatalog.byID[.audioprocess])
        let audioLimits = try #require(audio.inputLimits)
        #expect(audioLimits.maximumInputBytes == Int64(NativeAudioProcessLimits.maximumInputBytes))
        #expect(audioLimits.maximumTotalBytes == Int64(NativeAudioProcessLimits.maximumInputBytes))
        #expect(audio.note.de.contains("256 MiB"))
        #expect(audio.note.en.contains("256 MiB"))
        #expect(NativeAudioProcessLimits.maximumSourceDurationSeconds == 2 * 60 * 60)
        #expect(NativeAudioProcessLimits.maximumOutputDurationSeconds == 2 * 60 * 60)

        let conversion = try #require(GeneratedToolCatalog.byID[.videoconvert])
        let trim = try #require(GeneratedToolCatalog.byID[.videotrim])
        let gif = try #require(GeneratedToolCatalog.byID[.videogif])
        let mute = try #require(GeneratedToolCatalog.byID[.videomute])
        let social = try #require(GeneratedToolCatalog.byID[.videosocial])
        for entry in [conversion, trim, gif, mute, social] {
            let limits = try #require(entry.inputLimits)
            #expect(limits.maximumInputBytes == Int64(NativeVideoLimits.maximumInputBytes))
            #expect(limits.maximumTotalBytes == Int64(NativeVideoLimits.maximumInputBytes))
            #expect(entry.note.de.contains("512 MiB"))
            #expect(entry.note.en.contains("512 MiB"))
        }
        #expect(NativeVideoLimits.maximumSourceDurationSeconds == 4 * 60 * 60)
        #expect(try #require(GeneratedToolCatalog.byID[.videocompress]).producedTypes == ["video/mp4", "video/webm"])
        #expect(try #require(GeneratedToolCatalog.byID[.videotrim]).producedTypes == ["video/mp4", "video/webm"])
        #expect(try #require(GeneratedToolCatalog.byID[.videosocial]).producedTypes == ["video/mp4", "video/webm"])
        #expect(try #require(GeneratedToolCatalog.byID[.videoaudio]).producedTypes == ["audio/wav", "audio/mp4"])
        #expect(try #require(GeneratedToolCatalog.byID[.videomute]).producedTypes == ["video/mp4", "video/webm"])
        #expect(try #require(GeneratedToolCatalog.byID[.audioprocess]).producedTypes == ["audio/wav", "audio/mp4"])
        #expect(try #require(GeneratedToolCatalog.byID[.videoaudio]).parameters.isEmpty)
        #expect(audio.parameters.map(\.name) == ["start", "end", "volume"])
        #expect(try #require(GeneratedToolCatalog.byID[.voice]).parameters.map(\.name) == ["language"])

        let hash = try #require(GeneratedToolCatalog.byID[.hash])
        #expect(hash.description.de.contains("ohne Produkt-Dateigrößengrenze"))
        #expect(hash.description.en.contains("no product file-size cap"))
    }

    @Test
    func csvCatalogPublishesTheBoundedBrowserEnvelopeWhileNativeStreamsMore() throws {
        let csv = try #require(GeneratedToolCatalog.byID[.csv])
        let catalogLimits = try #require(csv.inputLimits)
        #expect(catalogLimits.maximumInputBytes == Int64(32 * 1_048_576))
        #expect(catalogLimits.maximumTotalBytes == Int64(32 * 1_048_576))
        #expect(csv.note.de.contains("32 MiB"))
        #expect(csv.note.en.contains("24 million decoded characters"))
        #expect(NativeCSVLimits.production.maximumInputBytes == 128 * 1_048_576)
        #expect(NativeCSVLimits.production.maximumPreviewRows == 30)
    }

    @Test
    func nativeDisplayCopyDoesNotRepeatWebOnlyFormatsOrBlockers() throws {
        let background = try #require(GeneratedToolCatalog.byID[.background])
        let csv = try #require(GeneratedToolCatalog.byID[.csv])
        let videoAudio = try #require(GeneratedToolCatalog.byID[.videoaudio])
        let videoConvert = try #require(GeneratedToolCatalog.byID[.videoconvert])
        let videoTrim = try #require(GeneratedToolCatalog.byID[.videotrim])
        let videoGIF = try #require(GeneratedToolCatalog.byID[.videogif])
        let videoMute = try #require(GeneratedToolCatalog.byID[.videomute])
        let videoSocial = try #require(GeneratedToolCatalog.byID[.videosocial])
        let audioProcess = try #require(GeneratedToolCatalog.byID[.audioprocess])
        let voice = try #require(GeneratedToolCatalog.byID[.voice])
        let ocr = try #require(GeneratedToolCatalog.byID[.ocr])
        let convert = try #require(GeneratedToolCatalog.byID[.convert])
        let tableConvert = try #require(GeneratedToolCatalog.byID[.tableconvert])
        let tableMerge = try #require(GeneratedToolCatalog.byID[.tablemerge])
        let fileDiff = try #require(GeneratedToolCatalog.byID[.diff])
        let idCopy = try #require(GeneratedToolCatalog.byID[.idcopy])
        let scan = try #require(GeneratedToolCatalog.byID[.scan])
        let deviceCheck = try #require(GeneratedToolCatalog.byID[.devicecheck])
        let screenRecord = try #require(GeneratedToolCatalog.byID[.screenrecord])
        let form = try #require(GeneratedToolCatalog.byID[.form])
        let pdfCompress = try #require(GeneratedToolCatalog.byID[.pdfcompress])
        let redaction = try #require(GeneratedToolCatalog.byID[.redact])
        let zipCreate = try #require(GeneratedToolCatalog.byID[.zipfiles])
        let visibleNameMark = try #require(GeneratedToolCatalog.byID[.sign])
        let pdfa = try #require(GeneratedToolCatalog.byID[.pdfa])
        let embeddedImages = try #require(GeneratedToolCatalog.byID[.pdfembeddedimages])

        #expect(!NativeCapabilityRegistry.displayDescription(for: background).en.contains("Deferred"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: csv).en.contains("DuckDB"))
        #expect(!NativeCapabilityRegistry.displaySublabel(for: csv)!.en.contains("pivot"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: videoAudio).en.contains("MP3"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoAudio).en.contains("8 to 192 kHz and 1 to 8 channels"))
        #expect(!NativeCapabilityRegistry.displaySublabel(for: videoConvert)!.en.contains("WebM"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoTrim).en.contains("optional first overlapping audio track"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoTrim).en.contains("H.264/AAC MP4"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoGIF).en.contains("orientation-aware animated GIF"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoGIF).en.contains("180 frames"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoMute).en.contains("passed through without re-encoding"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoMute).en.contains("otherwise it is re-encoded as H.264 MP4"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: videoMute).en.lowercased().contains("webm"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: videoMute).en.lowercased().contains("lossless"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoSocial).en.contains("1080 × 1920 or 1080 × 1080"))
        #expect(NativeCapabilityRegistry.displayDescription(for: videoSocial).en.contains("centre-cropped or with black borders"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: audioProcess).en.contains("normaliz"))
        #expect(NativeCapabilityRegistry.displayName(for: voice).en == "Transcribe voice memo locally")
        #expect(NativeCapabilityRegistry.displayDescription(for: voice).en.contains("on-device recognition"))
        #expect(NativeCapabilityRegistry.displayDescription(for: voice).en.contains("No automatic language detection"))
        #expect(!NativeCapabilityRegistry.searchText(for: voice, languageCode: "en").contains("Whisper"))
        #expect(NativeCapabilityRegistry.displayDescription(for: ocr).en.contains("Apple Vision"))
        #expect(NativeCapabilityRegistry.displayDescription(for: ocr).en.contains("50 pages"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: ocr).en.contains("Tesseract"))
        #expect(NativeCapabilityRegistry.displayDescription(for: convert).en.contains("WebP or AVIF only when"))
        #expect(!NativeCapabilityRegistry.displayName(for: tableConvert).en.contains("Excel"))
        #expect(NativeCapabilityRegistry.displayDescription(for: tableConvert).en.contains("no XLSX"))
        #expect(!NativeCapabilityRegistry.searchText(for: tableConvert, languageCode: "en").contains("Excel"))
        #expect(NativeCapabilityRegistry.displayName(for: tableMerge).en == "Merge CSV tables")
        #expect(NativeCapabilityRegistry.displayDescription(for: tableMerge).en.contains("no XLSX"))
        #expect(NativeCapabilityRegistry.displayDescription(for: tableMerge).en.contains("no XLSX, column mapping, or deduplication"))
        #expect(!NativeCapabilityRegistry.searchText(for: tableMerge, languageCode: "en").contains("deduplicate workbooks"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: fileDiff).en.contains("DOCX files"))
        #expect(NativeCapabilityRegistry.displayDescription(for: fileDiff).en.contains("no DOCX"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: idCopy).en.contains("redact sensitive"))
        #expect(NativeCapabilityRegistry.displayDescription(for: idCopy).en.contains("no cropping"))
        #expect(NativeCapabilityRegistry.displayName(for: scan).en == "Scan documents")
        #expect(NativeCapabilityRegistry.displayDescription(for: scan).en.contains("no perspective correction or OCR"))
        #expect(NativeCapabilityRegistry.displaySublabel(for: scan)?.en.contains("Files") == true)
        #expect(NativeCapabilityRegistry.displayDescription(for: deviceCheck).en.contains("records nothing"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: deviceCheck).en.contains("browser"))
        #expect(NativeCapabilityRegistry.availability(for: .screenrecord) == .soon)
        #expect(NativeCapabilityRegistry.displayName(for: screenRecord).en == "Screen recording (under review)")
        #expect(NativeCapabilityRegistry.displayDescription(for: screenRecord).en.contains("only WITHOUT. itself"))
        #expect(NativeCapabilityRegistry.displayDescription(for: screenRecord).en.contains("streaming API supplies sample buffers"))
        #expect(NativeCapabilityRegistry.displayDescription(for: screenRecord).en.contains("continuous size bounds"))
        #expect(NativeCapabilityRegistry.displaySublabel(for: screenRecord)?.en.contains("review pending") == true)
        #expect(NativeCapabilityRegistry.displayName(for: form).en == "Fill PDF form as static PDF")
        #expect(NativeCapabilityRegistry.displayDescription(for: form).en.contains("static sRGB image PDF"))
        #expect(NativeCapabilityRegistry.displayDescription(for: form).en.contains("scripts, signatures"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: form).en.contains("Adobe"))
        #expect(NativeCapabilityRegistry.displayName(for: pdfCompress).en == "Create raster PDF")
        #expect(NativeCapabilityRegistry.displayDescription(for: pdfCompress).en.contains("no target size"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: pdfCompress).en.contains("retaining text"))
        #expect(!NativeCapabilityRegistry.searchTerms(for: pdfCompress, languageCode: "en").contains("2 MB"))
        #expect(!NativeCapabilityRegistry.searchTerms(for: videoAudio, languageCode: "en").contains("video MP3"))
        #expect(NativeCapabilityRegistry.displayName(for: redaction).en == "Permanently redact PDF")
        #expect(NativeCapabilityRegistry.displayDescription(for: redaction).en.contains("no image import"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: redaction).en.contains("images and PDFs"))
        #expect(!NativeCapabilityRegistry.searchText(for: redaction, languageCode: "en").contains("JPG"))
        #expect(NativeCapabilityRegistry.displayName(for: zipCreate).en == "Create ZIP archive")
        #expect(NativeCapabilityRegistry.displayDescription(for: zipCreate).en.contains("no extraction"))
        #expect(!NativeCapabilityRegistry.displayDescription(for: zipCreate).en.contains("Extract"))
        #expect(!NativeCapabilityRegistry.searchText(for: zipCreate, languageCode: "en").contains("unzip"))
        #expect(NativeCapabilityRegistry.displayName(for: visibleNameMark).en == "Add visible signature to PDF")
        #expect(NativeCapabilityRegistry.displayDescription(for: visibleNameMark).en.contains("Draw a signature or import PNG"))
        #expect(NativeCapabilityRegistry.displayDescription(for: visibleNameMark).en.contains("only the finished PDF is shared"))
        #expect(NativeCapabilityRegistry.displayDescription(for: visibleNameMark).en.contains("separate App Intent remains limited to a typed name"))
        #expect(NativeCapabilityRegistry.displayDescription(for: visibleNameMark).en.contains("neither cryptographic integrity nor identity proof"))
        #expect(NativeCapabilityRegistry.displayDescription(for: visibleNameMark).en.contains("legally validated digital signature"))
        #expect(NativeCapabilityRegistry.displayDescription(for: visibleNameMark).en.contains("can edit or remove"))
        #expect(NativeCapabilityRegistry.searchText(for: visibleNameMark, languageCode: "en").contains("import signature image"))
        #expect(NativeCapabilityRegistry.displayName(for: pdfa).en == "Prepare PDF/A-2b candidate")
        #expect(NativeCapabilityRegistry.displayDescription(for: pdfa).en.contains("Prepared, not validated"))
        #expect(NativeCapabilityRegistry.displayDescription(for: pdfa).en.contains("external PDF/A validation"))
        #expect(NativeCapabilityRegistry.displayName(for: embeddedImages).en == "Compatible images from PDF")
        #expect(NativeCapabilityRegistry.displayDescription(for: embeddedImages).en.contains("No rendered pages"))
        #expect(NativeCapabilityRegistry.displayDescription(for: embeddedImages).en.contains("Flate/JPX/CCITT"))
        #expect(NativeCapabilityRegistry.displaySublabel(for: embeddedImages)?.en.contains("individual PNGs") == true)
    }

    @Test
    func nativeHeadersUseOnlyReviewedHashTimeAndVideoContracts() throws {
        let hash = try #require(GeneratedToolCatalog.byID[.hash])
        let unitTime = try #require(GeneratedToolCatalog.byID[.unittime])
        let videoTrim = try #require(GeneratedToolCatalog.byID[.videotrim])
        let videoGIF = try #require(GeneratedToolCatalog.byID[.videogif])
        let videoMute = try #require(GeneratedToolCatalog.byID[.videomute])
        let videoSocial = try #require(GeneratedToolCatalog.byID[.videosocial])

        let hashDescription = NativeCapabilityRegistry.displayDescription(for: hash).en
        #expect(hashDescription.contains("near-constant time"))
        #expect(hashDescription.contains("no product raw-byte cap"))
        #expect(hashDescription.contains("UInt64 byte counter"))
        #expect(hashDescription.contains("selected Files provider"))
        #expect(!hashDescription.lowercased().contains("browser"))

        let unitTimeDescription = NativeCapabilityRegistry.displayDescription(for: unitTime).en
        #expect(unitTimeDescription.contains("ten categories with Apple Foundation"))
        #expect(unitTimeDescription.contains("time zones provided by Foundation"))
        #expect(unitTimeDescription.contains("Nonexistent local daylight-saving times are rejected"))
        #expect(!unitTimeDescription.lowercased().contains("browser"))

        for entry in [videoTrim, videoGIF, videoMute, videoSocial] {
            let description = NativeCapabilityRegistry.displayDescription(for: entry)
            let sublabel = try #require(NativeCapabilityRegistry.displaySublabel(for: entry))
            for leak in ["browser", "on the web", "ios may", "webm", "lossless"] {
                #expect(!description.en.lowercased().contains(leak))
                #expect(!sublabel.en.lowercased().contains(leak))
                #expect(!NativeCapabilityRegistry.searchText(for: entry, languageCode: "en").lowercased().contains(leak))
            }
            for leak in ["browser", "im web", "ios kann", "webm", "verlustfrei"] {
                #expect(!description.de.lowercased().contains(leak))
                #expect(!sublabel.de.lowercased().contains(leak))
                #expect(!NativeCapabilityRegistry.searchText(for: entry, languageCode: "de").lowercased().contains(leak))
            }
        }

        #expect(NativeCapabilityRegistry.displaySublabel(for: videoTrim)?.en == "time range · H.264/AAC MP4")
        #expect(NativeCapabilityRegistry.displaySublabel(for: videoGIF)?.en == "up to 12 s · up to 15 FPS · no audio")
        #expect(NativeCapabilityRegistry.displaySublabel(for: videoMute)?.en == "MP4 · no audio · passthrough or H.264")
        #expect(NativeCapabilityRegistry.displaySublabel(for: videoSocial)?.en == "9:16 · 1:1 · H.264/AAC MP4")
    }

    @Test
    func nativeSignatureDocumentationKeepsImagePreparationLimitsExplicit() throws {
        let repositoryRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let coverage = try String(
            contentsOf: repositoryRoot.appendingPathComponent("docs/ios-native-coverage.md"),
            encoding: .utf8
        )
        let release = try String(
            contentsOf: repositoryRoot.appendingPathComponent("docs/ios-release.md"),
            encoding: .utf8
        )

        #expect(coverage.contains("without removing its background or alpha"))
        #expect(coverage.contains("shares only the finished PDF"))
        #expect(release.contains("neither removes white backgrounds nor shares the prepared PNG separately"))
    }

    @Test
    func deepLinksRequireOneExactToolPath() {
        #expect(ToolDeepLink.parse(URL(string: "without://tool/shrink")!)?.toolID == .shrink)
        #expect(ToolDeepLink.parse(URL(string: "without://tool/shrink/extra")!) == nil)
        #expect(ToolDeepLink.parse(URL(string: "https://without.tools/shrink")!) == nil)
    }
}

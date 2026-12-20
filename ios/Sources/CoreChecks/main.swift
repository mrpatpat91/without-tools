import AppIntents
import CoreGraphics
import CoreText
import Foundation
import ImageIO
@preconcurrency import PDFKit
import UniformTypeIdentifiers
import WithoutCore
import WithoutIntents

private enum CheckFailure: Error, CustomStringConvertible {
    case failed(String)

    var description: String {
        switch self {
        case let .failed(message): "Check failed: \(message)"
        }
    }
}

private struct MaximumRandomSource: RandomByteSource {
    func bytes(count: Int) throws -> [UInt8] {
        [UInt8](repeating: .max, count: count)
    }
}

@main
private enum CoreChecks {
    static func main() async throws {
        try checkCatalog()
        try await checkHash()
        try checkPassword()
        try checkImageShrink()
        try checkImageUtilities()
        try await checkNativeIDCopy()
        try checkImageTransforms()
        try checkAILabel()
        try checkNativeVideoPlanning()
        try checkNativeAudioPlanning()
        try checkNativeVoiceTranscriptionPlanning()
        try await checkNativeCSV()
        try await checkNativeTableConvert()
        try await checkNativeTableMerge()
        try await checkNativeFileDiff()
        try await checkNativeZIPCreate()
        try checkTemporaryFiles()
        try checkEverydayUtilities()
        try await checkVisionProcessors()
        try await checkScanDocument()
        try checkDeviceCheckMetrics()
        try await checkBasicPDFProcessors()
        try await checkNativePDFForm()
        try await checkNativePDFEmbeddedImages()
        try await checkNativePDFRasterCompression()
        try await checkNativePDFRedaction()
        try await checkNativePDFVisibleNameMark()
        try await checkNativePDFAPreparation()
        if #available(macOS 15.0, *) {
            try await checkIntent()
        }
        print("WITHOUT. core checks passed (29 groups).")
    }

    private static func require(_ condition: @autoclosure () -> Bool, _ message: String) throws {
        guard condition() else { throw CheckFailure.failed(message) }
    }

    private static func checkCatalog() throws {
        try require(GeneratedToolCatalog.all.count == 61, "catalog count")
        try require(Set(GeneratedToolCatalog.all.map(\.id)).count == 61, "unique catalog ids")
        try require(GeneratedToolCatalog.all.filter { $0.webStatus == .ready }.count == 60, "web-ready count")
        try require(GeneratedToolCatalog.byID[.background]?.webStatus == .unavailable, "background web unavailable")
        try require(NativeCapabilityRegistry.availability(for: .background) == .ready, "background native ready")
        let expectedNativeReadyIDs: Set<ToolID> = [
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
        let missingNativeReadyIDs = expectedNativeReadyIDs.subtracting(NativeCapabilityRegistry.readyToolIDs)
        let extraNativeReadyIDs = NativeCapabilityRegistry.readyToolIDs.subtracting(expectedNativeReadyIDs)
        try require(
            missingNativeReadyIDs.isEmpty && extraNativeReadyIDs.isEmpty,
            "native-ready ids: missing \(missingNativeReadyIDs), extra \(extraNativeReadyIDs)"
        )
        let filtered = GeneratedToolCatalog.filteredParameters(
            for: .shrink,
            from: ["target_kb": "500", "unknown": "discard"]
        )
        try require(filtered == ["target_kb": "500"], "unknown parameter filtering")
        try require(
            GeneratedToolCatalog.filteredParameters(for: .shrink, from: ["target_kb": "nan"]).isEmpty,
            "invalid numeric parameter filtering"
        )
        try require(
            GeneratedToolCatalog.filteredParameters(for: .qr, from: ["mode": "script"]).isEmpty,
            "invalid enum parameter filtering"
        )
        try require(
            GeneratedToolCatalog.filteredParameters(
                for: .imageedit,
                from: ["crop": "3:2", "orientation": "portrait", "unknown": "discard"]
            ) == ["crop": "3:2", "orientation": "portrait"],
            "image edit orientation parameter filtering"
        )
        try require(
            GeneratedToolCatalog.filteredParameters(
                for: .scan,
                from: ["mode": "gray", "intensity": "30", "unknown": "discard"]
            ) == ["mode": "gray", "intensity": "30"],
            "scan typed parameter filtering"
        )
        let link = URL(string: "without://tool/shrink?target_kb=500&unknown=discard")!
        try require(
            ToolDeepLink.parse(link) == ToolLaunchRequest(toolID: .shrink, parameters: ["target_kb": "500"]),
            "deep-link filtering"
        )
        let duplicated = URL(string: "without://tool/shrink?target_kb=500&target_kb=700")!
        try require(ToolDeepLink.parse(duplicated)?.parameters.isEmpty == true, "duplicate parameter filtering")
        try require(
            ToolDeepLink.parse(URL(string: "without://tool/shrink/extra")!) == nil,
            "exact deep-link path"
        )
        try require(
            ToolDeepLink.parse(URL(string: "without://tool/scan?mode=none&intensity=0")!)
                == ToolLaunchRequest(toolID: .scan, parameters: ["mode": "none"]),
            "scan deep-link filtering does not execute"
        )
        try require(
            GeneratedToolCatalog.filteredParameters(for: .devicecheck, from: ["execute": "true"]).isEmpty,
            "device check silently discards all deep-link parameters"
        )
        try require(
            GeneratedToolCatalog.filteredParameters(
                for: .pdfembeddedimages,
                from: ["execute": "true", "format": "jpg"]
            ).isEmpty,
            "embedded image extraction silently discards all deep-link parameters"
        )
    }

    private static func checkHash() async throws {
        let expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        let inMemory = try SHA256Service.hash(data: Data("abc".utf8), expectedHash: "SHA-256: \(expected)")
        try require(inMemory.hexadecimal == expected && inMemory.matchesExpected == true, "in-memory SHA-256")

        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("abc".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let streamed = try await SHA256Service.hashFile(at: url)
        try require(streamed.hexadecimal == expected, "streaming SHA-256")
    }

    private static func checkPassword() throws {
        let password = try PasswordGenerator.generate(
            options: PasswordOptions(length: 20),
            random: MaximumRandomSource()
        )
        try require(password.count == 20, "password length")
        try require(password.contains(where: \.isLowercase), "password lowercase")
        try require(password.contains(where: \.isUppercase), "password uppercase")
        try require(password.contains(where: \.isNumber), "password number")
        try require(password.contains(where: { "!@#$%^&*()-_=+[]{};:,.?".contains($0) }), "password symbol")
        try require(!password.contains(where: { "O0Il1".contains($0) }), "ambiguous character exclusion")
    }

    private static func checkImageShrink() throws {
        let input = try makePNG(width: 600, height: 400)
        let result = try ImageShrinkService.shrink(data: input, targetKilobytes: 20)
        try require(result.metTarget, "image target")
        try require(result.data.count <= 20 * 1_024, "image output size")
        try require(result.sourceWidth == 600 && result.sourceHeight == 400, "image source dimensions")
        try require(!result.sourceWasDownscaled, "ordinary image source resolution")
        try require(CGImageSourceCreateWithData(result.data as CFData, nil) != nil, "image output decode")

        let wideInput = try makePNG(width: 5_000, height: 2)
        let wideResult = try ImageShrinkService.shrink(data: wideInput, targetKilobytes: 20)
        try require(
            wideResult.sourceWasDownscaled
                && wideResult.sourceWidth == 5_000
                && wideResult.workingWidth <= ImageShrinkService.maximumEdge,
            "large image bounded working decode"
        )
        do {
            _ = try ImageShrinkService.shrink(
                data: makePNG(width: ImageShrinkService.maximumSourceEdge + 1, height: 1),
                targetKilobytes: 20
            )
            throw CheckFailure.failed("oversized source geometry accepted")
        } catch ImageShrinkError.sourceDimensionsExceeded {
            // Expected: header geometry is rejected before a full-resolution allocation.
        }

        let minimum = try ImageShrinkService.shrink(data: input, targetKilobytes: 0.001)
        try require(!minimum.metTarget, "honest minimum")
        do {
            _ = try ImageShrinkService.shrink(data: input, targetKilobytes: .greatestFiniteMagnitude)
            throw CheckFailure.failed("unbounded image target accepted")
        } catch ImageShrinkError.targetTooLarge {
            // Expected: conversion to Int must never be reachable for an unbounded value.
        }
    }

    private static func checkDeviceCheckMetrics() throws {
        try require(DeviceCheckMetrics.normalizedLevel(rms: 0) == 0, "device check silence")
        try require(DeviceCheckMetrics.normalizedLevel(rms: .nan) == 0, "device check rejects non-finite level")
        try require(
            DeviceCheckMetrics.normalizedLevel(rms: DeviceCheckMetrics.floorRMS) == 0,
            "device check exact floor level"
        )
        try require(
            DeviceCheckMetrics.normalizedLevel(rms: DeviceCheckMetrics.floorRMS.nextUp) > 0,
            "device check first level above floor"
        )
        try require(
            abs(DeviceCheckMetrics.normalizedLevel(rms: 0.1) - (2.0 / 3.0)) < 0.0001,
            "device check logarithmic meter"
        )
        try require(DeviceCheckMetrics.normalizedLevel(rms: 1) == 1, "device check maximum level")
    }

    private static func checkTemporaryFiles() throws {
        try require(
            TemporaryFiles.safeFilename("../../private report?.jpg") == "private-report-.jpg",
            "safe filename"
        )
        let staleStaging = TemporaryFiles.inputStagingDirectory()
            .appendingPathComponent("abandoned", isDirectory: true)
        try FileManager.default.createDirectory(at: staleStaging, withIntermediateDirectories: true)
        _ = try TemporaryFiles.reset()
        try require(!FileManager.default.fileExists(atPath: staleStaging.path), "abandoned staging cleanup")

        let url = try TemporaryFiles.write(Data("result".utf8), filename: "without result.txt")
        try require(FileManager.default.fileExists(atPath: url.path), "temporary result exists")
        TemporaryFiles.remove(url)
        try require(!FileManager.default.fileExists(atPath: url.path), "temporary result cleanup")

    }

    private static func checkEverydayUtilities() throws {
        let meters = try UnitTimeService.convert(1, from: .kilometers, to: .meters)
        try require(abs(meters - 1_000) < 0.000_001, "unit conversion")
        let zones = try UnitTimeService.convertTime(
            Date(timeIntervalSince1970: 0),
            from: "UTC",
            to: "Europe/Berlin"
        )
        try require(zones.destinationText.contains("01:00:00"), "time-zone conversion")

        let qr = try QRCodeService.png(payload: "https://without.tools")
        try require(CGImageSourceCreateWithData(qr as CFData, nil) != nil, "QR PNG")

        let event = try ContactFileService.calendarFile(
            CalendarEventInput(
                title: "Local review",
                start: Date(timeIntervalSince1970: 0),
                end: Date(timeIntervalSince1970: 3_600),
                timeZoneIdentifier: "UTC"
            )
        )
        try require(String(decoding: event, as: UTF8.self).contains("BEGIN:VEVENT\r\n"), "ICS event")
        let card = try ContactFileService.contactFile(ContactCardInput(givenName: "Ada"))
        try require(String(decoding: card, as: UTF8.self).contains("BEGIN:VCARD\r\n"), "vCard contact")
    }

    private static func checkImageUtilities() throws {
        let first = try makeForegroundPNG(width: 256, height: 192)
        let second = try makeForegroundPNG(width: 192, height: 256)

        let watermark = try ImageWatermarkService.watermark(
            data: first,
            options: ImageWatermarkOptions(text: "WITHOUT.", position: .bottomRight, opacity: 0.4)
        )
        try require(watermark.format == .jpeg && !watermark.data.isEmpty, "image watermark")

        let collage = try ImageCollageService.combine(
            data: [first, second],
            options: ImageCollageOptions(layout: .sideBySide, format: .png)
        )
        try require(collage.output.format == .png, "image collage format")
        try require(collage.layout.placements.map(\.sourceIndex) == [0, 1], "image collage order")

        let colors = try ImageColorService.analyze(
            data: first,
            selectedPoint: .center,
            scheme: .complementary
        )
        try require(!colors.palette.isEmpty && colors.schemeColors.count == 2, "image colours")

        let metadata = try ImageMetadataService.read(data: first)
        try require(metadata.width == 256 && metadata.height == 192, "image metadata")
        let cleaned = try ImageMetadataRemovalService.removeMetadata(data: first)
        try require(cleaned.format == .jpeg && !cleaned.data.isEmpty, "image metadata removal")

        let favicons = try FaviconService.create(data: first)
        try require(favicons.outputs.map(\.size) == FaviconService.sizes, "favicon dimensions")
        let faviconArchive = try FaviconZIPService.createArchive(outputs: favicons.outputs)
        try require(
            faviconArchive.entryNames == favicons.outputs.map(\.filename) && !faviconArchive.zipData.isEmpty,
            "favicon ZIP"
        )

        let social = try NativeCropExportService.social(data: first, preset: .linkedinBanner)
        try require(
            social.output.width == 1_584 && social.output.height == 396,
            "exact social crop"
        )
        let passport = try NativeCropExportService.passport(data: second)
        try require(
            passport.photo.width == 413 && passport.photo.height == 531
                && passport.sheet.width == 1_181 && passport.sheet.height == 1_772,
            "passport photo and print sheet"
        )
    }

    private static func checkNativeVideoPlanning() throws {
        try require(NativeVideoTimeParser.seconds("1:02.5") == 62.5, "video time parsing")
        try require(NativeVideoTimeParser.seconds("1.5:02") == nil, "video time grammar")
        let gif = try NativeVideoPlan(
            operation: .gif(startSeconds: 0, durationSeconds: 3, framesPerSecond: 12, width: 480),
            sourceDurationSeconds: 10,
            sourceWidth: 1_920,
            sourceHeight: 1_080
        )
        try require(
            gif.outputWidth == 480 && gif.outputHeight == 270 && gif.frameCount == 36,
            "bounded video GIF plan"
        )
        let social = try NativeVideoPlan(
            operation: .social(preset: .vertical, fit: .fill),
            sourceDurationSeconds: 30,
            sourceWidth: 1_920,
            sourceHeight: 1_080
        )
        try require(
            social.outputWidth == 1_080 && social.outputHeight == 1_920,
            "exact social video plan"
        )
    }

    private static func checkNativeAudioPlanning() throws {
        let plan = try NativeAudioProcessPlan(
            sourceDurationSeconds: 90,
            startSeconds: 15,
            endSeconds: 45
        )
        try require(plan.outputDurationSeconds == 30, "bounded audio trim plan")
        do {
            _ = try NativeAudioProcessPlan(
                sourceDurationSeconds: 90,
                startSeconds: 45,
                endSeconds: 15
            )
            throw CheckFailure.failed("invalid audio range accepted")
        } catch NativeAudioProcessError.invalidRange {
            // Expected.
        }
    }

    private static func checkNativeVoiceTranscriptionPlanning() throws {
        let plan = try NativeVoiceTranscriptionPlan(
            inputBytes: 32 * 1_024 * 1_024 + 1,
            durationSeconds: 300
        )
        try require(plan.durationSeconds == 300, "bounded local voice plan")
        try require(plan.inputBytes > 32 * 1_024 * 1_024, "ordinary five-minute WAV above legacy cap")
        try require(
            NativeVoiceTranscriptionLimits.maximumStagingChunkBytes == 1 * 1_024 * 1_024,
            "voice staging remains one MiB bounded"
        )
        try require(NativeVoiceLanguage(catalogValue: "auto") == nil, "native voice does not mislabel fixed locale as auto")
        try require(NativeVoiceLanguage.de.localeIdentifier == "de-DE", "native voice fixed locale")
        do {
            _ = try NativeVoiceTranscriptionPlan(
                inputBytes: NativeVoiceTranscriptionLimits.maximumInputBytes + 1,
                durationSeconds: 1
            )
            throw CheckFailure.failed("oversized voice input accepted")
        } catch NativeVoiceTranscriptionError.inputTooLarge {
            // Expected.
        }
        do {
            _ = try NativeVoiceTranscriptionProcessor.normalizedTranscript(" \u{0000} ")
            throw CheckFailure.failed("empty voice transcript accepted")
        } catch NativeVoiceTranscriptionError.emptyTranscript {
            // Expected.
        }
    }

    private static func checkNativeCSV() async throws {
        let source = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-core-check-\(UUID().uuidString).csv")
        try Data("name;score\nAda;1.5\nBob;2\n".utf8).write(to: source, options: .atomic)
        defer { try? FileManager.default.removeItem(at: source) }
        let analysis = try await NativeCSVService.analyze(at: source)
        defer { NativeCSVService.removeOutput(containing: analysis) }
        try require(analysis.delimiter == .semicolon, "CSV delimiter detection")
        try require(analysis.rowCount == 2 && analysis.headers == ["name", "score"], "CSV row plan")
        try require(
            analysis.columns[1].numericCount == 2
                && analysis.columns[1].minimum == 1.5
                && analysis.columns[1].maximum == 2,
            "CSV numeric summary"
        )
    }

    private static func checkNativeTableConvert() async throws {
        let source = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-table-check-\(UUID().uuidString).csv")
        try Data("name,score\nAda,1\n".utf8).write(to: source, options: .atomic)
        defer { try? FileManager.default.removeItem(at: source) }
        let result = try await NativeTableConvertService.convert(at: source, outputFormat: .json)
        defer { result.remove() }
        try require(result.inputFormat == .csv && result.outputFormat == .json, "table conversion formats")
        try require(result.rowCount == 1 && result.columnCount == 2, "table conversion dimensions")
        let records = try JSONSerialization.jsonObject(with: Data(contentsOf: result.url)) as? [[String: String]]
        try require(records?.first?["name"] == "Ada", "table conversion content")
    }

    private static func checkNativeTableMerge() async throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-table-merge-check-\(UUID().uuidString)", isDirectory: true)
        let first = root.appendingPathComponent("first.csv")
        let second = root.appendingPathComponent("second.csv")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try Data("name,score\nAda,1\n".utf8).write(to: first, options: .atomic)
        try Data("name;score\nGrace;=1+1\n".utf8).write(to: second, options: .atomic)
        defer { try? FileManager.default.removeItem(at: root) }

        let result = try await NativeTableMergeService.merge([first, second])
        defer { result.remove() }
        let output = try String(contentsOf: result.url, encoding: .utf8)
        try require(
            result.fileCount == 2 && result.rowCount == 2 && result.columnCount == 2,
            "table merge dimensions"
        )
        try require(
            output == "name,score\r\nAda,1\r\nGrace,'=1+1\r\n",
            "table merge normalized content"
        )
    }

    private static func checkNativeFileDiff() async throws {
        let left = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-diff-left-\(UUID().uuidString).txt")
        let right = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-diff-right-\(UUID().uuidString).txt")
        try Data("Alpha beta".utf8).write(to: left, options: .atomic)
        try Data("Alpha gamma".utf8).write(to: right, options: .atomic)
        defer {
            try? FileManager.default.removeItem(at: left)
            try? FileManager.default.removeItem(at: right)
        }
        let result = try await NativeFileDiffService.compare([left, right])
        defer { result.remove() }
        try require(
            result.comparison.addedBlockCount == 1
                && result.comparison.removedBlockCount == 1,
            "file text comparison"
        )
        let report = try String(contentsOf: result.reportURL, encoding: .utf8)
        try require(report.contains("[-beta-]") && report.contains("[+gamma+]"), "file diff report")
    }

    private static func checkNativeZIPCreate() async throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-zip-check-\(UUID().uuidString)", isDirectory: true)
        let first = root.appendingPathComponent("alpha.txt")
        let second = root.appendingPathComponent("bytes.bin")
        let firstData = Data("alpha".utf8)
        let secondData = Data([0, 1, 2, 255])
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try firstData.write(to: first)
        try secondData.write(to: second)
        defer { try? FileManager.default.removeItem(at: root) }

        let result = try await NativeZIPCreateService.createArchive(from: [first, second])
        let resultDirectory = result.url.deletingLastPathComponent()
        defer { result.remove() }
        let archive = try Data(contentsOf: result.url)
        let firstAfterProcessing = try Data(contentsOf: first)
        let secondAfterProcessing = try Data(contentsOf: second)
        try require(
            result.entryNames == ["file-01-alpha.txt", "file-02-bytes.bin"]
                && archive.starts(with: [0x50, 0x4B, 0x03, 0x04])
                && archive.suffix(22).starts(with: [0x50, 0x4B, 0x05, 0x06]),
            "ZIP32 STORE structure"
        )
        try require(
            archive.range(of: firstData) != nil && archive.range(of: secondData) != nil,
            "ZIP stored bytes"
        )
        try require(
            firstAfterProcessing == firstData && secondAfterProcessing == secondData,
            "ZIP source immutability"
        )
        result.remove()
        try require(!FileManager.default.fileExists(atPath: resultDirectory.path), "ZIP result cleanup")
    }

    private static func checkImageTransforms() throws {
        let source = try makePNG(width: 80, height: 40)
        let converted = try NativeImageTransformService.convert(data: source, to: .jpg)
        try require(
            converted.width == 80 && converted.height == 40 && converted.format == .jpg,
            "image conversion"
        )
        let resized = try NativeImageTransformService.resize(
            data: source,
            request: NativeImageDimensionRequest(
                mode: .percent,
                width: 25,
                height: 25,
                lockAspectRatio: true,
                editedAxis: .width,
                format: .png
            )
        )
        try require(resized.width == 20 && resized.height == 10, "image dimensions")
        let crop = try NativeImageTransformService.cropRect(
            width: 80,
            height: 40,
            request: NativeImageEditRequest(cropMode: .square)
        )
        try require(crop.width == 40 && crop.height == 40, "image crop")
        let portraitCrop = try NativeImageTransformService.cropRect(
            width: 80,
            height: 120,
            request: NativeImageEditRequest(cropMode: .threeTwo, cropOrientation: .portrait)
        )
        try require(
            portraitCrop.height * 2 == portraitCrop.width * 3 && portraitCrop.height > portraitCrop.width,
            "portrait image crop ratio"
        )
    }

    private static func checkNativeIDCopy() async throws {
        let source = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-id-copy-check-\(UUID().uuidString).png")
        try makePNG(width: 320, height: 200).write(to: source, options: .atomic)
        defer { try? FileManager.default.removeItem(at: source) }
        let result = try await NativeIDCopyService.createPDF(frontURL: source)
        defer { NativeIDCopyService.removeOutput(containing: result.url) }
        let document = CGPDFDocument(result.url as CFURL)
        try require(
            result.pageCount == 1
                && document?.numberOfPages == 1
                && result.byteCount > 0,
            "ID-copy A4 PDF"
        )
    }

    private static func checkAILabel() throws {
        let assessment = NativeAILabelAssessment(
            authenticity: .unclear,
            technicalEdit: .no,
            context: .publicInformation
        )
        try require(NativeAILabelService.level(for: assessment) == .level2, "AI-label assessment")
        let result = try NativeAILabelService.mark(
            data: makePNG(width: 320, height: 180),
            sourceFilename: "fixture.png",
            options: NativeAILabelOptions(
                assessment: assessment,
                sourceType: .generated,
                providesContextText: true,
                appliesVisibleLabel: false,
                locale: .en
            ),
            createdAt: Date(timeIntervalSince1970: 1_786_147_200)
        )
        let packet = try NativeAILabelService.standardXMPPacket(in: result.image.data)
        try require(
            result.image.format == .jpeg
                && result.protocolPDF.starts(with: Data("%PDF".utf8))
                && packet?.contains(NativeAILabelSourceType.generated.uri) == true,
            "AI-label JPEG, XMP and PDF"
        )
    }

    private static func checkVisionProcessors() async throws {
        let textInput = try makeTextPNG("WITHOUT HALLO 123")
        let recognized = try await NativeOCRProcessor.recognizeImage(data: textInput)
        try require(recognized.pages.count == 1, "OCR page count")
        try require(recognized.text.uppercased().contains("WITHOUT"), "OCR text")
        try require(recognized.text.contains("123"), "OCR digits")

        let foregroundInput = try makeForegroundPNG(width: 512, height: 512)
        let foreground = try await NativeBackgroundRemovalProcessor.removeBackground(from: foregroundInput)
        try require(foreground.width == 512 && foreground.height == 512, "foreground dimensions")
        try require(
            foreground.sourceWidth == 512
                && foreground.sourceHeight == 512
                && !foreground.sourceWasDownscaled,
            "foreground source dimensions"
        )
        try require(foreground.foregroundInstanceCount > 0, "foreground instances")
        guard let source = CGImageSourceCreateWithData(foreground.pngData as CFData, nil),
              CGImageSourceGetType(source) as String? == UTType.png.identifier else {
            throw CheckFailure.failed("foreground PNG")
        }
    }

    private static func checkScanDocument() async throws {
        let first = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-scan-check-\(UUID().uuidString).png")
        let second = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-scan-check-\(UUID().uuidString).png")
        try makePNG(width: 120, height: 80).write(to: first, options: .atomic)
        try makePNG(width: 80, height: 120).write(to: second, options: .atomic)
        defer {
            try? FileManager.default.removeItem(at: first)
            try? FileManager.default.removeItem(at: second)
        }

        let result = try await ScanDocumentService.createPDF(
            from: [first, second], mode: .document, intensity: 20
        )
        defer { ScanDocumentService.removeOutput(containing: result.url) }
        try require(result.contentType == "application/pdf" && result.pageCount == 2, "scan typed artifact")
        let outputData = try Data(contentsOf: result.url)
        try require(
            PDFDocument(url: result.url)?.pageCount == 2
                && outputData.starts(with: Array("%PDF-".utf8)),
            "scan PDF reopen"
        )
        do {
            _ = try await ScanDocumentService.createPDF(from: [first], mode: .document, intensity: 31)
            throw CheckFailure.failed("scan accepted an invalid intensity")
        } catch ScanDocumentError.invalidIntensity {
            // Expected.
        }
    }

    private static func checkBasicPDFProcessors() async throws {
        let input = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-core-check-\(UUID().uuidString)")
            .appendingPathExtension("png")
        try makePNG(width: 320, height: 180).write(to: input, options: .atomic)
        defer { try? FileManager.default.removeItem(at: input) }

        let imagePDF = try await ImageToPDFService.createPDF(from: [input])
        defer { ImageToPDFService.removeOutput(containing: imagePDF.url) }
        try require(imagePDF.pageCount == 1 && imagePDF.byteCount > 0, "image to PDF")

        let merged = try await NativePDFProcessor.merge([imagePDF.url, imagePDF.url])
        defer { NativePDFProcessor.removeOutput(containing: merged.url) }
        try require(merged.pageCount == 2 && merged.byteCount > 0, "PDF merge")

        let split = try await NativePDFProcessor.split(merged.url, mode: .eachPage)
        defer {
            if let first = split.first { NativePDFProcessor.removeOutput(containing: first.url) }
        }
        try require(split.count == 2 && split.allSatisfy { $0.pageCount == 1 }, "PDF split")

        let extracted = try await NativePDFProcessor.extractPages(merged.url, ranges: "2")
        defer { NativePDFProcessor.removeOutput(containing: extracted.url) }
        try require(extracted.pageCount == 1, "PDF page extraction")

        let rendered = try await NativePDFProcessor.renderPages(imagePDF.url, format: .png, dpi: 96)
        defer {
            if let first = rendered.first { NativePDFProcessor.removeOutput(containing: first.artifact.url) }
        }
        try require(rendered.count == 1 && rendered[0].artifact.byteCount > 0, "PDF page rendering")

        let resume = try await NativeCVProcessor.generate(
            NativeCVData(
                name: "Erika Mustermann",
                professionalTitle: "Projektleitung",
                profile: "Lokal erstelltes Kurzprofil.",
                skills: ["Planung", "Kommunikation"]
            ),
            template: .clear,
            locale: .de
        )
        defer { NativeCVProcessor.removeOutput(containing: resume.url) }
        let resumeData = try Data(contentsOf: resume.url)
        try require(
            resume.pageCount == 1 && resumeData.starts(with: Array("%PDF".utf8)),
            "résumé PDF"
        )

        let docx = try await NativeOfficeExportService.convert(resume.url, to: .docx, languageCode: "de")
        defer { NativeOfficeExportService.removeOutput(containing: docx.url) }
        let xlsx = try await NativeOfficeExportService.convert(resume.url, to: .xlsx, languageCode: "de")
        defer { NativeOfficeExportService.removeOutput(containing: xlsx.url) }
        let docxData = try Data(contentsOf: docx.url)
        let xlsxData = try Data(contentsOf: xlsx.url)
        try require(
            docxData.starts(with: [0x50, 0x4b])
                && xlsxData.starts(with: [0x50, 0x4b])
                && xlsx.rowCount != nil,
            "PDF Office exports"
        )

        let text = try await NativePDFProcessor.extractSearchableText(imagePDF.url, language: .en)
        defer { NativePDFProcessor.removeOutput(containing: text.textArtifact.url) }
        try require(text.pages.count == 1 && !text.hasSearchableText, "PDF searchable-text extraction")

        let comparison = try NativePDFProcessor.compareExtractedText("old text", "new text")
        let report = try await NativePDFComparisonReportBuilder.make(
            from: comparison,
            style: .inline,
            language: .en
        )
        try require(!comparison.isIdentical && report.text.contains("Added blocks"), "PDF text comparison")

        let plan = try NativePDFPagePlanParser.parse("2r90, 1", pageCount: 2)
        let organized = try await NativePDFProcessor.editPages(merged.url, plan: plan)
        defer { NativePDFProcessor.removeOutput(containing: organized.url) }
        try require(organized.pageCount == 2, "PDF page organization")

        let watermarked = try await NativePDFProcessor.addWatermark(
            imagePDF.url,
            options: NativePDFWatermarkOptions(text: "LOCAL", position: .diagonal, opacityPercent: 25)
        )
        defer { NativePDFProcessor.removeOutput(containing: watermarked.url) }
        try require(watermarked.pageCount == 1, "PDF watermark")

        let numbered = try await NativePDFProcessor.addPageNumbers(
            imagePDF.url,
            options: NativePDFPageNumberOptions(
                position: .bottomCenter,
                startNumber: 1,
                style: .pageOfTotal,
                language: .en
            )
        )
        defer { NativePDFProcessor.removeOutput(containing: numbered.url) }
        try require(numbered.pageCount == 1, "PDF page numbers")

        let metadata = try await NativePDFProcessor.editMetadata(
            imagePDF.url,
            update: .replace(NativePDFMetadataFields(title: "WITHOUT."))
        )
        defer { NativePDFProcessor.removeOutput(containing: metadata.url) }
        let metadataFields = try await NativePDFProcessor.readMetadata(metadata.url)
        try require(metadataFields.title == "WITHOUT.", "PDF document information")
    }

    private static func checkNativePDFForm() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-core-form-\(UUID().uuidString).pdf")
        let page = PDFPage()
        let text = PDFAnnotation(
            bounds: CGRect(x: 24, y: 144, width: 180, height: 28),
            forType: .widget,
            withProperties: nil
        )
        text.widgetFieldType = .text
        text.fieldName = "name"
        text.widgetStringValue = "Before"
        page.addAnnotation(text)
        let checkbox = PDFAnnotation(
            bounds: CGRect(x: 24, y: 96, width: 20, height: 20),
            forType: .widget,
            withProperties: nil
        )
        checkbox.widgetFieldType = .button
        checkbox.widgetControlType = PDFWidgetControlType(rawValue: 2)!
        checkbox.fieldName = "approved"
        checkbox.buttonWidgetState = PDFWidgetCellState(rawValue: 0)!
        page.addAnnotation(checkbox)
        let document = PDFDocument()
        document.insert(page, at: 0)
        guard document.write(to: inputURL) else {
            throw CheckFailure.failed("PDF form fixture")
        }
        defer { try? FileManager.default.removeItem(at: inputURL) }
        let source = try Data(contentsOf: inputURL)
        try require(
            PDFDocument(url: inputURL)?.page(at: 0)?.annotations.count == 2,
            "PDF form fixture annotations"
        )
        let inspection = try await NativePDFFormService.inspect(inputURL)
        try require(inspection.fields.map(\.id) == ["name", "approved"], "PDF form inspection")
        let result = try await NativePDFFormService.save(inputURL, updates: [
            NativePDFFormUpdate(fieldID: "name", value: .text("After")),
            NativePDFFormUpdate(fieldID: "approved", value: .checkbox(true)),
        ])
        defer { NativePDFFormService.removeOutput(containing: result.url) }
        try require(result.pageCount == 1 && result.byteCount > 5, "PDF form static artifact")
        try NativePDFFormService.verifyStaticOutput(result.url, pageCount: 1)
        let output = try Data(contentsOf: result.url)
        try require(
            !["/AcroForm", "/XFA", "/JavaScript", "/JS", "/Sig", "/Annots", "/URI", "/Launch"]
                .contains(where: { output.range(of: Data($0.utf8)) != nil }),
            "PDF form static-object removal"
        )
        let sourceAfterProcessing = try Data(contentsOf: inputURL)
        try require(sourceAfterProcessing == source, "PDF form source immutability")
    }

    private static func checkNativePDFEmbeddedImages() async throws {
        let input = try embeddedJPEGPDFFixture()
        defer { try? FileManager.default.removeItem(at: input) }
        let source = try Data(contentsOf: input)
        let result = try await NativePDFEmbeddedImageService.extract(input)
        guard let image = result.images.first else {
            throw CheckFailure.failed("embedded image extraction fixture")
        }
        defer { NativePDFEmbeddedImageService.removeOutput(containing: image.artifact.url) }
        try require(result.images.count == 1, "embedded image count")
        try require(image.width == 2 && image.height == 1, "embedded image dimensions")
        let output = try Data(contentsOf: image.artifact.url)
        try require(output.starts(with: [0x89, 0x50, 0x4e, 0x47]), "embedded PNG output")
        let sourceAfterProcessing = try Data(contentsOf: input)
        try require(sourceAfterProcessing == source, "embedded image source immutability")
    }

    private static func checkNativePDFRasterCompression() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-core-raster-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: inputURL as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CheckFailure.failed("raster PDF fixture")
        }
        var bounds = CGRect(x: 0, y: 0, width: 240, height: 160)
        context.beginPDFPage([
            kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
        ] as CFDictionary)
        context.setFillColor(CGColor(red: 0.1, green: 0.4, blue: 0.8, alpha: 1))
        context.fill(CGRect(x: 20, y: 20, width: 200, height: 120))
        context.endPDFPage()
        context.closePDF()
        defer { try? FileManager.default.removeItem(at: inputURL) }
        let sourceData = try Data(contentsOf: inputURL)

        let result = try await NativePDFRasterCompressionService.compress(
            inputURL,
            options: NativePDFRasterCompressionOptions(resolution: .screen, quality: .balanced)
        )
        defer { NativePDFRasterCompressionService.removeOutput(containing: result.artifact.url) }
        try require(result.pageCount == 1 && result.artifact.byteCount > 0, "raster PDF result")
        let sourceAfterProcessing = try Data(contentsOf: inputURL)
        try require(sourceAfterProcessing == sourceData, "raster PDF source immutability")
        guard let output = CGPDFDocument(result.artifact.url as CFURL), output.numberOfPages == 1 else {
            throw CheckFailure.failed("raster PDF reopen")
        }
    }

    private static func checkNativePDFRedaction() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-core-redaction-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: inputURL as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CheckFailure.failed("redaction PDF fixture")
        }
        var bounds = CGRect(x: 0, y: 0, width: 180, height: 240)
        context.beginPDFPage([
            kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
        ] as CFDictionary)
        let font = CTFontCreateWithName("Helvetica" as CFString, 18, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: "PRIVATE SOURCE TEXT",
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        context.textPosition = CGPoint(x: 18, y: 190)
        CTLineDraw(line, context)
        context.endPDFPage()
        context.closePDF()
        defer { try? FileManager.default.removeItem(at: inputURL) }
        let sourceData = try Data(contentsOf: inputURL)

        let preview = try await NativePDFRedactionService.preview(inputURL, pageNumber: 1)
        try require(
            preview.pageCount == 1 && preview.pixelWidth > 0 && preview.pixelHeight > 0,
            "redaction preview"
        )
        let result = try await NativePDFRedactionService.redact(
            inputURL,
            options: .init(redactions: [
                .init(pageNumber: 1, x: 0.05, y: 0.05, width: 0.90, height: 0.30),
            ])
        )
        defer { NativePDFRedactionService.removeOutput(containing: result.artifact.url) }
        try require(result.pageCount == 1 && result.redactionCount == 1, "redaction result")
        let sourceAfterProcessing = try Data(contentsOf: inputURL)
        try require(sourceAfterProcessing == sourceData, "redaction source immutability")
        let outputData = try Data(contentsOf: result.artifact.url)
        try require(outputData.range(of: Data("PRIVATE SOURCE TEXT".utf8)) == nil, "redaction source text removal")
        try require(outputData.range(of: Data("/DCTDecode".utf8)) == nil, "redaction lossless bitmap")
        guard let output = CGPDFDocument(result.artifact.url as CFURL), output.numberOfPages == 1 else {
            throw CheckFailure.failed("redaction PDF reopen")
        }
    }

    private static func checkNativePDFVisibleNameMark() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-core-name-mark-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: inputURL as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CheckFailure.failed("visible name mark PDF fixture")
        }
        for label in ["FIRST PAGE", "SECOND PAGE"] {
            var bounds = CGRect(x: 0, y: 0, width: 300, height: 400)
            context.beginPDFPage([
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
            ] as CFDictionary)
            let font = CTFontCreateWithName("Helvetica" as CFString, 18, nil)
            let line = CTLineCreateWithAttributedString(NSAttributedString(
                string: label,
                attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
            ))
            context.textPosition = CGPoint(x: 24, y: 200)
            CTLineDraw(line, context)
            context.endPDFPage()
        }
        context.closePDF()
        defer { try? FileManager.default.removeItem(at: inputURL) }
        let sourceData = try Data(contentsOf: inputURL)

        let result = try await NativePDFProcessor.addVisibleSignature(
            inputURL,
            options: NativePDFSignatureOptions(
                text: "A. Example",
                pageNumber: 2,
                position: .bottomRight,
                sizePercent: 20
            )
        )
        defer { NativePDFProcessor.removeOutput(containing: result.url) }
        guard let output = PDFDocument(url: result.url), output.pageCount == 2 else {
            throw CheckFailure.failed("visible name mark PDF reopen")
        }
        try require(
            output.page(at: 0)?.string?.contains("A. Example") == false
                && output.page(at: 1)?.string?.contains("A. Example") == true,
            "visible name mark selected page"
        )
        try require(result.filename.hasSuffix("-visible-name-mark.pdf"), "visible name mark filename")
        let sourceAfterProcessing = try Data(contentsOf: inputURL)
        try require(sourceAfterProcessing == sourceData, "visible name mark source immutability")
    }

    private static func checkNativePDFAPreparation() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-pdfa-check-\(UUID().uuidString).pdf")
        var bounds = CGRect(x: 0, y: 0, width: 240, height: 320)
        guard let consumer = CGDataConsumer(url: inputURL as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CheckFailure.failed("PDF/A fixture creation")
        }
        context.beginPDFPage([
            kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
        ] as CFDictionary)
        let font = CTFontCreateWithName("Helvetica" as CFString, 18, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: "Searchable source",
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        context.textPosition = CGPoint(x: 20, y: 160)
        CTLineDraw(line, context)
        context.endPDFPage()
        context.closePDF()
        defer { try? FileManager.default.removeItem(at: inputURL) }

        let result = try await NativePDFAPreparationService.prepare(inputURL)
        defer { NativePDFAPreparationService.removeOutput(containing: result.artifact.url) }
        guard let output = PDFDocument(url: result.artifact.url),
              output.pageCount == 1,
              let page = output.page(at: 0) else {
            throw CheckFailure.failed("PDF/A candidate reopen")
        }
        try require(
            page.annotations.isEmpty
                && (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            "PDF/A static candidate"
        )
    }

    @available(macOS 15.0, *)
    private static func checkIntent() async throws {
        try require(
            ShrinkImageIntent.authenticationPolicy == .requiresAuthentication
                && CheckSHA256Intent.authenticationPolicy == .requiresAuthentication
                && GeneratePasswordIntent.authenticationPolicy == .requiresAuthentication
                && GenerateTextQRCodeIntent.authenticationPolicy == .requiresAuthentication
                && ConvertUnitIntent.authenticationPolicy == .requiresAuthentication
                && CreateCalendarEventFileIntent.authenticationPolicy == .requiresAuthentication
                && CreateContactFileIntent.authenticationPolicy == .requiresAuthentication
                && RecognizeTextIntent.authenticationPolicy == .requiresAuthentication
                && RemoveImageBackgroundIntent.authenticationPolicy == .requiresAuthentication
                && AddImageWatermarkIntent.authenticationPolicy == .requiresAuthentication
                && CombineImagesIntent.authenticationPolicy == .requiresAuthentication
                && AnalyzeImageColorsIntent.authenticationPolicy == .requiresAuthentication
                && RemoveImageMetadataIntent.authenticationPolicy == .requiresAuthentication
                && ReadImageMetadataIntent.authenticationPolicy == .requiresAuthentication
                && ConvertImagesToPDFIntent.authenticationPolicy == .requiresAuthentication
                && MergePDFsIntent.authenticationPolicy == .requiresAuthentication
                && SplitPDFIntent.authenticationPolicy == .requiresAuthentication
                && ExtractPDFPagesIntent.authenticationPolicy == .requiresAuthentication
                && RenderPDFPagesIntent.authenticationPolicy == .requiresAuthentication
                && ExtractPDFTextIntent.authenticationPolicy == .requiresAuthentication
                && ComparePDFTextIntent.authenticationPolicy == .requiresAuthentication
                && OrganizePDFPagesIntent.authenticationPolicy == .requiresAuthentication
                && AddPDFWatermarkIntent.authenticationPolicy == .requiresAuthentication
                && AddPDFPageNumbersIntent.authenticationPolicy == .requiresAuthentication
                && EditPDFDocumentInformationIntent.authenticationPolicy == .requiresAuthentication
                && CompareFileTextLocallyIntent.authenticationPolicy == .requiresAuthentication
                && CreateIDCopyPDFIntent.authenticationPolicy == .requiresAuthentication
                && CreateLossyRasterPDFIntent.authenticationPolicy == .requiresAuthentication
                && CreateZIPLocallyIntent.authenticationPolicy == .requiresAuthentication
                && MergeCSVTablesLocallyIntent.authenticationPolicy == .requiresAuthentication
                && AddPDFVisibleSignatureIntent.authenticationPolicy == .requiresAuthentication
                && PreparePDFACandidateIntent.authenticationPolicy == .requiresAuthentication,
            "intent authentication policy"
        )
        try require(
            WITHOUTIntentsPackage.includedPackages.isEmpty,
            "framework App Intents package root"
        )
        let passwordIntent = GeneratePasswordIntent()
        passwordIntent.length = 24
        passwordIntent.includeLowercase = true
        passwordIntent.includeUppercase = true
        passwordIntent.includeNumbers = true
        passwordIntent.includeSymbols = true
        passwordIntent.excludeAmbiguous = true
        let passwordResult = try await passwordIntent.perform()
        try require(passwordResult.value?.count == 24, "typed password intent result")

        let hashURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("abc".utf8).write(to: hashURL)
        defer { try? FileManager.default.removeItem(at: hashURL) }
        let hashIntent = CheckSHA256Intent()
        hashIntent.file = IntentFile(fileURL: hashURL, filename: "fixture.bin", type: .data)
        hashIntent.expectedHash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        let hashResult = try await hashIntent.perform()
        try require(hashResult.value == hashIntent.expectedHash, "typed hash intent result")

        let imageURL = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).png")
        try makePNG(width: 64, height: 64).write(to: imageURL)
        defer { try? FileManager.default.removeItem(at: imageURL) }
        let imageIntent = ShrinkImageIntent()
        imageIntent.image = IntentFile(fileURL: imageURL, filename: "fixture.png", type: .png)
        imageIntent.targetKilobytes = 20
        let imageResult = try await imageIntent.perform()
        guard let outputFile = imageResult.value else {
            throw CheckFailure.failed("typed image intent missing result")
        }
        try require(!outputFile.data.isEmpty, "typed image intent result")
        if let outputURL = outputFile.fileURL {
            TemporaryFiles.remove(outputURL)
        }

        let qrIntent = GenerateTextQRCodeIntent()
        qrIntent.text = "https://without.tools"
        let qrResult = try await qrIntent.perform()
        guard let qrFile = qrResult.value else {
            throw CheckFailure.failed("typed QR intent missing result")
        }
        try require(!qrFile.data.isEmpty, "typed QR intent result")
        if let outputURL = qrFile.fileURL { TemporaryFiles.remove(outputURL) }

        let unitIntent = ConvertUnitIntent()
        unitIntent.value = 1
        unitIntent.sourceUnit = .kilometers
        unitIntent.destinationUnit = .meters
        let unitResult = try await unitIntent.perform()
        try require(unitResult.value == 1_000, "typed unit intent result")

        try require(
            Set(ToolEntity.nativeTools.map(\.id))
                == [
                    "convert", "imageedit", "imageresize",
                    "shrink", "ki", "background", "ocr", "wm", "social", "imagecollage", "imagecolors", "exif", "exifview",
                    "img2pdf", "scan", "merge", "pdfsplit", "pdfextract", "pdfimages", "pdftext",
                    "pdfcompare", "form", "pdfpages", "pdfwatermark", "pdfnumbers", "pdfmetadata", "pdfcompress",
                    "invoice", "passport", "cv", "pdfxlsx", "pdfdocx", "pdfembeddedimages",
                    "videotrim", "videogif", "videomute", "videosocial", "videocompress", "videoconvert", "videoaudio",
                    "favicon",
                    "qr", "password", "hash", "unittime", "devicecheck", "contactfiles", "zipfiles", "audioprocess", "voice", "csv", "tableconvert", "tablemerge", "diff", "idcopy",
                    "redact",
                    "sign",
                    "pdfa",
                ],
            "intent entities"
        )
    }

    private static func embeddedJPEGPDFFixture() throws -> URL {
        let jpeg = try makeJPEG(width: 2, height: 1)
        let imageDictionary = "<< /Type /XObject /Subtype /Image /Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length \(jpeg.count) >>"
        let content = Data("q 100 0 0 100 0 0 cm /Im0 Do Q".utf8)
        let objects: [Data] = [
            Data("<< /Type /Catalog /Pages 2 0 R >>".utf8),
            Data("<< /Type /Pages /Count 1 /Kids [3 0 R] >>".utf8),
            Data("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>".utf8),
            pdfStream(dictionary: imageDictionary, bytes: jpeg),
            pdfStream(dictionary: "<< /Length \(content.count) >>", bytes: content),
        ]
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-embedded-image-\(UUID().uuidString).pdf")
        try serializedPDF(objects: objects).write(to: url, options: .atomic)
        return url
    }

    private static func makeJPEG(width: Int, height: Int) throws -> Data {
        let colourSpace = CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: max(1, width) * 4,
            space: colourSpace,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { throw CheckFailure.failed("embedded JPEG bitmap") }
        context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 1, height: height))
        context.setFillColor(CGColor(red: 0, green: 0, blue: 1, alpha: 1))
        context.fill(CGRect(x: 1, y: 0, width: max(0, width - 1), height: height))
        guard let image = context.makeImage() else { throw CheckFailure.failed("embedded JPEG image") }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else { throw CheckFailure.failed("embedded JPEG destination") }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw CheckFailure.failed("embedded JPEG encode") }
        return output as Data
    }

    private static func pdfStream(dictionary: String, bytes: Data) -> Data {
        var output = Data("\(dictionary)\nstream\n".utf8)
        output.append(bytes)
        output.append(Data("\nendstream".utf8))
        return output
    }

    private static func serializedPDF(objects: [Data]) -> Data {
        var output = Data("%PDF-1.7\n".utf8)
        var offsets: [Int] = [0]
        for (index, object) in objects.enumerated() {
            offsets.append(output.count)
            output.append(Data("\(index + 1) 0 obj\n".utf8))
            output.append(object)
            output.append(Data("\nendobj\n".utf8))
        }
        let xrefOffset = output.count
        output.append(Data("xref\n0 \(objects.count + 1)\n0000000000 65535 f \n".utf8))
        for offset in offsets.dropFirst() {
            output.append(Data(String(format: "%010d 00000 n \n", offset).utf8))
        }
        output.append(Data("trailer\n<< /Size \(objects.count + 1) /Root 1 0 R >>\nstartxref\n\(xrefOffset)\n%%EOF\n".utf8))
        return output
    }

    private static func makePNG(width: Int, height: Int) throws -> Data {
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
        let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        for row in 0..<height {
            let hue = CGFloat(row) / CGFloat(max(1, height - 1))
            context.setFillColor(red: hue, green: 1 - hue, blue: 0.5, alpha: 1)
            context.fill(CGRect(x: 0, y: row, width: width, height: 1))
        }
        let image = context.makeImage()!
        let output = NSMutableData()
        let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        )!
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CheckFailure.failed("PNG fixture")
        }
        return output as Data
    }

    private static func makeTextPNG(_ text: String) throws -> Data {
        let width = 1_200
        let height = 300
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
        let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 92, nil)
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(
                string: text,
                attributes: [
                    NSAttributedString.Key(rawValue: kCTFontAttributeName as String): font,
                    NSAttributedString.Key(rawValue: kCTForegroundColorAttributeName as String):
                        CGColor(gray: 0, alpha: 1),
                ]
            )
        )
        context.textPosition = CGPoint(x: 40, y: 105)
        CTLineDraw(line, context)
        guard let image = context.makeImage() else { throw CheckFailure.failed("OCR fixture image") }
        return try encodePNG(image)
    }

    private static func makeForegroundPNG(width: Int, height: Int) throws -> Data {
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
        let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        context.setFillColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let unit = CGFloat(min(width, height)) / 512
        context.setFillColor(red: 0.08, green: 0.2, blue: 0.75, alpha: 1)
        context.fillEllipse(in: CGRect(x: 196 * unit, y: 340 * unit, width: 120 * unit, height: 120 * unit))
        context.fill(CGRect(x: 172 * unit, y: 150 * unit, width: 168 * unit, height: 210 * unit))
        context.setLineWidth(45 * unit)
        context.setLineCap(.round)
        context.move(to: CGPoint(x: 190 * unit, y: 280 * unit))
        context.addLine(to: CGPoint(x: 95 * unit, y: 210 * unit))
        context.move(to: CGPoint(x: 322 * unit, y: 280 * unit))
        context.addLine(to: CGPoint(x: 417 * unit, y: 210 * unit))
        context.move(to: CGPoint(x: 220 * unit, y: 160 * unit))
        context.addLine(to: CGPoint(x: 175 * unit, y: 55 * unit))
        context.move(to: CGPoint(x: 292 * unit, y: 160 * unit))
        context.addLine(to: CGPoint(x: 337 * unit, y: 55 * unit))
        context.strokePath()
        guard let image = context.makeImage() else { throw CheckFailure.failed("foreground fixture image") }
        return try encodePNG(image)
    }

    private static func encodePNG(_ image: CGImage) throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw CheckFailure.failed("PNG destination")
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CheckFailure.failed("PNG encode")
        }
        return output as Data
    }
}

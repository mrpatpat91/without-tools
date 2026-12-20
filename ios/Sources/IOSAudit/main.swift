import Foundation

private enum AuditError: Error, CustomStringConvertible {
    case failed(String)

    var description: String {
        switch self {
        case let .failed(message): "iOS audit failed: \(message)"
        }
    }
}

@main
private enum IOSAudit {
    static func main() throws {
        let root = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? ".")
            .standardizedFileURL
        try auditSources(root)
        try auditScanDocument(root)
        try auditPDFForm(root)
        try auditPDFEmbeddedImages(root)
        try auditDeviceCheck(root)
        try auditVoiceTranscription(root)
        try auditResultAds(root)
        try auditPrivacyManifest(root)
        try auditProject(root)
        print("WITHOUT. iOS source/privacy audit passed.")
    }

    private static func auditSources(_ root: URL) throws {
        let sourceRoots = ["App", "Sources/WithoutCore", "Sources/WithoutIntents"]
        let forbidden = [
            "URLSession",
            "import WebKit",
            "WKWebView",
            "import Network",
            "os_log(",
            "Logger(",
            "print(",
            "ATTrackingManager",
            "ASIdentifierManager",
        ]
        let allowedRemoteLinkFile = root.appendingPathComponent("App/AppModel.swift").standardizedFileURL
        let aiLabelMetadataFile = root
            .appendingPathComponent("Sources/WithoutCore/NativeAILabelService.swift")
            .standardizedFileURL
        let aiLabelMetadataIdentifiers: [(value: String, count: Int)] = [
            ("http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia", 1),
            ("http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia", 1),
            ("http://www.w3.org/1999/02/22-rdf-syntax-ns#", 1),
            ("http://iptc.org/std/Iptc4xmpExt/2008-02-29/", 1),
            ("http://ns.adobe.com/xap/1.0/\\u{0}", 2),
        ]
        let staticNamespaceIdentifiers = [
            "http://purl.org/dc/elements/1.1/",
            "http://purl.org/dc/terms/",
            "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
            "http://schemas.openxmlformats.org/package/2006/content-types",
            "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
            "http://schemas.openxmlformats.org/package/2006/relationships",
            "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
            "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
            "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
            "http://www.w3.org/2001/XMLSchema-instance",
        ]
        let fileManager = FileManager.default

        for relativeRoot in sourceRoots {
            let directory = root.appendingPathComponent(relativeRoot)
            guard let enumerator = fileManager.enumerator(
                at: directory,
                includingPropertiesForKeys: nil,
                options: [.skipsHiddenFiles]
            ) else {
                throw AuditError.failed("missing source root \(relativeRoot)")
            }
            for case let file as URL in enumerator where file.pathExtension == "swift" {
                let content = try String(contentsOf: file, encoding: .utf8)
                if content.lowercased().contains("paypal") {
                    throw AuditError.failed("direct PayPal reference in \(file.path)")
                }
                for token in forbidden where content.contains(token) {
                    throw AuditError.failed("forbidden token \(token) in \(file.path)")
                }
                var contentWithoutStaticNamespaces = content
                for identifier in staticNamespaceIdentifiers {
                    contentWithoutStaticNamespaces = contentWithoutStaticNamespaces.replacingOccurrences(
                        of: "=\\\"\(identifier)\\\"",
                        with: ""
                    )
                }
                if file.standardizedFileURL == aiLabelMetadataFile {
                    for identifier in aiLabelMetadataIdentifiers {
                        let actualCount = content.components(separatedBy: identifier.value).count - 1
                        guard actualCount == identifier.count else {
                            throw AuditError.failed(
                                "AI-label metadata identifier count changed for \(identifier.value)"
                            )
                        }
                        contentWithoutStaticNamespaces = contentWithoutStaticNamespaces.replacingOccurrences(
                            of: identifier.value,
                            with: ""
                        )
                    }
                }
                if file.standardizedFileURL != allowedRemoteLinkFile,
                   contentWithoutStaticNamespaces.contains("https://")
                    || contentWithoutStaticNamespaces.contains("http://") {
                    throw AuditError.failed("unexpected remote URL in \(file.path)")
                }
            }
        }

        let intentSources = root.appendingPathComponent("Sources/WithoutIntents")
        guard let intentEnumerator = fileManager.enumerator(
            at: intentSources,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            throw AuditError.failed("missing intent sources")
        }
        for case let file as URL in intentEnumerator where file.pathExtension == "swift" {
            let content = try String(contentsOf: file, encoding: .utf8)
            if content.contains("ResultAd") || content.contains("AdProvider") {
                throw AuditError.failed("advertising referenced by intent source \(file.path)")
            }
        }
    }

    private static func auditResultAds(_ root: URL) throws {
        let fileManager = FileManager.default
        let registryURL = root.appendingPathComponent("Sources/WithoutCore/CatalogModels.swift")
        let registry = try String(contentsOf: registryURL, encoding: .utf8)
        guard let declaration = registry.range(of: "public static let readyToolIDs: Set<ToolID> = ["),
              let closing = registry[declaration.upperBound...].firstIndex(of: "]") else {
            throw AuditError.failed("native-ready registry could not be read")
        }
        let readyList = registry[declaration.upperBound..<closing]
        let readyCount = readyList.matches(of: /\.[a-z][A-Za-z0-9]*/).count

        let viewsRoot = root.appendingPathComponent("App/Views")
        let routing = try String(
            contentsOf: viewsRoot.appendingPathComponent("ToolViews.swift"),
            encoding: .utf8
        )
        let routedViewNames = Set(routing.split(whereSeparator: \.isNewline).compactMap { line -> String? in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard trimmed.contains("(entry: entry"), let opening = trimmed.firstIndex(of: "(") else {
                return nil
            }
            return String(trimmed[..<opening])
        })
        guard let enumerator = fileManager.enumerator(
            at: viewsRoot,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            throw AuditError.failed("missing App/Views source root")
        }
        var adCount = 0
        for case let file as URL in enumerator where file.pathExtension == "swift" {
            let content = try String(contentsOf: file, encoding: .utf8)
            let adOffsets = offsets(of: "ResultAdView()", in: content)
            let belongsToRoutedTool = file.lastPathComponent == "ToolViews.swift" || routedViewNames.contains {
                content.contains("struct \($0)") || content.contains("private struct \($0)")
            }
            guard belongsToRoutedTool || adOffsets.isEmpty else {
                // A prototype may legitimately contain a result card before it is
                // routed and marked Ready. It must not count as a shipped ad.
                continue
            }
            adCount += adOffsets.count
            let resultBlockStarts = offsets(of: "if let result {", in: content)
                + offsets(of: "if let password {", in: content)
                + offsets(of: "if !outputs.isEmpty {", in: content)
                + offsets(of: "if !outputs.isEmpty,", in: content)
            let resultRanges = resultBlockStarts.compactMap { blockRange(startingAt: $0, in: content) }
            guard adOffsets.allSatisfy({ offset in resultRanges.contains(where: { $0.contains(offset) }) }) else {
                throw AuditError.failed("an ad is not enclosed by an explicit result block in \(file.path)")
            }
        }
        // A hardware diagnostic has no result artifact to share, advertise
        // against, or retain. All other Ready tools have one result-only ad.
        let resultlessReadyToolIDs: Set<String> = [".devicecheck"]
        let resultlessCount = resultlessReadyToolIDs.reduce(into: 0) { count, identifier in
            if readyList.contains(identifier) { count += 1 }
        }
        let expectedAdCount = readyCount - resultlessCount
        guard adCount == expectedAdCount else {
            throw AuditError.failed(
                "expected one result ad for each of \(expectedAdCount) artifact-producing native-ready tools, found \(adCount)"
            )
        }
    }

    private static func auditScanDocument(_ root: URL) throws {
        let service = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/ScanDocumentService.swift"),
            encoding: .utf8
        )
        let view = try String(
            contentsOf: root.appendingPathComponent("App/Views/ScanDocumentToolView.swift"),
            encoding: .utf8
        )
        let routing = try String(
            contentsOf: root.appendingPathComponent("App/Views/ToolViews.swift"),
            encoding: .utf8
        )
        let registry = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/CatalogModels.swift"),
            encoding: .utf8
        )
        let info = try String(contentsOf: root.appendingPathComponent("Config/Info.plist"), encoding: .utf8)
        let englishPurpose = try String(
            contentsOf: root.appendingPathComponent("Resources/en.lproj/InfoPlist.strings"),
            encoding: .utf8
        )
        let germanPurpose = try String(
            contentsOf: root.appendingPathComponent("Resources/de.lproj/InfoPlist.strings"),
            encoding: .utf8
        )
        guard routing.contains("case .scan:") && routing.contains("ScanDocumentToolView"),
              registry.contains("        .scan,"),
              service.contains("ImageToPDFInputSession"),
              service.contains("BoundedFileReader.read"),
              service.contains("Task.checkCancellation"),
              service.contains("outputBudget"),
              view.contains("Button { createPDF() }") && view.contains("ShareLink"),
              view.contains("ScanCameraCapture.stage"),
              view.contains("ScanDocumentLimits.maximumPageCount"),
              info.contains("NSCameraUsageDescription"),
              englishPurpose.contains("NSCameraUsageDescription"),
              germanPurpose.contains("NSCameraUsageDescription") else {
            throw AuditError.failed("scan tool is not fully wired as a bounded local workflow")
        }

        let intents = root.appendingPathComponent("Sources/WithoutIntents")
        guard let enumerator = FileManager.default.enumerator(
            at: intents,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            throw AuditError.failed("missing intent sources")
        }
        for case let file as URL in enumerator where file.pathExtension == "swift" {
            let content = try String(contentsOf: file, encoding: .utf8)
            if content.contains("ScanDocumentIntent") || content.contains("ScanDocumentService.createPDF") {
                throw AuditError.failed("interactive camera scan must not have a processing App Intent")
            }
        }
    }

    private static func auditPDFForm(_ root: URL) throws {
        let service = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/NativePDFFormService.swift"),
            encoding: .utf8
        )
        let view = try String(
            contentsOf: root.appendingPathComponent("App/Views/PDFFormToolView.swift"),
            encoding: .utf8
        )
        let routing = try String(
            contentsOf: root.appendingPathComponent("App/Views/ToolViews.swift"),
            encoding: .utf8
        )
        let registry = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/CatalogModels.swift"),
            encoding: .utf8
        )
        guard routing.contains("case .form:") && routing.contains("PDFFormToolView"),
              registry.contains("        .form,"),
              service.contains("NativePDFInputSession"),
              service.contains("Task.checkCancellation"),
              service.contains("context.drawPDFPage(pageReference)"),
              service.contains("verifyStaticOutput"),
              service.contains("/AcroForm"),
              service.contains("page.annotations.isEmpty"),
              !service.contains("document.write(to:"),
              !service.contains("containsUnsupportedBehaviorMarker"),
              view.contains("Button { inspect() }") && view.contains("Button { save() }") && view.contains("ShareLink"),
              view.contains("statische Bild-PDF") && view.contains("static image PDF") else {
            throw AuditError.failed("PDF form tool is not a bounded, freshly rebuilt static workflow")
        }

        let intents = root.appendingPathComponent("Sources/WithoutIntents")
        guard let enumerator = FileManager.default.enumerator(
            at: intents,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            throw AuditError.failed("missing intent sources")
        }
        for case let file as URL in enumerator where file.pathExtension == "swift" {
            let content = try String(contentsOf: file, encoding: .utf8)
            if content.contains("PDFFormIntent") || content.contains("NativePDFFormService.save") {
                throw AuditError.failed("document-discovered PDF form fields must not have a processing App Intent")
            }
        }
    }

    private static func auditPDFEmbeddedImages(_ root: URL) throws {
        let service = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/NativePDFEmbeddedImageService.swift"),
            encoding: .utf8
        )
        let view = try String(
            contentsOf: root.appendingPathComponent("App/Views/PDFEmbeddedImagesToolView.swift"),
            encoding: .utf8
        )
        let routing = try String(
            contentsOf: root.appendingPathComponent("App/Views/ToolViews.swift"),
            encoding: .utf8
        )
        let registry = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/CatalogModels.swift"),
            encoding: .utf8
        )
        guard routing.contains("case .pdfembeddedimages:") && routing.contains("PDFEmbeddedImagesToolView"),
              registry.contains("        .pdfembeddedimages,"),
              service.contains("NativePDFInputSession"),
              service.contains("CGPDFStreamCopyData"),
              service.contains("DCTDecode"),
              service.contains("DeviceRGB") && service.contains("DeviceGray"),
              service.contains("SMask") && service.contains("ImageMask") && service.contains("DecodeParms"),
              service.contains("scanResources") && service.contains("case \"Form\":"),
              service.contains("Task.checkCancellation") && service.contains("maximumFormDepth"),
              service.contains("CGImageDestinationCreateWithURL"),
              service.contains("removeOutput"),
              view.contains("Button { extract() }") && view.contains("ShareLink") && view.contains("Button(role: .cancel)"),
              view.contains("keine gerenderten Seiten") && view.contains("never rendered pages") else {
            throw AuditError.failed("embedded PDF image tool is not a bounded, non-rendering JPEG-XObject workflow")
        }

        let intents = root.appendingPathComponent("Sources/WithoutIntents")
        guard let enumerator = FileManager.default.enumerator(
            at: intents,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            throw AuditError.failed("missing intent sources")
        }
        for case let file as URL in enumerator where file.pathExtension == "swift" {
            let content = try String(contentsOf: file, encoding: .utf8)
            if content.contains("PDFEmbeddedImagesIntent") || content.contains("NativePDFEmbeddedImageService.extract") {
                throw AuditError.failed("variable embedded-image extraction must not have a processing App Intent")
            }
        }
    }

    private static func auditDeviceCheck(_ root: URL) throws {
        let view = try String(
            contentsOf: root.appendingPathComponent("App/Views/DeviceCheckToolView.swift"),
            encoding: .utf8
        )
        let routing = try String(
            contentsOf: root.appendingPathComponent("App/Views/ToolViews.swift"),
            encoding: .utf8
        )
        let registry = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/CatalogModels.swift"),
            encoding: .utf8
        )
        let info = try String(contentsOf: root.appendingPathComponent("Config/Info.plist"), encoding: .utf8)
        let englishPurpose = try String(
            contentsOf: root.appendingPathComponent("Resources/en.lproj/InfoPlist.strings"),
            encoding: .utf8
        )
        let germanPurpose = try String(
            contentsOf: root.appendingPathComponent("Resources/de.lproj/InfoPlist.strings"),
            encoding: .utf8
        )
        guard routing.contains("case .devicecheck:") && routing.contains("DeviceCheckToolView"),
              registry.contains("        .devicecheck,"),
              view.contains("Button { camera.start() }") && view.contains("Button { microphone.start() }") && view.contains("Button { startKeyboardTest() }"),
              view.contains("AVCaptureDevice.requestAccess(for: .video)") && view.contains("AVCaptureDevice.requestAccess(for: .audio)"),
              view.contains("AVCaptureVideoPreviewLayer") && view.contains("AVAudioEngine") && view.contains("installTap") && view.contains("removeTap"),
              view.contains("DeviceCheckMetrics.normalizedLevel") && view.contains("onKeyPress") && view.contains("keyboardProbe = \"\""),
              view.contains(".onDisappear { tearDown() }") && view.contains("scenePhase") && view.contains("camera.stop()") && view.contains("microphone.stop()"),
              !view.contains("ShareLink") && !view.contains("ResultAdView"),
              info.contains("NSCameraUsageDescription") && info.contains("NSMicrophoneUsageDescription"),
              englishPurpose.contains("NSCameraUsageDescription") && englishPurpose.contains("NSMicrophoneUsageDescription"),
              germanPurpose.contains("NSCameraUsageDescription") && germanPurpose.contains("NSMicrophoneUsageDescription") else {
            throw AuditError.failed("device test is not a consented, teardown-safe local diagnostic")
        }

        let intents = root.appendingPathComponent("Sources/WithoutIntents")
        guard let enumerator = FileManager.default.enumerator(
            at: intents,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            throw AuditError.failed("missing intent sources")
        }
        for case let file as URL in enumerator where file.pathExtension == "swift" {
            let content = try String(contentsOf: file, encoding: .utf8)
            if content.contains("DeviceCheckIntent") || content.contains("DeviceCheckToolIntent") {
                throw AuditError.failed("interactive device diagnostic must not have a processing App Intent")
            }
        }
    }

    private static func auditVoiceTranscription(_ root: URL) throws {
        let service = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/NativeVoiceTranscriptionService.swift"),
            encoding: .utf8
        )
        let view = try String(
            contentsOf: root.appendingPathComponent("App/Views/VoiceTranscriptionToolView.swift"),
            encoding: .utf8
        )
        let routing = try String(
            contentsOf: root.appendingPathComponent("App/Views/ToolViews.swift"),
            encoding: .utf8
        )
        let registry = try String(
            contentsOf: root.appendingPathComponent("Sources/WithoutCore/CatalogModels.swift"),
            encoding: .utf8
        )
        let info = try String(contentsOf: root.appendingPathComponent("Config/Info.plist"), encoding: .utf8)
        let englishPurpose = try String(
            contentsOf: root.appendingPathComponent("Resources/en.lproj/InfoPlist.strings"),
            encoding: .utf8
        )
        let germanPurpose = try String(
            contentsOf: root.appendingPathComponent("Resources/de.lproj/InfoPlist.strings"),
            encoding: .utf8
        )
        guard routing.contains("case .voice:") && routing.contains("VoiceTranscriptionToolView"),
              registry.contains("        .voice,"),
              service.contains("requiresOnDeviceRecognition = true"),
              service.contains("supportsOnDeviceRecognition"),
              service.contains("SFSpeechRecognizer.requestAuthorization"),
              service.contains("startAccessingSecurityScopedResource"),
              service.contains("maximumInputBytes") && service.contains("maximumDurationSeconds"),
              service.contains("maximumTranscriptUTF8Bytes") && service.contains("recognitionTimeoutSeconds"),
              service.contains("TemporaryFiles.write"),
              view.contains("Button { transcribe() }") && view.contains("ShareLink"),
              view.contains("does not detect language automatically") && view.contains("no server or network fallback"),
              !view.contains("SFSpeechRecognizer.requestAuthorization"),
              info.contains("NSSpeechRecognitionUsageDescription"),
              englishPurpose.contains("NSSpeechRecognitionUsageDescription"),
              germanPurpose.contains("NSSpeechRecognitionUsageDescription") else {
            throw AuditError.failed("voice tool is not an explicit, bounded on-device Speech workflow")
        }

        let intents = root.appendingPathComponent("Sources/WithoutIntents")
        guard let enumerator = FileManager.default.enumerator(
            at: intents,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            throw AuditError.failed("missing intent sources")
        }
        for case let file as URL in enumerator where file.pathExtension == "swift" {
            let content = try String(contentsOf: file, encoding: .utf8)
            if content.contains("VoiceTranscriptionIntent") || content.contains("NativeVoiceTranscriptionProcessor.transcribe") {
                throw AuditError.failed("permission-gated voice transcription must not have a processing App Intent")
            }
        }
    }

    private static func offsets(of needle: String, in text: String) -> [String.Index] {
        var result = [String.Index]()
        var cursor = text.startIndex
        while let range = text.range(of: needle, range: cursor..<text.endIndex) {
            result.append(range.lowerBound)
            cursor = range.upperBound
        }
        return result
    }

    private static func blockRange(startingAt marker: String.Index, in text: String) -> Range<String.Index>? {
        guard let openingBrace = text[marker...].firstIndex(of: "{") else { return nil }
        var depth = 0
        var cursor = openingBrace
        while cursor < text.endIndex {
            switch text[cursor] {
            case "{": depth += 1
            case "}":
                depth -= 1
                if depth == 0 { return marker..<text.index(after: cursor) }
            default: break
            }
            cursor = text.index(after: cursor)
        }
        return nil
    }

    private static func auditPrivacyManifest(_ root: URL) throws {
        let url = root.appendingPathComponent("Resources/PrivacyInfo.xcprivacy")
        let data = try Data(contentsOf: url)
        guard let plist = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
              plist["NSPrivacyTracking"] as? Bool == false,
              (plist["NSPrivacyCollectedDataTypes"] as? [Any])?.isEmpty == true,
              let accessed = plist["NSPrivacyAccessedAPITypes"] as? [[String: Any]],
              accessed.count == 1,
              accessed[0]["NSPrivacyAccessedAPIType"] as? String == "NSPrivacyAccessedAPICategoryUserDefaults",
              accessed[0]["NSPrivacyAccessedAPITypeReasons"] as? [String] == ["CA92.1"] else {
            throw AuditError.failed("privacy manifest does not match the local-only baseline")
        }
        if plist["NSPrivacyTrackingDomains"] != nil {
            throw AuditError.failed("tracking domains are present")
        }
    }

    private static func auditProject(_ root: URL) throws {
        let project = root.appendingPathComponent("WITHOUT.xcodeproj/project.pbxproj")
        let content = try String(contentsOf: project, encoding: .utf8)
        guard content.contains("PrivacyInfo.xcprivacy") else {
            throw AuditError.failed("PrivacyInfo.xcprivacy is not in the app resources")
        }
        guard content.contains("WithoutCore"), content.contains("WithoutIntents") else {
            throw AuditError.failed("local Swift package products are not linked")
        }
        guard content.contains("WithoutAppIntentsPackage.swift") else {
            throw AuditError.failed("app-level AppIntentsPackage is not in the app target")
        }
        guard content.contains("ScanDocumentToolView.swift"),
              content.contains("DeviceCheckToolView.swift"),
              content.contains("InfoPlist.strings") else {
            throw AuditError.failed("native camera/microphone sources or localized purpose strings are not in the app target")
        }
    }
}

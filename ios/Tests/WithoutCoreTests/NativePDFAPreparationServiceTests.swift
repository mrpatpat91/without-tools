import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativePDFAPreparationServiceTests {
    @Test
    func rebuildsStaticPDFACandidateWithQuartzXMPAndSRGBOutputIntent() async throws {
        let input = try makePDF(text: "Searchable source text", width: 300, height: 400)
        defer { try? FileManager.default.removeItem(at: input) }
        let sourceData = try Data(contentsOf: input)

        let result = try await NativePDFAPreparationService.prepare(input)
        defer { NativePDFAPreparationService.removeOutput(containing: result.artifact.url) }

        #expect(result.pageCount == 1)
        #expect(result.artifact.pageCount == 1)
        #expect(result.artifact.contentType == "application/pdf")
        #expect(result.artifact.byteCount > 0)
        #expect(try Data(contentsOf: input) == sourceData)

        let output = try #require(PDFDocument(url: result.artifact.url))
        #expect(!output.isEncrypted)
        #expect(output.pageCount == 1)
        let outputText = (output.page(at: 0)?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        #expect(outputText.isEmpty)
        #expect(output.page(at: 0)?.annotations.isEmpty == true)
        #expect(output.page(at: 0)?.bounds(for: .mediaBox).size == CGSize(width: 300, height: 400))

        let markers = try pdfaMarkers(in: result.artifact.url)
        #expect(markers.xmp.contains("<pdfaid:part>2</pdfaid:part>"))
        #expect(markers.xmp.contains("<pdfaid:conformance>B</pdfaid:conformance>"))
        #expect(markers.outputIntentSubtype == "GTS_PDFA1")
        #expect(markers.outputProfileContainsSRGB)
        #expect(NativePDFAPreparationService.isSRGBICCProfile(markers.outputProfile))
    }

    @Test
    func rejectsAThreeComponentStreamThatOnlyPretendsToBeSRGBICC() {
        var fake = Data(repeating: 0, count: 128)
        fake.replaceSubrange(16..<20, with: Data("RGB ".utf8))
        fake.replaceSubrange(20..<24, with: Data("XYZ ".utf8))
        fake.replaceSubrange(36..<40, with: Data("acsp".utf8))
        fake.replaceSubrange(64..<68, with: Data("sRGB".utf8))
        #expect(!NativePDFAPreparationService.isSRGBICCProfile(fake))
    }

    @Test
    func preservesVisibleCropGeometryAcrossQuarterTurns() async throws {
        for rotation in [0, 90, 180, 270] {
            let input = try makeOffsetCropPDF(rotation: rotation)
            defer { try? FileManager.default.removeItem(at: input) }
            let sourceData = try Data(contentsOf: input)
            let source = try #require(PDFDocument(url: input))
            let sourcePage = try #require(source.page(at: 0))
            let sourceReference = try #require(sourcePage.pageRef)

            let result = try await NativePDFAPreparationService.prepare(input)
            defer { NativePDFAPreparationService.removeOutput(containing: result.artifact.url) }

            #expect(try Data(contentsOf: input) == sourceData)
            let output = try #require(PDFDocument(url: result.artifact.url))
            let outputPage = try #require(output.page(at: 0))
            #expect(outputPage.rotation == 0)
            #expect(outputPage.annotations.isEmpty)
            #expect(!(output.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String == "PRIVATE SOURCE TITLE"))

            let crop = sourceReference.getBoxRect(.cropBox).standardized
            let quarterTurn = rotation == 90 || rotation == 270
            let outputBounds = CGRect(
                x: 0,
                y: 0,
                width: quarterTurn ? crop.height : crop.width,
                height: quarterTurn ? crop.width : crop.height
            )
            expectSize(outputPage.bounds(for: .mediaBox).size, outputBounds.size)
            let sourceToOutput = sourceReference.getDrawingTransform(
                .cropBox,
                rect: outputBounds,
                rotate: 0,
                preserveAspectRatio: true
            )
            let markers: [(CGPoint, PDFARGBExpectation)] = [
                (CGPoint(x: crop.minX + 20, y: crop.minY + 20), .red),
                (CGPoint(x: crop.maxX - 20, y: crop.minY + 20), .green),
                (CGPoint(x: crop.minX + 20, y: crop.maxY - 20), .blue),
                (CGPoint(x: crop.maxX - 20, y: crop.maxY - 20), .black),
            ]
            for (sourcePoint, expected) in markers {
                let actual = try renderRGB(outputPage, at: sourcePoint.applying(sourceToOutput), scale: 3)
                #expect(expected.matches(actual))
            }
        }
    }

    @Test
    func rejectsUnreadableInputAndForwardsImmediateCancellation() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdfa-directory-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        do {
            _ = try await NativePDFAPreparationService.prepare(directory)
            Issue.record("Expected directory input to fail")
        } catch let error as NativePDFAPreparationError {
            #expect(error == .unreadableInput)
        }

        let input = try makePDF(text: "Cancellation fixture", width: 2_000, height: 2_000)
        defer { try? FileManager.default.removeItem(at: input) }
        let task = Task { try await NativePDFAPreparationService.prepare(input) }
        task.cancel()
        do {
            let result = try await task.value
            NativePDFAPreparationService.removeOutput(containing: result.artifact.url)
            Issue.record("Expected preparation to be cancelled")
        } catch is CancellationError {
            // Expected: cancellation propagates to the detached worker.
        }
    }

    @Test
    func rejectsSymbolicLinksAndEnforcesInputAndPageBounds() async throws {
        let input = try makePDF(text: "Bounded input", width: 100, height: 100)
        let symbolicLink = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdfa-link-\(UUID().uuidString).pdf")
        try FileManager.default.createSymbolicLink(at: symbolicLink, withDestinationURL: input)
        defer {
            try? FileManager.default.removeItem(at: symbolicLink)
            try? FileManager.default.removeItem(at: input)
        }
        await #expect(throws: NativePDFAPreparationError.unreadableInput) {
            try await NativePDFAPreparationService.prepare(symbolicLink)
        }

        let oversized = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdfa-oversized-\(UUID().uuidString).pdf")
        guard FileManager.default.createFile(atPath: oversized.path, contents: Data()) else {
            throw CocoaError(.fileWriteUnknown)
        }
        let handle = try FileHandle(forWritingTo: oversized)
        try handle.truncate(atOffset: NativePDFAPreparationService.maximumInputBytes + 1)
        try handle.close()
        defer { try? FileManager.default.removeItem(at: oversized) }
        await #expect(throws: NativePDFAPreparationError.inputTooLarge(
            maximumBytes: NativePDFAPreparationService.maximumInputBytes
        )) {
            try await NativePDFAPreparationService.prepare(oversized)
        }

        let tooManyPages = try makePDF(
            text: "",
            width: 1,
            height: 1,
            pageCount: NativePDFAPreparationService.maximumPageCount + 1
        )
        defer { try? FileManager.default.removeItem(at: tooManyPages) }
        await #expect(throws: NativePDFAPreparationError.pageLimitExceeded(
            maximum: NativePDFAPreparationService.maximumPageCount
        )) {
            try await NativePDFAPreparationService.prepare(tooManyPages)
        }
    }

    @Test
    func midRenderCancellationRemovesStagingAndOutputFamilies() throws {
        let input = try makePDF(text: "Cancellation fixture", width: 600, height: 800, pageCount: 2)
        defer { try? FileManager.default.removeItem(at: input) }
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdfa-cleanup-\(UUID().uuidString)", isDirectory: true)
        let staging = root.appendingPathComponent("staging", isDirectory: true)
        let output = root.appendingPathComponent("output", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }

        #expect(throws: CancellationError.self) {
            _ = try NativePDFAPreparationService.prepareForTesting(
                input,
                stagingRoot: staging,
                outputRoot: output
            ) { renderedPage in
                if renderedPage == 1 { throw CancellationError() }
            }
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)
        #expect(try FileManager.default.contentsOfDirectory(atPath: output.path).isEmpty)
    }

    private func makePDF(text: String, width: CGFloat, height: CGFloat, pageCount: Int = 1) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdfa-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for _ in 0..<pageCount {
            var bounds = CGRect(x: 0, y: 0, width: width, height: height)
            context.beginPDFPage([
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
            ] as CFDictionary)
            let font = CTFontCreateWithName("Helvetica" as CFString, 20, nil)
            let line = CTLineCreateWithAttributedString(NSAttributedString(
                string: text,
                attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
            ))
            context.textPosition = CGPoint(x: 24, y: 100)
            CTLineDraw(line, context)
            context.endPDFPage()
        }
        context.closePDF()
        return url
    }

    private func makeOffsetCropPDF(rotation: Int) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdfa-geometry-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var media = CGRect(x: 0, y: 0, width: 220, height: 160)
        var crop = CGRect(x: 40, y: 20, width: 120, height: 80)
        context.beginPDFPage([
            kCGPDFContextMediaBox as String: Data(bytes: &media, count: MemoryLayout<CGRect>.size),
            kCGPDFContextCropBox as String: Data(bytes: &crop, count: MemoryLayout<CGRect>.size),
        ] as CFDictionary)
        let markers: [(CGRect, CGColor)] = [
            (CGRect(x: crop.minX + 10, y: crop.minY + 10, width: 20, height: 20), CGColor(red: 1, green: 0, blue: 0, alpha: 1)),
            (CGRect(x: crop.maxX - 30, y: crop.minY + 10, width: 20, height: 20), CGColor(red: 0, green: 1, blue: 0, alpha: 1)),
            (CGRect(x: crop.minX + 10, y: crop.maxY - 30, width: 20, height: 20), CGColor(red: 0, green: 0, blue: 1, alpha: 1)),
            (CGRect(x: crop.maxX - 30, y: crop.maxY - 30, width: 20, height: 20), CGColor(gray: 0, alpha: 1)),
        ]
        for (rectangle, color) in markers {
            context.setFillColor(color)
            context.fill(rectangle)
        }
        context.endPDFPage()
        context.closePDF()

        let document = try #require(PDFDocument(url: url))
        let page = try #require(document.page(at: 0))
        page.rotation = rotation
        let annotation = PDFAnnotation(
            bounds: CGRect(x: crop.midX - 5, y: crop.midY - 5, width: 10, height: 10),
            forType: .square,
            withProperties: nil
        )
        annotation.contents = "PRIVATE SOURCE ANNOTATION"
        page.addAnnotation(annotation)
        document.documentAttributes = [PDFDocumentAttribute.titleAttribute: "PRIVATE SOURCE TITLE"]
        let modifiedURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdfa-geometry-modified-\(UUID().uuidString).pdf")
        guard document.write(to: modifiedURL) else { throw CocoaError(.fileWriteUnknown) }
        try? FileManager.default.removeItem(at: url)
        return modifiedURL
    }

    private func renderRGB(_ page: PDFPage, at point: CGPoint, scale: Int) throws -> (UInt8, UInt8, UInt8) {
        let bounds = page.bounds(for: .mediaBox).standardized
        let width = Int(bounds.width.rounded()) * scale
        let height = Int(bounds.height.rounded()) * scale
        let bytesPerRow = width * 4
        let byteCount = bytesPerRow * height
        let data = UnsafeMutableRawPointer.allocate(byteCount: byteCount, alignment: 64)
        defer { data.deallocate() }
        data.initializeMemory(as: UInt8.self, repeating: 255, count: byteCount)
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: data,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: bytesPerRow,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
              ), let pageReference = page.pageRef else {
            throw CocoaError(.coderInvalidValue)
        }
        context.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
        let target = CGRect(x: 0, y: 0, width: bounds.width, height: bounds.height)
        context.concatenate(pageReference.getDrawingTransform(.mediaBox, rect: target, rotate: 0, preserveAspectRatio: true))
        context.drawPDFPage(pageReference)
        let x = min(width - 1, max(0, Int((point.x * CGFloat(scale)).rounded())))
        let y = min(height - 1, max(0, Int((point.y * CGFloat(scale)).rounded())))
        let offset = (height - y - 1) * bytesPerRow + x * 4
        let pixels = data.assumingMemoryBound(to: UInt8.self)
        return (pixels[offset], pixels[offset + 1], pixels[offset + 2])
    }

    private func expectSize(_ actual: CGSize, _ expected: CGSize, tolerance: CGFloat = 0.05) {
        #expect(abs(actual.width - expected.width) <= tolerance)
        #expect(abs(actual.height - expected.height) <= tolerance)
    }

    private func pdfaMarkers(in url: URL) throws -> (xmp: String, outputIntentSubtype: String, outputProfileContainsSRGB: Bool, outputProfile: Data) {
        guard let document = CGPDFDocument(url as CFURL), let catalog = document.catalog else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var metadata: CGPDFStreamRef?
        guard CGPDFDictionaryGetStream(catalog, "Metadata", &metadata), let metadata else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var format = CGPDFDataFormat.raw
        guard let xmpData = CGPDFStreamCopyData(metadata, &format) as Data?,
              let xmp = String(data: xmpData, encoding: .utf8) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var intents: CGPDFArrayRef?
        guard CGPDFDictionaryGetArray(catalog, "OutputIntents", &intents), let intents else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var intent: CGPDFDictionaryRef?
        guard CGPDFArrayGetDictionary(intents, 0, &intent), let intent else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var subtype: UnsafePointer<CChar>?
        guard CGPDFDictionaryGetName(intent, "S", &subtype), let subtype else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var profile: CGPDFStreamRef?
        guard CGPDFDictionaryGetStream(intent, "DestOutputProfile", &profile), let profile else {
            throw CocoaError(.fileReadCorruptFile)
        }
        guard let profileData = CGPDFStreamCopyData(profile, &format) as Data? else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return (
            xmp,
            String(cString: subtype),
            profileData.range(of: Data("sRGB IEC61966-2.1".utf8)) != nil,
            profileData
        )
    }
}

private enum PDFARGBExpectation {
    case red
    case green
    case blue
    case black

    func matches(_ value: (UInt8, UInt8, UInt8)) -> Bool {
        switch self {
        case .red: value.0 > 180 && value.1 < 80 && value.2 < 80
        case .green: value.0 < 80 && value.1 > 150 && value.2 < 80
        case .blue: value.0 < 80 && value.1 < 80 && value.2 > 180
        case .black: value.0 < 70 && value.1 < 70 && value.2 < 70
        }
    }
}

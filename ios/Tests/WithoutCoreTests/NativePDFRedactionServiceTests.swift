import CoreGraphics
import CoreText
import Foundation
import ImageIO
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativePDFRedactionServiceTests {
    @Test
    func rebuildsLosslessOpaquePagesWithoutSourceObjectsAndKeepsSourceUntouched() async throws {
        let input = try makePDF(text: "SECRET SOURCE TEXT", width: 300, height: 400)
        defer { try? FileManager.default.removeItem(at: input) }
        let sourceData = try Data(contentsOf: input)
        let redaction = NativePDFRedaction(pageNumber: 1, x: 0.08, y: 0.08, width: 0.72, height: 0.24)

        let result = try await NativePDFRedactionService.redact(
            input,
            options: .init(redactions: [redaction])
        )
        defer { NativePDFRedactionService.removeOutput(containing: result.artifact.url) }

        #expect(result.pageCount == 1)
        #expect(result.redactionCount == 1)
        #expect(result.artifact.contentType == "application/pdf")
        #expect(result.artifact.byteCount > 0)
        #expect(result.artifact.byteCount <= NativePDFRedactionService.maximumOutputBytes)
        #expect(try Data(contentsOf: input) == sourceData)

        let outputData = try Data(contentsOf: result.artifact.url)
        #expect(outputData.range(of: Data("SECRET SOURCE TEXT".utf8)) == nil)
        #expect(outputData.range(of: Data("/DCTDecode".utf8)) == nil)

        let output = try #require(PDFDocument(url: result.artifact.url))
        #expect(output.pageCount == 1)
        #expect(output.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String != "PRIVATE SOURCE TITLE")
        let page = try #require(output.page(at: 0))
        #expect(page.rotation == 0)
        #expect(page.annotations.isEmpty)
        #expect((page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

        // Sample the centre and four points just inside the requested rectangle.
        // Lossless embedding must keep every sampled covered pixel black, including
        // near the mask edges where JPEG ringing could otherwise reveal source colour.
        let samples = [
            CGPoint(x: 0.44, y: 0.20),
            CGPoint(x: 0.085, y: 0.20),
            CGPoint(x: 0.795, y: 0.20),
            CGPoint(x: 0.44, y: 0.085),
            CGPoint(x: 0.44, y: 0.315),
        ]
        for normalizedTopLeftPoint in samples {
            let actual = try renderRGB(page, atNormalizedTopLeft: normalizedTopLeftPoint, scale: 4)
            #expect(RGBExpectation.black.matches(actual, strict: true))
        }
    }

    @Test
    func appliesUprightTopLeftRedactionsAcrossOffsetCropsAndQuarterTurns() async throws {
        let mask = NativePDFRedaction(pageNumber: 1, x: 0, y: 0, width: 0.40, height: 0.40)
        for rotation in [0, 90, 180, 270] {
            let input = try makeOffsetCropPDF(rotation: rotation)
            defer { try? FileManager.default.removeItem(at: input) }
            let sourceData = try Data(contentsOf: input)
            let source = try #require(PDFDocument(url: input))
            let sourcePage = try #require(source.page(at: 0))
            let sourceReference = try #require(sourcePage.pageRef)

            let result = try await NativePDFRedactionService.redact(
                input,
                options: .init(redactions: [mask])
            )
            defer { NativePDFRedactionService.removeOutput(containing: result.artifact.url) }

            #expect(try Data(contentsOf: input) == sourceData)
            let output = try #require(PDFDocument(url: result.artifact.url))
            let outputPage = try #require(output.page(at: 0))
            #expect(outputPage.rotation == 0)
            #expect(outputPage.annotations.isEmpty)
            #expect((outputPage.string ?? "").isEmpty)
            #expect(output.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String != "PRIVATE SOURCE TITLE")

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
            let markers: [(CGPoint, RGBExpectation)] = [
                (CGPoint(x: crop.minX + 20, y: crop.minY + 20), .red),
                (CGPoint(x: crop.maxX - 20, y: crop.minY + 20), .green),
                (CGPoint(x: crop.minX + 20, y: crop.maxY - 20), .blue),
                (CGPoint(x: crop.maxX - 20, y: crop.maxY - 20), .yellow),
            ]
            var redactedMarkerCount = 0
            for (sourcePoint, expected) in markers {
                let outputPoint = sourcePoint.applying(sourceToOutput)
                let normalized = CGPoint(
                    x: outputPoint.x / outputBounds.width,
                    y: 1 - outputPoint.y / outputBounds.height
                )
                let isRedacted = normalized.x >= mask.x
                    && normalized.x <= mask.x + mask.width
                    && normalized.y >= mask.y
                    && normalized.y <= mask.y + mask.height
                let actual = try renderRGB(outputPage, at: outputPoint, scale: 4)
                if isRedacted {
                    redactedMarkerCount += 1
                    #expect(RGBExpectation.black.matches(actual, strict: true))
                } else {
                    #expect(expected.matches(actual))
                }
            }
            #expect(redactedMarkerCount == 1)
        }
    }

    @Test
    func createsBoundedMemoryOnlyPreviewAndValidatesItsPage() async throws {
        let input = try makeOffsetCropPDF(rotation: 90)
        defer { try? FileManager.default.removeItem(at: input) }
        let sourceData = try Data(contentsOf: input)

        let preview = try await NativePDFRedactionService.preview(input, pageNumber: 1)
        #expect(preview.pageNumber == 1)
        #expect(preview.pageCount == 1)
        #expect(preview.pixelWidth == 160)
        #expect(preview.pixelHeight == 240)
        #expect(abs(preview.uprightPageAspectRatio - (80.0 / 120.0)) < 1e-12)
        #expect(preview.imageData.starts(with: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        let source = try #require(CGImageSourceCreateWithData(preview.imageData as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        #expect(image.width == preview.pixelWidth)
        #expect(image.height == preview.pixelHeight)
        #expect(try Data(contentsOf: input) == sourceData)

        do {
            _ = try await NativePDFRedactionService.preview(input, pageNumber: 2)
            Issue.record("Expected an out-of-bounds preview page to fail")
        } catch let error as NativePDFRedactionError {
            #expect(error == .previewPageOutOfBounds(pageCount: 1))
        }
    }

    @Test
    func previewKeepsExactFractionalUprightCropAspectAcrossQuarterTurns() async throws {
        let crops = [
            CGRect(x: 13.375, y: 7.625, width: 137.25, height: 53.75),
            CGRect(x: 18.875, y: 11.125, width: 199.875, height: 5.125),
        ]
        for crop in crops {
            for rotation in [0, 90, 180, 270] {
                let input = try makeOffsetCropPDF(rotation: rotation, crop: crop)
                defer { try? FileManager.default.removeItem(at: input) }
                let preview = try await NativePDFRedactionService.preview(input, pageNumber: 1)
                let expected = rotation == 90 || rotation == 270
                    ? Double(crop.height / crop.width)
                    : Double(crop.width / crop.height)
                #expect(abs(preview.uprightPageAspectRatio - expected) < 1e-12)
                // Pixel dimensions are deliberately rounded for the bounded PNG;
                // layout must therefore not use this approximate ratio.
                #expect(abs(Double(preview.pixelWidth) / Double(preview.pixelHeight) - expected) > 0)
            }
        }
    }

    @Test
    func cropEditorMoveAndResizeGeometryMatchesFinalPixelsOnFractionalOffsetQuarterTurns() async throws {
        let original = NativePDFRedaction(pageNumber: 1, x: 0.12, y: 0.17, width: 0.24, height: 0.18)
        let moved = try #require(NativePDFRedactionEditorGeometry.moved(
            original,
            normalizedDX: 0.08125,
            normalizedDY: 0.06375
        ))
        let final = try #require(NativePDFRedactionEditorGeometry.resized(
            moved,
            handle: .bottomRight,
            normalizedDX: 0.1735,
            normalizedDY: 0.11425
        ))
        let crop = CGRect(x: 13.375, y: 7.625, width: 137.25, height: 53.75)

        for rotation in [0, 90, 180, 270] {
            let input = try makeOffsetCropPDF(rotation: rotation, crop: crop)
            defer { try? FileManager.default.removeItem(at: input) }

            let result = try await NativePDFRedactionService.redact(
                input,
                options: .init(redactions: [final])
            )
            defer { NativePDFRedactionService.removeOutput(containing: result.artifact.url) }

            let output = try #require(PDFDocument(url: result.artifact.url))
            let page = try #require(output.page(at: 0))
            let insidePoints = [
                CGPoint(x: final.x + final.width / 2, y: final.y + final.height / 2),
                CGPoint(x: final.x + 0.002, y: final.y + final.height / 2),
                CGPoint(x: final.x + final.width - 0.002, y: final.y + final.height / 2),
                CGPoint(x: final.x + final.width / 2, y: final.y + 0.002),
                CGPoint(x: final.x + final.width / 2, y: final.y + final.height - 0.002),
            ]
            for point in insidePoints {
                #expect(RGBExpectation.black.matches(
                    try renderRGB(page, atNormalizedTopLeft: point, scale: 8),
                    strict: true
                ))
            }

            let outsidePoints = [
                CGPoint(x: max(0.001, final.x - 0.025), y: final.y + final.height / 2),
                CGPoint(x: min(0.999, final.x + final.width + 0.025), y: final.y + final.height / 2),
                CGPoint(x: final.x + final.width / 2, y: max(0.001, final.y - 0.025)),
                CGPoint(x: final.x + final.width / 2, y: min(0.999, final.y + final.height + 0.025)),
            ]
            for point in outsidePoints {
                #expect(!RGBExpectation.black.matches(
                    try renderRGB(page, atNormalizedTopLeft: point, scale: 8),
                    strict: true
                ))
            }
        }
    }

    @Test
    func cancellationReachesRedactionAndPreviewWorkers() async throws {
        let input = try makePDF(
            pages: Array(repeating: (text: "Cancellation fixture", width: 2_000.0, height: 2_000.0), count: 4)
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let redactionTask = Task {
            try await NativePDFRedactionService.redact(
                input,
                options: .init(redactions: [.init(pageNumber: 1, x: 0, y: 0, width: 0.1, height: 0.1)])
            )
        }
        await Task.yield()
        redactionTask.cancel()
        do {
            let result = try await redactionTask.value
            NativePDFRedactionService.removeOutput(containing: result.artifact.url)
            Issue.record("Expected redaction to be cancelled")
        } catch is CancellationError {
            // Expected: parent cancellation reaches the detached renderer.
        }

        let previewTask = Task {
            try await NativePDFRedactionService.preview(input, pageNumber: 1)
        }
        previewTask.cancel()
        do {
            _ = try await previewTask.value
            Issue.record("Expected preview to be cancelled")
        } catch is CancellationError {
            // Expected: cancellation is checked before and after preview encoding.
        }
    }

    @Test
    func cancellationRaceNeverLeavesACompletedRedactionResultFamily() async throws {
        let input = try makePDF(text: "Fast cancellation fixture", width: 160, height: 120)
        defer { try? FileManager.default.removeItem(at: input) }
        let workerFinished = AsyncGate()
        let releaseHandoff = AsyncGate()
        let resultFamily = AsyncValue<URL>()
        let task = Task {
            try await NativePDFRedactionService.redact(
                input,
                options: .init(redactions: [
                    .init(pageNumber: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.2),
                ]),
                didFinishWorkerForTesting: { result in
                    await resultFamily.set(result.artifact.url.deletingLastPathComponent())
                    await workerFinished.open()
                    await releaseHandoff.wait()
                }
            )
        }

        await workerFinished.wait()
        task.cancel()
        await releaseHandoff.open()
        do {
            let result = try await task.value
            NativePDFRedactionService.removeOutput(containing: result.artifact.url)
            Issue.record("Expected cancellation at the completed-result handoff")
        } catch is CancellationError {
            // The completed output family must be removed before cancellation escapes.
        }

        let completedFamily = await resultFamily.get()
        #expect(completedFamily != nil)
        if let completedFamily {
            #expect(!FileManager.default.fileExists(atPath: completedFamily.path))
        }
    }

    @Test
    func rejectsEmptyInvalidAndOutOfBoundsRequestsBeforeRasterisation() async throws {
        let input = try makePDF(text: "Input", width: 300, height: 400)
        defer { try? FileManager.default.removeItem(at: input) }

        for (options, expected) in [
            (NativePDFRedactionOptions(redactions: []), NativePDFRedactionError.noRedactions),
            (NativePDFRedactionOptions(redactions: [.init(pageNumber: 1, x: 0.9, y: 0, width: 0.2, height: 0.1)]), .invalidRedaction(index: 0)),
            (NativePDFRedactionOptions(redactions: [.init(pageNumber: 2, x: 0, y: 0, width: 0.1, height: 0.1)]), .pageOutOfBounds(index: 0, pageCount: 1)),
        ] {
            do {
                _ = try await NativePDFRedactionService.redact(input, options: options)
                Issue.record("Expected invalid request to fail")
            } catch let error as NativePDFRedactionError {
                #expect(error == expected)
            }
        }
    }

    @Test
    func rejectsDirectoryAndTotalPixelBudget() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-redaction-directory-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        do {
            _ = try await NativePDFRedactionService.redact(
                directory,
                options: .init(redactions: [.init(pageNumber: 1, x: 0, y: 0, width: 0.1, height: 0.1)])
            )
            Issue.record("Expected directory input to fail")
        } catch let error as NativePDFRedactionError {
            #expect(error == .unreadableInput)
        }

        let input = try makePDF(pages: Array(repeating: (text: "Budget", width: 720.0, height: 720.0), count: 23))
        defer { try? FileManager.default.removeItem(at: input) }
        do {
            _ = try await NativePDFRedactionService.redact(
                input,
                options: .init(redactions: [.init(pageNumber: 1, x: 0, y: 0, width: 0.1, height: 0.1)])
            )
            Issue.record("Expected total pixel budget to fail")
        } catch let error as NativePDFRedactionError {
            #expect(error == .totalPixelLimitExceeded(maximum: NativePDFRedactionService.maximumTotalPixels))
        }
    }

    private func makePDF(text: String, width: CGFloat, height: CGFloat) throws -> URL {
        try makePDF(pages: [(text: text, width: width, height: height)])
    }

    private func makePDF(pages: [(text: String, width: CGFloat, height: CGFloat)]) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-redaction-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for page in pages {
            var bounds = CGRect(x: 0, y: 0, width: page.width, height: page.height)
            context.beginPDFPage([
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
                kCGPDFContextTitle as String: "PRIVATE SOURCE TITLE",
            ] as CFDictionary)
            context.setFillColor(CGColor(red: 1, green: 0, blue: 1, alpha: 1))
            context.fill(CGRect(x: 20, y: page.height * 0.70, width: page.width * 0.82, height: page.height * 0.25))
            let font = CTFontCreateWithName("Helvetica" as CFString, 20, nil)
            let line = CTLineCreateWithAttributedString(NSAttributedString(
                string: page.text,
                attributes: [
                    NSAttributedString.Key(kCTFontAttributeName as String): font,
                    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 1, alpha: 1),
                ]
            ))
            context.textPosition = CGPoint(x: 24, y: page.height * 0.82)
            CTLineDraw(line, context)
            context.endPDFPage()
        }
        context.closePDF()
        return url
    }

    private func makeOffsetCropPDF(
        rotation: Int,
        crop requestedCrop: CGRect = CGRect(x: 40, y: 20, width: 120, height: 80)
    ) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-redaction-geometry-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var media = CGRect(
            x: 0,
            y: 0,
            width: max(220, requestedCrop.maxX + 40),
            height: max(160, requestedCrop.maxY + 40)
        )
        var crop = requestedCrop
        context.beginPDFPage([
            kCGPDFContextMediaBox as String: Data(bytes: &media, count: MemoryLayout<CGRect>.size),
            kCGPDFContextCropBox as String: Data(bytes: &crop, count: MemoryLayout<CGRect>.size),
        ] as CFDictionary)
        let markers: [(CGRect, CGColor)] = [
            (CGRect(x: crop.minX + 10, y: crop.minY + 10, width: 20, height: 20), CGColor(red: 1, green: 0, blue: 0, alpha: 1)),
            (CGRect(x: crop.maxX - 30, y: crop.minY + 10, width: 20, height: 20), CGColor(red: 0, green: 1, blue: 0, alpha: 1)),
            (CGRect(x: crop.minX + 10, y: crop.maxY - 30, width: 20, height: 20), CGColor(red: 0, green: 0, blue: 1, alpha: 1)),
            (CGRect(x: crop.maxX - 30, y: crop.maxY - 30, width: 20, height: 20), CGColor(red: 1, green: 1, blue: 0, alpha: 1)),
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
            .appendingPathComponent("native-redaction-geometry-modified-\(UUID().uuidString).pdf")
        guard document.write(to: modifiedURL) else { throw CocoaError(.fileWriteUnknown) }
        try? FileManager.default.removeItem(at: url)
        return modifiedURL
    }

    private func renderRGB(
        _ page: PDFPage,
        atNormalizedTopLeft point: CGPoint,
        scale: Int
    ) throws -> (UInt8, UInt8, UInt8) {
        let bounds = page.bounds(for: .mediaBox).standardized
        return try renderRGB(
            page,
            at: CGPoint(x: point.x * bounds.width, y: (1 - point.y) * bounds.height),
            scale: scale
        )
    }

    private func renderRGB(
        _ page: PDFPage,
        at point: CGPoint,
        scale: Int
    ) throws -> (UInt8, UInt8, UInt8) {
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
              ), let reference = page.pageRef else {
            throw CocoaError(.coderInvalidValue)
        }
        context.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
        let target = CGRect(x: 0, y: 0, width: bounds.width, height: bounds.height)
        context.concatenate(reference.getDrawingTransform(.mediaBox, rect: target, rotate: 0, preserveAspectRatio: true))
        context.drawPDFPage(reference)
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
}

private actor AsyncGate {
    private var isOpen = false
    private var continuations: [CheckedContinuation<Void, Never>] = []

    func wait() async {
        guard !isOpen else { return }
        await withCheckedContinuation { continuation in
            continuations.append(continuation)
        }
    }

    func open() {
        guard !isOpen else { return }
        isOpen = true
        let pending = continuations
        continuations.removeAll()
        for continuation in pending { continuation.resume() }
    }
}

private actor AsyncValue<Value: Sendable> {
    private var value: Value?

    func set(_ value: Value) {
        self.value = value
    }

    func get() -> Value? {
        value
    }
}

private enum RGBExpectation {
    case red
    case green
    case blue
    case yellow
    case black

    func matches(_ value: (UInt8, UInt8, UInt8), strict: Bool = false) -> Bool {
        switch self {
        case .red: value.0 > 180 && value.1 < 80 && value.2 < 80
        case .green: value.0 < 80 && value.1 > 150 && value.2 < 80
        case .blue: value.0 < 80 && value.1 < 80 && value.2 > 180
        case .yellow: value.0 > 180 && value.1 > 180 && value.2 < 80
        case .black:
            strict
                ? value.0 <= 1 && value.1 <= 1 && value.2 <= 1
                : value.0 < 70 && value.1 < 70 && value.2 < 70
        }
    }
}

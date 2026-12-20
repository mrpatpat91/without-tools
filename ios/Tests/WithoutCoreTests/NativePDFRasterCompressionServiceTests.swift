import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativePDFRasterCompressionServiceTests {
    @Test
    func rasterizesFixturePagesIntoBoundedStaticPDF() async throws {
        let input = try makePDF([
            (text: "Searchable source text", width: 300.0, height: 400.0),
            (text: "Second source page", width: 3_000.0, height: 2_000.0),
        ])
        defer { try? FileManager.default.removeItem(at: input) }

        let result = try await NativePDFRasterCompressionService.compress(
            input,
            options: NativePDFRasterCompressionOptions(resolution: .standard, quality: .low)
        )
        defer { NativePDFRasterCompressionService.removeOutput(containing: result.artifact.url) }

        #expect(result.pageCount == 2)
        #expect(result.artifact.pageCount == 2)
        #expect(result.artifact.contentType == "application/pdf")
        #expect(result.artifact.byteCount > 0)
        #expect(result.artifact.byteCount <= NativePDFRasterCompressionService.maximumOutputBytes)
        #expect(result.sourceByteCount > 0)
        #expect(result.resolutionWasLimited)
        #expect(result.lowestEffectiveDPI < 150)

        let output = try #require(PDFDocument(url: result.artifact.url))
        #expect(output.pageCount == 2)
        let firstPageText = (output.page(at: 0)?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let secondPageText = (output.page(at: 1)?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        #expect(firstPageText.isEmpty)
        #expect(secondPageText.isEmpty)
        #expect(output.page(at: 0)?.bounds(for: .mediaBox).size == CGSize(width: 300, height: 400))
    }

    @Test
    func preservesVisibleCropGeometryAcrossQuarterTurnsWithoutMutatingSource() async throws {
        for rotation in [0, 90, 180, 270] {
            let input = try makeOffsetCropPDF(rotation: rotation)
            defer { try? FileManager.default.removeItem(at: input) }
            let sourceData = try Data(contentsOf: input)
            let source = try #require(PDFDocument(url: input))
            let sourcePage = try #require(source.page(at: 0))
            let sourceReference = try #require(sourcePage.pageRef)

            let result = try await NativePDFRasterCompressionService.compress(
                input,
                options: NativePDFRasterCompressionOptions(resolution: .screen, quality: .high)
            )
            defer { NativePDFRasterCompressionService.removeOutput(containing: result.artifact.url) }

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
            let markers: [(CGPoint, RGBExpectation)] = [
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
    func cancellationReachesRasterWorker() async throws {
        let input = try makePDF(Array(repeating: (text: "Cancellation fixture", width: 2_000.0, height: 2_000.0), count: 4))
        defer { try? FileManager.default.removeItem(at: input) }

        let task = Task {
            try await NativePDFRasterCompressionService.compress(input)
        }
        // Cancel immediately so this remains deterministic even when Core Graphics
        // completes the fixture unusually quickly on a warm, fast test machine.
        task.cancel()
        do {
            let result = try await task.value
            NativePDFRasterCompressionService.removeOutput(containing: result.artifact.url)
            Issue.record("Expected rasterisation to be cancelled")
        } catch is CancellationError {
            // Expected: parent cancellation is forwarded to the detached renderer.
        }
    }

    @Test
    func rejectsUnreadableAndOverBudgetPDFs() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-raster-pdf-directory-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        do {
            _ = try await NativePDFRasterCompressionService.compress(directory)
            Issue.record("Expected directory input to fail")
        } catch let error as NativePDFRasterCompressionError {
            #expect(error == .unreadableInput)
        }

        let input = try makePDF(Array(repeating: (text: "Pixel budget", width: 720.0, height: 720.0), count: 23))
        defer { try? FileManager.default.removeItem(at: input) }
        do {
            _ = try await NativePDFRasterCompressionService.compress(input)
            Issue.record("Expected total pixel budget to fail")
        } catch let error as NativePDFRasterCompressionError {
            #expect(error == .totalPixelLimitExceeded(maximum: NativePDFRasterCompressionService.maximumTotalPixels))
        }
    }

    private func makePDF(_ pages: [(text: String, width: CGFloat, height: CGFloat)]) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-raster-pdf-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for page in pages {
            var bounds = CGRect(x: 0, y: 0, width: page.width, height: page.height)
            context.beginPDFPage([
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
            ] as CFDictionary)
            let font = CTFontCreateWithName("Helvetica" as CFString, 20, nil)
            let line = CTLineCreateWithAttributedString(NSAttributedString(
                string: page.text,
                attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
            ))
            context.textPosition = CGPoint(x: 24, y: min(100, page.height - 30))
            CTLineDraw(line, context)
            context.endPDFPage()
        }
        context.closePDF()
        return url
    }

    private func makeOffsetCropPDF(rotation: Int) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-raster-geometry-\(UUID().uuidString).pdf")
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
            .appendingPathComponent("native-raster-geometry-modified-\(UUID().uuidString).pdf")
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
}

private enum RGBExpectation {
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

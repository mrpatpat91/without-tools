import CoreGraphics
import CoreText
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct NativeOCRProcessorTests {
    @Test
    func recognizesGermanAndEnglishFromAnImage() async throws {
        let input = try makeTextPNG("WITHOUT HALLO 123")
        let result = try await NativeOCRProcessor.recognizeImage(data: input)

        #expect(result.sourceKind == .image)
        #expect(result.pages.count == 1)
        #expect(result.pages[0].pageNumber == 1)
        #expect(result.text.uppercased().contains("WITHOUT"))
        #expect(result.text.uppercased().contains("HALLO"))
        #expect(result.text.contains("123"))
    }

    @Test
    func recognizesPDFPagesInDocumentOrder() async throws {
        let input = try makeTextPDF(["FIRST PAGE 111", "SECOND PAGE 222"])
        let result = try await NativeOCRProcessor.recognizePDF(data: input)

        #expect(result.sourceKind == .pdf)
        #expect(result.pages.map(\.pageNumber) == [1, 2])
        #expect(result.pages[0].text.uppercased().contains("FIRST"))
        #expect(result.pages[0].text.contains("111"))
        #expect(result.pages[1].text.uppercased().contains("SECOND"))
        #expect(result.pages[1].text.contains("222"))
        let firstIndex = result.text.range(of: "FIRST", options: .caseInsensitive)?.lowerBound
            ?? result.text.endIndex
        let secondIndex = result.text.range(of: "SECOND", options: .caseInsensitive)?.lowerBound
            ?? result.text.startIndex
        #expect(firstIndex < secondIndex)
    }

    @Test
    func sniffsPDFContentWithoutDependingOnItsFilename() async throws {
        let input = try makeTextPDF(["CONTENT SIGNATURE 321"])
        let result = try await NativeOCRProcessor.recognizeFile(data: input)

        #expect(result.sourceKind == .pdf)
        #expect(result.text.uppercased().contains("SIGNATURE"))
        #expect(result.text.contains("321"))
    }

    @Test
    func appliesImageOrientationBeforeRecognition() throws {
        let input = try makeOrientedJPEG(width: 80, height: 40, orientation: 6)
        let image = try NativeOCRProcessor.decodeImageForRecognition(data: input)

        #expect(image.width == 40)
        #expect(image.height == 80)
    }

    @Test
    func enforcesPageAndInputBoundsBeforeRecognition() async throws {
        let pdf = try makeTextPDF(["ONE", "TWO"])
        var pageLimits = NativeOCRLimits()
        pageLimits.maximumPageCount = 1
        do {
            _ = try await NativeOCRProcessor.recognizePDF(data: pdf, limits: pageLimits)
            Issue.record("Expected the PDF page limit to be enforced")
        } catch let error as NativeOCRError {
            #expect(error == .tooManyPages(maximumPages: 1))
        }

        var inputLimits = NativeOCRLimits()
        inputLimits.maximumInputBytes = 4
        do {
            _ = try await NativeOCRProcessor.recognizeImage(data: Data(repeating: 0, count: 5), limits: inputLimits)
            Issue.record("Expected the input byte limit to be enforced")
        } catch let error as NativeOCRError {
            #expect(error == .inputTooLarge(maximumBytes: 4))
        }
    }

    @Test
    func rejectsOversizedSourceDimensionsBeforeThumbnailDecoding() throws {
        let input = try makeSolidPNG(width: NativeOCRProcessor.hardMaximumSourceEdge + 1, height: 1)
        do {
            _ = try NativeOCRProcessor.decodeImageForRecognition(data: input)
            Issue.record("Expected the source image dimension limit to be enforced")
        } catch let error as NativeOCRError {
            #expect(
                error == .sourcePixelLimitExceeded(
                    maximumPixels: NativeOCRProcessor.hardMaximumSourcePixelCount,
                    maximumEdge: NativeOCRProcessor.hardMaximumSourceEdge
                )
            )
        }
    }

    @Test
    func rejectsUnboundedConfigurationAndOutput() async throws {
        let input = try makeTextPNG("BOUND THIS TEXT")
        var invalid = NativeOCRLimits()
        invalid.maximumRenderedPixelCount = 0
        do {
            _ = try await NativeOCRProcessor.recognizeImage(data: input, limits: invalid)
            Issue.record("Expected invalid limits to be rejected")
        } catch let error as NativeOCRError {
            #expect(error == .invalidLimits)
        }

        var outputLimits = NativeOCRLimits()
        outputLimits.maximumOutputUTF8Bytes = 2
        do {
            _ = try await NativeOCRProcessor.recognizeImage(data: input, limits: outputLimits)
            Issue.record("Expected the recognized text byte limit to be enforced")
        } catch let error as NativeOCRError {
            #expect(error == .outputTooLarge(maximumUTF8Bytes: 2))
        }
    }

    @Test
    func cancellationStopsRecognition() async throws {
        let input = try makeTextPNG("CANCEL THIS RECOGNITION")
        let task = Task {
            try await NativeOCRProcessor.recognizeImage(data: input)
        }
        task.cancel()
        do {
            _ = try await task.value
            Issue.record("Expected cancellation")
        } catch is CancellationError {
            // Expected.
        }
    }

    private func makeTextPNG(_ text: String) throws -> Data {
        let image = try makeTextImage(text, width: 1_200, height: 300)
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func makeSolidPNG(width: Int, height: Int) throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ),
              let image = context.makeImage() else {
            throw CocoaError(.coderInvalidValue)
        }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func makeTextImage(_ text: String, width: Int, height: Int) throws -> CGImage {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        draw(text: text, in: context, at: CGPoint(x: 55, y: 105), size: 72)
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return image
    }

    private func makeTextPDF(_ pages: [String]) throws -> Data {
        let output = NSMutableData()
        guard let consumer = CGDataConsumer(data: output as CFMutableData) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var mediaBox = CGRect(x: 0, y: 0, width: 612, height: 792)
        guard let context = CGContext(consumer: consumer, mediaBox: &mediaBox, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for text in pages {
            context.beginPDFPage(nil)
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(mediaBox)
            draw(text: text, in: context, at: CGPoint(x: 54, y: 380), size: 42)
            context.endPDFPage()
        }
        context.closePDF()
        return output as Data
    }

    private func draw(text: String, in context: CGContext, at point: CGPoint, size: CGFloat) {
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, size, nil)
        let attributes: [CFString: Any] = [
            kCTFontAttributeName: font,
            kCTForegroundColorAttributeName: CGColor(gray: 0, alpha: 1),
        ]
        let attributed = CFAttributedStringCreate(nil, text as CFString, attributes as CFDictionary)!
        let line = CTLineCreateWithAttributedString(attributed)
        context.textPosition = point
        CTLineDraw(line, context)
    }

    private func makeOrientedJPEG(width: Int, height: Int, orientation: Int) throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ),
              let image = context.makeImage() else {
            throw CocoaError(.coderInvalidValue)
        }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(
            destination,
            image,
            [kCGImagePropertyOrientation: orientation] as CFDictionary
        )
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }
}

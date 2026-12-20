import AppIntents
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutIntents

struct VisionIntentsTests {
    @Test
    func OCRIntentReturnsTypedPlainText() async throws {
        let inputURL = try temporaryInput(
            data: makeTextPNG("WITHOUT INTENT 246"),
            extension: "png"
        )
        defer { try? FileManager.default.removeItem(at: inputURL) }

        let intent = RecognizeTextIntent()
        intent.file = IntentFile(fileURL: inputURL, filename: "fixture.png", type: .png)
        intent.languages = .germanAndEnglish
        let result = try await intent.perform()

        #expect(result.value?.type == .plainText)
        let text = String(data: result.value?.data ?? Data(), encoding: .utf8) ?? ""
        #expect(text.uppercased().contains("WITHOUT"))
        #expect(text.contains("246"))
    }

    @Test
    func backgroundIntentReturnsTypedPNG() async throws {
        let inputURL = try temporaryInput(
            data: makeForegroundPNG(width: 512, height: 512),
            extension: "png"
        )
        defer { try? FileManager.default.removeItem(at: inputURL) }

        let intent = RemoveImageBackgroundIntent()
        intent.image = IntentFile(fileURL: inputURL, filename: "foreground.png", type: .png)
        let result = try await intent.perform()

        #expect(result.value?.type == .png)
        let data = result.value?.data ?? Data()
        #expect(!data.isEmpty)
        #expect(CGImageSourceCreateWithData(data as CFData, nil) != nil)
    }

    private func temporaryInput(data: Data, extension pathExtension: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(pathExtension)
        try data.write(to: url, options: .atomic)
        return url
    }

    private func makeTextPNG(_ text: String) throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 1_200,
                height: 300,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 1_200, height: 300))
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 72, nil)
        let attributes: [CFString: Any] = [
            kCTFontAttributeName: font,
            kCTForegroundColorAttributeName: CGColor(gray: 0, alpha: 1),
        ]
        let attributed = CFAttributedStringCreate(nil, text as CFString, attributes as CFDictionary)!
        let line = CTLineCreateWithAttributedString(attributed)
        context.textPosition = CGPoint(x: 55, y: 105)
        CTLineDraw(line, context)
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return try encodePNG(image)
    }

    private func makeForegroundPNG(width: Int, height: Int) throws -> Data {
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
        context.move(to: CGPoint(x: 220 * unit, y: 165 * unit))
        context.addLine(to: CGPoint(x: 175 * unit, y: 55 * unit))
        context.move(to: CGPoint(x: 292 * unit, y: 165 * unit))
        context.addLine(to: CGPoint(x: 337 * unit, y: 55 * unit))
        context.strokePath()
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return try encodePNG(image)
    }

    private func encodePNG(_ image: CGImage) throws -> Data {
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
}

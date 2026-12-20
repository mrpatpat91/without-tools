import AppIntents
import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

struct WithoutIntentsTests {
    @Test
    func onlyImplementedToolsBecomeEntities() {
        #expect(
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
                ]
        )
    }

    @Test
    func passwordIntentReturnsAValueWithoutOpeningTheApp() async throws {
        let intent = GeneratePasswordIntent()
        intent.length = 24
        intent.includeLowercase = true
        intent.includeUppercase = true
        intent.includeNumbers = true
        intent.includeSymbols = true
        intent.excludeAmbiguous = true

        let result = try await intent.perform()
        #expect(result.value?.count == 24)
    }

    @Test
    func hashIntentAcceptsAndReturnsTypedFileData() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("abc".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }

        let intent = CheckSHA256Intent()
        intent.file = IntentFile(fileURL: url, filename: "fixture.bin", type: .data)
        intent.expectedHash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        let result = try await intent.perform()
        #expect(result.value == intent.expectedHash)
    }

    @Test
    func shrinkIntentReturnsTypedJPEG() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("png")
        try makePNG(width: 600, height: 400).write(to: inputURL, options: .atomic)
        defer { try? FileManager.default.removeItem(at: inputURL) }

        let intent = ShrinkImageIntent()
        intent.image = IntentFile(fileURL: inputURL, filename: "large.png", type: .png)
        intent.targetKilobytes = 20
        let response = try await intent.perform()
        let output = try #require(response.value)
        defer { if let url = output.fileURL { TemporaryFiles.remove(url) } }

        #expect(output.type == .jpeg)
        #expect(output.filename == "without-image.jpg")
        #expect(!output.data.isEmpty)
        #expect(CGImageSourceCreateWithData(output.data as CFData, nil) != nil)
    }

    @Test
    func shrinkIntentPropagatesDirectCancellation() async throws {
        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("png")
        try makePNG(width: 1_200, height: 800).write(to: inputURL, options: .atomic)
        defer { try? FileManager.default.removeItem(at: inputURL) }

        let intent = ShrinkImageIntent()
        intent.image = IntentFile(fileURL: inputURL, filename: "cancel.png", type: .png)
        intent.targetKilobytes = 1
        let task = Task { try await intent.perform() }
        task.cancel()
        do {
            let response = try await task.value
            if let url = response.value?.fileURL { TemporaryFiles.remove(url) }
            Issue.record("Expected image shrink intent cancellation")
        } catch is CancellationError {
            // Expected: cancellation reaches processing and post-write ownership transfer.
        }
    }

    private func makePNG(width: Int, height: Int) throws -> Data {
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
        for row in 0..<height {
            let shade = CGFloat(row) / CGFloat(max(1, height - 1))
            context.setFillColor(red: shade, green: 0.35, blue: 1 - shade, alpha: 1)
            context.fill(CGRect(x: 0, y: row, width: width, height: 1))
        }
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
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
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        return output as Data
    }
}

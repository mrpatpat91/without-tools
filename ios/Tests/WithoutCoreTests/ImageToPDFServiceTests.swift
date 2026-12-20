import CoreGraphics
import Foundation
import ImageIO
@preconcurrency import PDFKit
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct ImageToPDFServiceTests {
    @Test
    func createsA4PagesInSelectionOrder() async throws {
        let red = try temporaryImage(data: solidPNG(red: 1, green: 0, blue: 0), extension: "png")
        let blue = try temporaryImage(data: solidPNG(red: 0, green: 0, blue: 1), extension: "png")
        defer { [red, blue].forEach { try? FileManager.default.removeItem(at: $0) } }

        let result = try await ImageToPDFService.createPDF(from: [red, blue])
        defer { ImageToPDFService.removeOutput(containing: result.url) }

        #expect(result.contentType == "application/pdf")
        #expect(result.pageCount == 2)
        #expect(result.byteCount > 0)
        #expect(try Data(contentsOf: result.url).starts(with: Array("%PDF-".utf8)))
        guard let document = PDFDocument(url: result.url),
              let first = document.page(at: 0),
              let second = document.page(at: 1) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let firstBounds = first.bounds(for: .mediaBox)
        #expect(abs(firstBounds.width - ImageToPDFLimits.a4WidthPoints) < 0.1)
        #expect(abs(firstBounds.height - ImageToPDFLimits.a4HeightPoints) < 0.1)
        let firstColour = try centerPixel(of: first)
        let secondColour = try centerPixel(of: second)
        #expect(firstColour.red > 0.8 && firstColour.blue < 0.2)
        #expect(secondColour.blue > 0.8 && secondColour.red < 0.2)
    }

    @Test
    func animatedInputUsesOnlyItsFirstFrame() async throws {
        let input = try temporaryImage(data: animatedGIF(), extension: "gif")
        defer { try? FileManager.default.removeItem(at: input) }

        let result = try await ImageToPDFService.createPDF(from: [input])
        defer { ImageToPDFService.removeOutput(containing: result.url) }
        guard let page = PDFDocument(url: result.url)?.page(at: 0) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let colour = try centerPixel(of: page)
        #expect(colour.red > 0.8)
        #expect(colour.blue < 0.2)
    }

    @Test
    func validatesCountsAndUsesAHardProportionalOutputBudget() async throws {
        await #expect(throws: ImageToPDFError.invalidInputCount(minimum: 1, maximum: 20)) {
            try await ImageToPDFService.createPDF(from: [])
        }
        let smallBudget = try ImageToPDFService.proportionalOutputBudget(
            totalInputBytes: 1_024,
            pageCount: 1
        )
        #expect(smallBudget == ImageToPDFLimits.minimumProportionalOutputBudget)
        let cappedBudget = try ImageToPDFService.proportionalOutputBudget(
            totalInputBytes: ImageToPDFLimits.maximumTotalInputBytes,
            pageCount: ImageToPDFLimits.maximumFileCount
        )
        #expect(cappedBudget == ImageToPDFLimits.maximumOutputBytes)
    }

    @Test
    func aggregateStagingLimitCleansPartialCopies() throws {
        let workspace = FileManager.default.temporaryDirectory
            .appendingPathComponent("image-to-pdf-staging-\(UUID().uuidString)", isDirectory: true)
        let sources = workspace.appendingPathComponent("sources", isDirectory: true)
        let staging = workspace.appendingPathComponent("staging", isDirectory: true)
        try FileManager.default.createDirectory(at: sources, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: workspace) }
        let first = sources.appendingPathComponent("first")
        let second = sources.appendingPathComponent("second")
        try Data(repeating: 0x41, count: 6).write(to: first)
        try Data(repeating: 0x42, count: 6).write(to: second)

        #expect(throws: ImageToPDFError.totalInputTooLarge(maximumBytes: 10)) {
            _ = try ImageToPDFInputSession(
                inputURLs: [first, second],
                maximumPerFileBytes: 6,
                maximumTotalBytes: 10,
                stagingRoot: staging
            )
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)
    }

    @Test
    func stagingRejectsSymbolicLinkLeafAndCleansSession() throws {
        let workspace = FileManager.default.temporaryDirectory
            .appendingPathComponent("image-to-pdf-symlink-\(UUID().uuidString)", isDirectory: true)
        let staging = workspace.appendingPathComponent("staging", isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: workspace) }
        let target = workspace.appendingPathComponent("target")
        let link = workspace.appendingPathComponent("selected")
        try Data([0x41]).write(to: target)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: target)

        #expect(throws: ImageToPDFError.unreadableInput) {
            _ = try ImageToPDFInputSession(
                inputURLs: [link],
                maximumPerFileBytes: 16,
                maximumTotalBytes: 16,
                stagingRoot: staging
            )
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)
    }

    @Test
    func stagingRejectsProviderPathRebindingDuringCopy() throws {
        let workspace = FileManager.default.temporaryDirectory
            .appendingPathComponent("image-to-pdf-rebind-\(UUID().uuidString)", isDirectory: true)
        let staging = workspace.appendingPathComponent("staging", isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: workspace) }
        let source = workspace.appendingPathComponent("selected")
        let original = Data(repeating: 0x41, count: 1_048_577)
        try original.write(to: source)
        var rebound = false
        #expect(throws: ImageToPDFError.unreadableInput) {
            _ = try ImageToPDFInputSession(
                inputURLs: [source],
                maximumPerFileBytes: 2_000_000,
                maximumTotalBytes: 2_000_000,
                stagingRoot: staging,
                copyObserver: { path, copied in
                    guard !rebound, copied >= 1_048_576 else { return }
                    rebound = true
                    try FileManager.default.removeItem(at: path)
                    try Data(repeating: 0x42, count: original.count).write(to: path)
                }
            )
        }
        #expect(rebound)
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)
    }

    @Test
    func stagingRejectsInPlaceMutationOfOpenedInput() throws {
        let workspace = FileManager.default.temporaryDirectory
            .appendingPathComponent("image-to-pdf-mutation-\(UUID().uuidString)", isDirectory: true)
        let staging = workspace.appendingPathComponent("staging", isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: workspace) }
        let source = workspace.appendingPathComponent("selected")
        try Data(repeating: 0x41, count: 1_048_577).write(to: source)
        var mutated = false

        #expect(throws: ImageToPDFError.unreadableInput) {
            _ = try ImageToPDFInputSession(
                inputURLs: [source],
                maximumPerFileBytes: 2_000_000,
                maximumTotalBytes: 2_000_000,
                stagingRoot: staging,
                copyObserver: { path, copied in
                    guard !mutated, copied >= 1_048_576 else { return }
                    mutated = true
                    let handle = try FileHandle(forWritingTo: path)
                    defer { try? handle.close() }
                    try handle.seek(toOffset: 0)
                    try handle.write(contentsOf: Data([0x42]))
                    try handle.synchronize()
                }
            )
        }
        #expect(mutated)
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)
    }

    private struct RGB {
        let red: Double
        let green: Double
        let blue: Double
    }

    private func centerPixel(of page: PDFPage) throws -> RGB {
        let width = 120
        let height = 170
        var pixels = Data(count: width * height * 4)
        let created = pixels.withUnsafeMutableBytes { bytes -> CGContext? in
            guard let base = bytes.baseAddress,
                  let colourSpace = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
            return CGContext(
                data: base,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width * 4,
                space: colourSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
            )
        }
        guard let context = created, let reference = page.pageRef else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let bounds = reference.getBoxRect(.mediaBox)
        context.scaleBy(x: CGFloat(width) / bounds.width, y: CGFloat(height) / bounds.height)
        context.drawPDFPage(reference)
        let offset = ((height / 2) * width + width / 2) * 4
        return RGB(
            red: Double(pixels[offset]) / 255,
            green: Double(pixels[offset + 1]) / 255,
            blue: Double(pixels[offset + 2]) / 255
        )
    }

    private func temporaryImage(data: Data, extension pathExtension: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(pathExtension)
        try data.write(to: url, options: .atomic)
        return url
    }

    private func solidPNG(red: CGFloat, green: CGFloat, blue: CGFloat) throws -> Data {
        try encodedImage(red: red, green: green, blue: blue, type: .png)
    }

    private func animatedGIF() throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.gif.identifier as CFString,
            2,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        let frameProperties: [CFString: Any] = [
            kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.1],
        ]
        CGImageDestinationAddImage(
            destination,
            try solidImage(red: 1, green: 0, blue: 0),
            frameProperties as CFDictionary
        )
        CGImageDestinationAddImage(
            destination,
            try solidImage(red: 0, green: 0, blue: 1),
            frameProperties as CFDictionary
        )
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func encodedImage(
        red: CGFloat,
        green: CGFloat,
        blue: CGFloat,
        type: UTType
    ) throws -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            type.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(
            destination,
            try solidImage(red: red, green: green, blue: blue),
            nil
        )
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func solidImage(red: CGFloat, green: CGFloat, blue: CGFloat) throws -> CGImage {
        guard let colourSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 80,
                height: 60,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colourSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 80, height: 60))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        return image
    }
}

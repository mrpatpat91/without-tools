import AppIntents
import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
import WithoutCore
@testable import WithoutIntents

@Suite(.serialized)
struct CropExportIntentsTests {
    @Test
    func passportIntentDescriptionHasExactGermanAndEnglishScopedWarnings() throws {
        let key = "Create one 413 × 531 JPG and one six-photo 1181 × 1772 print-sheet JPG locally. For German passport and identity-card applications in Germany, photos must be supplied digitally since 1 May 2025: captured at the authority or by a registered domestic photo provider. German missions abroad may apply exceptions and may require a paper photo. This output is not an official digital transfer route and verifies neither biometrics nor acceptance; check with the responsible authority."
        let repositoryRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let source = try String(
            contentsOf: repositoryRoot.appendingPathComponent("ios/Sources/WithoutIntents/CropExportIntents.swift"),
            encoding: .utf8
        )
        let english = try String(
            contentsOf: repositoryRoot.appendingPathComponent("ios/Resources/en.lproj/Localizable.strings"),
            encoding: .utf8
        )
        let german = try String(
            contentsOf: repositoryRoot.appendingPathComponent("ios/Resources/de.lproj/Localizable.strings"),
            encoding: .utf8
        )

        #expect(source.contains("\"\(key)\""))
        #expect(english.contains("\"\(key)\" = \"\(key)\";"))
        #expect(german.contains("\"\(key)\" = "))
        #expect(german.contains("seit 1. Mai 2025 digital vorliegen"))
        #expect(german.contains("registrierten inländischen Fotodienstleister"))
        #expect(german.contains("kein behördlicher digitaler Übermittlungsweg"))
        #expect(german.contains("weder Biometrie noch Annahme"))
    }

    @Test
    func authenticatedSocialIntentReturnsTheExactTypedPresetAndHonoursCropCoordinates() async throws {
        let input = try temporaryInput(
            data: try makeImage(width: 400, height: 100) { context in
                context.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
                context.fill(CGRect(x: 0, y: 0, width: 200, height: 100))
                context.setFillColor(red: 0, green: 0, blue: 1, alpha: 1)
                context.fill(CGRect(x: 200, y: 0, width: 200, height: 100))
            }
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = CropImageForSocialIntent()
        intent.image = IntentFile(fileURL: input, filename: "bands.png", type: .png)
        intent.preset = .linkedinBanner
        intent.zoomPercent = 200
        intent.horizontalPositionPercent = 0
        intent.verticalPositionPercent = 50
        let result = try await intent.perform()

        #expect(CropImageForSocialIntent.authenticationPolicy == .requiresAuthentication)
        #expect(result.value?.type == .jpeg)
        #expect(result.value?.filename == "without-social-linkedin_banner-1584x396.jpg")
        let data = result.value?.data ?? Data()
        let properties = try imageProperties(data)
        #expect((properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == 1_584)
        #expect((properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == 396)
        let pixel = try centreRGB(data)
        #expect(pixel.red > 220)
        #expect(pixel.blue < 35)
    }

    @Test
    func authenticatedPassportIntentReturnsBothComplete300DPIJPEGs() async throws {
        let input = try temporaryInput(
            data: try makeImage(width: 700, height: 900) { context in
                context.setFillColor(red: 0.2, green: 0.7, blue: 0.3, alpha: 1)
                context.fill(CGRect(x: 0, y: 0, width: 700, height: 900))
            }
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = CreatePassportPhotoIntent()
        intent.image = IntentFile(fileURL: input, filename: "portrait.png", type: .png)
        intent.zoomPercent = 100
        intent.horizontalPositionPercent = 50
        intent.verticalPositionPercent = 50
        let result = try await intent.perform()
        let outputs = result.value ?? []

        #expect(CreatePassportPhotoIntent.authenticationPolicy == .requiresAuthentication)
        #expect(outputs.count == 2)
        #expect(outputs.map(\.filename) == [
            "without-passport-photo-35x45mm.jpg",
            "without-passport-sheet-10x15cm.jpg",
        ])
        #expect(outputs.allSatisfy { $0.type == .jpeg })
        let dimensions = try outputs.map { file -> [Int] in
            let properties = try imageProperties(file.data)
            #expect((properties[kCGImagePropertyDPIWidth] as? NSNumber)?.intValue == 300)
            #expect((properties[kCGImagePropertyDPIHeight] as? NSNumber)?.intValue == 300)
            return [
                (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0,
                (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0,
            ]
        }
        #expect(dimensions == [[413, 531], [1_181, 1_772]])
    }

    @Test
    func malformedContentAndSafetyErrorsMapToStableIntentErrors() {
        // The processor suite exercises malformed bytes through the real bounded file path. The
        // Command Line Tools AppIntents shim can leave `IntentFile.withFile` suspended when its
        // closure throws, so keep this mapping assertion deterministic here and repeat the full
        // malformed-file intent path with the Xcode/iOS runtime in the release matrix.
        #expect(CropExportIntentError.map(NativeImageProcessingError.unsupportedImage) == .invalidInput)
        #expect(CropExportIntentError.map(NativeCropExportError.invalidSelection) == .invalidSelection)
        #expect(
            CropExportIntentError.map(NativeImageProcessingError.inputTooLarge(maximumBytes: 1))
                == .inputTooLarge
        )
        #expect(
            CropExportIntentError.map(NativeCropExportError.decodedLimitExceeded(
                maximumPixels: 1,
                maximumEdge: 1
            )) == .resourceLimit
        )
    }

    @Test
    func directIntentInvocationRejectsCoordinatesOutsideTheDeclaredRanges() async throws {
        let input = try temporaryInput(
            data: try makeImage(width: 40, height: 40) { context in
                context.setFillColor(gray: 0.5, alpha: 1)
                context.fill(CGRect(x: 0, y: 0, width: 40, height: 40))
            }
        )
        defer { try? FileManager.default.removeItem(at: input) }

        let intent = CropImageForSocialIntent()
        intent.image = IntentFile(fileURL: input, filename: "source.png", type: .png)
        intent.preset = .instagramPost
        intent.zoomPercent = 99
        intent.horizontalPositionPercent = 50
        intent.verticalPositionPercent = 50
        do {
            _ = try await intent.perform()
            Issue.record("Expected explicit intent range validation")
        } catch let error as CropExportIntentError {
            #expect(error == .invalidSelection)
        }
    }

    private struct RGB {
        let red: UInt8
        let green: UInt8
        let blue: UInt8
    }

    private func temporaryInput(data: Data) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("png")
        try data.write(to: url, options: .atomic)
        return url
    }

    private func makeImage(
        width: Int,
        height: Int,
        draw: (CGContext) -> Void
    ) throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        draw(context)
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
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return output as Data
    }

    private func imageProperties(_ data: Data) throws -> [CFString: Any] {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        return try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
    }

    private func centreRGB(_ data: Data) throws -> RGB {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let pixelImage = try #require(image.cropping(to: CGRect(
            x: image.width / 2,
            y: image.height / 2,
            width: 1,
            height: 1
        )))
        var bytes = [UInt8](repeating: 0, count: 4)
        let rendered = bytes.withUnsafeMutableBytes { buffer -> Bool in
            guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(
                    data: buffer.baseAddress,
                    width: 1,
                    height: 1,
                    bitsPerComponent: 8,
                    bytesPerRow: 4,
                    space: colorSpace,
                    bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                        | CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else { return false }
            context.draw(pixelImage, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return true
        }
        guard rendered else { throw CocoaError(.coderInvalidValue) }
        return RGB(red: bytes[0], green: bytes[1], blue: bytes[2])
    }
}

import CoreGraphics
import Foundation
import ImageIO
@preconcurrency import PDFKit
import Testing
@testable import WithoutCore

struct NativeAILabelServiceTests {
    @Test
    func preservesTheCanonicalEighteenCaseAssessmentMatrix() {
        for authenticity in NativeAILabelAuthenticity.allCases {
            for technicalEdit in NativeAILabelTechnicalEdit.allCases {
                for context in NativeAILabelContext.allCases {
                    let assessment = NativeAILabelAssessment(
                        authenticity: authenticity,
                        technicalEdit: technicalEdit,
                        context: context
                    )
                    let expected: NativeAILabelAssessmentLevel
                    if context == .privateUse || technicalEdit == .yes || authenticity == .clearlyArtificial {
                        expected = .level0
                    } else if context == .artistic {
                        expected = .level1
                    } else {
                        expected = .level2
                    }
                    #expect(NativeAILabelService.level(for: assessment) == expected)
                }
            }
        }
    }

    @Test
    func mapsLevelsToTheSameConservativeRecommendationsAsTheWebTool() {
        #expect(NativeAILabelService.recommendation(for: .level0) == NativeAILabelRecommendation(
            writesMetadata: true,
            providesContextText: false,
            appliesVisibleLabel: false
        ))
        #expect(NativeAILabelService.recommendation(for: .level1) == NativeAILabelRecommendation(
            writesMetadata: true,
            providesContextText: true,
            appliesVisibleLabel: false
        ))
        #expect(NativeAILabelService.recommendation(for: .level2) == NativeAILabelRecommendation(
            writesMetadata: true,
            providesContextText: true,
            appliesVisibleLabel: true
        ))
    }

    @Test
    func keepsCanonicalBilingualQuestionsContextAndLegalCaveatsVerbatim() {
        let assessment = publicUnclearAssessment
        let german = NativeAILabelService.questionAndAnswer(for: assessment, locale: .de)
        let english = NativeAILabelService.questionAndAnswer(for: assessment, locale: .en)

        #expect(german.map(\.question) == [
            "Könnte das Bild für eine echte Aufnahme gehalten werden?",
            "Nur technische Bearbeitung (Zuschnitt, Rauschen, Belichtung)?",
            "Kontext?",
        ])
        #expect(german.map(\.answer) == ["Unklar", "Nein", "Werbung/Information"])
        #expect(english.map(\.question) == [
            "Could the image be mistaken for a real photograph?",
            "Only technical editing (crop, noise, exposure)?",
            "Context?",
        ])
        #expect(english.map(\.answer) == ["Unclear", "No", "Advertising/information"])
        #expect(NativeAILabelService.contextTextDE == "Dieses Bild wurde mit künstlicher Intelligenz erzeugt.")
        #expect(NativeAILabelService.contextTextEN == "This image was generated using artificial intelligence.")
        #expect(NativeAILabelService.legalStatus(locale: .de) == "Stand: 8. August 2026, Art. 50 KI-VO in der durch Verordnung (EU) 2026/1744 (Digital Omnibus) geänderten Fassung und Leitlinien der Europäischen Kommission vom 20. Juli 2026.")
        #expect(NativeAILabelService.legalStatus(locale: .en) == "As of 8 August 2026: Article 50 of the EU AI Act as amended by Regulation (EU) 2026/1744 (Digital Omnibus), and European Commission Guidelines of 20 July 2026.")
        #expect(NativeAILabelService.disclaimer(locale: .de) == "Dies ist eine Selbsteinschätzung ausschließlich anhand der Angaben des Anwenders. Sie ist keine Rechtsberatung und ersetzt keine anwaltliche Prüfung. Die Verantwortung bleibt beim Anwender; die Rechtslage kann sich ändern. Das Tool bewertet den Bildinhalt nicht automatisch und nutzt weder Bilderkennung noch Auto-Klassifikation.")
        #expect(NativeAILabelService.disclaimer(locale: .en) == "This is a self-assessment based only on the user’s answers. It is not legal advice and does not replace review by a lawyer. Responsibility remains with the user, and the law may change. The tool does not assess image content automatically and uses no image recognition or automatic classification.")
    }

    @Test
    func writesAReopenableMetadataCleanOrientationNormalizedJPEGAndExactXMP() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 120,
            height: 80,
            red: 0.2,
            green: 0.4,
            blue: 0.6,
            format: .jpeg,
            orientation: 6,
            metadata: true
        )
        let result = try NativeAILabelService.mark(
            data: input,
            sourceFilename: "entwurf.jpg",
            options: options(visible: false, locale: .de),
            createdAt: fixedDate
        )

        #expect(result.image.format == .jpeg)
        #expect(result.image.width == 80)
        #expect(result.image.height == 120)
        #expect(result.imageFilename == "entwurf-ki.jpg")
        #expect(result.protocolFilename == "ki-selbsteinschaetzung-2026-08-08.pdf")
        let properties = try ImageBatchTestFixtures.sourceProperties(result.image.data)
        let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        #expect(gps?.isEmpty ?? true)
        #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
        #expect(exif?[kCGImagePropertyExifLensModel] == nil)
        #expect(tiff?[kCGImagePropertyTIFFArtist] == nil)
        #expect((properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1 == 1)

        let decodedPacket = try NativeAILabelService.standardXMPPacket(in: result.image.data)
        let packet = try #require(decodedPacket)
        #expect(packet.contains("<Iptc4xmpExt:DigitalSourceType>\(NativeAILabelSourceType.generated.uri)</Iptc4xmpExt:DigitalSourceType>"))
        #expect(packet.contains("<rdf:li xml:lang=\"x-default\">KI-generiert / AI-generated</rdf:li>"))
        #expect(xmpHeaderCount(in: result.image.data) == 1)
    }

    @Test
    func replacesExistingStandardXMPInsteadOfAccumulatingPackets() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 160, height: 100, format: .jpeg)
        let generated = try NativeAILabelService.injectStandardXMP(
            into: input,
            packet: NativeAILabelService.xmpPacket(sourceType: .generated)
        )
        let edited = try NativeAILabelService.injectStandardXMP(
            into: generated,
            packet: NativeAILabelService.xmpPacket(sourceType: .edited)
        )

        #expect(xmpHeaderCount(in: edited) == 1)
        let decodedPacket = try NativeAILabelService.standardXMPPacket(in: edited)
        let packet = try #require(decodedPacket)
        #expect(packet.contains(NativeAILabelSourceType.edited.uri))
        #expect(!packet.contains(">\(NativeAILabelSourceType.generated.uri)<"))
        #expect(throws: NativeAILabelError.invalidJPEG) {
            try NativeAILabelService.injectStandardXMP(
                into: Data([0xFF, 0xD8]),
                packet: NativeAILabelService.xmpPacket(sourceType: .generated)
            )
        }
    }

    @Test
    func usesTheWebToolsStrictlyProportionalBadgeGeometry() {
        let minimal = NativeAILabelService.badgeMetrics(width: 1_000, height: 500, size: .minimal)
        #expect(abs(minimal.fontSize - 11) < 0.000_001)
        #expect(abs(minimal.paddingX - 7.7) < 0.000_001)
        #expect(abs(minimal.paddingY - 4.4) < 0.000_001)
        #expect(abs(minimal.margin - 11) < 0.000_001)
        #expect(abs(minimal.lineWidth - 0.66) < 0.000_001)

        let standard = NativeAILabelService.badgeMetrics(width: 1_000, height: 1_600, size: .standard)
        #expect(abs(standard.fontSize - 22) < 0.000_001)
        #expect(abs(standard.margin - 32) < 0.000_001)
    }

    @Test(arguments: NativeAILabelPosition.allCases)
    func rendersEveryVisibleBadgePositionAsAValidMarkedJPEG(position: NativeAILabelPosition) throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(
            width: 800,
            height: 500,
            red: 0.55,
            green: 0.55,
            blue: 0.55,
            format: .png
        )
        let marked = try NativeAILabelService.mark(
            data: input,
            sourceFilename: "badge.png",
            options: options(visible: true, position: position, style: .black, size: .standard),
            createdAt: fixedDate
        )
        let plain = try NativeAILabelService.mark(
            data: input,
            sourceFilename: "badge.png",
            options: options(visible: false),
            createdAt: fixedDate
        )

        #expect(marked.image.data != plain.image.data)
        #expect(try ImageBatchTestFixtures.decodedImage(marked.image.data).width == 800)
        #expect(try NativeAILabelService.standardXMPPacket(in: marked.image.data) != nil)
    }

    @Test(arguments: [NativeAILabelLocale.de, .en])
    func createsAReopenableA4PDFWithAnswersSettingsAndExactCaveat(locale: NativeAILabelLocale) throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 320, height: 220, format: .png)
        let result = try NativeAILabelService.mark(
            data: input,
            sourceFilename: "作品-entwurf.jpg",
            options: options(visible: false, locale: locale),
            createdAt: fixedDate
        )

        #expect(result.protocolPDF.starts(with: Data("%PDF".utf8)))
        let document = try #require(PDFDocument(data: result.protocolPDF))
        #expect(document.pageCount >= 1)
        #expect(document.pageCount <= 4)
        if let box = document.page(at: 0)?.bounds(for: .mediaBox) {
            #expect(abs(box.width - 595.28) < 0.1)
            #expect(abs(box.height - 841.89) < 0.1)
        } else {
            Issue.record("The protocol has no first-page media box")
        }
        let text = normalizedPDFText(document.string ?? "")
        #expect(text.contains(normalizedPDFText(NativeAILabelService.legalStatus(locale: locale))))
        #expect(text.contains(normalizedPDFText(NativeAILabelService.disclaimer(locale: locale))))
        #expect(text.contains(NativeAILabelSourceType.generated.uri))
        #expect(text.contains(locale == .de ? "Werbung/Information" : "Advertising/information"))
        #expect(text.contains("[U+4F5C][U+54C1]-entwurf.jpg"))
        #expect(document.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String == (
            locale == .de
                ? "Verarbeitungsprotokoll zur Selbsteinschätzung"
                : "Processing record of self-assessment"
        ))
    }

    @Test
    func rejectsMalformedOversizedAndUnboundedInputsWithoutSilentTruncation() throws {
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 80, height: 50)
        #expect(throws: NativeImageProcessingError.inputTooLarge(maximumBytes: 1)) {
            try NativeAILabelService.mark(
                data: input,
                sourceFilename: "input.png",
                options: options(visible: false),
                limits: NativeAILabelSafetyLimits(maximumInputBytes: 1)
            )
        }
        #expect(throws: NativeImageProcessingError.unsupportedImage) {
            try NativeAILabelService.mark(
                data: Data("not an image".utf8),
                sourceFilename: "input.jpg",
                options: options(visible: false)
            )
        }
        let tiff = try encode(
            try ImageBatchTestFixtures.decodedImage(input),
            typeIdentifier: "public.tiff"
        )
        #expect(throws: NativeImageProcessingError.unsupportedImage) {
            try NativeAILabelService.mark(
                data: tiff,
                sourceFilename: "input.tiff",
                options: options(visible: false)
            )
        }
        #expect(throws: NativeAILabelError.filenameTooLong(
            maximumCharacters: 8,
            maximumUTF8Bytes: 64
        )) {
            try NativeAILabelService.mark(
                data: input,
                sourceFilename: "ninechars.png",
                options: options(visible: false),
                limits: NativeAILabelSafetyLimits(
                    maximumFilenameCharacters: 8,
                    maximumFilenameUTF8Bytes: 64
                )
            )
        }
        #expect(throws: NativeAILabelError.invalidDate) {
            try NativeAILabelService.mark(
                data: input,
                sourceFilename: "input.png",
                options: options(visible: false),
                createdAt: Date(timeIntervalSinceReferenceDate: .infinity)
            )
        }
        #expect(throws: NativeAILabelError.outputTooLarge(maximumBytes: 64)) {
            try NativeAILabelService.mark(
                data: input,
                sourceFilename: "input.png",
                options: options(visible: false),
                limits: NativeAILabelSafetyLimits(maximumOutputBytes: 64)
            )
        }
        #expect(throws: NativeAILabelError.protocolTooLarge(maximumBytes: 64)) {
            try NativeAILabelService.mark(
                data: input,
                sourceFilename: "input.png",
                options: options(visible: false),
                limits: NativeAILabelSafetyLimits(maximumProtocolBytes: 64)
            )
        }
        #expect(throws: NativeAILabelError.invalidLimits) {
            try NativeAILabelService.mark(
                data: input,
                sourceFilename: "input.png",
                options: options(visible: false),
                limits: NativeAILabelSafetyLimits(maximumProtocolBytes: 4 * 1_048_576 + 1)
            )
        }
    }

    @Test
    func processesSecurityScopedStyleURLsIntoOneRecoverableTemporarySession() async throws {
        let source = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-ai-label-input-\(UUID().uuidString).jpg")
        let input = try ImageBatchTestFixtures.makeSolidImage(width: 240, height: 160, format: .jpeg)
        try input.write(to: source, options: .atomic)
        defer { try? FileManager.default.removeItem(at: source) }

        let artifact = try await NativeAILabelService.processFile(
            at: source,
            options: options(visible: true, locale: .en),
            createdAt: fixedDate
        )
        let session = artifact.imageURL.deletingLastPathComponent()
        defer { NativeAILabelService.removeOutput(containing: artifact.imageURL) }

        #expect(artifact.protocolURL.deletingLastPathComponent() == session)
        #expect(FileManager.default.fileExists(atPath: artifact.imageURL.path))
        #expect(FileManager.default.fileExists(atPath: artifact.protocolURL.path))
        #expect(try Data(contentsOf: artifact.imageURL).starts(with: Data([0xFF, 0xD8])))
        #expect(try Data(contentsOf: artifact.protocolURL).starts(with: Data("%PDF".utf8)))

        NativeAILabelService.removeOutput(containing: artifact.imageURL)
        #expect(!FileManager.default.fileExists(atPath: artifact.imageURL.path))
        #expect(!FileManager.default.fileExists(atPath: artifact.protocolURL.path))
        #expect(!FileManager.default.fileExists(atPath: session.path))

        let missing = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        await #expect(throws: NativeAILabelError.invalidLimits) {
            _ = try await NativeAILabelService.processFile(
                at: missing,
                options: options(visible: false),
                limits: NativeAILabelSafetyLimits(maximumFilenameCharacters: 256)
            )
        }
    }
}

private let fixedDate = Date(timeIntervalSince1970: 1_786_192_496)

private let publicUnclearAssessment = NativeAILabelAssessment(
    authenticity: .unclear,
    technicalEdit: .no,
    context: .publicInformation
)

private func options(
    visible: Bool,
    position: NativeAILabelPosition = .bottomRight,
    style: NativeAILabelStyle = .white,
    size: NativeAILabelSize = .minimal,
    locale: NativeAILabelLocale = .de
) -> NativeAILabelOptions {
    NativeAILabelOptions(
        assessment: publicUnclearAssessment,
        sourceType: .generated,
        providesContextText: true,
        appliesVisibleLabel: visible,
        position: position,
        style: style,
        size: size,
        locale: locale
    )
}

private func xmpHeaderCount(in data: Data) -> Int {
    let header = Array("http://ns.adobe.com/xap/1.0/\u{0}".utf8)
    let bytes = Array(data)
    guard bytes.count >= header.count else { return 0 }
    return (0...(bytes.count - header.count)).reduce(into: 0) { count, offset in
        if bytes[offset..<(offset + header.count)].elementsEqual(header) { count += 1 }
    }
}

private func normalizedPDFText(_ value: String) -> String {
    value.split(whereSeparator: \Character.isWhitespace).joined(separator: " ")
}

private func encode(_ image: CGImage, typeIdentifier: String) throws -> Data {
    let output = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(
        output,
        typeIdentifier as CFString,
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

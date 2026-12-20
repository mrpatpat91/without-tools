import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

public enum NativeAILabelLocale: String, CaseIterable, Codable, Hashable, Sendable {
    case de
    case en

    public init(languageCode: String?) {
        self = languageCode?.lowercased().hasPrefix("de") == true ? .de : .en
    }
}

public enum NativeAILabelAuthenticity: String, CaseIterable, Codable, Hashable, Sendable {
    case couldBeReal = "ja"
    case clearlyArtificial = "kuenstlich"
    case unclear = "unklar"
}

public enum NativeAILabelTechnicalEdit: String, CaseIterable, Codable, Hashable, Sendable {
    case yes = "ja"
    case no = "nein"
}

public enum NativeAILabelContext: String, CaseIterable, Codable, Hashable, Sendable {
    case publicInformation = "werbung"
    case artistic = "kunst"
    case privateUse = "privat"
}

public struct NativeAILabelAssessment: Codable, Equatable, Sendable {
    public let authenticity: NativeAILabelAuthenticity
    public let technicalEdit: NativeAILabelTechnicalEdit
    public let context: NativeAILabelContext

    public init(
        authenticity: NativeAILabelAuthenticity,
        technicalEdit: NativeAILabelTechnicalEdit,
        context: NativeAILabelContext
    ) {
        self.authenticity = authenticity
        self.technicalEdit = technicalEdit
        self.context = context
    }
}

public enum NativeAILabelAssessmentLevel: Int, CaseIterable, Codable, Hashable, Sendable {
    case level0 = 0
    case level1 = 1
    case level2 = 2
}

public struct NativeAILabelRecommendation: Equatable, Sendable {
    public let writesMetadata: Bool
    public let providesContextText: Bool
    public let appliesVisibleLabel: Bool

    public init(writesMetadata: Bool, providesContextText: Bool, appliesVisibleLabel: Bool) {
        self.writesMetadata = writesMetadata
        self.providesContextText = providesContextText
        self.appliesVisibleLabel = appliesVisibleLabel
    }
}

public enum NativeAILabelSourceType: String, CaseIterable, Codable, Hashable, Sendable {
    case generated = "gen"
    case edited = "edit"

    public var uri: String {
        switch self {
        case .generated:
            "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"
        case .edited:
            "http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia"
        }
    }

    public var bilingualDescription: String {
        switch self {
        case .generated: "KI-generiert / AI-generated"
        case .edited: "Mit KI bearbeitet / AI-edited"
        }
    }

    public func label(locale: NativeAILabelLocale) -> String {
        switch (self, locale) {
        case (.generated, .de): "KI-generiert"
        case (.generated, .en): "AI-generated"
        case (.edited, .de): "Mit KI bearbeitet"
        case (.edited, .en): "AI-edited"
        }
    }
}

public enum NativeAILabelPosition: String, CaseIterable, Codable, Hashable, Sendable {
    case bottomRight = "br"
    case bottomLeft = "bl"
    case topRight = "tr"
    case topLeft = "tl"
}

public enum NativeAILabelStyle: String, CaseIterable, Codable, Hashable, Sendable {
    case white
    case black
}

public enum NativeAILabelSize: String, CaseIterable, Codable, Hashable, Sendable {
    case minimal = "xs"
    case subtle = "min"
    case standard = "std"
}

public struct NativeAILabelOptions: Equatable, Sendable {
    public let assessment: NativeAILabelAssessment
    public let sourceType: NativeAILabelSourceType
    public let providesContextText: Bool
    public let appliesVisibleLabel: Bool
    public let position: NativeAILabelPosition
    public let style: NativeAILabelStyle
    public let size: NativeAILabelSize
    public let locale: NativeAILabelLocale

    public init(
        assessment: NativeAILabelAssessment,
        sourceType: NativeAILabelSourceType = .generated,
        providesContextText: Bool,
        appliesVisibleLabel: Bool,
        position: NativeAILabelPosition = .bottomRight,
        style: NativeAILabelStyle = .white,
        size: NativeAILabelSize = .minimal,
        locale: NativeAILabelLocale
    ) {
        self.assessment = assessment
        self.sourceType = sourceType
        self.providesContextText = providesContextText
        self.appliesVisibleLabel = appliesVisibleLabel
        self.position = position
        self.style = style
        self.size = size
        self.locale = locale
    }
}

public struct NativeAILabelBadgeMetrics: Equatable, Sendable {
    public let fontSize: Double
    public let paddingX: Double
    public let paddingY: Double
    public let margin: Double
    public let lineWidth: Double

    public init(fontSize: Double, paddingX: Double, paddingY: Double, margin: Double, lineWidth: Double) {
        self.fontSize = fontSize
        self.paddingX = paddingX
        self.paddingY = paddingY
        self.margin = margin
        self.lineWidth = lineWidth
    }
}

public struct NativeAILabelSafetyLimits: Equatable, Sendable {
    public let maximumInputBytes: UInt64
    public let maximumDecodedPixels: Int
    public let maximumOutputBytes: UInt64
    public let maximumProtocolBytes: UInt64
    public let maximumFilenameCharacters: Int
    public let maximumFilenameUTF8Bytes: Int

    public init(
        maximumInputBytes: UInt64 = NativeImageSafetyLimits.maximumInputBytes,
        maximumDecodedPixels: Int = NativeImageSafetyLimits.maximumDecodedPixelCount,
        maximumOutputBytes: UInt64 = UInt64(NativeImageSafetyLimits.maximumEncodedBytes),
        maximumProtocolBytes: UInt64 = 4 * 1_048_576,
        maximumFilenameCharacters: Int = 255,
        maximumFilenameUTF8Bytes: Int = 1_024
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumDecodedPixels = maximumDecodedPixels
        self.maximumOutputBytes = maximumOutputBytes
        self.maximumProtocolBytes = maximumProtocolBytes
        self.maximumFilenameCharacters = maximumFilenameCharacters
        self.maximumFilenameUTF8Bytes = maximumFilenameUTF8Bytes
    }

    public static let production = NativeAILabelSafetyLimits()
}

public struct NativeAILabelDataResult: Sendable {
    public let image: NativeImageOutput
    public let protocolPDF: Data
    public let imageFilename: String
    public let protocolFilename: String
    public let level: NativeAILabelAssessmentLevel
    public let recommendation: NativeAILabelRecommendation

    public init(
        image: NativeImageOutput,
        protocolPDF: Data,
        imageFilename: String,
        protocolFilename: String,
        level: NativeAILabelAssessmentLevel,
        recommendation: NativeAILabelRecommendation
    ) {
        self.image = image
        self.protocolPDF = protocolPDF
        self.imageFilename = imageFilename
        self.protocolFilename = protocolFilename
        self.level = level
        self.recommendation = recommendation
    }
}

public struct NativeAILabelArtifact: Sendable {
    public let imageURL: URL
    public let protocolURL: URL
    public let imageFilename: String
    public let protocolFilename: String
    public let imageData: Data
    public let width: Int
    public let height: Int
    public let imageByteCount: UInt64
    public let protocolByteCount: UInt64
    public let level: NativeAILabelAssessmentLevel
    public let recommendation: NativeAILabelRecommendation

    public init(
        imageURL: URL,
        protocolURL: URL,
        imageFilename: String,
        protocolFilename: String,
        imageData: Data,
        width: Int,
        height: Int,
        imageByteCount: UInt64,
        protocolByteCount: UInt64,
        level: NativeAILabelAssessmentLevel,
        recommendation: NativeAILabelRecommendation
    ) {
        self.imageURL = imageURL
        self.protocolURL = protocolURL
        self.imageFilename = imageFilename
        self.protocolFilename = protocolFilename
        self.imageData = imageData
        self.width = width
        self.height = height
        self.imageByteCount = imageByteCount
        self.protocolByteCount = protocolByteCount
        self.level = level
        self.recommendation = recommendation
    }
}

public enum NativeAILabelError: Error, LocalizedError, Equatable {
    case invalidLimits
    case invalidDate
    case filenameTooLong(maximumCharacters: Int, maximumUTF8Bytes: Int)
    case xmpEncodingFailed
    case invalidJPEG
    case outputTooLarge(maximumBytes: UInt64)
    case protocolFailed
    case protocolTooLarge(maximumBytes: UInt64)

    public var errorDescription: String? {
        switch self {
        case .invalidLimits:
            "The local AI-label safety limits are invalid."
        case .invalidDate:
            "The processing-record date is invalid."
        case let .filenameTooLong(maximumCharacters, maximumUTF8Bytes):
            "The source filename must not exceed \(maximumCharacters) characters or \(maximumUTF8Bytes) UTF-8 bytes."
        case .xmpEncodingFailed:
            "The IPTC DigitalSourceType XMP metadata could not be encoded."
        case .invalidJPEG:
            "The generated JPEG could not be marked safely."
        case let .outputTooLarge(maximumBytes):
            "The marked JPEG exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .protocolFailed:
            "The self-assessment PDF record could not be created."
        case let .protocolTooLarge(maximumBytes):
            "The PDF record exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        }
    }
}

public enum NativeAILabelService {
    private static let supportedInputTypeIdentifiers: Set<String> = [
        UTType.jpeg.identifier,
        UTType.png.identifier,
        "org.webmproject.webp",
        "public.avif",
        "public.avis",
        "com.compuserve.gif",
        "com.microsoft.bmp",
        "public.heic",
        "public.heics",
        "public.heif",
    ]

    public static let contextTextDE = "Dieses Bild wurde mit künstlicher Intelligenz erzeugt."
    public static let contextTextEN = "This image was generated using artificial intelligence."

    public static func level(for assessment: NativeAILabelAssessment) -> NativeAILabelAssessmentLevel {
        if assessment.context == .privateUse
            || assessment.technicalEdit == .yes
            || assessment.authenticity == .clearlyArtificial {
            return .level0
        }
        return assessment.context == .artistic ? .level1 : .level2
    }

    public static func recommendation(for level: NativeAILabelAssessmentLevel) -> NativeAILabelRecommendation {
        NativeAILabelRecommendation(
            writesMetadata: true,
            providesContextText: level.rawValue >= NativeAILabelAssessmentLevel.level1.rawValue,
            appliesVisibleLabel: level.rawValue >= NativeAILabelAssessmentLevel.level2.rawValue
        )
    }

    public static func legalStatus(locale: NativeAILabelLocale) -> String {
        switch locale {
        case .en:
            "As of 8 August 2026: Article 50 of the EU AI Act as amended by Regulation (EU) 2026/1744 (Digital Omnibus), and European Commission Guidelines of 20 July 2026."
        case .de:
            "Stand: 8. August 2026, Art. 50 KI-VO in der durch Verordnung (EU) 2026/1744 (Digital Omnibus) geänderten Fassung und Leitlinien der Europäischen Kommission vom 20. Juli 2026."
        }
    }

    public static func disclaimer(locale: NativeAILabelLocale) -> String {
        switch locale {
        case .en:
            "This is a self-assessment based only on the user’s answers. It is not legal advice and does not replace review by a lawyer. Responsibility remains with the user, and the law may change. The tool does not assess image content automatically and uses no image recognition or automatic classification."
        case .de:
            "Dies ist eine Selbsteinschätzung ausschließlich anhand der Angaben des Anwenders. Sie ist keine Rechtsberatung und ersetzt keine anwaltliche Prüfung. Die Verantwortung bleibt beim Anwender; die Rechtslage kann sich ändern. Das Tool bewertet den Bildinhalt nicht automatisch und nutzt weder Bilderkennung noch Auto-Klassifikation."
        }
    }

    public static func outcome(for level: NativeAILabelAssessmentLevel, locale: NativeAILabelLocale) -> String {
        switch (level, locale) {
        case (.level0, .en):
            "Based on your answers, level 0 could be appropriate. Metadata could suffice as technical documentation; it would not prove that legal duties were met. “Private” means purely personal and non-professional use, and “technical only” means minor, non-substantive changes."
        case (.level1, .en):
            "Based on your answers, level 1 could be appropriate. Metadata plus wording in the immediate context could be suitable."
        case (.level2, .en):
            "Based on your answers, level 2 could be appropriate. A visible label in addition to metadata and contextual wording could be suitable."
        case (.level0, .de):
            "Nach deinen Angaben könnte Stufe 0 passen. Metadaten könnten als technische Dokumentation genügen; sie wären kein Nachweis erfüllter gesetzlicher Pflichten. „Privat“ meint ausschließlich persönliche und nicht berufliche Nutzung, „nur technisch“ nur geringfügige, nicht inhaltliche Änderungen."
        case (.level1, .de):
            "Nach deinen Angaben könnte Stufe 1 passen. Metadaten plus ein Text im unmittelbaren Umfeld könnten angemessen sein."
        case (.level2, .de):
            "Nach deinen Angaben könnte Stufe 2 passen. Zusätzlich zu Metadaten und Umfeld-Text könnte ein sichtbares Label angemessen sein."
        }
    }

    public static func questionAndAnswer(
        for assessment: NativeAILabelAssessment,
        locale: NativeAILabelLocale
    ) -> [(question: String, answer: String)] {
        let authenticityDE: String
        let authenticityEN: String
        switch assessment.authenticity {
        case .couldBeReal:
            authenticityDE = "Ja"
            authenticityEN = "Yes"
        case .clearlyArtificial:
            authenticityDE = "Nein, erkennbar künstlich"
            authenticityEN = "No, clearly artificial"
        case .unclear:
            authenticityDE = "Unklar"
            authenticityEN = "Unclear"
        }
        let contextDE: String
        let contextEN: String
        switch assessment.context {
        case .publicInformation:
            contextDE = "Werbung/Information"
            contextEN = "Advertising/information"
        case .artistic:
            contextDE = "Erkennbar künstlerisch, satirisch, fiktional"
            contextEN = "Clearly artistic, satirical or fictional"
        case .privateUse:
            contextDE = "Privat"
            contextEN = "Private"
        }
        switch locale {
        case .de:
            return [
                (
                    "Könnte das Bild für eine echte Aufnahme gehalten werden?",
                    authenticityDE
                ),
                (
                    "Nur technische Bearbeitung (Zuschnitt, Rauschen, Belichtung)?",
                    assessment.technicalEdit == .yes ? "Ja" : "Nein"
                ),
                (
                    "Kontext?",
                    contextDE
                ),
            ]
        case .en:
            return [
                (
                    "Could the image be mistaken for a real photograph?",
                    authenticityEN
                ),
                (
                    "Only technical editing (crop, noise, exposure)?",
                    assessment.technicalEdit == .yes ? "Yes" : "No"
                ),
                (
                    "Context?",
                    contextEN
                ),
            ]
        }
    }

    public static func badgeMetrics(width: Int, height: Int, size: NativeAILabelSize) -> NativeAILabelBadgeMetrics {
        let ratios: (font: Double, margin: Double) = switch size {
        case .minimal: (0.011, 0.011)
        case .subtle: (0.015, 0.014)
        case .standard: (0.022, 0.020)
        }
        let fontSize = Double(width) * ratios.font
        return NativeAILabelBadgeMetrics(
            fontSize: fontSize,
            paddingX: fontSize * 0.7,
            paddingY: fontSize * 0.4,
            margin: Double(max(width, height)) * ratios.margin,
            lineWidth: fontSize * 0.06
        )
    }

    public static func mark(
        data: Data,
        sourceFilename: String,
        options: NativeAILabelOptions,
        createdAt: Date = Date(),
        limits: NativeAILabelSafetyLimits = .production
    ) throws -> NativeAILabelDataResult {
        try validate(limits: limits)
        try validate(date: createdAt)
        let sourceName = try validatedSourceFilename(sourceFilename, limits: limits)
        guard UInt64(data.count) <= limits.maximumInputBytes else {
            throw NativeImageProcessingError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        }
        try Task.checkCancellation()

        let source = try NativeImageProcessingSupport.makeSource(from: data)
        let sourceInfo = try NativeImageProcessingSupport.sourceInfo(for: source)
        guard let sourceTypeIdentifier = sourceInfo.typeIdentifier,
              supportedInputTypeIdentifiers.contains(sourceTypeIdentifier) else {
            throw NativeImageProcessingError.unsupportedImage
        }
        guard NativeImageProcessingSupport.pixelCount(
            width: sourceInfo.width,
            height: sourceInfo.height
        ) <= limits.maximumDecodedPixels else {
            throw NativeImageProcessingError.sourcePixelLimitExceeded(maximumPixels: limits.maximumDecodedPixels)
        }

        let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
            from: data,
            requireFullResolution: true
        )
        guard NativeImageProcessingSupport.pixelCount(
            width: decoded.image.width,
            height: decoded.image.height
        ) <= limits.maximumDecodedPixels else {
            throw NativeImageProcessingError.sourcePixelLimitExceeded(maximumPixels: limits.maximumDecodedPixels)
        }

        let canvas = try NativeImageProcessingSupport.makeCanvas(
            width: decoded.image.width,
            height: decoded.image.height,
            opaque: true
        )
        NativeImageProcessingSupport.draw(
            decoded.image,
            in: canvas,
            destination: CGRect(x: 0, y: 0, width: decoded.image.width, height: decoded.image.height)
        )
        if options.appliesVisibleLabel {
            try drawBadge(
                options.sourceType.label(locale: options.locale),
                options: options,
                in: canvas,
                width: decoded.image.width,
                height: decoded.image.height
            )
        }
        guard let rendered = canvas.makeImage() else { throw NativeImageProcessingError.allocationFailed }
        var image = try NativeImageProcessingSupport.encode(
            rendered,
            format: .jpeg,
            jpegQuality: 0.92
        )
        let packet = try xmpPacket(sourceType: options.sourceType)
        let markedData = try injectStandardXMP(
            into: image.data,
            packet: packet
        )
        guard UInt64(markedData.count) <= limits.maximumOutputBytes else {
            throw NativeAILabelError.outputTooLarge(maximumBytes: limits.maximumOutputBytes)
        }
        let storedPacket = try standardXMPPacket(in: markedData)
        guard storedPacket == packet,
              let markedSource = CGImageSourceCreateWithData(
                markedData as CFData,
                [kCGImageSourceShouldCache: false] as CFDictionary
              ),
              CGImageSourceGetCount(markedSource) == 1,
              CGImageSourceGetType(markedSource).map({ String($0) }) == UTType.jpeg.identifier,
              let markedProperties = CGImageSourceCopyPropertiesAtIndex(markedSource, 0, nil)
                as? [CFString: Any],
              (markedProperties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue == image.width,
              (markedProperties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue == image.height else {
            throw NativeAILabelError.invalidJPEG
        }
        try Task.checkCancellation()
        image = NativeImageOutput(
            data: markedData,
            width: image.width,
            height: image.height,
            format: .jpeg
        )

        let level = level(for: options.assessment)
        let recommendation = recommendation(for: level)
        let imageFilename = outputImageFilename(sourceFilename: sourceName)
        let protocolFilename = outputProtocolFilename(locale: options.locale, createdAt: createdAt)
        let protocolPDF = try makeProtocolPDF(
            sourceFilename: sourceName,
            outputFilename: imageFilename,
            options: options,
            level: level,
            recommendation: recommendation,
            createdAt: createdAt,
            limits: limits
        )
        return NativeAILabelDataResult(
            image: image,
            protocolPDF: protocolPDF,
            imageFilename: imageFilename,
            protocolFilename: protocolFilename,
            level: level,
            recommendation: recommendation
        )
    }

    public static func processFile(
        at url: URL,
        options: NativeAILabelOptions,
        createdAt: Date = Date(),
        limits: NativeAILabelSafetyLimits = .production
    ) async throws -> NativeAILabelArtifact {
        // Reject injected configurations before they can weaken the production read bound.
        try validate(limits: limits)
        try validate(date: createdAt)
        let worker = Task.detached(priority: .userInitiated) {
            let data: Data
            do {
                data = try BoundedFileReader.read(from: url, maximumBytes: limits.maximumInputBytes)
            } catch let error as BoundedFileError {
                switch error {
                case let .inputTooLarge(maximumBytes):
                    throw NativeImageProcessingError.inputTooLarge(maximumBytes: maximumBytes)
                case .unreadable:
                    throw NativeImageProcessingError.unreadableInput
                }
            }
            let result = try mark(
                data: data,
                sourceFilename: url.lastPathComponent,
                options: options,
                createdAt: createdAt,
                limits: limits
            )
            try Task.checkCancellation()
            return try write(result)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    public static func xmpPacket(sourceType: NativeAILabelSourceType) throws -> String {
        let uri = try escapedXML(sourceType.uri)
        let description = try escapedXML(sourceType.bilingualDescription)
        return "<?xpacket begin=\"\u{FEFF}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>"
            + "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">"
            + "<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">"
            + "<rdf:Description rdf:about=\"\""
            + " xmlns:Iptc4xmpExt=\"http://iptc.org/std/Iptc4xmpExt/2008-02-29/\""
            + " xmlns:dc=\"http://purl.org/dc/elements/1.1/\">"
            + "<Iptc4xmpExt:DigitalSourceType>\(uri)</Iptc4xmpExt:DigitalSourceType>"
            + "<dc:description><rdf:Alt><rdf:li xml:lang=\"x-default\">\(description)</rdf:li></rdf:Alt></dc:description>"
            + "</rdf:Description></rdf:RDF></x:xmpmeta>"
            + "<?xpacket end=\"w\"?>"
    }

    public static func injectStandardXMP(into jpeg: Data, packet: String) throws -> Data {
        let header = Data("http://ns.adobe.com/xap/1.0/\u{0}".utf8)
        guard let packetData = packet.data(using: .utf8) else {
            throw NativeAILabelError.xmpEncodingFailed
        }
        var payload = Data()
        payload.reserveCapacity(header.count + packetData.count)
        payload.append(header)
        payload.append(packetData)
        guard payload.count + 2 <= 65_535 else { throw NativeAILabelError.xmpEncodingFailed }

        let source = try removingStandardXMP(from: jpeg, header: header)
        var segment = Data([0xFF, 0xE1, UInt8((payload.count + 2) >> 8), UInt8((payload.count + 2) & 0xFF)])
        segment.append(payload)

        var insertionOffset = 2
        if source.count >= 6, source[2] == 0xFF, source[3] == 0xE0 {
            let length = Int(source[4]) << 8 | Int(source[5])
            let candidate = 4 + length
            if length >= 2, candidate <= source.count { insertionOffset = candidate }
        }
        var output = Data()
        output.reserveCapacity(source.count + segment.count)
        output.append(source[..<insertionOffset])
        output.append(segment)
        output.append(source[insertionOffset...])
        return output
    }

    public static func standardXMPPacket(in jpeg: Data) throws -> String? {
        let header = Data("http://ns.adobe.com/xap/1.0/\u{0}".utf8)
        guard jpeg.count >= 2, jpeg[0] == 0xFF, jpeg[1] == 0xD8 else {
            throw NativeAILabelError.invalidJPEG
        }
        var offset = 2
        var packet: String?
        var reachedImageData = false
        while offset + 1 < jpeg.count, jpeg[offset] == 0xFF {
            let markerStart = offset
            while offset < jpeg.count, jpeg[offset] == 0xFF { offset += 1 }
            guard offset < jpeg.count else { throw NativeAILabelError.invalidJPEG }
            let marker = jpeg[offset]
            offset += 1
            if marker == 0xDA || marker == 0xD9 {
                reachedImageData = true
                break
            }
            if marker == 0x01 || (0xD0...0xD7).contains(marker) { continue }
            guard offset + 1 < jpeg.count else { throw NativeAILabelError.invalidJPEG }
            let length = Int(jpeg[offset]) << 8 | Int(jpeg[offset + 1])
            guard length >= 2, offset <= jpeg.count - length else {
                throw NativeAILabelError.invalidJPEG
            }
            let payloadStart = offset + 2
            let segmentEnd = offset + length
            if marker == 0xE1,
               payloadStart <= segmentEnd,
               segmentEnd - payloadStart >= header.count,
               jpeg[payloadStart..<(payloadStart + header.count)].elementsEqual(header) {
                guard packet == nil,
                      let decoded = String(
                        data: jpeg[(payloadStart + header.count)..<segmentEnd],
                        encoding: .utf8
                      ) else {
                    throw NativeAILabelError.invalidJPEG
                }
                packet = decoded
            }
            offset = segmentEnd
            if offset <= markerStart { throw NativeAILabelError.invalidJPEG }
        }
        guard reachedImageData else { throw NativeAILabelError.invalidJPEG }
        return packet
    }

    private static func validate(limits: NativeAILabelSafetyLimits) throws {
        let production = NativeAILabelSafetyLimits.production
        guard limits.maximumInputBytes > 0,
              limits.maximumInputBytes <= production.maximumInputBytes,
              limits.maximumDecodedPixels > 0,
              limits.maximumDecodedPixels <= production.maximumDecodedPixels,
              limits.maximumOutputBytes > 0,
              limits.maximumOutputBytes <= production.maximumOutputBytes,
              limits.maximumProtocolBytes > 0,
              limits.maximumProtocolBytes <= production.maximumProtocolBytes,
              limits.maximumFilenameCharacters > 0,
              limits.maximumFilenameCharacters <= production.maximumFilenameCharacters,
              limits.maximumFilenameUTF8Bytes > 0,
              limits.maximumFilenameUTF8Bytes <= production.maximumFilenameUTF8Bytes else {
            throw NativeAILabelError.invalidLimits
        }
    }

    private static func validate(date: Date) throws {
        guard date.timeIntervalSinceReferenceDate.isFinite else { throw NativeAILabelError.invalidDate }
    }

    private static func validatedSourceFilename(
        _ value: String,
        limits: NativeAILabelSafetyLimits
    ) throws -> String {
        let normalized = value.precomposedStringWithCanonicalMapping
        guard !normalized.isEmpty,
              normalized.count <= limits.maximumFilenameCharacters,
              normalized.utf8.count <= limits.maximumFilenameUTF8Bytes else {
            throw NativeAILabelError.filenameTooLong(
                maximumCharacters: limits.maximumFilenameCharacters,
                maximumUTF8Bytes: limits.maximumFilenameUTF8Bytes
            )
        }
        return normalized
    }

    private static func outputImageFilename(sourceFilename: String) -> String {
        let base = (sourceFilename as NSString).deletingPathExtension
        let safe = TemporaryFiles.safeFilename(base.isEmpty ? "without-ai-label" : base)
        return "\(String(safe.prefix(72)))-ki.jpg"
    }

    private static func outputProtocolFilename(locale: NativeAILabelLocale, createdAt: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.formatOptions = [.withFullDate, .withDashSeparatorInDate]
        let date = formatter.string(from: createdAt)
        return "\(locale == .de ? "ki-selbsteinschaetzung" : "ai-self-assessment")-\(date).pdf"
    }

    private static func write(_ result: NativeAILabelDataResult) throws -> NativeAILabelArtifact {
        let root = TemporaryFiles.directory()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let session = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let imageURL = session.appendingPathComponent(TemporaryFiles.safeFilename(result.imageFilename))
        let protocolURL = session.appendingPathComponent(TemporaryFiles.safeFilename(result.protocolFilename))
        do {
            try FileManager.default.createDirectory(at: session, withIntermediateDirectories: true)
            #if os(iOS)
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: session.path
            )
            try result.image.data.write(to: imageURL, options: [.atomic, .completeFileProtection])
            try result.protocolPDF.write(to: protocolURL, options: [.atomic, .completeFileProtection])
            #else
            try result.image.data.write(to: imageURL, options: .atomic)
            try result.protocolPDF.write(to: protocolURL, options: .atomic)
            #endif
            try Task.checkCancellation()
            return NativeAILabelArtifact(
                imageURL: imageURL,
                protocolURL: protocolURL,
                imageFilename: result.imageFilename,
                protocolFilename: result.protocolFilename,
                imageData: result.image.data,
                width: result.image.width,
                height: result.image.height,
                imageByteCount: UInt64(result.image.data.count),
                protocolByteCount: UInt64(result.protocolPDF.count),
                level: result.level,
                recommendation: result.recommendation
            )
        } catch {
            try? FileManager.default.removeItem(at: session)
            throw error
        }
    }

    private static func drawBadge(
        _ text: String,
        options: NativeAILabelOptions,
        in context: CGContext,
        width: Int,
        height: Int
    ) throws {
        let metrics = badgeMetrics(width: width, height: height, size: options.size)
        guard metrics.fontSize.isFinite, metrics.fontSize > 0 else {
            throw NativeImageProcessingError.invalidOptions
        }
        let font = CTFontCreateWithName("HelveticaNeue-Semibold" as CFString, CGFloat(metrics.fontSize), nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: text,
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        let textWidth = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, nil))
        let boxWidth = textWidth + CGFloat(metrics.paddingX * 2)
        let boxHeight = CGFloat(metrics.fontSize + metrics.paddingY * 2)
        let margin = CGFloat(metrics.margin)
        guard boxWidth.isFinite, boxHeight.isFinite,
              boxWidth > 0, boxHeight > 0,
              boxWidth + margin * 2 <= CGFloat(width),
              boxHeight + margin * 2 <= CGFloat(height) else {
            throw NativeImageProcessingError.invalidOptions
        }

        let x = options.position == .bottomRight || options.position == .topRight
            ? CGFloat(width) - boxWidth - margin
            : margin
        let y = options.position == .topRight || options.position == .topLeft
            ? CGFloat(height) - boxHeight - margin
            : margin
        let rect = CGRect(x: x, y: y, width: boxWidth, height: boxHeight)

        context.saveGState()
        defer { context.restoreGState() }
        let capsule = CGPath(
            roundedRect: rect,
            cornerWidth: boxHeight / 2,
            cornerHeight: boxHeight / 2,
            transform: nil
        )
        if options.style == .black {
            context.setFillColor(CGColor(gray: 0, alpha: 1))
            context.addPath(capsule)
            context.fillPath()
            context.setFillColor(CGColor(gray: 1, alpha: 1))
        } else {
            context.setFillColor(CGColor(gray: 1, alpha: 0.92))
            context.addPath(capsule)
            context.fillPath()
            context.setStrokeColor(CGColor(gray: 0, alpha: 0.25))
            context.setLineWidth(CGFloat(metrics.lineWidth))
            context.addPath(capsule)
            context.strokePath()
            context.setFillColor(CGColor(gray: 0, alpha: 1))
        }
        context.textMatrix = .identity
        context.textPosition = CGPoint(
            x: x + (boxWidth - textWidth) / 2,
            y: y + (boxHeight - ascent - descent) / 2 + descent
        )
        context.setTextDrawingMode(.fill)
        CTLineDraw(line, context)
    }

    private static func escapedXML(_ value: String) throws -> String {
        guard value.utf8.count <= 10_000 else { throw NativeAILabelError.xmpEncodingFailed }
        return value
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&apos;")
    }

    private static func removingStandardXMP(from jpeg: Data, header: Data) throws -> Data {
        guard jpeg.count >= 2, jpeg[0] == 0xFF, jpeg[1] == 0xD8 else {
            throw NativeAILabelError.invalidJPEG
        }
        var ranges: [Range<Int>] = []
        var offset = 2
        var reachedImageData = false
        while offset + 1 < jpeg.count, jpeg[offset] == 0xFF {
            let markerStart = offset
            while offset < jpeg.count, jpeg[offset] == 0xFF { offset += 1 }
            guard offset < jpeg.count else { throw NativeAILabelError.invalidJPEG }
            let marker = jpeg[offset]
            offset += 1
            if marker == 0xDA || marker == 0xD9 {
                reachedImageData = true
                break
            }
            if marker == 0x01 || (0xD0...0xD7).contains(marker) { continue }
            guard offset + 1 < jpeg.count else { throw NativeAILabelError.invalidJPEG }
            let length = Int(jpeg[offset]) << 8 | Int(jpeg[offset + 1])
            guard length >= 2, offset <= jpeg.count - length else {
                throw NativeAILabelError.invalidJPEG
            }
            let payloadStart = offset + 2
            let segmentEnd = offset + length
            if marker == 0xE1,
               segmentEnd - payloadStart >= header.count,
               jpeg[payloadStart..<(payloadStart + header.count)].elementsEqual(header) {
                ranges.append(markerStart..<segmentEnd)
            }
            offset = segmentEnd
        }
        guard reachedImageData else { throw NativeAILabelError.invalidJPEG }
        guard !ranges.isEmpty else { return jpeg }
        var output = Data()
        output.reserveCapacity(jpeg.count - ranges.reduce(0) { $0 + $1.count })
        var cursor = 0
        for range in ranges {
            output.append(jpeg[cursor..<range.lowerBound])
            cursor = range.upperBound
        }
        output.append(jpeg[cursor...])
        return output
    }

    private static func makeProtocolPDF(
        sourceFilename: String,
        outputFilename: String,
        options: NativeAILabelOptions,
        level: NativeAILabelAssessmentLevel,
        recommendation: NativeAILabelRecommendation,
        createdAt: Date,
        limits: NativeAILabelSafetyLimits
    ) throws -> Data {
        let output = NSMutableData()
        var mediaBox = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
        let copy = NativeAILabelProtocolCopy(options.locale)
        let metadata: [String: Any] = [
            kCGPDFContextTitle as String: copy.title,
            kCGPDFContextSubject as String: copy.subject,
            kCGPDFContextCreator as String: "WITHOUT.",
        ]
        guard let consumer = CGDataConsumer(data: output as CFMutableData),
              let context = CGContext(consumer: consumer, mediaBox: &mediaBox, metadata as CFDictionary) else {
            throw NativeAILabelError.protocolFailed
        }
        let renderer = NativeAILabelPDFRenderer(context: context, locale: options.locale, copy: copy)
        renderer.start()
        renderer.title(copy.title)
        renderer.meta(copy.date, protocolDate(createdAt, locale: options.locale))
        renderer.meta(copy.legalStatus, legalStatus(locale: options.locale))
        renderer.section(copy.assessment)
        renderer.paragraph(outcome(for: level, locale: options.locale), bold: true)
        renderer.section(copy.answers)
        for item in questionAndAnswer(for: options.assessment, locale: options.locale) {
            renderer.keyValue(item.question, item.answer)
        }
        renderer.section(copy.marking)
        renderer.keyValue(copy.metadata, "\(options.sourceType.label(locale: options.locale)) - \(options.sourceType.uri)")
        renderer.keyValue(copy.contextText, options.providesContextText ? copy.yes : copy.no)
        if options.providesContextText {
            renderer.paragraph("DE: \(contextTextDE)")
            renderer.paragraph("EN: \(contextTextEN)")
        }
        renderer.keyValue(copy.visibleLabel, options.appliesVisibleLabel ? copy.yes : copy.no)
        renderer.keyValue(copy.recommended, recommendation.appliesVisibleLabel ? copy.yes : copy.no)
        renderer.keyValue(copy.applied, visibleDetails(options: options, recommendation: recommendation))
        renderer.section(copy.files)
        renderer.keyValue(copy.source, printableFilename(sourceFilename))
        renderer.keyValue(copy.output, printableFilename(outputFilename))
        renderer.section(copy.liability)
        renderer.paragraph(disclaimer(locale: options.locale))
        renderer.finish()
        context.closePDF()
        let data = output as Data
        guard data.starts(with: Data("%PDF".utf8)),
              let provider = CGDataProvider(data: data as CFData),
              let document = CGPDFDocument(provider),
              document.numberOfPages > 0,
              document.numberOfPages <= 4 else {
            throw NativeAILabelError.protocolFailed
        }
        guard UInt64(data.count) <= limits.maximumProtocolBytes else {
            throw NativeAILabelError.protocolTooLarge(maximumBytes: limits.maximumProtocolBytes)
        }
        return data
    }

    private static func visibleDetails(
        options: NativeAILabelOptions,
        recommendation: NativeAILabelRecommendation
    ) -> String {
        let overridden = options.appliesVisibleLabel != recommendation.appliesVisibleLabel
        if !options.appliesVisibleLabel {
            if options.locale == .en { return overridden ? "Off - user override" : "Off" }
            return overridden ? "Aus - vom Anwender abweichend gewählt" : "Aus"
        }
        let position: String = switch (options.position, options.locale) {
        case (.bottomRight, .de): "unten rechts"
        case (.bottomLeft, .de): "unten links"
        case (.topRight, .de): "oben rechts"
        case (.topLeft, .de): "oben links"
        case (.bottomRight, .en): "bottom right"
        case (.bottomLeft, .en): "bottom left"
        case (.topRight, .en): "top right"
        case (.topLeft, .en): "top left"
        }
        let style = options.locale == .de
            ? (options.style == .white ? "Weiß" : "Schwarz")
            : (options.style == .white ? "White" : "Black")
        let size: String = switch (options.size, options.locale) {
        case (.minimal, .de): "Minimal"
        case (.subtle, .de): "Dezent"
        case (.standard, .de): "Standard"
        case (.minimal, .en): "Minimal"
        case (.subtle, .en): "Subtle"
        case (.standard, .en): "Standard"
        }
        let prefix = options.locale == .de ? "An" : "On"
        let suffix = overridden
            ? (options.locale == .de ? " - vom Anwender abweichend gewählt" : " - user override")
            : ""
        return "\(prefix) - \(position), \(style), \(size)\(suffix)"
    }

    private static func protocolDate(_ date: Date, locale: NativeAILabelLocale) -> String {
        let local = DateFormatter()
        local.locale = Locale(identifier: locale == .de ? "de_DE" : "en_GB")
        local.timeZone = TimeZone(secondsFromGMT: 0)
        local.dateStyle = .medium
        local.timeStyle = .medium
        let iso = ISO8601DateFormatter()
        iso.timeZone = TimeZone(secondsFromGMT: 0)
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return "\(local.string(from: date)) UTC (\(iso.string(from: date)))"
    }

    private static func printableFilename(_ value: String) -> String {
        var output = ""
        for scalar in value.unicodeScalars {
            if scalar.value >= 0x20, scalar.value <= 0x7E {
                output.unicodeScalars.append(scalar)
            } else {
                output += "[U+\(String(scalar.value, radix: 16, uppercase: true).leftPadded(to: 4))]"
            }
        }
        return output
    }
}

private struct NativeAILabelProtocolCopy {
    let title: String
    let subject: String
    let continuation: String
    let date: String
    let legalStatus: String
    let assessment: String
    let answers: String
    let marking: String
    let files: String
    let liability: String
    let metadata: String
    let contextText: String
    let visibleLabel: String
    let recommended: String
    let applied: String
    let yes: String
    let no: String
    let source: String
    let output: String
    let page: String

    init(_ locale: NativeAILabelLocale) {
        if locale == .en {
            title = "Processing record of self-assessment"
            subject = "Processing record of an AI labelling self-assessment"
            continuation = "Processing record of self-assessment - continued"
            date = "Date"
            legalStatus = "Legal information status"
            assessment = "Calculated self-assessment"
            answers = "User answers"
            marking = "Technical marking applied"
            files = "File names"
            liability = "Important notice"
            metadata = "IPTC DigitalSourceType written to every JPG result"
            contextText = "Bilingual contextual wording provided"
            visibleLabel = "Visible label embedded"
            recommended = "Visible-label recommendation from the self-assessment"
            applied = "Visible-label settings actually used"
            yes = "Yes"
            no = "No"
            source = "Source"
            output = "Output"
            page = "Page"
        } else {
            title = "Verarbeitungsprotokoll zur Selbsteinschätzung"
            subject = "Verarbeitungsprotokoll einer KI-Kennzeichnungs-Selbsteinschätzung"
            continuation = "Verarbeitungsprotokoll zur Selbsteinschätzung - Fortsetzung"
            date = "Datum"
            legalStatus = "Rechtsstand der Hinweise"
            assessment = "Rechnerische Selbsteinschätzung"
            answers = "Angaben des Anwenders"
            marking = "Technisch angewendete Markierung"
            files = "Dateinamen"
            liability = "Wichtiger Hinweis"
            metadata = "IPTC DigitalSourceType in jedes JPG-Ergebnis geschrieben"
            contextText = "Zweisprachigen Umfeld-Text bereitgestellt"
            visibleLabel = "Sichtbares Label eingebrannt"
            recommended = "Empfehlung der Selbsteinschätzung für ein sichtbares Label"
            applied = "Tatsächlich verwendete Einstellungen des sichtbaren Labels"
            yes = "Ja"
            no = "Nein"
            source = "Quelle"
            output = "Ausgabe"
            page = "Seite"
        }
    }
}

private final class NativeAILabelPDFRenderer {
    private static let width: CGFloat = 595.28
    private static let height: CGFloat = 841.89
    private static let margin: CGFloat = 48
    private static let footerLimit: CGFloat = 790

    private let context: CGContext
    private let locale: NativeAILabelLocale
    private let copy: NativeAILabelProtocolCopy
    private let regular = CTFontCreateWithName("HelveticaNeue" as CFString, 10, nil)
    private let bold = CTFontCreateWithName("HelveticaNeue-Bold" as CFString, 10, nil)
    private var top: CGFloat = 48
    private var pageNumber = 0
    private var pageOpen = false

    init(context: CGContext, locale: NativeAILabelLocale, copy: NativeAILabelProtocolCopy) {
        self.context = context
        self.locale = locale
        self.copy = copy
    }

    func start() { newPage(isContinuation: false) }

    func finish() {
        if pageOpen { endPage() }
    }

    func title(_ value: String) {
        drawLine(value, x: Self.margin, top: top, size: 21, bold: true, gray: 0)
        top += 34
        rule(gray: 0, thickness: 0.7)
        top += 18
    }

    func meta(_ label: String, _ value: String) {
        ensure(32)
        drawLine(label.uppercased(with: Locale(identifier: locale.rawValue)), x: Self.margin, top: top, size: 7.5, bold: true, gray: 0.45)
        top += 11
        paragraph(value, size: 8.8, leading: 12)
    }

    func section(_ value: String) {
        ensure(42)
        top += 6
        drawLine(value.uppercased(with: Locale(identifier: locale.rawValue)), x: Self.margin, top: top, size: 8.4, bold: true, gray: 0)
        top += 14
        rule(gray: 0.9, thickness: 0.4)
        top += 9
    }

    func paragraph(_ value: String, bold: Bool = false, size: CGFloat = 9.4, leading: CGFloat = 13.5) {
        for line in wrapped(value, size: size, bold: bold, maximumWidth: Self.width - Self.margin * 2) {
            ensure(leading)
            drawLine(line, x: Self.margin, top: top, size: size, bold: bold, gray: 0)
            top += leading
        }
        top += 4
    }

    func keyValue(_ label: String, _ value: String) {
        ensure(34)
        paragraph(label, bold: true, size: 8.5, leading: 12)
        paragraph(value, size: 9.2, leading: 13)
    }

    private func ensure(_ needed: CGFloat) {
        guard top + needed > Self.footerLimit else { return }
        endPage()
        newPage(isContinuation: true)
    }

    private func newPage(isContinuation: Bool) {
        context.beginPDFPage(nil)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: Self.width, height: Self.height))
        pageNumber += 1
        pageOpen = true
        top = Self.margin
        if isContinuation {
            drawLine(copy.continuation, x: Self.margin, top: top, size: 8.5, bold: false, gray: 0.45)
            top += 17
            rule(gray: 0.9, thickness: 0.4)
            top += 18
        }
    }

    private func endPage() {
        context.setStrokeColor(CGColor(gray: 0.9, alpha: 1))
        context.setLineWidth(0.4)
        context.move(to: CGPoint(x: Self.margin, y: 27))
        context.addLine(to: CGPoint(x: Self.width - Self.margin, y: 27))
        context.strokePath()
        drawLine("WITHOUT. - Selbsteinschätzung", x: Self.margin, top: Self.height - 19, size: 7.3, bold: false, gray: 0.45)
        let label = "\(copy.page) \(pageNumber)"
        let measured = textWidth(label, size: 7.3, bold: false)
        drawLine(label, x: Self.width - Self.margin - measured, top: Self.height - 19, size: 7.3, bold: false, gray: 0.45)
        context.endPDFPage()
        context.flush()
        pageOpen = false
    }

    private func rule(gray: CGFloat, thickness: CGFloat) {
        context.setStrokeColor(CGColor(gray: gray, alpha: 1))
        context.setLineWidth(thickness)
        context.move(to: CGPoint(x: Self.margin, y: Self.height - top))
        context.addLine(to: CGPoint(x: Self.width - Self.margin, y: Self.height - top))
        context.strokePath()
    }

    private func drawLine(
        _ value: String,
        x: CGFloat,
        top: CGFloat,
        size: CGFloat,
        bold: Bool,
        gray: CGFloat
    ) {
        let font = CTFontCreateCopyWithAttributes(bold ? self.bold : regular, size, nil, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: value,
            attributes: [
                NSAttributedString.Key(kCTFontAttributeName as String): font,
                NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: gray, alpha: 1),
            ]
        ))
        context.textMatrix = .identity
        context.textPosition = CGPoint(x: x, y: Self.height - top - size)
        CTLineDraw(line, context)
    }

    private func wrapped(_ value: String, size: CGFloat, bold: Bool, maximumWidth: CGFloat) -> [String] {
        var output: [String] = []
        for paragraph in value.replacingOccurrences(of: "\r", with: "").split(separator: "\n", omittingEmptySubsequences: false) {
            let words = paragraph.split(whereSeparator: \Character.isWhitespace).map(String.init)
            if words.isEmpty {
                output.append("")
                continue
            }
            var line = ""
            for word in words.flatMap({ splitWideWord($0, size: size, bold: bold, maximumWidth: maximumWidth) }) {
                let candidate = line.isEmpty ? word : "\(line) \(word)"
                if line.isEmpty || textWidth(candidate, size: size, bold: bold) <= maximumWidth {
                    line = candidate
                } else {
                    output.append(line)
                    line = word
                }
            }
            if !line.isEmpty { output.append(line) }
        }
        return output
    }

    private func splitWideWord(_ word: String, size: CGFloat, bold: Bool, maximumWidth: CGFloat) -> [String] {
        guard textWidth(word, size: size, bold: bold) > maximumWidth else { return [word] }
        var output: [String] = []
        var piece = ""
        for character in word {
            let candidate = piece + String(character)
            if !piece.isEmpty, textWidth(candidate, size: size, bold: bold) > maximumWidth {
                output.append(piece)
                piece = String(character)
            } else {
                piece = candidate
            }
        }
        if !piece.isEmpty { output.append(piece) }
        return output
    }

    private func textWidth(_ value: String, size: CGFloat, bold: Bool) -> CGFloat {
        let font = CTFontCreateCopyWithAttributes(bold ? self.bold : regular, size, nil, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: value,
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
    }
}

private extension String {
    func leftPadded(to count: Int) -> String {
        String(repeating: "0", count: max(0, count - self.count)) + self
    }
}

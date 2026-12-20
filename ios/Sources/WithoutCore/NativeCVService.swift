@preconcurrency import CoreGraphics
@preconcurrency import CoreText
import Foundation

public enum NativeCVLimits {
    public static let maximumNameCharacters = 200
    public static let maximumShortFieldCharacters = 300
    public static let maximumProfileCharacters = 12_000
    public static let maximumEntryFieldCharacters = 1_000
    public static let maximumEntryDescriptionCharacters = 8_000
    public static let maximumEntriesPerSection = 100
    public static let maximumListItems = 200
    public static let maximumListItemCharacters = 500
    public static let maximumTotalUTF8Bytes = 256_000
    public static let maximumPageCount = 40
    public static let maximumOutputBytes: UInt64 = 32 * 1_048_576
}

public enum NativeCVTemplate: String, CaseIterable, Sendable, Equatable {
    case clear
    case line
    case compact
}

public enum NativeCVLocale: String, Sendable, Equatable {
    case de
    case en
}

public enum NativeCVField: String, Sendable, Equatable {
    case name
    case professionalTitle
    case email
    case phone
    case location
    case website
    case profile
    case entryTitle
    case entryPlace
    case entryFrom
    case entryTo
    case entryDescription
    case skill
    case language
}

public enum NativeCVError: Error, LocalizedError, Equatable, Sendable {
    case missingName
    case tooManyEntries(section: String, maximum: Int)
    case tooManyListItems(section: String, maximum: Int)
    case fieldTooLong(field: NativeCVField, maximumCharacters: Int)
    case totalTextTooLarge(maximumUTF8Bytes: Int)
    case unsupportedCharacter(character: String, codePoint: String)
    case pageLimitExceeded(maximumPages: Int)
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case .missingName:
            "Enter your full name."
        case let .tooManyEntries(section, maximum):
            "The \(section) section supports up to \(maximum) entries."
        case let .tooManyListItems(section, maximum):
            "The \(section) section supports up to \(maximum) items."
        case let .fieldTooLong(field, maximumCharacters):
            "The \(field.rawValue) field exceeds the \(maximumCharacters)-character safety limit."
        case let .totalTextTooLarge(maximumUTF8Bytes):
            "The résumé text exceeds the local \(maximumUTF8Bytes)-byte safety limit."
        case let .unsupportedCharacter(character, codePoint):
            "The local PDF fonts cannot safely export \(String(reflecting: character)) (\(codePoint)). Remove or replace it."
        case let .pageLimitExceeded(maximumPages):
            "The résumé would exceed the local \(maximumPages)-page safety limit."
        case let .outputTooLarge(maximumBytes):
            "The résumé PDF exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .outputFailed:
            "The local résumé PDF could not be created."
        }
    }
}

public struct NativeCVTimelineEntry: Sendable, Equatable, Hashable {
    public var title: String
    public var place: String
    public var from: String
    public var to: String
    public var description: String

    public init(title: String, place: String, from: String, to: String, description: String) {
        self.title = title
        self.place = place
        self.from = from
        self.to = to
        self.description = description
    }
}

public struct NativeCVData: Sendable, Equatable {
    public var name: String
    public var professionalTitle: String
    public var email: String
    public var phone: String
    public var location: String
    public var website: String
    public var profile: String
    public var work: [NativeCVTimelineEntry]
    public var education: [NativeCVTimelineEntry]
    public var skills: [String]
    public var languages: [String]

    public init(
        name: String,
        professionalTitle: String = "",
        email: String = "",
        phone: String = "",
        location: String = "",
        website: String = "",
        profile: String = "",
        work: [NativeCVTimelineEntry] = [],
        education: [NativeCVTimelineEntry] = [],
        skills: [String] = [],
        languages: [String] = []
    ) {
        self.name = name
        self.professionalTitle = professionalTitle
        self.email = email
        self.phone = phone
        self.location = location
        self.website = website
        self.profile = profile
        self.work = work
        self.education = education
        self.skills = skills
        self.languages = languages
    }
}

public struct NativeCVArtifact: Sendable {
    public let url: URL
    public let filename: String
    public let byteCount: UInt64
    public let pageCount: Int
    public let template: NativeCVTemplate

    public init(url: URL, filename: String, byteCount: UInt64, pageCount: Int, template: NativeCVTemplate) {
        self.url = url
        self.filename = filename
        self.byteCount = byteCount
        self.pageCount = pageCount
        self.template = template
    }
}

public enum NativeCVService {
    public static func validate(_ input: NativeCVData) throws -> NativeCVData {
        var data = input
        data.name = clean(data.name)
        data.professionalTitle = clean(data.professionalTitle)
        data.email = clean(data.email)
        data.phone = clean(data.phone)
        data.location = clean(data.location)
        data.website = clean(data.website)
        data.profile = clean(data.profile, preservingNewlines: true)
        data.work = data.work.map(clean).filter(hasContent)
        data.education = data.education.map(clean).filter(hasContent)
        data.skills = data.skills.map { clean($0) }.filter { !$0.isEmpty }
        data.languages = data.languages.map { clean($0) }.filter { !$0.isEmpty }

        guard !data.name.isEmpty else { throw NativeCVError.missingName }
        try check(data.name, field: .name, maximum: NativeCVLimits.maximumNameCharacters)
        for (value, field) in [
            (data.professionalTitle, NativeCVField.professionalTitle),
            (data.email, .email), (data.phone, .phone), (data.location, .location),
            (data.website, .website),
        ] {
            try check(value, field: field, maximum: NativeCVLimits.maximumShortFieldCharacters)
        }
        try check(data.profile, field: .profile, maximum: NativeCVLimits.maximumProfileCharacters)
        try validate(entries: data.work, section: "work")
        try validate(entries: data.education, section: "education")
        try validate(items: data.skills, section: "skills", field: .skill)
        try validate(items: data.languages, section: "languages", field: .language)

        let allText = textValues(data)
        let byteCount = allText.reduce(0) { $0 + $1.utf8.count }
        guard byteCount <= NativeCVLimits.maximumTotalUTF8Bytes else {
            throw NativeCVError.totalTextTooLarge(maximumUTF8Bytes: NativeCVLimits.maximumTotalUTF8Bytes)
        }
        try validateCharacters(in: allText)
        return data
    }

    public static func filename(for name: String, locale: NativeCVLocale) -> String {
        let base = locale == .de ? "lebenslauf" : "resume"
        let latin = name.applyingTransform(.toLatin, reverse: false) ?? name
        var folded = latin.folding(options: [.diacriticInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        for (source, replacement) in [
            "ł": "l", "Ł": "L", "ø": "o", "Ø": "O", "đ": "d", "Đ": "D",
            "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "æ": "ae", "Æ": "Ae",
            "œ": "oe", "Œ": "Oe", "ß": "ss",
        ] {
            folded = folded.replacingOccurrences(of: source, with: replacement)
        }
        let allowed = CharacterSet.alphanumerics
        let slug = folded.lowercased().unicodeScalars.map { allowed.contains($0) ? String($0) : "-" }.joined()
            .replacingOccurrences(of: "-+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return "\(base)-\(String((slug.isEmpty ? "pdf" : slug).prefix(60))).pdf"
    }

    private static func validate(entries: [NativeCVTimelineEntry], section: String) throws {
        guard entries.count <= NativeCVLimits.maximumEntriesPerSection else {
            throw NativeCVError.tooManyEntries(section: section, maximum: NativeCVLimits.maximumEntriesPerSection)
        }
        for entry in entries {
            for (value, field) in [
                (entry.title, NativeCVField.entryTitle), (entry.place, .entryPlace),
                (entry.from, .entryFrom), (entry.to, .entryTo),
            ] {
                try check(value, field: field, maximum: NativeCVLimits.maximumEntryFieldCharacters)
            }
            try check(entry.description, field: .entryDescription, maximum: NativeCVLimits.maximumEntryDescriptionCharacters)
        }
    }

    private static func validate(items: [String], section: String, field: NativeCVField) throws {
        guard items.count <= NativeCVLimits.maximumListItems else {
            throw NativeCVError.tooManyListItems(section: section, maximum: NativeCVLimits.maximumListItems)
        }
        for item in items {
            try check(item, field: field, maximum: NativeCVLimits.maximumListItemCharacters)
        }
    }

    private static func check(_ value: String, field: NativeCVField, maximum: Int) throws {
        guard value.count <= maximum else {
            throw NativeCVError.fieldTooLong(field: field, maximumCharacters: maximum)
        }
    }

    private static func clean(_ entry: NativeCVTimelineEntry) -> NativeCVTimelineEntry {
        NativeCVTimelineEntry(
            title: clean(entry.title), place: clean(entry.place), from: clean(entry.from),
            to: clean(entry.to), description: clean(entry.description, preservingNewlines: true)
        )
    }

    private static func hasContent(_ entry: NativeCVTimelineEntry) -> Bool {
        ![entry.title, entry.place, entry.from, entry.to, entry.description].allSatisfy(\.isEmpty)
    }

    private static func clean(_ value: String, preservingNewlines: Bool = false) -> String {
        var result = value.precomposedStringWithCanonicalMapping
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "\t", with: " ")
        result.unicodeScalars.removeAll { scalar in
            let value = scalar.value
            return value == 0x7F || value < 0x20 && value != 0x0A
        }
        if !preservingNewlines { result = result.replacingOccurrences(of: "\n", with: " ") }
        return result.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func textValues(_ data: NativeCVData) -> [String] {
        [data.name, data.professionalTitle, data.email, data.phone, data.location, data.website, data.profile]
            + (data.work + data.education).flatMap { [$0.title, $0.place, $0.from, $0.to, $0.description] }
            + data.skills + data.languages
    }

    private static func validateCharacters(in values: [String]) throws {
        let base = CVFonts.regular(size: 10)
        var checked = Set<Character>()
        for value in values {
            for character in value where !character.unicodeScalars.allSatisfy({ CharacterSet.whitespacesAndNewlines.contains($0) }) {
                guard checked.insert(character).inserted else { continue }
                if character.unicodeScalars.contains(where: { $0.properties.isEmojiPresentation || $0.properties.generalCategory == .privateUse }) {
                    try unsupported(character)
                }
                let text = String(character) as CFString
                let fallback = CTFontCreateForString(base, text, CFRange(location: 0, length: CFStringGetLength(text)))
                let utf16 = Array(String(character).utf16)
                var glyphs = Array(repeating: CGGlyph(), count: utf16.count)
                guard CTFontGetGlyphsForCharacters(fallback, utf16, &glyphs, utf16.count), glyphs.allSatisfy({ $0 != 0 }) else {
                    try unsupported(character)
                }
            }
        }
    }

    private static func unsupported(_ character: Character) throws -> Never {
        let points = character.unicodeScalars.map { "U+" + String($0.value, radix: 16, uppercase: true).leftPadded(to: 4) }.joined(separator: " ")
        throw NativeCVError.unsupportedCharacter(character: String(character), codePoint: points)
    }
}

public enum NativeCVProcessor {
    public static func generate(
        _ input: NativeCVData,
        template: NativeCVTemplate,
        locale: NativeCVLocale
    ) async throws -> NativeCVArtifact {
        try Task.checkCancellation()
        return try await Task.detached(priority: .userInitiated) {
            try Task.checkCancellation()
            let data = try NativeCVService.validate(input)
            try Task.checkCancellation()
            let pages = try CVLayout(data: data, template: template, locale: locale).makePages()
            try Task.checkCancellation()
            let directory = TemporaryFiles.directory()
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let session = directory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            let filename = NativeCVService.filename(for: data.name, locale: locale)
            let output = session.appendingPathComponent(TemporaryFiles.safeFilename(filename))
            do {
                try FileManager.default.createDirectory(at: session, withIntermediateDirectories: true)
                #if os(iOS)
                try FileManager.default.setAttributes(
                    [.protectionKey: FileProtectionType.complete],
                    ofItemAtPath: session.path
                )
                #endif
                try render(pages, to: output, data: data, template: template, locale: locale)
                try Task.checkCancellation()
                #if os(iOS)
                try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: output.path)
                #endif
                let values = try output.resourceValues(forKeys: [.fileSizeKey])
                let size = UInt64(values.fileSize ?? 0)
                guard size > 0 else { throw NativeCVError.outputFailed }
                guard size <= NativeCVLimits.maximumOutputBytes else {
                    throw NativeCVError.outputTooLarge(maximumBytes: NativeCVLimits.maximumOutputBytes)
                }
                return NativeCVArtifact(url: output, filename: filename, byteCount: size, pageCount: pages.count, template: template)
            } catch {
                try? FileManager.default.removeItem(at: session)
                throw error
            }
        }.value
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    private static func render(
        _ pages: [[CVOperation]],
        to output: URL,
        data: NativeCVData,
        template: NativeCVTemplate,
        locale: NativeCVLocale
    ) throws {
        var mediaBox = CGRect(x: 0, y: 0, width: CVLayout.pageWidth, height: CVLayout.pageHeight)
        let title = (locale == .de ? "Lebenslauf" : "Résumé") + " — " + data.name
        let metadata: [String: Any] = [
            kCGPDFContextTitle as String: title,
            kCGPDFContextAuthor as String: data.name,
            kCGPDFContextSubject as String: locale == .de ? "Lokal erstellter Lebenslauf" : "Résumé created locally",
            kCGPDFContextCreator as String: "WITHOUT.",
        ]
        guard let consumer = CGDataConsumer(url: output as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: &mediaBox, metadata as CFDictionary) else {
            throw NativeCVError.outputFailed
        }
        for (pageIndex, operations) in pages.enumerated() {
            try Task.checkCancellation()
            context.beginPDFPage(nil)
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(mediaBox)
            for operation in operations { operation.draw(in: context) }
            CVOperation.footer(page: pageIndex + 1, total: pages.count, template: template, locale: locale).forEach { $0.draw(in: context) }
            context.endPDFPage()
        }
        context.closePDF()
    }
}

private enum CVFontWeight { case regular, bold }
private enum CVAlignment { case left, center, right }

private enum CVOperation {
    case text(String, x: CGFloat, top: CGFloat, width: CGFloat, size: CGFloat, weight: CVFontWeight, gray: CGFloat, alignment: CVAlignment)
    case line(x1: CGFloat, x2: CGFloat, top: CGFloat, thickness: CGFloat, gray: CGFloat)
    case rectangle(x: CGFloat, top: CGFloat, width: CGFloat, height: CGFloat, gray: CGFloat)

    func draw(in context: CGContext) {
        switch self {
        case let .text(value, x, top, width, size, weight, gray, alignment):
            let font = weight == .bold ? CVFonts.bold(size: size) : CVFonts.regular(size: size)
            let line = CTLineCreateWithAttributedString(CVText.attributed(value, font: font, gray: gray))
            let measured = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
            let originX: CGFloat = switch alignment {
            case .left: x
            case .center: x + max(0, (width - measured) / 2)
            case .right: x + max(0, width - measured)
            }
            context.textMatrix = .identity
            context.textPosition = CGPoint(x: originX, y: CVLayout.pageHeight - top - size)
            CTLineDraw(line, context)
        case let .line(x1, x2, top, thickness, gray):
            context.setStrokeColor(CGColor(gray: gray, alpha: 1))
            context.setLineWidth(thickness)
            context.move(to: CGPoint(x: x1, y: CVLayout.pageHeight - top))
            context.addLine(to: CGPoint(x: x2, y: CVLayout.pageHeight - top))
            context.strokePath()
        case let .rectangle(x, top, width, height, gray):
            context.setFillColor(CGColor(gray: gray, alpha: 1))
            context.fill(CGRect(x: x, y: CVLayout.pageHeight - top - height, width: width, height: height))
        }
    }

    static func footer(page: Int, total: Int, template: NativeCVTemplate, locale: NativeCVLocale) -> [CVOperation] {
        let style = CVStyle(template)
        let label = "\(locale == .de ? "Seite" : "Page") \(page) / \(total)"
        return [
            .line(x1: style.margin, x2: CVLayout.pageWidth - style.margin, top: CVLayout.pageHeight - 25, thickness: 0.4, gray: 0.45),
            .text(label, x: style.margin, top: CVLayout.pageHeight - 21, width: CVLayout.pageWidth - 2 * style.margin, size: 7.5, weight: .regular, gray: 0.45, alignment: .right),
        ]
    }
}

private struct CVStyle {
    let margin: CGFloat
    let bodySize: CGFloat
    let leading: CGFloat
    let nameSize: CGFloat
    let itemGap: CGFloat
    let centeredHeader: Bool

    init(_ template: NativeCVTemplate) {
        switch template {
        case .clear:
            (margin, bodySize, leading, nameSize, itemGap, centeredHeader) = (48, 9.6, 14, 27, 12, false)
        case .line:
            (margin, bodySize, leading, nameSize, itemGap, centeredHeader) = (50, 9.4, 13.6, 25, 11, true)
        case .compact:
            (margin, bodySize, leading, nameSize, itemGap, centeredHeader) = (40, 9, 12.4, 23, 8, false)
        }
    }
}

private final class CVLayout {
    static let pageWidth: CGFloat = 595.28
    static let pageHeight: CGFloat = 841.89

    private let data: NativeCVData
    private let template: NativeCVTemplate
    private let locale: NativeCVLocale
    private let style: CVStyle
    private var pages: [[CVOperation]] = [[]]
    private var top: CGFloat

    init(data: NativeCVData, template: NativeCVTemplate, locale: NativeCVLocale) {
        self.data = data
        self.template = template
        self.locale = locale
        self.style = CVStyle(template)
        self.top = CVStyle(template).margin
    }

    func makePages() throws -> [[CVOperation]] {
        try header()
        if !data.profile.isEmpty { try section(label(.profile)); try paragraph(data.profile) }
        if !data.work.isEmpty {
            try section(label(.work))
            for entry in data.work { try timeline(entry) }
        }
        if !data.education.isEmpty {
            try section(label(.education))
            for entry in data.education { try timeline(entry) }
        }
        if !data.skills.isEmpty { try section(label(.skills)); try paragraph(data.skills.joined(separator: "  ·  ")) }
        if !data.languages.isEmpty { try section(label(.languages)); try paragraph(data.languages.joined(separator: "  ·  ")) }
        return pages
    }

    private var width: CGFloat { Self.pageWidth - style.margin * 2 }
    private var limit: CGFloat { Self.pageHeight - style.margin - 34 }

    private func header() throws {
        let headerOffset: CGFloat = template == .compact ? 13 : 0
        let headerWidth = width - headerOffset
        let nameSize = CVText.fit(data.name, weight: .bold, preferred: style.nameSize, minimum: 16, width: headerWidth)
        let nameLines = CVText.wrap(data.name, weight: .bold, size: nameSize, width: headerWidth)
        if template == .compact {
            pages[0].append(.rectangle(x: style.margin, top: top, width: 4, height: CGFloat(nameLines.count) * (nameSize + 3) + 18, gray: 0))
        }
        for line in nameLines {
            pages[0].append(.text(line, x: style.margin + headerOffset, top: top, width: headerWidth, size: nameSize, weight: .bold, gray: 0, alignment: style.centeredHeader ? .center : .left))
            top += nameSize + 3
        }
        top += 4
        if !data.professionalTitle.isEmpty {
            for line in CVText.wrap(data.professionalTitle, weight: .regular, size: 11, width: headerWidth) {
                pages[0].append(.text(line, x: style.margin + headerOffset, top: top, width: headerWidth, size: 11, weight: .regular, gray: 0.45, alignment: style.centeredHeader ? .center : .left))
                top += 15
            }
            top += 2
        }
        let contact = [data.location, data.phone, data.email, data.website].filter { !$0.isEmpty }.joined(separator: "  |  ")
        if !contact.isEmpty {
            for line in CVText.wrap(contact, weight: .regular, size: 8.8, width: headerWidth) {
                pages[0].append(.text(line, x: style.margin + headerOffset, top: top, width: headerWidth, size: 8.8, weight: .regular, gray: 0.45, alignment: style.centeredHeader ? .center : .left))
                top += 12
            }
        }
        top += template == .compact ? 5 : 10
        pages[0].append(.line(x1: style.margin, x2: Self.pageWidth - style.margin, top: top, thickness: 1, gray: 0))
        top += 17
    }

    private func section(_ title: String) throws {
        try ensure(58)
        let upper = title.uppercased(with: Locale(identifier: locale.rawValue))
        switch template {
        case .line:
            pages[pages.count - 1].append(.rectangle(x: style.margin, top: top, width: width, height: 18, gray: 0))
            pages[pages.count - 1].append(.text(upper, x: style.margin + 8, top: top + 4, width: width - 16, size: 8.7, weight: .bold, gray: 1, alignment: .left))
            top += 27
        case .compact:
            pages[pages.count - 1].append(.rectangle(x: style.margin, top: top, width: 3, height: 14, gray: 0))
            pages[pages.count - 1].append(.text(upper, x: style.margin + 10, top: top, width: width - 10, size: 9.2, weight: .bold, gray: 0, alignment: .left))
            top += 21
        case .clear:
            let titleWidth = CVText.measure(upper, weight: .bold, size: 9.2)
            pages[pages.count - 1].append(.text(upper, x: style.margin, top: top, width: width, size: 9.2, weight: .bold, gray: 0, alignment: .left))
            pages[pages.count - 1].append(.line(x1: style.margin + min(titleWidth + 10, width), x2: Self.pageWidth - style.margin, top: top + 5, thickness: 0.6, gray: 0))
            top += 22
        }
    }

    private func paragraph(_ value: String) throws {
        for line in CVText.wrap(value, weight: .regular, size: style.bodySize, width: width) {
            try ensure(style.leading)
            appendText(line, x: style.margin, width: width, size: style.bodySize, weight: .regular, gray: 0)
            top += style.leading
        }
        top += style.itemGap
    }

    private func timeline(_ entry: NativeCVTimelineEntry) throws {
        try ensure(52)
        let period = [entry.from, entry.to].filter { !$0.isEmpty }.joined(separator: " – ")
        let periodWidth = period.isEmpty ? 0 : width * 0.34
        let periodSize = CVText.fit(period, weight: .regular, preferred: 8.4, minimum: 6.8, width: max(periodWidth, width))
        let periodLines = period.isEmpty ? [] : CVText.wrap(period, weight: .regular, size: periodSize, width: periodWidth)
        let heading = entry.title.isEmpty ? entry.place : entry.title
        let titleWidth = width - (periodLines.isEmpty ? 0 : periodWidth + 14)
        let titleLines = CVText.wrap(heading, weight: .bold, size: style.bodySize + 0.4, width: titleWidth)
        for index in 0..<max(titleLines.count, periodLines.count) {
            try ensure(style.leading)
            if index < titleLines.count {
                appendText(titleLines[index], x: style.margin, width: titleWidth, size: style.bodySize + 0.4, weight: .bold, gray: 0)
            }
            if index < periodLines.count {
                appendText(periodLines[index], x: style.margin + width - periodWidth, width: periodWidth, size: periodSize, weight: .regular, gray: 0.45, alignment: .right)
            }
            top += style.leading
        }
        if !entry.title.isEmpty, !entry.place.isEmpty, entry.title != entry.place {
            for line in CVText.wrap(entry.place, weight: .regular, size: style.bodySize, width: width) {
                try ensure(style.leading)
                appendText(line, x: style.margin, width: width, size: style.bodySize, weight: .regular, gray: 0.45)
                top += style.leading
            }
        }
        if !entry.description.isEmpty {
            top += 2
            for line in CVText.wrap(entry.description, weight: .regular, size: style.bodySize, width: width) {
                try ensure(style.leading)
                appendText(line, x: style.margin, width: width, size: style.bodySize, weight: .regular, gray: 0)
                top += style.leading
            }
        }
        top += style.itemGap
    }

    private func appendText(_ value: String, x: CGFloat, width: CGFloat, size: CGFloat, weight: CVFontWeight, gray: CGFloat, alignment: CVAlignment = .left) {
        pages[pages.count - 1].append(.text(value, x: x, top: top, width: width, size: size, weight: weight, gray: gray, alignment: alignment))
    }

    private func ensure(_ height: CGFloat) throws {
        guard top + height > limit else { return }
        try Task.checkCancellation()
        guard pages.count < NativeCVLimits.maximumPageCount else {
            throw NativeCVError.pageLimitExceeded(maximumPages: NativeCVLimits.maximumPageCount)
        }
        pages.append([])
        top = style.margin
        appendText(label(.continuation), x: style.margin, width: width, size: 8.5, weight: .regular, gray: 0.45)
        top += 16
        pages[pages.count - 1].append(.line(x1: style.margin, x2: Self.pageWidth - style.margin, top: top, thickness: 0.6, gray: 0.45))
        top += 20
    }

    private enum Label { case profile, work, education, skills, languages, continuation }
    private func label(_ label: Label) -> String {
        switch (locale, label) {
        case (.de, .profile): "Kurzprofil"
        case (.de, .work): "Berufserfahrung"
        case (.de, .education): "Ausbildung"
        case (.de, .skills): "Kenntnisse"
        case (.de, .languages): "Sprachen"
        case (.de, .continuation): "Fortsetzung"
        case (.en, .profile): "Profile"
        case (.en, .work): "Experience"
        case (.en, .education): "Education"
        case (.en, .skills): "Skills"
        case (.en, .languages): "Languages"
        case (.en, .continuation): "continued"
        }
    }
}

private enum CVFonts {
    static func regular(size: CGFloat) -> CTFont {
        CTFontCreateUIFontForLanguage(.system, size, nil) ?? CTFontCreateWithName("Helvetica" as CFString, size, nil)
    }

    static func bold(size: CGFloat) -> CTFont {
        CTFontCreateUIFontForLanguage(.emphasizedSystem, size, nil) ?? CTFontCreateWithName("Helvetica-Bold" as CFString, size, nil)
    }
}

private enum CVText {
    static func attributed(_ value: String, font: CTFont, gray: CGFloat = 0) -> CFAttributedString {
        NSAttributedString(string: value, attributes: [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: gray, alpha: 1),
        ])
    }

    static func measure(_ value: String, weight: CVFontWeight, size: CGFloat) -> CGFloat {
        let font = weight == .bold ? CVFonts.bold(size: size) : CVFonts.regular(size: size)
        return CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(attributed(value, font: font)), nil, nil, nil))
    }

    static func fit(_ value: String, weight: CVFontWeight, preferred: CGFloat, minimum: CGFloat, width: CGFloat) -> CGFloat {
        let measured = measure(value, weight: weight, size: preferred)
        guard measured > 0 else { return preferred }
        return max(minimum, min(preferred, preferred * width / measured))
    }

    static func wrap(_ value: String, weight: CVFontWeight, size: CGFloat, width: CGFloat) -> [String] {
        let font = weight == .bold ? CVFonts.bold(size: size) : CVFonts.regular(size: size)
        var output: [String] = []
        for paragraph in value.split(separator: "\n", omittingEmptySubsequences: false) {
            let source = String(paragraph).trimmingCharacters(in: .whitespaces)
            if source.isEmpty {
                if !output.isEmpty { output.append("") }
                continue
            }
            let attributed = NSAttributedString(attributedString: attributed(source, font: font))
            let typesetter = CTTypesetterCreateWithAttributedString(attributed)
            var location = 0
            while location < attributed.length {
                var count = CTTypesetterSuggestLineBreak(typesetter, location, Double(width))
                if count <= 0 { count = min(1, attributed.length - location) }
                var line = attributed.attributedSubstring(from: NSRange(location: location, length: count)).string
                    .trimmingCharacters(in: .whitespaces)
                if line.isEmpty { line = attributed.attributedSubstring(from: NSRange(location: location, length: count)).string }
                output.append(line)
                location += count
                while location < attributed.length, (attributed.string as NSString).character(at: location) == 0x20 { location += 1 }
            }
        }
        return output
    }
}

private extension String {
    func leftPadded(to length: Int) -> String {
        count >= length ? self : String(repeating: "0", count: length - count) + self
    }
}

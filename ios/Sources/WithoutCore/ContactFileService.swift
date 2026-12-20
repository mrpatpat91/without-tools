import Foundation

public struct CalendarEventInput: Sendable, Equatable {
    public var title: String
    public var location: String
    public var notes: String
    public var start: Date
    public var end: Date
    public var allDay: Bool
    public var timeZoneIdentifier: String

    public init(
        title: String,
        location: String = "",
        notes: String = "",
        start: Date,
        end: Date,
        allDay: Bool = false,
        timeZoneIdentifier: String = TimeZone.current.identifier
    ) {
        self.title = title
        self.location = location
        self.notes = notes
        self.start = start
        self.end = end
        self.allDay = allDay
        self.timeZoneIdentifier = timeZoneIdentifier
    }
}

public struct ContactCardInput: Sendable, Equatable {
    public var givenName: String
    public var familyName: String
    public var organization: String
    public var email: String
    public var phone: String
    public var website: String
    public var notes: String

    public init(
        givenName: String = "",
        familyName: String = "",
        organization: String = "",
        email: String = "",
        phone: String = "",
        website: String = "",
        notes: String = ""
    ) {
        self.givenName = givenName
        self.familyName = familyName
        self.organization = organization
        self.email = email
        self.phone = phone
        self.website = website
        self.notes = notes
    }
}

public enum ContactFileError: Error, LocalizedError, Equatable {
    case missingTitle
    case invalidDateRange
    case invalidTimeZone
    case missingContactName
    case fieldTooLong

    public var errorDescription: String? {
        switch self {
        case .missingTitle: "Enter an event title."
        case .invalidDateRange: "The event must end after it starts."
        case .invalidTimeZone: "Choose a valid time zone."
        case .missingContactName: "Enter at least a name or organization."
        case .fieldTooLong: "One of the fields exceeds the 4,096-character safety limit."
        }
    }
}

public enum ContactFileService {
    public static let maximumFieldLength = 4_096

    public static func calendarFile(
        _ input: CalendarEventInput,
        identifier: UUID = UUID(),
        timestamp: Date = Date()
    ) throws -> Data {
        try validate([input.title, input.location, input.notes, input.timeZoneIdentifier])
        guard !input.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw ContactFileError.missingTitle
        }
        guard input.end > input.start else { throw ContactFileError.invalidDateRange }
        guard let timeZone = TimeZone(identifier: input.timeZoneIdentifier) else {
            throw ContactFileError.invalidTimeZone
        }

        let start: String
        let end: String
        let dateParameters: String
        if input.allDay {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = timeZone
            let startDay = calendar.startOfDay(for: input.start)
            var endDay = calendar.startOfDay(for: input.end)
            if endDay <= startDay {
                guard let nextDay = calendar.date(byAdding: .day, value: 1, to: startDay) else {
                    throw ContactFileError.invalidDateRange
                }
                endDay = nextDay
            }
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.calendar = Calendar(identifier: .gregorian)
            formatter.timeZone = timeZone
            formatter.dateFormat = "yyyyMMdd"
            start = formatter.string(from: startDay)
            end = formatter.string(from: endDay)
            dateParameters = ";VALUE=DATE"
        } else {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.calendar = Calendar(identifier: .gregorian)
            formatter.timeZone = timeZone
            formatter.dateFormat = "yyyyMMdd'T'HHmmss"
            start = formatter.string(from: input.start)
            end = formatter.string(from: input.end)
            dateParameters = ";TZID=\(escapeParameter(timeZone.identifier))"
        }

        let stampFormatter = DateFormatter()
        stampFormatter.locale = Locale(identifier: "en_US_POSIX")
        stampFormatter.calendar = Calendar(identifier: .gregorian)
        stampFormatter.timeZone = TimeZone(secondsFromGMT: 0)
        stampFormatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"

        var lines = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//WITHOUT.//Local Event//EN",
            "CALSCALE:GREGORIAN",
            "BEGIN:VEVENT",
            "UID:\(identifier.uuidString.lowercased())@without.local",
            "DTSTAMP:\(stampFormatter.string(from: timestamp))",
            "DTSTART\(dateParameters):\(start)",
            "DTEND\(dateParameters):\(end)",
            "SUMMARY:\(escapeText(input.title))",
        ]
        if !input.location.isEmpty { lines.append("LOCATION:\(escapeText(input.location))") }
        if !input.notes.isEmpty { lines.append("DESCRIPTION:\(escapeText(input.notes))") }
        lines.append(contentsOf: ["END:VEVENT", "END:VCALENDAR"])
        return Data((lines.map(foldLine).joined(separator: "\r\n") + "\r\n").utf8)
    }

    public static func contactFile(_ input: ContactCardInput) throws -> Data {
        let fields = [
            input.givenName, input.familyName, input.organization, input.email,
            input.phone, input.website, input.notes,
        ]
        try validate(fields)
        guard fields.prefix(3).contains(where: { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else {
            throw ContactFileError.missingContactName
        }
        let fullName = [input.givenName, input.familyName]
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        var lines = [
            "BEGIN:VCARD",
            "VERSION:3.0",
            "N:\(escapeText(input.familyName));\(escapeText(input.givenName));;;",
            "FN:\(escapeText(fullName.isEmpty ? input.organization : fullName))",
        ]
        if !input.organization.isEmpty { lines.append("ORG:\(escapeText(input.organization))") }
        if !input.email.isEmpty { lines.append("EMAIL;TYPE=INTERNET:\(escapeText(input.email))") }
        if !input.phone.isEmpty { lines.append("TEL;TYPE=CELL:\(escapeText(input.phone))") }
        if !input.website.isEmpty { lines.append("URL:\(escapeText(input.website))") }
        if !input.notes.isEmpty { lines.append("NOTE:\(escapeText(input.notes))") }
        lines.append("END:VCARD")
        return Data((lines.map(foldLine).joined(separator: "\r\n") + "\r\n").utf8)
    }

    private static func validate(_ values: [String]) throws {
        guard values.allSatisfy({ $0.count <= maximumFieldLength }) else {
            throw ContactFileError.fieldTooLong
        }
    }

    private static func escapeText(_ value: String) -> String {
        value
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: ";", with: "\\;")
            .replacingOccurrences(of: ",", with: "\\,")
            .replacingOccurrences(of: "\r\n", with: "\\n")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: "\r", with: "\\n")
    }

    private static func escapeParameter(_ value: String) -> String {
        value.replacingOccurrences(of: "\"", with: "")
    }

    private static func foldLine(_ line: String) -> String {
        let bytes = Array(line.utf8)
        guard bytes.count > 75 else { return line }
        var chunks = [String]()
        var cursor = 0
        var first = true
        while cursor < bytes.count {
            var end = min(bytes.count, cursor + (first ? 75 : 74))
            while end > cursor, String(bytes: bytes[cursor..<end], encoding: .utf8) == nil {
                end -= 1
            }
            guard end > cursor else { return line }
            let chunk = String(decoding: bytes[cursor..<end], as: UTF8.self)
            chunks.append(first ? chunk : " " + chunk)
            first = false
            cursor = end
        }
        return chunks.joined(separator: "\r\n")
    }
}

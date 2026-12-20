import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum CommonIntentUnit: String, AppEnum {
    case millimeters, centimeters, meters, kilometers, inches, feet, miles
    case grams, kilograms, ounces, pounds
    case celsius, fahrenheit, kelvin
    case liters, gallons
    case kilometersPerHour, milesPerHour
    case bytes, megabytes, gigabytes

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Unit")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .millimeters: "Millimetres (mm)",
        .centimeters: "Centimetres (cm)",
        .meters: "Metres (m)",
        .kilometers: "Kilometres (km)",
        .inches: "Inches (in)",
        .feet: "Feet (ft)",
        .miles: "Miles (mi)",
        .grams: "Grams (g)",
        .kilograms: "Kilograms (kg)",
        .ounces: "Ounces (oz)",
        .pounds: "Pounds (lb)",
        .celsius: "Celsius (°C)",
        .fahrenheit: "Fahrenheit (°F)",
        .kelvin: "Kelvin (K)",
        .liters: "Litres (l)",
        .gallons: "US gallons (gal)",
        .kilometersPerHour: "Kilometres per hour (km/h)",
        .milesPerHour: "Miles per hour (mph)",
        .bytes: "Bytes (B)",
        .megabytes: "Megabytes (MB)",
        .gigabytes: "Gigabytes (GB)",
    ]

    fileprivate var coreValue: ConvertibleUnit {
        switch self {
        case .millimeters: .millimeters
        case .centimeters: .centimeters
        case .meters: .meters
        case .kilometers: .kilometers
        case .inches: .inches
        case .feet: .feet
        case .miles: .miles
        case .grams: .grams
        case .kilograms: .kilograms
        case .ounces: .ounces
        case .pounds: .pounds
        case .celsius: .celsius
        case .fahrenheit: .fahrenheit
        case .kelvin: .kelvin
        case .liters: .liters
        case .gallons: .gallons
        case .kilometersPerHour: .kilometersPerHour
        case .milesPerHour: .milesPerHour
        case .bytes: .bytes
        case .megabytes: .megabytes
        case .gigabytes: .gigabytes
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct GenerateTextQRCodeIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create QR code"
    public static let description = IntentDescription("Create a QR code PNG locally from text or a link.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Text")
    public var text: String

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            let data = try QRCodeService.png(payload: text)
            let url = try TemporaryFiles.write(data, filename: "without-qr.png")
            var file = IntentFile(fileURL: url, filename: "without-qr.png", type: .png)
            file.removedOnCompletion = true
            return .result(value: file, dialog: "The QR code PNG is ready.")
        } catch {
            throw EverydayIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ConvertUnitIntent: AppIntent {
    public static let title: LocalizedStringResource = "Convert unit"
    public static let description = IntentDescription("Convert a value between compatible common units locally.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Value")
    public var value: Double

    @Parameter(title: "From unit")
    public var sourceUnit: CommonIntentUnit

    @Parameter(title: "To unit")
    public var destinationUnit: CommonIntentUnit

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<Double> & ProvidesDialog {
        do {
            let converted = try UnitTimeService.convert(
                value,
                from: sourceUnit.coreValue,
                to: destinationUnit.coreValue
            )
            let dialog = IntentDialog(
                stringLiteral: "\(value) \(sourceUnit.coreValue.symbol) equals \(converted) \(destinationUnit.coreValue.symbol)."
            )
            return .result(value: converted, dialog: dialog)
        } catch {
            throw EverydayIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CreateCalendarEventFileIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create calendar event file"
    public static let description = IntentDescription("Create a standard ICS calendar event file locally.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Title")
    public var eventTitle: String

    @Parameter(title: "Start")
    public var start: Date

    @Parameter(title: "End")
    public var end: Date

    @Parameter(title: "Location")
    public var location: String?

    @Parameter(title: "Notes")
    public var notes: String?

    @Parameter(title: "All day", default: false)
    public var allDay: Bool

    @Parameter(title: "Time zone identifier")
    public var timeZoneIdentifier: String?

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            let data = try ContactFileService.calendarFile(
                CalendarEventInput(
                    title: eventTitle,
                    location: location ?? "",
                    notes: notes ?? "",
                    start: start,
                    end: end,
                    allDay: allDay,
                    timeZoneIdentifier: timeZoneIdentifier ?? TimeZone.current.identifier
                )
            )
            let url = try TemporaryFiles.write(data, filename: "without-event.ics")
            var file = IntentFile(fileURL: url, filename: "without-event.ics", type: .data)
            file.removedOnCompletion = true
            return .result(value: file, dialog: "The calendar event file is ready.")
        } catch {
            throw EverydayIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct CreateContactFileIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create contact file"
    public static let description = IntentDescription("Create a standard vCard contact file locally.")
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Given name")
    public var givenName: String?

    @Parameter(title: "Family name")
    public var familyName: String?

    @Parameter(title: "Organization")
    public var organization: String?

    @Parameter(title: "Email")
    public var email: String?

    @Parameter(title: "Phone")
    public var phone: String?

    @Parameter(title: "Website")
    public var website: String?

    @Parameter(title: "Notes")
    public var notes: String?

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            let data = try ContactFileService.contactFile(
                ContactCardInput(
                    givenName: givenName ?? "",
                    familyName: familyName ?? "",
                    organization: organization ?? "",
                    email: email ?? "",
                    phone: phone ?? "",
                    website: website ?? "",
                    notes: notes ?? ""
                )
            )
            let url = try TemporaryFiles.write(data, filename: "without-contact.vcf")
            var file = IntentFile(fileURL: url, filename: "without-contact.vcf", type: .data)
            file.removedOnCompletion = true
            return .result(value: file, dialog: "The contact file is ready.")
        } catch {
            throw EverydayIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum EverydayIntentError: Error, LocalizedError {
    case invalidInput
    case incompatibleUnits
    case processingFailed

    static func map(_ error: Error) -> EverydayIntentError {
        switch error {
        case QRCodeError.emptyPayload, QRCodeError.payloadTooLong, QRCodeError.invalidWiFiName,
             ContactFileError.missingTitle, ContactFileError.invalidDateRange,
             ContactFileError.invalidTimeZone, ContactFileError.missingContactName,
             ContactFileError.fieldTooLong:
            .invalidInput
        case UnitTimeError.incompatibleUnits:
            .incompatibleUnits
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput: String(localized: "Check the entered values and try again.")
        case .incompatibleUnits: String(localized: "Choose two compatible units.")
        case .processingFailed: String(localized: "The local operation could not be completed.")
        }
    }
}

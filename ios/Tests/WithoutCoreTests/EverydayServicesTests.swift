import Foundation
import ImageIO
import Testing
@testable import WithoutCore

struct EverydayServicesTests {
    @Test
    func convertsCompatibleUnitsAndRejectsMixedDimensions() throws {
        #expect(abs(try UnitTimeService.convert(1, from: .kilometers, to: .meters) - 1_000) < 0.000_001)
        #expect(abs(try UnitTimeService.convert(32, from: .fahrenheit, to: .celsius)) < 0.000_001)
        #expect(throws: UnitTimeError.incompatibleUnits) {
            try UnitTimeService.convert(1, from: .meters, to: .kilograms)
        }
    }

    @Test
    func convertsADateAcrossTimeZones() throws {
        let instant = Date(timeIntervalSince1970: 0)
        let value = try UnitTimeService.convertTime(
            instant,
            from: "UTC",
            to: "Europe/Berlin"
        )
        #expect(value.sourceText.contains("1970-01-01 00:00:00"))
        #expect(value.destinationText.contains("1970-01-01 01:00:00"))
    }

    @Test
    func createsBoundedQRCodePNGAndEscapesWiFi() throws {
        let payload = try QRCodeService.wifiPayload(
            networkName: "Lab;Guest",
            password: "a:b\\c",
            security: .wpa,
            hidden: true
        )
        #expect(payload == "WIFI:T:WPA;S:Lab\\;Guest;P:a\\:b\\\\c;H:true;;")
        let png = try QRCodeService.png(payload: payload)
        let source = CGImageSourceCreateWithData(png as CFData, nil)
        #expect(source != nil)
        let properties = source.flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [CFString: Any] }
        #expect((properties?[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0 > 300)
        #expect(throws: QRCodeError.payloadTooLong(maximumBytes: QRCodeService.maximumPayloadBytes)) {
            try QRCodeService.png(payload: String(repeating: "x", count: QRCodeService.maximumPayloadBytes + 1))
        }
    }

    @Test
    func createsEscapedCalendarAndContactFiles() throws {
        let event = try ContactFileService.calendarFile(
            CalendarEventInput(
                title: "Review, final",
                location: "Room; 2",
                notes: "First\nSecond",
                start: Date(timeIntervalSince1970: 0),
                end: Date(timeIntervalSince1970: 3_600),
                timeZoneIdentifier: "UTC"
            ),
            identifier: UUID(uuidString: "00000000-0000-0000-0000-000000000001")!
        )
        let eventText = String(decoding: event, as: UTF8.self)
        #expect(eventText.contains("SUMMARY:Review\\, final\r\n"))
        #expect(eventText.contains("LOCATION:Room\\; 2\r\n"))
        #expect(eventText.contains("DESCRIPTION:First\\nSecond\r\n"))
        #expect(!eventText.contains("\n") || eventText.contains("\r\n"))

        let card = try ContactFileService.contactFile(
            ContactCardInput(givenName: "Ada", familyName: "Lovelace", email: "ada@example.test")
        )
        let cardText = String(decoding: card, as: UTF8.self)
        #expect(cardText.contains("FN:Ada Lovelace\r\n"))
        #expect(cardText.contains("EMAIL;TYPE=INTERNET:ada@example.test\r\n"))
    }
}

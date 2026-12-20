import Foundation

public enum UnitDimension: String, CaseIterable, Sendable, Codable {
    case length
    case mass
    case temperature
    case volume
    case area
    case speed
    case pressure
    case energy
    case power
    case data
}

public enum ConvertibleUnit: String, CaseIterable, Sendable, Codable {
    case millimeters, centimeters, meters, kilometers, inches, feet, yards, miles
    case milligrams, grams, kilograms, ounces, pounds
    case celsius, fahrenheit, kelvin
    case milliliters, liters, teaspoons, tablespoons, cups, fluidOunces, gallons
    case squareMeters, squareKilometers, squareFeet, squareMiles, acres, hectares
    case metersPerSecond, kilometersPerHour, milesPerHour, knots
    case pascals, kilopascals, bars, psi, millimetersOfMercury
    case joules, kilojoules, calories, kilocalories, kilowattHours
    case watts, kilowatts, horsepower
    case bytes, kilobytes, megabytes, gigabytes, terabytes

    public var dimension: UnitDimension {
        switch self {
        case .millimeters, .centimeters, .meters, .kilometers, .inches, .feet, .yards, .miles: .length
        case .milligrams, .grams, .kilograms, .ounces, .pounds: .mass
        case .celsius, .fahrenheit, .kelvin: .temperature
        case .milliliters, .liters, .teaspoons, .tablespoons, .cups, .fluidOunces, .gallons: .volume
        case .squareMeters, .squareKilometers, .squareFeet, .squareMiles, .acres, .hectares: .area
        case .metersPerSecond, .kilometersPerHour, .milesPerHour, .knots: .speed
        case .pascals, .kilopascals, .bars, .psi, .millimetersOfMercury: .pressure
        case .joules, .kilojoules, .calories, .kilocalories, .kilowattHours: .energy
        case .watts, .kilowatts, .horsepower: .power
        case .bytes, .kilobytes, .megabytes, .gigabytes, .terabytes: .data
        }
    }

    public var symbol: String {
        switch self {
        case .millimeters: "mm"
        case .centimeters: "cm"
        case .meters: "m"
        case .kilometers: "km"
        case .inches: "in"
        case .feet: "ft"
        case .yards: "yd"
        case .miles: "mi"
        case .milligrams: "mg"
        case .grams: "g"
        case .kilograms: "kg"
        case .ounces: "oz"
        case .pounds: "lb"
        case .celsius: "°C"
        case .fahrenheit: "°F"
        case .kelvin: "K"
        case .milliliters: "ml"
        case .liters: "l"
        case .teaspoons: "tsp"
        case .tablespoons: "tbsp"
        case .cups: "cup"
        case .fluidOunces: "fl oz"
        case .gallons: "gal"
        case .squareMeters: "m²"
        case .squareKilometers: "km²"
        case .squareFeet: "ft²"
        case .squareMiles: "mi²"
        case .acres: "ac"
        case .hectares: "ha"
        case .metersPerSecond: "m/s"
        case .kilometersPerHour: "km/h"
        case .milesPerHour: "mph"
        case .knots: "kn"
        case .pascals: "Pa"
        case .kilopascals: "kPa"
        case .bars: "bar"
        case .psi: "psi"
        case .millimetersOfMercury: "mmHg"
        case .joules: "J"
        case .kilojoules: "kJ"
        case .calories: "cal"
        case .kilocalories: "kcal"
        case .kilowattHours: "kWh"
        case .watts: "W"
        case .kilowatts: "kW"
        case .horsepower: "hp"
        case .bytes: "B"
        case .kilobytes: "KB"
        case .megabytes: "MB"
        case .gigabytes: "GB"
        case .terabytes: "TB"
        }
    }

    fileprivate var converter: Dimension {
        switch self {
        case .millimeters: UnitLength.millimeters
        case .centimeters: UnitLength.centimeters
        case .meters: UnitLength.meters
        case .kilometers: UnitLength.kilometers
        case .inches: UnitLength.inches
        case .feet: UnitLength.feet
        case .yards: UnitLength.yards
        case .miles: UnitLength.miles
        case .milligrams: UnitMass.milligrams
        case .grams: UnitMass.grams
        case .kilograms: UnitMass.kilograms
        case .ounces: UnitMass.ounces
        case .pounds: UnitMass.pounds
        case .celsius: UnitTemperature.celsius
        case .fahrenheit: UnitTemperature.fahrenheit
        case .kelvin: UnitTemperature.kelvin
        case .milliliters: UnitVolume.milliliters
        case .liters: UnitVolume.liters
        case .teaspoons: UnitVolume.teaspoons
        case .tablespoons: UnitVolume.tablespoons
        case .cups: UnitVolume.cups
        case .fluidOunces: UnitVolume.fluidOunces
        case .gallons: UnitVolume.gallons
        case .squareMeters: UnitArea.squareMeters
        case .squareKilometers: UnitArea.squareKilometers
        case .squareFeet: UnitArea.squareFeet
        case .squareMiles: UnitArea.squareMiles
        case .acres: UnitArea.acres
        case .hectares: UnitArea.hectares
        case .metersPerSecond: UnitSpeed.metersPerSecond
        case .kilometersPerHour: UnitSpeed.kilometersPerHour
        case .milesPerHour: UnitSpeed.milesPerHour
        case .knots: UnitSpeed.knots
        case .pascals: UnitPressure.newtonsPerMetersSquared
        case .kilopascals: UnitPressure.kilopascals
        case .bars: UnitPressure.bars
        case .psi: UnitPressure.poundsForcePerSquareInch
        case .millimetersOfMercury: UnitPressure.millimetersOfMercury
        case .joules: UnitEnergy.joules
        case .kilojoules: UnitEnergy.kilojoules
        case .calories: UnitEnergy.calories
        case .kilocalories: UnitEnergy.kilocalories
        case .kilowattHours: UnitEnergy.kilowattHours
        case .watts: UnitPower.watts
        case .kilowatts: UnitPower.kilowatts
        case .horsepower: UnitPower.horsepower
        case .bytes: UnitInformationStorage.bytes
        case .kilobytes: UnitInformationStorage.kilobytes
        case .megabytes: UnitInformationStorage.megabytes
        case .gigabytes: UnitInformationStorage.gigabytes
        case .terabytes: UnitInformationStorage.terabytes
        }
    }
}

public enum UnitTimeError: Error, LocalizedError, Equatable {
    case nonFiniteValue
    case incompatibleUnits
    case unknownTimeZone
    case invalidLocalTime

    public var errorDescription: String? {
        switch self {
        case .nonFiniteValue: "Enter a finite number."
        case .incompatibleUnits: "Choose two units from the same category."
        case .unknownTimeZone: "Choose valid time zones."
        case .invalidLocalTime: "This local time does not exist in the selected source time zone."
        }
    }
}

public struct TimeZoneConversion: Sendable, Equatable {
    public let instant: Date
    public let sourceIdentifier: String
    public let destinationIdentifier: String
    public let sourceText: String
    public let destinationText: String
}

public enum UnitTimeService {
    public static func units(in dimension: UnitDimension) -> [ConvertibleUnit] {
        ConvertibleUnit.allCases.filter { $0.dimension == dimension }
    }

    public static func convert(
        _ value: Double,
        from source: ConvertibleUnit,
        to destination: ConvertibleUnit
    ) throws -> Double {
        guard value.isFinite else { throw UnitTimeError.nonFiniteValue }
        guard source.dimension == destination.dimension else { throw UnitTimeError.incompatibleUnits }
        let base = source.converter.converter.baseUnitValue(fromValue: value)
        let result = destination.converter.converter.value(fromBaseUnitValue: base)
        guard result.isFinite else { throw UnitTimeError.nonFiniteValue }
        return result
    }

    public static func convertTime(
        _ date: Date,
        from sourceIdentifier: String,
        to destinationIdentifier: String,
        locale: Locale = Locale(identifier: "en_US_POSIX")
    ) throws -> TimeZoneConversion {
        guard let source = TimeZone(identifier: sourceIdentifier),
              let destination = TimeZone(identifier: destinationIdentifier) else {
            throw UnitTimeError.unknownTimeZone
        }
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss zzz"
        formatter.timeZone = source
        let sourceText = formatter.string(from: date)
        formatter.timeZone = destination
        return TimeZoneConversion(
            instant: date,
            sourceIdentifier: sourceIdentifier,
            destinationIdentifier: destinationIdentifier,
            sourceText: sourceText,
            destinationText: formatter.string(from: date)
        )
    }

    public static func convertLocalTime(
        _ localDate: Date,
        selectedIn selectionTimeZone: TimeZone = .current,
        from sourceIdentifier: String,
        to destinationIdentifier: String,
        locale: Locale = Locale(identifier: "en_US_POSIX")
    ) throws -> TimeZoneConversion {
        guard let source = TimeZone(identifier: sourceIdentifier),
              TimeZone(identifier: destinationIdentifier) != nil else {
            throw UnitTimeError.unknownTimeZone
        }
        var selectionCalendar = Calendar(identifier: .gregorian)
        selectionCalendar.timeZone = selectionTimeZone
        let components = selectionCalendar.dateComponents(
            [.year, .month, .day, .hour, .minute, .second],
            from: localDate
        )
        var sourceCalendar = Calendar(identifier: .gregorian)
        sourceCalendar.timeZone = source
        guard let instant = sourceCalendar.date(from: components) else {
            throw UnitTimeError.invalidLocalTime
        }
        let roundTrip = sourceCalendar.dateComponents(
            [.year, .month, .day, .hour, .minute, .second],
            from: instant
        )
        guard components.year == roundTrip.year,
              components.month == roundTrip.month,
              components.day == roundTrip.day,
              components.hour == roundTrip.hour,
              components.minute == roundTrip.minute,
              components.second == roundTrip.second else {
            throw UnitTimeError.invalidLocalTime
        }
        return try convertTime(
            instant,
            from: sourceIdentifier,
            to: destinationIdentifier,
            locale: locale
        )
    }
}

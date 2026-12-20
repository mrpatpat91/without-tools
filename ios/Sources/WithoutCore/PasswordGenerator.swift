import Foundation
import Security

public struct PasswordOptions: Sendable, Hashable {
    public var length: Int
    public var includeLowercase: Bool
    public var includeUppercase: Bool
    public var includeNumbers: Bool
    public var includeSymbols: Bool
    public var excludeAmbiguous: Bool

    public init(
        length: Int = 20,
        includeLowercase: Bool = true,
        includeUppercase: Bool = true,
        includeNumbers: Bool = true,
        includeSymbols: Bool = true,
        excludeAmbiguous: Bool = true
    ) {
        self.length = length
        self.includeLowercase = includeLowercase
        self.includeUppercase = includeUppercase
        self.includeNumbers = includeNumbers
        self.includeSymbols = includeSymbols
        self.excludeAmbiguous = excludeAmbiguous
    }
}

public enum PasswordGeneratorError: Error, LocalizedError, Equatable {
    case noCharacterGroups
    case tooShort(minimum: Int)
    case tooLong(maximum: Int)
    case entropyFailure(status: Int32)

    public var errorDescription: String? {
        switch self {
        case .noCharacterGroups:
            "Select at least one character group."
        case let .tooShort(minimum):
            "The password needs at least \(minimum) characters for the selected groups."
        case let .tooLong(maximum):
            "This version supports passwords up to \(maximum) characters to protect device memory."
        case let .entropyFailure(status):
            "Secure random generation failed (\(status))."
        }
    }
}

public protocol RandomByteSource: Sendable {
    func bytes(count: Int) throws -> [UInt8]
}

public struct SystemRandomByteSource: RandomByteSource {
    public init() {}

    public func bytes(count: Int) throws -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: count)
        let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        guard status == errSecSuccess else {
            throw PasswordGeneratorError.entropyFailure(status: status)
        }
        return bytes
    }
}

public enum PasswordGenerator {
    public static let maximumLength = 4_096
    private static let ambiguous = Set("O0Il1")

    public static func generate(
        options: PasswordOptions,
        random: any RandomByteSource = SystemRandomByteSource()
    ) throws -> String {
        guard options.length <= maximumLength else {
            throw PasswordGeneratorError.tooLong(maximum: maximumLength)
        }

        var groups = [[Character]]()
        if options.includeLowercase { groups.append(Array("abcdefghijklmnopqrstuvwxyz")) }
        if options.includeUppercase { groups.append(Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ")) }
        if options.includeNumbers { groups.append(Array("0123456789")) }
        if options.includeSymbols { groups.append(Array("!@#$%^&*()-_=+[]{};:,.?")) }
        if options.excludeAmbiguous {
            groups = groups.map { $0.filter { !ambiguous.contains($0) } }
        }
        groups.removeAll(where: \.isEmpty)

        guard !groups.isEmpty else { throw PasswordGeneratorError.noCharacterGroups }
        guard options.length >= groups.count else {
            throw PasswordGeneratorError.tooShort(minimum: groups.count)
        }

        let allCharacters = groups.flatMap { $0 }
        var result = try groups.map { group in
            group[try uniformIndex(upperBound: group.count, random: random)]
        }
        while result.count < options.length {
            result.append(allCharacters[try uniformIndex(upperBound: allCharacters.count, random: random)])
        }

        if result.count > 1 {
            for index in stride(from: result.count - 1, through: 1, by: -1) {
                let swapIndex = try uniformIndex(upperBound: index + 1, random: random)
                result.swapAt(index, swapIndex)
            }
        }
        return String(result)
    }

    private static func uniformIndex(
        upperBound: Int,
        random: any RandomByteSource
    ) throws -> Int {
        precondition(upperBound > 0)
        let bound = UInt64(upperBound)
        let threshold = (0 &- bound) % bound
        while true {
            let bytes = try random.bytes(count: MemoryLayout<UInt64>.size)
            let candidate = bytes.enumerated().reduce(UInt64.zero) { value, element in
                value | (UInt64(element.element) << UInt64(element.offset * 8))
            }
            if candidate >= threshold {
                return Int(candidate % bound)
            }
        }
    }
}

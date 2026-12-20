import Testing
@testable import WithoutCore

private struct MaximumRandomSource: RandomByteSource {
    func bytes(count: Int) throws -> [UInt8] {
        [UInt8](repeating: .max, count: count)
    }
}

struct PasswordGeneratorTests {
    @Test
    func includesEverySelectedGroupAndExcludesAmbiguousCharacters() throws {
        let password = try PasswordGenerator.generate(
            options: PasswordOptions(length: 20),
            random: MaximumRandomSource()
        )
        #expect(password.count == 20)
        #expect(password.contains(where: { $0.isLowercase }))
        #expect(password.contains(where: { $0.isUppercase }))
        #expect(password.contains(where: { $0.isNumber }))
        #expect(password.contains(where: { "!@#$%^&*()-_=+[]{};:,.?".contains($0) }))
        #expect(!password.contains(where: { "O0Il1".contains($0) }))
    }

    @Test
    func rejectsMissingGroupsAndUnsafeLengths() {
        #expect(throws: PasswordGeneratorError.noCharacterGroups) {
            try PasswordGenerator.generate(
                options: PasswordOptions(
                    length: 20,
                    includeLowercase: false,
                    includeUppercase: false,
                    includeNumbers: false,
                    includeSymbols: false
                ),
                random: MaximumRandomSource()
            )
        }
        #expect(throws: PasswordGeneratorError.tooLong(maximum: PasswordGenerator.maximumLength)) {
            try PasswordGenerator.generate(
                options: PasswordOptions(length: PasswordGenerator.maximumLength + 1),
                random: MaximumRandomSource()
            )
        }
    }
}

import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore

struct FaviconZIPServiceTests {
    @Test
    func writesDeterministicStoredEntriesWithExactOrderAndCRC() throws {
        let outputs = try faviconOutputs()
        let first = try FaviconZIPService.createArchive(outputs: outputs)
        let second = try FaviconZIPService.createArchive(outputs: outputs)

        #expect(first == second)
        #expect(first.filename == "favicon-set.zip")
        #expect(first.entryNames == outputs.map(\.filename))

        let archive = try parse(first.zipData)
        #expect(archive.entries.map(\.name) == outputs.map(\.filename))
        #expect(archive.entries.map(\.data) == outputs.map(\.pngData))
        #expect(archive.entries.map(\.crc32) == outputs.map { FaviconZIPService.crc32($0.pngData) })
        #expect(archive.entries.allSatisfy { $0.method == 0 })
        #expect(archive.entries.allSatisfy { $0.dosTime == 0 && $0.dosDate == 33 })
        #expect(archive.centralNames == outputs.map(\.filename))
        #expect(archive.centralOffsets == archive.entries.map(\.offset))
        #expect(archive.commentLength == 0)
    }

    @Test
    func crc32MatchesTheStandardReferenceVector() {
        #expect(FaviconZIPService.crc32(Data("123456789".utf8)) == 0xCBF4_3926)
    }

    @Test
    func enforcesArchiveBoundAndExactSafeEntryPlan() throws {
        let outputs = try faviconOutputs()
        let archive = try FaviconZIPService.createArchive(outputs: outputs)
        #expect(throws: FaviconProcessingError.outputTooLarge(
            maximumBytes: UInt64(archive.zipData.count - 1)
        )) {
            try FaviconZIPService.createArchive(
                outputs: outputs,
                maximumBytes: UInt64(archive.zipData.count - 1)
            )
        }

        var reordered = outputs
        reordered.swapAt(0, 1)
        #expect(throws: FaviconProcessingError.invalidOutputSet) {
            try FaviconZIPService.createArchive(outputs: reordered)
        }

        var renamed = outputs
        renamed[0] = FaviconOutput(size: 16, filename: "../favicon.png", pngData: renamed[0].pngData)
        #expect(throws: FaviconProcessingError.invalidOutputSet) {
            try FaviconZIPService.createArchive(outputs: renamed)
        }
    }

    private struct ParsedEntry {
        let name: String
        let data: Data
        let crc32: UInt32
        let method: UInt16
        let dosTime: UInt16
        let dosDate: UInt16
        let offset: UInt32
    }

    private struct ParsedArchive {
        let entries: [ParsedEntry]
        let centralNames: [String]
        let centralOffsets: [UInt32]
        let commentLength: UInt16
    }

    private func parse(_ data: Data) throws -> ParsedArchive {
        guard data.count >= 22 else { throw CocoaError(.fileReadCorruptFile) }
        let endOffset = data.count - 22
        guard uint32(data, endOffset) == 0x0605_4B50 else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let entryCount = Int(uint16(data, endOffset + 10))
        let centralSize = Int(uint32(data, endOffset + 12))
        let centralOffset = Int(uint32(data, endOffset + 16))
        let commentLength = uint16(data, endOffset + 20)
        guard entryCount == 5,
              centralOffset >= 0,
              centralSize >= 0,
              centralOffset + centralSize == endOffset else {
            throw CocoaError(.fileReadCorruptFile)
        }

        var entries: [ParsedEntry] = []
        var offset = 0
        while offset < centralOffset {
            guard offset + 30 <= centralOffset,
                  uint32(data, offset) == 0x0403_4B50 else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let method = uint16(data, offset + 8)
            let dosTime = uint16(data, offset + 10)
            let dosDate = uint16(data, offset + 12)
            let checksum = uint32(data, offset + 14)
            let compressedSize = Int(uint32(data, offset + 18))
            let uncompressedSize = Int(uint32(data, offset + 22))
            let nameLength = Int(uint16(data, offset + 26))
            let extraLength = Int(uint16(data, offset + 28))
            let nameStart = offset + 30
            let payloadStart = nameStart + nameLength + extraLength
            let payloadEnd = payloadStart + compressedSize
            guard method == 0,
                  compressedSize == uncompressedSize,
                  nameStart <= payloadStart,
                  payloadEnd <= centralOffset,
                  let name = String(data: data[nameStart..<(nameStart + nameLength)], encoding: .utf8) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let payload = data[payloadStart..<payloadEnd]
            guard FaviconZIPService.crc32(payload) == checksum else {
                throw CocoaError(.fileReadCorruptFile)
            }
            entries.append(ParsedEntry(
                name: name,
                data: payload,
                crc32: checksum,
                method: method,
                dosTime: dosTime,
                dosDate: dosDate,
                offset: UInt32(offset)
            ))
            offset = payloadEnd
        }

        var centralNames: [String] = []
        var centralOffsets: [UInt32] = []
        offset = centralOffset
        for _ in 0..<entryCount {
            guard offset + 46 <= endOffset,
                  uint32(data, offset) == 0x0201_4B50 else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let nameLength = Int(uint16(data, offset + 28))
            let extraLength = Int(uint16(data, offset + 30))
            let fileCommentLength = Int(uint16(data, offset + 32))
            let localOffset = uint32(data, offset + 42)
            let nameStart = offset + 46
            let next = nameStart + nameLength + extraLength + fileCommentLength
            guard next <= endOffset,
                  let name = String(data: data[nameStart..<(nameStart + nameLength)], encoding: .utf8) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            centralNames.append(name)
            centralOffsets.append(localOffset)
            offset = next
        }
        guard offset == endOffset, entries.count == entryCount else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return ParsedArchive(
            entries: entries,
            centralNames: centralNames,
            centralOffsets: centralOffsets,
            commentLength: commentLength
        )
    }

    private func uint16(_ data: Data, _ offset: Int) -> UInt16 {
        UInt16(data[offset]) | UInt16(data[offset + 1]) << 8
    }

    private func uint32(_ data: Data, _ offset: Int) -> UInt32 {
        UInt32(data[offset])
            | UInt32(data[offset + 1]) << 8
            | UInt32(data[offset + 2]) << 16
            | UInt32(data[offset + 3]) << 24
    }

    private func faviconOutputs() throws -> [FaviconOutput] {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 48,
                height: 32,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(red: 0.1, green: 0.5, blue: 0.9, alpha: 0.75)
        context.fill(CGRect(x: 0, y: 0, width: 48, height: 32))
        let image = try #require(context.makeImage())
        let encoded = NSMutableData()
        let destination = try #require(CGImageDestinationCreateWithData(
            encoded,
            UTType.png.identifier as CFString,
            1,
            nil
        ))
        CGImageDestinationAddImage(destination, image, nil)
        #expect(CGImageDestinationFinalize(destination))
        let result = try FaviconService.create(data: encoded as Data)
        return result.outputs
    }
}

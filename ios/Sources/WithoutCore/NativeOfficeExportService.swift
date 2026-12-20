import Foundation
@preconcurrency import PDFKit

public enum NativeOfficeExportFormat: String, Sendable, CaseIterable {
    case docx
    case xlsx

    public var contentType: String {
        switch self {
        case .docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        case .xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        }
    }
}

public struct NativeOfficeExportLimits: Sendable, Hashable {
    public static let production = NativeOfficeExportLimits()

    public let maximumInputBytes: UInt64
    public let maximumPages: Int
    public let maximumTextCharacters: Int
    public let maximumLines: Int
    public let maximumRows: Int
    public let maximumColumns: Int
    public let maximumCells: Int
    public let maximumCellCharacters: Int
    public let maximumExpandedXMLBytes: Int
    public let maximumOutputBytes: Int

    public init(
        maximumInputBytes: UInt64 = 150 * 1_048_576,
        maximumPages: Int = 1_000,
        maximumTextCharacters: Int = 8_000_000,
        maximumLines: Int = 500_000,
        maximumRows: Int = 200_000,
        maximumColumns: Int = 256,
        maximumCells: Int = 500_000,
        maximumCellCharacters: Int = 32_767,
        maximumExpandedXMLBytes: Int = 64 * 1_048_576,
        maximumOutputBytes: Int = 64 * 1_048_576
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumPages = maximumPages
        self.maximumTextCharacters = maximumTextCharacters
        self.maximumLines = maximumLines
        self.maximumRows = maximumRows
        self.maximumColumns = maximumColumns
        self.maximumCells = maximumCells
        self.maximumCellCharacters = maximumCellCharacters
        self.maximumExpandedXMLBytes = maximumExpandedXMLBytes
        self.maximumOutputBytes = maximumOutputBytes
    }
}

public enum NativeOfficeExportError: Error, LocalizedError, Equatable, Sendable {
    case inputTooLarge(maximumBytes: UInt64)
    case invalidPDF
    case encryptedPDF
    case emptyPDF
    case pageLimitExceeded(maximum: Int)
    case noSearchableText
    case textLimitExceeded(maximum: Int)
    case lineLimitExceeded(maximum: Int)
    case rowLimitExceeded(maximum: Int)
    case columnLimitExceeded(maximum: Int)
    case cellLimitExceeded(maximum: Int)
    case cellTextLimitExceeded(maximum: Int)
    case expandedOutputTooLarge(maximumBytes: Int)
    case outputTooLarge(maximumBytes: Int)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case let .inputTooLarge(maximumBytes):
            "The PDF exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .invalidPDF: "The selected file is not a readable PDF."
        case .encryptedPDF: "Password-protected PDFs are not supported."
        case .emptyPDF: "The PDF contains no pages."
        case let .pageLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-page safety limit."
        case .noSearchableText: "No searchable text was found. Image-only pages need OCR first."
        case let .textLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-character text limit."
        case let .lineLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-line limit."
        case let .rowLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-row worksheet limit."
        case let .columnLimitExceeded(maximum): "A detected row exceeds the local \(maximum)-column limit."
        case let .cellLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-cell worksheet limit."
        case let .cellTextLimitExceeded(maximum): "A detected cell exceeds the local \(maximum)-character limit."
        case let .expandedOutputTooLarge(maximumBytes):
            "The expanded Office XML exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .outputTooLarge(maximumBytes):
            "The Office file exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .outputFailed: "The local Office file could not be created."
        }
    }
}

public struct NativeOfficeExportArtifact: Sendable, Hashable {
    public let url: URL
    public let filename: String
    public let format: NativeOfficeExportFormat
    public let byteCount: UInt64
    public let pageCount: Int
    public let textCharacterCount: Int
    public let rowCount: Int?
    public let cellCount: Int?
    public let previewText: String

    public init(
        url: URL,
        filename: String,
        format: NativeOfficeExportFormat,
        byteCount: UInt64,
        pageCount: Int,
        textCharacterCount: Int,
        rowCount: Int?,
        cellCount: Int?,
        previewText: String
    ) {
        self.url = url
        self.filename = filename
        self.format = format
        self.byteCount = byteCount
        self.pageCount = pageCount
        self.textCharacterCount = textCharacterCount
        self.rowCount = rowCount
        self.cellCount = cellCount
        self.previewText = previewText
    }
}

struct NativeOfficeTextToken: Sendable, Hashable {
    let text: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

struct NativeOfficeExtractedPage: Sendable, Hashable {
    let text: String
    let rows: [[String]]
}

public enum NativeOfficeExportService {
    public static func convert(
        _ inputURL: URL,
        to format: NativeOfficeExportFormat,
        languageCode: String = "en",
        limits: NativeOfficeExportLimits = .production
    ) async throws -> NativeOfficeExportArtifact {
        let worker = Task.detached(priority: .userInitiated) {
            try convertSynchronously(inputURL, to: format, languageCode: languageCode, limits: limits)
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

    static func rows(from tokens: [NativeOfficeTextToken]) -> [[String]] {
        guard !tokens.isEmpty else { return [] }
        let ordered = tokens.sorted {
            abs($0.y - $1.y) > 0.5 ? $0.y > $1.y : $0.x < $1.x
        }
        struct Line {
            var y: Double
            var height: Double
            var tokens: [NativeOfficeTextToken]
        }
        var lines: [Line] = []
        for token in ordered {
            let previousHeight = lines.last?.height ?? 0
            let tolerance = max(2, min(7, max(token.height, previousHeight) * 0.45))
            if lines.isEmpty || abs((lines.last?.y ?? 0) - token.y) > tolerance {
                lines.append(Line(y: token.y, height: token.height, tokens: [token]))
            } else {
                let count = Double(lines[lines.count - 1].tokens.count)
                lines[lines.count - 1].y = (lines[lines.count - 1].y * count + token.y) / (count + 1)
                lines[lines.count - 1].height = max(lines[lines.count - 1].height, token.height)
                lines[lines.count - 1].tokens.append(token)
            }
        }
        return lines.compactMap { line in
            let sorted = line.tokens.sorted { $0.x < $1.x }
            var cells: [String] = []
            var current = ""
            var previous: NativeOfficeTextToken?
            for token in sorted {
                if let previous {
                    let gap = token.x - (previous.x + previous.width)
                    let columnGap = max(14, max(previous.height, token.height) * 1.4)
                    if gap > columnGap {
                        if !current.isEmpty { cells.append(current) }
                        current = token.text
                    } else {
                        let needsSpace = gap > max(1, min(previous.height, token.height) * 0.08)
                        current += (needsSpace ? " " : "") + token.text
                    }
                } else {
                    current = token.text
                }
                previous = token
            }
            if !current.isEmpty { cells.append(current) }
            return cells.isEmpty ? nil : cells
        }
    }

    static func rows(from tokens: [NativeOfficeTextToken], fallbackText: String) -> [[String]] {
        let positionedRows = rows(from: tokens)
        guard positionedRows.isEmpty, !fallbackText.isEmpty else { return positionedRows }
        return fallbackText
            .split(separator: "\n", omittingEmptySubsequences: true)
            .map { [String($0)] }
    }

    private static func convertSynchronously(
        _ inputURL: URL,
        to format: NativeOfficeExportFormat,
        languageCode: String,
        limits: NativeOfficeExportLimits
    ) throws -> NativeOfficeExportArtifact {
        try validate(limits)
        let staged: NativePDFInputSession
        do {
            staged = try NativePDFInputSession(
                inputURLs: [inputURL],
                maximumPerFileBytes: limits.maximumInputBytes,
                maximumTotalBytes: limits.maximumInputBytes
            )
        } catch NativePDFProcessingError.inputTooLarge {
            throw NativeOfficeExportError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        } catch {
            throw mapPDFError(error, limits: limits)
        }
        defer { staged.remove() }
        try Task.checkCancellation()
        guard let source = staged.urls.first, let document = PDFDocument(url: source) else {
            throw NativeOfficeExportError.invalidPDF
        }
        guard !document.isEncrypted, !document.isLocked else { throw NativeOfficeExportError.encryptedPDF }
        guard document.pageCount > 0 else { throw NativeOfficeExportError.emptyPDF }
        guard document.pageCount <= limits.maximumPages else {
            throw NativeOfficeExportError.pageLimitExceeded(maximum: limits.maximumPages)
        }

        let extracted = try extract(document, format: format, limits: limits)
        guard extracted.textCharacters > 0 else { throw NativeOfficeExportError.noSearchableText }
        try Task.checkCancellation()
        let parts: [NativeOPCPart]
        switch format {
        case .docx:
            parts = try NativeOfficePackageBuilder.docx(
                pages: extracted.pages.map(\.text),
                languageCode: languageCode,
                limits: limits
            )
        case .xlsx:
            parts = try NativeOfficePackageBuilder.xlsx(
                pages: extracted.pages.map(\.rows),
                languageCode: languageCode,
                limits: limits
            )
        }
        let archive = try NativeOPCArchiveWriter.archive(parts: parts, maximumBytes: limits.maximumOutputBytes)
        try Task.checkCancellation()
        let stem = TemporaryFiles.safeFilename(inputURL.deletingPathExtension().lastPathComponent)
        let suffix = format == .xlsx ? "-tables.xlsx" : ".docx"
        let filename = String((stem.isEmpty ? "document" : stem).prefix(60)) + suffix
        let url: URL
        do {
            url = try TemporaryFiles.write(archive, filename: filename)
        } catch {
            throw NativeOfficeExportError.outputFailed
        }
        if Task.isCancelled {
            TemporaryFiles.remove(url)
            throw CancellationError()
        }
        return NativeOfficeExportArtifact(
            url: url,
            filename: filename,
            format: format,
            byteCount: UInt64(archive.count),
            pageCount: extracted.pages.count,
            textCharacterCount: extracted.textCharacters,
            rowCount: format == .xlsx ? extracted.rowCount : nil,
            cellCount: format == .xlsx ? extracted.cellCount : nil,
            previewText: extracted.preview
        )
    }

    private static func validate(_ limits: NativeOfficeExportLimits) throws {
        guard limits.maximumInputBytes > 0,
              limits.maximumPages > 0,
              limits.maximumTextCharacters > 0,
              limits.maximumLines > 0,
              limits.maximumRows > 0,
              limits.maximumColumns > 0,
              limits.maximumCells > 0,
              limits.maximumCellCharacters > 0,
              limits.maximumExpandedXMLBytes > 0,
              limits.maximumOutputBytes > 0 else {
            throw NativeOfficeExportError.outputFailed
        }
    }

    private struct Extraction {
        let pages: [NativeOfficeExtractedPage]
        let textCharacters: Int
        let rowCount: Int
        let cellCount: Int
        let preview: String
    }

    private static func extract(
        _ document: PDFDocument,
        format: NativeOfficeExportFormat,
        limits: NativeOfficeExportLimits
    ) throws -> Extraction {
        var pages: [NativeOfficeExtractedPage] = []
        pages.reserveCapacity(document.pageCount)
        var characters = 0
        var lines = 0
        var rowCount = 0
        var cellCount = 0
        var preview = ""

        for pageIndex in 0..<document.pageCount {
            try Task.checkCancellation()
            guard let page = document.page(at: pageIndex) else { throw NativeOfficeExportError.invalidPDF }
            let rawCharacterCount = page.numberOfCharacters
            guard rawCharacterCount >= 0, rawCharacterCount <= limits.maximumTextCharacters - characters else {
                throw NativeOfficeExportError.textLimitExceeded(maximum: limits.maximumTextCharacters)
            }
            let pageText = normalizeText(page.string ?? "")
            guard pageText.count <= limits.maximumTextCharacters - characters else {
                throw NativeOfficeExportError.textLimitExceeded(maximum: limits.maximumTextCharacters)
            }
            characters += pageText.count
            let pageLineCount = max(1, pageText.reduce(into: 1) { if $1 == "\n" { $0 += 1 } })
            guard pageLineCount <= limits.maximumLines - lines else {
                throw NativeOfficeExportError.lineLimitExceeded(maximum: limits.maximumLines)
            }
            lines += pageLineCount
            if preview.count < 900, !pageText.isEmpty {
                let remaining = 900 - preview.count
                if !preview.isEmpty { preview += "\n\n" }
                preview += String(pageText.prefix(remaining))
            }

            let detectedRows: [[String]]
            if format == .xlsx {
                let tokens = try positionedTokens(from: page)
                detectedRows = rows(from: tokens, fallbackText: pageText)
                guard detectedRows.count <= limits.maximumRows - rowCount else {
                    throw NativeOfficeExportError.rowLimitExceeded(maximum: limits.maximumRows)
                }
                for row in detectedRows {
                    guard row.count <= limits.maximumColumns else {
                        throw NativeOfficeExportError.columnLimitExceeded(maximum: limits.maximumColumns)
                    }
                    guard row.count <= limits.maximumCells - cellCount else {
                        throw NativeOfficeExportError.cellLimitExceeded(maximum: limits.maximumCells)
                    }
                    guard row.allSatisfy({ $0.count <= limits.maximumCellCharacters }) else {
                        throw NativeOfficeExportError.cellTextLimitExceeded(maximum: limits.maximumCellCharacters)
                    }
                    cellCount += row.count
                }
                rowCount += detectedRows.count
            } else {
                detectedRows = []
            }
            pages.append(NativeOfficeExtractedPage(text: pageText, rows: detectedRows))
        }
        return Extraction(
            pages: pages,
            textCharacters: characters,
            rowCount: rowCount,
            cellCount: cellCount,
            preview: preview
        )
    }

    private static func positionedTokens(from page: PDFPage) throws -> [NativeOfficeTextToken] {
        let characterCount = page.numberOfCharacters
        guard characterCount > 0,
              let wholePage = page.selection(for: NSRange(location: 0, length: characterCount)) else { return [] }
        var tokens: [NativeOfficeTextToken] = []
        for line in wholePage.selectionsByLine() {
            try Task.checkCancellation()
            guard line.numberOfTextRanges(on: page) > 0 else { continue }
            let pageRange = line.range(at: 0, on: page)
            guard pageRange.location != NSNotFound, let text = line.string, !text.isEmpty else { continue }
            let nsText = text as NSString
            let matches = try NSRegularExpression(pattern: "\\S+").matches(
                in: text,
                range: NSRange(location: 0, length: nsText.length)
            )
            for match in matches {
                try Task.checkCancellation()
                let location = pageRange.location.addingReportingOverflow(match.range.location)
                guard !location.overflow,
                      location.partialValue <= characterCount,
                      match.range.length <= characterCount - location.partialValue,
                      let selection = page.selection(for: NSRange(
                        location: location.partialValue,
                        length: match.range.length
                      )) else { continue }
                let bounds = selection.bounds(for: page)
                guard bounds.origin.x.isFinite, bounds.origin.y.isFinite,
                      bounds.width.isFinite, bounds.height.isFinite,
                      bounds.width >= 0, bounds.height > 0 else { continue }
                let tokenText = sanitizeXMLText(nsText.substring(with: match.range))
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !tokenText.isEmpty {
                    tokens.append(NativeOfficeTextToken(
                        text: tokenText,
                        x: bounds.minX,
                        y: bounds.midY,
                        width: bounds.width,
                        height: bounds.height
                    ))
                }
            }
        }
        return tokens
    }

    private static func normalizeText(_ input: String) -> String {
        sanitizeXMLText(input)
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "\u{00a0}", with: " ")
            .replacingOccurrences(of: "\u{2007}", with: " ")
            .replacingOccurrences(of: "\u{202f}", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func mapPDFError(_ error: Error, limits: NativeOfficeExportLimits) -> Error {
        switch error {
        case NativePDFProcessingError.inputTooLarge:
            NativeOfficeExportError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        case NativePDFProcessingError.encryptedPDF:
            NativeOfficeExportError.encryptedPDF
        default:
            NativeOfficeExportError.invalidPDF
        }
    }
}

struct NativeOPCPart: Sendable, Hashable {
    let name: String
    let data: Data
}

enum NativeOfficePackageBuilder {
    private static let xmlHeader = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"

    static func docx(
        pages: [String],
        languageCode: String,
        limits: NativeOfficeExportLimits
    ) throws -> [NativeOPCPart] {
        let language = languageCode.lowercased().hasPrefix("de") ? "de-DE" : "en-GB"
        var body = ""
        for (pageIndex, page) in pages.enumerated() {
            try Task.checkCancellation()
            let pageLines = page.split(separator: "\n", omittingEmptySubsequences: false)
            for rawLine in pageLines.isEmpty ? [Substring("")] : pageLines {
                let line = escapeXML(String(rawLine))
                body += line.isEmpty
                    ? "<w:p/>"
                    : "<w:p><w:pPr><w:spacing w:after=\"120\" w:line=\"276\" w:lineRule=\"auto\"/></w:pPr><w:r><w:t xml:space=\"preserve\">\(line)</w:t></w:r></w:p>"
            }
            if pageIndex < pages.count - 1 { body += "<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>" }
            try checkXMLSize(body, limits: limits)
        }
        body += "<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1134\" w:right=\"1134\" w:bottom=\"1134\" w:left=\"1134\" w:header=\"708\" w:footer=\"708\" w:gutter=\"0\"/></w:sectPr>"
        let document = xmlHeader
            + "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xml:lang=\"\(language)\"><w:body>\(body)</w:body></w:document>"
        let parts = [
            NativeOPCPart(name: "[Content_Types].xml", data: utf8(xmlHeader + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/><Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/><Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/><Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/></Types>")),
            NativeOPCPart(name: "_rels/.rels", data: utf8(packageRelationships(main: "word/document.xml"))),
            NativeOPCPart(name: "docProps/core.xml", data: utf8(coreProperties(title: language == "de-DE" ? "Aus PDF extrahierter Text" : "Text extracted from PDF"))),
            NativeOPCPart(name: "docProps/app.xml", data: utf8(appProperties)),
            NativeOPCPart(name: "word/document.xml", data: utf8(document)),
            NativeOPCPart(name: "word/styles.xml", data: utf8(xmlHeader + "<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val=\"22\"/><w:szCs w:val=\"22\"/><w:lang w:val=\"\(language)\"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style></w:styles>")),
            NativeOPCPart(name: "word/_rels/document.xml.rels", data: utf8(xmlHeader + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>")),
        ]
        try checkParts(parts, limits: limits)
        return parts
    }

    static func xlsx(
        pages: [[[String]]],
        languageCode: String,
        limits: NativeOfficeExportLimits
    ) throws -> [NativeOPCPart] {
        let german = languageCode.lowercased().hasPrefix("de")
        var worksheetParts: [NativeOPCPart] = []
        var sheets = ""
        var relationships = ""
        var overrides = ""
        for (index, rows) in pages.enumerated() {
            try Task.checkCancellation()
            let sheetNumber = index + 1
            var sheetData = "<sheetData>"
            for (rowIndex, row) in rows.enumerated() {
                sheetData += "<row r=\"\(rowIndex + 1)\">"
                for (columnIndex, rawCell) in row.enumerated() where !rawCell.isEmpty {
                    let reference = columnName(columnIndex + 1) + String(rowIndex + 1)
                    sheetData += "<c r=\"\(reference)\" t=\"inlineStr\"><is><t xml:space=\"preserve\">\(escapeXML(rawCell))</t></is></c>"
                }
                sheetData += "</row>"
                try checkXMLSize(sheetData, limits: limits)
            }
            sheetData += "</sheetData>"
            let worksheet = xmlHeader + "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">\(sheetData)</worksheet>"
            worksheetParts.append(NativeOPCPart(name: "xl/worksheets/sheet\(sheetNumber).xml", data: utf8(worksheet)))
            let title = german ? "Seite \(sheetNumber)" : "Page \(sheetNumber)"
            sheets += "<sheet name=\"\(title)\" sheetId=\"\(sheetNumber)\" r:id=\"rId\(sheetNumber)\"/>"
            relationships += "<Relationship Id=\"rId\(sheetNumber)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet\(sheetNumber).xml\"/>"
            overrides += "<Override PartName=\"/xl/worksheets/sheet\(sheetNumber).xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
        }
        let workbook = xmlHeader + "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>\(sheets)</sheets></workbook>"
        var parts = [
            NativeOPCPart(name: "[Content_Types].xml", data: utf8(xmlHeader + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>\(overrides)<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/><Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/></Types>")),
            NativeOPCPart(name: "_rels/.rels", data: utf8(packageRelationships(main: "xl/workbook.xml"))),
            NativeOPCPart(name: "docProps/core.xml", data: utf8(coreProperties(title: german ? "Aus PDF extrahierte Tabellen" : "Tables extracted from PDF"))),
            NativeOPCPart(name: "docProps/app.xml", data: utf8(appProperties)),
            NativeOPCPart(name: "xl/workbook.xml", data: utf8(workbook)),
            NativeOPCPart(name: "xl/_rels/workbook.xml.rels", data: utf8(xmlHeader + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\(relationships)<Relationship Id=\"rId\(pages.count + 1)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>")),
            NativeOPCPart(name: "xl/styles.xml", data: utf8(xmlHeader + "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Aptos\"/></font></fonts><fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills><borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/></cellXfs></styleSheet>")),
        ]
        parts.append(contentsOf: worksheetParts)
        try checkParts(parts, limits: limits)
        return parts
    }

    private static func checkParts(_ parts: [NativeOPCPart], limits: NativeOfficeExportLimits) throws {
        var total = 0
        for part in parts {
            let addition = total.addingReportingOverflow(part.data.count)
            guard !addition.overflow, addition.partialValue <= limits.maximumExpandedXMLBytes else {
                throw NativeOfficeExportError.expandedOutputTooLarge(maximumBytes: limits.maximumExpandedXMLBytes)
            }
            total = addition.partialValue
        }
    }

    private static func checkXMLSize(_ value: String, limits: NativeOfficeExportLimits) throws {
        guard value.utf8.count <= limits.maximumExpandedXMLBytes else {
            throw NativeOfficeExportError.expandedOutputTooLarge(maximumBytes: limits.maximumExpandedXMLBytes)
        }
    }

    private static func columnName(_ oneBasedColumn: Int) -> String {
        var number = oneBasedColumn
        var output = ""
        while number > 0 {
            number -= 1
            output.insert(Character(UnicodeScalar(65 + number % 26)!), at: output.startIndex)
            number /= 26
        }
        return output
    }

    private static func utf8(_ value: String) -> Data { Data(value.utf8) }

    private static func packageRelationships(main: String) -> String {
        xmlHeader + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"\(main)\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties\" Target=\"docProps/app.xml\"/></Relationships>"
    }

    private static func coreProperties(title: String) -> String {
        xmlHeader + "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>\(escapeXML(title))</dc:title><dc:creator>WITHOUT.</dc:creator><cp:lastModifiedBy>WITHOUT.</cp:lastModifiedBy><dcterms:created xsi:type=\"dcterms:W3CDTF\">2000-01-01T00:00:00Z</dcterms:created><dcterms:modified xsi:type=\"dcterms:W3CDTF\">2000-01-01T00:00:00Z</dcterms:modified></cp:coreProperties>"
    }

    private static var appProperties: String {
        xmlHeader + "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\"><Application>WITHOUT.</Application><AppVersion>1.0</AppVersion></Properties>"
    }
}

private enum NativeOPCArchiveWriter {
    private struct CentralEntry {
        let name: Data
        let crc: UInt32
        let size: UInt32
        let offset: UInt32
    }

    static func archive(parts: [NativeOPCPart], maximumBytes: Int) throws -> Data {
        guard !parts.isEmpty, parts.count <= UInt16.max else { throw NativeOfficeExportError.outputFailed }
        var seen = Set<String>()
        guard parts.allSatisfy({ isSafeFixedPartName($0.name) && seen.insert($0.name).inserted }) else {
            throw NativeOfficeExportError.outputFailed
        }
        var output = Data()
        var central: [CentralEntry] = []
        for part in parts {
            try Task.checkCancellation()
            let name = Data(part.name.utf8)
            guard name.count <= Int(UInt16.max), part.data.count <= Int(UInt32.max), output.count <= Int(UInt32.max) else {
                throw NativeOfficeExportError.outputTooLarge(maximumBytes: maximumBytes)
            }
            let crc = crc32(part.data)
            let size = UInt32(part.data.count)
            let offset = UInt32(output.count)
            appendLE(UInt32(0x04034b50), to: &output)
            appendLE(UInt16(20), to: &output)
            appendLE(UInt16(0x0800), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt16(0x2821), to: &output)
            appendLE(crc, to: &output)
            appendLE(size, to: &output)
            appendLE(size, to: &output)
            appendLE(UInt16(name.count), to: &output)
            appendLE(UInt16(0), to: &output)
            output.append(name)
            output.append(part.data)
            guard output.count <= maximumBytes else {
                throw NativeOfficeExportError.outputTooLarge(maximumBytes: maximumBytes)
            }
            central.append(CentralEntry(name: name, crc: crc, size: size, offset: offset))
        }
        let centralOffset = output.count
        for item in central {
            appendLE(UInt32(0x02014b50), to: &output)
            appendLE(UInt16(20), to: &output)
            appendLE(UInt16(20), to: &output)
            appendLE(UInt16(0x0800), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt16(0x2821), to: &output)
            appendLE(item.crc, to: &output)
            appendLE(item.size, to: &output)
            appendLE(item.size, to: &output)
            appendLE(UInt16(item.name.count), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt16(0), to: &output)
            appendLE(UInt32(0), to: &output)
            appendLE(item.offset, to: &output)
            output.append(item.name)
        }
        let centralSize = output.count - centralOffset
        guard centralOffset <= Int(UInt32.max), centralSize <= Int(UInt32.max) else {
            throw NativeOfficeExportError.outputTooLarge(maximumBytes: maximumBytes)
        }
        appendLE(UInt32(0x06054b50), to: &output)
        appendLE(UInt16(0), to: &output)
        appendLE(UInt16(0), to: &output)
        appendLE(UInt16(central.count), to: &output)
        appendLE(UInt16(central.count), to: &output)
        appendLE(UInt32(centralSize), to: &output)
        appendLE(UInt32(centralOffset), to: &output)
        appendLE(UInt16(0), to: &output)
        guard output.count <= maximumBytes else {
            throw NativeOfficeExportError.outputTooLarge(maximumBytes: maximumBytes)
        }
        return output
    }

    private static func isSafeFixedPartName(_ value: String) -> Bool {
        guard !value.isEmpty, value.count <= 200, !value.hasPrefix("/"), !value.contains("\\"),
              !value.split(separator: "/", omittingEmptySubsequences: false).contains("..") else { return false }
        return value.utf8.allSatisfy {
            ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x41 && $0 <= 0x5a) || ($0 >= 0x61 && $0 <= 0x7a)
                || [0x2f, 0x2e, 0x5f, 0x2d, 0x5b, 0x5d].contains($0)
        }
    }

    private static func crc32(_ data: Data) -> UInt32 {
        var crc = UInt32.max
        for byte in data {
            crc ^= UInt32(byte)
            for _ in 0..<8 { crc = (crc >> 1) ^ (crc & 1 == 1 ? 0xedb88320 : 0) }
        }
        return crc ^ UInt32.max
    }

    private static func appendLE<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
        var little = value.littleEndian
        withUnsafeBytes(of: &little) { data.append(contentsOf: $0) }
    }
}

private func sanitizeXMLText(_ value: String) -> String {
    String(value.unicodeScalars.filter { scalar in
        let code = scalar.value
        return code == 0x09 || code == 0x0a || code == 0x0d
            || (code >= 0x20 && code <= 0xd7ff)
            || (code >= 0xe000 && code <= 0xfffd)
            || (code >= 0x10000 && code <= 0x10ffff)
    })
}

private func escapeXML(_ value: String) -> String {
    sanitizeXMLText(value)
        .replacingOccurrences(of: "&", with: "&amp;")
        .replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: ">", with: "&gt;")
        .replacingOccurrences(of: "\"", with: "&quot;")
        .replacingOccurrences(of: "'", with: "&apos;")
}

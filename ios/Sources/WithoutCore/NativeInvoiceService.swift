@preconcurrency import CoreGraphics
@preconcurrency import CoreText
import CryptoKit
import Foundation

public enum NativeInvoiceLimits {
    public static let maximumPartyCharacters = 4_000
    public static let maximumInvoiceNumberCharacters = 128
    public static let maximumLineDescriptionCharacters = 512
    public static let maximumOptionalSectionCharacters = 4_000
    public static let maximumLineItems = 100
    public static let maximumTotalUTF8Bytes = 80_000
    public static let maximumPageCount = 40
    public static let maximumOutputBytes: UInt64 = 32 * 1_048_576
    public static let maximumQuantity = Decimal(string: "9999.999", locale: Locale(identifier: "en_US_POSIX"))!
    public static let maximumUnitPrice = Decimal(string: "999999.99", locale: Locale(identifier: "en_US_POSIX"))!
    public static let maximumTotalCents: Int64 = 99_999_999_999
}

public enum NativeInvoiceLocale: String, Sendable, CaseIterable {
    case de
    case en
}

/// The native invoice intentionally implements the same narrow contract as the web tool.
/// It always creates a EUR invoice for a German small business applying section 19 UStG.
public enum NativeInvoiceTaxTreatment: String, Sendable, Equatable {
    case germanSmallBusinessSection19
}

public enum NativeInvoiceField: String, Sendable, Equatable {
    case sender
    case recipient
    case invoiceNumber
    case lineDescription
    case paymentDetails
    case note
}

public enum NativeInvoiceError: Error, LocalizedError, Equatable, Sendable {
    case missingSender
    case missingRecipient
    case missingInvoiceNumber
    case dueDateBeforeInvoiceDate
    case noLineItems
    case tooManyLineItems(maximum: Int)
    case missingLineDescription(line: Int)
    case fieldTooLong(field: NativeInvoiceField, maximumCharacters: Int)
    case totalTextTooLarge(maximumUTF8Bytes: Int)
    case invalidQuantity(line: Int)
    case invalidUnitPrice(line: Int)
    case amountTooLarge
    case invalidLocalizedNumber
    case pageLimitExceeded(maximumPages: Int)
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case .missingSender:
            "Enter the sender and address."
        case .missingRecipient:
            "Enter the recipient and address."
        case .missingInvoiceNumber:
            "Enter an invoice number."
        case .dueDateBeforeInvoiceDate:
            "The due date cannot be earlier than the invoice date."
        case .noLineItems:
            "Add at least one invoice item."
        case let .tooManyLineItems(maximum):
            "This version supports up to \(maximum) invoice items."
        case let .missingLineDescription(line):
            "Enter a description for item \(line)."
        case let .fieldTooLong(field, maximumCharacters):
            "The \(field.rawValue) field exceeds the \(maximumCharacters)-character safety limit."
        case let .totalTextTooLarge(maximumUTF8Bytes):
            "The invoice text exceeds the local \(maximumUTF8Bytes)-byte safety limit."
        case let .invalidQuantity(line):
            "Item \(line) needs a quantity from 0.001 through \(NativeInvoiceLimits.maximumQuantity)."
        case let .invalidUnitPrice(line):
            "Item \(line) needs a non-negative EUR unit price no greater than \(NativeInvoiceLimits.maximumUnitPrice)."
        case .amountTooLarge:
            "An item or the invoice total exceeds the local monetary safety limit."
        case .invalidLocalizedNumber:
            "Enter a positive number using the displayed decimal separator and no grouping separators."
        case let .pageLimitExceeded(maximumPages):
            "The invoice would exceed the local \(maximumPages)-page safety limit."
        case let .outputTooLarge(maximumBytes):
            "The invoice PDF exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .outputFailed:
            "The local invoice PDF could not be created."
        }
    }
}

public struct NativeInvoiceDate: Sendable, Hashable, Comparable {
    public let year: Int
    public let month: Int
    public let day: Int

    public init?(year: Int, month: Int, day: Int) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let components = DateComponents(
            calendar: calendar,
            timeZone: calendar.timeZone,
            year: year,
            month: month,
            day: day,
            hour: 12
        )
        guard let date = calendar.date(from: components) else { return nil }
        let verified = calendar.dateComponents([.year, .month, .day], from: date)
        guard verified.year == year, verified.month == month, verified.day == day else { return nil }
        self.year = year
        self.month = month
        self.day = day
    }

    public init(date: Date, calendar: Calendar = .current) {
        let components = calendar.dateComponents([.year, .month, .day], from: date)
        self.year = components.year ?? 1970
        self.month = components.month ?? 1
        self.day = components.day ?? 1
    }

    public static func < (lhs: NativeInvoiceDate, rhs: NativeInvoiceDate) -> Bool {
        if lhs.year != rhs.year { return lhs.year < rhs.year }
        if lhs.month != rhs.month { return lhs.month < rhs.month }
        return lhs.day < rhs.day
    }

    public func formatted(for locale: NativeInvoiceLocale) -> String {
        switch locale {
        case .de: String(format: "%02d.%02d.%04d", day, month, year)
        case .en: String(format: "%02d/%02d/%04d", day, month, year)
        }
    }
}

public struct NativeInvoiceLineDraft: Sendable, Equatable {
    public var description: String
    public var quantity: Decimal
    public var unitPrice: Decimal

    public init(description: String, quantity: Decimal, unitPrice: Decimal) {
        self.description = description
        self.quantity = quantity
        self.unitPrice = unitPrice
    }
}

public struct NativeInvoiceDraft: Sendable, Equatable {
    public var sender: String
    public var recipient: String
    public var invoiceNumber: String
    public var invoiceDate: NativeInvoiceDate
    public var dueDate: NativeInvoiceDate
    public var lines: [NativeInvoiceLineDraft]
    public var paymentDetails: String
    public var note: String

    public init(
        sender: String,
        recipient: String,
        invoiceNumber: String,
        invoiceDate: NativeInvoiceDate,
        dueDate: NativeInvoiceDate,
        lines: [NativeInvoiceLineDraft],
        paymentDetails: String = "",
        note: String = ""
    ) {
        self.sender = sender
        self.recipient = recipient
        self.invoiceNumber = invoiceNumber
        self.invoiceDate = invoiceDate
        self.dueDate = dueDate
        self.lines = lines
        self.paymentDetails = paymentDetails
        self.note = note
    }
}

public struct NativeInvoiceLine: Sendable, Equatable {
    public let description: String
    /// Quantity rounded half-up to at most three decimal places.
    public let quantity: Decimal
    /// EUR unit price rounded half-up to cents before multiplication.
    public let unitPrice: Decimal
    /// Quantity times the cent-rounded unit price, rounded half-up to cents.
    public let lineTotalCents: Int64
}

public struct NativeInvoiceTotals: Sendable, Equatable {
    public let netCents: Int64
    public let taxCents: Int64
    public let totalCents: Int64
}

public struct NativeInvoiceDocument: Sendable, Equatable {
    public let sender: String
    public let recipient: String
    public let invoiceNumber: String
    public let invoiceDate: NativeInvoiceDate
    public let dueDate: NativeInvoiceDate
    public let lines: [NativeInvoiceLine]
    public let paymentDetails: String
    public let note: String
    public let currencyCode: String
    public let taxTreatment: NativeInvoiceTaxTreatment
    public let totals: NativeInvoiceTotals

    fileprivate var totalUTF8Bytes: Int {
        let values = [sender, recipient, invoiceNumber, paymentDetails, note]
            + lines.map(\.description)
        return values.reduce(0) { $0 + $1.utf8.count }
    }
}

public struct NativeInvoiceArtifact: Sendable {
    public let url: URL
    public let filename: String
    public let byteCount: UInt64
    public let pageCount: Int
    public let totals: NativeInvoiceTotals

    public init(
        url: URL,
        filename: String,
        byteCount: UInt64,
        pageCount: Int,
        totals: NativeInvoiceTotals
    ) {
        self.url = url
        self.filename = filename
        self.byteCount = byteCount
        self.pageCount = pageCount
        self.totals = totals
    }
}

public enum NativeInvoiceService {
    private static let posixLocale = Locale(identifier: "en_US_POSIX")

    /// Parses an unsigned number without accepting grouping separators or partial input.
    public static func parseLocalizedDecimal(
        _ value: String,
        locale: NativeInvoiceLocale
    ) throws -> Decimal {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw NativeInvoiceError.invalidLocalizedNumber }
        let separator: Character = locale == .de ? "," : "."
        var separatorCount = 0
        for character in trimmed {
            if character == separator {
                separatorCount += 1
                guard separatorCount <= 1 else { throw NativeInvoiceError.invalidLocalizedNumber }
            } else if !character.isNumber {
                throw NativeInvoiceError.invalidLocalizedNumber
            }
        }
        guard trimmed.first != separator, trimmed.last != separator else {
            throw NativeInvoiceError.invalidLocalizedNumber
        }
        let canonical = separator == "," ? trimmed.replacingOccurrences(of: ",", with: ".") : trimmed
        guard let result = Decimal(string: canonical, locale: posixLocale), !result.isNaN else {
            throw NativeInvoiceError.invalidLocalizedNumber
        }
        return result
    }

    public static func validate(_ draft: NativeInvoiceDraft) throws -> NativeInvoiceDocument {
        let sender = normalizedText(draft.sender)
        let recipient = normalizedText(draft.recipient)
        let invoiceNumber = normalizedText(draft.invoiceNumber)
        let paymentDetails = normalizedText(draft.paymentDetails)
        let note = normalizedText(draft.note)

        guard !sender.isEmpty else { throw NativeInvoiceError.missingSender }
        guard !recipient.isEmpty else { throw NativeInvoiceError.missingRecipient }
        guard !invoiceNumber.isEmpty else { throw NativeInvoiceError.missingInvoiceNumber }
        guard draft.dueDate >= draft.invoiceDate else { throw NativeInvoiceError.dueDateBeforeInvoiceDate }
        try validateLength(sender, field: .sender, maximum: NativeInvoiceLimits.maximumPartyCharacters)
        try validateLength(recipient, field: .recipient, maximum: NativeInvoiceLimits.maximumPartyCharacters)
        try validateLength(
            invoiceNumber,
            field: .invoiceNumber,
            maximum: NativeInvoiceLimits.maximumInvoiceNumberCharacters
        )
        try validateLength(
            paymentDetails,
            field: .paymentDetails,
            maximum: NativeInvoiceLimits.maximumOptionalSectionCharacters
        )
        try validateLength(note, field: .note, maximum: NativeInvoiceLimits.maximumOptionalSectionCharacters)

        guard !draft.lines.isEmpty else { throw NativeInvoiceError.noLineItems }
        guard draft.lines.count <= NativeInvoiceLimits.maximumLineItems else {
            throw NativeInvoiceError.tooManyLineItems(maximum: NativeInvoiceLimits.maximumLineItems)
        }

        var lines: [NativeInvoiceLine] = []
        lines.reserveCapacity(draft.lines.count)
        var totalCents: Int64 = 0
        for (offset, draftLine) in draft.lines.enumerated() {
            try Task.checkCancellation()
            let lineNumber = offset + 1
            let description = normalizedText(draftLine.description)
            guard !description.isEmpty else {
                throw NativeInvoiceError.missingLineDescription(line: lineNumber)
            }
            try validateLength(
                description,
                field: .lineDescription,
                maximum: NativeInvoiceLimits.maximumLineDescriptionCharacters
            )
            let quantity = try normalizedQuantity(draftLine.quantity, line: lineNumber)
            let unitPrice = try normalizedUnitPrice(draftLine.unitPrice, line: lineNumber)
            let lineCents = try lineTotalCents(quantity: quantity, unitPrice: unitPrice)
            let next = totalCents.addingReportingOverflow(lineCents)
            guard !next.overflow, next.partialValue <= NativeInvoiceLimits.maximumTotalCents else {
                throw NativeInvoiceError.amountTooLarge
            }
            totalCents = next.partialValue
            lines.append(NativeInvoiceLine(
                description: description,
                quantity: quantity,
                unitPrice: unitPrice,
                lineTotalCents: lineCents
            ))
        }

        let document = NativeInvoiceDocument(
            sender: sender,
            recipient: recipient,
            invoiceNumber: invoiceNumber,
            invoiceDate: draft.invoiceDate,
            dueDate: draft.dueDate,
            lines: lines,
            paymentDetails: paymentDetails,
            note: note,
            currencyCode: "EUR",
            taxTreatment: .germanSmallBusinessSection19,
            totals: NativeInvoiceTotals(netCents: totalCents, taxCents: 0, totalCents: totalCents)
        )
        guard document.totalUTF8Bytes <= NativeInvoiceLimits.maximumTotalUTF8Bytes else {
            throw NativeInvoiceError.totalTextTooLarge(
                maximumUTF8Bytes: NativeInvoiceLimits.maximumTotalUTF8Bytes
            )
        }
        return document
    }

    public static func normalizedQuantity(_ value: Decimal, line: Int = 1) throws -> Decimal {
        guard !value.isNaN, value > 0, value <= NativeInvoiceLimits.maximumQuantity else {
            throw NativeInvoiceError.invalidQuantity(line: line)
        }
        let result = rounded(value, scale: 3)
        guard result >= Decimal(string: "0.001", locale: posixLocale)! else {
            throw NativeInvoiceError.invalidQuantity(line: line)
        }
        return result
    }

    public static func normalizedUnitPrice(_ value: Decimal, line: Int = 1) throws -> Decimal {
        guard !value.isNaN, value >= 0, value <= NativeInvoiceLimits.maximumUnitPrice else {
            throw NativeInvoiceError.invalidUnitPrice(line: line)
        }
        return rounded(value, scale: 2)
    }

    public static func lineTotalCents(quantity: Decimal, unitPrice: Decimal) throws -> Int64 {
        let normalizedQuantity = try normalizedQuantity(quantity)
        let normalizedUnitPrice = try normalizedUnitPrice(unitPrice)
        let roundedEuros = rounded(normalizedQuantity * normalizedUnitPrice, scale: 2)
        let maximumEuros = Decimal(NativeInvoiceLimits.maximumTotalCents) / 100
        guard roundedEuros >= 0, roundedEuros <= maximumEuros else {
            throw NativeInvoiceError.amountTooLarge
        }
        let cents = NSDecimalNumber(decimal: roundedEuros * 100).int64Value
        guard cents >= 0, cents <= NativeInvoiceLimits.maximumTotalCents else {
            throw NativeInvoiceError.amountTooLarge
        }
        return cents
    }

    public static func formatEUR(cents: Int64, locale: NativeInvoiceLocale) -> String {
        let safe = max(0, cents)
        let whole = safe / 100
        let fraction = safe % 100
        let digits = String(whole)
        let separator = locale == .de ? "." : ","
        var groups: [Substring] = []
        var end = digits.endIndex
        while end > digits.startIndex {
            let start = digits.index(end, offsetBy: -3, limitedBy: digits.startIndex) ?? digits.startIndex
            groups.append(digits[start..<end])
            end = start
        }
        let grouped = groups.reversed().map(String.init).joined(separator: separator)
        switch locale {
        case .de: return "\(grouped),\(String(format: "%02lld", fraction)) €"
        case .en: return "€\(grouped).\(String(format: "%02lld", fraction))"
        }
    }

    public static func formatQuantity(_ value: Decimal, locale: NativeInvoiceLocale) -> String {
        var normalized = rounded(value, scale: 3)
        var text = NSDecimalString(&normalized, posixLocale)
        if locale == .de { text = text.replacingOccurrences(of: ".", with: ",") }
        return text
    }

    private static func rounded(_ value: Decimal, scale: Int) -> Decimal {
        var source = value
        var result = Decimal()
        NSDecimalRound(&result, &source, scale, .plain)
        return result
    }

    private static func validateLength(
        _ value: String,
        field: NativeInvoiceField,
        maximum: Int
    ) throws {
        guard value.count <= maximum else {
            throw NativeInvoiceError.fieldTooLong(field: field, maximumCharacters: maximum)
        }
    }

    private static func normalizedText(_ value: String) -> String {
        let normalizedNewlines = value.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "\t", with: " ")
        let scalars = normalizedNewlines.unicodeScalars.filter { scalar in
            scalar == "\n" || !CharacterSet.controlCharacters.contains(scalar)
        }
        return String(String.UnicodeScalarView(scalars))
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

public enum NativeInvoiceProcessor {
    public static func generate(
        _ draft: NativeInvoiceDraft,
        locale: NativeInvoiceLocale
    ) async throws -> NativeInvoiceArtifact {
        let worker = Task.detached(priority: .userInitiated) {
            try generateSynchronously(draft, locale: locale)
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

    private static func generateSynchronously(
        _ draft: NativeInvoiceDraft,
        locale: NativeInvoiceLocale,
        fileManager: FileManager = .default
    ) throws -> NativeInvoiceArtifact {
        try Task.checkCancellation()
        let invoice = try NativeInvoiceService.validate(draft)
        let copy = NativeInvoicePDFCopy(locale: locale)
        let plan = try NativeInvoicePDFPlanner(copy: copy, locale: locale).plan(invoice)
        try Task.checkCancellation()

        let conservativeEstimate = UInt64(plan.pages.count) * 768 * 1_024
            + UInt64(invoice.totalUTF8Bytes) * 32
        guard conservativeEstimate <= NativeInvoiceLimits.maximumOutputBytes else {
            throw NativeInvoiceError.outputTooLarge(maximumBytes: NativeInvoiceLimits.maximumOutputBytes)
        }

        let root = TemporaryFiles.directory(fileManager: fileManager)
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        let session = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try fileManager.createDirectory(at: session, withIntermediateDirectories: true)
            #if os(iOS)
            try fileManager.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: session.path
            )
            #endif
            let filename = TemporaryFiles.safeFilename(
                "\(copy.filenamePrefix)-\(filenamePart(invoice.invoiceNumber)).pdf"
            )
            let destination = session.appendingPathComponent(filename, isDirectory: false)
            try NativeInvoicePDFRenderer.render(
                plan: plan,
                invoice: invoice,
                copy: copy,
                to: destination,
                fileManager: fileManager
            )
            try Task.checkCancellation()
            let attributes = try fileManager.attributesOfItem(atPath: destination.path)
            guard let rawSize = attributes[.size] as? NSNumber else {
                throw NativeInvoiceError.outputFailed
            }
            let byteCount = rawSize.uint64Value
            guard byteCount > 0 else { throw NativeInvoiceError.outputFailed }
            guard byteCount <= NativeInvoiceLimits.maximumOutputBytes else {
                throw NativeInvoiceError.outputTooLarge(maximumBytes: NativeInvoiceLimits.maximumOutputBytes)
            }
            guard let pdf = CGPDFDocument(destination as CFURL),
                  pdf.numberOfPages == plan.pages.count else {
                throw NativeInvoiceError.outputFailed
            }
            #if os(iOS)
            try fileManager.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: destination.path
            )
            #endif
            return NativeInvoiceArtifact(
                url: destination,
                filename: filename,
                byteCount: byteCount,
                pageCount: plan.pages.count,
                totals: invoice.totals
            )
        } catch {
            try? fileManager.removeItem(at: session)
            throw error
        }
    }

    private static func filenamePart(_ value: String) -> String {
        let folded = value.folding(
            options: [.diacriticInsensitive, .widthInsensitive],
            locale: Locale(identifier: "en_US_POSIX")
        )
            .lowercased()
        let allowed = CharacterSet.alphanumerics
        var result = ""
        var lastWasDash = false
        for scalar in folded.unicodeScalars {
            if allowed.contains(scalar) {
                result.unicodeScalars.append(scalar)
                lastWasDash = false
            } else if !lastWasDash, !result.isEmpty {
                result.append("-")
                lastWasDash = true
            }
            if result.count >= 60 { break }
        }
        result = result.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return result.isEmpty ? "pdf" : result
    }
}

private struct NativeInvoicePDFCopy {
    let invoiceHeading: String
    let invoiceNumber: String
    let invoiceDate: String
    let dueDate: String
    let sender: String
    let recipient: String
    let description: String
    let quantity: String
    let unitPrice: String
    let amount: String
    let net: String
    let vat: String
    let total: String
    let payment: String
    let note: String
    let page: String
    let continuation: String
    let section19Notice: String
    let subject: String
    let filenamePrefix: String

    init(locale: NativeInvoiceLocale) {
        switch locale {
        case .de:
            invoiceHeading = "RECHNUNG"
            invoiceNumber = "RECHNUNGSNUMMER"
            invoiceDate = "RECHNUNGSDATUM"
            dueDate = "FÄLLIG AM"
            sender = "ABSENDER"
            recipient = "EMPFÄNGER"
            description = "BESCHREIBUNG"
            quantity = "MENGE"
            unitPrice = "EINZELPREIS"
            amount = "SUMME"
            net = "Netto"
            vat = "Umsatzsteuer (0 %)"
            total = "Gesamt"
            payment = "ZAHLUNGSANGABEN"
            note = "NOTIZ"
            page = "Seite"
            continuation = "Fortsetzung"
            section19Notice = "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet."
            subject = "Lokal erstellte Rechnung"
            filenamePrefix = "rechnung"
        case .en:
            invoiceHeading = "INVOICE"
            invoiceNumber = "INVOICE NUMBER"
            invoiceDate = "INVOICE DATE"
            dueDate = "DUE DATE"
            sender = "SENDER"
            recipient = "RECIPIENT"
            description = "DESCRIPTION"
            quantity = "QUANTITY"
            unitPrice = "UNIT PRICE"
            amount = "AMOUNT"
            net = "Net"
            vat = "VAT (0%)"
            total = "Total"
            payment = "PAYMENT DETAILS"
            note = "NOTE"
            page = "Page"
            continuation = "continued"
            section19Notice = "No VAT is charged under section 19 of the German VAT Act (UStG)."
            subject = "Invoice created locally"
            filenamePrefix = "invoice"
        }
    }
}

private enum NativeInvoicePDFCommand {
    case text(value: String, x: CGFloat, top: CGFloat, size: CGFloat, bold: Bool, gray: CGFloat)
    case rule(left: CGFloat, right: CGFloat, top: CGFloat, width: CGFloat, gray: CGFloat)
}

private struct NativeInvoicePDFPlan {
    var pages: [[NativeInvoicePDFCommand]]
}

private final class NativeInvoicePDFPlanner {
    private static let pageWidth: CGFloat = 595.28
    private static let pageHeight: CGFloat = 841.89
    private static let margin: CGFloat = 44
    private static let contentBottom: CGFloat = 790

    private let copy: NativeInvoicePDFCopy
    private let locale: NativeInvoiceLocale
    private let regular = CTFontCreateUIFontForLanguage(.system, 10, nil)
        ?? CTFontCreateWithName("Helvetica" as CFString, 10, nil)
    private let bold = CTFontCreateUIFontForLanguage(.emphasizedSystem, 10, nil)
        ?? CTFontCreateWithName("Helvetica-Bold" as CFString, 10, nil)
    private var pages: [[NativeInvoicePDFCommand]] = []
    private var y: CGFloat = 44

    init(copy: NativeInvoicePDFCopy, locale: NativeInvoiceLocale) {
        self.copy = copy
        self.locale = locale
    }

    func plan(_ invoice: NativeInvoiceDocument) throws -> NativeInvoicePDFPlan {
        try startPage(continuation: false)
        appendText(copy.invoiceHeading, x: Self.margin, top: y, size: 25, bold: true)
        y += 39
        try addMetadata(label: copy.invoiceNumber, value: invoice.invoiceNumber)
        try addMetadata(label: copy.invoiceDate, value: invoice.invoiceDate.formatted(for: locale))
        try addMetadata(label: copy.dueDate, value: invoice.dueDate.formatted(for: locale))
        appendRule(top: y + 1, gray: 0)
        y += 22
        try addSection(title: copy.sender, text: invoice.sender)
        try addSection(title: copy.recipient, text: invoice.recipient)
        try ensureSpace(42)
        appendRule(top: y, gray: 0)
        y += 22
        try addTableHeader()
        for line in invoice.lines {
            try Task.checkCancellation()
            try addTableRow(line)
        }
        y += 13
        try addTotals(invoice.totals)
        if !invoice.paymentDetails.isEmpty {
            try addSection(title: copy.payment, text: invoice.paymentDetails)
        }
        if !invoice.note.isEmpty {
            try addSection(title: copy.note, text: invoice.note)
        }
        return NativeInvoicePDFPlan(pages: pages)
    }

    private func addMetadata(label: String, value: String) throws {
        let lines = wrap(value, size: 9, maximumWidth: Self.pageWidth - Self.margin * 2 - 150)
        let required = 13 + CGFloat(max(1, lines.count)) * 12
        try ensureSpace(required)
        appendText(label, x: Self.margin, top: y, size: 7.5, bold: true, gray: 0.45)
        let valueX = Self.margin + 150
        for (index, line) in lines.enumerated() {
            appendText(line, x: valueX, top: y + CGFloat(index) * 12, size: 9, bold: false)
        }
        y += required
    }

    private func addSection(title: String, text: String) throws {
        try ensureSpace(34)
        appendText(title, x: Self.margin, top: y, size: 7.8, bold: true, gray: 0.45)
        y += 18
        let lines = wrap(text, size: 9.3, maximumWidth: Self.pageWidth - Self.margin * 2)
        for line in lines {
            try ensureSpace(14)
            appendText(line, x: Self.margin, top: y, size: 9.3, bold: false)
            y += 13
        }
        y += 13
    }

    private func addTableHeader() throws {
        try ensureSpace(32)
        appendText(copy.description, x: Self.margin, top: y, size: 7.2, bold: true, gray: 0.45)
        appendRight(copy.quantity, right: 365, top: y, size: 7.2, bold: true, gray: 0.45, maximumWidth: 60)
        appendRight(copy.unitPrice, right: 463, top: y, size: 7.2, bold: true, gray: 0.45, maximumWidth: 92)
        appendRight(copy.amount, right: Self.pageWidth - Self.margin, top: y, size: 7.2, bold: true, gray: 0.45, maximumWidth: 82)
        y += 15
        appendRule(top: y, gray: 0)
        y += 5
    }

    private func addTableRow(_ line: NativeInvoiceLine) throws {
        var descriptionLines = wrap(line.description, size: 9, maximumWidth: 245)
        if descriptionLines.isEmpty { descriptionLines = [""] }
        var offset = 0
        while offset < descriptionLines.count {
            try Task.checkCancellation()
            if y + 27 > Self.contentBottom {
                try startPage(continuation: true)
                try addTableHeader()
            }
            let available = max(1, Int((Self.contentBottom - y - 12) / 12))
            let count = min(available, descriptionLines.count - offset)
            let segment = descriptionLines[offset..<(offset + count)]
            offset += count
            let isLast = offset == descriptionLines.count
            let textTop = y + 6
            for (index, value) in segment.enumerated() {
                appendText(value, x: Self.margin, top: textTop + CGFloat(index) * 12, size: 9, bold: false)
            }
            if isLast {
                appendRight(
                    NativeInvoiceService.formatQuantity(line.quantity, locale: locale),
                    right: 365,
                    top: textTop,
                    size: 9,
                    bold: false,
                    maximumWidth: 60
                )
                appendRight(
                    NativeInvoiceService.formatEUR(
                        cents: NSDecimalNumber(decimal: line.unitPrice * 100).int64Value,
                        locale: locale
                    ),
                    right: 463,
                    top: textTop,
                    size: 9,
                    bold: false,
                    maximumWidth: 92
                )
                appendRight(
                    NativeInvoiceService.formatEUR(cents: line.lineTotalCents, locale: locale),
                    right: Self.pageWidth - Self.margin,
                    top: textTop,
                    size: 9,
                    bold: false,
                    maximumWidth: 82
                )
            }
            y += max(27, CGFloat(count) * 12 + 12)
            if isLast {
                appendRule(top: y, width: 0.4, gray: 0.88)
            } else {
                try startPage(continuation: true)
                try addTableHeader()
            }
        }
    }

    private func addTotals(_ totals: NativeInvoiceTotals) throws {
        let notice = wrap(copy.section19Notice, size: 8.2, maximumWidth: Self.pageWidth - Self.margin * 2)
        try ensureSpace(91 + CGFloat(notice.count) * 11)
        let labelX: CGFloat = 340
        let valueRight = Self.pageWidth - Self.margin
        appendText(copy.net, x: labelX, top: y, size: 9, bold: false, gray: 0.45)
        appendRight(
            NativeInvoiceService.formatEUR(cents: totals.netCents, locale: locale),
            right: valueRight,
            top: y,
            size: 9,
            bold: false,
            maximumWidth: 120
        )
        y += 17
        appendText(copy.vat, x: labelX, top: y, size: 9, bold: false, gray: 0.45)
        appendRight(
            NativeInvoiceService.formatEUR(cents: totals.taxCents, locale: locale),
            right: valueRight,
            top: y,
            size: 9,
            bold: false,
            maximumWidth: 120
        )
        y += 16
        pages[pages.count - 1].append(.rule(
            left: labelX,
            right: valueRight,
            top: y,
            width: 0.7,
            gray: 0
        ))
        y += 9
        appendText(copy.total, x: labelX, top: y, size: 10.5, bold: true)
        appendRight(
            NativeInvoiceService.formatEUR(cents: totals.totalCents, locale: locale),
            right: valueRight,
            top: y,
            size: 10.5,
            bold: true,
            maximumWidth: 120
        )
        y += 29
        for line in notice {
            appendText(line, x: Self.margin, top: y, size: 8.2, bold: false, gray: 0.45)
            y += 11
        }
        y += 12
    }

    private func ensureSpace(_ height: CGFloat) throws {
        guard y + height > Self.contentBottom else { return }
        try startPage(continuation: true)
    }

    private func startPage(continuation: Bool) throws {
        guard pages.count < NativeInvoiceLimits.maximumPageCount else {
            throw NativeInvoiceError.pageLimitExceeded(maximumPages: NativeInvoiceLimits.maximumPageCount)
        }
        pages.append([])
        y = Self.margin
        if continuation {
            appendText(
                "\(copy.invoiceHeading) — \(copy.continuation)",
                x: Self.margin,
                top: y,
                size: 8.5,
                bold: false,
                gray: 0.45
            )
            y += 17
            appendRule(top: y, gray: 0)
            y += 20
        }
    }

    private func appendText(
        _ value: String,
        x: CGFloat,
        top: CGFloat,
        size: CGFloat,
        bold: Bool,
        gray: CGFloat = 0
    ) {
        pages[pages.count - 1].append(.text(
            value: value,
            x: x,
            top: top,
            size: size,
            bold: bold,
            gray: gray
        ))
    }

    private func appendRight(
        _ value: String,
        right: CGFloat,
        top: CGFloat,
        size: CGFloat,
        bold: Bool,
        gray: CGFloat = 0,
        maximumWidth: CGFloat
    ) {
        var fittedSize = size
        var width = textWidth(value, size: fittedSize, bold: bold)
        if width > maximumWidth {
            fittedSize = max(6.2, fittedSize * maximumWidth / width)
            width = textWidth(value, size: fittedSize, bold: bold)
        }
        appendText(value, x: right - width, top: top, size: fittedSize, bold: bold, gray: gray)
    }

    private func appendRule(top: CGFloat, width: CGFloat = 0.7, gray: CGFloat) {
        pages[pages.count - 1].append(.rule(
            left: Self.margin,
            right: Self.pageWidth - Self.margin,
            top: top,
            width: width,
            gray: gray
        ))
    }

    private func wrap(_ input: String, size: CGFloat, maximumWidth: CGFloat) -> [String] {
        var output: [String] = []
        for paragraph in input.components(separatedBy: "\n") {
            if paragraph.isEmpty {
                output.append("")
                continue
            }
            let words = paragraph.split(whereSeparator: \.isWhitespace).map(String.init)
            var line = ""
            for word in words.flatMap({ splitWideWord($0, size: size, maximumWidth: maximumWidth) }) {
                let candidate = line.isEmpty ? word : "\(line) \(word)"
                if line.isEmpty || textWidth(candidate, size: size, bold: false) <= maximumWidth {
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

    private func splitWideWord(_ word: String, size: CGFloat, maximumWidth: CGFloat) -> [String] {
        guard textWidth(word, size: size, bold: false) > maximumWidth else { return [word] }
        var output: [String] = []
        var piece = ""
        for character in word {
            let candidate = piece + String(character)
            if !piece.isEmpty, textWidth(candidate, size: size, bold: false) > maximumWidth {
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

private enum NativeInvoicePDFRenderer {
    private static let pageWidth: CGFloat = 595.28
    private static let pageHeight: CGFloat = 841.89
    private static let margin: CGFloat = 44

    static func render(
        plan: NativeInvoicePDFPlan,
        invoice: NativeInvoiceDocument,
        copy: NativeInvoicePDFCopy,
        to url: URL,
        fileManager: FileManager
    ) throws {
        var mediaBox = CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight)
        let author = invoice.sender.components(separatedBy: "\n").first ?? "WITHOUT."
        let metadata: [String: Any] = [
            kCGPDFContextTitle as String: "\(copy.invoiceHeading) \(invoice.invoiceNumber)",
            kCGPDFContextAuthor as String: author,
            kCGPDFContextSubject as String: copy.subject,
            kCGPDFContextCreator as String: "WITHOUT.",
        ]
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(
                consumer: consumer,
                mediaBox: &mediaBox,
                metadata as CFDictionary
              ) else {
            throw NativeInvoiceError.outputFailed
        }

        var closed = false
        defer {
            if !closed { context.closePDF() }
        }
        for (pageIndex, commands) in plan.pages.enumerated() {
            try Task.checkCancellation()
            context.beginPDFPage(nil as CFDictionary?)
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(mediaBox)
            for command in commands {
                try Task.checkCancellation()
                draw(command, in: context)
            }
            drawFooter(
                pageIndex: pageIndex,
                pageCount: plan.pages.count,
                copy: copy,
                in: context
            )
            context.endPDFPage()
            context.flush()
            if let rawSize = try? fileManager.attributesOfItem(atPath: url.path)[.size] as? NSNumber,
               rawSize.uint64Value > NativeInvoiceLimits.maximumOutputBytes {
                throw NativeInvoiceError.outputTooLarge(maximumBytes: NativeInvoiceLimits.maximumOutputBytes)
            }
        }
        context.closePDF()
        closed = true
        try normalizeDeterministicMetadata(at: url, fileManager: fileManager)
    }

    /// Quartz inserts the current time into the Info dictionary and derives the PDF ID from
    /// it. The generated syntax has fixed-width fields, so replacing only those bytes keeps
    /// every xref offset intact while making identical invoice inputs reproducible.
    private static func normalizeDeterministicMetadata(
        at url: URL,
        fileManager: FileManager
    ) throws {
        let attributes = try fileManager.attributesOfItem(atPath: url.path)
        guard let rawSize = attributes[.size] as? NSNumber else {
            throw NativeInvoiceError.outputFailed
        }
        let size = rawSize.uint64Value
        guard size > 0, size <= NativeInvoiceLimits.maximumOutputBytes else {
            throw NativeInvoiceError.outputTooLarge(maximumBytes: NativeInvoiceLimits.maximumOutputBytes)
        }
        // Keep an owned bounded buffer: atomically replacing a file that backs mapped Data
        // can invalidate that mapping while the write is still consuming it.
        var data = try Data(contentsOf: url)
        let fixedDate = Data("D:20000101000000Z00'00'".utf8)
        guard try replaceFixedPayload(
            after: Data("/CreationDate (".utf8),
            with: fixedDate,
            closingByte: 0x29,
            in: &data
        ), try replaceFixedPayload(
            after: Data("/ModDate (".utf8),
            with: fixedDate,
            closingByte: 0x29,
            in: &data
        ) else {
            throw NativeInvoiceError.outputFailed
        }

        let idMarker = Data("/ID [ <".utf8)
        guard let firstID = payloadRange(after: idMarker, length: 32, in: data),
              byte(after: firstID, in: data) == 0x3e,
              let secondOpen = data.range(
                of: Data([0x3c]),
                in: firstID.upperBound..<data.endIndex
              ),
              let secondIDEnd = data.index(
                secondOpen.upperBound,
                offsetBy: 32,
                limitedBy: data.endIndex
              ),
              secondIDEnd < data.endIndex,
              data[secondIDEnd] == 0x3e else {
            throw NativeInvoiceError.outputFailed
        }
        let secondID = secondOpen.upperBound..<secondIDEnd
        let zeros = Data(repeating: 0x30, count: 32)
        data.replaceSubrange(firstID, with: zeros)
        data.replaceSubrange(secondID, with: zeros)
        let identifier = SHA256.hash(data: data).prefix(16)
            .map { String(format: "%02x", $0) }
            .joined()
        let identifierData = Data(identifier.utf8)
        guard identifierData.count == 32 else { throw NativeInvoiceError.outputFailed }
        data.replaceSubrange(firstID, with: identifierData)
        data.replaceSubrange(secondID, with: identifierData)

        #if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        #else
        try data.write(to: url, options: .atomic)
        #endif
    }

    private static func replaceFixedPayload(
        after marker: Data,
        with replacement: Data,
        closingByte: UInt8,
        in data: inout Data
    ) throws -> Bool {
        guard let range = payloadRange(after: marker, length: replacement.count, in: data),
              byte(after: range, in: data) == closingByte else {
            return false
        }
        data.replaceSubrange(range, with: replacement)
        return true
    }

    private static func payloadRange(
        after marker: Data,
        length: Int,
        in data: Data
    ) -> Range<Data.Index>? {
        guard let markerRange = data.range(of: marker) else { return nil }
        let start = markerRange.upperBound
        guard let end = data.index(start, offsetBy: length, limitedBy: data.endIndex) else {
            return nil
        }
        return start..<end
    }

    private static func byte(after range: Range<Data.Index>, in data: Data) -> UInt8? {
        guard range.upperBound < data.endIndex else { return nil }
        return data[range.upperBound]
    }

    private static func draw(_ command: NativeInvoicePDFCommand, in context: CGContext) {
        switch command {
        case let .text(value, x, top, size, bold, gray):
            drawText(value, x: x, top: top, size: size, bold: bold, gray: gray, in: context)
        case let .rule(left, right, top, width, gray):
            context.saveGState()
            context.setStrokeColor(CGColor(gray: gray, alpha: 1))
            context.setLineWidth(width)
            let y = pageHeight - top
            context.move(to: CGPoint(x: left, y: y))
            context.addLine(to: CGPoint(x: right, y: y))
            context.strokePath()
            context.restoreGState()
        }
    }

    private static func drawFooter(
        pageIndex: Int,
        pageCount: Int,
        copy: NativeInvoicePDFCopy,
        in context: CGContext
    ) {
        let rule = NativeInvoicePDFCommand.rule(
            left: margin,
            right: pageWidth - margin,
            top: 806,
            width: 0.4,
            gray: 0.88
        )
        draw(rule, in: context)
        drawText(copy.invoiceHeading, x: margin, top: 817, size: 7.5, bold: false, gray: 0.45, in: context)
        let pageLabel = "\(copy.page) \(pageIndex + 1) / \(pageCount)"
        let width = textWidth(pageLabel, size: 7.5, bold: false)
        drawText(
            pageLabel,
            x: pageWidth - margin - width,
            top: 817,
            size: 7.5,
            bold: false,
            gray: 0.45,
            in: context
        )
    }

    private static func drawText(
        _ value: String,
        x: CGFloat,
        top: CGFloat,
        size: CGFloat,
        bold: Bool,
        gray: CGFloat,
        in context: CGContext
    ) {
        let fontType: CTFontUIFontType = bold ? .emphasizedSystem : .system
        let font = CTFontCreateUIFontForLanguage(fontType, size, nil)
            ?? CTFontCreateWithName((bold ? "Helvetica-Bold" : "Helvetica") as CFString, size, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: value,
            attributes: [
                NSAttributedString.Key(kCTFontAttributeName as String): font,
                NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: gray, alpha: 1),
            ]
        ))
        context.saveGState()
        context.textMatrix = .identity
        context.textPosition = CGPoint(x: x, y: pageHeight - top - size)
        CTLineDraw(line, context)
        context.restoreGState()
    }

    private static func textWidth(_ value: String, size: CGFloat, bold: Bool) -> CGFloat {
        let fontType: CTFontUIFontType = bold ? .emphasizedSystem : .system
        let font = CTFontCreateUIFontForLanguage(fontType, size, nil)
            ?? CTFontCreateWithName((bold ? "Helvetica-Bold" : "Helvetica") as CFString, size, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: value,
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
    }
}

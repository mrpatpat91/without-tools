import CoreGraphics
import CoreText
import Foundation
@preconcurrency import PDFKit

/// Limits for the intentionally small, static native PDF-form contract.
///
/// The result is rebuilt from opaque pixels.  It never copies a source PDF object,
/// annotation, action, form dictionary, attachment, metadata value, or signature.
public enum NativePDFFormLimits {
    public static let maximumInputBytes: UInt64 = 150 * 1_048_576
    public static let maximumOutputBytes: UInt64 = 256 * 1_048_576
    public static let maximumPageCount = 1_000
    public static let maximumFieldCount = 256
    public static let maximumFieldNameUTF8Bytes = 160
    public static let maximumTextValueUTF8Bytes = 8_192
    public static let maximumRasterEdge = 4_096
    public static let maximumPagePixels = 12_000_000
    public static let maximumTotalPixels = 48_000_000
    public static let targetDPI = 150
}

public enum NativePDFFormFieldKind: String, Sendable, Hashable {
    case text
    case checkbox
}

public enum NativePDFFormFieldValue: Sendable, Hashable {
    case text(String)
    case checkbox(Bool)
}

public struct NativePDFFormField: Sendable, Hashable, Identifiable {
    public let id: String
    public let kind: NativePDFFormFieldKind
    public let label: String
    public let pageNumber: Int
    public let value: NativePDFFormFieldValue
    public let maximumTextLength: Int?

    public init(
        id: String,
        kind: NativePDFFormFieldKind,
        label: String,
        pageNumber: Int,
        value: NativePDFFormFieldValue,
        maximumTextLength: Int?
    ) {
        self.id = id
        self.kind = kind
        self.label = label
        self.pageNumber = pageNumber
        self.value = value
        self.maximumTextLength = maximumTextLength
    }
}

public struct NativePDFFormUpdate: Sendable, Hashable {
    public let fieldID: String
    public let value: NativePDFFormFieldValue

    public init(fieldID: String, value: NativePDFFormFieldValue) {
        self.fieldID = fieldID
        self.value = value
    }
}

public struct NativePDFFormInspection: Sendable, Hashable {
    public let sourceByteCount: UInt64
    public let pageCount: Int
    public let fields: [NativePDFFormField]

    public init(sourceByteCount: UInt64, pageCount: Int, fields: [NativePDFFormField]) {
        self.sourceByteCount = sourceByteCount
        self.pageCount = pageCount
        self.fields = fields
    }
}

public enum NativePDFFormError: Error, LocalizedError, Equatable, Sendable {
    case unreadableInput
    case inputTooLarge(maximumBytes: UInt64)
    case encryptedPDF
    case emptyPDF
    case pageLimitExceeded(maximum: Int)
    case noSupportedFields
    case unsupportedField
    case duplicateOrMissingFieldName
    case tooManyFields(maximum: Int)
    case fieldNameTooLong(maximumBytes: Int)
    case valueTooLong(maximumBytes: Int)
    case invalidTextValue
    case readOnlyField
    case invalidUpdate
    case invalidPageDimensions
    case pagePixelLimitExceeded(maximum: Int)
    case totalPixelLimitExceeded(maximum: Int)
    case invalidFieldGeometry
    case outputTooLarge(maximumBytes: UInt64)
    case outputVerificationFailed
    case processingFailed

    public var errorDescription: String? {
        switch self {
        case .unreadableInput: "Choose a regular, readable PDF file."
        case let .inputTooLarge(maximumBytes): "The PDF exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .encryptedPDF: "Password-protected PDFs are not supported."
        case .emptyPDF: "The PDF contains no pages."
        case let .pageLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-page safety limit."
        case .noSupportedFields: "This PDF has no supported interactive form fields."
        case .unsupportedField: "This PDF contains a form field that the native editor cannot represent safely."
        case .duplicateOrMissingFieldName: "Each supported form field needs one unique field name."
        case let .tooManyFields(maximum): "The PDF exceeds the local \(maximum)-field safety limit."
        case let .fieldNameTooLong(maximumBytes): "A form-field name exceeds the local \(maximumBytes)-byte safety limit."
        case let .valueTooLong(maximumBytes): "A form value exceeds the local \(maximumBytes)-byte safety limit."
        case .invalidTextValue: "Text fields must contain plain, single-line text."
        case .readOnlyField: "This PDF contains a read-only field and cannot be edited safely."
        case .invalidUpdate: "The form changes do not match the inspected PDF fields."
        case .invalidPageDimensions: "A PDF page has invalid or unsupported dimensions."
        case let .pagePixelLimitExceeded(maximum): "A PDF page exceeds the local \(maximum)-pixel render limit."
        case let .totalPixelLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-pixel render budget."
        case .invalidFieldGeometry: "A form field has invalid or unsupported page geometry."
        case let .outputTooLarge(maximumBytes): "The completed PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .outputVerificationFailed: "The completed PDF did not pass the static-output safety check."
        case .processingFailed: "The local PDF form could not be saved."
        }
    }
}

/// Local-only PDF-form completion for a deliberately narrow AcroForm subset.
///
/// It reads only ordinary, editable, single-line text widgets and independent checkbox
/// widgets.  Save is intentionally *not* an interactive-PDF writer: every page is
/// rendered into a fresh opaque sRGB bitmap, supported values are painted into fresh
/// field boxes, and the bitmaps alone are embedded in a new PDF.  Consequently the
/// static result drops all source actions (including compressed JavaScript/XFA), form
/// dictionaries, annotations, signatures, links, attachments, metadata, searchable
/// text, vectors, transparency and accessibility tags.  There is no App Intent because
/// document-discovered fields are neither a stable typed schema nor reviewable before
/// explicit in-app confirmation.
public enum NativePDFFormService {
    public static func inspect(_ inputURL: URL) async throws -> NativePDFFormInspection {
        try await runDetached {
            let staged = try stagedInput(from: inputURL)
            defer { staged.remove() }
            let document = try openDocument(at: staged.urls[0])
            let fields = try supportedFields(in: document)
            return NativePDFFormInspection(
                sourceByteCount: staged.totalBytes,
                pageCount: document.pageCount,
                fields: fields.map(\.field)
            )
        }
    }

    public static func save(
        _ inputURL: URL,
        updates: [NativePDFFormUpdate]
    ) async throws -> NativePDFArtifact {
        try await runDetached {
            let staged = try stagedInput(from: inputURL)
            defer { staged.remove() }
            let document = try openDocument(at: staged.urls[0])
            let records = try supportedFields(in: document)
            let proposed = try validatedUpdates(updates, for: records)
            let session = try NativePDFFormOutputSession()
            do {
                return try writeStaticPDF(
                    document: document,
                    records: records,
                    proposed: proposed,
                    sourceName: inputURL.deletingPathExtension().lastPathComponent,
                    session: session
                )
            } catch {
                session.remove()
                throw error
            }
        }
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    private static func runDetached<T: Sendable>(
        _ operation: @escaping @Sendable () throws -> T
    ) async throws -> T {
        let worker = Task.detached(priority: .userInitiated) { try operation() }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    private static func stagedInput(from inputURL: URL) throws -> NativePDFInputSession {
        do {
            let staged = try NativePDFInputSession(
                inputURLs: [inputURL],
                maximumPerFileBytes: NativePDFFormLimits.maximumInputBytes,
                maximumTotalBytes: NativePDFFormLimits.maximumInputBytes
            )
            do {
                try validateStagedPDFSignature(staged.urls[0])
                return staged
            } catch {
                staged.remove()
                throw error
            }
        } catch NativePDFProcessingError.inputTooLarge {
            throw NativePDFFormError.inputTooLarge(maximumBytes: NativePDFFormLimits.maximumInputBytes)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativePDFFormError.unreadableInput
        }
    }

    /// The user-selected leaf is opened only by `NativePDFInputSession`, which uses
    /// `O_NOFOLLOW` and validates its descriptor before and after the bounded copy.
    /// This signature check therefore reads only that protected local copy.
    private static func validateStagedPDFSignature(_ stagedURL: URL) throws {
        let handle: FileHandle
        do {
            handle = try FileHandle(forReadingFrom: stagedURL)
        } catch {
            throw NativePDFFormError.unreadableInput
        }
        defer { try? handle.close() }
        let prefix = try handle.read(upToCount: 5) ?? Data()
        guard prefix == Data([0x25, 0x50, 0x44, 0x46, 0x2D]) else {
            throw NativePDFFormError.unreadableInput
        }
    }

    private static func openDocument(at url: URL) throws -> PDFDocument {
        try Task.checkCancellation()
        guard let document = PDFDocument(url: url) else { throw NativePDFFormError.unreadableInput }
        guard !document.isEncrypted, !document.isLocked else { throw NativePDFFormError.encryptedPDF }
        guard document.pageCount > 0 else { throw NativePDFFormError.emptyPDF }
        guard document.pageCount <= NativePDFFormLimits.maximumPageCount else {
            throw NativePDFFormError.pageLimitExceeded(maximum: NativePDFFormLimits.maximumPageCount)
        }
        return document
    }

    private static func supportedFields(in document: PDFDocument) throws -> [NativePDFFormRecord] {
        var records: [NativePDFFormRecord] = []
        var ids = Set<String>()
        for pageIndex in 0..<document.pageCount {
            try Task.checkCancellation()
            guard let page = document.page(at: pageIndex) else { throw NativePDFFormError.unreadableInput }
            for annotation in page.annotations where annotation.type?
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                .lowercased() == "widget" {
                try Task.checkCancellation()
                guard !annotation.isReadOnly else { throw NativePDFFormError.readOnlyField }
                guard let rawID = annotation.fieldName?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !rawID.isEmpty else {
                    throw NativePDFFormError.duplicateOrMissingFieldName
                }
                guard rawID.utf8.count <= NativePDFFormLimits.maximumFieldNameUTF8Bytes else {
                    throw NativePDFFormError.fieldNameTooLong(
                        maximumBytes: NativePDFFormLimits.maximumFieldNameUTF8Bytes
                    )
                }
                guard ids.insert(rawID).inserted else {
                    throw NativePDFFormError.duplicateOrMissingFieldName
                }
                let bounds = annotation.bounds.standardized
                guard bounds.minX.isFinite, bounds.minY.isFinite,
                      bounds.width.isFinite, bounds.height.isFinite,
                      bounds.width > 0, bounds.height > 0 else {
                    throw NativePDFFormError.invalidFieldGeometry
                }
                let kind: NativePDFFormFieldKind
                let value: NativePDFFormFieldValue
                let maximumTextLength: Int?
                switch annotation.widgetFieldType {
                case .text:
                    guard !annotation.isPasswordField, !annotation.isMultiline else {
                        throw NativePDFFormError.unsupportedField
                    }
                    let text = annotation.widgetStringValue ?? ""
                    try validateText(text, maximumLength: annotation.maximumLength > 0 ? annotation.maximumLength : nil)
                    kind = .text
                    value = .text(text)
                    maximumTextLength = annotation.maximumLength > 0 ? annotation.maximumLength : nil
                case .button where annotation.widgetControlType.rawValue == 2:
                    kind = .checkbox
                    value = .checkbox(annotation.buttonWidgetState.rawValue == 1)
                    maximumTextLength = nil
                default:
                    throw NativePDFFormError.unsupportedField
                }
                guard records.count < NativePDFFormLimits.maximumFieldCount else {
                    throw NativePDFFormError.tooManyFields(maximum: NativePDFFormLimits.maximumFieldCount)
                }
                records.append(NativePDFFormRecord(
                    pageIndex: pageIndex,
                    bounds: bounds,
                    field: NativePDFFormField(
                        id: rawID,
                        kind: kind,
                        label: rawID,
                        pageNumber: pageIndex + 1,
                        value: value,
                        maximumTextLength: maximumTextLength
                    )
                ))
            }
        }
        guard !records.isEmpty else { throw NativePDFFormError.noSupportedFields }
        return records
    }

    private static func validatedUpdates(
        _ updates: [NativePDFFormUpdate],
        for records: [NativePDFFormRecord]
    ) throws -> [String: NativePDFFormFieldValue] {
        let fields = Dictionary(uniqueKeysWithValues: records.map { ($0.field.id, $0.field) })
        var proposed: [String: NativePDFFormFieldValue] = [:]
        for update in updates {
            try Task.checkCancellation()
            guard let field = fields[update.fieldID], proposed[update.fieldID] == nil else {
                throw NativePDFFormError.invalidUpdate
            }
            switch (field.kind, update.value) {
            case let (.text, .text(text)):
                try validateText(text, maximumLength: field.maximumTextLength)
            case (.checkbox, .checkbox):
                break
            default:
                throw NativePDFFormError.invalidUpdate
            }
            proposed[update.fieldID] = update.value
        }
        return proposed
    }

    private static func validateText(_ value: String, maximumLength: Int?) throws {
        guard value.utf8.count <= NativePDFFormLimits.maximumTextValueUTF8Bytes else {
            throw NativePDFFormError.valueTooLong(maximumBytes: NativePDFFormLimits.maximumTextValueUTF8Bytes)
        }
        guard maximumLength.map({ value.count <= $0 }) ?? true else {
            throw NativePDFFormError.valueTooLong(maximumBytes: NativePDFFormLimits.maximumTextValueUTF8Bytes)
        }
        guard !value.unicodeScalars.contains(where: { scalar in
            CharacterSet.newlines.contains(scalar) || CharacterSet.controlCharacters.contains(scalar)
        }) else {
            throw NativePDFFormError.invalidTextValue
        }
    }

    private static func writeStaticPDF(
        document: PDFDocument,
        records: [NativePDFFormRecord],
        proposed: [String: NativePDFFormFieldValue],
        sourceName: String,
        session: NativePDFFormOutputSession
    ) throws -> NativePDFArtifact {
        let partial = try session.preparePartial()
        guard let consumer = CGDataConsumer(url: partial as CFURL),
              let pdf = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw NativePDFFormError.processingFailed
        }
        var closed = false
        var totalPixels = 0
        do {
            for pageIndex in 0..<document.pageCount {
                try Task.checkCancellation()
                try autoreleasepool {
                    guard let page = document.page(at: pageIndex) else {
                        throw NativePDFFormError.unreadableInput
                    }
                    let plan = try rasterPlan(for: page)
                    guard totalPixels <= NativePDFFormLimits.maximumTotalPixels,
                          plan.pixelCount <= NativePDFFormLimits.maximumTotalPixels - totalPixels else {
                        throw NativePDFFormError.totalPixelLimitExceeded(maximum: NativePDFFormLimits.maximumTotalPixels)
                    }
                    totalPixels += plan.pixelCount
                    let fields = records.filter { $0.pageIndex == pageIndex }
                    let image = try render(
                        page: page,
                        plan: plan,
                        fields: fields,
                        proposed: proposed
                    )
                    var bounds = CGRect(x: 0, y: 0, width: plan.widthPoints, height: plan.heightPoints)
                    pdf.beginPDFPage([
                        kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
                    ] as CFDictionary)
                    pdf.interpolationQuality = .high
                    pdf.setFillColor(CGColor(gray: 1, alpha: 1))
                    pdf.fill(bounds)
                    pdf.draw(image, in: bounds)
                    pdf.endPDFPage()
                }
            }
            try Task.checkCancellation()
            pdf.closePDF()
            closed = true
            let artifact = try session.commit(
                partial,
                filename: "\(TemporaryFiles.safeFilename(sourceName))-filled-static.pdf",
                pageCount: document.pageCount
            )
            try verifyStaticOutput(artifact.url, pageCount: document.pageCount)
            try Task.checkCancellation()
            return artifact
        } catch {
            if !closed { pdf.closePDF() }
            try? FileManager.default.removeItem(at: partial)
            throw error
        }
    }

    private static func rasterPlan(for page: PDFPage) throws -> NativePDFFormRasterPlan {
        guard let pageReference = page.pageRef else { throw NativePDFFormError.unreadableInput }
        let crop = pageReference.getBoxRect(.cropBox).standardized
        guard crop.width.isFinite, crop.height.isFinite, crop.width > 0, crop.height > 0 else {
            throw NativePDFFormError.invalidPageDimensions
        }
        let rotation = ((page.rotation % 360) + 360) % 360
        let widthPoints = rotation == 90 || rotation == 270 ? crop.height : crop.width
        let heightPoints = rotation == 90 || rotation == 270 ? crop.width : crop.height
        let area = widthPoints * heightPoints
        guard area.isFinite, area > 0 else { throw NativePDFFormError.invalidPageDimensions }
        let requestedScale = CGFloat(NativePDFFormLimits.targetDPI) / 72
        let scale = min(
            requestedScale,
            CGFloat(NativePDFFormLimits.maximumRasterEdge) / widthPoints,
            CGFloat(NativePDFFormLimits.maximumRasterEdge) / heightPoints,
            sqrt(CGFloat(NativePDFFormLimits.maximumPagePixels) / area)
        )
        guard scale.isFinite, scale > 0 else { throw NativePDFFormError.invalidPageDimensions }
        let width = max(1, Int(floor(widthPoints * scale)))
        let height = max(1, Int(floor(heightPoints * scale)))
        guard width <= NativePDFFormLimits.maximumRasterEdge,
              height <= NativePDFFormLimits.maximumRasterEdge,
              width <= NativePDFFormLimits.maximumPagePixels / height else {
            throw NativePDFFormError.pagePixelLimitExceeded(maximum: NativePDFFormLimits.maximumPagePixels)
        }
        return NativePDFFormRasterPlan(
            width: width,
            height: height,
            widthPoints: widthPoints,
            heightPoints: heightPoints,
            scale: min(CGFloat(width) / widthPoints, CGFloat(height) / heightPoints),
            pixelCount: width * height
        )
    }

    private static func render(
        page: PDFPage,
        plan: NativePDFFormRasterPlan,
        fields: [NativePDFFormRecord],
        proposed: [String: NativePDFFormFieldValue]
    ) throws -> CGImage {
        guard let pageReference = page.pageRef,
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: plan.width,
                height: plan.height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
              ) else {
            throw NativePDFFormError.pagePixelLimitExceeded(maximum: NativePDFFormLimits.maximumPagePixels)
        }
        let pixelBounds = CGRect(x: 0, y: 0, width: plan.width, height: plan.height)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(pixelBounds)

        let target = CGRect(x: 0, y: 0, width: plan.widthPoints, height: plan.heightPoints)
        let transform = pageReference.getDrawingTransform(
            .cropBox,
            rect: target,
            rotate: 0,
            preserveAspectRatio: true
        )
        guard transform.a.isFinite, transform.b.isFinite, transform.c.isFinite,
              transform.d.isFinite, transform.tx.isFinite, transform.ty.isFinite else {
            throw NativePDFFormError.invalidPageDimensions
        }
        context.saveGState()
        context.scaleBy(x: plan.scale, y: plan.scale)
        context.concatenate(transform)
        context.drawPDFPage(pageReference)
        context.restoreGState()

        for record in fields {
            try Task.checkCancellation()
            let fieldRect = record.bounds
                .applying(transform)
                .applying(CGAffineTransform(scaleX: plan.scale, y: plan.scale))
                .standardized
                .integral
                .intersection(pixelBounds)
            guard !fieldRect.isNull, !fieldRect.isEmpty else {
                throw NativePDFFormError.invalidFieldGeometry
            }
            let value = proposed[record.field.id] ?? record.field.value
            switch (record.field.kind, value) {
            case let (.text, .text(text)):
                drawTextField(text, in: fieldRect, context: context, scale: plan.scale)
            case let (.checkbox, .checkbox(isChecked)):
                drawCheckbox(isChecked, in: fieldRect, context: context, scale: plan.scale)
            default:
                throw NativePDFFormError.invalidUpdate
            }
        }
        guard let image = context.makeImage() else { throw NativePDFFormError.processingFailed }
        return image
    }

    private static func drawTextField(_ text: String, in rect: CGRect, context: CGContext, scale: CGFloat) {
        let borderWidth = max(1, scale)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(rect)
        context.setStrokeColor(CGColor(gray: 0.25, alpha: 1))
        context.setLineWidth(borderWidth)
        context.stroke(rect.insetBy(dx: borderWidth / 2, dy: borderWidth / 2))
        guard !text.isEmpty else { return }
        let padding = max(2 * scale, borderWidth * 2)
        let textBounds = rect.insetBy(dx: padding, dy: padding)
        guard textBounds.width > 0, textBounds.height > 0 else { return }
        let fontSize = min(max(7 * scale, textBounds.height * 0.62), 18 * scale)
        let font = CTFontCreateUIFontForLanguage(.system, fontSize, nil)
            ?? CTFontCreateWithName("Helvetica" as CFString, fontSize, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: text,
            attributes: [
                NSAttributedString.Key(kCTFontAttributeName as String): font,
                NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0, alpha: 1),
            ]
        ))
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        var leading: CGFloat = 0
        _ = CTLineGetTypographicBounds(line, &ascent, &descent, &leading)
        context.saveGState()
        context.clip(to: textBounds)
        context.textPosition = CGPoint(
            x: textBounds.minX,
            y: textBounds.midY - (ascent + descent + leading) / 2 + descent
        )
        CTLineDraw(line, context)
        context.restoreGState()
    }

    private static func drawCheckbox(_ isChecked: Bool, in rect: CGRect, context: CGContext, scale: CGFloat) {
        let borderWidth = max(1, scale)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(rect)
        context.setStrokeColor(CGColor(gray: 0.15, alpha: 1))
        context.setLineWidth(borderWidth)
        context.stroke(rect.insetBy(dx: borderWidth / 2, dy: borderWidth / 2))
        guard isChecked else { return }
        let inset = max(3 * scale, min(rect.width, rect.height) * 0.2)
        let mark = rect.insetBy(dx: inset, dy: inset)
        guard mark.width > 0, mark.height > 0 else { return }
        context.setLineCap(.round)
        context.setLineJoin(.round)
        context.setStrokeColor(CGColor(gray: 0, alpha: 1))
        context.setLineWidth(max(1.5 * scale, min(mark.width, mark.height) * 0.16))
        context.move(to: CGPoint(x: mark.minX, y: mark.midY))
        context.addLine(to: CGPoint(x: mark.midX - mark.width * 0.1, y: mark.minY))
        context.addLine(to: CGPoint(x: mark.maxX, y: mark.maxY))
        context.strokePath()
    }

    public static func verifyStaticOutput(_ url: URL, pageCount: Int) throws {
        guard let document = PDFDocument(url: url),
              !document.isEncrypted,
              !document.isLocked,
              document.pageCount == pageCount else {
            throw NativePDFFormError.outputVerificationFailed
        }
        for pageIndex in 0..<pageCount {
            try Task.checkCancellation()
            guard let page = document.page(at: pageIndex),
                  page.annotations.isEmpty,
                  (page.string ?? "").isEmpty else {
                throw NativePDFFormError.outputVerificationFailed
            }
        }
        let bytes: Data
        do {
            bytes = try Data(contentsOf: url, options: [.mappedIfSafe])
        } catch {
            throw NativePDFFormError.outputVerificationFailed
        }
        let forbidden = [
            "/AcroForm", "/XFA", "/JavaScript", "/JS", "/Sig", "/Annots",
            "/EmbeddedFiles", "/Filespec", "/URI", "/Launch",
        ].map { Data($0.utf8) }
        guard !forbidden.contains(where: { bytes.range(of: $0) != nil }) else {
            throw NativePDFFormError.outputVerificationFailed
        }
    }
}

private struct NativePDFFormRecord {
    let pageIndex: Int
    let bounds: CGRect
    let field: NativePDFFormField
}

private struct NativePDFFormRasterPlan {
    let width: Int
    let height: Int
    let widthPoints: CGFloat
    let heightPoints: CGFloat
    let scale: CGFloat
    let pixelCount: Int
}

private final class NativePDFFormOutputSession {
    private let fileManager: FileManager
    private let directory: URL

    init(fileManager: FileManager = .default) throws {
        self.fileManager = fileManager
        let root = TemporaryFiles.directory(fileManager: fileManager)
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: directory.path)
        #endif
    }

    func preparePartial() throws -> URL {
        let partial = directory.appendingPathComponent(".\(UUID().uuidString).partial", isDirectory: false)
        guard fileManager.createFile(atPath: partial.path, contents: Data()) else {
            throw NativePDFFormError.processingFailed
        }
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partial.path)
        #endif
        return partial
    }

    func commit(_ partial: URL, filename: String, pageCount: Int) throws -> NativePDFArtifact {
        try Task.checkCancellation()
        let values = try partial.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard values.isRegularFile == true, let signedSize = values.fileSize, signedSize > 0 else {
            throw NativePDFFormError.processingFailed
        }
        let size = UInt64(signedSize)
        guard size <= NativePDFFormLimits.maximumOutputBytes else {
            throw NativePDFFormError.outputTooLarge(maximumBytes: NativePDFFormLimits.maximumOutputBytes)
        }
        let safe = TemporaryFiles.safeFilename(filename)
        let destination = directory.appendingPathComponent(safe, isDirectory: false)
        guard !fileManager.fileExists(atPath: destination.path) else {
            throw NativePDFFormError.processingFailed
        }
        try fileManager.moveItem(at: partial, to: destination)
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        #endif
        return NativePDFArtifact(
            url: destination,
            filename: safe,
            contentType: "application/pdf",
            byteCount: size,
            pageCount: pageCount
        )
    }

    func remove() {
        try? fileManager.removeItem(at: directory)
    }
}

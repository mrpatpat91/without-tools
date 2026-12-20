import CoreGraphics
import CoreText
import Foundation
import ImageIO
@preconcurrency import PDFKit
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import WithoutCore
#if canImport(AppKit)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif

struct NativePDFProcessorTests {
    @Test
    func parsesRangesAndRejectsMalformedSelections() throws {
        let ranges = try NativePDFProcessor.parsePageRanges(" 1-3, 5, 7 - 8 ", pageCount: 8)
        #expect(ranges == [
            NativePDFPageRange(firstPage: 1, lastPage: 3),
            NativePDFPageRange(firstPage: 5, lastPage: 5),
            NativePDFPageRange(firstPage: 7, lastPage: 8),
        ])
        #expect(throws: NativePDFProcessingError.invalidPageRange) {
            try NativePDFProcessor.parsePageRanges("3-1", pageCount: 3)
        }
        #expect(throws: NativePDFProcessingError.pageRangeOutOfBounds(pageCount: 3)) {
            try NativePDFProcessor.parsePageRanges("4", pageCount: 3)
        }
        #expect(throws: NativePDFProcessingError.invalidPageRange) {
            try NativePDFProcessor.parsePageRanges(String(repeating: "1", count: 257), pageCount: 3)
        }
    }

    @Test
    func enforcesAggregateStagingLimitsWhileCopyingAndCleansPartialFiles() throws {
        let workspace = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-staging-test-\(UUID().uuidString)", isDirectory: true)
        let sources = workspace.appendingPathComponent("sources", isDirectory: true)
        let staging = workspace.appendingPathComponent("staging", isDirectory: true)
        try FileManager.default.createDirectory(at: sources, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: workspace) }
        let first = sources.appendingPathComponent("first.pdf")
        let second = sources.appendingPathComponent("second.pdf")
        try Data(repeating: 0x41, count: 6).write(to: first)
        try Data(repeating: 0x42, count: 6).write(to: second)

        #expect(throws: NativePDFProcessingError.totalInputTooLarge(maximumBytes: 10)) {
            _ = try NativePDFInputSession(
                inputURLs: [first, second],
                maximumPerFileBytes: 10,
                maximumTotalBytes: 10,
                stagingRoot: staging
            )
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)

        #expect(throws: NativePDFProcessingError.inputTooLarge(maximumBytes: 5)) {
            _ = try NativePDFInputSession(
                inputURLs: [first],
                maximumPerFileBytes: 5,
                maximumTotalBytes: 10,
                stagingRoot: staging
            )
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)

        let successful = try NativePDFInputSession(
            inputURLs: [first, second],
            maximumPerFileBytes: 6,
            maximumTotalBytes: 12,
            stagingRoot: staging
        )
        #expect(successful.totalBytes == 12)
        successful.remove()
        #expect(try FileManager.default.contentsOfDirectory(atPath: staging.path).isEmpty)
    }

    @Test
    func appliesTheStricterPDFSerializationEstimateBeforeWriting() throws {
        #expect(NativePDFSerializationSafety.proportionalSourceBytes(
            totalInputBytes: 100,
            sourcePageCount: 3,
            outputPageCount: 2
        ) == 67)

        try NativePDFSerializationSafety.validate(
            estimatedSourceBytes: 10_000,
            pageCount: 1,
            committedOutputBytes: 1_000,
            maximumEstimateBytes: 40_000
        )
        #expect(throws: NativePDFProcessingError.outputTooLarge(maximumBytes: 40_000)) {
            try NativePDFSerializationSafety.validate(
                estimatedSourceBytes: 10_000,
                pageCount: 1,
                committedOutputBytes: 4_000,
                maximumEstimateBytes: 40_000
            )
        }
        #expect(throws: NativePDFProcessingError.outputTooLarge(maximumBytes: 40_000)) {
            try NativePDFSerializationSafety.validate(
                estimatedSourceBytes: .max,
                pageCount: 1,
                committedOutputBytes: 0,
                maximumEstimateBytes: 40_000
            )
        }
    }

    @Test
    func mergesSplitsExtractsAndEditsPagesWithoutRasterising() async throws {
        let first = try makePDF([TestPage(text: "First")])
        let second = try makePDF([TestPage(text: "Second"), TestPage(text: "Third")])
        defer { removeInputs([first, second]) }

        let merged = try await NativePDFProcessor.merge([first, second])
        defer { NativePDFProcessor.removeOutput(containing: merged.url) }
        let mergedDocument = try openedPDF(merged.url)
        #expect(mergedDocument.pageCount == 3)
        #expect(pageTexts(mergedDocument).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            == ["First", "Second", "Third"])

        let each = try await NativePDFProcessor.split(merged.url, mode: .eachPage)
        #expect(each.count == 3)
        #expect(each.allSatisfy { $0.contentType == "application/pdf" && $0.pageCount == 1 })
        #expect(pageTexts(try openedPDF(each[2].url)).first?.contains("Third") == true)
        NativePDFProcessor.removeOutput(containing: each[0].url)
        #expect(each.allSatisfy { !FileManager.default.fileExists(atPath: $0.url.path) })

        let ranged = try await NativePDFProcessor.split(merged.url, mode: .ranges("1-2, 3"))
        #expect(ranged.map(\.pageCount) == [2, 1])
        NativePDFProcessor.removeOutput(containing: ranged[0].url)

        let extracted = try await NativePDFProcessor.extractPages(merged.url, ranges: "3, 1-2, 2")
        #expect(extracted.pageCount == 3)
        #expect(pageTexts(try openedPDF(extracted.url)).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            == ["First", "Second", "Third"])
        NativePDFProcessor.removeOutput(containing: extracted.url)

        let edited = try await NativePDFProcessor.editPages(merged.url, plan: [
            NativePDFPageEdit(sourcePageNumber: 3, clockwiseRotationDegrees: 90),
            NativePDFPageEdit(sourcePageNumber: 1),
        ])
        defer { NativePDFProcessor.removeOutput(containing: edited.url) }
        let editedDocument = try openedPDF(edited.url)
        #expect(editedDocument.pageCount == 2)
        #expect(editedDocument.page(at: 0)?.string?.contains("Third") == true)
        #expect(editedDocument.page(at: 0)?.rotation == 90)
        #expect(editedDocument.page(at: 1)?.string?.contains("First") == true)
    }

    @Test
    func rendersJPGAndPNGPixelsWithinTheSharedCanvasLimits() async throws {
        let input = try makePDF([
            TestPage(text: "Small", width: 72, height: 144),
            TestPage(text: "Wide", width: 6_000, height: 3_000),
        ])
        defer { removeInputs([input]) }

        let jpg = try await NativePDFProcessor.renderPages(input, format: .jpg, dpi: 300)
        defer { NativePDFProcessor.removeOutput(containing: jpg[0].artifact.url) }
        #expect(jpg.count == 2)
        #expect(jpg[0].width == 300)
        #expect(jpg[0].height == 600)
        #expect(!jpg[0].resolutionWasLimited)
        #expect(jpg[1].resolutionWasLimited)
        #expect(jpg[1].width <= NativePDFLimits.maximumRasterEdge)
        #expect(jpg[1].height <= NativePDFLimits.maximumRasterEdge)
        #expect(jpg[1].width * jpg[1].height <= NativePDFLimits.maximumRasterPixels)
        let dimensions = imageDimensions(jpg[1].artifact.url)
        #expect(dimensions?.0 == jpg[1].width)
        #expect(dimensions?.1 == jpg[1].height)
        #expect(try Data(contentsOf: jpg[0].artifact.url).starts(with: [0xff, 0xd8]))

        let png = try await NativePDFProcessor.renderPages(input, format: .png, dpi: 96)
        defer { NativePDFProcessor.removeOutput(containing: png[0].artifact.url) }
        #expect(png.count == 2)
        #expect(try Data(contentsOf: png[0].artifact.url).starts(with: [0x89, 0x50, 0x4e, 0x47]))
    }

    @Test
    func extractsSearchableTextAndComparesItAtWordLevel() async throws {
        let left = try makePDF([TestPage(text: "Alpha beta"), TestPage(text: "Same ending")])
        let right = try makePDF([TestPage(text: "Alpha gamma"), TestPage(text: "Same ending")])
        defer { removeInputs([left, right]) }

        let extraction = try await NativePDFProcessor.extractSearchableText(left, language: .en)
        defer { NativePDFProcessor.removeOutput(containing: extraction.textArtifact.url) }
        #expect(extraction.pages.count == 2)
        #expect(extraction.hasSearchableText)
        #expect(extraction.formattedText.contains("--- Page 2 ---"))
        #expect(extraction.formattedText.contains("Same ending"))
        #expect(String(decoding: try Data(contentsOf: extraction.textArtifact.url), as: UTF8.self)
            == extraction.formattedText)

        let comparison = try await NativePDFProcessor.compareSearchableText(left, right)
        #expect(!comparison.isIdentical)
        #expect(comparison.addedBlockCount == 1)
        #expect(comparison.removedBlockCount == 1)
        #expect(comparison.inlineChanges.contains { $0.kind == .removed && $0.text.contains("beta") })
        #expect(comparison.inlineChanges.contains { $0.kind == .added && $0.text.contains("gamma") })
        #expect(comparison.leftChanges.map(\.text).joined().contains("Alpha beta"))
        #expect(comparison.rightChanges.map(\.text).joined().contains("Alpha gamma"))

        let identical = try NativePDFProcessor.compareExtractedText("eins zwei", "eins zwei")
        #expect(identical.isIdentical)
        #expect(identical.inlineChanges == [NativePDFTextChange(kind: .unchanged, text: "eins zwei")])

        let coarsened = try NativePDFProcessor.compareExtractedText(
            Array(repeating: "alpha", count: 1_000).joined(separator: " "),
            Array(repeating: "beta", count: 1_000).joined(separator: " ")
        )
        #expect(coarsened.containsCoarsenedRegions)
        #expect(coarsened.addedBlockCount == 1)
        #expect(coarsened.removedBlockCount == 1)
    }

    @Test
    func addsVectorTextOverlaysAndEditsDocumentInformation() async throws {
        let input = try makePDF(
            [TestPage(text: "Original one"), TestPage(text: "Original two")],
            attributes: [
                PDFDocumentAttribute.titleAttribute: "Old title",
                PDFDocumentAttribute.authorAttribute: "Old author",
                PDFDocumentAttribute.subjectAttribute: "Old subject",
                PDFDocumentAttribute.keywordsAttribute: ["old", "private"],
            ]
        )
        defer { removeInputs([input]) }

        let watermark = try await NativePDFProcessor.addWatermark(
            input,
            options: NativePDFWatermarkOptions(text: "CONFIDENTIAL", position: .diagonal, opacityPercent: 35)
        )
        defer { NativePDFProcessor.removeOutput(containing: watermark.url) }
        let watermarkedDocument = try openedPDF(watermark.url)
        #expect(watermarkedDocument.pageCount == 2)
        #expect(watermarkedDocument.page(at: 0)?.string?.contains("Original one") == true)
        #expect(watermarkedDocument.page(at: 0)?.string?.contains("CONFIDENTIAL") == true)

        let numbered = try await NativePDFProcessor.addPageNumbers(
            input,
            options: NativePDFPageNumberOptions(
                position: .bottomRight,
                startNumber: 5,
                style: .pageOfTotal,
                language: .en
            )
        )
        defer { NativePDFProcessor.removeOutput(containing: numbered.url) }
        let numberedDocument = try openedPDF(numbered.url)
        #expect(numberedDocument.page(at: 0)?.string?.contains("Page 5 of 6") == true)
        #expect(numberedDocument.page(at: 1)?.string?.contains("Page 6 of 6") == true)

        let updated = try await NativePDFProcessor.editMetadata(
            input,
            update: .replace(NativePDFMetadataFields(
                title: "  New   title ",
                author: "New author",
                subject: "New subject",
                keywords: [" Local ", "local", "Private"]
            ))
        )
        defer { NativePDFProcessor.removeOutput(containing: updated.url) }
        let updatedAttributes = try openedPDF(updated.url).documentAttributes ?? [:]
        #expect(updatedAttributes[PDFDocumentAttribute.titleAttribute] as? String == "New title")
        #expect(updatedAttributes[PDFDocumentAttribute.authorAttribute] as? String == "New author")
        #expect(updatedAttributes[PDFDocumentAttribute.subjectAttribute] as? String == "New subject")
        #expect(updatedAttributes[PDFDocumentAttribute.keywordsAttribute] as? [String] == ["Local", "Private"])
        let readBack = try await NativePDFProcessor.readMetadata(updated.url)
        #expect(readBack == NativePDFMetadataFields(
            title: "New title",
            author: "New author",
            subject: "New subject",
            keywords: ["Local", "Private"]
        ))

        let removed = try await NativePDFProcessor.editMetadata(input, update: .removeDocumentInformation)
        defer { NativePDFProcessor.removeOutput(containing: removed.url) }
        let removedAttributes = try openedPDF(removed.url).documentAttributes ?? [:]
        #expect(removedAttributes[PDFDocumentAttribute.titleAttribute] == nil)
        #expect(removedAttributes[PDFDocumentAttribute.authorAttribute] == nil)
        #expect(removedAttributes[PDFDocumentAttribute.subjectAttribute] == nil)
        #expect(removedAttributes[PDFDocumentAttribute.keywordsAttribute] == nil)
    }

    @Test
    func addsOneStaticVisibleTypedNameMarkWithinTheSelectedCropBox() async throws {
        let input = try makePDF([
            TestPage(text: "First page", width: 360, height: 240),
            TestPage(text: "Second page", width: 360, height: 240),
        ])
        defer { removeInputs([input]) }
        let sourceBytes = try Data(contentsOf: input)

        let signed = try await NativePDFProcessor.addVisibleSignature(
            input,
            options: NativePDFSignatureOptions(
                text: "A. Example",
                pageNumber: 2,
                position: .bottomCenter,
                sizePercent: 25
            )
        )
        defer { NativePDFProcessor.removeOutput(containing: signed.url) }
        let output = try openedPDF(signed.url)
        #expect(output.pageCount == 2)
        #expect(!(output.page(at: 0)?.string?.contains("A. Example") ?? true))
        #expect(output.page(at: 1)?.string?.contains("A. Example") == true)
        #expect(output.page(at: 0)?.annotations.isEmpty == true)
        #expect(output.page(at: 1)?.annotations.isEmpty == true)
        guard let secondPage = output.page(at: 1), let reference = secondPage.pageRef else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let selections = output.findString("A. Example", withOptions: [])
        #expect(selections.count == 1)
        if let selection = selections.first {
            let bounds = selection.bounds(for: secondPage)
            #expect(reference.getBoxRect(.cropBox).contains(CGPoint(x: bounds.midX, y: bounds.midY)))
        }
        #expect(signed.filename.hasSuffix("-visible-name-mark.pdf"))
        #expect(try Data(contentsOf: input) == sourceBytes)
    }

    @Test
    func placesVisibleSignatureInsideTheVisibleCropForEveryRotationAndPlacement() async throws {
        for rotation in [0, 90, 180, 270] {
            for placement in NativePDFSignaturePosition.allCases {
                let input = try makeOffsetCroppedPDF(rotation: rotation)
                defer { removeInputs([input]) }
                let sourceBytes = try Data(contentsOf: input)
                let signed = try await NativePDFProcessor.addVisibleSignature(
                    input,
                    options: NativePDFSignatureOptions(
                        text: "MMMMMMMM",
                        pageNumber: 1,
                        position: placement,
                        sizePercent: 20
                    )
                )
                defer { NativePDFProcessor.removeOutput(containing: signed.url) }
                let document = try openedPDF(signed.url)
                let page = try #require(document.page(at: 0))
                let reference = try #require(page.pageRef)
                let selection = try #require(document.findString("MMMMMMMM", withOptions: []).first)
                let bounds = selection.bounds(for: page).standardized
                let crop = reference.getBoxRect(.cropBox).standardized

                #expect(crop.contains(CGPoint(x: bounds.midX, y: bounds.midY)))
                #expect(bounds.maxY < crop.minY + crop.height * 0.30)
                switch placement {
                case .bottomLeft:
                    #expect(bounds.midX < crop.midX)
                case .bottomRight:
                    #expect(bounds.midX > crop.midX)
                case .bottomCenter:
                    #expect(abs(bounds.midX - crop.midX) < crop.width * 0.12)
                }
                // The text-selection geometry establishes placement; sampling the rendered
                // output makes sure that geometry corresponds to a visible painted mark.
                #expect(try renderedLuminance(around: CGPoint(x: bounds.midX, y: bounds.midY), on: page) < 0.96)
                #expect(try Data(contentsOf: input) == sourceBytes)
            }
        }
    }

    @Test
    func placesPreparedGraphicSignatureAtTheExactTopLeftNormalizedCropRectangleForEveryRotation() async throws {
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        for rotation in [0, 90, 180, 270] {
            let placement = try #require(signaturePlacement(
                graphicAspect: graphic.aspectRatio,
                uprightPageAspect: rotation == 90 || rotation == 270 ? 140.0 / 220.0 : 220.0 / 140.0,
                x: 0.13, y: 0.22, width: 0.40
            ))
            let previewPageAspect = rotation == 90 || rotation == 270 ? 140.0 / 220.0 : 220.0 / 140.0
            #expect(abs((placement.width * previewPageAspect) / placement.height - graphic.aspectRatio) < 0.000_001)
            let input = try makeOffsetCroppedPDF(rotation: rotation)
            defer { removeInputs([input]) }
            let signed = try await NativePDFProcessor.addGraphicSignature(
                input,
                options: NativePDFGraphicSignatureOptions(
                    graphic: graphic, pageNumber: 1, placement: placement
                )
            )
            defer { NativePDFProcessor.removeOutput(containing: signed.url) }
            let document = try openedPDF(signed.url)
            let page = try #require(document.page(at: 0))
            let reference = try #require(page.pageRef)
            let crop = reference.getBoxRect(.cropBox).standardized
            let expected = CGRect(
                x: crop.minX + crop.width * placement.x,
                y: crop.maxY - crop.height * (placement.y + placement.height),
                width: crop.width * placement.width,
                height: crop.height * placement.height
            )
            #expect(crop.contains(expected))
            #expect(abs(expected.width / expected.height - graphic.aspectRatio) < 0.000_001)
            #expect(try renderedLuminance(around: CGPoint(x: expected.midX, y: expected.midY), on: page) < 0.96)
        }
    }

    @Test
    func clampsGraphicSignaturePlacementWithoutChangingVisibleAspectAndRejectsMalformedExportGeometry() async throws {
        let normalizedAspectRatio = 2.0 / (220.0 / 140.0)
        let clamped = try #require(
            NativePDFSignaturePlacement(x: -2, y: 4, width: 3, height: 1.5)
                .clamped(preservingNormalizedAspectRatio: normalizedAspectRatio)
        )
        #expect(clamped.x >= 0 && clamped.y >= 0)
        #expect(clamped.x + clamped.width <= 1)
        #expect(clamped.y + clamped.height <= 1)
        #expect(abs(clamped.width / clamped.height - normalizedAspectRatio) < 0.000_001)
        #expect(NativePDFSignaturePlacement(x: .nan, y: 0, width: 0.3, height: 0.15)
            .clamped(preservingNormalizedAspectRatio: normalizedAspectRatio) == nil)
        #expect(NativePDFSignaturePlacement(x: 0, y: 0, width: .infinity, height: 0.1)
            .clamped(preservingNormalizedAspectRatio: normalizedAspectRatio) == nil)

        let input = try makePDF([TestPage(text: "Graphic signature")])
        defer { removeInputs([input]) }
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        for malformed in [
            NativePDFSignaturePlacement(x: .nan, y: 0, width: 0.4, height: 0.2),
            NativePDFSignaturePlacement(x: 0, y: .infinity, width: 0.4, height: 0.2),
            NativePDFSignaturePlacement(x: 0.8, y: 0, width: 0.4, height: 0.2),
            NativePDFSignaturePlacement(x: 0, y: 0, width: 0.4, height: 0.3),
        ] {
            await #expect(throws: NativePDFProcessingError.invalidSignature) {
                try await NativePDFProcessor.addGraphicSignature(
                    input,
                    options: NativePDFGraphicSignatureOptions(graphic: graphic, pageNumber: 1, placement: malformed)
                )
            }
        }
    }

    @Test
    func keepsAnAsymmetricGraphicSignatureUprightInsideOffsetCropBoxesAtEveryRotation() async throws {
        let graphic = try makeAsymmetricPreparedSignatureGraphic(width: 400, height: 200)
        for rotation in [0, 90, 180, 270] {
            let placement = try #require(signaturePlacement(
                graphicAspect: graphic.aspectRatio,
                uprightPageAspect: rotation == 90 || rotation == 270 ? 140.0 / 220.0 : 220.0 / 140.0,
                x: 0.18, y: 0.27, width: 0.40
            ))
            let input = try makeOffsetCroppedPDF(rotation: rotation)
            defer { removeInputs([input]) }
            let signed = try await NativePDFProcessor.addGraphicSignature(
                input,
                options: NativePDFGraphicSignatureOptions(graphic: graphic, pageNumber: 1, placement: placement)
            )
            defer { NativePDFProcessor.removeOutput(containing: signed.url) }
            let document = try openedPDF(signed.url)
            let page = try #require(document.page(at: 0))
            let crop = try #require(page.pageRef).getBoxRect(.cropBox).standardized
            let destination = CGRect(
                x: crop.minX + crop.width * placement.x,
                y: crop.maxY - crop.height * (placement.y + placement.height),
                width: crop.width * placement.width,
                height: crop.height * placement.height
            )
            // The fixture has ink only in its lower-left corner. If page rotation were
            // applied a second time to the overlay, this point would move to a different
            // corner on 90/180/270-degree pages.
            let ink = CGPoint(x: destination.minX + destination.width * 0.12, y: destination.minY + destination.height * 0.12)
            let empty = CGPoint(x: destination.maxX - destination.width * 0.12, y: destination.maxY - destination.height * 0.12)
            #expect(try renderedLuminance(around: ink, on: page) < 0.25)
            #expect(try renderedLuminance(around: empty, on: page) > 0.94)
        }
    }

    @Test
    func preservesRasterAspectForPortraitLandscapeOffsetCropAndAllQuarterTurns() async throws {
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        let inputs: [(URL, Double)] = [
            (try makePDF([TestPage(text: "portrait", width: 360, height: 720)]), 360.0 / 720.0),
            (try makePDF([TestPage(text: "landscape", width: 720, height: 360)]), 720.0 / 360.0),
        ]
        defer { removeInputs(inputs.map(\.0)) }
        for (input, pageAspect) in inputs {
            let placement = try #require(signaturePlacement(
                graphicAspect: graphic.aspectRatio, uprightPageAspect: pageAspect,
                x: 0.15, y: 0.25, width: 0.35
            ))
            // SwiftUI sizes its overlay as normalizedWidth × previewWidth and
            // normalizedHeight × previewHeight, so this is also its frame aspect.
            #expect(abs((placement.width * pageAspect) / placement.height - graphic.aspectRatio) < 0.000_001)
            let signed = try await NativePDFProcessor.addGraphicSignature(
                input, options: NativePDFGraphicSignatureOptions(graphic: graphic, pageNumber: 1, placement: placement)
            )
            defer { NativePDFProcessor.removeOutput(containing: signed.url) }
            let page = try #require(try openedPDF(signed.url).page(at: 0))
            let crop = try #require(page.pageRef).getBoxRect(.cropBox).standardized
            let destination = CGRect(
                x: crop.minX + crop.width * placement.x,
                y: crop.maxY - crop.height * (placement.y + placement.height),
                width: crop.width * placement.width,
                height: crop.height * placement.height
            )
            #expect(abs(destination.width / destination.height - graphic.aspectRatio) < 0.000_001)
        }
    }

    @Test
    func exactPreviewCropAspectSurvivesFractionalExtremeCropsAndExportsWithoutDistortion() async throws {
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        let sourceCrop = CGRect(x: 19.125, y: 23.875, width: 777.777, height: 17.333)
        for rotation in [0, 90, 180, 270] {
            let input = try makeFractionalCroppedPDF(rotation: rotation, cropBox: sourceCrop)
            defer { removeInputs([input]) }
            let preview = try await NativePDFProcessor.signaturePreview(input, pageNumber: 1)
            let expectedAspect = rotation == 90 || rotation == 270
                ? Double(sourceCrop.height / sourceCrop.width)
                : Double(sourceCrop.width / sourceCrop.height)
            #expect(abs(preview.uprightPageAspect - expectedAspect) < 1e-12)
            // This deliberately differs after the preview's integer raster rounding.
            #expect(abs(preview.uprightPageAspect - Double(preview.pixelWidth) / Double(preview.pixelHeight)) / preview.uprightPageAspect > 0.01)
            let placement = try #require(signaturePlacement(
                graphicAspect: graphic.aspectRatio,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.08, y: 0.11, width: 0.40
            ))
            let signed = try await NativePDFProcessor.addGraphicSignature(
                input, options: NativePDFGraphicSignatureOptions(graphic: graphic, pageNumber: 1, placement: placement)
            )
            defer { NativePDFProcessor.removeOutput(containing: signed.url) }
            let page = try #require(try openedPDF(signed.url).page(at: 0))
            let crop = try #require(page.pageRef).getBoxRect(.cropBox).standardized
            let destination = CGRect(
                x: crop.minX + crop.width * placement.x,
                y: crop.maxY - crop.height * (placement.y + placement.height),
                width: crop.width * placement.width,
                height: crop.height * placement.height
            )
            #expect(abs(destination.width / destination.height - graphic.aspectRatio) < 1e-9)
        }
    }

    @Test
    func validatesPreparedGraphicEnvelopeBeforeItCanReachThePDFWriter() throws {
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        let drawn = try NativePDFSignatureGraphicService.prepare(drawnPNGData: graphic.pngData)
        #expect(drawn.pixelWidth == 400)
        #expect(drawn.pixelHeight == 200)
        #expect(throws: NativePDFSignatureGraphicError.invalidImage) {
            _ = try NativePDFSignatureGraphicService.prepare(drawnPNGData: Data([0x89, 0x50, 0x4e, 0x47]))
        }
        #expect(throws: NativePDFSignatureGraphicError.preparedImageTooLarge(maximumBytes: 20 * 1_048_576)) {
            _ = try NativePDFSignatureGraphicService.prepare(
                drawnPNGData: Data(repeating: 0, count: Int(NativePDFSignatureGraphicService.maximumPreparedBytes + 1))
            )
        }
    }

    @Test
    func rejectsFullyTransparentSignaturesButKeepsOpaqueWhiteValid() async throws {
        let transparent = try makeSignatureTestPNG(width: 4, height: 3) { context, bounds in
            context.clear(bounds)
        }
        #expect(throws: NativePDFSignatureGraphicError.invalidImage) {
            _ = try NativePDFSignatureGraphicService.prepare(drawnPNGData: transparent)
        }

        let transparentURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-transparent-signature-\(UUID().uuidString).png")
        try transparent.write(to: transparentURL, options: .atomic)
        defer { try? FileManager.default.removeItem(at: transparentURL) }
        await #expect(throws: NativePDFSignatureGraphicError.invalidImage) {
            _ = try await NativePDFSignatureGraphicService.prepare(from: transparentURL)
        }

        let opaqueWhite = try makeSignatureTestPNG(width: 4, height: 3) { context, bounds in
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(bounds)
        }
        let preparedWhite = try NativePDFSignatureGraphicService.prepare(
            drawnPNGData: opaqueWhite
        )
        let whiteImage = try NativePDFSignatureGraphicService.validatePrepared(preparedWhite)
        #expect(whiteImage.width == 4)
        #expect(whiteImage.height == 3)
        let whitePixels = try renderedRGBA(whiteImage)
        #expect(stride(from: 0, to: whitePixels.count, by: 4).allSatisfy { offset in
            whitePixels[offset] >= 250
                && whitePixels[offset + 1] >= 250
                && whitePixels[offset + 2] >= 250
                && whitePixels[offset + 3] == 255
        })
    }

    @Test
    func importedSignaturePreservesAlphaStripsMetadataAndLeavesSourceUnchanged() async throws {
        let privateMarker = "private signature metadata"
        let sourceData = try makeSignatureTestPNG(
            width: 2,
            height: 1,
            metadataDescription: privateMarker
        ) { context, _ in
            context.clear(CGRect(x: 0, y: 0, width: 2, height: 1))
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: 1, height: 1))
            context.setFillColor(CGColor(gray: 0, alpha: 0.5))
            context.fill(CGRect(x: 1, y: 0, width: 1, height: 1))
        }
        let source = try #require(CGImageSourceCreateWithData(sourceData as CFData, nil))
        let sourceProperties = try #require(
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        )
        let sourcePNG = sourceProperties[kCGImagePropertyPNGDictionary] as? [CFString: Any]
        #expect(sourcePNG?[kCGImagePropertyPNGDescription] as? String == privateMarker)

        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-alpha-signature-\(UUID().uuidString).png")
        try sourceData.write(to: inputURL, options: .atomic)
        defer { try? FileManager.default.removeItem(at: inputURL) }

        let prepared = try await NativePDFSignatureGraphicService.prepare(from: inputURL)
        #expect(try Data(contentsOf: inputURL) == sourceData)
        #expect(prepared.pixelWidth == 2)
        #expect(prepared.pixelHeight == 1)

        let preparedSource = try #require(
            CGImageSourceCreateWithData(prepared.pngData as CFData, nil)
        )
        let preparedProperties = try #require(
            CGImageSourceCopyPropertiesAtIndex(preparedSource, 0, nil) as? [CFString: Any]
        )
        let preparedPNG = preparedProperties[kCGImagePropertyPNGDictionary] as? [CFString: Any]
        #expect(preparedPNG?[kCGImagePropertyPNGDescription] == nil)

        let image = try NativePDFSignatureGraphicService.validatePrepared(prepared)
        let pixels = try renderedRGBA(image)
        let offsets = stride(from: 0, to: pixels.count, by: 4)
        #expect(offsets.contains { offset in
            pixels[offset] >= 250
                && pixels[offset + 1] >= 250
                && pixels[offset + 2] >= 250
                && pixels[offset + 3] == 255
        })
        #expect(offsets.contains { offset in
            (120...136).contains(Int(pixels[offset + 3]))
        })
    }

    @Test
    func importedSignatureDiscardsEmbeddedColorProfileAndNormalizesToSRGB() async throws {
        let (sourceData, privateMarker) = try makePrivateICCSignaturePNG()
        let source = try #require(CGImageSourceCreateWithData(sourceData as CFData, nil))
        let sourceImage = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let sourceICC = try #require(sourceImage.colorSpace?.copyICCData()) as Data
        #expect(sourceICC.range(of: privateMarker) != nil)

        let inputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-profile-signature-\(UUID().uuidString).png")
        try sourceData.write(to: inputURL, options: .atomic)
        let inputPDF = try makeOffsetCroppedPDF(rotation: 0)
        defer { removeInputs([inputURL, inputPDF]) }

        let prepared = try await NativePDFSignatureGraphicService.prepare(from: inputURL)
        #expect(try Data(contentsOf: inputURL) == sourceData)
        let preparedSource = try #require(CGImageSourceCreateWithData(prepared.pngData as CFData, nil))
        let preparedProperties = try #require(
            CGImageSourceCopyPropertiesAtIndex(preparedSource, 0, nil) as? [CFString: Any]
        )
        #expect(preparedProperties[kCGImagePropertyProfileName] as? String != "SecretID42")
        let preparedImage = try NativePDFSignatureGraphicService.validatePrepared(prepared)
        let preparedICC = try #require(preparedImage.colorSpace?.copyICCData()) as Data
        let canonicalSRGB = try #require(CGColorSpace(name: CGColorSpace.sRGB)?.copyICCData()) as Data
        #expect(preparedICC.range(of: privateMarker) == nil)
        #expect(preparedICC == canonicalSRGB)

        let placement = try #require(signaturePlacement(
            graphicAspect: prepared.aspectRatio,
            uprightPageAspect: 220.0 / 140.0,
            x: 0.1,
            y: 0.1,
            width: 0.2
        ))
        let signed = try await NativePDFProcessor.addGraphicSignature(
            inputPDF,
            options: NativePDFGraphicSignatureOptions(
                graphic: prepared,
                pageNumber: 1,
                placement: placement
            )
        )
        defer { NativePDFProcessor.removeOutput(containing: signed.url) }
        let embeddedProfiles = try embeddedImageICCProfiles(in: signed.url)
        #expect(!embeddedProfiles.isEmpty)
        #expect(embeddedProfiles.allSatisfy { $0.range(of: privateMarker) == nil })
    }

    @Test
    func validatesOptionalSignatureDateAndLocationTextWithoutChangingLegacyOptions() throws {
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        let legacy = NativePDFGraphicSignatureOptions(
            graphic: graphic,
            pageNumber: 1,
            placement: .defaultPlacement
        )
        #expect(legacy.textOverlays.isEmpty)
        let legacyTyped = NativePDFSignatureOptions(
            text: "A. Example",
            pageNumber: 2,
            position: .bottomLeft,
            sizePercent: 20
        )
        #expect(legacyTyped.text == "A. Example")
        #expect(legacyTyped.pageNumber == 2)
        #expect(legacyTyped.position == .bottomLeft)
        #expect(legacyTyped.sizePercent == 20)

        #expect(try NativePDFSignatureTextService.metrics(for: "   ") == nil)
        let decomposed = "Mu\u{0308}nchen"
        let normalized = try #require(try NativePDFSignatureTextService.metrics(for: "  \(decomposed)  "))
        #expect(normalized.normalizedText == "München")
        #expect(normalized.aspectRatio.isFinite && normalized.aspectRatio > 0)
        #expect(throws: NativePDFSignatureTextError.tooLong(maximumScalars: 120)) {
            _ = try NativePDFSignatureTextService.metrics(for: String(repeating: "A", count: 121))
        }
        for invalid in ["A\nB", "A\u{0000}B", "A\u{200B}B", "A\u{202E}B", "\u{0301}"] {
            #expect(throws: NativePDFSignatureTextError.self) {
                _ = try NativePDFSignatureTextService.metrics(for: invalid)
            }
        }
    }

    @Test
    func generatedLocalizedDatesAndNonLatinLocationsUseSafeSystemFontFallback() throws {
        let instant = Date(timeIntervalSince1970: 1_786_492_800)
        let timeZone = try #require(TimeZone(secondsFromGMT: 0))
        for localeIdentifier in ["ar_EG", "he_IL", "th_TH"] {
            let locale = Locale(identifier: localeIdentifier)
            var calendar = Calendar(
                identifier: localeIdentifier == "th_TH" ? .buddhist : .gregorian
            )
            calendar.locale = locale
            calendar.timeZone = timeZone
            let generated = NativePDFSignatureTextService.generatedDateText(
                now: instant,
                locale: locale,
                calendar: calendar,
                timeZone: timeZone
            )
            #expect(!generated.isEmpty)
            #expect(!generated.unicodeScalars.contains(where: {
                [0x061C, 0x200E, 0x200F, 0x202A, 0x202B, 0x202C,
                 0x202D, 0x202E, 0x2066, 0x2067, 0x2068, 0x2069].contains($0.value)
            }))
            let metrics = try #require(
                try NativePDFSignatureTextService.metrics(for: generated)
            )
            #expect(metrics.normalizedText == generated)
            #expect(metrics.aspectRatio.isFinite && metrics.aspectRatio > 0)
        }

        for place in ["東京", "北京", "القاهرة", "ירושלים"] {
            let metrics = try #require(
                try NativePDFSignatureTextService.metrics(for: place)
            )
            #expect(metrics.normalizedText == place)
            #expect(metrics.aspectRatio.isFinite && metrics.aspectRatio > 0)
        }
        // CoreText uses LastResort when no real local font covers a scalar. A nonzero
        // LastResort glyph is still a missing-glyph box and must not pass validation.
        #expect(throws: NativePDFSignatureTextError.unsupportedGlyphs) {
            _ = try NativePDFSignatureTextService.metrics(for: "\u{11F02}")
        }

        // Direction-changing characters remain forbidden when a person enters them.
        #expect(throws: NativePDFSignatureTextError.invalidCharacters) {
            _ = try NativePDFSignatureTextService.metrics(for: "Berlin\u{200F}")
        }
    }

    @Test
    func stalePreviewCompletionCannotReplaceARapidlySelectedPage() throws {
        let firstID = try #require(UUID(uuidString: "00000000-0000-0000-0000-000000000001"))
        let secondID = try #require(UUID(uuidString: "00000000-0000-0000-0000-000000000002"))
        let first = NativePDFSignaturePreviewRequest(pageNumber: 1, id: firstID)
        let second = NativePDFSignaturePreviewRequest(pageNumber: 2, id: secondID)

        // Page 1 finishes after the person has selected/requested page 2.
        #expect(!first.accepts(
            activeRequestID: second.id,
            selectedPageNumber: 2,
            resultPageNumber: 1
        ))
        // Even the active token cannot accept a raster for the wrong returned page.
        #expect(!second.accepts(
            activeRequestID: second.id,
            selectedPageNumber: 2,
            resultPageNumber: 1
        ))
        // A selection change invalidates the old result even before a new request starts.
        #expect(!first.accepts(
            activeRequestID: first.id,
            selectedPageNumber: 2,
            resultPageNumber: 1
        ))
        #expect(second.accepts(
            activeRequestID: second.id,
            selectedPageNumber: 2,
            resultPageNumber: 2
        ))
    }

    @Test
    func writesNonLatinLocationsWithResolvedFallbackFonts() async throws {
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        let instant = Date(timeIntervalSince1970: 1_786_492_800)
        let timeZone = try #require(TimeZone(secondsFromGMT: 0))
        for (rotation, place, localeIdentifier) in [
            (0, "東京", "ar_EG"),
            (90, "北京", "he_IL"),
            (180, "القاهرة", "th_TH"),
            (270, "ירושלים", "ar_EG"),
        ] {
            let locale = Locale(identifier: localeIdentifier)
            var calendar = Calendar(
                identifier: localeIdentifier == "th_TH" ? .buddhist : .gregorian
            )
            calendar.locale = locale
            calendar.timeZone = timeZone
            let generatedDate = NativePDFSignatureTextService.generatedDateText(
                now: instant,
                locale: locale,
                calendar: calendar,
                timeZone: timeZone
            )
            let input = try makeOffsetCroppedPDF(rotation: rotation)
            defer { removeInputs([input]) }
            let preview = try await NativePDFProcessor.signaturePreview(input, pageNumber: 1)
            let graphicPlacement = try #require(signaturePlacement(
                graphicAspect: graphic.aspectRatio,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.05,
                y: 0.52,
                width: 0.25
            ))
            let locationPlacement = try #require(textPlacement(
                text: place,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.92,
                y: 0.04,
                width: 0.42
            ))
            let datePlacement = try #require(textPlacement(
                text: generatedDate,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.98,
                y: 0.98,
                width: 0.60
            ))
            let signed = try await NativePDFProcessor.addGraphicSignature(
                input,
                options: NativePDFGraphicSignatureOptions(
                    graphic: graphic,
                    pageNumber: 1,
                    placement: graphicPlacement,
                    textOverlays: [
                        NativePDFSignatureTextOverlay(
                            kind: .date,
                            text: generatedDate,
                            placement: datePlacement
                        ),
                        NativePDFSignatureTextOverlay(
                            kind: .location,
                            text: place,
                            placement: locationPlacement
                        ),
                    ]
                )
            )
            defer { NativePDFProcessor.removeOutput(containing: signed.url) }

            let output = try openedPDF(signed.url)
            let page = try #require(output.page(at: 0))
            let crop = try #require(page.pageRef).getBoxRect(.cropBox).standardized
            for (text, placement) in [
                (generatedDate, datePlacement),
                (place, locationPlacement),
            ] {
                let expected = signatureDestination(placement, crop: crop)
                #expect(crop.contains(expected))
                if let selection = output.findString(text, withOptions: []).first {
                    let bounds = selection.bounds(for: page).standardized
                    #expect(rectangle(expected, contains: bounds, tolerance: 0.75))
                    #expect(rectangle(crop, contains: bounds, tolerance: 0.75))
                }
                let pixels = try #require(try renderedInkBounds(
                    around: expected,
                    on: page
                ))
                #expect(pixels.pixelCount >= 12)
                #expect(pixels.isInsideExpected)
                let previewInk = try await previewInkGeometry(
                    text: text,
                    targetPixelWidth: expected.width * 12
                )
                let exportInk = try exportedInkGeometry(
                    around: expected,
                    on: page
                )
                expectInkParity(preview: previewInk, export: exportInk)
            }
        }
    }

    @Test
    func placesIndependentDateAndLocationOnRotatedOffsetCropBoxesAsStaticPageText() async throws {
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        let dateText = "Ágj École, 12. August 2026"
        let locationText = "München gyp ÀÉ"
        for rotation in [0, 90, 180, 270] {
            let input = try makeOffsetCroppedPDF(rotation: rotation)
            defer { removeInputs([input]) }
            let preview = try await NativePDFProcessor.signaturePreview(input, pageNumber: 1)
            let graphicPlacement = try #require(signaturePlacement(
                graphicAspect: graphic.aspectRatio,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.12,
                y: 0.42,
                width: 0.34
            ))
            let datePlacement = try #require(textPlacement(
                text: dateText,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.01,
                y: 0.01,
                width: 0.78
            ))
            let locationPlacement = try #require(textPlacement(
                text: locationText,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.99,
                y: 0.99,
                width: 0.50
            ))
            #expect(datePlacement.x <= 0.011 && datePlacement.y <= 0.011)
            #expect(abs(locationPlacement.x + locationPlacement.width - 1) < 1e-12)
            #expect(abs(locationPlacement.y + locationPlacement.height - 1) < 1e-12)
            let signed = try await NativePDFProcessor.addGraphicSignature(
                input,
                options: NativePDFGraphicSignatureOptions(
                    graphic: graphic,
                    pageNumber: 1,
                    placement: graphicPlacement,
                    textOverlays: [
                        NativePDFSignatureTextOverlay(
                            kind: .date,
                            text: "  \(dateText)  ",
                            placement: datePlacement
                        ),
                        NativePDFSignatureTextOverlay(
                            kind: .location,
                            text: "Mu\u{0308}nchen gyp A\u{0300}E\u{0301}",
                            placement: locationPlacement
                        ),
                    ]
                )
            )
            defer { NativePDFProcessor.removeOutput(containing: signed.url) }

            let output = try openedPDF(signed.url)
            #expect(output.pageCount == 1)
            let page = try #require(output.page(at: 0))
            #expect(page.annotations.isEmpty)
            let crop = try #require(page.pageRef).getBoxRect(.cropBox).standardized
            for (text, placement) in [
                (dateText, datePlacement),
                (locationText, locationPlacement),
            ] {
                let selections = output.findString(text, withOptions: [])
                #expect(selections.count == 1)
                let bounds = try #require(selections.first).bounds(for: page).standardized
                let expected = signatureDestination(placement, crop: crop)
                #expect(crop.contains(expected))
                #expect(rectangle(expected, contains: bounds, tolerance: 0.75))
                #expect(rectangle(crop, contains: bounds, tolerance: 0.75))
                let pixels = try #require(try renderedInkBounds(
                    around: expected,
                    on: page
                ))
                #expect(pixels.pixelCount >= 12)
                #expect(pixels.isInsideExpected)
                let previewInk = try await previewInkGeometry(
                    text: text,
                    targetPixelWidth: expected.width * 12
                )
                let exportInk = try exportedInkGeometry(
                    around: expected,
                    on: page
                )
                expectInkParity(preview: previewInk, export: exportInk)
            }
        }
    }

    @Test
    func mapsTextUsingExactFractionalCropAspectAndKeepsItOnTheRequestedPageOnly() async throws {
        let sourceCrop = CGRect(x: 19.125, y: 23.875, width: 333.333, height: 177.777)
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        for rotation in [0, 90, 180, 270] {
            let cropped = try makeFractionalCroppedPDF(rotation: rotation, cropBox: sourceCrop)
            defer { removeInputs([cropped]) }
            let preview = try await NativePDFProcessor.signaturePreview(cropped, pageNumber: 1)
            let expectedAspect = rotation == 90 || rotation == 270
                ? Double(sourceCrop.height / sourceCrop.width)
                : Double(sourceCrop.width / sourceCrop.height)
            #expect(abs(preview.uprightPageAspect - expectedAspect) < 1e-12)
            let graphicPlacement = try #require(signaturePlacement(
                graphicAspect: graphic.aspectRatio,
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.05,
                y: 0.45,
                width: 0.25
            ))
            let overlayPlacement = try #require(textPlacement(
                text: "Köln, 12. Aug. 2026 gyp",
                uprightPageAspect: preview.uprightPageAspect,
                x: 0.10,
                y: 0.12,
                width: 0.64
            ))
            let signed = try await NativePDFProcessor.addGraphicSignature(
                cropped,
                options: NativePDFGraphicSignatureOptions(
                    graphic: graphic,
                    pageNumber: 1,
                    placement: graphicPlacement,
                    textOverlays: [NativePDFSignatureTextOverlay(
                        kind: .location,
                        text: "Köln, 12. Aug. 2026 gyp",
                        placement: overlayPlacement
                    )]
                )
            )
            defer { NativePDFProcessor.removeOutput(containing: signed.url) }
            let output = try openedPDF(signed.url)
            let page = try #require(output.page(at: 0))
            let crop = try #require(page.pageRef).getBoxRect(.cropBox).standardized
            let expected = signatureDestination(overlayPlacement, crop: crop)
            let selection = try #require(output.findString(
                "Köln, 12. Aug. 2026 gyp",
                withOptions: []
            ).first)
            let bounds = selection.bounds(for: page).standardized
            #expect(crop.contains(expected))
            #expect(rectangle(expected, contains: bounds, tolerance: 0.75))
            #expect(rectangle(crop, contains: bounds, tolerance: 0.75))
            let pixels = try #require(try renderedInkBounds(
                around: expected,
                on: page
            ))
            #expect(pixels.pixelCount >= 12)
            #expect(pixels.isInsideExpected)
        }

        let twoPages = try makePDF([
            TestPage(text: "First"),
            TestPage(text: "Second"),
        ])
        defer { removeInputs([twoPages]) }
        let preview = try await NativePDFProcessor.signaturePreview(twoPages, pageNumber: 2)
        let graphicPlacement = try #require(signaturePlacement(
            graphicAspect: graphic.aspectRatio,
            uprightPageAspect: preview.uprightPageAspect,
            x: 0.1, y: 0.5, width: 0.3
        ))
        let datePlacement = try #require(textPlacement(
            text: "12 August 2026",
            uprightPageAspect: preview.uprightPageAspect,
            x: 0.1, y: 0.1, width: 0.4
        ))
        let signed = try await NativePDFProcessor.addGraphicSignature(
            twoPages,
            options: NativePDFGraphicSignatureOptions(
                graphic: graphic,
                pageNumber: 2,
                placement: graphicPlacement,
                textOverlays: [
                    NativePDFSignatureTextOverlay(
                        kind: .date,
                        text: "12 August 2026",
                        placement: datePlacement
                    ),
                    NativePDFSignatureTextOverlay(
                        kind: .location,
                        text: "   ",
                        placement: datePlacement
                    ),
                ]
            )
        )
        defer { NativePDFProcessor.removeOutput(containing: signed.url) }
        let output = try openedPDF(signed.url)
        #expect(!(output.page(at: 0)?.string?.contains("12 August 2026") ?? true))
        #expect(output.page(at: 1)?.string?.contains("12 August 2026") == true)
        #expect(output.page(at: 0)?.annotations.isEmpty == true)
        #expect(output.page(at: 1)?.annotations.isEmpty == true)
    }

    @Test
    func rejectsDuplicateOrUntrustedSignatureTextGeometryWithoutLeavingAnOutput() async throws {
        let input = try makePDF([TestPage(text: "Strict text")])
        defer { removeInputs([input]) }
        let graphic = try makePreparedSignatureGraphic(width: 400, height: 200)
        let preview = try await NativePDFProcessor.signaturePreview(input, pageNumber: 1)
        let graphicPlacement = try #require(signaturePlacement(
            graphicAspect: graphic.aspectRatio,
            uprightPageAspect: preview.uprightPageAspect,
            x: 0.1, y: 0.5, width: 0.3
        ))
        let valid = try #require(textPlacement(
            text: "Berlin",
            uprightPageAspect: preview.uprightPageAspect,
            x: 0.1, y: 0.1, width: 0.3
        ))
        let duplicate = [
            NativePDFSignatureTextOverlay(kind: .date, text: "Berlin", placement: valid),
            NativePDFSignatureTextOverlay(kind: .date, text: "Köln", placement: valid),
        ]
        await #expect(throws: NativePDFSignatureTextError.duplicateKind) {
            _ = try await NativePDFProcessor.addGraphicSignature(
                input,
                options: NativePDFGraphicSignatureOptions(
                    graphic: graphic,
                    pageNumber: 1,
                    placement: graphicPlacement,
                    textOverlays: duplicate
                )
            )
        }
        for malformed in [
            NativePDFSignaturePlacement(x: .nan, y: 0.1, width: 0.3, height: valid.height),
            NativePDFSignaturePlacement(x: 0.9, y: 0.1, width: 0.3, height: valid.height),
            NativePDFSignaturePlacement(x: 0.1, y: 0.1, width: 0.3, height: 0.3),
        ] {
            await #expect(throws: NativePDFSignatureTextError.invalidPlacement) {
                _ = try await NativePDFProcessor.addGraphicSignature(
                    input,
                    options: NativePDFGraphicSignatureOptions(
                        graphic: graphic,
                        pageNumber: 1,
                        placement: graphicPlacement,
                        textOverlays: [NativePDFSignatureTextOverlay(
                            kind: .location,
                            text: "Berlin",
                            placement: malformed
                        )]
                    )
                )
            }
        }
        let cancellationRoot = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-signature-text-cancel-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(
            at: cancellationRoot,
            withIntermediateDirectories: true
        )
        defer { try? FileManager.default.removeItem(at: cancellationRoot) }
        #expect(throws: CancellationError.self) {
            _ = try NativePDFProcessor.addGraphicSignatureForTesting(
                input,
                options: NativePDFGraphicSignatureOptions(
                    graphic: graphic,
                    pageNumber: 1,
                    placement: graphicPlacement,
                    textOverlays: [NativePDFSignatureTextOverlay(
                        kind: .location,
                        text: "Berlin",
                        placement: valid
                    )]
                ),
                outputRoot: cancellationRoot
            ) { pageIndex in
                if pageIndex == 0 { throw CancellationError() }
            }
        }
        #expect(try FileManager.default.contentsOfDirectory(
            atPath: cancellationRoot.path
        ).isEmpty)
    }

    @Test
    func overlayPreservesRotatedOffsetPageBoxesAndOnlyFlattensPrintableAnnotations() async throws {
        let input = try makeRotatedCroppedAnnotatedPDF()
        defer { removeInputs([input]) }
        let sourceDocument = try openedPDF(input)
        guard let sourcePage = sourceDocument.page(at: 0), let sourceReference = sourcePage.pageRef else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let sourceMediaBox = sourceReference.getBoxRect(.mediaBox).standardized
        let outputMediaBox = CGRect(
            x: 0,
            y: 0,
            width: sourceMediaBox.height,
            height: sourceMediaBox.width
        )
        let transform = sourceReference.getDrawingTransform(
            .mediaBox,
            rect: outputMediaBox,
            rotate: 0,
            preserveAspectRatio: true
        )
        func expectedBox(_ box: CGPDFBox) -> CGRect {
            sourceReference.getBoxRect(box)
                .applying(transform)
                .standardized
                .intersection(outputMediaBox)
        }

        let watermark = try await NativePDFProcessor.addWatermark(
            input,
            options: NativePDFWatermarkOptions(
                text: "CONFIDENTIAL",
                position: .bottomRight,
                opacityPercent: 40
            )
        )
        defer { NativePDFProcessor.removeOutput(containing: watermark.url) }
        let outputDocument = try openedPDF(watermark.url)
        guard let outputPage = outputDocument.page(at: 0), let outputReference = outputPage.pageRef else {
            throw CocoaError(.fileReadCorruptFile)
        }

        #expect(outputReference.rotationAngle == 0)
        expectRectangle(outputReference.getBoxRect(.mediaBox), outputMediaBox)
        expectRectangle(outputReference.getBoxRect(.cropBox), expectedBox(.cropBox))
        expectRectangle(outputReference.getBoxRect(.bleedBox), expectedBox(.bleedBox))
        expectRectangle(outputReference.getBoxRect(.trimBox), expectedBox(.trimBox))
        expectRectangle(outputReference.getBoxRect(.artBox), expectedBox(.artBox))

        let outputText = outputPage.string ?? ""
        #expect(outputText.contains("VISIBLE SOURCE"))
        #expect(!outputText.contains("SCREEN ONLY"))
        #expect(outputPage.annotations.isEmpty)

        let printableCenter = CGPoint(x: 125, y: 130).applying(transform)
        let screenOnlyCenter = CGPoint(x: 275, y: 130).applying(transform)
        let printableLuminance = try renderedLuminance(around: printableCenter, on: outputPage)
        let screenOnlyLuminance = try renderedLuminance(around: screenOnlyCenter, on: outputPage)
        #expect(printableLuminance < 0.8)
        #expect(screenOnlyLuminance > 0.9)
        #expect(printableLuminance + 0.2 < screenOnlyLuminance)

        let visibleCrop = outputReference.getBoxRect(.cropBox)
        let watermarkSelections = outputDocument.findString("CONFIDENTIAL", withOptions: [])
        #expect(watermarkSelections.count == 1)
        if let selection = watermarkSelections.first {
            let selectionBounds = selection.bounds(for: outputPage)
            #expect(visibleCrop.contains(CGPoint(x: selectionBounds.midX, y: selectionBounds.midY)))
        }
    }

    @Test
    func validatesTypedOptionsAndHonoursCancellation() async throws {
        let input = try makePDF([TestPage(text: "One")])
        defer { removeInputs([input]) }

        await #expect(throws: NativePDFProcessingError.unsupportedDPI(allowed: [96, 150, 300])) {
            try await NativePDFProcessor.renderPages(input, format: .jpg, dpi: 72)
        }
        await #expect(throws: NativePDFProcessingError.invalidWatermark) {
            try await NativePDFProcessor.addWatermark(
                input,
                options: NativePDFWatermarkOptions(text: "", position: .diagonal, opacityPercent: 50)
            )
        }
        await #expect(throws: NativePDFProcessingError.invalidSignature) {
            try await NativePDFProcessor.addVisibleSignature(
                input,
                options: NativePDFSignatureOptions(
                    text: "",
                    pageNumber: 1,
                    position: .bottomRight,
                    sizePercent: 10
                )
            )
        }
        let symbolicLink = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-signature-link-\(UUID().uuidString).pdf")
        try FileManager.default.createSymbolicLink(at: symbolicLink, withDestinationURL: input)
        defer { try? FileManager.default.removeItem(at: symbolicLink) }
        await #expect(throws: NativePDFProcessingError.invalidPDF) {
            try await NativePDFProcessor.addVisibleSignature(
                symbolicLink,
                options: NativePDFSignatureOptions(
                    text: "Name",
                    pageNumber: 1,
                    position: .bottomRight,
                    sizePercent: 10
                )
            )
        }
        let excessiveScalars = "A" + String(repeating: "\u{0301}", count: NativePDFLimits.maximumSignatureCharacters)
        for invalidText in ["\n", "\u{0000}Name", "\u{200B}", "Name\u{202E}", "---", "\u{0301}", excessiveScalars] {
            await #expect(throws: NativePDFProcessingError.invalidSignature) {
                try await NativePDFProcessor.addVisibleSignature(
                    input,
                    options: NativePDFSignatureOptions(
                        text: invalidText,
                        pageNumber: 1,
                        position: .bottomRight,
                        sizePercent: 10
                    )
                )
            }
        }
        await #expect(throws: NativePDFProcessingError.invalidSignature) {
            try await NativePDFProcessor.addVisibleSignature(
                input,
                options: NativePDFSignatureOptions(
                    text: "Name",
                    pageNumber: 2,
                    position: .bottomRight,
                    sizePercent: 10
                )
            )
        }
        await #expect(throws: NativePDFProcessingError.invalidPageNumberOptions) {
            try await NativePDFProcessor.addPageNumbers(
                input,
                options: NativePDFPageNumberOptions(
                    position: .bottomCenter,
                    startNumber: 0,
                    style: .plain,
                    language: .de
                )
            )
        }

        let task = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            _ = try await NativePDFProcessor.extractSearchableText(input, language: .en)
        }
        await #expect(throws: CancellationError.self) {
            try await task.value
        }

        let sourceBytes = try Data(contentsOf: input)
        let signatureTask = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await NativePDFProcessor.addVisibleSignature(
                input,
                options: NativePDFSignatureOptions(
                    text: "Cancelled",
                    pageNumber: 1,
                    position: .bottomRight,
                    sizePercent: 10
                )
            )
        }
        await #expect(throws: CancellationError.self) {
            _ = try await signatureTask.value
        }
        #expect(try Data(contentsOf: input) == sourceBytes)

        let cancellationRoot = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-signature-cancel-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: cancellationRoot, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: cancellationRoot) }
        #expect(throws: CancellationError.self) {
            _ = try NativePDFProcessor.addVisibleSignatureForTesting(
                input,
                options: NativePDFSignatureOptions(
                    text: "Cancelled",
                    pageNumber: 1,
                    position: .bottomRight,
                    sizePercent: 10
                ),
                outputRoot: cancellationRoot
            ) { pageIndex in
                if pageIndex == 0 { throw CancellationError() }
            }
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: cancellationRoot.path).isEmpty)
    }

    private struct TestPage {
        let text: String
        let width: CGFloat
        let height: CGFloat

        init(text: String, width: CGFloat = 300, height: CGFloat = 400) {
            self.text = text
            self.width = width
            self.height = height
        }
    }

    private func makePDF(
        _ pages: [TestPage],
        attributes: [PDFDocumentAttribute: Any] = [:]
    ) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-test-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        for page in pages {
            var bounds = CGRect(x: 0, y: 0, width: page.width, height: page.height)
            let pageInfo = [
                kCGPDFContextMediaBox as String: Data(bytes: &bounds, count: MemoryLayout<CGRect>.size),
            ]
            context.beginPDFPage(pageInfo as CFDictionary)
            let font = CTFontCreateWithName("Helvetica" as CFString, min(20, max(5, page.width / 10)), nil)
            let line = CTLineCreateWithAttributedString(NSAttributedString(
                string: page.text,
                attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
            ))
            context.textPosition = CGPoint(x: min(24, page.width / 10), y: max(10, page.height / 2))
            CTLineDraw(line, context)
            context.endPDFPage()
        }
        context.closePDF()
        if !attributes.isEmpty {
            guard let document = PDFDocument(url: url) else { throw CocoaError(.fileReadCorruptFile) }
            document.documentAttributes = attributes
            guard document.write(to: url) else { throw CocoaError(.fileWriteUnknown) }
        }
        return url
    }

    private func makeRotatedCroppedAnnotatedPDF() throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-box-test-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var mediaBox = CGRect(x: 40, y: 60, width: 400, height: 300)
        var cropBox = CGRect(x: 90, y: 100, width: 220, height: 140)
        var bleedBox = CGRect(x: 80, y: 90, width: 250, height: 165)
        var trimBox = CGRect(x: 100, y: 110, width: 195, height: 115)
        var artBox = CGRect(x: 120, y: 125, width: 150, height: 80)
        let pageInfo: [String: Any] = [
            kCGPDFContextMediaBox as String: Data(bytes: &mediaBox, count: MemoryLayout<CGRect>.size),
            kCGPDFContextCropBox as String: Data(bytes: &cropBox, count: MemoryLayout<CGRect>.size),
            kCGPDFContextBleedBox as String: Data(bytes: &bleedBox, count: MemoryLayout<CGRect>.size),
            kCGPDFContextTrimBox as String: Data(bytes: &trimBox, count: MemoryLayout<CGRect>.size),
            kCGPDFContextArtBox as String: Data(bytes: &artBox, count: MemoryLayout<CGRect>.size),
        ]
        context.beginPDFPage(pageInfo as CFDictionary)
        let font = CTFontCreateWithName("Helvetica" as CFString, 16, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(
            string: "VISIBLE SOURCE",
            attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]
        ))
        context.textPosition = CGPoint(x: 110, y: 180)
        CTLineDraw(line, context)
        context.endPDFPage()
        context.closePDF()

        guard let document = PDFDocument(url: url), let page = document.page(at: 0) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        page.rotation = 90
        let printable = PDFAnnotation(
            bounds: CGRect(x: 105, y: 110, width: 40, height: 40),
            forType: .square,
            withProperties: nil
        )
        printable.contents = "PRINTABLE NOTE"
        printable.shouldDisplay = true
        printable.shouldPrint = true
        configure(annotation: printable)
        page.addAnnotation(printable)

        let screenOnly = PDFAnnotation(
            bounds: CGRect(x: 255, y: 110, width: 40, height: 40),
            forType: .square,
            withProperties: nil
        )
        screenOnly.contents = "SCREEN ONLY"
        screenOnly.shouldDisplay = true
        screenOnly.shouldPrint = false
        configure(annotation: screenOnly)
        page.addAnnotation(screenOnly)
        guard document.write(to: url) else { throw CocoaError(.fileWriteUnknown) }
        return url
    }

    private func makeOffsetCroppedPDF(rotation: Int) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-signature-box-test-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var mediaBox = CGRect(x: 40, y: 60, width: 400, height: 300)
        var cropBox = CGRect(x: 90, y: 100, width: 220, height: 140)
        let pageInfo: [String: Any] = [
            kCGPDFContextMediaBox as String: Data(bytes: &mediaBox, count: MemoryLayout<CGRect>.size),
            kCGPDFContextCropBox as String: Data(bytes: &cropBox, count: MemoryLayout<CGRect>.size),
        ]
        context.beginPDFPage(pageInfo as CFDictionary)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(mediaBox)
        context.endPDFPage()
        context.closePDF()
        guard let document = PDFDocument(url: url), let page = document.page(at: 0) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        page.rotation = rotation
        guard document.write(to: url) else { throw CocoaError(.fileWriteUnknown) }
        return url
    }

    private func makeFractionalCroppedPDF(rotation: Int, cropBox: CGRect) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("native-pdf-fractional-signature-box-test-\(UUID().uuidString).pdf")
        guard let consumer = CGDataConsumer(url: url as CFURL),
              let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        var mediaBox = CGRect(x: -12.5, y: 7.25, width: 900.5, height: 400.25)
        var mutableCropBox = cropBox
        let pageInfo: [String: Any] = [
            kCGPDFContextMediaBox as String: Data(bytes: &mediaBox, count: MemoryLayout<CGRect>.size),
            kCGPDFContextCropBox as String: Data(bytes: &mutableCropBox, count: MemoryLayout<CGRect>.size),
        ]
        context.beginPDFPage(pageInfo as CFDictionary)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(mediaBox)
        context.endPDFPage()
        context.closePDF()
        guard let document = PDFDocument(url: url), let page = document.page(at: 0) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        page.rotation = rotation
        guard document.write(to: url) else { throw CocoaError(.fileWriteUnknown) }
        return url
    }

    private func configure(annotation: PDFAnnotation) {
        let border = PDFBorder()
        border.lineWidth = 0
        annotation.border = border
        #if canImport(AppKit)
        annotation.color = NSColor.black
        annotation.interiorColor = NSColor.black
        #elseif canImport(UIKit)
        annotation.color = UIColor.black
        annotation.interiorColor = UIColor.black
        #endif
    }

    private func renderedLuminance(around point: CGPoint, on page: PDFPage) throws -> Double {
        let dimension = 24
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: dimension,
                height: dimension,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: dimension, height: dimension))
        context.translateBy(x: CGFloat(dimension) / 2, y: CGFloat(dimension) / 2)
        context.scaleBy(x: 3, y: 3)
        context.translateBy(x: -point.x, y: -point.y)
        page.draw(with: .mediaBox, to: context)
        guard let rawData = context.data else { throw CocoaError(.coderInvalidValue) }
        let bytes = rawData.assumingMemoryBound(to: UInt8.self)
        var channelTotal: UInt64 = 0
        for row in 0..<dimension {
            for column in 0..<dimension {
                let offset = row * context.bytesPerRow + column * 4
                channelTotal += UInt64(bytes[offset]) + UInt64(bytes[offset + 1]) + UInt64(bytes[offset + 2])
            }
        }
        return Double(channelTotal) / Double(dimension * dimension * 3 * 255)
    }

    private func renderedInkBounds(
        around expected: CGRect,
        on page: PDFPage
    ) throws -> (pixelCount: Int, isInsideExpected: Bool)? {
        let scale: CGFloat = 4
        let padding: CGFloat = 3
        let sample = expected.insetBy(dx: -padding, dy: -padding).standardized
        let width = max(1, Int(ceil(sample.width * scale)))
        let height = max(1, Int(ceil(sample.height * scale)))
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.scaleBy(x: scale, y: scale)
        context.translateBy(x: -sample.minX, y: -sample.minY)
        page.draw(with: .mediaBox, to: context)
        guard let rawData = context.data else { throw CocoaError(.coderInvalidValue) }
        let bytes = rawData.assumingMemoryBound(to: UInt8.self)
        var minimumColumn = width
        var maximumColumn = -1
        var minimumRow = height
        var maximumRow = -1
        var pixelCount = 0
        for row in 0..<height {
            for column in 0..<width {
                let offset = row * context.bytesPerRow + column * 4
                if bytes[offset] < 245 || bytes[offset + 1] < 245 || bytes[offset + 2] < 245 {
                    pixelCount += 1
                    minimumColumn = min(minimumColumn, column)
                    maximumColumn = max(maximumColumn, column)
                    minimumRow = min(minimumRow, row)
                    maximumRow = max(maximumRow, row)
                }
            }
        }
        guard pixelCount > 0 else { return nil }
        let expectedInset = Int(floor(padding * scale))
        // The bitmap row order may be vertically inverted, but the sample has equal
        // padding on every edge, so the containment test is orientation-independent.
        let tolerance = 2
        return (
            pixelCount,
            minimumColumn >= expectedInset - tolerance
                && minimumRow >= expectedInset - tolerance
                && maximumColumn <= width - expectedInset + tolerance
                && maximumRow <= height - expectedInset + tolerance
        )
    }

    private struct NormalizedInkGeometry: Sendable {
        let bounds: CGRect
        let pixelCount: Int
    }

    /// Rasterizes the real CoreText-backed SwiftUI Canvas preview at the same approximate
    /// pixel width as the PDF sample, including GraphicsContext's CGContext transform.
    @MainActor
    private func previewInkGeometry(
        text: String,
        targetPixelWidth: CGFloat
    ) throws -> NormalizedInkGeometry {
        let metrics = try #require(try NativePDFSignatureTextService.metrics(for: text))
        let destinationWidth = max(64, ceil(targetPixelWidth))
        let destinationHeight = destinationWidth / metrics.aspectRatio
        let preview = Canvas(opaque: false, rendersAsynchronously: false) {
            graphicsContext,
            size in
            graphicsContext.withCGContext { context in
                let destination = CGRect(origin: .zero, size: size)
                context.saveGState()
                defer { context.restoreGState() }
                context.clip(to: destination)
                try? NativePDFSignatureTextService.drawPreviewText(
                    text,
                    in: context,
                    destination: destination
                )
            }
        }
        .frame(width: destinationWidth, height: destinationHeight)
        let renderer = ImageRenderer(content: preview)
        renderer.proposedSize = ProposedViewSize(
            width: destinationWidth,
            height: destinationHeight
        )
        renderer.scale = 1
        let image = try #require(renderer.cgImage)
        let width = image.width
        let height = image.height
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let ink = try #require(bitmapInkBounds(
            context: context,
            width: width,
            height: height
        ))
        return NormalizedInkGeometry(
            bounds: CGRect(
                x: ink.bounds.minX / destinationWidth,
                y: ink.bounds.minY / destinationHeight,
                width: ink.bounds.width / destinationWidth,
                height: ink.bounds.height / destinationHeight
            ),
            pixelCount: ink.pixelCount
        )
    }

    private func exportedInkGeometry(
        around destination: CGRect,
        on page: PDFPage,
        scale: CGFloat = 12
    ) throws -> NormalizedInkGeometry {
        let padding: CGFloat = 4
        let sample = destination.insetBy(dx: -padding, dy: -padding).standardized
        let width = max(1, Int(ceil(sample.width * scale)))
        let height = max(1, Int(ceil(sample.height * scale)))
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.scaleBy(x: scale, y: scale)
        context.translateBy(x: -sample.minX, y: -sample.minY)
        page.draw(with: .mediaBox, to: context)
        let ink = try #require(bitmapInkBounds(
            context: context,
            width: width,
            height: height
        ))
        let destinationPixels = CGRect(
            x: (destination.minX - sample.minX) * scale,
            y: CGFloat(height) - (destination.maxY - sample.minY) * scale,
            width: destination.width * scale,
            height: destination.height * scale
        )
        return NormalizedInkGeometry(
            bounds: CGRect(
                x: (ink.bounds.minX - destinationPixels.minX) / destinationPixels.width,
                y: (ink.bounds.minY - destinationPixels.minY) / destinationPixels.height,
                width: ink.bounds.width / destinationPixels.width,
                height: ink.bounds.height / destinationPixels.height
            ),
            pixelCount: ink.pixelCount
        )
    }

    /// Returns bitmap ink bounds in visual top-left pixel coordinates regardless of
    /// the CGContext's user-space transform.
    private func bitmapInkBounds(
        context: CGContext,
        width: Int,
        height: Int
    ) -> (bounds: CGRect, pixelCount: Int)? {
        guard let rawData = context.data else { return nil }
        let bytes = rawData.assumingMemoryBound(to: UInt8.self)
        var minimumColumn = width
        var maximumColumn = -1
        var minimumRow = height
        var maximumRow = -1
        var pixelCount = 0
        for row in 0..<height {
            for column in 0..<width {
                let offset = row * context.bytesPerRow + column * 4
                if bytes[offset] < 245 || bytes[offset + 1] < 245 || bytes[offset + 2] < 245 {
                    pixelCount += 1
                    minimumColumn = min(minimumColumn, column)
                    maximumColumn = max(maximumColumn, column)
                    minimumRow = min(minimumRow, row)
                    maximumRow = max(maximumRow, row)
                }
            }
        }
        guard pixelCount > 0 else { return nil }
        return (
            CGRect(
                x: minimumColumn,
                y: height - 1 - maximumRow,
                width: maximumColumn - minimumColumn + 1,
                height: maximumRow - minimumRow + 1
            ),
            pixelCount
        )
    }

    private func expectInkParity(
        preview: NormalizedInkGeometry,
        export: NormalizedInkGeometry,
        tolerance: CGFloat = 0.035
    ) {
        #expect(preview.pixelCount >= 12)
        #expect(export.pixelCount >= 12)
        #expect(abs(preview.bounds.minX - export.bounds.minX) <= tolerance)
        #expect(abs(preview.bounds.minY - export.bounds.minY) <= tolerance)
        #expect(abs(preview.bounds.maxX - export.bounds.maxX) <= tolerance)
        #expect(abs(preview.bounds.maxY - export.bounds.maxY) <= tolerance)
    }

    private func expectRectangle(_ actual: CGRect, _ expected: CGRect, tolerance: CGFloat = 0.05) {
        #expect(abs(actual.minX - expected.minX) <= tolerance)
        #expect(abs(actual.minY - expected.minY) <= tolerance)
        #expect(abs(actual.width - expected.width) <= tolerance)
        #expect(abs(actual.height - expected.height) <= tolerance)
    }

    private func rectangle(
        _ outer: CGRect,
        contains inner: CGRect,
        tolerance: CGFloat
    ) -> Bool {
        outer.insetBy(dx: -tolerance, dy: -tolerance).contains(inner)
    }

    private func openedPDF(_ url: URL) throws -> PDFDocument {
        guard let document = PDFDocument(url: url) else { throw CocoaError(.fileReadCorruptFile) }
        return document
    }

    private func pageTexts(_ document: PDFDocument) -> [String] {
        (0..<document.pageCount).map { document.page(at: $0)?.string ?? "" }
    }

    private func imageDimensions(_ url: URL) -> (Int, Int)? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let height = properties[kCGImagePropertyPixelHeight] as? NSNumber else {
            return nil
        }
        return (width.intValue, height.intValue)
    }

    private func makePreparedSignatureGraphic(width: Int, height: Int) throws -> NativePDFSignatureGraphic {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: 0, space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { throw CocoaError(.coderInvalidValue) }
        context.clear(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        context.fill(CGRect(x: width / 8, y: height / 4, width: width * 3 / 4, height: height / 2))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
            throw CocoaError(.coderInvalidValue)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.coderInvalidValue) }
        return NativePDFSignatureGraphic(pngData: data as Data, pixelWidth: width, pixelHeight: height)
    }

    private func makeSignatureTestPNG(
        width: Int,
        height: Int,
        metadataDescription: String? = nil,
        colorSpaceName: CFString = CGColorSpace.sRGB,
        draw: (CGContext, CGRect) -> Void
    ) throws -> Data {
        guard width > 0, height > 0,
              let colorSpace = CGColorSpace(name: colorSpaceName),
              let context = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        let bounds = CGRect(
            x: 0,
            y: 0,
            width: CGFloat(width),
            height: CGFloat(height)
        )
        draw(context, bounds)
        guard let image = context.makeImage() else {
            throw CocoaError(.coderInvalidValue)
        }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            data,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.coderInvalidValue)
        }
        let properties: CFDictionary? = metadataDescription.map { description in
            [
                kCGImagePropertyPNGDictionary: [
                    kCGImagePropertyPNGDescription: description,
                ],
            ] as CFDictionary
        }
        CGImageDestinationAddImage(destination, image, properties)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.coderInvalidValue)
        }
        return data as Data
    }

    private func makePrivateICCSignaturePNG() throws -> (data: Data, marker: Data) {
        let privateICCName = "SecretID42" // Same UTF-16BE length as "Display P3".
        guard var icc = CGColorSpace(name: CGColorSpace.displayP3)?.copyICCData() as Data?,
              let description = iccTag("desc", in: icc),
              let redXYZ = iccTag("rXYZ", in: icc),
              Data(icc[description.lowerBound..<(description.lowerBound + 4)]) == Data("mluc".utf8) else {
            throw CocoaError(.coderInvalidValue)
        }
        let textLength = bigEndianUInt32(icc, description.lowerBound + 20)
        let textOffset = bigEndianUInt32(icc, description.lowerBound + 24)
        let marker = Data(privateICCName.utf16.flatMap {
            [UInt8(truncatingIfNeeded: $0 >> 8), UInt8(truncatingIfNeeded: $0)]
        })
        guard marker.count == textLength,
              description.lowerBound + textOffset <= icc.count - marker.count else {
            throw CocoaError(.coderInvalidValue)
        }
        icc.replaceSubrange(
            (description.lowerBound + textOffset)..<(description.lowerBound + textOffset + marker.count),
            with: marker
        )
        icc[redXYZ.upperBound - 1] ^= 1 // Prevent canonicalization to the stock Display-P3 profile.
        icc.replaceSubrange(84..<100, with: repeatElement(UInt8(0), count: 16))
        guard let colorSpace = CGColorSpace(iccData: icc as CFData),
              let context = CGContext(
                data: nil,
                width: 20,
                height: 20,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw CocoaError(.coderInvalidValue)
        }
        context.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 0.7))
        context.fill(CGRect(x: 0, y: 0, width: 20, height: 20))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw CocoaError(.coderInvalidValue)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.coderInvalidValue) }
        return (output as Data, marker)
    }

    private func bigEndianUInt32(_ data: Data, _ offset: Int) -> Int {
        data[offset..<(offset + 4)].reduce(0) { ($0 << 8) | Int($1) }
    }

    private func iccTag(_ name: String, in data: Data) -> Range<Int>? {
        guard data.count >= 132 else { return nil }
        let count = bigEndianUInt32(data, 128)
        for index in 0..<count {
            let record = 132 + index * 12
            guard record <= data.count - 12 else { return nil }
            guard String(bytes: data[record..<(record + 4)], encoding: .ascii) == name else { continue }
            let offset = bigEndianUInt32(data, record + 4)
            let length = bigEndianUInt32(data, record + 8)
            guard offset >= 0, length > 0, offset <= data.count - length else { return nil }
            return offset..<(offset + length)
        }
        return nil
    }

    private func embeddedImageICCProfiles(in url: URL) throws -> [Data] {
        let document = try #require(CGPDFDocument(url as CFURL))
        let page = try #require(document.page(at: 1))
        let pageDictionary = try #require(page.dictionary)
        var resources: CGPDFDictionaryRef?
        guard CGPDFDictionaryGetDictionary(pageDictionary, "Resources", &resources),
              let resources else { return [] }
        var xObjects: CGPDFDictionaryRef?
        guard CGPDFDictionaryGetDictionary(resources, "XObject", &xObjects),
              let xObjects else { return [] }
        var profiles: [Data] = []
        CGPDFDictionaryApplyBlock(xObjects, { _, object, _ in
            var imageStream: CGPDFStreamRef?
            guard CGPDFObjectGetValue(object, .stream, &imageStream),
                  let imageStream,
                  let dictionary = CGPDFStreamGetDictionary(imageStream) else { return true }
            var subtype: UnsafePointer<CChar>?
            guard CGPDFDictionaryGetName(dictionary, "Subtype", &subtype),
                  let subtype,
                  String(cString: subtype) == "Image" else { return true }
            var colorSpace: CGPDFArrayRef?
            guard CGPDFDictionaryGetArray(dictionary, "ColorSpace", &colorSpace),
                  let colorSpace else { return true }
            var family: UnsafePointer<CChar>?
            guard CGPDFArrayGetName(colorSpace, 0, &family),
                  let family,
                  String(cString: family) == "ICCBased" else { return true }
            var profile: CGPDFStreamRef?
            guard CGPDFArrayGetStream(colorSpace, 1, &profile), let profile else { return true }
            var format = CGPDFDataFormat.raw
            if let data = CGPDFStreamCopyData(profile, &format) as Data? { profiles.append(data) }
            return true
        }, nil)
        return profiles
    }

    private func renderedRGBA(_ image: CGImage) throws -> [UInt8] {
        guard image.width > 0, image.height > 0,
              image.width <= Int.max / image.height,
              image.width * image.height <= Int.max / 4,
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
            throw CocoaError(.coderInvalidValue)
        }
        var pixels = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let rendered = pixels.withUnsafeMutableBytes {
            (buffer: UnsafeMutableRawBufferPointer) -> Bool in
            guard let baseAddress = buffer.baseAddress,
                  let context = CGContext(
                    data: baseAddress,
                    width: image.width,
                    height: image.height,
                    bitsPerComponent: 8,
                    bytesPerRow: image.width * 4,
                    space: colorSpace,
                    bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                        | CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else {
                return false
            }
            context.clear(CGRect(
                x: 0,
                y: 0,
                width: CGFloat(image.width),
                height: CGFloat(image.height)
            ))
            context.draw(image, in: CGRect(
                x: 0,
                y: 0,
                width: CGFloat(image.width),
                height: CGFloat(image.height)
            ))
            return true
        }
        guard rendered else { throw CocoaError(.coderInvalidValue) }
        return pixels
    }

    private func makeAsymmetricPreparedSignatureGraphic(width: Int, height: Int) throws -> NativePDFSignatureGraphic {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: 0, space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { throw CocoaError(.coderInvalidValue) }
        context.clear(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width / 4, height: height / 4))
        guard let image = context.makeImage() else { throw CocoaError(.coderInvalidValue) }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
            throw CocoaError(.coderInvalidValue)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.coderInvalidValue) }
        return NativePDFSignatureGraphic(pngData: data as Data, pixelWidth: width, pixelHeight: height)
    }

    private func signaturePlacement(
        graphicAspect: Double,
        uprightPageAspect: Double,
        x: Double,
        y: Double,
        width: Double
    ) -> NativePDFSignaturePlacement? {
        guard graphicAspect.isFinite, graphicAspect > 0,
              uprightPageAspect.isFinite, uprightPageAspect > 0 else { return nil }
        let normalizedAspectRatio = graphicAspect / uprightPageAspect
        return NativePDFSignaturePlacement(
            x: x, y: y, width: width, height: width / normalizedAspectRatio
        ).clamped(preservingNormalizedAspectRatio: normalizedAspectRatio)
    }

    private func textPlacement(
        text: String,
        uprightPageAspect: Double,
        x: Double,
        y: Double,
        width: Double
    ) -> NativePDFSignaturePlacement? {
        try? NativePDFSignatureTextService.clampedPlacement(
            NativePDFSignaturePlacement(
                x: x,
                y: y,
                width: width,
                height: 0.05
            ),
            for: text,
            uprightPageAspect: uprightPageAspect
        )
    }

    private func signatureDestination(
        _ placement: NativePDFSignaturePlacement,
        crop: CGRect
    ) -> CGRect {
        CGRect(
            x: crop.minX + crop.width * placement.x,
            y: crop.maxY - crop.height * (placement.y + placement.height),
            width: crop.width * placement.width,
            height: crop.height * placement.height
        ).standardized
    }

    private func removeInputs(_ urls: [URL]) {
        for url in urls { try? FileManager.default.removeItem(at: url) }
    }
}

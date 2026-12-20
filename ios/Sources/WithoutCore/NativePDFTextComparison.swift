import Foundation

public enum NativePDFTextComparisonLimits {
    /// Includes words, punctuation runs, and whitespace runs on each side.
    public static let maximumTokensPerDocument = 120_000
    /// Exact LCS regions use four bytes per cell and share this work budget.
    public static let maximumExactCellsPerRegion = 1_500_000
    public static let maximumExactCellsPerComparison = 6_000_000
}

public enum NativePDFTextComparisonError: Error, LocalizedError, Equatable, Sendable {
    case tooManyTokens(maximumPerDocument: Int)

    public var errorDescription: String? {
        switch self {
        case let .tooManyTokens(maximumPerDocument):
            "The readable text exceeds the local \(maximumPerDocument)-token comparison limit."
        }
    }
}

public enum NativePDFTextChangeKind: String, Sendable, Hashable {
    case unchanged
    case added
    case removed
}

public struct NativePDFTextChange: Sendable, Hashable {
    public let kind: NativePDFTextChangeKind
    public let text: String

    public init(kind: NativePDFTextChangeKind, text: String) {
        self.kind = kind
        self.text = text
    }
}

public struct NativePDFTextComparison: Sendable, Hashable {
    /// Ordered word-level changes suitable for an inline comparison.
    public let inlineChanges: [NativePDFTextChange]
    /// Version A with removed ranges marked and unchanged ranges retained.
    public let leftChanges: [NativePDFTextChange]
    /// Version B with added ranges marked and unchanged ranges retained.
    public let rightChanges: [NativePDFTextChange]
    public let addedBlockCount: Int
    public let removedBlockCount: Int
    public let isIdentical: Bool
    /// True when a very large, wholly changed region was safely represented as one removed/added block.
    public let containsCoarsenedRegions: Bool

    public init(
        inlineChanges: [NativePDFTextChange],
        leftChanges: [NativePDFTextChange],
        rightChanges: [NativePDFTextChange],
        addedBlockCount: Int,
        removedBlockCount: Int,
        isIdentical: Bool,
        containsCoarsenedRegions: Bool
    ) {
        self.inlineChanges = inlineChanges
        self.leftChanges = leftChanges
        self.rightChanges = rightChanges
        self.addedBlockCount = addedBlockCount
        self.removedBlockCount = removedBlockCount
        self.isIdentical = isIdentical
        self.containsCoarsenedRegions = containsCoarsenedRegions
    }
}

public extension NativePDFProcessor {
    static func compareSearchableText(
        _ leftURL: URL,
        _ rightURL: URL
    ) async throws -> NativePDFTextComparison {
        let worker = Task.detached(priority: .userInitiated) {
            let stagedAndTexts = try stagedTextForComparison([leftURL, rightURL])
            defer { stagedAndTexts.0.remove() }
            return try compareExtractedText(stagedAndTexts.1[0], stagedAndTexts.1[1])
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    /// Compares already-extracted text using the same bounded word-level engine as PDF comparison.
    static func compareExtractedText(
        _ left: String,
        _ right: String
    ) throws -> NativePDFTextComparison {
        try NativePDFWordDiffer.compare(left, right)
    }
}

private enum NativePDFDiffOperationKind {
    case unchanged
    case added
    case removed
}

private struct NativePDFDiffOperation {
    let kind: NativePDFDiffOperationKind
    let token: String
}

private enum NativePDFWordDiffer {
    static func compare(_ leftText: String, _ rightText: String) throws -> NativePDFTextComparison {
        try Task.checkCancellation()
        let left = try tokenize(leftText)
        let right = try tokenize(rightText)
        guard left.count <= NativePDFTextComparisonLimits.maximumTokensPerDocument,
              right.count <= NativePDFTextComparisonLimits.maximumTokensPerDocument else {
            throw NativePDFTextComparisonError.tooManyTokens(
                maximumPerDocument: NativePDFTextComparisonLimits.maximumTokensPerDocument
            )
        }

        var operations: [NativePDFDiffOperation] = []
        operations.reserveCapacity(left.count + right.count)
        var remainingExactCells = NativePDFTextComparisonLimits.maximumExactCellsPerComparison
        var wasCoarsened = false
        try diffRegion(
            left: left,
            leftRange: 0..<left.count,
            right: right,
            rightRange: 0..<right.count,
            remainingExactCells: &remainingExactCells,
            wasCoarsened: &wasCoarsened,
            into: &operations
        )

        let inline = collapsedChanges(from: operations, allowedKinds: [.unchanged, .removed, .added])
        let leftChanges = collapsedChanges(from: operations, allowedKinds: [.unchanged, .removed])
        let rightChanges = collapsedChanges(from: operations, allowedKinds: [.unchanged, .added])
        let addedBlocks = inline.lazy.filter { $0.kind == .added }.count
        let removedBlocks = inline.lazy.filter { $0.kind == .removed }.count
        return NativePDFTextComparison(
            inlineChanges: inline,
            leftChanges: leftChanges,
            rightChanges: rightChanges,
            addedBlockCount: addedBlocks,
            removedBlockCount: removedBlocks,
            isIdentical: addedBlocks == 0 && removedBlocks == 0,
            containsCoarsenedRegions: wasCoarsened
        )
    }

    private static func tokenize(_ text: String) throws -> [String] {
        guard !text.isEmpty else { return [] }
        var tokens: [String] = []
        var current = ""
        var currentClass: TokenClass?
        var processedCharacters = 0
        for character in text {
            processedCharacters += 1
            if processedCharacters.isMultiple(of: 4_096) { try Task.checkCancellation() }
            let nextClass = tokenClass(character)
            if let currentClass, currentClass != nextClass {
                tokens.append(current)
                guard tokens.count <= NativePDFTextComparisonLimits.maximumTokensPerDocument else {
                    throw NativePDFTextComparisonError.tooManyTokens(
                        maximumPerDocument: NativePDFTextComparisonLimits.maximumTokensPerDocument
                    )
                }
                current.removeAll(keepingCapacity: true)
            }
            currentClass = nextClass
            current.append(character)
        }
        if !current.isEmpty {
            tokens.append(current)
            guard tokens.count <= NativePDFTextComparisonLimits.maximumTokensPerDocument else {
                throw NativePDFTextComparisonError.tooManyTokens(
                    maximumPerDocument: NativePDFTextComparisonLimits.maximumTokensPerDocument
                )
            }
        }
        return tokens
    }

    private enum TokenClass {
        case whitespace
        case word
        case punctuation
    }

    private static func tokenClass(_ character: Character) -> TokenClass {
        if character.isWhitespace { return .whitespace }
        if character == "_" { return .word }
        let scalars = character.unicodeScalars
        if scalars.allSatisfy({
            CharacterSet.letters.contains($0)
                || CharacterSet.decimalDigits.contains($0)
                || CharacterSet.nonBaseCharacters.contains($0)
        }) {
            return .word
        }
        return .punctuation
    }

    private static func diffRegion(
        left: [String],
        leftRange: Range<Int>,
        right: [String],
        rightRange: Range<Int>,
        remainingExactCells: inout Int,
        wasCoarsened: inout Bool,
        into operations: inout [NativePDFDiffOperation]
    ) throws {
        try Task.checkCancellation()
        var leftStart = leftRange.lowerBound
        var rightStart = rightRange.lowerBound
        while leftStart < leftRange.upperBound,
              rightStart < rightRange.upperBound,
              left[leftStart] == right[rightStart] {
            operations.append(NativePDFDiffOperation(kind: .unchanged, token: left[leftStart]))
            leftStart += 1
            rightStart += 1
        }

        var leftEnd = leftRange.upperBound
        var rightEnd = rightRange.upperBound
        while leftEnd > leftStart,
              rightEnd > rightStart,
              left[leftEnd - 1] == right[rightEnd - 1] {
            leftEnd -= 1
            rightEnd -= 1
        }

        if leftStart == leftEnd {
            append(right[rightStart..<rightEnd], kind: .added, into: &operations)
        } else if rightStart == rightEnd {
            append(left[leftStart..<leftEnd], kind: .removed, into: &operations)
        } else {
            let leftCount = leftEnd - leftStart
            let rightCount = rightEnd - rightStart
            let cells = safeCellCount(leftCount: leftCount, rightCount: rightCount)
            if cells <= NativePDFTextComparisonLimits.maximumExactCellsPerRegion,
               cells <= remainingExactCells {
                remainingExactCells -= cells
                try exactDiff(
                    left: left,
                    leftRange: leftStart..<leftEnd,
                    right: right,
                    rightRange: rightStart..<rightEnd,
                    into: &operations
                )
            } else {
                let anchors = try patienceAnchors(
                    left: left,
                    leftRange: leftStart..<leftEnd,
                    right: right,
                    rightRange: rightStart..<rightEnd
                )
                if anchors.isEmpty {
                    append(left[leftStart..<leftEnd], kind: .removed, into: &operations)
                    append(right[rightStart..<rightEnd], kind: .added, into: &operations)
                    wasCoarsened = true
                } else {
                    var previousLeft = leftStart
                    var previousRight = rightStart
                    for (leftIndex, rightIndex) in anchors {
                        try diffRegion(
                            left: left,
                            leftRange: previousLeft..<leftIndex,
                            right: right,
                            rightRange: previousRight..<rightIndex,
                            remainingExactCells: &remainingExactCells,
                            wasCoarsened: &wasCoarsened,
                            into: &operations
                        )
                        operations.append(NativePDFDiffOperation(kind: .unchanged, token: left[leftIndex]))
                        previousLeft = leftIndex + 1
                        previousRight = rightIndex + 1
                    }
                    try diffRegion(
                        left: left,
                        leftRange: previousLeft..<leftEnd,
                        right: right,
                        rightRange: previousRight..<rightEnd,
                        remainingExactCells: &remainingExactCells,
                        wasCoarsened: &wasCoarsened,
                        into: &operations
                    )
                }
            }
        }

        if leftEnd < leftRange.upperBound {
            append(left[leftEnd..<leftRange.upperBound], kind: .unchanged, into: &operations)
        }
    }

    private static func exactDiff(
        left: [String],
        leftRange: Range<Int>,
        right: [String],
        rightRange: Range<Int>,
        into operations: inout [NativePDFDiffOperation]
    ) throws {
        let leftCount = leftRange.count
        let rightCount = rightRange.count
        let columns = rightCount + 1
        var lengths = [UInt32](repeating: 0, count: (leftCount + 1) * columns)
        if leftCount > 0, rightCount > 0 {
            for leftOffset in stride(from: leftCount - 1, through: 0, by: -1) {
                if leftOffset.isMultiple(of: 64) { try Task.checkCancellation() }
                for rightOffset in stride(from: rightCount - 1, through: 0, by: -1) {
                    let index = leftOffset * columns + rightOffset
                    if left[leftRange.lowerBound + leftOffset] == right[rightRange.lowerBound + rightOffset] {
                        lengths[index] = lengths[(leftOffset + 1) * columns + rightOffset + 1] + 1
                    } else {
                        lengths[index] = max(
                            lengths[(leftOffset + 1) * columns + rightOffset],
                            lengths[leftOffset * columns + rightOffset + 1]
                        )
                    }
                }
            }
        }

        var leftOffset = 0
        var rightOffset = 0
        while leftOffset < leftCount, rightOffset < rightCount {
            let leftToken = left[leftRange.lowerBound + leftOffset]
            let rightToken = right[rightRange.lowerBound + rightOffset]
            if leftToken == rightToken {
                operations.append(NativePDFDiffOperation(kind: .unchanged, token: leftToken))
                leftOffset += 1
                rightOffset += 1
            } else if lengths[(leftOffset + 1) * columns + rightOffset]
                        >= lengths[leftOffset * columns + rightOffset + 1] {
                operations.append(NativePDFDiffOperation(kind: .removed, token: leftToken))
                leftOffset += 1
            } else {
                operations.append(NativePDFDiffOperation(kind: .added, token: rightToken))
                rightOffset += 1
            }
        }
        if leftOffset < leftCount {
            append(left[(leftRange.lowerBound + leftOffset)..<leftRange.upperBound], kind: .removed, into: &operations)
        }
        if rightOffset < rightCount {
            append(right[(rightRange.lowerBound + rightOffset)..<rightRange.upperBound], kind: .added, into: &operations)
        }
    }

    private static func patienceAnchors(
        left: [String],
        leftRange: Range<Int>,
        right: [String],
        rightRange: Range<Int>
    ) throws -> [(Int, Int)] {
        var leftCounts: [String: Int] = [:]
        var rightCounts: [String: Int] = [:]
        var rightPositions: [String: Int] = [:]
        for index in leftRange {
            leftCounts[left[index], default: 0] += 1
            if index.isMultiple(of: 2_048) { try Task.checkCancellation() }
        }
        for index in rightRange {
            rightCounts[right[index], default: 0] += 1
            rightPositions[right[index]] = index
            if index.isMultiple(of: 2_048) { try Task.checkCancellation() }
        }
        var candidates: [(left: Int, right: Int)] = []
        for leftIndex in leftRange {
            let token = left[leftIndex]
            if leftCounts[token] == 1, rightCounts[token] == 1, let rightIndex = rightPositions[token] {
                candidates.append((leftIndex, rightIndex))
            }
        }
        guard !candidates.isEmpty else { return [] }

        var tailRightIndices: [Int] = []
        var tailCandidateIndices: [Int] = []
        var predecessors = [Int](repeating: -1, count: candidates.count)
        for candidateIndex in candidates.indices {
            let rightIndex = candidates[candidateIndex].right
            var lower = 0
            var upper = tailRightIndices.count
            while lower < upper {
                let middle = (lower + upper) / 2
                if tailRightIndices[middle] < rightIndex { lower = middle + 1 }
                else { upper = middle }
            }
            if lower > 0 { predecessors[candidateIndex] = tailCandidateIndices[lower - 1] }
            if lower == tailRightIndices.count {
                tailRightIndices.append(rightIndex)
                tailCandidateIndices.append(candidateIndex)
            } else {
                tailRightIndices[lower] = rightIndex
                tailCandidateIndices[lower] = candidateIndex
            }
        }

        var result: [(Int, Int)] = []
        var current = tailCandidateIndices.last ?? -1
        while current >= 0 {
            let candidate = candidates[current]
            result.append((candidate.left, candidate.right))
            current = predecessors[current]
        }
        return result.reversed()
    }

    private static func append(
        _ tokens: ArraySlice<String>,
        kind: NativePDFDiffOperationKind,
        into operations: inout [NativePDFDiffOperation]
    ) {
        for token in tokens {
            operations.append(NativePDFDiffOperation(kind: kind, token: token))
        }
    }

    private static func safeCellCount(leftCount: Int, rightCount: Int) -> Int {
        let left = leftCount + 1
        let right = rightCount + 1
        guard left <= Int.max / right else { return Int.max }
        return left * right
    }

    private static func collapsedChanges(
        from operations: [NativePDFDiffOperation],
        allowedKinds: Set<NativePDFTextChangeKind>
    ) -> [NativePDFTextChange] {
        var result: [NativePDFTextChange] = []
        var currentKind: NativePDFTextChangeKind?
        var currentTokens: [String] = []
        func flush() {
            guard let currentKind, !currentTokens.isEmpty else { return }
            result.append(NativePDFTextChange(kind: currentKind, text: currentTokens.joined()))
            currentTokens.removeAll(keepingCapacity: true)
        }
        for operation in operations {
            let kind: NativePDFTextChangeKind
            switch operation.kind {
            case .unchanged: kind = .unchanged
            case .added: kind = .added
            case .removed: kind = .removed
            }
            guard allowedKinds.contains(kind) else { continue }
            if currentKind != kind { flush(); currentKind = kind }
            currentTokens.append(operation.token)
        }
        flush()
        return result
    }
}

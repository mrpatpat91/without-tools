import AppIntents
import CoreSpotlight
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public struct ToolEntity: AppEntity, IndexedEntity, URLRepresentableEntity {
    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "WITHOUT. tool")
    public static let defaultQuery = ToolEntityQuery()
    public static var urlRepresentation: EntityURLRepresentation<ToolEntity> {
        "without://tool/\(.id)"
    }

    public let id: String
    public let displayName: String
    public let summary: String
    public let searchTerms: [String]

    public init(id: String, displayName: String, summary: String, searchTerms: [String]) {
        self.id = id
        self.displayName = displayName
        self.summary = summary
        self.searchTerms = searchTerms
    }

    public var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(
            title: LocalizedStringResource(stringLiteral: displayName),
            subtitle: LocalizedStringResource(stringLiteral: summary)
        )
    }

    public var attributeSet: CSSearchableItemAttributeSet {
        let attributes = CSSearchableItemAttributeSet(contentType: .content)
        attributes.title = displayName
        attributes.contentDescription = summary
        attributes.keywords = searchTerms
        attributes.contentURL = URL(string: "without://tool/\(id)")
        return attributes
    }

    public static var nativeTools: [ToolEntity] {
        GeneratedToolCatalog.all.compactMap { entry in
            guard NativeCapabilityRegistry.availability(for: entry.id) == .ready else { return nil }
            let languageCode = Locale.current.language.languageCode?.identifier
            return ToolEntity(
                id: entry.id.rawValue,
                displayName: NativeCapabilityRegistry.displayName(for: entry).value(languageCode: languageCode),
                summary: NativeCapabilityRegistry.displayDescription(for: entry).value(languageCode: languageCode),
                searchTerms: NativeCapabilityRegistry.searchTerms(for: entry, languageCode: "de")
                    + NativeCapabilityRegistry.searchTerms(for: entry, languageCode: "en")
            )
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ToolEntityQuery: EnumerableEntityQuery {
    public init() {}

    public func allEntities() async throws -> [ToolEntity] {
        ToolEntity.nativeTools
    }

    public func entities(for identifiers: [String]) async throws -> [ToolEntity] {
        let wanted = Set(identifiers)
        return ToolEntity.nativeTools.filter { wanted.contains($0.id) }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct OpenToolIntent: OpenIntent {
    public static let title: LocalizedStringResource = "Open WITHOUT. tool"

    @Parameter(title: "Tool")
    public var target: ToolEntity

    public init() {}
}

@available(iOS 18.0, macOS 15.0, *)
public enum ToolSpotlightIndexer {
    public static func indexNativeTools() async throws {
        let index = CSSearchableIndex(name: "tools.without.native-catalog")
        try await index.indexAppEntities(ToolEntity.nativeTools)
    }
}

import Foundation

public struct ToolLaunchRequest: Sendable, Hashable {
    public let toolID: ToolID
    public let parameters: [String: String]

    public init(toolID: ToolID, parameters: [String: String]) {
        self.toolID = toolID
        self.parameters = parameters
    }
}

public enum ToolDeepLink {
    public static func parse(_ url: URL) -> ToolLaunchRequest? {
        let pathParts = url.pathComponents.filter { $0 != "/" }
        guard url.scheme?.lowercased() == "without",
              url.host?.lowercased() == "tool",
              url.user == nil,
              url.password == nil,
              url.port == nil,
              pathParts.count == 1,
              let rawID = pathParts.first,
              let toolID = ToolID(rawValue: rawID) else {
            return nil
        }

        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let grouped = Dictionary(grouping: items, by: \.name)
        var uniqueValues = [String: String]()
        for (name, occurrences) in grouped where occurrences.count == 1 {
            if let value = occurrences[0].value {
                uniqueValues[name] = value
            }
        }
        let filtered = GeneratedToolCatalog.filteredParameters(for: toolID, from: uniqueValues)
        return ToolLaunchRequest(toolID: toolID, parameters: filtered)
    }
}

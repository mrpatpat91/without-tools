import Foundation

private struct LocalizedValue: Decodable {
    let de: String
    let en: String
}

private struct LocalizedList: Decodable {
    let de: [String]
    let en: [String]
}

private struct RawParameter: Decodable {
    let name: String
    let type: String
    let values: [String]?
    let min: Double?
    let max: Double?
    let maxLength: Int?
    let pattern: String?
    let controlID: String?

    enum CodingKeys: String, CodingKey {
        case name, type, values, min, max, pattern
        case maxLength = "max_length"
        case controlID = "control_id"
    }
}

private struct RawInputLimits: Decodable {
    let maximumInputBytes: Int64?
    let maximumFiles: Int
    let maximumTotalBytes: Int64?

    enum CodingKeys: String, CodingKey {
        case maximumInputBytes = "max_input_bytes"
        case maximumFiles = "max_files"
        case maximumTotalBytes = "max_total_bytes"
    }
}

private struct RawUI: Decodable {
    let sublabel: LocalizedValue?
    let note: LocalizedValue
}

private struct RawPlatforms: Decodable {
    let web: Bool
    let ios: Bool
}

private struct FAQ: Decodable {
    let q: String
    let a: String
}

private struct LocalizedFAQ: Decodable {
    let de: [FAQ]
    let en: [FAQ]
}

private struct SEO: Decodable {
    let title: LocalizedValue
    let description: LocalizedValue
    let faq: LocalizedFAQ
}

private struct RawTool: Decodable {
    let id: String
    let category: String
    let name: LocalizedValue
    let route: LocalizedValue
    let description: LocalizedValue
    let synonyms: LocalizedList
    let accepts: [String]
    let produces: [String]
    let params: [RawParameter]
    let localProcessing: Bool
    let platforms: RawPlatforms?
    let status: String
    let ui: RawUI
    let seo: SEO
    let inputLimits: RawInputLimits?

    enum CodingKeys: String, CodingKey {
        case id, category, name, route, description, synonyms, accepts, produces, params, platforms, status, ui, seo
        case localProcessing = "local_processing"
        case inputLimits = "input_limits"
    }
}

private enum GeneratorError: Error, CustomStringConvertible {
    case usage
    case invalid(String)
    case stale(String)

    var description: String {
        switch self {
        case .usage:
            "Usage: catalog-generator [--check] <tools.json> <catalog.swift> <shortcuts.swift>"
        case let .invalid(message):
            "Invalid tools.json: \(message)"
        case let .stale(path):
            "Generated file is stale: \(path)"
        }
    }
}

@main
private enum CatalogGenerator {
    /// `tools.json` is also consumed by JavaScript, so retain its exact
    /// integer envelope even though Swift's `Int64` can represent more.
    private static let maximumJSONSafeInteger: Int64 = 9_007_199_254_740_991

    static func main() throws {
        var arguments = Array(CommandLine.arguments.dropFirst())
        let checkOnly = arguments.first == "--check"
        if checkOnly { arguments.removeFirst() }
        guard arguments.count == 3 else { throw GeneratorError.usage }

        let sourceURL = URL(fileURLWithPath: arguments[0])
        let catalogURL = URL(fileURLWithPath: arguments[1])
        let shortcutsURL = URL(fileURLWithPath: arguments[2])
        let tools = try JSONDecoder().decode([RawTool].self, from: Data(contentsOf: sourceURL))
        try validate(tools)

        let iosTools = tools.filter { $0.platforms?.ios != false }
        let catalog = renderCatalog(iosTools)
        let shortcuts = renderShortcuts(iosTools)
        if checkOnly {
            try check(catalog, at: catalogURL)
            try check(shortcuts, at: shortcutsURL)
        } else {
            try write(catalog, to: catalogURL)
            try write(shortcuts, to: shortcutsURL)
        }
    }

    private static func validate(_ tools: [RawTool]) throws {
        guard !tools.isEmpty else { throw GeneratorError.invalid("catalog is empty") }
        let supportedCategories = Set(["images", "pdf", "video_audio", "data_office", "everyday_tech"])
        let supportedStatuses = Set(["ready", "soon"])
        let supportedParameterTypes = Set(["boolean", "enum", "integer", "number", "string"])
        var ids = Set<String>()
        var routes = Set<String>()

        for tool in tools {
            guard tool.id.range(of: "^[a-z][a-z0-9]*$", options: .regularExpression) != nil else {
                throw GeneratorError.invalid("unsupported id \(tool.id)")
            }
            guard ids.insert(tool.id).inserted else { throw GeneratorError.invalid("duplicate id \(tool.id)") }
            guard supportedCategories.contains(tool.category) else {
                throw GeneratorError.invalid("unsupported category \(tool.category) for \(tool.id)")
            }
            guard supportedStatuses.contains(tool.status) else {
                throw GeneratorError.invalid("unsupported status \(tool.status) for \(tool.id)")
            }
            guard tool.localProcessing else { throw GeneratorError.invalid("\(tool.id) is not local") }
            guard !tool.name.de.isEmpty, !tool.name.en.isEmpty,
                  !tool.description.de.isEmpty, !tool.description.en.isEmpty,
                  !tool.ui.note.de.isEmpty, !tool.ui.note.en.isEmpty else {
                throw GeneratorError.invalid("missing localization for \(tool.id)")
            }
            guard routes.insert(tool.route.de).inserted, routes.insert(tool.route.en).inserted else {
                throw GeneratorError.invalid("duplicate route for \(tool.id)")
            }
            guard tool.seo.faq.de.count == 3, tool.seo.faq.en.count == 3 else {
                throw GeneratorError.invalid("\(tool.id) must have three FAQs per language")
            }
            guard !tool.seo.title.de.isEmpty, !tool.seo.title.en.isEmpty,
                  !tool.seo.description.de.isEmpty, !tool.seo.description.en.isEmpty,
                  tool.seo.faq.de.allSatisfy({ !$0.q.isEmpty && !$0.a.isEmpty }),
                  tool.seo.faq.en.allSatisfy({ !$0.q.isEmpty && !$0.a.isEmpty }) else {
                throw GeneratorError.invalid("incomplete SEO localization for \(tool.id)")
            }
            if tool.accepts.isEmpty != (tool.inputLimits == nil) {
                throw GeneratorError.invalid("input_limits mismatch for \(tool.id)")
            }
            if let limits = tool.inputLimits {
                let streamedInput = limits.maximumInputBytes == nil
                let streamedTotal = limits.maximumTotalBytes == nil
                if streamedInput || streamedTotal {
                    guard streamedInput, streamedTotal, limits.maximumFiles == 1 else {
                        throw GeneratorError.invalid("null byte limits require exactly one streamed file for \(tool.id)")
                    }
                } else {
                    guard let maximumInputBytes = limits.maximumInputBytes,
                          let maximumTotalBytes = limits.maximumTotalBytes,
                          maximumInputBytes > 0,
                          maximumInputBytes <= maximumJSONSafeInteger,
                          limits.maximumFiles > 0,
                          Int64(limits.maximumFiles) <= maximumJSONSafeInteger,
                          maximumTotalBytes <= maximumJSONSafeInteger,
                          maximumTotalBytes >= maximumInputBytes else {
                        throw GeneratorError.invalid("invalid numeric input limit for \(tool.id)")
                    }
                }
            }
            var parameterNames = Set<String>()
            for parameter in tool.params {
                guard parameterNames.insert(parameter.name).inserted else {
                    throw GeneratorError.invalid("duplicate parameter \(parameter.name) for \(tool.id)")
                }
                guard supportedParameterTypes.contains(parameter.type) else {
                    throw GeneratorError.invalid("unsupported parameter type \(parameter.type) for \(tool.id)")
                }
                if parameter.type == "enum", parameter.values?.isEmpty != false {
                    throw GeneratorError.invalid("empty enum parameter \(parameter.name) for \(tool.id)")
                }
            }
        }

        for required in [
            "convert", "imageedit", "imageresize",
            "shrink", "ki", "hash", "password", "qr", "unittime", "contactfiles", "background", "ocr",
            "wm", "social", "imagecollage", "imagecolors", "exif", "exifview",
            "img2pdf", "merge", "pdfsplit", "pdfextract", "pdfimages", "pdftext",
            "pdfcompare", "pdfpages", "pdfwatermark", "pdfnumbers", "pdfmetadata",
            "invoice", "passport", "cv", "pdfxlsx", "pdfdocx",
            "videotrim", "videogif", "videomute", "videosocial",
            "favicon",
        ]
            where !ids.contains(required) {
            throw GeneratorError.invalid("missing native MVP tool \(required)")
        }

        let expectedNativeSchemas: [String: [String]] = [
            "convert": ["to:enum"],
            "imageedit": ["crop:enum", "orientation:enum", "format:enum"],
            "imageresize": [
                "mode:enum",
                "width:number",
                "height:number",
                "lock_aspect_ratio:boolean",
                "format:enum",
            ],
            "shrink": ["target_kb:number"],
            "ki": [
                "real:enum",
                "edit:enum",
                "kontext:enum",
                "image_type:enum",
                "visible_label:boolean",
                "position:enum",
                "style:enum",
                "size:enum",
            ],
            "hash": [],
            "password": [
                "length:integer",
                "lowercase:boolean",
                "uppercase:boolean",
                "numbers:boolean",
                "symbols:boolean",
                "exclude_ambiguous:boolean",
            ],
            "qr": ["mode:enum"],
            "unittime": ["mode:enum"],
            "contactfiles": ["mode:enum"],
            "background": [],
            "ocr": [],
            "wm": ["position:enum", "opacity:integer"],
            "social": ["preset:enum"],
            "imagecollage": ["layout:enum", "format:enum"],
            "imagecolors": ["scheme:enum"],
            "exif": [],
            "exifview": [],
            "img2pdf": [],
            "merge": [],
            "pdfsplit": ["mode:enum", "ranges:string"],
            "pdfextract": ["pages:string"],
            "pdfimages": ["format:enum", "dpi:enum"],
            "pdftext": [],
            "pdfcompare": ["view:enum"],
            "pdfpages": [],
            "pdfwatermark": ["position:enum", "opacity:integer"],
            "pdfnumbers": ["position:enum", "start:integer", "format:enum"],
            "pdfmetadata": ["remove_all:boolean"],
            "invoice": [],
            "passport": [],
            "cv": ["template:enum"],
            "pdfxlsx": [],
            "pdfdocx": [],
            "videotrim": ["start:string", "end:string"],
            "videogif": ["start_seconds:number", "duration_seconds:number", "fps:integer", "width:integer"],
            "videomute": [],
            "videosocial": ["preset:enum", "fit:enum"],
            "favicon": [],
        ]
        let toolsByID = Dictionary(uniqueKeysWithValues: tools.map { ($0.id, $0) })
        for (id, expectedSchema) in expectedNativeSchemas {
            let actualSchema = toolsByID[id]?.params.map { "\($0.name):\($0.type)" }
            guard actualSchema == expectedSchema else {
                throw GeneratorError.invalid("native intent schema changed for \(id)")
            }
        }
        guard toolsByID["convert"]?.produces == ["image/jpeg", "image/png", "image/webp", "image/avif"],
              toolsByID["convert"]?.inputLimits?.maximumInputBytes == 52_428_800,
              toolsByID["convert"]?.inputLimits?.maximumFiles == 20,
              toolsByID["convert"]?.inputLimits?.maximumTotalBytes == 314_572_800,
              toolsByID["imageedit"]?.produces == ["image/jpeg", "image/png", "image/webp"],
              toolsByID["imageedit"]?.inputLimits?.maximumFiles == 1,
              toolsByID["imageresize"]?.produces == ["image/jpeg", "image/png", "image/webp"],
              toolsByID["imageresize"]?.inputLimits?.maximumFiles == 1,
              toolsByID["shrink"]?.produces == ["image/jpeg"],
              toolsByID["ki"]?.produces == ["image/jpeg", "application/pdf"],
              toolsByID["ki"]?.inputLimits?.maximumInputBytes == 52_428_800,
              toolsByID["ki"]?.inputLimits?.maximumFiles == 1,
              toolsByID["ki"]?.inputLimits?.maximumTotalBytes == 52_428_800,
              toolsByID["hash"]?.accepts == ["*/*"],
              toolsByID["hash"]?.inputLimits?.maximumFiles == 1,
              toolsByID["hash"]?.inputLimits?.maximumInputBytes == nil,
              toolsByID["hash"]?.inputLimits?.maximumTotalBytes == nil,
              toolsByID["password"]?.accepts.isEmpty == true,
              toolsByID["img2pdf"]?.produces == ["application/pdf"],
              toolsByID["img2pdf"]?.inputLimits?.maximumFiles == 20,
              toolsByID["merge"]?.inputLimits?.maximumFiles == 20,
              toolsByID["pdfsplit"]?.produces == ["application/pdf"],
              toolsByID["pdfextract"]?.produces == ["application/pdf"],
              toolsByID["pdfimages"]?.produces == ["image/jpeg", "image/png"],
              toolsByID["pdftext"]?.produces == ["text/plain"],
              toolsByID["pdfcompare"]?.inputLimits?.maximumFiles == 2,
              toolsByID["pdfpages"]?.produces == ["application/pdf"],
              toolsByID["pdfwatermark"]?.produces == ["application/pdf"],
              toolsByID["pdfnumbers"]?.produces == ["application/pdf"],
              toolsByID["pdfmetadata"]?.produces == ["application/pdf"],
              toolsByID["social"]?.produces == ["image/jpeg"],
              toolsByID["social"]?.inputLimits?.maximumFiles == 1,
              toolsByID["passport"]?.produces == ["image/jpeg"],
              toolsByID["passport"]?.inputLimits?.maximumFiles == 1,
              toolsByID["cv"]?.accepts.isEmpty == true,
              toolsByID["cv"]?.produces == ["application/pdf"],
              toolsByID["pdfxlsx"]?.produces == ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
              toolsByID["pdfxlsx"]?.inputLimits?.maximumFiles == 1,
              toolsByID["pdfdocx"]?.produces == ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
              toolsByID["pdfdocx"]?.inputLimits?.maximumFiles == 1,
              toolsByID["videotrim"]?.produces == ["video/mp4", "video/webm"],
              toolsByID["videotrim"]?.inputLimits?.maximumInputBytes == 536_870_912,
              toolsByID["videotrim"]?.inputLimits?.maximumFiles == 1,
              toolsByID["videogif"]?.produces == ["image/gif"],
              toolsByID["videogif"]?.inputLimits?.maximumFiles == 1,
              toolsByID["videomute"]?.inputLimits?.maximumFiles == 1,
              toolsByID["videosocial"]?.produces == ["video/mp4", "video/webm"],
              toolsByID["videosocial"]?.inputLimits?.maximumFiles == 1,
              toolsByID["favicon"]?.produces == ["image/png", "application/zip"],
              toolsByID["favicon"]?.inputLimits?.maximumFiles == 1 else {
            throw GeneratorError.invalid("native intent file contract changed")
        }
    }

    private static func renderCatalog(_ tools: [RawTool]) -> String {
        let cases = tools.map { "    case \($0.id)" }.joined(separator: "\n")
        let entries = tools.map(renderEntry).joined(separator: ",\n")
        let parameterMap = tools.map { tool in
            let names = tool.params.map { swiftString($0.name) }.joined(separator: ", ")
            return "        .\(tool.id): [\(names)]"
        }.joined(separator: ",\n")

        return """
        // Generated from public/tools.json. Do not edit by hand.
        import Foundation

        public enum ToolID: String, CaseIterable, Sendable, Hashable, Codable {
        \(cases)
        }

        public enum GeneratedToolCatalog {
            public static let all: [ToolCatalogEntry] = [
        \(entries)
            ]

            public static let byID: [ToolID: ToolCatalogEntry] = Dictionary(
                uniqueKeysWithValues: all.map { ($0.id, $0) }
            )

            public static let allowedParameterNames: [ToolID: Set<String>] = [
        \(parameterMap)
            ]

            public static func filteredParameters(
                for toolID: ToolID,
                from values: [String: String]
            ) -> [String: String] {
                guard let entry = byID[toolID] else { return [:] }
                let definitions = Dictionary(
                    uniqueKeysWithValues: entry.parameters.map { ($0.name, $0) }
                )
                return values.filter { name, value in
                    definitions[name]?.accepts(value) == true
                }
            }
        }
        """ + "\n"
    }

    private static func renderEntry(_ tool: RawTool) -> String {
        let parameters = tool.params.map(renderParameter).joined(separator: ",\n")
        let sublabel = tool.ui.sublabel.map(renderLocalized) ?? "nil"
        let inputLimits: String
        if let limits = tool.inputLimits {
            inputLimits = "ToolInputLimits(maximumInputBytes: \(renderOptional(limits.maximumInputBytes)), maximumFiles: \(limits.maximumFiles), maximumTotalBytes: \(renderOptional(limits.maximumTotalBytes)))"
        } else {
            inputLimits = "nil"
        }

        let webStatus = tool.platforms?.web == false ? "unavailable" : tool.status
        return """
                ToolCatalogEntry(
                    id: .\(tool.id),
                    category: \(category(tool.category)),
                    name: \(renderLocalized(tool.name)),
                    route: \(renderLocalized(tool.route)),
                    description: \(renderLocalized(tool.description)),
                    synonymsDE: \(renderStrings(tool.synonyms.de)),
                    synonymsEN: \(renderStrings(tool.synonyms.en)),
                    acceptedTypes: \(renderStrings(tool.accepts)),
                    producedTypes: \(renderStrings(tool.produces)),
                    parameters: [
        \(parameters)
                    ],
                    isLocalProcessing: \(tool.localProcessing),
                    webStatus: .\(webStatus),
                    sublabel: \(sublabel),
                    note: \(renderLocalized(tool.ui.note)),
                    inputLimits: \(inputLimits)
                )
        """
    }

    private static func renderParameter(_ parameter: RawParameter) -> String {
        let kind = parameter.type == "enum" ? "enumeration" : parameter.type
        return """
                        ToolParameterDefinition(
                            name: \(swiftString(parameter.name)),
                            kind: .\(kind),
                            values: \(renderStrings(parameter.values ?? [])),
                            minimum: \(renderOptional(parameter.min)),
                            maximum: \(renderOptional(parameter.max)),
                            maximumLength: \(renderOptional(parameter.maxLength)),
                            pattern: \(renderOptionalString(parameter.pattern)),
                            controlID: \(renderOptionalString(parameter.controlID))
                        )
        """
    }

    private static func renderShortcuts(_ tools: [RawTool]) -> String {
        let ids = Set(tools.map(\.id))
        precondition(
            [
                "convert", "imageedit", "imageresize",
                "shrink", "ki", "hash", "password", "qr", "unittime", "contactfiles", "background", "ocr",
                "wm", "social", "imagecollage", "imagecolors", "exif", "exifview",
                "img2pdf", "merge", "pdfsplit", "pdfextract", "pdfimages", "pdftext",
                "pdfcompare", "pdfpages", "pdfwatermark", "pdfnumbers", "pdfmetadata",
                "invoice", "passport", "cv", "pdfxlsx", "pdfdocx",
                "videotrim", "videogif", "videomute", "videosocial",
                "favicon",
            ]
                .allSatisfy(ids.contains)
        )
        return """
        // Generated from public/tools.json plus the reviewed native-intent overlay. Do not edit by hand.
        import AppIntents

        @available(iOS 18.0, macOS 15.0, *)
        public struct WITHOUTAppShortcuts: AppShortcutsProvider {
            public static var appShortcuts: [AppShortcut] {
                AppShortcut(
                    intent: ShrinkImageIntent(),
                    phrases: [
                        "Bild mit \\(.applicationName) verkleinern",
                        "Resize an image with \\(.applicationName)",
                    ],
                    shortTitle: "Resize image",
                    systemImageName: "photo.badge.arrow.down"
                )
                AppShortcut(
                    intent: CheckSHA256Intent(),
                    phrases: [
                        "Hash mit \\(.applicationName) prüfen",
                        "Check a hash with \\(.applicationName)",
                    ],
                    shortTitle: "Check SHA-256",
                    systemImageName: "number"
                )
                AppShortcut(
                    intent: GeneratePasswordIntent(),
                    phrases: [
                        "Passwort mit \\(.applicationName) erstellen",
                        "Generate a password with \\(.applicationName)",
                    ],
                    shortTitle: "Generate password",
                    systemImageName: "key"
                )
                AppShortcut(
                    intent: GenerateTextQRCodeIntent(),
                    phrases: [
                        "QR-Code mit \\(.applicationName) erstellen",
                        "Create a QR code with \\(.applicationName)",
                    ],
                    shortTitle: "Create QR code",
                    systemImageName: "qrcode"
                )
                AppShortcut(
                    intent: ConvertUnitIntent(),
                    phrases: [
                        "Einheit mit \\(.applicationName) umrechnen",
                        "Convert a unit with \\(.applicationName)",
                    ],
                    shortTitle: "Convert unit",
                    systemImageName: "arrow.left.arrow.right"
                )
                AppShortcut(
                    intent: CreateCalendarEventFileIntent(),
                    phrases: [
                        "Kalenderdatei mit \\(.applicationName) erstellen",
                        "Create a calendar file with \\(.applicationName)",
                    ],
                    shortTitle: "Create event file",
                    systemImageName: "calendar.badge.plus"
                )
                AppShortcut(
                    intent: CreateContactFileIntent(),
                    phrases: [
                        "Kontaktdatei mit \\(.applicationName) erstellen",
                        "Create a contact file with \\(.applicationName)",
                    ],
                    shortTitle: "Create contact file",
                    systemImageName: "person.crop.circle.badge.plus"
                )
                AppShortcut(
                    intent: RecognizeTextIntent(),
                    phrases: [
                        "Text mit \\(.applicationName) erkennen",
                        "Recognize text with \\(.applicationName)",
                    ],
                    shortTitle: "Recognize text",
                    systemImageName: "text.viewfinder"
                )
                AppShortcut(
                    intent: RemoveImageBackgroundIntent(),
                    phrases: [
                        "Bildhintergrund mit \\(.applicationName) entfernen",
                        "Remove an image background with \\(.applicationName)",
                    ],
                    shortTitle: "Remove background",
                    systemImageName: "person.crop.rectangle"
                )
                AppShortcut(
                    intent: RemoveImageMetadataIntent(),
                    phrases: [
                        "Bildmetadaten mit \\(.applicationName) entfernen",
                        "Remove image metadata with \\(.applicationName)",
                    ],
                    shortTitle: "Remove image metadata",
                    systemImageName: "eye.slash"
                )
            }

            public static let shortcutTileColor: ShortcutTileColor = .grayBlue
        }
        """ + "\n"
    }

    private static func renderLocalized(_ value: LocalizedValue) -> String {
        "LocalizedText(de: \(swiftString(value.de)), en: \(swiftString(value.en)))"
    }

    private static func category(_ rawValue: String) -> String {
        switch rawValue {
        case "images": ".images"
        case "pdf": ".pdf"
        case "video_audio": ".videoAudio"
        case "data_office": ".dataOffice"
        case "everyday_tech": ".everydayTech"
        default: preconditionFailure("validated category")
        }
    }

    private static func renderStrings(_ values: [String]) -> String {
        "[" + values.map(swiftString).joined(separator: ", ") + "]"
    }

    private static func swiftString(_ value: String) -> String {
        var escaped = ""
        escaped.reserveCapacity(value.count + 2)
        for scalar in value.unicodeScalars {
            switch scalar.value {
            case 0x22: escaped += "\\\""
            case 0x5C: escaped += "\\\\"
            case 0x0A: escaped += "\\n"
            case 0x0D: escaped += "\\r"
            case 0x09: escaped += "\\t"
            case 0x00...0x1F, 0x7F:
                escaped += "\\u{\(String(scalar.value, radix: 16))}"
            default:
                escaped.unicodeScalars.append(scalar)
            }
        }
        return "\"\(escaped)\""
    }

    private static func renderOptional(_ value: Double?) -> String {
        value.map { String(format: "%.15g", locale: Locale(identifier: "en_US_POSIX"), $0) } ?? "nil"
    }

    private static func renderOptional(_ value: Int?) -> String {
        value.map(String.init) ?? "nil"
    }

    private static func renderOptional(_ value: Int64?) -> String {
        value.map(String.init) ?? "nil"
    }

    private static func renderOptionalString(_ value: String?) -> String {
        value.map(swiftString) ?? "nil"
    }

    private static func write(_ content: String, to url: URL) throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try Data(content.utf8).write(to: url, options: .atomic)
    }

    private static func check(_ expected: String, at url: URL) throws {
        guard let actual = try? String(contentsOf: url, encoding: .utf8), actual == expected else {
            throw GeneratorError.stale(url.path)
        }
    }
}

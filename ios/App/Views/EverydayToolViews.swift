import SwiftUI
import WithoutCore

struct QRCodeToolView: View {
    private enum Mode: String, CaseIterable {
        case text
        case wifi
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var mode: Mode
    @State private var text = ""
    @State private var networkName = ""
    @State private var password = ""
    @State private var security = WiFiSecurity.wpa
    @State private var hiddenNetwork = false
    @State private var result: (data: Data, url: URL)?
    @State private var errorMessage: String?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _mode = State(initialValue: Mode(rawValue: launchParameters["mode"] ?? "") ?? .text)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)

                ToolFormSection(title: model.text(de: "Inhalt", en: "Content")) {
                    Picker(model.text(de: "Art", en: "Type"), selection: $mode) {
                        Text(model.text(de: "Text oder Link", en: "Text or link")).tag(Mode.text)
                        Text(model.text(de: "WLAN", en: "Wi-Fi")).tag(Mode.wifi)
                    }
                    .pickerStyle(.segmented)

                    if mode == .text {
                        TextField(
                            model.text(de: "Text oder Link", en: "Text or link"),
                            text: $text,
                            axis: .vertical
                        )
                        .textFieldStyle(.roundedBorder)
                        Text("\(text.utf8.count) / \(QRCodeService.maximumPayloadBytes) Byte")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    } else {
                        TextField(model.text(de: "WLAN-Name", en: "Network name"), text: $networkName)
                            .textFieldStyle(.roundedBorder)
                        SecureField(model.text(de: "Passwort", en: "Password"), text: $password)
                            .textFieldStyle(.roundedBorder)
                        Picker(model.text(de: "Sicherheit", en: "Security"), selection: $security) {
                            Text("WPA/WPA2/WPA3").tag(WiFiSecurity.wpa)
                            Text("WEP").tag(WiFiSecurity.wep)
                            Text(model.text(de: "Ohne Passwort", en: "No password")).tag(WiFiSecurity.none)
                        }
                        Toggle(model.text(de: "Verstecktes Netzwerk", en: "Hidden network"), isOn: $hiddenNetwork)
                    }
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    generate()
                } label: {
                    Label(model.text(de: "QR-Code erstellen", en: "Create QR code"), systemImage: "qrcode")
                }
                .buttonStyle(PrimaryActionButtonStyle())

                if let result {
                    ResultCard {
                        Text(model.text(de: "PNG bereit", en: "PNG ready"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        if let image = PlatformSupport.image(data: result.data) {
                            image
                                .interpolation(.none)
                                .resizable()
                                .scaledToFit()
                                .frame(maxWidth: 320, maxHeight: 320)
                                .accessibilityLabel(model.text(de: "Erstellter QR-Code", en: "Generated QR code"))
                        }
                        ShareLink(
                            item: PNGResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "Teilen oder sichern", en: "Share or save"), systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .onChange(of: mode) { _, _ in clearResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { clearResult() }
    }

    private func generate() {
        clearResult()
        errorMessage = nil
        do {
            let payload: String
            switch mode {
            case .text:
                payload = text
            case .wifi:
                payload = try QRCodeService.wifiPayload(
                    networkName: networkName,
                    password: security == .none ? "" : password,
                    security: security,
                    hidden: hiddenNetwork
                )
            }
            let data = try QRCodeService.png(payload: payload)
            let url = try TemporaryFiles.write(data, filename: "without-qr.png")
            result = (data, url)
        } catch {
            errorMessage = model.errorText(for: error)
        }
    }

    private func clearResult() {
        if let url = result?.url { TemporaryFiles.remove(url) }
        result = nil
    }
}

struct UnitTimeToolView: View {
    private enum Mode: String, CaseIterable {
        case units
        case time
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var mode: Mode
    @State private var inputValue = 1.0
    @State private var dimension = UnitDimension.length
    @State private var sourceUnit = ConvertibleUnit.meters
    @State private var destinationUnit = ConvertibleUnit.kilometers
    @State private var localDate = Date()
    @State private var sourceTimeZone = TimeZone.current.identifier
    @State private var destinationTimeZone = "UTC"
    @State private var result: String?
    @State private var errorMessage: String?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _mode = State(initialValue: Mode(rawValue: launchParameters["mode"] ?? "") ?? .units)
    }

    private var availableUnits: [ConvertibleUnit] {
        UnitTimeService.units(in: dimension)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "Umrechnung", en: "Conversion")) {
                    Picker(model.text(de: "Modus", en: "Mode"), selection: $mode) {
                        Text(model.text(de: "Einheiten", en: "Units")).tag(Mode.units)
                        Text(model.text(de: "Zeitzonen", en: "Time zones")).tag(Mode.time)
                    }
                    .pickerStyle(.segmented)

                    if mode == .units {
                        unitForm
                    } else {
                        timeForm
                    }
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    convert()
                } label: {
                    Label(model.text(de: "Umrechnen", en: "Convert"), systemImage: "arrow.left.arrow.right")
                }
                .buttonStyle(PrimaryActionButtonStyle())

                if let result {
                    ResultCard {
                        Text(model.text(de: "Ergebnis", en: "Result"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(result)
                            .font(.title3.monospacedDigit())
                            .textSelection(.enabled)
                        HStack {
                            Button {
                                PlatformSupport.copyToPasteboard(result)
                            } label: {
                                Label(model.text(de: "Kopieren", en: "Copy"), systemImage: "doc.on.doc")
                            }
                            ShareLink(item: result) {
                                Label(model.text(de: "Teilen", en: "Share"), systemImage: "square.and.arrow.up")
                            }
                        }
                        .buttonStyle(.bordered)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .onChange(of: dimension) { _, value in
            let units = UnitTimeService.units(in: value)
            sourceUnit = units[0]
            destinationUnit = units[min(1, units.count - 1)]
            result = nil
        }
        .onChange(of: mode) { _, _ in result = nil; errorMessage = nil }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
    }

    @ViewBuilder
    private var unitForm: some View {
        Picker(model.text(de: "Kategorie", en: "Category"), selection: $dimension) {
            ForEach(UnitDimension.allCases, id: \.self) { value in
                Text(dimensionName(value)).tag(value)
            }
        }
        TextField(model.text(de: "Wert", en: "Value"), value: $inputValue, format: .number)
            .withoutDecimalKeyboard()
            .textFieldStyle(.roundedBorder)
        Picker(model.text(de: "Von", en: "From"), selection: $sourceUnit) {
            ForEach(availableUnits, id: \.self) { unit in Text(unit.symbol).tag(unit) }
        }
        Picker(model.text(de: "Nach", en: "To"), selection: $destinationUnit) {
            ForEach(availableUnits, id: \.self) { unit in Text(unit.symbol).tag(unit) }
        }
    }

    @ViewBuilder
    private var timeForm: some View {
        DatePicker(
            model.text(de: "Lokales Datum und Uhrzeit", en: "Local date and time"),
            selection: $localDate,
            displayedComponents: [.date, .hourAndMinute]
        )
        Picker(model.text(de: "Ausgangszeitzone", en: "Source time zone"), selection: $sourceTimeZone) {
            ForEach(TimeZone.knownTimeZoneIdentifiers, id: \.self) { Text($0).tag($0) }
        }
        Picker(model.text(de: "Zielzeitzone", en: "Destination time zone"), selection: $destinationTimeZone) {
            ForEach(TimeZone.knownTimeZoneIdentifiers, id: \.self) { Text($0).tag($0) }
        }
    }

    private func convert() {
        result = nil
        errorMessage = nil
        do {
            switch mode {
            case .units:
                let value = try UnitTimeService.convert(inputValue, from: sourceUnit, to: destinationUnit)
                result = "\(format(inputValue)) \(sourceUnit.symbol) = \(format(value)) \(destinationUnit.symbol)"
            case .time:
                let converted = try UnitTimeService.convertLocalTime(
                    localDate,
                    from: sourceTimeZone,
                    to: destinationTimeZone,
                    locale: model.language.locale
                )
                result = "\(converted.sourceText)\n→ \(converted.destinationText)"
            }
        } catch {
            errorMessage = model.errorText(for: error)
        }
    }

    private func format(_ value: Double) -> String {
        value.formatted(
            .number
                .locale(model.language.locale)
                .precision(.significantDigits(1...15))
        )
    }

    private func dimensionName(_ value: UnitDimension) -> String {
        switch value {
        case .length: model.text(de: "Länge", en: "Length")
        case .mass: model.text(de: "Masse", en: "Mass")
        case .temperature: model.text(de: "Temperatur", en: "Temperature")
        case .volume: model.text(de: "Volumen", en: "Volume")
        case .area: model.text(de: "Fläche", en: "Area")
        case .speed: model.text(de: "Geschwindigkeit", en: "Speed")
        case .pressure: model.text(de: "Druck", en: "Pressure")
        case .energy: model.text(de: "Energie", en: "Energy")
        case .power: model.text(de: "Leistung", en: "Power")
        case .data: model.text(de: "Daten", en: "Data")
        }
    }
}

struct ContactFilesToolView: View {
    private enum Mode: String, CaseIterable {
        case event
        case contact
    }

    private struct FileResult {
        let url: URL
        let title: String
    }

    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var mode: Mode
    @State private var eventTitle = ""
    @State private var eventLocation = ""
    @State private var eventNotes = ""
    @State private var eventStart = Date()
    @State private var eventEnd = Date().addingTimeInterval(3_600)
    @State private var eventAllDay = false
    @State private var eventTimeZone = TimeZone.current.identifier
    @State private var givenName = ""
    @State private var familyName = ""
    @State private var organization = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var website = ""
    @State private var contactNotes = ""
    @State private var result: FileResult?
    @State private var errorMessage: String?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String]) {
        self.entry = entry
        _mode = State(initialValue: Mode(rawValue: launchParameters["mode"] ?? "") ?? .event)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                ToolFormSection(title: model.text(de: "Dateiinhalt", en: "File content")) {
                    Picker(model.text(de: "Art", en: "Type"), selection: $mode) {
                        Text(model.text(de: "Kalendertermin", en: "Calendar event")).tag(Mode.event)
                        Text(model.text(de: "Kontakt", en: "Contact")).tag(Mode.contact)
                    }
                    .pickerStyle(.segmented)

                    if mode == .event { eventForm } else { contactForm }
                }

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button {
                    createFile()
                } label: {
                    Label(model.text(de: "Datei erstellen", en: "Create file"), systemImage: "doc.badge.plus")
                }
                .buttonStyle(PrimaryActionButtonStyle())

                if let result {
                    ResultCard {
                        Text(result.title)
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(result.url.pathExtension.uppercased())
                            .font(.body.monospaced())
                        ShareLink(
                            item: GenericResultArtifact(url: result.url),
                            preview: SharePreview(Text(result.url.lastPathComponent))
                        ) {
                            Label(model.text(de: "Öffnen, teilen oder sichern", en: "Open, share or save"), systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .onChange(of: mode) { _, _ in clearResult(); errorMessage = nil }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear { clearResult() }
    }

    @ViewBuilder
    private var eventForm: some View {
        TextField(model.text(de: "Titel", en: "Title"), text: $eventTitle)
            .textFieldStyle(.roundedBorder)
        TextField(model.text(de: "Ort (optional)", en: "Location (optional)"), text: $eventLocation)
            .textFieldStyle(.roundedBorder)
        DatePicker(model.text(de: "Beginn", en: "Start"), selection: $eventStart)
        DatePicker(model.text(de: "Ende", en: "End"), selection: $eventEnd)
        Toggle(model.text(de: "Ganztägig", en: "All day"), isOn: $eventAllDay)
        Picker(model.text(de: "Zeitzone", en: "Time zone"), selection: $eventTimeZone) {
            ForEach(TimeZone.knownTimeZoneIdentifiers, id: \.self) { Text($0).tag($0) }
        }
        TextField(model.text(de: "Notiz (optional)", en: "Notes (optional)"), text: $eventNotes, axis: .vertical)
            .textFieldStyle(.roundedBorder)
    }

    @ViewBuilder
    private var contactForm: some View {
        TextField(model.text(de: "Vorname", en: "Given name"), text: $givenName)
            .textFieldStyle(.roundedBorder)
        TextField(model.text(de: "Nachname", en: "Family name"), text: $familyName)
            .textFieldStyle(.roundedBorder)
        TextField(model.text(de: "Organisation", en: "Organization"), text: $organization)
            .textFieldStyle(.roundedBorder)
        TextField(model.text(de: "E-Mail", en: "Email"), text: $email)
            .textFieldStyle(.roundedBorder)
        TextField(model.text(de: "Telefon", en: "Phone"), text: $phone)
            .textFieldStyle(.roundedBorder)
        TextField(model.text(de: "Website", en: "Website"), text: $website)
            .textFieldStyle(.roundedBorder)
        TextField(model.text(de: "Notiz", en: "Notes"), text: $contactNotes, axis: .vertical)
            .textFieldStyle(.roundedBorder)
    }

    private func createFile() {
        clearResult()
        errorMessage = nil
        do {
            switch mode {
            case .event:
                let data = try ContactFileService.calendarFile(
                    CalendarEventInput(
                        title: eventTitle,
                        location: eventLocation,
                        notes: eventNotes,
                        start: eventStart,
                        end: eventEnd,
                        allDay: eventAllDay,
                        timeZoneIdentifier: eventTimeZone
                    )
                )
                result = FileResult(
                    url: try TemporaryFiles.write(data, filename: "without-event.ics"),
                    title: model.text(de: "Kalenderdatei bereit", en: "Calendar file ready")
                )
            case .contact:
                let data = try ContactFileService.contactFile(
                    ContactCardInput(
                        givenName: givenName,
                        familyName: familyName,
                        organization: organization,
                        email: email,
                        phone: phone,
                        website: website,
                        notes: contactNotes
                    )
                )
                result = FileResult(
                    url: try TemporaryFiles.write(data, filename: "without-contact.vcf"),
                    title: model.text(de: "Kontaktdatei bereit", en: "Contact file ready")
                )
            }
        } catch {
            errorMessage = model.errorText(for: error)
        }
    }

    private func clearResult() {
        if let url = result?.url { TemporaryFiles.remove(url) }
        result = nil
    }
}

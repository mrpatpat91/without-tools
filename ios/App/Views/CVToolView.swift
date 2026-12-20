import CoreTransferable
import Foundation
@preconcurrency import PDFKit
import SwiftUI
import UniformTypeIdentifiers
import WithoutCore

private struct CVPDFResultArtifact: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .pdf) { artifact in
            SentTransferredFile(artifact.url)
        }
    }
}

private struct CVFormEntry: Identifiable, Equatable, Hashable {
    let id: UUID
    var title: String
    var place: String
    var from: String
    var to: String
    var description: String

    init(
        id: UUID = UUID(),
        title: String = "",
        place: String = "",
        from: String = "",
        to: String = "",
        description: String = ""
    ) {
        self.id = id
        self.title = title
        self.place = place
        self.from = from
        self.to = to
        self.description = description
    }

    var native: NativeCVTimelineEntry {
        NativeCVTimelineEntry(title: title, place: place, from: from, to: to, description: description)
    }
}

struct CVToolView: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    @State private var template: NativeCVTemplate
    @State private var name = ""
    @State private var professionalTitle = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var location = ""
    @State private var website = ""
    @State private var profile = ""
    @State private var work = [CVFormEntry()]
    @State private var education = [CVFormEntry()]
    @State private var skills = ""
    @State private var languages = ""
    @State private var result: NativeCVArtifact?
    @State private var errorMessage: String?
    @State private var isProcessing = false
    @State private var processingTask: Task<Void, Never>?
    @State private var activeRequestID: UUID?
    @AccessibilityFocusState private var errorIsFocused: Bool
    @AccessibilityFocusState private var resultIsFocused: Bool

    init(entry: ToolCatalogEntry, launchParameters: [String: String] = [:]) {
        self.entry = entry
        _template = State(initialValue: launchParameters["template"].flatMap(NativeCVTemplate.init(rawValue:)) ?? .clear)
        // Only the catalog's typed template parameter is accepted. Unknown parameters are discarded,
        // and no document is generated until the visible action is invoked.
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ToolScreenHeader(entry: entry)
                templateSection
                personalSection
                timelineSection(kind: .work)
                timelineSection(kind: .education)
                listSection

                Text(model.text(
                    de: "Deine Angaben bleiben auf diesem Gerät. Die lokale PDF-Ausgabe nutzt Systemschriften mit geprüftem Zeichen-Fallback; nicht sicher exportierbare Zeichen wie farbige Emoji werden vor der Erstellung gemeldet.",
                    en: "Your details stay on this device. The local PDF uses system fonts with checked character fallback; characters that cannot be exported safely, such as colour emoji, are reported before creation."
                ))
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityElement(children: .combine)

                Text(model.text(
                    de: "Sicherheitsgrenzen: je 100 Stationen für Beruf und Ausbildung, je 200 Kenntnisse und Sprachen, insgesamt 256 KB Text, höchstens 40 PDF-Seiten. Eingaben werden nie still gekürzt.",
                    en: "Safety limits: 100 experience and education entries each, 200 skills and languages each, 256 KB total text, and at most 40 PDF pages. Entries are never silently truncated."
                ))
                .font(.footnote.weight(.medium))

                if let errorMessage {
                    ErrorBanner(message: errorMessage)
                        .accessibilityFocused($errorIsFocused)
                }

                Button { generatePreview() } label: {
                    if isProcessing {
                        HStack {
                            ProgressView().tint(PlatformSupport.backgroundColor)
                            Text(model.text(de: "A4-PDF wird erstellt …", en: "Creating A4 PDF …"))
                        }
                    } else {
                        Label(model.text(de: "Vorschau lokal erstellen", en: "Create local preview"), systemImage: "doc.text")
                    }
                }
                .buttonStyle(PrimaryActionButtonStyle())
                .disabled(isProcessing)
                .accessibilityHint(model.text(
                    de: "Prüft die sichtbaren Eingaben und erstellt erst dann lokal ein PDF.",
                    en: "Validates the visible entries and only then creates a PDF locally."
                ))

                if let result {
                    ResultCard {
                        Text(model.text(de: "Lebenslauf-Vorschau", en: "Résumé preview"))
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityFocused($resultIsFocused)
                        Text(model.text(
                            de: "Erste von \(result.pageCount) Seite(n). Das gespeicherte PDF enthält alle Seiten.",
                            en: "First of \(result.pageCount) page(s). The saved PDF contains every page."
                        ))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        CVPDFPreview(url: result.url)
                            .frame(minHeight: 400, idealHeight: 560, maxHeight: 680)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.primary.opacity(0.2)))
                            .accessibilityLabel(model.text(
                                de: "Vorschau der ersten Lebenslaufseite",
                                en: "Preview of the first résumé page"
                            ))
                        LabeledContent(model.text(de: "Vorlage", en: "Template"), value: templateName(result.template))
                        LabeledContent(
                            "PDF",
                            value: ByteCountFormatter.string(fromByteCount: Int64(clamping: result.byteCount), countStyle: .file)
                        )
                        ShareLink(item: CVPDFResultArtifact(url: result.url), preview: SharePreview(Text(result.filename))) {
                            Label(model.text(de: "PDF teilen oder sichern", en: "Share or save PDF"), systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.primary)
                    }
                    ResultAdView()
                }
            }
            .padding(24)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(entry.name.value(languageCode: model.languageCode))
        .onChange(of: formRevision) { _, _ in invalidateResult() }
        .onChange(of: errorMessage) { _, value in errorIsFocused = value != nil }
        .onChange(of: result != nil) { _, value in resultIsFocused = value }
        .onDisappear {
            cancelProcessing()
            clearResult()
        }
    }

    private var templateSection: some View {
        ToolFormSection(title: model.text(de: "Vorlage", en: "Template")) {
            Picker(model.text(de: "Vorlage", en: "Template"), selection: $template) {
                ForEach(NativeCVTemplate.allCases, id: \.self) { value in
                    Text(templateName(value)).tag(value)
                }
            }
            .pickerStyle(.segmented)
            Text(templateDescription(template))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .disabled(isProcessing)
    }

    private var personalSection: some View {
        ToolFormSection(title: model.text(de: "Persönliche Angaben", en: "Personal details")) {
            cvField(model.text(de: "Vor- und Nachname", en: "Full name"), text: $name, maximum: NativeCVLimits.maximumNameCharacters)
                .textContentType(.name)
            cvField(model.text(de: "Berufsbezeichnung", en: "Professional title"), text: $professionalTitle)
            cvField("E-Mail", text: $email)
                .textContentType(.emailAddress)
                .withoutEmailKeyboard()
            cvField(model.text(de: "Telefon", en: "Phone"), text: $phone)
                .textContentType(.telephoneNumber)
            cvField(model.text(de: "Ort", en: "Location"), text: $location)
            cvField(model.text(de: "Website oder Profil", en: "Website or profile"), text: $website)
                .withoutURLKeyboard()
            VStack(alignment: .leading, spacing: 5) {
                Text(model.text(de: "Kurzprofil", en: "Profile")).font(.subheadline)
                TextField(model.text(de: "Kurzprofil", en: "Profile"), text: $profile, axis: .vertical)
                    .lineLimit(5...12)
                    .textFieldStyle(.roundedBorder)
                counter(profile, maximum: NativeCVLimits.maximumProfileCharacters)
            }
        }
        .disabled(isProcessing)
    }

    private enum TimelineKind { case work, education }

    @ViewBuilder
    private func timelineSection(kind: TimelineKind) -> some View {
        let sectionTitle = kind == .work
            ? model.text(de: "Berufserfahrung", en: "Experience")
            : model.text(de: "Ausbildung", en: "Education")
        ToolFormSection(title: sectionTitle) {
            let binding = kind == .work ? $work : $education
            ForEach(Array(binding.wrappedValue.indices), id: \.self) { index in
                timelineEditor(kind: kind, index: index)
                if index < binding.wrappedValue.count - 1 { Divider() }
            }
            Button {
                if kind == .work { work.append(CVFormEntry()) }
                else { education.append(CVFormEntry()) }
            } label: {
                Label(
                    kind == .work
                        ? model.text(de: "Station hinzufügen", en: "Add position")
                        : model.text(de: "Ausbildung hinzufügen", en: "Add education"),
                    systemImage: "plus"
                )
            }
            .buttonStyle(.bordered)
            .disabled(isProcessing || binding.wrappedValue.count >= NativeCVLimits.maximumEntriesPerSection)
        }
        .disabled(isProcessing)
    }

    @ViewBuilder
    private func timelineEditor(kind: TimelineKind, index: Int) -> some View {
        let entries = kind == .work ? $work : $education
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(model.text(de: "Station \(index + 1)", en: "Entry \(index + 1)"))
                    .font(.subheadline.bold())
                Spacer()
                Button(role: .destructive) {
                    if kind == .work { work.remove(at: index) }
                    else { education.remove(at: index) }
                } label: {
                    Label(model.text(de: "Entfernen", en: "Remove"), systemImage: "trash").labelStyle(.iconOnly)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(model.text(de: "Station \(index + 1) entfernen", en: "Remove entry \(index + 1)"))
            }
            cvField(
                kind == .work ? model.text(de: "Position", en: "Position") : model.text(de: "Abschluss oder Qualifikation", en: "Degree or qualification"),
                text: entries[index].title,
                maximum: NativeCVLimits.maximumEntryFieldCharacters
            )
            cvField(
                kind == .work ? model.text(de: "Unternehmen oder Organisation", en: "Company or organisation") : model.text(de: "Schule, Hochschule oder Einrichtung", en: "School, university or institution"),
                text: entries[index].place,
                maximum: NativeCVLimits.maximumEntryFieldCharacters
            )
            HStack(alignment: .top) {
                cvField(model.text(de: "Von", en: "From"), text: entries[index].from, maximum: NativeCVLimits.maximumEntryFieldCharacters)
                cvField(model.text(de: "Bis", en: "To"), text: entries[index].to, maximum: NativeCVLimits.maximumEntryFieldCharacters)
            }
            VStack(alignment: .leading, spacing: 5) {
                Text(kind == .work ? model.text(de: "Aufgaben und Ergebnisse", en: "Responsibilities and results") : model.text(de: "Schwerpunkte oder Details", en: "Focus or details"))
                    .font(.subheadline)
                TextField(model.text(de: "Beschreibung", en: "Description"), text: entries[index].description, axis: .vertical)
                    .lineLimit(4...10)
                    .textFieldStyle(.roundedBorder)
                counter(entries[index].description.wrappedValue, maximum: NativeCVLimits.maximumEntryDescriptionCharacters)
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var listSection: some View {
        ToolFormSection(title: model.text(de: "Kenntnisse und Sprachen", en: "Skills and languages")) {
            VStack(alignment: .leading, spacing: 5) {
                Text(model.text(de: "Kenntnisse", en: "Skills")).font(.subheadline)
                TextField(
                    model.text(de: "Eine Angabe pro Zeile, Komma oder Semikolon", en: "One item per line, comma, or semicolon"),
                    text: $skills,
                    axis: .vertical
                )
                .lineLimit(4...10)
                .textFieldStyle(.roundedBorder)
                Text(model.text(de: "\(splitList(skills).count) / 200 Angaben", en: "\(splitList(skills).count) / 200 items"))
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 5) {
                Text(model.text(de: "Sprachen", en: "Languages")).font(.subheadline)
                TextField(
                    model.text(de: "Deutsch — Muttersprache", en: "English — native"),
                    text: $languages,
                    axis: .vertical
                )
                .lineLimit(3...8)
                .textFieldStyle(.roundedBorder)
                Text(model.text(de: "\(splitList(languages).count) / 200 Angaben", en: "\(splitList(languages).count) / 200 items"))
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .disabled(isProcessing)
    }

    @ViewBuilder
    private func cvField(_ label: String, text: Binding<String>, maximum: Int = NativeCVLimits.maximumShortFieldCharacters) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(.subheadline)
            TextField(label, text: text).textFieldStyle(.roundedBorder)
            counter(text.wrappedValue, maximum: maximum)
        }
    }

    @ViewBuilder
    private func counter(_ value: String, maximum: Int) -> some View {
        Text("\(value.count) / \(maximum)")
            .font(.caption.monospacedDigit())
            .foregroundStyle(value.count > maximum ? Color.primary : Color.secondary)
            .accessibilityLabel(model.text(de: "\(value.count) von \(maximum) Zeichen", en: "\(value.count) of \(maximum) characters"))
    }

    private var formRevision: Int {
        var hasher = Hasher()
        hasher.combine(template)
        [name, professionalTitle, email, phone, location, website, profile, skills, languages].forEach { hasher.combine($0) }
        work.forEach { hasher.combine($0) }
        education.forEach { hasher.combine($0) }
        return hasher.finalize()
    }

    private func splitList(_ value: String) -> [String] {
        value.components(separatedBy: CharacterSet(charactersIn: "\n,;"))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    private func generatePreview() {
        cancelProcessing()
        clearResult()
        errorMessage = nil
        let data = NativeCVData(
            name: name, professionalTitle: professionalTitle, email: email, phone: phone,
            location: location, website: website, profile: profile,
            work: work.map(\.native), education: education.map(\.native),
            skills: splitList(skills), languages: splitList(languages)
        )
        isProcessing = true
        let requestID = UUID()
        activeRequestID = requestID
        let selectedTemplate = template
        let locale: NativeCVLocale = model.isGerman ? .de : .en
        processingTask = Task { @MainActor in
            var pending: NativeCVArtifact?
            var handedOff = false
            defer {
                if !handedOff, let pending { NativeCVProcessor.removeOutput(containing: pending.url) }
                if activeRequestID == requestID {
                    activeRequestID = nil
                    isProcessing = false
                }
            }
            do {
                pending = try await NativeCVProcessor.generate(data, template: selectedTemplate, locale: locale)
                try Task.checkCancellation()
                guard activeRequestID == requestID, let pending else { return }
                result = pending
                handedOff = true
            } catch is CancellationError {
                return
            } catch {
                if activeRequestID == requestID { errorMessage = cvErrorText(error) }
            }
        }
    }

    private func invalidateResult() {
        guard result != nil || isProcessing else { return }
        cancelProcessing()
        clearResult()
        errorMessage = model.text(
            de: "Eingaben geändert. Bitte die Vorschau neu erstellen.",
            en: "Details changed. Please create the preview again."
        )
    }

    private func cancelProcessing() {
        processingTask?.cancel()
        processingTask = nil
        activeRequestID = nil
        isProcessing = false
    }

    private func clearResult() {
        if let result { NativeCVProcessor.removeOutput(containing: result.url) }
        result = nil
    }

    private func templateName(_ value: NativeCVTemplate) -> String {
        switch value {
        case .clear: model.text(de: "Klar", en: "Clear")
        case .line: model.text(de: "Linie", en: "Line")
        case .compact: model.text(de: "Kompakt", en: "Compact")
        }
    }

    private func templateDescription(_ value: NativeCVTemplate) -> String {
        switch value {
        case .clear: model.text(de: "Offen und ruhig", en: "Open and calm")
        case .line: model.text(de: "Präzise gegliedert", en: "Precisely structured")
        case .compact: model.text(de: "Platzsparend", en: "Space-saving")
        }
    }

    private func cvErrorText(_ error: Error) -> String {
        guard let error = error as? NativeCVError else { return error.localizedDescription }
        switch error {
        case .missingName:
            return model.text(de: "Bitte Namen eintragen.", en: "Please enter your name.")
        case let .tooManyEntries(section, maximum):
            let name = section == "work" ? model.text(de: "Berufserfahrung", en: "experience") : model.text(de: "Ausbildung", en: "education")
            return model.text(de: "Der Bereich \(name) unterstützt höchstens \(maximum) Stationen.", en: "The \(name) section supports up to \(maximum) entries.")
        case let .tooManyListItems(section, maximum):
            let name = section == "skills" ? model.text(de: "Kenntnisse", en: "skills") : model.text(de: "Sprachen", en: "languages")
            return model.text(de: "Der Bereich \(name) unterstützt höchstens \(maximum) Angaben.", en: "The \(name) section supports up to \(maximum) items.")
        case let .fieldTooLong(field, maximum):
            return model.text(de: "Das Feld \(fieldName(field)) überschreitet \(maximum) Zeichen.", en: "The \(fieldName(field)) field exceeds \(maximum) characters.")
        case let .totalTextTooLarge(maximum):
            return model.text(de: "Der gesamte Text überschreitet das lokale Limit von \(maximum) Byte.", en: "The complete text exceeds the local \(maximum)-byte limit.")
        case let .unsupportedCharacter(character, codePoint):
            return model.text(
                de: "Die lokalen PDF-Schriften können \(String(reflecting: character)) (\(codePoint)) nicht sicher ausgeben. Bitte entferne oder ersetze dieses Zeichen.",
                en: "The local PDF fonts cannot safely export \(String(reflecting: character)) (\(codePoint)). Remove or replace it."
            )
        case let .pageLimitExceeded(maximum):
            return model.text(de: "Der Lebenslauf würde mehr als \(maximum) Seiten umfassen.", en: "The résumé would exceed \(maximum) pages.")
        case let .outputTooLarge(maximum):
            return model.text(de: "Das PDF überschreitet \(maximum / 1_048_576) MB.", en: "The PDF exceeds \(maximum / 1_048_576) MB.")
        case .outputFailed:
            return model.text(de: "Das lokale PDF konnte nicht erstellt werden.", en: "The local PDF could not be created.")
        }
    }

    private func fieldName(_ field: NativeCVField) -> String {
        switch field {
        case .name: model.text(de: "Name", en: "name")
        case .professionalTitle: model.text(de: "Berufsbezeichnung", en: "professional title")
        case .email: model.text(de: "E-Mail", en: "email")
        case .phone: model.text(de: "Telefon", en: "phone")
        case .location: model.text(de: "Ort", en: "location")
        case .website: model.text(de: "Website", en: "website")
        case .profile: model.text(de: "Kurzprofil", en: "profile")
        case .entryTitle: model.text(de: "Position oder Abschluss", en: "position or degree")
        case .entryPlace: model.text(de: "Organisation oder Einrichtung", en: "organisation or institution")
        case .entryFrom: model.text(de: "Von", en: "from")
        case .entryTo: model.text(de: "Bis", en: "to")
        case .entryDescription: model.text(de: "Stationsbeschreibung", en: "entry description")
        case .skill: model.text(de: "Kenntnis", en: "skill")
        case .language: model.text(de: "Sprache", en: "language")
        }
    }
}

#if os(iOS)
private struct CVPDFPreview: UIViewRepresentable {
    let url: URL
    func makeUIView(context: Context) -> PDFView { configured(PDFView()) }
    func updateUIView(_ view: PDFView, context: Context) { configure(view) }
    private func configured(_ view: PDFView) -> PDFView { configure(view); return view }
    private func configure(_ view: PDFView) {
        view.document = PDFDocument(url: url)
        view.displayMode = .singlePage
        view.autoScales = true
        view.backgroundColor = .white
    }
}
#else
private struct CVPDFPreview: NSViewRepresentable {
    let url: URL
    func makeNSView(context: Context) -> PDFView { configured(PDFView()) }
    func updateNSView(_ view: PDFView, context: Context) { configure(view) }
    private func configured(_ view: PDFView) -> PDFView { configure(view); return view }
    private func configure(_ view: PDFView) {
        view.document = PDFDocument(url: url)
        view.displayMode = .singlePage
        view.autoScales = true
        view.backgroundColor = .white
    }
}
#endif

private extension View {
    @ViewBuilder
    func withoutEmailKeyboard() -> some View {
        #if os(iOS)
        self.keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        #else
        self
        #endif
    }

    @ViewBuilder
    func withoutURLKeyboard() -> some View {
        #if os(iOS)
        self.keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        #else
        self
        #endif
    }
}

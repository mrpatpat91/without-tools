import SwiftUI
import WithoutCore

struct RootView: View {
    @Environment(AppModel.self) private var model
    @State private var searchText = ""
    @State private var showsAbout = false

    var body: some View {
        @Bindable var model = model

        NavigationSplitView {
            List(selection: $model.selectedToolID) {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("WITHOUT.")
                            .font(.title.bold())
                        Text(model.text(de: "Kleine Aufgaben. Keine Uploads.", en: "Small tasks. No uploads."))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 4)
                    .accessibilityElement(children: .combine)
                }

                ForEach(ToolCategory.allCases, id: \.self) { category in
                    let entries = filteredEntries(in: category)
                    if !entries.isEmpty {
                        Section(category.name.value(languageCode: model.languageCode)) {
                            ForEach(entries) { entry in
                                NavigationLink(value: entry.id) {
                                    CatalogRow(entry: entry)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle(model.text(de: "Werkzeuge", en: "Tools"))
            .searchable(
                text: $searchText,
                placement: .sidebar,
                prompt: model.text(de: "Werkzeug suchen", en: "Search tools")
            )
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    Menu {
                        Picker(model.text(de: "Sprache", en: "Language"), selection: $model.language) {
                            ForEach(AppLanguage.allCases) { language in
                                Text(language.displayName).tag(language)
                            }
                        }
                    } label: {
                        Label(model.text(de: "Sprache", en: "Language"), systemImage: "globe")
                    }

                    Button {
                        showsAbout = true
                    } label: {
                        Label(model.text(de: "Über WITHOUT.", en: "About WITHOUT."), systemImage: "info.circle")
                    }
                }
            }
        } detail: {
            if let toolID = model.selectedToolID,
               let entry = GeneratedToolCatalog.byID[toolID] {
                ToolDetailView(
                    entry: entry,
                    launchParameters: model.launchParameters[toolID, default: [:]]
                )
                .id(toolID)
            } else {
                WelcomeView()
            }
        }
        .sheet(isPresented: $showsAbout) {
            AboutView()
        }
    }

    private func filteredEntries(in category: ToolCategory) -> [ToolCatalogEntry] {
        GeneratedToolCatalog.all.filter { entry in
            guard entry.category == category else { return false }
            guard !searchText.isEmpty else { return true }
            return NativeCapabilityRegistry.searchText(for: entry, languageCode: model.languageCode)
                .localizedStandardContains(searchText)
        }
    }
}

private struct CatalogRow: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
                    .font(.body.weight(.medium))
                Spacer(minLength: 8)
                Text(statusText)
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(Color.primary.opacity(0.08), in: Capsule())
            }
            if let sublabel = NativeCapabilityRegistry.displaySublabel(for: entry) {
                Text(sublabel.value(languageCode: model.languageCode))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(statusText)
    }

    private var statusText: String {
        switch NativeCapabilityRegistry.availability(for: entry.id) {
        case .ready: model.text(de: "Bereit", en: "Ready")
        case .soon: model.text(de: "Bald", en: "Soon")
        }
    }
}

private struct WelcomeView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("WITHOUT.")
                        .font(.system(size: 48, weight: .black, design: .default))
                        .accessibilityAddTraits(.isHeader)
                    Text(model.text(
                        de: "\(NativeCapabilityRegistry.readyToolIDs.count) Werkzeuge sind jetzt wirklich nativ. Weitere folgen erst nach ihrer Prüfung.",
                        en: "\(NativeCapabilityRegistry.readyToolIDs.count) tools are now truly native. More will follow only after review."
                    ))
                    .font(.title3)
                }

                ToolFormSection(title: model.text(de: "Privat by design", en: "Private by design")) {
                    Label(model.text(de: "Keine Datei-Uploads", en: "No file uploads"), systemImage: "icloud.slash")
                    Label(model.text(de: "Keine Konten oder Cookies", en: "No accounts or cookies"), systemImage: "person.crop.circle.badge.xmark")
                    Label(model.text(de: "Keine Telemetrie", en: "No telemetry"), systemImage: "waveform.path.ecg.rectangle")
                    Label(model.text(de: "Offline im App-Bundle", en: "Offline in the app bundle"), systemImage: "airplane")
                }

                Text(model.text(
                    de: "Wähle ein Werkzeug im Katalog. Verarbeitung startet nie automatisch.",
                    en: "Choose a tool from the catalog. Processing never starts automatically."
                ))
                .foregroundStyle(.secondary)
            }
            .padding(28)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .navigationTitle("WITHOUT.")
    }
}

private struct AboutView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section(model.text(de: "Datenschutz", en: "Privacy")) {
                    Text(model.text(
                        de: "Nutzdateien und Ergebnisse bleiben auf diesem Gerät. Die App enthält keine Analyse- oder Werbe-SDKs.",
                        en: "User files and results stay on this device. The app contains no analytics or advertising SDKs."
                    ))
                    Link(
                        model.text(de: "Web-Datenschutz (vorläufig)", en: "Web privacy policy (temporary)"),
                        destination: model.isGerman ? AppLinks.privacyDE : AppLinks.privacyEN
                    )
                }
                Section(model.text(de: "Kontakt", en: "Contact")) {
                    Link(model.text(de: "E-Mail schreiben", en: "Send email"), destination: AppLinks.contact)
                    Link(
                        model.text(de: "Web-Impressum (vorläufig)", en: "Web imprint (temporary)"),
                        destination: model.isGerman ? AppLinks.imprintDE : AppLinks.imprintEN
                    )
                }
                Section(model.text(de: "Unterstützung", en: "Support")) {
                    Text(model.text(
                        de: "Die native App enthält keine Zahlungsfunktion. Du kannst WITHOUT. durch Weiterempfehlen unterstützen.",
                        en: "The native app contains no payment feature. You can support WITHOUT. by recommending it."
                    ))
                }
            }
            .navigationTitle(model.text(de: "Über WITHOUT.", en: "About WITHOUT."))
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.text(de: "Fertig", en: "Done")) { dismiss() }
                }
            }
        }
    }
}

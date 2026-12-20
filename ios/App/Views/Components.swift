import SwiftUI
import WithoutCore

struct ToolScreenHeader: View {
    @Environment(AppModel.self) private var model
    let entry: ToolCatalogEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(NativeCapabilityRegistry.displayName(for: entry).value(languageCode: model.languageCode))
                .font(.largeTitle.bold())
                .accessibilityAddTraits(.isHeader)
            Text(NativeCapabilityRegistry.displayDescription(for: entry).value(languageCode: model.languageCode))
                .font(.body)
                .foregroundStyle(.secondary)
            Label(
                model.text(de: "Lokal auf diesem Gerät", en: "Local on this device"),
                systemImage: "lock.shield"
            )
            .font(.subheadline.weight(.medium))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ErrorBanner: View {
    let message: String

    var body: some View {
        Label(message, systemImage: "exclamationmark.triangle")
            .font(.subheadline)
            .foregroundStyle(.primary)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isStaticText)
    }
}

struct ResultCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            content
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.primary.opacity(0.15)))
    }
}

struct PrimaryActionButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
            .foregroundStyle(PlatformSupport.backgroundColor)
            .background(Color.primary.opacity(configuration.isPressed ? 0.72 : 1), in: RoundedRectangle(cornerRadius: 10))
    }
}

struct ToolFormSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.headline)
            content
        }
        .padding(16)
        .background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 14))
    }
}

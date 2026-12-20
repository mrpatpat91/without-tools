import Foundation
import SwiftUI

struct ResultAdContent: Sendable {
    let titleDE: String
    let titleEN: String
    let bodyDE: String
    let bodyEN: String
}

protocol ResultAdProvider: Sendable {
    func content() -> ResultAdContent
}

struct HouseAdProvider: ResultAdProvider {
    func content() -> ResultAdContent {
        ResultAdContent(
            titleDE: "WITHOUT. weiterempfehlen",
            titleEN: "Recommend WITHOUT.",
            bodyDE: "Hilft dir die App? Teile sie. Diese Hausanzeige lädt nichts nach und erstellt kein Profil.",
            bodyEN: "Finding it useful? Share it. This house ad loads nothing and creates no profile."
        )
    }
}

enum ResultAdProviderRegistry {
    static let current: any ResultAdProvider = HouseAdProvider()
}

struct ResultAdView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .body) private var reservedHeight: CGFloat = 112

    private let content = ResultAdProviderRegistry.current.content()

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack {
                Text(model.text(de: "Anzeige", en: "Ad"))
                    .font(.caption.weight(.semibold))
                    .textCase(.uppercase)
                Spacer()
                Link(model.text(de: "Melden", en: "Report"), destination: AppLinks.reportAd)
                    .font(.caption)
            }
            Text(model.isGerman ? content.titleDE : content.titleEN)
                .font(.headline)
            Text(model.isGerman ? content.bodyDE : content.bodyEN)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 2)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: reservedHeight)
        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.primary.opacity(0.18)))
        .accessibilityIdentifier("result-ad")
    }
}

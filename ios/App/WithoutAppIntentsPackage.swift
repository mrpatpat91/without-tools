import AppIntents
import WithoutIntents

/// Gives Xcode's App Intents metadata extractor an explicit framework package graph.
@available(iOS 17.0, macOS 14.0, *)
struct WITHOUTAppIntentsPackage: AppIntentsPackage {
    static var includedPackages: [any AppIntentsPackage.Type] {
        [WITHOUTIntentsPackage.self]
    }
}

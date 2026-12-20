import SwiftUI
import WithoutCore
import WithoutIntents

@main
struct WITHOUTApp: App {
    @State private var model = AppModel()

    init() {
        _ = try? TemporaryFiles.reset()
        if #available(iOS 18.0, macOS 15.0, *) {
            WITHOUTAppShortcuts.updateAppShortcutParameters()
        }
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(\.locale, model.language.locale)
                .onOpenURL { url in
                    model.handle(url: url)
                }
                .task {
                    if #available(iOS 18.0, macOS 15.0, *) {
                        try? await ToolSpotlightIndexer.indexNativeTools()
                    }
                }
        }
    }
}

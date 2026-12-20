import SwiftUI
import UniformTypeIdentifiers

#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

enum PlatformSupport {
    static var backgroundColor: Color {
        #if canImport(UIKit)
        Color(uiColor: .systemBackground)
        #else
        Color(nsColor: .windowBackgroundColor)
        #endif
    }

    static func copyToPasteboard(_ value: String) {
        #if canImport(UIKit)
        UIPasteboard.general.setItems(
            [[UTType.utf8PlainText.identifier: value]],
            options: [
                .localOnly: true,
                .expirationDate: Date().addingTimeInterval(5 * 60),
            ]
        )
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(value, forType: .string)
        #endif
    }

    static func image(data: Data) -> Image? {
        #if canImport(UIKit)
        guard let value = UIImage(data: data) else { return nil }
        return Image(uiImage: value)
        #elseif canImport(AppKit)
        guard let value = NSImage(data: data) else { return nil }
        return Image(nsImage: value)
        #else
        return nil
        #endif
    }
}

extension View {
    @ViewBuilder
    func withoutDecimalKeyboard() -> some View {
        #if canImport(UIKit)
        keyboardType(.decimalPad)
        #else
        self
        #endif
    }

    @ViewBuilder
    func withoutNumberKeyboard() -> some View {
        #if canImport(UIKit)
        keyboardType(.numberPad)
        #else
        self
        #endif
    }

    @ViewBuilder
    func withoutHashInputBehavior() -> some View {
        #if canImport(UIKit)
        textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        #else
        self
        #endif
    }
}

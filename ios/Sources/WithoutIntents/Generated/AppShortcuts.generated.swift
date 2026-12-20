// Generated from public/tools.json plus the reviewed native-intent overlay. Do not edit by hand.
import AppIntents

@available(iOS 18.0, macOS 15.0, *)
public struct WITHOUTAppShortcuts: AppShortcutsProvider {
    public static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: ShrinkImageIntent(),
            phrases: [
                "Bild mit \(.applicationName) verkleinern",
                "Resize an image with \(.applicationName)",
            ],
            shortTitle: "Resize image",
            systemImageName: "photo.badge.arrow.down"
        )
        AppShortcut(
            intent: CheckSHA256Intent(),
            phrases: [
                "Hash mit \(.applicationName) prüfen",
                "Check a hash with \(.applicationName)",
            ],
            shortTitle: "Check SHA-256",
            systemImageName: "number"
        )
        AppShortcut(
            intent: GeneratePasswordIntent(),
            phrases: [
                "Passwort mit \(.applicationName) erstellen",
                "Generate a password with \(.applicationName)",
            ],
            shortTitle: "Generate password",
            systemImageName: "key"
        )
        AppShortcut(
            intent: GenerateTextQRCodeIntent(),
            phrases: [
                "QR-Code mit \(.applicationName) erstellen",
                "Create a QR code with \(.applicationName)",
            ],
            shortTitle: "Create QR code",
            systemImageName: "qrcode"
        )
        AppShortcut(
            intent: ConvertUnitIntent(),
            phrases: [
                "Einheit mit \(.applicationName) umrechnen",
                "Convert a unit with \(.applicationName)",
            ],
            shortTitle: "Convert unit",
            systemImageName: "arrow.left.arrow.right"
        )
        AppShortcut(
            intent: CreateCalendarEventFileIntent(),
            phrases: [
                "Kalenderdatei mit \(.applicationName) erstellen",
                "Create a calendar file with \(.applicationName)",
            ],
            shortTitle: "Create event file",
            systemImageName: "calendar.badge.plus"
        )
        AppShortcut(
            intent: CreateContactFileIntent(),
            phrases: [
                "Kontaktdatei mit \(.applicationName) erstellen",
                "Create a contact file with \(.applicationName)",
            ],
            shortTitle: "Create contact file",
            systemImageName: "person.crop.circle.badge.plus"
        )
        AppShortcut(
            intent: RecognizeTextIntent(),
            phrases: [
                "Text mit \(.applicationName) erkennen",
                "Recognize text with \(.applicationName)",
            ],
            shortTitle: "Recognize text",
            systemImageName: "text.viewfinder"
        )
        AppShortcut(
            intent: RemoveImageBackgroundIntent(),
            phrases: [
                "Bildhintergrund mit \(.applicationName) entfernen",
                "Remove an image background with \(.applicationName)",
            ],
            shortTitle: "Remove background",
            systemImageName: "person.crop.rectangle"
        )
        AppShortcut(
            intent: RemoveImageMetadataIntent(),
            phrases: [
                "Bildmetadaten mit \(.applicationName) entfernen",
                "Remove image metadata with \(.applicationName)",
            ],
            shortTitle: "Remove image metadata",
            systemImageName: "eye.slash"
        )
    }

    public static let shortcutTileColor: ShortcutTileColor = .grayBlue
}

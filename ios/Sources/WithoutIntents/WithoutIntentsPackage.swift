import AppIntents

/// Makes the intents declared in this framework visible to an including app target.
@available(iOS 17.0, macOS 14.0, *)
public struct WITHOUTIntentsPackage: AppIntentsPackage {
    public init() {}
}

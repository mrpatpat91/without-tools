// swift-tools-version: 6.1

import PackageDescription

let package = Package(
    name: "WITHOUTiOS",
    defaultLocalization: "en",
    platforms: [
        .iOS(.v17),
        // The macOS target exists only to type-check the shared SwiftUI app
        // without an installed iOS SDK. Match the Observation/App Intents APIs.
        .macOS(.v15),
    ],
    products: [
        .library(name: "WithoutCore", targets: ["WithoutCore"]),
        .library(name: "WithoutIntents", targets: ["WithoutIntents"]),
        .executable(name: "catalog-generator", targets: ["CatalogGenerator"]),
        .executable(name: "core-checks", targets: ["CoreChecks"]),
        .executable(name: "ios-audit", targets: ["IOSAudit"]),
    ],
    targets: [
        .target(name: "WithoutCore"),
        .target(
            name: "WithoutIntents",
            dependencies: ["WithoutCore"]
        ),
        .executableTarget(name: "CatalogGenerator"),
        .executableTarget(
            name: "CoreChecks",
            dependencies: ["WithoutCore", "WithoutIntents"]
        ),
        .executableTarget(name: "IOSAudit"),
        .executableTarget(
            name: "WithoutAppTypecheck",
            dependencies: ["WithoutCore", "WithoutIntents"],
            path: "App"
        ),
        .testTarget(
            name: "WithoutCoreTests",
            dependencies: ["WithoutCore"]
        ),
        .testTarget(
            name: "WithoutIntentsTests",
            dependencies: ["WithoutIntents", "WithoutCore"]
        ),
    ]
)

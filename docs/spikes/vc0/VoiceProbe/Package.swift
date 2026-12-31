// swift-tools-version: 6.2
// Spike VC0 (docs/spec/42 §10): Apple's on-device transcribers on this Mac, before dictation goes into the app.
// A package of its own so the spike doesn't touch apps/mac/Package.swift.
import PackageDescription

let package = Package(
    name: "VoiceProbe",
    platforms: [.macOS("26.0")],
    targets: [
        .executableTarget(name: "VoiceProbe", swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)

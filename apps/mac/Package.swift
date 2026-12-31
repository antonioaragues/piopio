// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "Piopio",
    platforms: [.macOS("27.0"), .iOS("26.0")],
    products: [
        .library(name: "PiopioKit", targets: ["PiopioKit"]),
        .library(name: "PiopioPhoneKit", targets: ["PiopioPhoneKit"]),
        .library(name: "PiopioTranscript", targets: ["PiopioTranscript"]),
        .library(name: "PiopioComputer", targets: ["PiopioComputer"]),
        .library(name: "PiopioSimulator", targets: ["PiopioSimulator"]),
        .executable(name: "piopio-cli", targets: ["piopio-cli"]),
    ],
    targets: [
        .target(name: "PiopioKit"),
        // The phone app's logic (docs/spec/57), apart from its screens (apps/ios) so it's tested here on the Mac.
        .target(name: "PiopioPhoneKit", dependencies: ["PiopioKit"]),
        .executableTarget(name: "piopio-cli", dependencies: ["PiopioKit"]),
        // The session transcript: a windowed TextKit 2 document (docs/spikes/s2).
        .target(name: "PiopioTranscript", dependencies: ["PiopioKit"], resources: [.copy("VisualLibraries")]),
        // Spike S2: transcript rendering benchmarks (docs/spec/09-roadmap.md).
        .executableTarget(name: "TranscriptLab", dependencies: ["PiopioKit", "PiopioTranscript"]),
        // Spike U0: computer use's questions on this Mac (docs/spec/23 §8, docs/spikes/u0).
        .executableTarget(name: "ComputerUseFixture"),
        .executableTarget(name: "ComputerUseProbe", dependencies: ["PiopioComputer"]),
        // Computer use (docs/spec/23): reading other apps through Accessibility and ScreenCaptureKit.
        .target(name: "PiopioComputer"),
        // The iOS simulator through Xcode's SimulatorKit (docs/spec/68 S3, S4): the Simulator panel and piopio-sim.
        .target(name: "PiopioSimulator", cSettings: [.unsafeFlags(["-fobjc-arc"])], linkerSettings: [.linkedFramework("AppKit"), .linkedFramework("IOSurface"), .linkedFramework("CoreImage"), .linkedFramework("Vision")]),
        .testTarget(name: "PiopioKitTests", dependencies: ["PiopioKit"]),
        .testTarget(name: "PiopioPhoneKitTests", dependencies: ["PiopioPhoneKit"]),
        .testTarget(name: "PiopioTranscriptTests", dependencies: ["PiopioTranscript"]),
        .testTarget(name: "PiopioComputerTests", dependencies: ["PiopioComputer"]),
    ]
)

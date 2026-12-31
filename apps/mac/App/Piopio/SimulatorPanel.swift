import AppKit
import CoreImage
import PiopioKit
import PiopioSimulator
import PiopioTranscript
import SwiftUI

/// The Mac's simulators for the Simulator panel (docs/spec/68 S4, design docs/design/simulator-panel option B):
/// Xcode's SimulatorKit loaded once, the devices it lists, and one screen per running device that every panel shares.
/// Nothing here assumes an Xcode or macOS version: PiopioSimulator refuses what it doesn't understand, with the reason.
@MainActor @Observable
final class SimulatorCenter {
    static let shared = SimulatorCenter()

    /// Xcode's simulators, then Android's virtual devices (68 S6).
    private(set) var devices: [PanelDevice] = []
    @ObservationIgnored private var apple: [PSDevice] = []
    private var android: [AndroidTools.Device] = []
    /// Which conversation holds each device, by UDID (the engine's holds, docs/spec/68 PN6): an idle hold doesn't count.
    private(set) var holders: [String: String] = [:]
    /// Why the simulators can't be shown here (no Xcode, a SimulatorKit Piopio doesn't understand).
    private(set) var failure: String?
    /// The device each conversation shows, by its ref id: followed from the agent's steps until you pick one.
    private(set) var chosen: [String: String] = [:]
    private var picked: Set<String> = []
    @ObservationIgnored private var simulator: PSSimulator?
    @ObservationIgnored private var loaded = false
    @ObservationIgnored private var screens: [String: PSScreen] = [:]
    @ObservationIgnored private(set) var developerDir = "/Applications/Xcode.app/Contents/Developer"

    func load() {
        guard !loaded else { return refresh() }
        loaded = true
        developerDir = Self.developerDir()
        var why: NSString?
        simulator = PSSimulator(developerDir: developerDir, error: &why)
        failure = simulator == nil ? (why as String?) ?? "Xcode's simulators can't be reached." : nil
        refresh()
    }

    func refresh() {
        apple = simulator?.devices() ?? []
        holders = Self.readHolds()
        for udid in screens.keys where apple.first(where: { $0.udid == udid })?.booted != true { screens[udid] = nil }
        merge()
        // adb answers in a moment: the list catches up when it does.
        if AndroidTools.sdk != nil {
            Task {
                let found = await AndroidTools.devices()
                if found != android { android = found; merge() }
            }
        }
    }

    private func merge() {
        devices = apple.map { PanelDevice(id: $0.udid, name: $0.name, runtime: $0.runtime, platform: $0.platform, booted: $0.booted) }
            + android.map { PanelDevice(id: "android:\($0.avd)", name: $0.name, runtime: "Android\($0.api.map { " \($0)" } ?? "")", platform: "Android", booted: $0.serial != nil, serial: $0.serial) }
    }

    /// The device a conversation shows: the one picked or followed, else the one it holds, else the booted iPhone or
    /// Apple TV, else the first iPhone listed (as the engine's `pickDevice`).
    func device(for ref: String) -> PanelDevice? {
        if let id = chosen[ref], let d = devices.first(where: { $0.id == id }) { return d }
        if let id = holders.first(where: { $0.value == ref })?.key, let d = devices.first(where: { $0.id == id }) { return d }
        let phones = devices.filter { $0.platform == "iOS" }
        return phones.first { $0.booted } ?? devices.first { $0.booted } ?? phones.first { $0.name.hasPrefix("iPhone") } ?? phones.first
    }

    /// You picked a device for this conversation: it stays until you pick another.
    func pick(_ udid: String, for ref: String) {
        chosen[ref] = udid
        picked.insert(ref)
    }

    /// The device the agent used last, unless you picked one.
    func follow(_ udid: String, for ref: String) {
        guard !picked.contains(ref), chosen[ref] != udid else { return }
        chosen[ref] = udid
    }

    /// A running device's screen, or why there's none.
    func screen(_ device: PanelDevice) -> Result<PSScreen, SimulatorError> {
        if let s = screens[device.id] { return .success(s) }
        guard let simulator else { return .failure(SimulatorError(failure ?? "Xcode's simulators can't be reached.")) }
        var why: NSString?
        guard let s = simulator.screen(for: device.id, error: &why) else { return .failure(SimulatorError((why as String?) ?? "The simulator can't be reached.")) }
        screens[device.id] = s
        return .success(s)
    }

    /// Starts a device and waits until it can run apps.
    func boot(_ device: PanelDevice) async {
        if device.isAndroid { await AndroidTools.boot(String(device.id.dropFirst("android:".count))) } else { _ = await Self.run("/usr/bin/xcrun", ["simctl", "bootstatus", device.id, "-b"]) }
        refresh()
    }

    func shutDown(_ device: PanelDevice) async {
        screens[device.id] = nil
        if device.isAndroid { if let serial = device.serial { await AndroidTools.shutDown(serial) } } else { _ = await Self.run("/usr/bin/xcrun", ["simctl", "shutdown", device.id]) }
        try? await Task.sleep(for: .seconds(1))
        refresh()
    }

    func appearance(_ dark: Bool, on device: PanelDevice) async {
        if device.isAndroid { if let serial = device.serial { await AndroidTools.appearance(dark, serial) } } else { _ = await Self.run("/usr/bin/xcrun", ["simctl", "ui", device.id, "appearance", dark ? "dark" : "light"]) }
    }

    func openInSimulator(_ device: PanelDevice) {
        Task { _ = await Self.run("/usr/bin/open", ["-a", "Simulator", "--args", "-CurrentDeviceUDID", device.id]) }
    }

    /// The engine's holds (packages/engine/src/tools/simulator-holds.ts): its file, next to the apps' output.
    private static func readHolds() -> [String: String] {
        let file = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Caches/Piopio/simulator-holds.json")
        struct Hold: Decodable { let owner: String; let usedAt: Double }
        guard let data = try? Data(contentsOf: file), let holds = try? JSONDecoder().decode([String: Hold].self, from: data) else { return [:] }
        let now = Date().timeIntervalSince1970 * 1000
        return holds.filter { now - $0.value.usedAt < 30 * 60_000 }.mapValues(\.owner)
    }

    /// DEVELOPER_DIR, else xcode-select's, else /Applications/Xcode.app (as the engine and build-app.sh).
    private static func developerDir() -> String {
        if let dir = ProcessInfo.processInfo.environment["DEVELOPER_DIR"], !dir.isEmpty { return dir }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/xcode-select")
        p.arguments = ["-p"]
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        try? p.run()
        p.waitUntilExit()
        let dir = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        if !dir.isEmpty, !dir.hasPrefix("/Library/Developer/CommandLineTools") { return dir }
        return "/Applications/Xcode.app/Contents/Developer"
    }

    private nonisolated static func run(_ tool: String, _ args: [String]) async -> Int32 {
        await withCheckedContinuation { done in
            let p = Process()
            p.executableURL = URL(fileURLWithPath: tool)
            p.arguments = args
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
            p.terminationHandler = { done.resume(returning: $0.terminationStatus) }
            do { try p.run() } catch { done.resume(returning: -1) }
        }
    }

    /// A project that builds for iOS, tvOS or Android, here or one folder down: the engine gives such a Build session the
    /// simulator tools (packages/engine/src/tools/simulator-tools.ts `projectPlatforms`), so the panel shows there.
    nonisolated static func isAppleProject(_ folder: String) -> Bool {
        let fm = FileManager.default
        let top = URL(fileURLWithPath: folder)
        let below = ((try? fm.contentsOfDirectory(atPath: folder)) ?? [])
            .filter { !$0.hasPrefix(".") && !$0.contains(".") && $0 != "node_modules" && $0 != "build" }
            .map { top.appending(path: $0) }
        for dir in [top] + below {
            for name in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] {
                let url = dir.appending(path: name)
                func read(_ u: URL) -> String { (try? String(contentsOf: u, encoding: .utf8)) ?? "" }
                if name.hasSuffix(".xcodeproj"), let p = Optional(read(url.appending(path: "project.pbxproj"))), p.contains("SDKROOT = iphoneos") || p.contains("SDKROOT = appletvos") { return true }
                if name == "project.yml" || name == "project.yaml", read(url).range(of: #"\b(iOS|tvOS)\b"#, options: .regularExpression) != nil { return true }
                if name == "Package.swift", let p = Optional(read(url)), p.contains(".iOS(") || p.contains(".tvOS(") { return true }
            }
            // An Android app's Gradle build (68 S5): settings.gradle with a module applying com.android.application.
            let names = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
            if names.contains("settings.gradle") || names.contains("settings.gradle.kts") {
                let modules = [dir] + names.filter { !$0.hasPrefix(".") && !$0.contains(".") }.map { dir.appending(path: $0) }
                for m in modules {
                    for f in ["build.gradle", "build.gradle.kts"] where ((try? String(contentsOf: m.appending(path: f), encoding: .utf8)) ?? "").contains("com.android.application") { return true }
                }
            }
        }
        return false
    }
}

/// A device the panel shows: one of Xcode's simulators or an Android virtual device (68 S6), with the id the engine
/// gives it (a UDID, or android:<AVD>), so the agent's steps and holds name the same one.
struct PanelDevice: Identifiable, Equatable {
    let id: String
    let name: String
    let runtime: String
    /// iOS, tvOS, watchOS, visionOS or Android.
    let platform: String
    let booted: Bool
    /// An Android device's adb serial while it runs.
    var serial: String?
    var isAndroid: Bool { platform == "Android" }
}

struct SimulatorError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

/// A conversation's Simulator panel (option B): the device's screen edge to edge, inset like the Browser's page, with
/// every control in the header. You can tap, swipe and type in it; doing so stops the agent's turn, as in the Browser.
struct SimulatorPanel: View {
    let session: ThreadModel
    let refID: String
    var onStop: (() -> Void)?
    var onClose: (() -> Void)?
    @State private var center = SimulatorCenter.shared
    @State private var youDriving = false
    @State private var booting = false
    @State private var note: String?

    var body: some View {
        let device = center.device(for: refID)
        VStack(spacing: 0) {
            header(device)
            TimelineView(.periodic(from: .now, by: 1)) { context in
                drivingBar(agentUsing: agentUsing(at: context.date))
                    .onChange(of: context.date) { _, _ in followAgent() }
            }
            if let failure = center.failure, device?.isAndroid != true {
                message(symbol: "iphone.slash", title: "The simulator can't be shown here", detail: "\(failure.prefix(1).uppercased())\(failure.dropFirst()). Pictures in the chat still work.") {
                    if let device { Button("Open in Simulator") { center.openInSimulator(device) }.buttonStyle(PillStyle(kind: .primary)) }
                }
            } else if let device {
                if device.booted, device.isAndroid, let serial = device.serial {
                    // Android (68 S6): screenrecord's stream, and adb for your hands.
                    AndroidScreen(serial: serial) { tookOver() }
                        .padding([.horizontal, .bottom], 8)
                } else if device.booted {
                    switch center.screen(device) {
                    case .success(let screen):
                        SimulatorScreen(screen: screen) { tookOver() }
                            .padding([.horizontal, .bottom], 8)
                        // An Apple TV isn't touched: its remote, as the arrow keys, Return, Esc and Space also are here.
                        if device.platform == "tvOS" { remote }
                    case .failure(let error):
                        message(symbol: "iphone.slash", title: "The simulator can't be shown here", detail: error.message) {
                            Button("Open in Simulator") { center.openInSimulator(device) }.buttonStyle(PillStyle(kind: .primary))
                        }
                    }
                } else {
                    message(symbol: device.isAndroid ? "candybarphone" : "iphone", title: "\(device.name) is off", detail: "Start it to see your app here, or ask in the chat.") {
                        Button(booting ? "Starting…" : "Start") {
                            booting = true
                            Task { await center.boot(device); booting = false }
                        }
                        .buttonStyle(PillStyle(kind: .primary)).disabled(booting)
                    }
                }
            } else {
                message(symbol: "iphone", title: "No simulators on this Mac", detail: "Add one in Xcode › Settings › Components.") { EmptyView() }
            }
            if let note {
                Text(note).font(.system(size: 11)).foregroundStyle(Color.dsFg3).padding(.bottom, 8)
            }
        }
        .onAppear { center.load() }
    }

    private func header(_ device: PanelDevice?) -> some View {
        HStack(spacing: 4) {
            devicePicker(device)
            if let device { Text(device.runtime).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1) }
            Spacer(minLength: 4)
            if let device, device.booted, device.isAndroid, let serial = device.serial {
                Button { tookOver(); AndroidInput.shared.send(serial, ["shell", "input", "keyevent", String(AndroidTools.back)]) } label: { Image(systemName: "chevron.backward") }
                    .buttonStyle(IconButtonStyle()).help("Back").accessibilityLabel("Back")
                Button { tookOver(); AndroidInput.shared.send(serial, ["shell", "input", "keyevent", String(AndroidTools.home)]) } label: { Image(systemName: "house") }
                    .buttonStyle(IconButtonStyle()).help("Home").accessibilityLabel("Home")
                Button { picture(device) } label: { Image(systemName: "camera") }
                    .buttonStyle(IconButtonStyle()).help("Add a picture of the screen to your message").accessibilityLabel("Picture to the message")
            } else if let device, device.booted {
                Button { send { $0.button("home") } } label: { Image(systemName: "house") }
                    .buttonStyle(IconButtonStyle()).help("Home").accessibilityLabel("Home")
                Button { picture(device) } label: { Image(systemName: "camera") }
                    .buttonStyle(IconButtonStyle()).help("Add a picture of the screen to your message").accessibilityLabel("Picture to the message")
            }
            Menu {
                if let device, device.booted {
                    Button("Light Appearance") { Task { await center.appearance(false, on: device) } }
                    Button("Dark Appearance") { Task { await center.appearance(true, on: device) } }
                    Divider()
                    Button("Shut Down \(device.name)") { Task { await center.shutDown(device) } }
                }
                if let device, !device.isAndroid { Button("Open in Simulator") { center.openInSimulator(device) } }
            } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().frame(width: 28, height: 28)
                .help("More")
            if let onClose {
                Button(action: onClose) { Image(systemName: "xmark").font(.system(size: 12)) }
                    .buttonStyle(IconButtonStyle()).help("Close the simulator").accessibilityLabel("Close simulator")
            }
        }
        .padding(.leading, 10).padding(.trailing, 8)
        .frame(height: 48)
    }

    /// The device as plain text, a menu of the Mac's simulators by kind (grey rule 6: no chevron).
    private func devicePicker(_ device: PanelDevice?) -> some View {
        Menu {
            ForEach(Self.groups(center.devices), id: \.0) { group in
                Section(group.0) {
                    ForEach(group.1) { d in
                        Toggle(isOn: Binding(get: { d.id == device?.id }, set: { _ in center.pick(d.id, for: refID) })) {
                            Text("\(d.name) · \(d.runtime)\(d.booted ? " · on" : "")\(center.holders[d.id].map { $0 == refID ? "" : " · in another conversation" } ?? "")")
                        }
                    }
                }
            }
        } label: {
            Text(device?.name ?? "Simulator").font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Color.dsFg)
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .help("Choose the simulator")
        .simultaneousGesture(TapGesture().onEnded { center.refresh() })
        // A menu draws only its label's text: the state and the version sit beside it.
        .background(alignment: .leading) {
            Circle().fill(device?.booted == true ? Color.green : Color.clear)
                .overlay(Circle().strokeBorder(device?.booted == true ? Color.clear : Color.dsFg3, lineWidth: 1))
                .frame(width: 7, height: 7)
                .offset(x: -12)
        }
        .padding(.leading, 12)
    }

    /// The Apple TV remote (docs/design/simulator-panel S3): the arrows and select, then Menu, Play/Pause and Home.
    private var remote: some View {
        let key = { (usage: UInt32) in { tookOver(); send { $0.pressKey(usage, modifier: 0) } } }
        return HStack(spacing: 18) {
            Grid(horizontalSpacing: 2, verticalSpacing: 2) {
                GridRow { Color.clear.frame(width: 28, height: 28); remoteButton("chevron.up", "Up", key(82)); Color.clear.frame(width: 28, height: 28) }
                GridRow { remoteButton("chevron.left", "Left", key(80)); remoteButton("circle", "Select", key(40)); remoteButton("chevron.right", "Right", key(79)) }
                GridRow { Color.clear.frame(width: 28, height: 28); remoteButton("chevron.down", "Down", key(81)); Color.clear.frame(width: 28, height: 28) }
            }
            VStack(spacing: 4) {
                Button("Menu", action: key(41)).buttonStyle(PillStyle(kind: .outline, compact: true)).help("Menu: back")
                Button("Play/Pause", action: key(44)).buttonStyle(PillStyle(kind: .outline, compact: true))
                Button("Home") { tookOver(); send { $0.button("home") } }.buttonStyle(PillStyle(kind: .outline, compact: true))
            }
        }
        .padding(.bottom, 10)
    }

    private func remoteButton(_ symbol: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: symbol) }
            .buttonStyle(IconButtonStyle()).help(label).accessibilityLabel(label)
    }

    @ViewBuilder
    private func drivingBar(agentUsing: Bool) -> some View {
        if youDriving {
            HStack(spacing: 8) {
                Circle().fill(Color.dsFg3).frame(width: 7, height: 7)
                Text("You're using it").font(.system(size: 12, weight: .medium))
                Spacer()
                Button("Hand back") { youDriving = false }.controlSize(.small)
                    .help("Let Piopio use the simulator again")
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
            .padding(.horizontal, 8).padding(.bottom, 8)
        } else if agentUsing {
            HStack(spacing: 8) {
                ProgressView().controlSize(.mini)
                Text("Piopio is using the simulator").font(.system(size: 12, weight: .medium))
                Spacer()
                if let onStop {
                    Button("Stop") { onStop() }.controlSize(.small)
                        .help("Stop the model here; the app stays as it is, for you")
                }
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(Color.dsLink.opacity(0.10), in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
            .padding(.horizontal, 8).padding(.bottom, 8)
        }
    }

    private func message(symbol: String, title: String, detail: String, @ViewBuilder action: () -> some View) -> some View {
        VStack(spacing: 8) {
            Image(systemName: symbol).font(.system(size: 22)).foregroundStyle(Color.dsFg3)
            Text(title).font(.system(size: 13.5, weight: .semibold)).multilineTextAlignment(.center)
            Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).multilineTextAlignment(.center)
            action().padding(.top, 4)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: What the agent does

    /// The simulator steps of this conversation, newest last (its tools, folded into steps or alone).
    private var simulatorTools: [ToolItem] {
        var found: [ToolItem] = []
        for item in session.document.items.suffix(200) {
            switch item {
            case .tool(let t) where t.tool.hasPrefix("simulator_"): found.append(t)
            case .steps(let s): found.append(contentsOf: s.tools.filter { $0.tool.hasPrefix("simulator_") })
            default: break
            }
        }
        return found
    }

    /// Piopio drives while its turn runs and its last step was the simulator's, and a few seconds after.
    private func agentUsing(at now: Date) -> Bool {
        guard session.state?.status == .running, let last = lastTool(), last.tool.hasPrefix("simulator_") else { return false }
        if last.status == .running { return true }
        guard let at = ISO8601DateFormatter().date(from: last.at) else { return true }
        return now.timeIntervalSince(at) < 20
    }

    private func lastTool() -> ToolItem? {
        for item in session.document.items.reversed() {
            switch item {
            case .tool(let t): return t
            case .steps(let s): if let t = s.tools.last { return t }
            default: continue
            }
        }
        return nil
    }

    /// The panel shows the device the agent used last: its steps' words name it ("… on iPhone 18 Pro.").
    private func followAgent() {
        guard let last = simulatorTools.last else { return }
        let said = [last.output ?? "", last.args["device"]?.stringValue ?? ""].joined(separator: " ")
        if let d = center.devices.filter({ said.contains($0.id) || said.contains($0.name) }).max(by: { $0.name.count < $1.name.count }) {
            center.follow(d.id, for: refID)
        } else if last.tool == "simulator_boot" || last.tool == "simulator_run" {
            center.refresh()
        }
    }

    /// You touched or typed in the panel: Piopio's turn stops, as when you take over the Browser.
    private func tookOver() {
        if agentUsing(at: .now) { onStop?() }
        youDriving = true
    }

    private func send(_ action: @escaping @Sendable (PSScreen) -> String?) {
        guard let device = center.device(for: refID), !device.isAndroid, case .success(let screen) = center.screen(device) else { return }
        SimulatorInput.shared.run(screen, action)
    }

    /// The screen as a picture in the composer, as if you'd pasted it.
    private func picture(_ device: PanelDevice) {
        if device.isAndroid, let serial = device.serial {
            Task {
                guard let png = await AndroidTools.picture(serial) else { return }
                do { session.composerAttachments.append(try AttachmentLoader.load(imageData: png, name: "\(device.name).png")); note = nil } catch { note = error.localizedDescription }
            }
            return
        }
        guard case .success(let screen) = center.screen(device), let surface = screen.surface() else { return }
        let image = CIImage(ioSurface: surface)
        guard let png = CIContext().pngRepresentation(of: image, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!) else { return }
        do {
            session.composerAttachments.append(try AttachmentLoader.load(imageData: png, name: "\(device.name).png"))
            note = nil
        } catch {
            note = error.localizedDescription
        }
    }

    /// The menu's groups: iPhone, iPad, Apple TV, Android and the rest by platform, in the order they're listed.
    static func groups(_ devices: [PanelDevice]) -> [(String, [PanelDevice])] {
        func kind(_ d: PanelDevice) -> String {
            switch d.platform {
            case "Android": "Android"
            case "iOS": d.name.hasPrefix("iPad") ? "iPad" : "iPhone"
            case "tvOS": "Apple TV"
            case "watchOS": "Apple Watch"
            case "xrOS", "visionOS": "Apple Vision"
            default: d.platform
            }
        }
        var order: [String] = []
        var byKind: [String: [PanelDevice]] = [:]
        for d in devices {
            let k = kind(d)
            if byKind[k] == nil { order.append(k) }
            byKind[k, default: []].append(d)
        }
        return order.map { ($0, byKind[$0]!) }
    }
}

/// Touches and keys go out on one queue: sending waits for the simulator, never on the main thread.
final class SimulatorInput: @unchecked Sendable {
    static let shared = SimulatorInput()
    private let queue = DispatchQueue(label: "app.piopio.simulator-input", qos: .userInitiated)

    func run(_ screen: PSScreen, _ action: @escaping @Sendable (PSScreen) -> String?) {
        let box = ScreenBox(screen)
        queue.async { _ = action(box.screen) }
    }

    private struct ScreenBox: @unchecked Sendable {
        let screen: PSScreen
        init(_ screen: PSScreen) { self.screen = screen }
    }
}

/// The device's screen, live while it shows: frames from SimulatorKit straight into a layer (no capture, no
/// permission), streamed only while the view is in a window.
private struct SimulatorScreen: NSViewRepresentable {
    let screen: PSScreen
    let onInput: () -> Void

    func makeNSView(context: Context) -> SimulatorScreenView {
        let view = SimulatorScreenView()
        view.screen = screen
        view.onInput = onInput
        return view
    }

    func updateNSView(_ view: SimulatorScreenView, context: Context) {
        view.onInput = onInput
        if view.screen !== screen { view.screen = screen }
    }

    static func dismantleNSView(_ view: SimulatorScreenView, coordinator: ()) { view.screen = nil }
}

final class SimulatorScreenView: NSView {
    var onInput: (() -> Void)?
    var screen: PSScreen? {
        didSet {
            oldValue?.stopWatching()
            watch()
        }
    }
    private let screenLayer = CALayer()
    private var polling: Timer?

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        screenLayer.cornerRadius = 7
        screenLayer.cornerCurve = .continuous
        screenLayer.masksToBounds = true
        screenLayer.borderWidth = 1
        screenLayer.contentsGravity = .resize
        layer?.addSublayer(screenLayer)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        watch()
    }

    override func updateLayer() {
        super.updateLayer()
        screenLayer.borderColor = DS.cardEdge.cgColor
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        screenLayer.frame = fitted
        CATransaction.commit()
    }

    /// The screen's rectangle: as large as the view allows at the device's shape, never larger than the device in points.
    private var fitted: CGRect {
        guard let size = screen?.size, size.width > 0, size.height > 0 else { return bounds }
        // A device's pixels are two or three to its point: half its pixels is as large as it ever needs to be.
        let fit = min(bounds.width / size.width, bounds.height / size.height, 0.5)
        let w = size.width * fit, h = size.height * fit
        return CGRect(x: (bounds.width - w) / 2, y: (bounds.height - h) / 2, width: w, height: h).integral
    }

    private func watch() {
        polling?.invalidate()
        polling = nil
        guard let screen, window != nil else {
            screen?.stopWatching()
            return
        }
        needsLayout = true
        show()
        // Each new frame as SimulatorKit says so; ten a second when this Xcode can't say.
        if !screen.watchFrames(on: .main, onFrame: { [weak self] in MainActor.assumeIsolated { self?.show() } }) {
            polling = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.show() } }
        }
    }

    private func show() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        // The same surface, drawn into: set again so the layer shows its new pixels.
        screenLayer.contents = nil
        screenLayer.contents = screen?.surface()
        CATransaction.commit()
    }

    // MARK: Your hands

    private func fraction(_ event: NSEvent) -> CGPoint {
        let p = convert(event.locationInWindow, from: nil)
        let r = screenLayer.frame
        return CGPoint(x: (p.x - r.minX) / max(r.width, 1), y: (p.y - r.minY) / max(r.height, 1))
    }

    private func touch(_ phase: PSTouchPhase, _ event: NSEvent) {
        guard let screen else { return }
        let at = fraction(event)
        SimulatorInput.shared.run(screen) { $0.touch(phase, x: at.x, y: at.y) }
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        guard screenLayer.frame.contains(convert(event.locationInWindow, from: nil)) else { return }
        onInput?()
        touch(.down, event)
    }

    override func mouseDragged(with event: NSEvent) { touch(.move, event) }
    override func mouseUp(with event: NSEvent) { touch(.up, event) }

    override func keyDown(with event: NSEvent) {
        guard let screen, let usage = Self.usages[event.keyCode] else { return super.keyDown(with: event) }
        onInput?()
        let flags = event.modifierFlags
        let modifier: UInt32 = flags.contains(.command) ? 0xE3 : flags.contains(.option) ? 0xE2 : flags.contains(.control) ? 0xE0 : flags.contains(.shift) ? 0xE1 : 0
        SimulatorInput.shared.run(screen) { $0.pressKey(usage, modifier: modifier) }
    }

    /// The Mac's key codes (by position) as HID usages: the device's own keyboard layout turns them into letters.
    private static let usages: [UInt16: UInt32] = [
        0: 4, 11: 5, 8: 6, 2: 7, 14: 8, 3: 9, 5: 10, 4: 11, 34: 12, 38: 13, 40: 14, 37: 15, 46: 16, 45: 17, 31: 18,
        35: 19, 12: 20, 15: 21, 1: 22, 17: 23, 32: 24, 9: 25, 13: 26, 7: 27, 16: 28, 6: 29,
        18: 30, 19: 31, 20: 32, 21: 33, 23: 34, 22: 35, 26: 36, 28: 37, 25: 38, 29: 39,
        36: 40, 53: 41, 51: 42, 48: 43, 49: 44, 27: 45, 24: 46, 33: 47, 30: 48, 42: 49, 41: 51, 39: 52, 50: 53,
        43: 54, 47: 55, 44: 56, 117: 76, 124: 79, 123: 80, 125: 81, 126: 82,
    ]
}

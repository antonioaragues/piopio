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
    /// The device the view shows for a conversation: the one you picked or the agent used, the one it holds, else one of
    /// the project's platform (`prefer`: "Android" or "tvOS" for a project that builds only for that), else an iPhone.
    func device(for ref: String, prefer platform: String? = nil) -> PanelDevice? {
        if let id = chosen[ref], let d = devices.first(where: { $0.id == id }) { return d }
        if let id = holders.first(where: { $0.value == ref })?.key, let d = devices.first(where: { $0.id == id }) { return d }
        if let platform, platform != "iOS" {
            let same = devices.filter { $0.platform == platform }
            if let d = same.first(where: { $0.booted }) ?? same.first { return d }
        }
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

    /// Starts a device and waits until it can run apps; why not, when it doesn't (68 §4.11).
    func boot(_ device: PanelDevice) async -> String? {
        var why: String?
        if device.isAndroid {
            why = await AndroidTools.boot(String(device.id.dropFirst("android:".count)))
        } else {
            let r = await Self.capture("/usr/bin/xcrun", ["simctl", "bootstatus", device.id, "-b"])
            if r.status != 0 {
                let lines = r.output.split(whereSeparator: \.isNewline).map(String.init).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
                let said = lines.suffix(4).joined(separator: "\n")
                let disk = r.output.range(of: #"no space left|not enough (disk )?space|ENOSPC"#, options: [.regularExpression, .caseInsensitive]) != nil
                why = "\(device.name) didn't start: " + (said.isEmpty ? "exit \(r.status)." : said) + (disk ? "\nThe disk is nearly full: free some space, then try again." : "")
            }
        }
        refresh()
        return why
    }

    /// Runs a tool and gives its exit status with what it wrote, output and errors together.
    private nonisolated static func capture(_ tool: String, _ args: [String]) async -> (status: Int32, output: String) {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                let p = Process()
                p.executableURL = URL(fileURLWithPath: tool)
                p.arguments = args
                let pipe = Pipe()
                p.standardOutput = pipe
                p.standardError = pipe
                do { try p.run() } catch { return done.resume(returning: (-1, error.localizedDescription)) }
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                done.resume(returning: (p.terminationStatus, String(decoding: data, as: UTF8.self)))
            }
        }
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
    nonisolated static func isAppleProject(_ folder: String) -> Bool { !appPlatforms(folder).isEmpty }

    /// What the project builds for, here or one folder down: "iOS", "tvOS", "Android" (as the engine's projectPlatforms).
    nonisolated static func appPlatforms(_ folder: String) -> Set<String> {
        let fm = FileManager.default
        let top = URL(fileURLWithPath: folder)
        let below = ((try? fm.contentsOfDirectory(atPath: folder)) ?? [])
            .filter { !$0.hasPrefix(".") && !$0.contains(".") && $0 != "node_modules" && $0 != "build" }
            .map { top.appending(path: $0) }
        var found = Set<String>()
        for dir in [top] + below {
            for name in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] {
                let url = dir.appending(path: name)
                func read(_ u: URL) -> String { (try? String(contentsOf: u, encoding: .utf8)) ?? "" }
                if name.hasSuffix(".xcodeproj") {
                    let p = read(url.appending(path: "project.pbxproj"))
                    if p.contains("SDKROOT = iphoneos") { found.insert("iOS") }
                    if p.contains("SDKROOT = appletvos") { found.insert("tvOS") }
                }
                if name == "project.yml" || name == "project.yaml" {
                    let p = read(url)
                    if p.range(of: #"\biOS\b"#, options: .regularExpression) != nil { found.insert("iOS") }
                    if p.range(of: #"\btvOS\b"#, options: .regularExpression) != nil { found.insert("tvOS") }
                }
                if name == "Package.swift" {
                    let p = read(url)
                    if p.contains(".iOS(") { found.insert("iOS") }
                    if p.contains(".tvOS(") { found.insert("tvOS") }
                }
            }
            // An Android app's Gradle build (68 S5): settings.gradle with a module applying com.android.application.
            let names = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
            if names.contains("settings.gradle") || names.contains("settings.gradle.kts") {
                let modules = [dir] + names.filter { !$0.hasPrefix(".") && !$0.contains(".") }.map { dir.appending(path: $0) }
                for m in modules {
                    for f in ["build.gradle", "build.gradle.kts"] where ((try? String(contentsOf: m.appending(path: f), encoding: .utf8)) ?? "").contains("com.android.application") { found.insert("Android") }
                }
            }
        }
        return found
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
    /// The conversation's folder: a project that builds only for Android (or Apple TV) shows that kind of device first.
    var folder: String?
    var onStop: (() -> Void)?
    var onClose: (() -> Void)?
    /// For comments on the screen (docs/spec/71 C5, SimulatorComments.swift): the engine they go through.
    var engine: EngineController?
    @State private var center = SimulatorCenter.shared
    @State private var screenComments = ScreenCommentLayer()
    @State private var commentList = false
    @State private var youDriving = false
    @State private var booting = false
    @State private var bootError: String?
    @State private var note: String?
    /// The running app's log under the screen (round 2, 2A).
    @State private var log = AppLog()
    /// An Android device's screen in pixels, for its shape and the agent's touches.
    @State private var androidSize: CGSize?
    /// How the device is turned, in quarter turns counterclockwise (0 upright, 1 landscape left …), as read each second
    /// for an Apple device and every few seconds for Android (`AndroidTurn.Pace`); the screen is drawn that way.
    @State private var turn = 0
    @State private var androidPace = AndroidTurn.Pace()
    /// What the project builds for ("iOS", "tvOS", "Android"), read from its folder: empty when it can't be told.
    @State private var platforms: Set<String> = []
    /// "Android" or "tvOS" when the project builds only for that.
    private var prefer: String? {
        platforms.contains("iOS") ? nil : platforms.contains("Android") ? "Android" : platforms.contains("tvOS") ? "tvOS" : nil
    }

    var body: some View {
        let device = center.device(for: refID, prefer: prefer)
        VStack(spacing: 0) {
            header(device)
            TimelineView(.periodic(from: .now, by: 1)) { context in
                drivingBar(agentUsing: agentUsing(at: context.date))
                    .onChange(of: context.date) { _, _ in
                        followAgent()
                        log.follow(device: center.device(for: refID, prefer: prefer), bundle: runningApp)
                        readTurn()
                    }
            }
            if let failure = center.failure, device?.isAndroid != true {
                message(symbol: "iphone.slash", title: "The simulator can't be shown here", detail: "\(failure.prefix(1).uppercased())\(failure.dropFirst()). Pictures in the chat still work.") {
                    if let device { Button("Open in Simulator") { center.openInSimulator(device) }.buttonStyle(PillStyle(kind: .primary)) }
                }
            } else if let device {
                if device.booted {
                    screen(device)
                    if shows(device) { toolbar(device) }
                    // The screen sits under the header and what's left goes to the log (round 2, 1A).
                    Spacer(minLength: 0)
                    LogDrawer(log: log, app: runningApp.map(Self.appName)) { errors in
                        let text = session.composerText
                        session.composerText = (text.isEmpty ? "" : text + "\n\n") + "The app crashed:\n```\n\(errors)\n```"
                    }
                } else {
                    message(symbol: device.isAndroid ? "candybarphone" : "iphone", title: "\(device.name) is off", detail: "Start it to see your app here, or ask in the chat.") {
                        VStack(spacing: 10) {
                            Button(booting ? "Starting…" : bootError == nil ? "Start" : "Try again") {
                                booting = true
                                bootError = nil
                                Task { bootError = await center.boot(device); booting = false }
                            }
                            .buttonStyle(PillStyle(kind: .primary)).disabled(booting)
                            // Why it didn't start, in its own words (68 §4.11): never a button that just stops spinning.
                            if let bootError {
                                Label(bootError, systemImage: "exclamationmark.triangle.fill")
                                    .font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                                    .multilineTextAlignment(.leading).textSelection(.enabled)
                                    .frame(maxWidth: 320, alignment: .leading)
                            }
                        }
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
        .onDisappear { log.stop() }
        .task(id: folder ?? "") {
            guard let folder else { return }
            platforms = await Task.detached { SimulatorCenter.appPlatforms(folder) }.value
        }
    }

    /// A running device's screen, at its own shape, as wide as the panel allows and never more than half its pixels;
    /// an Apple TV's remote right under it (round 2, 1A). The agent's touches show on it (3A).
    @ViewBuilder
    private func screen(_ device: PanelDevice) -> some View {
        if device.isAndroid, let serial = device.serial {
            let size = Self.turned(androidSize ?? CGSize(width: 1080, height: 2400), turn)
            // Android (68 S6): screenrecord's stream, and adb for your hands.
            CommentableScreen(engine: engine, thread: session, device: device, source: .android(serial: serial, size: size), layer: screenComments, showList: $commentList) {
                AndroidScreen(serial: serial, turn: turn) { tookOver() }
                    .aspectRatio(size.width / size.height, contentMode: .fit)
                    // On the screen's own frame: `frame(maxWidth:)` takes the panel's width and centres it.
                    .deviceFrame(DeviceFrame.kind(for: device, screen: androidSize), turn: turn)
                    .overlay { marks(size: androidSize.map { Self.turned($0, turn) }) }
            }
                // Outside the comments: their layer is the screen's own size, so a click reads where it is on it.
                .frame(maxWidth: size.width / 2)
                .layoutPriority(1)
                .padding(DeviceFrame.margin)
                .task(id: serial) { androidSize = await AndroidTools.size(serial) }
        } else {
            switch center.screen(device) {
            case .success(let screen):
                let size = Self.turned(screen.size.width > 0 ? screen.size : CGSize(width: 1206, height: 2622), turn)
                CommentableScreen(engine: engine, thread: session, device: device, source: .simulator(screen), layer: screenComments, showList: $commentList) {
                    SimulatorScreen(screen: screen, turn: turn) { tookOver() }
                        .aspectRatio(size.width / size.height, contentMode: .fit)
                        .deviceFrame(DeviceFrame.kind(for: device, screen: screen.size), turn: turn)
                        .overlay { marks(size: size) }
                }
                    .frame(maxWidth: size.width / 2)
                    .layoutPriority(1)
                    .padding(device.platform == "tvOS" ? 8 : DeviceFrame.margin)
                // An Apple TV isn't touched: its remote, as the arrow keys, Return, Esc and Space also are here.
                if device.platform == "tvOS" { remote }
            case .failure(let error):
                message(symbol: "iphone.slash", title: "The simulator can't be shown here", detail: error.message) {
                    Button("Open in Simulator") { center.openInSimulator(device) }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        }
    }

    /// While the agent drives (round 2, 3A): a ring where it touched, for a moment, and a caption with the step.
    private func marks(size: CGSize?) -> some View {
        TimelineView(.periodic(from: .now, by: 0.25)) { context in
            GeometryReader { geo in
                let mark = tapMark(at: context.date, size: size)
                ZStack {
                    if let p = mark.point {
                        Circle().fill(Color.white.opacity(0.25))
                            .overlay(Circle().strokeBorder(Color.white, lineWidth: 2))
                            .shadow(color: Color.dsLink.opacity(0.6), radius: 3)
                            .frame(width: 26, height: 26)
                            .position(x: p.x * geo.size.width, y: p.y * geo.size.height)
                    }
                    if let caption = mark.caption {
                        Text(caption)
                            .font(.system(size: 11))
                            .foregroundStyle(.white)
                            .lineLimit(1).truncationMode(.tail)
                            .padding(.horizontal, 8).padding(.vertical, 5)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                            // Clear of the frame's rounded corners (68 §4.12).
                            .padding(.horizontal, 12).padding(.bottom, 14)
                            .frame(maxHeight: .infinity, alignment: .bottom)
                    }
                }
            }
        }
        .allowsHitTesting(false)
    }

    private func header(_ device: PanelDevice?) -> some View {
        HStack(spacing: 4) {
            devicePicker(device)
            if let device { Text(device.runtime).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1) }
            Spacer(minLength: 4)
            // The device's own buttons sit under it, in `toolbar` (68 §4.12); here only the device, More and Close.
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

    /// The device's buttons in a pill under it, as a phone's own (68 §4.12): Back on Android, Home, Rotate Left, the
    /// screen's comments and the picture to your message. An Apple TV keeps its remote, and only Home and the picture here.
    private func toolbar(_ device: PanelDevice) -> some View {
        HStack(spacing: 2) {
            if device.isAndroid, let serial = device.serial {
                Button { tookOver(); AndroidInput.shared.send(serial, ["shell", "input", "keyevent", String(AndroidTools.back)]) } label: { Image(systemName: "chevron.backward") }
                    .buttonStyle(IconButtonStyle()).help("Back").accessibilityLabel("Back")
                Button { tookOver(); AndroidInput.shared.send(serial, ["shell", "input", "keyevent", String(AndroidTools.home)]) } label: { Image(systemName: "house") }
                    .buttonStyle(IconButtonStyle()).help("Home").accessibilityLabel("Home")
            } else {
                Button { send { $0.button("home") } } label: { Image(systemName: "house") }
                    .buttonStyle(IconButtonStyle()).help("Home").accessibilityLabel("Home")
            }
            if device.platform != "tvOS" { rotateButton(device) }
            // Comments on the screen (71 C5): pins on what you see, as on a page.
            if engine != nil, device.platform != "tvOS" {
                CommentButton(layer: screenComments, compact: true) { if screenComments.on { commentList = false } }
                BeforeButton(refID: refID, surface: CommentableScreen<EmptyView>.surface(device))
            }
            Button { picture(device) } label: { Image(systemName: "camera") }
                .buttonStyle(IconButtonStyle()).help("Add a picture of the screen to your message").accessibilityLabel("Picture to the message")
        }
        .padding(.horizontal, 6).padding(.vertical, 4)
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
        .padding(.bottom, 10)
    }

    /// Whether the screen shows, so its buttons do: an Android device that runs, or an Apple one Piopio can draw.
    private func shows(_ device: PanelDevice) -> Bool {
        if device.isAndroid { return device.serial != nil }
        if case .success = center.screen(device) { return true }
        return false
    }

    /// The device as plain text, a menu of the Mac's simulators by kind (grey rule 6: no chevron). Those of the
    /// project's platforms come first and the rest wait in Other simulators (68 §4.13).
    private func devicePicker(_ device: PanelDevice?) -> some View {
        let split = Self.split(center.devices, for: platforms)
        return Menu {
            deviceSections(split.ours, device)
            if !split.others.isEmpty {
                Divider()
                Menu("Other simulators") { deviceSections(split.others, device) }
            }
        } label: {
            Text(device.map { Self.short($0.name) } ?? "Simulator").font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Color.dsFg)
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

    @ViewBuilder
    private func deviceSections(_ devices: [PanelDevice], _ device: PanelDevice?) -> some View {
        ForEach(Self.groups(devices), id: \.0) { group in
            Section(group.0) {
                ForEach(group.1) { d in
                    Toggle(isOn: Binding(get: { d.id == device?.id }, set: { _ in center.pick(d.id, for: refID) })) {
                        Text("\(d.name) · \(d.runtime)\(d.booted ? " · on" : "")\(center.holders[d.id].map { $0 == refID ? "" : " · in another conversation" } ?? "")")
                    }
                }
            }
        }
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

    /// Rotate Left, as Simulator's: a quarter turn counterclockwise each time, round to upright again.
    private func rotateButton(_ device: PanelDevice) -> some View {
        Button {
            tookOver()
            let next = (turn + 1) % 4
            turn = next
            if device.isAndroid, let serial = device.serial {
                androidPace.turned(now: .now)
                Task { await AndroidTools.rotate(serial, next) }
            } else {
                // UIDeviceOrientation: 1 portrait, 3 landscape left, 2 upside down, 4 landscape right.
                let orientation = Int32([1, 3, 2, 4][next])
                send { $0.rotate(orientation) }
            }
        } label: { Image(systemName: "rotate.left") }
            .buttonStyle(IconButtonStyle()).help("Rotate Left").accessibilityLabel("Rotate left")
    }

    /// Which way the device is turned now: an Apple device's from what piopio-sim or this panel last turned it to;
    /// Android's display rotation every few seconds, and at once after the agent turned it (each simulator_rotate step).
    private func readTurn() {
        guard let device = center.device(for: refID, prefer: prefer), device.booted else { return }
        if device.isAndroid, let serial = device.serial {
            let last = simulatorTools.last { $0.tool == "simulator_rotate" && $0.status == .done }?.id ?? ""
            let started = Date.now
            guard androidPace.due(serial: serial, step: last, now: started) else { return }
            Task {
                let read = await AndroidTools.turn(serial)
                guard androidPace.finished(startedAt: started), let read, read != turn else { return }
                turn = read
            }
        } else if case .success(let screen) = center.screen(device) {
            let now = [1: 0, 3: 1, 2: 2, 4: 3][Int(screen.orientation)] ?? 0
            if now != turn { turn = now }
        }
    }

    /// A size as it's seen turned: its sides swapped a quarter turn either way.
    static func turned(_ size: CGSize, _ turn: Int) -> CGSize { turn % 2 == 1 ? CGSize(width: size.height, height: size.width) : size }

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

    /// The app the agent ran last: simulator_run says "<bundle> is running on <device>." (or names its bundle_id).
    private var runningApp: String? {
        for t in simulatorTools.reversed() where t.tool == "simulator_run" && t.status == .done {
            if let out = t.output, let m = out.firstMatch(of: #/^(\S+) is running on /#) { return String(m.1) }
            if let id = t.args["bundle_id"]?.stringValue { return id }
        }
        return nil
    }

    /// "dev.piopio.sample.Birds" as "Birds".
    static func appName(_ bundle: String) -> String { bundle.split(separator: ".").last.map(String.init) ?? bundle }

    /// A device's name without its parenthesised details ("Apple TV 4K (4th generation)" as "Apple TV 4K"), for the
    /// header; the menu keeps them.
    static func short(_ name: String) -> String {
        let trimmed = name.replacingOccurrences(of: #"\s*\([^)]*\)"#, with: "", options: .regularExpression)
        return trimmed.isEmpty ? name : trimmed
    }

    /// The ring's point (fractions of the screen) and the caption, from the agent's newest simulator step. Points come in
    /// pixels of the picture the agent saw: the screen scaled so its longer side is at most 1400 (simulator-tools.ts).
    private func tapMark(at now: Date, size: CGSize?) -> (point: CGPoint?, caption: String?) {
        guard let last = simulatorTools.last else { return (nil, nil) }
        let acts: Set<String> = ["simulator_tap", "simulator_swipe", "simulator_type", "simulator_press", "simulator_rotate", "simulator_run", "simulator_open_url"]
        let started = ISO8601DateFormatter().date(from: last.at)
        let fresh = last.status == .running || started.map { now.timeIntervalSince($0) < 4 } ?? false
        var point: CGPoint?
        if fresh, let size, size.width > 0, ["simulator_tap", "simulator_swipe"].contains(last.tool) {
            let scale = min(1, 1400 / max(size.width, size.height))
            let w = (size.width * scale).rounded(), h = (size.height * scale).rounded()
            let x = last.args[last.tool == "simulator_swipe" ? "to_x" : "x"]?.numberValue, y = last.args[last.tool == "simulator_swipe" ? "to_y" : "y"]?.numberValue
            if let x, let y, w > 0, h > 0 { point = CGPoint(x: min(max(x / w, 0), 1), y: min(max(y / h, 0), 1)) }
        }
        var caption: String?
        if acts.contains(last.tool), agentUsing(at: now) {
            let said = (last.output ?? "").split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
            caption = said.replacingOccurrences(of: #" on [^.]+\.$"#, with: "", options: .regularExpression)
            if caption?.isEmpty ?? true { caption = last.status == .running ? "Working…" : nil }
        }
        return (point, caption)
    }

    /// You touched or typed in the panel: Piopio's turn stops, as when you take over the Browser.
    private func tookOver() {
        if agentUsing(at: .now) { onStop?() }
        youDriving = true
    }

    private func send(_ action: @escaping @Sendable (PSScreen) -> String?) {
        guard let device = center.device(for: refID, prefer: prefer), !device.isAndroid, case .success(let screen) = center.screen(device) else { return }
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
        // As it's seen: turned with the device.
        let image = CIImage(ioSurface: surface).oriented([1: .up, 2: .down, 3: .left, 4: .right][Int(screen.orientation)] ?? .up)
        guard let png = CIContext().pngRepresentation(of: image, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!) else { return }
        do {
            session.composerAttachments.append(try AttachmentLoader.load(imageData: png, name: "\(device.name).png"))
            note = nil
        } catch {
            note = error.localizedDescription
        }
    }

    /// The menu's groups: iPhone, iPad, Apple TV, Android and the rest by platform, in the order they're listed.
    /// The devices of the project's platforms (an iPad counts as iOS), then the rest. All of them come first when the
    /// project's platforms aren't known or the Mac has none of them, so the menu is never empty at the top.
    static func split(_ devices: [PanelDevice], for platforms: Set<String>) -> (ours: [PanelDevice], others: [PanelDevice]) {
        let ours = devices.filter { platforms.contains($0.platform) }
        guard !ours.isEmpty else { return (devices, []) }
        return (ours, devices.filter { !platforms.contains($0.platform) })
    }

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
    let turn: Int
    let onInput: () -> Void

    func makeNSView(context: Context) -> SimulatorScreenView {
        let view = SimulatorScreenView()
        view.screen = screen
        view.turn = turn
        view.onInput = onInput
        return view
    }

    func updateNSView(_ view: SimulatorScreenView, context: Context) {
        view.onInput = onInput
        if view.screen !== screen { view.screen = screen }
        if view.turn != turn { view.turn = turn }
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
    /// Quarter turns counterclockwise: the layer shows the upright framebuffer turned that way.
    var turn = 0 { didSet { needsLayout = true } }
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
        // The framebuffer is always upright: the layer keeps its shape and turns, filling the turned rectangle.
        let r = fitted
        screenLayer.transform = CATransform3DIdentity
        screenLayer.bounds = CGRect(origin: .zero, size: turn % 2 == 1 ? CGSize(width: r.height, height: r.width) : r.size)
        screenLayer.position = CGPoint(x: r.midX, y: r.midY)
        // The view is flipped, so a turn counterclockwise on screen is a negative angle here.
        screenLayer.transform = CATransform3DMakeRotation(-CGFloat(turn) * .pi / 2, 0, 0, 1)
        CATransaction.commit()
    }

    /// The screen's rectangle: as large as the view allows at the device's shape, never larger than the device in points.
    private var fitted: CGRect {
        guard let upright = screen?.size, upright.width > 0, upright.height > 0 else { return bounds }
        let size = SimulatorPanel.turned(upright, turn)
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

import PiopioComputer
import PiopioKit
import SwiftUI

// Settings › Tools › Computer use (docs/spec/23 §5, 45 SA3; drawn in docs/design/computer-use/Options.html §3): the
// switch (off until you turn it on, CU8), the apps you've given a level, the never list (shown, not editable),
// browsers, the steps per turn and whether pictures are kept. The engine owns all of it (`computer.*`).
//
// macOS's permissions: up to 27.2 one Accessibility permission for every app; from 27.3 System & App Protection
// Override, app by app (spec 48 §2.1, U0b 2026-12-16). There, nothing is granted up front: macOS asks for an app the
// first time Piopio uses it, after Piopio's own card, and each app here says whether macOS allows it yet.

/// macOS 27.3's override, in a line: one app at a time and Always, never the whole Mac (spec 48 §2.1). The words are
/// System Settings' own ("Control Your Entire Mac and All Apps", "Always", "Ask First").
private let chooseAppsTip = "In System Settings, choose apps one at a time, not “Control your entire Mac and all apps”, and set each to Always: Piopio's own levels decide when to ask you. Ask First works too, but macOS asks again each day and Piopio's first try that day fails."

/// macOS 27.3 carried an earlier Accessibility permission over as control of every app (U0b, 2026-12-17), and its
/// sheet can't narrow that: only remove it, after which macOS goes app by app.
private let everyAppNote = "macOS lets Piopio control every app, carried over from the Accessibility permission. Piopio still uses only the apps below, at their levels. To have macOS check app by app too, remove Piopio in System Settings and allow each app there when Piopio needs it."

/// Where a 27.3 user allows one app (U0b): macOS shows no question for it, so the steps.
private func allowSteps(_ name: String) -> String {
    "In System Settings: Piopio (or + › Recently Requested › Piopio) › Choose Apps › add \(name) › Always"
}

struct ComputerUseSettingsPane: View {
    let engine: EngineController
    let back: () -> Void
    @State private var settings: ComputerSettings?
    @State private var error: String?
    @State private var trusted = ComputerReader.trusted
    @State private var canCapture = ComputerReader.canCapture
    /// macOS 27.3: whether macOS lets Piopio control each app listed here, by bundle id.
    @State private var macOS: [String: Bool] = [:]
    /// The first-run sheet (CU8): turning it on says first what it sees, where pictures go and what it won't do.
    @State private var introducing = false


    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .task {
                await load()
                refresh()
                // PIOPIO_DEMO_COMPUTER_INTRO=1 (captures): the first-run sheet.
                if ProcessInfo.processInfo.environment["PIOPIO_DEMO_COMPUTER_INTRO"] == "1" { introducing = true }
            }
            .sheet(isPresented: $introducing) { introSheet }
    }

    private var introSheet: some View {
        ComputerUseIntro(trusted: trusted, canCapture: canCapture, cancel: { introducing = false }) {
            introducing = false
            Task { await set(ComputerSetParams(enabled: true)) }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in refresh() }
    }

    /// Reads macOS's permissions again (coming back from System Settings, or after the list changed).
    private func refresh() {
        trusted = ComputerReader.trusted
        canCapture = ComputerReader.canCapture
        guard ComputerReader.perApp else { return }
        macOS = Dictionary((settings?.apps ?? []).map { ($0.id, ComputerReader.trusted(for: $0.id)) }, uniquingKeysWith: { a, _ in a })
    }

    @ViewBuilder private var content: some View {
        SettingsBackLink(title: "Tools", action: back)
        SettingsHeader(title: "Computer use", summary: "Piopio can use apps on this Mac, one at a time, when you allow each one.")
        if let s = settings {
            VStack(alignment: .leading, spacing: 0) {
                ListCard {
                    ToggleRow(title: "Let Piopio use apps", subtitle: s.enabled ? "It works only while you're at the Mac, and stops when it's locked." : "Off until you turn it on. It works only while you're at the Mac.", last: true, isOn: Binding(get: { s.enabled }, set: { on in
                        if on { introducing = true } else { Task { await set(ComputerSetParams(enabled: false)) } }
                    }))
                }
            }
            .padding(.bottom, 22)
            permissions
            apps(s)
            never(s)
            howItWorks(s)
        } else if let error {
            FinePrint(error)
        }
    }

    private var permissions: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("macOS permissions")
            ListCard {
                if ComputerReader.perApp {
                    SettingRow(title: "Control apps", subtitle: "System & App Protection Override, app by app. When Piopio needs an app macOS hasn't allowed, it says how") {
                        Text(controlSummary).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        Button("Open…") { open("Privacy_Accessibility") }.buttonStyle(PillStyle(compact: true))
                    }
                } else {
                    SettingRow(title: "Accessibility", subtitle: "To read an app's windows and controls") {
                        if trusted { Text("Allowed").font(.system(size: 12)).foregroundStyle(Color.dsGreen) }
                        else { Button("Allow…") { ComputerReader.requestTrust(); open("Privacy_Accessibility") }.buttonStyle(PillStyle(compact: true)) }
                    }
                }
                SettingRow(title: "Screen Recording", subtitle: "To take a picture of an app's window. Without it, it reads controls only", last: true) {
                    if canCapture { Text("Allowed").font(.system(size: 12)).foregroundStyle(Color.dsGreen) }
                    else { Button("Allow…") { _ = CGRequestScreenCaptureAccess(); open("Privacy_ScreenCapture") }.buttonStyle(PillStyle(compact: true)) }
                }
            }
            FinePrint(ComputerReader.perApp ? (ComputerReader.trustedForAll ? everyAppNote : chooseAppsTip) + " Pictures of a window go to the model the conversation already uses." : "macOS asks you in System Settings. Pictures of a window go to the model the conversation already uses.").padding(.top, 8)
        }
        .padding(.bottom, 22)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in refresh() }
    }

    /// "2 of 3 apps", out of the apps Piopio may see or use; "Every app" when macOS's global switch is on.
    private var controlSummary: String {
        if ComputerReader.trustedForAll { return "Every app" }
        let ids = (settings?.apps ?? []).filter { $0.level != .blocked }.map(\.id)
        guard !ids.isEmpty else { return trusted ? "Some apps" : "No apps yet" }
        return "\(ids.filter { macOS[$0] == true }.count) of \(ids.count) apps"
    }

    private func open(_ pane: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") { NSWorkspace.shared.open(url) }
    }

    private func apps(_ s: ComputerSettings) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Apps")
            ListCard {
                if s.apps.isEmpty {
                    SettingRow(title: "No apps yet", subtitle: "“Always” on a card adds an app here. Until then each conversation asks.", last: true) { EmptyView() }
                }
                ForEach(Array(s.apps.enumerated()), id: \.element.id) { i, app in
                    let refused = ComputerReader.perApp && app.level != .blocked && macOS[app.id] == false
                    SettingRow(title: app.name, subtitle: Self.subtitle(app, s) + (refused ? " · macOS hasn't allowed it yet" : ""), last: i == s.apps.count - 1) {
                        if refused {
                            Button("Allow in macOS…") { ComputerReader.requestTrust(for: app.id); open("Privacy_Accessibility") }
                                .buttonStyle(PillStyle(compact: true))
                                .help(allowSteps(app.name) + ". Piopio's level here still decides what it does")
                        }
                        Picker("", selection: Binding(get: { app.level }, set: { level in Task { await setApp(app, ComputerSetAppParams.Level(rawValue: level.rawValue) ?? .none) } })) {
                            ForEach(Self.levels(for: app.id, s), id: \.self) { Text(Self.label($0)).tag($0) }
                        }
                        .labelsHidden().fixedSize()
                        Button { Task { await setApp(app, .none) } } label: { Image(systemName: "minus.circle.fill").foregroundStyle(Color.dsFg3) }
                            .buttonStyle(.plain)
                            .help("Remove: each conversation asks again")
                    }
                }
            }
        }
        .padding(.bottom, 22)
    }

    private func never(_ s: ComputerSettings) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Never, whatever you allow")
            ListCard {
                SettingRow(title: "Piopio itself, password and Touch ID prompts, the login window", subtitle: "So it can't approve its own requests or type your password") { Text("Built in").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                SettingRow(title: s.never.map(\.name).filter { !["Piopio", "Password prompts", "Touch ID prompts", "Login window"].contains($0) }.joined(separator: ", "), subtitle: "And secure fields in any app: never read, never typed into") { Text("Built in").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                SettingRow(title: "Terminals", subtitle: "\(s.askEveryTime.map(\.name).joined(separator: ", ")). Every action asks: Piopio's own commands are the better way", last: true) { Text("Asks every time").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
        }
        .padding(.bottom, 22)
    }

    private func howItWorks(_ s: ComputerSettings) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("How it works")
            ListCard {
                ToggleRow(title: "Act in browsers", subtitle: s.browsersAct ? "It can click and type in \(s.browsers.map(\.name).prefix(3).joined(separator: ", ")) and others, where you're signed in to everything" : "Look only. Websites go to Piopio's own browser, which keeps its own sign-ins", subtitleColor: s.browsersAct ? .dsRed : .dsFg2, isOn: Binding(get: { s.browsersAct }, set: { on in Task { await set(ComputerSetParams(browsersAct: on)) } }))
                SettingRow(title: "Actions before it checks in", subtitle: "In one turn; then it stops and tells you what's left") {
                    Picker("", selection: Binding(get: { s.steps }, set: { n in Task { await set(ComputerSetParams(steps: n)) } })) {
                        ForEach(Array(Set([25, 50, 100, 200, s.steps])).sorted(), id: \.self) { Text("\($0)").tag($0) }
                    }
                    .labelsHidden().fixedSize()
                }
                SettingRow(title: "Keep pictures", subtitle: "Of the windows it saw, for the steps in the conversation", last: true) {
                    Picker("", selection: Binding(get: { s.keepPictures }, set: { k in Task { await set(ComputerSetParams(keepPictures: ComputerSetParams.KeepPictures(rawValue: k.rawValue))) } })) {
                        Text("With the conversation").tag(ComputerSettings.KeepPictures.conversation)
                        Text("For 7 days").tag(ComputerSettings.KeepPictures.sevenDays)
                        Text("Don't keep").tag(ComputerSettings.KeepPictures.none)
                    }
                    .labelsHidden().fixedSize()
                }
            }
        }
    }

    /// The levels an app may have: terminals stop at asking, browsers at looking unless they may act (the engine's caps).
    static func levels(for id: String, _ s: ComputerSettings) -> [ComputerLevel] {
        if s.askEveryTime.contains(where: { $0.id == id }) { return [.see, .ask, .blocked] }
        if s.browsers.contains(where: { $0.id == id }), !s.browsersAct { return [.see, .blocked] }
        return [.see, .ask, .use, .full, .blocked]
    }

    static func label(_ level: ComputerLevel) -> String {
        switch level {
        case .see: "See"
        case .ask: "Ask each time"
        case .use: "Use"
        case .full: "Full control"
        case .blocked: "Blocked"
        }
    }

    static func subtitle(_ app: ComputerSettings.App, _ s: ComputerSettings) -> String {
        switch app.level {
        case .see: "Looks; acting asks"
        case .ask: "Every action asks"
        case .use: "Works beside you; the pointer asks"
        case .full: "May take the pointer without asking again"
        case .blocked: "Never sees or acts here"
        }
    }

    private func load() async {
        do { settings = try await engine.client?.call("computer.get", Empty(), as: ComputerSettings.self); refresh() }
        catch { self.error = "Couldn't read the settings: \(error.localizedDescription)" }
    }

    private func set(_ patch: ComputerSetParams) async {
        if let s = try? await engine.client?.call("computer.set", patch, as: ComputerSettings.self) { settings = s }
    }

    private func setApp(_ app: ComputerSettings.App, _ level: ComputerSetAppParams.Level) async {
        if let s = try? await engine.client?.call("computer.setApp", ComputerSetAppParams(id: app.id, name: app.name, level: level), as: ComputerSettings.self) { settings = s; refresh() }
    }
}

/// The first-run sheet (docs/spec/23 CU8, §4.1): what it sees, where it goes, what it never does, and macOS's
/// permissions, before computer use turns on.
struct ComputerUseIntro: View {
    let trusted: Bool
    let canCapture: Bool
    let cancel: () -> Void
    let turnOn: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Let Piopio use apps on this Mac").font(.system(size: 19, weight: .bold)).padding(.bottom, 6)
            Text("Ask in a conversation, or give an agent the apps it needs, and Piopio works in them for you.")
                .font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.bottom, 16)
            VStack(alignment: .leading, spacing: 12) {
                point("macwindow", "One app at a time, when you allow it", "It sees that app's window and nothing else on your screen.")
                point("hand.point.up.left", "Beside you", "It works with the app in the background and your pointer stays yours. Taking the pointer always asks, and moving the mouse stops it.")
                point("arrow.up.forward.app", "What it sees goes to the conversation's model", "Like anything you send it. Text that looks like a key or a token is hidden first.")
                point("hand.raised", "Never Piopio itself, passwords or password managers", "Password fields are closed to it. Delete, send, buy and the like ask first.")
                point("lock", "Only while you're here", "When the Mac is locked it stops, and agents wait for you.")
            }
            .padding(.bottom, 18)
            CardTitle("macOS permissions")
            ListCard {
                if ComputerReader.perApp {
                    SettingRow(title: "Control apps", subtitle: "Needed. You allow each app in System Settings; Piopio tells you how the first time it needs one") {
                        Text("App by app").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                } else {
                    SettingRow(title: "Accessibility", subtitle: "Needed: to read and use an app's controls") {
                        if trusted { Text("Allowed").font(.system(size: 12)).foregroundStyle(Color.dsGreen) }
                        else { Button("Allow…") { ComputerReader.requestTrust(); open("Privacy_Accessibility") }.buttonStyle(PillStyle(compact: true)) }
                    }
                }
                SettingRow(title: "Screen Recording", subtitle: "Optional: to see a picture of the window, not only its controls", last: true) {
                    if canCapture { Text("Allowed").font(.system(size: 12)).foregroundStyle(Color.dsGreen) }
                    else { Button("Allow…") { _ = CGRequestScreenCaptureAccess(); open("Privacy_ScreenCapture") }.buttonStyle(PillStyle(compact: true)) }
                }
            }
            if ComputerReader.perApp {
                FinePrint(chooseAppsTip).padding(.top, 8)
            } else if !trusted {
                FinePrint("It won't be able to read apps until Accessibility is allowed. macOS asks you in System Settings; come back here after.").padding(.top, 8)
            }
            HStack {
                Spacer()
                Button("Not now", action: cancel).buttonStyle(PillStyle(compact: true)).keyboardShortcut(.cancelAction)
                Button("Turn on", action: turnOn).buttonStyle(PillStyle(kind: .strong, compact: true)).keyboardShortcut(.defaultAction)
            }
            .padding(.top, 18)
        }
        .padding(24)
        .frame(width: 480)
    }

    private func point(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Color.dsFg2).frame(width: 20)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13, weight: .semibold))
                Text(text).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func open(_ pane: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") { NSWorkspace.shared.open(url) }
    }
}

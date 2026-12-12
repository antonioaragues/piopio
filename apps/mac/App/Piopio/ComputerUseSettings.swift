import PiopioComputer
import PiopioKit
import SwiftUI

// Settings › Tools › Computer use (docs/spec/23 §5, 45 SA3; drawn in docs/design/computer-use/Options.html §3): the
// switch (off until you turn it on, CU8), the apps you've given a level, the never list (shown, not editable),
// browsers, the steps per turn and whether pictures are kept. The engine owns all of it (`computer.*`).
//
// macOS's permissions as they work up to macOS 27.2 (Accessibility, Screen Recording). macOS 27.3 changes them
// (spec 48 §2.1): U0b decides what these rows say then.

struct ComputerUseSettingsPane: View {
    let engine: EngineController
    let back: () -> Void
    @State private var settings: ComputerSettings?
    @State private var error: String?
    @State private var trusted = ComputerReader.trusted
    @State private var canCapture = ComputerReader.canCapture

    /// Shown while computer use is for development only (ComputerCenter.available).
    static var available: Bool { ComputerCenter.available }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }.task { await load() }
    }

    @ViewBuilder private var content: some View {
        SettingsBackLink(title: "Tools", action: back)
        SettingsHeader(title: "Computer use", summary: "Piopio can see and use apps on this Mac, one at a time, when you allow each one. Pictures of an app's window go to the model the conversation already uses.")
        if let s = settings {
            VStack(alignment: .leading, spacing: 0) {
                ListCard {
                    ToggleRow(title: "Let Piopio use apps", subtitle: s.enabled ? "It works only while you're at the Mac, and stops when it's locked." : "Off until you turn it on. It works only while you're at the Mac.", last: true, isOn: Binding(get: { s.enabled }, set: { on in Task { await set(ComputerSetParams(enabled: on)) } }))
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
                SettingRow(title: "Accessibility", subtitle: "To read an app's windows and controls") {
                    if trusted { Text("Allowed").font(.system(size: 12)).foregroundStyle(Color.dsGreen) }
                    else { Button("Allow…") { ComputerReader.requestTrust(); open("Privacy_Accessibility") }.buttonStyle(PillStyle(compact: true)) }
                }
                SettingRow(title: "Screen Recording", subtitle: "To take a picture of an app's window. Without it, it reads controls only", last: true) {
                    if canCapture { Text("Allowed").font(.system(size: 12)).foregroundStyle(Color.dsGreen) }
                    else { Button("Allow…") { _ = CGRequestScreenCaptureAccess(); open("Privacy_ScreenCapture") }.buttonStyle(PillStyle(compact: true)) }
                }
            }
            FinePrint("macOS asks you in System Settings. Piopio sees the change when you come back here.").padding(.top, 8)
        }
        .padding(.bottom, 22)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            trusted = ComputerReader.trusted
            canCapture = ComputerReader.canCapture
        }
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
                    SettingRow(title: app.name, subtitle: Self.subtitle(app, s), last: i == s.apps.count - 1) {
                        Picker("", selection: Binding(get: { app.level }, set: { level in Task { await setApp(app, .computerLevel(level)) } })) {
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
                SettingRow(title: "Piopio itself, password and Touch ID prompts, the login window", subtitle: "So it can't approve its own requests or type your password") { Text("Built in").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                SettingRow(title: s.never.map(\.name).filter { !["Piopio", "Password prompts", "Touch ID prompts", "Login window"].contains($0) }.joined(separator: ", "), subtitle: "And secure fields in any app: never read, never typed into") { Text("Built in").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                SettingRow(title: "Terminals", subtitle: "\(s.askEveryTime.map(\.name).joined(separator: ", ")). Every action asks: Piopio's own commands are the better way", last: true) { Text("Asks every time").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
            }
        }
        .padding(.bottom, 22)
    }

    private func howItWorks(_ s: ComputerSettings) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("How it works")
            ListCard {
                ToggleRow(title: "Act in browsers", subtitle: s.browsersAct ? "It can click and type in \(s.browsers.map(\.name).prefix(3).joined(separator: ", ")) and others, where you're signed in to everything" : "Look only. Websites go to Piopio's own browser, which keeps its own sign-ins", subtitleColor: s.browsersAct ? .dsRed : .dsFg3, isOn: Binding(get: { s.browsersAct }, set: { on in Task { await set(ComputerSetParams(browsersAct: on)) } }))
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
        do { settings = try await engine.client?.call("computer.get", Empty(), as: ComputerSettings.self) }
        catch { self.error = "Couldn't read the settings: \(error.localizedDescription)" }
    }

    private func set(_ patch: ComputerSetParams) async {
        if let s = try? await engine.client?.call("computer.set", patch, as: ComputerSettings.self) { settings = s }
    }

    private func setApp(_ app: ComputerSettings.App, _ level: ComputerSetAppParams.Level) async {
        if let s = try? await engine.client?.call("computer.setApp", ComputerSetAppParams(id: app.id, name: app.name, level: level), as: ComputerSettings.self) { settings = s }
    }
}

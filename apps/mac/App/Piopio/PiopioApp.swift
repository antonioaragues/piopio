import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

@main
struct PiopioApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var engine = EngineController()
    @State private var areas = Areas.shared

    init() {
        // Text without macOS font smoothing everywhere (sidebar, composer, Settings), like Claude's app
        // (-webkit-font-smoothing: antialiased): the same SF Pro reads lighter and crisper. AppKit reads this the
        // first time it draws text, so it's registered before any window opens; the transcript also draws its
        // paragraphs this way (Cards.swift drawText).
        UserDefaults.standard.register(defaults: ["AppleFontSmoothing": 0])
        // What you type reaches a model or a shell as you typed it: with macOS's smart quotes and dashes, `--check`
        // became `—check` and 'a' became ‘a’, and the command failed. Set for Piopio only, over the Mac's own setting
        // (a registered default would lose to it).
        for key in ["NSAutomaticQuoteSubstitutionEnabled", "NSAutomaticDashSubstitutionEnabled"] {
            UserDefaults.standard.set(false, forKey: key)
        }
    }

    var body: some Scene {
        Window("Piopio", id: "main") {
            RootView(engine: engine)
                .tint(Color.dsInv)
                .frame(minWidth: 760, minHeight: 480)
                .task {
                    appDelegate.engine = engine
                    AppUpdater.shared.engine = engine
                    if QuickChatController.shared == nil { _ = QuickChatController(engine: engine) }
                    Notifier.shared.setUp()
                    Notifier.shared.engine = engine
                    if engine.status != .ready { await engine.start() }
                    DebugAutomation.run(engine: engine)
                }
                .modifier(WhatsNewAtLaunch())
        }
        .defaultSize(width: 1280, height: 820)
        // The engine starts from this window, so it always opens at launch, even if the app quit without it.
        .defaultLaunchBehavior(.presented)
        .windowStyle(.hiddenTitleBar)
        .windowBackgroundDragBehavior(.enabled)
        .commands {
            // About Piopio (docs/design/updates ⑤) replaces the stock panel: the version, whether it's up to date,
            // and every version's notes.
            CommandGroup(replacing: .appInfo) {
                AboutButton()
                CheckForUpdatesButton()
            }
            CommandGroup(replacing: .newItem) {
                // Only the areas that are on (docs/spec/15), in New's groups and order (docs/design/new-and-agents).
                Button(newTitle) { NotificationCenter.default.post(name: .newThread, object: nil) }
                    .keyboardShortcut("n")
                if areas.contains(.chat) {
                    Button("New Temporary Chat") { startTemporaryChat() }
                        .keyboardShortcut("n", modifiers: [.command, .control])
                    Divider()
                    Button("New Project…") { NotificationCenter.default.post(name: .newProject, object: nil) }
                        .keyboardShortcut("n", modifiers: [.command, .shift])
                }
                if areas.contains(.build) {
                    Button("Open Folder…") { NotificationCenter.default.post(name: .openProject, object: nil) }
                        .keyboardShortcut("o")
                }
                Divider()
                if areas.contains(.agents) {
                    Button("New Agent") { NotificationCenter.default.post(name: .newAgent, object: nil) }
                        .keyboardShortcut("n", modifiers: [.command, .option])
                }
                Button("New Automation…") { NewAutomationRequest.open() }
                if areas.contains(.chat) {
                    Button("Turn Conversation into Agent…") { NotificationCenter.default.post(name: .turnIntoAgent, object: nil) }
                }
                if engine.factoriesOn {
                    Divider()
                    Button("New Factory…") { NewFactoryRequest.open() }
                }
                if areas.contains(.chat) {
                    Divider()
                    Button("Quick Chat") { QuickChatController.shared?.show() }
                }
            }
            CommandGroup(before: .toolbar) {
                Button("Toggle Sidebar") { NotificationCenter.default.post(name: .toggleSidebar, object: nil) }
                    .keyboardShortcut("s", modifiers: [.control, .command])
                // Back and forward between pages (docs/design/history-nav), like ‹ › in the top bar.
                Button("Back") { NotificationCenter.default.post(name: .goBack, object: nil) }
                    .keyboardShortcut("[")
                    .disabled(!PageNavigator.shared.canGoBack)
                Button("Forward") { NotificationCenter.default.post(name: .goForward, object: nil) }
                    .keyboardShortcut("]")
                    .disabled(!PageNavigator.shared.canGoForward)
                // Overview (docs/spec/34 OV11): also from your name in the sidebar footer and from ⌘K.
                Button("Overview") { NotificationCenter.default.post(name: .selectItem, object: SidebarItem.overview(nil).raw) }
                    .keyboardShortcut("o", modifiers: [.command, .shift])
                Divider()
            }
            CommandGroup(after: .textEditing) {
                // Dictation in the box you're in (docs/spec/42 §3).
                Button("Dictate") { NotificationCenter.default.post(name: .dictate, object: nil) }
                    .keyboardShortcut("d", modifiers: [.command, .option])
                Button("Command Palette") { NotificationCenter.default.post(name: .showPalette, object: false) }
                    .keyboardShortcut("k")
                Button("Search Messages") { NotificationCenter.default.post(name: .showPalette, object: true) }
                    .keyboardShortcut("f", modifiers: [.command, .shift])
                // The sidebar's filter, opened into a field (docs/design/sidebar-filter). ⌘F stays the text views' Find.
                Button("Filter Sidebar") { NotificationCenter.default.post(name: .filterSidebar, object: nil) }
                    .keyboardShortcut("f", modifiers: [.command, .option])
            }
        }

        // The Inbox in the menu bar (06-agents §12), once there are agents, while Agents is on or something waits.
        MenuBarExtra(isInserted: .constant((areas.contains(.agents) && !engine.agents.isEmpty) || engine.inboxCount > 0)) {
            InboxMenu(engine: engine)
        } label: {
            Image(systemName: engine.inboxCount > 0 ? "tray.full" : "tray")
            if engine.inboxCount > 0 { Text("\(engine.inboxCount)") }
        }

        Settings {
            SettingsView(engine: engine).tint(Color.dsInv)
        }
        .windowResizability(.contentMinSize)
        .restorationBehavior(.disabled)

        Window("About Piopio", id: AboutView.windowID) {
            AboutView().tint(Color.dsInv)
        }
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentSize)
        .restorationBehavior(.disabled)
    }
}

extension PiopioApp {
    private var newTitle: String { "New Conversation" }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    @MainActor var engine: EngineController?

    /// The Mac is shutting down, restarting or logging out: macOS waits on a quit alert, so none shows (docs/spec/58 PU7).
    @MainActor private static var poweringOff = false

    /// The saved appearance, before the first window draws.
    func applicationWillFinishLaunching(_ notification: Notification) {
        MainActor.assumeIsolated {
            AppAppearance.current.apply()
            CursorKeeper.install()
            ThemedSheets.install()
            ThemesFolder.watch()
            NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.willPowerOffNotification, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { AppDelegate.poweringOff = true }
            }
        }
    }

    /// Quick Chat keeps working with the main window closed.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        MainActor.assumeIsolated {
            if engine?.agents.isEmpty == false { return false }
            return QuickChatShortcut.current == .off || !Areas.shared.contains(.chat)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { MainActor.assumeIsolated { WindowOpener.shared.showMain() } }
        return true
    }

    /// Quitting with conversations at work (docs/spec/58 PU7): they go on when Piopio opens again, or you stop them
    /// first. Not asked with the engine in the background (it keeps running), nor when the Mac is shutting down.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        MainActor.assumeIsolated {
            guard let engine else { return .terminateNow }
            if engine.isMaintaining {
                let alert = NSAlert(); alert.messageText = "Piopio is saving or restoring data"
                alert.informativeText = "Let this finish before quitting."; alert.runModal()
                return .terminateCancel
            }
            // Restart to Update already waited for running work, or you chose Restart Now Anyway.
            var stopFirst: [SessionSummary] = []
            if !engine.runsInBackground, !AppUpdater.shared.restarting, !Self.poweringOff, ProcessInfo.processInfo.environment["PIOPIO_QUIT_AFTER_SNAPSHOT"] == nil {
                let busy = engine.busySessions
                if !busy.isEmpty {
                    let alert = NSAlert()
                    let waiting = busy.contains { engine.liveStatus[$0.ref.id] == .waitingApproval }
                    alert.messageText = busy.count == 1 ? "“\(busy[0].title)” is still \(waiting ? "waiting for you" : "working")" : "\(busy.count) conversations are still working"
                    // After a restart (docs/spec/58 §16): they go on by themselves, or Piopio asks first.
                    let one = busy.count == 1
                    alert.informativeText = engine.settings?.afterRestart == .`continue`
                        ? "\(one ? "It" : "They") will continue from where \(one ? "it" : "they") stopped when Piopio opens again\(waiting ? ", and ask again what \(one ? "it was" : "they were") waiting for" : "")."
                        : "When Piopio opens again, you can continue \(one ? "it" : "them") from where \(one ? "it" : "they") stopped."
                    alert.addButton(withTitle: "Quit")
                    alert.addButton(withTitle: busy.count == 1 ? "Stop It and Quit" : "Stop Them and Quit")
                    alert.addButton(withTitle: "Cancel")
                    switch alert.runModal() {
                    case .alertFirstButtonReturn: break
                    case .alertSecondButtonReturn: stopFirst = busy
                    default: return .terminateCancel
                    }
                }
            }
            Task {
                // Stopped, their turns end before the engine does: nothing is left to go on at the next start.
                for s in stopFirst { await engine.abort(s.ref) }
                do { try await engine.flushDrafts(); sender.reply(toApplicationShouldTerminate: true) }
                catch {
                    let alert = NSAlert(); alert.messageText = "Your latest draft couldn't be saved"
                    alert.informativeText = error.localizedDescription
                    alert.addButton(withTitle: "Stay in Piopio"); alert.addButton(withTitle: "Quit Anyway")
                    sender.reply(toApplicationShouldTerminate: alert.runModal() == .alertSecondButtonReturn)
                }
            }
            return .terminateLater
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        MainActor.assumeIsolated {
            TerminalStore.shared.closeAll()
            engine?.stop()
        }
    }
}

/// Light, dark, or following macOS (Settings › Appearance). Applied to the whole app, so every window, panel and menu
/// follows it; the design tokens are dynamic colors and resolve from it. A theme that's always dark (Nocturne,
/// Midnight) makes it dark whatever was chosen, and the choice comes back with another theme.
enum AppAppearance: String, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }

    static var current: AppAppearance {
        UserDefaults.standard.string(forKey: "appearance").flatMap(AppAppearance.init(rawValue:)) ?? .system
    }

    @MainActor func save() {
        UserDefaults.standard.set(rawValue, forKey: "appearance")
        apply()
    }

    @MainActor func apply() {
        if Look.shared.choice.theme.darkOnly { NSApp.appearance = NSAppearance(named: .darkAqua); return }
        if Look.shared.choice.theme.lightOnly { NSApp.appearance = NSAppearance(named: .aqua); return }
        switch self {
        case .system: NSApp.appearance = nil
        case .light: NSApp.appearance = NSAppearance(named: .aqua)
        case .dark: NSApp.appearance = NSAppearance(named: .darkAqua)
        }
    }
}

extension Notification.Name {
    static let newThread = Notification.Name("piopio.newThread")
    /// Object: `true` opens message search.
    static let showPalette = Notification.Name("piopio.showPalette")
}

import PiopioKit
import PiopioTranscript
import SwiftUI

/// Settings (docs/spec/45): four groups of pages in the sidebar, each page a column of boxed cards.
struct SettingsView: View {
    let engine: EngineController
    @State private var page: SettingsPage
    @State private var router = SettingsRouter.shared
    /// The page you were on, which Settings opens on next time (docs/design/polish).
    @AppStorage("settingsPage") private var lastPage = ""

    init(engine: EngineController) {
        self.engine = engine
        // PIOPIO_DEMO_SETTINGS_SECTION=<page> picks the first page (captures); old page names still work. With nothing
        // to think with yet, Models comes first, wherever you left it.
        let demo = SettingsPage(demo: ProcessInfo.processInfo.environment["PIOPIO_DEMO_SETTINGS_SECTION"] ?? "")
        let left = UserDefaults.standard.string(forKey: "settingsPage").flatMap(SettingsPage.init(rawValue:))
        _page = State(initialValue: demo ?? (engine.needsKey ? .models : left ?? .models))
    }

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Array(SettingsPage.groups.enumerated()), id: \.offset) { _, group in
                    if let title = group.title {
                        Text(title).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                            .padding(.horizontal, 8).padding(.top, 16).padding(.bottom, 4)
                    }
                    ForEach(group.pages) { p in
                    Button { page = p } label: {
                        HStack(spacing: 8) {
                            Image(systemName: p.icon).font(.system(size: 12.5)).foregroundStyle(page == p ? Color.dsFg : Color.dsFg2).frame(width: 18)
                            Text(p.rawValue).font(.system(size: 13)).foregroundStyle(page == p ? Color.dsFg : Color.dsFg2)
                            // Nothing to think with yet (design m0): a dot on Models.
                            if p == .models, !engine.faux, !engine.providers.isEmpty, !engine.providers.contains(where: \.isConnected) {
                                Circle().fill(Color.accentColor).frame(width: 6, height: 6)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 8)
                        .frame(height: 29)
                        .background(page == p ? Color.dsAccentSoft : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    }
                }
                Spacer()
            }
            .padding(.top, 14)
            .padding(.horizontal, 8)
            .frame(width: 200)
            .frame(maxHeight: .infinity, alignment: .top)

            // The pane in a content card over the window, as in the main window (docs/design/card-layout).
            ScrollViewReader { scroll in ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    switch page {
                    case .general: GeneralPane(engine: engine)
                    case .conversations: ChatPane(engine: engine)
                    case .models: ModelsPane(engine: engine)
                    case .memory: MemoryPane(engine: engine)
                    case .connectors: ConnectorsPane(engine: engine)
                    case .tools: McpPane(engine: engine)
                    case .skills: SkillsExtensionsPane(engine: engine)
                    case .permissions: PermissionsPane(engine: engine)
                    case .mac: MacPane(engine: engine)
                    case .cloud: CloudPane(engine: engine, scroll: scroll)
                    }
                }
                .id(page)
                .padding(.horizontal, 28)
                .padding(.vertical, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
            } }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentCard()
            .padding([.top, .bottom, .trailing], CardLayout.margin)
        }
        // Taller than it was (560), and resizable: most pages scrolled, General's updates sat below the fold
        // (settings review 2026-12-13 §5). 820×560 stays the least.
        .frame(minWidth: 820, idealWidth: 860, maxWidth: 1200, minHeight: 560, idealHeight: 720, maxHeight: 1600)
        .background(Color.dsSide)
        .toolbar(removing: .title)
        .toolbarBackgroundVisibility(.hidden, for: .windowToolbar)
        // A link from elsewhere (SettingsLink): its page; the page itself takes the target.
        .onChange(of: router.serial, initial: true) { if let p = router.takePage() { page = p } }
        .onChange(of: page, initial: true) { _, p in lastPage = p.rawValue }
    }
}

extension EnvironmentValues {
    /// Rows go between hairlines with no box around them, their text in line with the page's (a project's settings).
    @Entry var flatRows = false
}

/// Rows inside a card list, separated by hairlines.
struct ListCard<Content: View>: View {
    @Environment(\.flatRows) private var flat
    @ViewBuilder var content: Content
    var body: some View {
        if flat {
            // Rows pad 14 for the box they'd be in.
            VStack(spacing: 0) { content }.padding(.horizontal, -14)
        } else {
            VStack(spacing: 0) { content }.settingsRows()
        }
    }
}

// MARK: General

private struct GeneralPane: View {
    let engine: EngineController
    @State private var tick = 0
    private let updater = AppUpdater.shared

    var body: some View {
        SettingsHeader(title: "General", summary: "What Piopio shows, how it looks, and how it reaches you.")
        CardTitle("App")
        ListCard {
            SettingRow(title: "Appearance", subtitle: AppAppearance.current == .system ? "Follows macOS" : "Just for Piopio") {
                NeutralSegmented(selection: Binding(get: { AppAppearance.current }, set: { $0.save(); tick += 1 }),
                                 options: AppAppearance.allCases.map { (value: $0, title: $0.title) })
                    .frame(width: 220)
                    .accessibilityLabel("Appearance")
            }
            SettingRow(title: "Quick Chat", subtitle: "Opens from any app") {
                Picker("", selection: Binding(get: { QuickChatShortcut.current }, set: { value in
                    UserDefaults.standard.set(value.rawValue, forKey: "quickChatShortcut")
                    QuickChatController.shared?.applyShortcut()
                    tick += 1
                })) {
                    ForEach(QuickChatShortcut.allCases) { Text($0.label).tag($0) }
                }
                .labelsHidden()
                .fixedSize()
            }
            ToggleRow(title: "Notifications", subtitle: "When an answer finishes or fails while I'm elsewhere", isOn: Binding(get: { Notifier.enabled }, set: { UserDefaults.standard.set($0, forKey: "notifyAnswers"); tick += 1 }))
            SettingRow(title: "Open files in", subtitle: Editor.installed.isEmpty ? "No supported editor found (Zed, VS Code, Cursor, Xcode, Sublime Text)" : "Build's “Open in” and the file viewer") {
                if !Editor.installed.isEmpty {
                    Picker("", selection: Binding(get: { Editor.preferred?.id ?? "" }, set: { UserDefaults.standard.set($0, forKey: "editor"); tick += 1 })) {
                        ForEach(Editor.installed) { Text($0.name).tag($0.id) }
                    }
                    .labelsHidden()
                    .fixedSize()
                }
            }
            if updater.isConfigured {
                SettingRow(title: "Check for updates automatically", subtitle: "Version \(updater.version)") {
                    AboutButton(title: "What's New").buttonStyle(PillStyle(compact: true))
                    Button("Check Now") { updater.checkForUpdates() }
                        .buttonStyle(PillStyle(compact: true))
                        .disabled(!updater.canCheck)
                    Toggle("", isOn: Binding(get: { updater.checksAutomatically }, set: { updater.checksAutomatically = $0; tick += 1 }))
                        .toggleStyle(.switch).controlSize(.small).labelsHidden()
                }
                ToggleRow(title: "Install updates automatically", subtitle: "Downloads them in the background and installs when you quit Piopio",
                          last: true, isOn: Binding(get: { updater.installsAutomatically }, set: { updater.installsAutomatically = $0; tick += 1 }))
                    .disabled(!updater.checksAutomatically)
            } else {
                SettingRow(title: "Updates", subtitle: "Version \(updater.version) · this build doesn't update itself", last: true) {
                    AboutButton(title: "What's New").buttonStyle(PillStyle(compact: true))
                }
            }
        }
        .id(tick)
        .padding(.bottom, 22)
        // Chosen once in setup, so last, not first (settings review 2026-12-13 §3.4).
        AreasCard(engine: engine) {
            NSApp.keyWindow?.performClose(nil)
            NotificationCenter.default.post(name: .runSetupAgain, object: nil)
        }
        ExperimentalCard(engine: engine).padding(.top, 22)
    }
}

/// What's still changing, off until you turn it on (docs/spec/56 SF43).
private struct ExperimentalCard: View {
    let engine: EngineController
    @State private var confirming = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Experimental")
            ListCard {
                ToggleRow(title: "Factories", subtitle: "A project's changes and issues become pull requests on their own. Still changing: it may stop, or work differently after an update.", last: true,
                          isOn: Binding(get: { engine.factoriesOn }, set: { on in
                              // Nothing to stop: off at once.
                              if on || !engine.factories.contains(where: { $0.state != .draft || $0.working > 0 }) { set(on) } else { confirming = true }
                          }))
                    .disabled(engine.settings == nil)
            }
        }
        .alert("Turn off Factories?", isPresented: $confirming) {
            Button("Turn Off", role: .destructive) { set(false) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its line stops, and so does the job under way. Your factories, their jobs and their pull requests are kept for when you turn it on again.")
        }
    }

    private func set(_ on: Bool) {
        Task { await engine.updateSettings(SettingsPatch(experimental: .init(factories: on))) }
    }
}

// MARK: Permissions

/// What Piopio does without asking you (docs/spec/45 §4.2, SA4): Build's commands, a read-only card that counts what
/// runs on its own wherever it's set, and who else can use Piopio (Outside agents, pushed: its own page until
/// 2026-12-13). Projects aren't listed (2026-12-13, SR1): trust, network, rules and hooks are in
/// each project's own settings, opened from the project.
private struct PermissionsPane: View {
    let engine: EngineController
    @State private var chatServers: [String] = []
    @State private var allowedSites: [String] = []
    @State private var outside: OutsideStatus?
    /// Outside agents' page, pushed over this one.
    @State private var showsOutside = false
    @State private var router = SettingsRouter.shared

    var body: some View {
        Group {
            if showsOutside {
                OutsideAgentsPane(engine: engine) { showsOutside = false }
            } else {
                main
            }
        }
        .onChange(of: router.target, initial: true) {
            if router.take({ $0 == .outsideAgents }) != nil { showsOutside = true }
        }
    }

    private var main: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Permissions", summary: "What Piopio does without asking you, and which other apps can use it. Risky commands always ask.")
            // Build's commands and projects go when Build is hidden (Settings follows Areas, spec 45 SR6).
            if build {
                CardTitle("Build commands")
                ListCard {
                    ToggleRow(title: "Keep commands inside the project", subtitle: "Writing outside the project asks first", isOn: Binding(get: { engine.settings?.build?.sandbox ?? true }, set: { v in
                        Task { await engine.updateSettings(SettingsPatch(build: .init(sandbox: v))) }
                    }))
                    .help("Commands run in macOS's sandbox: they can read and use the network, but only write in the project, temporary folders and package caches. To write elsewhere they ask you first. In a project you haven't trusted, the network is filtered too: package registries, GitHub and the sites you allow. Off, they run with full access.")
                    ToggleRow(title: "Auto review", subtitle: "In Auto-edit, the model runs clearly safe commands instead of asking you", last: true, isOn: Binding(get: { engine.settings?.build?.autoReview ?? false }, set: { v in
                        Task { await engine.updateSettings(SettingsPatch(build: .init(autoReview: v))) }
                    }))
                    .help("Before asking you about a command, the session's own model looks at it and runs the clearly safe ones. It costs a request per command and can be wrong; risky commands still ask.")
                }
                .padding(.bottom, 22)
            }
            runsWithoutAsking
            if build {
                FinePrint("A project's trust, network, always-allowed rules and hooks are in its own settings: Project Settings… on the project in the sidebar.").padding(.top, 12)
            }
            CardTitle("Other apps").padding(.top, 22)
            ListCard {
                SettingsListRow(name: "Outside agents", open: { showsOutside = true }) {
                    MemoryTile(symbol: "arrow.left.arrow.right", color: .gray)
                } subtitle: {
                    Text("Claude Code, Codex, Cursor and others can search and read your conversations")
                } trailing: {
                    Text(outsideLine).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
            }
        }
        .task { if engine.settings == nil { await engine.loadSettings() } }
        .task(id: engine.status) { await load() }
    }

    // MARK: Runs without asking

    private struct Source: Identifiable {
        let id: String
        let name: String
        let symbol: String
        let line: String
        let count: String
        var muted = false
        var open: (() -> Void)?
    }

    private var build: Bool { Areas.shared.contains(.build) }

    private var sources: [Source] {
        var out: [Source] = []
        let edits = engine.projects.filter { $0.approvalMode == .autoEdit }.map(\.name)
        let full = engine.projects.filter { $0.approvalMode == .fullAuto }.map(\.name)
        let review = engine.settings?.build?.autoReview ?? false
        let build = [edits.isEmpty ? nil : "Edits files on its own in \(Self.names(edits))",
                     full.isEmpty ? nil : "runs anything in \(Self.names(full))",
                     review && !edits.isEmpty ? "safe commands after a review" : nil].compactMap { $0 }
        if self.build {
            out.append(Source(id: "build", name: "Build sessions", symbol: "terminal",
                              line: build.isEmpty ? "Every edit and command asks" : build.joined(separator: "; "),
                              count: Self.count(edits.count + full.count, "project"), muted: build.isEmpty))
        }

        let apps = engine.connectors.filter { !$0.accounts.isEmpty }
        let runs = apps.flatMap { app in app.capabilities.filter { $0.permission == .runs }.map { (app, $0) } }
        let appLine = apps.compactMap { app -> String? in
            let labels = app.capabilities.filter { $0.permission == .runs }.map { $0.label.lowercased() }
            return labels.isEmpty ? nil : "\(app.name) \(Self.names(labels))"
        }
        out.append(Source(id: "connectors", name: "Connectors", symbol: "app.connected.to.app.below.fill",
                          line: apps.isEmpty ? "Nothing connected" : appLine.isEmpty ? "Everything asks first" : appLine.joined(separator: "; "),
                          count: Self.count(runs.count, "capability", plural: "capabilities"), muted: runs.isEmpty,
                          open: { openSettings(.connectors, apps.count == 1 ? .connector(apps[0].id) : nil) }))

        out.append(Source(id: "tools", name: "Tools in conversations", symbol: "wrench.and.screwdriver",
                          line: chatServers.isEmpty ? "No MCP server is on in conversations" : "\(Self.names(chatServers)) run there without asking",
                          count: Self.count(chatServers.count, "server"), muted: chatServers.isEmpty,
                          open: { openSettings(.tools, chatServers.count == 1 ? .mcpServer(chatServers[0]) : nil) }))

        out.append(Source(id: "browser", name: "Browser", symbol: "globe",
                          line: allowedSites.isEmpty ? "Asks the first time it clicks or types on a site" : "Clicks and types on \(Self.names(allowedSites))",
                          count: Self.count(allowedSites.count, "site"), muted: allowedSites.isEmpty,
                          open: { openSettings(.tools, .browser) }))
        return out
    }

    private var runsWithoutAsking: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Runs without asking")
            ListCard {
                let list = sources
                ForEach(Array(list.enumerated()), id: \.element.id) { i, source in
                    sourceRow(source)
                    if i < list.count - 1 { RowDivider() }
                }
            }
        }
    }

    @ViewBuilder private func sourceRow(_ source: Source) -> some View {
        // A tile row, as SettingsListRow (34pt tile, 56pt), so the page has two row heights, not three.
        let row = HStack(spacing: 12) {
            SettingsTile(.symbol(source.symbol))
            VStack(alignment: .leading, spacing: 2) {
                Text(source.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text(source.line).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.tail)
            }
            Spacer(minLength: 12)
            Text(source.count).font(.system(size: 12, weight: source.muted ? .regular : .medium)).foregroundStyle(source.muted ? Color.dsFg2 : Color.dsFg)
            if source.open != nil {
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 56)
        .contentShape(Rectangle())
        if let open = source.open {
            Button(action: open) { row }.buttonStyle(HoverRowStyle())
        } else {
            row
        }
    }

    /// "piopio and landing", "a, b and 2 more".
    static func names(_ list: [String]) -> String {
        switch list.count {
        case 0: return ""
        case 1: return list[0]
        case 2: return "\(list[0]) and \(list[1])"
        default: return "\(list[0]), \(list[1]) and \(list.count - 2) more"
        }
    }

    static func count(_ n: Int, _ noun: String, plural: String? = nil) -> String {
        n == 0 ? "None" : "\(n) \(n == 1 ? noun : plural ?? noun + "s")"
    }

    private func load() async {
        if engine.connectors.isEmpty { await engine.loadConnectors() }
        guard let client = engine.client else { return }
        let fallback = engine.settings?.chat.mcp ?? false
        if let list = try? await client.call("mcp.list", McpListParams(), as: McpListResult.self) {
            chatServers = list.servers.filter { $0.enabled && ($0.chat ?? fallback) }.map(\.name)
        }
        if let sites = try? await client.call("browser.sites", Empty(), as: BrowserSitesResult.self) {
            allowedSites = sites.sites.filter { $0.level == .allowed }.map(\.site)
        }
        outside = await engine.outsideStatus()
    }

    /// "Off", "On · no one yet", "On · 2 with access".
    private var outsideLine: String {
        guard let outside else { return "" }
        guard outside.enabled else { return "Off" }
        return outside.grants.isEmpty ? "On · no one yet" : "On · \(outside.grants.count) with access"
    }
}

// MARK: This Mac

/// The engine on this Mac (design handoff g1, docs/spec/45 SA5): its status and actions, keep running when Piopio
/// quits, the command line, and the runtime details.
private struct MacPane: View {
    let engine: EngineController
    @State private var status: EngineStatusResult?
    @State private var details = false
    @State private var cliInstalled = false
    @State private var cliProblem: String?

    private var cliLine: String {
        if let cliProblem { return cliProblem }
        if CommandLineTool.source == nil { return "piopio ask runs a Build prompt from Terminal, scripts and CI. In release builds, which carry it" }
        return cliInstalled ? "piopio is in ~/.local/bin. If Terminal can't find it, add ~/.local/bin to your PATH" : "piopio ask runs a Build prompt from Terminal, scripts and CI, in your settings and sandbox"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "This Mac", summary: "The engine that runs your conversations, Build sessions and agents, and its backup.")
            CardTitle("Engine")
            ListCard {
                HStack(spacing: 12) {
                    SettingsTile(.symbol("cpu"))
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            Text("Local engine").font(.system(size: 13, weight: .semibold))
                            state
                        }
                        Text(line).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                    }
                    Spacer()
                    Button("View logs") { engine.revealLogs() }.buttonStyle(PillStyle(compact: true))
                    Button("Restart") { engine.restart() }.buttonStyle(PillStyle(kind: failed ? .primary : .secondary, compact: true))
                        .disabled(engine.status == .starting)
                }
                .padding(.horizontal, 14).frame(minHeight: 62)
                RowDivider(inset: 14)
                ToggleRow(title: "Keep running when Piopio quits", subtitle: engine.canRunInBackground ? "Scheduled agents keep working while the app is closed" : "Available in release builds, which carry their own engine", isOn: Binding(get: { engine.runsInBackground }, set: { on in
                    Task { await engine.setRunsInBackground(on) }
                }))
                .disabled(!engine.canRunInBackground)
                // Your conversations a stop cut (docs/spec/58 §16): ask first, or go on by themselves. Work nobody watches
                // (side conversations, automations, factories) always goes on.
                SettingRow(title: "After a restart", subtitle: "Conversations that were working when Piopio or the Mac stopped") {
                    Picker("", selection: Binding(get: { engine.settings?.afterRestart ?? .ask }, set: { v in
                        Task { await engine.updateSettings(SettingsPatch(afterRestart: v)) }
                    })) {
                        Text("Ask to continue").tag(AfterRestart.ask)
                        Text("Continue on their own").tag(AfterRestart.`continue`)
                    }
                    .labelsHidden().fixedSize()
                }
                // `piopio ask` from Terminal, scripts and CI (roadmap PAR11): a link to the command the app carries.
                SettingRow(title: "Command line", subtitle: cliLine, subtitleColor: cliProblem == nil ? .dsFg2 : .dsWarn) {
                    if CommandLineTool.source != nil {
                        Button(cliInstalled ? "Remove" : "Install") {
                            do {
                                if cliInstalled { try CommandLineTool.remove() } else { try CommandLineTool.install() }
                                cliProblem = nil
                            } catch { cliProblem = error.localizedDescription }
                            cliInstalled = CommandLineTool.installed
                        }
                        .buttonStyle(PillStyle(compact: true))
                    }
                }
                .onAppear { cliInstalled = CommandLineTool.installed }
                VStack(alignment: .leading, spacing: 8) {
                    Button { withAnimation(.easeOut(duration: 0.15)) { details.toggle() } } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(details ? 90 : 0))
                            Text("Details").font(.system(size: 12))
                        }
                        .foregroundStyle(Color.dsFg2).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if details {
                        fact("Runtime", status?.runtime ?? "…")
                        fact("Version", engine.engineVersion ?? "…")
                        fact("pi", status?.piVersion ?? "…")
                        fact("Running for", status.map { Self.uptime($0.uptimeMs) } ?? "…")
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text("Data").font(.system(size: 12)).foregroundStyle(Color.dsFg3).frame(width: 90, alignment: .leading)
                            Text(dataPath.replacingOccurrences(of: NSHomeDirectory(), with: "~")).font(.system(size: 12, design: .monospaced)).lineLimit(1).truncationMode(.middle)
                            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: dataPath)]) }
                                .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                        }
                        .padding(.leading, 14)
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.bottom, 22)
            // This Mac's copy of Piopio, backed up and restored (was its own page until 2026-12-13, spec 45 SR3).
            BackupCard(engine: engine)
        }
        .task(id: engine.status) {
            status = try? await engine.client?.call("engine.status", Empty(), as: EngineStatusResult.self)
        }
    }

    private var failed: Bool { if case .failed = engine.status { true } else { false } }
    private var dataPath: String { status?.dataPath ?? engine.home.path }

    @ViewBuilder private var state: some View {
        switch engine.status {
        case .ready: StatusText(color: .dsFg3, text: "Running").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        case .starting: HStack(spacing: 5) { ProgressView().controlSize(.mini); Text("Starting…") }.font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        case .failed: StatusText(color: .dsFg, text: "Stopped").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg)
        }
    }

    /// "pi 1.7.0 · 1 session open · 3 chats · 104 MB", or why it stopped.
    private var line: String {
        if case .failed(let message) = engine.status { return "Exited unexpectedly · \(message)" }
        guard let status else { return "…" }
        let chats = engine.threads.count
        let pi = status.piVersion.map { ["pi \($0)"] } ?? []
        return (pi + ["\(status.openSessions) session\(status.openSessions == 1 ? "" : "s") open", "\(chats) chat\(chats == 1 ? "" : "s")", "\(Int(status.memoryMB)) MB"]).joined(separator: " · ")
    }

    static func uptime(_ ms: Double) -> String {
        let minutes = Int(ms / 60_000)
        if minutes < 60 { return "\(max(minutes, 1)) min" }
        if minutes < 60 * 24 { return "\(minutes / 60) h \(minutes % 60) min" }
        return "\(minutes / (60 * 24)) d"
    }

    private func fact(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(label).font(.system(size: 12)).foregroundStyle(Color.dsFg3).frame(width: 90, alignment: .leading)
            Text(value).font(.system(size: 12)).lineLimit(1)
        }
        .padding(.leading, 14)
    }
}

/// `piopio` on your PATH (roadmap PAR11): a link in ~/.local/bin to `Contents/Resources/bin/piopio`, so no admin
/// password is needed and an app update needs no new link. A file there that isn't Piopio's link is left alone.
enum CommandLineTool {
    static var source: URL? {
        guard let url = Bundle.main.resourceURL?.appendingPathComponent("bin/piopio"), FileManager.default.isExecutableFile(atPath: url.path) else { return nil }
        return url
    }
    static var link: URL { FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin/piopio") }
    static var installed: Bool {
        guard let source, let target = try? FileManager.default.destinationOfSymbolicLink(atPath: link.path) else { return false }
        return URL(fileURLWithPath: target).standardizedFileURL == source.standardizedFileURL
    }

    static func install() throws {
        guard let source else { return }
        let fm = FileManager.default
        try fm.createDirectory(at: link.deletingLastPathComponent(), withIntermediateDirectories: true)
        if (try? fm.destinationOfSymbolicLink(atPath: link.path)) != nil { try fm.removeItem(at: link) }
        else if fm.fileExists(atPath: link.path) { throw CocoaError(.fileWriteFileExists, userInfo: [NSLocalizedDescriptionKey: "~/.local/bin/piopio is already there and isn't Piopio's link: move it away first"]) }
        try fm.createSymbolicLink(at: link, withDestinationURL: source)
    }

    static func remove() throws {
        if (try? FileManager.default.destinationOfSymbolicLink(atPath: link.path)) != nil { try FileManager.default.removeItem(at: link) }
    }
}


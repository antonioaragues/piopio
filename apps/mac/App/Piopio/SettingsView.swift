import PiopioKit
import PiopioTranscript
import SwiftUI

/// Settings (docs/spec/45): four groups of pages in the sidebar, each page a column of boxed cards.
struct SettingsView: View {
    let engine: EngineController
    // PIOPIO_DEMO_SETTINGS_SECTION=<page> picks the first page (captures); old page names still work.
    @State private var page: SettingsPage = SettingsPage(demo: ProcessInfo.processInfo.environment["PIOPIO_DEMO_SETTINGS_SECTION"] ?? "") ?? .models
    @State private var router = SettingsRouter.shared

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Array(SettingsPage.groups.enumerated()), id: \.offset) { _, group in
                    if let title = group.title {
                        Text(title).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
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
            ScrollView {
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
                    case .cloud: CloudPane(engine: engine)
                    }
                }
                .id(page)
                .padding(.horizontal, 28)
                .padding(.vertical, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentCard()
            .padding([.top, .bottom, .trailing], CardLayout.margin)
        }
        .frame(width: 820, height: 560)
        .background(Color.dsSide)
        .toolbar(removing: .title)
        .toolbarBackgroundVisibility(.hidden, for: .windowToolbar)
        // A link from elsewhere (SettingsLink): its page; the page itself takes the target.
        .onChange(of: router.serial, initial: true) { if let p = router.page { page = p } }
    }
}

/// Rows inside a card list, separated by hairlines.
struct ListCard<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) { content }
            .settingsRows()
    }
}

// MARK: General

private struct GeneralPane: View {
    let engine: EngineController
    @State private var tick = 0
    private let updater = AppUpdater.shared

    var body: some View {
        SettingsHeader(title: "General", summary: "What Piopio shows, how it looks, and how it reaches you.")
        AreasCard(engine: engine) {
            NSApp.keyWindow?.performClose(nil)
            NotificationCenter.default.post(name: .runSetupAgain, object: nil)
        }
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
                    ToggleRow(title: "Keep commands inside the project", subtitle: "They read and use the network (filtered in a project you haven't trusted), but writing outside the project asks", isOn: Binding(get: { engine.settings?.build?.sandbox ?? true }, set: { v in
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
                    if i < list.count - 1 { RowDivider(inset: 52) }
                }
            }
        }
    }

    @ViewBuilder private func sourceRow(_ source: Source) -> some View {
        let row = HStack(spacing: 12) {
            Image(systemName: source.symbol).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                .frame(width: 26, height: 26).background(Color.dsChip, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(source.name).font(.system(size: 13)).foregroundStyle(Color.dsFg)
                Text(source.line).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.tail)
            }
            Spacer(minLength: 12)
            Text(source.count).font(.system(size: 12.5, weight: source.muted ? .regular : .medium)).foregroundStyle(source.muted ? Color.dsFg3 : Color.dsFg)
            if source.open != nil {
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 52)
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

// MARK: This Mac and Cloud

/// Your cloud (docs/spec/30 §3.3, K1): connect a Worker you deployed (its address and owner token), see whether it
/// answers and which agents run there, and disconnect once none do. Agents go up from their info panel.
private struct CloudCard: View {
    let engine: EngineController
    @State private var connecting = false
    /// The rented server Remove would delete, while its confirmation is up.
    @State private var removing: CloudStatus.Machine?
    @State private var error: String?
    /// What Update just did, so a click that worked doesn't look like one that did nothing.
    @State private var updated: String?
    @State private var busy = false

    var body: some View {
        let cloud = engine.cloud
        VStack(alignment: .leading, spacing: 8) {
            // A setup going on, or one that didn't finish (docs/spec/30 §3.3): its steps, and what to do about it.
            if let operation = engine.cloudOperation, operation.state != .done, !connecting {
                CloudOperationCard(engine: engine, operation: operation)
            }
            ListCard {
                HStack(spacing: 12) {
                    Image(systemName: cloud?.kind == .server ? "server.rack" : "cloud.fill").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg2)
                        .frame(width: 34, height: 34).background(Color.dsChip, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            // Not connected yet it could be either: Connect… offers Cloudflare and your own server.
                            Text(cloud?.connected != true ? "Not connected" : cloud?.kind == .server ? "Your own server" : "Cloudflare").font(.system(size: 13.5, weight: .semibold))
                            if cloud?.connected == true {
                                if cloud?.reachable == true { StatusText(color: .dsFg3, text: "Connected").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                                else { StatusText(color: .dsFg, text: "Can't reach it").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg) }
                            }
                        }
                        Text(line(cloud)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2)
                    }
                    Spacer()
                    if busy { ProgressView().controlSize(.small) }
                    if cloud?.connected == true {
                        // Piopio deployed it: Update puts this version's Worker and your current OpenRouter key there.
                        if cloud?.managed == true {
                            Button("Update") { update() }.buttonStyle(PillStyle(compact: true)).disabled(busy)
                                .help("Upload this version of Piopio's Worker and your current OpenRouter key. Agents up there stay as they are.")
                        } else if cloud?.kind == .server {
                            // A server, however it was set up: this Piopio's server when it runs another version (33 §18),
                            // and this Mac's current model key.
                            Button("Update") { update() }.buttonStyle(PillStyle(compact: true)).disabled(busy)
                                .help("Send your server this version of Piopio's server (it restarts on it) and this Mac's current OpenRouter key. Agents there stay as they are.")
                        } else {
                            Button("Set Up Again…") { connecting = true }.buttonStyle(PillStyle(compact: true)).disabled(busy)
                                .help("Connect with a Cloudflare token, so Piopio can update it and its model key. On the same account, agents up there stay.")
                        }
                        if let machine = cloud?.machine {
                            Button("Remove…") { removing = machine }.buttonStyle(PillStyle(compact: true)).disabled(busy)
                                .help(machine.provider == .ssh ? "Stop the server on \(machine.name) and uninstall it, with its data." : "Delete \(machine.name) at Hetzner, so its bill stops.")
                        }
                        Button("Disconnect") { disconnect() }.buttonStyle(PillStyle(compact: true)).disabled(busy)
                    } else {
                        Button("Connect…") { connecting = true }.buttonStyle(PillStyle(kind: .primary, compact: true))
                    }
                }
                .padding(.horizontal, 14).frame(minHeight: 62)
                if let cloud, cloud.connected {
                    RowDivider(inset: 14)
                    VStack(alignment: .leading, spacing: 6) {
                        // The agent that sent you here, waiting (docs/spec/30 §3.2): one click continues with it.
                        if let id = engine.alwaysOnWaiting, let agent = engine.agents.first(where: { $0.ref.id == id && $0.agent?.location != .cloud }) {
                            HStack(spacing: 8) {
                                Text("\(agent.title) is waiting to go always on.").font(.system(size: 13))
                                Spacer()
                                Button("Continue") { engine.continueAlwaysOn(id) }.buttonStyle(PillStyle(kind: .primary, compact: true))
                            }
                        }
                        if cloud.agents.isEmpty {
                            let here = engine.agents.filter { $0.agent?.location != .cloud && $0.agent?.draft != true && $0.ref.id != engine.alwaysOnWaiting }
                            HStack(spacing: 8) {
                                Text("No agents there yet.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                                Spacer()
                                if !here.isEmpty {
                                    Menu("Choose an Agent") {
                                        ForEach(here, id: \.ref.id) { agent in Button(agent.title) { engine.continueAlwaysOn(agent.ref.id) } }
                                    }
                                    .menuStyle(.button).buttonStyle(PillStyle(compact: true)).fixedSize()
                                    .help("Keep one of your agents always on: its page asks first, and says what would change")
                                }
                            }
                        } else {
                            ForEach(cloud.agents) { agent in
                                HStack(spacing: 8) {
                                    Image(systemName: "cloud").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                                    Text(agent.name).font(.system(size: 13))
                                    Spacer()
                                    Text("Up since \(Self.day(agent.deployedAt))").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                                }
                            }
                        }
                        if let e = cloud.error { Text(e).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
                        // The Mac Bridge (docs/spec/30 §5, K5; 33 §3): agents there use this Mac's Apple apps while it's reachable.
                        if let bridge = cloud.bridge {
                            let there = cloud.kind == .server ? "your server" : "the cloud"
                            Label(bridge == .connected ? "This Mac · reachable from \(there): agents there can use its Apple apps" : bridge == .connecting ? "Reaching \(cloud.kind == .server ? "your server" : "your cloud") from this Mac…" : "This Mac isn't reachable from \(there)",
                                  systemImage: bridge == .connected ? "laptopcomputer" : "laptopcomputer.slash")
                                .font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                        }
                        // Its own certificate, pinned when it paired: what to compare with the one it prints.
                        if let fingerprint = cloud.fingerprint {
                            Text("Certificate \(fingerprint.prefix(23))…").font(.system(size: 11, design: .monospaced)).foregroundStyle(Color.dsFg3).textSelection(.enabled)
                                .help("This Mac trusts only this certificate for your server: \(fingerprint)")
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if cloud.kind != .server {
                        RowDivider(inset: 14)
                        CloudAppsRow(engine: engine).padding(.horizontal, 14).padding(.vertical, 10)
                        // Build sessions on the Worker's build machine (K7) push and open pull requests with its own sign-in.
                        if Areas.shared.contains(.build) {
                            RowDivider(inset: 14)
                            ServerGitHubRow(engine: engine, place: "your build machine", asksOnShow: false).padding(.horizontal, 14).padding(.vertical, 10)
                        }
                    }
                    if cloud.kind == .server {
                        RowDivider(inset: 14)
                        ServerGitHubRow(engine: engine).padding(.horizontal, 14).padding(.vertical, 10)
                        RowDivider(inset: 14)
                        ServerPrivateRow(engine: engine, address: cloud.private?.address).padding(.horizontal, 14).padding(.vertical, 10)
                        RowDivider(inset: 14)
                        ServerBackupRow(engine: engine).padding(.horizontal, 14).padding(.vertical, 10)
                    }
                }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            else if let updated { Label(updated, systemImage: "checkmark").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
        }
        .task(id: engine.status) { await engine.loadCloud() }
        // The Mac Bridge comes and goes on its own (sleep, network): read again while this card shows.
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                if engine.cloud?.connected == true, engine.cloud?.kind != .server { await engine.loadCloud() }
            }
        }
        // PIOPIO_DEMO_CLOUD_CONNECT (captures): the Connect sheet open, on the way it names (CloudConnectSheet.demo).
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_CONNECT"] != nil { connecting = true } }
        .sheet(isPresented: $connecting) { CloudConnectSheet(engine: engine) { connecting = false } }
        .confirmationDialog(removing.map { $0.provider == .ssh ? "Remove the server from \($0.name)?" : "Delete \($0.name)?" } ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button(removing?.provider == .ssh ? "Remove the Server" : "Delete the Server", role: .destructive) { remove() }
            Button("Cancel", role: .cancel) { removing = nil }
        } message: {
            Text(removing?.provider == .ssh
                ? "Piopio stops it there and deletes it with its data; the machine itself stays as it is. This can't be undone. Move agents back to this Mac first."
                : "Piopio deletes it at Hetzner, with everything on it, and its bill stops. This can't be undone. Move agents back to this Mac first.")
        }
    }

    private func line(_ cloud: CloudStatus?) -> String {
        guard let cloud, cloud.connected, let url = cloud.url else { return "Connect your Cloudflare account, or a machine you have: a VPS, a home server, a Mac mini" }
        let host = URL(string: url)?.host ?? url
        if let m = cloud.machine, m.provider == .ssh {
            return [m.name, m.system == .mac ? "macOS" : "Linux, Docker", cloud.version.map { "version \($0)" }].compactMap { $0 }.joined(separator: " · ")
        }
        if let m = cloud.machine {
            return ["Hetzner", m.location, m.serverType, m.monthlyEur.map { String(format: "€%.2f a month", $0) }, cloud.version.map { "version \($0)" }].compactMap { $0 }.joined(separator: " · ")
        }
        return [host, cloud.version.map { "version \($0)" }].compactMap { $0 }.joined(separator: " · ")
    }

    static func day(_ iso: String) -> String {
        guard let date = ISODate.parse(iso) else { return iso }
        return date.formatted(date: .abbreviated, time: .omitted)
    }

    private func update() {
        busy = true
        error = nil
        updated = nil
        Task {
            defer { busy = false }
            do {
                try await engine.updateCloud()
                updated = Self.updatedLine(engine.cloud, at: Date())
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }

    /// "Updated at 20:47: version 0.1.0 of Piopio's Worker and your current OpenRouter key are in your Cloudflare account."
    static func updatedLine(_ cloud: CloudStatus?, at date: Date) -> String {
        let when = "Updated at \(date.formatted(date: .omitted, time: .shortened))"
        let version = cloud?.version.map { "version \($0) of " } ?? "this version of "
        if cloud?.kind == .server {
            return "\(when): your server runs \(version)Piopio's server and has this Mac's current OpenRouter key."
        }
        return "\(when): \(version)Piopio's Worker and your current OpenRouter key are in your Cloudflare account."
    }

    private func remove() {
        removing = nil
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await engine.removeServer() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }

    private func disconnect() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await engine.disconnectCloud() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// Apps for your cloud's agents (docs/spec/30 §4.1, K4): each signed in for the cloud on its own, in the browser as
/// any app; the tokens go to your Worker and nothing is kept on this Mac. Reading runs there; changes ask you first.
private struct CloudAppsRow: View {
    let engine: EngineController
    @State private var apps: [ConnectorsCloudAppsResult.App] = []
    @State private var error: String?

    /// The apps the cloud reaches: MCP servers (Google Calendar's own), not GitHub's token or Outlook's Graph yet.
    private static let offered = ["google-calendar", "gmail", "google-drive", "linear", "notion", "atlassian", "sentry"]
    private var login: ConnectorLogin? { engine.cloudAppLogin }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "square.grid.2x2").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Apps for cloud agents").font(.system(size: 13))
                    Text(apps.isEmpty ? "Connect Google Calendar, Gmail, Notion… for agents up there. Each signs in on its own; nothing is copied from this Mac." : "Reading runs there; changes, sending and deleting ask you first.")
                        .font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                Menu("Connect an App…") {
                    ForEach(engine.connectors.filter { Self.offered.contains($0.id) }) { c in
                        Button(c.name) { Task { await engine.connectForCloud(c) } }
                    }
                }
                .menuStyle(.borderlessButton).fixedSize().disabled(login != nil && login?.finished == false)
            }
            ForEach(apps) { app in
                HStack(spacing: 8) {
                    Text(app.name).font(.system(size: 12.5))
                    Text(app.account).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    Spacer()
                    Text("\(Int(app.tools)) tools").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                    Button("Remove") { Task { do { try await engine.removeCloudApp(app.id); await reload() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription } } }
                        .buttonStyle(PillStyle(compact: true))
                }
                .padding(.leading, 19)
            }
            if let login, !login.finished {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.mini)
                    Text(login.progress ?? "Sign in to \(login.connector.name) in your browser…").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                    Button("Cancel") { Task { await engine.cancelCloudAppLogin() } }.buttonStyle(.plain).font(.system(size: 11.5)).foregroundStyle(Color.accentColor)
                }
                .padding(.leading, 19)
            }
            if let message = login?.error ?? error { Text(message).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
        }
        .task { await reload() }
        .onChange(of: login?.finished) { _, finished in
            guard finished == true, login?.error == nil else { return }
            Task { await reload(); engine.cloudAppLogin = nil }
        }
    }

    private func reload() async {
        do { apps = try await engine.cloudApps(); error = nil } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
    }
}

/// Private only (docs/spec/33 §5): your server on your tailnet (Tailscale), with nothing open to the internet. Piopio
/// checks this Mac reaches it there before it closes the public door, so it can't lock you out.
/// Back up your server to this Mac, and restore it (docs/spec/33 §18): encrypted here with a password the owner picks,
/// which never reaches the server. The server pauses for each, then starts again; a restore keeps it paired.
private struct ServerBackupRow: View {
    let engine: EngineController
    @State private var busy: String?
    @State private var done: String?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "externaldrive").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Backup").font(.system(size: 13))
                    Text("Its agents, conversations and memory, in a file on this Mac locked with a password. It pauses while copied.")
                        .font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if let busy {
                    ProgressView().controlSize(.small)
                    Text(busy).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                Button("Back Up…") { backup() }.buttonStyle(PillStyle(compact: true)).disabled(busy != nil)
                Button("Restore…") { restore() }.buttonStyle(PillStyle(compact: true)).disabled(busy != nil)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            else if let done { Label(done, systemImage: "checkmark").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func backup() {
        let panel = NSSavePanel()
        let stamp = Date().formatted(.iso8601.year().month().day())
        panel.nameFieldStringValue = "Piopio Server \(stamp).piopioserver"
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let target = panel.url else { return }
        guard let password = askBackupPassword("Back up your server?", "Choose a password for it: you'll need it to restore, and nobody can open the backup or recover the password without it. Your server pauses while its data is copied, then starts again.", twice: true) else { return }
        run("Backing up…") {
            let made = try await engine.backupServer(to: target, password: password)
            return "Saved \(ByteCountFormatter.string(fromByteCount: Int64(made.bytes), countStyle: .file)) to \(target.lastPathComponent)."
        }
    }

    private func restore() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.message = "Choose a backup of your server"
        guard panel.runModal() == .OK, let archive = panel.url else { return }
        guard let password = askBackupPassword("Restore your server from this backup?", "Type the password you chose for it. What your server has now is replaced, and kept aside on the server in case you need it. It stays paired with this Mac.", twice: false) else { return }
        run("Restoring…") {
            try await engine.restoreServer(from: archive, password: password)
            return "Restored from \(archive.lastPathComponent)."
        }
    }

    private func run(_ doing: String, _ work: @escaping () async throws -> String) {
        busy = doing
        error = nil
        done = nil
        Task {
            defer { busy = nil }
            do { done = try await work() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

private struct ServerPrivateRow: View {
    let engine: EngineController
    let address: String?
    @State private var asking = false
    @State private var authKey = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: address == nil ? "lock.open" : "lock").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                VStack(alignment: .leading, spacing: 1) {
                    Text(address.map { "Private · on your tailnet at \($0)" } ?? "Private only").font(.system(size: 13))
                    Text(address == nil ? "Reachable only on your tailnet (Tailscale), with nothing open to the internet." : "Only devices on your tailnet reach it. Telegram still works; webhooks and sign-ins from the web don't.")
                        .font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if busy { ProgressView().controlSize(.small) }
                if address != nil {
                    Button("Make Public") { set(false) }.buttonStyle(PillStyle(compact: true)).disabled(busy)
                } else if !asking {
                    Button("Make Private…") { asking = true }.buttonStyle(PillStyle(compact: true))
                }
            }
            if asking && address == nil {
                HStack(spacing: 8) {
                    SecureField("Tailscale auth key, if it isn't on your tailnet yet", text: $authKey).textFieldStyle(.roundedBorder)
                    Button("Cancel") { asking = false; authKey = "" }.buttonStyle(PillStyle(compact: true))
                    Button("Make Private") { set(true) }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(busy)
                }
                Text("This Mac needs Tailscale on, on the same tailnet. A one-off key is best: tailscale.com › Settings › Keys.").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func set(_ on: Bool) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await engine.setCloudPrivate(on, authKey: authKey.isEmpty ? nil : authKey)
                asking = false
                authKey = ""
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// Your server's own GitHub sign-in (docs/spec/33 PS3): Build sessions there fetch, push and open pull requests with
/// it. By device code, as on this Mac; nothing is copied from this Mac's Keychain.
private struct ServerGitHubRow: View {
    let engine: EngineController
    /// Whose sign-in it is: "your server", or a Worker's "your build machine" (K7).
    var place = "your server"
    /// Reads the status when shown. Not for the build machine: asking starts its container, which is billed.
    var asksOnShow = true
    @State private var status: GitHubStatus?
    @State private var copied = false

    private var login: GitHubSignIn? { engine.serverGitHubLogin }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.branch").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                VStack(alignment: .leading, spacing: 1) {
                    Text(status?.connected == true ? "GitHub on \(place): \(status?.login ?? "signed in")" : "GitHub on \(place)").font(.system(size: 13))
                    Text(status?.connected == true ? "Build sessions there push and open pull requests with it." : "Sign it in so Build sessions can continue there.").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                }
                Spacer()
                if status?.connected == true, status?.via == .token {
                    Button("Sign Out") { Task { await engine.signOutServerGitHub(); status = await engine.serverGitHubStatus() } }.buttonStyle(PillStyle(compact: true))
                } else if status?.connected != true, login == nil {
                    Button("Sign In…") { copied = false; Task { await engine.signInServerToGitHub() } }.buttonStyle(PillStyle(compact: true))
                }
            }
            if let login {
                if let failure = login.error {
                    HStack(spacing: 8) {
                        Text(failure).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                        Spacer()
                        Button("Close") { Task { await engine.cancelServerGitHubSignIn() } }.buttonStyle(PillStyle(compact: true))
                    }
                } else if let code = login.code {
                    HStack(spacing: 10) {
                        Text(code).font(.system(size: 18, weight: .semibold, design: .monospaced)).textSelection(.enabled)
                        Spacer()
                        Button("Cancel") { Task { await engine.cancelServerGitHubSignIn() } }.buttonStyle(PillStyle(compact: true))
                        Button(copied ? "Open GitHub" : "Copy Code and Open GitHub") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(code, forType: .string)
                            copied = true
                            if let url = login.verificationURL { NSWorkspace.shared.open(url) }
                        }
                        .buttonStyle(PillStyle(kind: .primary, compact: true))
                    }
                } else {
                    ProgressView().controlSize(.small)
                }
            }
        }
        .task { if asksOnShow { status = await engine.serverGitHubStatus() } }
        .onChange(of: login?.finished) { _, finished in
            guard finished == true, login?.error == nil else { return }
            Task { status = await engine.serverGitHubStatus(); await engine.cancelServerGitHubSignIn() }
        }
    }
}

/// Connect your cloud (docs/spec/30 §3.3): what goes there and what it costs, then one Cloudflare API token. Piopio
/// deploys its Worker to that account, makes the owner token itself and gives it your OpenRouter key. A Worker you
/// deployed by hand still connects by address and owner token, under Advanced.
private struct CloudConnectSheet: View {
    /// Where your cloud is (docs/spec/33 §9): Cloudflare runs it for you; your own server is a machine you choose.
    enum Place: Hashable { case cloudflare, server }

    let engine: EngineController
    let done: () -> Void
    @State private var place: Place = .cloudflare
    /// Your own server: a machine you have (over SSH, the default), one you started with one command, or, last and
    /// optional, one rented at a provider from the app (33 §11 PS5, revised 2026-12-13: no vendor is the default).
    enum Way: Hashable { case rent, ssh, started }
    @State private var way: Way = .ssh
    @State private var sshAddress = ""
    @State private var sshPort = "8443"
    @State private var sshFound: CloudSshCheckResult?
    @State private var installDocker = false
    @State private var hetznerToken = ""
    @State private var rentChoices: CloudRentOptionsResult?
    @State private var serverType: String?
    @State private var location: String?
    @State private var serverAddress = ""
    /// The command for `serverAddress`, made by the engine (the image this Piopio pairs with), or why it can't be.
    @State private var serverCommand: Result<String, EngineError>?
    @State private var pairingCode = ""
    @State private var apiToken = ""
    @State private var accounts: [CloudSetupResult.Account]?
    @State private var account: String?
    @State private var advanced = false
    /// Paste an API token instead of signing in to Cloudflare in the browser (or no sign-in in this copy).
    @State private var pastedToken = false
    /// Waiting for the sign-in in the browser.
    @State private var signingIn = false

    /// Signing in to Cloudflare in the browser is the way (docs/spec/30 §3.3), when this copy can.
    private var bySignIn: Bool { engine.cloudSignInOffered && !pastedToken }
    @State private var url = ""
    @State private var ownerToken = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Connect your cloud").font(.system(size: 15, weight: .semibold))
            Picker("Where", selection: $place) {
                Text("Cloudflare").tag(Place.cloudflare)
                Text("Your own server").tag(Place.server)
            }
            .pickerStyle(.segmented).labelsHidden().onChange(of: place) { _, _ in error = nil }
            if place == .server {
                VStack(alignment: .leading, spacing: 6) {
                    point("checkmark.circle", "Agents you put there answer and run their automations with your Mac off.")
                    point("externaldrive", "It runs on a machine you rent or have: a small VPS, a home server, a Mac mini. Their conversations and memory are kept there.")
                    point("key", "It uses your OpenRouter key, which Piopio gives it when it pairs.")
                }
                Picker("How", selection: $way) {
                    Text("A machine I have").tag(Way.ssh)
                    Text("One I started").tag(Way.started)
                    Text("Rent one at Hetzner").tag(Way.rent)
                }
                .pickerStyle(.radioGroup).horizontalRadioGroupLayout().labelsHidden().onChange(of: way) { _, _ in error = nil }
                switch way {
                case .rent: rent
                case .ssh: overSsh
                case .started: ownServer
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    point("checkmark.circle", "Agents you put there answer and run their automations with your Mac off.")
                    point("tray.full", "It runs in your own Cloudflare account. Their conversations and memory are kept there.")
                    point("key", "Cloud agents use your OpenRouter key, which Piopio gives your cloud.")
                    point("creditcard", "The free plan is enough to try. For daily use, Workers Paid is $5 a month.")
                }
                if advanced { byHand } else if bySignIn { withSignIn } else { withToken }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            // Setting up, step by step (docs/spec/30 §3.3): it goes on in the engine if this sheet closes.
            if busy, let operation = engine.cloudOperation, operation.state == .running {
                CloudOperationSteps(operation: operation)
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                HStack {
                    Text("You can keep using Piopio: Settings › Cloud shows how it goes.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Spacer()
                    Button("Cancel Setup") { Task { try? await engine.cancelCloudOperation() } }
                        .help("Stop here. What it made so far is taken away where it can be (a rented server is deleted).")
                    Button("Continue in Background", action: done).keyboardShortcut(.defaultAction)
                }
            } else {
            HStack {
                if place == .cloudflare {
                    if !advanced, engine.cloudSignInOffered {
                        Button(pastedToken ? "Sign in instead" : "Use an API token") { pastedToken.toggle(); accounts = nil; account = nil; error = nil }
                            .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor).disabled(busy)
                    }
                    Button(advanced ? "Back" : "Advanced: a Worker you deployed") { advanced.toggle(); error = nil }
                        .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                }
                Spacer()
                if busy {
                    ProgressView().controlSize(.small)
                    if place == .server { Text(busyLine).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                    else if signingIn { Text("Waiting for you in your browser…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                    else if !advanced { Text("Setting up your cloud…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                }
                Button("Cancel") {
                    if signingIn { Task { await engine.cancelCloudflareSignIn() } }
                    done()
                }
                .keyboardShortcut(.cancelAction)
                Button(actionTitle, action: connect).keyboardShortcut(.defaultAction).disabled(busy || !ready)
            }
            }
        }
        .padding(20)
        .frame(width: 500)
        .onAppear(perform: demo)
    }

    /// PIOPIO_DEMO_CLOUD_CONNECT=rent|ssh|ssh-mac|ssh-linux|started (captures): your own server, that way, with what a
    /// check of a Mac, or of a Linux machine without Docker, found. It only picks what the sheet shows.
    private func demo() {
        guard DebugAutomation.enabled, let way = ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_CONNECT"] else { return }
        place = .server
        self.way = way.hasPrefix("ssh") ? .ssh : way == "started" ? .started : .rent
        if way == "ssh-mac" {
            sshAddress = "me@mini.local"
            sshFound = CloudSshCheckResult(name: "me@mini.local", system: .mac, arch: "arm64", ready: true, needsDocker: false, notes: ["It runs natively on mini.local as me, with that user's files and permissions.", "It starts when that user is signed in on the Mac: turn on automatic login there to keep it running after a restart."])
        } else if way == "ssh-linux" {
            sshAddress = "root@203.0.113.7"
            sshFound = CloudSshCheckResult(name: "root@203.0.113.7", system: .linux, arch: "x86_64", ready: true, needsDocker: true, notes: ["It runs in Docker on root@203.0.113.7, with its data in the volume “piopio”."])
        }
    }

    /// Continue with Cloudflare (docs/spec/30 §3.3): the browser opens, you sign in (or sign up) and allow Piopio there,
    /// and it comes back here; nothing to copy. Several accounts: pick the one.
    private var withSignIn: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Piopio opens Cloudflare in your browser. Sign in, or sign up (it's free), choose your account and allow Piopio. Nothing to copy or paste.")
                .font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
            if let accounts {
                Picker("Account", selection: $account) {
                    Text("Choose…").tag(String?.none)
                    ForEach(accounts) { a in Text(a.name).tag(Optional(a.id)) }
                }
                .fixedSize()
            }
        }
    }

    /// Step 1: make a token in Cloudflare (a template does it); step 2: paste it. Then pick the account if there are several.
    private var withToken: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("1").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("In Cloudflare, create an API token from the template “Edit Cloudflare Workers”. No account yet? Sign up there first; it's free.")
                        .font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    Button("Open Cloudflare") { NSWorkspace.shared.open(URL(string: "https://dash.cloudflare.com/profile/api-tokens")!) }
                        .buttonStyle(PillStyle(compact: true))
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("2").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Paste it here. Piopio keeps it in your Keychain, to update your cloud later.").font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    SecureField("Cloudflare API token", text: $apiToken).textFieldStyle(.roundedBorder)
                        .onChange(of: apiToken) { _, _ in accounts = nil; account = nil }
                }
            }
            if let accounts {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("3").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                    Picker("Account", selection: $account) {
                        Text("Choose…").tag(String?.none)
                        ForEach(accounts) { a in Text(a.name).tag(Optional(a.id)) }
                    }
                    .fixedSize()
                }
            }
        }
    }

    /// Rent one (docs/spec/33 §4.1): a Hetzner token, then a size and a place (the recommended ones chosen), with prices.
    private var rent: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("1").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("In Hetzner Cloud, open a project's Security › API tokens and create one with Read & Write. No account yet? Sign up there first.")
                        .font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    Button("Open Hetzner") { NSWorkspace.shared.open(URL(string: "https://console.hetzner.cloud/projects")!) }.buttonStyle(PillStyle(compact: true))
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("2").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Paste it here. Piopio keeps it in your Keychain, to delete the server when you remove it.").font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    SecureField("Hetzner API token", text: $hetznerToken).textFieldStyle(.roundedBorder)
                        .onChange(of: hetznerToken) { _, _ in rentChoices = nil }
                }
            }
            if let rentChoices {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("3").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                    VStack(alignment: .leading, spacing: 6) {
                        Picker("Size", selection: $serverType) {
                            ForEach(rentChoices.options) { o in
                                Text("\(o.label) · \(Int(o.cores)) CPU, \(Int(o.memoryGB)) GB\(o.monthlyEur.map { String(format: " · €%.2f a month", $0) } ?? "")").tag(Optional(o.id))
                            }
                        }
                        Picker("Place", selection: $location) {
                            ForEach(rentChoices.locations.filter { l in rentChoices.options.first { $0.id == serverType }?.locations.contains(l.id) ?? true }) { l in Text(l.label).tag(Optional(l.id)) }
                        }
                        Text("It's billed by Hetzner until you remove it here.").font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
                    }
                }
            }
        }
    }

    private var actionTitle: String {
        if place == .cloudflare, !advanced, bySignIn { return accounts == nil ? "Continue with Cloudflare" : "Set Up" }
        guard place == .server else { return "Connect" }
        switch way {
        case .rent: return rentChoices == nil ? "See Sizes" : "Rent"
        case .ssh: return sshFound?.ready == true ? "Install" : "Check"
        case .started: return "Connect"
        }
    }

    private var busyLine: String {
        switch way {
        case .rent: return rentChoices != nil ? "Renting and installing, a few minutes…" : "Reading sizes…"
        case .ssh: return sshFound?.ready == true ? "Installing, a minute or two…" : "Signing in with SSH…"
        case .started: return "Pairing…"
        }
    }

    /// A machine you have (docs/spec/33 §4 path B): its SSH address, then what Piopio found there and will do; Docker
    /// is installed only when you tick it.
    private var overSsh: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("1").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("A Linux machine or a Mac you reach with ssh and a key, as in Terminal: Piopio uses your SSH keys and never asks for a password. On Linux, root or passwordless sudo.")
                        .font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 6) {
                        TextField("user@host, or an alias from your SSH config", text: $sshAddress).textFieldStyle(.roundedBorder)
                            .onChange(of: sshAddress) { _, _ in sshFound = nil; installDocker = false }
                        TextField("Port", text: $sshPort).textFieldStyle(.roundedBorder).frame(width: 64)
                            .help("The port Piopio answers on there. Open it in the machine's firewall.")
                    }
                }
            }
            if let found = sshFound {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("2").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("\(found.name) · \(found.system == .mac ? "macOS" : found.system == .linux ? "Linux" : "unknown system") · \(found.arch)").font(.system(size: 12.5, weight: .medium))
                        if let problem = found.problem {
                            Text(problem).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                        }
                        ForEach(found.notes, id: \.self) { note in point("info.circle", note) }
                        if found.needsDocker {
                            Toggle("Install Docker on \(found.name) first", isOn: $installDocker).toggleStyle(.checkbox).font(.system(size: 12.5))
                        }
                        Text("Port \(sshPort) must be open in its firewall for this Mac to reach it.").font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
                    }
                }
            }
        }
    }

    /// Starting a server by hand (docs/spec/33 §4, path C): its address first, so the command is the one to paste as it
    /// is (this Piopio's image and version, the address in its certificate), then the code it printed.
    private var ownServer: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("1").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("The address this Mac will reach the server at.").font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    TextField("Address, like 203.0.113.7 or piopio.example.com", text: $serverAddress).textFieldStyle(.roundedBorder)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("2").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("On the server, run this command. It prints a pairing code (`docker logs piopio`).").font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    switch serverCommand {
                    case .success(let command):
                        HStack(spacing: 6) {
                            Text(command).font(.system(size: 11, design: .monospaced)).textSelection(.enabled).lineLimit(4)
                                .padding(8).frame(maxWidth: .infinity, alignment: .leading).background(Color.dsChip, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                            Button("Copy") {
                                NSPasteboard.general.clearContents()
                                NSPasteboard.general.setString(command, forType: .string)
                            }
                            .buttonStyle(PillStyle(compact: true))
                        }
                    case .failure(let error):
                        Text(error.message).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                    case nil:
                        Text("Type its address first.").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    }
                }
            }
            .task(id: serverAddress) {
                let address = serverAddress.trimmingCharacters(in: .whitespaces)
                guard !address.isEmpty else { serverCommand = nil; return }
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled else { return }
                do { serverCommand = .success(try await engine.serverCommand(address: address)) } catch {
                    serverCommand = .failure((error as? EngineError) ?? EngineError(code: "INTERNAL", message: error.localizedDescription))
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("3").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("The code it printed. It works once, for 15 minutes; `docker exec piopio piopio-server pair` makes a new one.").font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    TextField("Pairing code, like K7QF-2MXP", text: $pairingCode).textFieldStyle(.roundedBorder)
                }
            }
        }
    }

    private var byHand: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("The address and owner token of a Worker you deployed yourself (packages/cloud, node scripts/deploy.ts). Piopio can't update this one for you.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            TextField("https://piopio-cloud.<you>.workers.dev", text: $url).textFieldStyle(.roundedBorder)
            SecureField("Owner token", text: $ownerToken).textFieldStyle(.roundedBorder)
        }
    }

    private var ready: Bool {
        if place == .server && way == .rent { return !hetznerToken.trimmingCharacters(in: .whitespaces).isEmpty && (rentChoices == nil || (serverType != nil && location != nil)) }
        if place == .server && way == .ssh {
            guard !sshAddress.trimmingCharacters(in: .whitespaces).isEmpty, let port = Int(sshPort), (1...65535).contains(port) else { return false }
            guard let found = sshFound else { return true }
            return found.ready && (!found.needsDocker || installDocker)
        }
        if place == .server { return !serverAddress.trimmingCharacters(in: .whitespaces).isEmpty && !pairingCode.trimmingCharacters(in: .whitespaces).isEmpty }
        if advanced { return !url.trimmingCharacters(in: .whitespaces).isEmpty && !ownerToken.trimmingCharacters(in: .whitespaces).isEmpty }
        if bySignIn { return accounts == nil || account != nil }
        return !apiToken.trimmingCharacters(in: .whitespaces).isEmpty && (accounts == nil || account != nil)
    }

    private func point(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 16)
            Text(text).font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func connect() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                if place == .server && way == .ssh {
                    if let found = sshFound, found.ready {
                        try await engine.sshInstall(address: sshAddress, port: Int(sshPort), installDocker: installDocker)
                        done()
                    } else {
                        sshFound = try await engine.sshCheck(address: sshAddress)
                    }
                } else if place == .server && way == .rent {
                    if rentChoices != nil, let serverType, let location {
                        try await engine.rentServer(apiToken: hetznerToken, serverType: serverType, location: location)
                        done()
                    } else {
                        let choices = try await engine.rentOptions(apiToken: hetznerToken)
                        serverType = choices.recommended?.serverType ?? choices.options.first?.id
                        location = choices.recommended?.location ?? choices.options.first?.locations.first
                        rentChoices = choices
                    }
                } else if place == .server {
                    try await engine.pairServer(url: serverAddress, code: pairingCode)
                    done()
                } else if advanced {
                    try await engine.connectCloud(url: url, token: ownerToken)
                    done()
                } else if bySignIn {
                    // Signed in already (several accounts): the one chosen. Else the browser first.
                    if accounts != nil, let account {
                        _ = try await engine.setupCloud(apiToken: nil, accountId: account)
                        done()
                    } else {
                        signingIn = true
                        let found: [CloudSetupResult.Account]
                        do { found = try await engine.signInCloudflare(); signingIn = false } catch { signingIn = false; throw error }
                        if found.count == 1 {
                            _ = try await engine.setupCloud(apiToken: nil, accountId: found[0].id)
                            done()
                        } else {
                            accounts = found
                        }
                    }
                } else if let several = try await engine.setupCloud(apiToken: apiToken, accountId: account) {
                    accounts = several
                } else {
                    done()
                }
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// Your cloud (docs/spec/30 K1, docs/spec/45 SA5): its own page, which the Server and phones of 33 and 30 join.
private struct CloudPane: View {
    let engine: EngineController
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Cloud", summary: "Agents that keep going with your Mac off. Everything stays in your own accounts.")
            CardTitle("Your cloud")
            CloudCard(engine: engine)
        }
    }
}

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
                    Image(systemName: "cpu").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg2)
                        .frame(width: 34, height: 34).background(Color.dsChip, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            Text("Local engine").font(.system(size: 13.5, weight: .semibold))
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
                            Text("Details").font(.system(size: 12.5))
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
                            Text("Data").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).frame(width: 90, alignment: .leading)
                            Text(dataPath.replacingOccurrences(of: NSHomeDirectory(), with: "~")).font(.system(size: 12, design: .monospaced)).lineLimit(1).truncationMode(.middle)
                            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: dataPath)]) }
                                .buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.accentColor)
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
            Text(label).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).frame(width: 90, alignment: .leading)
            Text(value).font(.system(size: 12.5)).lineLimit(1)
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


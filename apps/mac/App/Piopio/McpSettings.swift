import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// Settings › Tools (docs/spec/45; design handoff p0–p2 and the server page): servers from pi's mcp.json files, shared with
// the pi CLI. Each server is started to show its status and tools; where it's used (Build, chats) is chosen per
// server; tools can be turned off one by one. Servers set up in other apps are offered for import, never imported
// on their own.

/// A configured server and, for project servers, the project whose .pi/mcp.json has it.
struct McpEntry: Identifiable, Hashable {
    let server: McpServerInfo
    let project: ProjectInfo?
    /// One of your server's own (docs/spec/33 PS3, MS3): its calls carry `on: .server`.
    var onServer = false
    var id: String { "\(onServer ? "server" : project?.id ?? "global"):\(server.name)" }
    var on: OnServer? { onServer ? .server : nil }
    var cwd: String? { project?.path }

    var commandLine: String { server.url ?? ([server.command ?? ""] + (server.args ?? [])).joined(separator: " ") }

    /// "Build", "Build + Chat", "Chat", "Off".
    var usedIn: String {
        switch (server.enabled, server.chat == true) {
        case (true, true): "Build + Chat"
        case (true, false): "Build"
        case (false, true): "Chat"
        case (false, false): "Off"
        }
    }
}

/// A well-known server the page offers to add: the Add sheet opens with its name and command filled in.
struct McpPreset: Identifiable, Hashable {
    let name: String
    let command: String
    let line: String
    /// Something to choose before adding (filesystem's folders): Add… opens the sheet. Otherwise Add adds it at once.
    var choose = false
    var id: String { name }

    /// Offered in the Add server sheet (and on an empty Tools page). No browser here: one is built in (review 2026-12-13).
    static let common: [McpPreset] = [
        McpPreset(name: "context7", command: "npx -y @upstash/context7-mcp", line: "Current docs and examples for the libraries you use"),
        McpPreset(name: "filesystem", command: "npx -y @modelcontextprotocol/server-filesystem \(NSHomeDirectory())/Documents", line: "Read and write files in the folders you name", choose: true),
    ]
}

// MARK: - p1 / p0 · Tools page

/// Settings › Tools (docs/spec/45 SA3): what's built in (the browser), then the MCP servers you added, as the
/// conversation's tools panel shows them together.
struct McpPane: View {
    let engine: EngineController
    @State private var entries: [McpEntry] = []
    @State private var waiting: [(project: ProjectInfo, count: Int)] = []
    @State private var statuses: [String: McpProbe] = [:]
    /// Servers just added: highlighted while they start, and a moment after.
    @State private var fresh: Set<String> = []
    @State private var errors: [String] = []
    @State private var found: [McpDetectResult.Found] = []
    @State private var loaded = false
    @State private var detail: String?
    @State private var adding = false
    @State private var addingToServer = false
    @State private var preset: McpPreset?
    @State private var importing: McpDetectResult.Found?
    /// Settings › Tools › In projects: each project's servers, and the projects waiting for trust.
    @State private var inProjects = false
    @State private var browser = false
    @State private var computer = false
    @State private var sites: [BrowserSitesResult.Site] = []
    /// An MCP server a link asked for (SettingsTarget.mcpServer), opened once the list has it.
    @State private var pendingServer: String?
    @State private var router = SettingsRouter.shared
    /// "Cursor/tolaria" per line: servers found in other apps that you hid. Only new ones are offered again.
    @AppStorage("dismissedMcpImports") private var dismissedRaw = ""

    var body: some View {
        Group {
            if browser {
                BrowserSettingsPane(engine: engine) { browser = false; Task { await loadSites() } }
            } else if computer {
                ComputerUseSettingsPane(engine: engine) { computer = false }
            } else if let id = detail, let entry = entries.first(where: { $0.id == id }) {
                McpServerDetail(engine: engine, entry: entry, status: statuses[id], back: { detail = nil }, changed: { Task { await refresh() } }) { refreshed in
                    statuses[id] = refreshed
                }
            } else if inProjects {
                projectsPage
            } else if loaded, entries.isEmpty, waiting.isEmpty {
                empty
            } else {
                page
            }
        }
        .onChange(of: router.target, initial: true) { take() }
        .task {
            await loadSites()
            await refresh()
            openPending()
            let env = ProcessInfo.processInfo.environment
            if env["PIOPIO_DEMO_ADD_MCP"] == "1" { adding = true }
            if let name = env["PIOPIO_DEMO_MCP_DETAIL"] { detail = entries.first { $0.server.name == name }?.id }
            if env["PIOPIO_DEMO_COMPUTER_SETTINGS"] == "1" { computer = true }
            if env["PIOPIO_DEMO_MCP_PROJECTS"] == "1" { inProjects = true }
        }
        .sheet(isPresented: $adding) {
            AddMcpServerView(engine: engine, back: nil, preset: preset, suggestions: McpPreset.common.filter { p in !entries.contains { $0.server.name == p.name } }) {
                adding = false
                Task { await refresh(markingNew: true) }
            }
            .frame(width: 600)
        }
        .sheet(isPresented: $addingToServer) {
            AddMcpServerView(engine: engine, back: nil, preset: nil, onServer: true) {
                addingToServer = false
                Task { await refresh(markingNew: true) }
            }
            .frame(width: 600)
        }
        .sheet(item: $importing) { f in McpImportSheet(engine: engine, found: f) { Task { await refresh() } } }
    }

    /// A link's target, if it's this page's: the browser, or a server (opened once it's listed).
    private func take() {
        guard let target = router.take({ t in
            switch t {
            case .browser, .computerUse, .mcpServer, .addMcpServer: true
            default: false
            }
        }) else { return }
        switch target {
        case .browser: browser = true
        case .computerUse: computer = true
        case .mcpServer(let name):
            pendingServer = name
            openPending()
        case .addMcpServer:
            preset = nil
            adding = true
        default: break
        }
    }

    private func openPending() {
        guard let name = pendingServer, let entry = entries.first(where: { $0.server.name == name }) else { return }
        pendingServer = nil
        browser = false
        inProjects = entry.project != nil
        detail = entry.id
    }

    private func loadSites() async {
        sites = (try? await engine.client?.call("browser.sites", Empty(), as: BrowserSitesResult.self))?.sites ?? []
    }

    /// Built in: the browser in every conversation (its sites and data on its own page).
    private var builtIn: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Built in")
            ListCard {
                SettingsListRow(name: "Browser", open: { browser = true }) {
                    MemoryTile(symbol: "globe", color: .gray)
                } subtitle: {
                    Text("Reads pages freely; asks the first time it clicks or types on a site")
                } trailing: {
                    Text(sitesLine).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                SettingsListRow(name: "Computer use", open: { computer = true }) {
                    MemoryTile(symbol: "macwindow.on.rectangle", color: .gray)
                } subtitle: {
                    Text("Sees and uses apps on this Mac, one at a time, when you allow each")
                } trailing: {
                    EmptyView()
                }
            }
        }
        .padding(.bottom, 22)
    }

    private var sitesLine: String {
        let allowed = sites.filter { $0.level == .allowed }.count, blocked = sites.count - allowed
        if sites.isEmpty { return "No sites yet" }
        return [allowed > 0 ? "\(allowed) allowed" : nil, blocked > 0 ? "\(blocked) blocked" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    // p1
    private var page: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Tools", summary: summary) {
                AddButton(title: "Add server") { add(nil) }
            }
            builtIn
            let global = entries.filter { $0.project == nil && !$0.onServer }
            if !global.isEmpty { group("MCP servers for all projects", global, note: "~/.pi/mcp.json") }
            // A project's own servers: one row, not a card per project (review 2026-12-13 §3.1).
            if !projectsWithServers.isEmpty || !waiting.isEmpty { projectsRow }
            if engine.cloudIsServer { serverGroup }
            foundGroup
            ForEach(errors, id: \.self) { Text($0).font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.bottom, 6) }
            FinePrint("Changes apply to sessions you start or reopen.")
        }
    }

    /// Your server's own MCP servers (MS3): its chats and Build sessions use them; they run there, not here.
    @ViewBuilder private var serverGroup: some View {
        let mine = entries.filter(\.onServer)
        if mine.isEmpty {
            CardTitle("MCP servers on your server")
            ListCard {
                SettingRow(title: "None yet", subtitle: "They run on your server, for the chats and Build sessions there", last: true) {
                    Button("Add…") { addingToServer = true }.buttonStyle(PillStyle(compact: true))
                }
            }
            .padding(.bottom, 22)
        } else {
            group("MCP servers on your server", mine, note: "they run there")
            Button("Add to Your Server…") { addingToServer = true }.buttonStyle(PillStyle(compact: true)).padding(.top, -14).padding(.bottom, 22)
        }
    }

    private var summary: String {
        let tools = statuses.values.reduce(0) { $0 + $1.tools.count }
        return [entries.isEmpty ? nil : "\(entries.count) MCP server\(entries.count == 1 ? "" : "s")", tools > 0 ? "\(tools) tools" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    /// "In projects ›": how many servers, in how many projects, and how many wait for trust.
    private var projectsRow: some View {
        let mine = entries.filter { $0.project != nil }
        let projects = projectsWithServers.count
        let waits = waiting.reduce(0) { $0 + $1.count }
        return VStack(alignment: .leading, spacing: 0) {
            CardTitle("MCP servers in projects")
            ListCard {
                SettingsListRow(name: "In projects", dot: waiting.isEmpty ? nil : .dsAmber, open: { inProjects = true }) {
                    MemoryTile(symbol: "folder", color: .gray)
                } subtitle: {
                    Text(mine.isEmpty ? "None loaded yet: their projects aren't trusted"
                         : "\(mine.count) server\(mine.count == 1 ? "" : "s") in \(projects) project\(projects == 1 ? "" : "s"), for Build sessions there")
                } trailing: {
                    if waits > 0 { Text("\(waits) waiting for trust").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                }
            }
        }
        .padding(.bottom, 18)
    }

    /// Tools › In projects: each project's own servers (.pi/mcp.json), then the projects waiting for trust.
    private var projectsPage: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsBackLink(title: "Tools") { inProjects = false }
            SettingsHeader(title: "MCP servers in projects", summary: "Each project's .pi/mcp.json, for Build sessions in that project. Shared with the pi CLI.")
            ForEach(projectsWithServers, id: \.id) { project in
                group(project.name, entries.filter { $0.project?.id == project.id }, note: "\(project.name)/.pi/mcp.json")
            }
            if !waiting.isEmpty { waitingGroup }
            if projectsWithServers.isEmpty && waiting.isEmpty { FinePrint("No project has servers of its own now.") }
        }
    }

    private var projectsWithServers: [ProjectInfo] {
        var seen = Set<String>()
        return entries.compactMap(\.project).filter { seen.insert($0.id).inserted }
    }

    private func group(_ title: String, _ list: [McpEntry], note: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle(title, detail: note)
            ListCard {
                ForEach(Array(list.enumerated()), id: \.element.id) { i, entry in
                    McpServerRow(entry: entry, status: statuses[entry.id], highlighted: fresh.contains(entry.id)) { detail = entry.id }
                    if i < list.count - 1 { RowDivider() }
                }
            }
        }
        .padding(.bottom, 18)
    }

    /// Servers in projects you haven't trusted: pi doesn't load them until you do.
    private var waitingGroup: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Waiting for trust", detail: "\(waiting.reduce(0) { $0 + $1.count })")
            ListCard {
                ForEach(Array(waiting.enumerated()), id: \.element.project.id) { i, w in
                    HStack(spacing: 12) {
                        InitialTile(name: w.project.name, size: 26)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(w.project.name).font(.system(size: 13, weight: .medium))
                            Text("\(w.count) server\(w.count == 1 ? "" : "s") in .pi/mcp.json, not loaded until you trust the project").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        }
                        Spacer()
                        Button("Trust project…") { trust(w.project) }.buttonStyle(PillStyle(compact: true))
                    }
                    .padding(.horizontal, 14).frame(minHeight: 50)
                    if i < waiting.count - 1 { RowDivider(inset: 52) }
                }
            }
        }
        .padding(.bottom, 18)
    }

    // p0
    private var empty: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Tools", summary: "A browser is built in. MCP servers add more, like a database or your company's APIs. Shared with the pi CLI.") {
                AddButton(title: "Add server") { add(nil) }
            }
            builtIn
            foundGroup
            commonGroup
            ForEach(errors, id: \.self) { Text($0).font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.bottom, 6) }
        }
    }

    private var dismissed: Set<String> { Set(dismissedRaw.split(separator: "\n").map(String.init)) }

    /// What other apps have that you haven't hidden here.
    private var offered: [McpDetectResult.Found] {
        found.compactMap { f in
            var left = f
            left.servers = f.servers.filter { !dismissed.contains("\(f.app)/\($0.name)") }
            return left.servers.isEmpty ? nil : left
        }
    }

    /// Servers set up in other apps, offered for import (never imported on their own). Hide stops offering them;
    /// a server added there later is offered again.
    @ViewBuilder private var foundGroup: some View {
        if !offered.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                CardTitle("Found in other apps")
                VStack(spacing: 8) {
                    ForEach(offered) { f in
                        FoundCard(title: "\(f.servers.count) server\(f.servers.count == 1 ? "" : "s") in \(f.app)", detail: f.servers.map(\.name).joined(separator: ", ")) {
                            Button("Hide") { hide(f) }.buttonStyle(PillStyle(kind: .toolbar, compact: true))
                                .help("Don't offer these again. Servers you add in \(f.app) later still show up.")
                            Button("Review & import") { importing = f }.buttonStyle(PillStyle(compact: true))
                        }
                    }
                }
            }
            .padding(.bottom, 22)
        }
    }

    private func hide(_ f: McpDetectResult.Found) {
        let keys = f.servers.map { "\(f.app)/\($0.name)" }
        withAnimation(.easeOut(duration: 0.2)) { dismissedRaw = (dismissed.union(keys)).sorted().joined(separator: "\n") }
    }

    /// Well-known servers you don't have yet: added in one click, or one click from a filled-in Add sheet.
    @ViewBuilder private var commonGroup: some View {
        let have = Set(entries.map(\.server.name))
        let offered = McpPreset.common.filter { !have.contains($0.name) }
        if !offered.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                CardTitle("Popular servers")
                ListCard {
                    ForEach(Array(offered.enumerated()), id: \.element.id) { i, p in
                        HStack(spacing: 12) {
                            LetterTile(text: LetterTile.initials(p.name), color: .gray)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name).font(.system(size: 13, weight: .semibold))
                                Text(p.line).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                            }
                            Spacer()
                            Button(p.choose ? "Add…" : "Add") { p.choose ? add(p) : addNow(p) }.buttonStyle(PillStyle(compact: true))
                        }
                        .padding(.horizontal, 14).frame(minHeight: 56)
                        if i < offered.count - 1 { RowDivider() }
                    }
                }
            }
            .padding(.bottom, 22)
        }
    }

    private func add(_ p: McpPreset?) {
        preset = p
        adding = true
    }

    /// A popular server as the sheet would add it with nothing changed: for all projects, in Build sessions, not in
    /// conversations (its tools would run there without asking). Its row says when it has started.
    private func addNow(_ p: McpPreset) {
        let words = AddMcpServerView.split(p.command)
        Task {
            var failed: String?
            do {
                _ = try await engine.client?.call("mcp.add", McpAddParams(scope: .global, name: p.name, command: words.first, args: Array(words.dropFirst()), chat: false), as: Empty.self)
            } catch {
                failed = (error as? EngineError)?.message ?? String(describing: error)
            }
            await refresh(markingNew: true)
            // After the refresh, which sets the page's errors from the lists.
            if let failed { errors.append(failed) }
        }
    }

    private func trust(_ project: ProjectInfo) {
        let alert = NSAlert()
        alert.messageText = "Trust \(project.name)?"
        alert.informativeText = "Its .pi folder loads: extensions, MCP servers, prompts and skills. They run with your permissions in Build sessions. Shared with the pi CLI."
        alert.addButton(withTitle: "Trust")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        Task {
            await engine.setTrust(true, for: project)
            await refresh()
        }
    }

    /// Reads every list again and starts the servers with no status yet. `markingNew` highlights the ones that weren't there.
    private func refresh(markingNew: Bool = false) async {
        guard let client = engine.client else { return }
        let before = Set(entries.map(\.id))
        var all: [McpEntry] = []
        var waits: [(ProjectInfo, Int)] = []
        var errs: [String] = []
        if let global = try? await client.call("mcp.list", McpListParams(), as: McpListResult.self) {
            all += global.servers.map { McpEntry(server: $0, project: nil) }
            errs += global.errors
        }
        for project in engine.projects where project.missing != true {
            guard let result = try? await client.call("mcp.list", McpListParams(cwd: project.path), as: McpListResult.self) else { continue }
            let own = result.servers.filter { $0.scope == .project && $0.override != true }
            if project.trust == .trusted { all += own.map { McpEntry(server: $0, project: project) } } else if !own.isEmpty { waits.append((project, own.count)) }
            errs += result.errors.filter { !errs.contains($0) }
        }
        if engine.cloudIsServer, let there = try? await client.call("mcp.list", McpListParams(on: .server), as: McpListResult.self) {
            all += there.servers.filter { $0.scope == .global }.map { McpEntry(server: $0, project: nil, onServer: true) }
        }
        entries = all
        if markingNew { withAnimation(.easeOut(duration: 0.2)) { fresh = Set(all.map(\.id)).subtracting(before) } }
        waiting = waits
        errors = errs
        found = (try? await client.call("mcp.detect", Empty(), as: McpDetectResult.self).found) ?? []
        loaded = true
        // Each server's status, started in parallel (the engine keeps them a while).
        await withTaskGroup(of: (String, McpProbe?).self) { group in
            for entry in all where statuses[entry.id] == nil {
                group.addTask { (entry.id, try? await client.call("mcp.status", McpStatusParams(on: entry.on, scope: entry.server.scope, cwd: entry.cwd, name: entry.server.name), as: McpProbe.self)) }
            }
            for await (id, status) in group { if let status { statuses[id] = status } }
        }
        if markingNew, !fresh.isEmpty {
            try? await Task.sleep(for: .seconds(2))
            withAnimation(.easeOut(duration: 0.6)) { fresh = [] }
        }
    }
}

/// One server (p1): tile, name, status, its command or URL and tool count, where it's used.
private struct McpServerRow: View {
    let entry: McpEntry
    let status: McpProbe?
    var highlighted = false
    let open: () -> Void

    var body: some View {
        SettingsListRow(name: entry.server.name, dot: McpServerRow.dot(status), highlighted: highlighted, open: open) {
            LetterTile(text: LetterTile.initials(entry.server.name), color: InitialTile.color(for: entry.server.name), size: 34)
        } subtitle: {
            if let status, !status.ok {
                Text(status.error ?? "Couldn't start").foregroundStyle(McpServerRow.dot(status) ?? .dsFg2)
            } else {
                HStack(spacing: 0) {
                    Text(entry.commandLine).font(.system(size: 12, design: .monospaced)).truncationMode(.middle)
                    Text([status.map { "\($0.tools.count) tool\($0.tools.count == 1 ? "" : "s")" } ?? "starting…", entry.project != nil ? "trusted project" : nil].compactMap { $0 }.map { " · \($0)" }.joined())
                        .fixedSize()
                    if status == nil { ProgressView().controlSize(.mini).padding(.leading, 5) }
                }
            }
        } trailing: {
            SettingsBadge(entry.usedIn)
        }
    }

    /// Green: started. Amber: wants a sign-in. Red: didn't start. None while starting.
    static func dot(_ status: McpProbe?) -> Color? {
        guard let status else { return nil }
        // Only what needs you gets a dot.
        return status.ok ? nil : .dsAmber
    }
}

// MARK: - Server page

private struct McpServerDetail: View {
    let engine: EngineController
    let entry: McpEntry
    let status: McpProbe?
    let back: () -> Void
    let changed: () -> Void
    let restarted: (McpProbe) -> Void
    @State private var restarting = false
    @State private var showingLog = false
    @State private var removing = false

    private var server: McpServerInfo { entry.server }
    private var hidden: Set<String> { Set(server.hiddenTools ?? []) }

    var body: some View {
        SettingsDetail(back: "Tools", title: server.name, goBack: back, footer: "Sessions stop using its tools when you start or reopen them.", remove: "Remove server…", onRemove: { removing = true }) {
            LetterTile(text: LetterTile.initials(server.name), color: InitialTile.color(for: server.name), size: 48)
        } status: {
            if restarting || status == nil {
                StatusText(color: .dsFg3, text: "Starting…")
            } else if let status, status.ok {
                StatusText(color: .dsFg3, text: "Started · \(status.tools.count) tool\(status.tools.count == 1 ? "" : "s")\(status.ms.map { " · " + Self.seconds($0) } ?? "")")
            } else {
                StatusText(color: McpServerRow.dot(status) ?? .dsFg2, text: status?.error ?? "Couldn't start")
            }
        } actions: {
            if status?.log?.isEmpty == false { Button("View log") { showingLog = true }.buttonStyle(PillStyle(compact: true)) }
            Button("Restart") { restart() }.buttonStyle(PillStyle(compact: true)).disabled(restarting)
        } content: {
            VStack(alignment: .leading, spacing: 0) {
                CardTitle("Connection")
                ListCard {
                    info(server.url != nil ? "URL" : "Command", entry.commandLine, mono: true)
                    info("Environment", server.env?.joined(separator: ", ") ?? "None", mono: server.env != nil)
                    if let description = server.description { info("Description", description) }
                    info("Available to", entry.project.map { "\($0.name) only" } ?? "All projects", last: true)
                }
            }
            VStack(alignment: .leading, spacing: 0) {
                CardTitle("Where it's used")
                ListCard {
                    ToggleRow(title: "Use in Build sessions", subtitle: "Asks as set in Permissions", isOn: Binding(get: { server.enabled }, set: { on in
                        call("mcp.setEnabled", McpSetEnabledParams(on: entry.on, scope: server.scope, cwd: entry.cwd, name: server.name, enabled: on))
                    }))
                    if entry.project == nil {
                        ToggleRow(title: "Use in conversations", subtitle: "Tools run there without asking", subtitleColor: .dsAmber, last: true, isOn: Binding(get: { server.chat == true }, set: { on in
                            call("mcp.setChat", McpSetChatParams(on: entry.on, name: server.name, chat: on))
                        }))
                    } else {
                        ToggleRow(title: "Use in conversations", subtitle: "Project servers are for Build sessions in that project", last: true, isOn: .constant(false)).disabled(true)
                    }
                }
            }
            VStack(alignment: .leading, spacing: 0) {
                CardTitle("Tools", detail: status.map { "\($0.tools.count - $0.tools.filter { hidden.contains($0.name) }.count) of \($0.tools.count) on" })
                ListCard {
                    let tools = status?.tools ?? []
                    if tools.isEmpty {
                        Text(status == nil ? "Starting the server…" : "Its tools show once it starts.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                            .padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                    }
                    ForEach(Array(tools.enumerated()), id: \.element.name) { i, tool in
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(tool.name).font(.system(size: 12.5, design: .monospaced)).foregroundStyle(hidden.contains(tool.name) ? Color.dsFg3 : Color.dsFg)
                                if let d = tool.description { Text(d).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1) }
                            }
                            Spacer()
                            Toggle("", isOn: Binding(get: { !hidden.contains(tool.name) }, set: { on in
                                call("mcp.setTool", McpSetToolParams(on: entry.on, scope: server.scope, cwd: entry.cwd, name: server.name, tool: tool.name, enabled: on))
                            }))
                            .toggleStyle(.switch).controlSize(.mini).labelsHidden()
                        }
                        .padding(.horizontal, 14).frame(minHeight: 44)
                        if i < tools.count - 1 { RowDivider(inset: 14) }
                    }
                }
            }
        }
        .sheet(isPresented: $showingLog) { McpLogSheet(name: server.name, log: status?.log ?? "") }
        .alert("Remove \(server.name)?", isPresented: $removing) {
            Button("Remove", role: .destructive) {
                Task {
                    _ = try? await engine.client?.call("mcp.remove", McpNameParams(on: entry.on, scope: server.scope, cwd: entry.cwd, name: server.name), as: Empty.self)
                    changed()
                    back()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It's removed from \(entry.project == nil ? "~/.pi/agent/mcp.json" : ".pi/mcp.json"), for the pi CLI too.")
        }
    }

    static func seconds(_ ms: Double) -> String { ms < 1000 ? "\(Int(ms)) ms" : String(format: "%.1f s", ms / 1000) }

    private func info(_ label: String, _ value: String, mono: Bool = false, last: Bool = false) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(label).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 110, alignment: .leading)
                Text(value).font(.system(size: 12.5, design: mono ? .monospaced : .default)).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                Spacer()
            }
            .padding(.horizontal, 14).frame(minHeight: 40)
            if !last { RowDivider(inset: 14) }
        }
    }

    private func call<P: Encodable & Sendable>(_ method: String, _ params: P) {
        Task {
            _ = try? await engine.client?.call(method, params, as: Empty.self)
            changed()
        }
    }

    private func restart() {
        restarting = true
        Task {
            if let r = try? await engine.client?.call("mcp.status", McpStatusParams(on: entry.on, scope: server.scope, cwd: entry.cwd, name: server.name, refresh: true), as: McpProbe.self) { restarted(r) }
            restarting = false
        }
    }
}

private struct McpLogSheet: View {
    let name: String
    let log: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(name) · log").font(.system(size: 20, weight: .bold))
            ScrollView {
                Text(log.isEmpty ? "Nothing was written." : log).font(.system(size: 11.5, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(10)
            }
            .frame(height: 320)
            .settingsRows()
            HStack { Spacer(); Button("Done") { dismiss() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction) }
        }
        .padding(22)
        .frame(width: 620)
    }
}

// MARK: - Import from other apps

private struct McpImportSheet: View {
    let engine: EngineController
    let found: McpDetectResult.Found
    let done: () -> Void
    @State private var picked: Set<String> = []
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Import from \(found.app)").font(.system(size: 20, weight: .bold))
                Text("Copied to ~/.pi/agent/mcp.json for every project. Nothing changes in \(found.app).").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            ListCard {
                ForEach(Array(found.servers.enumerated()), id: \.element.id) { i, s in
                    HStack(spacing: 12) {
                        Toggle("", isOn: Binding(get: { picked.contains(s.name) }, set: { if $0 { picked.insert(s.name) } else { picked.remove(s.name) } })).toggleStyle(.checkbox).labelsHidden()
                        LetterTile(text: LetterTile.initials(s.name), color: InitialTile.color(for: s.name), size: 28)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(s.name).font(.system(size: 13, weight: .semibold))
                            Text(s.url ?? ([s.command ?? ""] + (s.args ?? [])).joined(separator: " ")).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.middle)
                        }
                        Spacer()
                        if let env = s.env, !env.isEmpty { Text("\(env.count) env").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                    }
                    .padding(.horizontal, 14).frame(minHeight: 48)
                    if i < found.servers.count - 1 { RowDivider(inset: 54) }
                }
            }
            FinePrint("They're used in Build sessions. Turn each on for chats on its page.")
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            HStack {
                Text(found.path.replacingOccurrences(of: NSHomeDirectory(), with: "~")).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.middle)
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(picked.count == 1 ? "Import 1 server" : "Import \(picked.count) servers") { importPicked() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(picked.isEmpty)
            }
        }
        .padding(22)
        .frame(width: 560)
        .onAppear { picked = Set(found.servers.map(\.name)) }
    }

    private func importPicked() {
        Task {
            do {
                for s in found.servers where picked.contains(s.name) {
                    _ = try await engine.client?.call("mcp.add", McpAddParams(scope: .global, cwd: nil, name: s.name, command: s.command, args: s.args, url: s.url, env: s.env), as: Empty.self)
                }
                done()
                dismiss()
            } catch {
                self.error = (error as? EngineError)?.message ?? error.localizedDescription
            }
        }
    }
}

// MARK: - p2 · Add server

struct AddMcpServerView: View {
    let engine: EngineController
    /// Back to where it was opened from, if that has a back.
    let back: (() -> Void)?
    /// A popular server picked on the page: its name and command start filled in.
    var preset: McpPreset?
    /// Well-known servers you don't have yet: one click fills in the form (they used to be a card on Tools).
    var suggestions: [McpPreset] = []
    /// For your server (MS3): probed and saved there, for all its conversations.
    var onServer = false
    let done: () -> Void
    // Captures: PIOPIO_DEMO_MCP_MODE=command|url|json picks the tab.
    @State private var mode: Mode = Mode.allCases.first { "\($0)" == ProcessInfo.processInfo.environment["PIOPIO_DEMO_MCP_MODE"] } ?? .command
    @State private var name = ""
    // Captures: PIOPIO_DEMO_MCP_COMMAND fills in the command.
    @State private var command = ProcessInfo.processInfo.environment["PIOPIO_DEMO_MCP_COMMAND"] ?? ""
    @State private var url = ""
    @State private var json = ""
    @State private var jsonError: String?
    @State private var oneProject = false
    @State private var projectId = ""
    @State private var env: [HeaderRow] = []
    @State private var showEnv = false
    @State private var build = true
    @State private var chat = false
    @State private var probe: McpProbe?
    @State private var probing = false
    /// The start has taken a couple of seconds: say that adding needn't wait for it.
    @State private var slow = false
    @State private var error: String?

    enum Mode: String, CaseIterable { case command = "Command", url = "URL", json = "Paste JSON" }

    private var target: String { mode == .url ? url : command }
    private var project: ProjectInfo? { oneProject ? engine.projects.first { $0.id == projectId } : nil }
    private var probeKey: String { "\(mode.rawValue)|\(target)|\(env.map { "\($0.name)=\($0.value)" }.joined(separator: ","))" }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let back {
                Button(action: back) { Label("All connectors", systemImage: "chevron.left").font(.system(size: 12)) }
                    .buttonStyle(.plain).foregroundStyle(Color.accentColor).padding(.bottom, 12)
            }
            Text(onServer ? "Add an MCP server to your server" : "Add an MCP server").font(.system(size: 20, weight: .bold))
            Text("Run a command on this Mac, or connect to a URL").font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.top, 2)
            if !suggestions.isEmpty, !onServer {
                HStack(spacing: 6) {
                    Text("Suggested").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    ForEach(suggestions) { p in
                        Button(p.name) { name = p.name; command = p.command; mode = .command }
                            .buttonStyle(PillStyle(compact: true)).help(p.line)
                    }
                }
                .padding(.top, 10)
            }
            NeutralSegmented(selection: $mode, options: Mode.allCases.map { ($0, $0.rawValue) }).fixedSize().padding(.top, 14).padding(.bottom, 12)
            // Paste JSON takes the form's place at the form's size, so the sheet doesn't jump between tabs.
            if mode == .json { form.hidden().overlay(alignment: .topLeading) { jsonForm } } else { form }
            if slow, probing, mode != .json {
                Text("\(npx ? "The first time, npx downloads it, which can take a while." : "Starting it can take a while.") You don't have to wait: add it, and its row in Tools says when it's ready.")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.top, 8) }
            HStack {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Saved to \(project.map { "\($0.name)/.pi/mcp.json" } ?? "~/.pi/agent/mcp.json")")
                    Text("Or in a terminal: pi mcp add").font(.system(size: 11, design: .monospaced))
                }
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                Spacer()
                Button("Cancel", action: done).buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                // Doesn't wait for the start (with npx, the first one downloads the package): the server's row says when it's ready.
                Button(probe?.ok == false ? "Add anyway" : "Add server") { add() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(mode == .json || serverName.isEmpty || target.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(.top, 16)
        }
        .padding(22)
        .background(Color.dsWin)
        .onAppear {
            guard let preset else { return }
            name = preset.name
            command = preset.command
        }
        .task(id: probing) {
            slow = false
            guard probing else { return }
            try? await Task.sleep(for: .seconds(2))
            slow = probing
        }
        .task(id: probeKey) {
            // The server is started a moment after you stop typing.
            probe = nil
            guard mode != .json, !target.trimmingCharacters(in: .whitespaces).isEmpty else { return }
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled else { return }
            await runProbe()
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 0) {
            ListCard {
                row("Name") {
                    TextField(suggestedName.isEmpty ? "playwright" : suggestedName, text: $name).textFieldStyle(.plain).font(.system(size: 13))
                }
                row(mode == .url ? "URL" : "Command", highlight: true) {
                    TextField(mode == .url ? "https://example.com/mcp" : "npx @playwright/mcp@latest", text: mode == .url ? $url : $command)
                        .textFieldStyle(.plain).font(.system(size: 12.5, design: .monospaced))
                        .onSubmit { Task { await runProbe() } }
                    probeStatus
                }
                row("Available to") {
                    if onServer {
                        Text("Your server's conversations").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    } else {
                        NeutralSegmented(selection: $oneProject, options: [(false, "All projects"), (true, "One project…")]).fixedSize()
                    }
                    if oneProject && !onServer {
                        Picker("", selection: $projectId) {
                            Text("Choose…").tag("")
                            ForEach(engine.projects) { Text($0.name).tag($0.id) }
                        }
                        .labelsHidden().fixedSize()
                    }
                    Spacer()
                }
                VStack(alignment: .leading, spacing: 8) {
                    Button { withAnimation(.easeOut(duration: 0.15)) { showEnv.toggle() } } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(showEnv ? 90 : 0))
                            Text("Environment variables\(env.isEmpty ? "" : " (\(env.count))")").font(.system(size: 12))
                            Text("${NAME} reads it from your environment").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        }
                        .foregroundStyle(Color.dsFg2).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if showEnv { envEditor }
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let probe, probe.ok {
                HStack(spacing: 8) {
                    Text("Found \(probe.tools.count) tool\(probe.tools.count == 1 ? "" : "s")").font(.system(size: 13, weight: .semibold))
                    Spacer()
                    Text(toolPreview(probe)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.tail)
                }
                .padding(.top, 14).padding(.bottom, 7)
            } else {
                Text("Where it's used").font(.system(size: 13, weight: .semibold)).padding(.top, 14).padding(.bottom, 7)
            }
            ListCard {
                ToggleRow(title: "Use in Build sessions", subtitle: "Asks as set in Permissions", isOn: $build)
                if oneProject {
                    ToggleRow(title: "Use in conversations", subtitle: "Project servers are for Build sessions in that project", last: true, isOn: .constant(false)).disabled(true)
                } else {
                    ToggleRow(title: "Use in conversations", subtitle: "Tools run there without asking: only for servers you trust", subtitleColor: .dsAmber, last: true, isOn: $chat)
                }
            }
        }
    }

    private var jsonForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextEditor(text: $json)
                .font(.system(size: 12, design: .monospaced))
                .scrollContentBackground(.hidden)
                .padding(8)
                .frame(minHeight: 120, maxHeight: .infinity)
                .settingsRows()
                .overlay(alignment: .topLeading) {
                    if json.isEmpty {
                        Text("{ \"mcpServers\": { \"playwright\": { \"command\": \"npx\", \"args\": [\"@playwright/mcp@latest\"] } } }")
                            .font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.dsFg3).padding(13).allowsHitTesting(false)
                    }
                }
            Text(jsonError ?? "Paste a server from a README or another app's config; it fills in the form.").font(.system(size: 12)).foregroundStyle(jsonError == nil ? Color.dsFg2 : Color.dsFg2)
        }
        .onChange(of: json) { _, text in fill(from: text) }
    }

    @ViewBuilder private var probeStatus: some View {
        if probing {
            HStack(spacing: 5) { ProgressView().controlSize(.mini); Text("Starting…") }.font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize()
        } else if let probe {
            if probe.ok {
                StatusText(color: .dsFg3, text: "Started\(probe.ms.map { " · " + McpServerDetailSeconds.text($0) } ?? "")").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2).fixedSize()
            } else {
                Text(probe.error ?? "Couldn't start").font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2).frame(maxWidth: 220, alignment: .trailing).help(probe.log ?? "")
            }
        }
    }

    private var envEditor: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach($env) { $row in
                HStack(spacing: 6) {
                    TextField("NAME", text: $row.name).textFieldStyle(.roundedBorder).font(.system(size: 12, design: .monospaced)).frame(width: 150)
                    TextField("value or ${NAME}", text: $row.value).textFieldStyle(.roundedBorder).font(.system(size: 12, design: .monospaced))
                    Button { env.removeAll { $0.id == row.id } } label: { Image(systemName: "minus.circle").foregroundStyle(Color.dsFg3) }.buttonStyle(.plain)
                }
            }
            Button { env.append(HeaderRow(name: "", value: "")) } label: { Label("Add variable", systemImage: "plus") }
                .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
            Text("Saved in mcp.json as written, where the pi CLI reads it too. Keep secrets in your shell and use ${NAME}.").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
        }
    }

    private func row<Content: View>(_ label: String, highlight: Bool = false, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(label).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 110, alignment: .leading)
                content()
            }
            .padding(.horizontal, 14).frame(minHeight: 42)
            .background(highlight && probe?.ok == true ? Color.dsAccentSoft.opacity(0.6) : .clear)
            RowDivider(inset: 0)
        }
    }

    /// A command run by npx, which downloads its package the first time.
    private var npx: Bool { mode == .command && Self.split(command).first.map { URL(fileURLWithPath: $0).lastPathComponent } == "npx" }

    /// The name typed, or the one the command suggests (shown as the field's placeholder).
    private var serverName: String {
        let typed = name.trimmingCharacters(in: .whitespaces)
        return typed.isEmpty ? suggestedName : typed
    }

    /// "playwright" from "npx @playwright/mcp@latest" or "https://mcp.linear.app/mcp".
    private var suggestedName: String {
        if mode == .url, let host = URL(string: url)?.host {
            let parts = host.split(separator: ".")
            return String(parts.count >= 2 ? parts[parts.count - 2] : parts.first ?? "")
        }
        let runners: Set<String> = ["npx", "uvx", "uv", "run", "node", "python", "python3", "bunx", "bun", "pnpm", "dlx", "deno", "docker"]
        let words = Self.split(command).filter { !$0.hasPrefix("-") && !runners.contains(URL(fileURLWithPath: $0).lastPathComponent) }
        guard let pkg = words.first else { return "" }
        var base: String
        if pkg.hasPrefix("/") || pkg.hasPrefix("~") || pkg.hasPrefix(".") {
            base = URL(fileURLWithPath: pkg).deletingPathExtension().lastPathComponent
        } else {
            base = pkg.split(separator: "@").first { !$0.isEmpty }.map(String.init) ?? pkg
            let parts = base.split(separator: "/").map(String.init)
            // "@playwright/mcp" → playwright; "@modelcontextprotocol/server-github" → github.
            base = parts.count > 1 && ["mcp", "server", "mcp-server"].contains(parts[1]) ? parts[0] : parts.last ?? base
        }
        for affix in ["mcp-server-", "server-", "mcp-"] where base.hasPrefix(affix) && base.count > affix.count { base.removeFirst(affix.count) }
        for affix in ["-mcp-server", "-server", "-mcp"] where base.hasSuffix(affix) && base.count > affix.count { base.removeLast(affix.count) }
        return base.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
    }

    private func toolPreview(_ p: McpProbe) -> String {
        let names = p.tools.prefix(3).map(\.name).joined(separator: ", ")
        return p.tools.count > 3 ? "\(names) +\(p.tools.count - 3)" : names
    }

    private var envMap: [String: String]? {
        let pairs = env.filter { !$0.name.trimmingCharacters(in: .whitespaces).isEmpty }.map { ($0.name.trimmingCharacters(in: .whitespaces), $0.value) }
        return pairs.isEmpty ? nil : Dictionary(pairs, uniquingKeysWith: { $1 })
    }

    private func runProbe() async {
        guard let client = engine.client else { return }
        probing = true
        defer { probing = false }
        let words = Self.split(command)
        let params = McpProbeParams(on: onServer ? .server : nil, command: mode == .url ? nil : words.first, args: mode == .url ? nil : Array(words.dropFirst()), url: mode == .url ? url.trimmingCharacters(in: .whitespaces) : nil, env: envMap)
        probe = try? await client.call("mcp.probe", params, as: McpProbe.self)
    }

    /// A standard `mcpServers` block, a `{ name: server }` map, or one server: fills the form.
    private func fill(from text: String) {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { jsonError = nil; return }
        guard let data = text.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { jsonError = "That isn't valid JSON yet."; return }
        var serverName: String?
        var spec: [String: Any] = obj
        let map = (obj["mcpServers"] ?? obj["servers"]) as? [String: Any]
        if let map, let first = map.first, let s = first.value as? [String: Any] { serverName = first.key; spec = s }
        else if obj["command"] == nil, obj["url"] == nil, let first = obj.first, let s = first.value as? [String: Any] { serverName = first.key; spec = s }
        guard spec["command"] != nil || spec["url"] != nil || spec["serverUrl"] != nil else { jsonError = "No server found: it needs a “command” or a “url”."; return }
        jsonError = nil
        if let serverName { name = serverName.replacingOccurrences(of: " ", with: "-") }
        if let u = (spec["url"] ?? spec["serverUrl"]) as? String {
            url = u
            mode = .url
        } else if let c = spec["command"] as? String {
            command = ([c] + ((spec["args"] as? [Any])?.map { "\($0)" } ?? [])).map { $0.contains(" ") ? "\"\($0)\"" : $0 }.joined(separator: " ")
            mode = .command
        }
        if let e = spec["env"] as? [String: Any] { env = e.map { HeaderRow(name: $0.key, value: "\($0.value)") }.sorted { $0.name < $1.name }; showEnv = true }
    }

    private func add() {
        let words = Self.split(command)
        let p = onServer ? nil : project
        let params = McpAddParams(on: onServer ? .server : nil, scope: p == nil ? .global : .project, cwd: p?.path, name: serverName,
                                  command: mode == .url ? nil : words.first, args: mode == .url ? nil : Array(words.dropFirst()), url: mode == .url ? url.trimmingCharacters(in: .whitespaces) : nil,
                                  env: envMap, enabled: build ? nil : false, chat: p == nil ? chat : nil)
        Task {
            do {
                _ = try await engine.client?.call("mcp.add", params, as: Empty.self)
                done()
            } catch {
                self.error = (error as? EngineError)?.message ?? String(describing: error)
            }
        }
    }

    /// Splits a command line on spaces, keeping quoted parts together.
    static func split(_ line: String) -> [String] {
        var words: [String] = [], current = "", quote: Character?
        for ch in line.trimmingCharacters(in: .whitespaces) {
            if let q = quote {
                if ch == q { quote = nil } else { current.append(ch) }
            } else if ch == "\"" || ch == "'" {
                quote = ch
            } else if ch == " " {
                if !current.isEmpty { words.append(current); current = "" }
            } else {
                current.append(ch)
            }
        }
        if !current.isEmpty { words.append(current) }
        return words
    }
}

enum McpServerDetailSeconds {
    static func text(_ ms: Double) -> String { ms < 1000 ? "\(Int(ms)) ms" : String(format: "%.1f s", ms / 1000) }
}

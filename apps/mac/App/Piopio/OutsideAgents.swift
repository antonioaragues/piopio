import AppKit
import PiopioKit
import SwiftUI

// Outside agents (docs/spec/41): other agents (Claude Code, Codex, Cursor…) use Piopio through MCP. You approve each
// client here, on a sheet, never on the web page its sign-in opens (§6.1); Settings › Permissions › Outside agents
// turns the server on, shows its address and setup lines, and lists who has access.

/// A client waiting for your answer (EngineController.askOutside): the sheet answers it once.
struct OutsideConsentRequest: Identifiable {
    let id = UUID()
    let params: AppConsentParams
}

extension OutsideAccess {
    var title: String {
        switch self {
        case .readOnly: "Read only"
        case .supervised: "Supervised"
        case .full: "Full"
        }
    }

    var summary: String {
        switch self {
        case .readOnly: "Searches and reads your conversations; changes nothing"
        case .supervised: "Also starts conversations of its own, each capped at Ask: every change asks you here"
        case .full: "Also continues any allowed conversation, up to each project's own permission"
        }
    }
}

/// Shows the first waiting request on a sheet (RootView applies it).
struct OutsideConsentSheets: ViewModifier {
    let engine: EngineController

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { engine.outsideConsents.first }, set: { if $0 == nil, let first = engine.outsideConsents.first { engine.answerOutside(first.id, AppConsentResult(decision: .deny)) } })) { request in
            OutsideConsentSheet(request: request) { engine.answerOutside(request.id, $0) }
        }
    }
}

/// "Claude Code wants to use Piopio": the level, the projects, loose chats and memory it may read.
struct OutsideConsentSheet: View {
    let request: OutsideConsentRequest
    let answer: (AppConsentResult) -> Void
    @State private var access: OutsideAccess = .supervised
    @State private var allProjects = true
    @State private var projects: Set<String> = []
    @State private var loose = false
    @State private var aboutMe = false
    @State private var notes = false
    @State private var agents: Set<String> = []

    /// A sign-in to your server's MCP (41 MS3), asked here through the Mac Bridge.
    private var onServer: Bool { request.params.where == .server }
    /// A sign-in to your Cloudflare cloud's MCP (41 MS3): only its agents run there, so only they are offered.
    private var onWorker: Bool { request.params.where == .worker }

    private var title: String {
        if onWorker { return "\(request.params.client) wants to use your cloud" }
        return onServer ? "\(request.params.client) wants to use your server" : "\(request.params.client) wants to use Piopio"
    }

    private var line: String {
        let back = "Its sign-in returns to \(request.params.redirect). Allow it only if you just connected it."
        if onWorker { return "It signs in to your Piopio cloud on Cloudflare, not this Mac: it may ask the agents you pick and read its own conversations with them. \(back)" }
        if onServer { return "It signs in to your Piopio server, not this Mac: it gets the server's agents and conversations. \(back)" }
        return "\(back) Anything that changes something still asks you here, never it."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 17, weight: .semibold))
                Text(line)
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            if !onWorker { levelAndReach }
            if let offered = request.params.agents, !offered.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Agents it may ask").font(.system(size: 13, weight: .semibold))
                    ForEach(offered) { a in
                        Toggle(a.name, isOn: Binding(get: { agents.contains(a.id) }, set: { if $0 { agents.insert(a.id) } else { agents.remove(a.id) } }))
                    }
                }
            } else if onWorker {
                Text("Your cloud has no agents yet: move one there first, in its Settings.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
            }
            HStack {
                Spacer()
                Button("Don't Allow") { answer(AppConsentResult(decision: .deny)) }
                    .keyboardShortcut(.cancelAction)
                Button("Allow") {
                    answer(AppConsentResult(decision: .allow, scope: onWorker
                        ? OutsideScope(access: access, allProjects: false, projects: [], loose: false, memory: .init(aboutMe: false, notes: false), agents: Array(agents))
                        : OutsideScope(access: access, allProjects: allProjects, projects: allProjects ? [] : Array(projects), loose: loose, memory: .init(aboutMe: aboutMe, notes: notes), agents: Array(agents))))
                }
                .keyboardShortcut(.defaultAction)
                .disabled(onWorker ? agents.isEmpty : !allProjects && projects.isEmpty && !loose)
            }
        }
        .toggleStyle(.checkbox)
        .font(.system(size: 13))
        .padding(22)
        .frame(width: 440)
        .onAppear { access = request.params.requested }
    }

    /// The level, the projects and the memory it may read: not on your cloud, where it only asks agents.
    @ViewBuilder private var levelAndReach: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Access").font(.system(size: 13, weight: .semibold))
            Picker("", selection: $access) {
                ForEach(OutsideAccess.allCases, id: \.self) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented).labelsHidden().frame(width: 300)
            Text(access.summary).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
        }
        VStack(alignment: .leading, spacing: 6) {
            Text("Projects").font(.system(size: 13, weight: .semibold))
            Toggle("All projects", isOn: $allProjects)
            if !allProjects {
                ScrollView {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(request.params.projects) { p in
                            Toggle(p.name, isOn: Binding(get: { projects.contains(p.id) }, set: { if $0 { projects.insert(p.id) } else { projects.remove(p.id) } }))
                        }
                    }
                    .padding(.leading, 18)
                }
                .frame(maxHeight: 120)
            }
            Toggle("Conversations without a project", isOn: $loose)
        }
        VStack(alignment: .leading, spacing: 6) {
            Text("Memory it may read").font(.system(size: 13, weight: .semibold))
            Toggle("About me", isOn: $aboutMe)
            Toggle("Projects' notes (NOTES.md)", isOn: $notes)
        }
    }
}

// MARK: Settings › Permissions › Outside agents

/// The switch (off by default), the address, a setup line per client, and the grants (docs/spec/41 §7). Pushed from
/// Settings › Permissions since 2026-12-13 (docs/spec/45 SR3); `back` returns there.
struct OutsideAgentsPane: View {
    let engine: EngineController
    var back: (() -> Void)?
    @State private var status: OutsideStatus?
    /// Your cloud's (41 MS3), while one is connected: your server's, or your Cloudflare Worker's (agents only).
    @State private var server: OutsideStatus?
    @State private var copied: String?
    @State private var activity: (grant: OutsideGrant, on: OutsidePlace?)?
    @State private var commandInstalled = CommandLineTool.installed

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let back { SettingsBackLink(title: "Permissions", action: back) }
            SettingsHeader(title: "Outside agents", summary: "Claude Code, Codex, Cursor and other apps can use Piopio: search and read your conversations. You approve each one here.")
            ListCard {
                ToggleRow(title: "Let other apps use Piopio", subtitle: subtitle, subtitleColor: status?.problem == nil ? .dsFg2 : .dsRed, last: true, isOn: Binding(get: { status?.enabled ?? false }, set: { on in
                    Task { status = await engine.enableOutside(on) ?? status }
                }))
            }
            .padding(.bottom, 22)
            if let url = status?.url {
                CardTitle("Set up a client")
                ListCard {
                    setup("Claude Code", "claude mcp add --transport http piopio \(url)")
                    setup("Codex", "codex mcp add piopio --url \(url)")
                    // Clients that start a command (41 §6.1): `piopio mcp`, which needs the command on this Mac.
                    if commandInstalled {
                        setup("Claude Desktop, Cursor", #""piopio": { "command": "\#(CommandLineTool.link.path)", "args": ["mcp", "--name", "Claude Desktop"] }"#, last: true)
                    } else {
                        SettingRow(title: "Claude Desktop, Cursor", subtitle: "They start a command: piopio mcp. Install the piopio command first", last: true) {
                            Button("Install") {
                                try? CommandLineTool.install()
                                commandInstalled = CommandLineTool.installed
                            }
                            .buttonStyle(PillStyle(compact: true))
                            .disabled(CommandLineTool.source == nil)
                        }
                    }
                }
                .padding(.bottom, 22)
            }
            CardTitle("Who has access")
            grants(status?.grants ?? [], on: nil)
            if hasCloud { serverSection }
        }
        .task(id: engine.status) { await load() }
        .task(id: engine.outsideConsents.count) { await load() }
        .sheet(item: Binding(get: { activity.map { ActivityTarget(grant: $0.grant, on: $0.on) } }, set: { if $0 == nil { activity = nil } })) { target in
            OutsideActivitySheet(engine: engine, grant: target.grant, on: target.on) { activity = nil }
        }
    }

    private var hasCloud: Bool { engine.cloud?.connected == true }
    /// Your Cloudflare Worker rather than your own server: it serves its agents only (41 §6.2).
    private var onWorker: Bool { engine.cloud?.kind != .server }
    /// "server" or "cloud", in the section's words.
    private var place: String { onWorker ? "cloud" : "server" }

    /// Your server or your Cloudflare cloud (41 MS3): MCP at its address, for apps that can't reach this Mac (ChatGPT,
    /// Claude.ai) and with this Mac off. You approve here; its grants are the cloud's.
    @ViewBuilder private var serverSection: some View {
        CardTitle("On your \(place)").padding(.top, 22)
        ListCard {
            ToggleRow(title: "Let other apps use your \(place)", subtitle: serverSubtitle, subtitleColor: server?.certificate == .pinned ? .dsWarn : .dsFg2, last: server?.url == nil, isOn: Binding(get: { server?.enabled ?? false }, set: { on in
                Task { server = await engine.enableOutside(on, on: .cloud) ?? server }
            }))
            if let url = server?.url {
                setup("ChatGPT, Claude.ai", url)
                setup("Claude Code", "claude mcp add --transport http piopio-\(place) \(url)")
                setup("Codex", "codex mcp add piopio-\(place) --url \(url)", last: true)
            }
        }
        if server?.enabled == true {
            CardTitle("Who has access to your \(place)").padding(.top, 22)
            grants(server?.grants ?? [], on: .cloud, agentsOnly: onWorker)
        }
    }

    private var serverSubtitle: String {
        guard let server else { return "Your \(place) isn't answering" }
        if !server.enabled { return onWorker ? "Off. On, apps ask your cloud's agents even with this Mac off; you approve each one here" : "Off. On, apps reach Piopio there even with this Mac off; you approve each one here" }
        if server.certificate == .pinned { return "Its certificate is its own: Piopio trusts it, other apps don't. Give the server one they trust (your own domain, or a proxy that does TLS) before connecting them" }
        return "At \(server.url ?? "your \(place)"). You approve each app here, while Piopio is open"
    }

    /// `agentsOnly`: your Cloudflare cloud's grants, which ask agents and nothing else: no level, projects or memory to edit.
    @ViewBuilder private func grants(_ grants: [OutsideGrant], on: OutsidePlace?, agentsOnly: Bool = false) -> some View {
        ListCard {
            if !grants.isEmpty {
                ForEach(Array(grants.enumerated()), id: \.element.id) { i, grant in
                    GrantRow(grant: grant, last: i == grants.count - 1, agentsOnly: agentsOnly, change: { scope in
                        Task { _ = await engine.updateOutsideGrant(grant.id, scope, on: on); await load() }
                    }, revoke: {
                        Task { await engine.revokeOutsideGrant(grant.id, on: on); await load() }
                    }, showActivity: { activity = (grant, on) })
                }
            } else {
                SettingRow(title: "No one yet", subtitle: "A client you approve shows here, with its access", last: true) { EmptyView() }
            }
        }
    }

    private var subtitle: String {
        if let problem = status?.problem { return problem }
        if let url = status?.url { return "On this Mac only, at \(url)" }
        return "Off: nothing listens"
    }

    private func load() async {
        status = await engine.outsideStatus()
        server = hasCloud ? await engine.outsideStatus(on: .cloud) : nil
    }

    private func setup(_ client: String, _ line: String, last: Bool = false) -> some View {
        SettingRow(title: client, subtitle: line, last: last) {
            Button(copied == line ? "Copied" : "Copy") {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(line, forType: .string)
                copied = line
            }
            .buttonStyle(PillStyle(compact: true))
        }
    }
}

private struct GrantRow: View {
    let grant: OutsideGrant
    let last: Bool
    var agentsOnly = false
    let change: (OutsideScope) -> Void
    let revoke: () -> Void
    let showActivity: () -> Void

    var body: some View {
        SettingRow(title: grant.client, subtitle: line, subtitleColor: grant.expired ? .dsRed : .dsFg2, last: last) {
            Menu {
                if !agentsOnly { reach }
                Button("Activity…", action: showActivity)
                Button("Revoke", role: .destructive, action: revoke)
            } label: {
                Text(agentsOnly ? "Agents" : grant.scope.access.title).font(.system(size: 12, weight: .medium))
            }
            .menuStyle(.button).buttonStyle(PillStyle(compact: true)).menuIndicator(.hidden).fixedSize()
        }
    }

    /// Its level, loose chats and memory (not for your cloud's grants, which only ask agents).
    @ViewBuilder private var reach: some View {
        ForEach(OutsideAccess.allCases, id: \.self) { level in
            Button {
                var scope = grant.scope
                scope.access = level
                change(scope)
            } label: {
                if level == grant.scope.access { Label(level.title, systemImage: "checkmark") } else { Text(level.title) }
            }
        }
        Divider()
        Toggle("Conversations without a project", isOn: Binding(get: { grant.scope.loose }, set: { v in var s = grant.scope; s.loose = v; change(s) }))
        Toggle("Reads About me", isOn: Binding(get: { grant.scope.memory.aboutMe }, set: { v in var s = grant.scope; s.memory.aboutMe = v; change(s) }))
        Toggle("Reads projects' notes", isOn: Binding(get: { grant.scope.memory.notes }, set: { v in var s = grant.scope; s.memory.notes = v; change(s) }))
        Divider()
    }

    private var line: String {
        if grant.expired { return "Expired: unused for 30 days. Connect it again, or revoke it." }
        if agentsOnly {
            let count = grant.scope.agents?.count ?? 0
            let used = grant.lastUsedAt.flatMap(ISODate.parse).map { "used \($0.formatted(.relative(presentation: .named)))" } ?? "not used yet"
            return "\(count == 1 ? "1 agent" : "\(count) agents") · \(used)"
        }
        let projects = grant.scope.allProjects ? "all projects" : grant.scope.projects.count == 1 ? "1 project" : "\(grant.scope.projects.count) projects"
        let used = grant.lastUsedAt.flatMap(ISODate.parse).map { "used \($0.formatted(.relative(presentation: .named)))" } ?? "not used yet"
        return "\(projects)\(grant.scope.loose ? " and loose chats" : "") · \(used)"
    }
}

// MARK: Conversations an outside agent started (41 §7)

/// "Started by Claude Code · Supervised" above the transcript: you can take over with your own messages at any point.
struct OutsideStartedBar: View {
    let startedBy: SessionSummary.StartedBy

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "arrow.down.left.circle").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            Text("Started by \(startedBy.client) · \(startedBy.access.title)").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
            Spacer()
        }
        .padding(.horizontal, 20).padding(.vertical, 8)
        .background(Color.dsChip.opacity(0.5))
        .help("An outside agent started this conversation through Piopio. Write here to take over; its next message waits behind yours.")
    }
}

/// A grant's last calls (41 §7): tool, when, which conversation.
private struct ActivityTarget: Identifiable {
    let grant: OutsideGrant
    let on: OutsidePlace?
    var id: String { grant.id }
}

private struct OutsideActivitySheet: View {
    let engine: EngineController
    let grant: OutsideGrant
    var on: OutsidePlace?
    let close: () -> Void
    @State private var calls: [OutsideCall]?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(grant.client) · Activity").font(.system(size: 15, weight: .semibold))
            if let calls, !calls.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(calls.enumerated()), id: \.offset) { _, call in
                            HStack(spacing: 8) {
                                Text(call.tool).font(.system(size: 12.5, design: .monospaced)).foregroundStyle(call.error == true ? Color.dsRed : Color.dsFg)
                                if let id = call.conversation {
                                    Button("Open") { openConversation(engine, id); close() }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                                }
                                Spacer()
                                Text(ISODate.parse(call.at).map { $0.formatted(.relative(presentation: .named)) } ?? "").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                            }
                        }
                    }
                }
                .frame(maxHeight: 320)
            } else {
                Text(calls == nil ? "Loading…" : "No calls in the last 30 days.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
            }
            HStack { Spacer(); Button("Done", action: close).keyboardShortcut(.defaultAction) }
        }
        .padding(20)
        .frame(width: 420)
        .task { calls = await engine.outsideActivity(grant.id, on: on) }
    }
}

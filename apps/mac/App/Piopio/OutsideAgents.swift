import AppKit
import PiopioKit
import SwiftUI

// Outside agents (docs/spec/41): other agents (Claude Code, Codex, Cursor…) use Piopio through MCP. You approve each
// client here, on a sheet, never on the web page its sign-in opens (§6.1); Settings › Outside agents turns the server
// on, shows its address and setup lines, and lists who has access.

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

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(request.params.client) wants to use Piopio").font(.system(size: 17, weight: .semibold))
                Text("Its sign-in returns to \(request.params.redirect). Allow it only if you just connected it. Anything that changes something still asks you here, never it.")
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Access").font(.system(size: 13, weight: .semibold))
                Picker("", selection: $access) {
                    ForEach(OutsideAccess.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented).labelsHidden().frame(width: 300)
                Text(access.summary).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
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
            HStack {
                Spacer()
                Button("Don't Allow") { answer(AppConsentResult(decision: .deny)) }
                    .keyboardShortcut(.cancelAction)
                Button("Allow") {
                    answer(AppConsentResult(decision: .allow, scope: OutsideScope(access: access, allProjects: allProjects, projects: allProjects ? [] : Array(projects), loose: loose, memory: .init(aboutMe: aboutMe, notes: notes))))
                }
                .keyboardShortcut(.defaultAction)
                .disabled(!allProjects && projects.isEmpty && !loose)
            }
        }
        .toggleStyle(.checkbox)
        .font(.system(size: 13))
        .padding(22)
        .frame(width: 440)
        .onAppear { access = request.params.requested }
    }
}

// MARK: Settings › Outside agents

/// The switch (off by default), the address, a setup line per client, and the grants (docs/spec/41 §7).
struct OutsideAgentsPane: View {
    let engine: EngineController
    @State private var status: OutsideStatus?
    @State private var copied: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Outside agents", summary: "Claude Code, Codex, Cursor and other apps can use Piopio: search and read your conversations. You approve each one here.")
            ListCard {
                ToggleRow(title: "Let other apps use Piopio", subtitle: subtitle, subtitleColor: status?.problem == nil ? .dsFg3 : .dsRed, last: true, isOn: Binding(get: { status?.enabled ?? false }, set: { on in
                    Task { status = await engine.enableOutside(on) ?? status }
                }))
            }
            .padding(.bottom, 22)
            if let url = status?.url {
                CardTitle("Set up a client")
                ListCard {
                    setup("Claude Code", "claude mcp add --transport http piopio \(url)")
                    setup("Codex", "codex mcp add piopio --url \(url)", last: true)
                }
                .padding(.bottom, 22)
            }
            CardTitle("Who has access")
            ListCard {
                if let grants = status?.grants, !grants.isEmpty {
                    ForEach(Array(grants.enumerated()), id: \.element.id) { i, grant in
                        GrantRow(grant: grant, last: i == grants.count - 1, change: { scope in
                            Task { _ = await engine.updateOutsideGrant(grant.id, scope); await load() }
                        }, revoke: {
                            Task { await engine.revokeOutsideGrant(grant.id); await load() }
                        })
                    }
                } else {
                    SettingRow(title: "No one yet", subtitle: "A client you approve shows here, with its access", last: true) { EmptyView() }
                }
            }
        }
        .task(id: engine.status) { await load() }
        .task(id: engine.outsideConsents.count) { await load() }
    }

    private var subtitle: String {
        if let problem = status?.problem { return problem }
        if let url = status?.url { return "On this Mac only, at \(url)" }
        return "Off: nothing listens"
    }

    private func load() async {
        status = await engine.outsideStatus()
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
    let change: (OutsideScope) -> Void
    let revoke: () -> Void

    var body: some View {
        SettingRow(title: grant.client, subtitle: line, subtitleColor: grant.expired ? .dsRed : .dsFg3, last: last) {
            Menu {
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
                Button("Revoke", role: .destructive, action: revoke)
            } label: {
                Text(grant.scope.access.title).font(.system(size: 12, weight: .medium))
            }
            .menuStyle(.button).buttonStyle(PillStyle(compact: true)).menuIndicator(.hidden).fixedSize()
        }
    }

    private var line: String {
        if grant.expired { return "Expired: unused for 30 days. Connect it again, or revoke it." }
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
            Text("Started by \(startedBy.client) · \(startedBy.access.title)").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
            Spacer()
        }
        .padding(.horizontal, 20).padding(.vertical, 8)
        .background(Color.dsChip.opacity(0.5))
        .help("An outside agent started this conversation through Piopio. Write here to take over; its next message waits behind yours.")
    }
}

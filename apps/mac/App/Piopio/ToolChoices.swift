import PiopioKit
import SwiftUI

/// Connectors and MCP servers a conversation can turn off for itself (docs/design/session-panel, step 3). Settings
/// decides what's on; here each one that's on can be switched off for this conversation only. Those off in Settings
/// are listed, greyed out, with why.
struct ToolChoice: Identifiable, Hashable {
    enum Group { case app, mcp }
    /// "connector:<id>" or "mcp:<server>", as the engine's `toolsOff` list names them.
    let id: String
    let group: Group
    let title: String
    /// It's on in Settings for this kind of conversation, so it can be switched here.
    let available: Bool
    /// Why it's greyed out.
    let note: String?
    /// Its sign-in ended, for some or all of its accounts.
    var signedOut: SignedOut? = nil

    struct SignedOut: Hashable {
        /// The accounts to sign in to again, as Settings names them.
        let accounts: [String]
        /// How many accounts the app has.
        let of: Int
        /// None of its accounts works, so the app doesn't.
        var all: Bool { accounts.count == of }
        /// "Signed out", "1 of 2 signed out".
        var line: String { all ? "Signed out" : "\(accounts.count) of \(of) signed out" }
    }

    /// The connector's id, for an app.
    var connector: String? { group == .app ? String(id.dropFirst("connector:".count)) : nil }
}

@MainActor enum ToolChoices {
    /// Which kinds a conversation has: connectors in chats and Build sessions; MCP in chats and Build.
    static func supports(_ ref: ContainerRef) -> (apps: Bool, mcp: Bool) {
        switch ref.kind {
        case .thread: (true, true)
        case .build: (true, true)
        case .agent: (false, false)
        }
    }

    /// The choices for a conversation, from the connected apps and the MCP servers (`mcp.list` for its folder).
    static func compute(engine: EngineController, ref: ContainerRef, servers: [McpServerInfo]) -> [ToolChoice] {
        if let demo { return demo }
        let kinds = supports(ref)
        var out: [ToolChoice] = []
        if kinds.apps {
            for app in engine.connectors where !app.accounts.isEmpty {
                let ended = app.accounts.filter { $0.problem != nil }.map(\.label)
                out.append(ToolChoice(id: "connector:\(app.id)", group: .app, title: app.name, available: app.chats,
                                      note: app.chats ? nil : "Off for conversations in Settings",
                                      signedOut: ended.isEmpty ? nil : .init(accounts: ended, of: app.accounts.count)))
            }
        }
        if kinds.mcp {
            let build = ref.kind == .build
            let chatOn = engine.settings?.chat.mcp ?? false
            var seen = Set<String>()
            // A project entry that only overrides a global one wins; one row per name.
            for server in servers.sorted(by: { ($0.scope == .project ? 0 : 1) < ($1.scope == .project ? 0 : 1) }) where !seen.contains(server.name) {
                if !build && server.scope == .project { continue }
                seen.insert(server.name)
                let available = build ? server.enabled : (chatOn && server.enabled && server.chat == true)
                out.append(ToolChoice(id: "mcp:\(server.name)", group: .mcp, title: server.name, available: available,
                                      note: available ? nil : build ? "Off in Settings" : "Off for chats in Settings"))
            }
        }
        return out
    }

    /// PIOPIO_DEMO_TOOLS=0|1|2: made-up apps, with that many signed out, for captures.
    private static let demo: [ToolChoice]? = ProcessInfo.processInfo.environment["PIOPIO_DEMO_TOOLS"].flatMap(Int.init).map { ended in
        [ToolChoice(id: "connector:gmail", group: .app, title: "Gmail", available: true, note: nil,
                    signedOut: ended > 0 ? .init(accounts: ["me@example.com"], of: 1) : nil),
         ToolChoice(id: "connector:google-calendar", group: .app, title: "Google Calendar", available: true, note: nil),
         ToolChoice(id: "connector:outlook", group: .app, title: "Outlook", available: true, note: nil,
                    signedOut: ended > 1 ? .init(accounts: ["work@example.com"], of: 2) : nil)]
    }

    static func load(engine: EngineController, cwd: String?) async -> [McpServerInfo] {
        if engine.connectors.isEmpty { await engine.loadConnectors() }
        return (try? await engine.client?.call("mcp.list", McpListParams(cwd: cwd), as: McpListResult.self).servers) ?? []
    }
}

/// One app or server with its switch for this conversation (the Tools block in Build and chats). An app whose sign-in
/// ended says so on its one line, and Sign In takes the switch's place until it works again.
struct ToolChoiceRow: View {
    let engine: EngineController
    let choice: ToolChoice
    let off: Set<String>
    let thread: ThreadModel

    private var on: Bool { choice.available && !off.contains(choice.id) }

    var body: some View {
        HStack(spacing: 9) {
            Image(systemName: choice.connector.map(ConnectorTile.symbol) ?? "server.rack")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 18)
            Text(choice.title).font(.system(size: 13)).foregroundStyle(choice.available ? Color.dsFg : Color.dsFg3).lineLimit(1)
                .layoutPriority(1)
            // Off for this conversation, its sign-in doesn't matter here.
            if on, let ended = choice.signedOut { signIn(ended) } else { toggle }
        }
        .frame(height: 30)
    }

    @ViewBuilder private var toggle: some View {
        Spacer(minLength: 4)
        Toggle("", isOn: Binding(get: { on }, set: { set($0) }))
            .toggleStyle(.switch).controlSize(.mini).labelsHidden()
            .disabled(!choice.available)
            .accessibilityLabel("\(choice.title) in this conversation")
    }

    @ViewBuilder private func signIn(_ ended: ToolChoice.SignedOut) -> some View {
        let login = engine.connectorLogin.flatMap { $0.connector.id == choice.connector ? $0 : nil }
        let waiting = login?.finished == false
        Text(waiting ? "Finish in browser…" : login?.error != nil ? "Didn't sign in" : ended.line)
            .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
            .help(login?.error ?? "Sign in again: \(ListFormatter.localizedString(byJoining: ended.accounts))")
        Spacer(minLength: 4)
        Button(waiting ? "Cancel" : "Sign In") {
            Task {
                // Another app's sign-in may still be open; starting this one ends it.
                await engine.cancelConnectorLogin()
                if !waiting { await start() }
            }
        }
        .buttonStyle(PillStyle(kind: .outline, compact: true))
        .accessibilityLabel(waiting ? "Cancel signing in to \(choice.title)" : "Sign in to \(choice.title)")
        .contextMenu { Button("Turn Off in This Conversation") { set(false) } }
    }

    private func start() async {
        // GitHub's isn't a browser sign-in of its own: Settings has its ways.
        if choice.connector == "github" { return openSettings(.connectors, .gitHub) }
        guard let connector = engine.connectors.first(where: { $0.id == choice.connector }) else { return }
        await engine.connect(connector, inline: true)
    }

    private func set(_ on: Bool) {
        var next = off
        if on { next.remove(choice.id) } else { next.insert(choice.id) }
        Task { await thread.setToolsOff(next.sorted()) }
    }
}

/// Connect an app…, beside a conversation (docs/design/connectors, FromChat): the apps not connected yet, each with
/// Connect, the same sign-in as Settings › Connectors with the safe defaults. The row follows it; the rest of an app's
/// setup (permissions, MCP servers) stays a link away in Settings.
struct ConnectAppPicker: View {
    let engine: EngineController
    /// The sign-in this picker's block started, while it's open.
    let login: ConnectorLogin?
    let connect: (ConnectorInfo) -> Void
    let cancel: () -> Void
    /// GitHub connects with its sign-in for Build: without one, its page in Settings has the ways to sign in.
    @State private var gitHub: GitHubStatus?

    var body: some View {
        let apps = engine.connectors.filter { $0.accounts.isEmpty }
        VStack(alignment: .leading, spacing: 0) {
            Text("Connect an app").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                .padding(.horizontal, 6).padding(.bottom, 4)
            if apps.isEmpty {
                Text("Every app is connected.").font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(6)
            }
            ForEach(apps) { row($0) }
            Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.top, 6)
            VStack(alignment: .leading, spacing: 3) {
                Text("Reading runs on its own; changes ask you first.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    .fixedSize(horizontal: false, vertical: true)
                SummaryLink("More in Settings…") { openSettings(.connectors) }
            }
            .padding(.horizontal, 6).padding(.top, 8)
        }
        .padding(10)
        .frame(width: 320)
        .task { gitHub = await engine.gitHubStatus() }
    }

    private func row(_ c: ConnectorInfo) -> some View {
        let mine = login?.connector.id == c.id ? login : nil
        let waiting = mine.map { !$0.finished } ?? false
        let failed = mine?.finished == true ? mine?.error : nil
        return HStack(spacing: 9) {
            Image(systemName: ConnectorTile.symbol(c.id)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(c.name).font(.system(size: 13))
                Group {
                    if let failed { Text(failed).foregroundStyle(Color.dsAmber).help(failed) }
                    else if waiting { Text(mine?.progress ?? "Finish signing in in your browser") }
                    else { Text(ConnectorCatalog.tagline(c.id)) }
                }
                .font(.system(size: 11.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            Spacer(minLength: 8)
            if waiting {
                ProgressView().controlSize(.small)
                Button("Cancel", action: cancel).buttonStyle(PillStyle(compact: true))
            } else if c.id == "github", gitHub?.connected != true {
                Button("Sign In…") { openSettings(.connectors, .gitHub) }.buttonStyle(PillStyle(compact: true))
                    .help("GitHub connects with your sign-in: Settings has the ways to sign in")
            } else if !c.ready {
                Button("Settings…") { openSettings(.connectors) }.buttonStyle(PillStyle(compact: true))
                    .help("Sign-in for \(c.name) isn't available in this build yet")
            } else {
                Button(failed != nil ? "Try Again" : "Connect") { connect(c) }.buttonStyle(PillStyle(compact: true))
                    .accessibilityLabel("Connect \(c.name)")
            }
        }
        .padding(.horizontal, 6).frame(minHeight: 38)
    }
}

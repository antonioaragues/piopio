import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// Settings › Connectors (docs/spec/12-connectors, docs/design/connectors): connect an app once and any chat, Build
// session or agent can use it. One page: the accounts connected, each opening its page (what it may do, its
// calendars), then every app not connected yet, each with a Connect that signs in with the safe defaults.

/// Signing in to an app: the browser opens; this follows until done or failed.
@MainActor @Observable final class ConnectorLogin {
    let connector: ConnectorInfo
    /// Started where the progress shows (a Connectors row, a connect step), not in the sign-in sheet.
    let inline: Bool
    var loginId: String?
    var url: URL?
    var progress: String?
    var finished = false
    var error: String?

    init(connector: ConnectorInfo, inline: Bool = false) { self.connector = connector; self.inline = inline }

    func apply(_ event: ProviderAuthEvent) {
        switch event {
        case .authUrl(let address, _):
            url = URL(string: address)
            // Captures sign in to a fake server without a browser (PIOPIO_DEMO_CONNECT_APPS).
            if let url, ProcessInfo.processInfo.environment["PIOPIO_DEMO_CONNECT_APPS"] != nil { URLSession.shared.dataTask(with: url).resume() }
            else if let url { NSWorkspace.shared.open(url) }
        case .progress(let message): progress = message
        case .done: finished = true; error = nil
        case .failed(let message): finished = true; error = message.isEmpty ? "Couldn't connect." : message
        default: break
        }
    }
}

// MARK: - c1 · Connectors page

struct ConnectorsPane: View {
    let engine: EngineController
    @State private var detail: String?
    /// GitHub (docs/spec/45 SA2): a row here, with its own page.
    @State private var gitHub: GitHubStatus?
    @State private var showGitHub = false
    /// A connector a link asked for (SettingsTarget.connector), opened once its accounts are loaded.
    @State private var pendingConnector: String?
    @State private var router = SettingsRouter.shared
    /// The sign-in a row's Connect started: that row follows it.
    @State private var connecting: ConnectorLogin?
    /// The accounts there were when it started, to tell which one it added.
    @State private var before: Set<String> = []
    /// The account just connected: its row says what it may do, and offers the next Google app.
    @State private var justConnected: String?
    /// Developer setup: an OAuth client of your own, for an app this build can't sign in to.
    @State private var settingUp: ConnectorInfo?

    private var accounts: [(connector: ConnectorInfo, account: ConnectorInfo.Account)] {
        engine.connectors.flatMap { c in c.accounts.map { (c, $0) } }
    }

    /// Every account but GitHub's: GitHub is one row (its sign-in and its tools), opening one page (review 2026-12-13 §3.3).
    private var otherAccounts: [(connector: ConnectorInfo, account: ConnectorInfo.Account)] {
        accounts.filter { $0.connector.id != "github" }
    }

    /// Apps with no account yet, each with its own Connect. GitHub has its own row.
    private var available: [ConnectorInfo] { engine.connectors.filter { $0.id != "github" && $0.accounts.isEmpty } }

    private var gitHubConnector: ConnectorInfo? { engine.connectors.first { $0.id == "github" } }
    /// GitHub's tools in conversations and agents: its connector's account, which uses the same sign-in.
    private var gitHubTools: (connector: ConnectorInfo, account: ConnectorInfo.Account)? { accounts.first { $0.connector.id == "github" } }
    /// GitHub is connected once its tools are: signed in for Build alone, it's still available.
    private var connectedCount: Int { otherAccounts.count + (gitHubTools != nil ? 1 : 0) }

    var body: some View {
        Group {
            if showGitHub {
                GitHubPane(engine: engine, back: { showGitHub = false; Task { gitHub = await engine.gitHubStatus() } },
                           connectTools: { if let c = gitHubConnector { connect(c) } })
            } else if let id = detail, let item = otherAccounts.first(where: { $0.account.id == id }) {
                ConnectorDetailView(engine: engine, connector: item.connector, account: item.account, back: { detail = nil }, switched: { detail = $0 })
            } else {
                page
            }
        }
        .onChange(of: router.target, initial: true) { take() }
        .task { gitHub = await engine.gitHubStatus() }
        .task {
            await engine.loadConnectors()
            openPending()
            // Captures: PIOPIO_DEMO_CONNECTOR_DETAIL=<account id>.
            if let id = ProcessInfo.processInfo.environment["PIOPIO_DEMO_CONNECTOR_DETAIL"] {
                try? await Task.sleep(for: .seconds(1.5))
                detail = accounts.first { $0.account.id.hasPrefix(id) }?.account.id
            }
        }
        .onChange(of: connecting?.finished) { _, finished in
            guard finished == true, let login = connecting, login.error == nil else { return }
            Task { await connected(login) }
        }
        // Signing in again from an account's page, or from a conversation while this is open.
        .sheet(isPresented: Binding(get: { engine.connectorLogin.map { !$0.inline } ?? false }, set: { if !$0 { Task { await engine.cancelConnectorLogin() } } })) {
            if let login = engine.connectorLogin { ConnectorSignInSheet(engine: engine, login: login) }
        }
        .sheet(item: $settingUp) { c in ConnectorSetupSheet(engine: engine, connector: c) }
    }

    /// A link's target, if it's this page's: an app's account page, or GitHub's.
    private func take() {
        guard let target = router.take({ t in
            switch t {
            case .connector, .gitHub: true
            default: false
            }
        }) else { return }
        switch target {
        case .gitHub: showGitHub = true
        case .connector(let id):
            pendingConnector = id
            openPending()
        default: break
        }
    }

    private func openPending() {
        // GitHub's connector lives on GitHub's page.
        if pendingConnector == "github" { pendingConnector = nil; detail = nil; showGitHub = true; return }
        guard let id = pendingConnector, let account = accounts.first(where: { $0.connector.id == id })?.account else { return }
        pendingConnector = nil
        showGitHub = false
        detail = account.id
    }

    // MARK: Connecting

    /// Connect, on a row: straight to the app's sign-in with the safe defaults (permissions.ts); its row follows it.
    private func connect(_ c: ConnectorInfo) {
        justConnected = nil
        before = Set(c.accounts.map(\.id))
        Task {
            // Another app's sign-in may still be open; starting this one ends it.
            await engine.cancelConnectorLogin()
            await engine.connect(c, inline: true)
            connecting = engine.connectorLogin
        }
    }

    private func cancel() {
        connecting = nil
        Task { await engine.cancelConnectorLogin() }
    }

    /// Signed in: the account moves up to Connected, with a line on what it may do.
    private func connected(_ login: ConnectorLogin) async {
        await engine.loadConnectors()
        let accounts = engine.connectors.first { $0.id == login.connector.id }?.accounts ?? []
        let added = (accounts.first { !before.contains($0.id) } ?? accounts.first)?.id
        if engine.connectorLogin === login { await engine.cancelConnectorLogin() }
        connecting = nil
        // From GitHub's page, its switch and permissions are already in view.
        guard let added, !showGitHub, detail == nil else { return }
        withAnimation(.easeOut(duration: 0.2)) { justConnected = added }
    }

    /// This page's sign-in to that app, while it's the one open.
    private func signIn(for c: ConnectorInfo) -> ConnectorLogin? {
        connecting.flatMap { $0.connector.id == c.id && engine.connectorLogin === $0 ? $0 : nil }
    }

    /// Calendar, Gmail and Drive sign in with the same Google account: after one, the next one not connected yet.
    private static let google = ["google-calendar", "gmail", "google-drive"]
    private func nextGoogle(after id: String) -> ConnectorInfo? {
        guard Self.google.contains(id) else { return nil }
        return Self.google.lazy.compactMap { g in engine.connectors.first { $0.id == g && $0.accounts.isEmpty && $0.ready } }.first
    }

    // MARK: The page

    private var page: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Connectors", summary: connectedCount == 0
                ? "Connect once and any conversation or agent can use it."
                : "\(connectedCount) connected · used by conversations, Build and agents")
            if engine.connectors.isEmpty {
                FinePrint(engine.client == nil ? "The engine isn't running." : "Loading…")
            } else {
                if connectedCount > 0 {
                    CardTitle("Connected")
                    ListCard {
                        ForEach(Array(otherAccounts.enumerated()), id: \.element.account.id) { i, item in
                            ConnectorAccountRow(engine: engine, connector: item.connector, account: item.account, highlighted: justConnected == item.account.id) { detail = item.account.id }
                            if justConnected == item.account.id { connectedNote(item.connector) { detail = item.account.id } }
                            if i < otherAccounts.count - 1 || gitHubTools != nil { RowDivider() }
                        }
                        if let tools = gitHubTools {
                            gitHubRow
                            if justConnected == tools.account.id { connectedNote(tools.connector) { showGitHub = true } }
                        }
                    }
                    .padding(.bottom, 22)
                }
                if !available.isEmpty || gitHubTools == nil {
                    CardTitle("Available")
                    ListCard {
                        ForEach(Array(available.enumerated()), id: \.element.id) { i, c in
                            availableRow(c)
                            if i < available.count - 1 || gitHubTools == nil { RowDivider() }
                        }
                        if gitHubTools == nil { gitHubAvailableRow }
                    }
                }
                FinePrint("Reading runs on its own; anything that changes something asks you first. Change it per connector.").padding(.top, 12)
                HStack(spacing: 4) {
                    Text("An app that isn't here?").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Button("Add an MCP server…") { openSettings(.tools, .addMcpServer) }
                        .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                }
                .padding(.top, 4)
            }
        }
        .onDisappear { justConnected = nil }
    }

    /// Under the account just connected: what it may do, where to change it, and the next Google app.
    private func connectedNote(_ connector: ConnectorInfo, customize: @escaping () -> Void) -> some View {
        let next = nextGoogle(after: connector.id)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsGreen)
                Text("Connected. \(connector.chats ? "Conversations and agents" : "Agents") can use it: it \(ConnectorCatalog.summary(connector)).")
                    .foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                Button("Customize", action: customize).buttonStyle(.plain).foregroundStyle(Color.accentColor)
                Button("Done") { withAnimation(.easeOut(duration: 0.2)) { justConnected = nil } }.buttonStyle(.plain).foregroundStyle(Color.dsFg2)
            }
            if let next {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(next.name) can use the same Google account.").foregroundStyle(Color.dsFg2)
                    Spacer(minLength: 8)
                    Button("Connect \(next.name)") { connect(next) }.buttonStyle(PillStyle(compact: true))
                }
                .padding(.leading, 18)
            }
        }
        .font(.system(size: 12))
        .padding(.leading, 62).padding(.trailing, 14).padding(.top, 2).padding(.bottom, 12)
        .background(Color.dsAccentSoft)
    }

    /// An app with no account: Connect signs in right here; the row says how it's going and why it didn't.
    private func availableRow(_ c: ConnectorInfo) -> some View {
        let login = signIn(for: c)
        let waiting = login.map { !$0.finished } ?? false
        let failed = login?.finished == true ? login?.error : nil
        return HStack(spacing: 12) {
            ConnectorTile(id: c.id, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(c.name).font(.system(size: 13, weight: .semibold))
                Group {
                    if let failed { Text(failed).foregroundStyle(Color.dsAmber).help(failed) }
                    else if waiting { Text(login?.progress ?? "Finish signing in in your browser. This updates when you're done.") }
                    else if !c.ready { Text("Sign-in for \(c.name) isn't available in this build yet") }
                    else { Text(ConnectorCatalog.tagline(c.id)) }
                }
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            Spacer(minLength: 12)
            if waiting {
                ProgressView().controlSize(.small)
                if let url = login?.url {
                    Button("Open again") { NSWorkspace.shared.open(url) }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                }
                Button("Cancel") { cancel() }.buttonStyle(PillStyle(compact: true))
            } else if !c.ready {
                Button("Developer setup…") { settingUp = c }.buttonStyle(PillStyle(compact: true))
            } else {
                Button(failed != nil ? "Try Again" : "Connect") { connect(c) }.buttonStyle(PillStyle(compact: true))
                    .accessibilityLabel("Connect \(c.name)")
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 56)
        // Your own client may be out of date (Calendar's old one, 2026-12-11).
        .contextMenu { if c.ready && c.ownClient { Button("Developer setup…") { settingUp = c } } }
    }

    /// GitHub before its tools are on. Signed in (gh or a token), Connect turns them on at once; otherwise it opens
    /// GitHub's page on its sign-in, which turns them on when it's done.
    private var gitHubAvailableRow: some View {
        let signedIn = gitHub?.connected == true
        let login = gitHubConnector.flatMap { signIn(for: $0) }
        let waiting = login.map { !$0.finished } ?? false
        let failed = login?.finished == true ? login?.error : nil
        return HStack(spacing: 12) {
            ConnectorTile(id: "github", size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text("GitHub").font(.system(size: 13, weight: .semibold))
                Group {
                    if let failed { Text(failed).foregroundStyle(Color.dsAmber).help(failed) }
                    else if waiting { Text(login?.progress ?? "Connecting with your GitHub sign-in…") }
                    else if signedIn { Text("Signed in as \(gitHub?.login ?? "you") · only Build uses it") }
                    else { Text("Pull requests and cloning in Build; issues and code in conversations") }
                }
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            Spacer(minLength: 12)
            if waiting {
                ProgressView().controlSize(.small)
            } else {
                Button(failed != nil ? "Try Again" : "Connect") { connectGitHub() }.buttonStyle(PillStyle(compact: true))
                    .accessibilityLabel("Connect GitHub")
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 56)
        .contextMenu { Button("GitHub Settings…") { showGitHub = true } }
    }

    private func connectGitHub() {
        if gitHub?.connected == true, let c = gitHubConnector { connect(c); return }
        showGitHub = true
        Task { await engine.signInToGitHub() }
    }

    /// GitHub, once its tools are on: its sign-in (gh or a token) for Build, and its tools in conversations and agents.
    private var gitHubRow: some View {
        let signedIn = gitHub?.connected == true
        let tools = gitHubTools
        return SettingsListRow(name: "GitHub", dot: !signedIn || tools?.account.problem != nil ? .dsAmber : nil,
                               highlighted: tools.map { justConnected == $0.account.id } ?? false, open: { showGitHub = true }) {
            ConnectorTile(id: "github", size: 34)
        } subtitle: {
            Text(signedIn
                 ? "Signed in as \(gitHub?.login ?? "you") · \(gitHub?.via == .gh ? "through the GitHub CLI" : "with a token")"
                 : "Not signed in: its tools can't reach GitHub")
        } trailing: {
            Text(tools?.connector.chats == true ? "Build, chats & agents" : "Build & agents")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        }
    }
}

/// One connected account (c1): who, what it may do, and where it's available. An expired sign-in reruns inline.
private struct ConnectorAccountRow: View {
    let engine: EngineController
    let connector: ConnectorInfo
    let account: ConnectorInfo.Account
    let highlighted: Bool
    let open: () -> Void

    var body: some View {
        SettingsListRow(name: connector.name, dot: account.problem == nil ? nil : .dsAmber, highlighted: highlighted, open: open) {
            ConnectorTile(id: connector.id, size: 34)
        } subtitle: {
            if account.problem != nil {
                HStack(spacing: 0) {
                    Text("Sign-in expired · ").foregroundStyle(Color.dsAmber)
                    Button("Sign in again") { Task { await engine.connect(connector) } }.buttonStyle(.plain).foregroundStyle(Color.accentColor)
                }
            } else {
                Text("\(account.label) · \(ConnectorCatalog.summary(connector))")
            }
        } trailing: {
            Text(connector.chats ? "Chats & agents" : "Agents only").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        }
    }
}

// MARK: - c2 · Connector detail

struct ConnectorDetailView: View {
    let engine: EngineController
    let connector: ConnectorInfo
    let account: ConnectorInfo.Account
    let back: () -> Void
    let switched: (String) -> Void
    @State private var calendars: [ConnectorCalendarsResult.Calendar] = []
    @State private var calendarsError: String?
    @State private var disconnecting = false
    @State private var switchingFrom: Set<String>?
    @State private var developer = false

    private var hasCalendar: Bool { connector.capabilities.contains { $0.id.hasPrefix("calendar.") } }

    var body: some View {
        SettingsDetail(back: "Connectors", title: connector.name, goBack: back, footer: impact, remove: "Disconnect…", onRemove: { disconnecting = true }) {
            ConnectorTile(id: connector.id, size: 48)
        } status: {
            if let problem = account.problem {
                StatusText(color: .dsAmber, text: problem)
            } else {
                StatusText(color: .dsFg3, text: (["Connected as \(account.label)"] + (calendars.isEmpty ? [] : ["\(calendars.count) calendar\(calendars.count == 1 ? "" : "s")"])).joined(separator: " · "))
            }
        } actions: {
            Button(account.problem == nil ? "Switch account" : "Sign in again") {
                if account.problem == nil { switchingFrom = Set(connector.accounts.map(\.id)) }
                Task { await engine.connect(connector) }
            }
            .buttonStyle(PillStyle(kind: account.problem == nil ? .secondary : .primary, compact: true))
        } content: {
            if connector.ownClient {
                // Your own OAuth client (Developer setup), so it can be changed once connected: Google Calendar moved
                // to Google's agent client on 2026-12-11 (docs/setup.md §7.7).
                VStack(alignment: .leading, spacing: 0) {
                    CardTitle("Sign-in")
                    ListCard {
                        SettingRow(title: "Your OAuth client", subtitle: "Developer setup: the client this app signs in with. After changing it, sign in again.", last: true) {
                            Button("Change…") { developer = true }.buttonStyle(PillStyle(compact: true))
                        }
                    }
                }
            }
            VStack(alignment: .leading, spacing: 0) {
                CardTitle("What it can do")
                CapabilitiesCard(capabilities: connector.capabilities) { capability, permission in
                    Task { await engine.setPermission(permission, for: capability, of: connector) }
                }
            }
            if hasCalendar {
                VStack(alignment: .leading, spacing: 0) {
                    CardTitle("Calendars", detail: "Only these are read")
                    ListCard {
                        if calendars.isEmpty {
                            Text(calendarsError ?? "Loading…").font(.system(size: 12)).foregroundStyle(calendarsError == nil ? Color.dsFg3 : Color.dsAmber)
                                .padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                        }
                        ForEach(Array(calendars.enumerated()), id: \.element.id) { i, cal in
                            HStack(spacing: 10) {
                                RoundedRectangle(cornerRadius: 3).fill(Color(hex: cal.color) ?? Color.accentColor).frame(width: 10, height: 10)
                                Text(cal.name).font(.system(size: 13)).lineLimit(1)
                                if cal.primary { Text("Primary").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                                Spacer()
                                Toggle("", isOn: Binding(get: { cal.enabled }, set: { on in
                                    calendars[i].enabled = on
                                    Task { await engine.setConnectorCalendar(account.id, cal.id, enabled: on) }
                                }))
                                .toggleStyle(.switch).controlSize(.small).labelsHidden()
                            }
                            .padding(.horizontal, 14).frame(minHeight: 40)
                            if i < calendars.count - 1 { RowDivider(inset: 34) }
                        }
                    }
                }
            }
            VStack(alignment: .leading, spacing: 0) {
                CardTitle("Where it's used")
                ListCard {
                    ToggleRow(title: "Conversations", subtitle: "Agents can always use it", last: true, isOn: Binding(get: { connector.chats }, set: { on in
                        Task { try? await engine.configure(ConnectorConfigureParams(connector: connector.id, chats: on)) }
                    }))
                }
            }
        }
        .task(id: account.id) {
            guard hasCalendar else { return }
            do { calendars = try await engine.connectorCalendars(account.id) } catch { calendarsError = "Couldn't list the calendars: \((error as? EngineError)?.message ?? error.localizedDescription)" }
        }
        .onChange(of: engine.connectorLogin?.finished) { _, finished in
            // Switch account: once the new account is in, the old one goes.
            guard finished == true, engine.connectorLogin?.error == nil, let before = switchingFrom else { return }
            switchingFrom = nil
            Task {
                await engine.loadConnectors()
                guard let added = engine.connectors.first(where: { $0.id == connector.id })?.accounts.first(where: { !before.contains($0.id) }) else { return }
                await engine.disconnect(account: account)
                switched(added.id)
            }
        }
        .sheet(isPresented: $developer) { ConnectorSetupSheet(engine: engine, connector: connector) }
        .alert("Disconnect \(connector.name) (\(account.label))?", isPresented: $disconnecting) {
            Button("Disconnect", role: .destructive) {
                Task {
                    await engine.disconnect(account: account)
                    back()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("\(impact) Its sign-in is removed from this Mac.")
        }
    }

    private var impact: String {
        let what = [hasCalendar ? "calendar" : nil, connector.capabilities.contains { $0.id.hasPrefix("mail.") } ? "mail" : nil].compactMap { $0 }.joined(separator: " and ")
        return "Disconnecting removes \(what.isEmpty ? "its" : what) access from conversations and agents."
    }
}

/// "What it can do": one row per capability, its tools beneath, and its permission menu.
struct CapabilitiesCard: View {
    let capabilities: [ConnectorInfo.Capability]
    let set: (ConnectorInfo.Capability, ConnectorPermission) -> Void

    var body: some View {
        ListCard {
            ForEach(Array(capabilities.enumerated()), id: \.element.id) { i, c in
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c.label).font(.system(size: 13))
                        // An app with its own server (Linear) lists its tools once it's connected.
                        if !c.tools.isEmpty {
                            Text(c.tools.joined(separator: ", ")).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.middle)
                        }
                        if let note = c.note { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                    }
                    Spacer()
                    PermissionMenu(permission: c.permission, choices: c.choices) { set(c, $0) }
                }
                .padding(.horizontal, 14).frame(minHeight: 50)
                if i < capabilities.count - 1 { RowDivider(inset: 14) }
            }
        }
    }
}

// MARK: - Catalog

/// What the pages say about each app.
enum ConnectorCatalog {
    static func tagline(_ id: String) -> String {
        switch id {
        case "google-calendar": "Your day in every briefing"
        case "outlook": "Calendar and mail"
        case "gmail": "Mail and drafts"
        case "google-drive": "Files and Docs"
        case "linear": "Issues and projects"
        case "notion": "Pages and databases"
        case "atlassian": "Jira issues and Confluence pages"
        case "github": "Issues, pull requests and code"
        case "sentry": "Errors and issues"
        default: ""
        }
    }

    static func signIn(_ id: String) -> String {
        switch id {
        case "outlook": "Sign in with Microsoft…"
        case "linear": "Sign in with Linear…"
        case "notion": "Sign in with Notion…"
        case "atlassian": "Sign in with Atlassian…"
        case "sentry": "Sign in with Sentry…"
        // No browser step: it uses the GitHub sign-in from Settings › Connectors › GitHub.
        case "github": "Connect GitHub"
        default: "Sign in with Google…"
        }
    }

    /// "reads freely, asks before changes", from its permissions.
    static func summary(_ c: ConnectorInfo) -> String {
        let reads = c.capabilities.filter { $0.access == .read }
        let changes = c.capabilities.filter { $0.access != .read }
        let read = reads.allSatisfy { $0.permission == .off } ? "doesn't read" : reads.contains { $0.permission == .ask } ? "asks before reading" : "reads freely"
        let change = changes.allSatisfy { $0.permission == .off } ? "makes no changes" : changes.contains { $0.permission == .runs } ? "makes some changes on its own" : "asks before changes"
        return "\(read), \(change)"
    }
}

/// c4: what the app may do (safe defaults, changeable), then sign in. Progress shows here; success closes the sheet.
struct ConnectStep: View {
    let engine: EngineController
    let connector: ConnectorInfo
    let back: (() -> Void)?
    let done: (String?) -> Void
    @State private var permissions: [String: ConnectorPermission] = [:]
    @State private var before: Set<String> = []
    @State private var developer = false

    private var login: ConnectorLogin? { engine.connectorLogin.flatMap { $0.inline && $0.connector.id == connector.id ? $0 : nil } }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let back {
                Button(action: back) { Label("All connectors", systemImage: "chevron.left").font(.system(size: 12)) }
                    .buttonStyle(.plain).foregroundStyle(Color.accentColor).padding(.bottom, 12)
            }
            HStack(spacing: 12) {
                ConnectorTile(id: connector.id, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(connector.name).font(.system(size: 20, weight: .bold))
                    Text(connector.description).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2)
                }
            }
            .padding(.bottom, 16)
            CardTitle("What it can do")
            CapabilitiesCard(capabilities: connector.capabilities.map { c in var c = c; c.permission = permissions[c.id] ?? c.permission; return c }) { c, p in permissions[c.id] = p }
            FinePrint("Safe defaults. You can change these any time.").padding(.top, 8)
            status.padding(.top, 14)
            HStack {
                // Also when it's your own client, which may be out of date (Calendar's old one, 2026-12-11).
                if !connector.ready || connector.ownClient {
                    Button("Developer setup…") { developer = true }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                Spacer()
                Button("Cancel") {
                    Task { await engine.cancelConnectorLogin() }
                    done(nil)
                }
                .buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(login?.finished == true && login?.error != nil ? "Try Again" : ConnectorCatalog.signIn(connector.id)) { signIn() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(!connector.ready || (login != nil && login?.finished != true))
            }
            .padding(.top, 16)
        }
        .padding(22)
        .background(Color.dsWin)
        .onChange(of: login?.finished) { _, finished in
            guard finished == true, login?.error == nil else { return }
            Task {
                await engine.loadConnectors()
                let added = engine.connectors.first { $0.id == connector.id }?.accounts.first { !before.contains($0.id) }?.id
                await engine.cancelConnectorLogin()
                done(added ?? connector.accounts.first?.id)
            }
        }
        .sheet(isPresented: $developer) { ConnectorSetupSheet(engine: engine, connector: connector) }
    }

    @ViewBuilder private var status: some View {
        if !connector.ready {
            Label("Sign-in for \(connector.name) isn't available in this build yet.", systemImage: "info.circle")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        } else if let login {
            if let error = login.error {
                Label(error, systemImage: "exclamationmark.triangle.fill").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            } else if !login.finished {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(login.progress ?? "Finish signing in in your browser. This updates when you're done.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    if let url = login.url { Button("Open again") { NSWorkspace.shared.open(url) }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor) }
                }
            }
        }
    }

    private func signIn() {
        before = Set(connector.accounts.map(\.id))
        Task {
            let changed = connector.capabilities.filter { permissions[$0.id] != nil && permissions[$0.id] != $0.permission }
            if !changed.isEmpty {
                var map: [String: ConnectorPermission] = [:]
                for c in changed { for t in c.tools { map[t] = permissions[c.id] } }
                try? await engine.configure(ConnectorConfigureParams(connector: connector.id, permissions: map))
            }
            await engine.connect(connector, inline: true)
        }
    }
}

struct ConnectorTile: View {
    let id: String
    var size: CGFloat = 32

    /// The app's glyph, also used bare (no tile) in the session panel's Tools block.
    static func symbol(_ id: String) -> String {
        switch id {
        case "google-calendar": "calendar"
        case "outlook": "envelope"
        case "gmail": "envelope.open"
        case "google-drive": "folder"
        case "linear": "checklist"
        case "notion": "doc.text"
        case "atlassian": "square.stack.3d.up"
        case "github": "chevron.left.forwardslash.chevron.right"
        case "sentry": "exclamationmark.triangle"
        default: "app.connected.to.app.below.fill"
        }
    }

    var body: some View {
        SettingsTile(.symbol(id == "outlook" ? "envelope.fill" : Self.symbol(id)), size: size)
    }
}

/// Developer-only: an OAuth client of your own, until Piopio's own sign-in is registered (docs/spec/12 §2).
private struct ConnectorSetupSheet: View {
    let engine: EngineController
    let connector: ConnectorInfo
    @State private var clientId = ""
    @State private var secret = ""
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Developer setup · \(connector.name)").font(.system(size: 20, weight: .bold))
            Text("For development builds without Piopio's registered sign-in. \(connector.setupHelp)")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 3) {
                Text("Client ID").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                TextField(connector.id == "outlook" ? "00000000-0000-0000-0000-000000000000" : "…apps.googleusercontent.com", text: $clientId).textFieldStyle(.roundedBorder).font(.system(size: 12.5, design: .monospaced))
            }
            if connector.needsSecret {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Client secret").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    SecureField("Stored in the macOS Keychain", text: $secret).textFieldStyle(.roundedBorder)
                }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button("Save") { save() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(clientId.trimmingCharacters(in: .whitespaces).isEmpty || (connector.needsSecret && secret.isEmpty && !connector.ownClient))
            }
        }
        .padding(22)
        .frame(width: 480)
    }

    private func save() {
        Task {
            do {
                try await engine.configure(ConnectorConfigureParams(connector: connector.id, clientId: clientId.trimmingCharacters(in: .whitespaces), clientSecret: secret.isEmpty ? nil : secret))
                dismiss()
            } catch {
                self.error = (error as? EngineError)?.message ?? error.localizedDescription
            }
        }
    }
}

/// Signing in again from the page or a detail (not from the Add sheet): the browser, then connected or why not.
private struct ConnectorSignInSheet: View {
    let engine: EngineController
    let login: ConnectorLogin

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                ConnectorTile(id: login.connector.id, size: 36)
                Text("Sign in to \(login.connector.name)").font(.system(size: 20, weight: .bold))
            }
            if login.finished {
                if let error = login.error {
                    Label(error, systemImage: "exclamationmark.triangle.fill").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                } else {
                    Label("Connected.", systemImage: "checkmark.circle.fill").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg2)
                }
            } else {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(login.progress ?? "Finish signing in in your browser. This updates when you're done.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                if let url = login.url {
                    Button("Open the browser again") { NSWorkspace.shared.open(url) }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                }
            }
            HStack {
                Spacer()
                if login.finished {
                    if login.error != nil { Button("Try Again") { Task { await engine.connect(login.connector) } }.buttonStyle(PillStyle()) }
                    Button("Done") { Task { await engine.cancelConnectorLogin() } }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                } else {
                    Button("Cancel") { Task { await engine.cancelConnectorLogin() } }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                }
            }
        }
        .padding(22)
        .frame(width: 460)
    }
}

extension Color {
    /// "#7986cb" (Google's and Outlook's calendar colors).
    init?(hex: String?) {
        guard var s = hex?.trimmingCharacters(in: .whitespaces), !s.isEmpty else { return nil }
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}

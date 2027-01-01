import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// MARK: Settings › Cloud

/// How the connect sheet opens (direction A, docs/design/cloud): on the door you picked, so it shows only that path.
enum CloudConnectRoute: Identifiable, Hashable {
    /// Continue with Cloudflare: the sign-in starts at once.
    case cloudflare
    /// A Cloudflare API token pasted by hand.
    case cloudflareToken
    /// A Worker you deployed yourself: its address and owner token.
    case cloudflareWorker
    /// Your own server: SSH, one command, or rent one.
    case server
    var id: Self { self }
}

/// Settings › Cloud (docs/spec/30, 33; direction A of docs/design/cloud, 2026-12-14). Not connected: two doors,
/// Cloudflare and your own server, each with its own button. Connected: one status row (Update, and a ⋯ menu for the
/// rest), the always-on agents, what they can use, and your server's own rows.
struct CloudPane: View {
    let engine: EngineController
    /// The page's scroll view, so a box of the diagram can lead to its row.
    let scroll: ScrollViewProxy
    /// The apps signed in for agents there, and GitHub there: read by their rows, shown in the diagram too.
    @State private var apps: [ConnectorsCloudAppsResult.App] = []
    @State private var gitHub: GitHubStatus?
    /// The row a box of the diagram just led to, marked for a moment.
    @State private var lit: CloudDiagram.Row?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var connecting: CloudConnectRoute?
    /// The rented server Remove would delete, while its confirmation is up.
    @State private var removing: CloudStatus.Machine?
    /// A cloud that doesn't answer with agents or conversations still there, while disconnecting anyway is confirmed.
    @State private var leaving: Leaving?
    /// Switching to this one, asked first: the cloud you have is disconnected before the other is set up.
    @State private var switching: CloudConnectRoute?
    @State private var error: String?
    /// Update failed because Cloudflare no longer takes the sign-in: the error offers to sign in again.
    @State private var signedOut = false
    /// What Update just did, so a click that worked doesn't look like one that did nothing.
    @State private var updated: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Cloud", summary: "Keep agents running with your Mac off, in an account of yours.")
            // A setup going on, or one that didn't finish (docs/spec/30 §3.3): its steps, and what to do about it.
            if let operation = engine.cloudOperation, operation.state != .done, connecting == nil {
                CloudOperationCard(engine: engine, operation: operation).padding(.bottom, 22)
            }
            if let cloud {
                CloudDiagramCard(cloud: cloud, here: demo ? CloudDiagramDemo.here : agents(in: .mac), moved: demo ? CloudDiagramDemo.there : agents(in: .cloud),
                                 apps: demo ? CloudDiagramDemo.apps : apps.count, github: demo ? CloudDiagramDemo.gitHub : gitHub?.connected == true, open: show)
                    .padding(.bottom, 22)
            }
            if let cloud, cloud.connected {
                connected(cloud)
            } else {
                doors
            }
        }
        .task(id: engine.status) { await engine.loadCloud() }
        // Another place, or none: what the last one had says nothing about it.
        .onChange(of: engine.cloud?.url) { apps = []; gitHub = nil }
        // The Mac Bridge comes and goes on its own (sleep, network): read again while this page shows.
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                if engine.cloud?.connected == true, engine.cloud?.kind != .server { await engine.loadCloud() }
            }
        }
        // PIOPIO_DEMO_CLOUD_CONNECT (captures): the server sheet open, on the way it names (CloudConnectSheet.demo);
        // "cloudflare" opens Cloudflare's, without signing in ("cloudflare-signin", waiting for the browser;
        // "cloudflare-setup", setting up).
        .onAppear {
            guard DebugAutomation.enabled, let demo = ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_CONNECT"] else { return }
            connecting = demo == "cloudflare" ? .cloudflareToken : demo.hasPrefix("cloudflare-") ? .cloudflare : .server
        }
        .sheet(item: $connecting) { route in CloudConnectSheet(engine: engine, route: route) { connecting = nil } }
        .confirmationDialog(removing.map { $0.provider == .ssh ? "Remove the server from \($0.name)?" : "Delete \($0.name)?" } ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button(removing?.provider == .ssh ? "Remove the Server" : "Delete the Server", role: .destructive) { remove() }
            Button("Cancel", role: .cancel) { removing = nil }
        } message: {
            Text(removing?.provider == .ssh
                ? "Piopio stops it there and deletes it with its data; the machine itself stays as it is. This can't be undone. Bring agents and conversations back to this Mac first."
                : "Piopio deletes it at Hetzner, with everything on it, and its bill stops. This can't be undone. Bring agents and conversations back to this Mac first.")
        }
        .confirmationDialog(switching == .server ? "Disconnect Cloudflare and set up your own server?" : "Disconnect your server and set up Cloudflare?", isPresented: Binding(get: { switching != nil }, set: { if !$0 { switching = nil } }), titleVisibility: .visible, presenting: switching) { route in
            Button("Disconnect and Continue") { switching = nil; disconnect(then: route) }
            Button("Cancel", role: .cancel) { switching = nil }
        } message: { route in
            Text("Piopio uses one cloud at a time, so \(route == .server ? "Cloudflare" : "your server") is disconnected first. If you don't finish setting up the new one, you'll have none until you connect again.")
        }
        .confirmationDialog("Disconnect and leave them there?", isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }), titleVisibility: .visible, presenting: leaving) { left in
            Button("Disconnect Anyway", role: .destructive) { disconnect(then: left.route, leaveBehind: true) }
            Button("Cancel", role: .cancel) { leaving = nil }
        } message: { Text($0.warning) }
    }

    // MARK: The diagram

    private var demo: Bool { CloudDiagramDemo.name != nil }
    private var cloud: CloudStatus? { CloudDiagramDemo.cloud ?? engine.cloud }

    private enum Side { case mac, cloud }
    private func agents(in side: Side) -> [CloudDiagram.Agent] {
        engine.agents.filter { $0.agent?.draft != true && ($0.agent?.location == .cloud) == (side == .cloud) }
            .map { CloudDiagram.Agent(id: $0.ref.id, name: $0.title, avatar: $0.agent?.avatar) }
    }

    private func show(_ row: CloudDiagram.Row) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { scroll.scrollTo(row); lit = row }
        Task {
            try? await Task.sleep(for: .seconds(1.5))
            if lit == row { withAnimation(reduceMotion ? nil : .easeOut(duration: 0.4)) { lit = nil } }
        }
    }

    /// Marks a row as one the diagram leads to.
    private func target(_ row: CloudDiagram.Row, _ content: some View) -> some View {
        content.background(lit == row ? Color.dsChip : .clear).id(row)
    }

    // MARK: Not connected: two doors

    private var doors: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                door(symbol: "cloud.fill", title: "Cloudflare", badge: "Easiest",
                     line: engine.cloudSignInOffered ? "One sign-in in your browser. Nothing to copy or paste." : "Piopio puts its Worker in your Cloudflare account, with an API token you make there.",
                     cost: "Free to try · $5 a month for daily use",
                     action: engine.cloudSignInOffered ? "Continue with Cloudflare" : "Set Up Cloudflare…", primary: true) {
                    connecting = engine.cloudSignInOffered ? .cloudflare : .cloudflareToken
                }
                door(symbol: "server.rack", title: "Your own server", badge: nil,
                     line: "A Mac mini, a home server or a VPS. Piopio installs itself there over SSH.",
                     cost: "Free if you have one",
                     action: "Set Up a Server…", primary: false) { connecting = .server }
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.bottom, 22)
            CardTitle("Either way")
            ListCard {
                fact("checkmark.circle", "Agents you pick answer and run their automations with your Mac off.")
                RowDivider(inset: 14)
                fact("tray.full", "Their conversations and memory live there, in your account.")
                RowDivider(inset: 14)
                fact("key", "They use your OpenRouter key; Piopio hands it over for you.")
            }
            HStack(spacing: 4) {
                FinePrint("Deployed a Worker yourself?")
                link("Connect it with its address") { connecting = .cloudflareWorker }
                if engine.cloudSignInOffered {
                    FinePrint("Prefer an API token?")
                    link("Use one") { connecting = .cloudflareToken }
                }
            }
            .padding(.top, 12)
        }
    }

    private func door(symbol: String, title: String, badge: String?, line: String, cost: String, action: String, primary: Bool, open: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                SettingsTile(.symbol(symbol))
                Text(title).font(.system(size: 15, weight: .semibold))
                if let badge {
                    Text(badge).font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.dsGreen)
                        .padding(.horizontal, 7).padding(.vertical, 2).background(Color.dsGreen.opacity(0.1), in: RoundedRectangle(cornerRadius: 6))
                }
            }
            Text(line).font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
            Text(cost).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            Spacer(minLength: 4)
            Button(action: open) { Text(action).frame(maxWidth: .infinity) }
                .buttonStyle(PillStyle(kind: primary ? .primary : .secondary))
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .settingsRows()
    }

    private func fact(_ symbol: String, _ text: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
            Text(text).font(.system(size: 12))
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14).frame(minHeight: 46)
    }

    private func link(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsLink)
    }

    // MARK: Connected

    @ViewBuilder private func connected(_ cloud: CloudStatus) -> some View {
        let server = cloud.kind == .server
        ListCard { target(.place, statusRow(cloud)) }
        if let error {
            Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
            if signedOut, !server { link(signInAgainTitle) { setUpAgain() }.padding(.top, 4) }
        }
        else if let updated { Label(updated, systemImage: "checkmark").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true).padding(.top, 8) }
        if let e = cloud.error { Text(e).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true).padding(.top, 8) }
        agents(cloud).padding(.top, 22)
        CardTitle("What they can use").padding(.top, 22)
        ListCard {
            target(.apps, CloudAppsRow(engine: engine, apps: $apps, server: server).padding(.horizontal, 14).padding(.vertical, 10))
            // The Mac Bridge (docs/spec/30 §5, K5; 33 §3): agents there use this Mac's Apple apps while it's reachable.
            if let bridge = cloud.bridge {
                RowDivider(inset: 14)
                target(.macApps, bridgeRow(bridge, server: server))
            }
            // GitHub there: the Worker's build machine (K7) or your server, for Build sessions that continue there.
            if server || Areas.shared.contains(.build) {
                RowDivider(inset: 14)
                target(.github, ServerGitHubRow(engine: engine, place: server ? "your server" : "your build machine", asksOnShow: server, status: $gitHub).padding(.horizontal, 14).padding(.vertical, 10))
            }
        }
        PhonesCard(engine: engine).padding(.top, 22)
        if server {
            CardTitle("Your server").padding(.top, 22)
            ListCard {
                ServerPrivateRow(engine: engine, address: cloud.private?.address).padding(.horizontal, 14).padding(.vertical, 10)
                if engine.factoriesOn, let factories = cloud.factories {
                    RowDivider(inset: 14)
                    factoriesRow(factories)
                }
                RowDivider(inset: 14)
                ServerBackupRow(engine: engine).padding(.horizontal, 14).padding(.vertical, 10)
                // Its own certificate, pinned when it paired: what to compare with the one it prints.
                if let fingerprint = cloud.fingerprint {
                    RowDivider(inset: 14)
                    HStack(spacing: 8) {
                        Image(systemName: "checkmark.seal").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Certificate").font(.system(size: 13))
                            Text(fingerprint.prefix(47) + "…").font(.system(size: 11, design: .monospaced)).foregroundStyle(Color.dsFg2).textSelection(.enabled)
                        }
                        Spacer()
                    }
                    .help("This Mac trusts only this certificate for your server: \(fingerprint)")
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
        }
    }

    private func statusRow(_ cloud: CloudStatus) -> some View {
        let server = cloud.kind == .server
        return HStack(spacing: 12) {
            SettingsTile(.symbol(server ? "server.rack" : "cloud.fill"))
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 8) {
                    Text(server ? "Your own server" : "Cloudflare").font(.system(size: 13, weight: .semibold))
                    if cloud.reachable == false {
                        Self.status(.dsRed, "Can't reach it")
                    } else {
                        Self.status(nil, "Running")
                    }
                }
                Text(line(cloud)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2)
            }
            Spacer()
            if busy { ProgressView().controlSize(.small) }
            // Piopio deployed it, or it's a server: Update puts this version there, with your current OpenRouter key.
            if cloud.managed == true || server {
                // On Cloudflare only when it would change the version there; else it waits in the menu.
                if server || cloud.updateAvailable == true {
                    Button("Update") { update() }.buttonStyle(PillStyle(kind: server ? .secondary : .primary, compact: true)).disabled(busy)
                        .help(server ? "Send your server this version of Piopio's server (it restarts on it) and this Mac's current OpenRouter key. Agents there stay as they are."
                                     : "Upload this version of Piopio's Worker and your current OpenRouter key. Agents up there stay as they are.")
                }
            } else {
                Button("Set Up Again…") { setUpAgain() }.buttonStyle(PillStyle(compact: true)).disabled(busy)
                    .help("Connect with your Cloudflare account, so Piopio can update it and its model key. On the same account, agents up there stay.")
            }
            Menu {
                if !server, let url = cloud.url {
                    Button("Copy Address") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(url, forType: .string)
                    }
                }
                if cloud.managed == true, !server {
                    // The way to send a changed OpenRouter key when the version is this one already.
                    if cloud.updateAvailable != true { Button("Update") { update() } }
                    // Its sign-in at Cloudflare ends on its own after a while; the same setup renews it, on the same account.
                    Button(signInAgainTitle) { setUpAgain() }
                    Divider()
                }
                // Switching is disconnecting, then setting up the other one: only with no agents up there (the engine
                // checks for conversations).
                Button(server ? "Switch to Cloudflare…" : "Switch to Your Own Server…") { switching = server ? (engine.cloudSignInOffered ? .cloudflare : .cloudflareToken) : .server }
                    .disabled(!cloud.agents.isEmpty)
                if let machine = cloud.machine {
                    Button(machine.provider == .ssh ? "Remove the Server from \(machine.name)…" : "Delete \(machine.name) at Hetzner…") { removing = machine }
                }
                Divider()
                Button("Disconnect") { disconnect() }
            } label: {
                Image(systemName: "ellipsis").font(.system(size: 12, weight: .semibold))
            }
            .menuStyle(.button).buttonStyle(PillStyle(compact: true)).menuIndicator(.hidden).fixedSize()
            .disabled(busy)
            .help(cloud.agents.isEmpty ? "Switch, remove or disconnect" : "Switch, remove or disconnect. To switch, move its agents back to this Mac first.")
            .accessibilityLabel("More")
        }
        .padding(.horizontal, 14).frame(minHeight: 62)
    }

    /// Always-on agents (docs/spec/30 §3.2): the ones up there, the one waiting to go, and a way to add another.
    @ViewBuilder private func agents(_ cloud: CloudStatus) -> some View {
        let here = engine.agents.filter { $0.agent?.location != .cloud && $0.agent?.draft != true && $0.ref.id != engine.alwaysOnWaiting }
        let waiting = engine.alwaysOnWaiting.flatMap { id in engine.agents.first { $0.ref.id == id && $0.agent?.location != .cloud } }
        CardTitle(title: "Always-on agents") {
            if !here.isEmpty {
                Menu("Add an Agent…") {
                    ForEach(here, id: \.ref.id) { agent in Button(agent.title) { engine.continueAlwaysOn(agent.ref.id) } }
                }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().font(.system(size: 12)).tint(.dsLink)
                .help("Keep one of your agents always on: its page asks first, and says what would change")
            }
        }
        ListCard {
            // The agent that sent you here, waiting: one click continues with it.
            if let waiting {
                HStack(spacing: 12) {
                    EmojiTile(text: waiting.agent?.avatar ?? String(waiting.title.prefix(1)))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(waiting.title).font(.system(size: 13, weight: .medium))
                        Text("Waiting to go always on").font(.system(size: 12)).foregroundStyle(Color.dsAmber)
                    }
                    Spacer()
                    Button("Review") { engine.continueAlwaysOn(waiting.ref.id) }.buttonStyle(PillStyle(kind: .primary, compact: true))
                }
                .padding(.horizontal, 14).frame(minHeight: 56)
                if !cloud.agents.isEmpty { RowDivider(inset: 14) }
            }
            ForEach(Array(cloud.agents.enumerated()), id: \.element.id) { i, agent in
                HStack(spacing: 12) {
                    EmojiTile(text: agent.avatar ?? String(agent.name.prefix(1)))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(agent.name).font(.system(size: 13, weight: .medium))
                        Text("Up since \(Self.day(agent.deployedAt))").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    Spacer()
                }
                .padding(.horizontal, 14).frame(minHeight: 56)
                if i < cloud.agents.count - 1 { RowDivider(inset: 14) }
            }
            if waiting == nil && cloud.agents.isEmpty {
                SettingRow(title: "No agents there yet", subtitle: here.isEmpty ? "Make an agent first; then keep it on from here or its page" : "Add one above, or choose Move… in an agent's details", last: true) { EmptyView() }
            }
        }
    }

    /// Whether factories can run on your server (docs/spec/56 §17.1).
    private func factoriesRow(_ factories: CloudStatus.Factories) -> some View {
        let ready = factories.state == .ready
        return HStack(spacing: 8) {
            Image(systemName: ready ? "shippingbox" : "exclamationmark.triangle").font(.system(size: 13)).foregroundStyle(ready ? Color.dsFg2 : Color.dsWarn).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(ready ? "Ready for factories" : factories.state == .update ? "Your server needs an update to run factories" : "Factories can't run on your server").font(.system(size: 13))
                if ready || factories.why != nil {
                    Text(ready ? "Projects' commands run apart from your keys" : factories.why ?? "").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer()
            if factories.state == .update { Button("Update") { update() }.buttonStyle(PillStyle(compact: true)).disabled(busy) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func bridgeRow(_ bridge: CloudStatus.Bridge, server: Bool) -> some View {
        HStack(spacing: 8) {
            Image(systemName: bridge == .connected ? "laptopcomputer" : "laptopcomputer.slash").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text("This Mac's apps").font(.system(size: 13))
                Text("Calendar, Reminders, Contacts and more, while this Mac is awake").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            Spacer()
            switch bridge {
            case .connected: Self.status(nil, "Reachable")
            case .connecting: Self.status(nil, "Reaching \(server ? "your server" : "your cloud")…")
            default: Self.status(nil, "Not reachable")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func line(_ cloud: CloudStatus) -> String {
        let host = cloud.url.map { URL(string: $0)?.host ?? $0 }
        if let m = cloud.machine, m.provider == .ssh {
            return [m.name, m.system == .mac ? "macOS" : "Linux, Docker", cloud.version.map { "version \($0)" }].compactMap { $0 }.joined(separator: " · ")
        }
        if let m = cloud.machine {
            return ["Hetzner", m.location, m.serverType, m.monthlyEur.map { String(format: "€%.2f a month", $0) }, cloud.version.map { "version \($0)" }].compactMap { $0 }.joined(separator: " · ")
        }
        if cloud.kind != .server { return Self.workerVersion(cloud.version) }
        return [host, cloud.version.map { "version \($0)" }].compactMap { $0 }.joined(separator: " · ")
    }

    /// A Worker's version as people know it ("0.2.0-31" is 0.2.0). Before 0.2.0 every Worker said 0.0.0.
    static func workerVersion(_ version: String?) -> String {
        switch version {
        case nil: "In your Cloudflare account"
        case "0.0.0": "An older version"
        case "dev": "Development version"
        case let version?: "Version \(version.prefix { $0 != "-" })"
        }
    }

    /// "Running", or "● Can't reach it": a dot only for what needs you or failed.
    static func status(_ dot: Color?, _ text: String) -> some View {
        HStack(spacing: 5) {
            if let dot { Circle().fill(dot).frame(width: 6, height: 6) }
            Text(text).font(.system(size: 12)).foregroundStyle(dot ?? Color.dsFg2)
        }
    }

    static func day(_ iso: String) -> String {
        guard let date = ISODate.parse(iso) else { return iso }
        return date.formatted(date: .abbreviated, time: .omitted)
    }

    private var signInAgainTitle: String { engine.cloudSignInOffered ? "Sign In to Cloudflare Again…" : "Set Up Again…" }

    private func setUpAgain() {
        error = nil
        signedOut = false
        connecting = engine.cloudSignInOffered ? .cloudflare : .cloudflareToken
    }

    private func update() {
        busy = true
        error = nil
        signedOut = false
        updated = nil
        Task {
            defer { busy = false }
            do {
                try await engine.updateCloud()
                updated = Self.updatedLine(engine.cloud, at: Date())
            } catch {
                self.error = (error as? EngineError)?.message ?? error.localizedDescription
                signedOut = (error as? EngineError)?.code == "AUTH"
            }
        }
    }

    /// "Updated at 20:47, with your current OpenRouter key."
    static func updatedLine(_ cloud: CloudStatus?, at date: Date) -> String {
        let when = "Updated at \(date.formatted(date: .omitted, time: .shortened))"
        if cloud?.kind == .server {
            let version = cloud?.version.map { "version \($0) of " } ?? "this version of "
            return "\(when): your server runs \(version)Piopio's server and has this Mac's current OpenRouter key."
        }
        return "\(when), with your current OpenRouter key."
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

    private struct Leaving {
        /// The engine's words: what's still there and what's lost.
        let warning: String
        let route: CloudConnectRoute?
    }

    /// Disconnects, then opens `route`'s setup when switching. The engine refuses while agents or conversations are
    /// there; when it can't be reached (`CONFLICT`), it's asked again with what's lost.
    private func disconnect(then route: CloudConnectRoute? = nil, leaveBehind: Bool = false) {
        leaving = nil
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await engine.disconnectCloud(leaveBehind: leaveBehind)
                if let route { connecting = route }
            } catch let problem as EngineError where problem.code == "CONFLICT" {
                leaving = Leaving(warning: problem.message, route: route)
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// Apps for your cloud's agents (docs/spec/30 §4.1, K4): each signed in for the cloud on its own, in the browser as
/// any app; the tokens go to your Worker and nothing is kept on this Mac. Reading runs there; changes ask you first.
/// On your own server (docs/spec/56 FA-1): Linear and Atlassian, kept there as the server's own accounts, for the
/// factories that take their issues.
private struct CloudAppsRow: View {
    let engine: EngineController
    @Binding var apps: [ConnectorsCloudAppsResult.App]
    var server = false
    @State private var error: String?

    /// The apps the cloud reaches: MCP servers (Google Calendar's own), not GitHub's token or Outlook's Graph yet.
    private static let offered = ["google-calendar", "gmail", "google-drive", "linear", "notion", "atlassian", "sentry"]
    /// What your server takes for now: where factories read issues.
    private static let offeredOnServer = ["linear", "atlassian"]
    private var login: ConnectorLogin? { engine.cloudAppLogin }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "square.grid.2x2").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text(server ? "Apps for your server" : "Apps for cloud agents").font(.system(size: 13))
                    Text(server
                        ? "Connect Linear or Atlassian for the factories there that take their issues. You sign in here; the server keeps its own sign-in, and nothing is copied from this Mac."
                        : apps.isEmpty ? "Connect Google Calendar, Gmail, Notion… for agents up there. Each signs in on its own; nothing is copied from this Mac." : "Reading runs there; changes, sending and deleting ask you first.")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                Menu("Connect an App…") {
                    ForEach(engine.connectors.filter { (server ? Self.offeredOnServer : Self.offered).contains($0.id) }) { c in
                        Button(c.name) { Task { await engine.connectForCloud(c) } }
                    }
                }
                .menuStyle(.borderlessButton).fixedSize().disabled(login != nil && login?.finished == false)
            }
            ForEach(apps) { app in
                HStack(spacing: 8) {
                    Text(app.name).font(.system(size: 12))
                    Text(app.account).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    Spacer()
                    Text("\(Int(app.tools)) tools").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Button("Remove") { Task { do { try await engine.removeCloudApp(app.id); await reload() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription } } }
                        .buttonStyle(PillStyle(compact: true))
                }
                .padding(.leading, 26)
            }
            if let login, !login.finished {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.mini)
                    Text(login.progress ?? "Sign in to \(login.connector.name) in your browser…").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Button("Cancel") { Task { await engine.cancelCloudAppLogin() } }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsLink)
                }
                .padding(.leading, 26)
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
                Image(systemName: "externaldrive").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Backup").font(.system(size: 13))
                    Text("Its agents, conversations and memory, in a file on this Mac locked with a password. It pauses while copied.")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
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
        guard let password = askBackupPassword("Back up your server?", "Choose a password for it: you'll need it to restore, and nobody can open the backup or recover the password without it. Your server pauses while its data is copied, then starts again.", action: "Back Up", twice: true) else { return }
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
        guard let password = askBackupPassword("Restore your server from this backup?", "Type the password you chose for it. What your server has now is replaced, and kept aside on the server in case you need it. It stays paired with this Mac.", action: "Restore", twice: false) else { return }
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
                Image(systemName: address == nil ? "lock.open" : "lock").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text(address.map { "Private · on your tailnet at \($0)" } ?? "Private only").font(.system(size: 13))
                    Text(address == nil ? "Reachable only on your tailnet (Tailscale), with nothing open to the internet." : "Only devices on your tailnet reach it. Telegram still works; webhooks and sign-ins from the web don't.")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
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
struct ServerGitHubRow: View {
    let engine: EngineController
    /// Whose sign-in it is: "your server", or a Worker's "your build machine" (K7).
    var place = "your server"
    /// Another title and reason while it isn't signed in: a factory that's moving there says its own.
    var title: String?
    var note: String?
    /// Reads the status when shown. Not for the build machine: asking starts its container, which is billed.
    var asksOnShow = true
    @Binding var status: GitHubStatus?
    @State private var copied = false

    private var login: GitHubSignIn? { engine.serverGitHubLogin }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.branch").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text(status?.connected == true ? "GitHub on \(place): \(status?.login ?? "signed in")" : title ?? "GitHub on \(place)").font(.system(size: 13))
                    Text(status?.connected == true ? "Build sessions there push and open pull requests with it." : note ?? "Sign it in so Build sessions can continue there.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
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

/// Connect your cloud (docs/spec/30 §3.3, 33 §4), opened on the door you picked (CloudConnectRoute): Cloudflare
/// (sign in in the browser, or an API token, or a Worker you deployed) or your own server (SSH, one command, or rent
/// one, as one list). Piopio deploys or installs itself there and gives it your OpenRouter key.
private struct CloudConnectSheet: View {
    /// Where your cloud is (docs/spec/33 §9): Cloudflare runs it for you; your own server is a machine you choose.
    enum Place: Hashable { case cloudflare, server }

    let engine: EngineController
    let route: CloudConnectRoute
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
    /// Captures only (`demo`): a setup going on, without one.
    @State private var demoOperation: CloudOperation?

    init(engine: EngineController, route: CloudConnectRoute, done: @escaping () -> Void) {
        self.engine = engine
        self.route = route
        self.done = done
        _place = State(initialValue: route == .server ? .server : .cloudflare)
        _advanced = State(initialValue: route == .cloudflareWorker)
        _pastedToken = State(initialValue: route == .cloudflareToken)
    }

    private var title: String {
        if place == .server { return "Set up your own server" }
        return advanced ? "Connect a Worker you deployed" : "Connect Cloudflare"
    }

    private var subtitle: String {
        if place == .server { return "Piopio installs itself there and pairs with this Mac. How do you reach it?" }
        if advanced { return "Piopio can't update this one for you." }
        if bySignIn, accounts != nil { return "Which account should it live in?" }
        let cost = "Free to try · $5 a month for daily use"
        return bySignIn ? "Sign in and allow Piopio in your browser.\n\(cost)" : cost
    }

    /// The setup going on in the engine: then the sheet is only its progress (what you filled in is done with).
    private var running: CloudOperation? {
        if let demoOperation { return demoOperation }
        guard busy, let operation = engine.cloudOperation, operation.state == .running else { return nil }
        return operation
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let running { progress(running) } else { form }
        }
        .padding(22)
        .frame(width: 520)
        .onAppear {
            demo()
            // Continue with Cloudflare was the click: the browser opens now (docs/design/cloud, direction A).
            if route == .cloudflare, bySignIn, !DebugAutomation.enabled || ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_CONNECT"] == nil { connect() }
        }
    }

    /// Setting up (docs/spec/30 §3.3): a bar and what it's doing now. It goes on in the engine if this sheet closes.
    @ViewBuilder private func progress(_ operation: CloudOperation) -> some View {
        Text(operation.title).font(.system(size: 15, weight: .bold))
        CloudOperationProgress(operation: operation)
        HStack {
            Spacer()
            Button("Cancel") { Task { try? await engine.cancelCloudOperation() } }
                .help("Stop here. What it made so far is taken away where it can be (a rented server is deleted).")
            Button("Continue in Background", action: done).keyboardShortcut(.defaultAction)
                .help("Settings › Cloud shows how it goes")
        }
    }

    @ViewBuilder private var form: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 15, weight: .bold))
            Text(subtitle).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        if place == .server {
            serverWays
        } else if advanced {
            byHand
        } else if bySignIn {
            if let accounts { accountPicker(accounts) }
        } else {
            withToken
        }
        if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
        HStack {
            if place == .cloudflare { otherWays }
            Spacer()
            if busy {
                ProgressView().controlSize(.small)
                if place == .server { Text(busyLine).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                else if signingIn { Text("Waiting for your browser…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
            Button("Cancel") {
                if signingIn { Task { await engine.cancelCloudflareSignIn() } }
                done()
            }
            .keyboardShortcut(.cancelAction)
            // Waiting for the browser, there's nothing to press here.
            if !signingIn { Button(actionTitle, action: connect).keyboardShortcut(.defaultAction).disabled(busy || !ready) }
        }
    }

    /// Cloudflare's other ways in, out of the way: the sign-in, an API token, or a Worker you deployed.
    private var otherWays: some View {
        Menu("Other ways") {
            if engine.cloudSignInOffered, advanced || pastedToken { Button("Sign In in Your Browser") { switchTo(token: false, worker: false) } }
            if advanced || !pastedToken && engine.cloudSignInOffered { Button("Use an API Token") { switchTo(token: true, worker: false) } }
            if !advanced { Button("Connect a Worker You Deployed") { switchTo(token: pastedToken, worker: true) } }
        }
        .menuStyle(.borderlessButton).fixedSize().font(.system(size: 12)).tint(Color.dsFg2)
        .disabled(busy && !signingIn)
    }

    /// Another way in: a sign-in still waiting for the browser ends first.
    private func switchTo(token: Bool, worker: Bool) {
        if signingIn { Task { await engine.cancelCloudflareSignIn() } }
        pastedToken = token
        advanced = worker
        accounts = nil
        account = nil
        error = nil
    }

    /// Your own server's three ways as one choice (33 §11 PS5: SSH first, rent last); the chosen one's fields inline.
    private var serverWays: some View {
        VStack(spacing: 0) {
            wayRow(.ssh, "With SSH", note: "recommended", line: "A Linux machine or a Mac you reach with ssh and a key, as in Terminal.") { overSsh }
            RowDivider(inset: 14)
            wayRow(.started, "With one command", line: "Paste a Docker command on the machine, then the code it prints.") { ownServer }
            RowDivider(inset: 14)
            wayRow(.rent, "Rent one at Hetzner", line: "With a Hetzner API token. Billed by Hetzner until you remove it.") { rent }
        }
        .settingsRows()
    }

    private func wayRow<Form: View>(_ choice: Way, _ name: String, note: String? = nil, line: String, @ViewBuilder form: () -> Form) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { way = choice; error = nil } label: {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Image(systemName: way == choice ? "largecircle.fill.circle" : "circle").font(.system(size: 13)).foregroundStyle(way == choice ? Color.dsFg : Color.dsFg2)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 0) {
                            Text(name).font(.system(size: 13, weight: .semibold))
                            if let note { Text(" · \(note)").font(.system(size: 13)).foregroundStyle(Color.dsFg2) }
                        }
                        Text(line).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(busy)
            .accessibilityAddTraits(way == choice ? .isSelected : [])
            if way == choice { form().padding(.leading, 23) }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
    }

    /// PIOPIO_DEMO_CLOUD_CONNECT=rent|ssh|ssh-mac|ssh-linux|started (captures): your own server, that way, with what a
    /// check of a Mac, or of a Linux machine without Docker, found. It only picks what the sheet shows.
    private func demo() {
        guard DebugAutomation.enabled, let way = ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_CONNECT"] else { return }
        if way.hasPrefix("cloudflare") {
            if way == "cloudflare-signin" { busy = true; signingIn = true }
            if way == "cloudflare-setup" {
                demoOperation = CloudOperation(id: "demo", kind: .setup, title: "Setting up your cloud", state: .running, steps: [
                    .init(id: "send", label: "Sending Piopio", state: .done), .init(id: "start", label: "Starting it", state: .done), .init(id: "connect", label: "Connecting to this Mac", state: .active),
                ], startedAt: "2026-12-23T10:00:00Z")
            }
            return
        }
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

    /// Signed in to Cloudflare with several accounts: pick the one.
    private func accountPicker(_ accounts: [CloudSetupResult.Account]) -> some View {
        Picker("Account", selection: $account) {
            Text("Choose…").tag(String?.none)
            ForEach(accounts) { a in Text(a.name).tag(Optional(a.id)) }
        }
        .fixedSize()
    }

    /// Step 1: make a token in Cloudflare (a template does it); step 2: paste it. Then pick the account if there are several.
    private var withToken: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("1").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("In Cloudflare, create an API token from the template “Edit Cloudflare Workers”. No account yet? Sign up there first; it's free.")
                        .font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
                    Button("Open Cloudflare") { NSWorkspace.shared.open(URL(string: "https://dash.cloudflare.com/profile/api-tokens")!) }
                        .buttonStyle(PillStyle(compact: true))
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("2").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Paste it here. Piopio keeps it in your Keychain, to update your cloud later.").font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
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
                        .font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
                    Button("Open Hetzner") { NSWorkspace.shared.open(URL(string: "https://console.hetzner.cloud/projects")!) }.buttonStyle(PillStyle(compact: true))
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("2").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Paste it here. Piopio keeps it in your Keychain, to delete the server when you remove it.").font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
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
                        Text("It's billed by Hetzner until you remove it here.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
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
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                TextField("user@host, or an alias from your SSH config", text: $sshAddress).textFieldStyle(.roundedBorder)
                    .onChange(of: sshAddress) { _, _ in sshFound = nil; installDocker = false }
                TextField("Port", text: $sshPort).textFieldStyle(.roundedBorder).frame(width: 64)
                    .help("The port Piopio answers on there. Open it in the machine's firewall.")
            }
            if let found = sshFound {
                Text("\(found.name) · \(found.system == .mac ? "macOS" : found.system == .linux ? "Linux" : "unknown system") · \(found.arch)").font(.system(size: 12, weight: .medium))
                if let problem = found.problem {
                    Text(problem).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                }
                ForEach(found.notes, id: \.self) { note in point("info.circle", note) }
                if found.needsDocker {
                    Toggle("Install Docker on \(found.name) first", isOn: $installDocker).toggleStyle(.checkbox).font(.system(size: 12))
                }
                Text("Port \(sshPort) must be open in its firewall for this Mac to reach it.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            } else {
                Text("Piopio uses your SSH keys and never asks for a password. On Linux it needs root, or sudo without a password.")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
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
                    Text("The address this Mac will reach the server at.").font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
                    TextField("Address, like 203.0.113.7 or piopio.example.com", text: $serverAddress).textFieldStyle(.roundedBorder)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("2").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("On the server, run this command. It prints a pairing code (`docker logs piopio`).").font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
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
                    Text("The code it printed. It works once, for 15 minutes; `docker exec piopio piopio-server pair` makes a new one.").font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
                    TextField("Pairing code, like K7QF-2MXP", text: $pairingCode).textFieldStyle(.roundedBorder)
                }
            }
        }
    }

    private var byHand: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("The address and owner token of a Worker you deployed yourself (packages/cloud, node scripts/deploy.ts).")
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
            Text(text).font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func connect() {
        let signIn = place == .cloudflare && bySignIn && !advanced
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
            } catch {
                // Another way was chosen while the browser was open: that sign-in ending is no failure.
                if signIn, !bySignIn || advanced { return }
                let why = (error as? EngineError)?.message ?? error.localizedDescription
                // The setup itself failed: say at which step, too.
                if let operation = engine.cloudOperation, operation.state == .failed, operation.error == why, let step = operation.steps.first(where: { $0.state == .failed }) {
                    self.error = "\(step.label) didn't work. \(why)"
                } else {
                    self.error = why
                }
            }
        }
    }
}

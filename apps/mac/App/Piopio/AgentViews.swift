import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// An agent (docs/spec/06-agents, docs/spec/18 §24): its definition as the form edits it, its page (the chat, with
// AgentDetails.swift beside it), its conversations with other people (and the channel simulator), its runs and
// its memory (partitions as banks).

extension Notification.Name {
    static let newAgent = Notification.Name("piopio.newAgent")
}

/// agent.json v1, for the form editor. Fields the form doesn't edit pass through as JSON.
struct AgentDef: Codable, Equatable {
    struct Models: Codable, Equatable { var `default`: String; var utility: String? }
    struct Tools: Codable, Equatable { var builtin: [String]; var mcp: JSONValue?; var apple: [String]?; var shortcuts: [String]?; var browser: Browser?; var computer: Computer?; var agents: [String]? }
    /// Piopio's browser (docs/spec/22 W3): "asks" or "allowed" (its `sites` don't ask), and whose profile ("own", "yours").
    struct Browser: Codable, Equatable { var use: String; var sites: [String]?; var profile: String? }
    /// Apps on your Mac (docs/spec/23 U4): "asks" or "allowed" (its `apps` run at their level without asking).
    struct Computer: Codable, Equatable {
        struct App: Codable, Equatable, Identifiable { var id: String; var name: String; var level: String }
        var use: String
        var apps: [App]?
    }
    struct Contact: Codable, Equatable, Identifiable {
        var id: String
        var name: String
        var role: String
        var channels: [String: String]?
        var preferred: String?
        var notes: String?
    }
    struct Schedule: Codable, Equatable, Identifiable { var id: String; var cron: String; var tz: String?; var prompt: String; var deliverTo: String? }
    struct Policies: Codable, Equatable { var quietHours: String?; var maxOutboundPerDay: Int?; var maxOutboundPerContactPerDay: Int?; var urgentBypassesQuiet: Bool?; var agentMessagesPerHour: Int?; var traceBudgetUsd: Double?; var budgetUsdPerMonth: Double?; var requireApproval: [String]?; var unknownSenders: String? }
    var version: Int
    var id: String
    var slug: String
    var name: String
    var avatar: String?
    var description: String?
    var models: Models
    var thinking: String?
    var timezone: String?
    var tools: Tools
    var contacts: [Contact]
    var channels: JSONValue?
    var schedules: [Schedule]?
    var heartbeat: JSONValue?
    var triggers: JSONValue?
    var policies: Policies?
    var memory: JSONValue?
    /// Agents that may write to this one (unset: every agent), and partitions shared with other agents (06-agents §7).
    var acceptFrom: [String]?
    var shareMemory: [String: [String]]?
    /// Projects it may ask Piopio about (docs/spec/65): who besides you may ask there, each at a level, and the month's
    /// limit (unset: $20). Levels: "questions" or "changes".
    struct Project: Codable, Equatable, Identifiable {
        struct Other: Codable, Equatable { var who: String; var level: String }
        var project: String
        var level: String
        var others: [Other]?
        var budgetUsd: Double?
        /// A finished change opens its draft pull request without asking you (PA18).
        var draftPrs: Bool?
        var id: String { project }
    }
    var projects: [Project]?

    init?(_ json: JSONValue) {
        guard let data = try? JSONEncoder().encode(json), let def = try? JSONDecoder().decode(AgentDef.self, from: data) else { return nil }
        self = def
    }

    var json: JSONValue { (try? JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(self))) ?? .null }
}

/// The circle with the agent's icon, emoji or initial.
struct AgentAvatar: View {
    let summary: SessionSummary
    var size: CGFloat = 24

    var body: some View {
        let avatar = summary.agent?.avatar
        ZStack {
            Circle().fill(Color.dsLink.opacity(avatar == nil ? 0.85 : 0.14))
            if let avatar {
                AvatarGlyph(avatar: avatar, size: size * 0.55, color: .dsFg)
            } else {
                Text(String(summary.title.prefix(1)).uppercased())
                    .font(.system(size: size * 0.45, weight: .semibold))
                    .foregroundStyle(Color.white)
            }
        }
        .frame(width: size, height: size)
    }
}

/// An agent's avatar: "symbol:<SF Symbol>" draws a line icon (templates use these); anything else is shown as text,
/// an emoji someone picked.
struct AvatarGlyph: View {
    let avatar: String
    var size: CGFloat
    var color: Color = .dsFg2

    var body: some View {
        if let symbol = Self.symbol(avatar) {
            Image(systemName: symbol).font(.system(size: size * 0.85, weight: .regular)).foregroundStyle(color)
        } else {
            Text(avatar).font(.system(size: size))
        }
    }

    static func symbol(_ avatar: String) -> String? {
        avatar.hasPrefix("symbol:") ? String(avatar.dropFirst(7)) : nil
    }
}

// MARK: Agent page

/// An agent (docs/spec/18 §24): its conversation under one slim line (its face, its name and what it's up to), and a
/// panel beside it with everything about it (AgentDetails.swift). Runs, other people's conversations and the full setup
/// open in place of the conversation, with a way back.
struct AgentPage: View {
    let engine: EngineController
    let summary: SessionSummary
    @Binding var selection: String?
    @AppStorage("agentTab") private var tab: Tab = .chat
    @Environment(\.sidebarControl) private var sidebar
    /// Whose conversation shows: the owner's (nil), a contact's (`person:<id>`), a channel's (`person:place:…`), another agent's (`agent:<id>`), or a
    /// run's (`run:<id>`, from its line in the chat).
    @State private var conversation: String?
    @State private var people: [AgentPerson] = []
    @State private var runs: AgentRunsResult?
    @State private var def: AgentDef?
    @State private var instructions = ""
    /// The Setup section to open at.
    @State private var setupSection: String?
    /// Agents whose identity card you've answered (ids, comma-separated).
    @AppStorage("agentIntroSeen") private var introSeen = ""
    /// It just set itself up: its avatar animates in (design 5a-3).
    @State private var alive = false
    /// Moving it to your cloud or back (docs/spec/30 §3.2): the question, the move under way, and what moved.
    @State private var confirmingMove = false
    @State private var moving = false
    @State private var moved: [String]?
    @State private var noCloud = false
    /// From its chat: connecting Slack, and what its shared memory holds.
    @State private var connectingSlack = false
    @State private var showingShared = false
    /// Run now failed: why.
    @State private var problem: String?
    /// Its browser's width, shared with chats' (docs/spec/22 §5); the chat beside it keeps at least 380pt.
    @AppStorage("browserWidth") private var browserPreferred = 440.0
    @State private var chatWidth: Double = 1200
    private var browserMax: Double { max(320, chatWidth - 380) }
    private var browserWidth: Double { min(max(320, browserPreferred), browserMax) }

    /// The details panel, which you open and close for every agent at once.
    @AppStorage("agentDetails") private var showDetails = false
    /// The panel stepped aside because the window got too narrow: back when it widens, or when you open it.
    @State private var detailsAutoHidden = false
    static let detailsWidth: CGFloat = 284
    /// The chat keeps at least this much beside the panel.
    private static let narrowChat = detailsWidth + CardLayout.margin + 440
    /// One panel at a time: its browser covers the details while it's open.
    private var detailsShown: Bool { showDetails && !detailsAutoHidden && !watching && tab != .setup }

    /// The conversation, or its full setup ("Instructions, model and limits" in the panel). "Activity" is gone: runs are lines in the
    /// chat.
    enum Tab: String, CaseIterable { case chat = "Chat", activity = "Activity", setup = "Setup" }

    var body: some View {
        HStack(spacing: CardLayout.margin) {
            main.contentCard()
            // Watch (docs/spec/22 §5, W3): its live browser, where you can sign it in or take over.
            if watching, tab != .setup {
                Group {
                    // In your cloud or on your server: Live View of the browser there (33 §19).
                    if inCloud {
                        LiveViewPanel(engine: engine, ref: summary.ref, place: engine.cloud?.kind == .server ? "your server" : "your cloud",
                                      onClose: { BrowserCenter.shared.openPanels.remove(summary.ref.id) })
                    } else {
                        BrowserPanel(refID: summary.ref.id, onStop: { Task { await engine.thread(summary.ref).stop() } },
                                     onClose: { BrowserCenter.shared.openPanels.remove(summary.ref.id) })
                    }
                }
                .frame(width: browserWidth)
                .contentCard()
                .overlay(alignment: .leading) {
                    ColumnResizeHandle(name: "Browser", width: browserWidth, range: 320...browserMax, preferred: $browserPreferred)
                }
            } else if detailsShown {
                AgentDetails(engine: engine, summary: summary, def: def, upcoming: runs?.upcoming, moving: moving, edit: { section in
                    setupSection = section
                    tab = .setup
                }, ask: ask, runNow: runNow, move: { if inCloud || engine.cloudConnected { askToMove() } else { noCloud = true } }, more: { moreItems })
                    .frame(width: Self.detailsWidth)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .transition(.move(edge: .trailing))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onGeometryChange(for: Double.self) { $0.size.width } action: { width in
            let wasNarrow = chatWidth < Self.narrowChat, narrow = width < Self.narrowChat
            chatWidth = width
            if narrow != wasNarrow { withAnimation(.easeOut(duration: 0.15)) { detailsAutoHidden = narrow } }
        }
        .ownsContentCard()
        // Setup belongs to the agent you opened it on: the next one opens on its chat.
        .onDisappear { if tab == .setup { tab = .chat } }
        .task(id: summary.updatedAt) { await load() }
        .onAppear {
            if tab == .activity { tab = .chat }
            openSearchTarget()
            // PIOPIO_DEMO_SETUP_SECTION=<section>: captures open Setup there.
            if let demo = ProcessInfo.processInfo.environment["PIOPIO_DEMO_SETUP_SECTION"] { setupSection = demo; tab = .setup }
            // PIOPIO_DEMO_CONVERSATION=<conversation id> (captures): that conversation of its.
            if DebugAutomation.enabled, let demo = ProcessInfo.processInfo.environment["PIOPIO_DEMO_CONVERSATION"] { conversation = demo; tab = .chat }
            // PIOPIO_DEMO_SLACK=<page>[:<steps done>] (captures): the sheet that connects Slack, there; "shared": its shared memory.
            if DebugAutomation.enabled, let demo = ProcessInfo.processInfo.environment["PIOPIO_DEMO_SLACK"] { if demo == "shared" { showingShared = true } else { connectingSlack = true } }
        }
        .onChange(of: engine.searchTarget?.id) { _, _ in openSearchTarget() }
        // It comes alive (design 5a-3): its avatar and colour arrive with a soft ring, here and in the sidebar at once.
        .onChange(of: summary.agent?.draft == true) { was, isDraft in
            guard was, !isDraft else { return }
            withAnimation(.spring(duration: 0.5, bounce: 0.35)) { alive = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { withAnimation(.easeOut(duration: 0.6)) { alive = false } }
        }
        .onReceive(NotificationCenter.default.publisher(for: .transcriptOffer)) { note in
            guard note.object as? String == summary.ref.id else { return }
            switch note.userInfo?["kind"] as? String {
            case "connect-slack": connectSlack()
            case "shared-memory": showingShared = true
            default: break
            }
        }
        .sheet(isPresented: $connectingSlack) { ConnectSlackSheet(engine: engine, summary: summary) }
        .sheet(isPresented: $showingShared) { SharedMemorySheet(engine: engine, summary: summary) }
        .onReceive(NotificationCenter.default.publisher(for: .openAgentRun)) { note in
            guard let id = note.object as? String else { return }
            conversation = id
            tab = .chat
            // A channel it was just let into isn't in the list yet.
            if !people.contains(where: { $0.conversationId == id }), id.hasPrefix("person:") { Task { await load() } }
        }
        .task { await engine.loadCloud() }
        .sheet(isPresented: $confirmingMove) {
            MoveReviewSheet(engine: engine, title: summary.title, ref: summary.ref, toCloud: !inCloud) { move() }
        }
        // Back from Settings with a cloud connected: the question it was going to ask (docs/spec/30 §3.2).
        .task(id: engine.alwaysOnRequest) {
            guard engine.alwaysOnRequest == summary.ref.id else { return }
            engine.alwaysOnRequest = nil
            if engine.cloudConnected, !inCloud { askToMove() }
        }
        .alert(inCloud ? "In your cloud" : "On this Mac", isPresented: Binding(get: { moved != nil }, set: { if !$0 { moved = nil } })) {
            Button("OK") { moved = nil }
        } message: { Text((moved ?? []).joined(separator: "\n\n")) }
        .alert("Couldn't run it now", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK") { problem = nil }
        } message: { Text(problem ?? "") }
        .alert("Keep it always on", isPresented: $noCloud) {
            Button("Set Up Your Cloud") { engine.alwaysOnWaiting = summary.ref.id; openSettings(.cloud) }
            Button("Not Now", role: .cancel) {}
        } message: {
            Text("An agent in your cloud answers and runs its automations with your Mac off. Set up your cloud first: once it's connected, Piopio continues with \(summary.title).")
        }
    }

    @ViewBuilder private var main: some View {
        VStack(spacing: 0) {
            if tab == .setup {
                setupBar
                AgentDefinitionView(engine: engine, summary: summary, section: $setupSection, askInChat: ask)
            } else {
                header
                if let conversation { backBar(conversation) }
                chat
            }
        }
    }

    /// Something to ask it, started in its chat (an automation is set by asking).
    private func ask(_ text: String) {
        engine.thread(summary.ref).composerText = text
        conversation = nil
        tab = .chat
    }

    /// The sheet; its Setup when there's nothing left to connect.
    private func connectSlack() {
        let slack = engine.channels[summary.ref.id]?.channel(.slack)
        if let slack, slack.connected, slack.paired, slack.broken == nil { setupSection = "Where you reach it"; tab = .setup } else { connectingSlack = true }
    }

    private var inCloud: Bool { summary.agent?.location == .cloud }

    private var watching: Bool { BrowserCenter.shared.openPanels.contains(summary.ref.id) }

    /// Opens or closes its browser, in the profile its Setup gives it (so what you sign in to there is its own). The
    /// browser sits beside the chat.
    private func toggleWatch() {
        if inCloud {
            if watching { BrowserCenter.shared.openPanels.remove(summary.ref.id) } else { BrowserCenter.shared.openPanels.insert(summary.ref.id) }
            return
        }
        let session = BrowserCenter.shared.session(summary.ref.id)
        session.isAgent = true
        let profile = def?.tools.browser?.profile == "yours" ? nil : "agent:\(summary.ref.id)"
        if session.profile != profile {
            session.tabs.forEach { session.closeTab($0) }
            session.profile = profile
        }
        if watching { BrowserCenter.shared.openPanels.remove(summary.ref.id); return }
        BrowserCenter.shared.openPanels.insert(summary.ref.id)
    }

    /// The move's question: what it uses and how each part fares there, before anything moves (MoveReviewSheet).
    private func askToMove() { confirmingMove = true }

    private func move() {
        moving = true
        Task {
            defer { moving = false }
            do {
                moved = try await engine.moveAgent(summary.ref, to: inCloud ? .local : .cloud)
                conversation = nil
                await load()
            } catch {
                moved = [(error as? EngineError)?.message ?? error.localizedDescription]
            }
        }
    }

    private func openSearchTarget() {
        guard let target = engine.searchTarget, target.ref.kind == .agent, target.ref.id == summary.ref.id else { return }
        conversation = target.ref.conversationId
        tab = .chat
    }

    private func load() async {
        people = await engine.agentPeople(summary.ref)
        await engine.loadChannels(summary.ref.id)
        runs = await engine.agentRuns(summary.ref)
        if let got = await engine.agentDefinition(summary.ref) {
            def = AgentDef(got.definition)
            instructions = got.instructions
        }
    }

    @ViewBuilder private var chat: some View {
        let person = people.first { $0.conversationId == conversation }
        if let conversation, conversation.hasPrefix("run:") || conversation.hasPrefix("person:place:") || person?.role == .agent {
            AgentRunTranscript(engine: engine, ref: ContainerRef(kind: .agent, id: summary.ref.id, conversationId: conversation))
        } else if let conversation, let person, person.role != .owner {
            AgentChat(engine: engine, ref: ContainerRef(kind: .agent, id: summary.ref.id, conversationId: conversation), simulated: person.name)
        } else {
            AgentChat(engine: engine, ref: summary.ref, simulated: nil, accessory: identityCard ?? brokenChannel)
        }
    }

    /// Slack or Telegram stopped working: Telegram's key is pasted in this chat, so its way back is in Setup.
    private var brokenChannel: AnyView? {
        guard let broken = engine.channels[summary.ref.id]?.broken else { return nil }
        return AnyView(ChannelBrokenCard(agent: summary.title, channel: broken) {
            if broken.id == .slack { connectingSlack = true } else { setupSection = "Where you reach it"; tab = .setup }
        })
    }

    /// Its card once it has set itself up by talking (design 5a-3), until you answer it.
    private var identityCard: AnyView? {
        guard summary.agent?.draft != true, let def, !introSeen.split(separator: ",").contains(Substring(summary.ref.id)) else { return nil }
        let thread = engine.thread(summary.ref)
        _ = thread.revision
        let setUpHere = thread.document.items.contains { if case .result(let r) = $0 { r.card.kind == .setup } else { false } }
        guard setUpHere, (runs?.runs ?? []).isEmpty else { return nil }
        return AnyView(AgentIdentityCard(engine: engine, summary: summary, def: def, runs: runs, rename: {
            setupSection = "What it does"
            tab = .setup
        }, looksGood: {
            introSeen += (introSeen.isEmpty ? "" : ",") + summary.ref.id
            trialRun()
        }, change: {
            introSeen += (introSeen.isEmpty ? "" : ",") + summary.ref.id
        }))
    }

    /// A first run now, so you see how it looks (design 5a-4).
    private func trialRun() {
        Task {
            let schedule = def?.schedules?.first
            _ = try? await engine.agentRunNow(summary.ref, scheduleId: schedule?.id, prompt: schedule == nil ? "Do what you're set up for once, now, so I can see how it looks." : nil, trial: true)
            await load()
        }
    }

    /// Back to your chat from a run, a contact's or another agent's conversation.
    private func backBar(_ conversation: String) -> some View {
        let person = people.first { $0.conversationId == conversation }
        let what = conversation.hasPrefix("run:") ? (runs?.runs.first { "run:\($0.id)" == conversation }.map { "Run · \(HomeView.at($0.firedAt))" } ?? "A run")
            : person.map { $0.role == .agent ? "With \($0.name) (agent)" : $0.role == .place ? "In \($0.name)" : "With \($0.name)" } ?? ""
        return HStack(spacing: 8) {
            Button { self.conversation = nil } label: { Label("Your chat", systemImage: "chevron.left").font(.system(size: 12)) }
                .buttonStyle(.plain).foregroundStyle(Color.dsFg2)
            Text(what).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            Spacer()
        }
        .padding(.horizontal, 20).frame(height: 32)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    /// Who it is, in one line: its face, its name and what it's up to, which open its details; then its browser and the
    /// details.
    private var header: some View {
        HStack(spacing: 6) {
            Button { toggleDetails() } label: {
                HStack(spacing: 10) {
                    AgentFace(summary: summary, size: 28, running: running)
                        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(AgentHue.color(summary.ref.id).opacity(alive ? 0.3 : 0)).padding(-5))
                        .scaleEffect(alive ? 1.12 : 1)
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(spacing: 6) {
                            Text(summary.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
                            if moving { ProgressView().controlSize(.mini) }
                        }
                        Text(statusLine).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(detailsShown ? "Hide the details" : "What it does, what it can use and what it remembers")
            Spacer(minLength: 12)
            if summary.agent?.invalid == true {
                Button("Setup has errors") { tab = .setup }.buttonStyle(PillStyle(compact: true))
            }
            if def?.tools.browser != nil {
                ToolbarIcon(symbol: "globe", label: "Watch", on: watching,
                            help: watching ? "Hide its browser" : inCloud ? "Its browser, live from \(engine.cloud?.kind == .server ? "your server" : "your cloud"): watch it work, sign it in, or take over" : "Its browser: watch it work, sign it in, or take over") {
                    withAnimation(.easeOut(duration: 0.15)) { toggleWatch() }
                }
            }
            ToolbarIcon(symbol: "sidebar.right", label: "Details", on: detailsShown,
                        help: detailsShown ? "Hide the details (⌘I)" : "Details: where it runs, its automations, what it can use and remembers (⌘I)") { toggleDetails() }
                .keyboardShortcut("i", modifiers: .command)
        }
        .padding(.leading, sidebar.collapsed ? Shell.collapsedLeading(fullScreen: sidebar.fullScreen) - CardLayout.margin : 16)
        .padding(.trailing, 10)
        .frame(height: 52)
        .contentShape(Rectangle())
        .gesture(WindowDragGesture())
        .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    private func toggleDetails() {
        withAnimation(.easeOut(duration: 0.15)) {
            // With its browser in the panel, the details swap it out rather than hiding a column you can't see.
            if watching { BrowserCenter.shared.openPanels.remove(summary.ref.id); showDetails = true } else { showDetails = !detailsShown }
            detailsAutoHidden = false
        }
    }

    /// The full setup's own line: the way back to the chat.
    private var setupBar: some View {
        PageHeader {
            HStack(spacing: 8) {
                Button { tab = .chat } label: { Label(summary.title, systemImage: "chevron.left").font(.system(size: 13)) }
                    .buttonStyle(.plain).foregroundStyle(Color.dsFg2).help("Back to its chat")
                    .keyboardShortcut(.cancelAction)
                Text("Setup").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
            }
        } actions: { EmptyView() }
        .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    private var running: Bool { engine.liveStatus[summary.ref.key] == .running }

    /// "Working…", "Paused", "Next: Morning check, tomorrow 8:00", or what it's for; a new agent's question while it
    /// learns its job.
    private var statusLine: String {
        if summary.agent?.draft == true { return AgentQuickReplies.question(engine.thread(summary.ref).document.items) ?? "Learning its job" }
        if running { return "Working…" }
        if let broken = engine.channels[summary.ref.id]?.broken { return "\(broken.name) isn't working" }
        if summary.agent?.status?.paused == true { return "Paused" }
        let next = engine.automations.filter { $0.runsAs == summary.ref.id && $0.enabled }.compactMap { a in a.next.map { (a.name, $0) } }.min { $0.1 < $1.1 }
        if let next { return "Next: \(next.0), \(MainSidebar.when(Date(timeIntervalSince1970: next.1 / 1000).ISO8601Format()))" }
        return summary.agent?.description ?? def?.description ?? "Ready when you message it"
    }

    /// Its other conversations, export, Finder: the panel's More.
    @ViewBuilder private var moreItems: some View {
        let others = people.filter { $0.role != .owner }
        if !others.isEmpty {
            Menu("Conversations") {
                Button("Yours") { conversation = nil; tab = .chat }
                ForEach(others) { p in Button(p.role == .agent ? "\(p.name) (agent)" : p.name) { conversation = p.conversationId; tab = .chat } }
            }
            Divider()
        }
        ExportMenuItems(engine: engine, ref: shownRef, noun: shownNoun)
        Divider()
        Button("Reveal Definition in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: summary.agent?.folder ?? "")]) }
    }

    /// The conversation on screen, which Export takes (docs/design/export 2A): yours, a contact's, another agent's, a run.
    private var shownRef: ContainerRef {
        guard let conversation else { return summary.ref }
        return ContainerRef(kind: .agent, id: summary.ref.id, conversationId: conversation)
    }

    private var shownNoun: String {
        guard let conversation else { return "Chat" }
        if conversation.hasPrefix("run:") { return "This Run" }
        return people.first { $0.conversationId == conversation }.map { $0.role == .place ? "Conversation in \($0.name)" : "Conversation with \($0.name)" } ?? "Conversation"
    }

    /// One of its automations now; in your cloud, one of its schedules there. What goes wrong is said, not swallowed.
    private func runNow(_ id: String) {
        Task {
            do {
                if inCloud {
                    _ = try await engine.agentRunNow(summary.ref, scheduleId: id, prompt: nil)
                } else {
                    _ = try await engine.runAutomation(id)
                }
            } catch {
                problem = (error as? EngineError)?.message ?? error.localizedDescription
            }
            conversation = nil
            tab = .chat
            await load()
        }
    }
}


/// "anthropic/claude-…" is an OpenRouter id; other providers are written "provider:model".
func modelRef(_ id: String?) -> ModelRef? {
    guard let id else { return nil }
    if let colon = id.firstIndex(of: ":") { return ModelRef(provider: String(id[..<colon]), id: String(id[id.index(after: colon)...])) }
    return ModelRef(provider: "openrouter", id: id)
}

func modelString(_ ref: ModelRef) -> String { ref.provider == "openrouter" ? ref.id : "\(ref.provider):\(ref.id)" }

/// A person's conversation with its composer: the owner's chat, or the simulator talking as a contact.
struct AgentChat: View {
    let engine: EngineController
    let ref: ContainerRef
    /// Set when you talk as a contact through the channel simulator.
    let simulated: String?
    /// Shown above the composer (a new agent's identity card).
    var accessory: AnyView?

    var body: some View {
        let thread = engine.thread(ref)
        ZStack(alignment: .bottom) {
            TranscriptView(document: thread.document)
            VStack(spacing: 6) {
                if let simulated {
                    Text("Simulator: you are writing as \(simulated). The agent treats it as their message.")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                if let accessory { accessory.padding(.horizontal, 40) }
                // Answers to tap while a new agent learns its job (docs/spec/21 D4).
                if simulated == nil, ref.conversationId == nil { AgentQuickReplies(thread: thread).padding(.horizontal, 40) }
                Composer(engine: engine, thread: thread)
                    .frame(maxWidth: DS.column)
                    .padding(.horizontal, 32)
                    .padding(.bottom, 20)
            }
        }
        // Keyed by the model too: after a move to or from the cloud the app makes a new one, which must open.
        .task(id: "\(ref.key)#\(ObjectIdentifier(thread).hashValue)") { await thread.open() }
        .id(ref.key)
    }
}

/// A run's conversation: the prompt, its steps and answer. Runs can't be written to.
struct AgentRunTranscript: View {
    let engine: EngineController
    let ref: ContainerRef

    var body: some View {
        let thread = engine.thread(ref)
        TranscriptView(document: thread.document)
            .task(id: ref.key) { await thread.open() }
            .id(ref.key)
    }
}

/// The agent's memory by partition (ME3): facts and messages with where they came from; pin, delete, add.
struct AgentMemoryView: View {
    let engine: EngineController
    let summary: SessionSummary
    @State private var info: AgentMemoryResult?
    @State private var partition: String = "owner"
    @State private var records: [MemoryRecordInfo] = []
    @State private var limited = false
    @State private var newFact = ""
    @State private var factsOnly = true

    private var bank: String? { info?.partitions.first { $0.id == partition }?.bank }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                NeutralSegmented(selection: $partition, options: (info?.partitions ?? []).map { ($0.id, $0.label) }).fixedSize()
                Toggle("Facts only", isOn: $factsOnly).toggleStyle(.checkbox).font(.system(size: 12))
                Spacer()
                Text(info?.provider == "builtin" ? "Built-in memory" : info?.provider == "cloud" ? "Kept in your cloud" : "Provider: \(info?.provider ?? "")").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            HStack {
                TextField("Add a fact to this partition", text: $newFact).textFieldStyle(.roundedBorder).onSubmit(add)
                Button("Add") { add() }.buttonStyle(PillStyle(compact: true)).disabled(newFact.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            if limited { Text("This provider can't list what it stores.").font(.system(size: 12)).foregroundStyle(Color.dsAmber) }
            List(records.filter { !factsOnly || $0.kind != "message" }) { r in
                HStack(alignment: .top, spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.text).font(.system(size: 13)).textSelection(.enabled)
                        Text([r.kind, r.createdBy == "agent" ? "by the agent" : r.createdBy == "user" ? "by you" : "learned", r.source?.title, BuildSessionView.relative(r.at)].compactMap { $0 }.joined(separator: " · "))
                            .font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                    }
                    Spacer()
                    Button { pin(r) } label: { Image(systemName: r.pinned == true ? "pin.fill" : "pin").font(.system(size: 11)) }
                        .buttonStyle(.plain).foregroundStyle(r.pinned == true ? Color.dsLink : Color.dsFg3).help("Pinned facts are always in the agent's notes")
                    Button { forget(r) } label: { Image(systemName: "trash").font(.system(size: 11)) }.buttonStyle(.plain).foregroundStyle(Color.dsFg3)
                }
                .padding(.vertical, 2)
            }
        }
        .padding(16)
        .task(id: summary.updatedAt) {
            info = await engine.agentMemory(summary.ref)
            await load()
        }
        .onChange(of: partition) { _, _ in Task { await load() } }
    }

    private func load() async {
        guard let info, let bank else { return }
        let result = await engine.memoryList(provider: info.provider, bank: bank)
        records = result?.records ?? []
        limited = result?.limited ?? false
    }

    private func add() {
        guard let info, let bank else { return }
        let text = newFact.trimmingCharacters(in: .whitespaces)
        newFact = ""
        run {
            try await engine.spaceCall("memory.add", MemoryAddParams(provider: info.provider, bank: bank, text: text))
            await load()
        }
    }

    private func pin(_ r: MemoryRecordInfo) {
        guard let info, let bank else { return }
        run {
            try await engine.spaceCall("memory.update", MemoryUpdateParams(provider: info.provider, bank: bank, id: r.id, pinned: !(r.pinned ?? false)))
            await load()
        }
    }

    private func forget(_ r: MemoryRecordInfo) {
        guard let info, let bank else { return }
        run {
            try await engine.spaceCall("memory.forget", MemoryIdParams(provider: info.provider, bank: bank, id: r.id))
            await load()
        }
    }
}

/// An agent's icon: its emoji in a tile; click for a grid of common ones, or type any emoji.
struct AvatarPicker: View {
    @Binding var avatar: String
    /// The button's size: 32 × 28 in forms, 44 × 44 on the start page.
    var size = CGSize(width: 32, height: 28)
    @State private var open = false
    @State private var typed = ""

    /// Line icons (SF Symbols), stored as "symbol:<name>". An emoji can still be typed.
    private static let choices = ["sun.max", "calendar", "envelope", "figure.run", "house", "binoculars", "books.vertical", "brain",
                                  "lightbulb", "note.text", "cart", "banknote", "fork.knife", "leaf", "headphones", "airplane",
                                  "suitcase", "bird", "cpu", "moon.stars", "pawprint", "bolt", "bell", "heart"].map { "symbol:" + $0 }

    var body: some View {
        Button { open = true } label: {
            Group {
                if avatar.isEmpty { Image(systemName: "face.smiling").font(.system(size: size.height * 0.5)).foregroundStyle(Color.dsFg3) }
                else { AvatarGlyph(avatar: avatar, size: size.height * 0.55, color: .dsFg) }
            }
            .frame(width: size.width, height: size.height)
            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: size.height > 40 ? 12 : 7, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: size.height > 40 ? 12 : 7, style: .continuous).strokeBorder(open ? Color.dsAccentLine : Color.dsLine, lineWidth: open ? 1 : 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Choose an icon")
        .accessibilityLabel("Choose an icon")
        .task {
            // PIOPIO_DEMO_AVATAR_PICKER=1: open the grid (captures).
            if ProcessInfo.processInfo.environment["PIOPIO_DEMO_AVATAR_PICKER"] == "1" { try? await Task.sleep(for: .seconds(2)); open = true }
        }
        .popover(isPresented: $open, arrowEdge: .bottom) {
            VStack(alignment: .leading, spacing: 10) {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(32), spacing: 4), count: 6), spacing: 4) {
                    ForEach(Self.choices, id: \.self) { choice in
                        Button { pick(choice) } label: {
                            AvatarGlyph(avatar: choice, size: 18, color: .dsFg).frame(width: 32, height: 32)
                                .background(choice == avatar ? Color.dsAccentSoft : .clear, in: RoundedRectangle(cornerRadius: 7))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(AvatarGlyph.symbol(choice) ?? choice)
                    }
                }
                HStack(spacing: 6) {
                    TextField("Or type any emoji", text: $typed)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12))
                        .onSubmit { if let first = typed.first { pick(String(first)) } }
                    if !avatar.isEmpty {
                        Button("None") { pick("") }.buttonStyle(PillStyle(compact: true))
                    }
                }
            }
            .padding(12)
            .frame(width: 236)
        }
    }

    private func pick(_ emoji: String) {
        avatar = emoji
        typed = ""
        open = false
    }
}

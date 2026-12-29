import PiopioKit
import PiopioTranscript
import SwiftUI

/// Home, the landing screen and the one start (docs/spec/18 §4, design docs/design/home 3a): the date and a greeting,
/// the box where you write with piopio perched on it, then one panel with three tabs: what's waiting on you (with its
/// action in the row), what happened while you were away, and today, as a timeline of every routine, agents' and
/// projects'. A tab shows only with something in it. With nothing in any of them (3b), the box moves to the middle of
/// the page and one quiet line says so.
struct HomeView: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var agenda: HomeAgenda? = HomeView.lastAgenda
    /// The agenda from the last visit: coming back to Home doesn't flash the empty state while it loads.
    @MainActor private static var lastAgenda: HomeAgenda?
    /// Your last visit: "While you were away" starts there.
    @AppStorage("homeLastVisit") private var lastVisit = ""
    /// The tab you picked; the first one with something in it until then.
    @State private var tab: Tab?
    /// The waiting row that's open (its full card), and whether all of them show.
    @State private var expanded: String?
    /// The first row opened by itself, or its moment passed: from then on only you open rows (docs/spec/59 §2.1).
    @State private var openedFirst = false
    @State private var showAll = false
    /// What a notification or the menu bar's Inbox pointed at: Home opens that row.
    @AppStorage("inboxFocus") private var focus = ""
    @State private var height: CGFloat = 0
    /// The box is a temporary chat (docs/spec/14 M4), turned on by the corner button.
    @State private var temporary = false
    /// The box's target: the corner button shows with no project only.
    @AppStorage("homeTarget") private var targetRaw = "chat"
    private let piopio = Piopio.shared

    enum Tab: Hashable, CaseIterable {
        case waiting, away, today
        var title: String {
            switch self {
            case .waiting: "Waiting on you"
            case .away: "While you were away"
            case .today: "Today"
            }
        }
    }

    /// Home's coordinate space: where the pointer is, for piopio's eyes.
    static let space = "home"

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                if isEmpty { empty } else { normal }
            }
            .coordinateSpace(.named(Self.space))
            .temporaryCorner($temporary, shown: targetRaw == "chat")
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .onContinuousHover(coordinateSpace: .named(Self.space)) { phase in
                if case .active(let point) = phase { piopio.pointer(point) }
            }
            .task {
                let since = lastVisit.isEmpty ? nil : lastVisit
                agenda = await engine.homeAgenda(since: since)
                Self.lastAgenda = agenda
            }
            .task {
                // Re-read the clock each minute: piopio's mood and the greeting follow it.
                while !Task.isCancelled {
                    piopio.refreshMood()
                    try? await Task.sleep(for: .seconds(60))
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in piopio.refreshMood() }
            .task(id: focus) { reveal(proxy); openFirst() }
            .onChange(of: engine.needsYouCount) { reveal(proxy); openFirst() }
            .task {
                // What waits is still loading right after Piopio opens.
                try? await Task.sleep(for: .seconds(3))
                openedFirst = true
            }
        }
        .onAppear { engine.leftHome(false) }
        .onDisappear { lastVisit = ISO8601DateFormatter().string(from: .now); engine.leftHome(true) }
    }

    /// Opens and scrolls to the row a notification pointed at, once it's there. Factory notifications go straight to Factories.
    private func reveal(_ proxy: ScrollViewProxy) {
        guard !focus.isEmpty else { return }
        let entries = Array(engine.needsYou.reversed())
        guard let i = entries.firstIndex(where: { $0.matches(focus) }) else { return }
        focus = ""
        if let d = entries[i].decision, d.source.kind == .factory {
            FactoryReviewFocus.open(job: d.source.ref)
            return
        }
        tab = .waiting
        if i >= Self.shown { showAll = true }
        expanded = entries[i].id
        withAnimation { proxy.scrollTo(entries[i].id, anchor: .center) }
    }

    /// The first non-factory row starts open when what it holds is read before it's answered (59 WCQ1).
    private func openFirst() {
        let nonFactory = engine.needsYou.filter { $0.decision?.source.kind != .factory }
        guard !openedFirst, let first = nonFactory.last else { return }
        openedFirst = true
        if expanded == nil, first.decision?.isReviewed == true { expanded = first.id }
        // Captures: PIOPIO_DEMO_HOME_ROW=<n> opens that row, counted from the top.
        if DebugAutomation.enabled, let n = ProcessInfo.processInfo.environment["PIOPIO_DEMO_HOME_ROW"].flatMap(Int.init) { expanded = nonFactory.reversed().dropFirst(n - 1).first?.id }
    }

    /// Rows before "Show N more".
    static let shown = 5

    // MARK: Layout

    /// 3a: the greeting and the box, then the tabs.
    private var normal: some View {
        VStack(alignment: .leading, spacing: 36) {
            top(AskBox.Perch(model: piopio, size: 47, trailing: 28, top: 40))
            if !tabs.isEmpty { panel }
        }
        .frame(maxWidth: 660)
        .padding(.horizontal, 32)
        .padding(.top, 72)
        .padding(.bottom, 48)
        .frame(maxWidth: .infinity)
    }

    /// 3b: only the prompt, in the middle (nudged up), and one line that all is quiet.
    private var empty: some View {
        VStack(alignment: .leading, spacing: 0) {
            top(AskBox.Perch(model: piopio, size: 56, trailing: 26, top: 44))
            Text("All quiet. When something needs you, it'll show up here.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            .padding(.top, 18)
            .padding(.leading, 6)
        }
        .frame(maxWidth: 620)
        .padding(.horizontal, 32)
        .padding(.vertical, 48)
        .frame(maxWidth: .infinity, minHeight: height)
        .offset(y: -60)
    }

    private func top(_ perch: AskBox.Perch) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            VStack(alignment: .leading, spacing: 4) {
                Text(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide))).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                Text(piopio.mood.greeting(name: Self.firstName, date: .now)).font(.system(size: 28, weight: .semibold)).tracking(-0.8).foregroundStyle(Color.dsFg)
            }
            AskBox(engine: engine, item: $item, perch: perch, temporary: $temporary, asks: true)
        }
    }

    static func salutation(_ date: Date = .now) -> String { PiopioMood.salutation(date) }

    static var firstName: String {
        NSFullUserName().split(separator: " ").first.map(String.init) ?? NSUserName()
    }

    // MARK: Tabs

    private var hasAway: Bool { !(agenda?.away ?? []).isEmpty }
    private var hasToday: Bool { !(agenda?.today ?? []).isEmpty || (agenda?.held ?? 0) > 0 }
    private var waitingCount: Int { engine.needsYou.count }

    /// The tabs with something in them.
    private var tabs: [Tab] {
        Tab.allCases.filter { t in
            switch t {
            case .waiting: waitingCount > 0 || !engine.answered.isEmpty
            case .away: hasAway
            case .today: hasToday
            }
        }
    }

    /// Nothing waiting, nothing while you were away, nothing today (once the agenda is in).
    private var isEmpty: Bool { agenda != nil && tabs.isEmpty }

    private var current: Tab { tab.flatMap { tabs.contains($0) ? $0 : nil } ?? tabs.first ?? .waiting }

    private var panel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HomeTabs(tabs: tabs, selected: current, count: waitingCount) { t in tab = t }
            VStack(alignment: .leading, spacing: 0) {
                switch current {
                case .waiting: waiting
                case .away: away
                case .today: today
                }
            }
            .padding(6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.composer, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.composer, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
        }
    }

    // MARK: Waiting on you

    /// What waits, and what you answered this visit where its row was (docs/spec/59 §2.3).
    private enum Row: Identifiable {
        case waiting(NeedsYouEntry), answered(AnsweredLine)
        var id: String {
            switch self {
            case .waiting(let e): e.id
            case .answered(let l): "answered:\(l.id)"
            }
        }
        var at: String {
            switch self {
            case .waiting(let e): e.at
            case .answered(let l): l.decision.at
            }
        }
    }

    private func rows(_ entries: [NeedsYouEntry]) -> [Row] {
        let waiting = Set(engine.decisions.map(\.id))
        return (entries.map(Row.waiting) + engine.answered.filter { !waiting.contains($0.id) }.map(Row.answered)).sorted { $0.at > $1.at }
    }

    @ViewBuilder private var waiting: some View {
        let all = Array(engine.needsYou.reversed())
        let factoryEntries = all.filter { $0.decision?.source.kind == .factory }
        let entries = all.filter { $0.decision?.source.kind != .factory }
        if !factoryEntries.isEmpty {
            factorySummaryRow(factoryEntries)
        }
        ForEach(rows(showAll ? entries : Array(entries.prefix(Self.shown)))) { row in
            switch row {
            case .waiting(let entry): WaitingItem(engine: engine, entry: entry, item: $item, expanded: $expanded).id(entry.id)
            case .answered(let line): AnsweredRow(engine: engine, line: line, item: $item)
            }
        }
        if entries.count > Self.shown {
            Button(showAll ? "Show fewer" : "Show \(entries.count - Self.shown) more") { withAnimation(.snappy(duration: 0.18)) { showAll.toggle() } }
                .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                .contentShape(Rectangle())
        }
    }

    /// One calm grouped row for all waiting factory items so PRs never crowd Home (docs/design/factories-simplify.md).
    private func factorySummaryRow(_ entries: [NeedsYouEntry]) -> some View {
        let ready = entries.count { $0.decision?.title == "Ready to ship" || $0.decision?.title == "Trial done" }
        let questions = entries.count { $0.decision?.title == "Needs clarifying" }
        let other = entries.count - ready - questions
        let parts = [
            ready > 0 ? "\(ready) ready to merge" : nil,
            questions > 0 ? "\(questions) \(questions == 1 ? "question" : "questions")" : nil,
            other > 0 ? "\(other) \(other == 1 ? "decision" : "decisions")" : nil,
        ].compactMap { $0 }.joined(separator: ", ")
        return Button { FactoryReviewFocus.open() } label: {
            HStack(spacing: 12) {
                WaitingDot()
                VStack(alignment: .leading, spacing: 2) {
                    Text("Factories · \(entries.count) waiting for you")
                        .font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg)
                    if !parts.isEmpty {
                        Text(parts).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                }
                Spacer(minLength: 10)
                Text("Review ›").font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.accentColor)
            }
            .padding(.horizontal, 12).padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(HomeRowStyle())
    }

    // MARK: While you were away

    @ViewBuilder private var away: some View {
        ForEach(Array((agenda?.away ?? []).prefix(6).enumerated()), id: \.offset) { _, line in
            Button { open(line.source, automation: line.automation) } label: {
                HStack(spacing: 12) {
                    Text(String(line.source.name.prefix(1)).uppercased())
                        .font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2)
                        .frame(width: 28, height: 28)
                        .background(Color.dsChip, in: Circle())
                    (Text(line.source.name).fontWeight(.medium) + Text(line.automation == nil ? " \(line.text)" : " · \(line.text)"))
                        .font(.system(size: 13)).foregroundStyle(line.quiet ? Color.dsFg3 : Color.dsFg)
                        .lineLimit(2).multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    // A dot only for what failed.
                    if line.failed == true { Circle().fill(StatusTone.failed.dot).frame(width: 6, height: 6).accessibilityLabel("Failed") }
                    Text(Self.clock(line.at)).font(.system(size: 12).monospacedDigit()).foregroundStyle(Color.dsFg2)
                        .frame(minWidth: 38, alignment: .trailing)
                }
                .padding(.horizontal, 12).padding(.vertical, 11)
                .contentShape(Rectangle())
            }
            .buttonStyle(HomeRowStyle())
        }
    }

    // MARK: Today

    @ViewBuilder private var today: some View {
        let rows = agenda?.today ?? []
        ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
            // Past midnight: what's next tomorrow, under a divider.
            if row.tomorrow == true, i == 0 || rows[i - 1].tomorrow != true {
                Text("Tomorrow").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2).padding(.leading, 12).padding(.top, 10).padding(.bottom, 2)
            }
            timelineRow(row)
        }
        if let held = agenda?.held, held > 0 {
            Text("\(held) message\(held == 1 ? "" : "s") held until quiet hours end").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 6)
        }
    }

    /// A timeline row: the time ("now" while it runs, "any" for an event), what, and whose on the right. Past rows are
    /// grey with ✓ or ⚠; the running one is highlighted.
    private func timelineRow(_ row: HomeAgenda.Today) -> some View {
        let past = [.done, .failed, .skipped].contains(row.state)
        let now = row.state == .running
        // An agent's own schedule has no label: the row is the agent.
        let label = row.label.isEmpty ? row.source.name : row.label.capitalizedFirst
        let origin = row.label.isEmpty ? row.source.kind.rawValue : row.source.name
        let mark = row.state == .done ? " ✓" : row.state == .failed ? " ⚠" : ""
        return Button { open(row.source, automation: row.automation) } label: {
            HStack(spacing: 12) {
                Text(now ? "now" : row.at.map(Self.clock) ?? "any")
                    .font(.system(size: 12, weight: now ? .semibold : .regular).monospacedDigit())
                    .foregroundStyle(now ? Color.accentColor : past ? Color.dsFg3.opacity(0.8) : Color.dsFg2)
                    .lineLimit(1).minimumScaleFactor(0.8)
                    .frame(width: 48, alignment: .leading)
                (Text(label).foregroundStyle(past ? Color.dsFg3 : Color.dsFg).fontWeight(now ? .semibold : .regular) + Text(mark).foregroundStyle(Color.dsFg3))
                    .font(.system(size: 13)).lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                Text(origin).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(now ? Color.accentColor.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(HomeRowStyle())
    }

    /// A line that belongs to an automation opens it (docs/spec/27 AU10); else its agent or project.
    private func open(_ source: HomeAgenda.Source, automation: String? = nil) {
        if let automation { item = .automation(automation); return }
        switch source.kind {
        case .agent: item = .agent(source.id)
        case .piopio: item = .automations("piopio")
        default: item = .project(source.id)
        }
    }

    /// "8:00" in your time.
    static func clock(_ iso: String) -> String {
        let date = MainSidebar.date(iso)
        return date.formatted(date: .omitted, time: .shortened)
    }

    /// "11h", "6d", "now".
    static func age(_ iso: String) -> String {
        let seconds = Date().timeIntervalSince(MainSidebar.date(iso))
        if seconds < 60 { return "now" }
        if seconds < 3600 { return "\(Int(seconds / 60))m" }
        if seconds < 86_400 { return "\(Int(seconds / 3600))h" }
        return "\(Int(seconds / 86_400))d"
    }

    /// "Tomorrow at 8:00", "Today at 21:00", "Tue at 8:00".
    static func at(_ iso: String) -> String {
        let when = MainSidebar.when(iso)
        guard let space = when.firstIndex(of: " ") else { return when.capitalizedFirst }
        let day = when[..<space], time = when[when.index(after: space)...]
        return time.contains(":") ? "\(day.capitalized) at \(time)" : when.capitalizedFirst
    }
}

/// Home's tabs (design 3a): a segmented control on the left, "Waiting on you" carries its
/// count.
private struct HomeTabs: View {
    let tabs: [HomeView.Tab]
    let selected: HomeView.Tab
    let count: Int
    let select: (HomeView.Tab) -> Void

    var body: some View {
        // One tab has nothing to pick between: its name as a heading (ux-ui audit 2026-12-12).
        if tabs.count == 1, let only = tabs.first {
            HStack(spacing: 6) {
                Text(only.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg2)
                if only == .waiting, count > 0 {
                    WaitingCount(count)
                }
            }
            .padding(.leading, 4)
            .accessibilityAddTraits(.isHeader)
        } else {
            segments
        }
    }

    private var segments: some View {
        NeutralSegmented(selection: Binding(get: { selected }, set: { t in withAnimation(.snappy(duration: 0.18)) { select(t) } }),
                         options: tabs.map { ($0, $0.title) }, count: { $0 == .waiting ? count : 0 })
            .fixedSize()
    }
}

/// A status tile (design 3a): 28pt, tinted, with an 8pt dot.
struct StatusTile: View {
    let tone: StatusTone

    var body: some View {
        RoundedRectangle(cornerRadius: 8, style: .continuous).fill(tone.tint)
            .frame(width: 28, height: 28)
            .overlay { if tone == .waiting { WaitingDot(size: 8) } else { Circle().fill(tone.dot).frame(width: 8, height: 8) } }
    }
}

/// A clickable row on Home: a faint fill on hover, radius 10.
struct HomeRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { HomeRowBody(configuration: configuration) }
}

private struct HomeRowBody: View {
    let configuration: ButtonStyleConfiguration
    @State private var hovering = false

    var body: some View {
        configuration.label
            .background(hovering || configuration.isPressed ? Color.dsChip.opacity(0.45) : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .onHover { hovering = $0 }
    }
}

/// The one start (docs/spec/18 §4): write, and choose where it goes in the box itself. No project is a chat; a project
/// with a folder is a conversation there, with permissions (Read only, Ask, Auto-edit, Full auto) said in a chip and in
/// a line under the box; an agent gets the message. One Return sends it, whatever the target.
struct AskBox: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    /// On a project's page (18 §18): the box starts in that project, with its own target and draft, apart from Home's.
    var projectId: String?
    /// The line under the box (where it goes, what it may do). The New conversation page puts it in the permissions'
    /// tooltip instead (18 §20).
    var showsWhere = true
    /// The New conversation page's box: a little larger, and a placeholder that doesn't repeat the title.
    var prominent = false
    /// Home's box: piopio sits on its top edge, looks down while you type and hops when you send.
    var perch: Perch?
    /// Home's own box takes what waits as tokens (docs/spec/59 WC13).
    var asks = false
    /// The New conversation page's suggestions: what's written here, both ways.
    var written: Binding<String>?
    @State private var text = ""
    /// A restored draft isn't typing.
    @State private var restoring = false
    /// "chat", "project:<id>" or "agent:<id>"; the start routes set it (⌘N, ⌘O, a project's +).
    /// Back to "chat" (no project) after each send, so a loose question never lands in the last project.
    @AppStorage private var targetRaw: String

    /// Where piopio sits: `trailing` from the box's right edge, its top `top` above the box's.
    struct Perch {
        let model: Piopio
        var size: CGFloat
        var trailing: CGFloat
        var top: CGFloat
    }

    init(engine: EngineController, item: Binding<SidebarItem>, projectId: String? = nil, showsWhere: Bool = true, prominent: Bool = false, perch: Perch? = nil, temporary: Binding<Bool> = .constant(false), asks: Bool = false, written: Binding<String>? = nil) {
        self.engine = engine
        self.asks = asks
        self.written = written
        _item = item
        temporaryBinding = temporary
        self.projectId = projectId
        self.showsWhere = showsWhere
        self.prominent = prominent
        self.perch = perch
        _targetRaw = AppStorage(wrappedValue: projectId.map { "project:" + $0 } ?? "chat", projectId.map { "projectBoxTarget:" + $0 } ?? "homeTarget")
    }

    /// Where the draft is kept: Home's box and the start pages share "home"; a project page has its own.
    private var draftKey: String { projectId.map { "project:" + $0 } ?? "home" }
    @State private var pendingChat: ContainerRef?
    @State private var sending = false
    @State private var sendError: String?
    @State private var mode: ApprovalMode?
    @State private var workOn = WorkOnDraft()
    @State private var placing = false
    /// The project's git: its branches, and what isn't committed. Only for a project with git.
    @State private var git: GitModel?
    @State private var recent: [RecentFolder] = []
    @State private var picking = false
    /// Start in Plan: the agent proposes a plan before it changes anything (folder projects).
    @State private var plan = false
    /// A temporary chat (docs/spec/14 M4): no project only, for this one chat. The page owns it (its corner button, the
    /// TemporaryCornerButton); New Temporary Chat (⌃⌘N) turns it on through the box.
    private let temporaryBinding: Binding<Bool>
    private var temporary: Bool {
        get { temporaryBinding.wrappedValue }
        nonmutating set { temporaryBinding.wrappedValue = newValue }
    }
    /// Set by New Temporary Chat before the start page shows, so the box it opens starts temporary.
    @MainActor static var nextIsTemporary = false
    private var target: Target {
        get {
            if targetRaw.hasPrefix("project:") { return .project(String(targetRaw.dropFirst(8))) }
            if targetRaw.hasPrefix("agent:") { return .agent(String(targetRaw.dropFirst(6))) }
            return .chat
        }
        nonmutating set {
            switch newValue { case .chat: targetRaw = "chat"; case .project(let id): targetRaw = "project:" + id; case .agent(let id): targetRaw = "agent:" + id }
            pendingChat = nil
        }
    }
    /// The draft as you see it: text, files and where it goes, all saved together so it comes back whole (docs/ux-ui
    /// audit 2026-12-12: a draft came back from Library without its README). A temporary chat's draft (no project) is
    /// kept in memory only, with its mode, and never written to disk: leaving Home and coming back keeps it temporary,
    /// and quitting Piopio discards it.
    private func saveHomeDraft() {
        let draft = ComposerDraft(text: text, attachments: attachments.map(\.attachment), destination: pendingChat)
        let store = DraftStore(home: engine.home)
        let key = draftKey
        if projectId == nil, temporary, target == .chat {
            Self.temporaryDraft = draft.text.isEmpty && draft.attachments.isEmpty ? nil : draft
            homeDraftSave?.cancel()
            do { try store.save(ComposerDraft(), for: key) } catch { sendError = "Couldn't clear the saved draft: \(error.localizedDescription)" }
            return
        }
        if projectId == nil { Self.temporaryDraft = nil }
        // Attachments can be large (images as base64): encode off the main actor, once typing pauses.
        homeDraftSave?.cancel()
        homeDraftSave = Task {
            do {
                try await Task.sleep(for: .milliseconds(200))
                try await Self.draftWriter(store).save(draft, for: key)
            } catch is CancellationError {} catch {
                sendError = "Couldn't save this draft: \(error.localizedDescription)"
            }
        }
    }
    @State private var homeDraftSave: Task<Void, Never>?
    /// A temporary chat's draft, for this run of Piopio only (see `saveHomeDraft`).
    @MainActor private static var temporaryDraft: ComposerDraft?
    @MainActor private static var writers: [URL: DraftWriter] = [:]
    /// One writer per store, so saves land in order.
    @MainActor private static func draftWriter(_ store: DraftStore) -> DraftWriter {
        if let w = writers[store.directory] { return w }
        let w = DraftWriter(store: store)
        writers[store.directory] = w
        return w
    }
    @State private var showModels = false
    @State private var attachments: [PendingAttachment] = []
    @State private var model: ModelRef?
    @FocusState private var focused: Bool

    enum Target: Hashable { case chat, project(String), agent(String) }

    private var areas: AreaSet { Areas.shared.set }

    private var project: ProjectInfo? {
        if case .project(let id) = target { return engine.projects.first { $0.id == id && $0.missing != true } }
        return nil
    }

    private var agent: SessionSummary? {
        if case .agent(let id) = target { return engine.agents.first { $0.ref.id == id } }
        return nil
    }

    /// The permissions this conversation starts with: chosen here, else the project's own. Without Build (the area is
    /// off), folders are Read only (18 §7).
    private var buildOn: Bool { areas.contains(.build) }
    private var effectiveMode: ApprovalMode { buildOn ? (mode ?? project?.approvalMode ?? .autoEdit) : .readOnly }

    /// What you're asking about, here.
    private var asking: [AskingItem] { asks ? engine.asking : [] }
    private var askingLine: AskingWords { AskingWords(asking, waiting: engine.needsYou) }
    private var refusesAsking: Bool { agent != nil && !asking.isEmpty }

    private var placeholder: String {
        if !asking.isEmpty, agent == nil { return askingLine.placeholder }
        if prominent, project != nil { return "Ask, or describe a task…" }
        if let project { return "What should we do in \(project.name)?" }
        if let agent { return "Message \(agent.title)…" }
        return "Ask anything, or @ a project or an agent…"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(spacing: 0) {
            // What went wrong, glued to the top of the box (docs/design/grey "Composer notice").
            if let sendError {
                ComposerNoticeStrip(notice: ComposerNotice(id: "send", symbol: "exclamationmark.triangle", title: sendError, dismiss: { self.sendError = nil }))
            }
            VStack(alignment: .leading, spacing: 14) {
                if !asking.isEmpty { AskingTokens(engine: engine) }
                TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(Color.dsFg2), axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 15))
                    .lineLimit(1...6)
                    .focused($focused)
                    .onSubmit(send)
                    .padding(.horizontal, 4)
                if !attachments.isEmpty { attachmentTiles }
                // Attach, where it goes (18 §16) as a pill and permissions on the left; the model, muted, and send on
                // the right (docs/design/home 3a).
                HStack(spacing: 8) {
                    AttachButton(pick: attach, help: "Add files, photos or PDFs (⌘U)", size: 28)
                    targetMenu
                    if project != nil {
                        if buildOn { permissionsMenu } else { Text(ApprovalMode.readOnly.title).font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.horizontal, 6) }
                    }
                    Spacer(minLength: 6)
                    if agent == nil {
                        Button { showModels = true } label: {
                            if let m = engine.model(model ?? defaultModel) { ModelLabel(model: m, engine: engine) } else { Text(modelLabel) }
                        }
                            .buttonStyle(ComposerChipStyle(muted: true))
                            .popover(isPresented: $showModels, arrowEdge: .bottom) {
                                ModelPicker(engine: engine, selected: model ?? defaultModel, role: project != nil ? .build : .chat, agents: true) { m in model = m; showModels = false }
                            }
                    }
                    SendButton(enabled: !sending && !refusesAsking && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, size: 30, action: send)
                        .accessibilityLabel(sendLabel)
                        .keyboardShortcut(.return, modifiers: .command)
                }
                .font(.system(size: 13))
            }
            .padding(.top, 16)
            .padding(.horizontal, 16)
            .padding(.bottom, 12)
            }
            .askBoxCard()
            // Sending moves this box into the conversation's composer (the same morph the start pages used).
            .composerMorph()
            .overlay(alignment: .topTrailing) {
                if let perch {
                    // Its bubble beside it, on its left, as on the New agent page: above, it sat over its head.
                    PiopioPerch(model: perch.model, size: perch.size, bubbleBeside: true)
                        .padding(.trailing, perch.trailing)
                        .offset(y: -perch.top)
                }
            }
            // What it may do with what waits, or why it can't be asked (59 §2.2, WC13).
            if !asking.isEmpty {
                Text(refusesAsking ? "\(agent?.title ?? "An agent") can't be asked about what waits for you. Choose Piopio or a project, or take \(asking.count == 1 ? "it" : "them") out." : askingLine.line)
                    .font(.system(size: 12)).foregroundStyle(refusesAsking ? Color.dsWarn : Color.dsFg2)
                    .padding(.top, 10).padding(.leading, 6)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // Before Return: where it goes, and whether Piopio may change anything (18 §4). Nothing without a folder.
            if temporary, target == .chat {
                Label { Text("Temporary · ").foregroundStyle(Color.dsFg) + Text(temporaryLine) } icon: { TemporaryChatIcon(size: 12).foregroundStyle(Color.dsTemporary) }
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    .padding(.top, 10).padding(.leading, 6)
                    .fixedSize(horizontal: false, vertical: true)
            } else if showsWhere, let line = whereLine {
                // fg2, not fg3: it says what Piopio may do with your files, read before Return (ux-ui audit 2026-12-12).
                Text(line).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    .padding(.top, 10).padding(.leading, 6)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel(line)
            }
        }
        .onChange(of: text) { _, t in
            mention(t); saveHomeDraft()
            if let written, written.wrappedValue != t { written.wrappedValue = t }
            if restoring { restoring = false } else { perch?.model.typed(t) }
        }
        // A suggestion chosen under the box: its words, with the cursor after them.
        .onChange(of: written?.wrappedValue) { _, t in if let t, t != text { text = t; focused = true } }
        .onChange(of: attachments) { _, _ in saveHomeDraft() }
        .onChange(of: targetRaw) { _, _ in mode = nil; workOn = WorkOnDraft(); plan = false; if target != .chat { temporary = false } }
        // Turning temporary on or off moves the draft between memory and disk.
        .onChange(of: temporary) { _, on in if projectId == nil { StartDrafts.shared.temporaryChat = on; saveHomeDraft() } }
        // Only the box that made it temporary clears it: Home's box disappears after the New conversation page appears.
        .onDisappear { if projectId == nil, temporary { StartDrafts.shared.temporaryChat = false } }
        // New Temporary Chat while the New conversation page is already open (it opens there otherwise: onAppear).
        // Home's box only answers when asked by name (captures), so it can't take the flag the page is waiting for.
        .onReceive(NotificationCenter.default.publisher(for: .newTemporaryChat)) { note in
            guard projectId == nil, prominent || note.object as? String == "home" else { return }
            target = .chat; temporary = true; Self.nextIsTemporary = false; focused = true
        }
        .onAppear {
            // A project page's box starts in its project each time it opens.
            if let projectId { targetRaw = "project:" + projectId }
            // A temporary draft from earlier in this run comes back temporary (it's never on disk).
            if projectId == nil, let saved = Self.temporaryDraft {
                if saved.text != text { restoring = true; text = saved.text }
                attachments = saved.attachments.map { PendingAttachment(name: $0.name, attachment: $0) }
                pendingChat = saved.destination
                target = .chat; temporary = true
            // Home only shows while someone's at the Mac, so a draft that can't be read now is left for the next time.
            } else if let saved = try? DraftStore(home: engine.home).load(draftKey) {
                if saved.text != text { restoring = true; text = saved.text }
                attachments = saved.attachments.map { PendingAttachment(name: $0.name, attachment: $0) }
                pendingChat = saved.destination
            }
            if case .project = target, project == nil { target = .chat }
            if case .agent = target, agent == nil { target = .chat }
            if Self.nextIsTemporary, projectId == nil { target = .chat; temporary = true; Self.nextIsTemporary = false }
            focused = true
        }
        .onReceive(NotificationCenter.default.publisher(for: .focusHome)) { _ in focused = true }
        // Read again when the project or its branch changes, and each time its menu opens.
        .task(id: [project?.path, project?.branch, placing ? "open" : nil]) {
            guard let project, project.branch != nil else { git = nil; return }
            let model = git?.cwd == project.path ? git! : GitModel(cwd: project.path, engine: engine)
            git = model
            await model.refresh()
        }
        .task(id: [text, project?.path, workOn.choice.rawValue]) {
            guard project != nil, workOn.choice != .folder else { return }
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            let name = await suggestedBranch(text)
            if !Task.isCancelled { workOn.suggested = name }
        }
        .task {
            let known = Set(engine.projects.map(\.path))
            recent = await Task.detached { RecentFolder.scan().filter { !known.contains($0.url.path) } }.value
        }
    }

    // MARK: Temporary (docs/spec/14 M4)

    private var temporaryLine: String {
        "deleted 24 hours after your last message unless you keep it. This draft isn't saved: quitting Piopio discards it. Not searched by other conversations, and nothing goes to About me. \(modelLabel)'s provider still receives what you send."
    }

    // MARK: Where it goes

    /// Where this goes (docs/spec/18 §4, §16): in the bottom row, plain text with no chevron (grey ink, principle 6),
    /// naming the kind ("Chat with Piopio", "Project · storefront", "Agent · Rita") so it reads as the place you pick
    /// an agent too (ux-ui audit 2026-12-12); a popover with search over projects, agents and folders on this Mac.
    /// A project with git has a second half: where in it the conversation works (CF11).
    private var targetMenu: some View {
        HStack(spacing: 0) {
            targetButton
            if let folder = workOnFolder {
                Rectangle().fill(Color.dsLine).frame(width: 1, height: 16)
                workOnButton(folder)
            }
        }
        .background(Color.dsChip, in: Capsule())
        .clipShape(Capsule())
    }

    private var workOnFolder: WorkOnFolder? {
        // While another project's git is being read, the last one's says nothing about it.
        let git = git?.cwd == project?.path ? git : nil
        guard let project, project.branch != nil, let branch = git?.status?.branch ?? project.branch else { return nil }
        // Only those in the folder itself: a worktree's work doesn't meet this one's.
        let busy = engine.sessions(in: project).contains { $0.cwd == project.path && [.running, .waitingApproval].contains(engine.liveStatus[$0.ref.id]) }
        return WorkOnFolder(branch: branch, branches: git?.branches.map(\.name) ?? [branch], changes: git?.changedCount ?? 0, busy: busy)
    }

    private func workOnLabel(_ folder: WorkOnFolder) -> String {
        switch workOn.choice {
        case .folder: folder.branch
        case .branch: workOn.branchName.isEmpty ? "New branch" : workOn.branchName
        case .worktree: workOn.branchName.isEmpty ? "Worktree" : workOn.branchName
        }
    }

    private func workOnButton(_ folder: WorkOnFolder) -> some View {
        let label = workOnLabel(folder)
        return Button { placing = true } label: {
            HStack(spacing: 5) {
                Image(systemName: workOn.choice == .worktree ? WorkOnChoice.worktree.symbol : WorkOnChoice.branch.symbol).font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                Text(label).lineLimit(1).truncationMode(.middle)
                PickerChevron()
            }
        }
        .buttonStyle(TargetPillStyle())
        .help(workOn.choice == .folder ? "Works in the folder, on \(label)" : workOn.choice == .branch ? "On a new branch: \(label)" : "In a worktree: \(label)")
        .accessibilityLabel(workOn.choice == .folder ? "Where it works: in the folder, on \(label)" : workOn.choice == .branch ? "Where it works: new branch \(workOn.branchName)" : "Where it works: worktree \(workOn.branchName)")
        .popover(isPresented: $placing, arrowEdge: .bottom) {
            WorkOnPicker(draft: $workOn, folder: folder) { placing = false; focused = true }
        }
    }

    /// The name Piopio gives a branch from your message, one the project doesn't have; empty while there's no message.
    private func suggestedBranch(_ message: String) async -> String {
        let message = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty, let project else { return "" }
        return (try? await engine.client?.call("git.suggestBranch", SuggestBranchParams(prompt: message, cwd: project.path), as: SuggestBranchResult.self).branch) ?? ""
    }

    private var targetButton: some View {
        // What it is, as in the picker, and a ⌄: it opens a list (docs/design/polish).
        Button { picking = true } label: {
            HStack(spacing: 5) {
                // A given agent shows as itself: its tile, as in the sidebar.
                if let agent {
                    AgentTile(id: agent.ref.id, name: agent.title, glyph: agent.agent?.avatar, size: 14)
                } else {
                    Image(systemName: project != nil ? "folder" : "bubble.left").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                }
                Text(project?.name ?? agent?.title ?? targetLabel).lineLimit(1)
                PickerChevron()
            }
        }
        .buttonStyle(TargetPillStyle()).fixedSize()
        .help("Where this goes: Piopio, a project, or an agent")
        .accessibilityLabel("Where this goes: \(targetLabel)")
        .popover(isPresented: $picking, arrowEdge: .bottom) {
            TargetPicker(engine: engine, recent: recent, current: target) { choice in
                picking = false
                switch choice {
                case .target(let t): target = t
                case .folder(let url): Task { await use(url) }
                case .openFolder: openFolder()
                case .newProject: NotificationCenter.default.post(name: .newProject, object: nil)
                }
                focused = true
            }
        }
    }

    private var permissionsMenu: some View {
        Menu {
            ForEach(ApprovalMode.allCases) { m in
                if m == .fullAuto { Divider() }
                let locked = m == .fullAuto && project?.allowsFullAccess == false
                Button { mode = m; plan = false } label: {
                    if !plan && m == effectiveMode { Label(m.title, systemImage: "checkmark") } else { Text(m.title) }
                    Text(locked ? project?.fullAccessLocked ?? "" : m.summary)
                }
                .disabled(locked)
            }
            Divider()
            Button { plan = true } label: {
                if plan { Label("Plan", systemImage: "checkmark") } else { Text("Plan") }
                Text("Looks around and writes a plan for you to approve first")
            }
            if let project, !plan, effectiveMode != project.approvalMode {
                Divider()
                Button("Use “\(effectiveMode.title)” for new conversations in \(project.name)") {
                    Task { await engine.setApprovalMode(effectiveMode, for: project); mode = nil }
                }
            }
        } label: { Text(plan ? "Plan" : effectiveMode.title).foregroundStyle(!plan && effectiveMode == .fullAuto ? Color.accentColor : Color.dsFg2) }
            .menuStyle(.button).buttonStyle(ChipStyle()).menuIndicator(.hidden).fixedSize()
            .help(whereLine ?? effectiveMode.summary)
            .accessibilityLabel("Permissions: \(effectiveMode.title)")
    }

    /// Under the box, always (ux-ui audit 2026-12-12): what it can touch · where it runs · who gets the message.
    /// "In piopio · can edit files; asks before commands · Runs on this Mac · Your message goes to OpenRouter"; with no
    /// project, that it can't touch files (18 §16); for an agent, its own tools, where it runs and its model's provider.
    private var whereLine: String? {
        if let agent { return Self.agentLine(agent, engine: engine) }
        let goesTo = Self.recipient(model ?? defaultModel, engine: engine)
        if target == .chat { return ["Can't see or change your files", goesTo].compactMap { $0 }.joined(separator: " · ") }
        guard let project else { return nil }
        // A model on this Mac: "Stays on this Mac" already says where it runs.
        let local = (model ?? defaultModel).map { Self.company(of: $0, engine: engine) == nil } ?? false
        return [projectLine(project), local ? nil : "Runs on this Mac", goesTo].compactMap { $0 }.joined(separator: " · ")
    }

    /// "Rita's own tools and memory · Runs on this Mac, while it's awake · Rita's model is with OpenRouter".
    static func agentLine(_ agent: SessionSummary, engine: EngineController) -> String {
        let name = agent.title
        let runs = agent.agent?.location == .cloud ? "Runs in your cloud" : "Runs on this Mac, while it's awake"
        let ref = modelRef(agent.agent?.model)
        let model: String? = ref.map { company(of: $0, engine: engine).map { "\(name)'s model is with \($0)" } ?? "\(name)'s model stays on this Mac" }
        return ["\(name)'s own tools and memory", runs, model].compactMap { $0 }.joined(separator: " · ")
    }

    /// "Your message goes to Anthropic", or "Stays on this Mac" for a model that runs here.
    static func recipient(_ ref: ModelRef?, engine: EngineController) -> String? {
        guard let ref else { return nil }
        return company(of: ref, engine: engine).map { "Your message goes to \($0)" } ?? "Stays on this Mac"
    }

    /// Who receives what you send to a model: the company behind a coding agent, else its provider; nil when it runs
    /// on this Mac (a local server, the test model).
    static func company(of ref: ModelRef, engine: EngineController) -> String? {
        switch ref.provider {
        case "faux": return nil
        case "claude-code": return "Anthropic"
        case "codex-cli": return "OpenAI"
        case "antigravity-cli": return "Google"
        default: break
        }
        let provider = engine.providers.first { $0.id == ref.provider }
        if provider?.endpoint?.local == true { return nil }
        return engine.model(ref)?.providerName ?? provider?.name ?? ref.provider
    }

    /// "In piopio, on main · can edit files; asks before commands", with linked folders, a new branch or a separate copy,
    /// or plan first.
    private func projectLine(_ project: ProjectInfo) -> String {
        // Linked folders (18 §18): counted, so you see what a new conversation is given before you send.
        let linked = (project.folders ?? []).filter { $0.missing != true }.count
        let also = linked == 0 ? "" : " and \(linked) linked folder\(linked == 1 ? "" : "s")"
        let place = switch workOnFolder.map({ (workOn.choice, $0.branch) }) {
        case nil: "In \(project.name)\(also)"
        case (.folder, let branch)?: "In \(project.name)\(also), on \(branch)"
        case (.branch, _)?: "In \(project.name)\(also), on a new branch"
        case (.worktree, _)?: linked == 0 ? "On a separate copy of \(project.name); your folder isn't touched" : "On a separate copy of \(project.name)\(also)"
        }
        return "\(place) · \(plan ? "plans first; changes only after you approve the plan" : effectiveMode.line)"
    }

    private var targetLabel: String {
        if let project { return "Project · \(project.name)" }
        if let agent { return "Agent · \(agent.title)" }
        return "Chat with Piopio"
    }

    private var sendLabel: String {
        if let project { return "Start in \(project.name)" }
        if let agent { return "Send to \(agent.title)" }
        return "Send"
    }

    private var defaultModel: ModelRef? { project != nil ? engine.model(for: .build) : engine.preferredModel }

    /// As the conversation's model chip says it (ModelChip.label).
    private var modelLabel: String {
        let ref = model ?? defaultModel
        return engine.model(ref).map { ModelChip.label($0, engine: engine) } ?? ref?.id ?? "Model"
    }

    private func openFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Open"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { await use(url) }
    }

    /// Adds a folder as a project (once) and chooses it. A folder of documents starts in Read only.
    private func use(_ url: URL) async {
        guard let added = await engine.addProject(url) else { sendError = "Couldn't open that folder."; return }
        target = .project(added.id)
        focused = true
    }

    private var attachmentTiles: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(attachments) { a in
                    HStack(spacing: 6) {
                        Text(a.name).font(.system(size: 12)).foregroundStyle(Color.dsFg).lineLimit(1)
                        Button { attachments.removeAll { $0.id == a.id } } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg3) }
                            .buttonStyle(.plain).accessibilityLabel("Remove attachment \(a.name)")
                    }
                    .padding(.horizontal, 10).frame(height: 30)
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                }
            }
        }
    }

    private func attach() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        guard panel.runModal() == .OK else { return }
        for url in panel.urls {
            do { attachments.append(try AttachmentLoader.load(url)) } catch { sendError = error.localizedDescription }
        }
    }

    /// "@name " at the start picks a project or an agent; names with spaces too ("@Kitchen renovation ").
    private func mention(_ t: String) {
        guard t.hasPrefix("@") else { return }
        let rest = t.dropFirst().lowercased()
        if let p = engine.projects.sorted(by: { $0.name.count > $1.name.count }).first(where: { rest.hasPrefix($0.name.lowercased() + " ") }) {
            target = .project(p.id)
            text = String(t.dropFirst(p.name.count + 2))
            return
        }
        // In a project `@codex` hands work to Codex, whoever runs it (docs/spec/60 HW3): it stays in the message.
        if case .project = target, let word = rest.split(separator: " ").first, TaskAgents.isReserved(String(word)) { return }
        if areas.contains(.agents), let a = engine.agents.sorted(by: { $0.title.count > $1.title.count }).first(where: { rest.hasPrefix($0.title.lowercased() + " ") }) {
            target = .agent(a.ref.id)
            text = String(t.dropFirst(a.title.count + 2))
            return
        }
        guard let space = t.firstIndex(of: " ") else { return }
        let name = String(t[t.index(after: t.startIndex)..<space]).lowercased()
        if let p = engine.projects.first(where: { $0.name.lowercased() == name }) {
            target = .project(p.id)
            text = String(t[t.index(after: space)...])
        } else if areas.contains(.agents), let a = engine.agents.first(where: { $0.title.lowercased().replacingOccurrences(of: " ", with: "") == name.replacingOccurrences(of: " ", with: "") }) {
            target = .agent(a.ref.id)
            text = String(t[t.index(after: space)...])
        }
    }

    // MARK: Send

    private func send() {
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty, !sending, !refusesAsking else { return }
        sendError = nil
        let about = asking.map(\.about)
        perch?.model.sent()
        switch target {
        case .chat:
            sendConversation(message, about: about)
        case .project:
            guard let project else { sendError = "Choose an available project folder."; return }
            let work = workOn
            let taken = workOnFolder?.branches ?? []
            // Said where it's fixed, before anything starts.
            if work.choice != .folder, let name = work.name, BranchName.problem(name, existing: taken) != nil { placing = true; return }
            sending = true
            let chosenMode = effectiveMode
            let startInPlan = plan
            Task {
                defer { sending = false }
                let place: WorkOn
                switch work.choice {
                case .folder: place = .current
                case .branch, .worktree:
                    // Asked for again: the message may have changed since the last suggestion.
                    var name = work.name ?? ""
                    if name.isEmpty { name = await suggestedBranch(message) }
                    if name.isEmpty { name = "piopio/session-\(Int(Date().timeIntervalSince1970))" }
                    place = work.choice == .branch ? .branch(branch: name, base: work.base) : .worktree(branch: name, base: work.base)
                }
                do {
                    let ref = try await engine.createBuildSession(in: project, workOn: place, mode: chosenMode, model: model, planMode: startInPlan)
                    let session = engine.thread(ref)
                    await session.open()
                    let sent = await session.send(message, attachments: attachments.map(\.attachment), about: about)
                    // The page moves on before the box is emptied: emptied first, it looked like the message was lost.
                    withAnimation(StartMotion.morph) { item = .session(ref.id) }
                    if sent { text = ""; attachments = []; asked(about); saveHomeDraft() }
                    // Either way the conversation exists (on failure its composer keeps the draft for a retry). Home
                    // starts clean next time: no project (docs/spec/18 §4); a project's + preselects it again.
                    target = .chat
                } catch {
                    sendError = ((error as? EngineError)?.message ?? String(describing: error)) + " Nothing was started, and your message is kept."
                }
            }
        case .agent(let id):
            sending = true
            Task {
                defer { sending = false }
                let thread = engine.thread(ContainerRef(kind: .agent, id: id))
                await thread.open()
                if await thread.send(message, attachments: attachments.map(\.attachment)) {
                    UserDefaults.standard.set("Chat", forKey: "agentTab")
                    withAnimation(StartMotion.morph) { item = .agent(id) }
                    text = ""; attachments = []; saveHomeDraft()
                    target = .chat
                } else { sendError = thread.error ?? "Couldn't send. Your draft is saved; retry when connected." }
            }
        }
    }

    /// They went with the message: the box starts clean.
    private func asked(_ about: [AboutWaiting]) { engine.asking.removeAll { about.contains($0.about) } }

    /// A conversation with no project.
    private func sendConversation(_ message: String, about: [AboutWaiting]) {
        sending = true
        Task {
            defer { sending = false }
            let destination: ContainerRef?
            if let pendingChat {
                destination = pendingChat
                // A retry goes on in the conversation the failed send started, on the model chosen now: the failure may
                // have been that model (one that left the catalog, 2026-12-17), so choosing another has to reach it.
                if let chosen = model ?? engine.preferredModel { await engine.thread(pendingChat).setModel(chosen) }
            } else { destination = await engine.createThread(model: model, temporary: temporary) }
            guard let ref = destination else {
                sendError = "Couldn't start a conversation. Your draft is saved; try again when the engine is connected."
                return
            }
            pendingChat = ref; saveHomeDraft()
            let thread = engine.thread(ref)
            await thread.open()
            if await thread.send(message, attachments: attachments.map(\.attachment), about: about) {
                // Its page needs it in the catalog; the engine has usually said so already. Then the page moves on before
                // the box is emptied: emptied first, it looked like the message was lost while the catalog loaded.
                if engine.item(for: ref.id) == nil { try? await engine.refreshCatalog() }
                withAnimation(StartMotion.morph) { item = .chat(ref.id) }
                text = ""; attachments = []; asked(about); temporary = false
                target = .chat // Home starts clean next time (docs/spec/18 §4); this also forgets the pending chat
                saveHomeDraft()
            } else { sendError = thread.error ?? "Couldn't send. Your draft is saved; retry when connected." }
        }
    }
}

/// The target popover (docs/spec/18 §4): search, then No project, projects, folders on
/// this Mac, Open folder…, New project…, and agents to message.
struct TargetPicker: View {
    enum Choice { case target(AskBox.Target), folder(URL), openFolder, newProject }
    let engine: EngineController
    let recent: [RecentFolder]
    let current: AskBox.Target
    let choose: (Choice) -> Void
    @State private var query = ""
    @FocusState private var searching: Bool

    private func matches(_ name: String) -> Bool { query.isEmpty || name.localizedCaseInsensitiveContains(query) }

    var body: some View {
        // Recent first, each with the permissions its new conversations start with (docs/spec/18 §16).
        let projects = engine.projects.filter { $0.missing != true && matches($0.name) }
            .sorted { (engine.sessions(in: $0).map(\.updatedAt).max() ?? $0.addedAt) > (engine.sessions(in: $1).map(\.updatedAt).max() ?? $1.addedAt) }
        let buildOn = Areas.shared.contains(.build)
        let folders = recent.filter { matches($0.url.lastPathComponent) || matches($0.path) }.prefix(query.isEmpty ? 5 : 12)
        let agents = Areas.shared.contains(.agents) ? engine.agents.filter { matches($0.title) } : []
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                TextField("Search projects and agents", text: $query).textFieldStyle(.plain).font(.system(size: 13)).focused($searching)
                    .onSubmit { if let first = projects.first { choose(.target(.project(first.id))) } else if let a = agents.first { choose(.target(.agent(a.ref.id))) } }
            }
            .padding(.horizontal, 12).frame(height: 38)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if query.isEmpty { row("Chat with Piopio", trailing: "No files", symbol: "bubble.left", on: current == .chat) { choose(.target(.chat)) } }
                    if !projects.isEmpty {
                        header("Projects")
                        ForEach(projects) { p in
                            row(p.name, trailing: (buildOn ? p.approvalMode ?? .autoEdit : .readOnly).title, symbol: "folder", on: current == .project(p.id)) { choose(.target(.project(p.id))) }
                        }
                    }
                    // Agents before folders you haven't added: they're places you already have (ux-ui audit 2026-12-12).
                    if !agents.isEmpty {
                        header("Agents")
                        ForEach(agents, id: \.ref.id) { a in
                            row(a.title, trailing: a.agent?.location == .cloud ? "Cloud" : "This Mac", symbol: "square.dashed", agent: a, on: current == .agent(a.ref.id)) { choose(.target(.agent(a.ref.id))) }
                        }
                    }
                    if !folders.isEmpty {
                        header("Folders on this Mac")
                        ForEach(Array(folders)) { f in row(f.url.lastPathComponent, detail: f.path, symbol: "folder.badge.plus", on: false) { choose(.folder(f.url)) } }
                    }
                    Divider().padding(.vertical, 4)
                    row("Open folder…", symbol: "folder", on: false) { choose(.openFolder) }
                    row("New project…", symbol: "plus", on: false) { choose(.newProject) }
                }
                .padding(.vertical, 4)
            }
            .frame(maxHeight: 380)
        }
        .frame(width: 320)
        .onAppear { searching = true }
    }

    private func header(_ title: String) -> some View {
        Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2).padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 2)
    }

    private func row(_ title: String, detail: String? = nil, trailing: String? = nil, symbol: String, agent: SessionSummary? = nil, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if let agent {
                    AgentTile(id: agent.ref.id, name: agent.title, glyph: agent.agent?.avatar, size: 16)
                } else {
                    Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 16)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                    if let detail { Text(detail).font(.system(size: 11)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle) }
                }
                Spacer()
                if let trailing { Text(trailing).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.dsFg2) }
            }
            .padding(.horizontal, 12).padding(.vertical, 5).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

extension Notification.Name {
    /// Puts the cursor in the box (⌘N, a project's +).
    static let focusHome = Notification.Name("piopio.focusHome")
}

extension View {
    /// The composer's box (docs/design/grey): field fill, a 0.5pt hairline, radius 16, a faint shadow.
    func composerBox() -> some View {
        // docs/design/card-layout: pure white over the card, a 1pt ring and a soft shadow below (0 4 14 · 5%).
        self
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.composer, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.composer, style: .continuous).strokeBorder(Color(nsColor: DS.composerEdge), lineWidth: 1))
            .shadow(color: .black.opacity(0.05), radius: 7, y: 4)
    }

    /// The start box (docs/design/home 3a): card fill, a 1pt line, radius 16, a hairline shadow and a soft one below.
    func askBoxCard() -> some View {
        self
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.composer, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.composer, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
            .shadow(color: .black.opacity(0.04), radius: 1, y: 1)
            .shadow(color: .black.opacity(0.06), radius: 12, y: 8)
    }
}

/// A half of the pill that says where the start box sends (docs/design/home 3a), 13pt; the pill draws the grey.
/// The ⌄ at the end of a pill that opens a picker.
private struct PickerChevron: View {
    var body: some View {
        Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg2).accessibilityHidden(true)
    }
}

private struct TargetPillStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { TargetPillBody(configuration: configuration) }
}

private struct TargetPillBody: View {
    let configuration: ButtonStyleConfiguration
    @State private var hovering = false

    var body: some View {
        configuration.label
            .font(.system(size: 13))
            .foregroundStyle(Color.dsFg)
            .padding(.horizontal, 10).padding(.vertical, 5)
            // Said as a rectangle: left to itself, macOS rounds a button's background on both sides. The pill clips the outer one.
            .background(hovering || configuration.isPressed ? Color.dsChip : .clear, in: Rectangle())
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}

/// The round send button (28pt; 30 on the start box): grey while there's nothing to send, black once there is.
struct SendButton: View {
    let enabled: Bool
    var symbol = "arrow.up"
    var size: CGFloat = 28
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size > 28 ? 13 : 12, weight: .semibold))
                .foregroundStyle(enabled ? Color.dsInvFg : Color.dsFg3)
                .frame(width: size, height: size)
                .background(enabled ? Color.dsInv : Color.dsChip, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}


/// Temporary chat, the page's corner button (docs/spec/14 M4, docs/design/temporary-chat round 2 option 1): top right of
/// Home and of the New conversation page, the usual place for it. Grey like a toolbar icon while off; tinted while on.
/// Only with no project: a temporary chat is never in one.
struct TemporaryCornerButton: View {
    @Binding var on: Bool
    @State private var hovering = false

    var body: some View {
        Button { on.toggle(); NotificationCenter.default.post(name: .focusHome, object: nil) } label: {
            TemporaryChatIcon(size: 14, weight: on ? .medium : .regular)
                .foregroundStyle(on ? Color.dsTemporary : hovering ? Color.dsFg : Color.dsFg2)
                .frame(width: 28, height: 28)
                .background(on ? Color.dsTemporaryTint : hovering ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.selector, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(on ? "Temporary chat: deleted 24 hours after your last message unless you keep it. Click to turn it off" : "Temporary chat (⌃⌘N)")
        .accessibilityLabel("Temporary chat")
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

extension View {
    /// The page's top bar, right side: the corner button in a bar as tall as a page header, so it lines up with a
    /// conversation's toolbar icons.
    func temporaryCorner(_ on: Binding<Bool>, shown: Bool) -> some View {
        overlay(alignment: .topTrailing) {
            if shown {
                TemporaryCornerButton(on: on)
                    .padding(.trailing, 10)
                    .frame(height: Shell.cardBarHeight)
            }
        }
    }
}

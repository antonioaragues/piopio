import PiopioKit
import PiopioTranscript
import SwiftUI

/// The one sidebar (docs/spec/18 §24). Its top never scrolls: the traffic lights and toggle, Search ⌘K beside New (a
/// white button), and a row per page (Home, Automations, Factories, Library), closed by a hairline. Under it, Pinned ·
/// Agents · Projects · Conversations scroll, and the heading of the one you're in stays in view with its +. The foot has
/// What's new for a few days after an update, then you (the way into Overview) and Settings.
/// Rows are plain: a 16pt outline glyph, the name, and status only as a yolk dot (needs you) or a grey ring (running);
/// an agent's has its face and its last message.
/// Long lists show only what's live: three agents, the conversations of the project you're in (running, waiting on
/// you or touched in the last 3 days; the rest fold into "N earlier"), and a few of each section ("N more ›" opens the
/// full index). Whatever is hidden and needs you leaves its yolk dot on the row that hides it.
/// Section headers collapse; pins, collapsed sections and unfolded projects persist.
struct MainSidebar: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @AppStorage("collapsedSections") private var collapsedRaw = ""
    /// Which projects show their conversations (`ProjectFolds`): the one you're in, and those you unfolded.
    @AppStorage("projectFolds") private var foldsRaw = ProjectFolds().raw
    @AppStorage("pinnedItems") private var pinnedRaw = ""
    @State private var showingEarlier: Set<String> = []
    @State private var renaming: SessionSummary?
    /// Folders on this Mac that aren't projects yet, for the Projects + menu (docs/spec/18 §17).
    @State private var recentFolders: [RecentFolder] = []
    @State private var newTitle = ""
    /// Add Coordinator… (docs/spec/61 §4.4): the project its sheet is about.
    @State private var addingCoordinator: ProjectInfo?
    /// Why Move to Coordinator didn't move it.
    @State private var moveFailed: String?
    /// What the lists show (`SidebarFilter`, docs/design/sidebar-filter): kept, as the sections' folds are.
    @AppStorage("sidebarFilter") private var filterRaw = ""
    /// Filter by Name: its field is open, and what's typed in it. Not kept.
    @State private var byName = false
    @State private var query = ""
    @FocusState private var queryFocused: Bool
    private var areas: AreaSet { Areas.shared.set }
    @Environment(\.sidebarControl) private var control

    private var filter: SidebarFilter { SidebarFilter(raw: filterRaw) }
    private var filterBinding: Binding<SidebarFilter> { Binding(get: { filter }, set: { filterRaw = $0.raw }) }
    /// The query, while there is one: then every list shows what matches, whatever folds or caps it.
    private var q: String? {
        let t = query.trimmingCharacters(in: .whitespaces)
        return byName && !t.isEmpty ? t : nil
    }
    private func hit(_ title: String) -> Bool { q.map { SidebarFilter.matches(title, query: $0) } ?? true }
    /// Filtering by name or by status: every list shows only what matches, whatever folds or caps it.
    private var narrowing: Bool { q != nil || filter.status != .everything }
    private func cap(_ section: SidebarSection) -> Int { filter.updated == .anyTime ? .max : Self.caps[section]! }

    /// How many of each section show before "N more ›".
    private static let caps: [SidebarSection: Int] = [.agents: 3, .projects: 4, .chats: 6]
    /// A session counts as live this long after its last activity.
    private static let liveWindow: TimeInterval = 3 * 86_400

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The traffic lights' row: the toggle and Back/Forward right after the lights (docs/design/history-nav A),
            // then the Update chip on the right while an update waits (docs/design/updates). New sits beside Search.
            HStack(spacing: 6) {
                TopBarControls()
                Spacer(minLength: 0)
                UpdateChip()
            }
            .padding(.leading, Shell.controlsLeading(fullScreen: control.fullScreen))
            .padding(.trailing, 10)
            .frame(height: Shell.barHeight)
            .contentShape(Rectangle())
            .gesture(WindowDragGesture())
            // Search, New and the pages stay put while the lists scroll (docs/spec/18 §24).
            VStack(spacing: 8) {
                searchRow
                SidebarPages(engine: engine, item: $item)
            }
            .padding(.horizontal, 8).padding(.bottom, 8)
            .overlay(alignment: .bottom) { hairline }
            // The filter sits on the hairline, centred on it, and takes no height (docs/design/sidebar-filter).
            .overlay(alignment: .bottom) {
                SidebarFilterLine(filter: filterBinding, query: $query, byName: $byName, focused: $queryFocused, found: found)
                    .padding(.horizontal, byName ? 8 : 0)
                    .offset(y: (byName ? SidebarFilterLine.fieldHeight : SidebarFilterLine.iconHeight) / 2)
            }
            .zIndex(1)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 1, pinnedViews: .sectionHeaders) {
                    pinnedSection
                    if areas.showsAgents && filter.showsAgents { agentsSection }
                    if areas.showsProjects && filter.showsProjects { projectsSection }
                    if areas.showsChats && filter.showsChats { chatsSection }
                    if q != nil && found == 0 {
                        Text(filter.count > 0 ? "Nothing in the sidebar matches, with the filters on. Search (⌘K) looks in messages too."
                                              : "Nothing in the sidebar matches. Search (⌘K) looks in messages too.")
                            .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                            .padding(.horizontal, 8).padding(.top, 20)
                    } else if q == nil, filter.count > 0, case let n = hiddenByFilters, n > 0 {
                        // So a filtered list never looks like a lost one (docs/design/sidebar-filter).
                        Button { filterRaw = SidebarFilter.standard.raw } label: {
                            Text("\(n) hidden by filters · Clear")
                                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                                .padding(.leading, 8).frame(height: 28).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 8)
                        .help("Clear the filters")
                    }
                }
                .padding(.horizontal, 8)
                .padding(.bottom, 10)
            }
            // After an update, until you're done with it (docs/design/updates ③④): over the footer, apart from the pages.
            if let version = WhatsNew.shared.rowVersion {
                WhatsNewRow(version: version, item: $item).padding(.horizontal, 8).padding(.vertical, 6)
            }
            hairline
            footer
        }
        .onReceive(NotificationCenter.default.publisher(for: .focusSidebarFilter)) { note in
            if let words = note.object as? String { query = words }
            byName = true
            DispatchQueue.main.async { queryFocused = true }
        }
        .onChange(of: item, initial: true) { _, _ in enterOpenProject() }
        // At launch the catalog arrives after the item.
        .onChange(of: engine.projects.isEmpty) { _, _ in enterOpenProject() }
        .task(id: engine.agents.map(\.updatedAt)) { await AgentPreviews.shared.load(engine) }
        .task(id: engine.projects.map(\.path)) {
            let known = Set(engine.projects.map(\.path))
            recentFolders = await Task.detached { RecentFolder.scan().filter { !known.contains($0.url.path) } }.value
        }
        .sheet(item: $addingCoordinator) { project in
            AddCoordinatorSheet(engine: engine, project: project) { ref in
                addingCoordinator = nil
                if let ref { item = .session(ref.id) }
            }
        }
        .alert("Couldn't move it to the coordinator", isPresented: Binding(get: { moveFailed != nil }, set: { if !$0 { moveFailed = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(moveFailed ?? "") }
        .alert("Rename", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Title", text: $newTitle)
            Button("Rename") {
                if let s = renaming { Task { await engine.rename(s.ref, to: newTitle) } }
                renaming = nil
            }
            Button("Cancel", role: .cancel) { renaming = nil }
        }
    }

    // MARK: Search and footer

    /// Between the lists and what stays put above and below them, as wide as the rows.
    private var hairline: some View { Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.horizontal, 8) }

    /// Search ⌘K (opens the search and command box, 10b), and New beside it: a white button whose menu starts a
    /// conversation, an agent or a project. Both take the pages' height and corners (docs/spec/18 §24, CF41).
    private var searchRow: some View {
        HStack(spacing: 6) {
            SearchButton()
            ComposeButton(engine: engine)
        }
    }

    /// You (your name over what Piopio is doing; a click opens this month at a glance and the way into Overview,
    /// docs/design/overview-way-in round 3, H + I), then Settings. No money in the sidebar itself (spec 34 OV8, OV11).
    private var footer: some View {
        HStack(spacing: 10) {
            FooterMe(engine: engine, item: $item)
            Spacer(minLength: 4)
            Button { WindowOpener.shared.openSettings?() } label: { Image(systemName: "gearshape") }
                .buttonStyle(IconButtonStyle()).help("Settings (⌘,)").accessibilityLabel("Settings")
        }
        .padding(.leading, 16).padding(.trailing, 10)
        .frame(height: 52)
    }

    static func money(_ usd: Double) -> String {
        usd >= 1 ? String(format: "$%.2f", usd) : usd >= 0.01 || usd == 0 ? String(format: "$%.2f", usd) : String(format: "$%.3f", usd)
    }

    // MARK: Sections

    private var collapsed: Set<String> { Set(collapsedRaw.split(separator: ",").map(String.init)) }
    private var folds: ProjectFolds { ProjectFolds(raw: foldsRaw) }

    private func toggleProject(_ id: String) {
        var f = folds
        f.toggle(id)
        foldsRaw = f.raw
    }

    /// Opening something in a project unfolds it, and folds the one you come from.
    private func enterOpenProject() {
        guard let id = openProjectId, folds.current != id else { return }
        var f = folds
        f.enter(id)
        foldsRaw = f.raw
    }
    private var pinned: [String] { pinnedRaw.split(separator: "\n").map(String.init) }

    private func toggle(_ section: SidebarSection) {
        var c = collapsed
        if c.contains(section.rawValue) { c.remove(section.rawValue) } else { c.insert(section.rawValue) }
        collapsedRaw = c.sorted().joined(separator: ",")
    }

    private func togglePin(_ item: SidebarItem) {
        let raw = item.raw
        pinnedRaw = (pinned.contains(raw) ? pinned.filter { $0 != raw } : pinned + [raw]).joined(separator: "\n")
    }

    private func pinButton(_ item: SidebarItem) -> some View {
        Button(pinned.contains(item.raw) ? "Unpin" : "Pin") { togglePin(item) }
    }

    @ViewBuilder
    private func header(_ section: SidebarSection, total: Int, shown: Int, add: (() -> Void)?, addHelp: String = "", addMenu: AnyView? = nil) -> some View {
        let isCollapsed = collapsed.contains(section.rawValue)
        HStack(spacing: 4) {
            Button { toggle(section) } label: {
                HStack(spacing: 4) {
                    SectionLabel(section.title)
                    if isCollapsed { Image(systemName: "chevron.right").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg3) }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(isCollapsed ? "Show \(section.title)" : "Hide \(section.title)")
            if let add {
                Button(action: add) {
                    Image(systemName: "plus").font(.system(size: 11)).foregroundStyle(Color.dsFg2).frame(width: 20, height: 20).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(addHelp)
            } else if let addMenu {
                addMenu
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, 4)
        .padding(.top, 12)
        .padding(.bottom, 4)
        // It stays under the fixed top while its section scrolls: opaque, so the rows pass behind it. Translucent, it
        // shows the desktop, not the rows.
        .background { SideBackground() }
    }

    /// "··· 3 more projects ›": a row of its own, its glyph in the icons' column, so it reads as one more of the section
    /// and not as part of the row above (a project's nested conversations start at about the names' indent).
    /// `waiting`: one of the hidden ones needs you.
    private func more(_ text: String, _ target: SidebarItem, waiting: Bool = false) -> some View {
        Button { item = target } label: {
            HStack(spacing: 10) {
                Image(systemName: "ellipsis").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg3).frame(width: 18)
                HStack(spacing: 3) {
                    Text(text)
                    Image(systemName: "chevron.right").font(.system(size: 8, weight: .semibold))
                }
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                Spacer(minLength: 0)
                if waiting { SidebarDot(status: .waiting) }
            }
            .rowChrome(selected: false, height: 28)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var pinnedSection: some View {
        // Pins from hidden areas are kept, and come back with their area.
        let items = pinned.map(SidebarItem.init(raw:)).filter { exists($0) && areas.shows($0, engine: engine) && keeps($0) }
        // The Library's pins (docs/spec/35 §4.4) are here too, since the Library is an icon. They do nothing, so a
        // status filter leaves them out.
        let library = filter.status == .everything ? Array(engine.pinnedLibrary.prefix(5)).filter { hit($0.name) } : []
        if !items.isEmpty || !library.isEmpty {
            Section {
                if !collapsed.contains(SidebarSection.pinned.rawValue) || narrowing {
                    ForEach(items, id: \.raw) { pinnedRow($0) }
                    ForEach(library) { libraryPinRow($0) }
                        .animation(.easeOut(duration: 0.22), value: engine.libraryPins)
                }
            } header: { header(.pinned, total: items.count, shown: items.count, add: nil) }
        }
    }

    private func exists(_ i: SidebarItem) -> Bool {
        switch i {
        case .project(let id): engine.projects.contains { $0.id == id }
        case .session(let id): engine.buildSessions.contains { $0.ref.id == id }
        case .agent(let id): engine.agents.contains { $0.ref.id == id }
        case .chat(let id): engine.threads.contains { $0.ref.id == id }
        default: false
        }
    }

    // MARK: Filters

    /// What a row is doing, as the Status filter reads it: a conversation by its dot.
    private func doing(_ s: SessionSummary) -> Bool {
        if s.ref.id == engine.project(of: s)?.coordinator?.ref.id { return coordinatorDoing(s) }
        let st = dotStatus(s)
        return filter.shows(waiting: st == .waiting, working: st == .running)
    }

    /// An agent: waiting when its inbox has something for you, working while it runs.
    private func agentDoing(_ a: SessionSummary) -> Bool {
        filter.shows(waiting: engine.inbox.contains { $0.agent.id == a.ref.id && $0.needsYou }, working: engine.liveStatus[a.ref.key] == .running)
    }

    /// A coordinator, with its threads (docs/spec/61 §4.1).
    private func coordinatorDoing(_ s: SessionSummary) -> Bool {
        let threads = engine.threads(of: s)
        return filter.shows(waiting: threads.waiting > 0 || engine.liveStatus[s.ref.id] == .waitingApproval || s.interrupted != nil,
                            working: threads.isWorking || engine.liveStatus[s.ref.id] == .running)
    }

    private func factoryDoing(_ f: Factory) -> Bool {
        filter.shows(waiting: f.waiting > 0, working: f.working > 0 && f.state != .stopped)
    }

    /// Whether a row shows while filtering by name or status.
    private func keeps(_ s: SessionSummary) -> Bool { hit(s.title) && doing(s) }
    private func keepsAgent(_ a: SessionSummary) -> Bool { hit(a.title) && agentDoing(a) }
    private func keepsFactory(_ f: Factory) -> Bool { hit(FactoryWords.short(f)) && factoryDoing(f) }

    /// A pin: by its row, or a project by what it holds.
    private func keeps(_ i: SidebarItem) -> Bool {
        guard narrowing else { return true }
        switch i {
        case .project(let id): return engine.projects.first { $0.id == id }.map(matches) ?? false
        case .session(let id): return engine.buildSessions.first { $0.ref.id == id }.map(keeps) ?? false
        case .agent(let id): return engine.agents.first { $0.ref.id == id }.map(keepsAgent) ?? false
        case .chat(let id): return engine.threads.first { $0.ref.id == id }.map(keeps) ?? false
        default: return true
        }
    }

    /// A project's conversations as the areas let them show, its coordinator included.
    private func conversations(in p: ProjectInfo) -> [SessionSummary] {
        listed(in: p).filter { areas.showsSession(chatProfile: $0.profile == .chat) }
    }

    /// While narrowing, a project shows when one of its conversations or factories does, or, filtering by name alone,
    /// its own name matches.
    private func matches(_ p: ProjectInfo) -> Bool {
        (q != nil && filter.status == .everything && hit(p.name))
            || conversations(in: p).contains(where: keeps)
            || FactoryRow.shown(engine.factories, project: p.id).contains(where: keepsFactory)
    }

    /// While filtering by name: how many rows match, across the lists the filters show.
    private var found: Int {
        guard q != nil else { return 0 }
        var n = filter.status == .everything ? engine.pinnedLibrary.prefix(5).filter { hit($0.name) }.count : 0
        if areas.showsAgents && filter.showsAgents { n += engine.agents.filter(keepsAgent).count }
        if areas.showsProjects && filter.showsProjects {
            for p in engine.projects {
                if filter.status == .everything && hit(p.name) { n += 1 }
                n += conversations(in: p).filter(keeps).count
                n += FactoryRow.shown(engine.factories, project: p.id).filter(keepsFactory).count
            }
        }
        if areas.showsChats && filter.showsChats { n += engine.threads.filter(keeps).count }
        return n
    }

    /// What the filters hide: lists turned off, and rows the Status filter leaves out. Not what folds by age: that has
    /// its own "N earlier".
    private var hiddenByFilters: Int {
        var n = 0
        if areas.showsAgents { n += filter.showsAgents ? engine.agents.filter { !agentDoing($0) }.count : engine.agents.count }
        if areas.showsProjects {
            for p in engine.projects {
                let all = conversations(in: p)
                n += filter.showsProjects ? all.filter { !doing($0) }.count : all.count
            }
        }
        if areas.showsChats { n += filter.showsChats ? engine.threads.filter { !doing($0) }.count : engine.threads.count }
        return n
    }

    @ViewBuilder private func pinnedRow(_ i: SidebarItem) -> some View {
        switch i {
        case .project(let id): if let p = engine.projects.first(where: { $0.id == id }) { projectRow(p) }
        case .session(let id): if let s = engine.buildSessions.first(where: { $0.ref.id == id }) { sessionRow(s, indent: false) }
        case .agent(let id): if let a = engine.agents.first(where: { $0.ref.id == id }) { agentRow(a) }
        case .chat(let id): if let t = engine.threads.first(where: { $0.ref.id == id }) { chatRow(t) }
        default: EmptyView()
        }
    }

    // MARK: Projects

    /// Projects by their latest activity.
    private var sortedProjects: [ProjectInfo] {
        engine.projects.sorted { latest($0) > latest($1) }
    }

    private func latest(_ p: ProjectInfo) -> String {
        engine.sessions(in: p).map(\.updatedAt).max() ?? p.addedAt
    }

    @ViewBuilder private var projectsSection: some View {
        let projects = narrowing ? sortedProjects.filter(matches) : sortedProjects
        let pinnedHere = Set(pinned)
        // The project you're in shows even when four others are more recent.
        let (shown, hidden) = Shortlist.pick(projects, limit: narrowing ? .max : cap(.projects)) { $0.id == openProjectId }
        if !narrowing || !projects.isEmpty {
        Section {
            if !collapsed.contains(SidebarSection.projects.rawValue) || narrowing {
                if !narrowing { draftRow(.project) }
                ForEach(shown) { project in
                    if !pinnedHere.contains(SidebarItem.project(project.id).raw) { projectRow(project) }
                    projectSessions(project)
                }
                if !hidden.isEmpty {
                    more("\(hidden.count) more project\(hidden.count == 1 ? "" : "s")", .index(.projects), waiting: hidden.contains { glance($0).waiting })
                }
            }
        } header: {
            // + is a menu (docs/spec/18 §17): a new folder, one you have, or one this Mac already has.
            header(.projects, total: projects.count, shown: shown.count, add: nil, addMenu: AnyView(ProjectsAddMenu(recent: recentFolders)))
        }
        }
    }

    /// What a folded project says of its conversations: how many are live, and whether one runs or needs you.
    private func glance(_ project: ProjectInfo) -> (live: Int, running: Bool, waiting: Bool) {
        let live = split(listed(in: project).filter { areas.showsSession(chatProfile: $0.profile == .chat) }).0
        let status = live.map(dotStatus)
        // A coordinator's threads aren't in the list: the folded project says they work or need you, too.
        let threads = engine.sessions(in: project).first { $0.ref.id == project.coordinator?.ref.id }.map { engine.threads(of: $0) }
        // Nor are a factory's jobs.
        let factories = FactoryRow.shown(engine.factories, project: project.id)
        return (live.count, status.contains(.running) || threads?.isWorking == true || factories.contains { $0.working > 0 },
                status.contains(.waiting) || (threads?.waiting ?? 0) > 0 || factories.contains { $0.waiting > 0 })
    }

    /// The project whose session (or new session page, project page or factory) is open.
    private var openProjectId: String? {
        if let factory = engine.factory(of: item), factory.state != .draft { return factory.project }
        return switch item {
        case .session(let id): engine.buildSessions.first { $0.ref.id == id }.flatMap { engine.project(of: $0) }?.id
        case .project(let id), .newSession(let id): id
        default: nil
        }
    }

    /// A project's + opens its new conversation page (docs/spec/18 §4), unless its folder is gone.
    private func startsSessions(_ project: ProjectInfo) -> Bool {
        project.missing != true
    }

    /// The project's conversations, nested under it on a hairline: the live ones and "N earlier". Hidden while the
    /// project is folded.
    @ViewBuilder private func projectSessions(_ project: ProjectInfo) -> some View {
        // The coordinator has the first row, and its threads are reached from it (docs/spec/61 §4.1).
        let coordinator = engine.sessions(in: project).first { $0.ref.id == project.coordinator?.ref.id }
        // Narrowing (by name or status): only what matches, the earlier ones too, whatever folds them.
        let coordinatorShown = coordinator.flatMap { !narrowing || keeps($0) ? $0 : nil }
        let all = listed(in: project).filter { $0.ref.id != coordinator?.ref.id && areas.showsSession(chatProfile: $0.profile == .chat) && (!narrowing || keeps($0)) }
        let (live, earlier) = narrowing ? (all, []) : split(all)
        let showAll = filter.updated == .anyTime || showingEarlier.contains(project.id)
        // A row per factory, whatever its jobs: their conversations are reached from it (docs/spec/56 §5.1).
        let factories = FactoryRow.shown(engine.factories, project: project.id).filter { !narrowing || keepsFactory($0) }
        // No draft row: the project's row is marked while its new conversation page is open.
        if folds.isOpen(project.id) || narrowing, !all.isEmpty || coordinatorShown != nil || !factories.isEmpty {
            VStack(alignment: .leading, spacing: 1) {
                if let coordinatorShown { coordinatorRow(coordinatorShown) }
                ForEach(factories) { factoryRow($0) }
                // Side conversations sit one level under the conversation they came from (docs/spec/24 §6).
                ForEach(Self.tree(showAll ? live + earlier : live), id: \.0.ref.id) { s, depth, shape in
                    Group { if s.ref.kind == .thread { chatRow(s) } else { sessionRow(s, indent: true) } }
                        .padding(.leading, CGFloat(depth) * 14)
                        .overlay(alignment: .leading) { if depth > 0 { TreeLines(depth: depth, shape: shape) } }
                }
                if !earlier.isEmpty && filter.updated != .anyTime {
                    Button {
                        if showAll { showingEarlier.remove(project.id) } else { showingEarlier.insert(project.id) }
                    } label: {
                        Text(showAll ? "Hide earlier conversations" : "\(earlier.count) earlier conversation\(earlier.count == 1 ? "" : "s")")
                            .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                            .padding(.leading, 8).frame(height: 26).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.leading, 9)
            .overlay(alignment: .leading) { Rectangle().fill(Color.dsLine).frame(width: 1) }
            .padding(.leading, 17)
            .padding(.bottom, 4)
        }
    }

    /// Live sessions (running, waiting on you, or recent; those that need you first) and the rest.
    private func split(_ sessions: [SessionSummary]) -> ([SessionSummary], [SessionSummary]) {
        let now = Date()
        let urgent = { (s: SessionSummary) in [.waiting, .running].contains(self.dotStatus(s)) }
        // How long counts as recent is the Updated filter's (3 days, as always, unless you chose otherwise).
        let window = filter.window ?? .infinity
        let recent = { (s: SessionSummary) in now.timeIntervalSince(Self.date(s.updatedAt)) < window }
        let live = sessions.filter { urgent($0) || recent($0) || item == .session($0.ref.id) || item == .chat($0.ref.id) }
            .sorted { (urgent($0) ? 0 : 1, $1.updatedAt) < (urgent($1) ? 0 : 1, $0.updatedAt) }
        let ids = Set(live.map(\.ref.id))
        return (live, sessions.filter { !ids.contains($0.ref.id) })
    }

    static func date(_ iso: String) -> Date {
        ISODate.parse(iso) ?? .distantPast
    }

    private func projectRow(_ project: ProjectInfo) -> some View {
        let plus: ProjectRow.Plus? = startsSessions(project) ? .session : nil
        let folded = !folds.isOpen(project.id)
        let factories = FactoryRow.shown(engine.factories, project: project.id)
        let hasContent = !listed(in: project).isEmpty || !factories.isEmpty
        // The row folds or unfolds its conversations (docs/spec/18 §19); with nothing to show, it starts one there.
        return ProjectRow(project: project, selected: false, isOpen: openProjectId == project.id, plus: plus, folded: hasContent ? folded : nil, glance: hasContent && folded ? glance(project) : nil, factories: folded ? factories.count : 0,
                          toggle: {
                              if hasContent { withAnimation(.easeOut(duration: 0.15)) { toggleProject(project.id) } }
                              else if plus != nil { NotificationCenter.default.post(name: .newBuildSession, object: project.id) }
                          },
                          link: { urls in linkFolders(urls, to: project) },
                          settings: { NotificationCenter.default.post(name: .projectSettings, object: project.id) }) {
            NotificationCenter.default.post(name: .newBuildSession, object: project.id)
        }
        .contextMenu {
            Button("New Conversation") { NotificationCenter.default.post(name: .newBuildSession, object: project.id) }
            if engine.cloud?.connected == true {
                // PAR10: it starts on your server (or your Cloudflare build machine) from the repository on GitHub, so
                // several can run there side by side with this Mac asleep.
                Button(engine.cloudIsServer ? "New Conversation on Your Server" : "New Conversation in Your Cloud") {
                    Task {
                        switch await engine.startOnCloud(project) {
                        case .success(let ref): item = .session(ref.id)
                        case .failure(let problem):
                            let alert = NSAlert()
                            alert.messageText = "It didn't start there"
                            alert.informativeText = problem.message
                            alert.runModal()
                        }
                    }
                }
                .help("It starts from the project's branch on GitHub, not from this Mac's folder, on a branch of its own. Bring it back when you want its work here.")
            }
            // The two ways to organise its work, side by side and each said in a line (docs/design/new-and-agents,
            // Choosing). A coordinator, one per project, gone once there is one (docs/spec/61 CO1); a factory while
            // factories are on, with this project chosen.
            let canCoordinate = project.coordinator == nil && project.missing != true
            if canCoordinate || engine.factoriesOn {
                Divider()
                Section("Organise Its Work") {
                    if canCoordinate {
                        Button { addingCoordinator = project } label: {
                            Text("Add Coordinator…"); Text("One conversation that starts a thread for each piece of work")
                        }
                    }
                    if engine.factoriesOn {
                        Button { NewFactoryRequest.open(project: project.id) } label: {
                            Text("New Factory…"); Text("Takes this project’s issues to pull requests")
                        }
                    }
                }
                Divider()
            }
            Button("Project Settings…") { NotificationCenter.default.post(name: .projectSettings, object: project.id) }
            pinButton(.project(project.id))
            Button("Reveal in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: project.path)]) }
            Divider()
            Button("Remove from Piopio") {
                if case .session(let id) = item, engine.sessions(in: project).contains(where: { $0.ref.id == id }) { item = .home }
                Task { await engine.removeProject(project) }
            }
        }
    }

    /// Folders dropped on a project's row are linked to it, read only (docs/spec/18 §18); the row says so for a moment
    /// and nothing else moves (§19). Its settings list them.
    private func linkFolders(_ urls: [URL], to project: ProjectInfo) -> Bool {
        let dirs = urls.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
        guard !dirs.isEmpty, project.missing != true else { return false }
        Task { for url in dirs { try? await engine.linkFolder(url, edit: false, to: project) } }
        return true
    }

    /// A project's conversations as its list shows them: not a coordinator's threads (docs/spec/61 CO14).
    private func listed(in project: ProjectInfo) -> [SessionSummary] {
        engine.sessions(in: project).filter { $0.listed && !engine.isThread($0) }
    }

    /// The project's coordinator (docs/spec/61 §4.1): how much waits on you there, in yolk, else the ring
    /// while any works.
    private func coordinatorRow(_ s: SessionSummary) -> some View {
        let threads = engine.threads(of: s)
        // Its own question counts with its threads'.
        let waiting = threads.waiting + (engine.liveStatus[s.ref.id] == .waitingApproval || s.interrupted != nil ? 1 : 0)
        let working = threads.isWorking || engine.liveStatus[s.ref.id] == .running
        // A thread open as a page is still its coordinator's: this is the row you're under.
        let selected = if case .session(let id) = item { id == s.ref.id || engine.sides(of: s.ref.id).contains { $0.ref.id == id } } else { false }
        return Button { item = .session(s.ref.id) } label: {
            HStack(spacing: 8) {
                // Its mark, in the factory's place, so the two read as kin among the conversations.
                Image(systemName: "point.3.connected.trianglepath.dotted").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 17)
                    .accessibilityHidden(true)
                Text(s.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                Spacer(minLength: 4)
                if waiting > 0 {
                    WaitingCount(waiting, size: 10).help("\(waiting) waiting on you").accessibilityLabel("\(waiting) waiting on you")
                } else if working { SidebarDot(status: .running) }
            }
            .rowChrome(selected: selected, height: 30)
        }
        .buttonStyle(.plain)
        .help("Ask it for anything in this project: it starts a thread for each piece of work")
        .contextMenu {
            Button("Rename…") { newTitle = s.title; renaming = s }
            pinButton(.session(s.ref.id))
            Divider()
            ExportMenuItems(engine: engine, ref: s.ref)
        }
    }

    /// One of the project's factories (docs/spec/56 §5.1): the package marks it among the conversations, and its second
    /// line says it's a factory and what it's doing. Then how many jobs wait on you, else the ring while any works.
    private func factoryRow(_ f: Factory) -> some View {
        let line = FactoryRow.line(f.state, working: f.working)
        let working = f.working > 0 && f.state != .stopped
        return Button { item = .factory(f.id) } label: {
            HStack(spacing: 8) {
                Image(systemName: "shippingbox").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 17)
                VStack(alignment: .leading, spacing: 0) {
                    Text(FactoryWords.short(f)).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                    Text(line).font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                }
                .lineLimit(1)
                Spacer(minLength: 4)
                if f.waiting > 0 { WaitingCount(f.waiting, size: 10) } else if working { SidebarDot(status: .running) }
            }
            .rowChrome(selected: engine.factory(of: item)?.id == f.id, height: 40)
        }
        .buttonStyle(.plain)
        .help("Its jobs, each with its conversations")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(FactoryWords.short(f)), \(line)")
        .accessibilityValue(f.waiting > 0 ? "\(f.waiting) waiting on you" : "")
        .accessibilityAddTraits(.isButton)
    }

    private func sessionRow(_ s: SessionSummary, indent: Bool) -> some View {
        sessionRowBody(s, indent: indent)
    }

    private func sessionRowBody(_ s: SessionSummary, indent: Bool) -> some View {
        let selected = item == .session(s.ref.id)
        return Button { item = .session(s.ref.id) } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(s.title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1).help(s.title)
                    // Started by an outside agent (docs/spec/41 §7).
                    if let startedBy = s.startedBy { Text("from \(startedBy.client)").font(.system(size: 11)).foregroundStyle(Color.dsFg2).lineLimit(1) }
                }
                if s.location == .cloud { Image(systemName: "cloud").font(.system(size: 10)).foregroundStyle(Color.dsFg2).help("In your cloud") }
                Spacer(minLength: 4)
                if let worktree = s.worktree, worktree.finished == nil {
                    Image(systemName: "arrow.triangle.branch").font(.system(size: 9.5)).foregroundStyle(Color.dsFg3).help("Worktree on \(worktree.branch)")
                }
                let status = dotStatus(s)
                if status == .done || status == .idle { RowAgoText(date: Self.date(s.updatedAt)) } else { SidebarDot(status: status) }
            }
            .rowChrome(selected: selected, height: s.startedBy != nil ? 40 : indent ? 30 : 29)
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Rename…") { newTitle = s.title; renaming = s }
            pinButton(.session(s.ref.id))
            Divider()
            // Into its project's coordinator, as a thread (docs/spec/61 CO-2): it leaves the sidebar for the Threads panel.
            if let project = engine.coordinatorToMove(into: s) {
                Button("Move to Coordinator") {
                    if selected, let coordinator = project.coordinator { item = .session(coordinator.ref.id) }
                    Task { do { try await engine.moveIntoCoordinator(s, of: project) } catch { moveFailed = (error as? EngineError)?.message ?? error.localizedDescription } }
                }
                .help("Its coordinator follows it from now on, as one of its threads")
                Divider()
            }
            CloudMoveButton(engine: engine, summary: s)
            ExportMenuItems(engine: engine, ref: s.ref)
            Divider()
            Button("Move to Trash", role: .destructive) {
                if selected { item = .home }
                Task { await engine.delete(s.ref) }
            }
        }
    }

    /// Conversations with their side conversations right under them, one level deeper each (docs/spec/24 §6). A side
    /// conversation whose parent isn't in the list stays where it is.
    static func nested(_ list: [SessionSummary]) -> [(SessionSummary, Int)] {
        let ids = Set(list.map(\.ref.id))
        let children = Dictionary(grouping: list.filter { $0.side.map { ids.contains($0.parent.id) } ?? false }, by: { $0.side!.parent.id })
        var out: [(SessionSummary, Int)] = []
        func add(_ s: SessionSummary, _ depth: Int) {
            out.append((s, depth))
            for child in (children[s.ref.id] ?? []).sorted(by: { $0.createdAt < $1.createdAt }) { add(child, depth + 1) }
        }
        for s in list where !(s.side.map { ids.contains($0.parent.id) } ?? false) { add(s, 0) }
        return out
    }

    /// `nested`, with the lines that hang each side conversation from its parent.
    static func tree(_ list: [SessionSummary]) -> [(SessionSummary, Int, SidebarTree.Shape)] {
        let rows = nested(list)
        return Array(zip(rows, SidebarTree.shapes(rows.map(\.1))).map { ($0.0.0, $0.0.1, $0.1) })
    }

    private func dotStatus(_ s: SessionSummary) -> SidebarDot.Status {
        // It asks you something: a chat that does still counts as running.
        if engine.decisions.contains(where: { $0.source.kind == .conversation && $0.source.ref == s.ref.id }) { return .waiting }
        // A parent shows that one of its side conversations needs you (docs/spec/24 §6).
        if engine.liveStatus[s.ref.id] != .running, engine.sides(of: s.ref.id).contains(where: { $0.side?.state == .needsYou }) { return .waiting }
        // Cut by a stop (docs/spec/58 PU2): it waits for your Continue.
        if let cut = s.interrupted, InterruptionText.needsYes(cut), engine.liveStatus[s.ref.id] != .running { return .waiting }
        return switch engine.liveStatus[s.ref.id] {
        case .running?: .running
        case .waitingApproval?: .waiting
        case .error?: .failed
        default: Date().timeIntervalSince(Self.date(s.updatedAt)) < Self.liveWindow ? .done : .idle
        }
    }

    /// The selection as the older views take it (a thread id or a "space/topic" key).
    private var chatSelection: Binding<String?> {
        Binding(get: { item.engineId }, set: { id in item = id.flatMap(engine.item(for:)) ?? .home })
    }

    /// The Library pin a dragged pin is over (it lights up where the dragged one lands).
    @State private var pinDropTarget: String?

    // MARK: Library

    private func libraryPinRow(_ pin: LibraryEntry) -> some View {
        Group {
            Button {
                LibraryOpen.open(pin, engine: engine) { item = $0 } missing: { engine.focusLibrary(pin.id) }
            } label: {
                HStack(spacing: 10) {
                    RowGlyph(symbol: pin.kind.symbol)
                    Text(pin.name).font(.system(size: 13)).foregroundStyle(pin.missing == true ? Color.dsFg3 : Color.dsFg).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 4)
                }
                .rowChrome(selected: false)
            }
            .buttonStyle(.plain)
            .help(pin.missing == true ? "\(pin.name): the file isn't where it was" : pin.name)
            .draggable(LibraryPinDrag.text(pin.id)) { LibraryDragPreview(item: pin) }
            .modifier(LibraryDropTarget(targeted: pinDropTarget == pin.id, radius: DS.Radius.row))
            .dropDestination(for: String.self) { drops, _ in
                pinDropTarget = nil
                guard let id = LibraryPinDrag.id(drops) else { return false }
                Task { await engine.movePin(id, onto: pin.id) }
                return true
            } isTargeted: { on in
                if on { pinDropTarget = pin.id } else if pinDropTarget == pin.id { pinDropTarget = nil }
            }
            .contextMenu {
                Button("Open") { LibraryOpen.open(pin, engine: engine) { item = $0 } missing: { engine.focusLibrary(pin.id) } }
                Button("Show in Library") { engine.focusLibrary(pin.id) }
                Divider()
                Button("Unpin") { Task { try? await engine.pinLibrary(pin.id, false) } }
            }
        }
    }

    // MARK: Agents

    /// Agents (docs/spec/18 §21, §24): your agents by their last message, with a + for a new one. Three show, and always
    /// the one you're in, those working and those that wrote to you; "N more ›" opens the Agents page with all of them.
    @ViewBuilder private var agentsSection: some View {
        let pinnedHere = Set(pinned)
        let agents = engine.agents.filter { !pinnedHere.contains(SidebarItem.agent($0.ref.id).raw) && (!narrowing || keepsAgent($0)) }.sorted { lastTalk($0) > lastTalk($1) }
        let (shown, hidden) = Shortlist.pick(agents, limit: narrowing ? .max : cap(.agents)) { a in
            item == .agent(a.ref.id) || engine.liveStatus[a.ref.key] == .running || (a.agent?.status?.inbox ?? 0) > 0
        }
        if !narrowing || !agents.isEmpty {
            Section {
                if !collapsed.contains(SidebarSection.agents.rawValue) || narrowing {
                    if !narrowing { draftRow(.agent) }
                    ForEach(shown, id: \.ref.id) { agentRow($0) }
                    if !hidden.isEmpty { more("\(hidden.count) more", .index(.agents)) }
                }
            } header: {
                header(.agents, total: agents.count, shown: shown.count, add: { item = .start(.agent) }, addHelp: "New agent (⌥⌘N)")
            }
        }
    }

    private func lastTalk(_ agent: SessionSummary) -> String { AgentPreviews.shared.lastTalk(agent) }

    /// An agent as a contact (docs/spec/18 §24): its face (a ring around it while it works), its name and when you last
    /// talked, and under them its last message or what it's doing.
    private func agentRow(_ agent: SessionSummary) -> some View {
        let selected = item == .agent(agent.ref.id)
        let running = engine.liveStatus[agent.ref.key] == .running
        let unread = (agent.agent?.status?.inbox ?? 0) > 0
        let waits = engine.inbox.contains { $0.agent.id == agent.ref.id && $0.needsYou }
        return Button { item = .agent(agent.ref.id) } label: {
            HStack(spacing: 10) {
                AgentFace(summary: agent, size: 30, running: running)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(agent.title).font(.system(size: 13, weight: unread ? .semibold : .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                        if agent.agent?.location == .cloud { Image(systemName: "cloud").font(.system(size: 10)).foregroundStyle(Color.dsFg2).help("In your cloud") }
                        Spacer(minLength: 4)
                        if agent.agent?.draft != true {
                            Text(running ? "now" : Self.shortTime(lastTalk(agent))).font(.system(size: 11)).foregroundStyle(Color.dsFg2).monospacedDigit().fixedSize()
                        }
                    }
                    HStack(spacing: 6) {
                        Text(AgentPreviews.shared.line(agent, engine)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                        Spacer(minLength: 0)
                        // A yolk dot when it waits for your answer (docs/design/waiting), a blue one when it only wrote.
                        if waits { WaitingDot().help("Waiting on you").accessibilityLabel("Waiting on you") }
                        else if unread { Circle().fill(Color.dsLink).frame(width: 7, height: 7).help("Wrote to you").accessibilityLabel("Wrote to you") }
                    }
                }
            }
            .help(Self.agentLine(agent))
            .rowChrome(selected: selected, height: 44)
        }
        .buttonStyle(.plain)
        .contextMenu {
            pinButton(.agent(agent.ref.id))
            Button("Reveal Definition in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: agent.agent?.folder ?? "")]) }
            Divider()
            ExportMenuItems(engine: engine, ref: agent.ref, noun: "Chat")
            Divider()
            Button("Delete Agent…", role: .destructive) {
                let alert = NSAlert()
                alert.messageText = "Delete “\(agent.title)”?"
                alert.informativeText = "Its conversations and memory are deleted. Its definition folder goes to the Trash."
                alert.alertStyle = .warning
                alert.addButton(withTitle: "Delete")
                alert.addButton(withTitle: "Cancel")
                guard alert.runModal() == .alertFirstButtonReturn else { return }
                if selected { item = .home }
                Task { await engine.delete(agent.ref) }
            }
        }
    }

    /// "8:02" today, "Yesterday", "Thu" this week, "12 Nov" before.
    static func shortTime(_ iso: String) -> String {
        let d = date(iso), cal = Calendar.current
        if cal.isDateInToday(d) { return d.formatted(date: .omitted, time: .shortened) }
        if cal.isDateInYesterday(d) { return "Yesterday" }
        if Date().timeIntervalSince(d) < 6 * 86_400 { return d.formatted(.dateTime.weekday(.abbreviated)) }
        return d.formatted(.dateTime.day().month(.abbreviated))
    }

    /// "Next run tomorrow 7:00", "Paused", or what it does.
    static func agentLine(_ agent: SessionSummary) -> String {
        if agent.agent?.status?.paused == true { return "Paused" }
        if let next = agent.agent?.status?.nextRun { return "Next run \(when(next))" }
        return agent.agent?.description ?? "Local agent"
    }

    /// "today 21:00", "tomorrow 7:00", "Tue 8:00", "23 Oct".
    static func when(_ iso: String) -> String {
        let d = date(iso)
        let cal = Calendar.current
        let time = d.formatted(date: .omitted, time: .shortened)
        if cal.isDateInToday(d) { return "today \(time)" }
        if cal.isDateInTomorrow(d) { return "tomorrow \(time)" }
        if d.timeIntervalSinceNow < 6 * 86_400 { return "\(d.formatted(.dateTime.weekday(.abbreviated))) \(time)" }
        return d.formatted(.dateTime.day().month(.abbreviated))
    }

    // MARK: Chats

    /// Conversations with no project (those in a project are listed under it).
    @ViewBuilder private var chatsSection: some View {
        let threads = narrowing ? engine.threads.filter(keeps) : engine.threads
        let limit = narrowing ? .max : cap(.chats)
        if !narrowing || !threads.isEmpty {
            Section {
                if !collapsed.contains(SidebarSection.chats.rawValue) || narrowing {
                    if !narrowing { draftRow(.chat) }
                    ForEach(Self.tree(Array(threads.prefix(limit))), id: \.0.ref.id) { t, depth, shape in
                        chatRow(t).padding(.leading, CGFloat(depth) * 14)
                            .overlay(alignment: .leading) { if depth > 0 { TreeLines(depth: depth, shape: shape) } }
                    }
                    if threads.count > limit { more("\(threads.count - limit) earlier", .index(.chats), waiting: threads.dropFirst(limit).contains { dotStatus($0) == .waiting }) }
                }
            } header: {
                // + opens the same New conversation page as ⌘N and the compose button, without scrolling back up (CF32).
                header(.chats, total: threads.count, shown: min(limit, threads.count),
                       add: { NotificationCenter.default.post(name: .newChat, object: nil) }, addHelp: "New conversation (⌘N)")
            }
        }
    }

    private func chatRow(_ thread: SessionSummary) -> some View {
        let selected = item == .chat(thread.ref.id)
        return Button { item = .chat(thread.ref.id) } label: {
            HStack(spacing: 10) {
                // A temporary chat (docs/spec/14 M4): the dashed bubble and the hours it has left.
                if thread.temporary != nil {
                    TemporaryChatIcon(size: 14).foregroundStyle(Color.dsTemporary).frame(width: 18)
                } else { RowGlyph(symbol: "bubble.left") }
                // The whole title on hover: most are a first message's first line, cut here (ux-ui audit 2026-12-12).
                Text(thread.title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1).help(thread.title)
                if thread.location == .cloud { Image(systemName: "cloud").font(.system(size: 10)).foregroundStyle(Color.dsFg2).help("In your cloud") }
                Spacer(minLength: 4)
                let status = dotStatus(thread)
                if status == .waiting || status == .running { SidebarDot(status: status) }
                else if let hours = thread.hoursLeft() {
                    Text("\(hours)h").font(.system(size: 11, design: .monospaced)).foregroundStyle(Color.dsFg2)
                        .help("Temporary: deleted in \(hours) hour\(hours == 1 ? "" : "s") unless you keep it")
                } else if status != .failed { RowAgoText(date: Self.date(thread.updatedAt)) }
                else { SidebarDot(status: status) }
            }
            .rowChrome(selected: selected)
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Rename…") { newTitle = thread.title; renaming = thread }
            if thread.temporary != nil { Button("Keep Chat") { Task { try? await engine.keep(thread.ref) } } }
            pinButton(.chat(thread.ref.id))
            Divider()
            ContinueInMenu(engine: engine, ref: thread.ref) { Text("Continue in") }
            CloudMoveButton(engine: engine, summary: thread)
            ExportMenuItems(engine: engine, ref: thread.ref)
            Divider()
            Button("Delete", role: .destructive) {
                if selected { item = .home }
                Task { await engine.delete(thread.ref) }
            }
        }
    }

    // MARK: Drafts

    /// A start page's row (docs/design/start-pages): shown while it's open or once something is typed there, at the
    /// top of the section where the thing will live, in fg2 with "Draft".
    @ViewBuilder private func draftRow(_ kind: StartKind) -> some View {
        let drafts = StartDrafts.shared
        let selected = item == .start(kind)
        if selected || drafts.hasContent(kind) {
            Button { item = .start(kind) } label: {
                HStack(spacing: 10) {
                    if kind == .chat, drafts.temporaryChat {
                        TemporaryChatIcon(size: 14).foregroundStyle(Color.dsTemporary).frame(width: 18)
                    } else { RowGlyph(symbol: kind.symbol) }
                    Text(drafts.title(kind)).font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    Spacer(minLength: 4)
                    Text("Draft").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                }
                .rowChrome(selected: selected)
            }
            .buttonStyle(.plain)
            .contextMenu {
                Button("Discard Draft", role: .destructive) {
                    drafts.clear(kind)
                    if selected { item = .home }
                }
            }
        }
    }
}

/// The last line of your chat with each agent and when, for the sidebar and the Agents page.
@MainActor @Observable final class AgentPreviews {
    static let shared = AgentPreviews()

    private struct Preview {
        let text: String
        let at: String?
        /// The agent's `updatedAt` it was read at.
        let readAt: String
    }

    private var previews: [String: Preview] = [:]

    /// Reads the last line of the chats that changed since they were last read.
    func load(_ engine: EngineController) async {
        for agent in engine.agents where previews[agent.ref.id]?.readAt != agent.updatedAt {
            let owner = await engine.agentPeople(agent.ref).first { $0.role == .owner }
            if Task.isCancelled { return }
            previews[agent.ref.id] = Preview(text: owner?.preview.map(PreviewLine.plain) ?? "", at: owner?.lastAt, readAt: agent.updatedAt)
        }
    }

    func lastTalk(_ agent: SessionSummary) -> String { previews[agent.ref.id]?.at ?? agent.updatedAt }

    /// What it's doing now, else the last line of your chat, else what it's for.
    func line(_ a: SessionSummary, _ engine: EngineController) -> String {
        if engine.liveStatus[a.ref.key] == .running { return "Working…" }
        if a.agent?.draft == true { return "Learning its job" }
        if a.agent?.status?.paused == true { return "Paused" }
        if let text = previews[a.ref.id]?.text, !text.isEmpty { return text }
        return a.agent?.description ?? "No messages yet"
    }
}

/// The pages under Search, a row each (docs/spec/18 §25): Home (it holds what waits on you, docs/spec/21 D2), Automations
/// (docs/spec/27 AU10), Factories (docs/spec/56 SF24) and the Library (docs/spec/35 §4.4).
struct SidebarPages: View {
    /// The height of the sidebar's fixed lines: the pages, and Search and New over them.
    static let height: CGFloat = 30

    let engine: EngineController
    @Binding var item: SidebarItem

    private enum Page: CaseIterable { case home, automations, factories, library }

    private var current: Page? {
        switch item {
        case .home: .home
        case .automations, .automation: .automations
        // One that's on has its row in its project, which is the one marked; a draft has only this page.
        case .factory, .factoryJob: engine.factory(of: item).map { $0.state == .draft } == false && Areas.shared.set.showsProjects ? nil : .factories
        case .factories: .factories
        case .library, .app: .library
        default: nil
        }
    }

    var body: some View {
        VStack(spacing: 1) {
            ForEach(Page.allCases.filter { $0 != .factories || engine.factoriesOn }, id: \.self) { row($0) }
        }
    }

    private func row(_ page: Page) -> some View {
        let (title, symbol, target): (String, String, SidebarItem) = switch page {
        case .home: ("Home", "house", .home)
        case .automations: ("Automations", "clock.arrow.circlepath", .automations(nil))
        case .factories: ("Factories", "shippingbox", .factories)
        case .library: ("Library", "books.vertical", .library)
        }
        let waiting = page == .home ? engine.needsYouCount : page == .factories ? engine.factoriesWaiting : 0
        let running = page == .automations ? engine.automations.contains { $0.lastStatus == .running }
            : page == .factories && engine.factories.contains { $0.working > 0 }
        let state = waiting > 0 ? "\(waiting) waiting for you" : running ? "running now" : ""
        return Button { item = target } label: {
            HStack(spacing: 10) {
                RowGlyph(symbol: symbol)
                Text(title).font(.system(size: 13, weight: page == current ? .medium : .regular)).foregroundStyle(Color.dsFg).lineLimit(1)
                Spacer(minLength: 0)
                if waiting > 0 { WaitingCount(waiting, size: 9.5) } else if running { RunningRing() }
            }
            .rowChrome(selected: page == current, height: Self.height)
        }
        .buttonStyle(.plain)
        .help(state.isEmpty ? title : "\(title): \(state)")
        .accessibilityLabel(title)
        .accessibilityValue(state)
        .accessibilityAddTraits(page == current ? .isSelected : [])
    }
}

/// A sidebar row's 16pt outline glyph in fg2.
struct RowGlyph: View {
    let symbol: String
    var body: some View {
        Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Color.dsFg2).frame(width: 18)
    }
}

/// New (docs/spec/18 §21): a menu of New Conversation (the New conversation page, with no project) and New Agent (its
/// start page). With Agents off it's a plain button for a new conversation. Projects are made from the Projects +.
/// The sidebar's Search: a row on the window's field grey, shaped like the pages under it, that opens the search and command box (⌘K).
private struct SearchButton: View {
    @State private var hovering = false

    var body: some View {
        Button { NotificationCenter.default.post(name: .showPalette, object: nil) } label: {
            HStack(spacing: 10) {
                RowGlyph(symbol: "magnifyingglass")
                // At the sidebar's narrowest there's no room beside New for the shortcut: the word stays whole.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 0) {
                        name
                        Spacer(minLength: 6)
                        Text("⌘K").font(.system(size: 11)).foregroundStyle(Color.dsFg2).fixedSize()
                    }
                    name.frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 8)
            .frame(height: SidebarPages.height)
            .background(hovering ? Color.dsChip : Color.dsField, in: RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help("Search and commands (⌘K)")
    }

    private var name: some View { Text("Search").font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1).fixedSize() }
}

/// New: a white button with its name, so it stands out from Search without weighing more than the lists. Its menu holds what you can start, by the areas that are on
/// (the same as File › New); with neither Agents nor Chat on, it starts a conversation straight away.
struct ComposeButton: View {
    let engine: EngineController
    private var areas: AreaSet { Areas.shared.set }

    var body: some View {
        if areas.showsAgents || areas.showsChats {
            // Each with a line on what it's for, by where, who and when (docs/design/new-and-agents, Choosing). An image,
            // then the title and the line: inside a Label, macOS drops the second Text (tried 2026-12-28).
            Menu {
                Button { NotificationCenter.default.post(name: .newChat, object: nil) } label: {
                    Image(systemName: "bubble.left"); Text("New Conversation"); Text("Ask something now")
                }
                .keyboardShortcut("n")
                Button { startTemporaryChat() } label: {
                    Image.temporaryChat(size: 13); Text("New Temporary Chat"); Text("Gone 24 hours after your last message")
                }
                .keyboardShortcut("n", modifiers: [.command, .control])
                if areas.showsChats {
                    Divider()
                    Button { NotificationCenter.default.post(name: .newProject, object: nil) } label: {
                        Image(systemName: "folder.badge.plus"); Text("New Project…"); Text("A folder, and the conversations about it")
                    }
                    .keyboardShortcut("n", modifiers: [.command, .shift])
                }
                Divider()
                if areas.showsAgents {
                    Button { NotificationCenter.default.post(name: .newAgent, object: nil) } label: {
                        Image(systemName: "square.dashed"); Text("New Agent"); Text("Someone you keep, with a memory and a chat of their own")
                    }
                    .keyboardShortcut("n", modifiers: [.command, .option])
                }
                Button { NewAutomationRequest.open() } label: {
                    Image(systemName: "clock.arrow.circlepath"); Text("New Automation…"); Text("A task that starts by itself")
                }
                // Factories (docs/spec/56 SF24): reachable before the first one exists.
                if engine.factoriesOn {
                    Divider()
                    Button { NewFactoryRequest.open() } label: {
                        Image(systemName: "shippingbox"); Text("New Factory…"); Text("Takes issues to pull requests you approve")
                    }
                }
            } label: {
                Label("New", systemImage: "plus")
            }
            .menuStyle(.button)
            .menuIndicator(.hidden)
            .buttonStyle(NewButtonStyle())
            .fixedSize()
            .help("New conversation, project, agent or automation")
            .accessibilityLabel("New")
        } else {
            Button { NotificationCenter.default.post(name: .newChat, object: nil) } label: {
                Label("New", systemImage: "plus")
            }
            .buttonStyle(NewButtonStyle())
            .help("New conversation (⌘N)")
            .accessibilityLabel("New conversation")
        }
    }
}

/// A card-coloured button with a hairline, a row's height and corners.
private struct NewButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { NewButtonBody(configuration: configuration) }

    private struct NewButtonBody: View {
        let configuration: ButtonStyleConfiguration
        @State private var hovering = false
        var body: some View {
            configuration.label
                .labelStyle(NewLabelStyle())
                .foregroundStyle(Color.dsFg)
                .padding(.leading, 9).padding(.trailing, 10)
                .frame(height: SidebarPages.height)
                .background(hovering ? Color.dsChip : .clear, in: shape)
                .background(Color.dsCard, in: shape)
                .overlay { shape.strokeBorder(Color.dsLine, lineWidth: 1) }
                .opacity(configuration.isPressed ? 0.7 : 1)
                .contentShape(Rectangle())
                .onHover { hovering = $0 }
        }
        private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous) }
    }

    private struct NewLabelStyle: LabelStyle {
        func makeBody(configuration: Configuration) -> some View {
            HStack(spacing: 6) {
                configuration.icon.font(.system(size: 12, weight: .medium))
                configuration.title.font(.system(size: 13, weight: .medium)).lineLimit(1)
            }
        }
    }
}

/// The sidebar's status (docs/design/grey): a yolk dot = needs you, a 10pt grey ring = running, nothing otherwise.
struct SidebarDot: View {
    enum Status { case running, waiting, done, idle, failed }
    let status: Status

    var body: some View {
        switch status {
        case .running: RunningRing()
        case .waiting: WaitingDot().accessibilityLabel("Waiting on you")
        case .failed: Circle().strokeBorder(Color.dsFg3, lineWidth: 1).frame(width: 7, height: 7).accessibilityLabel("Failed")
        case .done, .idle: EmptyView()
        }
    }
}

/// How long ago a row last changed, at its right where the ring or the dot would be (docs/design/j3-ideas). It
/// counts on by itself every minute.
struct RowAgoText: View {
    let date: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            Text(RowAgo.short(since: date, now: timeline.date))
                .font(.system(size: 11)).monospacedDigit().foregroundStyle(Color.dsFg3).lineLimit(1).fixedSize()
                .help("Updated \(date.formatted(.relative(presentation: .named)))")
                .accessibilityLabel("Updated \(date.formatted(.relative(presentation: .named)))")
        }
    }
}

/// The 1pt lines that hang a side conversation from the one it came from: its own elbow, and the lines of the levels
/// above it that go on past it. Each level's line runs under the start of its parent's title.
struct TreeLines: View {
    let depth: Int
    let shape: SidebarTree.Shape

    var body: some View {
        Canvas { context, size in
            let mid = size.height / 2
            func x(_ level: Int) -> CGFloat { CGFloat(level - 1) * 14 + 13 }
            var path = Path()
            for level in 1 ..< depth where shape.through[level - 1] {
                path.move(to: CGPoint(x: x(level), y: 0))
                path.addLine(to: CGPoint(x: x(level), y: size.height))
            }
            let own = x(depth)
            path.move(to: CGPoint(x: own, y: 0))
            path.addLine(to: CGPoint(x: own, y: shape.last ? mid - 4 : size.height))
            path.move(to: CGPoint(x: own, y: mid - 4))
            path.addQuadCurve(to: CGPoint(x: own + 4, y: mid), control: CGPoint(x: own, y: mid))
            path.addLine(to: CGPoint(x: CGFloat(depth) * 14 + 5, y: mid))
            context.stroke(path, with: .color(Color.dsFg3.opacity(0.45)), lineWidth: 1)
        }
        // A point over and under the row, across the 1pt between rows, so a line is unbroken.
        .padding(.vertical, -1)
        .frame(width: CGFloat(depth) * 14 + 6)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

extension View {
    /// A sidebar row: radius 7, 6×8 padding, a grey fill when selected or under the pointer.
    func rowChrome(selected: Bool, leading: CGFloat = 8, height: CGFloat = 29) -> some View {
        modifier(RowChrome(selected: selected, leading: leading, height: height))
    }
}

struct RowChrome: ViewModifier {
    let selected: Bool
    let leading: CGFloat
    let height: CGFloat
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .padding(.leading, leading)
            .padding(.trailing, 8)
            .frame(minHeight: height)
            .background(selected ? Color.dsChip : hovering ? Color.dsChip.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous))
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}

extension Notification.Name {
    static let newChat = Notification.Name("piopio.newChat")
    /// New Temporary Chat (⌃⌘N, docs/spec/14 M4): the start page's box turns temporary.
    static let newTemporaryChat = Notification.Name("piopio.newTemporaryChat")
}

/// A project row: folder, name, and a + that starts a session there (or a chat, in a folder you only chat about).
/// Clicking the row folds or unfolds its sessions (a chevron marks a folded one). On
/// the open project the + always shows (on a grey fill) and the name is medium weight; on the others it shows on hover
/// or keyboard focus, in place of the branch. VoiceOver reaches it as the row's "New session" action.
private struct ProjectRow: View {
    enum Plus { case session, chat }
    let project: ProjectInfo
    let selected: Bool
    let isOpen: Bool
    let plus: Plus?
    /// Whether its sessions are folded away; nil when it has none.
    let folded: Bool?
    /// While it's folded: its live conversations, and whether one runs or needs you.
    var glance: (live: Int, running: Bool, waiting: Bool)?
    /// While it's folded: the factories that work here (docs/spec/56 §5.1), a small glyph after the name. Unfolded,
    /// each has its row.
    var factories = 0
    let toggle: () -> Void
    /// Folders dropped from Finder: linked to the project (18 §18).
    var link: (([URL]) -> Bool)?
    /// The project's settings sheet (18 §19).
    var settings: (() -> Void)?
    let start: () -> Void
    @State private var hovering = false
    @State private var dropping = false
    @FocusState private var settingsFocused: Bool
    /// "Linked Bibliografía", for a moment after a drop.
    @State private var linked: String?
    @FocusState private var plusFocused: Bool

    private var showsPlus: Bool { plus != nil && (isOpen || hovering || plusFocused || settingsFocused) }
    private var plusLabel: String { "New conversation in \(project.name)" }

    var body: some View {
        ZStack(alignment: .trailing) {
            Button(action: toggle) {
                HStack(spacing: 10) {
                    RowGlyph(symbol: "folder")
                    Text(project.name).font(.system(size: 13, weight: isOpen ? .medium : .regular))
                        .foregroundStyle(project.missing == true ? Color.dsFg3 : Color.dsFg).lineLimit(1)
                    if folded == true {
                        Image(systemName: "chevron.right").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg3)
                    }
                    if factories > 0 {
                        Image(systemName: "shippingbox").font(.system(size: 9.5)).foregroundStyle(Color.dsFg3)
                            .help(factories == 1 ? "A factory works here" : "\(factories) factories work here")
                            .accessibilityLabel(factories == 1 ? "A factory works here" : "\(factories) factories work here")
                    }
                    Spacer(minLength: 4)
                    if project.missing == true {
                        Text("missing").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
                    } else if let linked {
                        Text(linked).font(.system(size: 11)).foregroundStyle(Color.dsLink).lineLimit(1).transition(.opacity)
                    } else if let glance, !showsPlus || glance.waiting {
                        HStack(spacing: 6) {
                            if glance.waiting { SidebarDot(status: .waiting).help("A conversation here needs you") }
                            else if glance.running { SidebarDot(status: .running) }
                            if !showsPlus, glance.live > 0 {
                                Text("\(glance.live) open").font(.system(size: 12)).foregroundStyle(Color.dsFg2).help("Running, waiting on you, or used in the last 3 days")
                            }
                        }
                    } else if !showsPlus, let branch = project.branch {
                        Text(branch).font(.system(size: 11, design: .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    }
                    // Room for the settings and the +, only while they show: "2 open" sits at the edge.
                    if showsPlus { Color.clear.frame(width: settings == nil ? 22 : 50, height: 1) }
                }
                .rowChrome(selected: selected)
            }
            .buttonStyle(.plain)
            .help(folded == nil ? "New conversation in \(project.name)" : folded == true ? "Show its conversations" : "Hide its conversations")
            .accessibilityValue(folded == nil ? "" : folded == true ? "Collapsed" : "Expanded")
            .accessibilityAction(named: "New conversation") { if plus != nil { start() } }
            .accessibilityAction(named: "Project settings") { settings?() }
            if plus != nil {
              HStack(spacing: 2) {
                // Settings, then + (docs/spec/18 §19): shown on hover and on the project you're in.
                if let settings {
                    Button(action: settings) {
                        Image(systemName: "slider.horizontal.3").font(.system(size: 11, weight: .medium))
                            .foregroundStyle(Color.dsFg2)
                            .frame(width: 26, height: 26)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .focused($settingsFocused)
                    .opacity(showsPlus ? 1 : 0)
                    .help("Project settings")
                    .accessibilityLabel("\(project.name) settings")
                }
                Button(action: start) {
                    Image(systemName: "plus").font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(isOpen ? Color.dsFg : Color.dsFg2)
                        .frame(width: 26, height: 26)
                        .background(isOpen ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .focused($plusFocused)
                .opacity(showsPlus ? 1 : 0)
                .padding(.trailing, 2)
                .help("New conversation in this folder")
                .accessibilityLabel(plusLabel)
              }
              .padding(.trailing, -2)
            }
        }
        .onHover { hovering = $0 }
        .overlay {
            if dropping {
                RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous).strokeBorder(Color.dsLink.opacity(0.7), lineWidth: 1.5)
                    .background(Color.dsLink.opacity(0.08), in: RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous))
                    .allowsHitTesting(false)
            }
        }
        .dropDestination(for: URL.self) { urls, _ in
            guard link?(urls) == true else { return false }
            let name = urls.first.map(\.lastPathComponent) ?? ""
            withAnimation { linked = urls.count == 1 ? "Linked \(name)" : "Linked \(urls.count) folders" }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { withAnimation { linked = nil } }
            return true
        } isTargeted: { dropping = $0 && link != nil }
        .help(dropping ? "Link to \(project.name)" : "")
    }
}

/// The Projects + (docs/spec/18 §17): New Project, Open Folder…, and the folders this Mac already has (git repos in the
/// usual places and folders pi worked in), the first four in the menu and the rest under More Folders.
private struct ProjectsAddMenu: View {
    let recent: [RecentFolder]

    var body: some View {
        Menu {
            Button { NotificationCenter.default.post(name: .newProject, object: nil) } label: { Text("New Project…"); Text("A folder you have, or an empty one") }
            Button { NotificationCenter.default.post(name: .openProject, object: nil) } label: { Text("Open Folder…"); Text("One you already have") }
            // The third way in (ux-ui audit 2026-12-12): it was only on the New project page.
            Button { NotificationCenter.default.post(name: .cloneRepository, object: nil) } label: { Text("Clone from GitHub…"); Text("Into a folder in ~/Piopio") }
            if !recent.isEmpty {
                Section("On This Mac") {
                    ForEach(recent.prefix(4)) { folder($0) }
                    if recent.count > 4 {
                        Menu("More Folders") { ForEach(recent.dropFirst(4).prefix(16)) { folder($0) } }
                    }
                }
            }
        } label: {
            Image(systemName: "plus").font(.system(size: 11)).foregroundStyle(Color.dsFg2).frame(width: 20, height: 20).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .help("New project or open a folder")
        .accessibilityLabel("Add a project")
    }

    private func folder(_ f: RecentFolder) -> some View {
        Button { NotificationCenter.default.post(name: .openProject, object: f.url) } label: {
            Text(f.url.lastPathComponent)
            Text(f.branch.map { "\(f.path) · \($0)" } ?? f.path)
        }
    }
}

/// New Temporary Chat (docs/spec/14 M4): the New conversation page, its box already temporary.
@MainActor func startTemporaryChat() {
    AskBox.nextIsTemporary = true
    NotificationCenter.default.post(name: .newChat, object: nil)
    NotificationCenter.default.post(name: .newTemporaryChat, object: nil)
}

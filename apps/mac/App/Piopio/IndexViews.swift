import PiopioKit
import PiopioTranscript
import SwiftUI

/// The Projects index (docs/design v2, 0b): every project and session, filterable, with what needs you.
struct ProjectsIndex: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    /// The project the sidebar opened it at (expanded and highlighted).
    var focus: String?
    @State private var filter = ""
    @AppStorage("projectsScope") private var scope: Scope = .active
    @AppStorage("projectsSort") private var sort: Sort = .recent
    @State private var expanded: Set<String> = []
    @State private var showingEarlier: Set<String> = []

    enum Scope: String, CaseIterable { case active = "Active", all = "All", archived = "Archived" }
    enum Sort: String, CaseIterable { case recent = "Recent", name = "Name" }

    private static let archiveAfter: TimeInterval = 30 * 86_400
    private static let liveWindow: TimeInterval = 3 * 86_400

    var body: some View {
        SectionPage(title: "Projects", state: subtitle, waits: waiting > 0) {
            Button("New Project…") { NotificationCenter.default.post(name: .newProject, object: nil) }.buttonStyle(PillStyle(kind: .outline))
        } content: {
            SectionFilters {
                ForEach(Scope.allCases, id: \.self) { s in FilterChip(s.rawValue, on: scope == s) { scope = s } }
            } trailing: {
                SectionMenu(title: sort.rawValue, help: "The order of the projects") {
                    Picker("Sort", selection: $sort) { ForEach(Sort.allCases, id: \.self) { Text($0.rawValue).tag($0) } }.pickerStyle(.inline).labelsHidden()
                }
                SectionSearch("Search", text: $filter)
            }
            table
        }
        .onAppear { if let focus { expanded.insert(focus) } }
        .onChange(of: focus) { _, f in if let f { expanded.insert(f) } }
    }

    private var waiting: Int { engine.buildSessions.filter { $0.listed && engine.liveStatus[$0.ref.id] == .waitingApproval }.count }

    private var subtitle: String {
        let projects = "\(engine.projects.count) project\(engine.projects.count == 1 ? "" : "s")"
        return waiting > 0 ? "\(projects) · \(waiting) need\(waiting == 1 ? "s" : "") you" : projects
    }

    private func sessions(_ p: ProjectInfo) -> [SessionSummary] {
        let all = engine.sessions(in: p).filter { $0.listed }
        let now = Date()
        let scoped = all.filter { s in
            let age = now.timeIntervalSince(MainSidebar.date(s.updatedAt))
            switch scope {
            case .active: return age < Self.archiveAfter || engine.liveStatus[s.ref.id] == .running || engine.liveStatus[s.ref.id] == .waitingApproval
            case .archived: return age >= Self.archiveAfter
            case .all: return true
            }
        }
        guard !filter.isEmpty else { return scoped }
        return scoped.filter { $0.title.localizedCaseInsensitiveContains(filter) || p.name.localizedCaseInsensitiveContains(filter) }
    }

    private var projects: [ProjectInfo] {
        let list = engine.projects.filter { p in
            filter.isEmpty || p.name.localizedCaseInsensitiveContains(filter) || !sessions(p).isEmpty
        }.filter { scope != .archived || !sessions($0).isEmpty }
        switch sort {
        case .name: return list.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        case .recent: return list.sorted { latest($0) > latest($1) }
        }
    }

    private func latest(_ p: ProjectInfo) -> String { engine.sessions(in: p).map(\.updatedAt).max() ?? p.addedAt }

    /// The branch and date columns, the same for the head, the projects and their conversations.
    private static let branchWidth: CGFloat = 150
    private static let dateWidth: CGFloat = 110

    private var table: some View {
        VStack(alignment: .leading, spacing: 0) {
            if projects.isEmpty {
                SectionNothing(engine.projects.isEmpty ? "No projects yet." : "Nothing matches.")
            } else {
                HStack(spacing: 12) {
                    Text("Name").frame(maxWidth: .infinity, alignment: .leading)
                    Text("Branch").frame(width: Self.branchWidth, alignment: .leading)
                    Text("Updated").frame(width: Self.dateWidth, alignment: .trailing)
                }
                .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                .padding(.horizontal, 12).padding(.top, 24).padding(.bottom, 6)
                ForEach(projects) { p in
                    projectRow(p)
                    if expanded.contains(p.id) { sessionRows(p) }
                }
            }
        }
    }

    private func projectRow(_ p: ProjectInfo) -> some View {
        let open = expanded.contains(p.id)
        let count = engine.sessions(in: p).filter { $0.listed }.count
        return Button {
            if open { expanded.remove(p.id) } else { expanded.insert(p.id) }
        } label: {
            HStack(spacing: 12) {
                HStack(spacing: 12) {
                    Image(systemName: "folder").font(.system(size: 14)).foregroundStyle(Color.dsFg2)
                        .frame(width: 40, height: 32)
                        .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(p.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                            Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)).foregroundStyle(Color.dsFg3)
                                .rotationEffect(.degrees(open ? 90 : 0)).accessibilityHidden(true)
                        }
                        Text(p.missing == true ? "Its folder isn't there" : count == 0 ? "No conversations" : "\(count) conversation\(count == 1 ? "" : "s")")
                            .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    }
                    .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(p.branch ?? "").foregroundStyle(Color.dsFg2).truncationMode(.middle).frame(width: Self.branchWidth, alignment: .leading)
                Text(BuildSessionView.relative(latest(p))).foregroundStyle(Color.dsFg2).frame(width: Self.dateWidth, alignment: .trailing)
            }
            .font(.system(size: 13)).lineLimit(1)
            .sectionRow(on: focus == p.id)
        }
        .buttonStyle(.plain)
        .accessibilityHint(open ? "Hides its conversations" : "Shows its conversations")
        .contextMenu {
            Button("New Conversation…") { NotificationCenter.default.post(name: .newBuildSession, object: p.id) }
            Button("Reveal in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: p.path)]) }
        }
    }

    @ViewBuilder private func sessionRows(_ p: ProjectInfo) -> some View {
        let list = sessions(p).sorted { $0.updatedAt > $1.updatedAt }
        let now = Date()
        let recent = list.filter { now.timeIntervalSince(MainSidebar.date($0.updatedAt)) < Self.liveWindow || engine.liveStatus[$0.ref.id] != nil && engine.liveStatus[$0.ref.id] != .idle }
        let earlier = list.filter { s in !recent.contains { $0.ref.id == s.ref.id } }
        let showAll = showingEarlier.contains(p.id) || !filter.isEmpty || scope == .archived
        ForEach(showAll ? list : recent, id: \.ref.id) { s in sessionRow(s, project: p) }
        if !showAll, !earlier.isEmpty {
            Button("Show \(earlier.count) earlier conversation\(earlier.count == 1 ? "" : "s")") { showingEarlier.insert(p.id) }
                .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                .padding(.leading, 64).frame(maxWidth: .infinity, alignment: .leading).frame(height: 36)
        }
        if list.isEmpty {
            Button("New conversation in \(p.name)…") { NotificationCenter.default.post(name: .newBuildSession, object: p.id) }
                .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                .padding(.leading, 64).frame(maxWidth: .infinity, alignment: .leading).frame(height: 36)
        }
    }

    private func sessionRow(_ s: SessionSummary, project p: ProjectInfo) -> some View {
        let status = engine.liveStatus[s.ref.id]
        return Button { item = .session(s.ref.id) } label: {
            HStack(spacing: 12) {
                HStack(spacing: 8) {
                    SidebarDot(status: status == .running ? .running : status == .waitingApproval ? .waiting : status == .error ? .failed : .done)
                    Text(s.title).foregroundStyle(Color.dsFg)
                }
                .padding(.leading, 34)
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(s.worktree?.branch ?? p.branch ?? "").truncationMode(.middle).frame(width: Self.branchWidth, alignment: .leading)
                Group {
                    switch status {
                    case .waitingApproval?: Text("Waiting on you").foregroundStyle(Color.dsFg)
                    case .running?: Text("Running")
                    default: Text(BuildSessionView.relative(s.updatedAt))
                    }
                }
                .frame(width: Self.dateWidth, alignment: .trailing)
            }
            .font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1)
            .sectionRow(height: 40)
        }
        .buttonStyle(.plain)
    }
}

/// The full list of agents or conversations ("N more ›"): the agents as contacts, by who you talked with last.
struct SectionIndex: View {
    let engine: EngineController
    let section: SidebarSection
    @Binding var item: SidebarItem
    @State private var filter = ""

    private var isAgents: Bool { section == .agents }

    var body: some View {
        SectionPage(title: section.title, state: state, waits: isAgents && rows.contains(where: waits)) {
            Button(isAgents ? "New Agent…" : "New Conversation") { NotificationCenter.default.post(name: isAgents ? .newAgent : .newChat, object: nil) }
                .buttonStyle(PillStyle(kind: .outline))
        } content: {
            // A handful of agents needs no search.
            if !isAgents || rows.count > 6 {
                SectionFilters { EmptyView() } trailing: { SectionSearch("Search", text: $filter) }
            }
            if filtered.isEmpty { SectionNothing("Nothing matches.") }
            VStack(spacing: 0) {
                ForEach(filtered, id: \.ref.id) { s in if isAgents { contact(s) } else { conversation(s) } }
            }
            .padding(.top, 18)
        }
        .task(id: engine.agents.map(\.updatedAt)) { if isAgents { await AgentPreviews.shared.load(engine) } }
    }

    private var rows: [SessionSummary] {
        isAgents ? engine.agents.sorted { AgentPreviews.shared.lastTalk($0) > AgentPreviews.shared.lastTalk($1) } : engine.threads
    }

    private var filtered: [SessionSummary] { filter.isEmpty ? rows : rows.filter { $0.title.localizedCaseInsensitiveContains(filter) } }

    private func waits(_ s: SessionSummary) -> Bool { engine.inbox.contains { $0.agent.id == s.ref.id && $0.needsYou } }
    private func wrote(_ s: SessionSummary) -> Bool { (s.agent?.status?.inbox ?? 0) > 0 }

    /// "Rita waits for you"; "Rita wrote to you 36 minutes ago"; or how many there are.
    private var state: String {
        let all = rows
        let count = "\(all.count) \(isAgents ? "agent" : "conversation")\(all.count == 1 ? "" : "s")"
        guard isAgents else { return count }
        let asking = all.filter(waits)
        if let first = asking.first { return asking.count == 1 ? "\(first.title) waits for you" : "\(asking.count) wait for you" }
        if let last = all.first(where: wrote) { return "\(last.title) wrote to you \(BuildSessionView.relative(AgentPreviews.shared.lastTalk(last)))" }
        return count
    }

    private func contact(_ s: SessionSummary) -> some View {
        let running = engine.liveStatus[s.ref.key] == .running
        let wrote = wrote(s)
        return Button { item = .agent(s.ref.id) } label: {
            HStack(spacing: 14) {
                AgentFace(summary: s, size: 40, running: running)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(s.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg)
                        if s.agent?.location == .cloud { Image(systemName: "cloud").font(.system(size: 11)).foregroundStyle(Color.dsFg2).help("In your cloud") }
                    }
                    Text(AgentPreviews.shared.line(s, engine)).font(.system(size: 13)).foregroundStyle(wrote ? Color.dsFg : Color.dsFg2)
                }
                .lineLimit(1)
                Spacer(minLength: 12)
                if s.agent?.draft != true {
                    Text(running ? "now" : MainSidebar.shortTime(AgentPreviews.shared.lastTalk(s))).font(.system(size: 13)).foregroundStyle(Color.dsFg2).monospacedDigit().fixedSize()
                }
                Group {
                    if waits(s) { WaitingDot().help("Waiting on you").accessibilityLabel("Waiting on you") }
                    else if wrote { Circle().fill(Color.accentColor).frame(width: 7, height: 7).help("Wrote to you").accessibilityLabel("Wrote to you") }
                    else { Color.clear }
                }
                .frame(width: 8, height: 8)
            }
            .sectionRow(height: 68)
        }
        .buttonStyle(.plain)
        .help(MainSidebar.agentLine(s))
    }

    private func conversation(_ s: SessionSummary) -> some View {
        Button { item = .chat(s.ref.id) } label: {
            HStack(spacing: 12) {
                Image(systemName: "bubble.left").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18).accessibilityHidden(true)
                Text(s.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                Spacer(minLength: 12)
                Text(BuildSessionView.relative(s.updatedAt)).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
            }
            .lineLimit(1)
            .sectionRow(height: 44)
        }
        .buttonStyle(.plain)
    }
}

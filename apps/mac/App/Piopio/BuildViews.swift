import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI
import UniformTypeIdentifiers

extension Notification.Name {
    /// An offer's button on an older card, or a subagent's row (object: the session id; userInfo: kind, call).
    static let transcriptOffer = Notification.Name("piopio.transcriptOffer")
}

// Build mode (docs/spec/05-build, docs/design 2a): projects with their sessions in the sidebar, and a
// session view with tool cards. Approvals, checkpoints, the inspector and git arrive in milestones 2.2–2.4.

@MainActor
enum BuildActions {
    /// Asks for a folder, adds it as a project, and starts a session in it when it has none.
    static func addProject(engine: EngineController, select: @escaping (String) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Add Project"
        panel.message = "Choose a folder to work on. Sessions run with pi-coding-agent inside it."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { await add(url, engine: engine, select: select) }
    }

    /// With Build off (docs/spec/15): asks for a folder to chat about and starts a chat in it.
    static func addFolderToChat(engine: EngineController, select: @escaping (String) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Add Folder"
        panel.message = "Choose a folder to chat about. Chats can read its files; they don't run commands."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task {
            guard let project = await engine.addProject(url, lens: .chat) else { return }
            await chat(in: project, engine: engine, select: select)
        }
    }

    /// A chat in a folder (the Folder lens, docs/spec/04-chat §2): reads files, no commands.
    static func chat(in project: ProjectInfo, engine: EngineController, select: (String) -> Void) async {
        if let ref = await engine.createBuildSession(in: project, profile: .chat) {
            try? await engine.refreshCatalog()
            select(ref.id)
        }
    }

    static func add(_ url: URL, engine: EngineController, select: (String) -> Void) async {
        guard let project = await engine.addProject(url, lens: .build) else { return }
        if let latest = engine.sessions(in: project).first {
            select(latest.ref.id)
        } else if let ref = await engine.createBuildSession(in: project) {
            select(ref.id)
        }
    }
}

/// A Build session (docs/design 2a): header with the project and branch, transcript with tool cards, composer.
struct BuildSessionView: View {
    let engine: EngineController
    let session: ThreadModel
    let summary: SessionSummary
    /// Shown in Chat (docs/spec/04-chat §2): file browser and preview instead of the terminal and git.
    var chatLens = false

    /// The right column (docs/design/session-panel): closed by default; opens on Summary the first time a turn changes
    /// files; your toggle is then kept per session.
    @State private var showInspector = false
    /// Stepped aside because the window got too narrow (docs/design/card-layout): back when it widens, or when you open it.
    @State private var panelAutoHidden = false
    @State private var sessionWidth = 1200.0
    /// The conversation keeps at least this much beside the panel.
    static let minConversation = 460.0
    private var panelShown: Bool { showInspector && !threadsUp && !panelAutoHidden }
    /// A coordinator's Threads (docs/spec/61 §4.2) have the column until you hide them or open another panel.
    @State private var threadsOn = true
    private var threadsUp: Bool { coordinated != nil && threadsOn }
    /// The thread open in their place.
    @State private var threadOpen: String?
    /// The thread whose changes you review in the conversation's place.
    @State private var threadReviewed: String?
    /// The file its review opens on; nil for its first.
    @State private var threadReviewedFile: String?
    private var inReview: Bool { reviewing || threadReviewed != nil }
    @AppStorage("threadsWidth") private var threadsPreferred = 330.0
    @AppStorage("threadWidth") private var threadPreferred = 440.0
    /// The subagent open in the column instead of its panel (docs/spec/37 SB4).
    @State private var subagentOpen: String?
    @AppStorage("subagentWidth") private var subagentPreferred = 400.0
    private var columnShown: Bool { (showInspector || subagentOpen != nil || threadsUp) && !panelAutoHidden }
    /// The subagent the column shows now: none while a narrow window hides the column, so no row looks open.
    private var subagentShown: String? { panelAutoHidden ? nil : subagentOpen }
    @AppStorage("sessionPanel") private var inspectorTab = SessionPanel.inspector
    /// Each panel's width as you last dragged it (every session shares them; the Browser's also with chats).
    @AppStorage("filesWidth") private var filesPreferred = 280.0
    @AppStorage("browserWidth") private var browserPreferred = 440.0
    @AppStorage("simulatorWidth") private var simulatorPreferred = 340.0
    /// The View tab's (docs/spec/71), shared with chats.
    @AppStorage("viewWidth") private var viewPreferred = 560.0
    /// A project that builds for iOS: the session has the simulator tools, and the toolbar the Simulator view (spec 68 S4).
    @State private var appleProject = false
    /// The simulator step that last opened the Simulator view, so only a new one opens it again.
    @State private var simulatorSeen: String?
    @AppStorage("inspectorWidth") private var inspectorPreferred = 300.0
    /// The narrowest each panel goes; below that line the window hides it instead.
    private var panelMin: Double { subagentOpen != nil ? 340 : threadsUp ? (threadOpen != nil ? 340 : 280) : inspectorTab == .browser ? 320 : inspectorTab == .view ? 360 : inspectorTab == .simulator ? 260 : inspectorTab == .files ? 240 : 280 }
    /// The widest the panel may be: the conversation keeps at least `minConversation`.
    private var panelMax: Double { max(panelMin, sessionWidth - CardLayout.margin - Self.minConversation) }
    private var panelPreferred: Double {
        get { subagentOpen != nil ? subagentPreferred : threadsUp ? (threadOpen != nil ? threadPreferred : threadsPreferred) : inspectorTab == .browser ? browserPreferred : inspectorTab == .view ? viewPreferred : inspectorTab == .simulator ? simulatorPreferred : inspectorTab == .files ? filesPreferred : inspectorPreferred }
        nonmutating set {
            if subagentOpen != nil { subagentPreferred = newValue; return }
            if threadsUp {
                if threadOpen != nil { threadPreferred = newValue } else { threadsPreferred = newValue }
                return
            }
            switch inspectorTab {
            case .browser: browserPreferred = newValue
            case .simulator: simulatorPreferred = newValue
            case .view: viewPreferred = newValue
            case .files: filesPreferred = newValue
            case .inspector: inspectorPreferred = newValue
            }
        }
    }
    /// The panel's width: yours, narrower when the window can't fit it.
    private var panelWidth: Double { min(max(panelMin, panelPreferred), panelMax) }
    /// The file the Files panel shows in place of its tree (a path chip, a file card, Read).
    @State private var previewing: String?
    @State private var filesFilter = FilesFilter.all
    @State private var reviewing = false
    @State private var reviewFile: String?
    @State private var git: GitModel?
    @State private var committing = false
    @State private var creatingPR = false
    /// Review a pull request: its number (05-build "Review by an agent").
    @State private var reviewingPR = false
    @State private var workingOnIssue = false
    @AppStorage("buildTerminal") private var showTerminal = false
    /// The background command whose tab the drawer shows (TM4), set by its tab or its row in Background (docs/spec/43).
    @State private var drawerProcess: String?
    /// When you last cleared Background's finished rows in this conversation (docs/spec/43 BG11).
    @State private var backgroundClearedAt: Date?

    @State private var removingCoordinator = false

    private var project: ProjectInfo? { engine.projects.first { $0.path == (summary.projectPath ?? summary.cwd) } }
    /// The project this conversation coordinates (docs/spec/61); nil for any other.
    private var coordinated: ProjectInfo? { engine.coordinated(by: summary.ref.id) }

    /// The column's leading edge: drag to resize it, between its narrowest and what leaves the conversation its room.
    private var panelResizeHandle: some View {
        ColumnResizeHandle(name: subagentOpen != nil ? "Subagent" : threadsUp ? "Threads" : inspectorTab.title, width: panelWidth, range: panelMin...panelMax,
                           preferred: Binding(get: { panelPreferred }, set: { panelPreferred = $0 }))
    }

    var body: some View {
        // The session in its card, and the panel beside it (docs/design/card-layout): Files and the Inspector flat on
        // the window, the Browser in a card of its own.
        HStack(spacing: CardLayout.margin) {
            VStack(spacing: 0) {
                if !inReview { header }
                if !inReview, let side = summary.side { SideStartedBar(engine: engine, side: side) }
                if !inReview, let startedBy = summary.startedBy { OutsideStartedBar(startedBy: startedBy) }
                if !inReview, let parent = summary.parent { SideStartedBar(engine: engine, subagentOf: parent.id) }
                if !inReview, let move = summary.move { CloudMoveStrip(engine: engine, summary: summary, move: move) }
                if !inReview, summary.adoptedWorktree != nil, let worktree = summary.worktree { AdoptedWorktreeBar(engine: engine, summary: summary, branch: worktree.branch) }
                if let notice = git?.notice {
                    Text(notice.text).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        .lineLimit(2).padding(.horizontal, 24).padding(.bottom, 6).frame(maxWidth: .infinity, alignment: .leading)
                }
                if let worktree = summary.worktree, let finished = worktree.finished {
                    Text(finished == .merged ? "Merged \(worktree.branch) into \(worktree.base). The worktree was removed; this session now works in the project folder." : "The worktree and \(worktree.branch) were discarded. This session now works in the project folder.")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        .padding(.horizontal, 12).padding(.vertical, 7)
                        .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.row))
                        .padding(.horizontal, 24).padding(.bottom, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if let project, project.waitsForTrust {
                    TrustBanner(engine: engine, project: project)
                        .padding(.horizontal, 24).padding(.bottom, 8)
                }
                // A review by an agent of this session (or this review's own findings, for a pull request).
                if !inReview, !chatLens, let review = summary.review {
                    ReviewPanel(review: review, session: session)
                        .frame(maxWidth: DS.column)
                        .padding(.horizontal, 24).padding(.bottom, 8)
                }
                if reviewing {
                    DiffReview(session: session, title: summary.title, selected: reviewFile, commit: !chatLens && git?.status?.repo == true && (git?.changedCount ?? 0) > 0 ? { committing = true } : nil) { reviewing = false }
                } else if let id = threadReviewed, let thread = engine.buildSessions.first(where: { $0.ref.id == id }) {
                    ThreadReview(engine: engine, thread: engine.thread(thread.ref), title: "Threads / \(thread.title)", file: threadReviewedFile) { threadReviewed = nil }.id("\(id) \(threadReviewedFile ?? "")")
                } else {
                    conversationWithChanges
                }
                if showTerminal, !chatLens, let cwd = summary.cwd {
                    TerminalDrawer(cwd: cwd, session: session, previewProfile: summary.projectPath ?? cwd, selectedProcess: $drawerProcess) { showTerminal = false }
                        .padding(.horizontal, 8)
                        .padding(.bottom, 8)
                }
            }
            .contentCard()
            if columnShown && !inReview {
                VStack(spacing: 0) {
                    if let open = subagentOpen {
                        SubagentPanel(engine: engine, parentId: summary.ref.id, selected: open,
                                      select: { id in subagentOpen = id },
                                      close: { withAnimation(.easeOut(duration: 0.15)) { subagentOpen = nil } })
                    } else if threadsUp {
                        threadsColumn
                    } else {
                    switch inspectorTab {
                    case .files:
                        if let cwd = summary.cwd {
                            FilesPanel(engine: engine, session: session, summary: summary, cwd: cwd, filter: $filesFilter, preview: $previewing, mention: mention)
                        }
                    case .browser:
                        BrowserPanel(refID: summary.ref.id, onStop: { Task { await session.stop() } },
                                     onClose: { withAnimation(.easeOut(duration: 0.2)) { showInspector = false } },
                                     engine: engine, thread: session)
                    case .simulator:
                        SimulatorPanel(session: session, refID: summary.ref.id, folder: summary.cwd ?? summary.projectPath, onStop: { Task { await session.stop() } },
                                       onClose: { withAnimation(.easeOut(duration: 0.2)) { showInspector = false } },
                                       engine: engine)
                    case .view:
                        // A visual or an HTML file to comment on (docs/spec/71).
                        ViewPanel(engine: engine, thread: session, cwd: summary.cwd,
                                  onClose: { withAnimation(.easeOut(duration: 0.2)) { inspectorTab = .inspector; showInspector = false } })
                    case .inspector:
                        InspectorPanel(engine: engine, session: session, summary: summary, project: project, git: git, chatLens: chatLens,
                                       committing: $committing, onReview: review, onOpenFile: openFile, onShowInFiles: {
                                           filesFilter = .touched
                                           previewing = nil
                                           inspectorTab = .files
                                       }, background: background)
                    }
                    }
                }
                .frame(width: panelWidth)
                .frame(maxHeight: .infinity, alignment: .top)
                .contentCard(panelCarded)
                .overlay(alignment: .leading) { panelResizeHandle }
            }
        }
        .ownsContentCard()
        .onGeometryChange(for: Double.self) { $0.size.width } action: { width in
            // Crossing the line hides or brings back the panel; opening it in between is yours and stays.
            let line = panelMin + CardLayout.margin + Self.minConversation
            let wasNarrow = sessionWidth < line, narrow = width < line
            sessionWidth = width
            guard narrow != wasNarrow else { return }
            withAnimation(.easeOut(duration: 0.15)) { panelAutoHidden = narrow }
        }
        // The model opened a page here: show the Browser view (docs/spec/22 §5).
        .onChange(of: BrowserCenter.shared.reveals[summary.ref.id]) { _, count in
            guard count != nil else { return }
            withAnimation(.easeOut(duration: 0.15)) { reveal(.browser) }
        }
        // Keyed by the model: after a merge, a discard or a move the app makes a new one, which must open.
        .task(id: ObjectIdentifier(session)) { await session.open() }
        .task(id: summary.ref.id) {
            backgroundClearedAt = BackgroundBlock.clearedAt(summary.ref.id)
            threadsOn = !Self.threadsHidden.contains(summary.ref.id)
            // The panel opens when you ask for it: what a turn changed shows under its answer.
            showInspector = Self.inspectorChoice(summary.ref.id) ?? false
            // PIOPIO_DEMO_PANEL=files | files:touched | files:<path> | inspector | simulator: captures open on that panel.
            if let demo = ProcessInfo.processInfo.environment["PIOPIO_DEMO_PANEL"] {
                let parts = demo.split(separator: ":", maxSplits: 1).map(String.init)
                inspectorTab = parts[0] == "files" ? .files : parts[0] == "simulator" ? .simulator : .inspector
                if parts.count == 2 { if parts[1] == "touched" { filesFilter = .touched } else { previewing = parts[1] } }
                showInspector = true
            }
        }
        .onChange(of: summary.followUps) { _, items in session.setFollowUps(items ?? ThreadView.demoFollowUps) }
        .onAppear { session.setFollowUps(summary.followUps ?? ThreadView.demoFollowUps) }
        .onReceive(NotificationCenter.default.publisher(for: .revealInInspector)) { note in
            guard let target = note.object as? RevealTarget, target.sessionId == session.ref.id, let cwd = summary.cwd else { return }
            previewing = target.path.hasPrefix(cwd + "/") ? String(target.path.dropFirst(cwd.count + 1)) : target.path
            withAnimation(.easeOut(duration: 0.15)) { reveal(.files) }
        }
        .task(id: summary.cwd) {
            guard let cwd = summary.cwd else { return }
            let model = GitModel(cwd: cwd, engine: engine)
            git = model
            await model.refresh()
        }
        .onChange(of: session.state?.status) { _, status in
            if status == .idle { Task { await git?.refresh() } }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in Task { await git?.refresh() } }
        .sheet(isPresented: $committing) { if let git { CommitSheet(git: git, session: session) } }
        .sheet(item: Binding(get: { session.viewing }, set: { session.viewing = $0 })) { target in
            if let cwd = summary.cwd { FileViewer(engine: engine, cwd: cwd, target: target) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .showCommit)) { note in
            if note.object as? String == session.ref.id { committing = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: .previewFile)) { note in
            if chatLens, let path = note.object as? String { openFile(path) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .showReview)) { note in
            if note.object as? String == session.ref.id { reviewing = true }
        }
        .sheet(item: Binding(get: { session.restoring }, set: { session.restoring = $0 })) { checkpoint in
            RestoreSheet(session: session, checkpoint: checkpoint)
        }
        .sheet(item: Binding(get: { session.editingPlan }, set: { session.editingPlan = $0 })) { prompt in
            PlanEditorSheet(session: session, prompt: prompt)
        }
    }

    /// The conversation, whose links to a file a thread changed open that change (docs/spec/61 §4.2).
    private var conversationWithChanges: some View {
        conversation
            .onReceive(NotificationCenter.default.publisher(for: .showThreadChange)) { note in
                guard let change = note.object as? ThreadChange, change.coordinator == session.ref.id else { return }
                threadReviewedFile = change.path
                threadReviewed = change.thread
            }
    }

    private var conversation: some View {
        ZStack(alignment: .bottom) {
            TranscriptView(document: session.document)
            // The thread dissolves before it reaches the composer (chat v3).
            LinearGradient(colors: [Color.dsWin.opacity(0), Color.dsWin], startPoint: .top, endPoint: .bottom)
                .frame(height: 150)
                .allowsHitTesting(false)
            VStack(spacing: 8) {
                if !session.isFollowing {
                    JumpToLatestButton(answering: session.isRunning, queued: session.queue.filter { $0.note == nil }.count) { session.scrollToLatest() }
                        .transition(.opacity)
                }
                // What the session waits on you for is the composer's tray (docs/design/grey "Composer tray").
                // Its pull request (docs/spec/05-build G7): checks, comments, Fix CI and Address comments.
                PullRequestBlock(engine: engine, summary: summary)
                Composer(engine: engine, thread: session).frame(maxWidth: DS.column)
            }
            .padding(.horizontal, 32)
            .padding(.bottom, 20)
            .animation(.easeOut(duration: 0.2), value: session.isFollowing)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                session.document.bottomInset = height + 40
            }
        }
        .modifier(SideOffers(engine: engine, ref: summary.ref, document: session.document, openHere: coordinated == nil ? nil : { openThread($0) }))
        .modifier(CoordinatorRemoval(engine: engine, project: coordinated, asking: $removingCoordinator))
        // Its subagents' rows say where each stands, and which one is open beside (docs/spec/37).
        .onChange(of: subagents, initial: true) { _, now in
            session.document.setSubagents(now, open: subagentShown)
            // PIOPIO_DEMO_SUBAGENT=<n>: captures open the nth subagent beside once there is one (once only);
            // PIOPIO_DEMO_SUBAGENT_FILE=<path>: then open that file, which takes the column back.
            let env = ProcessInfo.processInfo.environment
            if !Self.demoSubagentOpened, let n = env["PIOPIO_DEMO_SUBAGENT"].flatMap(Int.init), n > 0, now.count >= n {
                Self.demoSubagentOpened = true
                openSubagent(now[n - 1].id)
                if let file = env["PIOPIO_DEMO_SUBAGENT_FILE"] { Task { try? await Task.sleep(for: .seconds(3)); openFile(file) } }
            }
        }
        .onChange(of: subagentShown) { _, open in session.document.setSubagents(subagents, open: open) }
        .onChange(of: session.processes, initial: true) { _, now in session.document.setProcesses(now) }
        .onChange(of: chatLens, initial: true) { _, lens in
            session.document.setOpensProcesses(!lens)
            session.document.setReviewsChanges(true)
        }
        .onReceive(NotificationCenter.default.publisher(for: .openBackgroundProcess)) { note in
            guard let target = note.object as? BackgroundProcessTarget, target.sessionId == summary.ref.id, !chatLens else { return }
            drawerProcess = target.processId
            showTerminal = true
        }
        .onReceive(NotificationCenter.default.publisher(for: .createPullRequest)) { note in
            if note.object as? String == summary.ref.id { creatingPR = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: .workOnIssue)) { note in
            if note.object as? String == summary.ref.id { workingOnIssue = true }
        }
        .sheet(isPresented: $creatingPR) { CreatePRSheet(engine: engine, ref: summary.ref) { creatingPR = false } }
        .sheet(isPresented: $reviewingPR) { ReviewPullRequestSheet(session: session) }
        .sheet(isPresented: $workingOnIssue) { WorkOnIssueSheet(engine: engine, cwd: summary.projectPath ?? summary.cwd ?? "") }
        .onReceive(NotificationCenter.default.publisher(for: .transcriptOffer)) { note in
            guard note.object as? String == summary.ref.id, let kind = note.userInfo?["kind"] as? String, let call = note.userInfo?["call"] as? String else { return }
            switch kind {
            case SubagentActionKind.open: openSubagent(call)
            case SubagentActionKind.merge: finishTask(call, .merge)
            // What it did is lost with it: asked first.
            case SubagentActionKind.discard: discardingTask = call
            default: takeOffer(kind, call: call)
            }
        }
        .alert("Discard its changes?", isPresented: Binding(get: { discardingTask != nil }, set: { if !$0 { discardingTask = nil } })) {
            Button("Discard", role: .destructive) { if let id = discardingTask { finishTask(id, .discard) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Removes its worktree and branch, with everything it changed. This can't be undone.")
        }
        .alert(taskError ?? "", isPresented: Binding(get: { taskError != nil }, set: { if !$0 { taskError = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }

    /// Piopio's older offers in a conversation: an agent of its own, or a routine here.
    private func takeOffer(_ kind: String, call: String) {
        guard case .tool(let t)? = session.document.item("tool:\(call)") else { return }
        switch kind {
        case "agent":
            // An older card's "Make it an agent" (offer_repeat is gone: Piopio makes automations, docs/spec/27 AU4).
            Task { try? await engine.turnIntoAgent(summary.ref) }
        case "routine":
            // An older card's "Just a routine here": the same thing is an automation now; ask Piopio to make it.
            guard let what = t.args["what"]?.stringValue else { return }
            Task { await session.send("Make it an automation here: \(t.args["when"]?.stringValue ?? "on its schedule"), \(what)") }
        default: break
        }
    }


    /// Background (docs/spec/43): its commands and subagents, for the Summary column's last block; nil when there's none.
    private var background: BackgroundBlock? {
        let rows = BackgroundWork.rows(processes: session.processes, subagents: subagents, clearedAt: backgroundClearedAt)
        guard BackgroundBlock.shows(running: rows.running, finished: rows.finished) else { return nil }
        return BackgroundBlock(running: rows.running, finished: rows.finished, conversationId: summary.ref.id, open: { row in
            switch row.kind {
            case .command:
                // Its tab in the terminal drawer.
                guard !chatLens else { return }
                drawerProcess = row.id
                showTerminal = true
            case .subagent: openSubagent(row.id)
            }
        }, stop: { row in
            switch row.kind {
            case .command: Task { await session.stopProcess(row.id) }
            case .subagent:
                guard let child = engine.buildSessions.first(where: { $0.ref.id == row.id }) else { return }
                Task { await engine.thread(child.ref).stop() }
            }
        }, preview: { address in
            guard let url = URL(string: address) else { return }
            BrowserCenter.shared.session(summary.ref.id).openPreview(url, profile: summary.projectPath ?? summary.cwd ?? "")
        }, clear: {
            let now = Date()
            BackgroundBlock.clear(summary.ref.id, at: now)
            backgroundClearedAt = now
        })
    }

    /// How many commands and subagents run now: the Summary icon's count while the column doesn't show it (BG8).
    private var backgroundRunning: Int {
        session.processes.filter { $0.status == .running }.count
            + subagents.filter { $0.state == "working" || $0.state == "queued" || $0.state == "starting" }.count
    }

    /// This conversation's subagents, oldest first, as their rows show them (docs/spec/37).
    private var subagents: [SubagentInfo] {
        engine.buildSessions.filter { $0.parent?.id == summary.ref.id }.sorted { $0.createdAt < $1.createdAt }.map { s in
            SubagentInfo(id: s.ref.id, title: s.title, state: s.parent?.state?.rawValue ?? "working", line: s.parent?.line,
                         startedAt: s.parent?.startedAt.flatMap(ISODate.parse), endedAt: s.parent?.endedAt.flatMap(ISODate.parse), costUsd: s.parent?.costUsd,
                         alert: s.parent?.alert, agent: s.parent?.agent,
                         plan: engine.model(s.model).flatMap { $0.isAgent ? $0.billing : nil },
                         changes: s.worktree != nil, files: s.parent?.files, finished: s.worktree?.finished?.rawValue)
        }
    }

    /// Merge or Discard on the row of a task that changed files (docs/spec/60 HW7).
    private func finishTask(_ id: String, _ action: FinishParams.Action) {
        guard let task = engine.buildSessions.first(where: { $0.ref.id == id }) else { return }
        // Its conversation goes on in another folder, so what's open beside is read again.
        if subagentOpen == id { subagentOpen = nil }
        Task { @MainActor in
            do { try await engine.finish(task.ref, action) } catch { taskError = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }

    /// A subagent's row: it opens beside the conversation; a click on the open one closes it. When the window is too
    /// narrow for the column, it opens the subagent's session instead (SB4).
    private func openSubagent(_ id: String) {
        if panelAutoHidden {
            NotificationCenter.default.post(name: .selectBuildSession, object: id)
            return
        }
        withAnimation(.easeOut(duration: 0.15)) { subagentOpen = subagentOpen == id ? nil : id }
    }

    @State private var discardingTask: String?
    @State private var taskError: String?

    @MainActor private static var demoSubagentOpened = false

    private static func inspectorChoice(_ id: String) -> Bool? {
        (UserDefaults.standard.dictionary(forKey: "inspectorOpen") as? [String: Bool])?[id]
    }

    /// A toolbar view icon: opens the column on that view, or closes it when that view is already showing. With a
    /// subagent open there, it takes the column back.
    private func show(_ view: SessionPanel) {
        withAnimation(.easeOut(duration: 0.15)) {
            if subagentOpen == nil && panelShown && inspectorTab == view { showInspector = false } else { reveal(view) }
        }
        rememberInspector()
    }

    /// The column on `view`, taken back from a subagent if one is open there: everything that shows a panel (its icon, a
    /// file, a page the model opens) comes through here, so none of them changes a column you can't see.
    private func reveal(_ view: SessionPanel) {
        subagentOpen = nil
        threadsOn = false
        inspectorTab = view
        showInspector = true
        panelAutoHidden = false
    }

    /// The Browser and the Simulator show their page as a card in the column, as an open subagent or thread does.
    private var panelCarded: Bool {
        subagentOpen != nil || (threadsUp ? threadOpen != nil : inspectorTab == .browser || inspectorTab == .simulator || inspectorTab == .view)
    }

    /// Whether this session has the simulator, and the Simulator view opened when a new step starts, runs or opens a link.
    /// In every mode, Read only too (spec 68 §4.10). A folder that builds nothing yet is looked at again every few
    /// seconds: an app project made in the conversation gets the view as the engine gives it the tools (§4.11).
    private func watchSimulator() async {
        let folder = summary.cwd ?? summary.projectPath
        var looked = Date.distantPast
        simulatorSeen = Self.simulatorStart(session)
        while !Task.isCancelled {
            if !appleProject, Date().timeIntervalSince(looked) >= 3 {
                looked = Date()
                appleProject = await Task.detached { folder.map(SimulatorCenter.isAppleProject) ?? false }.value
            }
            try? await Task.sleep(for: .seconds(1.5))
            guard appleProject, let latest = Self.simulatorStart(session), latest != simulatorSeen else { continue }
            simulatorSeen = latest
            if !(panelShown && inspectorTab == .simulator) { withAnimation(.easeOut(duration: 0.15)) { reveal(.simulator) } }
        }
    }

    /// The newest step that started, ran or opened a link in a simulator: these open the Simulator view.
    private static func simulatorStart(_ session: ThreadModel) -> String? {
        let opens: Set<String> = ["simulator_boot", "simulator_run", "simulator_open_url"]
        for item in session.document.items.suffix(200).reversed() {
            switch item {
            case .tool(let t) where opens.contains(t.tool): return t.id
            case .steps(let s): if let t = s.tools.last(where: { opens.contains($0.tool) }) { return t.id }
            default: continue
            }
        }
        return nil
    }

    /// The Threads icon: shows them (all of them, with one open), or hides the column.
    private func toggleThreads() {
        withAnimation(.easeOut(duration: 0.15)) {
            if threadsUp, columnShown, subagentOpen == nil {
                threadsOn = false
                showInspector = false
            } else {
                subagentOpen = nil
                threadOpen = nil
                threadsOn = true
                panelAutoHidden = false
            }
        }
        rememberInspector()
    }

    /// A thread, from its row or its line in the conversation: in the column, or as a page when the window is too narrow.
    private func openThread(_ id: String) {
        guard !panelAutoHidden else { return openConversation(engine, id) }
        withAnimation(.easeOut(duration: 0.15)) {
            subagentOpen = nil
            threadsOn = true
            threadOpen = id
        }
    }

    private func reviewThread(_ id: String) {
        threadReviewedFile = nil
        threadReviewed = id
    }

    /// The Threads panel, or the thread open in its place.
    @ViewBuilder private var threadsColumn: some View {
        if let id = threadOpen, let thread = engine.sides(of: summary.ref.id).first(where: { $0.ref.id == id }) {
            ThreadBeside(engine: engine, thread: thread, review: reviewThread, back: { withAnimation(.easeOut(duration: 0.15)) { threadOpen = nil } })
        } else {
            ThreadsPanel(engine: engine, coordinator: summary, open: openThread, review: reviewThread, close: toggleThreads)
        }
    }

    /// Coordinators whose Threads you hid.
    private static var threadsHidden: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: "threadsHidden") ?? []) }
        set { UserDefaults.standard.set(newValue.sorted(), forKey: "threadsHidden") }
    }

    private var threadsButton: some View {
        let on = threadsUp && columnShown && subagentOpen == nil
        let waiting = engine.threads(of: summary).waiting
        return ToolbarIcon(symbol: "rectangle.stack", label: "Threads", on: on, help: on ? "Hide the threads" : waiting > 0 ? "Threads: \(waiting) waiting on you" : "Threads", action: toggleThreads)
            .overlay(alignment: .topTrailing) {
                if !on, waiting > 0 { WaitingCount(waiting, size: 9).offset(x: 2, y: -1).allowsHitTesting(false).accessibilityHidden(true) }
            }
    }

    private func rememberInspector() {
        if coordinated != nil {
            if threadsOn { Self.threadsHidden.remove(summary.ref.id) } else { Self.threadsHidden.insert(summary.ref.id) }
        }
        var all = (UserDefaults.standard.dictionary(forKey: "inspectorOpen") as? [String: Bool]) ?? [:]
        all[summary.ref.id] = showInspector
        UserDefaults.standard.set(all, forKey: "inspectorOpen")
    }

    /// A file in the Files panel, in place of the tree.
    private func openFile(_ path: String) {
        previewing = path
        withAnimation(.easeOut(duration: 0.15)) { reveal(.files) }
        rememberInspector()
    }

    /// Mention in chat: "@path " at the end of the draft.
    private func mention(_ path: String) {
        let current = session.draft ?? ""
        session.draft = current + (current.isEmpty || current.hasSuffix(" ") ? "" : " ") + "@\(path) "
    }

    private var canCommit: Bool { !chatLens && git?.status?.repo == true && (git?.changedCount ?? 0) > 0 }

    private func review(_ file: String?) {
        reviewFile = file
        reviewing = true
    }

    private func viewButton(_ view: SessionPanel) -> some View {
        let on = panelShown && subagentOpen == nil && inspectorTab == view
        // A yolk dot on Inspector while something waits on you (an approval, a question, a command the sandbox stopped).
        let needsYou = view == .inspector && session.state?.status == .waitingApproval
        // While the column doesn't show Summary, how many commands and subagents run (docs/spec/43 BG8); the yolk
        // dot wins, since it asks for you.
        let running = view == .inspector && !on && !needsYou ? backgroundRunning : 0
        let help = on ? "Hide the \(view.title.lowercased())" : running > 0 ? "\(running) running in the background" : view.help
        return ToolbarIcon(symbol: view.symbol, label: view.title, on: on, help: help) { show(view) }
            .overlay(alignment: .topTrailing) {
                if needsYou {
                    WaitingDot(size: 8)
                        .offset(x: -4, y: 3)
                        .accessibilityLabel("Waiting on you")
                } else if running > 0 {
                    Text("\(running)")
                        .font(.system(size: 11, weight: .semibold).monospacedDigit())
                        .foregroundStyle(Color.dsWin)
                        .padding(.horizontal, 3.5)
                        .frame(minWidth: 14, minHeight: 14)
                        .background(Capsule().fill(Color.dsFg2))
                        .overlay(Capsule().strokeBorder(Color.dsWin, lineWidth: 1))
                        .offset(x: 1, y: -1)
                        .allowsHitTesting(false)
                        .accessibilityLabel("\(running) running in the background")
                }
            }
    }

    /// The toolbar (docs/design/session-panel): the title and "project · branch", then the
    /// views as icons (Summary, Changes, Files, Terminal), a divider and ··· (with Open in <editor>). Git lives in Summary's branch
    /// row. Status and cost aren't here: status is in the sidebar, cost in the column's footer.
    private var header: some View {
        headerBar
            // An iOS project's Build session has the simulator (spec 68 S4): its view in the toolbar, opened by itself
            // when the agent starts, runs or opens a link in a simulator, as the Browser opens for a page.
            .task(id: summary.cwd ?? summary.projectPath ?? "") { await watchSimulator() }
            // A visual or a page opened to comment on comes forward in the View tab (docs/spec/71 DS2); a session with
            // nothing to show there (the tab is remembered for every session) shows its Summary.
            .onChange(of: ViewCenter.shared.shownAt[summary.ref.id]) { _, at in
                if at != nil { withAnimation(.easeOut(duration: 0.15)) { reveal(.view) } }
            }
            .onAppear { if inspectorTab == .view, ViewCenter.shared.opened[summary.ref.id] == nil { inspectorTab = .inspector } }
    }

    private var headerBar: some View {
        PageHeader {
            if let at = summary.factory, let factory = engine.factories.first(where: { $0.id == at.factory }) {
                FactoryTrail(factory: factory, at: at, title: summary.title)
            } else {
                PageTitle(name: summary.title, subtitle: subtitle)
            }
        } actions: {
            HStack(spacing: 2) {
                if coordinated != nil { threadsButton }
                viewButton(.inspector)
                viewButton(.files)
                viewButton(.browser)
                if appleProject { viewButton(.simulator) }
                if ViewCenter.shared.opened[summary.ref.id] != nil { viewButton(.view) }
                if !chatLens {
                    Button { showTerminal.toggle() } label: { Image(systemName: "apple.terminal") }
                        .buttonStyle(IconButtonStyle(on: showTerminal))
                        .accessibilityLabel("Terminal")
                        .help(showTerminal ? "Hide the terminal (⌃`)" : "Terminal (⌃`)")
                }
            }
            ToolbarDivider()
            Menu {
                // Only while there's something to send; the branch's menu always has it.
                if !chatLens, let git, let status = git.status, status.ahead > 0, let branch = status.branch {
                    Button("Push \(status.ahead) Commit\(status.ahead == 1 ? "" : "s")") { Task { await git.sync(.push) } }
                        .badge(Text(branch))
                        .disabled(git.busy != nil)
                    Divider()
                }
                // A chat in a folder has no branch menu, so its pull request is here.
                if chatLens {
                    Button("Review All Changes") { review(nil) }
                    if summary.pr == nil, git?.status?.repo == true { Button("Create Pull Request…") { creatingPR = true } }
                } else {
                    Menu("Review") {
                        Button("All Changes") { review(nil) }
                        Button("Ask an Agent") { Task { _ = await session.review() } }
                        if git?.status?.repo == true { Button("Pull Request…") { reviewingPR = true } }
                    }
                }
                if let cwd = summary.cwd {
                    Menu("Open In") {
                        if let editor = Editor.preferred { Button(editor.name) { editor.open(cwd) } }
                        Button("Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: cwd)]) }
                        Divider()
                        Button("Copy Path") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(cwd, forType: .string)
                        }
                    }
                }
                ExportMenuItems(engine: engine, ref: summary.ref)
                Divider()
                // A coordinator stays on this Mac, where its threads are (docs/spec/61).
                if let coordinated {
                    Menu("Coordinator") {
                        CoordinatorAskFirst(engine: engine, project: coordinated)
                        Divider()
                        Button("Remove Coordinator…") { removingCoordinator = true }
                    }
                } else {
                    CloudMoveButton(engine: engine, summary: summary)
                    Button("Turn into an Agent…") { run { try await engine.turnIntoAgent(summary.ref) } }
                }
            } label: { Image(systemName: "ellipsis") }
                .menuStyle(.button).buttonStyle(IconButtonStyle()).menuIndicator(.hidden).fixedSize()
                .accessibilityLabel("More")
                .help("Review, open in an editor or Finder, export")
            Button("") { show(.inspector) }.keyboardShortcut("i", modifiers: .command).hidden().frame(width: 0)
            Button("") {
                if panelShown && inspectorTab == .files { NotificationCenter.default.post(name: .focusFileFilter, object: nil) } else { show(.files) }
            }
            .keyboardShortcut("p", modifiers: .command).hidden().frame(width: 0)
        }
        .background {
            Button("") { if !chatLens { showTerminal.toggle() } }.keyboardShortcut("`", modifiers: .control).hidden()
        }
    }

    /// "smart-paste · pi/engine-protocol", or "· no git".
    private var subtitle: String {
        let name = project?.name ?? URL(fileURLWithPath: summary.cwd ?? "").lastPathComponent
        let branch = git?.status?.branch ?? summary.worktree?.branch ?? project?.branch
        let place = branch.map { "\(name) · \($0)" } ?? (git?.status?.repo == false ? "\(name) · no git" : name)
        // A coding agent runs it (docs/spec/31 CA3).
        if let m = engine.model(summary.model), m.isAgent { return "\(place) · runs in \(ModelPicker.providerTag(m))" }
        return place
    }

    static func relative(_ iso: String) -> String {
        guard let date = ISODate.parse(iso) else { return "" }
        if Date().timeIntervalSince(date) < 60 { return "just now" }
        return RelativeDateTimeFormatter().localizedString(for: date, relativeTo: Date())
    }

}


/// The right column's panels, each an icon in the session toolbar (docs/design/inspector, option 5a). The raw value
/// is what's saved; the Inspector is called Summary, as in chats (2026-11-15).
enum SessionPanel: String, CaseIterable {
    case inspector = "Inspector", files = "Files", browser = "Browser", simulator = "Simulator", view = "View"

    var title: String { self == .inspector ? "Summary" : rawValue }

    /// The same icons as a chat's toolbar. Not sidebar.right: Files and the Browser open the side panel too.
    var symbol: String {
        switch self {
        case .inspector: "list.bullet.rectangle"
        case .files: "folder"
        case .browser: "globe"
        case .simulator: "iphone"
        case .view: "macwindow"
        }
    }

    var help: String {
        switch self {
        case .inspector: "Summary: setup, what it read and changed, and the plan (⌘I)"
        case .files: "Files: the project, with what it touched (⌘P)"
        case .browser: "Browser: the pages this session opened, and yours"
        case .simulator: "Simulator: the device this session tries the app on, live, and yours to use"
        case .view: "View: the visual or page you comment on, beside the conversation"
        }
    }
}

/// A row that tints on hover.
struct HoverRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { HoverRow(configuration: configuration) }

    private struct HoverRow: View {
        let configuration: Configuration
        @State private var hovering = false
        var body: some View {
            configuration.label
                .background(hovering ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row))
                .onHover { hovering = $0 }
                .opacity(configuration.isPressed ? 0.7 : 1)
        }
    }
}

// MARK: Approvals and questions (docs/design/grey 11c, 11d; docs/spec/05-build §6, AP1)

/// In the composer's tray (docs/design/grey "Composer tray"), the card has no box of its own and the composer is its
/// text field: Deny and Keep planning take what you typed there, and questions have no "Something else…" row.
struct PromptTrayContext {
    /// What's typed in the composer, trimmed; taking it empties the composer.
    var takeReply: () -> String?
    /// Puts the cursor in the composer.
    var focusReply: () -> Void
    /// The pager and the collapse button, at the end of the title row.
    var accessory: AnyView
}

struct PromptCard: View {
    let session: ThreadModel
    let prompt: PendingPrompt
    /// The first card answers ⌘↩.
    let primary: Bool
    var step: String?
    var tray: PromptTrayContext?
    @State private var denying = false
    @State private var text = ""
    /// The sites the command names: kept for the project, or allowed in this conversation only.
    @State private var alwaysSites = false
    @FocusState private var focused: Bool

    var body: some View {
        Group {
            if prompt.kind == .plan { planBar } else { card }
        }
        .modifier(PromptShell(inTray: tray != nil))
    }

    /// Plans are read in the transcript (docs/spec/09 P1); above the composer, only a bar with the answers and ⌘↩.
    private var planBar: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                WaitingDot()
                Text("Build this plan?").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text(prompt.title.replacingOccurrences(of: "**", with: "").replacingOccurrences(of: "`", with: "")).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                Spacer(minLength: 8)
                tray?.accessory
            }
            if denying {
                denyField(placeholder: "What should change in the plan?", send: "Send")
            } else {
                HStack(spacing: 14) {
                    Button("Keep planning") { keepPlanning() }.buttonStyle(PillStyle(compact: true))
                        .help(tray != nil ? "Sends what you typed below as the change to make, or puts the cursor there" : "")
                    Button("Edit") { session.editingPlan = prompt }.buttonStyle(PillStyle(compact: true))
                    Spacer()
                    Button { answer(PromptResponse(decision: .allow)) } label: { Text(primary ? "Approve and build ⌘↩" : "Approve and build") }
                        .buttonStyle(PillStyle(kind: .primary, compact: true))
                        .keyboardShortcut(primary ? KeyboardShortcut(.return, modifiers: .command) : nil)
                }
            }
        }
        .onChange(of: session.revisingPlan) { _, id in
            if id == prompt.id { session.revisingPlan = nil; if let tray { tray.focusReply() } else { denying = true } }
        }
    }

    /// In the tray, what you typed below is the change to make; with nothing typed, the cursor goes there.
    private func keepPlanning() {
        guard let tray else { denying = true; return }
        if let reply = tray.takeReply() { answer(PromptResponse(decision: .deny, text: reply)) } else { tray.focusReply() }
    }

    /// Approvals and questions (docs/design/grey 11c, 11d; docs/design/waiting): a yolk dot and the question, its context on the right,
    /// what will happen, then the secondary actions as text and one black answer on the right.
    private var card: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                WaitingDot().alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1 }
                Text(heading).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                if let step { Text(step).font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                else if let counts = diffCounts { DiffCounts(added: counts.added, removed: counts.removed) }
                else if let tool = prompt.tool { Text(commandSteps.map { "\($0.count) steps · \(tool)" } ?? tool).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1) }
                tray?.accessory
            }
            if let message = prompt.message {
                Text(message).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            if let detail = prompt.detail, !detail.isEmpty {
                if diffCounts != nil {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(detail.components(separatedBy: "\n").enumerated()), id: \.offset) { _, line in
                                Text(line.isEmpty ? " " : line).font(.system(size: 12.5, design: .monospaced))
                                    .foregroundStyle(line.hasPrefix("-") ? Color.dsFg2 : Color.dsFg)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 16).padding(.vertical, 1)
                                    .background(line.hasPrefix("+") ? Color(nsColor: DS.addbg) : line.hasPrefix("-") ? Color(nsColor: DS.delbg) : .clear)
                            }
                        }
                        .textSelection(.enabled)
                    }
                    .frame(maxHeight: 180)
                    .fixedSize(horizontal: false, vertical: true)
                    .modifier(PromptDetail(inTray: tray != nil, bleeds: true))
                } else {
                    ScrollView {
                        Group {
                            if let steps = commandSteps { stepList(steps) } else { Text(detail) }
                        }
                        .font(.system(size: 12.5, design: .monospaced)).foregroundStyle(Color.dsFg).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxHeight: prompt.tool == "bash" ? 240 : 120)
                    .fixedSize(horizontal: false, vertical: true)
                    .modifier(PromptDetail(inTray: tray != nil, bleeds: false))
                }
            }
            if let sites = prompt.sites, !sites.isEmpty { connectsTo(sites) }
            if let reason = prompt.reason {
                Text("Always asks: \(reason.prefix(1).lowercased() + reason.dropFirst())").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            actions
        }
    }

    /// A long command, one step per line; nil shows it as written.
    private var commandSteps: [CommandStep]? {
        prompt.kind == .approval && prompt.tool == "bash" ? prompt.detail.flatMap { CommandStep.steps(in: $0) } : nil
    }

    private func stepList(_ steps: [CommandStep]) -> some View {
        Grid(alignment: .topLeading, horizontalSpacing: 10, verticalSpacing: 4) {
            ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
                GridRow {
                    Text("\(i + 1)").foregroundStyle(Color.dsFg3).gridColumnAlignment(.trailing).accessibilityHidden(true)
                    Text("\(Text(step.joiner.isEmpty ? "" : step.joiner + " ").foregroundStyle(Color.dsFg3))\(step.text)")
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    /// The new sites a command names (docs/spec/39 §4): Allow lets it run and reach them, one answer for both.
    private func connectsTo(_ sites: [String]) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Rectangle().fill(Color.dsLine).frame(height: 1)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "globe").foregroundStyle(Color.dsFg2).accessibilityHidden(true)
                Text("Connects to \(Text(sites.joined(separator: ", ")).fontWeight(.medium).foregroundStyle(Color.dsFg))")
                    .foregroundStyle(Color.dsFg2).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                Menu(alwaysSites ? "Always allow in this project" : "Allow in this conversation") {
                    Picker("", selection: $alwaysSites) {
                        Text("Allow in this conversation").tag(false)
                        Text("Always allow in this project").tag(true)
                    }
                    .pickerStyle(.inline).labelsHidden()
                }
                .menuStyle(.borderlessButton).fixedSize().tint(Color.dsFg2)
                .help("How long this project’s commands may reach \(sites.count == 1 ? "it" : "them") once you allow this one")
            }
            .font(.system(size: 12))
        }
    }

    /// The answer that lets it run, with how long its sites stay allowed.
    private func allowed(_ decision: PromptResponse.Decision) -> PromptResponse {
        PromptResponse(decision: decision, alwaysSites: prompt.sites?.isEmpty == false && alwaysSites ? true : nil)
    }

    /// An edit's detail is a patch: how many lines it adds and removes.
    private var diffCounts: (added: Int, removed: Int)? {
        // An email's or an event's content is text, though a list in it starts with "-".
        if let tool = prompt.tool, ["mail_", "calendar_", "gmail_"].contains(where: tool.hasPrefix) { return nil }
        guard prompt.kind == .approval, let lines = prompt.detail?.components(separatedBy: "\n") else { return nil }
        let added = lines.filter { $0.hasPrefix("+") && !$0.hasPrefix("+++") }.count, removed = lines.filter { $0.hasPrefix("-") && !$0.hasPrefix("---") }.count
        return added + removed > 0 && lines.count > 1 ? (added, removed) : nil
    }

    private var heading: String { prompt.question }

    @ViewBuilder private var actions: some View {
        switch prompt.kind {
        case .approval: approvalActions
        case .question, .select: choiceActions
        case .confirm:
            HStack(spacing: 14) {
                Button("Cancel") { answer(PromptResponse(confirmed: false)) }.buttonStyle(PillStyle(compact: true))
                Spacer()
                Button(primary ? "Confirm ⌘↩" : "Confirm") { answer(PromptResponse(confirmed: true)) }.buttonStyle(PillStyle(kind: .primary, compact: true))
                    .keyboardShortcut(primary ? KeyboardShortcut(.return, modifiers: .command) : nil)
            }
        case .input:
            if tray != nil { Text("Type your answer below and press ↩").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            else { freeAnswer(placeholder: prompt.placeholder ?? "Your answer") }
        case .plan: EmptyView() // plans answer from the plan bar
        }
    }

    @ViewBuilder private var approvalActions: some View {
        if denying {
            denyField(placeholder: "Tell the agent why, or what to do instead (optional)", send: "Deny")
        } else {
            HStack(spacing: 14) {
                Button("Deny") { deny() }.buttonStyle(PillStyle(compact: true))
                    .help(tray != nil ? "Denies it; what you typed below goes to the agent as the reason" : "")
                if let rule = prompt.rule {
                    Button(Self.alwaysLabel(rule)) { answer(allowed(.always)) }
                        .buttonStyle(PillStyle(compact: true))
                        .help("Adds a rule to this project (its settings › Permissions)")
                }
                Spacer()
                Button { answer(allowed(.allow)) } label: { Text(primary ? "Allow ⌘↩" : "Allow") }
                    .buttonStyle(PillStyle(kind: .primary, compact: true))
                    .keyboardShortcut(primary ? KeyboardShortcut(.return, modifiers: .command) : nil)
            }
        }
    }

    /// In the tray, Deny goes at once, with what you typed below as the reason; on a card, it asks for the reason first.
    private func deny() {
        guard let tray else { denying = true; return }
        answer(PromptResponse(decision: .deny, text: tray.takeReply()))
    }

    private func denyField(placeholder: String, send label: String) -> some View {
        HStack(spacing: 10) {
            TextField(placeholder, text: $text)
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .focused($focused)
                .onSubmit { answer(PromptResponse(decision: .deny, text: note)) }
                .onAppear { focused = true }
            Button("Cancel") { denying = false; text = "" }.buttonStyle(PillStyle(compact: true))
            Button(label) { answer(PromptResponse(decision: .deny, text: note)) }.buttonStyle(PillStyle(kind: .primary, compact: true))
        }
    }

    /// The options as numbered rows (the number keys pick them while the composer is empty), then "Something else…",
    /// and Skip for the agent to go on without an answer.
    @ViewBuilder private var choiceActions: some View {
        let options = prompt.options ?? []
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(options.enumerated()), id: \.offset) { i, option in
                Button { answer(PromptResponse(choice: option)) } label: { OptionRow(number: i + 1, text: option) }
                    .buttonStyle(.plain)
            }
            if prompt.kind == .question, tray == nil {
                HStack(spacing: 10) {
                    if !options.isEmpty { KeyBadge(text: "\(options.count + 1)") }
                    TextField(options.isEmpty ? "Your answer" : "Something else…", text: $text)
                        .textFieldStyle(.plain).font(.system(size: 13)).onSubmit { send() }
                    if note != nil { Button("Send") { send() }.buttonStyle(PillStyle(kind: .primary, compact: true)) }
                }
                .padding(.horizontal, 6).frame(minHeight: 34)
            }
        }
        .padding(.horizontal, -6)
        if prompt.kind == .question {
            HStack(spacing: 12) {
                Button("Skip") { answer(PromptResponse(text: "Skipped")) }.buttonStyle(PillStyle(compact: true))
                if options.count > 1 { Text("1–\(options.count) to pick").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                Spacer()
            }
            .padding(.horizontal, -4)
        }
    }

    private func freeAnswer(placeholder: String) -> some View {
        HStack(spacing: 10) {
            TextField(placeholder, text: $text)
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .onSubmit { send() }
            Button("Send") { send() }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(note == nil)
        }
    }

    private var note: String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    private func send() {
        guard let note else { return }
        answer(PromptResponse(text: note))
    }

    private func answer(_ response: PromptResponse) {
        Task { await session.respond(prompt, response) }
    }

    static func alwaysLabel(_ rule: PendingPrompt.SuggestedRule) -> String {
        switch rule.kind {
        case .command: "Always allow \(rule.pattern)"
        case .tool: "Always allow \(rule.pattern)"
        case .path: "Allow edits in \(URL(fileURLWithPath: String(rule.pattern.dropLast(3))).lastPathComponent)"
        case .host: "Always allow \(rule.pattern)"
        }
    }
}

/// "+2 −1" for a patch.
struct DiffCounts: View {
    let added: Int
    let removed: Int
    var body: some View {
        HStack(spacing: 6) {
            if added > 0 { Text("+\(added)").foregroundStyle(Color.dsGreen) }
            if removed > 0 { Text("−\(removed)").foregroundStyle(Color.dsRed) }
        }
        .font(.system(size: 12, design: .monospaced))
    }
}

/// A question's option: a key badge and the answer, a grey fill on hover.
private struct OptionRow: View {
    let number: Int
    let text: String
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            KeyBadge(text: "\(number)")
            Text(text).font(.system(size: 13)).foregroundStyle(Color.dsFg).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 6).padding(.vertical, 8)
        .background(hovering ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

/// An 18pt key badge: a number in a hairline square.
struct KeyBadge: View {
    let text: String
    var body: some View {
        Text(text).font(.system(size: 11)).foregroundStyle(Color.dsFg2)
            .frame(width: 18, height: 18)
            .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Color.dsLine, lineWidth: 1))
    }
}

/// A card on its own (Needs you) gets the ask card; in the composer's tray, only the padding.
/// What a prompt would do: inset in the yolk tray (docs/design/waiting); on a card, a diff runs edge to edge.
private struct PromptDetail: ViewModifier {
    let inTray: Bool
    let bleeds: Bool
    func body(content: Content) -> some View {
        if inTray {
            content.padding(.horizontal, bleeds ? 0 : 12).padding(.vertical, 9)
                .background(Color.dsWaitingWell)
                .clipShape(RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
        } else { content.padding(.horizontal, bleeds ? -16 : 0) }
    }
}

private struct PromptShell: ViewModifier {
    let inTray: Bool
    func body(content: Content) -> some View {
        if inTray { content.padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 12).frame(maxWidth: .infinity, alignment: .leading) }
        else { content.askCard() }
    }
}

extension PendingPrompt {
    /// Whether what you type in the composer answers it: the reason for a denial, your own answer, what to change in
    /// a plan. A pick from a list or a yes/no can't take words, so the composer stays a composer for those.
    var takesReply: Bool { kind == .approval || kind == .question || kind == .input || kind == .plan }

    /// The composer's placeholder while it waits on this.
    var replyPlaceholder: String {
        switch kind {
        case .approval: "Or tell it what to do instead…"
        case .question: options?.isEmpty == false ? "Or type your own answer…" : "Your answer…"
        case .input: placeholder.map { $0.hasSuffix("…") ? $0 : $0 + "…" } ?? "Your answer…"
        case .plan: "Or say what to change in the plan…"
        case .select, .confirm: "Reply…"
        }
    }

    /// The one answer the collapsed tray offers (⌘↩), when there is one.
    var quickAnswer: (label: String, response: PromptResponse)? {
        switch kind {
        case .approval: ("Allow", PromptResponse(decision: .allow))
        case .plan: ("Approve and build", PromptResponse(decision: .allow))
        case .confirm: ("Confirm", PromptResponse(confirmed: true))
        case .question, .select, .input: nil
        }
    }

    /// One line for the collapsed tray: the question, then the command or the first line of what it's about.
    var oneLine: (question: String, detail: String?) {
        let lines = (detail ?? "").split(separator: "\n").map(String.init)
        let isPatch = lines.count > 1 && lines.contains { $0.hasPrefix("+") || $0.hasPrefix("-") }
        // Allow, collapsed too, lets the command reach these.
        let reached = (sites ?? []).joined(separator: ", ")
        let asked = reached.isEmpty ? question : (question.hasSuffix("?") ? String(question.dropLast()) : question) + " and connect to \(reached)?"
        return (asked, kind == .approval && !isPatch ? lines.first : nil)
    }
}

extension View {
    /// The card for things that need you (approvals, questions): field fill, a 0.5pt hairline, radius 12, 14×16.
    func askCard() -> some View {
        self
            .padding(.horizontal, 16).padding(.vertical, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
    }
}

/// Wraps its items onto as many lines as needed; an item wider than a line gets the line's width.
struct FlowLayout: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(0, rows.count - 1)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for index in row.indices {
                let size = Self.size(subviews[index], width: bounds.width)
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [(indices: [Int], width: CGFloat, height: CGFloat)] {
        var rows: [(indices: [Int], width: CGFloat, height: CGFloat)] = []
        var current: (indices: [Int], width: CGFloat, height: CGFloat) = ([], 0, 0)
        for index in subviews.indices {
            let size = Self.size(subviews[index], width: width)
            if !current.indices.isEmpty, current.width + spacing + size.width > width {
                rows.append(current)
                current = ([], 0, 0)
            }
            current.width += (current.indices.isEmpty ? 0 : spacing) + size.width
            current.height = max(current.height, size.height)
            current.indices.append(index)
        }
        if !current.indices.isEmpty { rows.append(current) }
        return rows
    }

    /// Its ideal size, or its size wrapped to the line's width when it wouldn't fit on one.
    private static func size(_ subview: LayoutSubview, width: CGFloat) -> CGSize {
        let ideal = subview.sizeThatFits(.unspecified)
        guard width.isFinite, ideal.width > width else { return ideal }
        return subview.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }
}

/// The session's approval mode (toolbar pill, docs/design 2a "Ask before edits").
extension ProjectInfo {
    /// Full access has no sandbox and asks nothing, so only a project whose network is open gets it (docs/spec/39 §2).
    var allowsFullAccess: Bool { network != .filtered && network != .off }
    /// Trusting it would change something: its own setup loads (`needsTrust`), or its commands' network opens (docs/spec/39).
    /// The trust banner and the project sheet's Permissions both ask by this.
    var trustMatters: Bool { needsTrust || network == .filtered }
    /// No decision yet, and one matters: the banner shows, and the project's row in Approvals has a dot.
    var waitsForTrust: Bool { trust == .undecided && trustMatters }
    /// Why Full access is unavailable: a filtered network waits for trust, one that's off for you to turn it on.
    var fullAccessLocked: String {
        network == .off ? "Needs the project's network on (its settings › Permissions)" : "Needs a trusted project: trust it first (its settings › Permissions)"
    }
}

struct ApprovalModeMenu: View {
    let engine: EngineController
    let session: ThreadModel
    let project: ProjectInfo?

    var body: some View {
        Menu {
            ForEach(ApprovalMode.allCases) { mode in
                let locked = mode == .fullAuto && project?.allowsFullAccess == false
                Button {
                    Task { await session.setApprovalMode(mode) }
                } label: {
                    Text(Self.title(mode) + (mode == session.approvalMode ? "  ✓" : ""))
                    Text(locked ? project?.fullAccessLocked ?? "" : Self.summary(mode))
                }
                .disabled(locked)
            }
            if let project, project.approvalMode != session.approvalMode {
                Divider()
                Button("Use “\(Self.title(session.approvalMode))” for new sessions in \(project.name)") {
                    Task { await engine.setApprovalMode(session.approvalMode, for: project) }
                }
            }
        } label: {
            Text(Self.title(session.approvalMode)).font(.system(size: 12, weight: .medium))
        }
        .menuStyle(.button)
        .buttonStyle(PillStyle(kind: .toolbar))
        .menuIndicator(.hidden)
        .fixedSize()
        .help(Self.summary(session.approvalMode))
    }

    static func title(_ mode: ApprovalMode) -> String { mode.title }
    static func summary(_ mode: ApprovalMode) -> String { mode.summary }
}

extension CheckpointItem: @retroactive Identifiable {}

extension PendingPrompt {
    /// The title phrased as a question: "Run this command?", "Write a file?", or what the agent asks.
    var question: String {
        switch kind {
        case .approval:
            if title == "Run a command" || title.isEmpty { return "Run this command?" }
            return title.hasSuffix("?") ? title : title + "?"
        case .question, .confirm, .select, .input: return title
        case .plan: return "Build this plan?"
        }
    }
}

extension Notification.Name {
    /// Object: a session id. Opens its diff review (automation).
    static let showReview = Notification.Name("piopio.showReview")
    /// Object: a project id. Opens the new session sheet (7a).
    static let newBuildSession = Notification.Name("piopio.newBuildSession")
    /// Object: a session id. Opens its commit sheet (automation).
    static let showCommit = Notification.Name("piopio.showCommit")
}

/// The project has no trust decision yet, and something waits for one: its own setup that runs code (pi's .pi
/// extensions, MCP servers, settings, prompts or skills; Claude Code's hooks and MCP servers in .claude or .mcp.json),
/// which doesn't load until you trust it, or its commands' filtered network (docs/spec/39), which trusting opens.
/// The decision is pi's, so the pi CLI uses it too.
struct TrustBanner: View {
    let engine: EngineController
    let project: ProjectInfo

    var body: some View {
        // Side by side while the text keeps room to read; in a narrow column (the sidebar and the side panel both
        // open) the buttons go under it, instead of the text breaking mid-word (ux-ui audit 2026-12-12, check 1).
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                shield
                message.frame(minWidth: 260, alignment: .leading)
                Spacer(minLength: 8)
                buttons
            }
            HStack(alignment: .top, spacing: 10) {
                shield
                VStack(alignment: .leading, spacing: 8) {
                    message
                    HStack(spacing: 8) { buttons }
                }
                Spacer(minLength: 0)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color.dsAmber.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.dsAmber.opacity(0.35), lineWidth: 0.5))
        .help("Applies to sessions you start or reopen from now on.")
    }

    private var shield: some View { Image(systemName: "checkmark.shield").foregroundStyle(Color.dsAmber) }

    private var message: some View {
        Text(Self.text(project))
            .font(.system(size: 12))
            .foregroundStyle(Color.dsFg)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var buttons: some View {
        Button("Don't Trust") { Task { await engine.setTrust(false, for: project) } }.buttonStyle(PillStyle(compact: true))
        Button("Trust Project") { Task { await engine.setTrust(true, for: project) } }.buttonStyle(PillStyle(kind: .primary, compact: true))
    }

    /// What waits for trust: the project's own setup, its commands' network (docs/spec/39), or both.
    static func text(_ project: ProjectInfo) -> LocalizedStringKey {
        let filtered = project.network == .filtered
        if project.needsTrust && filtered {
            return "**\(project.name)** has its own setup (in .pi, .claude or .mcp.json), which can run code on your Mac, and its commands reach only package registries, GitHub and the sites you allow. Trusting the project loads the setup and opens the network."
        }
        if filtered {
            return "Commands in **\(project.name)** reach only package registries, GitHub and the sites you allow; Piopio asks about others. Trust the project once you know it, and they reach any site."
        }
        return "**\(project.name)** has its own setup (in .pi, .claude or .mcp.json: extensions, hooks, MCP servers, prompts or skills). It loads only if you trust the project; it can run code on your Mac."
    }
}

/// Edit a plan before approving it (docs/spec/09 P3): the summary, then the steps — change, reorder, remove, add.
/// Approving sends your version; the agent builds it instead of its own.
struct PlanEditorSheet: View {
    let session: ThreadModel
    let prompt: PendingPrompt
    @State private var summary = ""
    @State private var steps: [Step] = []
    @Environment(\.dismiss) private var dismiss

    struct Step: Identifiable, Hashable { let id = UUID(); var text: String }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Edit the plan").font(.system(size: 20, weight: .bold))
            Text("Change the steps, drag to reorder, remove what you don't want. The agent builds your version.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            VStack(alignment: .leading, spacing: 4) {
                Text("Summary").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                TextField("What it will do", text: $summary, axis: .vertical).textFieldStyle(.roundedBorder).lineLimit(1...3)
            }
            Text("Steps").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            List {
                ForEach(Array(steps.enumerated()), id: \.element.id) { i, step in
                    HStack(alignment: .top, spacing: 8) {
                        Text("\(i + 1)").font(.system(size: 11, weight: .bold).monospacedDigit()).foregroundStyle(Color.dsLink)
                            .frame(width: 20, height: 20).background(Circle().fill(Color.dsAccentSoft))
                        TextField("Step", text: binding(step.id), axis: .vertical).textFieldStyle(.plain).font(.system(size: 13)).lineLimit(1...4)
                        Button { steps.removeAll { $0.id == step.id } } label: { Image(systemName: "minus.circle").foregroundStyle(Color.dsFg3) }
                            .buttonStyle(.plain).help("Remove this step")
                    }
                    .padding(.vertical, 3)
                }
                .onMove { steps.move(fromOffsets: $0, toOffset: $1) }
            }
            .listStyle(.bordered(alternatesRowBackgrounds: false))
            .frame(minHeight: 180, maxHeight: 320)
            Button { steps.append(Step(text: "")) } label: { Label("Add a step", systemImage: "plus") }
                .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsLink)
            HStack {
                Button("Revert") { load() }.buttonStyle(PillStyle()).help("Back to the agent's plan")
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button("Approve and build") { approve() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(cleaned.isEmpty)
            }
        }
        .padding(22)
        .frame(width: 560)
        .onAppear(perform: load)
    }

    private var cleaned: [String] { steps.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty } }

    private func binding(_ id: UUID) -> Binding<String> {
        Binding(get: { steps.first { $0.id == id }?.text ?? "" }, set: { value in
            if let i = steps.firstIndex(where: { $0.id == id }) { steps[i].text = value }
        })
    }

    private func load() {
        summary = prompt.title
        steps = (prompt.steps ?? []).map { Step(text: $0) }
    }

    private func approve() {
        let response = PromptResponse(decision: .allow, summary: summary.trimmingCharacters(in: .whitespacesAndNewlines), steps: cleaned)
        Task { await session.respond(prompt, response) }
        dismiss()
    }
}

extension Notification.Name {
    /// Object: a path relative to the session's folder, shown in the file preview.
    static let previewFile = Notification.Name("piopio.previewFile")
}

/// Its agent made a worktree from its own terminal, and the conversation follows it now (docs/design/j3-ideas): its
/// folder, its branch, Changes and the terminal. Stay on <branch> goes back to where it was; ✕ keeps it.
struct AdoptedWorktreeBar: View {
    let engine: EngineController
    let summary: SessionSummary
    let branch: String
    @State private var error: String?

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "arrow.triangle.branch").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            (Text("This conversation now follows the worktree its agent made, ") + Text(branch).font(.system(size: 12, design: .monospaced)))
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle)
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).lineLimit(1) }
            Spacer(minLength: 8)
            Button("Stay on \(summary.worktree?.base ?? "the project")") { act(.stay) }
                .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                .help("Go back to the project's folder; the worktree stays as it is")
            Button { act(.keep) } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)) }
                .buttonStyle(IconButtonStyle()).help("Keep following it").accessibilityLabel("Keep following the worktree")
        }
        .padding(.horizontal, 20).padding(.vertical, 6)
        .background(Color.dsChip.opacity(0.5))
    }

    private func act(_ action: WorktreeAdoptedParams.Action) {
        Task {
            do { try await engine.worktreeAdopted(summary.ref, action) } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

import AppKit
import Observation
import PiopioKit
import PiopioTranscript

/// One open thread: its transcript document, live session state, and actions.
@Observable @MainActor
final class ThreadModel {
    let ref: ContainerRef
    @ObservationIgnored let document: TranscriptDocument
    private(set) var state: SessionState?
    private(set) var loaded = false
    private(set) var error: String?
    private(set) var errorIsAuth = false
    var isFollowing = true
    var composerText = "" { didSet { persistDraft() } }
    var composerAttachments: [PendingAttachment] = [] { didSet { persistDraft() } }
    private(set) var isSubmitting = false
    @ObservationIgnored private let draftStore: DraftStore
    @ObservationIgnored private let draftWriter: DraftWriter
    @ObservationIgnored private var draftSaveTask: Task<Void, Never>?
    @ObservationIgnored private var pendingInput: ComposerDraft?
    /// The stored draft couldn't be read when this model was made (the Mac locked, say: models are made for background
    /// work too). Until it's read, an empty composer isn't saved, since that would delete it; `open()` reads it again.
    @ObservationIgnored private var draftUnread = false
    private var mayWriteDraft: Bool { !draftUnread || !composerText.isEmpty || !composerAttachments.isEmpty }
    private var draftKey: String { "\(ref.kind.rawValue):\(ref.key)" }
    private func currentDraft() -> ComposerDraft {
        let same = pendingInput?.text.trimmingCharacters(in: .whitespacesAndNewlines) == composerText.trimmingCharacters(in: .whitespacesAndNewlines) && pendingInput?.attachments == composerAttachments.map(\.attachment) && pendingInput?.editItemId == editing?.itemId
        return ComposerDraft(text: composerText, attachments: composerAttachments.map(\.attachment), requestId: same ? pendingInput!.requestId : UUID().uuidString, editItemId: editing?.itemId, steer: same ? pendingInput!.steer : false)
    }
    private func persistDraft() {
        draftSaveTask?.cancel()
        guard mayWriteDraft else { return }
        let input = currentDraft()
        draftSaveTask = Task { [weak self, draftWriter, draftKey] in
            do {
                try await Task.sleep(for: .milliseconds(200))
                try await draftWriter.save(input, for: draftKey)
            } catch is CancellationError {} catch {
                self?.error = "Couldn't save this draft: \(error.localizedDescription)"
            }
        }
    }
    func flushDraft() async throws {
        draftSaveTask?.cancel()
        guard mayWriteDraft else { return }
        try await draftWriter.save(currentDraft(), for: draftKey)
        try await draftWriter.save(pendingInput ?? ComposerDraft(), for: draftKey + "/pending")
    }
    func retrySend() async { await send(composerText, attachments: composerAttachments.map(\.attachment), steer: pendingInput?.steer ?? false) }

    /// The message being edited in the composer (sending re-asks from it as a new version).
    private(set) var editing: (itemId: String, original: String)?
    /// Raw provider error shown by "Details".
    var errorDetail: String?
    /// Opens the composer's model picker ("Use another model" in error cards).
    var showModelPicker = false
    /// Opens the context popover from the composer ("View context", or a capture).
    var showContext = false
    /// Build: the checkpoint "Restore…" was clicked on (the session view confirms it).
    var restoring: CheckpointItem?
    /// A plan being edited before approval (its sheet), and one being sent back (the bar's note field).
    var editingPlan: PendingPrompt?
    /// A /learn card being edited (docs/spec/14 M5): its items, to change, move or drop before saving.
    var editingLearn: LearnEdit?
    var revisingPlan: String?
    /// What waits on your OK in the transcript, oldest first (docs/design/approvals): ⌘↩ allows the first, and what
    /// you type in the composer answers it no, with your words.
    private(set) var pendingApprovals: [ApprovalItem] = []
    /// "Change it first…" was picked on this approval: the composer takes the cursor.
    var revisingApproval: String?

    @ObservationIgnored private weak var engine: EngineController?
    @ObservationIgnored private var subscriptionId: String?

    /// Pending item to scroll to once the transcript is loaded (search results).
    @ObservationIgnored private var pendingReveal: String?
    @ObservationIgnored private let notifies: Bool

    init(ref: ContainerRef, engine: EngineController, notifies: Bool = true, compact: Bool = false) {
        let root = ref.kind == .build ? engine.buildSessions.first { $0.ref.id == ref.id }?.cwd : nil
        document = TranscriptDocument(compact: compact, versions: ref.kind == .thread, build: ref.kind == .build, root: root,
                                      attachments: engine.home.appending(path: "attachments").appending(path: ref.id))
        draftStore = DraftStore(home: engine.home)
        draftWriter = DraftWriter(store: draftStore)
        self.ref = ref
        self.engine = engine
        self.notifies = notifies
        restoreDraft()
        // Chats and Build wait out a model they can't reach (docs/spec/58 §19); agents don't.
        document.waitsForModel = ref.kind == .build || ref.kind == .thread
        document.onFollowingChange = { [weak self] following in self?.isFollowing = following }
        document.onAction = { [weak self] action in self?.handle(action) }
        document.onPendingApprovals = { [weak self] waiting in self?.approvalsChanged(waiting) }
        document.bottomInset = 150 // the floating composer sits over the bottom of the transcript
        if ref.kind == .build {
            document.rewindPreview = { [weak self] itemId in await self?.rewindPreview(itemId) }
            document.rewind = { [weak self] itemId, files in await self?.rewind(itemId, files: files) }
        }
        document.askNext.onSend = { [weak self] text in
            self?.document.showAskNext(nil)
            Task { await self?.send(text) }
        }
        document.askNext.onDismiss = { [weak self] in self?.dismissAskNext() }
        // After a correction (docs/spec/14 M5): /learn, or not in this conversation.
        document.askNext.onLearn = { [weak self] in
            self?.dismissLearnOffer()
            Task { await self?.send("/learn") }
        }
        document.askNext.onDismissLearn = { [weak self] in self?.dismissLearnOffer() }
        document.rememberDestination = compact ? nil : Self.rememberDestination(ref, engine: engine)
        // A subagent's first message is Piopio's brief (docs/spec/37).
        if ref.kind == .build, engine.buildSessions.first(where: { $0.ref.id == ref.id })?.parent != nil { document.briefFrom = "Piopio" }
        // A thread's is its coordinator's (docs/spec/61).
        if let s = engine.buildSessions.first(where: { $0.ref.id == ref.id }), engine.isThread(s) { document.briefFrom = "the coordinator" }
    }

    var isRunning: Bool { state?.status == .running }
    /// A turn is under way, answering or waiting for your permission: Stop ends it either way.
    var canStop: Bool { isRunning || state?.status == .waitingApproval }

    /// Your last message got no answer: the engine stopped while answering (a crash, a dropped connection), or you
    /// stopped it first. The composer offers Ask again, which answers it without sending it twice (ux-ui audit
    /// 2026-12-12, check 3).
    var unanswered: UserItem? {
        _ = revision
        guard loaded, state?.status == .idle, case .user(let u)? = document.lastItem else { return nil }
        return u
    }

    func askAgain(_ item: UserItem) async { await call("sessions.regenerate", ItemParams(ref: ref, itemId: item.id)) }

    /// The last stop cut this conversation's turn (docs/spec/58 PU2), until you Continue, Dismiss or send something.
    var interruption: Interruption? {
        guard let engine else { return nil }
        return (ref.kind == .build ? engine.buildSessions : engine.threads).first { $0.ref.id == ref.id }?.interrupted
    }

    /// Why the last answer failed, when it did: Offline's notice offers another model only where one could help (§19).
    var lastFailure: ErrorKind? {
        _ = revision
        for item in document.items.reversed() {
            if case .assistant(let a) = item { return a.status == .error ? a.errorKind : nil }
            if case .user = item { return nil }
        }
        return nil
    }

    /// Goes on from where the stop cut it, then sends what was queued (PU3).
    func continueAfterStop() async { await call("sessions.continue", RefParams(ref: ref)) }

    /// Always Continue (docs/spec/58 §16): After a restart becomes Continue, and this one goes on, through its decision.
    func alwaysContinue() async {
        do { try await engine?.answerDecision(id: "interrupted:\(ref.id)", answer: "always") } catch { report(error) }
    }

    /// Waits for the plan to be back instead of going on with credits (docs/spec/62), through its decision.
    func waitForPlan() async {
        do { try await engine?.answerDecision(id: "interrupted:\(ref.id)", answer: "wait") } catch { report(error) }
    }

    /// Leaves it as it is; what was queued comes back to the box, unsent, after what you'd typed (PU6).
    func dismissInterruption() async {
        guard let client = engine?.client else { return }
        do {
            let queued = try await client.call("sessions.dismissInterruption", RefParams(ref: ref), as: DismissInterruptionResult.self).queued
            if !queued.isEmpty { composerText = ([composerText] + queued).filter { !$0.isEmpty }.joined(separator: "\n\n") }
        } catch {
            report(error)
        }
    }
    /// Nothing needs it now, so EngineController may let it go (it keeps the most recent few): loaded (one that isn't
    /// costs little, and lists make them for every row), off screen, not running or waiting on you, nothing being sent
    /// or edited. Its draft is saved; opened again, it loads from the engine.
    var canLetGo: Bool {
        loaded && document.scrollView.window == nil && state?.status != .running && state?.status != .waitingApproval && prompts.isEmpty
            && queue.isEmpty && !isSubmitting && editing == nil && editingPlan == nil && editingLearn == nil && restoring == nil
    }
    /// Files sent in this conversation; the summary a switch of runner sends ("Conversation so far.md") isn't yours.
    var attachmentCount: Int {
        _ = state
        let handoffs = document.items.reduce(0) { n, item in
            if case .user(let u) = item { n + (u.attachments ?? []).filter { $0.name == "Conversation so far.md" }.count } else { n }
        }
        return document.attachmentCount - handoffs
    }
    var queue: [QueuedInput] { state?.queue ?? [] }
    /// The thinking levels the model in use offers, lowest first (docs/design/model-picker A2).
    var thinkingLevels: [String] { engine?.model(state?.model)?.thinking ?? [] }
    var supportsThinking: Bool { !thinkingLevels.isEmpty }

    @ObservationIgnored private var opening: Task<Void, Never>?

    /// Subscribes once; concurrent callers wait for the same load.
    func open() async {
        if let opening { return await opening.value }
        let task = Task { await load() }
        opening = task
        await task.value
    }

    /// The stored draft into the composer, and the message that was being sent (`/pending`) for its retry identity.
    private func restoreDraft() {
        do {
            let saved = try draftStore.load(draftKey)
            let pending = try draftStore.load(draftKey + "/pending")
            draftUnread = false
            if let saved {
                pendingInput = saved
                if let id = saved.editItemId { editing = (id, saved.text) }
                composerAttachments = saved.attachments.map { PendingAttachment(name: $0.name, attachment: $0) }
                composerText = saved.text
            }
            if let pending { pendingInput = pending }
        } catch {
            draftUnread = true
        }
    }

    private func load() async {
        guard !loaded, let engine else { return }
        if draftUnread, composerText.isEmpty, composerAttachments.isEmpty { restoreDraft() }
        do {
            let sub = try await engine.subscribe(ref) { [weak self] events in self?.receive(events) }
            subscriptionId = sub.subscriptionId
            state = sub.snapshot.state
            // On a new engine (a restart, a reconnect) the sidebar's "running" follows what this one says.
            if notifies { setLiveStatus(sub.snapshot.state.status) }
            document.dictated = DictatedMessages.shared.ids(for: dictationKey)
            await document.load(sub.snapshot)
            loaded = true
            revision += 1 // the items are there: views that read them refresh
            tickFiles()
            if let pendingReveal {
                self.pendingReveal = nil
                document.reveal(pendingReveal)
            }
            if openFailed { openFailed = false; error = nil; errorIsAuth = false }
        } catch {
            // A failed open isn't final: the next `open()` tries again, and one that failed for a missing provider
            // (a Build session needs its model's credential) tries again by itself once providers change.
            opening = nil
            openFailed = true
            report(error)
            if errorIsAuth { openWhenProvidersChange(engine) }
        }
    }

    /// The error is from opening the conversation (it opens by itself once that's fixed), not from sending.
    private(set) var openFailed = false

    /// The composer notice's ✕.
    func dismissError() { error = nil; errorIsAuth = false }

    private func openWhenProvidersChange(_ engine: EngineController) {
        withObservationTracking { _ = engine.providers } onChange: { [weak self] in
            Task { @MainActor in await self?.open() }
        }
    }

    func close() {
        if let subscriptionId { engine?.unsubscribe(subscriptionId) }
        subscriptionId = nil
        buffered = []
    }

    /// On a new engine connection: subscribe again and load what the engine has now (only if it was open).
    func reattach() async {
        guard loaded || opening != nil else { return }
        await opening?.value
        subscriptionId = nil
        buffered = []
        loaded = false
        opening = nil
        await open()
    }

    // Streaming sends a batch per token. Apply at most one batch per frame: the first at once,
    // then whatever piled up, with back-to-back deltas joined (one re-render of the open block, one refresh).
    @ObservationIgnored private var buffered: [SessionEvent] = []
    @ObservationIgnored private var flushScheduled = false
    @ObservationIgnored private var lastFlush: ContinuousClock.Instant?
    private static let frame: Duration = .milliseconds(16)

    private func receive(_ events: [SessionEvent]) {
        buffered += events
        guard !flushScheduled else { return }
        if let lastFlush, ContinuousClock.now - lastFlush < Self.frame {
            flushScheduled = true
            Task { [weak self] in
                try? await Task.sleep(until: lastFlush + Self.frame, tolerance: .milliseconds(2), clock: .continuous)
                self?.flush()
            }
        } else {
            flush()
        }
    }

    private func flush() {
        flushScheduled = false
        guard !buffered.isEmpty else { return }
        let events = SessionEvent.coalesced(buffered)
        buffered = []
        lastFlush = .now
        apply(events)
    }

    private func apply(_ events: [SessionEvent]) {
        noteDictated(events)
        document.apply(events)
        revision += 1
        tickFiles()
        let wasRunning = state?.status == .running
        for case .state(let s) in events { state = s }
        for case .resnapshot(let snap) in events { state = snap.state }
        refreshAskNext()
        if wasRunning, state?.status == .idle, notifies { engine?.answerFinished(in: self) }
        if notifies, let status = state?.status {
            let failed: Bool = if case .assistant(let a)? = document.lastItem { a.status == .error } else { false }
            setLiveStatus(failed && status == .idle ? .error : status)
        }
    }

    /// Written only when it changes: every view that reads `liveStatus` (the sidebar, Home, the lists) is drawn again
    /// on each write, and event batches arrive up to 60 times a second while an answer streams.
    private func setLiveStatus(_ status: SessionStatus) {
        guard let engine, engine.liveStatus[ref.key] != status else { return }
        engine.liveStatus[ref.key] = status
    }

    func reveal(_ itemId: String) {
        if loaded { document.reveal(itemId) } else { pendingReveal = itemId }
    }

    /// What waits on Home that the message being sent is about (docs/spec/59 §4.5): kept until it goes, so a retry has it too.
    @ObservationIgnored private var about: [AboutWaiting] = []

    /// Where this conversation's dictated messages are kept (`DictatedMessages`).
    var dictationKey: String { ref.conversationId.map { "\(ref.id)/\($0)" } ?? ref.id }

    /// Your messages as they arrive: the ones you dictated get their microphone (docs/spec/42 §3).
    private func noteDictated(_ events: [SessionEvent]) {
        let store = DictatedMessages.shared, key = dictationKey
        var changed = false
        for event in events {
            switch event {
            case .itemAdded(.user(let u), _), .itemUpdated(.user(let u)):
                if store.arrived(key, id: u.id, text: u.text), !document.dictated.contains(u.id) { changed = true }
            case .itemReplaced(let old, .user(let u)):
                store.replaced(key, old: old, new: u.id)
                if store.arrived(key, id: u.id, text: u.text), !document.dictated.contains(u.id) { changed = true }
            default: break
            }
        }
        if changed {
            document.dictated = store.ids(for: key)
            if DebugAutomation.demoDictation { FileHandle.standardError.write(Data("dictated message marked: \(document.dictated.sorted())\n".utf8)) }
        }
    }

    /// Sends a message: a new version of the edited message when editing; otherwise a new message
    /// (queued after the current answer, or steering it with `steer`).
    @discardableResult
    func send(_ text: String, attachments: [Attachment] = [], about: [AboutWaiting]? = nil, steer: Bool = false, dictated: Bool = false) async -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSubmitting else { return false }
        if let about { self.about = about }
        // Direct entry points (Home, suggestions) get the same recovery as the composer.
        if composerText.isEmpty {
            composerText = text
            composerAttachments = attachments.map { PendingAttachment(name: $0.name, attachment: $0) }
        }
        let candidate = ComposerDraft(text: trimmed, attachments: attachments, editItemId: editing?.itemId, steer: steer)
        let previous = pendingInput
        let input = previous?.text.trimmingCharacters(in: .whitespacesAndNewlines) == trimmed && previous?.attachments == attachments && previous?.editItemId == candidate.editItemId && previous?.steer == steer ? previous! : candidate
        pendingInput = input
        persistDraft()
        isSubmitting = true
        defer { isSubmitting = false }
        // Before it goes: the message can come back in the transcript before the call returns.
        if dictated, input.editItemId == nil { DictatedMessages.shared.expect(dictationKey, text: trimmed) }
        do {
            try await flushDraft()
            guard let client = engine?.client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Piopio is reconnecting. Your message is saved; retry when connected.") }
            if let itemId = input.editItemId {
                _ = try await client.call("sessions.edit", EditParams(ref: ref, itemId: itemId, text: trimmed, clientRequestId: input.requestId), as: Empty.self)
            } else {
                _ = try await client.call("sessions.submit", SubmitParams(ref: ref, text: trimmed, attachments: attachments, about: self.about, whenBusy: steer ? .steer : .followUp, clientRequestId: input.requestId), as: SubmitResult.self)
            }
            pendingInput = nil
            editing = nil
            self.about = []
            if composerText.trimmingCharacters(in: .whitespacesAndNewlines) == trimmed && composerAttachments.map(\.attachment) == attachments {
                composerText = ""; composerAttachments = []
            }
            error = nil; errorIsAuth = false
            do { try await flushDraft() } catch { self.error = "Message sent, but the local draft couldn't be updated: \(error.localizedDescription)" }
            return true
        } catch {
            if dictated { DictatedMessages.shared.forget(dictationKey, text: trimmed) }
            report(error)
            return false
        }
    }

    var webEnabled: Bool { state?.tools?.web ?? true }

    func setWeb(_ enabled: Bool) async {
        await call("sessions.configure", ConfigureParams(ref: ref, web: enabled))
    }

    /// Connectors and MCP servers turned off in this conversation (docs/design/session-panel, step 3).
    func setToolsOff(_ ids: [String]) async {
        await call("sessions.configure", ConfigureParams(ref: ref, toolsOff: ids))
    }

    func cancelEditing() { editing = nil }

    func beginEditing(_ itemId: String, original: String) { editing = (itemId, original) }

    func handle(_ action: TranscriptAction) {
        switch action {
        case .edit(let id):
            // Build: rewind the chat (not the files) to before it, and put it in the composer (chat v3, 14b).
            if ref.kind == .build { Task { await rewind(id, files: false) } }
            else if case .user(let u) = document.item(id) { beginEditing(id, original: u.text) }
        case .regenerate(let id):
            Task { await call("sessions.regenerate", ItemParams(ref: ref, itemId: id)) }
        case .fork(let id):
            Task { await fork(id) }
        case .switchBranch(let branch):
            Task { await call("sessions.switchBranch", SwitchBranchParams(ref: ref, branch: branch)) }
        case .openSettings:
            Self.openSettings()
        case .openComputerUse:
            openComputerUseSettings()
        case .chooseModel:
            showModelPicker = true
        case .showErrorDetail(let id):
            if case .assistant(let a) = document.item(id) { errorDetail = a.errorDetail ?? a.error }
        case .copy, .copyText:
            break // handled by the document
        case .continueAnswer:
            Task { await send("Continue") }
        case .reply(let text):
            Task { await send(text) }
        case .openVisual(let id) where ref.kind != .agent:
            // Beside the conversation, to comment on (docs/spec/71 DS2): the View tab, following its newest version.
            guard case .tool(let t)? = document.item(id), let title = t.args["title"]?.stringValue else { return }
            ViewCenter.shared.open(ref.id, .visual(title: title))
        case .openVisual(let id):
            guard case .tool(let t)? = document.item(id), let html = t.args["html"]?.stringValue else { return }
            let visual = ShownVisual(title: t.args["title"]?.stringValue ?? "Visual", html: html,
                                     send: { [weak self] text in Task { await self?.send(text) } },
                                     prefill: { [weak self] text in self?.draft = text })
            NotificationCenter.default.post(name: .showVisual, object: visual)
        case .prefill(let text):
            draft = text
        case .openApp(let path):
            // Its page, with its conversation beside it (docs/spec/35 §15).
            NotificationCenter.default.post(name: .viewFile, object: URL(fileURLWithPath: path))
        case .pinApp(let path):
            Task { do { try await engine?.pinApp(path) } catch { report(error) } }
        case .offer(let kind, let callId):
            // An older card's offer: the conversation's page acts on it.
            NotificationCenter.default.post(name: .transcriptOffer, object: ref.id, userInfo: ["kind": kind, "call": callId])
        case .openAutomation(let id):
            NotificationCenter.default.post(name: .selectItem, object: SidebarItem.automation(id).raw)
        case .removeAutomation(let id):
            Task { do { try await engine?.removeAutomation(id) } catch { report(error) } }
        case .restoreAutomation(let id):
            Task { do { try await engine?.restoreAutomation(id) } catch { report(error) } }
        case .openFactory(let id):
            NotificationCenter.default.post(name: .selectItem, object: SidebarItem.factory(id).raw)
        case .tryFactory(let id):
            TryOneRequest.open(id)
        case .discardFactory(let id):
            Task { do { try await engine?.discardFactory(id) } catch { report(error) } }
        case .undoAutomation(let id, let undoId):
            // The document turns it into one of these first; kept for completeness.
            if let undoId { Task { do { try await engine?.undo(ref, undoId: undoId) } catch { report(error) } } }
            else { Task { do { try await engine?.removeAutomation(id) } catch { report(error) } } }
        case .quote(let text):
            // Select and ask: the fragment as a Markdown quote, above what's already in the composer.
            draft = text.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }.joined(separator: "\n") + "\n\n"
        case .remember(let text):
            Task { do { try await remember(text) } catch { report(error) } }
        case .editImage(let path):
            // A picture to change (docs/spec/44): attached, so the model sees it, and the request started.
            do { composerAttachments.append(try AttachmentLoader.load(URL(fileURLWithPath: path))) } catch { report(error) }
            draft = "Change this image: "
        case .restoreCheckpoint(let id):
            if case .checkpoint(let c) = document.item(id) { restoring = c }
        case .openSession(let id) where id.hasPrefix("run:"):
            // An agent's run, from its line in the chat: the agent page shows it (docs/spec/21 D3).
            NotificationCenter.default.post(name: .openAgentRun, object: id)
        case .openSession(let id):
            NotificationCenter.default.post(name: .selectBuildSession, object: id)
        case .openProcess(let id):
            NotificationCenter.default.post(name: .openBackgroundProcess, object: BackgroundProcessTarget(sessionId: ref.id, processId: id))
        case .reviewChanges:
            NotificationCenter.default.post(name: .showReview, object: ref.id)
        case .learn(let kind, let callId):
            Task { await learn(kind, callId) }
        case .openConversation(let id):
            // An earlier conversation a turn found (docs/spec/14 M4): a chat or a Build session, wherever it lives.
            NotificationCenter.default.post(name: .selectThread, object: id)
        case .openFile(let path, nil) where ref.kind != .agent && Viewed.isHTML(path):
            // A page, rendered beside the conversation to comment on (docs/spec/71 DS1); at a line it's code, as before.
            ViewCenter.shared.open(ref.id, .file(path: path))
        case .openFile(let path, _) where ref.kind == .thread:
            // A chat has no files panel: the files it made open in the viewer sheet, as the files you sent do.
            NotificationCenter.default.post(name: .viewFile, object: URL(fileURLWithPath: path))
        case .openFile(let path, _) where openThreadsChange(path): break
        case .revealFile(let path) where openThreadsChange(path): break
        case .openFile(let path, let line):
            viewing = FileTarget(path: path, line: line)
        case .openAttachment(let stored, let among):
            guard let engine else { return }
            let folder = engine.home.appending(path: "attachments").appending(path: ref.id)
            // Opened from a group (a message's images, a turn's thumbnails): the viewer steps through all of them.
            if among.count > 1, let index = among.firstIndex(of: stored) {
                NotificationCenter.default.post(name: .viewFile, object: FileGroup(urls: among.map { folder.appending(path: $0) }, index: index))
            } else {
                NotificationCenter.default.post(name: .viewFile, object: folder.appending(path: stored))
            }
        case .revealFile(let path):
            NotificationCenter.default.post(name: .revealInInspector, object: RevealTarget(sessionId: ref.id, path: path))
        case .decideApproval(let approvalId, let approve):
            Task { do { try await engine?.decide(ref, approvalId: approvalId, approve: approve, seen: seen(approvalId)) } catch { report(error) } }
        case .allowAlways(let approvalId):
            Task { do { try await engine?.decide(ref, approvalId: approvalId, approve: true, always: true, seen: seen(approvalId)) } catch { report(error) } }
        case .approveAll(let approvalIds):
            Task { for id in approvalIds { do { try await engine?.decide(ref, approvalId: id, approve: true, seen: seen(id)) } catch { report(error) } } }
        case .reviseApproval(let approvalId):
            revisingApproval = approvalId
        case .editApproval(let approvalId):
            NotificationCenter.default.post(name: .openInbox, object: approvalId)
        case .undoChange(let undoId):
            Task { do { try await engine?.undo(ref, undoId: undoId) } catch { report(error) } }
        case .openTrace(let traceId):
            NotificationCenter.default.post(name: .openTrace, object: traceId)
        case .plan(let callId, let answer):
            guard let prompt = prompts.first(where: { $0.kind == .plan && $0.callId == callId }) else { return }
            switch answer {
            case .approve: Task { await respond(prompt, PromptResponse(decision: .allow)) }
            case .edit: editingPlan = prompt
            case .revise: revisingPlan = prompt.id
            }
        }
    }

    /// Where Remember this saves: About me in conversations; in an agent, its memory of this person.
    static func rememberDestination(_ ref: ContainerRef, engine: EngineController) -> String {
        guard ref.kind == .agent else { return "About me" }
        let name = engine.agents.first { $0.ref.id == ref.id }?.title ?? "the agent"
        return "\(name)'s memory"
    }

    /// A /learn card's choices (docs/spec/14 M5). Review is the document's own.
    func learn(_ kind: String, _ callId: String, items: [LearnItem]? = nil) async {
        guard let engine, let client = engine.client else { return }
        do {
            switch kind {
            case "save": _ = try await client.call("learn.save", LearnSaveParams(ref: ref, callId: callId, items: items), as: LearnSaveResult.self)
            case "later", "dismiss", "undo": if let choice = LearnAnswerParams.Choice(rawValue: kind) { try await engine.spaceCall("learn.answer", LearnAnswerParams(ref: ref, callId: callId, choice: choice)) }
            case "edit":
                guard let item = document.items.last(where: { if case .tool(let t) = $0 { t.callId == callId } else { false } }),
                      case .tool(let t) = item, case .learn(let file, let items)? = t.details else { return }
                editingLearn = LearnEdit(callId: callId, file: file, items: items, hasProject: ref.kind == .build)
                return
            default: return
            }
            try? await engine.refreshCatalog()
        } catch { report(error) }
    }

    /// Remember this: one fact, written by you, in the bank the destination names.
    private func remember(_ text: String) async throws {
        guard let engine else { return }
        if ref.kind == .agent {
            let person = ref.conversationId?.hasPrefix("person:") == true ? String(ref.conversationId!.dropFirst(7)) : "owner"
            let provider = (await engine.agentMemory(ref))?.provider ?? "builtin"
            let bank = person == "owner" ? "\(ref.id)/owner" : "\(ref.id)/contacts/\(person)"
            try await engine.spaceCall("memory.add", MemoryAddParams(provider: provider, bank: bank, text: text))
        } else {
            try await engine.spaceCall("memory.add", MemoryAddParams(provider: engine.settings?.aboutMe.provider ?? "builtin", bank: "about-me", text: text))
        }
    }

    private func fork(_ itemId: String) async {
        guard let client = engine?.client else { return }
        do {
            let copy = try await client.call("sessions.fork", ItemParams(ref: ref, itemId: itemId), as: CreateSessionResult.self).ref
            try? await engine?.refreshCatalog()
            NotificationCenter.default.post(name: .selectThread, object: copy.id)
        } catch {
            report(error)
        }
    }

    func removeQueued(_ id: String) async {
        await call("sessions.queue.remove", QueueRemoveParams(ref: ref, queueId: id))
    }

    /// Send now: a message waiting for the turn to end goes within it (`QueuedInput.now`, docs/design/j3-ideas).
    func steerQueued(_ id: String) async {
        await call("sessions.queue.steer", QueueRemoveParams(ref: ref, queueId: id))
    }

    /// Calls the engine for this thread; failures show above the composer.
    private func call(_ method: String, _ params: some Encodable & Sendable) async {
        guard let client = engine?.client else { report(EngineError(code: "ENGINE_UNAVAILABLE", message: "Piopio is reconnecting. Try again when connected.")); return }
        do {
            _ = try await client.call(method, params, as: JSONValue.self)
            error = nil
            errorIsAuth = false
        } catch {
            report(error)
        }
    }

    private func report(_ error: Error) {
        if let e = error as? EngineError {
            errorIsAuth = e.code == "AUTH"
            // "OpenRouter isn't connected. Connect it in Settings › Models.": the notice's Open Settings says the rest.
            let first = e.message.components(separatedBy: ". ").first.map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 }
            self.error = errorIsAuth ? (first ?? "Connect a model provider in Settings › Models") : e.message
        } else {
            errorIsAuth = false
            self.error = error.localizedDescription
        }
    }

    static func openSettings() {
        if let open = WindowOpener.shared.openSettings {
            open()
            NSApp.activate()
        } else {
            NSApp.sendAction(Selector(("showSettingsWindow:")), to: nil, from: nil)
        }
    }

    func stop() async {
        _ = try? await engine?.client?.call("sessions.abort", RefParams(ref: ref), as: Empty.self)
    }

    /// A change that fails says why in the composer (a model no longer in the catalog). A conversation that couldn't
    /// open on its old model opens on the new one.
    func setModel(_ model: ModelRef) async {
        await call("sessions.configure", ConfigureParams(ref: ref, model: model))
        if openFailed, error == nil { await open() }
    }

    /// `"default"` returns to the model's default.
    // MARK: Composer and plan mode (Build)

    /// Text to put in the composer (terminal output).
    var draft: String?
    /// The file shown in the viewer (BR4).
    var viewing: FileTarget?
    var planMode: Bool { state?.planMode ?? false }
    var todos: [Todo] { state?.todos ?? [] }
    /// The session's folder (a worktree for worktree sessions).
    var cwd: String? { engine?.buildSessions.first { $0.ref.id == ref.id }?.cwd }

    func setPlanMode(_ on: Bool) async {
        await call("sessions.configure", ConfigureParams(ref: ref, planMode: on))
    }

    private(set) var isCompactingContext = false

    /// Compacting makes sense once there's context, and waits while it answers, asks you something or already compacts.
    var canCompact: Bool {
        (state?.context?.tokens ?? 0) > 0 && !isRunning && prompts.isEmpty && !isCompactingContext
    }

    func compact() async {
        guard !isCompactingContext else { return }
        isCompactingContext = true
        defer { isCompactingContext = false }
        await call("sessions.compact", RefParams(ref: ref))
    }

    func commands() async -> [SessionCommand] {
        guard let client = engine?.client else { return [] }
        return (try? await client.call("sessions.commands", RefParams(ref: ref), as: CommandsResult.self).commands) ?? []
    }

    func files(matching query: String) async -> [FileMatch] {
        guard let client = engine?.client, let cwd else { return [] }
        return (try? await client.call("projects.files", FilesParams(cwd: cwd, query: query, limit: 12), as: FilesResult.self).files) ?? []
    }

    // MARK: Checkpoints and changes (Build)

    /// Bumped on every event batch, so views that read the document's items refresh.
    private(set) var revision = 0

    /// Follows `revision` at most once a second, and once more after the last batch: for views that ask the engine
    /// about the folder (changed files, commits), which reads the whole working tree with git each time.
    private(set) var filesRevision = 0
    @ObservationIgnored private var lastFilesTick: ContinuousClock.Instant?
    @ObservationIgnored private var filesTickScheduled = false
    private static let filesInterval: Duration = .seconds(1)

    private func tickFiles() {
        guard !filesTickScheduled else { return }
        if let last = lastFilesTick, ContinuousClock.now - last < Self.filesInterval {
            filesTickScheduled = true
            Task { [weak self] in
                try? await Task.sleep(until: last + Self.filesInterval, tolerance: .milliseconds(50), clock: .continuous)
                guard let self else { return }
                filesTickScheduled = false
                lastFilesTick = .now
                filesRevision += 1
            }
        } else {
            lastFilesTick = .now
            filesRevision += 1
        }
    }

    /// A tool in the latest turn that macOS refused (Reminders, Calendars, Contacts, controlling an app, Accessibility):
    /// the composer offers the way to allow it, instead of the agent only saying so (ux-ui audit 2026-12-12).
    var blockedPermission: BlockedPermission? { latestTools.reversed().lazy.compactMap(BlockedPermission.of).first }

    /// A connected app the latest turn couldn't use because its sign-in ended: the composer offers to sign in again.
    /// Gone once it works, since the account no longer has a problem.
    var expiredSignIn: ExpiredSignIn? {
        guard let engine else { return nil }
        let ended = engine.connectors.flatMap { c in c.accounts.compactMap { a in a.problem.map { (connector: c, account: a, problem: $0) } } }
        guard !ended.isEmpty else { return nil }
        for tool in latestTools.reversed() {
            guard let output = tool.output, let hit = ended.first(where: { ExpiredSignIn.says(output, app: $0.connector.name, account: $0.account.label, problem: $0.problem) }) else { continue }
            return ExpiredSignIn(connector: hit.connector, account: hit.account, callId: tool.callId)
        }
        return nil
    }

    /// The tool calls since your last message.
    private var latestTools: [ToolItem] {
        _ = revision
        let items = document.items
        let start = items.lastIndex { if case .user = $0 { true } else { false } } ?? items.startIndex
        return items[start...].flatMap { item -> [ToolItem] in
            switch item {
            case .tool(let t): [t]
            case .steps(let s): s.tools
            default: []
            }
        }
    }

    var checkpoints: [CheckpointItem] {
        _ = revision
        return document.items.compactMap { if case .checkpoint(let c) = $0 { c } else { nil } }
    }

    func changes(since: ChangesSince) async -> [FileChange] { await changeSet(since: since)?.files ?? [] }

    /// The changes with what the engine says about them: since `.session`, `before` names the files you had already
    /// changed, and not committed, when the session began.
    func changeSet(since: ChangesSince) async -> ChangesResult? {
        guard let client = engine?.client else { return nil }
        return try? await client.call("sessions.changes", ChangesParams(ref: ref, since: since), as: ChangesResult.self)
    }

    func diff(_ path: String, since: ChangesSince) async -> String {
        guard let client = engine?.client else { return "" }
        return (try? await client.call("sessions.diff", DiffParams(ref: ref, path: path, since: since), as: DiffResult.self).patch) ?? ""
    }

    /// What a restore would change (`dryRun`), or the restore itself.
    func restore(_ checkpoint: CheckpointItem, paths: [String]? = nil, dryRun: Bool) async throws -> [FileChange] {
        guard let client = engine?.client else { return [] }
        return try await client.call("sessions.restore", RestoreParams(ref: ref, checkpointId: checkpoint.checkpointId, paths: paths, dryRun: dryRun), as: RestoreResult.self).files
    }

    // MARK: Approvals and questions (Build)

    var prompts: [PendingPrompt] { state?.prompts ?? [] }
    var approvalMode: ApprovalMode { state?.approvalMode ?? .autoEdit }

    /// Asks an agent to review this session's changes, or pull request `pr` (05-build "Review by an agent"). The review's
    /// own session, or nil with the error shown.
    func review(pr: Int? = nil) async -> ContainerRef? {
        guard let client = engine?.client else { return nil }
        do {
            let ref = try await client.call("sessions.review", ReviewParams(ref: ref, pr: pr), as: CreateSessionResult.self).ref
            error = nil
            return ref
        } catch {
            report(error)
            return nil
        }
    }

    func setFinding(_ finding: ReviewFinding, _ state: ReviewFindingParams.State) async {
        await call("sessions.reviewFinding", ReviewFindingParams(ref: ref, id: finding.id, state: state))
    }

    /// Sends findings to this session to fix, and marks them.
    func fix(_ findings: [ReviewFinding], from review: ReviewInfo) async {
        guard !findings.isEmpty else { return }
        let items = findings.map { f in
            var text = "- **\(f.title)** (`\(f.file)\(f.line.map { ":\($0)" } ?? "")`, \(f.severity.rawValue)): \(f.detail)"
            if let s = f.suggestion, !s.isEmpty { text += " Suggested fix: \(s)" }
            return text
        }
        let intro = findings.count == 1 ? "Fix this from the review of \(review.target):" : "Fix these from the review of \(review.target):"
        if await send("\(intro)\n\n\(items.joined(separator: "\n"))") {
            for f in findings { await setFinding(f, .fixing) }
        }
    }

    /// The agent's background commands (docs/spec/05-build §9 TM4).
    var processes: [BackgroundProcess] { state?.processes ?? [] }

    /// A background command's output from `since`; nil when the engine can't say.
    func processOutput(_ id: String, since: Double) async -> ProcessOutputResult? {
        try? await engine?.client?.call("sessions.processOutput", ProcessOutputParams(ref: ref, id: id, since: since), as: ProcessOutputResult.self)
    }

    func stopProcess(_ id: String) async {
        await call("sessions.processStop", ProcessStopParams(ref: ref, id: id))
    }

    /// What a waiting card shows it would send: its yes is only for that (docs/spec/59 WC1).
    private func seen(_ approvalId: String) -> [DecisionField]? {
        pendingApprovals.first { $0.approvalId == approvalId }?.ask?.fields
    }

    /// Answers an asking card from the composer: ⌘↩ allows, typed words say no with them as the reason.
    func decide(_ approval: ApprovalItem, approve: Bool, reason: String? = nil) async {
        do { try await engine?.decide(ref, approvalId: approval.approvalId, approve: approve, reason: reason, seen: approval.ask?.fields) } catch { report(error) }
    }

    /// A new ask is announced to VoiceOver, since it waits in the transcript rather than where the focus is.
    private func approvalsChanged(_ waiting: [ApprovalItem]) {
        let known = Set(pendingApprovals.map(\.approvalId))
        pendingApprovals = waiting
        guard loaded, let new = waiting.first(where: { !known.contains($0.approvalId) }) else { return }
        let words = ApprovalWords(new)
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [
            .announcement: "Piopio asks: \(words.plainQuestion) Command-Return: \(words.verb).",
            .priority: NSAccessibilityPriorityLevel.high.rawValue,
        ])
    }

    /// A prompt card's answer, as a decision (docs/spec/57 PP6): for exactly what it waits on now.
    func respond(_ prompt: PendingPrompt, _ response: PromptResponse) async {
        let a = PromptDecision.answer(for: prompt, response)
        do { try await engine?.answerDecision(id: PromptDecision.id(ref, prompt), answer: a.answer, note: a.note, plan: a.plan) } catch { report(error) }
    }

    func setApprovalMode(_ mode: ApprovalMode) async {
        await call("sessions.configure", ConfigureParams(ref: ref, approvalMode: mode))
    }

    func setThinking(_ level: String) async {
        await call("sessions.configure", ConfigureParams(ref: ref, thinking: level))
    }

    func scrollToLatest() {
        document.scrollToLatest()
    }

    // MARK: Rewind (Build, chat v3 14b)

    func rewindPreview(_ itemId: String) async -> RewindPreview? {
        guard let client = engine?.client,
              let r = try? await client.call("sessions.rewind", RewindParams(ref: ref, itemId: itemId, files: true, dryRun: true), as: RewindResult.self) else { return nil }
        return RewindPreview(files: r.files.map { "\($0.status.rewindVerb) \(URL(fileURLWithPath: $0.path).lastPathComponent)" }, turns: r.turns)
    }

    /// Back to before a message; its text goes back into the composer.
    func rewind(_ itemId: String, files: Bool) async {
        guard let client = engine?.client else { return }
        do {
            let r = try await client.call("sessions.rewind", RewindParams(ref: ref, itemId: itemId, files: files), as: RewindResult.self)
            if let text = r.editorText { draft = text }
            error = nil
        } catch {
            report(error)
        }
    }

    // MARK: Ask next (chat v3 14e)

    /// The composer has text: suggestions step aside.
    var composing = false { didSet { if composing != oldValue { refreshAskNext() } } }
    @ObservationIgnored private var followUps: [String]?

    private static let dismissedKey = "askNextDismissed"
    private var askNextDismissed: Bool { (UserDefaults.standard.stringArray(forKey: Self.dismissedKey) ?? []).contains(ref.id) }

    /// The engine's suggestions for after the last answer (nil: none, or turned off in Settings › Chat).
    func setFollowUps(_ items: [String]?) {
        followUps = items
        refreshAskNext()
    }

    func refreshAskNext() {
        let show = !askNextDismissed && !composing && !isRunning && prompts.isEmpty && editing == nil
        document.showAskNext(show ? followUps.map { Array($0.prefix(3)) } : nil)
        document.showLearnOffer(!composing && !isRunning && prompts.isEmpty && editing == nil ? learnOffer : nil)
    }

    // MARK: Learn offer (docs/spec/14 M5)

    private static let learnOfferKey = "learnOfferDismissed"
    private var learnOfferDismissed: Bool { (UserDefaults.standard.stringArray(forKey: Self.learnOfferKey) ?? []).contains(ref.id) }

    /// After you corrected the agent in the last turn: a command you denied with a note, or a message that starts by
    /// correcting it after a turn that used tools. Once per session, and not once it has a /learn card. Build only: it's
    /// where project rules live.
    var learnOffer: String? {
        guard ref.kind == .build, !learnOfferDismissed, engine?.buildSessions.first(where: { $0.ref.id == ref.id })?.parent == nil else { return nil }
        let items = document.items
        if items.contains(where: { if case .tool(let t) = $0 { t.tool == "propose_learnings" } else { false } }) { return nil }
        guard let last = items.lastIndex(where: { if case .user = $0 { true } else { false } }) else { return nil }
        let turn = items[last...]
        let deniedWithNote = turn.contains { if case .tool(let t) = $0 { t.status == .denied && (t.output ?? "").hasPrefix("The user denied this tool call:") } else { false } }
        if deniedWithNote { return "You turned down a step and said why." }
        guard case .user(let u) = items[last], Self.isCorrection(u.text) else { return nil }
        let before = items[..<last]
        let toolsBefore = before.reversed().prefix { if case .user = $0 { false } else { true } }.contains { if case .tool = $0 { true } else { false } }
        return toolsBefore ? "You corrected how it works here." : nil
    }

    /// "No, use…", "Don't…", "That's wrong…", "Instead…" (English and Spanish), at the start of a message.
    static func isCorrection(_ text: String) -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let starts = ["no,", "no.", "no ", "nope", "don't", "do not", "that's wrong", "that is wrong", "wrong", "instead", "not like that", "stop,", "no uses", "no hagas", "así no", "eso no", "mal,", "en vez de", "en lugar de"]
        return starts.contains { t.hasPrefix($0) } && t.count > 4
    }

    private func dismissLearnOffer() {
        var ids = UserDefaults.standard.stringArray(forKey: Self.learnOfferKey) ?? []
        if !ids.contains(ref.id) { ids.append(ref.id) }
        UserDefaults.standard.set(Array(ids.suffix(500)), forKey: Self.learnOfferKey)
        document.showLearnOffer(nil)
    }

    private func dismissAskNext() {
        var ids = UserDefaults.standard.stringArray(forKey: Self.dismissedKey) ?? []
        if !ids.contains(ref.id) { ids.append(ref.id) }
        UserDefaults.standard.set(Array(ids.suffix(500)), forKey: Self.dismissedKey)
        document.showAskNext(nil)
    }
}

/// A file to show in a Build session's inspector (a path chip was clicked).
struct RevealTarget { let sessionId: String; let path: String }

/// A file as one of a coordinator's threads changed it, for its page to show.
struct ThreadChange { let coordinator: String; let thread: String; let path: String }

/// A menu item that runs a closure.
private final class ClosureItem: NSMenuItem {
    private let run: () -> Void

    init(_ title: String, _ run: @escaping () -> Void) {
        self.run = run
        super.init(title: title, action: #selector(fire), keyEquivalent: "")
        target = self
    }

    required init(coder: NSCoder) { fatalError("not used") }

    @objc private func fire() { run() }
}

extension ThreadModel {
    /// A file a coordinator names, that one of its threads changed and isn't merged yet (docs/spec/61 §4.2): that change,
    /// since the project still has the old file. With several, you choose. False when it's just a file of the project.
    fileprivate func openThreadsChange(_ path: String) -> Bool {
        guard let engine, engine.coordinated(by: ref.id) != nil, let me = engine.buildSessions.first(where: { $0.ref.id == ref.id }), let cwd = me.cwd else { return false }
        let file = path.hasPrefix(cwd + "/") ? String(path.dropFirst(cwd.count + 1)) : path
        let threads = engine.threads(of: me).changing(file)
        guard let first = threads.first else { return false }
        let id = ref.id
        func show(_ thread: SessionSummary) {
            NotificationCenter.default.post(name: .showThreadChange, object: ThreadChange(coordinator: id, thread: thread.ref.id, path: file))
        }
        guard threads.count > 1 else { show(first); return true }
        let menu = NSMenu()
        for t in threads { menu.addItem(ClosureItem("Change in “\(t.title)”") { show(t) }) }
        if FileManager.default.fileExists(atPath: cwd + "/" + file) {
            menu.addItem(.separator())
            menu.addItem(ClosureItem("Original in \(first.worktree?.base ?? "the project")") {
                NotificationCenter.default.post(name: .revealInInspector, object: RevealTarget(sessionId: id, path: path))
            })
        }
        // Once the click is over: a menu opened inside it takes its mouse-up, and the text loses your next click.
        let point = NSEvent.mouseLocation
        DispatchQueue.main.async { menu.popUp(positioning: nil, at: point, in: nil) }
        return true
    }
}

/// A background command to open in a Build session's terminal drawer.
struct BackgroundProcessTarget { let sessionId: String; let processId: String }

extension Notification.Name {
    static let revealInInspector = Notification.Name("piopio.revealInInspector")
    static let showThreadChange = Notification.Name("piopio.showThreadChange")
    static let openBackgroundProcess = Notification.Name("piopio.openBackgroundProcess")
}

extension FileChange.Status {
    /// What rewinding does to a file the turn touched.
    var rewindVerb: String {
        switch self {
        case .added: "removes"
        case .modified: "reverts"
        case .deleted: "brings back"
        }
    }
}


/// The Edit… sheet's input (docs/spec/14 M5): the card's items and where rules would go.
struct LearnEdit: Identifiable {
    let callId: String
    let file: String?
    var items: [LearnItem]
    let hasProject: Bool
    var id: String { callId }
}

/// A connected app whose sign-in ended, found by a tool of the latest turn.
struct ExpiredSignIn {
    let connector: ConnectorInfo
    let account: ConnectorInfo.Account
    let callId: String

    /// The engine's words (connectors/hub.ts): "Gmail (ana@example.com) needs you to sign in again…", alone or among
    /// other calendars' answers. An app that signs in with a token says its own.
    static func says(_ output: String, app: String, account: String, problem: String) -> Bool {
        output.contains(problem) || output.contains("\(app) (\(account)) needs you to sign in again")
    }
}

/// A macOS permission a tool ran into, and the System Settings pane that grants it.
struct BlockedPermission: Equatable {
    let name: String
    let pane: String
    let callId: String

    /// The error texts the app's own tools give (AppleTools, ComputerUse): each names its permission.
    static func of(_ tool: ToolItem) -> BlockedPermission? {
        // Only a call that failed, or computer use's own note: not any output that quotes these words.
        guard let text = tool.output, tool.status == .error || tool.tool.hasPrefix("computer") else { return nil }
        let known: [(phrase: String, name: String, pane: String)] = [
            ("Privacy & Security › Reminders", "Reminders", "Privacy_Reminders"),
            ("Privacy & Security › Calendars", "Calendars", "Privacy_Calendars"),
            ("Privacy & Security › Contacts", "Contacts", "Privacy_Contacts"),
            ("Privacy & Security › Automation", "control that app", "Privacy_Automation"),
            ("doesn't have the Accessibility permission", "Accessibility", "Privacy_Accessibility"),
            // macOS 27.3: the same anchor opens System & App Protection Override (U0b, 2026-12-16).
            ("hasn't allowed Piopio to control", "control that app", "Privacy_Accessibility"),
        ]
        guard let hit = known.first(where: { text.contains($0.phrase) }) else { return nil }
        return BlockedPermission(name: hit.name, pane: hit.pane, callId: tool.callId)
    }
}

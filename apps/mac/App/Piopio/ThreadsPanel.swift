import PiopioKit
import PiopioTranscript
import SwiftUI

// A coordinator's Threads (docs/spec/61 §4.2, docs/design/coordinator): what needs you, what's ready to review, what
// works and what's done, answered and merged here with no turn of the coordinator. A thread opens in the panel's place.

struct ThreadsPanel: View {
    let engine: EngineController
    let coordinator: SessionSummary
    let open: (String) -> Void
    let review: (String) -> Void
    let close: () -> Void
    @AppStorage("threadsDoneShown") private var showsDone = false

    private var threads: CoordinatorThreads { engine.threads(of: coordinator) }

    var body: some View {
        let threads = threads
        VStack(spacing: 0) {
            HStack {
                Text("Threads").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                Spacer()
                ToolbarIcon(symbol: "xmark", label: "Hide threads", action: close)
            }
            .padding(.leading, 16).padding(.trailing, 6)
            .frame(height: Shell.cardBarHeight)
            if threads.isEmpty {
                Text("Ask for something and the thread that does it shows here.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    .padding(.horizontal, 16).padding(.top, 12)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if threads.waiting > 0 {
                            section(ThreadGroup.needsYou.rawValue, threads.waiting) {
                                ForEach(threads[.needsYou], id: \.ref.id) { ThreadNeedsYou(engine: engine, thread: $0, open: open).threadMenu(engine, $0, open: open) }
                                ForEach(threads.proposals) { ThreadProposal(engine: engine, coordinator: coordinator.ref, proposal: $0) }
                            }
                        }
                        if !threads[.ready].isEmpty {
                            section(ThreadGroup.ready.rawValue, threads[.ready].count) {
                                ForEach(threads[.ready], id: \.ref.id) { t in
                                    VStack(alignment: .leading, spacing: 7) {
                                        ThreadTitle(thread: t, open: open)
                                        ThreadReviewBar(engine: engine, thread: t, review: review)
                                    }
                                    .threadMenu(engine, t, open: open)
                                }
                            }
                        }
                        if !threads[.working].isEmpty {
                            section(ThreadGroup.working.rawValue, threads[.working].count) {
                                ForEach(threads[.working], id: \.ref.id) { ThreadWorking(engine: engine, thread: $0, open: open) }
                            }
                        }
                        if !threads[.done].isEmpty {
                            section(ThreadGroup.done.rawValue, threads[.done].count) {
                                Button { showsDone.toggle() } label: {
                                    HStack(spacing: 4) {
                                        Text(showsDone ? "Hide finished threads" : "Show finished threads")
                                        Image(systemName: showsDone ? "chevron.down" : "chevron.right").font(.system(size: 8, weight: .semibold))
                                    }
                                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                                }
                                .buttonStyle(.plain)
                                if showsDone {
                                    ForEach(threads[.done], id: \.ref.id) { t in
                                        VStack(alignment: .leading, spacing: 3) {
                                            ThreadTitle(thread: t, open: open)
                                            Text(ended(t)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                                        }
                                        .threadMenu(engine, t, open: open)
                                    }
                                }
                            }
                        }
                    }
                    .padding(.bottom, 16)
                }
            }
            // What the coordinator and its threads have cost, as at the foot of every other panel (docs/spec/61 §6).
            InspectorFooter(engine: engine, thread: engine.thread(coordinator.ref))
        }
    }

    private func section<Rows: View>(_ title: String, _ count: Int, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(title)
                Spacer()
                Text("\(count)").monospacedDigit()
            }
            .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
            rows()
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    private func ended(_ t: SessionSummary) -> String {
        if let finished = t.worktree?.finished { return finished == .merged ? "Merged" : "Discarded" }
        return t.side?.state == .stopped ? "Stopped" : "Nothing to merge"
    }
}

/// Its status and its title, which opens it.
private struct ThreadTitle: View {
    let thread: SessionSummary
    let open: (String) -> Void

    var body: some View {
        Button { open(thread.ref.id) } label: {
            HStack(spacing: 8) {
                // The same marks as its row in the conversation; the group says the rest.
                SubagentGlyph(state: thread.worktree?.finished == .discarded && thread.threadGroup == .done ? "discarded" : thread.side?.state.rawValue ?? "").accessibilityHidden(true)
                Text(thread.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Open this thread")
    }
}

/// What it asks, whole and answered here; or that it failed or stopped halfway, with Continue.
private struct ThreadNeedsYou: View {
    let engine: EngineController
    let thread: SessionSummary
    let open: (String) -> Void

    var body: some View {
        let asks = engine.decisions.filter { $0.source.kind == .conversation && $0.source.ref == thread.ref.id }
        VStack(alignment: .leading, spacing: 8) {
            ThreadTitle(thread: thread, open: open)
            ForEach(asks) { d in
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: d.title).font(.system(size: 12)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                    DecisionCard(engine: engine, decision: d, item: .constant(.home), inPanel: true)
                }
                .padding(10)
                .background(Color.dsWaitingTint, in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color.dsWaitingLine, lineWidth: 0.5))
            }
            if asks.isEmpty {
                if engine.liveStatus[thread.ref.id] == .waitingApproval {
                    Text("It's waiting for your answer there.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                } else {
                    Text(thread.side?.state == .failed ? "It failed before it was done." : "It stopped before it was done.")
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    ThreadActions { act in
                        Button("Leave It") { act.run { try await engine.resolveThread(thread.ref, .leave) } }.buttonStyle(PillStyle(compact: true))
                            .help("Stop asking about this thread. What it did stays.")
                        Button("Continue") { act.run { try await engine.resolveThread(thread.ref, .continue) } }.buttonStyle(PillStyle(kind: .outline, compact: true))
                    }
                }
            }
        }
    }
}

/// A thread the coordinator suggests, or one it asks you about first.
private struct ThreadProposal: View {
    let engine: EngineController
    let coordinator: ContainerRef
    let proposal: SessionSummary.SideProposal

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 8) {
                WaitingDot().frame(width: 14)
                Text(proposal.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(2)
            }
            Text(verbatim: proposal.why).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            ThreadActions { act in
                Button("Dismiss") { act.run { _ = try await engine.answerSide(coordinator, id: proposal.id, choice: "dismiss") } }.buttonStyle(PillStyle(compact: true))
                Button("Start") { act.run { _ = try await engine.answerSide(coordinator, id: proposal.id, choice: "start") } }.buttonStyle(PillStyle(kind: .outline, compact: true))
            }
        }
    }
}

/// Every thread row's menu: open it, stop it or keep it from starting, and move it out of the coordinator (docs/spec/61
/// CO-2), which makes it an ordinary conversation of the project again.
private struct ThreadMenu: ViewModifier {
    let engine: EngineController
    let thread: SessionSummary
    let open: (String) -> Void

    func body(content: Content) -> some View {
        content.contextMenu {
            Button("Open") { open(thread.ref.id) }
            switch thread.side?.state {
            case .queued?: Button("Don't Start It") { Task { try? await engine.resolveThread(thread.ref, .leave) } }
            case .working?: Button("Stop") { Task { await engine.thread(thread.ref).stop() } }
            default: EmptyView()
            }
            if thread.side?.state != .queued {
                Divider()
                Button("Move Out of Coordinator") { Task { try? await engine.moveOutOfCoordinator(thread) } }
                    .help("It goes back to the sidebar as an ordinary conversation, and the coordinator stops following it")
            }
        }
    }
}

extension View {
    fileprivate func threadMenu(_ engine: EngineController, _ thread: SessionSummary, open: @escaping (String) -> Void) -> some View {
        modifier(ThreadMenu(engine: engine, thread: thread, open: open))
    }
}

/// What it does now; Stop, or not starting it, in its menu.
private struct ThreadWorking: View {
    let engine: EngineController
    let thread: SessionSummary
    let open: (String) -> Void

    private var queued: Bool { thread.side?.state == .queued }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ThreadTitle(thread: thread, open: open)
            Text(verbatim: queued ? "Queued: starts when another finishes" : thread.side?.line ?? "Working")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .threadMenu(engine, thread, open: open)
    }
}

/// How much it changed, with Review and Merge, and Discard in the menu. In the panel and on top of the open thread.
struct ThreadReviewBar: View {
    let engine: EngineController
    let thread: SessionSummary
    let review: (String) -> Void
    var finished: () -> Void = {}
    @State private var discarding = false

    /// How the coordinator checked it.
    private var checked: String? { thread.side?.checked }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text("\(thread.side?.state == .stopped ? "Stopped · " : "")\(thread.side?.files.map { "\($0) file\($0 == 1 ? "" : "s") changed" } ?? "Changes not counted") · \(checked == nil ? "Not checked yet" : "Checked by the coordinator")")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                .help(checked == nil ? "The coordinator hasn't said it checked this work" : "What the coordinator says, not a guarantee")
            if let checked {
                Text("“\(checked)”").font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true).help(checked)
            }
            ThreadActions { act in
                Menu {
                    Button("Discard Changes…", role: .destructive) { discarding = true }
                } label: { Image(systemName: "ellipsis") }
                    .menuStyle(.button).buttonStyle(IconButtonStyle(size: 24)).menuIndicator(.hidden).fixedSize()
                    .accessibilityLabel("More")
                    .alert("Discard what “\(thread.title)” changed?", isPresented: $discarding) {
                        Button("Discard", role: .destructive) { finish(act, .discard) }
                        Button("Cancel", role: .cancel) {}
                    } message: { Text("Removes its copy and its branch, with everything it changed. This can't be undone.") }
                // What comes next stands out, on the right: Review until it's checked, then Merge.
                if checked == nil { mergeButton(act); reviewButton } else { reviewButton; mergeButton(act) }
            }
        }
    }

    private var reviewButton: some View {
        Button("Review") { review(thread.ref.id) }.buttonStyle(PillStyle(kind: checked == nil ? .outline : .secondary, compact: true))
            .help("See everything it changed")
    }

    private func mergeButton(_ act: ThreadRunner) -> some View {
        Button("Merge") { finish(act, .merge) }.buttonStyle(PillStyle(kind: checked == nil ? .secondary : .outline, compact: true))
            .help("Bring its changes into \(thread.worktree?.base ?? "the project")")
    }

    private func finish(_ act: ThreadRunner, _ action: FinishParams.Action) {
        // Its conversation goes on in the project's folder, so what's open beside closes.
        act.run { try await engine.finish(thread.ref, action); finished() }
    }
}

/// Runs one button's work at a time, and keeps why it failed.
@MainActor @Observable final class ThreadRunner {
    var busy = false
    var error: String?

    func run(_ work: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        error = nil
        Task { @MainActor in
            do { try await work() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
            busy = false
        }
    }
}

/// A row of buttons, on the right, that waits for what it did and says why it didn't happen.
struct ThreadActions<Buttons: View>: View {
    @ViewBuilder let buttons: (ThreadRunner) -> Buttons
    @State private var runner = ThreadRunner()

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let error = runner.error {
                Text(verbatim: error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 6) {
                Spacer(minLength: 0)
                buttons(runner)
            }
            .disabled(runner.busy)
        }
    }
}

/// A thread in the panel's place: back to Threads, its title, its page, then its conversation. What you write there goes
/// to the thread.
struct ThreadBeside: View {
    let engine: EngineController
    let thread: SessionSummary
    let review: (String) -> Void
    let back: () -> Void

    var body: some View {
        let queued = thread.side?.state == .queued
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button(action: back) {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.left").font(.system(size: 10, weight: .semibold))
                        Text("Threads").font(.system(size: 12))
                    }
                    .foregroundStyle(Color.dsFg2).contentShape(Rectangle())
                }
                .buttonStyle(.plain).help("Back to all the threads")
                Text(thread.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1).padding(.leading, 6)
                Spacer(minLength: 0)
                // A queued one has nothing on its page yet: its brief is here.
                if !queued {
                    ToolbarIcon(symbol: "arrow.up.left.and.arrow.down.right", label: "Open in full", help: "Open this thread as a page") {
                        openConversation(engine, thread.ref.id)
                    }
                }
            }
            .padding(.leading, 12).padding(.trailing, 6)
            .frame(height: Shell.cardBarHeight)
            .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
            if thread.threadGroup == .ready {
                ThreadReviewBar(engine: engine, thread: thread, review: review, finished: back)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
            }
            SubagentConversation(engine: engine, thread: engine.thread(thread.ref), queuedBrief: queued ? thread.side?.brief ?? "" : nil, from: "the coordinator")
                .id(thread.ref.id)
        }
    }
}

/// A thread's changes in the coordinator's place; a comment on a line goes to the thread.
struct ThreadReview: View {
    let engine: EngineController
    let thread: ThreadModel
    let title: String
    var file: String?
    let close: () -> Void

    var body: some View {
        DiffReview(session: thread, title: title, selected: file, commit: nil, close: close)
            .task(id: ObjectIdentifier(thread)) { await thread.open() }
            .sheet(item: Binding(get: { thread.restoring }, set: { thread.restoring = $0 })) { checkpoint in
                RestoreSheet(session: thread, checkpoint: checkpoint)
            }
    }
}

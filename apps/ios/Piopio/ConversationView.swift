import PiopioKit
import PiopioPhoneKit
import SwiftUI

/// A conversation: its transcript, and below it what needs you and the composer.
struct ConversationView: View {
    let ref: ContainerRef
    @Environment(PhoneStore.self) private var store
    @State private var step: StepsItem?
    @State private var showsThreads = false
    @State private var position = ScrollPosition(edge: .bottom)

    var body: some View {
        let summary = store.summary(ref)
        let transcript = store.transcripts[ref.key]
        let place = summary?.place ?? .mac
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                if let transcript {
                    let (layout, fold) = folds.of(transcript)
                    // A turn's work reads in its first line; what folded into it isn't drawn again.
                    ForEach(transcript.items.filter { fold.headOf[$0.id] == nil }) { item in
                        ItemView(item: item, root: summary?.cwd, layout: layout, fold: fold, processes: transcript.state.processes ?? [], open: { step = $0 })
                    }
                    if transcript.items.isEmpty {
                        ContentUnavailableView("What's on your mind?", systemImage: "bubble.left", description: Text("This chat runs \(place == .cloud ? "in your cloud, with your Mac on or off" : "on your Mac")."))
                            .padding(.top, 60)
                    }
                } else { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
            }
            .padding(.horizontal, 18).padding(.vertical, 16)
            .frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        // Opens on its last page and follows an answer as it grows; a short one starts at the top.
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.bottom, for: .sizeChanges)
        .defaultScrollAnchor(.top, for: .alignment)
        .scrollPosition($position)
        // The keyboard (or a decision's tray) takes room from below: if you were at the end, you stay there.
        .onScrollGeometryChange(for: Room.self) { @Sendable g in
            Room(height: g.containerSize.height - g.contentInsets.top - g.contentInsets.bottom, below: g.contentSize.height - g.visibleRect.maxY)
        } action: { old, new in
            if new.height < old.height, old.below < 60 { withAnimation { position.scrollTo(edge: .bottom) } }
        }
        .scrollEdgeEffectStyle(.hard, for: .top)
        .scrollDismissesKeyboard(.interactively)
        .background(Color.page).foregroundStyle(Color.fg)
        .safeAreaInset(edge: .top, spacing: 0) { if !store.reachable(place) { asleep } }
        .safeAreaInset(edge: .bottom, spacing: 0) { Dock(ref: ref, place: place) }
        .navigationTitle(summary?.title ?? "Conversation").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text(summary?.title ?? "").font(.subheadline.weight(.semibold)).lineLimit(1)
                    Text(subtitle(summary)).font(.caption).foregroundStyle(Color.fg2).lineLimit(1)
                }
                .accessibilityElement(children: .combine)
            }
            // A coordinator's threads, in the Mac panel's groups (docs/spec/61 CO-2).
            if let project = store.home.project(coordinatedBy: ref.id) {
                ToolbarItem(placement: .topBarTrailing) {
                    let waiting = project.grouped.waiting
                    Button { showsThreads = true } label: {
                        Text(waiting > 0 ? "Threads \(waiting)" : "Threads")
                    }
                    .accessibilityValue(waiting > 0 ? "\(waiting) waiting on you" : "")
                }
            }
        }
        .sheet(isPresented: $showsThreads) { ThreadsSheet(coordinator: ref) }
        .sheet(item: $step) { head in
            StepsSheet(steps: head, parts: store.transcripts[ref.key].flatMap { folds.of($0).fold.parts[head.id] }, root: summary?.cwd)
        }
        .task { await store.open(ref) }
    }

    /// Each turn folded into its first line, worked out again only when the transcript's items or state change.
    @State private var folds = TurnFolds()

    private var asleep: some View {
        Label(store.mac.words, systemImage: store.mac.symbol)
            .font(.footnote).padding(.horizontal, 18).padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading).background(Color.ground)
            .overlay(alignment: .bottom) { Divider() }
    }

    private func subtitle(_ s: SessionSummary?) -> String {
        guard let s else { return "" }
        let folder = (s.projectPath ?? s.cwd).map { ($0 as NSString).lastPathComponent }
        return [folder ?? (s.agent != nil ? "Agent" : "Chat"), s.place.label].joined(separator: " · ")
    }
}

/// How much of a transcript shows, and how much is left below.
nonisolated private struct Room: Equatable {
    var height: CGFloat
    var below: CGFloat
}

/// What's docked at the bottom: a decision's tray, the queue, and the composer.
private struct Dock: View {
    let ref: ContainerRef
    let place: Place
    @Environment(PhoneStore.self) private var store
    @State private var draft = ""
    @FocusState private var writing: Bool

    var body: some View {
        let waiting = store.decisions(for: ref)
        let state = store.transcripts[ref.key]?.state
        let running = store.live[ref.key] == .running
        VStack(spacing: 8) {
            ForEach(state?.queue ?? []) { q in
                HStack(spacing: 8) {
                    Text(q.note.map { "\($0) · read next" } ?? "Next: \(q.text ?? "a message")").lineLimit(1)
                    Spacer()
                    // A report isn't yours to remove.
                    if q.note == nil { Button("Remove") { Task { await store.removeQueued(q.id, in: ref) } }.foregroundStyle(Color.fg2).frame(minHeight: 44) }
                }
                .font(.footnote).padding(.horizontal, 8)
            }
            VStack(spacing: 0) {
                if !store.reachable(place) {
                    Text("This conversation is on your Mac. You can read it here, and write once the Mac is awake.")
                        .font(.callout).foregroundStyle(Color.fg2).padding(16).frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    if let d = waiting.first {
                        DecisionTray(decision: d, position: waiting.count > 1 ? "1 of \(waiting.count)" : nil).id(d.id + d.hash)
                        Divider()
                    }
                    composer(waiting.first, mode: state?.approvalMode, running: running)
                }
            }
            .background(Color.card, in: .rect(cornerRadius: 22))
            .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(Color.line) }
        }
        .padding(.horizontal, 12).padding(.bottom, 8).padding(.top, 6)
        .frame(maxWidth: 720).frame(maxWidth: .infinity)
        .background(Color.page)
    }

    /// With a decision waiting, what you write is its answer: other words, or a refusal that says what to do instead.
    private func composer(_ decision: Decision?, mode: ApprovalMode?, running: Bool) -> some View {
        let written = decision.flatMap { DecisionCard($0).written }
        let empty = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(alignment: .bottom, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                TextField(prompt(written, running: running), text: $draft, axis: .vertical).lineLimit(1...6).focused($writing).frame(minHeight: 34)
                if let mode, decision == nil { Text(mode.label).font(.footnote).foregroundStyle(Color.fg2).accessibilityLabel("Mode: \(mode.label). Change it on your Mac.") }
            }
            if running, empty {
                round("stop.fill", "Stop", filled: true) { Task { await store.stopRun(ref) } }
            } else if running {
                Menu {
                    Button("Send After This Turn", systemImage: "text.append") { send(decision, written) }
                    Button("Steer Now", systemImage: "arrow.turn.up.right") { send(decision, written, steer: true) }
                } label: { mark("arrow.up", filled: true) } primaryAction: { send(decision, written) }
                .accessibilityLabel("Send after this turn")
            } else {
                round("arrow.up", "Send", filled: !empty) { send(decision, written) }.disabled(empty)
            }
        }
        .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 8)
    }

    private func prompt(_ written: DecisionAnswer?, running: Bool) -> String {
        if let written { return written.role == .deny ? "Or tell it what to do instead…" : "Or write your own answer…" }
        return running ? "Add to this run…" : "Message"
    }

    private func send(_ decision: Decision?, _ written: DecisionAnswer?, steer: Bool = false) {
        let text = draft
        draft = ""
        writing = false
        Task {
            let sent = if let decision, let written { await store.answer(decision, written, note: text) } else { await store.send(text, to: ref, steer: steer) }
            // What didn't go comes back, unless you've started something else.
            if !sent, draft.isEmpty { draft = text }
        }
    }

    private func round(_ symbol: String, _ label: String, filled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { mark(symbol, filled: filled) }.accessibilityLabel(label)
    }

    private func mark(_ symbol: String, filled: Bool) -> some View {
        Image(systemName: symbol).font(.callout.weight(.semibold))
            .foregroundStyle(filled ? Color.inverse : .fg2).frame(width: 34, height: 34)
            .background(filled ? AnyShapeStyle(Color.fg) : AnyShapeStyle(Color.chip), in: .circle)
            .padding(5).contentShape(.rect).padding(-5)
    }
}

/// A conversation's turns folded into their first lines and where each plan shows, kept while the transcript's items
/// and state stay the same (text streaming in, the keyboard or a scroll draw the view again without changing them).
final class TurnFolds {
    private var key: String?
    private var value = (layout: ToolWords.StepsLayout(), fold: TurnFold())

    func of(_ transcript: Transcript) -> (layout: ToolWords.StepsLayout, fold: TurnFold) {
        let key = "\(transcript.ref.key)#\(transcript.structure)"
        guard key != self.key else { return value }
        self.key = key
        let running = transcript.state.status == .running || transcript.state.status == .waitingApproval
        value = (ToolWords.stepsLayout(in: transcript.items, activeTodos: transcript.state.todos ?? []), TurnFold.of(transcript.items, running: running))
        return value
    }
}

/// A coordinator's threads (docs/spec/61 CO-2): what needs you, what's ready to review, what works and what's done.
/// Each opens as its conversation, where you can read it, write to it and answer it; merging stays on the Mac.
struct ThreadsSheet: View {
    let coordinator: ContainerRef
    @Environment(PhoneStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let threads = store.home.project(coordinatedBy: coordinator.id)?.grouped ?? CoordinatorThreads(threads: [])
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 6) {
                    if threads.isEmpty {
                        ContentUnavailableView("No threads yet", systemImage: "point.3.connected.trianglepath.dotted", description: Text("Ask the coordinator for something and the thread that does it shows here."))
                            .padding(.top, 40)
                    }
                    if threads.waiting > 0 {
                        group(.needsYou) {
                            ForEach(threads[.needsYou]) { ThreadRow(thread: $0, note: $0.side?.state == .failed ? "Failed" : $0.side?.state == .stopped ? "Stopped" : "Asks") }
                            ForEach(threads.proposals) { p in Row(title: p.title, subtitle: "Start or dismiss it on your Mac") { NeedsYouDot().frame(width: 28) }.allowsHitTesting(false) }
                        }
                    }
                    if !threads[.ready].isEmpty {
                        group(.ready) { ForEach(threads[.ready]) { ThreadRow(thread: $0, note: $0.side?.files.map { "\($0) file\($0 == 1 ? "" : "s")" } ?? "Not counted") } }
                        Text("Review and merge on your Mac.").font(.footnote).foregroundStyle(Color.fg2).padding(.horizontal, 4)
                    }
                    if !threads[.working].isEmpty {
                        group(.working) { ForEach(threads[.working]) { ThreadRow(thread: $0, note: $0.side?.state == .queued ? "Queued" : nil) } }
                    }
                    if !threads[.done].isEmpty {
                        group(.done) { ForEach(threads[.done]) { ThreadRow(thread: $0, note: $0.worktree?.finished.map { $0 == .merged ? "Merged" : "Discarded" }) } }
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            .background(Color.ground).foregroundStyle(Color.fg)
            .navigationTitle("Threads").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(for: Route.self) { route in
                if case .conversation(let ref) = route { ConversationView(ref: ref) }
            }
        }
    }

    private func group(_ g: ThreadGroup, @ViewBuilder rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(g.rawValue).font(.subheadline.weight(.semibold)).foregroundStyle(Color.fg2).padding(.horizontal, 4).padding(.top, 14)
                .accessibilityAddTraits(.isHeader)
            RowCard { rows() }
        }
    }
}

/// A thread in the sheet: its mark, its title and what its group needs said.
private struct ThreadRow: View {
    let thread: SessionSummary
    var note: String?

    var body: some View {
        NavigationLink(value: Route.conversation(thread.ref)) {
            Row(title: thread.title, subtitle: thread.side?.state == .working ? thread.side?.line : nil, trailing: note) {
                Group {
                    switch thread.threadGroup {
                    case .needsYou?: NeedsYouDot()
                    case .working? where thread.side?.state == .working: RunningRing()
                    case .ready?: Image(systemName: "arrow.triangle.branch").font(.subheadline).foregroundStyle(Color.fg2)
                    case .done? where thread.worktree?.finished == .discarded: Image(systemName: "minus.circle").font(.subheadline).foregroundStyle(Color.fg2)
                    case .done?: Image(systemName: "checkmark.circle").font(.subheadline).foregroundStyle(Color.added)
                    default: Image(systemName: "clock").font(.subheadline).foregroundStyle(Color.fg2)
                    }
                }
                .frame(width: 28)
            }
        }
    }
}

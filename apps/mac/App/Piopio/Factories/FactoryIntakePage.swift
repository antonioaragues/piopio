import PiopioKit
import PiopioTranscript
import SwiftUI

/// Intake (docs/spec/56 §5.2, SF24): what may come into the line. In order: a box that adds to the queue and when GitHub
/// was last read; the issues from outside that wait for your Accept; what matched before the source was on; the queue;
/// the jobs whose issue changed since; and what was left out, with why and Undo.
struct FactoryIntakeView: View {
    let engine: EngineController
    let detail: FactoriesGetResult
    @Binding var tab: FactoryTab
    @Binding var item: SidebarItem
    @State private var intake: FactoryIntake?
    @State private var loaded = false
    @State private var looking = false
    @State private var busy: Set<String> = []
    @State private var error: String?
    @State private var requeuing: FactoryJob?
    @State private var reading: FactoryReading?
    /// Lists longer than `fold` rows, opened.
    @State private var open: Set<String> = []
    private static let fold = 8

    private var factory: Factory { detail.factory }
    private var label: String? { factory.sources?.github?.label }
    private var outsiders: [FactoryJob] { detail.jobs.filter { $0.status == .waitingAccept } }
    private var changed: [FactoryJob] { detail.jobs.filter { $0.itemChanged != nil && !FactoryWords.finished($0) } }
    /// Issues there's still something to do with: one closed on GitHub has nothing to take.
    private var entries: [FactoryIntakeEntry] { (intake?.entries ?? []).filter { $0.closed != true } }
    private var backlog: [FactoryIntakeEntry] { entries.filter { $0.state == .backlog } }
    private var leftOut: [FactoryIntakeEntry] { entries.filter { [.skipped, .declined, .asked].contains($0.state) }.sorted { $0.updatedAt > $1.updatedAt } }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            FactoryTitleRow(factory: factory, tab: $tab) { EmptyView() }
            if factory.state == .draft {
                Text("It's a draft: it takes nothing and reads no issues until you activate it from Setup.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    FactoryQueueField(engine: engine, factory: factory, error: $error)
                    source
                }
                if let error { Text(error).font(.system(size: 12.5)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
                if !outsiders.isEmpty { accept }
                queue
                if !changed.isEmpty { changedSection }
                if !backlog.isEmpty { backlogSection }
                if !leftOut.isEmpty { leftOutSection }
            }
        }
        .task(id: engine.factoriesGeneration) { await load() }
        .sheet(item: $reading) { r in FactoryReadSheet(title: r.title, text: r.text) }
        .factoryRequeue($requeuing) { job in act("job:\(job.id)") { try await engine.requeueFactoryJob(job.id, cancel: true) } }
    }

    // MARK: The source

    @ViewBuilder private var source: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if let label {
                if factory.state == .stopped {
                    note("GitHub issues labeled \(label) · not read while the line is stopped")
                } else if let error = intake?.error {
                    Text("GitHub couldn't be read\(intake?.lookedAt.map { " at \(FactoryWords.time($0))" } ?? ""). \(error)")
                        .font(.system(size: 12.5)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
                } else if let at = intake?.lookedAt {
                    note("GitHub issues labeled \(label) · \(entries.count) open · read at \(FactoryWords.time(at))")
                } else {
                    note(loaded ? "GitHub issues labeled \(label) · not read yet" : "GitHub issues labeled \(label)")
                }
                Spacer()
                if factory.state == .active {
                    if looking { ProgressView().controlSize(.mini) } else {
                        Button("Look Again") { look() }.buttonStyle(.link).font(.system(size: 12.5))
                    }
                }
            } else {
                note("Only what you add comes in.")
                Button("Take GitHub Issues…") { tab = .setup }.buttonStyle(.link).font(.system(size: 12.5))
                Spacer()
            }
        }
    }

    private func note(_ text: String) -> some View { Text(text).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3) }

    // MARK: Accept (SF5)

    private var accept: some View {
        VStack(alignment: .leading, spacing: 10) {
            FactorySectionHead(title: "Waits for you to accept", note: "no model has read \(outsiders.count == 1 ? "it" : "them")")
            ForEach(outsiders) { job in
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        StatusDot(status: .waiting)
                        FactoryIssueTitle(number: job.item.issue?.number, title: job.item.title, size: 14, weight: .semibold)
                        Spacer(minLength: 8)
                        Text(FactoryWords.time(job.item.addedAt)).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                    }
                    Text("\(job.item.issue?.author ?? "Someone") isn't one of the repository's people. What they wrote:").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                    // Shown as plain text: nothing in it is drawn, followed or run.
                    Text(verbatim: job.item.body.isEmpty ? "(No text.)" : job.item.body)
                        .font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    HStack(spacing: 8) {
                        if job.item.body.count > 600 || job.item.body.split(separator: "\n", omittingEmptySubsequences: false).count > 8 { Button("Read All") { reading = FactoryReading(title: job.item.title, text: job.item.body) }.buttonStyle(.link).font(.system(size: 12.5)) }
                        if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Link("Open on GitHub", destination: url).font(.system(size: 12.5)) }
                        Spacer()
                        Button("Decline") { act("job:\(job.id)") { try await engine.answerFactoryGate(job: job, answer: "decline") } }.buttonStyle(PillStyle()).help("It isn't taken again; Undo is under Left out")
                        Button("Accept") { act("job:\(job.id)") { try await engine.answerFactoryGate(job: job, answer: "accept") } }.buttonStyle(PillStyle(kind: .primary)).help("A model reads it now, as text from outside")
                    }
                    .disabled(busy.contains("job:\(job.id)"))
                }
                .padding(18)
                .settingsRows()
                .factoryAttention(job.id, while: true)
            }
        }
    }

    // MARK: The queue

    private var queue: some View {
        VStack(alignment: .leading, spacing: 8) {
            FactorySectionHead(title: "Queue", note: detail.queue.isEmpty ? "" : "\(detail.queue.count) · in the order they start")
            if detail.queue.isEmpty {
                Text("Nothing waits to start.").font(.system(size: 13)).foregroundStyle(Color.dsFg3)
            } else {
                rows(detail.queue, key: "queue", id: \.id) { i, entry in
                    row(busyKey: "item:\(entry.id)", number: entry.issue?.number, title: entry.title, note: FactoryWords.queued(entry), url: entry.issue?.url) {
                        if i > 0 { Button("Move Up") { act("item:\(entry.id)") { try await engine.moveFactoryItem(factory: factory.id, item: entry.id, to: i - 1) } } }
                        Button("Remove") { act("item:\(entry.id)") { try await engine.removeFactoryItem(factory: factory.id, item: entry.id) } }
                            .help(entry.issue == nil ? "Take it out of the queue" : "It isn't taken again; Undo is under Left out")
                    }
                    .contextMenu {
                        if i > 0 { Button("Move to the Top") { act("item:\(entry.id)") { try await engine.moveFactoryItem(factory: factory.id, item: entry.id, to: 0) } } }
                        if i < detail.queue.count - 1 { Button("Move to the Bottom") { act("item:\(entry.id)") { try await engine.moveFactoryItem(factory: factory.id, item: entry.id, to: detail.queue.count - 1) } } }
                    }
                }
            }
        }
    }

    // MARK: Changed since (SF5, SF22)

    private var changedSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            FactorySectionHead(title: "Changed since their job started", note: "the job works from its copy")
            rows(changed, key: "changed", id: \.id) { _, job in
                row(busyKey: "job:\(job.id)", number: job.item.issue?.number, title: job.item.title,
                    note: "Changed on GitHub \(job.itemChanged.map(FactoryWords.time) ?? "") · copy from \(FactoryWords.time(job.createdAt))", url: job.item.issue?.url, tap: { item = .factoryJob(job.id) }) {
                    Button("Re-queue…") { requeuing = job }.help("Cancel this job and start a fresh one from the issue as it is now")
                }
            }
        }
    }

    // MARK: Backlog (SF19)

    private var backlogSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            FactorySectionHead(title: "Matched before it was on", note: "they start only when you pick them")
            rows(backlog, key: "backlog", id: \.number) { _, e in
                row(busyKey: "issue:\(e.number)", number: e.number, title: e.title, note: "By \(e.author)\(e.trusted ? "" : ", an outsider: waits for your Accept")", url: e.url) {
                    Button("Take It") { pick(e) }.help(e.trusted ? "Put it in the queue" : "Read it, then accept or decline it")
                }
            }
        }
    }

    // MARK: Left out (SF6)

    private var leftOutSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            FactorySectionHead(title: "Left out", note: "still open on GitHub")
            rows(leftOut, key: "left", id: \.number) { _, e in
                row(busyKey: "issue:\(e.number)", number: e.number, title: e.title, note: FactoryWords.leftOut(e), url: e.url) {
                    if e.state == .asked {
                        Button("Take It Now") { pick(e) }.help("Start without waiting for an answer on the issue")
                    } else {
                        Button("Undo") { pick(e) }.help(e.state == .skipped ? "Take it anyway" : "Take it again")
                    }
                }
            }
        }
    }

    // MARK: Rows

    /// A boxed list, folded after `fold` rows.
    private func rows<T, ID: Hashable>(_ all: [T], key: String, id: KeyPath<T, ID>, @ViewBuilder row: @escaping (Int, T) -> some View) -> some View {
        let shown = open.contains(key) || all.count <= Self.fold + 1 ? all : Array(all.prefix(Self.fold))
        return VStack(spacing: 0) {
            ForEach(shown.indices.map { IndexedRow(id: shown[$0][keyPath: id], i: $0) }) { at in
                let i = at.i
                row(i, shown[i])
                if i < shown.count - 1 || shown.count < all.count { Divider().padding(.leading, 14) }
            }
            if shown.count < all.count {
                Button("Show all \(all.count)") { open.insert(key) }.buttonStyle(.link).font(.system(size: 12.5)).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 9)
            }
        }
        .settingsRows()
    }

    private func row(busyKey: String, number: Int?, title: String, note: String, url: String?, tap: (() -> Void)? = nil, @ViewBuilder actions: () -> some View) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                FactoryIssueTitle(number: number, title: title)
                Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1).help(note)
            }
            .contentShape(Rectangle())
            .onTapGesture { tap?() }
            Spacer(minLength: 8)
            // Grey: blue is for what needs you and for links.
            HStack(spacing: 14) { actions() }
                .buttonStyle(.plain).foregroundStyle(Color.dsFg2).font(.system(size: 12.5)).fixedSize()
                .disabled(busy.contains(busyKey))
            if let url = url.flatMap(FactoryWords.link) {
                Link(destination: url) { Image(systemName: "arrow.up.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3) }.help("Open on GitHub").accessibilityLabel("Open on GitHub")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    // MARK: Actions

    private func load() async {
        if factory.state != .draft, label != nil {
            do { intake = try await engine.factoryIntake(factory.id) } catch { self.error = error.localizedDescription }
        } else {
            intake = nil
        }
        loaded = true
    }

    private func look() {
        looking = true
        Task {
            defer { looking = false }
            do { intake = try await engine.factoryIntake(factory.id, look: true) } catch { self.error = error.localizedDescription }
        }
    }

    private func pick(_ e: FactoryIntakeEntry) {
        act("issue:\(e.number)") { try await engine.pickFactoryIssue(factory.id, number: e.number) }
    }

    private func act(_ key: String, _ work: @escaping () async throws -> Void) {
        busy.insert(key)
        Task {
            defer { busy.remove(key) }
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
        }
    }
}

private struct IndexedRow<ID: Hashable>: Identifiable {
    let id: ID
    let i: Int
}

/// "#412 Export crashes…", the number in grey; only the title for what you typed.
struct FactoryIssueTitle: View {
    let number: Int?
    let title: String
    var size: CGFloat = 13
    var weight: Font.Weight = .regular

    var body: some View {
        HStack(spacing: 6) {
            if let number { Text(verbatim: "#\(number)").font(.system(size: size - 0.5)).monospacedDigit().foregroundStyle(Color.dsFg3) }
            Text(verbatim: title).font(.system(size: size, weight: weight)).foregroundStyle(Color.dsFg).lineLimit(1)
        }
    }
}

/// The box that adds to the queue (SF4 b), on Line and Intake: a change in your words, or a phase of a spec.
struct FactoryQueueField: View {
    let engine: EngineController
    let factory: Factory
    @Binding var error: String?
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        TextField("", text: $text, prompt: Text("Add to the queue: describe a change, or name a spec phase (“56 FA-0b”)…").foregroundStyle(Color.dsFg3))
            .textFieldStyle(.plain)
            .font(.system(size: 13.5))
            .focused($focused)
            .padding(.horizontal, 14).frame(height: 40)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(focused ? Color.dsFg3 : Color.dsLine, lineWidth: focused ? 1 : 0.5))
            .onSubmit(add)
    }

    /// "56 FA-0b" names a phase of docs/spec/56-*.md, when the project has that file (SF4's spec items).
    private func specItem(_ text: String) -> FactoriesItemsAddParams.Spec? {
        guard let m = text.firstMatch(of: /^\s*(\d{2})\s+([A-Z]{2,}-\w+)\s*$/),
              let project = engine.projects.first(where: { $0.id == factory.project }) else { return nil }
        let dir = URL(fileURLWithPath: project.path).appendingPathComponent("docs/spec")
        guard let file = (try? FileManager.default.contentsOfDirectory(atPath: dir.path))?.first(where: { $0.hasPrefix("\(m.1)-") && $0.hasSuffix(".md") && !$0.contains("review") }) else { return nil }
        return .init(file: "docs/spec/\(file)", phase: String(m.2))
    }

    private func add() {
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return }
        let spec = specItem(typed)
        text = ""
        Task {
            do {
                try await engine.addFactoryItem(factory: factory.id, title: spec == nil ? typed : "Spec \(typed)", spec: spec)
                error = nil
            } catch {
                self.error = error.localizedDescription
                text = typed
            }
        }
    }
}

extension View {
    /// Asks before Re-queue cancels a job that's still going (SF22).
    func factoryRequeue(_ job: Binding<FactoryJob?>, go: @escaping (FactoryJob) -> Void) -> some View {
        confirmationDialog("Start again from the issue as it is now?", isPresented: Binding { job.wrappedValue != nil } set: { if !$0 { job.wrappedValue = nil } }, presenting: job.wrappedValue) { j in
            Button("Cancel the Job and Re-queue", role: .destructive) { go(j) }
        } message: { j in
            Text("This job is cancelled, its brief, evidence and changes kept\(j.pr.map { "; pull request #\($0.number) stays open on GitHub" } ?? ""). A fresh one goes first in the queue, on a new branch, and spends again.")
        }
    }
}

import PiopioKit
import PiopioTranscript
import SwiftUI

/// Intake (docs/spec/56 §5.2, SF24): what may come into the line. In order: a box that adds to the queue and when GitHub
/// was last read; the issues from outside that wait for your Accept; what matched before the source was on; the queue;
/// the jobs whose issue changed since; and what was left out, with why and Undo.
struct FactoryIntakeView: View {
    let engine: EngineController
    let detail: FactoriesGetResult
    @Binding var item: SidebarItem
    var onOpenSettings: (() -> Void)? = nil
    /// What was seen in each place it reads: GitHub, then its trackers.
    @State private var intakes: [FactoryIntake] = []
    /// The job whose Decline waits for your OK.
    @State private var declining: FactoryJob?
    /// Why an issue in its tracker couldn't be changed (SF34).
    @State private var unwritten: String?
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
    private var entries: [FactoryIntakeEntry] { intakes.flatMap(\.entries).filter { $0.closed != true } }
    private var trackers: [FactoryTracker] { FactoryIssues.trackers.filter { factory.source($0) != nil } }
    private func intake(_ t: FactoryTracker) -> FactoryIntake? { intakes.first { $0.tracker == t } }
    private var takesIssues: Bool { label != nil || !trackers.isEmpty }
    private var backlog: [FactoryIntakeEntry] { entries.filter { $0.state == .backlog } }
    private var leftOut: [FactoryIntakeEntry] { entries.filter { [.skipped, .declined, .asked].contains($0.state) }.sorted { $0.updatedAt > $1.updatedAt } }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            if factory.state == .draft {
                Text("It's a draft: it takes nothing and reads no issues until you activate it from Setup.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    FactoryQueueField(engine: engine, factory: factory, error: $error)
                    scheduleLine
                    automationsLine
                    source
                    ForEach(trackers, id: \.self) { t in if let s = factory.source(t) { trackerSource(t, s) } }
                }
                ForEach(trackers, id: \.self) { trackerStrip($0) }
                unwrittenStrip
                if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
                if !outsiders.isEmpty { accept }
                queue
                if !changed.isEmpty { changedSection }
                if !backlog.isEmpty { backlogSection }
                if !leftOut.isEmpty { leftOutSection }
            }
        }
        .task(id: engine.factoriesGeneration) { await load() }
        .confirmsDecline($declining) { j in act("job:\(j.id)") { try await engine.answerFactoryGate(job: j, answer: "decline") } }
        .task { if engine.automations.isEmpty { await engine.loadAutomations() } }
        .onChange(of: signingIn?.finished) { _, finished in
            guard finished == true, signingIn?.error == nil else { return }
            Task {
                await engine.loadConnectors()
                await engine.cancelConnectorLogin()
                look()
            }
        }
        .sheet(item: $reading) { r in FactoryReadSheet(title: r.title, text: r.text) }
        .factoryRequeue($requeuing) { job in act("job:\(job.id)") { try await engine.requeueFactoryJob(job.id, cancel: true) } }
    }

    // MARK: The source

    @ViewBuilder private var source: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if let label {
                if factory.state == .stopped {
                    note("GitHub issues labeled \(label) · not read while the line is stopped")
                } else if let error = github?.error {
                    Text("GitHub couldn't be read\(github?.lookedAt.map { " at \(FactoryWords.time($0))" } ?? ""). \(error)")
                        .font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
                } else if let at = github?.lookedAt {
                    note("GitHub issues labeled \(label) · \(open(github)) open · read at \(FactoryWords.time(at))")
                } else {
                    note(loaded ? "GitHub issues labeled \(label) · not read yet" : "GitHub issues labeled \(label)")
                }
                Spacer()
                if factory.state == .active { lookAgain }
            } else if !takesIssues {
                if factory.sources?.schedule == nil, factory.sources?.automations == nil { note("Only what you add comes in.") }
                if let onOpenSettings {
                    Button("Take GitHub Issues…", action: onOpenSettings).buttonStyle(.link).font(.system(size: 12))
                }
                Spacer()
            }
        }
    }

    /// When its scheduled work comes next, and the last time it was skipped (SF46).
    @ViewBuilder private var scheduleLine: some View {
        if let s = factory.sources?.schedule {
            let what = "“\(s.what)” \(FactorySchedules.words(FactorySchedule(s)))"
            note(factory.state == .stopped ? "\(what) · not while the line is stopped" : "\(what) · \(FactorySchedules.next(s.next))\(s.skipped.map { " · skipped \(FactoryWords.time($0)): the one before was still under way" } ?? "")")
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// Whose findings come in (SF48).
    @ViewBuilder private var automationsLine: some View {
        if let chosen = factory.sources?.automations {
            let names = FactoryAutomations.names(chosen, in: engine.automations)
            if !names.isEmpty { note("What \(names.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))) find\(names.count == 1 ? "s" : "")\(factory.state == .stopped ? " · when the line goes on" : "")") }
        }
    }

    private var github: FactoryIntake? { intakes.first { $0.tracker == nil } }
    private func open(_ i: FactoryIntake?) -> Int { (i?.entries ?? []).count { $0.closed != true } }

    @ViewBuilder private var lookAgain: some View {
        if looking { ProgressView().controlSize(.mini) } else {
            Button("Look Again") { look() }.buttonStyle(.link).font(.system(size: 12))
        }
    }

    /// What a tracker was asked for and when; that it couldn't be read has its own strip.
    private func trackerSource(_ t: FactoryTracker, _ source: FactoryTrackerSource) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            let what = "\(FactoryIssues.place(t)) issues in \(source.filter)"
            let i = intake(t)
            if factory.state == .stopped {
                note("\(what) · not read while the line is stopped")
            } else if let i, i.error == nil, let at = i.lookedAt {
                note("\(what) · \(open(i)) open · read at \(FactoryWords.time(at))")
            } else {
                note(what)
            }
            Spacer()
            if factory.state == .active, label == nil, t == trackers.first { lookAgain }
        }
    }

    private var signingIn: ConnectorLogin? { FactoryIssues.trackers.lazy.compactMap { signIn($0) }.first }
    private func signIn(_ t: FactoryTracker) -> ConnectorLogin? { engine.connectorLogin.flatMap { $0.connector.id == FactoryIssues.connector(t) ? $0 : nil } }

    @ViewBuilder private func trackerStrip(_ t: FactoryTracker) -> some View {
        if factory.state == .active, let i = intake(t), let why = i.error {
            let title = "\(FactoryIssues.place(t)) couldn't be read\(i.lookedAt.map { " at \(FactoryWords.time($0))" } ?? "")"
            if i.signIn == true {
                let login = signIn(t)
                let waiting = login?.finished == false
                FactoryStrip(symbol: "exclamationmark.triangle", title: title, note: waiting ? "Finish signing in in your browser." : "Your sign-in ended. Jobs under way go on.", error: login?.error) {
                    Button(waiting ? "Cancel" : "Sign In Again") {
                        Task {
                            await engine.cancelConnectorLogin()
                            guard !waiting else { return }
                            if engine.connectors.isEmpty { await engine.loadConnectors() }
                            if let c = engine.connectors.first(where: { $0.id == FactoryIssues.connector(t) }) { await engine.connect(c, inline: true) }
                        }
                    }
                    .buttonStyle(PillStyle(kind: waiting ? .outline : .primary))
                }
            } else {
                FactoryStrip(symbol: "exclamationmark.triangle", title: title, note: "\(why) Jobs under way go on.", busy: looking) {
                    Button("Look Again") { look() }.buttonStyle(PillStyle(kind: .outline))
                }
            }
        }
    }

    /// A change to an issue that couldn't be made (SF34); what can't be read says so itself.
    @ViewBuilder private var unwrittenStrip: some View {
        if let unwritten, factory.state != .active || !trackers.contains(where: { intake($0)?.error != nil }) {
            FactoryStrip(symbol: "exclamationmark.triangle", title: "An issue couldn't be changed\(trackers.count == 1 ? " \(FactoryIssues.at(trackers[0]))" : "")", note: "\(unwritten) It's tried again by itself.") { EmptyView() }
        }
    }

    private func note(_ text: String) -> some View { Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg3) }

    // MARK: Accept (SF5)

    private var accept: some View {
        VStack(alignment: .leading, spacing: 10) {
            FactorySectionHead(title: "Waits for you to accept", note: outsiders.contains { $0.item.automation != nil } ? "nothing starts until then" : "no model has read \(outsiders.count == 1 ? "it" : "them")")
            ForEach(outsiders) { job in
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        StatusDot(status: .waiting)
                        FactoryIssueTitle(name: job.item.issue?.name, title: job.item.title, size: 14, weight: .semibold)
                        Spacer(minLength: 8)
                        Text(FactoryWords.time(job.item.addedAt)).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    }
                    Text(job.item.automation.map(FactoryAutomations.found) ?? "\(Self.outsider(job.item.issue)) What they wrote:").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    // Shown as plain text: nothing in it is drawn, followed or run.
                    Text(verbatim: job.item.body.isEmpty ? "(No text.)" : job.item.body)
                        .font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    HStack(spacing: 8) {
                        if job.item.body.count > 600 || job.item.body.split(separator: "\n", omittingEmptySubsequences: false).count > 8 { Button("Read All") { reading = FactoryReading(title: job.item.title, text: job.item.body) }.buttonStyle(.link).font(.system(size: 12)) }
                        if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Link(FactoryIssues.open(job.item.issue?.tracker), destination: url).font(.system(size: 12)) }
                        if let run = job.item.automation { Button("Open the Run") { item = engine.runPage(run) }.buttonStyle(.link).font(.system(size: 12)) }
                        Spacer()
                        Button("Decline…") { declining = job }.buttonStyle(PillStyle()).help(job.item.automation == nil ? "It isn't taken again; Undo is under Left out" : "It goes to History")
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
                    row(busyKey: "item:\(entry.id)", issue: entry.issue?.name, title: entry.title, note: FactoryWords.queued(entry) + (i == 0 && (entry.issue?.priority == 1 || entry.automation != nil) ? " · first in the queue" : ""), url: entry.issue?.url, tracker: entry.issue?.tracker) {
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
                row(busyKey: "job:\(job.id)", issue: job.item.issue?.name, title: job.item.title,
                    note: "Changed \(FactoryIssues.at(job.item.issue?.tracker)) \(job.itemChanged.map(FactoryWords.time) ?? "") · copy from \(FactoryWords.time(job.createdAt))", url: job.item.issue?.url, tracker: job.item.issue?.tracker, tap: { item = .factoryJob(job.id) }) {
                    Button("Re-queue…") { requeuing = job }.help("Cancel this job and start a fresh one from the issue as it is now")
                }
            }
        }
    }

    // MARK: Backlog (SF19)

    private var backlogSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            FactorySectionHead(title: "Matched before it was on", note: "they start only when you pick them")
            rows(backlog, key: "backlog", id: \.ref) { _, e in
                row(busyKey: "issue:\(e.ref)", issue: e.name, title: e.title, note: "\(e.tracker.map { "\(FactoryIssues.place($0)) · by" } ?? "By") \(e.author)\(e.trusted ? "" : ", an outsider: waits for your Accept")", url: e.url, tracker: e.tracker) {
                    Button("Take It") { pick(e) }.help(e.trusted ? "Put it in the queue" : "Read it, then accept or decline it")
                }
            }
        }
    }

    // MARK: Left out (SF6)

    private var leftOutSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            FactorySectionHead(title: "Left out", note: leftOut.contains { $0.tracker != nil } ? "still open" : "still open on GitHub")
            rows(leftOut, key: "left", id: \.ref) { _, e in
                row(busyKey: "issue:\(e.ref)", issue: e.name, title: e.title, note: FactoryWords.leftOut(e), url: e.url, tracker: e.tracker) {
                    if e.state == .asked {
                        Button("Take It Now") { pick(e) }.help("Start without waiting for an answer on the issue")
                    } else {
                        Button(e.state == .skipped ? "Take It Anyway" : "Undo") { pick(e) }.help(e.state == .skipped ? "Put it in the queue, whatever the reason" : "Take it again")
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
                Button("Show all \(all.count)") { open.insert(key) }.buttonStyle(.link).font(.system(size: 12)).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 9)
            }
        }
        .settingsRows()
    }

    private func row(busyKey: String, issue: String?, title: String, note: String, url: String?, tracker: FactoryTracker? = nil, tap: (() -> Void)? = nil, @ViewBuilder actions: () -> some View) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                FactoryIssueTitle(name: issue, title: title)
                Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1).help(note)
            }
            .contentShape(Rectangle())
            .onTapGesture { tap?() }
            Spacer(minLength: 8)
            // Grey: blue is for what needs you and for links.
            HStack(spacing: 14) { actions() }
                .buttonStyle(.plain).foregroundStyle(Color.dsFg2).font(.system(size: 12)).fixedSize()
                .disabled(busy.contains(busyKey))
            if let url = url.flatMap(FactoryWords.link) {
                Link(destination: url) { Image(systemName: "arrow.up.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3) }.help(FactoryIssues.open(tracker)).accessibilityLabel(FactoryIssues.open(tracker))
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    // MARK: Actions

    private func load() async {
        if factory.state != .draft, takesIssues {
            do { show(try await engine.factoryIntake(factory.id)) } catch { self.error = error.localizedDescription }
        } else {
            intakes = []
            unwritten = nil
        }
        loaded = true
    }

    private func look() {
        looking = true
        Task {
            defer { looking = false }
            do { show(try await engine.factoryIntake(factory.id, look: true)) } catch { self.error = error.localizedDescription }
        }
    }

    private func show(_ r: FactoriesIntakeResult) {
        intakes = (r.intake.map { [$0] } ?? []) + (r.trackers ?? [])
        unwritten = r.unwritten
    }

    /// Who wrote it, and why it waits: "Gil isn't a member of your workspace."
    private static func outsider(_ i: FactoryItem.Issue?) -> String {
        let who = i?.author ?? "Someone"
        return "\(who.prefix(1).uppercased())\(who.dropFirst()) isn't \(i?.tracker == nil ? "one of the repository's people" : i?.tracker == .jira ? "one of your Jira site's people" : "a member of your workspace")."
    }

    private func pick(_ e: FactoryIntakeEntry) {
        act("issue:\(e.ref)") { try await engine.pickFactoryIssue(factory.id, e) }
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

/// "#412 Export crashes…" or "ENG-123 …", its name in grey; only the title for what you typed.
struct FactoryIssueTitle: View {
    let name: String?
    let title: String
    var size: CGFloat = 13
    var weight: Font.Weight = .regular

    var body: some View {
        HStack(spacing: 6) {
            if let name { Text(verbatim: name).font(.system(size: size)).monospacedDigit().foregroundStyle(Color.dsFg3) }
            Text(verbatim: title).font(.system(size: size, weight: weight)).foregroundStyle(Color.dsFg).lineLimit(1)
        }
    }
}

/// The box that adds to the queue (SF4 b): a change in your words, an issue link, or a phase of a spec.
struct FactoryQueueField: View {
    let engine: EngineController
    let factory: Factory
    @Binding var error: String?
    var placeholder = "Add a change, or paste an issue link…"
    @State private var text = ""
    @FocusState private var focused: Bool

    private var canSend: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        HStack(spacing: 8) {
            TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(Color.dsFg3))
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .focused($focused)
                .onSubmit(add)
            Button(action: add) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(canSend ? Color.dsInvFg : Color.dsFg3)
                    .frame(width: 26, height: 26)
                    .background(canSend ? Color.dsInv : Color.dsTrack, in: Circle())
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .accessibilityLabel("Add to queue")
        }
        .padding(.leading, 14).padding(.trailing, 7).frame(height: 40)
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(focused ? Color.dsFg3 : Color.dsLine, lineWidth: focused ? 1 : 0.5))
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

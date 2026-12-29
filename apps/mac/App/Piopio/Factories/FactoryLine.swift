import PiopioKit
import PiopioTranscript
import SwiftUI

/// Line (docs/spec/56 §5.2, `D-Line`): Needs you, with the count against SF27's limit (a brief opens in place; any
/// other gate is a row that opens the job), then Working with its time, turns and dollars, then the Queue in the order
/// jobs will start, and a box that adds to it.
struct FactoryLineView: View {
    let engine: EngineController
    let detail: FactoriesGetResult
    @Binding var tab: FactoryTab
    @Binding var item: SidebarItem
    /// The briefs waiting for you, read from each job's job.md.
    @State private var briefs: [String: FactoryBrief] = [:]
    @State private var editing: FactoryJob?
    /// A note (SF45) you read, edit or send back, with its text.
    @State private var note: OpenNote?
    @State private var busy: Set<String> = []
    @State private var error: String?
    /// The file a lesson you saved went into.
    @State private var kept: String?

    private struct OpenNote: Identifiable {
        enum What { case read, edit, sendBack }
        let job: FactoryJob
        let what: What
        let text: String
        var id: String { "\(job.id) \(what)" }
    }

    private var factory: Factory { detail.factory }
    /// Briefs first (they're answered in place), then the other gates, oldest first.
    private var waiting: [FactoryJob] {
        detail.jobs.filter { $0.status == .waitingYou || $0.status == .waitingAccept }.sorted { ($0.gate?.kind == .brief ? 0 : 1, $0.gate?.at ?? "") < ($1.gate?.kind == .brief ? 0 : 1, $1.gate?.at ?? "") }
    }
    private var working: [FactoryJob] { detail.jobs.filter { $0.status == .working && !inInitiative($0) } }
    /// Initiatives under way (SF50), with their jobs under them: those aren't in Working or Finished too.
    private var initiatives: [FactoryJob] { detail.jobs.filter { $0.initiative?.approved == true && !FactoryWords.finished($0) } }
    private func inInitiative(_ job: FactoryJob) -> Bool { let id = job.partOf?.job ?? job.id; return initiatives.contains { $0.id == id } }
    /// Jobs waiting for CI on their pull request: on the Line, though they hold no place (SF12).
    private var waitingCi: [FactoryJob] { detail.jobs.filter { $0.status == .waitingCi && !inInitiative($0) } }
    /// Jobs back in the queue go first, a job past its brief before the others (SF27), then the queue's items.
    private var queuedJobs: [FactoryJob] { detail.jobs.filter { $0.status == .queued && !inInitiative($0) }.sorted { ($0.brief?.approvedAt != nil ? 0 : 1) < ($1.brief?.approvedAt != nil ? 0 : 1) } }
    private var finished: [FactoryJob] { detail.jobs.filter { FactoryWords.finished($0) && !inInitiative($0) }.sorted { ($0.endedAt ?? "") > ($1.endedAt ?? "") } }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            FactoryTitleRow(factory: factory, tab: $tab) {
                Text(factory.state == .draft ? "" : FactoryWords.today(factory)).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            if factory.state == .stopped, factory.failures == nil { stopped }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
            if factory.state == .draft { draft } else {
                if !waiting.isEmpty || detail.lookBack != nil || kept != nil { needsYou }
                if !initiatives.isEmpty { initiativesSection }
                workingSection
                queueSection
                if !finished.isEmpty { finishedSection }
            }
        }
        .task(id: waiting.map { $0.id + ($0.gate?.id ?? "") }) { await loadBriefs() }
        .sheet(item: $note) { n in
            switch n.what {
            case .read: FactoryReadSheet(title: "\(FactoryWords.station(n.job))'s note", text: n.text, markdown: true)
            case .edit:
                FactoryNoteSheets.edit(FactoryWords.station(n.job), text: n.text) { text in
                    note = nil
                    if let text { answer(n.job, "edit", text: text) }
                }
            case .sendBack:
                FactoryNoteSheets.sendBack(FactoryWords.station(n.job)) { text in
                    note = nil
                    if let text { answer(n.job, "send_back", text: text) }
                }
            }
        }
        .sheet(item: $editing) { job in
            FactoryTextSheet(title: "Edit the brief", note: "\(FactoryWords.fixer(job.stations)) gets the brief as you leave it here. Keep the numbered requirements under “Done when”, each with “Check:” and its command.", action: "Approve", text: briefs[job.id]?.text ?? "", monospaced: true) { text in
                editing = nil
                if let text { answer(job, "edit", text: text) }
            }
        }
    }

    // MARK: Draft (SF19)

    private var draft: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "pencil.and.list.clipboard").font(.system(size: 16)).foregroundStyle(Color.dsFg3)
            VStack(alignment: .leading, spacing: 3) {
                Text("It's a draft").font(.system(size: 13, weight: .semibold))
                Text("Nothing runs, and it reads no issues, until you activate it from Setup.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            Spacer()
            Button("Review Setup") { tab = .setup }.buttonStyle(PillStyle(kind: .primary))
        }
        .padding(16)
        .settingsRows()
    }

    // MARK: Stopped

    private var stopped: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "pause.circle").font(.system(size: 16)).foregroundStyle(Color.dsWarn)
            VStack(alignment: .leading, spacing: 3) {
                Text("The line is stopped").font(.system(size: 13, weight: .semibold))
                Text(factory.stoppedWhy ?? "Stopped by you.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                Text("No job starts and nothing is sent to GitHub until you resume it.").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
            Spacer()
            Button("Resume") { Task { do { try await engine.resumeFactory(factory.id) } catch { self.error = error.localizedDescription } } }
                .buttonStyle(PillStyle(kind: .primary))
        }
        .padding(16)
        .settingsRows()
    }

    // MARK: Needs you

    private var needsYou: some View {
        VStack(alignment: .leading, spacing: 10) {
            FactorySectionHead(title: "Needs you", note: "\(waiting.count) of \(factory.limits.waitingForYou) · at \(factory.limits.waitingForYou) the line waits for you")
            ForEach(waiting) { job in
                switch job.gate?.kind {
                case .brief: briefCard(job)
                case .note: noteRow(job)
                default: gateRow(job)
                }
            }
            if let back = detail.lookBack { FactoryLookBackCard(engine: engine, factory: factory, back: back, jobs: detail.jobs, item: $item, kept: $kept) }
            if let kept { Text("Added to \(kept) in \(factory.projectName). Jobs read it once it's committed and pushed.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func briefCard(_ job: FactoryJob) -> some View {
        let brief = briefs[job.id]
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StatusDot(status: .waiting)
                Text("Brief ready · \(job.item.title)").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(2)
                Spacer()
                Button("Open") { item = .factoryJob(job.id) }.buttonStyle(.link).font(.system(size: 12))
            }
            if let because = job.gate?.because, !because.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Paused to ask you").font(.system(size: 12, weight: .semibold))
                    ForEach(because, id: \.self) { Text.withCode($0, size: 12).fixedSize(horizontal: false, vertical: true) }
                }
                .foregroundStyle(Color.dsFg)
                .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            if let brief {
                FactoryBriefBody(brief: brief)
            } else {
                ProgressView().controlSize(.small)
            }
            if let gate = job.gate, let waited = FactoryWords.waited(gate) {
                Text(waited).font(.system(size: 12)).foregroundStyle(gateAge(gate) >= FactoryWords.remindDays ? Color.dsWarn : Color.dsFg3)
            }
            HStack(spacing: 8) {
                Spacer()
                Button("Decline") { answer(job, "decline") }.buttonStyle(PillStyle()).help("End the job: nothing changed")
                Button("Edit") { editing = job }.buttonStyle(PillStyle(kind: .toolbar)).disabled(brief == nil)
                Button("Approve") { answer(job, "approve") }.buttonStyle(PillStyle(kind: .primary)).help("The change starts from this brief, in a worktree of its own")
            }
            .disabled(busy.contains(job.id))
        }
        .padding(18)
        .settingsRows()
        // A brief on the Line is a gate in front of you: your minutes on the job (56 §4).
        .factoryAttention(job.id, while: true)
    }

    /// A Research or Design that asks you (SF45): its first sentence, and the answers in place.
    private func noteRow(_ job: FactoryJob) -> some View {
        HStack(spacing: 10) {
            StatusDot(status: .waiting)
            VStack(alignment: .leading, spacing: 4) {
                Text("\(FactoryWords.station(job)) · \(FactoryWords.named(job))").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
                Text([job.gate?.said ?? "", job.gate.flatMap(FactoryWords.waited) ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2)
            }
            Spacer(minLength: 12)
            Button("Read") { openNote(job, .read) }.buttonStyle(PillStyle(kind: .toolbar, compact: true))
            Button("Edit…") { openNote(job, .edit) }.buttonStyle(PillStyle(kind: .toolbar, compact: true))
            Button("Send Back…") { note = OpenNote(job: job, what: .sendBack, text: "") }.buttonStyle(PillStyle(kind: .toolbar, compact: true))
            Button("Approve") { answer(job, "approve") }.buttonStyle(PillStyle(kind: .primary, compact: true)).help("The job goes on with this note")
        }
        .disabled(busy.contains(job.id))
        .padding(.horizontal, 18).padding(.vertical, 13)
        .contentShape(Rectangle())
        .onTapGesture { item = .factoryJob(job.id) }
        .settingsRows()
        .factoryAttention(job.id, while: true)
    }

    private func openNote(_ job: FactoryJob, _ what: OpenNote.What) {
        guard let path = job.notes?.first(where: { $0.station == job.gate?.station })?.path else { return }
        Task {
            if let text = await engine.factoryFile(job: job.id, name: path) { note = OpenNote(job: job, what: what, text: text) }
            else { error = "The note couldn't be read." }
        }
    }

    private func gateRow(_ job: FactoryJob) -> some View {
        Button { item = .factoryJob(job.id) } label: {
            HStack(spacing: 10) {
                StatusDot(status: .waiting)
                VStack(alignment: .leading, spacing: 6) {
                    Text("\(FactoryWords.gate(job.gate?.kind ?? .ship)) · \(job.item.title)").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
                    HStack(spacing: 10) {
                        if job.gate?.kind == .ship, let diff = job.diff, !diff.isEmpty { DiffSummaryChip(diff: diff) }
                        Text([.clarify, .split].contains(job.gate?.kind) ? Inline.attributed(gateLine(job)) : AttributedString(gateLine(job))).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    }
                }
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 18).padding(.vertical, 13)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .settingsRows()
    }

    private func gateLine(_ job: FactoryJob) -> String {
        let what = switch job.gate?.kind {
        case .ship: [FactoryWords.pr(job), FactoryWords.ci(job), FactoryWords.proved(job), job.baseMoved.map { "base moved \($0.commits)" }].compactMap { $0 }.joined(separator: " · ")
        case .clarify: job.gate?.question ?? ""
        case .split: job.gate?.parts?.joined(separator: " · ") ?? ""
        case .reproduce: job.evidence.first { $0.requirement == "reproduction" }?.why ?? ""
        case .whole: job.steps.last?.summary ?? ""
        default: job.gate?.title ?? ""
        }
        return [what, job.gate.flatMap(FactoryWords.waited)].compactMap { $0 }.joined(separator: " · ")
    }

    /// Whole days a gate has waited.
    private func gateAge(_ gate: FactoryGate) -> Int { FactoryWords.parse(gate.at).map { Int(Date().timeIntervalSince($0) / 86_400) } ?? 0 }

    // MARK: Initiatives (SF50)

    private var initiativesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            FactorySectionHead(title: initiatives.count == 1 ? "Initiative" : "Initiatives", note: "ends when all its jobs are merged and the whole works")
            ForEach(initiatives) { job in
                if let i = job.initiative { FactoryInitiativeCard(job: job, initiative: i) { item = .factoryJob($0) } }
            }
        }
        .padding(.top, 2)
        .overlay(alignment: .top) { if !waiting.isEmpty { Rectangle().fill(Color.dsLine).frame(height: 0.5).offset(y: -12) } }
    }

    // MARK: Working

    private var workingSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            FactorySectionHead(title: "Working", note: factory.limits.atOnce == 1 ? "1 at a time" : "\(factory.limits.atOnce) at once")
            if working.isEmpty && waitingCi.isEmpty {
                Text(factory.state == .stopped ? "Nothing: the line is stopped." : detail.jobs.contains { $0.status == .working } ? "Only what's in the initiative above." : "Nothing right now.").font(.system(size: 13)).foregroundStyle(Color.dsFg3)
            }
            ForEach(working) { job in
                Button { item = .factoryJob(job.id) } label: {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 10) {
                            StatusDot(status: .running)
                            (Text(job.item.title).foregroundStyle(Color.dsFg).fontWeight(.medium) + Text(" · \(FactoryWords.doing(job))").foregroundStyle(Color.dsFg2))
                                .font(.system(size: 13)).lineLimit(1)
                            Spacer()
                            Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                        }
                        FactoryMeters(job: job).padding(.leading, 20)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            ForEach(waitingCi) { job in
                Button { item = .factoryJob(job.id) } label: {
                    HStack(spacing: 10) {
                        StatusDot(status: .idle)
                        (Text(job.item.title).foregroundStyle(Color.dsFg).fontWeight(.medium) + Text(" · \([FactoryWords.pr(job), FactoryWords.ci(job) ?? "waiting for CI"].compactMap { $0 }.joined(separator: " · "))").foregroundStyle(Color.dsFg2))
                            .font(.system(size: 13)).lineLimit(1)
                        Spacer()
                        Text("holds no place").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                        Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.top, 2)
        .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5).offset(y: -12) }
    }

    // MARK: Queue

    private var queueSection: some View {
        let count = queuedJobs.count + detail.queue.count
        return VStack(alignment: .leading, spacing: 8) {
            FactorySectionHead(title: "Queue", note: count == 0 ? "" : "\(count) · finishing what's begun goes first")
            if let why = factory.whyNotStart, count > 0, factory.state != .stopped, working.isEmpty, !detail.jobs.contains(where: { $0.status == .working }) {
                Text(why).font(.system(size: 12)).foregroundStyle(Color.dsWarn)
            }
            ForEach(Array(queuedJobs.enumerated()), id: \.element.id) { i, job in
                queueRow(i + 1, title: job.item.title, note: job.brief?.approvedAt != nil ? "back at \(job.stations.first { $0.id == job.station }?.name ?? job.station)" : "started") { item = .factoryJob(job.id) }
            }
            ForEach(Array(detail.queue.enumerated()), id: \.element.id) { i, entry in
                queueRow(queuedJobs.count + i + 1, title: entry.title, note: FactoryWords.queued(entry))
                    .contextMenu {
                        if i > 0 { Button("Move to the Top") { move(entry, to: 0) } }
                        if i < detail.queue.count - 1 { Button("Move to the Bottom") { move(entry, to: detail.queue.count - 1) } }
                        Divider()
                        Button("Remove from the Queue", role: .destructive) { remove(entry) }
                    }
            }
            if count == 0 {
                Text(factory.state == .stopped || factory.hold != nil ? "Empty. Add a change below: it waits here until the line goes on." : "Empty. Add a change below: the line takes it at once\(factory.preset == .supervised ? ", writes a brief and asks you before anything changes" : factory.preset == .handsOff ? " and asks you before it merges" : " and merges it on its own, unless there's a reason to ask you").")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            FactoryQueueField(engine: engine, factory: factory, error: $error)
                .padding(.top, 4)
        }
        .padding(.top, 2)
        .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5).offset(y: -12) }
    }

    private func queueRow(_ n: Int, title: String, note: String, open: (() -> Void)? = nil) -> some View {
        HStack(spacing: 12) {
            Text("\(n)").font(.system(size: 13)).foregroundStyle(Color.dsFg3).monospacedDigit().frame(width: 18, alignment: .leading)
            Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
            Spacer()
            if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
            if open != nil { Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3) }
        }
        .frame(height: 26)
        .contentShape(Rectangle())
        .onTapGesture { open?() }
    }

    // MARK: Finished

    private var finishedSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text("Finished").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg2)
                Spacer()
                Button("History") { tab = .history }.buttonStyle(.link).font(.system(size: 12))
            }
            ForEach(finished.prefix(5)) { job in
                Button { item = .factoryJob(job.id) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: job.status == .shipped ? "checkmark" : job.status == .failed ? "exclamationmark.triangle" : "minus")
                            .font(.system(size: 11, weight: .semibold)).foregroundStyle(job.status == .shipped ? Color.dsGreen : job.status == .failed ? Color.dsRed : Color.dsFg3)
                            .frame(width: 18)
                        Text(job.item.title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                        Spacer()
                        Text(Self.finishedNote(job)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    }
                    .frame(height: 26)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.top, 2)
        .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5).offset(y: -12) }
    }

    /// "PR #451 · Merged on its own · 09:41 · $0.38"; what ended without a merge says why.
    private static func finishedNote(_ job: FactoryJob) -> String {
        if job.status == .shipped, job.initiative == nil, let pr = job.pr {
            let merged = FactoryLightsOutWords.merged(job)
            return ["PR #\(pr.number)", merged.prefix(1).uppercased() + merged.dropFirst(), job.endedAt.map(FactoryWords.time), FactoryWords.usd(job.usd)].compactMap { $0 }.joined(separator: " · ")
        }
        return [job.status == .shipped ? (job.initiative == nil ? "shipped" : "done") : (job.why ?? job.status.rawValue), FactoryYou.words(job.initiative?.youMs ?? job.youMs).map { "you \($0)" }].compactMap { $0 }.joined(separator: " · ")
    }

    // MARK: Actions

    private func loadBriefs() async {
        for job in waiting where job.gate?.kind == .brief {
            if let text = await engine.factoryFile(job: job.id, name: "job.md") { briefs[job.id] = FactoryBrief(text) }
        }
    }

    private func answer(_ job: FactoryJob, _ answer: String, text: String? = nil) {
        busy.insert(job.id)
        Task {
            defer { busy.remove(job.id) }
            do {
                try await engine.answerFactoryGate(job: job, answer: answer, text: text)
                error = nil
            } catch { self.error = error.localizedDescription }
        }
    }

    private func move(_ entry: FactoryItem, to index: Int) {
        Task { do { try await engine.moveFactoryItem(factory: factory.id, item: entry.id, to: index) } catch { self.error = error.localizedDescription } }
    }

    private func remove(_ entry: FactoryItem) {
        Task { do { try await engine.removeFactoryItem(factory: factory.id, item: entry.id) } catch { self.error = error.localizedDescription } }
    }
}

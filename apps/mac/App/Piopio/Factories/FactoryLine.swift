import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// A factory's single stream (docs/design/factories-simplify.md): fixed order — Waiting on you (cards only here),
/// Working now, Next, Done — with a pinned bottom composer that only adds work to the queue.
struct FactoryLineView: View {
    let engine: EngineController
    let detail: FactoriesGetResult
    @Binding var item: SidebarItem
    let onOpenHistory: () -> Void
    let onOpenIntake: () -> Void
    /// Briefs loaded from each waiting job's job.md (for brief, ship, trial and plan gates).
    @State private var briefs: [String: FactoryBrief] = [:]
    @State private var editing: FactoryJob?
    @State private var posting: FactoryJob?
    @State private var merging: FactoryJob?
    /// The job whose Decline waits for your OK.
    @State private var declining: FactoryJob?
    /// Inline "Ask for a Change" field open on a ship card, and its draft text.
    @State private var askChangeJob: String?
    @State private var askChangeText = ""
    /// Inline answer text per clarify job.
    @State private var clarifyText: [String: String] = [:]
    /// Whether the queued items list is expanded under "Next:".
    @State private var queueExpanded = false
    /// Count of issues left out in Intake, for the quiet Done footer link.
    @State private var leftOutCount = 0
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
    /// All jobs waiting on you, oldest first, with ready-to-merge and brief/clarify right at top.
    private var waiting: [FactoryJob] {
        detail.jobs.filter { $0.status == .waitingYou || $0.status == .waitingAccept }
            .sorted { ($0.gate?.at ?? $0.updatedAt) < ($1.gate?.at ?? $1.updatedAt) }
    }
    private var working: [FactoryJob] { detail.jobs.filter { $0.status == .working && !inInitiative($0) } }
    private var initiatives: [FactoryJob] { detail.jobs.filter { $0.initiative?.approved == true && !FactoryWords.finished($0) } }
    private func inInitiative(_ job: FactoryJob) -> Bool { let id = job.partOf?.job ?? job.id; return initiatives.contains { $0.id == id } }
    private var waitingCi: [FactoryJob] { detail.jobs.filter { $0.status == .waitingCi && !inInitiative($0) } }
    private var queuedJobs: [FactoryJob] {
        detail.jobs.filter { $0.status == .queued && !inInitiative($0) }
            .sorted { ($0.brief?.approvedAt != nil ? 0 : 1) < ($1.brief?.approvedAt != nil ? 0 : 1) }
    }
    private var finished: [FactoryJob] {
        detail.jobs.filter { FactoryWords.finished($0) && !inInitiative($0) }
            .sorted { ($0.endedAt ?? "") > ($1.endedAt ?? "") }
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if factory.state == .stopped, factory.failures == nil { stopped }
                    if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                    if !waiting.isEmpty || detail.lookBack != nil || kept != nil { waitingSection }
                    if !initiatives.isEmpty { initiativesSection }
                    if !working.isEmpty || !waitingCi.isEmpty || !(queuedJobs.isEmpty && detail.queue.isEmpty) { workingAndNextSection }
                    if !finished.isEmpty || leftOutCount > 0 { doneSection }
                    if waiting.isEmpty && initiatives.isEmpty && working.isEmpty && waitingCi.isEmpty && queuedJobs.isEmpty && detail.queue.isEmpty && finished.isEmpty {
                        emptyStream
                    }
                }
                .padding(.horizontal, 36).padding(.top, 18).padding(.bottom, 24)
                .frame(maxWidth: 740, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            // Single-purpose bottom composer: ONLY adds work to the queue.
            VStack(spacing: 0) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                FactoryQueueField(engine: engine, factory: factory, error: $error)
                    .padding(.horizontal, 36).padding(.vertical, 12)
                    .frame(maxWidth: 740)
                    .frame(maxWidth: .infinity)
            }
            .background(Color.dsCard)
        }
        .task(id: waiting.map { $0.id + ($0.gate?.id ?? "") }) { await loadBriefs() }
        .task(id: engine.factoriesGeneration) { await loadLeftOutCount() }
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
        .sheet(item: $posting) { job in
            FactoryTextSheet(title: "Ask on the issue", note: "It's posted on \(job.item.issue.map(\.name) ?? "the issue") as a comment, in your name, and this job ends. The factory takes the issue again when someone answers there.", action: "Post", text: job.gate?.question ?? "") { text in
                posting = nil
                if let text { answer(job, "post", text: text) }
            }
        }
        .confirmationDialog(mergeQuestion(merging), isPresented: Binding { merging != nil } set: { if !$0 { merging = nil } }, presenting: merging) { job in
            if job.gate?.answers.contains("update_merge") == true {
                Button("Update and Merge…") { answer(job, "update_merge") }
            } else {
                Button("Merge") { answer(job, "merge") }
            }
        } message: { job in
            Text(mergeMessage(job))
        }
        .confirmsDecline($declining) { answer($0, "decline") }
    }

    // MARK: Empty / Stopped

    private var emptyStream: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Nothing on the line yet").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.dsFg)
            Text(factory.state == .stopped || factory.hold != nil
                ? "Add a change below: it waits in the queue until the line resumes."
                : "Add a change below, or label an issue on GitHub: the factory picks it up automatically.")
                .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 12)
    }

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

    // MARK: 1. Waiting on you (only cards in the stream)

    private var waitingSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            FactorySectionHead(title: waiting.isEmpty ? "Waiting on you" : "Waiting on you · \(waiting.count)")
            ForEach(waiting) { job in
                switch job.gate?.kind {
                case .ship, .trial: shipStreamCard(job)
                case .brief: briefCard(job)
                case .clarify: clarifyCard(job)
                case .accept: acceptCard(job)
                case .note: noteRow(job)
                default: gateCard(job)
                }
            }
            if let back = detail.lookBack { FactoryLookBackCard(engine: engine, factory: factory, back: back, jobs: detail.jobs, item: $item, kept: $kept) }
            if let kept { Text("Added to \(kept) in \(factory.projectName). Jobs read it once it's committed and pushed.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func shipStreamCard(_ job: FactoryJob) -> some View {
        let brief = briefs[job.id]
        let glance = ShipGlance(job.evidence)
        let hasNotCovered = !(factory.baseCheck?.notCovered.isEmpty ?? true)
        let checksOk = glance.look.isEmpty && !hasNotCovered
        let ciOk = job.ci?.summary == .passing || job.ci?.summary == FactoryJob.Ci.Summary.none || job.ci == nil
        let reviewRemarks = job.reviewRemarks
        let brokenRules = job.rules.map { !FactoryRuleWords.broken($0).isEmpty } ?? false
        let attentionNote = shipAttentionLine(job, glance: glance, hasNotCovered: hasNotCovered, reviewRemarks: reviewRemarks, brokenRules: brokenRules)
        let allGood = attentionNote == nil && checksOk && ciOk
        let askingChange = askChangeJob == job.id
        let diffStat = job.diff.flatMap { d -> String? in
            guard !d.isEmpty else { return nil }
            return "+\(d.reduce(0) { $0 + $1.added }) −\(d.reduce(0) { $0 + $1.removed })"
        }
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StatusDot(status: .waiting)
                Text(job.item.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(2)
                Spacer(minLength: 8)
                Text([job.trial == true ? "Trial" : FactoryWords.pr(job), diffStat].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.dsFg3).fixedSize()
            }
            if let summary = brief?.summary, !summary.isEmpty {
                Text(Inline.attributed(summary))
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg).lineSpacing(2)
                    .padding(.leading, 16)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let because = job.gate?.because, !because.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Why it didn't merge on its own").font(.system(size: 12, weight: .semibold))
                    ForEach(because.prefix(3), id: \.self) { Text.withCode($0, size: 12).fixedSize(horizontal: false, vertical: true) }
                }
                .foregroundStyle(Color.dsFg)
                .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .padding(.leading, 16)
            } else if let attentionNote {
                Text(attentionNote)
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg)
                    .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .padding(.leading, 16)
            } else if allGood {
                let status = [
                    "Done and proved",
                    job.ci?.summary == .passing ? "CI passed" : nil,
                    job.reviewClear ? "Review found nothing" : nil,
                ].compactMap { $0 }.joined(separator: " · ")
                HStack(spacing: 6) {
                    Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsGreen)
                    Text(status).font(.system(size: 12.5)).foregroundStyle(Color.dsGreen)
                }
                .padding(.leading, 16)
            }
            if askingChange {
                HStack(spacing: 8) {
                    TextField("", text: $askChangeText, prompt: Text("Tell it what to change on this branch…").foregroundStyle(Color.dsFg3))
                        .textFieldStyle(.plain).font(.system(size: 13))
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                        .onSubmit { sendChangeBack(job) }
                    Button("Cancel") { askChangeJob = nil; askChangeText = "" }.buttonStyle(PillStyle(compact: true))
                    Button("Send Back") { sendChangeBack(job) }
                        .buttonStyle(PillStyle(kind: .primary, compact: true))
                        .disabled(askChangeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.leading, 16)
                .disabled(busy.contains(job.id))
            } else {
                HStack(spacing: 8) {
                    if let gate = job.gate, let waited = FactoryWords.waited(gate) {
                        Text(waited).font(.system(size: 12)).foregroundStyle(gateAge(gate) >= FactoryWords.remindDays ? Color.dsWarn : Color.dsFg3)
                    }
                    Spacer()
                    Button("Ask for a Change") { askChangeJob = job.id; askChangeText = "" }.buttonStyle(PillStyle())
                    Button("Review") { FactoryReviewFocus.open(job: job.id) }.buttonStyle(PillStyle(kind: .toolbar))
                    if job.gate?.answers.contains("update_merge") == true {
                        Button("Update and Merge…") { merging = job }.buttonStyle(PillStyle(kind: .primary)).disabled(job.mainFailing != nil)
                    } else if job.gate?.answers.contains("merge") == true {
                        // Merges what you reviewed straight away; Update and Merge asks, as it changes the branch first.
                        Button("Merge") { answer(job, "merge") }.buttonStyle(PillStyle(kind: .primary)).disabled(job.mainFailing != nil)
                    }
                }
                .disabled(busy.contains(job.id))
            }
        }
        .padding(16)
        .settingsRows()
        .factoryAttention(job.id, while: true)
    }

    private func shipAttentionLine(_ job: FactoryJob, glance: ShipGlance, hasNotCovered: Bool, reviewRemarks: [String], brokenRules: Bool) -> String? {
        var notes: [String] = []
        if !glance.look.isEmpty { notes.append("\(glance.look.count) \(glance.look.count == 1 ? "check needs" : "checks need") a look") }
        if hasNotCovered { notes.append("some tests not covered here") }
        if job.ci?.summary == .failing { notes.append("CI failed") }
        if brokenRules { notes.append("Review rule broken") }
        if !reviewRemarks.isEmpty { notes.append(reviewRemarks.count == 1 ? "Review: \(reviewRemarks[0])" : "Review left \(reviewRemarks.count) remarks") }
        if !job.testsChanged.isEmpty { notes.append(job.testsChanged.count == 1 ? "Changed 1 existing test" : "Changed \(job.testsChanged.count) existing tests") }
        if let look = job.look, !look.reasons.isEmpty { notes.append("Worth a closer look") }
        if let moved = job.baseMoved, moved.commits > 0 { notes.append("Base moved \(moved.commits) \(moved.commits == 1 ? "commit" : "commits")") }
        if job.mainFailing != nil { notes.append("Main branch is failing on GitHub") }
        return notes.isEmpty ? nil : notes.joined(separator: " · ")
    }

    private func sendChangeBack(_ job: FactoryJob) {
        let note = askChangeText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !note.isEmpty else { return }
        askChangeJob = nil
        askChangeText = ""
        answer(job, "send_back", text: note)
    }

    private func briefCard(_ job: FactoryJob) -> some View {
        let brief = briefs[job.id]
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StatusDot(status: .waiting)
                Text("Brief ready · \(job.item.title)").font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(2)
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
                Button("Decline…") { declining = job }.buttonStyle(PillStyle()).help("End the job: nothing changed")
                Button("Edit") { editing = job }.buttonStyle(PillStyle(kind: .toolbar)).disabled(brief == nil)
                Button("Approve") { answer(job, "approve") }.buttonStyle(PillStyle(kind: .primary)).help("The change starts from this brief, in a worktree of its own")
            }
            .disabled(busy.contains(job.id))
        }
        .padding(16)
        .settingsRows()
        .factoryAttention(job.id, while: true)
    }

    private func clarifyCard(_ job: FactoryJob) -> some View {
        let draft = Binding(get: { clarifyText[job.id] ?? "" }, set: { clarifyText[job.id] = $0 })
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StatusDot(status: .waiting)
                Text(job.item.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(2)
                Spacer()
                Text([job.item.issue?.name, "a question"].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
            Text(Inline.attributed(job.gate?.question ?? job.gate?.title ?? ""))
                .font(.system(size: 13)).foregroundStyle(Color.dsFg).lineSpacing(2)
                .padding(.leading, 16)
                .fixedSize(horizontal: false, vertical: true)
            if let options = job.gate?.options, !options.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                        Button {
                            answer(job, "answer", text: option)
                        } label: {
                            Text(option)
                                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 12).padding(.vertical, 8)
                                .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.leading, 16)
                .disabled(busy.contains(job.id))
            }
            HStack(spacing: 8) {
                TextField("", text: draft, prompt: Text("Or answer in your words…").foregroundStyle(Color.dsFg3))
                    .textFieldStyle(.plain).font(.system(size: 13))
                    .padding(.horizontal, 10).frame(height: 32)
                    .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    .onSubmit {
                        let text = (clarifyText[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !text.isEmpty else { return }
                        clarifyText[job.id] = nil
                        answer(job, "answer", text: text)
                    }
                if job.gate?.answers.contains("post") == true {
                    Button("Ask on GitHub") { posting = job }.buttonStyle(PillStyle(compact: true))
                }
                Button("Decline…") { declining = job }.buttonStyle(PillStyle(compact: true))
                Button("Send") {
                    let text = (clarifyText[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { return }
                    clarifyText[job.id] = nil
                    answer(job, "answer", text: text)
                }
                .buttonStyle(PillStyle(kind: .primary, compact: true))
                .disabled((clarifyText[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.leading, 16)
            .disabled(busy.contains(job.id))
        }
        .padding(16)
        .settingsRows()
        .factoryAttention(job.id, while: true)
    }

    private func acceptCard(_ job: FactoryJob) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StatusDot(status: .waiting)
                Text("Accept · \(job.item.title)").font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(2)
                Spacer()
                Button("Open") { item = .factoryJob(job.id) }.buttonStyle(.link).font(.system(size: 12))
            }
            Text(job.gate?.title ?? "Read it yourself before any model sees it.")
                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).padding(.leading, 16)
            if !job.item.body.isEmpty {
                Text(job.item.body)
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg).lineLimit(4)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .padding(.leading, 16)
            }
            HStack(spacing: 8) {
                Spacer()
                Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                Button("Accept") { answer(job, "accept") }.buttonStyle(PillStyle(kind: .primary))
            }
            .disabled(busy.contains(job.id))
        }
        .padding(16)
        .settingsRows()
        .factoryAttention(job.id, while: true)
    }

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
        .padding(.horizontal, 16).padding(.vertical, 13)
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

    private func gateCard(_ job: FactoryJob) -> some View {
        Button { item = .factoryJob(job.id) } label: {
            HStack(spacing: 10) {
                StatusDot(status: .waiting)
                VStack(alignment: .leading, spacing: 5) {
                    Text("\(FactoryWords.gate(job.gate?.kind ?? .ship)) · \(job.item.title)").font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
                    Text(gateLine(job)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(2)
                }
                Spacer()
                Text("Open").font(.system(size: 12.5)).foregroundStyle(Color.dsLink)
                Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 16).padding(.vertical, 13)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .settingsRows()
    }

    private func gateLine(_ job: FactoryJob) -> String {
        let what = switch job.gate?.kind {
        case .split: job.gate?.parts?.joined(separator: " · ") ?? ""
        case .reproduce: job.evidence.first { $0.requirement == "reproduction" }?.why ?? ""
        case .whole: job.steps.last?.summary ?? ""
        default: job.gate?.title ?? ""
        }
        return [what, job.gate.flatMap(FactoryWords.waited)].compactMap { $0 }.joined(separator: " · ")
    }

    private func gateAge(_ gate: FactoryGate) -> Int { FactoryWords.parse(gate.at).map { Int(Date().timeIntervalSince($0) / 86_400) } ?? 0 }

    // MARK: Initiatives

    private var initiativesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            FactorySectionHead(title: initiatives.count == 1 ? "Initiative" : "Initiatives", note: "ends when all its jobs are merged and the whole works")
            ForEach(initiatives) { job in
                if let i = job.initiative { FactoryInitiativeCard(job: job, initiative: i) { item = .factoryJob($0) } }
            }
        }
    }

    // MARK: 2 & 3. Working now + Next (quiet grey lines)

    private var workingAndNextSection: some View {
        let queuedCount = queuedJobs.count + detail.queue.count
        return VStack(alignment: .leading, spacing: 6) {
            FactorySectionHead(title: "Working now")
            if let why = factory.whyNotStart, queuedCount > 0, factory.state != .stopped, working.isEmpty, !detail.jobs.contains(where: { $0.status == .working }) {
                Text(why).font(.system(size: 12)).foregroundStyle(Color.dsWarn)
            }
            ForEach(working) { job in
                Button { item = .factoryJob(job.id) } label: {
                    HStack(spacing: 10) {
                        StatusDot(status: .running)
                        Text(job.item.title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                        Text(FactoryWords.doing(job)).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).lineLimit(1)
                        Spacer(minLength: 12)
                        Text("\(FactoryWords.minutes(job.workMs)) min").font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                    }
                    .frame(height: 26)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            ForEach(waitingCi) { job in
                Button { item = .factoryJob(job.id) } label: {
                    HStack(spacing: 10) {
                        StatusDot(status: .idle)
                        Text(job.item.title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                        Text([FactoryWords.pr(job), FactoryWords.ci(job) ?? "waiting for CI"].compactMap { $0 }.joined(separator: " · "))
                            .font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).lineLimit(1)
                        Spacer(minLength: 12)
                        Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3)
                    }
                    .frame(height: 26)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if queuedCount > 0 {
                let firstTitle = queuedJobs.first?.item.title ?? detail.queue.first?.title ?? ""
                Button { withAnimation(.snappy(duration: 0.18)) { queueExpanded.toggle() } } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "circle").font(.system(size: 9)).foregroundStyle(Color.dsFg3).frame(width: 10)
                        Text("Next: \(firstTitle)\(queuedCount > 1 ? ", and \(queuedCount - 1) more" : "")")
                            .font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).lineLimit(1)
                        Spacer()
                        Image(systemName: "chevron.right").font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
                            .rotationEffect(.degrees(queueExpanded ? 90 : 0))
                    }
                    .frame(height: 26)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if queueExpanded {
                    VStack(alignment: .leading, spacing: 4) {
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
                    }
                    .padding(.leading, 20)
                }
            }
        }
    }

    private func queueRow(_ n: Int, title: String, note: String, open: (() -> Void)? = nil) -> some View {
        HStack(spacing: 10) {
            Text("\(n)").font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit().frame(width: 16, alignment: .leading)
            Text(title).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
            Spacer()
            if !note.isEmpty { Text(note).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3) }
            if open != nil { Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3) }
        }
        .frame(height: 24)
        .contentShape(Rectangle())
        .onTapGesture { open?() }
    }

    // MARK: 4. Done (quiet grey lines + Intake summary link)

    private var doneSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text("Done").font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.dsFg3)
                Spacer()
                Button("History", action: onOpenHistory).buttonStyle(.link).font(.system(size: 12))
            }
            ForEach(finished.prefix(5)) { job in
                Button { item = .factoryJob(job.id) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: job.status == .shipped ? "checkmark" : job.status == .failed ? "exclamationmark.triangle" : "minus")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(job.status == .shipped ? Color.dsGreen : job.status == .failed ? Color.dsRed : Color.dsFg3)
                            .frame(width: 14)
                        Text(job.item.title).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
                        Text("· \(job.status == .shipped ? FactoryLightsOutWords.merged(job) : (job.why ?? job.status.rawValue))")
                            .font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).lineLimit(1)
                        Spacer(minLength: 12)
                        if let at = job.endedAt {
                            Text(FactoryWords.time(at)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                        }
                    }
                    .frame(height: 24)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if leftOutCount > 0 {
                HStack(spacing: 6) {
                    Text("–").font(.system(size: 12)).foregroundStyle(Color.dsFg3).frame(width: 14)
                    Text("\(leftOutCount) \(leftOutCount == 1 ? "issue" : "issues") left out ·").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                    Button("see why", action: onOpenIntake).buttonStyle(.link).font(.system(size: 12.5))
                }
                .frame(height: 24)
            }
        }
    }

    // MARK: Actions & Loading

    private func mergeQuestion(_ job: FactoryJob?) -> String {
        let pr = job.flatMap(FactoryWords.pr) ?? "the pull request"
        return job?.gate?.answers.contains("update_merge") == true ? "Update \(pr) with its base?" : "Merge \(pr)?"
    }

    private func mergeMessage(_ job: FactoryJob) -> String {
        guard let head = job.gate?.head else { return "" }
        if job.gate?.answers.contains("update_merge") == true {
            return "The base merges into the job's branch and Check runs again; the merge itself waits for you once CI passes."
        }
        return "It's marked ready and merged on GitHub at \(head.prefix(7)), the commit the evidence is about."
    }

    private func loadBriefs() async {
        for job in waiting where [.brief, .ship, .trial, .plan].contains(job.gate?.kind) {
            if let text = await engine.factoryFile(job: job.id, name: "job.md") { briefs[job.id] = FactoryBrief(text) }
        }
    }

    private func loadLeftOutCount() async {
        guard factory.state != .draft else { leftOutCount = 0; return }
        guard let res = try? await engine.factoryIntake(factory.id, look: false) else { return }
        let all = ([res.intake].compactMap { $0 } + (res.trackers ?? [])).flatMap(\.entries)
        leftOutCount = all.count { $0.closed != true && [.skipped, .declined, .asked].contains($0.state) }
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

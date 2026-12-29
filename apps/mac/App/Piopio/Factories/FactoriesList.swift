import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// Asking to open the Factories Review Deck focused on a specific job (from Home, notifications, or a factory stream).
@MainActor @Observable final class FactoryReviewFocus {
    static let shared = FactoryReviewFocus()
    var jobId: String?
    var wantsDeck = false

    static func open(job: String? = nil) {
        shared.jobId = job
        shared.wantsDeck = true
        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.factories.raw)
    }

    func take() -> (wantsDeck: Bool, jobId: String?) {
        let out = (wantsDeck, jobId)
        wantsDeck = false
        jobId = nil
        return out
    }
}

/// Factories (docs/design/factories-simplify.md): adapts to its three real states:
/// 1. Day 0 (0 factories): one-sentence creator directly.
/// 2. Has factories, 0 waiting (or user chose All factories): calm overview with live work, factory list, and recent merges.
///    Never jumps into the deck under your cursor if new work arrives while viewing Overview; shows a quiet top strip instead.
/// 3. Has waiting items: cross-factory Master-Detail Review Deck with inline diff (flagged files first) and Merge ⌘↩.
struct FactoriesPage: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var asked = NewFactoryRequest.shared
    @State private var focus = FactoryReviewFocus.shared
    @State private var making: Making?

    /// Mode when factories exist: Review Deck vs calm Overview.
    private enum Mode { case deck, overview }
    @State private var mode: Mode?
    /// Live details per factory, loaded from the engine (single source of truth with each factory's stream).
    @State private var details: [String: FactoriesGetResult] = [:]
    @State private var selectedJobId: String?
    /// Loaded brief, parsed inline diff, and UI states for the selected job in the deck.
    @State private var briefs: [String: FactoryBrief] = [:]
    @State private var diffs: [String: [DiffFile]] = [:]
    @State private var loadingDiff: Set<String> = []
    @State private var showEvidence = false
    @State private var changeNote = ""
    @State private var answerNote = ""
    @State private var editingBrief: FactoryJob?
    @State private var postingQuestion: FactoryJob?
    @State private var closingJob: FactoryJob?
    @State private var reading: FactoryReading?
    @State private var busy: Set<String> = []
    @State private var error: String?

    private struct Making: Identifiable {
        let project: String?
        var playbook: String?
        var id: String { "\(project ?? "")|\(playbook ?? "")" }
    }

    struct DiffFile: Identifiable, Hashable {
        let path: String
        let added: Int
        let removed: Int
        let lines: [DiffLine]
        var id: String { path }
    }

    struct DiffLine: Identifiable, Hashable {
        enum Kind { case context, add, remove, hunk }
        let idx: Int
        let kind: Kind
        let text: String
        var id: Int { idx }
    }

    private var factories: [Factory] {
        engine.factories.sorted {
            if ($0.state == .draft) != ($1.state == .draft) { return $1.state == .draft }
            let order = $0.projectName.localizedStandardCompare($1.projectName)
            return order == .orderedSame ? $0.createdAt < $1.createdAt : order == .orderedAscending
        }
    }

    private var allJobs: [FactoryJob] {
        factories.flatMap { details[$0.id]?.jobs ?? [] }
    }

    private var waitingJobs: [FactoryJob] {
        allJobs.filter { $0.status == .waitingYou || $0.status == .waitingAccept }
            .sorted { ($0.gate?.at ?? $0.updatedAt) < ($1.gate?.at ?? $1.updatedAt) }
    }

    private var workingJobs: [FactoryJob] {
        allJobs.filter { $0.status == .working || $0.status == .waitingCi }
            .sorted { $0.updatedAt > $1.updatedAt }
    }

    private var recentShipped: [FactoryJob] {
        allJobs.filter { $0.status == .shipped }
            .sorted { ($0.endedAt ?? $0.updatedAt) > ($1.endedAt ?? $1.updatedAt) }
    }

    private var selectedJob: FactoryJob? {
        if let id = selectedJobId, let found = waitingJobs.first(where: { $0.id == id }) { return found }
        return waitingJobs.first
    }

    private func factory(of job: FactoryJob) -> Factory? {
        engine.factories.first { $0.id == job.factory }
    }

    var body: some View {
        Group {
            if !engine.factories.isEmpty {
                if mode == .deck && !waitingJobs.isEmpty {
                    reviewDeck
                } else {
                    overview
                }
            } else if engine.factoryPlaybooks.isEmpty {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                empty
            }
        }
        .background(Color.dsWin)
        .task(id: "\(engine.factoriesGeneration) \(engine.factories.map(\.id).joined(separator: ","))") {
            await loadAllDetails()
        }
        .task(id: selectedJob?.id ?? "") {
            if let job = selectedJob { await loadSelectedAssets(job) }
        }
        .onAppear {
            takeRequest()
            takeFocus()
            if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "new" { making = Making(project: nil) }
        }
        .onChange(of: asked.waiting) { takeRequest() }
        .onChange(of: focus.wantsDeck) { takeFocus() }
        .sheet(item: $making) { m in
            NewFactorySheet(engine: engine, project: m.project, playbook: m.playbook, done: { made in
                making = nil
                if let made { item = .factory(made.id) }
            }, onOpenJob: { jobId in
                item = .factoryJob(jobId)
            })
        }
        .sheet(item: $reading) { r in
            FactoryReadSheet(title: r.title, text: r.text, monospaced: r.monospaced, markdown: r.markdown)
        }
        .sheet(item: $editingBrief) { job in
            FactoryTextSheet(title: "Edit the brief", note: "\(FactoryWords.fixer(job.stations)) gets the brief as you leave it here.", action: "Approve", text: briefs[job.id]?.text ?? "", monospaced: true) { text in
                editingBrief = nil
                if let text { answer(job, "edit", text: text) }
            }
        }
        .sheet(item: $postingQuestion) { job in
            FactoryTextSheet(title: "Ask on the issue", note: "It's posted on \(job.item.issue.map(\.name) ?? "the issue") as a comment, in your name, and this job ends.", action: "Post", text: job.gate?.question ?? "") { text in
                postingQuestion = nil
                if let text { answer(job, "post", text: text) }
            }
        }
        .confirmationDialog("Close the pull request?", isPresented: Binding { closingJob != nil } set: { if !$0 { closingJob = nil } }, presenting: closingJob) { job in
            Button("Close PR", role: .destructive) { answer(job, "close_pr") }
        } message: { _ in
            Text("It's closed on GitHub without merging, and the job ends. Its brief, evidence and changes stay in the job.")
        }
    }

    // MARK: State 1 — Day 0 (0 factories)

    private var empty: some View {
        NewFactoryView(
            engine: engine,
            onCancel: nil,
            onActivated: { made in item = .factory(made.id) },
            onOpenJob: { jobId in item = .factoryJob(jobId) }
        )
    }

    // MARK: State 2 — Calm Overview (0 waiting, or user chose All factories)

    private var overview: some View {
        VStack(spacing: 0) {
            PageHeader("Factories", subtitle: overviewSubtitle) {
                Button("New Factory…") { making = Making(project: nil) }.buttonStyle(PillStyle(kind: .outline))
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                    // Never reorganize the screen under your cursor when new work arrives while viewing Overview.
                    if !waitingJobs.isEmpty {
                        HStack(spacing: 10) {
                            WaitingDot()
                            Text("\(waitingJobs.count) \(waitingJobs.count == 1 ? "item" : "items") waiting on you")
                                .font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                            Spacer()
                            Button("Review") {
                                selectedJobId = waitingJobs.first?.id
                                withAnimation(.snappy(duration: 0.18)) { mode = .deck }
                            }
                            .buttonStyle(PillStyle(kind: .primary, compact: true))
                        }
                        .padding(.horizontal, 16).padding(.vertical, 12)
                        .settingsRows()
                    } else {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(workingJobs.isEmpty ? "All quiet" : "Nothing waiting on you")
                                .font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.dsFg)
                            Text(workingJobs.isEmpty
                                ? "Your factories are watching their sources. Add a change to any factory or label an issue to start."
                                : "\(workingJobs.count) \(workingJobs.count == 1 ? "job is" : "jobs are") working now. Pull requests will appear here when ready.")
                                .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                        }
                        .padding(.bottom, 4)
                    }

                    if !workingJobs.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            FactorySectionHead(title: "Working now")
                            VStack(spacing: 0) {
                                ForEach(Array(workingJobs.enumerated()), id: \.element.id) { i, job in
                                    if i > 0 { Divider() }
                                    Button { item = .factoryJob(job.id) } label: {
                                        HStack(spacing: 10) {
                                            StatusDot(status: job.status == .working ? .running : .idle)
                                            Text(job.item.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                                            Text([factory(of: job).map(FactoryWords.short), job.status == .waitingCi ? (FactoryWords.ci(job) ?? "waiting for CI") : FactoryWords.doing(job)].compactMap { $0 }.joined(separator: " · "))
                                                .font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                                            Spacer(minLength: 10)
                                            Text("\(FactoryWords.minutes(job.workMs)) min").font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                                            Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3)
                                        }
                                        .padding(.horizontal, 16).padding(.vertical, 11)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .settingsRows()
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        FactorySectionHead(title: "Your factories")
                        VStack(spacing: 0) {
                            ForEach(Array(factories.enumerated()), id: \.element.id) { i, f in
                                if i > 0 { Divider() }
                                overviewFactoryRow(f)
                            }
                        }
                        .settingsRows()
                    }

                    if !recentShipped.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            FactorySectionHead(title: "Recently shipped")
                            ForEach(recentShipped.prefix(5)) { job in
                                Button { item = .factoryJob(job.id) } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsGreen).frame(width: 14)
                                        Text(job.item.title).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
                                        Text("· \([factory(of: job).map(FactoryWords.short), FactoryWords.pr(job), FactoryLightsOutWords.merged(job)].compactMap { $0 }.joined(separator: " · "))")
                                            .font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).lineLimit(1)
                                        Spacer(minLength: 10)
                                        if let at = job.endedAt {
                                            Text(FactoryWords.time(at)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                                        }
                                    }
                                    .frame(height: 24)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(.horizontal, 40).padding(.top, 20).padding(.bottom, 40)
                .frame(maxWidth: 780, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
        }
    }

    private var overviewSubtitle: String {
        if !waitingJobs.isEmpty { return "\(waitingJobs.count) waiting · \(workingJobs.count) working" }
        if !workingJobs.isEmpty { return "Nothing waiting on you · \(workingJobs.count) working" }
        return "All quiet"
    }

    private func overviewFactoryRow(_ f: Factory) -> some View {
        Button { item = .factory(f.id) } label: {
            HStack(alignment: .center, spacing: 14) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text(FactoryWords.short(f))
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(f.state == .stopped ? Color.dsFg2 : Color.dsFg)
                        Text(f.projectName).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                        if f.state == .draft { TitleTag("Draft") }
                        if f.state == .stopped { TitleTag("Stopped") }
                    }
                    Text(factorySummaryLine(f)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                }
                Spacer(minLength: 12)
                if f.state == .stopped {
                    Button("Resume") {
                        Task { do { try await engine.resumeFactory(f.id) } catch { self.error = error.localizedDescription } }
                    }
                    .buttonStyle(PillStyle(kind: .toolbar, compact: true))
                } else {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(FactoryWords.mark(f)).font(.system(size: 12)).foregroundStyle(f.hold != nil ? Color.dsWarn : Color.dsFg2)
                        Text("Open ›").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    }
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 13)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func factorySummaryLine(_ f: Factory) -> String {
        let src = FactoryWords.sources(f).first ?? "Its queue"
        let live = f.state == .stopped ? "Stopped" : f.working > 0 ? "\(f.working) working\(f.queued > 0 ? ", \(f.queued) queued" : "")" : f.queued > 0 ? "\(f.queued) queued" : "Quiet"
        return "\(src) · \(FactoryWords.asksWords(f.preset)) · \(live)"
    }

    // MARK: State 3 — Cross-Factory Review Deck

    private var reviewDeck: some View {
        let prs = waitingJobs.filter { [.ship, .trial].contains($0.gate?.kind) }
        let questions = waitingJobs.filter { $0.gate?.kind == .clarify }
        let briefsWaiting = waitingJobs.filter { $0.gate?.kind == .brief }
        let others = waitingJobs.filter { ![.ship, .trial, .clarify, .brief].contains($0.gate?.kind) }

        return VStack(spacing: 0) {
            PageHeader("Factories", subtitle: "\(waitingJobs.count) waiting on you\(workingJobs.isEmpty ? "" : " · \(workingJobs.count) working")") {
                Button("All Factories") { withAnimation(.snappy(duration: 0.18)) { mode = .overview } }.buttonStyle(PillStyle())
                Button("New Factory…") { making = Making(project: nil) }.buttonStyle(PillStyle(kind: .outline))
            }
            HStack(spacing: 0) {
                // Left rail: grouped waiting items + compact Your factories footer
                VStack(spacing: 0) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if !prs.isEmpty { deckGroup("Ready to merge · \(prs.count)", prs) }
                            if !questions.isEmpty { deckGroup("A question · \(questions.count)", questions) }
                            if !briefsWaiting.isEmpty { deckGroup("Brief ready · \(briefsWaiting.count)", briefsWaiting) }
                            if !others.isEmpty { deckGroup("Needs a decision · \(others.count)", others) }
                        }
                        .padding(10)
                    }
                    Rectangle().fill(Color.dsLine).frame(height: 0.5)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Your factories").font(.system(size: 11.5, weight: .medium)).foregroundStyle(Color.dsFg3)
                            .padding(.horizontal, 8).padding(.top, 8).padding(.bottom, 4)
                        ForEach(factories) { f in
                            Button { item = .factory(f.id) } label: {
                                HStack(spacing: 8) {
                                    if f.working > 0 { StatusDot(status: .running) }
                                    Text(FactoryWords.short(f)).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
                                    Spacer(minLength: 6)
                                    Text(f.state == .stopped ? "Stopped" : f.working > 0 ? "\(f.working) working" : "Quiet")
                                        .font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                                    Image(systemName: "chevron.right").font(.system(size: 9)).foregroundStyle(Color.dsFg3)
                                }
                                .padding(.horizontal, 8).padding(.vertical, 5)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 4).padding(.bottom, 8)
                }
                .frame(width: 274)
                .background(Color.dsWin)

                Rectangle().fill(Color.dsLine).frame(width: 0.5)

                // Right stage: generic decision layout (summary -> attention -> rest -> inline diff -> sticky bar)
                if let job = selectedJob {
                    deckDetail(job)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
    }

    private func deckGroup(_ heading: String, _ jobs: [FactoryJob]) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(heading).font(.system(size: 11.5, weight: .medium)).foregroundStyle(Color.dsFg3).padding(.horizontal, 8).padding(.bottom, 2)
            ForEach(jobs) { job in
                let isSelected = selectedJob?.id == job.id
                Button {
                    selectedJobId = job.id
                    showEvidence = false
                    changeNote = ""
                    answerNote = ""
                } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 7) {
                            WaitingDot(size: 7)
                            Text(job.item.title).font(.system(size: 13, weight: isSelected ? .semibold : .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                        }
                        HStack(spacing: 5) {
                            Text(factory(of: job).map(FactoryWords.short) ?? "Factory").lineLimit(1)
                            if let diff = job.diff, !diff.isEmpty {
                                Text("· +\(diff.reduce(0) { $0 + $1.added }) −\(diff.reduce(0) { $0 + $1.removed })").font(.system(size: 11.5, design: .monospaced))
                            }
                        }
                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.leading, 14)
                        if let note = deckRailStatus(job) {
                            Text(note.text).font(.system(size: 11.5)).foregroundStyle(note.warn ? Color.dsWarn : Color.dsGreen).padding(.leading, 14)
                        }
                    }
                    .padding(.horizontal, 10).padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(isSelected ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func deckRailStatus(_ job: FactoryJob) -> (text: String, warn: Bool)? {
        guard [.ship, .trial].contains(job.gate?.kind) else { return nil }
        let issues = deckAttentionItems(job).count
        if issues > 0 { return ("\(issues) \(issues == 1 ? "thing" : "things") to look at", true) }
        return ("Proved", false)
    }

    private func deckAttentionItems(_ job: FactoryJob) -> [(title: String, detail: String)] {
        var out: [(String, String)] = []
        let glance = ShipGlance(job.evidence)
        if let because = job.gate?.because, !because.isEmpty {
            out.append(("Why it didn't merge on its own", because.joined(separator: " ")))
        }
        if !job.testsChanged.isEmpty {
            out.append((job.testsChanged.count == 1 ? "It changed an existing test" : "It changed \(job.testsChanged.count) existing tests", job.testsChanged.map { ($0 as NSString).lastPathComponent }.joined(separator: " · ") + ", shown first below"))
        }
        let remarks = job.reviewRemarks
        if !remarks.isEmpty {
            out.append((remarks.count == 1 ? "Review left a remark" : "Review left \(remarks.count) remarks", remarks.joined(separator: " · ")))
        }
        if let rules = job.rules, !FactoryRuleWords.broken(rules).isEmpty {
            let broken = FactoryRuleWords.broken(rules)
            out.append((broken.count == 1 ? "1 review rule broken" : "\(broken.count) review rules broken", broken.map(\.text).joined(separator: " · ")))
        }
        if !glance.look.isEmpty {
            out.append(("\(glance.look.count) \(glance.look.count == 1 ? "check needs" : "checks need") a look", glance.look.map(ShipGlance.heading).joined(separator: " · ")))
        }
        if let look = job.look, !look.reasons.isEmpty {
            out.append(("Worth a closer look", look.reasons.map { CloserLook.title($0.what) }.joined(separator: " · ")))
        }
        if let moved = job.baseMoved, moved.commits > 0 {
            out.append(("The base moved \(moved.commits) \(moved.commits == 1 ? "commit" : "commits")", "Update and merge brings it up to date and checks again."))
        }
        if job.mainFailing != nil {
            out.append(("Main branch is failing on GitHub", "Merge is disabled until main passes."))
        }
        return out
    }

    @ViewBuilder private func deckDetail(_ job: FactoryJob) -> some View {
        switch job.gate?.kind {
        case .ship, .trial: deckShipDetail(job)
        case .clarify: deckClarifyDetail(job)
        case .brief: deckBriefDetail(job)
        case .accept: deckAcceptDetail(job)
        default: deckGenericDetail(job)
        }
    }

    private func deckShipDetail(_ job: FactoryJob) -> some View {
        let brief = briefs[job.id]
        let glance = ShipGlance(job.evidence)
        let attention = deckAttentionItems(job)
        let sortedDiff = prioritizedDiff(job)
        let restLine = [
            glance.provedLine,
            job.ci?.summary == .passing ? "CI passed" : nil,
            job.reviewClear ? "Review found nothing" : nil,
        ].compactMap { $0 }.joined(separator: " · ")

        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(job.item.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.dsFg)
                        Spacer(minLength: 10)
                        if let f = factory(of: job) {
                            Button(FactoryWords.short(f)) { item = .factory(f.id) }.buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                        }
                        if let pr = job.pr, let url = FactoryWords.link(pr.url) {
                            Button("\(FactoryWords.pr(job) ?? "PR") ↗") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 12.5))
                        }
                        Button("Open Job ›") { item = .factoryJob(job.id) }.buttonStyle(.link).font(.system(size: 12.5))
                    }
                    if let summary = brief?.summary, !summary.isEmpty {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(Inline.attributed(summary)).font(.system(size: 13.5)).foregroundStyle(Color.dsFg).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
                            if job.brief?.byItself == true, let brief {
                                HStack(spacing: 6) {
                                    Text("Started on its own brief ·").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                                    Button("Read it") { reading = FactoryReading(title: "The brief", text: brief.text, markdown: true) }.buttonStyle(.link).font(.system(size: 12))
                                }
                            }
                        }
                    }
                    // What to look at first
                    if !attention.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(Array(attention.enumerated()), id: \.offset) { _, a in
                                HStack(alignment: .firstTextBaseline, spacing: 8) {
                                    WaitingDot(size: 7)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(a.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                                        Text(a.detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                        }
                        .padding(.horizontal, 12).padding(.vertical, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    // One quiet grey line for everything else + expandable Evidence
                    HStack(spacing: 6) {
                        if attention.isEmpty {
                            Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsGreen)
                        } else {
                            Text("The rest:").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                        }
                        Text(restLine.isEmpty ? "Ready to review" : restLine).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                        Text("·").foregroundStyle(Color.dsFg3)
                        Button(showEvidence ? "Hide evidence" : "Evidence and details") {
                            withAnimation(.snappy(duration: 0.18)) { showEvidence.toggle() }
                        }
                        .buttonStyle(.link).font(.system(size: 12.5))
                        Spacer()
                    }
                    if showEvidence {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(job.evidence.enumerated()), id: \.offset) { _, e in
                                let r = brief?.requirement(e.requirement)
                                HStack(alignment: .firstTextBaseline, spacing: 8) {
                                    EvidenceMark(result: FactoryScenarios.mark(e))
                                    Text(e.requirement == "project" ? "Project check" : r?.text ?? e.how)
                                        .font(.system(size: 12)).foregroundStyle(Color.dsFg)
                                    Spacer()
                                    if !e.output.isEmpty {
                                        Button("Output") { openFile(job, name: e.output, title: "Evidence", monospaced: true) }.buttonStyle(.link).font(.system(size: 12))
                                    }
                                }
                            }
                            HStack(spacing: 12) {
                                Button("Read Review") { openFile(job, name: "review.md", title: "The review", monospaced: false) }.buttonStyle(.link).font(.system(size: 12))
                                if let brief {
                                    Button("Read Full Brief") { reading = FactoryReading(title: "The brief", text: brief.text, markdown: true) }.buttonStyle(.link).font(.system(size: 12))
                                }
                            }
                            .padding(.top, 4)
                        }
                        .padding(12)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    // Inline Diff (flagged files first, zero modals!)
                    if loadingDiff.contains(job.id) {
                        HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Loading diff…").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                            .padding(.vertical, 10)
                    } else if !sortedDiff.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            ForEach(sortedDiff) { file in
                                diffCard(file, flagged: isFlaggedFile(file.path, in: job))
                            }
                        }
                    }
                }
                .padding(.horizontal, 24).padding(.vertical, 18)
            }
            // Sticky bottom decision bar with Merge ⌘↩
            VStack(spacing: 0) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 8) {
                    TextField("", text: $changeNote, prompt: Text("Ask for a change…").foregroundStyle(Color.dsFg3))
                        .textFieldStyle(.plain).font(.system(size: 13))
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                        .onSubmit {
                            let note = changeNote.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !note.isEmpty else { return }
                            changeNote = ""
                            answer(job, "send_back", text: note)
                        }
                    if job.trial != true {
                        Button("Close") { closingJob = job }.buttonStyle(PillStyle())
                    }
                    if job.gate?.answers.contains("update_merge") == true {
                        Button("Update and Merge") { answer(job, "update_merge") }
                            .buttonStyle(PillStyle(kind: .primary))
                            .disabled(busy.contains(job.id) || job.mainFailing != nil)
                            .keyboardShortcut(.return, modifiers: .command)
                    } else if job.gate?.answers.contains("merge") == true {
                        Button("Merge ⌘↩") { answer(job, "merge") }
                            .buttonStyle(PillStyle(kind: .primary))
                            .disabled(busy.contains(job.id) || job.mainFailing != nil)
                            .keyboardShortcut(.return, modifiers: .command)
                    } else {
                        Button("Open Job") { item = .factoryJob(job.id) }.buttonStyle(PillStyle(kind: .primary))
                    }
                }
                .padding(.horizontal, 20).padding(.vertical, 11)
                .background(Color.dsCard)
                .disabled(busy.contains(job.id))
            }
        }
    }

    private func diffCard(_ file: DiffFile, flagged: String?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(file.path).font(.system(size: 12, weight: .medium, design: .monospaced)).foregroundStyle(Color.dsFg).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 8)
                if let flagged {
                    Text(flagged).font(.system(size: 11.5)).foregroundStyle(Color.dsWarn)
                }
                Text("+\(file.added) −\(file.removed)").font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg2)
            }
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Color.dsCardField)
            Rectangle().fill(Color.dsLine).frame(height: 0.5)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(file.lines.prefix(80)) { line in
                    Text(verbatim: line.text)
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(line.kind == .add ? Color.dsGreen : line.kind == .remove ? Color.dsRed : Color.dsFg2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12).padding(.vertical, 1.5)
                        .background(line.kind == .add ? Color.dsGreen.opacity(0.08) : line.kind == .remove ? Color.dsRed.opacity(0.08) : .clear)
                }
                if file.lines.count > 80 {
                    Text("… \(file.lines.count - 80) more lines").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                }
            }
            .padding(.vertical, 4)
            .textSelection(.enabled)
        }
        .settingsRows()
    }

    private func deckClarifyDetail(_ job: FactoryJob) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        HStack(spacing: 7) {
                            WaitingDot(size: 7)
                            Text([factory(of: job).map(FactoryWords.short), job.item.issue?.name, "a question before coding"].compactMap { $0 }.joined(separator: " · "))
                                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                        }
                        Spacer()
                        Button("Open Job ›") { item = .factoryJob(job.id) }.buttonStyle(.link).font(.system(size: 12.5))
                    }
                    Text(job.item.title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.dsFg)
                    Text(Inline.attributed(job.gate?.question ?? job.gate?.title ?? ""))
                        .font(.system(size: 14)).foregroundStyle(Color.dsFg).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                    if let options = job.gate?.options, !options.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(Array(options.enumerated()), id: \.offset) { idx, option in
                                Button {
                                    answer(job, "answer", text: option)
                                } label: {
                                    HStack(spacing: 10) {
                                        Text(option).font(.system(size: 13)).foregroundStyle(Color.dsFg).multilineTextAlignment(.leading)
                                        Spacer(minLength: 8)
                                        Text("\(idx + 1)").font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg3)
                                    }
                                    .padding(.horizontal, 14).padding(.vertical, 10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .disabled(busy.contains(job.id))
                        .padding(.top, 4)
                    }
                }
                .padding(24)
            }
            VStack(spacing: 0) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 8) {
                    TextField("", text: $answerNote, prompt: Text("Or answer in your words…").foregroundStyle(Color.dsFg3))
                        .textFieldStyle(.plain).font(.system(size: 13))
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                        .onSubmit { sendClarifyAnswer(job) }
                    if job.gate?.answers.contains("post") == true {
                        Button("Ask on GitHub") { postingQuestion = job }.buttonStyle(PillStyle())
                    }
                    Button("Decline") { answer(job, "decline") }.buttonStyle(PillStyle())
                    Button("Send") { sendClarifyAnswer(job) }
                        .buttonStyle(PillStyle(kind: .primary))
                        .disabled(answerNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 20).padding(.vertical, 11)
                .background(Color.dsCard)
                .disabled(busy.contains(job.id))
            }
        }
    }

    private func sendClarifyAnswer(_ job: FactoryJob) {
        let text = answerNote.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        answerNote = ""
        answer(job, "answer", text: text)
    }

    private func deckBriefDetail(_ job: FactoryJob) -> some View {
        let brief = briefs[job.id]
        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text("Brief ready · \(job.item.title)").font(.system(size: 16, weight: .semibold))
                        Spacer()
                        Button("Open Job ›") { item = .factoryJob(job.id) }.buttonStyle(.link).font(.system(size: 12.5))
                    }
                    if let because = job.gate?.because, !because.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Paused to ask you").font(.system(size: 12, weight: .semibold))
                            ForEach(because, id: \.self) { Text.withCode($0, size: 12).fixedSize(horizontal: false, vertical: true) }
                        }
                        .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    if let brief { FactoryBriefBody(brief: brief) } else { ProgressView().controlSize(.small) }
                }
                .padding(24)
            }
            VStack(spacing: 0) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 8) {
                    Spacer()
                    Button("Decline") { answer(job, "decline") }.buttonStyle(PillStyle())
                    Button("Edit") { editingBrief = job }.buttonStyle(PillStyle(kind: .toolbar)).disabled(brief == nil)
                    Button("Approve ⌘↩") { answer(job, "approve") }
                        .buttonStyle(PillStyle(kind: .primary))
                        .keyboardShortcut(.return, modifiers: .command)
                }
                .padding(.horizontal, 20).padding(.vertical, 11)
                .background(Color.dsCard)
                .disabled(busy.contains(job.id))
            }
        }
    }

    private func deckAcceptDetail(_ job: FactoryJob) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Accept · \(job.item.title)").font(.system(size: 16, weight: .semibold))
                    Text(job.gate?.title ?? "Read it yourself before any model sees it.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    Text(job.item.body.isEmpty ? "(no description)" : job.item.body)
                        .font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled)
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .padding(24)
            }
            VStack(spacing: 0) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 8) {
                    Spacer()
                    Button("Decline") { answer(job, "decline") }.buttonStyle(PillStyle())
                    Button("Accept ⌘↩") { answer(job, "accept") }
                        .buttonStyle(PillStyle(kind: .primary))
                        .keyboardShortcut(.return, modifiers: .command)
                }
                .padding(.horizontal, 20).padding(.vertical, 11)
                .background(Color.dsCard)
                .disabled(busy.contains(job.id))
            }
        }
    }

    private func deckGenericDetail(_ job: FactoryJob) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("\(FactoryWords.gate(job.gate?.kind ?? .ship)) · \(job.item.title)").font(.system(size: 16, weight: .semibold))
            Text(job.gate?.title ?? "").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            Button("Open Job") { item = .factoryJob(job.id) }.buttonStyle(PillStyle(kind: .primary))
            Spacer()
        }
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Diff parsing and sorting (flagged files first)

    private func isFlaggedFile(_ path: String, in job: FactoryJob) -> String? {
        if job.testsChanged.contains(path) { return "Existing test changed" }
        if let look = job.look, CloserLook.paths(look).contains(path) { return "Worth a closer look" }
        return nil
    }

    private func prioritizedDiff(_ job: FactoryJob) -> [DiffFile] {
        let raw = diffs[job.id] ?? []
        return raw.sorted { a, b in
            let fa = isFlaggedFile(a.path, in: job) != nil ? 0 : 1
            let fb = isFlaggedFile(b.path, in: job) != nil ? 0 : 1
            return fa < fb
        }
    }

    private static func parseUnifiedDiff(_ raw: String) -> [DiffFile] {
        var files: [DiffFile] = []
        var currentPath: String?
        var lines: [DiffLine] = []
        var added = 0
        var removed = 0
        var idx = 0

        func flush() {
            if let path = currentPath {
                files.append(DiffFile(path: path, added: added, removed: removed, lines: lines))
            }
            currentPath = nil
            lines = []
            added = 0
            removed = 0
            idx = 0
        }

        for line in raw.components(separatedBy: .newlines) {
            if line.hasPrefix("diff --git ") {
                flush()
                let parts = line.split(separator: " ")
                if let last = parts.last {
                    let s = String(last)
                    currentPath = s.hasPrefix("b/") ? String(s.dropFirst(2)) : s
                }
                continue
            }
            guard currentPath != nil else { continue }
            if line.hasPrefix("index ") || line.hasPrefix("--- ") || line.hasPrefix("+++ ") || line.hasPrefix("new file") || line.hasPrefix("deleted file") { continue }
            if line.hasPrefix("@@") {
                lines.append(DiffLine(idx: idx, kind: .hunk, text: line)); idx += 1
            } else if line.hasPrefix("+") {
                added += 1; lines.append(DiffLine(idx: idx, kind: .add, text: line)); idx += 1
            } else if line.hasPrefix("-") {
                removed += 1; lines.append(DiffLine(idx: idx, kind: .remove, text: line)); idx += 1
            } else if !line.isEmpty {
                lines.append(DiffLine(idx: idx, kind: .context, text: line)); idx += 1
            }
        }
        flush()
        return files
    }

    // MARK: Data loading and actions

    private func loadAllDetails() async {
        var updated: [String: FactoriesGetResult] = [:]
        for f in engine.factories {
            if let got = await engine.factory(f.id) { updated[f.id] = got }
        }
        details = updated
        // Initial mode choice on first load only; never auto-jump from .overview -> .deck when new items arrive.
        if mode == nil {
            mode = waitingJobs.isEmpty ? .overview : .deck
        } else if mode == .deck && waitingJobs.isEmpty {
            mode = .overview
        }
        if let job = selectedJob { await loadSelectedAssets(job) }
    }

    private func loadSelectedAssets(_ job: FactoryJob) async {
        if briefs[job.id] == nil, [.brief, .ship, .trial, .plan].contains(job.gate?.kind) {
            if let text = await engine.factoryFile(job: job.id, name: "job.md") { briefs[job.id] = FactoryBrief(text) }
        }
        if diffs[job.id] == nil, [.ship, .trial].contains(job.gate?.kind), !loadingDiff.contains(job.id) {
            loadingDiff.insert(job.id)
            defer { loadingDiff.remove(job.id) }
            if let raw = try? await engine.factoryDiff(job: job.id) {
                diffs[job.id] = Self.parseUnifiedDiff(raw)
            }
        }
    }

    private func openFile(_ job: FactoryJob, name: String, title: String, monospaced: Bool) {
        Task {
            let text = await engine.factoryFile(job: job.id, name: name) ?? ""
            reading = FactoryReading(title: title, text: text, monospaced: monospaced, markdown: !monospaced)
        }
    }

    private func answer(_ job: FactoryJob, _ ans: String, text: String? = nil) {
        busy.insert(job.id)
        let currentOrder = waitingJobs.map(\.id)
        let nextId = currentOrder.first { $0 != job.id }
        Task {
            defer { busy.remove(job.id) }
            do {
                try await engine.answerFactoryGate(job: job, answer: ans, text: text)
                error = nil
                selectedJobId = nextId
                await loadAllDetails()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func takeRequest() {
        guard asked.waiting else { return }
        asked.waiting = false
        making = Making(project: asked.project)
    }

    private func takeFocus() {
        guard focus.wantsDeck else { return }
        let req = focus.take()
        if let jobId = req.jobId { selectedJobId = jobId }
        if !waitingJobs.isEmpty || req.jobId != nil { mode = .deck }
    }
}

/// A stop on a factory's line: the line comes in on its left and goes on to its right.
struct FactoryLineMark<Stop: View>: View {
    let first: Bool
    let last: Bool
    @ViewBuilder var stop: Stop

    var body: some View {
        HStack(spacing: 0) {
            Rectangle().fill(first ? .clear : Color.dsLine).frame(height: 1)
            stop
            Rectangle().fill(last ? .clear : Color.dsLine).frame(height: 1)
        }
    }
}

struct FactoryEmptyStop: View {
    let size: CGFloat
    var body: some View { Circle().strokeBorder(Color.dsFg3, lineWidth: 1).frame(width: size, height: size) }
}

/// A project's settings (§5.1): the factories that work there, and New Factory with the project chosen.
struct ProjectFactoriesLink: View {
    let engine: EngineController
    let project: ProjectInfo
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let mine = engine.factories.filter { $0.project == project.id }
        VStack(alignment: .leading, spacing: 10) {
            Text(mine.isEmpty ? "A factory takes work in, from issues or a queue, and ships it as pull requests you merge. None works here yet." : "Each takes work in and ships it as pull requests you merge.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            ForEach(mine) { f in
                Button { open(.factory(f.id)) } label: {
                    HStack(spacing: 8) {
                        Text(FactoryWords.short(f)).font(.system(size: 13)).foregroundStyle(f.state == .active ? Color.dsFg : Color.dsFg2).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(FactoryWords.state(f)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            HStack(spacing: 16) {
                if !mine.isEmpty { Button("\(mine.count) \(mine.count == 1 ? "factory works" : "factories work") here ›") { open(.factories) } }
                Button("New Factory…", action: new)
            }
            .buttonStyle(.plain).foregroundStyle(Color.accentColor).font(.system(size: 12))
        }
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "from-project" { new() } }
    }

    private func new() {
        dismiss()
        Task {
            try? await Task.sleep(for: .milliseconds(400))
            NewFactoryRequest.open(project: project.id)
        }
    }

    private func open(_ item: SidebarItem) {
        dismiss()
        NotificationCenter.default.post(name: .selectItem, object: item.raw)
    }
}

/// Factories turned off (docs/spec/56 SF43) with one of their pages open: it isn't there any more.
struct LeavesFactories: ViewModifier {
    let engine: EngineController
    @Binding var item: SidebarItem

    func body(content: Content) -> some View {
        content.onChange(of: engine.factoriesOn) { _, on in
            guard !on else { return }
            switch item {
            case .factories, .factory, .factoryJob: item = .home
            default: break
            }
        }
    }
}

/// Asking for the New Factory sheet from anywhere: it opens on Factories.
@MainActor @Observable final class NewFactoryRequest {
    static let shared = NewFactoryRequest()
    var waiting = false
    private(set) var project: String?

    static func open(project: String? = nil) {
        shared.project = project
        shared.waiting = true
        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.factories.raw)
    }
}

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

/// Factories: opens to All Factories (`SectionPage`, matching Library and Automations) by default, with a one-click
/// entry into the Review Deck when items are waiting. Only enters the Review Deck directly when explicitly opened from
/// Home's grouped row, a notification, or a factory card's Review button.
struct FactoriesPage: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var asked = NewFactoryRequest.shared
    @State private var focus = FactoryReviewFocus.shared
    @State private var making: Making?

    /// Default is always `.overview` (All factories), including when navigating Back from a factory.
    private enum Mode { case overview, deck }
    @State private var mode: Mode = .overview
    /// Live details per factory, loaded from the engine (single source of truth with each factory's stream).
    @State private var details: [String: FactoriesGetResult] = [:]
    @State private var selectedJobId: String?
    /// Loaded brief, parsed inline diff, and progressive-disclosure state for the selected job in the deck.
    @State private var briefs: [String: FactoryBrief] = [:]
    @State private var diffs: [String: [DiffFile]] = [:]
    @State private var loadingDiff: Set<String> = []
    /// Which version of each job (`updatedAt`) its brief and diff were loaded for.
    @State private var loadedVersion: [String: String] = [:]
    @State private var showDiff = false
    @State private var showEvidence = false
    /// What you're writing to each job ("Ask for a change…", an answer in your words), by job: a note never goes to
    /// another job when the one you were on leaves the deck.
    @State private var changeNotes: [String: String] = [:]
    @State private var answerNotes: [String: String] = [:]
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
        .task(id: "\(selectedJob?.id ?? "") \(selectedJob?.updatedAt ?? "")") {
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

    // MARK: State 2 — All Factories (default SectionPage, matching Library and Automations)

    private var overview: some View {
        SectionPage(
            title: "Factories",
            state: overviewStateLine,
            waits: !waitingJobs.isEmpty,
            tag: "Experimental"
        ) {
            if !waitingJobs.isEmpty {
                Button("Review (\(waitingJobs.count))") {
                    openDeck(on: waitingJobs.first?.id)
                }
                .buttonStyle(PillStyle(kind: .primary))
            }
            Button("New Factory…") { making = Making(project: nil) }
                .buttonStyle(PillStyle(kind: .outline))
        } content: {
            if let error {
                Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).padding(.top, 12).padding(.leading, 12)
            }

            // Waiting on you: clicking any item jumps straight into the Review Deck on that item.
            if !waitingJobs.isEmpty {
                SectionGroupLabel("Waiting on you", waits: true)
                VStack(spacing: 0) {
                    ForEach(Array(waitingJobs.enumerated()), id: \.element.id) { i, job in
                        if i > 0 { Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.leading, 16) }
                        Button { openDeck(on: job.id) } label: {
                            HStack(spacing: 12) {
                                WaitingDot(size: 7)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(job.item.title)
                                        .font(.system(size: 13.5, weight: .medium))
                                        .foregroundStyle(Color.dsFg)
                                        .lineLimit(1)
                                    Text([factory(of: job).map(FactoryWords.short), waitingKindLabel(job)].compactMap { $0 }.joined(separator: " · "))
                                        .font(.system(size: 12))
                                        .foregroundStyle(Color.dsFg2)
                                        .lineLimit(1)
                                }
                                Spacer(minLength: 10)
                                Text("Review").font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.accentColor)
                                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .softCard()
            }

            // Working now
            if !workingJobs.isEmpty {
                SectionGroupLabel("Working now")
                VStack(spacing: 2) {
                    ForEach(workingJobs) { job in
                        Button { item = .factoryJob(job.id) } label: {
                            HStack(spacing: 12) {
                                StatusDot(status: job.status == .working ? .running : .idle)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(job.item.title).font(.system(size: 13.5, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                                    Text([factory(of: job).map(FactoryWords.short), job.status == .waitingCi ? (FactoryWords.ci(job) ?? "waiting for CI") : FactoryWords.doing(job)].compactMap { $0 }.joined(separator: " · "))
                                        .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                                }
                                Spacer(minLength: 10)
                                Text("\(FactoryWords.minutes(job.workMs)) min").font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                            }
                            .sectionRow(height: 52)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Your factories
            SectionGroupLabel("Your factories")
            VStack(spacing: 2) {
                ForEach(factories) { f in
                    overviewFactoryRow(f)
                }
            }

            // Recently shipped
            if !recentShipped.isEmpty {
                SectionGroupLabel("Recently shipped")
                VStack(spacing: 2) {
                    ForEach(recentShipped.prefix(5)) { job in
                        Button { item = .factoryJob(job.id) } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "checkmark").font(.system(size: 10.5, weight: .bold)).foregroundStyle(Color.dsGreen).frame(width: 14)
                                Text(job.item.title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                                Text("· \([factory(of: job).map(FactoryWords.short), FactoryWords.pr(job), FactoryLightsOutWords.merged(job)].compactMap { $0 }.joined(separator: " · "))")
                                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                                Spacer(minLength: 10)
                                if let at = job.endedAt {
                                    Text(FactoryWords.time(at)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                                }
                            }
                            .sectionRow(height: 40)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private var overviewStateLine: String {
        if !waitingJobs.isEmpty {
            var parts = ["\(waitingJobs.count) waiting on you"]
            if !workingJobs.isEmpty { parts.append("\(workingJobs.count) working") }
            return parts.joined(separator: " · ")
        }
        if !workingJobs.isEmpty {
            return "\(workingJobs.count) \(workingJobs.count == 1 ? "job" : "jobs") working now"
        }
        return "\(factories.count) \(factories.count == 1 ? "factory" : "factories") · All quiet"
    }

    private func waitingKindLabel(_ job: FactoryJob) -> String {
        switch job.gate?.kind {
        case .ship: return FactoryWords.pr(job).map { "\($0) ready to merge" } ?? "Ready to merge"
        case .trial: return "Trial ready to review"
        case .clarify: return "A question before coding"
        case .brief: return "Brief ready"
        case .accept: return "Needs approval before starting"
        default: return FactoryWords.gate(job.gate?.kind ?? .ship)
        }
    }

    private func overviewFactoryRow(_ f: Factory) -> some View {
        Button { item = .factory(f.id) } label: {
            HStack(alignment: .center, spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .fill(Color.dsCard)
                        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                    Image(systemName: "shippingbox")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(f.state == .stopped ? Color.dsFg3 : Color.dsFg2)
                }
                .frame(width: 34, height: 34)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Text(FactoryWords.short(f))
                            .font(.system(size: 13.5, weight: .medium))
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
                    Text(FactoryWords.mark(f))
                        .font(.system(size: 12))
                        .foregroundStyle(f.hold != nil ? Color.dsWarn : Color.dsFg2)
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                }
            }
            .sectionRow(height: 60)
        }
        .buttonStyle(.plain)
    }

    private func factorySummaryLine(_ f: Factory) -> String {
        let src = FactoryWords.sources(f).first ?? "Its queue"
        let live = f.state == .stopped ? "Stopped" : f.working > 0 ? "\(f.working) working\(f.queued > 0 ? ", \(f.queued) queued" : "")" : f.queued > 0 ? "\(f.queued) queued" : "Quiet"
        return "\(src) · \(FactoryWords.asksWords(f.preset)) · \(live)"
    }

    private func openDeck(on jobId: String?) {
        selectedJobId = jobId ?? waitingJobs.first?.id
        showDiff = false
        showEvidence = false
        withAnimation(.easeOut(duration: 0.15)) { mode = .deck }
    }

    // MARK: State 3 — Cross-Factory Review Deck

    private var reviewDeck: some View {
        let prs = waitingJobs.filter { [.ship, .trial].contains($0.gate?.kind) }
        let questions = waitingJobs.filter { $0.gate?.kind == .clarify }
        let briefsWaiting = waitingJobs.filter { $0.gate?.kind == .brief }
        let others = waitingJobs.filter { ![.ship, .trial, .clarify, .brief].contains($0.gate?.kind) }

        return VStack(spacing: 0) {
            PageHeader {
                HStack(spacing: 8) {
                    Button {
                        withAnimation(.easeOut(duration: 0.15)) { mode = .overview }
                    } label: {
                        Label("Factories", systemImage: "chevron.left").font(.system(size: 13))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Color.dsFg2)
                    .help("Back to all factories")
                    .keyboardShortcut(.cancelAction)
                    Text("Review").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                    Text("\(waitingJobs.count) waiting").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                }
            } actions: {
                Button("New Factory…") { making = Making(project: nil) }.buttonStyle(PillStyle(kind: .outline))
            }
            .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }

            HStack(spacing: 0) {
                // Left rail: grouped waiting items + compact Your factories links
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
                .frame(width: 268)
                .background(Color.dsWin)

                Rectangle().fill(Color.dsLine).frame(width: 0.5)

                // Right stage: high-level human summary first, technical details expandable on demand
                if let job = selectedJob {
                    deckDetail(job)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color.dsCard)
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
                    showDiff = false
                    showEvidence = false
                } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 7) {
                            WaitingDot(size: 7)
                            Text(job.item.title).font(.system(size: 13, weight: isSelected ? .semibold : .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                        }
                        HStack(spacing: 5) {
                            Text(factory(of: job).map(FactoryWords.short) ?? "Factory").lineLimit(1)
                            if let pr = FactoryWords.pr(job) {
                                Text("· \(pr)")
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
        return ("Checked and ready", false)
    }

    private func deckAttentionItems(_ job: FactoryJob) -> [(title: String, detail: String, revealsDiff: Bool)] {
        var out: [(String, String, Bool)] = []
        let glance = ShipGlance(job.evidence)
        if let because = job.gate?.because, !because.isEmpty {
            out.append(("Why it didn't merge on its own", because.joined(separator: " "), false))
        }
        if !job.testsChanged.isEmpty {
            out.append((
                job.testsChanged.count == 1 ? "It changed an existing test" : "It changed \(job.testsChanged.count) existing tests",
                job.testsChanged.map { ($0 as NSString).lastPathComponent }.joined(separator: " · "),
                true
            ))
        }
        let remarks = job.reviewRemarks
        if !remarks.isEmpty {
            out.append((remarks.count == 1 ? "Review left a note for you" : "Review left \(remarks.count) notes for you", remarks.joined(separator: " · "), false))
        }
        if let rules = job.rules, !FactoryRuleWords.broken(rules).isEmpty {
            let broken = FactoryRuleWords.broken(rules)
            out.append((broken.count == 1 ? "1 review rule wasn't met" : "\(broken.count) review rules weren't met", broken.map(\.text).joined(separator: " · "), false))
        }
        if !glance.look.isEmpty {
            out.append(("\(glance.look.count) \(glance.look.count == 1 ? "check needs" : "checks need") a look", glance.look.map(ShipGlance.heading).joined(separator: " · "), false))
        }
        if let look = job.look, !look.reasons.isEmpty {
            out.append(("Worth a closer look", look.reasons.map { CloserLook.title($0.what) }.joined(separator: " · "), true))
        }
        if let moved = job.baseMoved, moved.commits > 0 {
            out.append(("The base branch moved \(moved.commits) \(moved.commits == 1 ? "commit" : "commits")", "Update and merge brings it up to date and checks again.", false))
        }
        if job.mainFailing != nil {
            out.append(("Main branch is failing on GitHub", "Merge is disabled until main passes.", false))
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

    /// High-level human briefing first (what changed, anything to check, plain-English checklist of what was verified),
    /// with code diff and raw technical evidence cleanly expandable right below on demand.
    private func deckShipDetail(_ job: FactoryJob) -> some View {
        let brief = briefs[job.id]
        let glance = ShipGlance(job.evidence)
        let attention = deckAttentionItems(job)
        let sortedDiff = prioritizedDiff(job)
        let totalAdded = job.diff?.reduce(0) { $0 + $1.added } ?? sortedDiff.reduce(0) { $0 + $1.added }
        let totalRemoved = job.diff?.reduce(0) { $0 + $1.removed } ?? sortedDiff.reduce(0) { $0 + $1.removed }
        let fileCount = job.diff?.count ?? sortedDiff.count
        let statusBits = [
            glance.provedLine,
            job.ci?.summary == .passing ? "CI passed" : nil,
            job.reviewClear ? "Review found nothing" : nil,
        ].compactMap { $0 }.joined(separator: " · ")

        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }

                    // 1. Breadcrumb + Title + Natural explanation of what changed
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            if let f = factory(of: job) {
                                Button(FactoryWords.short(f)) { item = .factory(f.id) }
                                    .buttonStyle(.plain)
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(Color.dsFg2)
                                Text("· \(f.projectName)").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                            }
                            if let pr = job.pr, let url = FactoryWords.link(pr.url) {
                                Text("·").foregroundStyle(Color.dsFg3)
                                Button("\(FactoryWords.pr(job) ?? "Pull request") ↗") { NSWorkspace.shared.open(url) }
                                    .buttonStyle(.link)
                                    .font(.system(size: 12.5))
                            }
                            Spacer()
                            Button("Open Job ›") { item = .factoryJob(job.id) }
                                .buttonStyle(.link)
                                .font(.system(size: 12.5))
                        }

                        Text(job.item.title)
                            .font(.system(size: 20, weight: .semibold)).tracking(-0.4)
                            .foregroundStyle(Color.dsFg)

                        if let what = brief?.changes, !what.isEmpty {
                            Text(Inline.attributed(what))
                                .font(.system(size: 14))
                                .foregroundStyle(Color.dsFg)
                                .lineSpacing(3.5)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.top, 2)
                        }
                        if job.brief?.byItself == true, let brief {
                            HStack(spacing: 6) {
                                Text("Started on its own brief ·").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                                Button("Read the brief") { reading = FactoryReading(title: "The brief", text: brief.text, markdown: true) }
                                    .buttonStyle(.link).font(.system(size: 12))
                            }
                        }
                    }

                    // 2. What needs a human look (only when there's actually something to check)
                    if !attention.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Worth a look before merging")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(Color.dsFg)
                            ForEach(Array(attention.enumerated()), id: \.offset) { _, a in
                                HStack(alignment: .firstTextBaseline, spacing: 8) {
                                    WaitingDot(size: 7)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(a.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                                        Text(a.detail).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                                    }
                                    Spacer(minLength: 8)
                                    if a.revealsDiff {
                                        Button(showDiff ? "Hide code" : "See code") {
                                            withAnimation(.easeOut(duration: 0.15)) { showDiff.toggle() }
                                        }
                                        .buttonStyle(.link).font(.system(size: 12))
                                    }
                                }
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    // 3. What was verified (plain-English checklist, zero shell commands)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("What was checked")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(Color.dsFg2)
                        VStack(alignment: .leading, spacing: 0) {
                            let reqEvidence = job.evidence.filter { $0.requirement != "project" }
                            if !reqEvidence.isEmpty {
                                ForEach(Array(reqEvidence.enumerated()), id: \.offset) { i, e in
                                    if i > 0 { Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.leading, 34) }
                                    let r = brief?.requirement(e.requirement)
                                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                                        EvidenceMark(result: FactoryScenarios.mark(e))
                                        Text(r?.text ?? e.how)
                                            .font(.system(size: 13))
                                            .foregroundStyle(Color.dsFg)
                                            .fixedSize(horizontal: false, vertical: true)
                                        Spacer(minLength: 8)
                                    }
                                    .padding(.horizontal, 14).padding(.vertical, 10)
                                }
                                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                            }
                            HStack(spacing: 8) {
                                Image(systemName: attention.isEmpty ? "checkmark.circle.fill" : "info.circle")
                                    .font(.system(size: 12))
                                    .foregroundStyle(attention.isEmpty ? Color.dsGreen : Color.dsFg2)
                                Text(statusBits.isEmpty ? "Ready for your review" : statusBits)
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(Color.dsFg2)
                                Spacer()
                            }
                            .padding(.horizontal, 14).padding(.vertical, 10)
                            .background(Color.dsWin.opacity(0.6))
                        }
                        .settingsRows()
                    }

                    // 4. Files changed (clean summary first, full code diff expands in 1 click)
                    if fileCount > 0 {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text("Files changed")
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(Color.dsFg2)
                                Text("· \(fileCount) \(fileCount == 1 ? "file" : "files") · +\(totalAdded) −\(totalRemoved)")
                                    .font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                                Spacer()
                                Button(showDiff ? "Hide code diff" : "Show code diff") {
                                    withAnimation(.easeOut(duration: 0.15)) { showDiff.toggle() }
                                }
                                .buttonStyle(.link).font(.system(size: 12.5))
                            }

                            if !showDiff {
                                let files = sortedDiff.isEmpty
                                    ? (job.diff ?? []).map { ($0.path, $0.added, $0.removed) }
                                    : sortedDiff.map { ($0.path, $0.added, $0.removed) }
                                VStack(spacing: 0) {
                                    ForEach(Array(files.prefix(8).enumerated()), id: \.offset) { i, f in
                                        if i > 0 { Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.leading, 14) }
                                        Button {
                                            withAnimation(.easeOut(duration: 0.15)) { showDiff = true }
                                        } label: {
                                            HStack(spacing: 8) {
                                                Text(f.0)
                                                    .font(.system(size: 12, design: .monospaced))
                                                    .foregroundStyle(Color.dsFg)
                                                    .lineLimit(1).truncationMode(.middle)
                                                Spacer(minLength: 8)
                                                if let flagged = isFlaggedFile(f.0, in: job) {
                                                    Text(flagged).font(.system(size: 11.5)).foregroundStyle(Color.dsWarn)
                                                }
                                                Text("+\(f.1) −\(f.2)")
                                                    .font(.system(size: 11.5, design: .monospaced))
                                                    .foregroundStyle(Color.dsFg3)
                                            }
                                            .padding(.horizontal, 14).padding(.vertical, 8)
                                            .contentShape(Rectangle())
                                        }
                                        .buttonStyle(.plain)
                                    }
                                    if files.count > 8 {
                                        Rectangle().fill(Color.dsLine).frame(height: 0.5)
                                        Button("Show all \(files.count) files and code diff") {
                                            withAnimation(.easeOut(duration: 0.15)) { showDiff = true }
                                        }
                                        .buttonStyle(.link).font(.system(size: 12))
                                        .padding(.horizontal, 14).padding(.vertical, 8)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                    }
                                }
                                .settingsRows()
                            } else if loadingDiff.contains(job.id) {
                                HStack(spacing: 8) {
                                    ProgressView().controlSize(.small)
                                    Text("Loading code diff…").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                                }
                                .padding(.vertical, 8)
                            } else {
                                VStack(alignment: .leading, spacing: 10) {
                                    ForEach(sortedDiff) { file in
                                        diffCard(file, flagged: isFlaggedFile(file.path, in: job))
                                    }
                                }
                            }
                        }
                    }

                    // 5. Deeper technical details (commands, outputs, full review & brief)
                    VStack(alignment: .leading, spacing: 8) {
                        Button {
                            withAnimation(.easeOut(duration: 0.15)) { showEvidence.toggle() }
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: showEvidence ? "chevron.down" : "chevron.right")
                                    .font(.system(size: 9.5, weight: .semibold))
                                    .foregroundStyle(Color.dsFg3)
                                Text("Technical details, commands and full review")
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(Color.dsFg2)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)

                        if showEvidence {
                            VStack(alignment: .leading, spacing: 8) {
                                ForEach(Array(job.evidence.enumerated()), id: \.offset) { _, e in
                                    let r = brief?.requirement(e.requirement)
                                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                                        EvidenceMark(result: FactoryScenarios.mark(e))
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(e.requirement == "project" ? "Project check" : r?.text ?? e.how)
                                                .font(.system(size: 12)).foregroundStyle(Color.dsFg)
                                            if !e.how.isEmpty {
                                                Text(e.how).font(.system(size: 11, design: .monospaced)).foregroundStyle(Color.dsFg3).lineLimit(2)
                                            }
                                        }
                                        Spacer()
                                        if !e.output.isEmpty {
                                            Button("Output") { openFile(job, name: e.output, title: "Evidence", monospaced: true) }
                                                .buttonStyle(.link).font(.system(size: 12))
                                        }
                                    }
                                }
                                HStack(spacing: 14) {
                                    Button("Read Review") { openFile(job, name: "review.md", title: "The review", monospaced: false) }.buttonStyle(.link).font(.system(size: 12))
                                    if let brief {
                                        Button("Read Full Brief") { reading = FactoryReading(title: "The brief", text: brief.text, markdown: true) }.buttonStyle(.link).font(.system(size: 12))
                                    }
                                }
                                .padding(.top, 4)
                            }
                            .padding(14)
                            .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                }
                .padding(.horizontal, 28).padding(.vertical, 22)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity)
            }

            // Sticky bottom decision bar with Merge ⌘↩. While you write a note, ⌘↩ doesn't merge: Return sends the note.
            let writing = !(changeNotes[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            VStack(spacing: 0) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 8) {
                    TextField("", text: note(job, in: $changeNotes), prompt: Text("Ask for a change…").foregroundStyle(Color.dsFg3))
                        .textFieldStyle(.plain).font(.system(size: 13))
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                        .onSubmit {
                            let note = (changeNotes[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !note.isEmpty else { return }
                            changeNotes[job.id] = nil
                            answer(job, "send_back", text: note)
                        }
                    if job.trial != true {
                        Button("Close") { closingJob = job }.buttonStyle(PillStyle())
                    }
                    if job.gate?.answers.contains("update_merge") == true {
                        Button("Update and Merge") { answer(job, "update_merge") }
                            .buttonStyle(PillStyle(kind: .primary))
                            .disabled(busy.contains(job.id) || job.mainFailing != nil)
                            .keyboardShortcut(writing ? nil : KeyboardShortcut(.return, modifiers: .command))
                    } else if job.gate?.answers.contains("merge") == true {
                        Button("Merge ⌘↩") { answer(job, "merge") }
                            .buttonStyle(PillStyle(kind: .primary))
                            .disabled(busy.contains(job.id) || job.mainFailing != nil)
                            .keyboardShortcut(writing ? nil : KeyboardShortcut(.return, modifiers: .command))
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
                    Text(job.item.title).font(.system(size: 20, weight: .semibold)).tracking(-0.4).foregroundStyle(Color.dsFg)
                    Text(Inline.attributed(job.gate?.question ?? job.gate?.title ?? ""))
                        .font(.system(size: 14)).foregroundStyle(Color.dsFg).lineSpacing(3.5).fixedSize(horizontal: false, vertical: true)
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
                                    .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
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
                .padding(.horizontal, 28).padding(.vertical, 22)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            VStack(spacing: 0) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 8) {
                    TextField("", text: note(job, in: $answerNotes), prompt: Text("Or answer in your words…").foregroundStyle(Color.dsFg3))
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
                        .disabled((answerNotes[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 20).padding(.vertical, 11)
                .background(Color.dsCard)
                .disabled(busy.contains(job.id))
            }
        }
    }

    /// A note field's text for this job alone.
    private func note(_ job: FactoryJob, in notes: Binding<[String: String]>) -> Binding<String> {
        Binding(get: { notes.wrappedValue[job.id] ?? "" }, set: { notes.wrappedValue[job.id] = $0.isEmpty ? nil : $0 })
    }

    private func sendClarifyAnswer(_ job: FactoryJob) {
        let text = (answerNotes[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        answerNotes[job.id] = nil
        answer(job, "answer", text: text)
    }

    private func deckBriefDetail(_ job: FactoryJob) -> some View {
        let brief = briefs[job.id]
        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text("Brief ready · \(job.item.title)").font(.system(size: 18, weight: .semibold)).tracking(-0.3)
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
                .padding(.horizontal, 28).padding(.vertical, 22)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity)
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
                    Text("Accept · \(job.item.title)").font(.system(size: 18, weight: .semibold)).tracking(-0.3)
                    Text(job.gate?.title ?? "Read it yourself before any model sees it.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    Text(job.item.body.isEmpty ? "(no description)" : job.item.body)
                        .font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled)
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .padding(.horizontal, 28).padding(.vertical, 22)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity)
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
            Text("\(FactoryWords.gate(job.gate?.kind ?? .ship)) · \(job.item.title)").font(.system(size: 18, weight: .semibold))
            Text(job.gate?.title ?? "").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            Button("Open Job") { item = .factoryJob(job.id) }.buttonStyle(PillStyle(kind: .primary))
            Spacer()
        }
        .padding(28)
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
        // All at once: one factory's answer doesn't wait for the others'.
        let ids = engine.factories.map(\.id)
        let engine = self.engine
        details = await withTaskGroup(of: (String, FactoriesGetResult?).self) { group in
            for id in ids { group.addTask { (id, await engine.factory(id)) } }
            var updated: [String: FactoriesGetResult] = [:]
            for await (id, got) in group { if let got { updated[id] = got } }
            return updated
        }
        // Always stay on All Factories by default; only leave Review Deck automatically when empty.
        if mode == .deck && waitingJobs.isEmpty {
            mode = .overview
        }
        if mode == .deck, let job = selectedJob { await loadSelectedAssets(job) }
    }

    /// Loads the selected job's brief and diff once per version of the job: one sent back comes again with the same id
    /// and a new brief or diff, which must not show the old one.
    private func loadSelectedAssets(_ job: FactoryJob) async {
        // What's shown stays until the new one comes, so nothing blinks.
        let stale = loadedVersion[job.id] != job.updatedAt
        loadedVersion[job.id] = job.updatedAt
        if briefs[job.id] == nil || stale, [.brief, .ship, .trial, .plan].contains(job.gate?.kind) {
            if let text = await engine.factoryFile(job: job.id, name: "job.md") { briefs[job.id] = FactoryBrief(text) }
        }
        if diffs[job.id] == nil || stale, [.ship, .trial].contains(job.gate?.kind), !loadingDiff.contains(job.id) {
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
        // Then the one after it in the list (or before it, when it was the last), not back to the top.
        let order = waitingJobs.map(\.id)
        let nextId = order.firstIndex(of: job.id).flatMap { i in i + 1 < order.count ? order[i + 1] : i > 0 ? order[i - 1] : nil } ?? order.first { $0 != job.id }
        Task {
            defer { busy.remove(job.id) }
            do {
                try await engine.answerFactoryGate(job: job, answer: ans, text: text)
                error = nil
                selectedJobId = nextId
                showDiff = false
                showEvidence = false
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
        showDiff = false
        showEvidence = false
        mode = .deck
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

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
    @State var asked = NewFactoryRequest.shared
    @State var focus = FactoryReviewFocus.shared
    @State var making: Making?

    /// Default is always `.overview` (All factories), including when navigating Back from a factory.
    enum Mode { case overview, deck }
    @State var mode: Mode = .overview
    /// Live details per factory, loaded from the engine (single source of truth with each factory's stream).
    @State var details: [String: FactoriesGetResult] = [:]
    @State var selectedJobId: String?
    /// Loaded brief, parsed inline diff, and progressive-disclosure state for the selected job in the deck.
    @State var briefs: [String: FactoryBrief] = [:]
    @State var diffs: [String: [DiffFile]] = [:]
    @State var loadingDiff: Set<String> = []
    /// Which version of each job (`updatedAt`) its brief and diff were loaded for.
    @State var loadedVersion: [String: String] = [:]
    @State var showDiff = false
    @State var showEvidence = false
    /// What you're writing to each job ("Ask for a change…", an answer in your words), by job: a note never goes to
    /// another job when the one you were on leaves the deck.
    @State var changeNotes: [String: String] = [:]
    @State var answerNotes: [String: String] = [:]
    @State var editingBrief: FactoryJob?
    @State var postingQuestion: FactoryJob?
    @State var closingJob: FactoryJob?
    @State var reading: FactoryReading?
    @State var busy: Set<String> = []
    /// The job whose Decline waits for your OK.
    @State var declining: FactoryJob?
    /// Whether the page has chosen where it opens (Review when something waits), once its factories loaded.
    @State var opened = false
    /// What waited when you last looked at Review: anything newer shows as "1 new waiting" on All Factories, which
    /// never jumps to Review by itself.
    @State var seenWaiting: Set<String> = []
    /// The pull request whose Update and Merge waits for your OK (it updates the branch before merging).
    @State var updatingMerge: FactoryJob?
    @State var error: String?

    struct Making: Identifiable {
        let project: String?
        var playbook: String?
        var id: String { "\(project ?? "")|\(playbook ?? "")" }
    }

    typealias DiffFile = GitDiff.File

    var factories: [Factory] {
        engine.factories.sorted {
            if ($0.state == .draft) != ($1.state == .draft) { return $1.state == .draft }
            let order = $0.projectName.localizedStandardCompare($1.projectName)
            return order == .orderedSame ? $0.createdAt < $1.createdAt : order == .orderedAscending
        }
    }

    var allJobs: [FactoryJob] {
        factories.flatMap { details[$0.id]?.jobs ?? [] }
    }

    var waitingJobs: [FactoryJob] {
        allJobs.filter { $0.status == .waitingYou || $0.status == .waitingAccept }
            .sorted { ($0.gate?.at ?? $0.updatedAt) < ($1.gate?.at ?? $1.updatedAt) }
    }

    var workingJobs: [FactoryJob] {
        allJobs.filter { $0.status == .working || $0.status == .waitingCi }
            .sorted { $0.updatedAt > $1.updatedAt }
    }

    /// Failed in the last day and not queued again, trials aside: otherwise they'd show only under Done on the
    /// factory's page, while this said "All quiet" (found in FA-0b's run, 2026-12-31).
    var recentFailed: [FactoryJob] {
        let again = Set(factories.flatMap { f in
            (details[f.id]?.queue.compactMap(\.requeueOf) ?? []) + (details[f.id]?.jobs.compactMap(\.item.requeueOf) ?? [])
        })
        let since = Date().addingTimeInterval(-24 * 3600)
        return allJobs.filter { job in
            job.status == .failed && job.trial != true && !again.contains(job.id)
                && (job.endedAt.flatMap(FactoryWords.parse) ?? .distantPast) > since
        }
        .sorted { ($0.endedAt ?? $0.updatedAt) > ($1.endedAt ?? $1.updatedAt) }
    }

    var recentShipped: [FactoryJob] {
        allJobs.filter { $0.status == .shipped }
            .sorted { ($0.endedAt ?? $0.updatedAt) > ($1.endedAt ?? $1.updatedAt) }
    }

    var selectedJob: FactoryJob? {
        if let id = selectedJobId, let found = waitingJobs.first(where: { $0.id == id }) { return found }
        return waitingJobs.first
    }

    func factory(of job: FactoryJob) -> Factory? {
        engine.factories.first { $0.id == job.factory }
    }

    var body: some View {
        Group {
            if !engine.factories.isEmpty {
                // Until what waits is known, nothing to say: "All quiet" first and Review a second later would jump.
                if !opened {
                    ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if mode == .deck && !waitingJobs.isEmpty {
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
        .confirmsDecline($declining) { answer($0, "decline") }
        .confirmationDialog(updatingMerge.map { "Update \($0.pr.map { "PR #\($0.number)" } ?? "the pull request") with its base?" } ?? "", isPresented: Binding(get: { updatingMerge != nil }, set: { if !$0 { updatingMerge = nil } }), titleVisibility: .visible, presenting: updatingMerge) { job in
            Button("Update and Merge") { answer(job, "update_merge") }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Its base moved: Piopio merges it in, runs Check again, and merges only if it passes.")
        }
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

    var empty: some View {
        NewFactoryView(
            engine: engine,
            onCancel: nil,
            onActivated: { made in item = .factory(made.id) },
            onOpenJob: { jobId in item = .factoryJob(jobId) }
        )
    }

    // MARK: State 2 — All Factories (default SectionPage, matching Library and Automations)

    var overview: some View {
        SectionPage(
            title: "Factories",
            state: overviewStateLine,
            tag: "Experimental"
        ) {
            let fresh = waitingJobs.filter { !seenWaiting.contains($0.id) }
            if let first = fresh.first {
                Button { openDeck(on: first.id) } label: {
                    HStack(spacing: 6) {
                        WaitingDot(size: 7)
                        Text("\(fresh.count) new waiting · Review")
                    }
                }
                .buttonStyle(PillStyle(kind: .primary))
                .help("Opens Review on what came in since you last looked")
            } else if !waitingJobs.isEmpty {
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
                SectionGroupLabel("Waiting on you · \(waitingJobs.count)", waits: true)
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
                                Text("Review").font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.dsLink)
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
            if !recentFailed.isEmpty {
                SectionGroupLabel("Failed recently")
                VStack(spacing: 2) {
                    ForEach(recentFailed.prefix(5)) { job in
                        Button { item = .factoryJob(job.id) } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "xmark").font(.system(size: 10.5, weight: .bold)).foregroundStyle(Color.dsRed).frame(width: 14)
                                Text(job.item.title).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                                Text("· \(FactoryWords.failedWhere(job))")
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

    /// What's going on, under the title. What waits isn't said here: its group just below carries it, with its count.
    var overviewStateLine: String {
        if !waitingJobs.isEmpty {
            if !workingJobs.isEmpty { return "\(workingJobs.count) working" }
            return "\(factories.count) \(factories.count == 1 ? "factory" : "factories")"
        }
        if !workingJobs.isEmpty {
            return "\(workingJobs.count) \(workingJobs.count == 1 ? "job" : "jobs") working now"
        }
        let named = "\(factories.count) \(factories.count == 1 ? "factory" : "factories")"
        let failed = recentFailed
        if !failed.isEmpty {
            let today = failed.allSatisfy { $0.endedAt.flatMap(FactoryWords.parse).map(Calendar.current.isDateInToday) ?? false }
            return "\(named) · \(failed.count) failed \(today ? "today" : "in the last day")"
        }
        return "\(named) · All quiet"
    }

    func waitingKindLabel(_ job: FactoryJob) -> String {
        switch job.gate?.kind {
        case .ship: return FactoryWords.pr(job).map { "\($0) ready to merge" } ?? "Ready to merge"
        case .trial: return "Trial ready to review"
        case .clarify: return "A question before coding"
        case .brief: return "Brief ready"
        case .accept: return "Needs approval before starting"
        default: return FactoryWords.gate(job.gate?.kind ?? .ship)
        }
    }

    func overviewFactoryRow(_ f: Factory) -> some View {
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

    func factorySummaryLine(_ f: Factory) -> String {
        let src = FactoryWords.sources(f).first ?? "Its queue"
        let live = f.state == .stopped ? "Stopped" : f.working > 0 ? "\(f.working) working\(f.queued > 0 ? ", \(f.queued) queued" : "")" : f.queued > 0 ? "\(f.queued) queued" : "Quiet"
        return "\(src) · \(FactoryWords.asksWords(f.preset)) · \(live)"
    }

    func openDeck(on jobId: String?) {
        selectedJobId = jobId ?? waitingJobs.first?.id
        showDiff = false
        showEvidence = false
        seenWaiting.formUnion(waitingJobs.map(\.id))
        withAnimation(.easeOut(duration: 0.15)) { mode = .deck }
    }

    // MARK: Data loading and actions

    func loadAllDetails() async {
        // All at once: one factory's answer doesn't wait for the others'.
        let ids = engine.factories.map(\.id)
        let engine = self.engine
        details = await withTaskGroup(of: (String, FactoriesGetResult?).self) { group in
            for id in ids { group.addTask { (id, await engine.factory(id)) } }
            var updated: [String: FactoriesGetResult] = [:]
            for await (id, got) in group { if let got { updated[id] = got } }
            return updated
        }
        // Opening Factories with something waiting shows Review; once it's empty, All Factories. While you're on All
        // Factories, new items don't move you: they show as "1 new waiting".
        if !opened {
            opened = true
            if mode == .overview, !waitingJobs.isEmpty { mode = .deck }
        }
        if mode == .deck { seenWaiting.formUnion(waitingJobs.map(\.id)) }
        if mode == .deck && waitingJobs.isEmpty {
            mode = .overview
        }
        if mode == .deck, let job = selectedJob { await loadSelectedAssets(job) }
    }

    /// Loads the selected job's brief and diff once per version of the job: one sent back comes again with the same id
    /// and a new brief or diff, which must not show the old one.
    func loadSelectedAssets(_ job: FactoryJob) async {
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
                diffs[job.id] = GitDiff.parse(raw)
            }
        }
    }

    func openFile(_ job: FactoryJob, name: String, title: String, monospaced: Bool) {
        Task {
            let text = await engine.factoryFile(job: job.id, name: name) ?? ""
            reading = FactoryReading(title: title, text: text, monospaced: monospaced, markdown: !monospaced)
        }
    }

    func answer(_ job: FactoryJob, _ ans: String, text: String? = nil) {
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

    func takeRequest() {
        guard asked.waiting else { return }
        asked.waiting = false
        making = Making(project: asked.project)
    }

    func takeFocus() {
        guard focus.wantsDeck else { return }
        let req = focus.take()
        if let jobId = req.jobId { selectedJobId = jobId }
        showDiff = false
        showEvidence = false
        seenWaiting.formUnion(waitingJobs.map(\.id))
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
            .buttonStyle(.plain).foregroundStyle(Color.dsLink).font(.system(size: 12))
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

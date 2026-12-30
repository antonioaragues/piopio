import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// A job's page (docs/spec/56 §5.2 and §5.3, `D-Ship`): where the item came from, then its stations as a timeline. A
/// finished station is one line with what it did and a link; the current one is drawn in full (its gate, or what it's
/// doing); the ones to come are grey. The Ship gate shows, in order, the existing tests the job changed, the evidence
/// for each requirement on the exact commit, what isn't covered here, the review, and the pull request with its CI and
/// its comments; Merge merges that commit, or Update and merge when the base moved (SF12, SF13). A trial (SF21) is the
/// same page: it ends at a local preview, the Ship gate without a pull request, and Discard Trial is its way out.
struct FactoryJobPage: View {
    let engine: EngineController
    let id: String
    @Binding var item: SidebarItem
    @State private var job: FactoryJob?
    @State private var missing = false
    @State private var brief: FactoryBrief?
    /// Verification details, review and CI folded at Ship until opened.
    @State private var showShipDetails = false
    /// The note waiting for you (SF45).
    @State private var note: String?
    @State private var reading: FactoryReading?
    @State private var writing: Writing?
    @State private var busy = false
    @State private var error: String?
    @State private var confirmClose = false
    @State private var confirmMerge = false
    /// Decline waits for your OK.
    @State private var declining: FactoryJob?
    @State private var confirmCancel = false
    @State private var requeuing: FactoryJob?
    /// Activate, from a trial's end: with what it made to ship.
    @State private var activating = false
    /// What its draft lacks to be turned on (SF19), at a trial's end; nil until the engine says.
    @State private var lacks: [FactoryMissing]?
    /// The rows of evidence you opened.
    @State private var opened: Set<String> = []

    /// A text you write for the gate: what should change, or the brief as you want it.
    enum Writing: String, Identifiable { case editPlan, editNote, sendBackNote, sendBack, sendBackComments, editBrief, post, answer, split; var id: String { rawValue } }

    /// What an edited brief does, at the gate it's edited from.
    private var editNote: String {
        switch job?.gate?.kind {
        case .brief: "\(fixer) gets the brief as you leave it here. Keep the numbered requirements under “Done when”, each with “Check:” and its command."
        case .reproduce: "Reproduce writes the test the brief names, as you leave it here."
        default: "\(fixer) reads the brief again and makes the code match it; Check and Review run again after."
        }
    }

    /// Where returns go: "Implement", or Bug fixer's "Fix".
    private var fixer: String { FactoryWords.fixer(job?.stations ?? [], from: job?.gate?.station) }

    private static let capturesEnd = DebugAutomation.enabled && ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "end"
    private var factory: Factory? { job.flatMap { j in engine.factories.first { $0.id == j.factory } } }

    var body: some View {
        VStack(spacing: 0) {
            if let job {
                PageHeader { breadcrumb(job) } actions: {
                    Text(spend(job)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                    if !finished(job) {
                        Button(job.trial == true ? "Discard Trial" : isInitiative(job) ? "Stop the Initiative" : "Cancel Job") { confirmCancel = true }.buttonStyle(PillStyle(kind: .toolbar))
                    } else if job.status != .shipped, job.trial != true {
                        Button("Re-queue") { act { try await engine.requeueFactoryJob(job.id) } }.buttonStyle(PillStyle(kind: .toolbar))
                            .help("A fresh job from the item, first in the queue")
                    }
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        VStack(alignment: .leading, spacing: 5) {
                            PageHeading(job.item.title).fixedSize(horizontal: false, vertical: true)
                            if let p = job.partOf {
                                HStack(spacing: 4) {
                                    Text("Job \(p.n) of \(p.of) of")
                                    Button(p.title) { item = .factoryJob(p.job) }.buttonStyle(.link)
                                }
                                .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                            } else {
                                Text(isInitiative(job) ? "Initiative · \(FactoryInitiatives.progress(job.initiative?.parts ?? [])) · \(FactoryWords.origin(job.item))" : "\(FactoryWords.origin(job.item)) · the job works from its copy").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                            }
                            if let note = trialNote(job) { Text(note).font(.system(size: 12)).foregroundStyle(job.earlierDraft == true ? Color.dsWarn : Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
                            if job.itemChanged != nil, let issue = job.item.issue {
                                HStack(spacing: 8) {
                                    Text("\(issue.name) changed \(FactoryIssues.at(issue.tracker)) since this job started. It goes on with its copy.").font(.system(size: 12)).foregroundStyle(Color.dsWarn)
                                    if !finished(job) { Button("Re-queue…") { requeuing = job }.buttonStyle(.link).font(.system(size: 12)).help("Cancel this job and start a fresh one from the issue as it is now") }
                                }
                            }
                        }
                        if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                        // At Ship its card says it (SF23).
                        if job.gate?.kind != .ship, let same = job.sameFiles {
                            VStack(alignment: .leading, spacing: 12) { sameFiles(same) }.padding(16).frame(maxWidth: .infinity, alignment: .leading).settingsRows()
                        }
                        if isInitiative(job), let i = job.initiative { initiative(job, i) } else { timeline(job) }
                    }
                    .padding(.horizontal, 40).padding(.top, 18).padding(.bottom, 40)
                    .frame(maxWidth: 860).frame(maxWidth: .infinity)
                }
                .defaultScrollAnchor(Self.capturesEnd ? .bottom : nil)
            } else if missing {
                VStack(spacing: 10) {
                    Text("This job is gone.").font(.system(size: 13, weight: .medium))
                    Button("Factories") { item = .factories }.buttonStyle(PillStyle())
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color.dsWin)
        // Your minutes on the job (56 §4): its gate, or its brief, evidence or diff open in front of you.
        .factoryAttention(job?.id, while: job?.status == .waitingYou || job?.status == .waitingAccept || reading != nil || writing != nil)
        .task(id: engine.factoriesGeneration) { await load() }
        // Captures: PIOPIO_DEMO_FACTORY_TAB=brief opens the brief, as its job.md button does; evidence:1,3 opens those rows; end starts at the page's end.
        .onAppear { if DebugAutomation.enabled, let tab = ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"], tab.hasPrefix("evidence:") { opened = Set(tab.dropFirst(9).split(separator: ",").map(String.init)); showShipDetails = true } }
        .task(id: job?.id) { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "brief", let job { open("The brief", file: "job.md", job) } }
        .sheet(item: $reading) { r in FactoryReadSheet(title: r.title, text: r.text, monospaced: r.monospaced, markdown: r.markdown) }
        .sheet(item: $writing) { w in
            switch w {
            case .editPlan:
                FactoryTextSheet(title: "Edit the plan", note: "One job a line under “Jobs”. “(after 1, 2)” names the jobs it waits for, and “(tests 1)” the requirements whose checks it writes.", action: "Approve", text: brief?.text ?? "", monospaced: true) { text in
                    writing = nil
                    if let text { answer("edit", text: text) }
                }
            case .editNote:
                FactoryNoteSheets.edit(job.map(FactoryWords.station) ?? "The note", text: note ?? "") { text in
                    writing = nil
                    if let text { answer("edit", text: text) }
                }
            case .sendBackNote:
                FactoryNoteSheets.sendBack(job.map(FactoryWords.station) ?? "It") { text in
                    writing = nil
                    if let text { answer("send_back", text: text) }
                }
            case .sendBack:
                FactoryTextSheet(title: "Send back", note: "\(fixer) gets your words and works on the same branch; then Check and Review run again on the new commit. It isn't one of the automatic returns.", action: "Send Back") { text in
                    writing = nil
                    if let text { answer("send_back", text: text) }
                }
            case .sendBackComments:
                FactoryTextSheet(title: "Send back the comments", note: "\(fixer) gets these comments from the pull request, as you leave them, and works on the same branch; then Check and Review run again.", action: "Send Back", text: commentsText(job)) { text in
                    writing = nil
                    if let text { answer("send_back", text: text) }
                }
            case .editBrief:
                FactoryTextSheet(title: "Edit the brief", note: editNote, action: job?.gate?.kind == .brief ? "Approve" : "Send Back", text: brief?.text ?? "", monospaced: true) { text in
                    writing = nil
                    if let text { answer(job?.gate?.kind == .brief ? "edit" : "edit_brief", text: text) }
                }
            case .post:
                FactoryTextSheet(title: "Ask on the issue", note: "It's posted on \(job?.item.issue.map(\.name) ?? "the issue") as a comment, in your name, and this job ends. The factory takes the issue again when someone answers there.", action: "Post", text: job?.gate?.question ?? "") { text in
                    writing = nil
                    if let text { answer("post", text: text) }
                }
            case .answer:
                FactoryTextSheet(title: "Answer it yourself", note: job?.gate?.question ?? "", action: "Answer") { text in
                    writing = nil
                    if let text { answer("answer", text: text) }
                }
            case .split:
                FactoryTextSheet(title: "Split into jobs", note: "One job a line. Each goes in the queue as an item of yours, and this job ends.", action: "Split", text: (job?.gate?.parts ?? []).joined(separator: "\n")) { text in
                    writing = nil
                    if let text { answer("split", text: text) }
                }
            }
        }
        .confirmationDialog("Close the pull request?", isPresented: $confirmClose) {
            Button("Close PR", role: .destructive) { answer("close_pr") }
        } message: {
            Text("It's closed on GitHub without merging, and the job ends. Its brief, evidence and changes stay in the job.")
        }
        .confirmsDecline($declining) { _ in answer("decline") }
        .confirmationDialog(mergeQuestion(job), isPresented: $confirmMerge) {
            if job?.gate?.answers.contains("update_merge") == true {
                Button("Update and Merge…") { answer("update_merge") }
            } else {
                Button("Merge") { answer("merge") }
            }
        } message: {
            Text(mergeMessage(job))
        }
        .factoryRequeue($requeuing) { j in act { try await engine.requeueFactoryJob(j.id, cancel: true) } }
        .sheet(isPresented: $activating) {
            if let factory {
                FactoryActivateSheet(engine: engine, factory: factory, done: { left in
                    activating = false
                    if let left { error = FactoryWords.left(left) }
                }, trial: true)
            }
        }
        .confirmationDialog(job?.trial == true ? "Discard this trial?" : job.map(isInitiative) == true ? "Stop this initiative?" : "Cancel this job?", isPresented: $confirmCancel) {
            Button(job?.trial == true ? "Discard Trial" : job.map(isInitiative) == true ? "Stop the Initiative" : "Cancel Job", role: .destructive) {
                act {
                    try await engine.cancelFactoryJob(id)
                    // The draft's row says what became of it.
                    if job?.trial == true { await engine.loadFactories() }
                }
            }
        } message: {
            Text(job?.trial == true ? "Its worktree goes, and only that. Uncommitted changes are kept as a patch, and its brief and evidence stay here. The issue isn't touched." : job.map(isInitiative) == true ? "Its jobs under way are cancelled, and no more start. What's merged stays merged, and open pull requests stay open on GitHub." : "It stops now and its worktree goes; uncommitted changes are kept as a patch, and its evidence stays.")
        }
    }

    // MARK: Bar

    private func breadcrumb(_ job: FactoryJob) -> some View {
        HStack(spacing: 6) {
            Button(factory?.playbook.name ?? "Factory") { item = .factory(job.factory) }
                .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            Image(systemName: "chevron.right").font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
            Text("\(job.trial == true ? "Trial · " : "")\(job.item.title)").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
        }
    }

    /// What a trial is, whether the draft has changed since, or how a job that began as one joined the line (SF21).
    private func trialNote(_ job: FactoryJob) -> String? {
        if job.trial == true {
            let what = "A trial: nothing is sent to GitHub\(job.item.issue.map { ", and \($0.name) stays as it is" } ?? "")."
            return job.earlierDraft == true ? "\(what) Tested an earlier draft: its setup changed since." : what
        }
        guard let c = job.carried else { return nil }
        let again = c.again ?? []
        return "Began as a trial, and joined the line at \(FactoryWords.time(c.at)). " + (again.isEmpty ? "Nothing had changed, so it went straight to Ship." : "Checked again, since \(again.formatted(.list(type: .and))).")
    }

    /// Its plan was approved: it's its jobs now, not a line of stations (SF50).
    private func isInitiative(_ job: FactoryJob) -> Bool { job.initiative?.approved == true }

    /// "48 min · 96 turns · $1.62 of $3 · you 6 min".
    private func spend(_ job: FactoryJob) -> String {
        if isInitiative(job), let i = job.initiative { return ["\(FactoryWords.usd(i.usd)) in all", FactoryYou.words(i.youMs).map { "you \($0)" }].compactMap { $0 }.joined(separator: " · ") }
        let work = "\(FactoryWords.minutes(job.workMs)) min · \(job.turns) \(job.turns == 1 ? "turn" : "turns") · \(FactoryWords.usd(job.usd)) of \(FactoryWords.usd(job.limits.perJobUsd))"
        return FactoryYou.words(job.youMs).map { "\(work) · you \($0)" } ?? work
    }

    private func finished(_ job: FactoryJob) -> Bool { FactoryWords.finished(job) }

    // MARK: Initiative (SF50)

    /// What it asks of you or how it ended, its jobs, and what the whole must do.
    @ViewBuilder private func initiative(_ job: FactoryJob, _ i: FactoryJob.Initiative) -> some View {
        let station = job.stations.first { $0.id == job.station } ?? job.stations[0]
        if let gate = job.gate { gateCard(job, station, gate) }
        if job.status == .shipped {
            HStack(spacing: 10) {
                Image(systemName: "checkmark.seal.fill").font(.system(size: 18)).foregroundStyle(Color.dsGreen)
                Text(FactoryWords.ended(job)).font(.system(size: 13, weight: .semibold))
                Spacer()
                // Its pull requests name the issue and don't close it: it's done once the whole works.
                if let issue = job.item.issue, issue.tracker == nil, let url = FactoryWords.link(issue.url) { Text("Close \(issue.name) yourself:").font(.system(size: 12)).foregroundStyle(Color.dsFg2); Button("Open on GitHub") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 13)) }
            }
        } else if finished(job) {
            Text(FactoryWords.ended(job)).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
        }
        card {
            Text("Jobs").font(.system(size: 13, weight: .semibold))
            FactoryPartRows(parts: i.parts, approved: true) { item = .factoryJob($0) }
        }
        if job.gate?.kind != .whole {
            card {
                HStack(alignment: .firstTextBaseline) {
                    Text("The whole").font(.system(size: 13, weight: .semibold))
                    Text(job.status == .working ? "being checked now" : job.status == .queued ? "all merged: its check starts next" : job.evidence.isEmpty ? "checked once every job is merged" : wholeOn(job)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Spacer()
                    Button("job.md") { open("The plan", file: "job.md", job) }.buttonStyle(.link).font(.system(size: 13))
                }
                if job.status == .shipped { evidenceRows(job, only: { _ in true }); notCoveredRows } else if let brief { FactoryBriefBody(brief: brief) }
            }
        }
    }

    /// "Checked on main at 7ac21f0, run by Piopio."
    private func wholeOn(_ job: FactoryJob) -> String {
        "Checked on \(job.base?.branch ?? "your main branch")\(job.evidence.first.map { " at \($0.commit.prefix(7))" } ?? ""), run by Piopio."
    }

    // MARK: Timeline

    private enum Place { case done, current, ahead }

    private func place(_ job: FactoryJob, _ index: Int) -> Place {
        let current = job.stations.firstIndex { $0.id == job.station } ?? 0
        if job.status == .shipped { return .done }
        if index < current { return .done }
        if index == current { return .current }
        return .ahead
    }

    private func timeline(_ job: FactoryJob) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(job.stations.enumerated()), id: \.element.id) { i, station in
                let where_ = place(job, i)
                HStack(alignment: .top, spacing: 14) {
                    VStack(spacing: 0) {
                        marker(where_, i + 1, job, station)
                        if i < job.stations.count - 1 || job.status == .shipped {
                            Rectangle().fill(Color.dsLine).frame(width: 1).frame(maxHeight: .infinity)
                        }
                    }
                    .frame(width: 24)
                    Group {
                        switch where_ {
                        case .done: doneLine(job, station)
                        case .current:
                            VStack(alignment: .leading, spacing: 8) {
                                current(job, station)
                                // While it works, its card has the link.
                                if job.status != .working { conversations(job, station) }
                            }
                        case .ahead:
                            VStack(alignment: .leading, spacing: 8) {
                                aheadLine(job, station)
                                if station.kind == .check, !finished(job) { toldOfScenarios(job) }
                            }
                        }
                    }
                    .padding(.bottom, 14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if job.status == .shipped {
                HStack(spacing: 14) {
                    Image(systemName: "checkmark.seal.fill").font(.system(size: 18)).foregroundStyle(Color.dsGreen).frame(width: 24)
                    Text(FactoryWords.ended(job)).font(.system(size: 13, weight: .semibold))
                    Spacer()
                    if let pr = job.pr, let url = FactoryWords.link(pr.url) { Button("Open on GitHub") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 13)) }
                }
            }
        }
    }

    @ViewBuilder private func marker(_ p: Place, _ n: Int, _ job: FactoryJob, _ station: FactoryStation) -> some View {
        switch p {
        case .done where job.skipped(station):
            Image(systemName: "minus").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                .frame(width: 24, height: 24).overlay(Circle().strokeBorder(Color.dsLine, lineWidth: 1))
        case .done where job.unproved(station):
            Text("!").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.dsWarn)
                .frame(width: 24, height: 24).background(Color.dsChip, in: Circle())
                .accessibilityLabel("Something isn't proved")
        case .done:
            Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsGreen)
                .frame(width: 24, height: 24).background(Color.dsChip, in: Circle())
        case .current:
            Text("\(n)").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
                .frame(width: 24, height: 24).background(job.status == .failed ? Color.dsRed : (finished(job) ? Color.dsFg3 : Color.dsLink), in: Circle())
        case .ahead:
            Text("\(n)").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                .frame(width: 24, height: 24).overlay(Circle().strokeBorder(Color.dsLine, lineWidth: 1))
        }
    }

    private func steps(_ job: FactoryJob, _ station: FactoryStation) -> [FactoryStep] { job.steps.filter { $0.station == station.id } }

    private func doneLine(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        let mine = steps(job, station)
        let sentBack = mine.filter { $0.status == .sentBack }.count
        let summary = [sentBack == 1 ? "sent back once" : sentBack > 1 ? "sent back \(sentBack) times" : nil, mine.last?.summary].compactMap { $0 }.joined(separator: " · ")
        return HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(station.name).font(.system(size: 13, weight: job.skipped(station) ? .regular : .semibold)).foregroundStyle(job.skipped(station) ? Color.dsFg3 : Color.dsFg)
            Text(summary).font(.system(size: 13)).foregroundStyle(job.skipped(station) ? Color.dsFg3 : Color.dsFg2).lineLimit(1)
            Spacer()
            link(job, station)
            conversations(job, station)
        }
        .frame(minHeight: 24)
    }

    /// The way to a station's conversations, which aren't in the sidebar (docs/spec/56 §5.1): the one it had, or a menu
    /// when it had several. They come from the catalog, so one still at its first turn is here too.
    @ViewBuilder private func conversations(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        let all = FactoryRow.conversations(engine.buildSessions, job: job.id, station: station.id)
        if all.count > 1 {
            Menu {
                ForEach(Array(all.enumerated()), id: \.element.id) { i, s in
                    Button("\(i + 1) · \(FactoryWords.time(s.createdAt))") { item = .session(s.ref.id) }
                }
            } label: {
                // A menu draws the link style as a grey button: plain, in the links' color.
                Text("Conversations · \(all.count)").font(.system(size: 13)).foregroundStyle(Color(nsColor: .linkColor))
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        } else if let one = all.first {
            Button("Conversation") { item = .session(one.ref.id) }.buttonStyle(.link).font(.system(size: 13)).fixedSize()
        }
    }

    @ViewBuilder private func link(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        switch station.kind {
        case .specify:
            Button("job.md") { open("The brief", file: "job.md", job) }.buttonStyle(.link).font(.system(size: 13))
        case .research, .design:
            if let note = job.notes?.first(where: { $0.station == station.id }) { Button("Read It") { open("\(station.name)'s note", file: note.path, job) }.buttonStyle(.link).font(.system(size: 13)) }
        case .implement, .triage:
            EmptyView()
        case .check:
            if !job.evidence.isEmpty { Button("Evidence") { openEvidence(job) }.buttonStyle(.link).font(.system(size: 13)) }
        case .review:
            Button("Read It") { open("The review", file: "review.md", job) }.buttonStyle(.link).font(.system(size: 13))
        case .ship:
            if let pr = job.pr, let url = FactoryWords.link(pr.url) { Button("PR #\(pr.number)") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 13)) }
        }
    }

    private func aheadLine(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        // A trial has no pull request at its end (SF21).
        let preview = job.trial == true && station.kind == .ship
        return HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(preview ? "Local preview" : station.name).font(.system(size: 13)).foregroundStyle(Color.dsFg3)
            Text(preview ? "What its pull request would hold" : station.does).font(.system(size: 13)).foregroundStyle(Color.dsFg3).lineLimit(1)
        }
        .frame(minHeight: 24)
    }

    // MARK: The current station

    @ViewBuilder private func current(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        switch job.status {
        case .waitingYou, .waitingAccept:
            if let gate = job.gate { gateCard(job, station, gate) }
        case .working:
            card {
                HStack(spacing: 8) {
                    StatusDot(status: .running)
                    Text("\(station.name) · working").font(.system(size: 13, weight: .semibold))
                    Spacer()
                    conversations(job, station)
                }
                Text(station.does).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                FactoryMeters(job: job)
            }
        case .waitingCi:
            card {
                HStack(spacing: 8) {
                    StatusDot(status: .idle)
                    Text("\(station.name) · waiting for CI").font(.system(size: 13, weight: .semibold))
                    Spacer()
                    if let pr = job.pr, let url = FactoryWords.link(pr.url) { Button("\(FactoryWords.pr(job) ?? "PR") on GitHub") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 13)) }
                }
                Text("GitHub's checks run on \(job.ci.map { String($0.head.prefix(7)) } ?? "the job's commit"). A failure goes back to \(fixer) as one of the \(job.limits.returns) automatic returns; \(factory?.preset == .lightsOut ? "after a pass it merges on its own, unless there's a reason to ask you" : "a pass brings the merge to you"). Waiting holds no place on the line.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                ciRows(job)
            }
        case .queued:
            card {
                Text("\(station.name) · waits for its turn").font(.system(size: 13, weight: .semibold))
                Text(job.trial == true ? "It starts in a moment." : factory?.whyNotStart ?? "The line starts it next.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
        case .failed:
            card {
                Text("\(station.name) · failed").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsRed)
                Text(job.why ?? "It stopped with an error.").font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                Text(job.trial == true ? "Start another from the draft's Setup; the evidence and the patch stay with this one." : "Re-queue makes a fresh job from the item; the evidence and the patch stay with this one.").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
        default:
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(station.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg2)
                Text(job.why ?? job.status.rawValue).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            .frame(minHeight: 24)
        }
    }

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) { content() }
            .padding(18)
            .settingsRows()
    }

    /// Why it asks you though it could go on by itself.
    @ViewBuilder private func becauseBox(_ title: String, _ gate: FactoryGate?) -> some View {
        if let because = gate?.because, !because.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 13, weight: .semibold))
                ForEach(because, id: \.self) { Text.withCode($0, size: 13).fixedSize(horizontal: false, vertical: true) }
            }
            .foregroundStyle(Color.dsFg)
            .padding(.horizontal, 12).padding(.vertical, 9).frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
    }

    @ViewBuilder private func gateCard(_ job: FactoryJob, _ station: FactoryStation, _ gate: FactoryGate) -> some View {
        switch gate.kind {
        case .brief:
            card {
                Text("\(station.name) · waits for you").font(.system(size: 13, weight: .semibold))
                // Hands-off, and it asks all the same (SF51).
                becauseBox("Why it paused to ask you", gate)
                if let brief { FactoryBriefBody(brief: brief) } else { ProgressView().controlSize(.small) }
                answers {
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Edit") { writing = .editBrief }.buttonStyle(PillStyle(kind: .toolbar))
                    Button("Approve") { answer("approve") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .plan:
            card {
                Text("\(station.name) · the plan waits for you").font(.system(size: 13, weight: .semibold))
                Text("Too big for one job. Each of these has its own brief and pull request, and asks you as always. Done when is checked on \(job.base?.branch ?? "your main branch") once they're all merged.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                if let problems = gate.problems, !problems.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Edit it before you approve it").font(.system(size: 13, weight: .semibold))
                        ForEach(problems, id: \.self) { Text($0).font(.system(size: 12)).fixedSize(horizontal: false, vertical: true) }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 9).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                if let brief { FactoryBriefBody(brief: brief) } else { ProgressView().controlSize(.small) }
                if let i = job.initiative {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Jobs").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        FactoryPartRows(parts: i.parts, approved: false) { _ in }
                    }
                    Text(FactoryInitiatives.most(i.parts.count, job: job.limits.perJobUsd, day: job.limits.perDayUsd)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                answers {
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Make It One Job") { answer("one_job") }.buttonStyle(PillStyle()).help("Specify writes one brief for all of it")
                    if gate.answers.contains("approve") {
                        Button("Edit…") { writing = .editPlan }.buttonStyle(PillStyle(kind: .toolbar)).disabled(brief == nil)
                        Button("Approve") { answer("approve") }.buttonStyle(PillStyle(kind: .primary))
                    } else {
                        Button("Edit…") { writing = .editPlan }.buttonStyle(PillStyle(kind: .primary)).disabled(brief == nil)
                    }
                }
            }
        case .part:
            card {
                Text("\(gate.title) · waits for you").font(.system(size: 13, weight: .semibold))
                Text([gate.said, gate.part.map { FactoryInitiatives.waitFor($0, in: job.initiative?.parts ?? []) }].compactMap { $0 }.joined(separator: " ")).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                answers {
                    Button("Stop the Initiative") { confirmCancel = true }.buttonStyle(PillStyle())
                    Button("Go On Without It") { answer("without") }.buttonStyle(PillStyle(kind: .toolbar)).help("What waits for it starts without it")
                    Button("Do It Again") { answer("again") }.buttonStyle(PillStyle(kind: .primary)).help("A fresh job for the same part")
                }
            }
        case .whole:
            card {
                Text("The whole doesn't work yet · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(wholeOn(job)) Every job is merged, and the initiative stays open until this passes.").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                evidenceRows(job, only: { _ in true })
                notCoveredRows
                answers {
                    Button("Stop the Initiative") { confirmCancel = true }.buttonStyle(PillStyle())
                    Button("Check Again") { answer("check_again") }.buttonStyle(PillStyle(kind: .toolbar)).help("If you fixed it yourself, or it failed by chance")
                    Button("Add a Job to Fix It") { answer("add_fix") }.buttonStyle(PillStyle(kind: .primary)).help("It gets what failed, with its output, and asks for your OK on its brief")
                }
            }
        case .note:
            card {
                Text("\(gate.title) · waits for you").font(.system(size: 13, weight: .semibold))
                Text("The steps after read it as you leave it.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                if let note {
                    field { DecisionCard.plain(note, mono: false).foregroundStyle(Color.dsFg).lineSpacing(3).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
                } else { ProgressView().controlSize(.small) }
                answers {
                    Button("Edit…") { writing = .editNote }.buttonStyle(PillStyle(kind: .toolbar)).disabled(note == nil)
                    Button("Send Back…") { writing = .sendBackNote }.buttonStyle(PillStyle())
                    Button("Approve") { answer("approve") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .ship, .trial:
            shipCard(job, station)
        case .returnsUsed:
            card {
                Text("\(gate.title) · waits for you").font(.system(size: 13, weight: .semibold))
                Text("Check and Review share \(job.limits.returns) automatic sends back to \(fixer), and both are used. What failed last:")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                evidenceRows(job, only: { $0.result == .failed && FactoryScenarios.mark($0) == .failed })
                if let rules = job.rules, !FactoryRuleWords.broken(rules).isEmpty { FactoryJobRules(rules: rules) }
                answers {
                    cancelButton(job)
                    if gate.answers.contains("requeue") { Button("Re-queue") { answer("requeue") }.buttonStyle(PillStyle()).help("Cancel it, and put a fresh job from the item first in the queue") }
                    Button("Edit the Brief…") { writing = .editBrief }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .limit:
            card {
                Text("At its limit · waits for you").font(.system(size: 13, weight: .semibold))
                Text(gate.title).font(.system(size: 13)).foregroundStyle(Color.dsFg)
                FactoryMeters(job: job)
                answers {
                    cancelButton(job)
                    if gate.answers.contains("requeue") { Button("Re-queue") { answer("requeue") }.buttonStyle(PillStyle(kind: .primary)) }
                    // A trial's, when the day's budget was spent.
                    if gate.answers.contains("go_on") { Button("Go On") { answer("go_on") }.buttonStyle(PillStyle(kind: .primary)) }
                }
            }
        case .itemEnded:
            FactoryStrip(symbol: "pause", title: gate.title, note: "The job waits at \(station.name). What it did is kept.", busy: busy) {
                if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Button(FactoryIssues.open(job.item.issue?.tracker)) { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .outline)) }
                Button("Cancel Job") { answer("cancel") }.buttonStyle(PillStyle(kind: .outline))
                Button("Keep Going") { answer("keep_going") }.buttonStyle(PillStyle(kind: .primary))
            }
        case .accept:
            card {
                Text("Accept item · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(job.item.automation.map { "\(gate.title)\($0.outside ? ", from what others send" : ""). Read it yourself first." } ?? "\(gate.title). No model has read it: read it yourself first.") Accepted, it starts as any job does, and its text stays fenced as outside text.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                field {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(job.item.title).font(.system(size: 13, weight: .semibold))
                        Text(job.item.body.isEmpty ? "(no description)" : job.item.body).font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    }
                }
                answers {
                    if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Button(FactoryIssues.open(job.item.issue?.tracker)) { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .toolbar)) }
                    if let run = job.item.automation { Button("Open the Run") { item = engine.runPage(run) }.buttonStyle(PillStyle(kind: .toolbar)) }
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Accept") { answer("accept") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .clarify:
            card {
                Text("Needs clarifying · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(station.name) can't go on without an answer:").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                field { Text(Inline.attributed(gate.question ?? gate.title)).font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
                if let options = gate.options, !options.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                            Button {
                                answer("answer", text: option)
                            } label: {
                                Text(option)
                                    .font(.system(size: 13)).foregroundStyle(Color.dsFg)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 12).padding(.vertical, 8)
                                    .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .disabled(busy)
                }
                answers {
                    if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Button(FactoryIssues.open(job.item.issue?.tracker)) { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .toolbar)) }
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    if gate.answers.contains("post") { Button("Post on the Issue…") { writing = .post }.buttonStyle(PillStyle(kind: .toolbar)) }
                    Button("Answer…") { writing = .answer }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .split:
            card {
                Text("More than one job · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(station.name) found these in it. \(job.trial == true ? "On the line you could split it; a trial goes on with it as one job." : "Split puts each in the queue as an item of its own, with its own brief and pull request.")")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                field {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(Array((gate.parts ?? []).enumerated()), id: \.offset) { i, part in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("\(i + 1).").foregroundStyle(Color.dsFg2).monospacedDigit()
                                Text(Inline.attributed(part)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                            }
                            .font(.system(size: 13))
                        }
                    }
                }
                answers {
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Keep as One Job") { answer("keep") }.buttonStyle(PillStyle())
                    if gate.answers.contains("split") {
                        Button("Edit…") { writing = .split }.buttonStyle(PillStyle(kind: .toolbar))
                        Button("Split") { answer("split") }.buttonStyle(PillStyle(kind: .primary))
                    }
                }
            }
        case .reproduce:
            card {
                Text("Couldn't reproduce it · waits for you").font(.system(size: 13, weight: .semibold))
                Text("No test shows the bug before a fix. Nothing has been fixed yet. Edit the brief to say how it shows, or go on without that proof: the Ship card will say so.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                evidenceRows(job, only: { $0.requirement == "reproduction" })
                answers {
                    cancelButton(job)
                    Button("Fix Without It") { answer("go_on") }.buttonStyle(PillStyle(kind: .toolbar))
                    Button("Edit the Brief…") { writing = .editBrief }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .unsure:
            card {
                Text("Couldn't tell what happened").font(.system(size: 13, weight: .semibold))
                Text("\(gate.title). Look at the repository's pull requests on GitHub, then say what you saw: Piopio won't open a second one blindly.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                answers {
                    cancelButton(job)
                    Button("It Isn't There") { answer("it_is_not") }.buttonStyle(PillStyle(kind: .toolbar))
                    Button("It's There") { answer("it_is_there") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        }
    }

    /// A trial's is Discard Trial, asked first: it takes the worktree with it.
    @ViewBuilder private func cancelButton(_ job: FactoryJob) -> some View {
        if job.trial == true {
            Button("Discard Trial") { confirmCancel = true }.buttonStyle(PillStyle())
        } else {
            Button("Cancel Job") { answer("cancel") }.buttonStyle(PillStyle())
        }
    }

    /// Text from the item or a station, set apart from the card's own words.
    private func field<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func answers<Content: View>(_ note: String = "", @ViewBuilder _ buttons: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            // How long it has waited, and when it ends by itself (SF22).
            if let gate = job?.gate, let waited = FactoryWords.waited(gate) {
                Text(waited).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            answersRow(note, buttons)
        }
    }

    private func answersRow<Content: View>(_ note: String, _ buttons: () -> Content) -> some View {
        HStack(spacing: 8) {
            if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            Spacer()
            buttons()
        }
        .disabled(busy)
        .padding(.top, 2)
    }

    // MARK: Ship (SF12, §5.3)

    private func sameFiles(_ same: [FactoryJob.SameFile]) -> some View {
        ForEach(same, id: \.job) { s in SameFilesRow(same: s) { item = .factoryJob(s.job) } }
    }

    private func shipCard(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        let glance = ShipGlance(job.evidence)
        let ciFailed = job.ci?.summary == .failing
        let ciPending = job.ci?.summary == .pending
        let brokenRules = job.rules.map { !FactoryRuleWords.broken($0).isEmpty } ?? false
        let reviewStations = job.stations.filter { $0.kind == .review }
        let reviewRemarks = reviewStations.flatMap { job.remarks?[$0.id] ?? [] }
        let reviewClear = !reviewStations.isEmpty && !brokenRules && reviewStations.allSatisfy { job.remarks?[$0.id]?.isEmpty == true }
        let review = steps(job, reviewStations.last ?? station).last
        let hasNotCovered = !(factory?.baseCheck?.notCovered.isEmpty ?? true)
        let checksOk = glance.look.isEmpty && !hasNotCovered
        let checksFailed = glance.look.contains { FactoryScenarios.mark($0) == .failed }
        return card {
            HStack(alignment: .firstTextBaseline) {
                Text(job.trial == true ? "Local preview · nothing was sent" : "Ready to merge").font(.system(size: 13, weight: .semibold))
                Spacer()
                if let pr = FactoryWords.pr(job) {
                    Text(pr).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
            }
            // Lights out, and it asks all the same (SF56).
            becauseBox("Why it didn't merge on its own", job.gate)
            // Plain summary of what changed, plus a quiet note when Hands-off approved its own brief.
            if let brief, !brief.changes.isEmpty || job.brief?.byItself == true {
                VStack(alignment: .leading, spacing: 4) {
                    if !brief.changes.isEmpty {
                        Text(Inline.attributed(brief.changes))
                            .font(.system(size: 13)).foregroundStyle(Color.dsFg).lineSpacing(2)
                            .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    }
                    if job.brief?.byItself == true {
                        HStack(spacing: 6) {
                            Text("Started on its own brief ·").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                            Button("Read it") { open("The brief", file: "job.md", job) }.buttonStyle(.link).font(.system(size: 12))
                        }
                    }
                }
            }
            // One scannable status strip: diff size, checks, CI, review, and View Changes.
            HStack(spacing: 10) {
                if let diff = job.diff, !diff.isEmpty { DiffSummaryChip(diff: diff) }
                if !job.evidence.isEmpty {
                    shipPill(
                        ok: checksOk,
                        failed: checksFailed,
                        text: checksOk ? "Checks passed" : checksFailed ? "Checks failed" : "Checks need a look"
                    )
                }
                if let ciText = FactoryWords.ci(job), job.ci?.summary != FactoryJob.Ci.Summary.none {
                    shipPill(ok: job.ci?.summary == .passing, failed: ciFailed, text: ciText)
                }
                if review != nil {
                    if reviewClear {
                        shipPill(ok: true, failed: false, text: "Review found nothing")
                    } else if brokenRules {
                        shipPill(ok: false, failed: false, text: "Review rule broken")
                    } else if !reviewRemarks.isEmpty {
                        shipPill(ok: false, failed: false, text: reviewRemarks.count == 1 ? "Review left a remark" : "Review left \(reviewRemarks.count) remarks")
                    } else {
                        shipNeutralPill(text: "Reviewed")
                    }
                }
                Spacer(minLength: 8)
                if job.diff?.isEmpty == false {
                    Button("View Changes") { openDiff(job, title: "The job's changes") }.buttonStyle(.link).font(.system(size: 13))
                }
            }
            // Only show attention items when there is actually something to look at.
            if let same = job.sameFiles { sameFiles(same) }
            if !reviewRemarks.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(reviewRemarks.count == 1 ? "Review left a remark" : "Review left \(reviewRemarks.count) remarks").font(.system(size: 13, weight: .semibold))
                        ForEach(Array(reviewRemarks.enumerated()), id: \.offset) { _, line in
                            Text.withCode(line, size: 12).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Spacer(minLength: 8)
                    Button("Read It") { open("The review", file: "review.md", job) }.buttonStyle(.link).font(.system(size: 13))
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            if let look = job.look, !look.reasons.isEmpty {
                let paths = CloserLook.paths(look)
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Image(systemName: "eye").font(.system(size: 11)).foregroundStyle(Color.dsFg2).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Worth a closer look").font(.system(size: 13, weight: .semibold))
                        CloserLookRows(look: look, files: job.diff?.count ?? 0, quiet: Color.dsFg2)
                    }
                    if !paths.isEmpty { Button("Show These Files") { openDiff(job, title: "Worth a closer look", paths: paths) }.buttonStyle(.link).font(.system(size: 13)) }
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            if !job.testsChanged.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(job.testsChanged.count == 1 ? "Changed 1 existing test" : "Changed \(job.testsChanged.count) existing tests").font(.system(size: 13, weight: .semibold))
                    Text(job.testsChanged.joined(separator: " · ")).font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(2)
                    if let fewer = CloserLook.fewerTestLines(job) { Text(fewer).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize() }
                    Spacer()
                    Button("Show the Diff") { openDiff(job, title: "Changes to existing tests", paths: job.testsChanged) }.buttonStyle(.link).font(.system(size: 13))
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            if !glance.look.isEmpty {
                evidenceRows(job, only: { $0.result != .passed })
            }
            notCoveredRows
            if brokenRules, let rules = job.rules { FactoryJobRules(rules: rules) }
            if ciFailed || ciPending { ciRows(job) }
            if let moved = job.baseMoved, moved.commits > 0 {
                Text("The base moved · \(moved.commits) commit\(moved.commits == 1 ? "" : "s"). Update and merge merges it into the job's branch and runs Check again on the new commit; Review runs again only if the job's own diff changed. Then CI, and the merge comes back to you.")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12).padding(.vertical, 9)
                    .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            if let hold = job.mainFailing {
                Text("\(FactoryWords.cantMerge(hold)). \(FactoryWords.mergeWhen)")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12).padding(.vertical, 9)
                    .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            if let comments = job.prComments, !comments.isEmpty { commentRows(comments) }
            // Full verification details, review notes, CI checks, and brief folded under one toggle.
            shipDetailsSection(job: job, glance: glance, review: review, showCiInside: !(ciFailed || ciPending), showRulesInside: !brokenRules)
            if job.trial == true {
                Text("This is what its pull request would hold. Took \(FactoryWords.minutes(job.workMs)) min of work and \(FactoryWords.usd(job.usd)).").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            } else if let gate = job.gate, !gate.answers.contains("merge"), !gate.answers.contains("update_merge") {
                Text(gate.title).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
            } else if let gate = job.gate, gate.title.hasPrefix("GitHub didn't merge") {
                Text(gate.title).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
            }
            if job.trial == true, factory?.state == .draft, let lacks, !lacks.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("Before you can activate it · \(lacks.map { FactoryWords.lacks($0.what) }.joined(separator: " · "))").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                        .help(lacks.map(\.text).joined(separator: "\n"))
                    Button("Open Setup") { item = .factory(job.factory) }.buttonStyle(.link).font(.system(size: 12))
                }
            }
            answers(mergeNote(job)) {
                if job.trial == true { cancelButton(job) } else { Button("Close PR") { confirmClose = true }.buttonStyle(PillStyle()) }
                if let comments = job.prComments, !comments.isEmpty {
                    Menu("Send Back…") {
                        Button("With the Comments…") { writing = .sendBackComments }
                        Button("With Your Words…") { writing = .sendBack }
                    }
                    .menuStyle(.borderlessButton).fixedSize()
                } else {
                    Button("Send Back…") { writing = .sendBack }.buttonStyle(PillStyle(kind: .toolbar))
                }
                if let pr = job.pr, let url = FactoryWords.link(pr.url) {
                    Button("Open on GitHub") { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .toolbar))
                }
                if job.trial == true {
                    if factory?.state == .draft { Button("Activate…") { activating = true }.buttonStyle(PillStyle(kind: .primary)).disabled(lacks?.isEmpty != true).help(lacks?.isEmpty == false ? "It lacks something first" : "Turn the factory on; this can go on to Ship as its first job") }
                } else if job.gate?.answers.contains("update_merge") == true {
                    Button("Update and Merge…") { confirmMerge = true }.buttonStyle(PillStyle(kind: .primary)).disabled(job.mainFailing != nil)
                } else if job.gate?.answers.contains("merge") == true {
                    // Merges what you reviewed straight away; Update and Merge asks, as it changes the branch first.
                    Button("Merge") { answer("merge") }.buttonStyle(PillStyle(kind: .primary)).disabled(job.mainFailing != nil)
                }
            }
        }
    }

    private func shipPill(ok: Bool, failed: Bool, text: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: ok ? "checkmark" : failed ? "xmark" : "exclamationmark")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(ok ? Color.dsGreen : failed ? Color.dsRed : Color.dsWarn)
            Text(text).font(.system(size: 12)).foregroundStyle(ok ? Color.dsFg2 : failed ? Color.dsRed : Color.dsFg)
        }
        .padding(.horizontal, 8).frame(height: 24)
        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    private func shipNeutralPill(text: String) -> some View {
        Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            .padding(.horizontal, 8).frame(height: 24)
            .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    private func shipDetailsSection(job: FactoryJob, glance: ShipGlance, review: FactoryStep?, showCiInside: Bool, showRulesInside: Bool) -> some View {
        let subtitle = [glance.provedLine, review != nil ? "Review" : nil, job.ci?.checks.isEmpty == false ? "CI" : nil].compactMap { $0 }.joined(separator: " · ")
        return VStack(alignment: .leading, spacing: 10) {
            Button { withAnimation(.snappy(duration: 0.18)) { showShipDetails.toggle() } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
                        .rotationEffect(.degrees(showShipDetails ? 90 : 0))
                    Text("Evidence and details").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                    if !showShipDetails, !subtitle.isEmpty {
                        Text("· \(subtitle)").font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                    }
                    Spacer()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if showShipDetails {
                VStack(alignment: .leading, spacing: 10) {
                    if let commit = job.evidence.first(where: { $0.requirement != "reproduction" })?.commit {
                        Text("Evidence on \(Text(String(commit.prefix(7))).font(.system(size: 12, design: .monospaced))), run by Piopio")
                            .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    if !job.evidence.isEmpty {
                        evidenceRows(job, only: { _ in true })
                    }
                    if let review {
                        HStack(spacing: 8) {
                            Text("Review").font(.system(size: 13, weight: .semibold))
                            Text(Inline.attributed(review.summary ?? "")).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                            Spacer()
                            Button("Read It") { open("The review", file: "review.md", job) }.buttonStyle(.link).font(.system(size: 13))
                        }
                    }
                    if showRulesInside, let rules = job.rules { FactoryJobRules(rules: rules) }
                    if showCiInside { ciRows(job) }
                    if let brief {
                        HStack(spacing: 8) {
                            Text("Brief").font(.system(size: 13, weight: .semibold))
                            if !brief.wontDoItems.isEmpty {
                                Text("\(brief.wontDoItems.count) out of scope").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                            }
                            Spacer()
                            Button("Read Full Brief") { open("The brief", file: "job.md", job) }.buttonStyle(.link).font(.system(size: 13))
                        }
                    }
                }
                .padding(12)
                .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
        }
        .padding(.top, 2)
    }

    /// The checks on the job's head, one line each.
    @ViewBuilder private func ciRows(_ job: FactoryJob) -> some View {
        if let ci = job.ci, !ci.checks.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(ci.checks.enumerated()), id: \.offset) { _, c in
                    HStack(spacing: 8) {
                        Group {
                            switch c.conclusion {
                            case nil: ProgressView().controlSize(.mini)
                            case "success", "neutral", "skipped": Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsGreen)
                            default: Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsRed)
                            }
                        }
                        .frame(width: 14)
                        Text(c.name).font(.system(size: 12)).foregroundStyle(Color.dsFg)
                        Spacer()
                        if let url = c.url.flatMap(FactoryWords.link) { Button("Details") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 12)) }
                    }
                }
            }
        } else if job.ci?.summary == FactoryJob.Ci.Summary.none {
            Text("No CI ran on this commit: the evidence above is what proves it.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        }
    }

    /// Comments on the pull request from the repository's people: here, not sent to the agent until you send them back.
    private func commentRows(_ comments: [FactoryJob.PrComment]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(comments.count == 1 ? "1 comment on the pull request" : "\(comments.count) comments on the pull request").font(.system(size: 13, weight: .semibold))
            ForEach(Array(comments.suffix(5).enumerated()), id: \.offset) { _, c in
                VStack(alignment: .leading, spacing: 2) {
                    Text([c.author, c.path].compactMap { $0 }.joined(separator: " · ")).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                    Text(Inline.attributed(c.body)).font(.system(size: 12)).foregroundStyle(Color.dsFg).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    /// The comments as Send back's text, for you to trim before it goes.
    private func commentsText(_ job: FactoryJob?) -> String {
        let comments = job?.prComments ?? []
        return "Comments on the pull request:\n\n" + comments.map { c in "- \(c.author)\(c.path.map { " on \($0)" } ?? ""): \(c.body)" }.joined(separator: "\n")
    }

    private func mergeNote(_ job: FactoryJob) -> String {
        guard let head = job.gate?.head else { return "" }
        if job.gate?.answers.contains("update_merge") == true { return "Nothing merges until Check passes on the updated commit." }
        return job.gate?.answers.contains("merge") == true ? "Merges \(head.prefix(7)) exactly; GitHub refuses if the branch moved." : ""
    }

    private func mergeQuestion(_ job: FactoryJob?) -> String {
        let pr = job.flatMap(FactoryWords.pr) ?? "the pull request"
        return job?.gate?.answers.contains("update_merge") == true ? "Update \(pr) with its base?" : "Merge \(pr)?"
    }

    private func mergeMessage(_ job: FactoryJob?) -> String {
        guard let job, let head = job.gate?.head else { return "" }
        if job.gate?.answers.contains("update_merge") == true {
            return "The base merges into the job's branch and Check runs again; the merge itself waits for you once CI passes. A conflict goes back to \(fixer)."
        }
        return "It's marked ready and merged on GitHub at \(head.prefix(7)), the commit the evidence is about. This publishes it to \(job.base?.branch ?? "the base branch")."
    }

    private func evidenceRows(_ job: FactoryJob, only: (FactoryEvidence) -> Bool) -> some View {
        // The reproduction first (the bug, before the fix), then the brief's requirements, then the project's check.
        // Yours come last, under their own line (SF49).
        let rows = FactoryScenarios.sorted(job.evidence.filter(only))
        return VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { i, e in
                if e.scenario != nil, i > 0, rows[i - 1].scenario == nil, let passing = FactoryScenarios.passing(rows) {
                    Text("Scenarios · \(passing), never shown to the agents that write the code").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 10).padding(.bottom, 2)
                }
                evidenceRow(e)
                if i < rows.count - 1 { Divider() }
            }
        }
    }

    /// A requirement and what its command found. It opens in place: the command, the tests it names and its output.
    @ViewBuilder private func evidenceRow(_ e: FactoryEvidence) -> some View {
        let r = brief?.requirement(e.requirement)
        let title = e.requirement == "project" ? "Project check" : e.requirement == "reproduction" ? "The bug, before the fix" : "\(e.requirement) · \(e.scenario?.name ?? r?.text ?? e.how)"
        let isOpen = opened.contains(e.requirement)
        VStack(alignment: .leading, spacing: 0) {
            if e.command.isEmpty {
                evidenceLine(e, r, title, isOpen: nil)
            } else {
                Button { withAnimation(.snappy(duration: 0.18)) { if isOpen { opened.remove(e.requirement) } else { opened.insert(e.requirement) } } } label: { evidenceLine(e, r, title, isOpen: isOpen) }
                    .buttonStyle(.plain)
                    .accessibilityValue(isOpen ? "Open" : "Closed")
            }
            if isOpen { evidenceDetail(e, title).padding(.leading, 24).padding(.bottom, 12) }
        }
    }

    private func evidenceLine(_ e: FactoryEvidence, _ r: FactoryBrief.Requirement?, _ title: String, isOpen: Bool?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            EvidenceMark(result: FactoryScenarios.mark(e))
            VStack(alignment: .leading, spacing: 2) {
                Text(Inline.attributed(title)).font(.system(size: 13)).foregroundStyle(Color.dsFg).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Text(FactoryWords.evidence(e, r)).font(.system(size: 12)).foregroundStyle(e.result == .passed ? Color.dsFg2 : FactoryScenarios.mark(e) == .failed ? Color.dsRed : Color.dsWarn).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            if let ran = e.ran { Text(ran).font(.system(size: 12)).foregroundStyle(Color.dsFg2).monospacedDigit().fixedSize() }
            if let isOpen {
                Image(systemName: "chevron.right").font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
                    .rotationEffect(.degrees(isOpen ? 90 : 0)).accessibilityHidden(true)
            }
        }
        .padding(.vertical, 8)
        .contentShape(Rectangle())
    }

    private func evidenceDetail(_ e: FactoryEvidence, _ title: String) -> some View {
        let tests = e.named
        return VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: e.command).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            if !tests.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(tests.prefix(8).enumerated()), id: \.offset) { _, t in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Image(systemName: t.result == .passed ? "checkmark" : t.result == .failed ? "xmark" : "minus").font(.system(size: 9, weight: .bold))
                                .foregroundStyle(t.result == .passed ? Color.dsGreen : t.result == .failed ? Color.dsRed : Color.dsFg3).frame(width: 12)
                                .accessibilityLabel(t.result.rawValue)
                            Text(verbatim: t.name).font(.system(size: 12)).foregroundStyle(Color.dsFg).lineLimit(2)
                        }
                    }
                    if tests.count > 8 { Text("and \(tests.count - 8) more in its output").font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.leading, 20) }
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(e.run).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                Spacer(minLength: 0)
                if let job, !e.output.isEmpty { Button("See Output") { open("Evidence · \(String(Inline.attributed(title).characters))", file: e.output, job, monospaced: true) }.buttonStyle(.link).font(.system(size: 12)) }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    /// A scenario that failed at Check while the job works on it again: what it saw, and all Implement was told of it.
    @ViewBuilder private func toldOfScenarios(_ job: FactoryJob) -> some View {
        let failed = FactoryScenarios.sentBack(job.evidence)
        if !failed.isEmpty {
            card {
                Text("Sent back: \(FactoryWords.proved(job).replacing(" · ", with: ", "))").font(.system(size: 13, weight: .semibold))
                evidenceRows(job, only: { e in failed.contains(e) })
                Text("What \(fixer) was told").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                field { Text(failed.compactMap(\.scenario?.told).joined(separator: "\n")).font(.system(size: 13)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
            }
        }
    }

    @ViewBuilder private var notCoveredRows: some View {
        if let items = factory?.baseCheck?.notCovered, !items.isEmpty {
            ForEach(items, id: \.test) { n in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("!").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.dsWarn).frame(width: 14)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Not covered here · \(n.test)").font(.system(size: 13))
                        Text(n.why == .sandbox ? "can't run inside Piopio's sandbox · run it yourself" : "broken on the base · it can't fail or pass this job").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    Spacer()
                    if let command = factory?.baseCheck?.command, !command.isEmpty {
                        Text(command).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle).frame(maxWidth: 240, alignment: .trailing)
                            .textSelection(.enabled)
                    }
                }
                .padding(.vertical, 6)
            }
        }
    }

    // MARK: Reading and answering

    private func load() async {
        guard let got = await engine.factoryJob(id) else { missing = true; return }
        job = got
        if let text = await engine.factoryFile(job: id, name: "job.md") { brief = FactoryBrief(text) }
        // Read again when something changes, so what you fixed in the project's settings stops being asked for.
        lacks = got.trial == true && got.gate?.kind == .trial && factory?.state == .draft ? await engine.factory(got.factory)?.missing ?? [] : nil
        if got.gate?.kind == .note, let path = got.notes?.first(where: { $0.station == got.gate?.station })?.path { note = await engine.factoryFile(job: id, name: path)?.trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    private func open(_ title: String, file: String, _ job: FactoryJob, monospaced: Bool = false) {
        Task {
            let text = await engine.factoryFile(job: job.id, name: file) ?? ""
            reading = FactoryReading(title: title, text: text, monospaced: monospaced, markdown: !monospaced)
        }
    }

    private func openEvidence(_ job: FactoryJob) {
        Task {
            var parts: [String] = []
            for e in job.evidence where !e.output.isEmpty {
                parts.append(await engine.factoryFile(job: job.id, name: e.output) ?? "")
            }
            reading = FactoryReading(title: "Evidence", text: parts.joined(separator: "\n\n"), monospaced: true)
        }
    }

    private func openDiff(_ job: FactoryJob, title: String, paths: [String] = []) {
        Task {
            do {
                var text = ""
                if paths.isEmpty { text = try await engine.factoryDiff(job: job.id) }
                else { for p in paths { text += try await engine.factoryDiff(job: job.id, path: p) } }
                reading = FactoryReading(title: title, text: text, monospaced: true)
            } catch { self.error = error.localizedDescription }
        }
    }

    private func answer(_ a: String, text: String? = nil) {
        guard let job else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                self.job = try await engine.answerFactoryGate(job: job, answer: a, text: text)
                error = nil
            } catch { self.error = error.localizedDescription }
        }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
        }
    }
}

/// The brief drawn for a human decision: plain summary + clean checklist first; test commands, tags, Won't do and
/// expected files folded under "Technical details".
struct FactoryBriefBody: View {
    let brief: FactoryBrief
    @State private var showDetails = false

    private var hasDetails: Bool {
        brief.requirements.contains { $0.command != nil || $0.critical || $0.keepsWorking || $0.reproduces }
            || !brief.wontDoItems.isEmpty
            || !brief.touches.isEmpty
    }

    private var detailsSummary: String {
        let checks = brief.requirements.count { $0.command != nil }
        let parts = [
            checks > 0 ? "\(checks) \(checks == 1 ? "check" : "checks")" : nil,
            !brief.wontDoItems.isEmpty ? "won't do" : nil,
            !brief.touches.isEmpty ? "\(brief.touches.count) \(brief.touches.count == 1 ? "file" : "files")" : nil,
        ].compactMap { $0 }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !brief.clarify.isEmpty {
                Text(Inline.attributed("Needs clarifying: \(brief.clarify)")).font(.system(size: 13)).foregroundStyle(Color.dsFg)
            }
            if !brief.changes.isEmpty {
                Text(Inline.attributed(brief.changes))
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg).lineSpacing(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !brief.requirements.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Done when").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                    ForEach(brief.requirements) { r in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("\(r.n).").foregroundStyle(Color.dsFg3).monospacedDigit()
                            VStack(alignment: .leading, spacing: 2) {
                                Text(Inline.attributed(r.text))
                                    .foregroundStyle(Color.dsFg)
                                    .fixedSize(horizontal: false, vertical: true)
                                if r.command == nil {
                                    Text("Nothing checks it: look yourself")
                                        .font(.system(size: 11.5)).foregroundStyle(r.critical ? Color.dsWarn : Color.dsFg2)
                                }
                            }
                        }
                        .font(.system(size: 13))
                    }
                }
            }
            if hasDetails {
                VStack(alignment: .leading, spacing: 8) {
                    Button { withAnimation(.snappy(duration: 0.18)) { showDetails.toggle() } } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
                                .rotationEffect(.degrees(showDetails ? 90 : 0))
                            Text("Technical details").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                            if !showDetails, !detailsSummary.isEmpty {
                                Text("· \(detailsSummary)").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                            }
                            Spacer()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if showDetails {
                        VStack(alignment: .leading, spacing: 12) {
                            if !brief.requirements.isEmpty {
                                VStack(alignment: .leading, spacing: 8) {
                                    Text("How each item is checked").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                                    ForEach(brief.requirements) { r in
                                        VStack(alignment: .leading, spacing: 2) {
                                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                                Text("\(r.n).").font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                                                if let command = r.command {
                                                    Text(verbatim: command).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                                                } else {
                                                    Text("No automated command").font(.system(size: 12)).foregroundStyle(Color.dsWarn)
                                                }
                                            }
                                            let note = marks(r)
                                            if !note.isEmpty {
                                                Text(note).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).padding(.leading, 18)
                                            }
                                        }
                                    }
                                }
                            }
                            if !brief.wontDoItems.isEmpty {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("Won't do").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                                    ForEach(Array(brief.wontDoItems.enumerated()), id: \.offset) { _, line in
                                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                                            Text("•").foregroundStyle(Color.dsFg3).accessibilityHidden(true)
                                            Text(Inline.attributed(line)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                                        }
                                    }
                                }
                            }
                            if !brief.touches.isEmpty {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("Expected files").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                                    ForEach(Array(brief.touches.enumerated()), id: \.offset) { _, path in
                                        Text(Inline.attributed(path)).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
                .padding(.top, 2)
            }
        }
    }

    private func marks(_ r: FactoryBrief.Requirement) -> String {
        [r.critical ? "critical" : nil, r.reproduces ? "shown by a test before the fix" : nil, r.keepsWorking ? "keeps working" : nil].compactMap { $0 }.joined(separator: " · ")
    }
}

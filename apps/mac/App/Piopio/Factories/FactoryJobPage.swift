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
    @State var job: FactoryJob?
    @State var missing = false
    @State var brief: FactoryBrief?
    /// Verification details, review and CI folded at Ship until opened.
    @State var showShipDetails = false
    /// The note waiting for you (SF45).
    @State var note: String?
    @State var reading: FactoryReading?
    @State var writing: Writing?
    @State var busy = false
    @State var error: String?
    @State var confirmClose = false
    @State var confirmMerge = false
    /// Decline waits for your OK.
    @State var declining: FactoryJob?
    @State var confirmCancel = false
    @State var requeuing: FactoryJob?
    /// Activate, from a trial's end: with what it made to ship.
    @State var activating = false
    /// What its draft lacks to be turned on (SF19), at a trial's end; nil until the engine says.
    @State var lacks: [FactoryMissing]?
    /// The rows of evidence you opened.
    @State var opened: Set<String> = []

    /// A text you write for the gate: what should change, or the brief as you want it.
    enum Writing: String, Identifiable { case editPlan, editNote, sendBackNote, sendBack, sendBackComments, editBrief, post, answer, split; var id: String { rawValue } }

    /// What an edited brief does, at the gate it's edited from.
    var editNote: String {
        switch job?.gate?.kind {
        case .brief: "\(fixer) gets the brief as you leave it here. Keep the numbered requirements under “Done when”, each with “Check:” and its command."
        case .reproduce: "Reproduce writes the test the brief names, as you leave it here."
        default: "\(fixer) reads the brief again and makes the code match it; Check and Review run again after."
        }
    }

    /// Where returns go: "Implement", or Bug fixer's "Fix".
    var fixer: String { FactoryWords.fixer(job?.stations ?? [], from: job?.gate?.station) }

    static let capturesEnd = DebugAutomation.enabled && ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "end"
    var factory: Factory? { job.flatMap { j in engine.factories.first { $0.id == j.factory } } }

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

    func breadcrumb(_ job: FactoryJob) -> some View {
        HStack(spacing: 6) {
            Button(factory?.playbook.name ?? "Factory") { item = .factory(job.factory) }
                .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            Image(systemName: "chevron.right").font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
            Text("\(job.trial == true ? "Trial · " : "")\(job.item.title)").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
        }
    }

    /// What a trial is, whether the draft has changed since, or how a job that began as one joined the line (SF21).
    func trialNote(_ job: FactoryJob) -> String? {
        if job.trial == true {
            let what = "A trial: nothing is sent to GitHub\(job.item.issue.map { ", and \($0.name) stays as it is" } ?? "")."
            return job.earlierDraft == true ? "\(what) Tested an earlier draft: its setup changed since." : what
        }
        guard let c = job.carried else { return nil }
        let again = c.again ?? []
        return "Began as a trial, and joined the line at \(FactoryWords.time(c.at)). " + (again.isEmpty ? "Nothing had changed, so it went straight to Ship." : "Checked again, since \(again.formatted(.list(type: .and))).")
    }

    /// Its plan was approved: it's its jobs now, not a line of stations (SF50).
    func isInitiative(_ job: FactoryJob) -> Bool { job.initiative?.approved == true }

    /// "48 min · 96 turns · $1.62 of $3 · you 6 min".
    func spend(_ job: FactoryJob) -> String {
        if isInitiative(job), let i = job.initiative { return ["\(FactoryWords.usd(i.usd)) in all", FactoryYou.words(i.youMs).map { "you \($0)" }].compactMap { $0 }.joined(separator: " · ") }
        let work = "\(FactoryWords.minutes(job.workMs)) min · \(job.turns) \(job.turns == 1 ? "turn" : "turns") · \(FactoryWords.usd(job.usd)) of \(FactoryWords.usd(job.limits.perJobUsd))"
        return FactoryYou.words(job.youMs).map { "\(work) · you \($0)" } ?? work
    }

    func finished(_ job: FactoryJob) -> Bool { FactoryWords.finished(job) }

    // MARK: Initiative (SF50)

    /// What it asks of you or how it ended, its jobs, and what the whole must do.
    @ViewBuilder func initiative(_ job: FactoryJob, _ i: FactoryJob.Initiative) -> some View {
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
    func wholeOn(_ job: FactoryJob) -> String {
        "Checked on \(job.base?.branch ?? "your main branch")\(job.evidence.first.map { " at \($0.commit.prefix(7))" } ?? ""), run by Piopio."
    }

    // MARK: Timeline

    enum Place { case done, current, ahead }

    func place(_ job: FactoryJob, _ index: Int) -> Place {
        let current = job.stations.firstIndex { $0.id == job.station } ?? 0
        if job.status == .shipped { return .done }
        if index < current { return .done }
        if index == current { return .current }
        return .ahead
    }

    func timeline(_ job: FactoryJob) -> some View {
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

    @ViewBuilder func marker(_ p: Place, _ n: Int, _ job: FactoryJob, _ station: FactoryStation) -> some View {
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

    func steps(_ job: FactoryJob, _ station: FactoryStation) -> [FactoryStep] { job.steps.filter { $0.station == station.id } }

    func doneLine(_ job: FactoryJob, _ station: FactoryStation) -> some View {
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
    @ViewBuilder func conversations(_ job: FactoryJob, _ station: FactoryStation) -> some View {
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

    @ViewBuilder func link(_ job: FactoryJob, _ station: FactoryStation) -> some View {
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

    func aheadLine(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        // A trial has no pull request at its end (SF21).
        let preview = job.trial == true && station.kind == .ship
        return HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(preview ? "Local preview" : station.name).font(.system(size: 13)).foregroundStyle(Color.dsFg3)
            Text(preview ? "What its pull request would hold" : station.does).font(.system(size: 13)).foregroundStyle(Color.dsFg3).lineLimit(1)
        }
        .frame(minHeight: 24)
    }

    // MARK: Reading and answering

    func load() async {
        guard let got = await engine.factoryJob(id) else { missing = true; return }
        job = got
        if let text = await engine.factoryFile(job: id, name: "job.md") { brief = FactoryBrief(text) }
        // Read again when something changes, so what you fixed in the project's settings stops being asked for.
        lacks = got.trial == true && got.gate?.kind == .trial && factory?.state == .draft ? await engine.factory(got.factory)?.missing ?? [] : nil
        if got.gate?.kind == .note, let path = got.notes?.first(where: { $0.station == got.gate?.station })?.path { note = await engine.factoryFile(job: id, name: path)?.trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    func open(_ title: String, file: String, _ job: FactoryJob, monospaced: Bool = false) {
        Task {
            let text = await engine.factoryFile(job: job.id, name: file) ?? ""
            reading = FactoryReading(title: title, text: text, monospaced: monospaced, markdown: !monospaced)
        }
    }

    func openEvidence(_ job: FactoryJob) {
        Task {
            var parts: [String] = []
            for e in job.evidence where !e.output.isEmpty {
                parts.append(await engine.factoryFile(job: job.id, name: e.output) ?? "")
            }
            reading = FactoryReading(title: "Evidence", text: parts.joined(separator: "\n\n"), monospaced: true)
        }
    }

    func openDiff(_ job: FactoryJob, title: String, paths: [String] = []) {
        Task {
            do {
                var text = ""
                if paths.isEmpty { text = try await engine.factoryDiff(job: job.id) }
                else { for p in paths { text += try await engine.factoryDiff(job: job.id, path: p) } }
                reading = FactoryReading(title: title, text: text, monospaced: true)
            } catch { self.error = error.localizedDescription }
        }
    }

    func answer(_ a: String, text: String? = nil) {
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

    func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
        }
    }
}

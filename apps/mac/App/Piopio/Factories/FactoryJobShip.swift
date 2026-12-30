import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// A job page's pull request (SF12, §5.3): what it changed and was checked, and Merge.
extension FactoryJobPage {
    // MARK: Ship (SF12, §5.3)

    func sameFiles(_ same: [FactoryJob.SameFile]) -> some View {
        ForEach(same, id: \.job) { s in SameFilesRow(same: s) { item = .factoryJob(s.job) } }
    }

    func shipCard(_ job: FactoryJob, _ station: FactoryStation) -> some View {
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

    func shipPill(ok: Bool, failed: Bool, text: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: ok ? "checkmark" : failed ? "xmark" : "exclamationmark")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(ok ? Color.dsGreen : failed ? Color.dsRed : Color.dsWarn)
            Text(text).font(.system(size: 12)).foregroundStyle(ok ? Color.dsFg2 : failed ? Color.dsRed : Color.dsFg)
        }
        .padding(.horizontal, 8).frame(height: 24)
        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    func shipNeutralPill(text: String) -> some View {
        Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            .padding(.horizontal, 8).frame(height: 24)
            .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    func shipDetailsSection(job: FactoryJob, glance: ShipGlance, review: FactoryStep?, showCiInside: Bool, showRulesInside: Bool) -> some View {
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
    @ViewBuilder func ciRows(_ job: FactoryJob) -> some View {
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
    func commentRows(_ comments: [FactoryJob.PrComment]) -> some View {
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
    func commentsText(_ job: FactoryJob?) -> String {
        let comments = job?.prComments ?? []
        return "Comments on the pull request:\n\n" + comments.map { c in "- \(c.author)\(c.path.map { " on \($0)" } ?? ""): \(c.body)" }.joined(separator: "\n")
    }

    func mergeNote(_ job: FactoryJob) -> String {
        guard let head = job.gate?.head else { return "" }
        if job.gate?.answers.contains("update_merge") == true { return "Nothing merges until Check passes on the updated commit." }
        return job.gate?.answers.contains("merge") == true ? "Merges \(head.prefix(7)) exactly; GitHub refuses if the branch moved." : ""
    }

    func mergeQuestion(_ job: FactoryJob?) -> String {
        let pr = job.flatMap(FactoryWords.pr) ?? "the pull request"
        return job?.gate?.answers.contains("update_merge") == true ? "Update \(pr) with its base?" : "Merge \(pr)?"
    }

    func mergeMessage(_ job: FactoryJob?) -> String {
        guard let job, let head = job.gate?.head else { return "" }
        if job.gate?.answers.contains("update_merge") == true {
            return "The base merges into the job's branch and Check runs again; the merge itself waits for you once CI passes. A conflict goes back to \(fixer)."
        }
        return "It's marked ready and merged on GitHub at \(head.prefix(7)), the commit the evidence is about. This publishes it to \(job.base?.branch ?? "the base branch")."
    }

    func evidenceRows(_ job: FactoryJob, only: (FactoryEvidence) -> Bool) -> some View {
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
    @ViewBuilder func evidenceRow(_ e: FactoryEvidence) -> some View {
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

    func evidenceLine(_ e: FactoryEvidence, _ r: FactoryBrief.Requirement?, _ title: String, isOpen: Bool?) -> some View {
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

    func evidenceDetail(_ e: FactoryEvidence, _ title: String) -> some View {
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
    @ViewBuilder func toldOfScenarios(_ job: FactoryJob) -> some View {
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

    @ViewBuilder var notCoveredRows: some View {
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
}

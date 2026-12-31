import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// The Factories page's review deck (docs/design/factories-simplify.md, state A): what waits on you across every factory,
// a pull request's summary, what to look at first and its diff inline, with the decision bar under it.
extension FactoriesPage {
    // MARK: State 3 — Cross-Factory Review Deck

    var reviewDeck: some View {
        let prs = waitingJobs.filter { [.ship, .trial].contains($0.gate?.kind) }
        let questions = waitingJobs.filter { $0.gate?.kind == .clarify }
        let briefsWaiting = waitingJobs.filter { $0.gate?.kind == .brief }
        let others = waitingJobs.filter { ![.ship, .trial, .clarify, .brief].contains($0.gate?.kind) }

        return VStack(spacing: 0) {
            PageHeader {
                HStack(spacing: 8) {
                    Button {
                        seenWaiting.formUnion(waitingJobs.map(\.id))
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

    func deckGroup(_ heading: String, _ jobs: [FactoryJob]) -> some View {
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

    func deckRailStatus(_ job: FactoryJob) -> (text: String, warn: Bool)? {
        guard [.ship, .trial].contains(job.gate?.kind) else { return nil }
        let issues = deckAttentionItems(job).count
        if issues > 0 { return ("\(issues) \(issues == 1 ? "thing" : "things") to look at", true) }
        return ("Checked and ready", false)
    }

    func deckAttentionItems(_ job: FactoryJob) -> [(title: String, detail: String, revealsDiff: Bool)] {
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
    func deckShipDetail(_ job: FactoryJob) -> some View {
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
                        Button("Update and Merge…") { updatingMerge = job }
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

    func diffCard(_ file: DiffFile, flagged: String?) -> some View {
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

    func deckClarifyDetail(_ job: FactoryJob) -> some View {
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
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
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
    func note(_ job: FactoryJob, in notes: Binding<[String: String]>) -> Binding<String> {
        Binding(get: { notes.wrappedValue[job.id] ?? "" }, set: { notes.wrappedValue[job.id] = $0.isEmpty ? nil : $0 })
    }

    func sendClarifyAnswer(_ job: FactoryJob) {
        let text = (answerNotes[job.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        answerNotes[job.id] = nil
        answer(job, "answer", text: text)
    }

    func deckBriefDetail(_ job: FactoryJob) -> some View {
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
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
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

    func deckAcceptDetail(_ job: FactoryJob) -> some View {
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
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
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

    func deckGenericDetail(_ job: FactoryJob) -> some View {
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

    func isFlaggedFile(_ path: String, in job: FactoryJob) -> String? {
        if job.testsChanged.contains(path) { return "Existing test changed" }
        if let look = job.look, CloserLook.paths(look).contains(path) { return "Worth a closer look" }
        return nil
    }

    func prioritizedDiff(_ job: FactoryJob) -> [DiffFile] {
        let raw = diffs[job.id] ?? []
        return raw.sorted { a, b in
            let fa = isFlaggedFile(a.path, in: job) != nil ? 0 : 1
            let fb = isFlaggedFile(b.path, in: job) != nil ? 0 : 1
            return fa < fb
        }
    }
}

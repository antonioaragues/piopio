import PiopioKit
import PiopioTranscript
import SwiftUI

/// A finished job's gate on Home (docs/spec/56 SF29): first what wants your eyes (what failed or isn't proved, the
/// existing tests it changed, a base that moved), then what's proved, folded to one line. It reads the job the page
/// reads; until it has it, or if the job isn't at this gate any more, `text` is what the decision itself says.
struct ShipGlanceView<Plain: View>: View {
    let engine: EngineController
    let decision: Decision
    @Binding var item: SidebarItem
    @Binding var cantMerge: Bool
    @ViewBuilder let text: Plain
    @State private var job: FactoryJob?
    @State private var brief: FactoryBrief?
    @State private var showProved = false
    @State private var opened: Set<String> = []
    @State private var reading: FactoryReading?
    @State private var error: String?

    /// The job as this decision asks about it, never another gate's.
    private var shown: (FactoryJob, FactoryGate)? {
        guard let job, let gate = job.gate, decision.id == "factory:\(job.id):\(gate.id)" else { return nil }
        return (job, gate)
    }

    var body: some View {
        Group {
            if let (job, gate) = shown { card(job, gate) } else { text }
        }
        .task(id: "\(decision.hash) \(engine.factoriesGeneration)") { await load() }
        .sheet(item: $reading) { r in FactoryReadSheet(title: r.title, text: r.text, monospaced: r.monospaced, markdown: r.markdown) }
    }

    private func card(_ job: FactoryJob, _ gate: FactoryGate) -> some View {
        let glance = ShipGlance(job.evidence)
        return VStack(alignment: .leading, spacing: 0) {
            Rows {
                // Summary of what changed; when Hands-off approved its own brief, keep a quiet note so you know.
                if let brief, !brief.changes.isEmpty || job.brief?.byItself == true {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: "doc.text").font(.system(size: 11)).foregroundStyle(Color.dsWaitingText).frame(width: 14).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 3) {
                            if !brief.changes.isEmpty {
                                Text.withCode(brief.changes).foregroundStyle(Color.dsFg).lineLimit(3).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
                            }
                            if job.brief?.byItself == true {
                                Text("Started on its own brief").font(.system(size: 12)).foregroundStyle(Color.dsWaitingText)
                            }
                        }
                        Spacer(minLength: 12)
                        link(job.brief?.byItself == true ? "Read it" : "Brief") { reading = FactoryReading(title: "The brief", text: brief.text, markdown: true) }
                    }
                    .padding(.vertical, 10)
                }
                ForEach(job.sameFiles ?? [], id: \.job) { s in SameFilesRow(same: s, quiet: Color.dsWaitingText) { item = .factoryJob(s.job) }.padding(.vertical, 10) }
                if let hold = job.mainFailing { row(.unverified, FactoryWords.cantMerge(hold)) { Text(FactoryWords.mergeWhen).font(.system(size: 12)).foregroundStyle(Color.dsWaitingText) } }
                // What Implement answered last: it may be the brief's check that's wrong.
                if let said = gate.said, !said.isEmpty {
                    row(.unverified, "\(FactoryWords.fixer(job.stations, from: job.gate?.station)) said") { Text.withCode(said).foregroundStyle(Color.dsFg) }
                }
                ForEach(glance.look, id: \.requirement) { e in
                    row(FactoryScenarios.mark(e), ShipGlance.heading(e), action: e.output.isEmpty ? nil : ("See Output", { open(e, job) })) {
                        if let s = e.scenario {
                            Text.withCode("\(e.requirement) · \(s.name)").foregroundStyle(Color.dsFg)
                            Text(FactoryScenarios.evidence(e)).font(.system(size: 12)).foregroundStyle(Color.dsWaitingText)
                        }
                        if let r = brief?.requirement(e.requirement) { Text.withCode("\(r.n) · \(r.text)").foregroundStyle(Color.dsFg) }
                        if e.scenario == nil, let why = e.why { Text.withCode(why, size: 12).foregroundStyle(Color.dsWaitingText) }
                    }
                }
                ForEach(factory(job)?.baseCheck?.notCovered ?? [], id: \.test) { n in
                    row(.notCovered, "Not covered here") {
                        Text.withCode("`\(n.test)` \(n.why == .sandbox ? "can't run in the sandbox" : "is broken on the base")", size: 12).foregroundStyle(Color.dsWaitingText)
                    }
                }
                if job.ci?.summary == .failing {
                    row(.failed, "CI failed") {
                        Text(job.ci?.checks.filter { $0.conclusion.map { !["success", "neutral", "skipped"].contains($0) } ?? false }.map(\.name).joined(separator: " · ") ?? "")
                            .font(.system(size: 12)).foregroundStyle(Color.dsWaitingText)
                    }
                }
                if let rules = job.rules, !FactoryRuleWords.broken(rules).isEmpty { FactoryJobRules(rules: rules, quiet: Color.dsWaitingText).padding(.vertical, 10) }
                if let look = job.look, !look.reasons.isEmpty { closer(look, job) }
                if !job.testsChanged.isEmpty {
                    row(.unverified, job.testsChanged.count == 1 ? "1 existing test changed" : "\(job.testsChanged.count) existing tests changed", action: ("Show the Diff", { openDiff(job, "Changes to existing tests", job.testsChanged) })) {
                        Text.withCode(job.testsChanged.map { path in
                            let lines = job.diff?.first { $0.path == path }.map { " +\($0.added) −\($0.removed)" } ?? ""
                            return "`\((path as NSString).lastPathComponent)`\(lines)"
                        }.joined(separator: " · ") + (CloserLook.fewerTestLines(job).map { " · \($0)" } ?? ""), size: 12)
                        .foregroundStyle(Color.dsWaitingText).help(job.testsChanged.joined(separator: "\n"))
                    }
                }
                if let moved = job.baseMoved, moved.commits > 0 {
                    row(.unverified, "The base moved \(moved.commits) commit\(moved.commits == 1 ? "" : "s")") {
                        Text("Update and Merge merges it in and runs Check again.").font(.system(size: 12)).foregroundStyle(Color.dsWaitingText)
                    }
                }
                if let comments = job.prComments, !comments.isEmpty {
                    row(.unverified, comments.count == 1 ? "1 comment on the pull request" : "\(comments.count) comments on the pull request") {
                        Text(comments.map(\.author).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }.joined(separator: ", ")).font(.system(size: 12)).foregroundStyle(Color.dsWaitingText)
                    }
                }
                if let line = glance.provedLine { proved(line, glance, job) }
                changes(job)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).padding(.bottom, 10) }
        }
        .padding(.horizontal, 12)
        .background(Color.dsWaitingWell, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    /// A line of the card: its mark, what it is, more about it, and a way to see it.
    private func row<More: View>(_ result: FactoryEvidence.Result, _ title: String, action: (String, () -> Void)? = nil, @ViewBuilder more: () -> More) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            EvidenceMark(result: result)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                more().lineSpacing(2).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
            Spacer(minLength: 12)
            if let action { link(action.0, action.1) }
        }
        .padding(.vertical, 10)
    }

    /// What's worth a closer look (SF44): an eye, not "!", since nothing's wrong with it.
    private func closer(_ look: FactoryLook, _ job: FactoryJob) -> some View {
        let paths = CloserLook.paths(look)
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "eye").font(.system(size: 11)).foregroundStyle(Color.dsWaitingText).frame(width: 14).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                Text("Worth a closer look").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                CloserLookRows(look: look, files: job.diff?.count ?? 0, quiet: Color.dsWaitingText)
            }
            if !paths.isEmpty { link("Show These Files") { openDiff(job, "Worth a closer look", paths) } }
        }
        .padding(.vertical, 10)
    }

    private func proved(_ line: String, _ glance: ShipGlance, _ job: FactoryJob) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(.snappy(duration: 0.18)) { showProved.toggle() } } label: {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    EvidenceMark(result: .passed)
                    Text(line).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                    if let commit = glance.commit { Text.withCode("on `\(commit.prefix(7))`", size: 12).foregroundStyle(Color.dsWaitingText) }
                    Spacer(minLength: 12)
                    chevron(showProved)
                }
                .padding(.vertical, 10).contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityHint(showProved ? "Hides what's proved" : "Shows what's proved")
            if showProved {
                VStack(alignment: .leading, spacing: 0) { ForEach(glance.proved, id: \.requirement) { requirement($0, job) } }
                    .padding(.leading, 24).padding(.bottom, 6)
            }
        }
    }

    /// A proved requirement on one line; opened, whole, with why it counts and the command that checked it.
    private func requirement(_ e: FactoryEvidence, _ job: FactoryJob) -> some View {
        let isOpen = opened.contains(e.requirement)
        let r = brief?.requirement(e.requirement)
        let title = e.requirement == "project" ? "The project's check" : e.requirement == "reproduction" ? "The bug, before the fix" : e.scenario?.name ?? r?.text ?? e.how
        return VStack(alignment: .leading, spacing: 4) {
            Button { withAnimation(.snappy(duration: 0.18)) { if isOpen { opened.remove(e.requirement) } else { opened.insert(e.requirement) } } } label: {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Int(e.requirement) == nil && e.scenario == nil ? "" : e.requirement).font(.system(size: 12)).monospacedDigit().foregroundStyle(Color.dsWaitingText).frame(width: 16, alignment: .trailing)
                    Text.withCode(title).foregroundStyle(Color.dsFg).lineLimit(isOpen ? nil : 1).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 8)
                    // Opened, the line under it says so.
                    if !isOpen, let r, r.critical || r.keepsWorking { Text(r.critical ? "critical" : "keeps working").font(.system(size: 12)).foregroundStyle(Color.dsWaitingText) }
                    chevron(isOpen)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if isOpen {
                VStack(alignment: .leading, spacing: 3) {
                    Text(FactoryWords.evidence(e, r)).font(.system(size: 12))
                    Text(verbatim: e.command).font(.system(size: 11.5, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    if !e.output.isEmpty { link("See Output") { open(e, job) } }
                }
                .foregroundStyle(Color.dsWaitingText).padding(.leading, 24)
            }
        }
        .padding(.vertical, 5)
    }

    private func changes(_ job: FactoryJob) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "doc").font(.system(size: 11)).foregroundStyle(Color.dsWaitingText).frame(width: 14)
            if let diff = job.diff, !diff.isEmpty {
                HStack(spacing: 6) {
                    Text(FactoryWords.files(diff.count)).foregroundStyle(Color.dsFg)
                    Text("+\(diff.reduce(0) { $0 + $1.added })").foregroundStyle(Color.dsGreen)
                    Text("−\(diff.reduce(0) { $0 + $1.removed })").foregroundStyle(Color.dsWaitingText)
                }
                .font(.system(size: 13)).monospacedDigit()
            }
            Text([FactoryWords.pr(job), FactoryWords.ci(job), CloserLook.quiet(job)].compactMap { $0 }.joined(separator: " · ")).font(.system(size: 12)).foregroundStyle(Color.dsWaitingText)
            Spacer(minLength: 12)
            if job.diff?.isEmpty == false { link("View Changes") { openDiff(job, "The job's changes") } }
        }
        .padding(.vertical, 10)
    }

    private func link(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor).fixedSize()
    }

    private func chevron(_ open: Bool) -> some View {
        Image(systemName: "chevron.right").font(.system(size: 10, weight: .medium)).foregroundStyle(Color.dsWaitingText).rotationEffect(.degrees(open ? 90 : 0))
    }

    private func factory(_ job: FactoryJob) -> Factory? { engine.factories.first { $0.id == job.factory } }

    private func load() async {
        guard let got = await engine.factoryJob(decision.source.ref) else { job = nil; cantMerge = false; return }
        if let text = await engine.factoryFile(job: got.id, name: "job.md") { brief = FactoryBrief(text) }
        job = got
        cantMerge = got.mainFailing != nil
    }

    private func open(_ e: FactoryEvidence, _ job: FactoryJob) {
        Task { reading = FactoryReading(title: "Evidence", text: await engine.factoryFile(job: job.id, name: e.output) ?? "", monospaced: true) }
    }

    private func openDiff(_ job: FactoryJob, _ title: String, _ paths: [String] = []) {
        Task {
            do {
                var text = ""
                if paths.isEmpty { text = try await engine.factoryDiff(job: job.id) }
                for p in paths { text += try await engine.factoryDiff(job: job.id, path: p) }
                reading = FactoryReading(title: title, text: text, monospaced: true)
                error = nil
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// Rows with a hairline between them.
private struct Rows<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        Group(subviews: content) { rows in
            ForEach(rows) { r in
                if r.id != rows.first?.id { Rectangle().fill(Color.dsWaitingLine).frame(height: 1) }
                r
            }
        }
    }
}

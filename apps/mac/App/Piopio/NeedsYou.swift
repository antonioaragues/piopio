import PiopioKit
import PiopioTranscript
import SwiftUI

/// One thing that waits for you (docs/design v2, "Needs you"): an agent's approval, message, failed run or budget
/// stop, a Build session waiting on an approval or a question, or a problem a run reported with its task or setup
/// (`report_problem`, roadmap HL2: an agent's Inbox item or a conversation's note). Aggregated across the engine,
/// oldest first.
struct NeedsYouEntry: Identifiable {
    enum Kind { case approval, message, runFailed, budget, buildPrompt, watchdog, problem, decision }
    let id: String
    let kind: Kind
    let at: String
    var inbox: InboxItem?
    var agent: SessionSummary?
    var session: SessionSummary?
    /// The Watchdog's note (docs/spec/17 §4): a conversation that looks stuck or repeats itself.
    var watchdog: WatchdogNote?
    /// An automation run Piopio's monthly budget holds (docs/spec/34 OV3), with the budget it's past.
    var held: PiopioBudget.Held?
    var budget: PiopioBudget?
    /// A decision (docs/spec/57 PP6): a factory's gate today; drawn from its title, content and answers alone.
    var decision: Decision?

    var isApproval: Bool { kind == .approval || kind == .buildPrompt || kind == .decision }

    /// Never hidden (docs/spec/15): an item from a hidden area still shows, marked with its area.
    @MainActor var hiddenArea: Area? {
        if held != nil || decision != nil { return nil }
        let area: Area = session.map { $0.profile == .chat ? .chat : .build } ?? .agents
        return Areas.shared.contains(area) ? nil : area
    }
    var isMessage: Bool { kind == .message || kind == .runFailed || kind == .budget || kind == .watchdog || kind == .problem }
}

extension EngineController {
    /// Conversations a stop cut (docs/spec/58 PU2), not yet continued or dismissed.

    /// Everything waiting for you, oldest first.
    var needsYou: [NeedsYouEntry] {
        var out: [NeedsYouEntry] = []
        // An agent's approval, and what a Build session or a chat waits on you for, are decisions (docs/spec/57 PP6).
        for i in inbox where i.needsYou && i.approval == nil {
            let kind: NeedsYouEntry.Kind = switch i.kind {
            case .approval: .approval
            case .runFailed: .runFailed
            case .budget: .budget
            case .problem: .problem
            default: .message
            }
            out.append(NeedsYouEntry(id: "inbox:\(i.id)", kind: kind, at: i.at, inbox: i, agent: agents.first { $0.ref.id == i.agent.id }))
        }
        if let budget = piopioBudget {
            for h in budget.held {
                out.append(NeedsYouEntry(id: "held:\(h.run)", kind: .budget, at: h.at, held: h, budget: budget))
            }
        }
        for d in decisions {
            out.append(NeedsYouEntry(id: "decision:\(d.id)", kind: .decision, at: d.at, decision: d))
        }
        for n in watchdogNotes {
            out.append(NeedsYouEntry(id: "watchdog:\(n.id)", kind: n.rule == .reported ? .problem : .watchdog, at: n.at, session: (buildSessions + threads).first { $0.ref.id == n.ref.id }, watchdog: n))
        }
        return out.sorted { $0.at < $1.at }
    }
}


/// What a Needs you item is called and where it's from, shared with Home.
enum NeedsYouText {
    @MainActor static func source(_ entry: NeedsYouEntry, engine: EngineController) -> String {
        let hidden = entry.hiddenArea.map { " (\($0.title) · hidden)" } ?? ""
        if let h = entry.held { return h.name }
        if let d = entry.decision { return d.source.title }
        // A conversation an outside agent started says so (docs/spec/41 §7): "Claude Code's task · Fix the tests".
        if let s = entry.session { return (s.startedBy.map { "\($0.client)'s task · " } ?? "") + s.title + hidden }
        if let n = entry.watchdog { return n.title + hidden }
        return (entry.agent?.title ?? entry.inbox?.agentName ?? "Agent") + hidden
    }

    @MainActor static func title(_ entry: NeedsYouEntry, engine: EngineController) -> String {
        switch entry.kind {
        case .approval: return entry.inbox?.approval?.title ?? "Asks before doing something"
        case .message: return entry.inbox.map { firstLine($0.body) } ?? "Wrote to you"
        case .runFailed: return "\(source(entry, engine: engine)) didn't run"
        case .budget:
            if entry.held != nil, let b = entry.budget { return heldLine(b) }
            return entry.inbox?.title ?? "Budget"
        case .watchdog: return entry.watchdog?.text ?? "Looks stuck"
        case .problem: return entry.watchdog?.text ?? entry.inbox.map { firstLine($0.body) } ?? "Reported a problem"
        case .decision: return entry.decision?.title ?? "Waits for you"
        case .buildPrompt:
            guard let s = entry.session, let prompt = engine.thread(s.ref).prompts.first else { return "Waiting on you" }
            if prompt.kind == .approval, prompt.tool == "bash", let detail = prompt.detail, !detail.isEmpty, !detail.contains("\n") {
                // Its Allow lets the command reach these too: said first, since a long command is cut.
                if let sites = prompt.sites, !sites.isEmpty { return "Connect to \(sites.joined(separator: ", ")) and run \(detail)?" }
                return "Run \(detail)?"
            }
            return prompt.question
        }
    }

    /// "wrote to you", "didn't run", "asks first", "paused itself".
    static func what(_ entry: NeedsYouEntry) -> String {
        switch entry.kind {
        case .approval: "asks first"
        case .message: entry.inbox?.conversationId?.hasPrefix("run:") == true ? "wrote after a run" : "wrote to you"
        case .runFailed: "didn't run"
        case .budget: entry.held != nil ? "waits for your OK" : entry.inbox?.title == "Budget used up" ? "paused itself" : "budget"
        case .buildPrompt: "is waiting on you"
        case .watchdog: entry.watchdog?.rule == .looping ? "may be repeating itself" : "looks stuck"
        case .problem: "reported a problem"
        case .decision: "waits for your decision"
        }
    }

    /// "held: Piopio is past its $20 budget for November" (the row's second line already says it waits for your OK).
    static func heldLine(_ b: PiopioBudget) -> String {
        "held: Piopio is past its \(MainSidebar.money(b.limitUsd ?? b.spentUsd)) budget for \(monthName(b.month))"
    }

    /// "2026-11" → "November".
    static func monthName(_ month: String) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2, (1...12).contains(parts[1]) else { return "this month" }
        return DateFormatter().standaloneMonthSymbols[parts[1] - 1]
    }

    /// What came in, whole: a message, a failed run's log, why something is held.
    static func content(_ entry: NeedsYouEntry) -> String? {
        if let note = entry.watchdog { return note.text }
        if entry.held != nil, let b = entry.budget {
            return "Piopio has spent \(MainSidebar.money(b.spentUsd)) of its \(MainSidebar.money(b.limitUsd ?? b.spentUsd)) budget for \(monthName(b.month)), so this automation waits. Run it now, or let background work continue until the budget resets."
        }
        guard let inbox = entry.inbox else { return nil }
        if entry.kind == .approval, let title = inbox.approval?.title, inbox.body.isEmpty { return title }
        return inbox.body.isEmpty ? inbox.title : inbox.body
    }

    /// The Watchdog's note after the conversation's title: "It looks stuck: nothing new…." is "Looks stuck: nothing new…".
    static func noted(_ text: String) -> String {
        let said = text.hasPrefix("It ") ? String(text.dropFirst(3)) : text
        return said.prefix(1).uppercased() + (said.hasSuffix(".") ? said.dropFirst().dropLast() : said.dropFirst())
    }

    private static func firstLine(_ text: String) -> String {
        text.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? text
    }
}

/// One thing waiting on you, on Home (docs/spec/21 D2): a row with the action that resolves it on the right; a click
/// opens its full card under it (what came in, a Build session's own prompt cards, where to look). The Needs you page
/// is gone: everything waiting is here, and a notification opens Home with its row open.
struct WaitingItem: View {
    let engine: EngineController
    let entry: NeedsYouEntry
    @Binding var item: SidebarItem
    @Binding var expanded: String?
    @State private var reply = ""
    @State private var busy = false
    @State private var error: String?

    @State private var hovering = false

    private var isOpen: Bool { expanded == entry.id }
    private var thread: ThreadModel? { entry.kind == .buildPrompt ? entry.session.map { engine.thread($0.ref) } : nil }

    /// Its tile (docs/design/waiting): red failed or broken, yolk for everything that waits for your answer.
    private var tone: StatusTone { entry.kind == .runFailed || entry.kind == .problem ? .failed : .waiting }
    /// Open, what waits for you sits on the yolk tint.
    private var tinted: Bool { isOpen && tone == .waiting }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 12) {
                StatusTile(tone: tone)
                VStack(alignment: .leading, spacing: 2) {
                    Text(line).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1).truncationMode(.tail)
                    // The Watchdog's note is all there is to it, so opening the row only shows it whole.
                    (Text.withCode(origin, size: 12) + Text(" · \(BuildSessionView.relative(entry.at))\(changed)").font(.system(size: 12)))
                        .foregroundStyle(tinted ? Color.dsWaitingText : Color.dsFg3).lineLimit(isOpen && entry.kind == .watchdog ? nil : 1)
                }
                Spacer(minLength: 12)
                AskAboutButton(engine: engine, entry: entry)
                quick
            }
            .padding(.horizontal, 12).padding(.vertical, 11)
            .contentShape(Rectangle())
            .onTapGesture { withAnimation(.snappy(duration: 0.18)) { expanded = isOpen ? nil : entry.id } }
            .accessibilityAddTraits(.isButton)
            .accessibilityHint(isOpen ? "Hides the details" : "Shows the details")
            if isOpen, entry.kind != .watchdog { detail.padding(.leading, 52).padding(.trailing, 12).padding(.bottom, 12).transition(.opacity) }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).padding(.leading, 52).padding(.bottom, 8) }
        }
        .background(tinted ? Color.dsWaitingTint : hovering ? Color.dsChip.opacity(0.45) : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .onHover { hovering = $0 }
        .disabled(busy)
        .task(id: entry.session?.ref.id) { if let thread { await thread.open() } }
    }

    /// "Morning briefing asks: read Calendar", "Family helper: “Which supermarket?”".
    private var line: String {
        let source = NeedsYouText.source(entry, engine: engine)
        let title = NeedsYouText.title(entry, engine: engine)
        switch entry.kind {
        case .approval: return "\(source) asks: \(title)"
        case .message: return "\(source): “\(title)”"
        case .buildPrompt: return "\(source) · \(title)"
        case .budget: return "\(source): \(title)"
        case .watchdog: return source
        case .runFailed: return title
        // Its words are under it, whole. A factory's station says which it was; the job is on the second line.
        case .problem: return station.map { "\($0.name) reported a problem" } ?? (entry.inbox != nil ? "\(source) reported a problem" : source)
        case .decision: return entry.decision?.row ?? title
        }
    }

    /// The factory's station whose conversation this is.
    private var station: FactoryStation? {
        entry.session?.factory.flatMap { at in engine.factories.first { $0.id == at.factory }?.playbook.stations.first { $0.id == at.station } }
    }

    /// Piopio changed it in a conversation (59 §2.2).
    private var changed: String {
        guard let r = entry.decision?.content.revision, r.by == .piopio else { return "" }
        return " · changed \(BuildSessionView.relative(r.at))"
    }

    /// Where it's from: an agent, a project's session, the Watchdog.
    private var origin: String {
        switch entry.kind {
        case .buildPrompt: entry.session.flatMap { engine.project(of: $0)?.name } ?? "Build"
        // A factory's gate names its factory; a conversation's or an agent's names what it's about (the command, the options).
        case .decision: entry.decision.map { d in (d.isStoppedLine ? [d.line] : d.source.kind == .factory ? [d.source.title, d.line] : [d.source.kind == .agent ? "Agent" : "Conversation", d.line]).filter { !$0.isEmpty }.joined(separator: " · ") } ?? "Waits for you"
        case .watchdog: entry.watchdog.map { NeedsYouText.noted($0.text) } ?? "Watchdog"
        case .problem: station.map { FactoryRow.job(title: entry.session?.title ?? "", station: $0.name) } ?? (entry.inbox != nil ? "Agent" : "Reported a problem")
        case .budget where entry.held != nil: "Automation · \(NeedsYouText.what(entry))"
        default: "Agent · \(NeedsYouText.what(entry))"
        }
    }

    // MARK: The row's actions

    /// The one that resolves it, black; the others with a hairline.
    @ViewBuilder private var quick: some View {
        HStack(spacing: 6) {
            switch entry.kind {
            case .approval:
                // It refuses: "Deny", as Build says (a "Not now" read as postponing; ux-ui audit 2026-12-12).
                Button("Deny") { decide(false) }.buttonStyle(PillStyle(kind: .outline, compact: true))
                Button("Allow") { decide(true) }.buttonStyle(PillStyle(kind: .primary, compact: true))
            case .message:
                TextField("", text: $reply, prompt: Text("Answer here…").foregroundStyle(Color.dsFg3))
                    .textFieldStyle(.plain).font(.system(size: 12))
                    .padding(.horizontal, 10).padding(.vertical, 6).frame(width: 170)
                    .background(Color.dsWin, in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
                    .onSubmit(send)
            case .buildPrompt:
                if let thread, let prompt = thread.prompts.first, prompt.kind == .approval {
                    Button("Deny") { respond(thread, prompt, .deny) }.buttonStyle(PillStyle(kind: .outline, compact: true))
                    Button("Allow") { respond(thread, prompt, .allow) }.buttonStyle(PillStyle(kind: .primary, compact: true))
                } else {
                    Button("Answer") { withAnimation(.snappy(duration: 0.18)) { expanded = entry.id } }.buttonStyle(PillStyle(kind: .outline, compact: true))
                }
            case .runFailed:
                Button("Dismiss") { markRead() }.buttonStyle(PillStyle(kind: .outline, compact: true))
                if engine.needsKey {
                    Button("Set up a provider") { setUpProvider() }.buttonStyle(PillStyle(kind: .primary, compact: true))
                } else {
                    Button("Run again") { runAgain() }.buttonStyle(PillStyle(kind: .primary, compact: true))
                }
            case .budget where entry.held != nil:
                Button("Continue this month") { release(month: true) }.buttonStyle(PillStyle(kind: .outline, compact: true))
                Button("Run it") { release(month: false) }.buttonStyle(PillStyle(kind: .primary, compact: true))
            case .budget:
                Button("Keep paused") { markRead() }.buttonStyle(PillStyle(kind: .outline, compact: true))
                if let budget = entry.agent?.agent?.status?.budgetUsd {
                    Button("Raise to \(MainSidebar.money(max(1, budget * 2)))") { raise(to: max(1, budget * 2)) }.buttonStyle(PillStyle(kind: .primary, compact: true))
                }
            case .watchdog:
                // The Watchdog never stops anything itself (docs/spec/17 §4): you look, and decide.
                if let note = entry.watchdog {
                    Button("Dismiss") { Task { await engine.dismissWatchdog(note) } }.buttonStyle(PillStyle(kind: .outline, compact: true))
                }
                Button("Open") { open() }.buttonStyle(PillStyle(kind: .primary, compact: true))
            case .decision:
                // Only what a glance may answer (no words needed); the rest is in the card, or on its page.
                if let d = entry.decision, d.isReviewed {
                    // An email, an event, a message: read whole before a yes (docs/spec/59 WC3).
                    if !isOpen { Button("Review") { withAnimation(.snappy(duration: 0.18)) { expanded = entry.id } }.buttonStyle(PillStyle(kind: .primary, compact: true)) }
                } else if let d = entry.decision {
                    let quick = d.quickAnswers.sorted { ($0.role == .allow ? 1 : 0) < ($1.role == .allow ? 1 : 0) }
                    if d.isStoppedLine, !quick.isEmpty, let opens = d.opens(engine) { Button("Open") { item = opens }.buttonStyle(PillStyle(kind: .outline, compact: true)) }
                    ForEach(quick.prefix(2)) { a in
                        Button(a.label) { answerDecision(d, a) }.buttonStyle(PillStyle(kind: a.role == .allow ? .primary : .outline, compact: true))
                    }
                    if quick.isEmpty, let opens = d.opens(engine) { Button("Open") { item = opens }.buttonStyle(PillStyle(kind: .primary, compact: true)) }
                }
            case .problem:
                // The run's word about its setup: you look, fix it, and dismiss it.
                Button("Dismiss") { dismissProblem() }.buttonStyle(PillStyle(kind: .outline, compact: true))
                Button(entry.session?.factory == nil ? "Open" : "Open Job") { open() }.buttonStyle(PillStyle(kind: .primary, compact: true))
            }
        }
    }

    // MARK: The full card

    @ViewBuilder private var detail: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let d = entry.decision {
                DecisionCard(engine: engine, decision: d, item: $item)
            } else if let thread {
                ForEach(thread.prompts) { prompt in PromptCard(session: thread, prompt: prompt, primary: false) }
                if thread.prompts.isEmpty { Text("Waiting on you…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            } else if let body = NeedsYouText.content(entry), !body.isEmpty {
                // What came in, in an inset box; a failed run's log in mono.
                (entry.kind == .runFailed ? Text(body).font(.system(size: 12.5, design: .monospaced)) : entry.kind == .problem ? .withCode(body) : Text(body).font(.system(size: 13))).foregroundStyle(Color.dsFg)
                    .lineSpacing(5).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    .padding(.horizontal, 12).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(tone == .waiting ? Color.dsWaitingWell : Color(nsColor: DS.bubble), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            // The Watchdog's and a reported problem's rows already have Open.
            if entry.kind != .watchdog && entry.kind != .problem && entry.kind != .decision {
                HStack(spacing: 14) {
                    if entry.kind == .runFailed, engine.needsKey {
                        Button("Run again") { runAgain() }.buttonStyle(PillStyle(kind: .outline, compact: true))
                    }
                    Button("\(openLabel) ›") { open(); if entry.kind == .message || entry.kind == .runFailed { markRead() } }
                        .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                }
            }
        }
    }

    private var openLabel: String {
        switch entry.kind {
        case .buildPrompt: "Open session"
        case .runFailed, .problem: "Open run"
        case .budget: entry.held != nil ? "Open Overview" : "Open agent"
        default: "Open conversation"
        }
    }

    // MARK: Actions

    private func answerDecision(_ d: Decision, _ a: DecisionAnswer) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let r = try await engine.answerDecision(d, answer: a.id)
                error = Decision.explain(r)
                engine.follow(d, r)
            } catch { self.error = error.localizedDescription }
        }
    }

    private func open() {
        if let opens = entry.decision?.opens(engine) {
            item = opens
            return
        }
        if entry.held != nil {
            item = .overview(nil)
            return
        }
        // What a factory's station reported is about its job: there you can send it back or cancel it.
        if entry.kind == .problem, let job = entry.session?.factory?.job {
            item = .factoryJob(job)
            return
        }
        if let s = entry.session {
            item = engine.item(for: s.ref.id) ?? .session(s.ref.id)
            return
        }
        if let note = entry.watchdog {
            if let target = engine.item(for: note.ref.id) { item = target }
            return
        }
        guard let inbox = entry.inbox else { return }
        let conversation = inbox.conversationId ?? "person:owner"
        UserDefaults.standard.set(conversation.hasPrefix("run:") ? "Activity" : "Chat", forKey: "agentTab")
        item = .agent(inbox.agent.id)
    }

    private func dismissProblem() {
        if let note = entry.watchdog { Task { await engine.dismissWatchdog(note) } } else { markRead() }
    }

    private func markRead() {
        guard let inbox = entry.inbox else { return }
        Task { await engine.markInboxRead([inbox]) }
    }

    private func decide(_ approve: Bool) {
        guard let inbox = entry.inbox, let approval = inbox.approval else { return }
        perform { try await engine.decide(inbox.agent, approvalId: approval.approvalId, approve: approve) }
    }

    private func respond(_ thread: ThreadModel, _ prompt: PendingPrompt, _ decision: PromptResponse.Decision) {
        Task { await thread.respond(prompt, PromptResponse(decision: decision)) }
    }

    /// The answer goes to the agent's chat with you, as your next message.
    private func send() {
        let text = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let inbox = entry.inbox else { return }
        reply = ""
        let thread = engine.thread(ContainerRef(kind: .agent, id: inbox.agent.id))
        perform {
            await thread.open()
            await thread.send(text)
            await engine.markInboxRead([inbox])
        }
    }

    private func setUpProvider() {
        openSettings(.models)
    }

    private func runAgain() {
        guard let agent = entry.agent else { return }
        perform {
            let upcoming = await engine.agentRuns(agent.ref)?.upcoming.first { $0.kind == .schedule }
            _ = try await engine.agentRunNow(agent.ref, scheduleId: upcoming?.id, prompt: upcoming == nil ? "Run your usual check now." : nil)
            if let inbox = entry.inbox { await engine.markInboxRead([inbox]) }
        }
    }

    /// Your yes at 100% (docs/spec/34 OV3): this run, or background work for the rest of the month.
    private func release(month: Bool) {
        guard let h = entry.held else { return }
        perform { try await engine.releaseBudget(run: month ? nil : h.run, month: month) }
    }

    private func raise(to budget: Double) {
        guard let agent = entry.agent, let inbox = entry.inbox else { return }
        perform {
            guard let got = await engine.agentDefinition(agent.ref), var def = AgentDef(got.definition) else { return }
            var p = def.policies ?? .init()
            p.budgetUsdPerMonth = budget
            def.policies = p
            _ = try await engine.saveAgent(agent.ref, definition: def.json, instructions: got.instructions, message: "Raise the budget to \(MainSidebar.money(budget))")
            await engine.markInboxRead([inbox])
        }
    }

    private func perform(_ work: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            do { try await work() } catch { self.error = (error as? EngineError)?.message ?? String(describing: error) }
            busy = false
        }
    }
}

/// What you answered, in one line that follows what happens with it (docs/spec/59 §2.3).
struct AnsweredRow: View {
    let engine: EngineController
    let line: AnsweredLine
    @Binding var item: SidebarItem

    var body: some View {
        HStack(spacing: 12) {
            tile.frame(width: 28, height: 28)
            Text(line.progress.line).font(.system(size: 13)).foregroundStyle(line.progress.state == .failed ? Color.dsWarn : Color.dsFg2)
                .lineLimit(line.progress.state == .failed ? 3 : 1).truncationMode(.tail)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 12)
            if let opens = line.decision.opens(engine) {
                Button("Open") { dismiss(); item = opens }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
            }
            if line.progress.state == .failed { Button("Dismiss") { dismiss() }.buttonStyle(PillStyle(kind: .outline, compact: true)) }
        }
        .padding(.horizontal, 12).padding(.vertical, 7)
    }

    @ViewBuilder private var tile: some View {
        switch line.progress.state {
        case .doing: ProgressView().controlSize(.small)
        case .done: glyph("checkmark", StatusTone.ready.dot)
        case .failed: glyph("exclamationmark", Color.dsWarn)
        case .unknown, .declined: glyph("minus", Color.dsFg3)
        }
    }

    private func glyph(_ name: String, _ color: Color) -> some View {
        Image(systemName: name).font(.system(size: 11, weight: .semibold)).foregroundStyle(color)
            .frame(width: 28, height: 28).background(Color.dsChip, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityHidden(true)
    }

    private func dismiss() { engine.answered.removeAll { $0.id == line.id } }
}

extension NeedsYouEntry {
    /// Whether a notification or the menu bar's Inbox pointed at this one (an inbox item, an approval, a session, a note).
    func matches(_ focus: String) -> Bool {
        id == focus || inbox?.id == focus || inbox?.approval?.approvalId == focus || session?.ref.id == focus || watchdog?.id == focus
    }
}

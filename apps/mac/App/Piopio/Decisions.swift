import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// Decisions (docs/spec/57 PP6, §4): everything that waits for you in one shape, drawn the same way whatever asks:
/// its title, the exact content it's about, and the answers it allows. A factory's gates are the first (56 SF29);
/// nothing here knows about factories beyond where a decision opens.
extension EngineController {
    func loadDecisions() async {
        guard let list = try? await client?.call("decisions.list", Empty(), as: DecisionsListResult.self) else { return }
        setDecisions(list.decisions)
    }

    /// Answers a decision by its id, as a card inside a conversation does: it's read as it waits now and answered for
    /// that content, with what you edited (a plan's steps, an agent call's arguments). Throws when it's no longer
    /// waiting or changed since: the card then shows the conversation as it is. `seen`: what the card showed it would
    /// send; a yes is only for that (docs/spec/59 WC1).
    @discardableResult
    func answerDecision(id: String, answer: String, note: String? = nil, plan: DecisionsAnswerParams.Plan? = nil, args: JSONValue? = nil, seen: [DecisionField]? = nil) async throws -> DecisionAnswerResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        guard let d = try await client.call("decisions.get", DecisionsGetParams(id: id), as: DecisionsGetResult.self).decision else {
            throw EngineError(code: "CONFLICT", message: "That was already answered.")
        }
        if answer != "deny", let seen, d.content.fields != seen {
            await loadDecisions()
            throw EngineError(code: "CONFLICT", message: "It changed since this card showed it, so nothing was sent. Review it on Home.")
        }
        let result = try await client.call("decisions.answer", DecisionsAnswerParams(decision: d.id, answer: answer, hash: d.hash, note: note, plan: plan, args: args), as: DecisionAnswerResult.self)
        await loadDecisions()
        await settingsAfter(d, answer: answer)
        if let why = Decision.explain(result) { throw EngineError(code: "CONFLICT", message: why) }
        return result
    }

    /// Your answer, for the content you were shown (its hash). "changed": what waits now replaces it.
    @discardableResult
    func answerDecision(_ d: Decision, answer: String, note: String? = nil) async throws -> DecisionAnswerResult {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let result = try await client.call("decisions.answer", DecisionsAnswerParams(decision: d.id, answer: answer, hash: d.hash, note: note), as: DecisionAnswerResult.self)
        await loadDecisions()
        await settingsAfter(d, answer: answer)
        return result
    }

    /// Changes what waits, or takes it back to what was asked (nil): docs/spec/59 WC6, WC7. Returns it as it waits now.
    func revise(_ d: Decision, _ edits: [DecisionFieldEdit]?) async throws -> Decision {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        let result = try await client.call("decisions.revise", DecisionsReviseParams(decision: d.id, hash: d.hash, fields: edits), as: DecisionAnswerResult.self)
        if let now = result.decision { setDecisions(decisions.map { $0.id == now.id ? now : $0 }) } else { await loadDecisions() }
        if let why = Decision.explain(result) { throw EngineError(code: "CONFLICT", message: why) }
        return result.decision ?? d
    }

    /// Answered on Home: its row becomes the line that follows what happens with it (59 §2.3).
    func follow(_ d: Decision, _ result: DecisionAnswerResult) {
        guard result.result == .taken, let progress = result.progress else { return }
        answered.removeAll { $0.id == d.id }
        answered.append(AnsweredLine(decision: d, progress: earlyResults.removeValue(forKey: d.id) ?? progress))
    }

    /// A call you allowed ended.
    func finish(_ id: String, _ progress: DecisionProgress) {
        guard let i = answered.firstIndex(where: { $0.id == id }) else {
            if earlyResults.count > 50 { earlyResults = [:] }
            earlyResults[id] = progress
            return
        }
        answered[i].progress = progress
        if answered[i].left, progress.state != .failed { answered.remove(at: i) }
        else { AccessibilityNotification.Announcement(progress.line).post() }
    }

    /// You left Home, or came back: finished lines go, failures stay, and what's still on its way is kept to say if it fails.
    func leftHome(_ left: Bool) {
        if left { answered.removeAll { ![.doing, .failed].contains($0.progress.state) } }
        for i in answered.indices { answered[i].left = left }
    }

    /// Always Continue changed After a restart in the engine (docs/spec/58 §16): Settings shows it at once.
    private func settingsAfter(_ d: Decision, answer: String) async {
        if answer == "always", d.id.hasPrefix("interrupted:") { await loadSettings() }
    }
}

/// Something you answered on Home, and what became of it.
struct AnsweredLine: Identifiable {
    let decision: Decision
    var progress: DecisionProgress
    /// You've left Home since.
    var left = false
    var id: String { decision.id }
}

/// A conversation's prompt card answers with a PromptResponse; its decision takes the matching answer (the engine's
/// conversation-decisions.ts `responseFor` turns it back into the same response).
enum PromptDecision {
    static func id(_ ref: ContainerRef, _ prompt: PendingPrompt) -> String { "conversation:\(ref.id):p:\(prompt.id)" }

    static func answer(for prompt: PendingPrompt, _ r: PromptResponse) -> (answer: String, note: String?, plan: DecisionsAnswerParams.Plan?) {
        if let d = r.decision {
            switch d {
            case .allow:
                if prompt.kind == .plan, let steps = r.steps { return ("allow", nil, .init(summary: r.summary ?? prompt.title, steps: steps)) }
                return ("allow", nil, nil)
            case .always: return ("always", nil, nil)
            case .deny: return ("deny", r.text, nil)
            }
        }
        if let confirmed = r.confirmed { return (confirmed ? "confirm" : "cancel", nil, nil) }
        if let choice = r.choice, let i = prompt.options?.firstIndex(of: choice) { return ("option:\(i)", nil, nil) }
        return ("reply", r.text ?? r.choice ?? "", nil)
    }
}

extension Decision {
    /// Where the decision opens in full: a factory job's page, the conversation, or the agent.
    @MainActor func opens(_ engine: EngineController?) -> SidebarItem? {
        switch source.kind {
        case .factory: isStoppedLine ? .factory(source.ref) : .factoryJob(source.ref)
        case .conversation: engine?.item(for: source.ref) ?? .session(source.ref)
        case .agent: .agent(source.ref)
        }
    }

    /// A factory's line that stopped by itself (56 SF16), or what it proposes (SF55): about the factory, not one of its jobs.
    var isStoppedLine: Bool { source.kind == .factory && source.ref.hasPrefix("f-") }

    /// What a factory proposes after looking back at night (56 SF55): it waits on Home, and nobody is woken for it.
    var isLookBack: Bool { isStoppedLine && id.contains(":lookback-") }

    /// Home's row: "Fix the login asks: Run a command", "Family helper: “Which supermarket?”", a factory's gate as is.
    var row: String {
        switch (source.kind, kind) {
        case (.factory, _): title
        case (_, .approval), (_, .plan), (_, .confirm): "\(source.title) asks: \(title)"
        default: "\(source.title): “\(title)”"
        }
    }

    /// The answers a glance may give (a row, a notification): no words needed, safe without opening it.
    var quickAnswers: [DecisionAnswer] { answers.filter { $0.phone && $0.note != .required && ($0.needsOpen ?? []).isEmpty } }

    /// What a result means, when it isn't "taken".
    static func explain(_ r: DecisionAnswerResult) -> String? {
        switch r.result {
        case .taken: nil
        case .already: "That was already answered."
        case .changed: "It changed since you saw it: look again."
        case .expired: "It expired."
        }
    }
}

/// A decision in full, for Home's Waiting on you: its content as text (never links, 57 §7), then every answer; one
/// that takes your words opens a field for them.
struct DecisionCard: View {
    let engine: EngineController
    let decision: Decision
    @Binding var item: SidebarItem
    /// In a coordinator's Threads (docs/spec/61 §4.2): narrow, under its thread's title, which is what opens it.
    var inPanel = false
    @State private var writing: DecisionAnswer?
    @State private var note = ""
    @State private var busy = false
    /// A pull request that can't be merged now: main is failing on GitHub (56 SF16).
    @State private var cantMerge = false
    @State private var error: String?
    /// What you changed and isn't saved yet, by field.
    @State private var edits: [String: DecisionFieldValue] = [:]
    /// Saves go one after another, and an answer after them.
    @State private var saving: Task<Decision?, Never>?
    @State private var saves = 0

    private var canEdit: Bool { decision.content.fields?.contains { $0.editable == true } ?? false }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            // A finished job is read by what wants your eyes; its text is what the phone and notifications have.
            if !inPanel, decision.source.kind == .factory, decision.content.type == .evidence { ShipGlanceView(engine: engine, decision: decision, item: $item, cantMerge: $cantMerge) { well } } else { well }
            if let locked = decision.content.locked { Text(locked).font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
            if let writing {
                TextField("", text: $note, prompt: Text(writing.id == "edit" || writing.id == "edit_brief" ? "As you want it…" : "What should change…").foregroundStyle(Color.dsFg3), axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 13)).lineLimit(2...8)
                    .padding(10)
                    .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
                    .onAppear { if writing.id == "edit" || writing.id == "edit_brief" { note = decision.content.body } }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn) }
            if !inPanel || decision.content.where != nil || decision.content.revision != nil {
                HStack(spacing: 8) {
                    if !inPanel, let opens = decision.opens(engine) {
                        Button("Open ›") { item = opens }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                    }
                    // Whose mailbox or calendar.
                    if let place = decision.content.where, decision.isReviewed {
                        Text(verbatim: place).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.middle)
                    }
                    if let revision = decision.content.revision {
                        HStack(spacing: 4) {
                            if let id = revision.conversation {
                                // Where you asked for it; a change of yours since is in it too.
                                Button { if let there = engine.item(for: id) { item = there } } label: {
                                    Text(verbatim: "Changed in “\(engine.conversationTitle(id) ?? "a conversation")”\(revision.by == .you ? " and by you" : "")").lineLimit(1).truncationMode(.middle)
                                }
                                .buttonStyle(.plain).foregroundStyle(Color.dsFg2).disabled(engine.item(for: id) == nil).help("Open the conversation")
                                Text("·").foregroundStyle(Color.dsFg3)
                            } else {
                                Text(revision.by == .piopio ? "Changed by Piopio ·" : "Edited by you ·").foregroundStyle(Color.dsFg3)
                            }
                            Button("Undo") { undo() }.buttonStyle(.plain).foregroundStyle(Color.accentColor).help("Go back to what was asked")
                        }
                        .font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
                    }
                    if !inPanel { Spacer(); answers }
                }
                .disabled(busy)
            }
            // Always Allow and long options take a line of their own.
            if inPanel { FlowLayout(spacing: 6) { answers }.disabled(busy) }
        }
        // A factory's gate open on Home counts as your time on its job (56 §4).
        .factoryAttention(decision.source.kind == .factory && !decision.isStoppedLine ? decision.source.ref : nil, while: true)
    }

    /// Its content as it came: the fields of a call, or its text.
    private var well: some View {
        ScrollView {
            Group {
                if let fields = decision.content.fields, canEdit {
                    CallFieldsEditor(fields, edits: $edits) { save() }
                } else if let fields = decision.content.fields, decision.isReviewed {
                    CallFieldsView(fields)
                } else {
                    Self.plain(decision.content.body.isEmpty ? decision.line : decision.content.body, mono: decision.content.type == .evidence || decision.content.type == .command)
                        .foregroundStyle(Color.dsFg)
                        .lineSpacing(4)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
        }
        .frame(maxHeight: decision.isReviewed ? 360 : inPanel ? 180 : 260)
        .background(canEdit ? Color.dsWin : Color.dsWaitingWell, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(canEdit ? Color.dsLine : .clear, lineWidth: 1))
    }

    @ViewBuilder private var answers: some View {
        if let writing {
            Button("Cancel") { self.writing = nil; note = "" }.buttonStyle(PillStyle(kind: .outline, compact: true))
            Button(writing.label) { answer(writing, note: note) }.buttonStyle(PillStyle(kind: .primary, compact: true))
                .disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } else {
            ForEach(decision.answers.sorted { order($0) < order($1) }) { a in
                Button(label(a)) {
                    if a.note == .required { writing = a } else { answer(a) }
                }
                .buttonStyle(PillStyle(kind: a.role == .allow && a.id != "always" ? .primary : .outline, compact: true))
                .disabled(cantMerge && (a.id == "merge" || a.id == "update_merge"))
                .help(a.label)
            }
        }
    }

    /// A long option is cut to the panel's width: the content above has it whole.
    private func label(_ a: DecisionAnswer) -> String {
        let cut = inPanel && a.label.count > 36 ? a.label.prefix(35).trimmingCharacters(in: .whitespaces) + "…" : a.label
        return a.note == .required ? "\(cut)…" : cut
    }

    /// The content as text (57 §7: nothing in it becomes a link or a button): a Markdown heading's line in bold, its
    /// emphasis marks dropped, everything else as written.
    static func plain(_ body: String, mono: Bool) -> Text {
        let font: Font = mono ? .system(size: 12, design: .monospaced) : .system(size: 13)
        var out = Text("")
        for (i, raw) in body.components(separatedBy: "\n").enumerated() {
            let heading = raw.hasPrefix("#")
            let line = (heading ? String(raw.drop { $0 == "#" }).trimmingCharacters(in: .whitespaces) : raw).replacingOccurrences(of: "**", with: "")
            out = out + Text(i == 0 ? "" : "\n") + Text(line).font(heading ? font.weight(.semibold) : font)
        }
        return out
    }

    /// Refusing first, the rest, always, then going ahead this once (the one black button, last).
    private func order(_ a: DecisionAnswer) -> Int { a.role == .deny ? 0 : a.role == .other ? 1 : a.id == "always" ? 2 : 3 }

    private func answer(_ a: DecisionAnswer, note: String? = nil) {
        busy = true
        Task {
            defer { busy = false }
            do {
                // What you typed goes first, so the answer is for it (59 §4.2); a no saves nothing.
                var now = await saving?.value ?? decision
                if a.role == .allow, let pending = pending(now) { now = try await engine.revise(now, pending); edits = [:] }
                let r = try await engine.answerDecision(now, answer: a.id, note: note)
                error = Decision.explain(r)
                if !inPanel { engine.follow(now, r) }
                if r.result == .taken { writing = nil; self.note = "" }
            } catch { self.error = error.localizedDescription }
        }
    }
    /// The unsaved edits that change something.
    private func pending(_ d: Decision) -> [DecisionFieldEdit]? {
        let changed = edits.filter { id, value in d.content.fields?.first { $0.id == id }?.value != value }
        return changed.isEmpty ? nil : changed.map { DecisionFieldEdit(id: $0.key, value: $0.value) }
    }

    /// A field was left: what it says now is what waits.
    private func save() {
        guard !busy else { return }
        let before = saving
        saves += 1
        let mine = saves
        saving = Task {
            // Once the last one ends, the card's own decision is the one it shows.
            defer { if saves == mine { saving = nil } }
            let now = await before?.value ?? decision
            guard let changed = pending(now) else { return now }
            do {
                let saved = try await engine.revise(now, changed)
                error = nil
                // Not what you typed while it was being saved.
                for e in changed where edits[e.id] == e.value { edits[e.id] = nil }
                return saved
            } catch {
                self.error = error.localizedDescription
                return nil
            }
        }
    }

    private func undo() {
        busy = true
        Task {
            defer { busy = false }
            let now = await saving?.value ?? decision
            do { _ = try await engine.revise(now, nil); edits = [:]; error = nil } catch { self.error = error.localizedDescription }
        }
    }
}

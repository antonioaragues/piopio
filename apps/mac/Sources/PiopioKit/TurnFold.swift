import Foundation

/// One turn's work as one line (docs/design/plan-flow, docs/guide/projects.md): the turn's first activity line is its
/// head, and it holds everything the agent did until its answer, in order: every later activity line, what it wrote to
/// you along the way ("Let me check…"), and the commands it left running. What stays in place is your messages, the
/// answer itself, and the cards that ask or show you something (approvals, questions, plans, subagents, files).
public struct TurnFold: Sendable, Equatable {
    public enum Part: Sendable, Equatable {
        case steps(StepsItem)
        /// What it wrote along the way: its id and text.
        case text(String, String)
        /// A command it started in the background.
        case tool(ToolItem)
    }

    /// Each head's parts, in the order they happened.
    public var parts: [String: [Part]] = [:]
    /// The items drawn inside a head instead of in place, and which head.
    public var headOf: [String: String] = [:]
    /// A finished turn's answer, and its head: the answer carries what the turn changed and what it left running.
    public var answers: [String: String] = [:]
    /// The head of the turn still working, if any.
    public var live: String?

    public init() {}

    /// Folds each turn that did something into its first activity line. `running`: the session is working, so its
    /// last turn isn't over and what it wrote before its latest steps folds in already; once the turn ends, its last text
    /// is the answer even when steps came after it (a list marked done last).
    public static func of(_ items: [TimelineItem], running: Bool) -> TurnFold {
        var out = TurnFold()
        var turns: [[Int]] = [[]]
        for (i, item) in items.enumerated() {
            if case .user = item {
                turns.append([])
                continue
            }
            turns[turns.count - 1].append(i)
        }
        let lastTurn = turns.lastIndex { !$0.isEmpty }
        for (t, turn) in turns.enumerated() {
            // The turn's first activity line, or the first command it left running when it has no other.
            guard let headIndex = turn.first(where: { if case .steps = items[$0] { true } else { false } })
                ?? turn.first(where: { if case .tool(let tool) = items[$0] { isBackgroundCommand(tool) } else { false } }) else { continue }
            let head = items[headIndex].id
            let live = running && t == lastTurn
            let texts = turn.filter { Self.isText(items[$0]) }
            let steps = turn.filter { if case .steps = items[$0] { true } else { false } }
            let answer = live ? [] : Self.answer(items, turn: turn, texts: texts)
            var parts: [Part] = []
            for i in turn {
                switch items[i] {
                case .steps(let s):
                    parts.append(.steps(s))
                    if s.id != head { out.headOf[s.id] = head }
                case .assistant(let a) where Self.isText(items[i]):
                    if answer.contains(i) {
                        // The answer reads once: the same words said again after it go in the line.
                        let said = Self.words(a.text)
                        guard answer.contains(where: { $0 < i && Self.words(Self.text(items[$0])) == said }) else { continue }
                    } else {
                        let laterText = texts.contains { $0 > i }
                        let laterSteps = steps.contains { $0 > i }
                        guard laterText || (live && laterSteps) else { continue }
                    }
                    parts.append(.text(a.id, a.text))
                    out.headOf[a.id] = head
                case .tool(let tool) where isBackgroundCommand(tool):
                    parts.append(.tool(tool))
                    if tool.id != head { out.headOf[tool.id] = head }
                default:
                    break
                }
            }
            out.parts[head] = parts
            if live { out.live = head } else if let last = answer.last(where: { out.headOf[items[$0].id] == nil }) { out.answers[items[last].id] = head }
        }
        return out
    }

    /// A finished turn's answer: its last text, with the texts just before it that only a checklist update came between
    /// and that say more than it (the results, then "all steps done"), so what it found isn't folded away behind a short
    /// confirmation. A shorter one before it ("waiting for it to finish…") was progress: it folds in.
    static func answer(_ items: [TimelineItem], turn: [Int], texts: [Int]) -> [Int] {
        guard let last = texts.last else { return [] }
        var answer = [last]
        var k = texts.count - 2
        while k >= 0 {
            let earlier = texts[k]
            let between = turn.filter { $0 > earlier && $0 < answer[0] }
            guard between.allSatisfy({ Self.onlyChecklist(items[$0]) }), Self.wordCount(items[earlier]) > Self.wordCount(items[last]) else { break }
            answer.insert(earlier, at: 0)
            k -= 1
        }
        return answer
    }

    /// A line that only updated the checklist (or nothing at all), with no other work in it.
    static func onlyChecklist(_ item: TimelineItem) -> Bool {
        switch item {
        case .steps(let s): s.tools.allSatisfy { $0.tool == "todo" }
        case .checkpoint: true
        default: false
        }
    }

    static func text(_ item: TimelineItem) -> String { if case .assistant(let a) = item { a.text } else { "" } }

    static func wordCount(_ item: TimelineItem) -> Int { text(item).split(whereSeparator: \.isWhitespace).count }

    /// Words to compare, whatever the spacing.
    static func words(_ text: String) -> String { text.split(whereSeparator: \.isWhitespace).joined(separator: " ") }

    /// Text the agent wrote you (not an error, not a thought on its own).
    static func isText(_ item: TimelineItem) -> Bool {
        guard case .assistant(let a) = item else { return false }
        return a.status != .error && !a.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// A `bash` command started with `background: true` that ran, or one moved there so the agent could read your message.
    public static func isBackgroundCommand(_ t: ToolItem) -> Bool {
        guard t.tool == "bash", t.args["background"] == .bool(true) || movedForMessage(t) else { return false }
        return t.status != .pendingApproval && t.status != .denied && t.status != .error
    }

    /// Moved to the background so the agent could read a message you sent while it ran (docs/spec/67 MT2).
    public static func movedForMessage(_ t: ToolItem) -> Bool {
        if case .terminal(_, _, _, _, _, let moved)? = t.details { return moved == true }
        return false
    }

    /// The head's activity lines merged into one, for its summary and time: every tool in order, from the first line.
    public static func merged(_ parts: [Part], head: StepsItem) -> StepsItem {
        var tools: [ToolItem] = []
        var thinkingMs: Double = 0
        var thoughts: [String] = []
        var live: String?
        for part in parts {
            switch part {
            case .steps(let s):
                tools += s.tools
                thinkingMs += s.thinkingMs ?? 0
                if let t = s.thinking, !t.isEmpty { thoughts.append(t) }
                live = s.thinkingLive ?? live
            case .tool(let t): tools.append(t)
            case .text: break
            }
        }
        // The turn's thoughts too, so its finished line starts "Thought for 4s, …" (docs/design/activity).
        return StepsItem(id: head.id, at: head.at, tools: tools, thinking: thoughts.isEmpty ? nil : thoughts.joined(separator: "\n\n"),
                         thinkingMs: thinkingMs > 0 ? thinkingMs : nil, thinkingLive: live)
    }

    /// What a turn changed, file by file, from its edits' patches: "+12 −3" for each.
    public struct Change: Sendable, Equatable {
        public var path: String
        public var added: Int
        public var removed: Int
    }

    /// `root`: the project's folder. A file outside it isn't the project's change (Antigravity keeps its own plan in a
    /// task.md of its own), so it isn't counted.
    public static func changes(_ parts: [Part], root: String? = nil) -> [Change] {
        var out: [Change] = []
        let inside = root.flatMap { $0.isEmpty ? nil : ($0.hasSuffix("/") ? $0 : $0 + "/") }
        for part in parts {
            guard case .steps(let s) = part else { continue }
            for t in s.tools where ["edit", "write"].contains(t.tool) && t.status != .error {
                guard case .diff(let path, let patch)? = t.details else { continue }
                if let inside, path.hasPrefix("/"), !path.hasPrefix(inside) { continue }
                let parsed = DiffLine.parse(patch)
                if let i = out.firstIndex(where: { $0.path == path }) {
                    out[i].added += parsed.added
                    out[i].removed += parsed.removed
                } else {
                    out.append(Change(path: path, added: parsed.added, removed: parsed.removed))
                }
            }
        }
        return out
    }

    /// A background command's process, from what `bash` said: "Started in the background as p1-k3x: …" → "p1-k3x".
    public static func processId(from output: String?) -> String? {
        guard let output, let range = output.range(of: "Started in the background as ") else { return nil }
        let id = output[range.upperBound...].prefix { $0 != ":" && !$0.isWhitespace }
        return id.isEmpty ? nil : String(id)
    }

    /// How a background command ended, from its result's note ("It already ended (exit 3).", "It was stopped."): nil
    /// while nothing says it ended.
    public static func ended(_ output: String?) -> (failed: Bool, words: String)? {
        guard let output else { return nil }
        if output.contains("It was stopped.") { return (false, "stopped") }
        if output.contains("It already ended (failed).") { return (true, "failed") }
        guard let range = output.range(of: "It already ended (exit ") else { return nil }
        let code = output[range.upperBound...].prefix { $0 != ")" }
        return code == "0" ? (false, "finished") : (true, "failed · exit \(code)")
    }

    /// An agent's command still running when its turn ended ("Still running in Codex when its turn ended."): it was left
    /// running, and how it went isn't known.
    public static func leftRunning(_ output: String?) -> Bool {
        guard let output else { return false }
        return output.contains("Still running in ") && output.contains(" when its turn ended.")
    }

    /// A background command's process: its card's details say, or (a session from before they did) its result's words.
    public static func processId(_ t: ToolItem) -> String? {
        if case .terminal(_, _, let process, _, _, _)? = t.details, let process { return process }
        return processId(from: t.output)
    }

    /// How a background command ended: its card's details, or its result's words; nil while nothing says it ended.
    public static func ended(_ t: ToolItem) -> (failed: Bool, words: String)? {
        if case .terminal(_, _, _, let ended, _, _)? = t.details, let ended {
            if ended.stopped == true { return (false, "stopped") }
            guard let code = ended.exitCode else { return (true, "failed") }
            return code == 0 ? (false, "finished") : (true, "failed · exit \(code)")
        }
        return ended(t.output)
    }

    /// An agent's command still running when its turn ended: its card's details, or its result's words.
    public static func leftRunning(_ t: ToolItem) -> Bool {
        if case .terminal(_, _, _, _, let left, _)? = t.details, left == true { return true }
        return leftRunning(t.output)
    }

    /// The commands a turn started in the background.
    public static func backgroundCommands(_ parts: [Part]) -> [ToolItem] {
        parts.compactMap { if case .tool(let t) = $0 { t } else { nil } }
    }
}

extension ToolWords {
    /// One entry of a turn's trace, in the order things happened.
    public enum TurnEntry: Sendable, Equatable {
        /// An activity line's thought (its line, for the id the live thought streams into).
        case thought(StepsItem)
        /// What it wrote along the way.
        case text(String, String)
        case divider(String)
        case tool(ToolItem)
    }

    /// The same touch or key done again and again in a row ("Tapped “Next” · 3 times", docs/design/simulator-panel
    /// round 2): one entry with how many times and their time together. Other entries stay as they are, with 1.
    public static let repeatable: Set<String> = ["simulator_tap", "simulator_swipe", "simulator_press", "simulator_type"]
    public static func groupRepeats(_ entries: [TurnEntry]) -> [(entry: TurnEntry, times: Int, ms: Double?)] {
        var out: [(entry: TurnEntry, times: Int, ms: Double?)] = []
        for entry in entries {
            if case .tool(let t) = entry, repeatable.contains(t.tool), t.status == .done, let last = out.last,
               case .tool(let before) = last.entry, before.tool == t.tool, before.status == .done, before.args == t.args {
                let ms = last.ms.map { $0 + (t.durationMs ?? 0) } ?? t.durationMs
                out[out.count - 1] = (entry, last.times + 1, ms)
                continue
            }
            if case .tool(let t) = entry { out.append((entry, 1, t.durationMs)) } else { out.append((entry, 1, nil)) }
        }
        return out
    }

    /// A whole turn's trace: thoughts, what it wrote along the way and its tools, with a soft divider each time the
    /// checklist moves to another step and work follows (as `traceEntries` does for one line, across the turn). Raw
    /// `todo` calls stay out: the steps pill owns them.
    public static func turnTrace(_ parts: [TurnFold.Part]) -> [TurnEntry] {
        let todoCalls = parts.reduce(0) { n, p in if case .steps(let s) = p { n + s.tools.filter { $0.tool == "todo" }.count } else { n } }
        var entries: [TurnEntry] = []
        var pending: String?
        var lastShown: String?
        var hadWork = false
        func work(_ entry: TurnEntry) {
            if let divider = pending {
                if hadWork || todoCalls > 1 {
                    entries.append(.divider(divider))
                    lastShown = divider
                }
                pending = nil
            }
            hadWork = true
            entries.append(entry)
        }
        for part in parts {
            switch part {
            case .steps(let s):
                if !(s.thinking ?? "").isEmpty || s.thinkingLive != nil { entries.append(.thought(s)) }
                for t in s.tools {
                    guard t.tool == "todo" else { work(.tool(t)); continue }
                    if let phase = todoFocus(t) ?? currentStep(t), !phase.isEmpty, phase != lastShown { pending = phase }
                }
            case .text(let id, let text): work(.text(id, text))
            case .tool(let t): work(.tool(t))
            }
        }
        return entries
    }

    /// The step a `todo` call marks in progress, or, when the agent doesn't mark one (Antigravity's task.md has only
    /// "[ ]" and "[x]"), its first step not done: what it's on next.
    static func currentStep(_ t: ToolItem) -> String? {
        var items: [Todo] = []
        if case .todos(let list)? = t.details { items = list }
        else if case .array(let raw)? = t.args["items"] {
            items = raw.compactMap { item in item["text"]?.stringValue.map { Todo(text: $0, status: item["status"]?.stringValue.flatMap(Todo.Status.init(rawValue:)) ?? .pending) } }
        }
        return (items.first { $0.status == .inProgress || $0.status == .waiting } ?? items.first { $0.status != .done })?.text
    }
}

extension ToolWords {
    /// What a turn's line says (Mac and iPhone alike): its work merged, its checklist, whether it works or waits for
    /// you, what it's on now, and once over, "Worked for 4m 38s" (a plan, or five seconds and more).
    public struct TurnLine: Sendable, Equatable {
        public var all: StepsItem
        public var todos: [Todo]
        public var working: Bool
        public var waiting: Bool
        public var focus: String?
        public var worked: String?
        /// Once over, what went wrong, to read without opening the line: a background command that failed ("npm test
        /// failed · exit 3"), else "1 step failed". `background`: it's a command's, which the line's summary doesn't say.
        public var failure: (words: String, background: Bool)?

        public static func == (a: TurnLine, b: TurnLine) -> Bool {
            a.all == b.all && a.todos == b.todos && a.working == b.working && a.waiting == b.waiting && a.focus == b.focus && a.worked == b.worked && a.failure?.words == b.failure?.words && a.failure?.background == b.failure?.background
        }
    }

    /// `parts`: what the turn folded into this line (nil: the line alone). `plan`: the turn's checklist (nil: the
    /// line's own newest list). `live`: the turn isn't over, so the line works on between its steps.
    public static func turnLine(_ head: StepsItem, parts: [TurnFold.Part]? = nil, plan: [Todo]? = nil, live: Bool = false, root: String? = nil) -> TurnLine {
        let parts = parts ?? [.steps(head)]
        let all = TurnFold.merged(parts, head: head)
        let latest = parts.reversed().lazy.compactMap { part -> StepsItem? in if case .steps(let x) = part { x } else { nil } }.first ?? head
        let todos = plan ?? stepsTodos(all)
        let waiting = all.tools.contains { $0.status == .pendingApproval }
        let working = !waiting && (live || all.tools.contains { $0.status == .running } || latest.thinkingLive != nil)
        var focus = liveFocus(latest, todos: todos, root: root)
        if focus == nil, live {
            // Between its steps (writing, about to call the next tool): still on the turn's current step.
            let said = all.tools.last(where: { $0.tool == "todo" && $0.status != .error }).flatMap(todoFocus)
            focus = said ?? todos.first(where: { $0.status == .inProgress || $0.status == .waiting })?.text ?? todos.first(where: { $0.status == .pending })?.text ?? "Working…"
        }
        var worked: String?
        if focus == nil {
            // From the turn's first line to the last thing it started (a later line, a tool), whichever is later than
            // what its tools' own times say: a tool without a time doesn't shorten the turn.
            var ms = workedDurationMs(all)
            if let start = ISODate.parse(head.at) {
                let starts = parts.compactMap { part -> Date? in
                    switch part {
                    case .steps(let x): ISODate.parse(x.at)
                    case .tool(let t): ISODate.parse(t.at)
                    case .text: nil
                    }
                }
                if let latest = starts.max() {
                    let span = latest.timeIntervalSince(start) * 1000
                    if span > 0, span < 24 * 3600 * 1000, span > (ms ?? 0) { ms = span }
                }
            }
            if !todos.isEmpty || (ms ?? 0) >= 5000 { worked = workedLabel(ms) }
        }
        var failure: (words: String, background: Bool)?
        if !working, focus == nil {
            let commands = TurnFold.backgroundCommands(parts) + all.tools.filter { TurnFold.isBackgroundCommand($0) }
            if let t = commands.first(where: { TurnFold.ended($0)?.failed == true }), let ended = TurnFold.ended(t) {
                let desc = t.args["description"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let command = t.args["command"]?.stringValue ?? "A command"
                let name = desc.isEmpty ? (command.count > 40 ? String(command.prefix(39)) + "…" : command) : desc
                failure = ("\(name) \(ended.words)", true)
            } else {
                let failed = all.tools.filter { $0.status == .error && $0.tool != "bash" && !ComputerUseText.isFreshLook(tool: $0.tool, output: $0.output) }.count
                if failed > 0 { failure = (failed == 1 ? "1 step failed" : "\(failed) steps failed", false) }
            }
        }
        return TurnLine(all: all, todos: todos, working: working, waiting: waiting, focus: focus, worked: worked, failure: failure)
    }
}

import Foundation

// What a turn did, in words: "Read 4 files, ran 2 commands". The Mac's transcript and the phone's say the same.

/// One piece of an activity line: "edited" + a file chip + "+13" in green (chat v3, 14a).
public struct ActivityPart: Sendable, Hashable {
    public var text: String
    public var chip: String?
    public var added: Int?
    public var help: String?
    /// "1 step failed".
    public var warning = false
    public init(text: String, chip: String? = nil, added: Int? = nil, help: String? = nil, warning: Bool = false) { self.text = text; self.chip = chip; self.added = added; self.help = help; self.warning = warning }
}

/// One row of a unified diff.
public struct DiffLine: Sendable, Hashable {
    public enum Kind: Sendable { case added, removed, context, hunk }
    public var kind: Kind
    public var text: String

    /// Parses a unified patch (file headers dropped). Returns the rows and the added/removed counts.
    public static func parse(_ patch: String) -> (lines: [DiffLine], added: Int, removed: Int) {
        var lines: [DiffLine] = []
        var added = 0, removed = 0
        for raw in patch.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = String(raw)
            if line.hasPrefix("+++") || line.hasPrefix("---") || line.hasPrefix("\\") || line.hasPrefix("diff ") || line.hasPrefix("index ") { continue }
            if line.hasPrefix("@@") {
                lines.append(DiffLine(kind: .hunk, text: line))
            } else if line.hasPrefix("+") {
                added += 1
                lines.append(DiffLine(kind: .added, text: String(line.dropFirst())))
            } else if line.hasPrefix("-") {
                removed += 1
                lines.append(DiffLine(kind: .removed, text: String(line.dropFirst())))
            } else if line.hasPrefix("… ") {
                lines.append(DiffLine(kind: .hunk, text: line))
            } else if !line.isEmpty || !lines.isEmpty {
                lines.append(DiffLine(kind: .context, text: line.hasPrefix(" ") ? String(line.dropFirst()) : line))
            }
        }
        while lines.last?.kind == .context && lines.last?.text.isEmpty == true { lines.removeLast() }
        return (lines, added, removed)
    }
}

/// An agent's colour (docs/spec/21, design 1a): one of five hues, stable for its id. The app's avatars use the same.
public enum AgentPalette {
    /// The design's five hues (oklch 0.72 0.12 H, H = 70, 150, 190, 255, 300), as sRGB.
    public static let rgb: [(Double, Double, Double)] = [(0.86, 0.66, 0.38), (0.49, 0.78, 0.52), (0.36, 0.76, 0.76), (0.46, 0.66, 0.95), (0.72, 0.59, 0.93)]

    public static func index(_ id: String) -> Int {
        var h: UInt32 = 5381
        for b in id.utf8 { h = (h &* 33) ^ UInt32(b) }
        return Int(h % UInt32(rgb.count))
    }
}

public enum ToolWords {
    /// One entry in a turn's chronological trace: either a soft phase divider (when the model updated its step/focus
    /// and then did real work) or a tool call. Raw `todo` calls stay out of the trace because the steps pill owns them.
    public enum TraceEntry: Sendable, Equatable {
        case divider(String)
        case tool(ToolItem)
    }

    /// A turn's checklist as one activity line shows it: the steps, and a key that stays the same while the pill moves
    /// down to the turn's newest line, so what the reader opened stays open.
    public struct StepsPlan: Sendable, Equatable {
        public var key: String
        public var todos: [Todo]
    }

    /// Where a conversation's checklist and its time show (docs/guide/projects.md): each turn's plan rides on that
    /// turn's first activity line, the one its whole work folds into (`TurnFold`), timed from there.
    public struct StepsLayout: Sendable, Equatable {
        /// The activity lines that carry the "N/M steps" pill, and what each shows.
        public var plans: [String: StepsPlan] = [:]
        /// When each activity line's turn began working (its first activity line).
        public var turnStart: [String: String] = [:]
        public init() {}
    }

    /// One pill per turn, on the turn's first activity line. A turn without its own list takes the session's live one
    /// only while it has steps left (a finished plan doesn't follow you into an unrelated turn), or when the agent keeps
    /// its list outside the conversation (ACP), where no line has one. The same plan carried on in a later turn
    /// supersedes the earlier pill, so a checklist never shows twice.
    public static func stepsLayout(in items: [TimelineItem], activeTodos: [Todo] = []) -> StepsLayout {
        struct Turn { var steps: [String] = []; var todos: [Todo] = [] }
        var out = StepsLayout()
        var turns = [Turn()]
        var anyOwn = false
        for item in items {
            if case .user = item {
                if !turns[turns.count - 1].steps.isEmpty { turns.append(Turn()) }
                continue
            }
            guard case .steps(let s) = item else { continue }
            var turn = turns[turns.count - 1]
            out.turnStart[s.id] = turn.steps.first.flatMap { out.turnStart[$0] } ?? s.at
            turn.steps.append(s.id)
            let own = stepsTodos(s)
            if !own.isEmpty {
                anyOwn = true
                turn.todos = own
            }
            turns[turns.count - 1] = turn
        }
        let latest = turns.lastIndex { !$0.steps.isEmpty }
        var shown: [(owner: String, key: String, titles: Set<String>)] = []
        for (i, turn) in turns.enumerated() {
            guard let first = turn.steps.first else { continue }
            var todos = turn.todos
            if todos.isEmpty, i == latest, !activeTodos.isEmpty, !anyOwn || activeTodos.contains(where: { $0.status != .done }) {
                todos = activeTodos
            }
            guard !todos.isEmpty else { continue }
            let titles = Set(todos.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.filter { !$0.isEmpty })
            var key = first
            if let earlier = shown.last(where: { samePlan($0.titles, titles) }) {
                out.plans.removeValue(forKey: earlier.owner)
                key = earlier.key
            }
            out.plans[first] = StepsPlan(key: key, todos: todos)
            shown.append((first, key, titles))
        }
        return out
    }

    /// Two lists are the same plan when at least half of the longer one's steps are in both.
    static func samePlan(_ a: Set<String>, _ b: Set<String>) -> Bool {
        let common = a.intersection(b).count
        return common > 0 && common * 2 >= max(a.count, b.count)
    }

    /// Which `.steps` items show the inline `N/M steps` pill (see `stepsLayout`).
    public static func stepPillOwners(in items: [TimelineItem], activeTodos: [Todo] = []) -> Set<String> {
        Set(stepsLayout(in: items, activeTodos: activeTodos).plans.keys)
    }

    /// The latest checklist recorded inside this steps block, if any.
    public static func stepsTodos(_ s: StepsItem) -> [Todo] {
        for t in s.tools.reversed() where t.tool == "todo" && t.status != .error && t.status != .denied {
            if case .todos(let items)? = t.details { return items }
            if case .array(let raw)? = t.args["items"] {
                let parsed: [Todo] = raw.compactMap { item in
                    guard let text = item["text"]?.stringValue else { return nil }
                    let status = item["status"]?.stringValue.flatMap(Todo.Status.init(rawValue:)) ?? .pending
                    return Todo(text: text, detail: item["detail"]?.stringValue, status: status)
                }
                if !parsed.isEmpty { return parsed }
            }
        }
        return []
    }

    /// The explicit high-level focus phrase attached to a `todo` call, if any.
    public static func todoFocus(_ t: ToolItem) -> String? {
        guard t.tool == "todo", let raw = t.args["focus"]?.stringValue else { return nil }
        let compact = raw.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return compact.isEmpty ? nil : compact
    }

    /// What a turn is working on right now: prefers explicit `focus`, then the active checklist step's title, and
    /// falls back to the running micro-tool (`activityNow`). Nil once the turn is no longer active.
    public static func liveFocus(_ s: StepsItem, todos: [Todo], root: String?) -> String? {
        if s.tools.contains(where: { $0.status == .pendingApproval }) { return "Waiting for you" }
        let active = s.tools.contains(where: { $0.status == .running }) || s.thinkingLive != nil
        guard active else { return nil }
        // Only the newest list's focus: an older one may name a step that's already done.
        if let newest = s.tools.last(where: { $0.tool == "todo" && $0.status != .error && $0.status != .denied }), let explicit = todoFocus(newest) { return explicit }
        if let current = todos.first(where: { $0.status == .inProgress }) { return current.text }
        return activityNow(s, root: root)
    }

    /// Elapsed milliseconds of a finished steps block (wall-clock span or sum of thinking + tool durations); with
    /// `since`, the span runs from there (the turn's first activity line) to this block's end.
    public static func workedDurationMs(_ s: StepsItem, since: String? = nil) -> Double? {
        let sumMs = (s.thinkingMs ?? 0) + s.tools.compactMap(\.durationMs).reduce(0, +)
        var spanMs: Double = 0
        if let start = ISODate.parse(since ?? s.at) {
            var latest = start
            for t in s.tools {
                if let at = ISODate.parse(t.at) {
                    let end = at.addingTimeInterval((t.durationMs ?? 0) / 1000)
                    if end > latest { latest = end }
                }
            }
            let diff = latest.timeIntervalSince(start) * 1000
            if diff > 0, diff < 24 * 3600 * 1000 { spanMs = diff }
        }
        let best = max(spanMs, sumMs)
        return best >= 500 ? best : nil
    }

    /// "Worked for 18s", "Worked for 4m 38s", "Worked for 1h 02m". Nil under 1 second.
    public static func workedLabel(_ ms: Double?) -> String? {
        guard let ms, ms >= 1000 else { return nil }
        let s = Int((ms / 1000).rounded())
        if s < 60 { return "Worked for \(s)s" }
        if s < 3600 {
            let m = s / 60, rem = s % 60
            return rem == 0 ? "Worked for \(m)m" : "Worked for \(m)m \(rem)s"
        }
        let h = s / 3600, m = (s % 3600) / 60
        return m == 0 ? "Worked for \(h)h" : "Worked for \(h)h \(m)m"
    }

    /// Compact ticking timer: "12s", "1m 04s", "1h 02m".
    public static func elapsedShort(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds))
        if s < 60 { return "\(s)s" }
        if s < 3600 { return "\(s / 60)m \(String(format: "%02d", s % 60))s" }
        return "\(s / 3600)h \(String(format: "%02d", (s % 3600) / 60))m"
    }

    /// Chronological trace entries for a steps block. Inserts soft phase dividers ONLY when a `todo` call changes the
    /// active step/focus AND real tool calls follow it — resilient to chaotic models that skip or bulk-close steps.
    public static func traceEntries(_ s: StepsItem) -> [TraceEntry] {
        var entries: [TraceEntry] = []
        var pendingDivider: String?
        var lastEmittedDivider: String?
        var hadAnyTool = false
        for t in s.tools {
            if t.tool == "todo" {
                let phase = todoFocus(t) ?? {
                    if case .todos(let items)? = t.details { return items.first(where: { $0.status == .inProgress })?.text }
                    if case .array(let raw)? = t.args["items"] {
                        return raw.first(where: { $0["status"]?.stringValue == "in_progress" })?["text"]?.stringValue
                    }
                    return nil
                }()
                if let phase, !phase.isEmpty, phase != lastEmittedDivider {
                    pendingDivider = phase
                }
                continue
            }
            if let div = pendingDivider {
                // Emit dividers once there are multiple phases (or after earlier work), never for empty tail updates.
                if hadAnyTool || s.tools.filter({ $0.tool == "todo" }).count > 1 {
                    entries.append(.divider(div))
                    lastEmittedDivider = div
                }
                pendingDivider = nil
            }
            hadAnyTool = true
            entries.append(.tool(t))
        }
        return entries
    }

    /// What a turn is doing now ("Waiting for you", "Editing App.swift…", "Thinking…"), or nil once it's done.
    public static func activityNow(_ s: StepsItem, root: String?) -> String? {
        if s.tools.contains(where: { $0.status == .pendingApproval }) { return "Waiting for you" }
        if let running = s.tools.first(where: { $0.status == .running }) {
            if let using = usingApp(s.tools, running: running) { return using }
            let (verb, raw) = toolTitle(running)
            let detail = relative(raw, root: root)
            return detail.isEmpty ? "\(verb)…" : "\(verb) \(detail)…"
        }
        return s.thinkingLive != nil ? "Thinking…" : nil
    }

    /// A finished line as plain text: "Read 4 files, ran 2 commands".
    public static func plain(_ parts: [ActivityPart]) -> String {
        parts.map { [$0.text, $0.chip].compactMap { $0 }.joined(separator: " ") }.joined(separator: ", ")
    }

    /// "Thought for 3s" (measured live), or "Thought" for history reloaded from disk.
    public static func thought(_ ms: Double?) -> String {
        guard let ms, ms >= 500 else { return "Thought" }
        let s = Int((ms / 1000).rounded())
        return s < 60 ? "Thought for \(s)s" : "Thought for \(s / 60)m \(s % 60)s"
    }

    /// The pieces of a finished activity line, in the order they happened: what it thought, read, edited (+lines),
    /// ran, and anything else (docs/design/activity).
    public static func activityParts(_ s: StepsItem, root: String?) -> [ActivityPart] {
        var parts: [ActivityPart] = []
        let tools = s.tools
        if let thinking = s.thinking, !thinking.isEmpty { parts.append(ActivityPart(text: thought(s.thinkingMs).lowercased())) }
        func paths(_ kinds: Set<String>) -> [String] {
            var seen: [String] = []
            // A file it failed to read or change wasn't read or changed: "1 step failed" says so (as Read does).
            for t in tools where kinds.contains(t.tool) && t.status != .denied && t.status != .error {
                let path = relative(t.args["path"]?.stringValue ?? "", root: root)
                if !path.isEmpty, !seen.contains(path) { seen.append(path) }
            }
            return seen
        }
        func group(_ tool: String) -> String { ["read": "read", "edit": "edit", "write": "edit", "bash": "bash"][tool] ?? "rest" }
        var order: [String] = []
        for t in tools where t.status != .denied && !order.contains(group(t.tool)) { order.append(group(t.tool)) }
        let failedCommands = tools.filter { $0.tool == "bash" && $0.status == .error }.count
        for key in order {
            switch key {
            case "read":
                let reads = paths(["read"])
                if reads.count == 1 { parts.append(ActivityPart(text: "read", chip: reads[0], help: reads[0])) }
                else if reads.count > 1 { parts.append(ActivityPart(text: "read \(reads.count) files", help: reads.joined(separator: "\n"))) }
            case "edit":
                let edited = paths(["edit", "write"])
                let added = tools.filter { ["edit", "write"].contains($0.tool) && $0.status != .error }.reduce(0) { n, t in
                    if case .diff(_, let patch)? = t.details { n + DiffLine.parse(patch).added } else { n }
                }
                let verb = tools.contains { $0.tool == "edit" } ? "edited" : "wrote"
                if edited.count == 1 { parts.append(ActivityPart(text: verb, chip: edited[0], added: added > 0 ? added : nil, help: edited[0])) }
                else if edited.count > 1 { parts.append(ActivityPart(text: "\(verb) \(edited.count) files", added: added > 0 ? added : nil, help: edited.joined(separator: "\n"))) }
            case "bash":
                let commands = tools.filter { $0.tool == "bash" && $0.status != .denied }.count
                var text = commands == 1 ? "ran a command" : "ran \(commands) commands"
                if failedCommands > 0 { text += commands == 1 ? " (it failed)" : " (\(failedCommands) failed)" }
                parts.append(ActivityPart(text: text, warning: failedCommands > 0))
            default:
                let rest = tools.filter { group($0.tool) == "rest" && $0.status != .denied }
                parts += activitySummary(rest).map { ActivityPart(text: $0) }
            }
        }
        let denied = tools.filter { $0.status == .denied }.count
        if denied > 0 { parts.append(ActivityPart(text: denied == 1 ? "you denied 1 step" : "you denied \(denied) steps")) }
        let failed = tools.filter { $0.status == .error && $0.tool != "bash" && !ComputerUseText.isFreshLook(tool: $0.tool, output: $0.output) }.count
        if failed > 0 { parts.append(ActivityPart(text: failed == 1 ? "1 step failed" : "\(failed) steps failed", warning: true)) }
        if parts.isEmpty { parts.append(ActivityPart(text: "worked")) }
        parts[0].text = parts[0].text.prefix(1).uppercased() + parts[0].text.dropFirst()
        return parts
    }

    /// "read README.md, package.json", "edited App.swift", "1 command", "searched the web".
    public static func activitySummary(_ tools: [ToolItem]) -> [String] {
        func names(_ kind: Set<String>) -> [String] {
            var seen: [String] = []
            for t in tools where kind.contains(t.tool) {
                let path = t.args["path"]?.stringValue ?? ""
                let name = (path as NSString).lastPathComponent
                if !name.isEmpty, !seen.contains(name) { seen.append(name) }
            }
            return seen
        }
        func list(_ verb: String, _ items: [String]) -> String? {
            guard !items.isEmpty else { return nil }
            let shown = items.prefix(3).joined(separator: ", ")
            return items.count > 3 ? "\(verb) \(shown) +\(items.count - 3)" : "\(verb) \(shown)"
        }
        var out: [String] = []
        if let r = list("read", names(["read"])) { out.append(r) }
        if let e = list("edited", names(["edit", "write"])) { out.append(e) }
        let commands = tools.filter { $0.tool == "bash" }.count
        if commands > 0 { out.append("\(commands) command\(commands == 1 ? "" : "s")") }
        let searches = tools.filter { $0.tool == "web_search" }.count
        if searches > 0 { out.append(searches == 1 ? "searched the web" : "searched the web \(searches) times") }
        // A page that didn't load wasn't read (as Read counts them); "1 step failed" says so.
        let pages = tools.filter { $0.tool == "web_fetch" && $0.status != .error }.count
        if pages > 0 { out.append("read \(pages) page\(pages == 1 ? "" : "s")") }
        // Connected apps (docs/spec/12-connectors): what was done, in words.
        let apps: [(Set<String>, String, String)] = [
            (["calendar_events", "calendar_free_time"], "read your calendar", "reading your calendar"),
            (["calendar_create_event", "calendar_update_event", "calendar_delete_event"], "changed your calendar", "changing your calendar"),
            (["mail_search", "mail_read"], "read your mail", "reading your mail"),
            (["mail_draft"], "wrote a draft", "writing a draft"),
            (["mail_send"], "sent an email", "sending an email"),
        ]
        for (names, done, doing) in apps {
            let calls = tools.filter { names.contains($0.tool) }
            guard !calls.isEmpty else { continue }
            out.append(calls.contains { $0.status == .done } ? done : calls.contains { $0.status == .running || $0.status == .pendingApproval } ? doing : done)
        }
        // Computer use (docs/spec/23 §5, design option A): "used Sketch (12 steps)", per app, in order.
        let computer = tools.filter { $0.tool.hasPrefix("computer_") && $0.tool != "computer_apps" }
        var appsUsed: [String] = []
        for t in computer { if let app = t.args["app"]?.stringValue, !appsUsed.contains(app) { appsUsed.append(app) } }
        for app in appsUsed {
            let steps = computer.filter { $0.args["app"]?.stringValue == app }
            let acted = steps.contains { !computerReads.contains($0.tool) }
            out.append("\(acted ? "used" : "looked at") \(app)\(steps.count > 1 ? " (\(steps.count) steps)" : "")")
        }
        // The simulator (docs/spec/68; round 2, 3B): "built the app", then "used the simulator · iPhone 18 Pro (6 steps)",
        // its device as the steps name it ("… on iPhone 18 Pro.").
        let builds = tools.filter { $0.tool == "simulator_build" }
        if !builds.isEmpty { out.append(builds.contains { $0.status == .error } ? "the build failed" : "built the app") }
        let simulator = tools.filter { $0.tool.hasPrefix("simulator_") && $0.tool != "simulator_build" }
        if !simulator.isEmpty {
            let device = simulator.reversed().lazy.compactMap { $0.output?.firstMatch(of: /on ([^.\n]+)\.(\n|$)/).map { String($0.1) } }.first
            let acted = simulator.contains { !["simulator_screenshot", "simulator_logs", "simulator_devices"].contains($0.tool) }
            out.append("\(acted ? "used" : "looked at") the simulator\(device.map { " · \($0)" } ?? "")\(simulator.count > 1 ? " (\(simulator.count) steps)" : "")")
        }
        let known = Set(["read", "edit", "write", "bash", "web_search", "web_fetch", "todo"]).union(apps.flatMap { $0.0 })
        let others = tools.filter { !known.contains($0.tool) && !$0.tool.hasPrefix("computer_") && !$0.tool.hasPrefix("simulator_") }.count
        if others > 0 { out.append(out.isEmpty ? "\(others) step\(others == 1 ? "" : "s")" : "\(others) more") }
        return out
    }

    /// A point of a simulator step's picture, "322, 350", or "" when the call didn't give one.
    static func point(_ t: ToolItem, _ x: String, _ y: String) -> String {
        guard let px = t.args[x]?.numberValue, let py = t.args[y]?.numberValue else { return "" }
        return "\(Int(px.rounded())), \(Int(py.rounded()))"
    }

    /// A path inside the project, relative to it ("src/app.ts"); anything else as given.
    public static func relative(_ path: String, root: String?) -> String {
        guard let root, !root.isEmpty else { return path }
        if path == root { return URL(fileURLWithPath: root).lastPathComponent }
        if path.hasPrefix(root + "/") { return String(path.dropFirst(root.count + 1)) }
        return path
    }

    /// A command as it reads best: without a leading `cd` into the project (where the session already is). A `cd`
    /// somewhere else is dropped too and named as `folder`.
    public static func displayCommand(_ command: String, root: String?) -> (command: String, folder: String?) {
        let pattern = #"^\s*cd\s+("[^"]+"|'[^']+'|\S+)\s*(&&|;)\s*"#
        guard let match = command.range(of: pattern, options: .regularExpression) else { return (command, nil) }
        var dir = String(command[match]).replacingOccurrences(of: #"^\s*cd\s+"#, with: "", options: .regularExpression)
        dir = dir.replacingOccurrences(of: #"\s*(&&|;)\s*$"#, with: "", options: .regularExpression).trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
        let rest = String(command[match.upperBound...])
        guard !rest.isEmpty else { return (command, nil) }
        if dir == "." { return (rest, nil) }
        // /var and /private/var are the same folder: compare where both really are.
        let real = { (path: String) in URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath().path }
        if let root, real(dir) == real(root) { return (rest, nil) }
        return (rest, URL(fileURLWithPath: dir).lastPathComponent)
    }

    /// Human titles for known tools ("Searched the web" + the query); others show their name and status.
    /// Computer use's reading tools: a stretch with only these "looked at" an app; any other "used" it.
    public static let computerReads: Set<String> = ["computer_apps", "computer_see", "computer_find", "computer_wait"]

    /// While computer use works (docs/spec/23 §5, design option A): "Using Sketch · 12 steps…", counting this card's
    /// steps in that app. Nil when the running step isn't computer use's.
    public static func usingApp(_ tools: [ToolItem], running: ToolItem) -> String? {
        guard running.tool.hasPrefix("computer_"), let app = running.args["app"]?.stringValue, !app.isEmpty else { return nil }
        let steps = tools.filter { $0.tool.hasPrefix("computer_") && $0.args["app"]?.stringValue == app }.count
        let verb = tools.contains { $0.args["app"]?.stringValue == app && $0.tool.hasPrefix("computer_") && !computerReads.contains($0.tool) } ? "Using" : "Looking at"
        return steps > 1 ? "\(verb) \(app) · \(steps) steps…" : "\(verb) \(app)…"
    }

    /// One step of computer use as a sentence: "Pressed b4", "Set n3 to “Header / Dark”", "Chose File › Export".
    public static func computerStep(_ t: ToolItem) -> (String, String) {
        let running = t.status == .running
        let failed = t.status == .error
        let a = t.args
        let app = a["app"]?.stringValue ?? ""
        if ComputerUseText.isFreshLook(tool: t.tool, output: t.output) { return ("Looked again at", app) }
        func quoted(_ key: String) -> String {
            guard let v = a[key] else { return "" }
            let text: String
            switch v {
            case .string(let s): text = s
            case .number(let n): text = n == n.rounded() ? String(Int(n)) : String(n)
            case .bool(let b): text = b ? "on" : "off"
            default: text = ""
            }
            let short = text.count > 60 ? String(text.prefix(59)) + "…" : text
            return "“\(short)”"
        }
        switch t.tool {
        case "computer_apps": return (running ? "Listing apps" : "Listed apps", "")
        case "computer_see": return (running ? "Looking at" : failed ? "Couldn't see" : "Looked at", app)
        case "computer_find": return (running ? "Finding" : "Found", [quoted("text"), app.isEmpty ? "" : "in \(app)"].filter { !$0.isEmpty }.joined(separator: " "))
        case "computer_wait": return (running ? "Waiting for" : "Waited for", [quoted("for"), app.isEmpty ? "" : "in \(app)"].filter { !$0.isEmpty }.joined(separator: " "))
        case "computer_press": return (running ? "Pressing" : failed ? "Couldn't press" : "Pressed", a["ref"]?.stringValue ?? "")
        case "computer_set": return (running ? "Setting" : failed ? "Couldn't set" : "Set", "\(a["ref"]?.stringValue ?? "") to \(quoted("value"))")
        case "computer_select":
            let what = a["text"]?.stringValue.map { "“\($0.count > 40 ? String($0.prefix(39)) + "…" : $0)”" } ?? a["from"]?.numberValue.map { "lines \(Int($0))–\(Int(a["to"]?.numberValue ?? $0))" } ?? ""
            return (running ? "Selecting" : failed ? "Couldn't select" : "Selected", what)
        case "computer_menu": return (running ? "Choosing" : failed ? "Couldn't choose" : "Chose", a["path"]?.arrayValue?.compactMap(\.stringValue).joined(separator: " › ") ?? "")
        case "computer_type": return (running ? "Typing" : failed ? "Couldn't type" : "Typed", quoted("text"))
        case "computer_key": return (running ? "Pressing" : failed ? "Couldn't press" : "Pressed", a["keys"]?.stringValue ?? "")
        case "computer_scroll": return (running ? "Scrolling" : "Scrolled", app)
        case "computer_click": return (running ? "Clicking" : failed ? "Couldn't click" : "Clicked", app)
        case "computer_drag": return (running ? "Dragging" : failed ? "Couldn't drag" : "Dragged", app)
        case "computer_open": return (running ? "Opening" : failed ? "Couldn't open" : "Opened", app)
        default: return (running ? "Using" : "Used", app)
        }
    }

    public static func toolTitle(_ t: ToolItem) -> (String, String) {
        if t.status == .pendingApproval || t.status == .denied {
            // Approval rows still identify the actual command, not just a model-written description.
            if t.tool == "bash" { return ("Run", t.args["command"]?.stringValue ?? "") }
            let (_, detail) = toolTitle(ToolItem(id: t.id, at: t.at, callId: t.callId, tool: t.tool, args: t.args, status: .done))
            let verb = ["bash": "Run", "edit": "Edit", "write": "Write", "read": "Read", "web_fetch": "Open", "web_search": "Search the web"][t.tool] ?? t.tool
            return (verb, detail)
        }
        let running = t.status == .running
        let failed = t.status == .error
        let path = t.args["path"]?.stringValue ?? ""
        switch t.tool {
        case "read":
            var range = ""
            if case .number(let offset)? = t.args["offset"] {
                range = ":\(Int(offset))"
                if case .number(let limit)? = t.args["limit"] { range += "–\(Int(offset + limit - 1))" }
            }
            return (running ? "Reading" : failed ? "Couldn't read" : "Read", path + range)
        case "edit":
            return (running ? "Editing" : failed ? "Edit failed" : "Edited", path)
        case "write":
            return (running ? "Writing" : failed ? "Write failed" : "Wrote", path)
        case "bash":
            return (activityLabel(t) ?? (running ? "Running a command" : failed ? "Command failed" : t.status == .interrupted ? "Command stopped" : "Ran a command"), "")
        case "grep":
            return (running ? "Searching" : "Searched", t.args["pattern"]?.stringValue ?? "")
        case "find":
            return (running ? "Finding files" : "Found files", t.args["pattern"]?.stringValue ?? path)
        case "ls":
            return (running ? "Listing" : "Listed", path.isEmpty ? "." : path)
        case "todo":
            return (running ? "Updating the checklist" : "Checklist", "")
        case "simulator_build":
            return (running ? "Building for the simulator" : failed ? "Build failed" : "Built for the simulator", t.args["scheme"]?.stringValue ?? "")
        case "simulator_boot":
            return (running ? "Starting the simulator" : failed ? "Couldn't start the simulator" : "Started the simulator", t.args["device"]?.stringValue ?? "")
        case "simulator_run":
            let app = t.args["bundle_id"]?.stringValue ?? t.args["app"]?.stringValue.map { ($0 as NSString).lastPathComponent } ?? ""
            return (running ? "Running in the simulator" : failed ? "Couldn't run in the simulator" : "Ran in the simulator", app)
        case "simulator_open_url":
            return (running ? "Opening in the simulator" : failed ? "Couldn't open in the simulator" : "Opened in the simulator", t.args["url"]?.stringValue ?? "")
        case "simulator_screenshot":
            return (running ? "Looking at the simulator" : failed ? "Couldn't see the simulator" : "Looked at the simulator", "")
        case "simulator_logs":
            return (running ? "Reading the simulator's log" : "Read the simulator's log", t.args["bundle_id"]?.stringValue ?? "")
        case "simulator_devices":
            return (running ? "Listing simulators" : "Listed simulators", "")
        // Using the app (docs/spec/68 S3; docs/design/simulator-panel round 2, 3B).
        case "simulator_tap":
            // What it touched, in the screen's own words when the engine read some there ("Tapped “Add a bird” at 322, 350").
            if let output = t.output, let named = output.firstMatch(of: #/^Tapped (“[^”]+”) at /#) { return (failed ? "Couldn't tap" : "Tapped", String(named.1)) }
            return (running ? "Tapping" : failed ? "Couldn't tap" : "Tapped", point(t, "x", "y"))
        case "simulator_swipe":
            return (running ? "Swiping" : failed ? "Couldn't swipe" : "Swiped", point(t, "from_x", "from_y").isEmpty ? "" : "\(point(t, "from_x", "from_y")) → \(point(t, "to_x", "to_y"))")
        case "simulator_type":
            let typed = t.args["text"]?.stringValue ?? ""
            return (running ? "Typing" : failed ? "Couldn't type" : "Typed", typed.isEmpty ? "" : "“\(typed.count > 40 ? String(typed.prefix(40)) + "…" : typed)”")
        case "simulator_press":
            return (running ? "Pressing" : failed ? "Couldn't press" : "Pressed", t.args["key"]?.stringValue ?? "")
        case "simulator_rotate":
            return (running ? "Turning" : failed ? "Couldn't turn" : "Turned", (t.args["orientation"]?.stringValue ?? "").replacingOccurrences(of: "_", with: " "))
        case "task" where TaskAgents.name(t) != nil:
            let who = TaskAgents.name(t) ?? "Subagent"
            return (running ? "\(who) working" : who, t.args["description"]?.stringValue ?? "")
        case "task":
            return (running ? "Subagent working" : "Subagent", t.args["description"]?.stringValue ?? "")
        case "task_wait":
            return (running ? "Waiting for its answer" : "Waited for its answer", "")
        case "task_send":
            return (running ? "Writing to it" : "Wrote to it", t.args["message"]?.stringValue ?? "")
        case "task_merge":
            return (running ? "Merging its changes" : "Merged its changes", "")
        // Side conversations, and a coordinator's threads and requests (docs/spec/24, 61).
        case "side_read":
            return (running ? "Reading its answer" : failed ? "Couldn't read its answer" : "Read its answer", "")
        case "side_send":
            return (running ? "Writing to it" : failed ? "Couldn't write to it" : "Wrote to it", t.args["message"]?.stringValue ?? "")
        case "side_stop":
            return (running ? "Stopping it" : failed ? "Couldn't stop it" : "Stopped it", "")
        case "request_add":
            return (failed ? "Didn't note a request" : "Noted what you asked for", t.args["words"]?.stringValue ?? "")
        case "request_update":
            return (failed ? "Couldn't update a request" : "Updated a request", t.args["decision"]?.stringValue ?? "")
        case "propose_plan":
            return (running ? "Proposed a plan" : "Plan", t.args["summary"]?.stringValue ?? "")
        case "show_visual":
            return (running ? "Drawing a visual" : failed ? "Visual not shown" : "Visual", t.args["title"]?.stringValue ?? "")
        case "make_image":
            return (running ? "Making an image" : failed ? "No image made" : "Made an image", t.args["prompt"]?.stringValue ?? "")
        case "present_files":
            let names = t.args["files"]?.arrayValue?.compactMap { $0["path"]?.stringValue.map { ($0 as NSString).lastPathComponent } }.joined(separator: ", ") ?? ""
            return (running ? "Handing over files" : failed ? "Files not found" : "Files for you", names)
        case "search_conversations":
            return (running ? "Searching your conversations" : "Searched your conversations", t.args["query"]?.stringValue ?? "")
        case "read_conversation":
            return (running ? "Reading a conversation" : failed ? "Couldn't read a conversation" : "Read a conversation", t.args["query"]?.stringValue ?? "")
        case "revise_waiting":
            return (running ? "Changing what waits" : failed ? "Couldn't change what waits" : "Changed what waits", "")
        case "update_goal":
            let status = t.args["status"]?.stringValue
            return (status == "done" ? "Goal done" : status == "blocked" ? "Goal blocked" : "Goal", t.args["note"]?.stringValue ?? "")
        case "codemode":
            return (activityLabel(t) ?? (running ? "Running a script" : failed ? "Script failed" : t.status == .interrupted ? "Script stopped" : "Ran a script"), "")
        case "tool_search":
            return (running ? "Finding tools" : "Found tools", t.args["query"]?.stringValue ?? "")
        case let name where name.hasPrefix("computer_"):
            return computerStep(t)
        case let name where name.hasPrefix("mcp__"):
            let parts = name.components(separatedBy: "__")
            let server = parts.count > 1 ? readableToolName(parts[1]) : "Connected app"
            let tool = parts.dropFirst(2).joined(separator: "_")
            return (tool.isEmpty ? "Using a connected app" : readableToolName(tool), server)
        case "remember_about_me":
            let facts = t.args["add"]?.arrayValue?.compactMap(\.stringValue).joined(separator: ", ") ?? ""
            return (running ? "Saving to About me" : failed ? "Not saved to About me" : "Saved to About me", facts)
        case "ask_topic":
            return (running ? "Asking \(t.args["topic"]?.stringValue ?? "a topic")" : "Asked \(t.args["topic"]?.stringValue ?? "a topic")", t.args["question"]?.stringValue ?? "")
        // Projects without a folder, before docs/spec/18 CF4: their tools still show in old conversations.
        case "read_project_file":
            return (running ? "Reading a project file" : "Read a project file", t.args["name"]?.stringValue ?? "")
        case "remember_in_project":
            return (running ? "Saving to the project" : "Saved to the project", t.args["fact"]?.stringValue ?? "")
        case "rename_topic", "archive_topic", "merge_topics":
            return (failed ? "Suggested tidying" : "Tidied topics", t.args["topic"]?.stringValue ?? t.args["from"]?.stringValue ?? "")
        case "ask_user":
            return (running ? "Waiting for your answer" : "Asked you", t.args["question"]?.stringValue ?? "")
        case "calendar_events":
            return (running ? "Reading your calendar" : failed ? "Couldn't read your calendar" : "Read your calendar", t.args["query"]?.stringValue ?? "")
        case "calendar_free_time":
            return (running ? "Finding free time" : "Found free time", "")
        case "calendar_create_event":
            return (running ? "Creating an event" : failed ? "Didn't create the event" : "Created an event", t.args["title"]?.stringValue ?? "")
        case "calendar_update_event":
            return (running ? "Changing an event" : failed ? "Didn't change the event" : "Changed an event", t.args["title"]?.stringValue ?? "")
        case "calendar_delete_event":
            return (running ? "Deleting an event" : failed ? "Didn't delete the event" : "Deleted an event", "")
        case "mail_search":
            return (running ? "Searching your mail" : "Searched your mail", t.args["query"]?.stringValue ?? "")
        case "mail_read":
            return (running ? "Reading an email" : "Read an email", "")
        case "mail_draft":
            return (running ? "Writing a draft" : failed ? "Didn't save the draft" : "Wrote a draft", t.args["subject"]?.stringValue ?? "")
        case "mail_send":
            return (running ? "Sending an email" : failed ? "Didn't send the email" : "Sent an email", "")
        case "notify_user":
            return ("Notified you", t.args["message"]?.stringValue ?? "")
        case "web_search":
            let query = t.args["query"]?.stringValue ?? ""
            return (running ? "Searching the web" : t.status == .error ? "Web search failed" : "Searched the web", query)
        case "web_fetch":
            let url = t.args["url"]?.stringValue ?? ""
            let host = URL(string: url)?.host() ?? url
            return (running ? "Reading" : t.status == .error ? "Couldn't read" : "Read", host)
        default:
            return (readableToolName(t.tool), t.status == .running ? "running" : t.status.rawValue)
        }
    }

    /// Explicit activity metadata only: never guess a task from the first line of executable code.
    public static func activityLabel(_ t: ToolItem) -> String? {
        var label: String?
        if t.tool == "bash" { label = t.args["description"]?.stringValue }
        if t.tool == "codemode" {
            let source = t.args["code"]?.stringValue ?? t.args["script"]?.stringValue ?? ""
            for line in source.split(separator: "\n", omittingEmptySubsequences: false) {
                let line = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if line.isEmpty { continue }
                guard line.hasPrefix("//") else { break }
                if line.hasPrefix("// Task:") { label = String(line.dropFirst("// Task:".count)); break }
            }
        }
        guard let label else { return nil }
        let compact = label.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        guard !compact.isEmpty else { return nil }
        return compact.count > 100 ? String(compact.prefix(99)) + "…" : compact
    }

    public static func readableToolName(_ name: String) -> String {
        let words = name.replacingOccurrences(of: "([a-z0-9])([A-Z])", with: "$1 $2", options: .regularExpression)
            .replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression)
            .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return words.isEmpty ? "Tool" : words.prefix(1).uppercased() + words.dropFirst()
    }
}

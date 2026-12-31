import Foundation
import PiopioKit

/// The example's conversations. Made up; nothing comes from anyone's Mac.
struct DemoData {
    let now: Date

    /// With its day, as the engine writes it: the time alone put yesterday's chats above today's in the mornings.
    static func stamp(_ d: Date) -> String { d.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }
    private func ago(_ minutes: Double) -> String { Self.stamp(now.addingTimeInterval(-minutes * 60)) }

    static func state(_ status: SessionStatus, mode: ApprovalMode? = nil) -> SessionState {
        SessionState(status: status, queue: [], usage: Usage(inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0), approvalMode: mode)
    }

    static let shop = "/example/bike-shop", garden = "/example/garden-planner"
    static let projects = [("bike-shop", shop), ("garden-planner", garden)].map { name, path in
        // The bike shop has a coordinator (docs/spec/61), with a thread to review and one at work.
        ProjectInfo(id: name, path: path, name: name, addedAt: "2026-12-01T09:00:00Z", piConfig: false, approvalMode: .autoEdit, rules: [], trust: .trusted, needsTrust: false, lenses: [.build],
                    coordinator: name == "bike-shop" ? .init(ref: coordinator, askFirst: false) : nil)
    }
    private static let coordinator = ContainerRef(kind: .build, id: "b_coordinator")
    private static let gift = ContainerRef(kind: .build, id: "b_gift"), receipts = ContainerRef(kind: .build, id: "b_receipts")

    private static let checkout = ContainerRef(kind: .build, id: "b_checkout"), search = ContainerRef(kind: .build, id: "b_search")
    private static let beds = ContainerRef(kind: .build, id: "b_beds"), trip = ContainerRef(kind: .thread, id: "thr_trip")
    private static let bread = ContainerRef(kind: .thread, id: "thr_bread")
    private static let planner = ContainerRef(kind: .agent, id: "planner"), reader = ContainerRef(kind: .agent, id: "reader")

    static let command = "npm test -- --filter checkout"
    static let testOutput = "✓ adds a discount once\n✓ refuses an expired code\n✓ keeps the total above zero\n\n14 passed"

    var sessions: [SessionSummary] {
        func build(_ ref: ContainerRef, _ title: String, _ path: String, _ minutes: Double) -> SessionSummary {
            SessionSummary(ref: ref, title: title, createdAt: ago(minutes + 60), updatedAt: ago(minutes), cwd: path, projectPath: path, profile: .build)
        }
        func thread(_ ref: ContainerRef, _ title: String, _ state: SessionSummary.Side.State, _ minutes: Double, files: Int? = nil, line: String? = nil) -> SessionSummary {
            SessionSummary(ref: ref, title: title, createdAt: ago(minutes + 30), updatedAt: ago(minutes), cwd: "\(Self.shop)/.worktrees/\(ref.id)", projectPath: Self.shop,
                           worktree: WorktreeInfo(branch: "side/\(ref.id.dropFirst(2))", base: "main"), profile: .build,
                           side: .init(parent: .init(id: Self.coordinator.id, title: "Coordinator"), how: .coordinator, state: state, line: line, files: files, checked: files == nil ? nil : "Ran the checkout tests"))
        }
        func agent(_ ref: ContainerRef, _ title: String, _ place: AgentInfo.Location, _ about: String) -> SessionSummary {
            SessionSummary(ref: ref, title: title, createdAt: ago(9000), updatedAt: ago(40),
                           agent: AgentInfo(slug: ref.id, description: about, folder: "", location: place, model: "", contacts: []))
        }
        return [
            build(Self.checkout, "Discount codes at checkout", Self.shop, 4),
            build(Self.search, "Faster search results", Self.shop, 1),
            build(Self.beds, "Drag beds around the plan", Self.garden, 1500),
            build(Self.coordinator, "Coordinator", Self.shop, 20),
            thread(Self.gift, "Gift cards at checkout", .done, 25, files: 3),
            thread(Self.receipts, "Email receipts", .working, 2, line: "Running the tests"),
            SessionSummary(ref: Self.trip, title: "Three days in Lisbon", createdAt: ago(300), updatedAt: ago(200)),
            SessionSummary(location: .cloud, ref: Self.bread, title: "Why my bread is dense", createdAt: ago(2000), updatedAt: ago(1900)),
            agent(Self.planner, "Trip planner", .cloud, "Finds trains and places to stay"),
            agent(Self.reader, "Reading list", .local, "Sums up what you save"),
        ]
    }

    var live: [String: SessionStatus] { [Self.checkout.key: .waitingApproval, Self.search.key: .running, Self.planner.key: .waitingApproval] }

    var decisions: [Decision] {
        [
            Decision(id: "conversation:b_checkout:p:1", source: .init(kind: .conversation, ref: Self.checkout.id, title: "Discount codes at checkout", place: .mac), kind: .approval,
                     title: "Run a command?", line: Self.command, content: .init(type: .command, body: Self.command, where: "~/bike-shop"), hash: "h1",
                     answers: [DecisionAnswer(id: "deny", label: "Deny", role: .deny, note: .optional, phone: true), DecisionAnswer(id: "allow", label: "Allow", role: .allow, phone: true),
                               DecisionAnswer(id: "always", label: "Always allow npm test", role: .allow, phone: false)], at: ago(4)),
            Decision(id: "agent:planner:q:1", source: .init(kind: .agent, ref: Self.planner.id, title: "Trip planner", place: .cloud), kind: .question,
                     title: "Which hotel should I hold?", line: "Riverside · Old Town",
                     content: .init(type: .choices, body: "Both are free for your dates and can be cancelled until the day before."), hash: "h2",
                     answers: [DecisionAnswer(id: "option:0", label: "Riverside, 10 min from the station", role: .other, phone: true),
                               DecisionAnswer(id: "option:1", label: "Old Town, quieter", role: .other, phone: true),
                               DecisionAnswer(id: "reply", label: "Something Else", role: .other, note: .required, phone: true)], at: ago(2)),
        ]
    }

    var snapshots: [Snapshot] {
        func user(_ id: String, _ m: Double, _ text: String) -> TimelineItem { .user(UserItem(id: id, at: ago(m), text: text)) }
        func answer(_ id: String, _ m: Double, _ text: String, _ status: AssistantItem.Status = .done) -> TimelineItem { .assistant(AssistantItem(id: id, at: ago(m), parts: [.text(text)], status: status)) }
        func tool(_ id: String, _ name: String, _ args: [String: JSONValue], _ status: ToolStatus = .done, output: String? = nil, details: ToolDetails? = nil) -> ToolItem {
            ToolItem(id: id, at: ago(5), callId: id, tool: name, args: .object(args), status: status, output: output, details: details)
        }
        func todo(_ id: String, _ at: String, _ items: [(String, String)]) -> ToolItem {
            ToolItem(id: id, at: at, callId: id, tool: "todo", args: .object(["items": .array(items.map { .object(["text": .string($0.0), "status": .string($0.1)]) })]), status: .done)
        }
        let diff = "@@ -12,3 +12,6 @@ export function total(cart)\n   const sum = cart.items.reduce(add, 0);\n-  return sum;\n+  const code = cart.discount;\n+  if (!code || code.expired) return sum;\n+  return Math.max(0, sum - code.amount);\n }"
        return [
            Snapshot(ref: Self.checkout, items: [
                user("c1", 9, "Let people use a discount code at checkout, and make sure the tests pass."),
                .steps(StepsItem(id: "c2", at: ago(8), tools: [
                    tool("c2a", "read", ["path": .string(Self.shop + "/src/cart.ts")]), tool("c2b", "read", ["path": .string(Self.shop + "/src/checkout.ts")]),
                    tool("c2c", "edit", ["path": .string(Self.shop + "/src/cart.ts")], details: .diff(path: Self.shop + "/src/cart.ts", diff: diff)),
                ], thinking: "The total is worked out in one place, so the code belongs there.", thinkingMs: 6000)),
                answer("c3", 6, "Codes now come off the total in `cart.ts`:\n\n- An expired code is **ignored**\n- The total never goes below zero\n\nBefore I say it works, I'd like to run the checkout tests."),
                .steps(StepsItem(id: "c4", at: ago(4), tools: [tool("c4a", "bash", ["command": .string(Self.command)], .pendingApproval)])),
            ], state: Self.state(.waitingApproval, mode: .ask)),
            Snapshot(ref: Self.search, items: [
                user("s1", 6, "Search takes two seconds on the big catalogue. Find out why and fix it."),
                .steps(StepsItem(id: "s2", at: ago(5), tools: [tool("s2a", "read", ["path": .string(Self.shop + "/src/search.ts")]), tool("s2b", "bash", ["command": .string("npm run bench")], output: "search: 2,104 ms")])),
                answer("s3", 3, "Every keystroke reads the whole catalogue. An index brings it down a lot:\n\n| | Before | After |\n|---|---:|---:|\n| First search | 2,104 ms | 310 ms |\n| The next ones | 1,980 ms | 24 ms |\n\n```ts\nconst index = new Map<string, Product[]>();\n```\n\nI'm checking it against the full catalogue."),
                .steps(StepsItem(id: "s4", at: ago(1), tools: [tool("s4a", "bash", ["command": .string("npm run bench -- --full"), "description": .string("Timing the full catalogue")], .running)])),
            ], state: Self.state(.running, mode: .autoEdit)),
            // A finished turn with a plan: it folds into one line (its checklist, what it said along the way, its steps), and
            // the answer carries the files it changed.
            Snapshot(ref: Self.beds, items: [
                user("g1", 1512, "Let me drag a bed to another spot in the plan."),
                .steps(StepsItem(id: "g2", at: ago(1511), tools: [
                    todo("g2a", ago(1511), [("Find where beds are placed", "in_progress"), ("Make beds draggable", "pending"), ("Run the tests", "pending")]),
                    tool("g2b", "read", ["path": .string(Self.garden + "/src/Plan.swift")], output: "struct Plan { var beds: [Bed] }"),
                ], thinking: "Beds keep a position in the plan; dragging only has to change it and snap.", thinkingMs: 4000)),
                answer("g3", 1510, "Beds keep their spot in `Plan.swift`, so dragging only has to move it and snap to the grid."),
                .steps(StepsItem(id: "g4", at: ago(1509), tools: [
                    todo("g4a", ago(1509), [("Find where beds are placed", "done"), ("Make beds draggable", "in_progress"), ("Run the tests", "pending")]),
                    tool("g4b", "edit", ["path": .string(Self.garden + "/src/Plan.swift")], details: .diff(path: Self.garden + "/src/Plan.swift", diff: "@@ -4,2 +4,5 @@\n struct Plan {\n   var beds: [Bed]\n+  mutating func move(_ bed: Bed, to spot: Spot) {\n+    beds[bed.index].spot = spot.snapped\n+  }")),
                    tool("g4c", "write", ["path": .string(Self.garden + "/src/DragHandle.swift")], details: .diff(path: Self.garden + "/src/DragHandle.swift", diff: "@@ -0,0 +1,2 @@\n+struct DragHandle: View {\n+}")),
                ])),
                .tool(tool("g5", "bash", ["command": .string("swift test"), "background": .bool(true), "description": .string("Running the tests")],
                           output: "Started in the background as p1-tests: swift test\nIt already ended (exit 0).", details: .terminal(command: "swift test", exitCode: 0, process: "p1-tests", ended: .init(exitCode: 0)))),
                .steps(StepsItem(id: "g6", at: ago(1501), tools: [
                    todo("g6a", ago(1501), [("Find where beds are placed", "done"), ("Make beds draggable", "done"), ("Run the tests", "done")]),
                ])),
                answer("g7", 1500, "You can drag beds now. They snap to the grid, and **Undo** puts one back. The tests pass."),
            ], state: Self.state(.idle, mode: .autoEdit)),
            Snapshot(ref: Self.trip, items: [
                user("t1", 204, "Three days in Lisbon in March, mostly walking. Where should we stay?"),
                .steps(StepsItem(id: "t2", at: ago(203), tools: (1...3).map { tool("t2\($0)", "web_search", ["query": .string("lisbon walking")]) })),
                answer("t3", 200, "For walking, stay in **Baixa** or **Chiado**: flat streets to the river, and most sights within 20 minutes.\n\nMarch is mild, with some showers. Want a day-by-day plan?"),
            ], state: Self.state(.idle)),
            Snapshot(ref: Self.bread, items: [user("w1", 1901, "My bread comes out dense. What am I doing wrong?"), answer("w2", 1900, "Most often it's **under-proofed**. Press the dough with a finger:\n\n1. Springs back at once: wait longer\n2. Springs back slowly: bake it\n3. Stays down: it went too far")], state: Self.state(.idle)),
            Snapshot(ref: Self.planner, items: [
                user("p1", 30, "Find me somewhere to stay in Porto, 9 to 11 January."),
                .steps(StepsItem(id: "p2", at: ago(4), tools: [tool("p2a", "web_search", ["query": .string("porto hotels")]), tool("p2b", "web_fetch", ["url": .string("https://example.com/porto")])])),
                answer("p3", 2, "Two fit your dates and budget. Tell me which one to hold."),
            ], state: Self.state(.waitingApproval)),
            Snapshot(ref: Self.coordinator, items: [
                user("k1", 32, "Add gift cards at checkout, and email a receipt after each order."),
                answer("k2", 31, "Two threads: **Gift cards at checkout** and **Email receipts**. I'll tell you when each is ready to review."),
                answer("k3", 20, "Gift cards are ready: three files changed, and the checkout tests pass. Review and merge it on your Mac."),
            ], state: Self.state(.idle, mode: .autoEdit)),
            Snapshot(ref: Self.reader, items: [answer("r1", 40, "Three articles this week. The one on **city trees** is worth your ten minutes.")], state: Self.state(.idle)),
        ]
    }

    static let reply = "This is the example, so nothing really runs. With your own cloud connected, the answer arrives here **as it's written**, just like on your Mac."
    static let afterAllow = "All 14 checkout tests pass. Discount codes are ready:\n\n- Added to `cart.ts`, with the expiry check\n- Three new tests"
    static let afterDeny = "I didn't run it. The change is in `cart.ts`, but it's **not tested** yet."
    static func chosen(_ label: String) -> String { "Got it: **\(label)**. I'll hold it and send you the details." }
}

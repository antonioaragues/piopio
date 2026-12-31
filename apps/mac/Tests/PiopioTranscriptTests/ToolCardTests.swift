import AppKit
import Testing
@testable import PiopioKit
@testable import PiopioTranscript

@Test func parsesUnifiedPatchesIntoDiffRows() {
    let patch = "--- a.ts\n+++ a.ts\n@@ -1,3 +1,3 @@\n keep\n-old\n+new\n+added\n\\ No newline at end of file"
    let parsed = DiffLine.parse(patch)
    #expect(parsed.added == 2)
    #expect(parsed.removed == 1)
    #expect(parsed.lines.map(\.kind) == [.hunk, .context, .removed, .added, .added])
    #expect(parsed.lines[1].text == "keep")
}

@Test func toolCardsFollowTheirDetails() {
    let edit = ToolItem(id: "t1", at: "", callId: "c1", tool: "edit", args: .object(["path": .string("a.ts")]), status: .done,
                        details: .decoded(.object(["type": .string("diff"), "path": .string("a.ts"), "diff": .string("@@ -1 +1 @@\n-old\n+new")])))
    let editCard = ItemRenderer.toolCard(edit)
    #expect(editCard.title == "Edited")
    #expect(editCard.detail == "a.ts")
    #expect(editCard.expanded)
    #expect(editCard.added == 1 && editCard.removed == 1)

    let bash = ToolItem(id: "t2", at: "", callId: "c2", tool: "bash", args: .object(["command": .string("npm test\necho done")]), status: .error, output: "boom",
                        details: .decoded(.object(["type": .string("terminal"), "command": .string("npm test"), "exitCode": .number(2)])), durationMs: 1500)
    let bashCard = ItemRenderer.toolCard(bash)
    #expect(bashCard.title == "Command failed")
    #expect(bashCard.detail.isEmpty)
    #expect(bashCard.body == "$ npm test\necho done\n\nboom")
    #expect(bashCard.trailing == "exit 2 · 2s")
    #expect(bashCard.failed)
    #expect(!bashCard.expanded)

    let read = ToolItem(id: "t3", at: "", callId: "c3", tool: "read", args: .object(["path": .string("x.swift"), "offset": .number(10), "limit": .number(5)]), status: .running)
    #expect(ItemRenderer.toolTitle(read) == ("Reading", "x.swift:10–14"))
}

@Test func commandsDropTheProjectsOwnCd() {
    #expect(ItemRenderer.displayCommand("cd /Users/me/app && npm test", root: "/Users/me/app") == ("npm test", nil))
    #expect(ItemRenderer.displayCommand("cd \"/Users/me/app\"; ls", root: "/Users/me/app") == ("ls", nil))
    #expect(ItemRenderer.displayCommand("cd /tmp/other && make", root: "/Users/me/app") == ("make", "other"))
    #expect(ItemRenderer.displayCommand("npm test", root: "/Users/me/app") == ("npm test", nil))

    let bash = ToolItem(id: "t", at: "", callId: "c", tool: "bash", args: .object(["command": .string("cd /Users/me/app && python3 -c 'print(1)'")]), status: .done, output: "1",
                        details: .decoded(.object(["type": .string("terminal"), "command": .string("x"), "exitCode": .number(0)])), durationMs: 400)
    let card = ItemRenderer.toolCard(bash, root: "/Users/me/app")
    #expect(card.title == "Ran a command")
    #expect(card.detail.isEmpty)
    #expect(card.body.hasPrefix("$ cd /Users/me/app && python3"))
    #expect(card.glyph == "apple.terminal")
}

@Test func commandLabelsKeepTheExactCommandInDetailsAndApprovals() {
    let command = "cd /p && python3 -c 'print(1)'\necho done"
    var item = ToolItem(id: "t", at: "", callId: "c", tool: "bash", args: .object([
        "command": .string(command), "description": .string("  Revisando\n el proyecto  ")
    ]), status: .running, details: .decoded(.object(["type": .string("terminal"), "command": .string(command)])))
    let card = ItemRenderer.toolCard(item)
    #expect(card.title == "Revisando el proyecto")
    #expect(card.detail.isEmpty)
    #expect(card.body == "$ " + command)
    #expect(card.action?.1 == .copyText(command))
    #expect(ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [item])).title == "Revisando el proyecto…")
    item.status = .pendingApproval
    #expect(ItemRenderer.toolCard(item).detail == command)
    #expect(ItemRenderer.toolCard(item).waiting)
    item.status = .interrupted
    #expect(ItemRenderer.toolCard(item).trailing == "stopped")
    item.args = .object(["command": .string(command), "description": .string(" \n ")])
    #expect(ItemRenderer.toolCard(item).title == "Command stopped")
}

@Test func scriptLabelsDoNotReplaceOrLeakExecutableSource() {
    let code = "// @options: {\"timeout_ms\": 60000}\n// Task: Consultando el roadmap\nawait tools.read({path: '/p/a'})"
    var item = ToolItem(id: "t", at: "", callId: "c", tool: "codemode", args: .object(["code": .string(code)]), status: .done, output: "Read 3 items")
    let card = ItemRenderer.toolCard(item)
    #expect(card.title == "Consultando el roadmap")
    #expect(card.detail.isEmpty)
    #expect(card.body == code + "\n\nRead 3 items")
    #expect(!card.expanded)
    // Historical scripts have no label. A comment after executable code isn't activity metadata.
    item.args = .object(["code": .string("text('done')\n// Task: Not a label")])
    #expect(ItemRenderer.toolCard(item).title == "Ran a script")
    #expect(ItemRenderer.toolCard(item).detail.isEmpty)
    #expect(ItemRenderer.toolCard(item).body.contains("text('done')"))
}

@Test func externalToolsHaveReadableNamesAndInspectableArguments() {
    let item = ToolItem(id: "t", at: "", callId: "c", tool: "mcp__Claude_Docs__read_document", args: .object(["id": .string("doc-42")]), status: .done, output: "Document contents")
    let card = ItemRenderer.toolCard(item)
    #expect(card.title == "Read document")
    #expect(card.detail == "Claude Docs")
    #expect(card.body.contains("mcp__Claude_Docs__read_document"))
    #expect(card.body.contains("doc-42"))
    #expect(card.body.hasSuffix("Document contents"))
    #expect(!card.expanded)
    let unknown = ToolItem(id: "t2", at: "", callId: "c2", tool: "lookupWorkspace", args: .object(["name": .string("piopio")]), status: .running)
    #expect(ItemRenderer.toolCard(unknown).title == "Lookup Workspace")
    #expect(ItemRenderer.toolCard(unknown).body.contains("lookupWorkspace"))
    #expect(ItemRenderer.toolCard(unknown).body.contains("piopio"))
}

@Test func theActivityLineFollowsTheOrderThingsHappened() {
    let ran = ToolItem(id: "a", at: "", callId: "a", tool: "bash", args: .object(["command": .string("ls")]), status: .error)
    let read = ToolItem(id: "b", at: "", callId: "b", tool: "read", args: .object(["path": .string("/p/notes.md")]), status: .done)
    let steps = StepsItem(id: "s", at: "", tools: [ran, read], thinking: "Hmm", thinkingMs: 4000)
    let parts = ItemRenderer.activityParts(steps, root: "/p")
    #expect(parts.map(\.text) == ["Thought for 4s", "ran a command (it failed)", "read"])
    #expect(parts[2].chip == "notes.md")
}

@Test func theActivityLineCountsOnlyWhatLoaded() {
    let page = { (id: String, status: ToolStatus) in
        ToolItem(id: id, at: "", callId: id, tool: "web_fetch", args: .object(["url": .string("https://\(id).example")]), status: status)
    }
    let missing = ToolItem(id: "r", at: "", callId: "r", tool: "read", args: .object(["path": .string("/p/gone.md")]), status: .error)
    let steps = StepsItem(id: "s", at: "", tools: [page("a", .error), page("b", .error), page("c", .done), missing])
    #expect(ItemRenderer.activityParts(steps, root: "/p").map(\.text) == ["Read 1 page", "3 steps failed"])
}

@Test func screenshotsAStepReadShowOnItsActivityLine() throws {
    let json = #"{"kind":"steps","id":"s","at":"","tools":[{"id":"t","at":"","callId":"c","tool":"read","args":{"path":"/tmp/probe.png"},"status":"done","images":[{"name":"probe.png","kind":"image","mimeType":"image/png","stored":"tools/c-1.png"}]}]}"#
    guard case .steps(let steps) = try JSONDecoder().decode(TimelineItem.self, from: Data(json.utf8)) else { Issue.record("not steps"); return }
    let folder = URL(fileURLWithPath: "/home/attachments/ses_1")
    let card = ItemRenderer.stepsCard(steps, attachments: folder)
    #expect(card.images == [CardImage(url: folder.appending(path: "tools/c-1.png"), stored: "tools/c-1.png", name: "probe.png")])
    // The line grows to fit the thumbnails; without the folder there are none.
    #expect(card.height(width: 600) == DisclosureCard.imageLineHeight)
    #expect(ItemRenderer.stepsCard(steps).images.isEmpty)
}

@Test func handedOverFilesOpenAndMissingOnesSaySo() {
    let item = ToolItem(id: "t9", at: "", callId: "c9", tool: "present_files", args: .object(["files": .array([.object(["path": .string("out/report.pdf")])])]), status: .done,
                        details: .decoded(.object(["type": .string("files"), "files": .array([
                            .object(["path": .string("/p/out/report.pdf"), "name": .string("report.pdf"), "description": .string("The weekly report"), "size": .number(2048)]),
                            .object(["path": .string("/p/gone.csv"), "name": .string("gone.csv"), "missing": .bool(true)]),
                        ])])))
    guard case .files(let files, _)? = item.details else { Issue.record("no files"); return }
    #expect(files.map(\.name) == ["report.pdf", "gone.csv"])
    let card = ItemRenderer.fileCard(files[0], root: "/p")
    #expect(card.title == "report.pdf")
    #expect(card.detail == "The weekly report")
    #expect(card.action?.1 == .openFile(path: "/p/out/report.pdf", line: nil))
    let missing = ItemRenderer.fileCard(files[1], root: "/p")
    #expect(missing.failed && missing.trailing == "not found" && missing.action == nil)
    #expect(ItemRenderer.toolTitle(item) == ("Files for you", "report.pdf"))
    let claude = ToolItem(id: "t10", at: "", callId: "c10", tool: "task", args: .object(["description": .string("Fix tests"), "agent": .string("claude")]), status: .running)
    #expect(ItemRenderer.toolTitle(claude) == ("Claude Code working", "Fix tests"))
}

@Test func aCommandAutoReviewRanSaysSoAndWhy() {
    let item = ToolItem(id: "t11", at: "", callId: "c11", tool: "bash", args: .object(["command": .string("pnpm test")]), status: .done, output: "ok",
                        details: .decoded(.object(["type": .string("terminal"), "command": .string("pnpm test"), "exitCode": .number(0)])), review: "Runs the project's tests.")
    let card = ItemRenderer.toolCard(item)
    #expect(card.trailing.contains("auto-reviewed"))
    #expect(card.body.hasPrefix("# Auto review ran this without asking: Runs the project's tests.\n$ pnpm test"))
    var plain = item
    plain.review = nil
    #expect(!ItemRenderer.toolCard(plain).trailing.contains("auto-reviewed"))
}

@Test func codeSpanPathsWithALineOpenAtThatLine() {
    #expect(ItemRenderer.splitLine("src/app.ts:42") == ("src/app.ts", 42))
    #expect(ItemRenderer.splitLine("src/app.ts:42:5") == ("src/app.ts", 42))
    #expect(ItemRenderer.splitLine("src/app.ts") == ("src/app.ts", nil))
    #expect(ItemRenderer.splitLine("localhost:8080:x") == ("localhost:8080:x", nil))
    #expect(ItemRenderer.splitLine("a:b") == ("a:b", nil))
    #expect(ItemRenderer.splitLine(":12") == (":12", nil))
}

/// An older conversation's board updates and routines are events, not your messages (docs/spec/20 §4).
@Test @MainActor func boardUpdatesAreEventRowsNotBubbles() {
    let renderer = ItemRenderer()
    // A done task shows in the plan block, not as a line (docs/spec/21 AD9).
    let done = renderer.render(.user(UserItem(id: "u1", at: "", text: "[Board] T1 “Signup form” is done. Merged into work/shop-ab12.\n\nReport:\n> Added the form.")))
    #expect(done.length == 0)
    // Sent back: notable, a row with what was said.
    let back = renderer.render(.user(UserItem(id: "u3", at: "", text: "[Board] T1 “Signup form” went back to its Builder (QA, round 2).\n\nNotes:\n> The button is cut off.")))
    var cards: [DisclosureCard] = []
    var styles: [String] = []
    back.enumerateAttributes(in: NSRange(location: 0, length: back.length)) { attrs, _, _ in
        if let a = attrs[.attachment] as? DisclosureAttachment { cards.append(a.card) }
        if let s = attrs[.piopioCard] as? String { styles.append(s) }
    }
    #expect(cards.map(\.title) == ["Board · T1 “Signup form” went back to its Builder (QA, round 2)."])
    #expect(!styles.contains(CardStyle.user.rawValue))
    if case .text(let body) = cards.first?.content { #expect(body.contains("The button is cut off.")) } else { Issue.record("no notes") }
    // You chose to work in parallel (docs/spec/26 CL9): one quiet line.
    let parallel = renderer.render(.user(UserItem(id: "u4", at: "", text: "[Board] The user chose to work in parallel. Plan what they asked above.")))
    #expect(parallel.string.contains("Working in parallel · Piopio puts the parts on the board"))

    let routine = renderer.render(.user(UserItem(id: "u2", at: "", text: "[Routine] Every Monday at 09:00: Write the brief")))
    #expect(routine.string.contains("Routine · Every Monday at 09:00: Write the brief"))
    #expect(!routine.string.contains("[Routine]"))
}

/// A side conversation's report (docs/spec/24 §5): "Message from <title> · finished", the answer under it; two at once
/// are two rows.
@Test @MainActor func sideNotesAreMessageRows() {
    let one = ItemRenderer.sideNotes("[Side] “About page” (ses_1) finished. Its work is on side/about-1, not in this checkout until the user merges it.\n\n> Added about.html.\n> Checked it.")
    #expect(one.count == 1)
    #expect(one[0].title == "Message from About page · finished")
    #expect(one[0].body.contains("Added about.html.\nChecked it."))
    let two = ItemRenderer.sideNotes("[Side] “A” (ses_1) finished.\n\n> a\n\n[Task] “B” (ses_2) was stopped.")
    #expect(two.map(\.title) == ["Message from A · finished", "Result from B · was stopped"])
    #expect(two[0].body == "a")
    let rendered = ItemRenderer().render(.user(UserItem(id: "u1", at: "", text: "[Side] “A” (ses_1) finished.\n\n> a")))
    #expect(!rendered.string.contains("[Side]"))
}

/// Piopio's offer of a side conversation (docs/spec/24 §1): the task, its brief, New conversation and Do it here.
@Test @MainActor func sideOfferIsACardWithTwoChoices() {
    let offer = ToolItem(id: "t1", at: "", callId: "c9", tool: "side_offer", args: .object(["title": .string("Centered start page"), "brief": .string("Bring back the centered start page for + and New project")]), status: .done, output: "Offered.")
    let card = sideOfferModel(ItemRenderer().render(.tool(offer)))
    guard case .offer(let callId, let title, let brief, let project)? = card?.content else { Issue.record("no offer card"); return }
    #expect(callId == "c9" && title == "Centered start page" && brief.hasPrefix("Bring back the centered start page") && project == nil)
    // Room for the eyebrow, a title, two lines of brief and the footer, however long the brief is.
    let long = SideOfferModel(.offer(callId: "c", title: "T", brief: String(repeating: "word ", count: 200), project: nil))
    #expect(long.height(width: 560) == SideOfferModel(.offer(callId: "c", title: "T", brief: String(repeating: "word ", count: 400), project: nil)).height(width: 560))
    #expect(long.height(width: 560) > SideOfferModel(.offer(callId: "c", title: "T", brief: "", project: nil)).height(width: 560))
    let proposed = ToolItem(id: "t2", at: "", callId: "c10", tool: "side_propose", args: .object(["title": .string("Fix the team page"), "why": .string("Same bug")]), status: .done, output: "Proposed.")
    // A proposal is a card with Start while it's open, a grey line once it's dismissed or expired.
    var open = ItemRenderer()
    open.openProposals = ["c10": .distantFuture]
    #expect(open.render(.tool(proposed)).string.contains("Fix the team page"))
    #expect(open.render(.tool(proposed)).string.contains("Start"))
    #expect(ItemRenderer().render(.tool(proposed)).string.contains("Proposed a side conversation · Fix the team page · closed"))
}

/// The Watchdog's word on a board helper (docs/spec/17 §4) is notable: a row in the conversation that made the task.
@Test @MainActor func watchdogBoardNotesAreRows() {
    #expect(ItemRenderer.notable("T2 “Signup form” looks stuck: nothing new for 10 minutes while running `npm test`."))
    #expect(ItemRenderer.notable("T2 “Signup form” is repeating itself: the same command failed 3 times in this turn."))
    #expect(!ItemRenderer.notable("T2 “Signup form” is done."))
}

/// The side-offer card in a rendered item, if it has one.
func sideOfferModel(_ text: NSAttributedString) -> SideOfferModel? {
    var found: SideOfferModel?
    text.enumerateAttribute(.attachment, in: NSRange(location: 0, length: text.length)) { value, _, stop in
        if let a = value as? SideOfferAttachment { found = a.model; stop.pointee = true }
    }
    return found
}

@Test func anActivityWhoseOnlyStepIsACommandOpensToItsOutput() {
    let bash = ToolItem(id: "t", at: "", callId: "c", tool: "bash", args: .object(["command": .string("swift test"), "description": .string("Running the tests")]),
                        status: .running, details: .decoded(.object(["type": .string("terminal"), "command": .string("swift test")])))
    let line = ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [bash]))
    #expect(line.title == "Running the tests…")
    #expect(line.soleCommand?.body == "$ swift test")
    line.expanded = true
    #expect(line.height(width: 600) == line.lineHeight + 4 + line.soleCommand!.bodyHeight(width: 600))
    // With a thought or a second step it's the log, as before.
    #expect(ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [bash], thinking: "Hmm")).soleCommand == nil)
    #expect(ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [bash, bash])).soleCommand == nil)
}

@Test func aThoughtOnItsOwnIsAsTallAsItsText() {
    let thought = DisclosureCard(kind: .thinking, title: "Thought", body: "One short line.")
    thought.expanded = true
    let trailing = DisclosureCard(kind: .thinking, title: "Thought", body: "One short line.\n\n\n")
    trailing.expanded = true
    #expect(thought.height(width: 600) == trailing.height(width: 600))
    #expect(thought.height(width: 600) < DisclosureCard.lineHeight + 30)
}

@Test func pastConversationsShowWhatWasFoundAndWhatStayedOnThisMac() {
    // docs/spec/14 M4: a search lists what it found and how many it held back; a read opens its conversation.
    let search = ToolItem(id: "t11", at: "", callId: "c11", tool: "search_conversations", args: .object(["query": .string("sink")]), status: .done,
                          details: .decoded(.object(["type": .string("conversations"), "conversations": .array([
                              .object(["id": .string("ses_a"), "title": .string("Kitchen plan"), "kind": .string("thread")]),
                              .object(["id": .string("ses_b"), "title": .string("Fix the tap"), "kind": .string("build")]),
                          ]), "withheld": .number(1)])))
    guard case .conversations(let found, let withheld)? = search.details else { Issue.record("no conversations"); return }
    #expect(found.map(\.id) == ["ses_a", "ses_b"] && withheld == 1)
    let card = ItemRenderer.toolCard(search)
    #expect(card.trailing == "2 found · 1 kept on this Mac")
    #expect(card.action == nil)
    let read = ToolItem(id: "t12", at: "", callId: "c12", tool: "read_conversation", args: .object(["id": .string("ses_a")]), status: .done,
                        details: .decoded(.object(["type": .string("conversations"), "conversations": .array([.object(["id": .string("ses_a"), "title": .string("Kitchen plan"), "kind": .string("thread")])])])))
    let opened = ItemRenderer.toolCard(read)
    #expect(opened.detail == "Kitchen plan")
    #expect(opened.action?.1 == .openConversation("ses_a"))
    #expect(TranscriptAction(url: TranscriptAction.openConversation("ses_a").url) == .openConversation("ses_a"))
}

@Test func aLearnCardGroupsRulesBySectionAndFoldsOnceAnswered() {
    // docs/spec/14 M5: the card while it waits; one line once saved.
    let t = ToolItem(id: "t13", at: "", callId: "c13", tool: "propose_learnings", args: .object([:]), status: .done,
                     details: .decoded(.object(["type": .string("learn"), "file": .string("AGENTS.md"), "items": .array([
                         .object(["to": .string("project"), "text": .string("Use pnpm test:unit."), "section": .string("Testing"), "why": .string("you corrected it")]),
                         .object(["to": .string("project"), "text": .string("Never edit build/."), "section": .string("testing")]),
                         .object(["to": .string("about_me"), "text": .string("Writes commits in English.")]),
                     ])])))
    guard case .learn(let file, let items)? = t.details else { Issue.record("no learn"); return }
    #expect(file == "AGENTS.md" && items.count == 3)
    let sections = LearnCardModel.sections(items)
    #expect(sections.map(\.0) == ["Testing"] && sections[0].1.count == 2)
    #expect(LearnCardModel(.card(callId: "c13", file: file, items: items)).height(width: 560) > LearnCardModel.rowHeight * 3)
}

@Test func aMadeImageSaysItsModelAndPrice() {
    // docs/spec/44 IG9: the price OpenRouter charged, or that it wasn't reported (never $0).
    #expect(ItemRenderer.imageLine(ToolDetails.Image(model: "Nano Banana 2", costUsd: 0.039)) == "Nano Banana 2 · $0.04")
    #expect(ItemRenderer.imageLine(ToolDetails.Image(model: "FLUX.2 Pro", costUsd: nil)) == "FLUX.2 Pro · price not reported")
    #expect(ItemRenderer.imageLine(ToolDetails.Image(model: "Tiny", costUsd: 0.002)) == "Tiny · under $0.01")
    let made = TimelineItem.tool(ToolItem(id: "t1", at: "", callId: "c1", tool: "make_image", args: .object(["prompt": .string("The sea")]), status: .done,
                                          details: .files(files: [PresentedFile(path: "/p/images/sea.png", name: "sea.png")], image: ToolDetails.Image(model: "Nano Banana 2", costUsd: 0.04))))
    #expect(ItemRenderer().render(made).string.contains("Nano Banana 2 · $0.04"))
}


/// A PNG of this size in a temporary folder.
private func pngFile(width: Int, height: Int) -> String {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let path = (NSTemporaryDirectory() as NSString).appendingPathComponent("made-\(UUID().uuidString).png")
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
    return path
}

@Test func madeImagesAreDrawnAsPicturesAtTheirShape() {
    // docs/spec/44 §4: one picture large at its own shape; two to four in a grid; a gone file falls back to the file card.
    let wide = pngFile(width: 1376, height: 768)
    let one = MadeImagesModel(files: [PresentedFile(path: wide, name: "sea.png")], image: nil)!
    #expect(one.width(for: 800) == 560)
    // The picture at its shape, and the row under it (model, price, buttons).
    #expect(one.height(for: 800) == 313 + MadeImagesModel.footer)
    let tall = MadeImagesModel(files: [PresentedFile(path: pngFile(width: 768, height: 1376), name: "tall.png")], image: nil)!
    #expect(tall.picturesHeight(for: 800) <= MadeImagesModel.maxHeight + 1)
    let grid = MadeImagesModel(files: [PresentedFile(path: wide, name: "a.png"), PresentedFile(path: wide, name: "b.png"), PresentedFile(path: wide, name: "c.png")], image: nil)!
    #expect(grid.height(for: 800) == 2 * 154 + MadeImagesModel.gap + MadeImagesModel.footer)
    #expect(MadeImagesModel(files: [PresentedFile(path: "/nowhere/gone.png", name: "gone.png")], image: nil) == nil)
    // While it works (design A): the space at the shape asked for, so nothing jumps when the picture arrives.
    let making = MadeImagesModel(making: "16:9", count: 1, since: nil)
    #expect(making.height(for: 800) == 315)
    #expect(MadeImagesModel(making: nil, count: 2, since: nil).height(for: 800) == 520)
    #expect(MakingImagePlaceholder.elapsed(from: Date(timeIntervalSince1970: 0), to: Date(timeIntervalSince1970: 72)) == "1:12")
    #expect(MadeImagesModel.line(ToolDetails.Image(model: "Nano Banana 2", costUsd: 0.07)) == "Nano Banana 2 · $0.07")

    let made = TimelineItem.tool(ToolItem(id: "t1", at: "", callId: "c1", tool: "make_image", args: .object(["prompt": .string("The sea")]), status: .done,
                                          details: .files(files: [PresentedFile(path: wide, name: "sea.png")], image: ToolDetails.Image(model: "Nano Banana 2", costUsd: 0.07))))
    let drawn = ItemRenderer().render(made)
    var pictures = 0, fileCards = 0
    drawn.enumerateAttribute(.attachment, in: NSRange(location: 0, length: drawn.length)) { value, _, _ in
        if value is MadeImagesAttachment { pictures += 1 }
        if value is FileCardAttachment { fileCards += 1 }
    }
    #expect(pictures == 1 && fileCards == 0)
    // The price is in the card's own row now, not a line above it.
    #expect(!drawn.string.contains("Nano Banana 2 · $0.07"))
    let running = TimelineItem.tool(ToolItem(id: "t2", at: "2026-12-01T10:00:00Z", callId: "c2", tool: "make_image", args: .object(["prompt": .string("The sea"), "aspect": .string("16:9")]), status: .running))
    var placeholders = 0
    let shown = ItemRenderer().render(running)
    shown.enumerateAttribute(.attachment, in: NSRange(location: 0, length: shown.length)) { value, _, _ in
        if let a = value as? MadeImagesAttachment, case .making = a.model.content { placeholders += 1 }
    }
    #expect(placeholders == 1)
}

@Test func aChangedPictureKnowsItsOriginal() {
    // docs/spec/44, design 3a: the row names the original (and opens it); the placeholder shows what it changes.
    let before = pngFile(width: 1376, height: 768)
    let after = pngFile(width: 1376, height: 768)
    let changed = MadeImagesModel(files: [PresentedFile(path: after, name: "after.png")], image: ToolDetails.Image(model: "Nano Banana 2", costUsd: 0.07, from: [before]))!
    #expect(changed.original?.path == before)
    #expect(MadeImagesModel(files: [PresentedFile(path: after, name: "after.png")], image: ToolDetails.Image(model: "Nano Banana 2", costUsd: 0.07, from: ["/nowhere/gone.png"]))!.original == nil)
    let folder = (before as NSString).deletingLastPathComponent
    #expect(ItemRenderer.picturePath((before as NSString).lastPathComponent, root: folder)?.path == before)
    #expect(ItemRenderer.picturePath(before, root: nil)?.path == before)
    #expect(ItemRenderer.picturePath("nope-\(UUID().uuidString).png", root: folder) == nil)
    let running = TimelineItem.tool(ToolItem(id: "t3", at: "2026-12-01T10:00:00Z", callId: "c3", tool: "make_image", args: .object(["prompt": .string("Darker sky"), "from": .array([.string(before)])]), status: .running))
    var from: URL?
    let shown = ItemRenderer().render(running)
    shown.enumerateAttribute(.attachment, in: NSRange(location: 0, length: shown.length)) { value, _, _ in
        if let a = value as? MadeImagesAttachment, case .making(_, _, _, let f) = a.model.content { from = f }
    }
    #expect(from?.path == before)
}

/// Computer use in the transcript (docs/spec/23 §5, design option A): the card says which app it's using and how far
/// it got; each step is a sentence; done, it folds to "Used Sketch (3 steps)".
@Test func computerUseReadsAsTheAppItsUsing() {
    func step(_ id: String, _ tool: String, _ args: [String: JSONValue], _ status: ToolStatus = .done) -> ToolItem {
        ToolItem(id: id, at: "", callId: id, tool: tool, args: .object(args.merging(["app": .string("Sketch")]) { a, _ in a }), status: status)
    }
    let see = step("a", "computer_see", [:])
    let set = step("b", "computer_set", ["ref": .string("t7"), "value": .string("Header / Dark")])
    let menu = step("c", "computer_menu", ["path": .array([.string("File"), .string("Export")])], .running)
    #expect(ItemRenderer.toolTitle(see) == ("Looked at", "Sketch"))
    #expect(ItemRenderer.toolTitle(set) == ("Set", "t7 to “Header / Dark”"))
    #expect(ItemRenderer.toolTitle(menu) == ("Choosing", "File › Export"))

    let working = ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [see, set, menu]))
    #expect(working.title == "Using Sketch · 3 steps…")
    #expect(working.working)
    let looking = ItemRenderer.stepsCard(StepsItem(id: "s2", at: "", tools: [step("d", "computer_see", [:], .running)]))
    #expect(looking.title == "Looking at Sketch…")

    var doneMenu = menu
    doneMenu.status = .done
    let done = ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [see, set, doneMenu]))
    #expect(done.title == "Used Sketch (3 steps)")
    let onlyLooked = ItemRenderer.stepsCard(StepsItem(id: "s3", at: "", tools: [see]))
    #expect(onlyLooked.title == "Looked at Sketch")
}

/// A ref from before Piopio restarted isn't a failure: the window was read again (the user's report, 2026-12-12).
@Test func oldRefsReadAsALookNotAFailure() {
    let t = ToolItem(id: "a", at: "", callId: "a", tool: "computer_select", args: .object(["app": .string("Notes"), "ref": .string("t1")]), status: .error, output: ComputerUseText.freshLook + " Here is Notas now…")
    #expect(ItemRenderer.toolTitle(t) == ("Looked again at", "Notes"))
    #expect(!ItemRenderer.toolCard(t).failed)
    #expect(!ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [t])).failed)
}

/// The iOS Simulator (roadmap PAR9): each step says what it did to the simulator, with the phone's glyph.
@Test func simulatorStepsReadAsSentences() {
    func step(_ tool: String, _ args: [String: JSONValue], _ status: ToolStatus = .done) -> ToolItem {
        ToolItem(id: tool, at: "", callId: tool, tool: tool, args: .object(args), status: status)
    }
    #expect(ItemRenderer.toolTitle(step("simulator_build", ["scheme": .string("Birds")], .running)) == ("Building for the simulator", "Birds"))
    #expect(ItemRenderer.toolTitle(step("simulator_build", ["scheme": .string("Birds")], .error)) == ("Build failed", "Birds"))
    #expect(ItemRenderer.toolTitle(step("simulator_run", ["app": .string("/tmp/dd/Build/Products/Debug-iphonesimulator/Birds.app")])) == ("Ran in the simulator", "Birds.app"))
    #expect(ItemRenderer.toolTitle(step("simulator_screenshot", [:])) == ("Looked at the simulator", ""))
    #expect(ItemRenderer.glyph("simulator_screenshot") == "iphone")
    #expect(ItemRenderer.glyph("simulator_build") == "hammer")
}

/// Using the app in the simulator (docs/design/simulator-panel round 2, 3B): each touch and key says what it did, and
/// the folded line says the simulator was used, on which device and in how many steps.
@Test func simulatorTouchesReadAsSentencesAndFold() {
    func step(_ tool: String, _ args: [String: JSONValue], output: String? = nil, _ status: ToolStatus = .done) -> ToolItem {
        ToolItem(id: tool + (output ?? ""), at: "", callId: tool, tool: tool, args: .object(args), status: status, output: output)
    }
    #expect(ItemRenderer.toolTitle(step("simulator_tap", ["x": .number(322), "y": .number(350)])) == ("Tapped", "322, 350"))
    #expect(ItemRenderer.toolTitle(step("simulator_tap", ["x": .number(1), "y": .number(1)], .running)) == ("Tapping", "1, 1"))
    #expect(ItemRenderer.toolTitle(step("simulator_swipe", ["from_x": .number(300), "from_y": .number(1000), "to_x": .number(300), "to_y": .number(200)])) == ("Swiped", "300, 1000 → 300, 200"))
    #expect(ItemRenderer.toolTitle(step("simulator_type", ["text": .string("Ana Ñu")])) == ("Typed", "“Ana Ñu”"))
    #expect(ItemRenderer.toolTitle(step("simulator_press", ["key": .string("home")], .error)) == ("Couldn't press", "home"))
    #expect(ItemRenderer.toolTitle(step("simulator_rotate", ["orientation": .string("landscape_right")])) == ("Turned", "landscape right"))
    let used = ToolWords.activitySummary([
        step("simulator_build", ["scheme": .string("Birds")]),
        step("simulator_run", [:], output: "dev.piopio.sample.Birds is running on iPhone 18 Pro."),
        step("simulator_tap", ["x": .number(1), "y": .number(1)], output: "Tapped at 1, 1 on iPhone 18 Pro."),
        step("simulator_tap", ["x": .number(2), "y": .number(2)], output: "Tapped at 2, 2 on iPhone 18 Pro."),
    ])
    #expect(used == ["built the app", "used the simulator · iPhone 18 Pro (3 steps)"])
    #expect(ToolWords.activitySummary([step("simulator_screenshot", [:], output: "iPhone 18 Pro's screen.")]) == ["looked at the simulator"])
}

/// A tap says the words under it when the engine read some; the same touch again and again is one step.
@Test func simulatorTapsNameWhatTheyHitAndRepeatsFold() {
    func tap(_ id: String, _ x: Double, output: String, ms: Double = 1000) -> ToolItem {
        ToolItem(id: id, at: "", callId: id, tool: "simulator_tap", args: .object(["x": .number(x), "y": .number(350)]), status: .done, output: output, durationMs: ms)
    }
    let named = tap("a", 322, output: "Tapped “Add a bird” at 322, 350 on iPhone 18 Pro.")
    #expect(ItemRenderer.toolTitle(named) == ("Tapped", "“Add a bird”"))
    let runs = ToolWords.groupRepeats([.tool(named), .tool(tap("b", 322, output: "Tapped “Add a bird” at 322, 350 on iPhone 18 Pro.")), .tool(tap("c", 322, output: "x")), .tool(tap("d", 10, output: "Tapped at 10, 350 on iPhone 18 Pro."))])
    #expect(runs.map(\.times) == [3, 1])
    #expect(runs[0].ms == 3000)
    let card = ItemRenderer.stepsCard(StepsItem(id: "s", at: "", tools: [named, tap("b", 322, output: "Tapped “Add a bird” at 322, 350 on iPhone 18 Pro."), tap("d", 10, output: "Tapped at 10, 350 on iPhone 18 Pro.")]))
    guard case .cards(let steps) = card.content else { Issue.record("no steps"); return }
    #expect(steps.map(\.detail) == ["“Add a bird” · 2 times", "10, 350"])
    #expect(steps[0].trailing == "2s")
}

/// A simulator step's picture gets a ring where the tap landed, as fractions of the picture it returned.
@Test func aSimulatorTapsPictureIsMarkedWhereItTouched() throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: "piopio-tap-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 644, pixelsHigh: 1400, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    try rep.representation(using: .png, properties: [:])!.write(to: dir.appending(path: "s1.png"))
    let tap = ToolItem(id: "t", at: "", callId: "t", tool: "simulator_tap", args: .object(["x": .number(322), "y": .number(350)]), status: .done, images: [AttachmentInfo(name: "screen.png", kind: .image, mimeType: "image/png", size: 1, stored: "s1.png")])
    let images = ItemRenderer.simulatorImages(tap, attachments: dir)
    #expect(images.count == 1)
    #expect(images[0].markX == 0.5)
    #expect(images[0].markY == 0.25)
}

/// A factory's draft made by asking (docs/spec/56 §5.4): Review Draft and Undo while it's a draft; on, or gone, after.
@MainActor @Test func aFactorysDraftCardFollowsTheFactory() throws {
    let draft = FactoryDraft(id: "f1", name: "Bugs", project: "shop", playbook: "Bug fixer", stations: ["Triage", "Fix", "Ship"], label: "bug", matches: 7, atOnce: 2, perJobUsd: 3, perDayUsd: 15)
    var renderer = ItemRenderer()
    // Until the app says which factories exist, it reads as it was made.
    #expect(renderer.factoryDraftState("f1") == .draft)
    renderer.factories = ["f1": true]
    #expect(renderer.factoryDraftState("f1") == .draft)
    renderer.factories = ["f1": false]
    #expect(renderer.factoryDraftState("f1") == .on)
    renderer.factories = [:]
    #expect(renderer.factoryDraftState("f1") == .gone)
    let model = FactoryDraftCardModel(draft: draft, state: .draft)
    #expect(model.takes == "GitHub issues labeled bug, and its queue · 7 matched when it was made")
    #expect(model.limits == "2 at once · $3 a job, $15 a day")
    for action in [TranscriptAction.openFactory(id: "f1"), .tryFactory(id: "f1"), .discardFactory(id: "f1")] { #expect(TranscriptAction(url: action.url) == action) }
}

@MainActor @Test func multiStepTurnsStartCollapsedWithFocusWorkedLabelAndPhaseDividers() {
    let todo1 = ToolItem(id: "td1", at: "2026-12-29T10:00:00Z", callId: "td1", tool: "todo",
                         args: .object(["focus": .string("Inspecting schema"), "items": .array([
                             .object(["text": .string("Inspect schema"), "detail": .string("Read protocol files"), "status": .string("in_progress")]),
                             .object(["text": .string("Update Swift"), "status": .string("pending")]),
                         ])]), status: .done)
    let read1 = ToolItem(id: "r1", at: "2026-12-29T10:00:02Z", callId: "r1", tool: "read",
                         args: .object(["path": .string("/p/schema.ts")]), status: .done, durationMs: 400)
    let todo2 = ToolItem(id: "td2", at: "2026-12-29T10:00:10Z", callId: "td2", tool: "todo",
                         args: .object(["focus": .string("Updating Swift views"), "items": .array([
                             .object(["text": .string("Inspect schema"), "detail": .string("Read protocol files"), "status": .string("done")]),
                             .object(["text": .string("Update Swift"), "status": .string("in_progress")]),
                         ])]), status: .done)
    let editRunning = ToolItem(id: "e1", at: "2026-12-29T10:00:12Z", callId: "e1", tool: "edit",
                               args: .object(["path": .string("/p/Cards.swift")]), status: .running)

    let liveSteps = StepsItem(id: "s1", at: "2026-12-29T10:00:00Z", tools: [todo1, read1, todo2, editRunning])
    let liveCard = ItemRenderer.stepsCard(liveSteps, root: "/p")
    #expect(liveCard.working)
    #expect(liveCard.title == "Updating Swift views")
    #expect(!liveCard.expanded)
    #expect(!liveCard.stepsExpanded)
    #expect(liveCard.todos.count == 2)
    #expect(liveCard.todos[0].status == .done && liveCard.todos[1].status == .inProgress)

    // Trace omits raw todo calls and inserts soft phase dividers only when work follows each phase change.
    let entries = ToolWords.traceEntries(liveSteps)
    #expect(entries.count == 4)
    if case .divider(let d1) = entries[0], case .tool(let t1) = entries[1], case .divider(let d2) = entries[2], case .tool(let t2) = entries[3] {
        #expect(d1 == "Inspecting schema" && t1.id == "r1")
        #expect(d2 == "Updating Swift views" && t2.id == "e1")
    } else {
        Issue.record("unexpected trace entry order: \(entries)")
    }

    // Finished multi-step turn shows "Worked for …", and keeps reader's steps toggle across updates.
    var editDone = editRunning
    editDone.status = .done
    editDone.durationMs = 8000
    let doneSteps = StepsItem(id: "s1", at: "2026-12-29T10:00:00Z", tools: [todo1, read1, todo2, editDone])
    let doneCard = ItemRenderer.stepsCard(doneSteps, root: "/p")
    #expect(!doneCard.working)
    #expect(doneCard.workedLabel == "Worked for 20s")
    let closedHeight = doneCard.height(width: 600)
    doneCard.stepsExpanded = true
    doneCard.stepsToggledByReader = true
    doneCard.openStepDetails.insert("Inspect schema")
    #expect(doneCard.height(width: 600) > closedHeight)

    let nextCard = ItemRenderer.stepsCard(doneSteps, root: "/p")
    TranscriptDocument.keepToggles(from: [doneCard], to: [nextCard])
    #expect(nextCard.stepsExpanded)
    #expect(nextCard.openStepDetails.contains("Inspect schema"))

    // Chaotic model: creates checklist once, runs tools, then bulk-closes all steps at the end -> no empty tail divider.
    let bulkDone = ToolItem(id: "td3", at: "2026-12-29T10:00:25Z", callId: "td3", tool: "todo",
                            args: .object(["items": .array([
                                .object(["text": .string("Inspect schema"), "status": .string("done")]),
                                .object(["text": .string("Update Swift"), "status": .string("done")]),
                            ])]), status: .done)
    let chaotic = StepsItem(id: "s2", at: "2026-12-29T10:00:00Z", tools: [todo1, read1, editDone, bulkDone])
    let chaoticEntries = ToolWords.traceEntries(chaotic)
    #expect(chaoticEntries.filter { if case .tool = $0 { true } else { false } }.count == 2)
    #expect(chaoticEntries.last.map { if case .tool = $0 { true } else { false } } == true)

    // Mid-turn prose splits one turn into two StepsItems: the turn's first line owns the plan pill (no duplicate plan card).
    let u1 = TimelineItem.user(UserItem(id: "u1", at: "", text: "Do it"))
    let s1 = TimelineItem.steps(StepsItem(id: "steps:1", at: "", tools: [todo1, read1]))
    let mid = TimelineItem.assistant(AssistantItem(id: "a1", at: "", parts: [.text("Checking files…")], status: .done))
    let s2 = TimelineItem.steps(StepsItem(id: "steps:2", at: "", tools: [todo2, editDone, bulkDone]))
    #expect(ToolWords.stepPillOwners(in: [u1, s1, mid, s2]) == ["steps:1"])

    // A different plan in a later user turn keeps its own pill alongside the earlier completed plan.
    let u2 = TimelineItem.user(UserItem(id: "u2", at: "", text: "Now something new"))
    let newTodo = ToolItem(id: "td4", at: "", callId: "td4", tool: "todo",
                           args: .object(["items": .array([.object(["text": .string("Ship website"), "status": .string("done")])])]), status: .done)
    let s3 = TimelineItem.steps(StepsItem(id: "steps:3", at: "", tools: [newTodo]))
    #expect(ToolWords.stepPillOwners(in: [u1, s1, mid, s2, u2, s3]) == ["steps:1", "steps:3"])
}

@MainActor @Test func aFinishedPlanStaysInItsTurnAndTheTurnIsTimedWhole() {
    let doneTodo = ToolItem(id: "td1", at: "2026-12-29T10:00:00Z", callId: "td1", tool: "todo",
                            args: .object(["items": .array([.object(["text": .string("Inspect"), "status": .string("done")]), .object(["text": .string("Write"), "status": .string("done")])])]), status: .done)
    let read = ToolItem(id: "r1", at: "2026-12-29T10:00:30Z", callId: "r1", tool: "read", args: .object(["path": .string("/p/a.swift")]), status: .done, durationMs: 1000)
    let u1 = TimelineItem.user(UserItem(id: "u1", at: "", text: "Plan it"))
    let s1 = TimelineItem.steps(StepsItem(id: "s1", at: "2026-12-29T10:00:00Z", tools: [doneTodo]))
    let mid = TimelineItem.assistant(AssistantItem(id: "a1", at: "", parts: [.text("Now the files…")], status: .done))
    let s2 = TimelineItem.steps(StepsItem(id: "s2", at: "2026-12-29T10:00:20Z", tools: [read]))
    let u2 = TimelineItem.user(UserItem(id: "u2", at: "", text: "Something else"))
    let s3 = TimelineItem.steps(StepsItem(id: "s3", at: "2026-12-29T11:00:00Z", tools: [read]))
    let finished = [Todo(text: "Inspect", status: .done), Todo(text: "Write", status: .done)]

    // An unrelated later turn doesn't pick up the finished list from the session's state.
    let layout = ToolWords.stepsLayout(in: [u1, s1, mid, s2, u2, s3], activeTodos: finished)
    #expect(Set(layout.plans.keys) == ["s1"])
    #expect(layout.turnStart["s2"] == "2026-12-29T10:00:00Z")
    // An unfinished one carries on into it.
    let open = [Todo(text: "Inspect", status: .done), Todo(text: "Write", status: .pending)]
    #expect(Set(ToolWords.stepsLayout(in: [u1, s1, mid, s2, u2, s3], activeTodos: open).plans.keys) == ["s3"])

    // "Worked for" covers the whole turn, from its first line, on the line the turn folds into.
    let fold = TurnFold.of([u1, s1, mid, s2], running: false)
    guard case .steps(let head) = s1 else { return }
    let line = ItemRenderer.stepsCard(head, todos: finished, turn: fold.parts["s1"])
    #expect(line.workedLabel == "Worked for 31s")

    // The live focus is the newest list's only: an older call's focus names a step that's done.
    var focused = doneTodo
    focused.args = .object(["focus": .string("Inspecting the app"), "items": doneTodo.args["items"]!])
    let noFocus = ToolItem(id: "td2", at: "", callId: "td2", tool: "todo", args: .object(["items": .array([.object(["text": .string("Write"), "status": .string("in_progress")])])]), status: .done)
    var running = read
    running.status = .running
    #expect(ToolWords.liveFocus(StepsItem(id: "s", at: "", tools: [focused, noFocus, running]), todos: [Todo(text: "Write", status: .inProgress)], root: nil) == "Write")
}

@MainActor @Test func backgroundCommandsRenderLiveInTranscriptAndFallbacksCollapseToOneLine() {
    #expect(BackgroundWork.processId(from: "Started in the background as p1-k3x: sleep 15\nNo output yet.") == "p1-k3x")
    let bgTool = ToolItem(id: "t1", at: "2026-12-29T10:00:00Z", callId: "c1", tool: "bash",
                          args: .object(["command": .string("sleep 15"), "background": .bool(true), "description": .string("Build test")]),
                          status: .done, output: "Started in the background as p1-k3x: sleep 15\nNo output yet.")
    #expect(ItemRenderer.isBackgroundCommand(bgTool))
    var renderer = ItemRenderer()
    renderer.processes = [BackgroundProcess(id: "p1-k3x", command: "sleep 15", description: "Build test", cwd: "/p", status: .running, startedAt: "2026-12-29T10:00:00Z", urls: [])]
    let rendered = renderer.render(.tool(bgTool))
    var rowModel: BackgroundProcessRowModel?
    rendered.enumerateAttribute(.attachment, in: NSRange(location: 0, length: rendered.length)) { v, _, _ in
        if let a = v as? BackgroundProcessRowAttachment { rowModel = a.model }
    }
    #expect(rowModel?.processId == "p1-k3x")
    #expect(rowModel?.title == "Build test")
    #expect(rowModel?.state == "working")
    #expect(TranscriptAction(url: TranscriptAction.openProcess("p1-k3x").url) == .openProcess("p1-k3x"))

    // Automatic out-of-credits fallback collapses the error card + runner switch + continue into one quiet line.
    let err = TimelineItem.assistant(AssistantItem(id: "a1", at: "", parts: [], status: .error, error: "Your OpenRouter account is out of credits.", errorKind: .credits))
    let sys = TimelineItem.system(SystemItem(id: "sys1", at: "", level: .info, text: "Now running in Claude Code · it starts from a summary of the 7 messages above", runnerSwitch: true))
    let cont = TimelineItem.user(UserItem(id: "u2", at: "", text: "[Continue] OpenRouter ran out. Opus 5.6 goes on in Claude Code.\nGo on."))
    let folded = TranscriptDocument.handledFallbacks([err, sys, cont])
    #expect(folded.errors == ["a1"])
    #expect(folded.systems == ["sys1"])
    #expect(folded.suffixes["u2"] == "starts from a summary of the 7 messages above")

    renderer.suppressedFallbackErrors = folded.errors
    renderer.suppressedFallbackSystems = folded.systems
    renderer.fallbackSuffix = folded.suffixes
    #expect(renderer.render(err).length == 0)
    #expect(renderer.render(sys).length == 0)
    let contText = renderer.render(cont).string.trimmingCharacters(in: .whitespacesAndNewlines)
    #expect(contText == "OpenRouter ran out · Opus 5.6 goes on in Claude Code · starts from a summary of the 7 messages above")
}

@MainActor @Test func aTurnFoldsIntoItsFirstLineWithWhatItWroteAlongTheWay() {
    func todo(_ id: String, _ items: [(String, String)], focus: String? = nil) -> ToolItem {
        var args: [String: JSONValue] = ["items": .array(items.map { .object(["text": .string($0.0), "status": .string($0.1)]) })]
        if let focus { args["focus"] = .string(focus) }
        return ToolItem(id: id, at: "2026-12-30T07:45:10Z", callId: id, tool: "todo", args: .object(args), status: .done)
    }
    func bash(_ id: String, _ at: String, background: Bool = false) -> ToolItem {
        var args: [String: JSONValue] = ["command": .string("ls")]
        if background { args["background"] = .bool(true) }
        return ToolItem(id: id, at: at, callId: id, tool: "bash", args: .object(args), status: .done, output: background ? "Started in the background as p1-2am: sleep 15" : "ok", durationMs: 1000)
    }
    let write = ToolItem(id: "w1", at: "2026-12-30T07:45:16Z", callId: "w1", tool: "write", args: .object(["path": .string("/p/demo.md")]), status: .done,
                         details: .diff(path: "/p/demo.md", diff: "@@ -0,0 +1,2 @@\n+a\n+b"))
    let u = TimelineItem.user(UserItem(id: "u", at: "", text: "Four steps"))
    let s1 = TimelineItem.steps(StepsItem(id: "s1", at: "2026-12-30T07:45:07Z", tools: [todo("t1", [("Inspect", "in_progress"), ("Write", "pending")]), bash("b1", "2026-12-30T07:45:10Z")]))
    let said = TimelineItem.assistant(AssistantItem(id: "a1", at: "", parts: [.text("No package.json here.")], status: .done))
    let s2 = TimelineItem.steps(StepsItem(id: "s2", at: "2026-12-30T07:45:16Z", tools: [todo("t2", [("Inspect", "done"), ("Write", "in_progress")]), write]))
    let bg = TimelineItem.tool(bash("bg", "2026-12-30T07:45:18Z", background: true))
    let s3 = TimelineItem.steps(StepsItem(id: "s3", at: "2026-12-30T07:45:46Z", tools: [todo("t3", [("Inspect", "done"), ("Write", "done")])]))
    let answer = TimelineItem.assistant(AssistantItem(id: "a2", at: "", parts: [.text("Done.")], status: .done))
    let items = [u, s1, said, s2, bg, s3, answer]

    // Finished: everything but the answer goes into the first line; the answer carries what the turn changed.
    let fold = TurnFold.of(items, running: false)
    #expect(Set(fold.headOf.keys) == ["a1", "s2", "bg", "s3"])
    #expect(Set(fold.headOf.values) == ["s1"])
    #expect(fold.answers == ["a2": "s1"])
    #expect(fold.live == nil)
    #expect(TurnFold.changes(fold.parts["s1"]!) == [TurnFold.Change(path: "/p/demo.md", added: 2, removed: 0)])

    // Its trace reads in order, with a divider where the checklist moved on to "Write".
    let trace = ToolWords.turnTrace(fold.parts["s1"]!)
    let kinds: [String] = trace.map { entry in
        switch entry {
        case .thought: "thought"
        case .text(_, let t): "text:\(t)"
        case .divider(let d): "divider:\(d)"
        case .tool(let t): "tool:\(t.id)"
        }
    }
    #expect(kinds == ["divider:Inspect", "tool:b1", "text:No package.json here.", "divider:Write", "tool:w1", "tool:bg"])

    // Working, before the answer: what it wrote before its latest steps folds in at once, and the line stays live.
    let live = TurnFold.of([u, s1, said, s2], running: true)
    #expect(live.headOf["a1"] == "s1")
    #expect(live.live == "s1")
    #expect(live.answers.isEmpty)
    guard case .steps(let head) = s1 else { return }
    let card = ItemRenderer.stepsCard(head, turn: live.parts["s1"], live: true)
    #expect(card.working)
    #expect(card.title == "Write")
    // A turn whose list was marked done after its last words still shows those words as its answer.
    let doneLast = TurnFold.of([u, s1, answer, s3], running: false)
    #expect(doneLast.answers == ["a2": "s1"])
    #expect(doneLast.headOf["a2"] == nil)

    // The renderer draws folded items as nothing and the answer with its receipt.
    var renderer = ItemRenderer()
    renderer.turnFold = fold
    #expect(renderer.render(said).length == 0)
    #expect(renderer.render(s2).length == 0)
    var receipt: TurnReceiptModel?
    let drawn = renderer.render(answer)
    drawn.enumerateAttribute(.attachment, in: NSRange(location: 0, length: drawn.length)) { v, _, _ in
        if let a = v as? TurnReceiptAttachment { receipt = a.model }
    }
    #expect(receipt?.changes.count == 1)
    #expect(receipt?.running.isEmpty == true)
}

@MainActor @Test func theAnswerKeepsItsResultsAndACommandOnlyTurnHasALine() {
    func todo(_ id: String) -> ToolItem {
        ToolItem(id: id, at: "", callId: id, tool: "todo", args: .object(["items": .array([.object(["text": .string("Read"), "status": .string("done")])])]), status: .done)
    }
    let read = ToolItem(id: "r1", at: "", callId: "r1", tool: "read", args: .object(["path": .string("/p/a.md")]), status: .done)
    let u = TimelineItem.user(UserItem(id: "u", at: "", text: "Read three files"))
    let s1 = TimelineItem.steps(StepsItem(id: "s1", at: "", tools: [todo("t1"), read]))
    let results = TimelineItem.assistant(AssistantItem(id: "a1", at: "", parts: [.text("A says x, B says y, and C says nothing about it.")], status: .done))
    let s2 = TimelineItem.steps(StepsItem(id: "s2", at: "", tools: [todo("t2")]))
    let confirm = TimelineItem.assistant(AssistantItem(id: "a2", at: "", parts: [.text("All three steps are done.")], status: .done))
    let again = TimelineItem.assistant(AssistantItem(id: "a3", at: "", parts: [.text("A says x,  B says y, and C says nothing about it.")], status: .done))

    // The results stay in sight when only a checklist update came before the closing words (Codex case 5).
    let fold = TurnFold.of([u, s1, results, s2, confirm], running: false)
    #expect(fold.headOf["a1"] == nil && fold.headOf["a2"] == nil)
    #expect(fold.headOf["s2"] == "s1")
    #expect(fold.answers == ["a2": "s1"])
    // The same words said again read once: the earlier copy folds in, the answer stays.
    let twice = TurnFold.of([u, s1, results, s2, again], running: false)
    #expect(twice.headOf["a1"] == "s1" && twice.headOf["a3"] == nil)
    #expect(twice.answers == ["a3": "s1"])
    // A shorter line just before the answer was progress ("waiting for it…"): it folds in.
    let waiting = TimelineItem.assistant(AssistantItem(id: "a5", at: "", parts: [.text("Waiting for it to end.")], status: .done))
    let long = TimelineItem.assistant(AssistantItem(id: "a6", at: "", parts: [.text("It ended with code 3, which is what the command asked for, so I didn't try again.")], status: .done))
    let progressFirst = TurnFold.of([u, s1, waiting, s2, long], running: false)
    #expect(progressFirst.headOf["a5"] == "s1")
    #expect(progressFirst.answers == ["a6": "s1"])
    // A progress line before real work still folds (case 1).
    let progress = TurnFold.of([u, results, s1, confirm], running: false)
    #expect(progress.headOf["a1"] == "s1")

    // A turn whose only work is a background command gets a line and its answer the receipt (case 2).
    let bg = ToolItem(id: "bg", at: "2026-12-30T10:00:00Z", callId: "bg", tool: "bash", args: .object(["command": .string("python3 -m http.server 8765"), "background": .bool(true)]), status: .done, output: "Started in the background as p1-k3x: python3 -m http.server 8765")
    let served = TimelineItem.assistant(AssistantItem(id: "a4", at: "", parts: [.text("It's at localhost:8765.")], status: .done))
    let server = TurnFold.of([u, .tool(bg), served], running: false)
    #expect(server.parts["bg"] != nil && server.headOf["bg"] == nil)
    #expect(server.answers == ["a4": "bg"])
    var renderer = ItemRenderer()
    renderer.turnFold = server
    renderer.processes = [BackgroundProcess(id: "p1-k3x", command: "python3 -m http.server 8765", cwd: "/p", status: .running, startedAt: "2026-12-30T10:00:00Z", urls: [])]
    var receipt: TurnReceiptModel?
    let drawn = renderer.render(served)
    drawn.enumerateAttribute(.attachment, in: NSRange(location: 0, length: drawn.length)) { v, _, _ in if let a = v as? TurnReceiptAttachment { receipt = a.model } }
    #expect(receipt?.running.count == 1)

    // How a background command ended reads with its code, Claude Code's included once its notification came (case 9).
    #expect(TurnFold.ended("Command running in background with ID: b1.\nIt already ended (exit 3).")?.words == "failed · exit 3")
    #expect(TurnFold.ended("It already ended (exit 0).")?.failed == false)
    #expect(TurnFold.ended("Command running in background with ID: b1.") == nil)
}

@MainActor @Test func aFoldedTurnSaysWhatFailed() {
    let todo = ToolItem(id: "t", at: "2026-12-30T10:00:00Z", callId: "t", tool: "todo", args: .object(["items": .array([.object(["text": .string("Run"), "status": .string("done")])])]), status: .done)
    let bg = ToolItem(id: "bg", at: "2026-12-30T10:00:01Z", callId: "bg", tool: "bash", args: .object(["command": .string("sleep 5 && exit 3"), "background": .bool(true)]), status: .done,
                      output: "Command running in background with ID: b1.\nIt already ended (exit 3).", durationMs: 9000)
    let head = StepsItem(id: "s", at: "2026-12-30T10:00:00Z", tools: [todo])
    let card = ItemRenderer.stepsCard(head, todos: [Todo(text: "Run", status: .done)], turn: [.steps(head), .tool(bg)])
    #expect(card.workedLabel != nil)
    #expect(card.failure == "sleep 5 && exit 3 failed · exit 3")

    let broken = ToolItem(id: "e", at: "2026-12-30T10:00:00Z", callId: "e", tool: "edit", args: .object(["path": .string("/p/a.swift")]), status: .error, output: "no match", durationMs: 6000)
    let failedEdit = ItemRenderer.stepsCard(StepsItem(id: "s2", at: "2026-12-30T10:00:00Z", tools: [todo, broken]), todos: [Todo(text: "Run", status: .done)])
    #expect(failedEdit.failure == "1 step failed")
    // A summary that already says it doesn't say it twice.
    let short = ItemRenderer.stepsCard(StepsItem(id: "s3", at: "2026-12-30T10:00:00Z", tools: [ToolItem(id: "e2", at: "", callId: "e2", tool: "edit", args: .object(["path": .string("/p/a.swift")]), status: .error, output: "no match")]))
    #expect(short.workedLabel == nil && short.failure == nil)
}

@MainActor @Test func agentsOwnFilesAndCommandsLeftRunningReadAsTheyAre() {
    // Antigravity's own plan (a task.md outside the project) isn't one of the project's changed files.
    let mine = ToolItem(id: "w1", at: "", callId: "w1", tool: "edit", args: .object(["path": .string("/p/ag-a.txt")]), status: .done, details: .diff(path: "/p/ag-a.txt", diff: "@@ -0,0 +1,1 @@\n+a"))
    let plan = ToolItem(id: "w2", at: "", callId: "w2", tool: "edit", args: .object(["path": .string("/Users/me/.gemini/brain/x/task.md")]), status: .done, details: .diff(path: "/Users/me/.gemini/brain/x/task.md", diff: "@@ -0,0 +1,1 @@\n+- [ ] Read"))
    let parts: [TurnFold.Part] = [.steps(StepsItem(id: "s", at: "", tools: [mine, plan]))]
    #expect(TurnFold.changes(parts, root: "/p").map(\.path) == ["/p/ag-a.txt"])
    #expect(TurnFold.changes(parts).count == 2)

    // A command Codex's turn ended on says it was left running.
    let left = ToolItem(id: "b", at: "", callId: "b", tool: "bash", args: .object(["command": .string("sleep 5 && exit 3")]), status: .done,
                        output: "Still running in Codex when its turn ended.", details: .terminal(command: "sleep 5 && exit 3", exitCode: nil))
    #expect(ItemRenderer.toolCard(left).trailing.contains("left running"))
}

@MainActor @Test func backgroundCommandsReadFromTheirDetails() {
    // Its card's details say how it went; the result's words are only for sessions from before.
    let ended = ToolItem(id: "b", at: "", callId: "b", tool: "bash", args: .object(["command": .string("npm test"), "background": .bool(true)]), status: .done,
                         output: "Command running in background with ID: x1.", details: .terminal(command: "npm test", exitCode: 0, process: "p9", ended: .init(exitCode: 3)))
    #expect(TurnFold.processId(ended) == "p9")
    #expect(TurnFold.ended(ended)?.words == "failed · exit 3")
    let left = ToolItem(id: "c", at: "", callId: "c", tool: "bash", args: .object(["command": .string("serve")]), status: .done, output: "", details: .terminal(command: "serve", leftRunning: true))
    #expect(TurnFold.leftRunning(left))
    #expect(ItemRenderer.toolCard(left).trailing.contains("left running"))
}

@MainActor @Test func aCommandMovedSoClaudeCouldReadYourMessageIsABackgroundOne() {
    // docs/spec/67 MT2: running until its task says it ended, then how it went.
    let moved = ToolItem(id: "m", at: "", callId: "m", tool: "bash", args: .object(["command": .string("npm test")]), status: .done,
                         output: "Command was manually backgrounded by user with ID: b1.", details: .terminal(command: "npm test", exitCode: 0, movedForMessage: true))
    #expect(TurnFold.isBackgroundCommand(moved))
    let status = ItemRenderer.backgroundStatus(moved, processes: [])
    #expect(status.running && status.line == "in the background, so it could read your message")
    let done = ToolItem(id: "m", at: "", callId: "m", tool: "bash", args: .object(["command": .string("npm test")]), status: .done,
                        output: "", details: .terminal(command: "npm test", exitCode: 0, ended: .init(exitCode: 0), movedForMessage: true))
    #expect(ItemRenderer.backgroundStatus(done, processes: []).line == "finished")
    // An ordinary command isn't one.
    #expect(!TurnFold.isBackgroundCommand(ToolItem(id: "o", at: "", callId: "o", tool: "bash", args: .object(["command": .string("ls")]), status: .done, details: .terminal(command: "ls", exitCode: 0))))
}

@MainActor @Test func aTurnIsTimedFromItsFirstLineToItsLastEvenWhenToolsHaveNoTime() {
    let todo = ToolItem(id: "t", at: "", callId: "t", tool: "todo", args: .object(["items": .array([.object(["text": .string("Do"), "status": .string("done")])])]), status: .done)
    let first = StepsItem(id: "s1", at: "2026-12-30T10:00:00Z", tools: [todo], thinkingMs: 4000)
    let later = StepsItem(id: "s2", at: "2026-12-30T10:10:00Z", tools: [ToolItem(id: "r", at: "", callId: "r", tool: "read", args: .object(["path": .string("/p/a")]), status: .done)])
    let line = ToolWords.turnLine(first, parts: [.steps(first), .steps(later)], plan: [Todo(text: "Do", status: .done)])
    #expect(line.worked == "Worked for 10m")
}

@MainActor @Test func aListWithoutAStepInProgressStillDividesTheTrace() {
    // Antigravity marks steps only "[ ]" or "[x]": the first one not done is what it's on.
    func todo(_ id: String, _ done: Int) -> ToolItem {
        let names = ["Read a.md", "Read b.md", "Write c.txt"]
        return ToolItem(id: id, at: "", callId: id, tool: "todo", args: .object(["items": .array(names.enumerated().map { i, n in .object(["text": .string(n), "status": .string(i < done ? "done" : "pending")]) })]), status: .done)
    }
    func read(_ id: String) -> ToolItem { ToolItem(id: id, at: "", callId: id, tool: "read", args: .object(["path": .string("/p/\(id)")]), status: .done) }
    let s = StepsItem(id: "s", at: "", tools: [todo("t0", 0), read("a"), todo("t1", 1), read("b"), todo("t2", 3)])
    let dividers = ToolWords.turnTrace([.steps(s)]).compactMap { if case .divider(let d) = $0 { d } else { nil } }
    #expect(dividers == ["Read a.md", "Read b.md"])
}

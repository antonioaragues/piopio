import AppKit
import PiopioKit
import Testing
@testable import PiopioTranscript

private let usage = Usage(inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0)
private let idle = SessionState(status: .idle, queue: [], model: nil, thinking: nil, usage: usage)

private func user(_ id: String, _ text: String) -> TimelineItem { .user(UserItem(id: id, at: "", text: text)) }
private func answer(_ id: String, _ text: String, status: AssistantItem.Status = .done, thinking: String? = nil) -> TimelineItem {
    var parts: [AssistantPart] = []
    if let thinking { parts.append(.thinking(text: thinking)) }
    if !text.isEmpty || status != .streaming { parts.append(.text(text)) }
    return .assistant(AssistantItem(id: id, at: "", parts: parts, status: status))
}
private func snapshot(_ items: [TimelineItem]) -> Snapshot { Snapshot(ref: ContainerRef(kind: .thread, id: "thr"), items: items, state: idle) }

@MainActor
private func loaded(_ items: [TimelineItem], window: Int = 300, page: Int = 10) async -> TranscriptDocument {
    let doc = TranscriptDocument(windowSize: window, pageSize: page)
    doc.pacesText = false
    doc.scrollView.frame = NSRect(x: 0, y: 0, width: 800, height: 600) // a real viewport: paging depends on it
    await doc.load(snapshot(items))
    return doc
}

@MainActor
private func expectConsistent(_ doc: TranscriptDocument) {
    #expect(doc.renderedLength == doc.text.utf16.count, "segment lengths must add up to the document")
}

@MainActor @Test func loadsASnapshot() async {
    let doc = await loaded([user("1", "Hello"), answer("2", "Hi **there**.\n\n```swift\nlet x = 1\n```")])
    #expect(doc.documentIDs == ["1", "2"])
    #expect(doc.text.contains("Hello"))
    #expect(doc.text.contains("Hi there."))
    #expect(doc.text.contains("let x = 1"))
    expectConsistent(doc)
}

@MainActor @Test func streamsAnAnswerThenSwapsToTheFinalItem() async {
    let doc = await loaded([user("1", "Question")])
    let final = "Intro paragraph.\n\n- one\n- two\n\n```ts\nconst a = 1\n```\n\nDone."
    doc.apply([.itemAdded(item: user("2", "Another")), .itemAdded(item: answer("gen:1", "", status: .streaming))])
    var sent = final.startIndex
    while sent < final.endIndex {
        let next = final.index(sent, offsetBy: 3, limitedBy: final.endIndex) ?? final.endIndex
        doc.apply([.itemDelta(itemId: "gen:1", partIndex: 0, partType: .text, textDelta: String(final[sent..<next]))])
        expectConsistent(doc)
        sent = next
    }
    #expect(doc.text.contains("const a = 1"))
    doc.apply([.itemReplaced(oldId: "gen:1", item: answer("42", final))])
    #expect(doc.documentIDs == ["1", "2", "42"])
    expectConsistent(doc)

    let fresh = await loaded([user("1", "Question"), user("2", "Another"), answer("42", final)])
    #expect(doc.text == fresh.text)
}

@MainActor @Test func anAnswerIsWrittenOutAtAPaceAndEndsAsTheFinalOne() async {
    let doc = await loaded([user("1", "Question")])
    doc.pacesText = true
    let final = "A burst that came at once, written out a little at a time instead.\n\n- one\n- two"
    doc.apply([.itemAdded(item: answer("gen:1", "", status: .streaming))])
    doc.apply([.itemDelta(itemId: "gen:1", partIndex: 0, partType: .text, textDelta: final)])
    #expect(!doc.text.contains("written out"))
    doc.paceTick()
    expectConsistent(doc)
    for _ in 0 ..< 200 { doc.paceTick() }
    #expect(doc.text.contains("written out a little at a time instead"))
    expectConsistent(doc)
    // Its end arrives while text still waits: the final rendering, nothing twice.
    doc.apply([.itemAdded(item: answer("gen:2", "", status: .streaming))])
    doc.apply([.itemDelta(itemId: "gen:2", partIndex: 0, partType: .text, textDelta: "Second answer, still waiting to be written.")])
    doc.apply([.itemReplaced(oldId: "gen:2", item: answer("43", "Second answer, still waiting to be written."))])
    doc.apply([.itemReplaced(oldId: "gen:1", item: answer("42", final))])
    doc.paceTick()
    expectConsistent(doc)
    let fresh = await loaded([user("1", "Question"), answer("42", final), answer("43", "Second answer, still waiting to be written.")])
    #expect(doc.text == fresh.text)
}

@MainActor @Test func thinkingStreamsIntoACardBeforeTheText() async {
    let doc = await loaded([])
    doc.apply([.itemAdded(item: answer("a", "", status: .streaming))])
    doc.apply([.itemDelta(itemId: "a", partIndex: 0, partType: .thinking, textDelta: "Let me think")])
    doc.apply([.itemDelta(itemId: "a", partIndex: 1, partType: .text, textDelta: "The answer.")])
    expectConsistent(doc)
    #expect(doc.text.hasPrefix("\u{FFFC}\n"))
    #expect(doc.text.contains("The answer."))
}

@MainActor @Test func threadsStartedTogetherShareABoxWithRoomAfterTheLast() async {
    // docs/spec/61 §5.5: also as rows come in, change and are followed by a message.
    func start(_ id: String) -> TimelineItem {
        .tool(ToolItem(id: id, at: "", callId: id, tool: "side_start", args: .object(["title": .string(id)]), status: .done))
    }
    func sides(_ state: String) -> [SideInfo] { ["A", "B", "C"].map { SideInfo(id: "s\($0)", title: $0, state: state, from: $0) } }
    let doc = await loaded([])
    doc.setSides(sides("working"), openProposals: [:], coordinator: true)
    /// Each row's place and the room after it, and whether it touches the one before.
    func rows() -> [String] {
        let storage = doc.textView.textStorage!, layout = doc.textView.textLayoutManager!
        layout.ensureLayout(for: layout.documentRange)
        var found: [String] = [], bottom: CGFloat?
        storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { value, run, _ in
            guard let place = (value as? SubagentRowAttachment)?.model.place else { return }
            let after = (storage.attribute(.paragraphStyle, at: run.location, effectiveRange: nil) as! NSParagraphStyle).paragraphSpacing
            let at = layout.location(layout.documentRange.location, offsetBy: run.location)!
            let fragment = layout.textLayoutFragment(for: at)!
            let line = fragment.textLineFragments[0].typographicBounds
            let top = fragment.layoutFragmentFrame.minY + line.minY
            #expect(line.height == SubagentRowModel.threadHeight)
            if !place.first, let bottom { #expect(abs(top - bottom) < 0.01) }
            bottom = top + line.height
            found.append("\(place.first ? "first" : "")\(place.last ? "last" : "") \(Int(after))")
        }
        return found
    }
    doc.apply([.itemAdded(item: start("A"))])
    #expect(rows() == ["firstlast 14"])
    doc.apply([.itemAdded(item: start("B"))])
    #expect(rows() == ["first 0", "last 14"])
    doc.apply([.itemAdded(item: start("C"))])
    #expect(rows() == ["first 0", " 0", "last 14"])
    doc.apply([.itemAdded(item: answer("m", "All are going."))])
    doc.setSides(sides("done"), openProposals: [:], coordinator: true)
    #expect(rows() == ["first 0", " 0", "last 14"])
}

/// A panel opening beside the conversation makes it narrower, so its text takes more lines (2026-12-26: opening Threads
/// in a small window left the conversation in the middle).
@MainActor @Test func aNewWidthKeepsTheEndOrTheLineYouWereReading() async throws {
    let words = String(repeating: "Words that wrap into more lines when the column is narrow. ", count: 6)
    let doc = await loaded((0..<40).map { answer("a\($0)", "Paragraph \($0). \(words)") })
    let clip = doc.scrollView.contentView, layout = doc.textView.textLayoutManager!
    func settle() async { for _ in 0..<5 { try? await Task.sleep(for: .milliseconds(20)) } }
    func resize(_ width: CGFloat) async {
        doc.scrollView.frame = NSRect(x: 0, y: 0, width: width, height: 600)
        await settle()
    }
    func line(at y: CGFloat) -> String {
        let fragment = layout.textLayoutFragment(for: CGPoint(x: 0, y: y - doc.textView.textContainerOrigin.y))
        return String(((fragment?.textElement as? NSTextParagraph)?.attributedString.string ?? "").prefix(13))
    }
    func endIsInView() -> Bool {
        var bottom: CGFloat = 0
        layout.enumerateTextLayoutFragments(from: layout.documentRange.endLocation, options: [.reverse, .ensuresLayout]) { f in
            guard (f.textElement as? NSTextParagraph)?.attributedString.string.hasPrefix("Paragraph 39") == true else { return true }
            bottom = f.layoutFragmentFrame.maxY + doc.textView.textContainerOrigin.y
            return false
        }
        return bottom > clip.bounds.minY && bottom <= clip.bounds.maxY + 1
    }
    doc.scrollToLatest()
    await settle()
    #expect(endIsInView())
    for width in [600.0, 460, 380, 800] {
        await resize(width)
        #expect(endIsInView(), "the end at \(width)")
        #expect(doc.isFollowing)
    }
    // Reading further up.
    clip.scroll(to: NSPoint(x: 0, y: clip.bounds.minY - 1500))
    doc.scrollView.reflectScrolledClipView(clip)
    await settle()
    #expect(!doc.isFollowing)
    let reading = line(at: clip.bounds.minY + 1)
    #expect(reading.hasPrefix("Paragraph"))
    for width in [600.0, 420, 800] {
        await resize(width)
        #expect(line(at: clip.bounds.minY + 1) == reading, "at \(width)")
        #expect(!doc.isFollowing)
    }
}

@MainActor @Test func aFileOnlyAThreadHasIsALinkOnceItsKnown() async {
    let doc = TranscriptDocument(root: "/tmp/piopio-no-such-project")
    await doc.load(snapshot([answer("m", "It's in `docs/new.md`, not in `docs/other.md`.")]))
    func links() -> [String] {
        var found: [String] = []
        let storage = doc.textView.textStorage!
        storage.enumerateAttribute(.link, in: NSRange(location: 0, length: storage.length)) { value, _, _ in
            if let url = value as? URL, case .revealFile(let path)? = TranscriptAction(url: url) { found.append(path) }
        }
        return found
    }
    #expect(links().isEmpty)
    doc.setSides([SideInfo(id: "s", title: "Docs", state: "done", branch: "side/x", files: 1, paths: ["docs/new.md"])], openProposals: [:], coordinator: true)
    #expect(links() == ["/tmp/piopio-no-such-project/docs/new.md"])
}

/// The cards drawn in the document (top level), in order.
@MainActor
private func drawnCards(_ doc: TranscriptDocument) -> [DisclosureCard] {
    var found: [DisclosureCard] = []
    let storage = doc.textView.textStorage!
    storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { value, _, _ in
        if let card = (value as? DisclosureAttachment)?.card { found.append(card) }
    }
    return found
}

private func line(_ answer: String?, thinking: String? = nil, ms: Double? = nil, tools: [ToolItem] = []) -> TimelineItem {
    .steps(StepsItem(id: "steps:a", at: "", tools: tools, thinking: thinking, thinkingMs: ms, thinkingLive: answer))
}

private func thinker(_ thought: String, text: String = "", status: AssistantItem.Status = .streaming) -> TimelineItem {
    var parts: [AssistantPart] = [.thinking(text: thought)]
    if !text.isEmpty { parts.append(.text(text)) }
    return .assistant(AssistantItem(id: "a", at: "", parts: parts, status: status, thoughtInLine: true))
}

/// A thought streams into the turn's activity line, and the line keeps what you opened when the answer ends and the
/// thought becomes part of it (docs/design/activity: it never shows on its own and then moves).
@MainActor @Test func aThoughtStreamsIntoItsLineAndStaysOpen() async {
    let doc = await loaded([user("u", "Fix it")])
    doc.apply([.itemAdded(item: answer("a", "", status: .streaming))])
    // The engine's batch for the first word: the line, and the answer marked as shown in it.
    doc.apply([.itemAdded(item: line("a"), before: "a"), .itemUpdated(thinker("Let me"))])
    doc.apply([.itemDelta(itemId: "a", partIndex: 0, partType: .thinking, textDelta: " look.")])
    expectConsistent(doc)
    var cards = drawnCards(doc)
    #expect(cards.count == 1, "the thought is in the line, not a card of its own")
    #expect(cards.first?.title == "Thinking…")
    #expect(cards.first?.working == true)
    guard let open = cards.first, case .cards(let steps) = open.content, let thought = steps.first else { Issue.record("no thought step"); return }
    if case .text(let body) = thought.content { #expect(body == "Let me look.") } else { Issue.record("thought body") }
    // You open the line and its thought while it thinks.
    open.expanded = true
    open.toggledByReader = true
    thought.expanded = true
    thought.toggledByReader = true
    // It ends having only thought and called a tool: the answer goes, the line takes the thought and the call.
    let call = ToolItem(id: "tool:c1", at: "", callId: "c1", tool: "bash", args: .object(["command": .string("ls")]), status: .done, output: "x")
    doc.apply([.itemRemoved("a"), .itemUpdated(line(nil, thinking: "Let me look.", ms: 3000, tools: [call]))])
    expectConsistent(doc)
    cards = drawnCards(doc)
    #expect(cards.count == 1)
    #expect(cards.first?.working == false)
    #expect(cards.first?.title.hasPrefix("Thought for 3s") == true)
    #expect(cards.first?.expanded == true, "the line stays open")
    if case .cards(let after)? = cards.first?.content { #expect(after.first?.expanded == true, "its thought stays open") }
}

/// The final answer's thought is in the line above it: the answer shows only its text.
@MainActor @Test func theFinalAnswersThoughtIsInTheLineAbove() async {
    let doc = await loaded([user("u", "Hi"), line(nil, thinking: "Greet them.", ms: 2000), thinker("Greet them.", text: "Hello!", status: .done)])
    let cards = drawnCards(doc)
    #expect(cards.count == 1)
    #expect(cards.first?.title == "Thought for 2s")
    #expect(doc.text.contains("Hello!"))
    expectConsistent(doc)
}

@MainActor @Test func updatesAndRemovesItemsInPlace() async {
    let doc = await loaded([user("1", "a"), answer("2", "first"), user("3", "b")])
    doc.apply([.itemUpdated(answer("2", "second version"))])
    #expect(doc.text.contains("second version"))
    #expect(!doc.text.contains("first"))
    doc.apply([.itemRemoved("1")])
    #expect(doc.documentIDs == ["2", "3"])
    expectConsistent(doc)
}

@MainActor @Test func keepsAWindowAndPagesInOlderHistory() async throws {
    let items = (0..<350).map { i in i % 2 == 0 ? user("\(i)", "message \(i)") : answer("\(i)", "answer \(i)") }
    let doc = await loaded(items, window: 300, page: 10)
    #expect(doc.documentIDs.count == 300)
    #expect(doc.documentIDs.first == "50")
    for _ in 0..<200 where !doc.hasPrefetchedPage { try await Task.sleep(for: .milliseconds(5)) }
    doc.loadOlderIfNeeded(force: true)
    #expect(doc.documentIDs.count == 310)
    #expect(doc.documentIDs.first == "40")
    #expect(doc.text.hasPrefix("message 40"))
    expectConsistent(doc)
}

@MainActor @Test func actionRowsCarryActionsAndBranchSwitchers() async {
    let edited = TimelineItem.user(UserItem(id: "21", at: "", text: "second, edited", branch: BranchInfo(index: 1, count: 2, previous: "1")))
    let failed = TimelineItem.assistant(AssistantItem(id: "24", at: "", parts: [], status: .error, error: "OpenRouter rejected the API key.", errorKind: .auth, errorDetail: "401"))
    let doc = await loaded([edited, failed])
    #expect(doc.text.contains("Open Settings"))
    var actions: [TranscriptAction] = []
    doc.onAction = { actions.append($0) }
    let storage = doc.textView.textStorage!
    var urls: [URL] = []
    storage.enumerateAttribute(.link, in: NSRange(location: 0, length: storage.length)) { value, _, _ in if let u = value as? URL { urls.append(u) } }
    let parsed = urls.compactMap(TranscriptAction.init(url:))
    // Your message: a row with its versions and Edit, shown on hover.
    let row = doc.actionRow("21")
    #expect(row?.branch?.index == 1 && row?.branch?.count == 2)
    #expect(row?.canEdit == true && row?.canRewind == false)
    #expect(row?.visible == false)
    // The failed answer has no text to copy: its card offers the fixes.
    #expect(doc.actionRow("24") == nil)
    #expect(parsed.contains(.regenerate(itemId: "24")))
    #expect(parsed.contains(.openSettings))
    #expect(parsed.contains(.showErrorDetail(itemId: "24")))
    doc.handle(.edit(itemId: "21"))
    #expect(actions == [.edit(itemId: "21")])
    expectConsistent(doc)
}

@MainActor @Test func userBubblesShowAttachmentChipsAndWebToolsHaveTitles() async {
    let user = TimelineItem.user(UserItem(id: "1", at: "", text: "Summarize", attachments: [AttachmentInfo(name: "notes.md", kind: .text), AttachmentInfo(name: "photo.jpg", kind: .image)]))
    let search = TimelineItem.tool(ToolItem(id: "t1", at: "", callId: "c1", tool: "web_search", args: .object(["query": .string("swift 6.4")]), status: .done, output: "results"))
    let doc = await loaded([user, search])
    #expect(doc.text.contains("notes.md"))
    #expect(doc.text.contains("photo.jpg"))
    if case .tool(let t) = search { #expect(ItemRenderer.toolTitle(t) == ("Searched the web", "swift 6.4")) }
    expectConsistent(doc)
}

@MainActor @Test func imagesYouSentShowAsThumbnailsOverTheBubble() {
    let files = [AttachmentInfo(name: "shot.png", kind: .image, stored: "u1/shot.png"), AttachmentInfo(name: "notes.md", kind: .text, stored: "u1/notes.md"), AttachmentInfo(name: "old.jpg", kind: .image)]
    let item = TimelineItem.user(UserItem(id: "u1", at: "", text: "Look", attachments: files))
    let out = ItemRenderer(attachments: URL(fileURLWithPath: "/tmp/attachments/c1")).render(item)
    var thumbnails: [CardImage] = []
    out.enumerateAttribute(.attachment, in: NSRange(location: 0, length: out.length)) { value, _, _ in
        if let a = value as? UserImagesAttachment { thumbnails += a.model.images }
    }
    #expect(thumbnails == [CardImage(url: URL(fileURLWithPath: "/tmp/attachments/c1/u1/shot.png"), stored: "u1/shot.png", name: "shot.png")])
    // The other file and the image without a kept copy stay chips; the image with one doesn't.
    #expect(out.string.contains("notes.md") && out.string.contains("old.jpg") && !out.string.contains("shot.png"))
    #expect(UserImagesModel(images: Array(repeating: thumbnails[0], count: 5)).height(for: 400) - 188 == 0, "two rows of 3 + 2")
}

@MainActor @Test func revealPagesInOldItems() async {
    let items = (0..<400).map { i in i % 2 == 0 ? user("\(i)", "message \(i)") : answer("\(i)", "answer \(i)") }
    let doc = await loaded(items, window: 300, page: 10)
    #expect(doc.documentIDs.first == "100")
    doc.reveal("20")
    #expect(doc.documentIDs.first == "20")
    #expect(doc.documentIDs.count == 380)
    expectConsistent(doc)
}

@MainActor @Test func answersKeepTheirActionsAfterAResnapshotShownOnlyOnHover() async throws {
    let doc = await loaded([user("1", "first"), answer("2", "one")])
    #expect(doc.actionRow("2")?.visible == false) // on hover only, the latest answer too
    #expect(doc.actionRow("2")?.canRetry == true)
    #expect(doc.actionRow("1")?.visible == false)
    // An edit: the engine resnapshots onto the new branch, then streams the new answer.
    let branch = TimelineItem.user(UserItem(id: "5", at: "", text: "first, edited", branch: BranchInfo(index: 1, count: 2, previous: "1")))
    doc.apply([.resnapshot(snapshot([branch]))])
    doc.apply([.itemAdded(item: answer("gen:1", "", status: .streaming)), .itemDelta(itemId: "gen:1", partIndex: 0, partType: .text, textDelta: "Echo")])
    doc.apply([.itemReplaced(oldId: "gen:1", item: answer("7", "Echo"))])
    for _ in 0..<100 where doc.documentIDs != ["5", "7"] { try await Task.sleep(for: .milliseconds(10)) }
    #expect(doc.documentIDs == ["5", "7"])
    #expect(doc.actionRow("7")?.visible == false)
    #expect(doc.actionRow("7")?.canRetry == true)
    expectConsistent(doc)
}

// docs/design/chat-spacing: a turn's actions are the gap after it; yours show beside the bubble, on no line of their own.
@MainActor @Test func aTurnsActionsAreTheGapAfterItAndYoursTakeNoLine() async {
    let doc = await loaded([user("1", "first"), answer("2", "One.\n\nTwo.")])
    let storage = doc.textView.textStorage!
    var rows: [(range: NSRange, id: String)] = []
    storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { v, r, _ in
        if let a = v as? ActionsAttachment { rows.append((r, a.actions.itemId)) }
    }
    #expect(rows.map(\.id) == ["2"])
    func style(_ i: Int) -> NSParagraphStyle { storage.attribute(.paragraphStyle, at: i, effectiveRange: nil) as! NSParagraphStyle }
    #expect(style(rows[0].range.location).paragraphSpacing == 0)
    #expect(style(rows[0].range.location - 1).paragraphSpacing == 0) // the text sits right on it
    #expect(doc.actionRow("1")?.role == .user)
    expectConsistent(doc)
}

// docs/design/chat-spacing: quiet rows 4 apart, 10 from what follows them.
@MainActor @Test func quietRowsSitFourApartAndTenFromTheRest() async {
    let doc = await loaded([user("1", "go"), answer("2", "", thinking: "first"), answer("3", "Done.", thinking: "second")])
    let storage = doc.textView.textStorage!
    var after: [CGFloat] = []
    storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { v, r, _ in
        guard (v as? DisclosureAttachment)?.card.kind == .thinking else { return }
        after.append((storage.attribute(.paragraphStyle, at: r.location, effectiveRange: nil) as! NSParagraphStyle).paragraphSpacing)
    }
    #expect(after == [4, 10])
    expectConsistent(doc)
}

@MainActor @Test func projectPathsShowRelativeAsChips() async {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("piopio-root-\(UUID().uuidString)").path
    try? FileManager.default.createDirectory(atPath: root, withIntermediateDirectories: true)
    FileManager.default.createFile(atPath: root + "/RESUMEN.md", contents: Data())
    let doc = TranscriptDocument(build: true, root: root)
    await doc.load(snapshot([user("1", "summary please"), answer("2", "Created `\(root)/RESUMEN.md` and `RESUMEN.md`; see \(root)/docs/a.md.")]))
    // As it reads: chips are glued so they don't break across lines (`ItemRenderer.glued`).
    let shown = ItemRenderer.unglued(doc.text)
    #expect(!shown.contains(root + "/"))
    #expect(shown.contains("RESUMEN.md"))
    #expect(shown.contains("docs/a.md"))
    let storage = doc.textView.textStorage!
    var reveals: [TranscriptAction] = []
    storage.enumerateAttribute(.link, in: NSRange(location: 0, length: storage.length)) { v, _, _ in if let u = v as? URL, let a = TranscriptAction(url: u) { reveals.append(a) } }
    #expect(reveals.filter { $0 == .revealFile(path: root + "/RESUMEN.md") }.count == 2)
    #expect(doc.actionRow("1")?.canRewind == true)
    expectConsistent(doc)
}

@MainActor @Test func askNextStaysAtTheEnd() async {
    let doc = await loaded([user("1", "hi"), answer("2", "hello")])
    let before = doc.text
    doc.showAskNext(["More", "Less"])
    #expect(doc.askNext.items == ["More", "Less"])
    doc.apply([.itemAdded(item: user("3", "again"))])
    // New items go before the suggestions; hiding them leaves exactly the items.
    #expect(doc.text.contains("again"))
    doc.showAskNext(nil)
    #expect(doc.text.hasPrefix(before))
    #expect(doc.renderedLength == (doc.textView.textStorage?.length ?? 0))
    expectConsistent(doc)
}

@MainActor @Test func columnRecentersWhenTheViewNarrows() async throws {
    let doc = await loaded([user("1", "hi"), answer("2", "hello")])
    // The column is `DS.column` wide, centered, with at least 32 on each side (of the clip view, which leaves room for a scroller).
    func expected() -> CGFloat { max(32, (doc.scrollView.contentView.bounds.width - DS.column) / 2) }
    for width in [1400.0, 1000.0, 600.0] {
        doc.scrollView.frame = NSRect(x: 0, y: 0, width: width, height: 800)
        for _ in 0..<50 where abs(doc.textView.textContainerInset.width - expected()) > 0.5 { try await Task.sleep(for: .milliseconds(10)) }
        #expect(abs(doc.textView.textContainerInset.width - expected()) < 0.5, "inset \(doc.textView.textContainerInset.width) clip \(doc.scrollView.contentView.bounds.width) frame \(width)")
    }
}

@Test @MainActor func onlyTheTurnsLastTextHasAnActionRow() async {
    let steps = answer("s1", "") // a step that only called tools
    let items = [user("1", "research this"), answer("2", "Let me look around."), steps, answer("3", "Here's the synthesis."), user("4", "thanks"), answer("5", "You're welcome.")]
    let doc = await loaded(items)
    #expect(TranscriptDocument.midTurn(items) == ["2"])
    #expect(doc.actionRow("2") == nil)
    #expect(doc.actionRow("3") != nil)
    #expect(doc.actionRow("5") != nil)
    // The turn goes on: the text that was last loses its row, the new one gets it.
    let more = answer("s2", "")
    doc.apply([.itemAdded(item: more), .itemAdded(item: answer("6", "And one more thing."))])
    #expect(TranscriptDocument.midTurn(items + [more, answer("6", "And one more thing.")]) == ["2", "5"])
    #expect(doc.actionRow("5") == nil)
    #expect(doc.actionRow("6") != nil)
    expectConsistent(doc)
}

@Test func tablesCopyAsTheirCells() {
    let t = TableContent(header: ["Name", "Notes"], rows: [["**Año**", "a | b"], ["Café", "<ok>"]])
    #expect(t.tsv == "Name\tNotes\nAño\ta | b\nCafé\t<ok>")
    #expect(t.markdown == "| Name | Notes |\n| --- | --- |\n| **Año** | a \\| b |\n| Café | <ok> |")
    #expect(t.html.contains("<th>Name</th>") && t.html.contains("<td>&lt;ok&gt;</td>"))
    #expect(TableContent.htmlDocument(t.html).contains(#"charset="utf-8""#))
}

@MainActor @Test func aSelectionThroughATableCopiesItsCells() async {
    let doc = await loaded([answer("1", "Before.\n\n| A | B |\n|---|---|\n| one | two |\n\nAfter.")])
    let all = NSRange(location: 0, length: (doc.text as NSString).length)
    let text = doc.selectionText(all)
    #expect(text.plain.contains("Before.") && text.plain.contains("A\tB\none\ttwo") && text.plain.contains("After."))
    #expect(text.ask.contains("| one | two |"))
    #expect(text.html?.contains("<td>one</td>") == true)
    #expect(!text.plain.contains("\u{FFFC}"))
}

@Test func tablesDrawnWithSpacesBecomeTables() {
    let code = """
    Dimension          ESPHome                          Voice & Assist
    **Value prop**     Own your hardware; no cloud      Own your voice; private, local
    **Wedge**          YAML power + ESP32 ubiquity      Open hardware (VPE) + HA
    **Moat**           Component ecosystem              Hardware platform
    """
    let table = TableContent.spaced(code)
    #expect(table?.header == ["Dimension", "ESPHome", "Voice & Assist"])
    #expect(table?.rows.count == 3)
    #expect(table?.rows[0] == ["**Value prop**", "Own your hardware; no cloud", "Own your voice; private, local"])
    // Code stays code.
    #expect(TableContent.spaced("let a = 1\nlet b = 2\nprint(a + b)") == nil)
    #expect(TableContent.spaced("one  two\nthree") == nil)
    // Columns fill the width and wrap: a narrow table is taller than a wide one.
    let t = table!
    #expect(abs(t.widths(for: 600).reduce(0, +) - 600) < 1)
    #expect(t.height(width: 300) > t.height(width: 900))
}

@Test func messageTimesReadNaturally() {
    let now = ISO8601DateFormatter().date(from: "2026-10-27T12:00:00Z")!
    #expect(MessageTime.relative(now.addingTimeInterval(-20), now: now) == "now")
    #expect(MessageTime.relative(now.addingTimeInterval(-180), now: now) == "3 min ago")
    #expect(MessageTime.relative(now.addingTimeInterval(-2 * 3600), now: now) == "2 h ago")
    #expect(MessageTime.relative(now.addingTimeInterval(-26 * 3600), now: now).hasPrefix("Yesterday, "))
    let older = MessageTime.relative(now.addingTimeInterval(-10 * 86_400), now: now) // "17 Oct, …", "Oct 17, …" or "17 oct, …" by locale
    #expect(older.contains("17") && older.contains(", "))
    #expect(ItemRenderer.date("2026-10-27T11:56:00.123Z") != nil)
    #expect(ItemRenderer.date("") == nil)
}

@MainActor @Test func copyFormatsAndRememberSuggestion() {
    let md = "## Plan\n\nUse **pi 1.4** and read [the notes](https://example.com).\n\n- one\n- `two`\n\n| a | b |\n|---|---|\n| 1 | 2 |"
    #expect(CopyFormat.plain(md) == "Plan\n\nUse pi 1.4 and read the notes (https://example.com).\n\n• one\n• two\n\na\tb\n1\t2")
    let rich = CopyFormat.rich(md)
    #expect(rich.string.contains("Use pi 1.4"))
    #expect(rich.rtf(from: NSRange(location: 0, length: rich.length), documentAttributes: [:]) != nil)
    let long = "First sentence about Madrid. " + String(repeating: "More words here. ", count: 30)
    #expect(RememberButton.suggestion(long).hasSuffix("."))
    #expect(RememberButton.suggestion(long).count <= 281)
    #expect(RememberButton.suggestion("Short answer.\n\nSecond paragraph.") == "Short answer.")
    for action in [TranscriptAction.quote(text: "a > b & c"), .remember(text: "Lives in Madrid")] {
        #expect(TranscriptAction(url: action.url) == action)
    }
}

/// An image opened from a group keeps the group, so the viewer can step to the others (2026-12-16).
@Test func openAttachmentCarriesItsGroup() {
    for action in [TranscriptAction.openAttachment(stored: "b.png", among: ["a.png", "b.png", "c d&e.png"]), .openAttachment(stored: "notes.pdf")] {
        #expect(TranscriptAction(url: action.url) == action)
    }
}

/// Your bubble sits evenly around its text: tall lines put their extra height above the glyphs, which left the
/// words low in the bubble (2026-12-15).
@MainActor @Test func yourBubbleIsCentredOnItsText() async {
    for text in ["descartada", "first line\nsecond line"] {
        let doc = await loaded([user("1", text), answer("2", "And the answer")])
        let manager = doc.textView.textLayoutManager!
        manager.ensureLayout(for: manager.documentRange)
        var bubble: CardLayoutFragment?
        manager.enumerateTextLayoutFragments(from: manager.documentRange.location) { fragment in
            if let f = fragment as? CardLayoutFragment, f.card == .user { bubble = f; return false }
            return true
        }
        guard let bubble, let first = bubble.lines.first, let last = bubble.lines.last else { Issue.record("no bubble"); continue }
        let font = NSFont.systemFont(ofSize: DS.answerSize)
        let top = first.typographicBounds.minY + first.glyphOrigin.y - font.ascender
        let bottom = last.typographicBounds.minY + last.glyphOrigin.y - font.descender
        let rect = bubble.cardRect
        #expect(abs((top - rect.minY) - (rect.maxY - bottom)) < 1, "\(text): above \(top - rect.minY), below \(rect.maxY - bottom)")
    }
}

@MainActor @Test func theTranscriptPaintsItsOwnSelection() async {
    let doc = await loaded([user("1", "Hello this is my message"), answer("2", "And the answer")])
    let manager = doc.textView.textLayoutManager!
    func painted() -> Int {
        var count = 0
        manager.enumerateRenderingAttributes(from: manager.documentRange.location, reverse: false) { _, attributes, _ in
            if attributes[.backgroundColor] != nil { count += 1 }
            return true
        }
        return count
    }
    doc.textView.setSelectedRange((doc.text as NSString).range(of: "this is my"))
    #expect(painted() == 1)
    doc.textView.setSelectedRange((doc.text as NSString).range(of: "the answer"))
    #expect(painted() == 1)
    doc.textView.setSelectedRange(NSRange(location: 3, length: 0))
    #expect(painted() == 0)
}

/// A card's buttons are action links in the text, and a text view ignores the click that brings its window forward:
/// with Piopio behind another app, Allow did nothing the first time (2026-12-10). On an action link the first click
/// counts, as it does on a button; on plain text it only activates the window.
@MainActor @Test func aCardsButtonsTakeTheClickThatActivatesTheWindow() async {
    let card = TimelineItem.tool(ToolItem(id: "t1", at: "", callId: "c1", tool: "offer_repeat", args: .object(["what": .string("Write the brief"), "when": .string("Every Monday")]), status: .done))
    let doc = await loaded([user("1", "Draft a note to Sam"), card])
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 800, height: 600), styleMask: [.titled], backing: .buffered, defer: false)
    window.contentView = doc.scrollView
    doc.scrollView.frame = window.contentView!.bounds
    doc.layoutColumn(force: true)
    let view = doc.textView as! TranscriptTextView
    view.textLayoutManager!.ensureLayout(for: view.textLayoutManager!.documentRange)

    /// The middle of a run of text in the window, from its range in the document.
    func point(of range: NSRange) -> NSPoint? {
        let layout = view.textLayoutManager!, content = layout.textContentManager!
        guard let start = content.location(content.documentRange.location, offsetBy: range.location),
              let end = content.location(start, offsetBy: range.length), let r = NSTextRange(location: start, end: end) else { return nil }
        var rect: CGRect?
        layout.enumerateTextSegments(in: r, type: .standard, options: []) { _, frame, _, _ in rect = rect.map { $0.union(frame) } ?? frame; return true }
        guard let rect else { return nil }
        return view.convert(NSPoint(x: rect.midX + view.textContainerOrigin.x, y: rect.midY + view.textContainerOrigin.y), to: nil)
    }
    func firstClick(at p: NSPoint) -> Bool {
        let event = NSEvent.mouseEvent(with: .leftMouseDown, location: p, modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
        return view.acceptsFirstMouse(for: event)
    }

    var buttons: [(String, NSPoint)] = []
    let storage = view.textStorage!
    storage.enumerateAttribute(.link, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
        guard let url = value as? URL, TranscriptAction(url: url) != nil, let p = point(of: range) else { return }
        buttons.append(((storage.string as NSString).substring(with: range).trimmingCharacters(in: .whitespaces), p))
    }
    #expect(buttons.map(\.0).contains("No"))
    #expect(buttons.contains { $0.0.contains("Make it an agent") })
    for (title, p) in buttons {
        #expect(firstClick(at: p), "\(title) takes the first click")
        let action = view.actionLink(at: view.convert(p, from: nil))
        if title.contains("Make it an agent") { #expect(action == .offer(kind: "agent", callId: "c1")) }
        else { #expect(action == .reply(text: "No, just this once.")) }
    }
    let message = (storage.string as NSString).range(of: "Draft a note to Sam")
    #expect(!firstClick(at: point(of: message)!), "plain text only activates the window")
}

// MARK: The asking card (docs/design/approvals, design 2)

private func draftApproval(_ id: String, status: ApprovalStatus = .pending, reason: String? = nil, ask: Bool = true) -> TimelineItem {
    let words = ApprovalAsk(question: "Save a draft to **sam@example.com** in **Outlook**?", done: "Saved a draft to **sam@example.com** in Outlook",
                            notDone: "Didn't save the draft to **sam@example.com**", verb: "Save draft", heading: "Re: Q4 numbers for the board pack",
                            text: "Hi Sam, the numbers are ready.", context: "me@outlook.com")
    return .approval(ApprovalItem(id: "approval:\(id)", at: "", approvalId: id, tool: "mail_draft", title: "Save a draft to sam@example.com: “Re: Q4”",
                                  args: .object([:]), status: status, reason: reason, expiresAt: "", always: "“Write drafts” in Outlook won't ask again",
                                  source: .connector, ask: ask ? words : nil))
}

/// Waiting, it's a hosted SwiftUI card (real buttons, so the first click and VoiceOver work), and the document lists
/// it as pending, oldest first, for the composer's ⌘↩ and typed answer.
@MainActor @Test func aPendingApprovalIsAHostedCardAndListedAsWaiting() async {
    let doc = await loaded([user("1", "Draft replies"), draftApproval("a1"), draftApproval("a2")])
    var cards: [ApprovalCardModel] = []
    doc.textView.textStorage!.enumerateAttribute(.attachment, in: NSRange(location: 0, length: doc.textView.textStorage!.length)) { value, _, _ in
        if let card = (value as? ApprovalCardAttachment)?.model { cards.append(card) }
    }
    #expect(cards.map(\.item.approvalId) == ["a1", "a2"])
    #expect(cards[0].words.verb == "Save draft")
    #expect(cards[0].symbol == "envelope")
    #expect(cards[0].pending === doc.pendingApprovals, "wired to the document's list")
    #expect(doc.pendingApprovals.items.map(\.approvalId) == ["a1", "a2"])
    #expect(doc.pendingApprovals.alike(cards[1].item).count == 2, "two drafts waiting: the menu offers Save draft all 2")
    #expect(!doc.text.contains("Deny"), "no links drawn in the text")
    #expect(AskHostingView(rootView: ApprovalCardView(model: cards[0])).acceptsFirstMouse(for: nil))
    // Taller with a quote than without, and never less than the sentence and the footer.
    let bare = ApprovalCardModel(ApprovalItem(id: "x", at: "", approvalId: "x", tool: "bash", title: "Run it", args: .object([:]), status: .pending, expiresAt: "", always: ""))
    #expect(cards[0].height(width: 640) > bare.height(width: 640))
    #expect(bare.height(width: 640) >= 15 + 18 + 13 + 26 + 14)
}

/// Answered, the card is gone: one grey line in the past tense, with your words when you said no.
@MainActor @Test func anAnsweredApprovalIsAGreyLineInThePastTense() async {
    let doc = await loaded([user("1", "Draft replies"), draftApproval("a1", status: .approved), draftApproval("a2", status: .denied, reason: "not Sam, Marta"),
                            draftApproval("a3", status: .cancelled, reason: "The turn was stopped.")])
    #expect(doc.text.contains("Saved a draft to sam@example.com in Outlook"))
    #expect(doc.text.contains("Didn't save the draft to sam@example.com · “not Sam, Marta”"))
    #expect(doc.text.contains("Didn't save the draft to sam@example.com · the turn was stopped"))
    #expect(!doc.text.contains("**"))
    #expect(doc.pendingApprovals.items.isEmpty)
}

/// Without its own words (an agent's approval, an older session), the card asks with the title and Allow.
@Test func anApprovalWithoutWordsAsksWithItsTitle() {
    let a = ApprovalItem(id: "approval:b", at: "", approvalId: "b", tool: "send_message", title: "Send to Marta: “Confirmed for Thursday”", args: .object([:]), status: .pending, expiresAt: "", always: "Always allow messages to Marta")
    let words = ApprovalWords(a)
    #expect(words.question == "Send to Marta: “Confirmed for Thursday”?")
    #expect(words.verb == "Allow")
    #expect(ApprovalWords.sentence("Save a draft to **Sam** in **Outlook**?", size: 14, base: .gray, strong: .black).string == "Save a draft to Sam in Outlook?")
}
